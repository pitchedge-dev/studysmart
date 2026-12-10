/**
 * Access codes + version toggle (Wave 6, Dec 5 2026).
 *
 * HONEST LIMIT — READ THIS FIRST: these codes are a lightweight
 * owner gate / convenience, NOT real authentication. The four codes
 * below ship in the client bundle (anyone who opens DevTools can
 * read them), so they must never be treated as a security boundary.
 * Teacher access is still governed by school membership and roles
 * in the Educator Portal — a code only switches which view this
 * account sees; it grants no classroom, no student data, and no
 * admin rights. The toggle-unlock code only reveals a switcher in
 * the Account modal. If a code ever leaks, rotate it here and tell
 * the owner — no other change is needed.
 *
 * The codes:
 *   - one per site version (teacher / student / free): entering a
 *     version code in Account info switches straight to that
 *     version (and unlocks the switcher, since the holder clearly
 *     knows a code).
 *   - one toggle-unlock code: entered in Account info, it reveals
 *     the Student / Teacher / Free switcher without switching.
 *
 * Teacher version = the /school-admin Educator Portal. Student
 * version = the main app. Free version = the existing Free-plan
 * experience of the main app — there is NO separate free site.
 *
 * Comparison is constant-time in structure (no early exit: every
 * character is compared and the result is combined at the end),
 * matching the outreach passcode pattern in lib/outreachAuth.ts —
 * except that runs server-side with node:crypto, while this module
 * also runs in the browser, so it uses a plain synchronous compare
 * instead of timingSafeEqual. Again: the codes are in the bundle,
 * so this is hygiene, not a security claim.
 */

import type { OnboardingRole } from "./roleCodes";

export type SiteVersion = "student" | "teacher" | "free";

/** The three site versions, in switcher order. */
export const SITE_VERSIONS: SiteVersion[] = ["student", "teacher", "free"];

/** Human-typable version codes (WORD-WORD-4DIGITS). Distinct on
 *  purpose — a typo in one must never accidentally match another. */
export const ACCESS_CODE_TEACHER = "TEACH-ROCKET-4821";
export const ACCESS_CODE_STUDENT = "LEARN-ORBIT-7395";
export const ACCESS_CODE_FREE = "FREE-COMET-2618";

/** Unlocks the version switcher in Account info without switching. */
export const VERSION_TOGGLE_UNLOCK_CODE = "SWITCH-KEY-9054";

/** The version code for each version, for lookups and tests. */
export const ACCESS_CODES_BY_VERSION: Record<SiteVersion, string> = {
  teacher: ACCESS_CODE_TEACHER,
  student: ACCESS_CODE_STUDENT,
  free: ACCESS_CODE_FREE,
};

/** Short label shown in the switcher and the nav affordance. */
export const SITE_VERSION_LABELS: Record<SiteVersion, string> = {
  student: "Student",
  teacher: "Teacher",
  free: "Free",
};

/** One line per version, shown under the switcher in Account info. */
export const SITE_VERSION_DESCRIPTIONS: Record<SiteVersion, string> = {
  student: "The main StudySMART app.",
  teacher: "The Educator Portal (/school-admin).",
  free: "The same app on the Free plan — there is no separate free site.",
};

/** True for the three shipped versions; anything else (including
 *  a stale value from before migration 0035) is not a version. */
export function isSiteVersion(value: unknown): value is SiteVersion {
  return (
    value === "student" || value === "teacher" || value === "free"
  );
}

/** The version an account's school role implies (Wave 19 Job C):
 *  every school-side role (teacher, administration, tech) uses
 *  the Educator Portal version; students use the main app. Null
 *  when the account has no school role at all (an individual
 *  learner) — the caller then falls through to the device mirror
 *  and the student default, exactly as before.
 *
 *  Wave 27 Job C — the role words here must be the REAL ones.
 *  Onboarding roles are "student" | "teacher" | "administration" |
 *  "tech_department" (lib/roleCodes.ts) and membership roles are
 *  "school_admin" | "teacher" | "student" | "tech_department"
 *  (lib/school.ts). The old check only matched "teacher" | "admin"
 *  | "tech" — "administration", "tech_department" and
 *  "school_admin" all fell through to null, so an approved School
 *  Admin (whose role is "administration" on the profile, or
 *  "school_admin" on the membership) read the device mirror and
 *  showed "Student" — the Dec 9 re-test's School Admin badge.
 *  The legacy "admin" / "tech" words stay accepted so an older
 *  stored value still resolves instead of stranding the account. */
export function siteVersionForRole(
  role: OnboardingRole | string | null | undefined,
): SiteVersion | null {
  if (
    role === "teacher" ||
    role === "administration" ||
    role === "school_admin" ||
    role === "tech_department" ||
    role === "admin" ||
    role === "tech"
  ) {
    return "teacher";
  }
  if (role === "student") return "student";
  return null;
}

/** Resolve a stored profile value to a version. Null / unknown /
 *  missing values mean "student" — the main app is the default and
 *  nobody is ever stranded on a version that does not exist. */
export function resolveSiteVersion(value: unknown): SiteVersion {
  return isSiteVersion(value) ? value : "student";
}

/** Normalise a code as typed: trim stray spaces, upper-case.
 *  The codes are case-insensitive on purpose — a phone keyboard
 *  that capitalises the first letter must still work. */
export function normalizeAccessCode(input: string): string {
  return input.trim().toUpperCase();
}

/**
 * Constant-time-in-structure string compare: no early exit, every
 * character position is folded into one accumulator and the verdict
 * is read only at the end. (See the header note: the codes ship in
 * the bundle, so this is hygiene, not a security boundary.)
 */
export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Which version a code unlocks, or null when it matches none of the
 * three version codes. Accepts surrounding whitespace and any case.
 */
export function versionForAccessCode(input: string): SiteVersion | null {
  const code = normalizeAccessCode(input);
  if (!code) return null;
  for (const version of SITE_VERSIONS) {
    if (constantTimeEqual(code, ACCESS_CODES_BY_VERSION[version])) {
      return version;
    }
  }
  return null;
}

/** True when the input is the toggle-unlock code (any case, trimmed). */
export function isToggleUnlockCode(input: string): boolean {
  const code = normalizeAccessCode(input);
  if (!code) return false;
  return constantTimeEqual(code, VERSION_TOGGLE_UNLOCK_CODE);
}

/** What an entered code does in Account info. */
export type EnteredCodeResult =
  | { kind: "version"; version: SiteVersion }
  | { kind: "unlock" }
  | { kind: "invalid" };

/**
 * Resolve one code entry: a version code switches straight to that
 * version (and unlocks the switcher); the unlock code only reveals
 * the switcher; anything else is invalid. Version codes are checked
 * first, so a code can never be both.
 */
export function resolveEnteredCode(input: string): EnteredCodeResult {
  const version = versionForAccessCode(input);
  if (version) return { kind: "version", version };
  if (isToggleUnlockCode(input)) return { kind: "unlock" };
  return { kind: "invalid" };
}

/** The route a version lives on. Student and free are the main app
 *  ("/"); teacher is the Educator Portal. */
export function routeForVersion(version: SiteVersion): string {
  return version === "teacher" ? "/school-admin" : "/";
}

/**
 * Where a version switch lands from the current page, or null when
 * already on the target version's home (Wave 7). Switching must
 * ALWAYS navigate to the target version's home — the old code only
 * navigated to teacher, so switching back to Student from the
 * portal changed the modal text and left the user on /school-admin.
 * Student <-> free is a same-route state change (both "/"), so it
 * returns null and only the stored version changes. Any other
 * current path (a guide page, a deep link) also navigates to the
 * version's home.
 */
export function routeAfterVersionSwitch(
  currentPathname: string,
  targetVersion: SiteVersion,
): string | null {
  const target = routeForVersion(targetVersion);
  return currentPathname === target ? null : target;
}

// ---------------------------------------------------------------------------
// Device fallback storage (migration 0035 not applied yet)
// ---------------------------------------------------------------------------
//
// The toggle choice persists per account in the profiles table
// (site_version + version_toggle_unlocked, migration 0035). Until
// that migration is applied live, the app degrades gracefully: the
// choice is kept in localStorage on this device only, and the
// Account modal says so honestly. Nothing here is a second source
// of truth once the columns exist — the profile always wins.

export const SITE_VERSION_STORAGE_KEY = "studysmart_site_version";
export const VERSION_TOGGLE_UNLOCKED_STORAGE_KEY =
  "studysmart_version_toggle_unlocked";

function safeLocalStorage(): Storage | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

/** The version saved on this device (fallback only), or null. */
export function readStoredSiteVersion(): SiteVersion | null {
  const storage = safeLocalStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(SITE_VERSION_STORAGE_KEY);
    return isSiteVersion(raw) ? raw : null;
  } catch {
    return null;
  }
}

/** Save the version on this device (fallback only). */
export function storeSiteVersionLocally(version: SiteVersion): void {
  const storage = safeLocalStorage();
  if (!storage) return;
  try {
    storage.setItem(SITE_VERSION_STORAGE_KEY, version);
  } catch {
    // Private mode / full storage: the switch still works for this
    // session; it just does not survive a reload. Nothing to report.
  }
}

/** Whether the switcher was unlocked on this device (fallback only). */
export function readStoredToggleUnlocked(): boolean {
  const storage = safeLocalStorage();
  if (!storage) return false;
  try {
    return storage.getItem(VERSION_TOGGLE_UNLOCKED_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

/** Remember the unlock on this device (fallback only). */
export function storeToggleUnlockedLocally(): void {
  const storage = safeLocalStorage();
  if (!storage) return;
  try {
    storage.setItem(VERSION_TOGGLE_UNLOCKED_STORAGE_KEY, "1");
  } catch {
    // Same as above: the switcher still works for this session.
  }
}

// ---------------------------------------------------------------------------
// Effective reads — one path for both surfaces (Wave 7)
// ---------------------------------------------------------------------------
//
// The profile columns (migration 0035) are the source of truth; the
// per-device localStorage mirror is only a fallback for a profile
// that does not carry the columns yet (migration unapplied, or a
// read that selected a narrower set). Both surfaces — the main app
// and the Educator Portal mount the same AuthModal — must call these
// helpers, never read profile-or-storage inline, so the two surfaces
// can never disagree again about the version or the unlock.

/** Minimal shape the helpers need: a profile row, or null. A profile
 *  that lacks the version columns entirely (a narrow select) behaves
 *  exactly like a missing profile — the device fallback applies. */
export type ProfileVersionFields = {
  site_version?: SiteVersion | string | null;
  version_toggle_unlocked?: boolean | null;
} | null | undefined;

/** The version this account uses: the profile wins; otherwise the
 *  version stored on this device; otherwise student.
 *
 *  Wave 19 Job C — the account's actual school role sits between
 *  the stored choice and the device mirror: an explicit choice on
 *  the profile still wins (a teacher who switched to Student keeps
 *  Student), but an account that never chose — the role-code path
 *  never wrote site_version — now reads its role instead of the
 *  device's mirror. The mirror is per-device and shared by every
 *  account on the browser, so it was the flip: a teacher-role
 *  account read "Teacher" while the mirror said teacher and
 *  "Student" the moment another account (or a fresh device) left
 *  it saying student. The role is per-account and written by the
 *  same server flow that writes the membership, so it cannot flip
 *  between sessions.
 *
 *  Wave 27 Job C — the approved school-membership role is a third
 *  per-account source, after the onboarding role: an account can
 *  hold an approved membership (e.g. the School Admin who created
 *  the school — registerSchool writes school_memberships, never
 *  profiles.onboarding_school_role) while the onboarding columns
 *  are null. The membership role is the same account's own role,
 *  so it outranks the shared device mirror exactly like the
 *  onboarding role does. */
export function resolveEffectiveSiteVersion(
  profile: ProfileVersionFields,
  role?: OnboardingRole | string | null,
  membershipRole?: OnboardingRole | string | null,
): SiteVersion {
  return (
    resolveKnownSiteVersion(profile, role, membershipRole, true) ??
    readStoredSiteVersion() ??
    "student"
  );
}

/** The version this account uses, or null while it is NOT YET
 *  KNOWN (Wave 27 Job C): the caller must show a neutral loading
 *  state, never a guessed version, until the per-account sources
 *  have reported. A stored profile choice or a role from either
 *  source resolves immediately — no waiting on the slowest source.
 *  Only when no per-account source says anything does
 *  `roleSourcesSettled` matter: false means a source is still in
 *  flight (the onboarding read, or school detection for the
 *  membership role) and the answer is null; true means every
 *  source reported "nothing" — a genuine individual learner — and
 *  the device mirror / student default applies. */
export function resolveKnownSiteVersion(
  profile: ProfileVersionFields,
  role?: OnboardingRole | string | null,
  membershipRole?: OnboardingRole | string | null,
  roleSourcesSettled?: boolean,
): SiteVersion | null {
  if (profile?.site_version) {
    return resolveSiteVersion(profile.site_version);
  }
  const fromRole =
    siteVersionForRole(role) ?? siteVersionForRole(membershipRole);
  if (fromRole) return fromRole;
  if (!roleSourcesSettled) return null;
  return readStoredSiteVersion() ?? "student";
}

/**
 * Wave 31 Job F — the version a SURFACE may display, with the
 * device-mirror fallback gated on the account's setup being
 * DECIDED. resolveKnownSiteVersion above falls back to the shared
 * device mirror (and the "student" default) once every role source
 * has settled with no role — but "settled with no role" is also
 * the exact state of a JUST-CREATED teacher-to-be whose onboarding
 * is still open: no profile choice, no onboarding role, no
 * membership yet, detection settled on "waiting-for-choice". The
 * Dec 10 re-test saw that account's modal flash "You are on the
 * Student version" from the mirror while it was still loading /
 * setting up. The mirror is the shared browser's, not this
 * account's — it must never speak for an account whose setup is
 * still open. So: a per-account source (stored choice, onboarding
 * role, membership role) always wins; with none, an open setup
 * (`onboardingSetupOpen === true`: onboarding incomplete and not
 * skipped/dismissed) answers null — loading, never a guess; and
 * only a decided setup (onboarding complete, or skipped — an
 * individual learner either way) or a legacy caller that passes
 * nothing (`undefined`, the old behaviour) falls back to the
 * mirror / student default.
 */
export function resolveDisplaySiteVersion(
  profile: ProfileVersionFields,
  role?: OnboardingRole | string | null,
  membershipRole?: OnboardingRole | string | null,
  roleSourcesSettled?: boolean,
  onboardingSetupOpen?: boolean,
): SiteVersion | null {
  const perAccount = resolveKnownSiteVersion(
    profile,
    role,
    membershipRole,
    false,
  );
  if (perAccount) return perAccount;
  if (onboardingSetupOpen === true) return null;
  return resolveKnownSiteVersion(profile, role, membershipRole, roleSourcesSettled);
}

// ---------------------------------------------------------------------------
// Account modal display (Wave 29 Job B)
// ---------------------------------------------------------------------------
//
// The modal used to render its version line from `currentVersion`
// state, which only an open effect syncs from the props — so the
// first paint after the modal opened (or after the signed-in user
// changed while it was open) showed whatever a PREVIOUS open /
// previous account left behind, and the Plan & billing block
// rendered its Free copy whenever `schoolPlanName` was merely
// absent — including while school detection was still in flight.
// The Dec 9 re-test's School Admin saw exactly that: "You are on
// the Student version" + Free copy, briefly, before the props
// settled to Teacher + School Plan.
//
// The display is therefore derived at RENDER time from the props
// for the CURRENT user, never from state alone — the helpers below
// are the pure, unit-tested seam (lib/w29-job-b.test.ts). The
// modal's state still exists (the switcher writes it optimistically
// before the profile refresh lands), but it is trusted only while
// it belongs to this user; anything else falls through to the
// fresh prop derivation, and an unsettled version renders null
// ("Loading your version…"), never a guessed version.

/** The modal's version state, tagged with the user it was resolved
 *  for — a version resolved for another account must never render
 *  for this one, even for one paint. */
export type ModalVersionState = {
  version: SiteVersion | null;
  userId: string | null;
};

/** The version the Account modal may display on this render, or
 *  null while it is NOT YET KNOWN for this user. `versionSettled`
 *  is the caller's signal (the home page's `versionReady`, the
 *  portals' profile + membership load) that every per-account role
 *  source has reported for this user. While false the answer is
 *  null no matter what the device mirror or stale state says.
 *  Once settled, the modal's own state wins only when it belongs
 *  to this user (the switcher's optimistic choice, or the open
 *  effect's sync); otherwise the fresh prop derivation wins, so a
 *  stale "student" from a previous account can never flash.
 *
 *  Wave 31 Job F — `onboardingSetupOpen`: the fallthrough now
 *  goes through resolveDisplaySiteVersion, so an account whose
 *  setup is still open (onboarding incomplete, not skipped) and
 *  which has NO per-account version source never reads the shared
 *  device mirror — it renders null ("Loading your version…") until
 *  its own role lands. `undefined` (legacy callers, e.g. the
 *  portal modal, which does not track onboarding) keeps the old
 *  mirror fallback. */
export function resolveModalDisplayVersion(
  userId: string | null,
  versionSettled: boolean,
  state: ModalVersionState,
  profile: ProfileVersionFields,
  role?: OnboardingRole | string | null,
  membershipRole?: OnboardingRole | string | null,
  onboardingSetupOpen?: boolean,
): SiteVersion | null {
  if (userId === null || !versionSettled) return null;
  if (state.userId === userId && state.version !== null) {
    return state.version;
  }
  return resolveDisplaySiteVersion(
    profile,
    role,
    membershipRole,
    true,
    onboardingSetupOpen,
  );
}

/**
 * Wave 31 Job F — whether the Account modal may offer the
 * "Teacher Portal" link. The old gate (`membershipRole !==
 * "student"`) was true whenever the membership role was merely
 * ABSENT — still loading, or no membership at all — so students
 * saw the link flash in the auto-opened modal until detection
 * landed their "student" role, and individual learners (no
 * membership ever) saw it permanently. The link is offered only
 * once the version is settled AND a per-account source actually
 * says teacher: the approved membership role, the onboarding role
 * (a teacher whose membership is still pending), or an explicit
 * Teacher choice stored ON THIS ACCOUNT (profile.site_version —
 * a version-code switch). A student, an individual learner, and
 * any account whose role is still unknown all see no link — the
 * portal's own role gate is still the real enforcement; this just
 * stops advertising a door the account cannot use, even for one
 * frame.
 *
 * Wave 32 Job F — the third source is deliberately the STORED
 * per-account choice, never the resolved display version: the
 * resolved version falls back to the shared device mirror
 * (studysmart_site_version) for a decided account with no
 * per-account source, and that mirror is the whole browser's,
 * not this account's — a teacher switching versions on this
 * device writes "teacher" there, and the next account (a student
 * or an individual learner) would inherit it and see the link.
 * Callers must pass profile.site_version, never displayVersion.
 */
export function shouldShowTeacherPortalLink(input: {
  membershipRole?: OnboardingRole | string | null;
  onboardingRole?: OnboardingRole | string | null;
  /** The account's own stored version choice (profile.site_version).
   *  Never the resolved display version — that can come from the
   *  shared device mirror. */
  storedSiteVersion?: SiteVersion | null;
  versionSettled: boolean;
}): boolean {
  if (!input.versionSettled) return false;
  // Wave 32 Job F — the approved membership role VETOES the link:
  // a student member whose stored choice says Teacher (a version
  // switch, or a stale mirror-era choice) is still a student, and
  // the portal blocks students — offering the link advertises a
  // door they cannot use. The veto is the membership only, never
  // the onboarding role: a teacher whose onboarding columns still
  // say "student" (completed onboarding as a student, then
  // verified a teacher code) keeps the link — the membership is
  // the approved record, the columns are stale.
  if (siteVersionForRole(input.membershipRole) === "student") return false;
  return (
    siteVersionForRole(input.membershipRole) === "teacher" ||
    siteVersionForRole(input.onboardingRole) === "teacher" ||
    input.storedSiteVersion === "teacher"
  );
}

/** Which Plan & billing copy the Account modal may show. The
 *  school-plan name is tri-state: `undefined` means the plan
 *  source is still loading (school detection in flight — show a
 *  loading line, never the Free copy), `null` means detection has
 *  settled with no School Plan behind the account (the Free copy
 *  is then the honest one), and a name means a School Plan covers
 *  the account. A blank name is treated like no plan — it must
 *  never render a "School Plan — " line with nothing after it. */
export type AccountPlanDisplay = "loading" | "school" | "free";

export function resolveAccountPlanDisplay(
  schoolPlanName: string | null | undefined,
): AccountPlanDisplay {
  if (schoolPlanName === undefined) return "loading";
  if (schoolPlanName === null || schoolPlanName === "") return "free";
  return "school";
}

/** Whether the version switcher is unlocked for this account: the
 *  profile wins; otherwise the unlock stored on this device. */
export function resolveEffectiveToggleUnlocked(
  profile: ProfileVersionFields,
): boolean {
  return profile?.version_toggle_unlocked ?? readStoredToggleUnlocked();
}
