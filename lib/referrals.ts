/**
 * Wave 62 — referral invites (Aarav approved idea #2, Dec 26):
 * "Invite a friend, you both get a week of Scholar free."
 *
 * Mechanics (documented choice, enforced server-side in migration
 * 0089's SECURITY DEFINER functions — this module is the pure,
 * unit-tested mirror of those rules so client copy and server
 * behaviour can never drift):
 *
 *   - Every account gets ONE personal invite code (REF-XXXXXX,
 *     unambiguous alphabet) and a link /?ref=CODE.
 *   - A friend who signs up through the link is recorded as
 *     "joined". NOBODY is rewarded yet.
 *   - The reward fires only after the invited account does a REAL
 *     action — its first generated guide or answered test/arena
 *     question (server proof: a usage_events or study_guides row).
 *     A bare signup farm therefore earns nothing.
 *   - On that first real action BOTH accounts get 7 days of
 *     Scholar, granted through the existing subscriptions row
 *     (plan scholar, status trialing, ends_at = +7 days, stacking
 *     on top of any unexpired referral week). A paid Stripe
 *     subscription, a School row, or a Family plan is NEVER
 *     overwritten — that side is recorded "already covered" and
 *     keeps what it has.
 *   - Anti-abuse: one reward per invited account ever (unique
 *     invitee), no self-referral, and the INVITER is capped at
 *     REFERRAL_MONTHLY_CAP rewarded invites per rolling 30 days
 *     (the invited friend still gets their week past the cap —
 *     the cap stops farming, it does not punish the friend).
 *   - Every account still defaults to Free; the referral week is
 *     a code-path grant with a hard ends_at, and plan resolution
 *     (lib/planServer.ts) stops honouring it the moment ends_at
 *     passes.
 */

export const REFERRAL_REWARD_DAYS = 7;
export const REFERRAL_MONTHLY_CAP = 4;
export const REFERRAL_CAP_WINDOW_DAYS = 30;

/** Unambiguous alphabet — no 0/O, no 1/I (same as scholar codes). */
export const REFERRAL_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

const REFERRAL_CODE_RE = /^REF-([A-HJ-NP-Z2-9]{6})$/;

/** Normalise user/URL input to canonical REF-XXXXXX, or null. */
export function normalizeReferralCode(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().toUpperCase().replace(/\s+/g, "");
  const withPrefix = cleaned.startsWith("REF-") ? cleaned : `REF-${cleaned}`;
  return REFERRAL_CODE_RE.test(withPrefix) ? withPrefix : null;
}

export function isReferralCode(raw: string | null | undefined): boolean {
  return normalizeReferralCode(raw) !== null;
}

/** Personal invite link for a code, on the given origin. */
export function referralLink(origin: string, code: string): string {
  const base = origin.replace(/\/+$/, "");
  return `${base}/?ref=${encodeURIComponent(code)}`;
}

export type ReferralStatus = "joined" | "rewarded";

export type ReferralRowLike = {
  status: string;
  joinedAt: string;
  rewardedAt: string | null;
  inviteeFirstName: string | null;
};

/** Privacy-safe display name: first name only, never an email. */
export function inviteeDisplayName(firstName: string | null | undefined): string {
  const first = (firstName ?? "").trim().split(/\s+/)[0] ?? "";
  if (!first || first.includes("@")) return "A friend";
  return first.slice(0, 24);
}

export type ClaimDecision =
  | { ok: true }
  | { ok: false; reason: "self-referral" | "already-referred" | "unknown-code" };

/** Pure mirror of claim_referral's checks (migration 0089). */
export function decideClaim(input: {
  inviterId: string | null;
  inviteeId: string;
  inviteeAlreadyReferred: boolean;
}): ClaimDecision {
  if (!input.inviterId) return { ok: false, reason: "unknown-code" };
  if (input.inviterId === input.inviteeId) return { ok: false, reason: "self-referral" };
  if (input.inviteeAlreadyReferred) return { ok: false, reason: "already-referred" };
  return { ok: true };
}

/** Rewarded invites inside the rolling cap window. */
export function rewardedInWindow(
  rows: Array<{ rewardedAt: string | null }>,
  now: Date = new Date()
): number {
  const cutoff = now.getTime() - REFERRAL_CAP_WINDOW_DAYS * 24 * 60 * 60 * 1000;
  return rows.filter((r) => {
    if (!r.rewardedAt) return false;
    const t = new Date(r.rewardedAt).getTime();
    return Number.isFinite(t) && t > cutoff && t <= now.getTime();
  }).length;
}

export type RewardDecision = {
  /** Invited friend's week is granted (always, on first real action). */
  inviteeReward: boolean;
  /** Inviter's week is granted unless the monthly cap is hit. */
  inviterReward: boolean;
  reason: "rewarded" | "inviter-cap-reached" | "no-real-action" | "already-rewarded";
};

/** Pure mirror of complete_referral_reward's decision (0089). */
export function decideReward(input: {
  status: string;
  hasRealAction: boolean;
  inviterRewardedLast30Days: number;
}): RewardDecision {
  if (input.status === "rewarded") {
    return { inviteeReward: false, inviterReward: false, reason: "already-rewarded" };
  }
  if (!input.hasRealAction) {
    return { inviteeReward: false, inviterReward: false, reason: "no-real-action" };
  }
  if (input.inviterRewardedLast30Days >= REFERRAL_MONTHLY_CAP) {
    return { inviteeReward: true, inviterReward: false, reason: "inviter-cap-reached" };
  }
  return { inviteeReward: true, inviterReward: true, reason: "rewarded" };
}

export type ExistingSubscriptionLike = {
  plan: string;
  status: string;
  endsAt: string | null;
  stripeSubscriptionId: string | null;
} | null;

export type GrantDecision =
  | { grant: true; endsAt: string }
  | { grant: false; reason: "already-covered" };

/**
 * Where a referral week lands on the subscriptions row. Stacks on
 * an unexpired referral/trial week; never overwrites a paid Stripe
 * row, a School row, or a Family row.
 */
export function decideGrant(
  existing: ExistingSubscriptionLike,
  profilePlan: string | null,
  now: Date = new Date()
): GrantDecision {
  if (profilePlan === "family") return { grant: false, reason: "already-covered" };
  if (existing && (existing.status === "active" || existing.status === "trialing")) {
    if (existing.plan === "school" || existing.plan === "family") {
      return { grant: false, reason: "already-covered" };
    }
    if (existing.plan === "scholar" && existing.stripeSubscriptionId) {
      return { grant: false, reason: "already-covered" };
    }
  }
  const currentEnd =
    existing?.plan === "scholar" && existing.endsAt
      ? new Date(existing.endsAt).getTime()
      : NaN;
  const base = Number.isFinite(currentEnd) && currentEnd > now.getTime()
    ? currentEnd
    : now.getTime();
  return {
    grant: true,
    endsAt: new Date(base + REFERRAL_REWARD_DAYS * 24 * 60 * 60 * 1000).toISOString(),
  };
}

/** Honest one-line summary of where a referral stands. */
export function referralStatusLabel(row: ReferralRowLike): string {
  const name = inviteeDisplayName(row.inviteeFirstName);
  return row.status === "rewarded"
    ? `${name} — joined and studied. You both got your Scholar week.`
    : `${name} — joined. Your Scholar week lands after their first guide or test.`;
}
