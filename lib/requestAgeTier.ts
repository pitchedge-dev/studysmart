/**
 * Request age-tier resolution for /api/generate (Wave 21 Job A,
 * order revised Wave 33 Job C).
 *
 * Pure (no network): the route reads the signed-in user's profile
 * tier itself (profileAgeTier in app/api/generate/route.ts) and
 * passes it in, so this file is unit-testable in plain node — see
 * lib/requestAgeTier.test.ts.
 *
 * ORDER — an explicitly picked education level first, then a valid
 * body tier, then the signed-in user's profile tier, then Middle.
 *
 * The level branch is the Dec 10 fix (Wave 33 Job C). The Generate
 * form's education-level dropdown ("Elementary School" / "High
 * School" / ...) is the request's DECLARED audience — the only
 * per-request level control the student sees — but /api/generate
 * never consulted it: the tier came from the account profile, so a
 * form-declared Elementary request from a High-tier account was
 * keyed (and generated) as High and served the High School guide's
 * cache entry. The Arena route already solved this exact problem
 * (resolveGameAgeTier: an explicitly picked level wins, because it
 * is the request's declared audience) — the guide route now does
 * the same, through ageTierForEducationLevel (lib/arenaGenerate.ts).
 * A blank pick ("", the form default) or an unknown label maps to
 * nothing here — the route only passes a level tier when the level
 * is one the form actually offers (levelGuidance() !== ""), so an
 * unpicked form never masks the profile tier with "middle".
 *
 * The body-before-profile order is the codebase's standing order
 * (resolveAgeTierId in lib/wave10-age-tier-c.ts, used by the other
 * nine routes; the chat route's own resolver; resolveGameAgeTier):
 * a valid tier in the body wins over the profile tier. Wave 21 Job
 * A had flipped THIS route to profile-first, because the body tier
 * comes from client profile state that loads asynchronously, so a
 * generation fired before the profile lands sends the "middle"
 * fallback instead of the account's real tier — and body-first gave
 * the same user two different cache keys for the same form (the
 * Dec 8 "Water Cycle" miss). That race is real and returns with
 * this order for the narrow case of a blank education level AND a
 * generation fired before the client's profile state loads; in the
 * normal case the body tier IS the loaded profile tier, so the two
 * orders agree, and every explicitly picked level is covered by the
 * level branch above. The flip is deliberate (Wave 33 Job C): a
 * profile-first resolver silently discards the tier the request was
 * actually made at — including the school-derived tier for School
 * Plan students without a stored profile tier — and the cache key
 * then carries the wrong tier, which is the Dec 10 bug. If the
 * pre-profile race bites again, the fix belongs in the client (do
 * not send the "middle" fallback before the profile loads), not in
 * silently overriding the request's tier server-side.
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
 * The tier for this request: the tier of an explicitly picked
 * education level when one was passed (the request's declared
 * audience — see the header), else a valid tier in the body, else
 * the signed-in user's stored profile tier when one was read, else
 * Middle. The level tier is already a validated AgeTierId by
 * construction (ageTierForEducationLevel); validTierId re-checks it
 * so a junk value can never win by being passed in as one.
 */
export function resolveRequestAgeTier(
  bodyTier: unknown,
  profileTier: AgeTierId | null,
  levelTier?: AgeTierId | null,
): AgeTierId {
  return validTierId(levelTier) ?? validTierId(bodyTier) ?? profileTier ?? "middle";
}
