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
