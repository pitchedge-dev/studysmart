/**
 * Home-page deep-link helpers (Wave 12, Dec 7 2026) — pure and
 * testable. The home page reads its query string with
 * window.location.search (not useSearchParams, which would force
 * a Suspense boundary on this client page), and these helpers are
 * the only place the raw values are interpreted.
 */

import { ALL_NAV_SECTIONS, type SectionId } from "./navGroups";

/**
 * The section a `?section=` deep link opens — e.g. /friends
 * redirects here as /?section=friends. Validated against the real
 * nav sections: an unknown value yields null and the home opens
 * on its default section instead of a blank or wrong one.
 */
export function sectionFromQueryParam(
  value: string | null | undefined,
): SectionId | null {
  if (typeof value !== "string") return null;
  const v = value.trim().toLowerCase();
  if ((ALL_NAV_SECTIONS as readonly string[]).includes(v)) {
    return v as SectionId;
  }
  return null;
}

/**
 * Drop one query param from a URL string, keeping every other
 * param, the path, and the hash. Used to clear `?role=` after the
 * trial deep link has been consumed, so a reload does not re-open
 * the make-an-account modal. An unparseable URL comes back
 * unchanged — the worst case is a reload re-opening the modal,
 * never a broken link.
 */
export function urlWithoutQueryParam(url: string, param: string): string {
  try {
    const u = new URL(url);
    u.searchParams.delete(param);
    return u.toString();
  } catch {
    return url;
  }
}
