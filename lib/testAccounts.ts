// Wave 101 — test-account flag (Dec 27 2026).
//
// Test accounts stay fully usable for testing, but real accounts must
// never find or interact with them (and vice versa): friend search,
// friend requests, leaderboard, public profile/follow, Browse authors
// and squad invites all respect the boundary. Test <-> test and
// real <-> real are unaffected.
//
// Source of truth after migration 0111: profiles.is_test_account.
// Before it is applied, the username patterns below are the fallback,
// so the app hides test accounts either way. Patterns are anchored so
// ordinary words containing "test" (e.g. "greatest") are NOT flagged.

/** Real accounts that must never be flagged, whatever the patterns say. */
export const REAL_ACCOUNT_ALLOWLIST: ReadonlySet<string> = new Set([
  "samtourious",
  "mochi",
  "gus",
  "admin_boss",
  "olise",
  "quantum",
  "djcriversredwing",
]);

/** Known test usernames no pattern catches (accounts report Dec 27). */
export const EXPLICIT_TEST_USERNAMES: ReadonlySet<string> = new Set([
  "groupfriend",
  "w4546_12121705",
  "w51fix1213",
]);

const TEST_USERNAME_PATTERNS: readonly RegExp[] = [
  /^test/, // test1, testuser_a1, teststudent10, testteacher12...
  /grouptest/, // grouptest_a1129, grouptestedu...
  /^signup\d/, // signup89, signup19teacher...
  /^edustudent/, // edustudent1, edustudent1129
  /^edutest/, // edutest1129
  /\dtester$/, // alex83tester, maya85tester...
  /\dtest($|\d|_)/, // scholar13test, w51test1213...
];

/** True when a username matches a known test-account pattern. */
export function isTestUsername(
  username: string | null | undefined
): boolean {
  const u = (username ?? "").trim().toLowerCase();
  if (!u) return false;
  if (REAL_ACCOUNT_ALLOWLIST.has(u)) return false;
  if (EXPLICIT_TEST_USERNAMES.has(u)) return true;
  return TEST_USERNAME_PATTERNS.some((re) => re.test(u));
}

export type TestFlagLike = {
  username?: string | null;
  is_test_account?: boolean | null;
};

/**
 * Effective test status of a profile: the DB flag wins when present,
 * username patterns are the pre-migration fallback.
 */
export function isTestProfile(profile: TestFlagLike | null | undefined): boolean {
  if (!profile) return false;
  if (typeof profile.is_test_account === "boolean")
    return profile.is_test_account;
  return isTestUsername(profile.username);
}

/**
 * The boundary: interaction is allowed only within the same world.
 * Real <-> real yes, test <-> test yes, real <-> test never.
 */
export function canInteractAcrossTestBoundary(
  viewerIsTest: boolean,
  targetIsTest: boolean
): boolean {
  return viewerIsTest === targetIsTest;
}

/** Keep only profiles the viewer is allowed to see/interact with. */
export function filterVisibleToViewer<T extends TestFlagLike>(
  profiles: T[],
  viewerIsTest: boolean
): T[] {
  return profiles.filter((p) =>
    canInteractAcrossTestBoundary(viewerIsTest, isTestProfile(p))
  );
}

export const TEST_BOUNDARY_MESSAGE =
  "That account can't be added as a friend.";
