import { AGE_TIERS, type AgeTierId } from "./ageTier";
import { getMyProfile, getSupabase } from "./supabase";

/**
 * Client-side age-tier resolution (Wave 10, Job 2, Worker E).
 *
 * The problem: several client call sites never send `ageTier`, and
 * their routes have no server-side profile fallback (notably
 * /api/personalized-practice and /api/more-practice — plain fetch,
 * no auth token, so the server cannot read the profile and serves
 * "middle" to everyone). Those callers cannot wait for an owner to
 * thread a prop down: they must resolve the tier themselves, from
 * the SAME source the app already uses — the signed-in user's
 * profile.age_tier, the first branch of app/page.tsx's
 * effectiveAgeTier (profile tier wins; school grade-range
 * detection only applies to School Plan students without one, and
 * the server's own profile fallback reads the same column).
 *
 * Precedence (pickClientAgeTier, pure — pinned by
 * lib/wave10-age-tier-client.test.ts):
 *   1. an explicit tier passed in (a prop threaded from an owner
 *      that has the profile — the preferred path wherever it
 *      exists),
 *   2. the signed-in user's profile tier,
 *   3. undefined — the caller omits the field (JSON.stringify
 *      drops undefined values) and the route serves its default.
 * Nothing here invents a tier: an unknown id is never a tier, and
 * no value is ever hardcoded to "middle".
 *
 * resolveClientAgeTier never throws: a signed-out user, a missing
 * Supabase config, or a failed profile read all resolve to
 * undefined, and the caller carries on with the route default.
 */

/** Is this one of the five tier ids in lib/ageTier.ts? */
export function isAgeTierId(value: unknown): value is AgeTierId {
  return (
    typeof value === "string" && AGE_TIERS.some((t) => t.id === value)
  );
}

/**
 * Pure precedence: explicit prop tier first, then the profile tier,
 * then undefined. Unknown / empty values are skipped, never
 * coerced — a bogus prop must not mask a good profile tier.
 */
export function pickClientAgeTier(
  propTier?: AgeTierId | string | null,
  profileTier?: AgeTierId | string | null
): AgeTierId | undefined {
  if (isAgeTierId(propTier)) return propTier;
  if (isAgeTierId(profileTier)) return profileTier;
  return undefined;
}

/** The signed-in user's profile tier, or undefined when there is
 *  no session, no profile, or no tier on it. Never throws. */
export async function profileAgeTierFromSession(): Promise<
  AgeTierId | undefined
> {
  try {
    const sb = getSupabase();
    if (!sb) return undefined;
    const { data } = await sb.auth.getSession();
    const id = data.session?.user?.id ?? null;
    if (!id) return undefined;
    const profile = await getMyProfile(id).catch(() => null);
    return pickClientAgeTier(undefined, profile?.age_tier ?? null);
  } catch {
    return undefined;
  }
}

/** Resolve the tier to send in a request body: the prop when the
 *  caller has one, otherwise the signed-in profile tier, otherwise
 *  undefined. Never throws. */
export async function resolveClientAgeTier(
  propTier?: AgeTierId | string | null
): Promise<AgeTierId | undefined> {
  const fromProp = pickClientAgeTier(propTier, null);
  if (fromProp) return fromProp;
  return profileAgeTierFromSession();
}
