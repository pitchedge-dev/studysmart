/**
 * Logic tests for the Wave 27 Job C version fixes (lib/accessCodes.ts).
 *
 * Run: npx tsx lib/w27-job-c.test.ts
 * (Plain node:assert, no test runner, no network, no DB — same
 * convention as the other lib/*.test.ts files. Relative imports only.)
 *
 * Covered — the Dec 9 re-test's three version failures:
 *   (1) an approved School Admin read "Student" everywhere (badge /
 *       Account modal / Plan & billing): siteVersionForRole only
 *       matched the legacy words "admin" / "tech", never the real
 *       role words "administration" / "tech_department" /
 *       "school_admin", and the approved membership role was never
 *       fed into version resolution at all (registerSchool writes
 *       school_memberships, never profiles.onboarding_school_role).
 *   (2) the header pill flashed "Student" while the version was
 *       still resolving: the old gate passed while the role sources
 *       were still null, so the pill resolved from the shared device
 *       mirror. resolveKnownSiteVersion returns null while a source
 *       is still in flight, so the UI shows a neutral loading state
 *       instead of a guessed role.
 */

import assert from "node:assert";
import {
  SITE_VERSION_STORAGE_KEY,
  resolveEffectiveSiteVersion,
  resolveKnownSiteVersion,
  siteVersionForRole,
} from "./accessCodes";

// Node has no window, so the device store is stubbed on globalThis
// for these assertions only (same pattern as lib/accessCodes.test.ts).
function fakeStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
    clear: () => {
      map.clear();
    },
  };
}

const globalWithWindow = globalThis as { window?: unknown };

// ---------------------------------------------------------------------------
// siteVersionForRole — every real role word (Wave 27 Job C, failure 2)
// ---------------------------------------------------------------------------
//
// Onboarding roles (lib/roleCodes.ts) are "student" | "teacher" |
// "administration" | "tech_department"; membership roles
// (lib/school.ts) are "school_admin" | "teacher" | "student" |
// "tech_department". Every school-side word must read Teacher; the
// legacy "admin" / "tech" words stay accepted so an older stored
// value still resolves instead of stranding the account.

assert.equal(siteVersionForRole("teacher"), "teacher");
assert.equal(
  siteVersionForRole("administration"),
  "teacher",
  "administration (onboarding role) reads Teacher",
);
assert.equal(
  siteVersionForRole("school_admin"),
  "teacher",
  "school_admin (membership role) reads Teacher",
);
assert.equal(
  siteVersionForRole("tech_department"),
  "teacher",
  "tech_department reads Teacher",
);
assert.equal(siteVersionForRole("admin"), "teacher", "legacy admin");
assert.equal(siteVersionForRole("tech"), "teacher", "legacy tech");
assert.equal(siteVersionForRole("student"), "student");
assert.equal(siteVersionForRole(null), null);
assert.equal(siteVersionForRole(undefined), null);
assert.equal(siteVersionForRole("principal"), null);
assert.equal(siteVersionForRole(""), null);

// ---------------------------------------------------------------------------
// resolveEffectiveSiteVersion — the approved membership role
// (Wave 27 Job C, failure 2)
// ---------------------------------------------------------------------------
//
// The device mirror says "student" throughout (the shared browser
// left it there): an approved School Admin with no onboarding role
// must still read Teacher from the membership alone.

globalWithWindow.window = {
  localStorage: fakeStorage({ [SITE_VERSION_STORAGE_KEY]: "student" }),
};

assert.equal(
  resolveEffectiveSiteVersion(null, null, "school_admin"),
  "teacher",
  "approved School Admin membership reads Teacher with no onboarding role",
);
assert.equal(
  resolveEffectiveSiteVersion({}, null, "school_admin"),
  "teacher",
  "column-less profile + school_admin membership reads Teacher",
);
assert.equal(
  resolveEffectiveSiteVersion(null, "administration", null),
  "teacher",
  "administration onboarding role reads Teacher with no membership",
);
assert.equal(
  resolveEffectiveSiteVersion(null, null, "tech_department"),
  "teacher",
  "tech_department membership reads Teacher",
);
assert.equal(
  resolveEffectiveSiteVersion(null, null, "teacher"),
  "teacher",
  "teacher membership reads Teacher",
);
assert.equal(
  resolveEffectiveSiteVersion(null, "student", "school_admin"),
  "student",
  "onboarding role wins over the membership role when they conflict",
);
assert.equal(
  resolveEffectiveSiteVersion(null, "teacher", "student"),
  "teacher",
  "onboarding teacher wins over a student membership",
);
assert.equal(
  resolveEffectiveSiteVersion({ site_version: "student" }, null, "school_admin"),
  "student",
  "explicit stored choice still wins over the membership role",
);
assert.equal(
  resolveEffectiveSiteVersion({ site_version: "teacher" }, "student", null),
  "teacher",
  "explicit stored choice wins the other way too",
);
assert.equal(
  resolveEffectiveSiteVersion(null, "student", "student"),
  "student",
  "student everywhere reads Student",
);
assert.equal(
  resolveEffectiveSiteVersion(null, null, null),
  "student",
  "no role anywhere falls back to the device mirror",
);

// The mirror flip, pinned for the membership source too: device says
// "teacher" but the account is a student member — the membership role
// wins over the mirror, so a student never inherits a teacher's
// device value.
globalWithWindow.window = {
  localStorage: fakeStorage({ [SITE_VERSION_STORAGE_KEY]: "teacher" }),
};
assert.equal(
  resolveEffectiveSiteVersion(null, null, "student"),
  "student",
  "student membership beats a teacher device mirror",
);
assert.equal(
  resolveEffectiveSiteVersion(null, null, "school_admin"),
  "teacher",
  "school_admin membership beats a student device mirror",
);

// ---------------------------------------------------------------------------
// resolveKnownSiteVersion — never a guessed role while loading
// (Wave 27 Job C, failure 3)
// ---------------------------------------------------------------------------
//
// Null exactly while a per-account source is still in flight; a
// stored choice or a role from either source resolves immediately
// (no waiting on the slowest source); once every source has
// reported, a role-less account is a genuine individual learner and
// the mirror / student default is the true version, not a guess.

globalWithWindow.window = {
  localStorage: fakeStorage({ [SITE_VERSION_STORAGE_KEY]: "student" }),
};

// Nothing known, sources still in flight: null — the pill shows
// "Loading…" and the modal "Loading your version…", never "Student".
assert.equal(
  resolveKnownSiteVersion(null, null, null, false),
  null,
  "no role + unsettled = unknown, never a guessed Student",
);
assert.equal(
  resolveKnownSiteVersion({}, null, undefined, false),
  null,
  "column-less profile + unsettled = unknown",
);
assert.equal(
  resolveKnownSiteVersion(null, "principal", "principal", false),
  null,
  "unknown role words + unsettled = unknown, not the mirror",
);

// A stored choice resolves immediately — no waiting on detection.
assert.equal(
  resolveKnownSiteVersion({ site_version: "teacher" }, null, null, false),
  "teacher",
  "stored choice resolves while unsettled",
);
assert.equal(
  resolveKnownSiteVersion({ site_version: "free" }, null, null, false),
  "free",
  "stored free resolves while unsettled",
);

// A role from either source resolves immediately too.
assert.equal(
  resolveKnownSiteVersion(null, "administration", null, false),
  "teacher",
  "onboarding administration resolves while unsettled",
);
assert.equal(
  resolveKnownSiteVersion(null, null, "school_admin", false),
  "teacher",
  "membership school_admin resolves while unsettled",
);
assert.equal(
  resolveKnownSiteVersion(null, null, "tech_department", false),
  "teacher",
  "membership tech_department resolves while unsettled",
);
assert.equal(
  resolveKnownSiteVersion(null, "student", null, false),
  "student",
  "onboarding student resolves while unsettled",
);

// Once every source has reported with no role, the account is a
// genuine individual learner: the mirror / student default applies.
assert.equal(
  resolveKnownSiteVersion(null, null, null, true),
  "student",
  "settled with no role = student from the mirror",
);
assert.equal(
  resolveKnownSiteVersion(null, "principal", null, true),
  "student",
  "settled with an unknown role word = student, not a dead version",
);
assert.equal(
  resolveKnownSiteVersion({ site_version: "principal" }, null, null, false),
  "student",
  "invalid stored version resolves to student, never a dead version",
);

// Settled + mirror says teacher + no role: the mirror is the last
// word (an explicit device choice, e.g. a version code typed on
// this device before the profile columns existed).
globalWithWindow.window = {
  localStorage: fakeStorage({ [SITE_VERSION_STORAGE_KEY]: "teacher" }),
};
assert.equal(
  resolveKnownSiteVersion(null, null, null, true),
  "teacher",
  "settled with no role falls through to the device mirror",
);

// resolveEffectiveSiteVersion is the settled form of the same rule:
// with no role anywhere it reads the mirror, exactly as before.
assert.equal(
  resolveEffectiveSiteVersion(null, null, null),
  "teacher",
  "effective version (settled) reads the mirror with no role",
);
assert.equal(
  resolveEffectiveSiteVersion(null, null, "school_admin"),
  "teacher",
  "effective version reads the membership role over the mirror",
);

delete globalWithWindow.window;

console.log("w27-job-c: all assertions passed");
