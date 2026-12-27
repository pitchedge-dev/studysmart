/**
 * Wave 93 — Invite a Friend popup (Aarav, Dec 27).
 * Pure trigger/pacing/share logic; component in
 * components/InviteFriendPopup.tsx. Referral mechanics live in
 * lib/referrals.ts + migration 0089 (both get 7 days Scholar
 * after the friend's first real action, inviter cap 4/30 days).
 *
 * Pacing (on top of popupCoordinator's 5-min spacing + signup
 * grace): auto milestone invites at most once per 7 days and
 * twice per rolling 30 days; dismissing an auto popup snoozes
 * 7 days; the same milestone never re-fires. User-tapped opens
 * are always allowed and never snoozed.
 */

export type InviteMilestone = "guide-finished" | "streak" | "arena-win";

export const INVITE_OPEN_EVENT = "invite-friend-open";
export const INVITE_MILESTONE_EVENT = "invite-milestone";
export const INVITE_SNOOZE_MS = 7 * 24 * 60 * 60 * 1000;
export const INVITE_AUTO_MIN_GAP_MS = 7 * 24 * 60 * 60 * 1000;
export const INVITE_AUTO_MAX_PER_30D = 2;
export const INVITE_STATE_KEY = "studysmart:invite-popup:v1";

export type InvitePopupState = {
  snoozedUntil: number | null;
  autoShownAt: number[];
  firedMilestones: string[];
};

export const EMPTY_INVITE_STATE: InvitePopupState = {
  snoozedUntil: null,
  autoShownAt: [],
  firedMilestones: [],
};

export function parseInviteState(raw: string | null): InvitePopupState {
  if (!raw) return { ...EMPTY_INVITE_STATE };
  try {
    const p = JSON.parse(raw) as Partial<InvitePopupState>;
    return {
      snoozedUntil:
        typeof p.snoozedUntil === "number" && Number.isFinite(p.snoozedUntil)
          ? p.snoozedUntil
          : null,
      autoShownAt: Array.isArray(p.autoShownAt)
        ? p.autoShownAt.filter((n): n is number => typeof n === "number" && Number.isFinite(n))
        : [],
      firedMilestones: Array.isArray(p.firedMilestones)
        ? p.firedMilestones.filter((s): s is string => typeof s === "string").slice(-50)
        : [],
    };
  } catch {
    return { ...EMPTY_INVITE_STATE };
  }
}

export type InviteAutoDecision =
  | { show: true }
  | { show: false; reason: "signed-out" | "suppressed" | "snoozed" | "too-soon" | "cap" | "duplicate" };

export function decideInviteAuto(args: {
  signedIn: boolean;
  suppressed: boolean;
  milestoneKey: string;
  state: InvitePopupState;
  now: number;
}): InviteAutoDecision {
  if (!args.signedIn) return { show: false, reason: "signed-out" };
  if (args.suppressed) return { show: false, reason: "suppressed" };
  if (args.state.firedMilestones.includes(args.milestoneKey)) {
    return { show: false, reason: "duplicate" };
  }
  if (args.state.snoozedUntil !== null && args.now < args.state.snoozedUntil) {
    return { show: false, reason: "snoozed" };
  }
  const last = Math.max(0, ...args.state.autoShownAt);
  if (last > 0 && args.now - last < INVITE_AUTO_MIN_GAP_MS) {
    return { show: false, reason: "too-soon" };
  }
  const in30 = args.state.autoShownAt.filter(
    (t) => args.now - t < 30 * 24 * 60 * 60 * 1000,
  ).length;
  if (in30 >= INVITE_AUTO_MAX_PER_30D) return { show: false, reason: "cap" };
  return { show: true };
}

export function recordInviteAutoShown(
  state: InvitePopupState,
  milestoneKey: string,
  now: number,
): InvitePopupState {
  return {
    ...state,
    autoShownAt: [...state.autoShownAt, now].slice(-20),
    firedMilestones: [...state.firedMilestones, milestoneKey].slice(-50),
  };
}

export function snoozeInvite(state: InvitePopupState, now: number): InvitePopupState {
  return { ...state, snoozedUntil: now + INVITE_SNOOZE_MS };
}

export const INVITE_MESSAGE =
  "Study with me on StudySMART — join with my link and we both get a week of Scholar free after your first study guide or test.";

export function inviteShareLinks(link: string): {
  whatsapp: string;
  imessage: string;
  email: string;
} {
  const text = `${INVITE_MESSAGE} ${link}`;
  return {
    whatsapp: `https://wa.me/?text=${encodeURIComponent(text)}`,
    imessage: `sms:&body=${encodeURIComponent(text)}`,
    email: `mailto:?subject=${encodeURIComponent("Study with me on StudySMART")}&body=${encodeURIComponent(text)}`,
  };
}

export type InviteProgress = {
  joined: number;
  rewarded: number;
  remainingThisMonth: number;
  cap: number;
};

/** Real-data progress from /api/referrals rows. */
export function inviteProgress(args: {
  invites: Array<{ status: string }>;
  rewardedLast30Days: number;
  monthlyCap: number;
}): InviteProgress {
  const cap = Math.max(0, args.monthlyCap);
  return {
    joined: args.invites.length,
    rewarded: args.invites.filter((i) => i.status === "rewarded").length,
    remainingThisMonth: Math.max(0, cap - Math.max(0, args.rewardedLast30Days)),
    cap,
  };
}

export function milestoneHeadline(kind: InviteMilestone | null): string {
  switch (kind) {
    case "guide-finished":
      return "Guide done — nice work 🎉";
    case "streak":
      return "Streak milestone 🔥";
    case "arena-win":
      return "Arena win 🏆";
    default:
      return "Invite a friend";
  }
}

/** Fire a milestone from anywhere (guide/arena/streak surfaces). */
export function fireInviteMilestone(kind: InviteMilestone, key: string): void {
  try {
    window.dispatchEvent(
      new CustomEvent(INVITE_MILESTONE_EVENT, { detail: { kind, key } }),
    );
  } catch {
    /* non-browser */
  }
}

export function openInvitePopup(): void {
  try {
    window.dispatchEvent(new CustomEvent(INVITE_OPEN_EVENT));
  } catch {
    /* non-browser */
  }
}
