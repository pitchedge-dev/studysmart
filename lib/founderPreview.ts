/**
 * Founder Preview states — pure logic (Wave 48 Part B, Dec 12 2026).
 *
 * The founder can flip a PREVIEW badge between the 7 ways people see
 * StudySMART (free / Scholar / family child / parent / teacher /
 * admin / tech) and jump to the route each role lands on.
 *
 * HARD RULE — preview is DISPLAY + NAVIGATION ONLY. The cookie below
 * grants NO entitlements, NO plan, NO role, and NO data access. It is
 * never read by any entitlement, plan, membership, or authorization
 * check, and it must stay that way: a forged preview cookie can only
 * change which badge the founder bar draws and which page the founder
 * is sent to. Real access still comes from the signed-in account and
 * its verified codes, exactly as before. The cookie can only be SET
 * through POST /api/admin/preview-state, which requires the founder
 * passcode cookie (lib/outreachAuth.ts isOutreachAuthed); the bar
 * renders nothing at all for anyone else.
 */

export const FOUNDER_PREVIEW_COOKIE = "studysmart_founder_preview";

/** Preview is a working session, not a login: 8 hours, then it lapses. */
export const FOUNDER_PREVIEW_COOKIE_MAX_AGE_SECONDS = 8 * 60 * 60;

export type FounderPreviewStateId =
  | "free"
  | "scholar"
  | "family-child"
  | "parent"
  | "teacher"
  | "admin"
  | "tech";

export type FounderPreviewState = {
  id: FounderPreviewStateId;
  label: string;
  /** Where switching to this state navigates the founder. */
  route: string;
  /** One-line reminder of what this view is (shown in the bar). */
  description: string;
};

/**
 * The 7 preview states, in bar order. Free / Scholar / family-child
 * all land on the student home ("/") — the PREVIEW badge is what
 * tells them apart, since preview never changes the account's real
 * plan. Parent / teacher / admin / tech land on their portals.
 */
export const FOUNDER_PREVIEW_STATES: readonly FounderPreviewState[] = [
  { id: "free", label: "Free", route: "/study-hub", description: "Free-plan student home" },
  { id: "scholar", label: "Scholar", route: "/study-hub", description: "Scholar-plan student home" },
  { id: "family-child", label: "Family Child", route: "/study-hub", description: "Family-plan child home" },
  { id: "parent", label: "Parent", route: "/parent-portal", description: "Parent Portal" },
  { id: "teacher", label: "Teacher", route: "/teacher", description: "Teacher / school-admin home" },
  { id: "admin", label: "Admin", route: "/school-admin", description: "School administration executive view" },
  { id: "tech", label: "Tech", route: "/tech-portal", description: "Tech department view" },
] as const;

export function isFounderPreviewState(
  value: unknown,
): value is FounderPreviewStateId {
  return (
    typeof value === "string" &&
    FOUNDER_PREVIEW_STATES.some((s) => s.id === value)
  );
}

export function previewStateById(
  id: FounderPreviewStateId,
): FounderPreviewState {
  // isFounderPreviewState guards every external value; the fallback
  // only covers a programming error, never user input.
  return FOUNDER_PREVIEW_STATES.find((s) => s.id === id) ?? FOUNDER_PREVIEW_STATES[0];
}

/** Route to navigate to when switching into a state. */
export function routeForPreviewState(id: FounderPreviewStateId): string {
  return previewStateById(id).route;
}

/**
 * Parse the preview cookie value. Anything that is not exactly one
 * of the 7 state ids reads as "no preview" (null) — a tampered or
 * stale cookie can never invent an eighth state.
 */
export function parsePreviewCookie(
  value: string | null | undefined,
): FounderPreviewStateId | null {
  return isFounderPreviewState(value) ? value : null;
}

/** Badge text for an active preview, e.g. "PREVIEW · Teacher". */
export function previewBadgeLabel(
  id: FounderPreviewStateId | null,
): string | null {
  if (!id) return null;
  return `PREVIEW · ${previewStateById(id).label}`;
}
