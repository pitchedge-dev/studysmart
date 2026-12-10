/**
 * Class-code QR deep links (Wave 34 Job E, Dec 10 2026).
 *
 * The checklist asks for a projectable Class QR and 1-scan class
 * linking. Until now a class code was copy-only: there was no QR
 * anywhere for a class code, and no deep link that lands a student
 * on the join flow — `?join=CODE` is the Battle Arena lobby join
 * (lib/multiplayer.ts), so a class code encoded into it would land
 * the student in the Arena, not in a class.
 *
 * The deep link is `/?section=tasks&classCode=ALGEBRA-P2`: the Hub
 * opens My Tasks with the Join Class dialog pre-filled (the student
 * still taps Join themselves — scanning never auto-joins, and the
 * join route still requires a school membership at that code's
 * school, so a student who has not joined the school yet gets the
 * route's honest reason instead of a silent join).
 *
 * Pure logic, no Supabase, no React — same convention as
 * lib/classCodes.ts.
 */

import { normalizeClassCode } from "./classCodes";

/** The query param that carries a class code into the Hub. */
export const CLASS_CODE_QUERY_PARAM = "classCode";

/**
 * The URL a class-code QR encodes: this site's origin +
 * ?section=tasks&classCode=CODE. Returns null when the code is not
 * a valid class code or the origin is not a usable http(s) URL —
 * a QR is never built from a bad code or a bad origin.
 */
export function buildClassJoinUrl(
  origin: string,
  code: string,
): string | null {
  const normalized = normalizeClassCode(code);
  if (!normalized) return null;
  let cleanOrigin: string;
  try {
    const url = new URL(origin);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    cleanOrigin = url.origin;
  } catch {
    return null;
  }
  return `${cleanOrigin}/?section=tasks&${CLASS_CODE_QUERY_PARAM}=${encodeURIComponent(normalized)}`;
}

/**
 * Read a `classCode` query value the way the Hub does: normalise
 * it as a class code, or null when it is missing or not a valid
 * code — an unknown value is ignored, never passed to the join
 * dialog as-is.
 */
export function classCodeFromQueryParam(
  value: string | null | undefined,
): string | null {
  if (typeof value !== "string") return null;
  return normalizeClassCode(value);
}
