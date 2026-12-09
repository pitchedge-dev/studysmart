/**
 * Request age-tier resolution for /api/generate (Wave 21 Job A).
 *
 * Pure (no network): the route reads the signed-in user's profile
 * tier itself (profileAgeTier in app/api/generate/route.ts) and
 * passes it in, so this file is unit-testable in plain node — see
 * lib/requestAgeTier.test.ts.
 *
 * ORDER — profile tier FIRST, then a valid body tier, then Middle.
 *
 * The old order was body-first, on the assumption that the client
 * sends the profile tier as effectiveAgeTier. It usually does — but
 * effectiveAgeTier is derived from profile state that loads
 * asynchronously (app/page.tsx), so a generation fired before the
 * profile lands sends the "middle" (or school-derived) fallback
 * instead of the account's real tier, and a later generation sends
 * the real one. The tier rides in the guide cache key, so the SAME
 * user repeating the SAME form with the SAME settings got two
 * different keys and the repeat rebuilt from scratch — exactly the
 * Dec 8 "Water Cycle" miss. The server reads the profile tier
 * authoritatively through the token the client already sends, so
 * for a signed-in user the resolved tier no longer depends on
 * whether the client's profile state had arrived when the button
 * was tapped. The body tier stays the fallback for signed-out users
 * and for a failed profile read, and Middle stays the last resort —
 * so signed-out behaviour is unchanged.
 */

import { ageTierById, type AgeTierId } from "./ageTier";

/** A body/profile value is a real tier only when it names one of the
 *  five ids in lib/ageTier.ts. ageTierById silently maps anything
 *  else to Middle, so this check is what stops an unknown value
 *  from winning over the profile tier below — and what stops a
 *  stored null from counting as a tier. */
export function validTierId(value: unknown): AgeTierId | null {
  if (typeof value !== "string") return null;
  const tier = ageTierById(value);
  return tier.id === value ? tier.id : null;
}

/**
 * The tier for this request: the signed-in user's stored profile
 * tier when one was read, else a valid tier in the body, else
 * Middle. The profile tier is the account's own stored tier, so it
 * is stable across requests for the same user — the property the
 * guide cache key depends on.
 */
export function resolveRequestAgeTier(
  bodyTier: unknown,
  profileTier: AgeTierId | null
): AgeTierId {
  return profileTier ?? validTierId(bodyTier) ?? "middle";
}
