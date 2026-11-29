// Achievement rewards — real codes/vouchers donated by local businesses,
// claimable when a student earns an achievement.
//
// SECURITY: codes NEVER appear in this file, in the repo, or in the
// client bundle. The client only ever reads public.reward metadata
// (brand, category, title, terms) and the claimer's OWN claim rows.
// A code leaves the database only through the SECURITY DEFINER
// function claim_reward() (migration 0011), which hands one code to
// one signed-in user who earned the achievement and records the claim.
// There is no mock data and no placeholder voucher anywhere here: if
// no business has donated a reward yet, the UI says so honestly.
//
// Data access follows the friends/group-chats pattern: direct Supabase
// calls from this lib, no API route. When migration 0011 has not been
// applied live yet, every helper degrades gracefully (empty lists /
// ok:false with needsMigration:true) instead of throwing.

import { useCallback, useEffect, useRef, useState } from "react";
import { getSupabase } from "@/lib/supabase";

/** Reward categories a student can choose from. The UI shows exactly
 *  the categories that have at least one real reward available —
 *  never an empty category as if it had something. */
export type RewardCategory = "food" | "experience" | "games" | "other";

/** Display order for categories (fixed, not by count — the student
 *  picks what they want, not what is most stocked). */
export const REWARD_CATEGORIES: RewardCategory[] = [
  "food",
  "experience",
  "games",
  "other",
];

export const REWARD_CATEGORY_META: Record<
  RewardCategory,
  { label: string; hint: string }
> = {
  food: { label: "Food", hint: "A treat to enjoy" },
  experience: { label: "Experience", hint: "Something fun to do" },
  games: { label: "Video games", hint: "Play something new" },
  other: { label: "More rewards", hint: "Other surprises" },
};

/** One donated offer — public metadata only. There is deliberately NO
 *  code field on this type: listing rewards must never carry a code. */
export type RewardRow = {
  id: string;
  brand: string;
  category: RewardCategory;
  title: string;
  /** How to redeem it, in plain words (from the business). */
  terms: string;
  quantityTotal: number;
  quantityClaimed: number;
  isActive: boolean;
};

/** One reward a student claimed. The code is visible ONLY to the
 *  student who claimed it (RLS on reward_claims) — it is their code
 *  to come back and use. */
export type RewardClaimRow = {
  id: string;
  achievementId: string;
  rewardId: string;
  brand: string;
  category: RewardCategory;
  title: string;
  terms: string;
  code: string;
  claimedAt: string;
};

export type RewardsLoadResult = {
  rewards: RewardRow[];
  /** True when the 0011 tables are not applied live yet. */
  needsMigration?: boolean;
};

export type ClaimsLoadResult = {
  claims: RewardClaimRow[];
  /** True when the 0011 tables are not applied live yet. */
  needsMigration?: boolean;
};

export type ClaimResult =
  | {
      ok: true;
      /** The revealed code + the reward it came from. The hook
       *  re-fetches the real claim row right after, so this is only
       *  for showing the code immediately. */
      code: string;
      brand: string;
      category: RewardCategory;
      title: string;
      terms: string;
    }
  | { ok: false; message: string; needsMigration?: boolean };

/** "relation does not exist" — the 0011 tables are not applied live yet. */
function isMissingRelation(error: unknown): boolean {
  const e = error as { code?: string; message?: string } | null;
  if (!e) return false;
  return (
    e.code === "42P01" ||
    e.code === "PGRST205" ||
    /relation .* does not exist/i.test(e.message ?? "") ||
    /Could not find the table/i.test(e.message ?? "")
  );
}

function isRewardCategory(value: unknown): value is RewardCategory {
  return (
    value === "food" ||
    value === "experience" ||
    value === "games" ||
    value === "other"
  );
}

function toRewardRow(row: Record<string, unknown>): RewardRow | null {
  if (typeof row.id !== "string" || typeof row.brand !== "string") return null;
  if (!isRewardCategory(row.category)) return null;
  return {
    id: row.id,
    brand: row.brand,
    category: row.category,
    title: typeof row.title === "string" ? row.title : "",
    terms: typeof row.terms === "string" ? row.terms : "",
    quantityTotal:
      typeof row.quantity_total === "number" ? row.quantity_total : 0,
    quantityClaimed:
      typeof row.quantity_claimed === "number" ? row.quantity_claimed : 0,
    isActive: row.is_active !== false,
  };
}

function toClaimRow(row: Record<string, unknown>): RewardClaimRow | null {
  if (
    typeof row.id !== "string" ||
    typeof row.achievement_id !== "string" ||
    typeof row.reward_id !== "string" ||
    typeof row.code !== "string"
  )
    return null;
  return {
    id: row.id,
    achievementId: row.achievement_id,
    rewardId: row.reward_id,
    brand: typeof row.brand === "string" ? row.brand : "",
    category: isRewardCategory(row.category) ? row.category : "other",
    title: typeof row.title === "string" ? row.title : "",
    terms: typeof row.terms === "string" ? row.terms : "",
    code: row.code,
    claimedAt: typeof row.claimed_at === "string" ? row.claimed_at : "",
  };
}

// ---------------------------------------------------------------------------
// Pure rules — logic-testable without Supabase.
// ---------------------------------------------------------------------------

/** A reward can be chosen only when it is active and at least one
 *  donated code is still unclaimed. Sold-out or inactive offers are
 *  never presented as choosable. */
export function isRewardAvailable(reward: RewardRow): boolean {
  return reward.isActive && reward.quantityClaimed < reward.quantityTotal;
}

/** Only rewards a student can actually claim right now. */
export function availableRewards(rewards: RewardRow[]): RewardRow[] {
  return rewards.filter(isRewardAvailable);
}

/** Categories shown to the student: exactly the categories that have
 *  at least one available reward, in display order. An empty category
 *  is never shown as if it had something. */
export function availableCategories(rewards: RewardRow[]): RewardCategory[] {
  const available = availableRewards(rewards);
  return REWARD_CATEGORIES.filter((c) =>
    available.some((r) => r.category === c)
  );
}

/** Available rewards in one category, in the order they arrived. */
export function rewardsInCategory(
  rewards: RewardRow[],
  category: RewardCategory
): RewardRow[] {
  return availableRewards(rewards).filter((r) => r.category === category);
}

/** The claim a student already made for one achievement, if any. */
export function claimForAchievement(
  claims: RewardClaimRow[],
  achievementId: string
): RewardClaimRow | undefined {
  return claims.find((c) => c.achievementId === achievementId);
}

/** One reward per achievement: the student may claim only when the
 *  achievement is really unlocked AND no claim exists for it yet.
 *  Locked achievements get nothing — this is checked here AND again
 *  inside claim_reward() on the server. */
export function canClaimReward(
  earnedIds: ReadonlySet<string>,
  achievementId: string,
  claims: RewardClaimRow[]
): boolean {
  return (
    earnedIds.has(achievementId) &&
    claimForAchievement(claims, achievementId) === undefined
  );
}

// ---------------------------------------------------------------------------
// Supabase reads.
// ---------------------------------------------------------------------------

/** All active offers (metadata only — never codes). Signed-out
 *  students can browse them too; claiming still needs sign-in. */
export async function listAvailableRewards(): Promise<RewardsLoadResult> {
  const sb = getSupabase();
  if (!sb) return { rewards: [] };
  try {
    const { data, error } = await sb
      .from("rewards")
      .select(
        "id, brand, category, title, terms, quantity_total, quantity_claimed, is_active"
      )
      .eq("is_active", true)
      .order("created_at", { ascending: true });
    if (error) throw error;
    const rewards = ((data ?? []) as Array<Record<string, unknown>>)
      .map(toRewardRow)
      .filter((r): r is RewardRow => r !== null);
    return { rewards: availableRewards(rewards) };
  } catch (error) {
    if (isMissingRelation(error)) return { rewards: [], needsMigration: true };
    console.error("[rewards] list failed:", (error as Error)?.message);
    return { rewards: [] };
  }
}

/** The signed-in student's own claims (with their codes). */
export async function listMyClaims(
  userId: string | null
): Promise<ClaimsLoadResult> {
  if (!userId) return { claims: [] };
  const sb = getSupabase();
  if (!sb) return { claims: [] };
  try {
    const { data, error } = await sb
      .from("reward_claims")
      .select(
        "id, achievement_id, reward_id, brand, category, title, terms, code, claimed_at"
      )
      .eq("user_id", userId)
      .order("claimed_at", { ascending: false });
    if (error) throw error;
    const claims = ((data ?? []) as Array<Record<string, unknown>>)
      .map(toClaimRow)
      .filter((c): c is RewardClaimRow => c !== null);
    return { claims };
  } catch (error) {
    if (isMissingRelation(error)) return { claims: [], needsMigration: true };
    console.error("[rewards] list claims failed:", (error as Error)?.message);
    return { claims: [] };
  }
}

// ---------------------------------------------------------------------------
// Claiming.
// ---------------------------------------------------------------------------

/** Make sure the earned row exists in the achievements table before
 *  claiming: the background sync is best-effort, and claim_reward()
 *  checks that row. The student may only ever upsert their OWN row
 *  (the achievements policy enforces it), so this cannot grant an
 *  achievement they did not earn — it only records one the app
 *  already awarded locally. */
async function ensureAchievementSynced(
  userId: string,
  achievementId: string,
  earnedAt: string
): Promise<boolean> {
  const sb = getSupabase();
  if (!sb) return false;
  try {
    const { error } = await sb.from("achievements").upsert(
      { user_id: userId, achievement_id: achievementId, earned_at: earnedAt },
      { onConflict: "user_id,achievement_id" }
    );
    return !error;
  } catch {
    return false;
  }
}

function claimErrorMessage(error: unknown): string {
  const message = String(
    (error as { message?: string } | null)?.message ?? error ?? ""
  );
  if (/already claimed/i.test(message))
    return "You already chose a reward for this achievement.";
  if (/achievement not earned/i.test(message))
    return "We couldn't confirm this achievement on your account yet — try again in a moment.";
  if (/no codes left/i.test(message))
    return "That reward just ran out — pick another one.";
  if (/reward not available/i.test(message))
    return "That reward is no longer available — pick another one.";
  if (/not signed in/i.test(message))
    return "Sign in to claim your reward.";
  return "Could not claim the reward. Try again.";
}

/** Claim one reward for one earned achievement. One-shot and final:
 *  the server enforces one reward per achievement and one use per
 *  code, so a double-click or a retry can never hand out two codes. */
export async function claimReward(args: {
  userId: string;
  achievementId: string;
  earnedAt: string;
  rewardId: string;
}): Promise<ClaimResult> {
  const sb = getSupabase();
  if (!sb) return { ok: false, message: "Rewards are not set up yet." };
  const synced = await ensureAchievementSynced(
    args.userId,
    args.achievementId,
    args.earnedAt
  );
  if (!synced)
    return {
      ok: false,
      message:
        "We couldn't confirm this achievement on your account yet — try again in a moment.",
    };
  try {
    const { data, error } = await sb.rpc("claim_reward", {
      p_reward_id: args.rewardId,
      p_achievement_id: args.achievementId,
    });
    if (error) throw error;
    const row = (
      Array.isArray(data) ? data[0] : data
    ) as Record<string, unknown> | null;
    if (!row || typeof row.code !== "string")
      return { ok: false, message: "Could not claim the reward. Try again." };
    return {
      ok: true,
      code: row.code,
      brand: typeof row.brand === "string" ? row.brand : "",
      category: isRewardCategory(row.category) ? row.category : "other",
      title: typeof row.title === "string" ? row.title : "",
      terms: typeof row.terms === "string" ? row.terms : "",
    };
  } catch (error) {
    if (isMissingRelation(error))
      return {
        ok: false,
        message: "Rewards aren't ready yet — check back soon.",
        needsMigration: true,
      };
    return { ok: false, message: claimErrorMessage(error) };
  }
}

// ---------------------------------------------------------------------------
// Hook: rewards + claims for the Achievements view.
// ---------------------------------------------------------------------------

export type RewardsApi = {
  rewards: RewardRow[];
  claims: RewardClaimRow[];
  loading: boolean;
  /** True when migration 0011 is not applied live yet. */
  needsMigration: boolean;
  claim: (args: {
    rewardId: string;
    achievementId: string;
    earnedAt: string;
  }) => Promise<ClaimResult>;
  refresh: () => Promise<void>;
};

export function useRewards(
  userId: string | null,
  earnedIds: ReadonlySet<string>
): RewardsApi {
  const [rewards, setRewards] = useState<RewardRow[]>([]);
  const [claims, setClaims] = useState<RewardClaimRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [needsMigration, setNeedsMigration] = useState(false);
  const earnedRef = useRef(earnedIds);
  earnedRef.current = earnedIds;

  const refresh = useCallback(async () => {
    const [r, c] = await Promise.all([
      listAvailableRewards(),
      listMyClaims(userId),
    ]);
    setRewards(r.rewards);
    setClaims(c.claims);
    setNeedsMigration(Boolean(r.needsMigration || c.needsMigration));
    setLoading(false);
  }, [userId]);

  useEffect(() => {
    setLoading(true);
    void refresh();
  }, [refresh]);

  const claim = useCallback(
    async (args: {
      rewardId: string;
      achievementId: string;
      earnedAt: string;
    }): Promise<ClaimResult> => {
      if (!userId) return { ok: false, message: "Sign in to claim your reward." };
      if (!canClaimReward(earnedRef.current, args.achievementId, claims))
        return {
          ok: false,
          message:
            "That achievement doesn't have a reward to claim — it may already be claimed.",
        };
      const result = await claimReward({
        userId,
        achievementId: args.achievementId,
        earnedAt: args.earnedAt,
        rewardId: args.rewardId,
      });
      if (result.ok) await refresh();
      return result;
    },
    [userId, claims, refresh]
  );

  return { rewards, claims, loading, needsMigration, claim, refresh };
}
