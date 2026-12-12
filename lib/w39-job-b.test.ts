/**
 * Wave 39 Job B tests (Dec 12 2026) — student portal blocking.
 *
 * The Dec 11 preview check found a student account still seeing
 * the profile modal's "TEACHER / CLASSROOM — Classroom" section
 * and an enabled Teacher site-version switch, and direct visits
 * to /teacher, /school-admin, /admin and /tech landing on join /
 * no-membership / founder-index pages instead of redirecting to
 * the Study Hub. Root cause: Wave 38 only recognised a student
 * whose approved membership or onboarding role literally said
 * "student" — a fresh student account has neither.
 *
 * These tests pin the shared classification
 * (lib/portalGuard.ts classifyPortalAccount), the direct-URL
 * redirect decision, the version-switcher options, the portal
 * link visibility, and the wiring of every surface that uses
 * them. Run: npx tsx lib/w39-job-b.test.ts
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  canSeeFounderAdminLink,
  canSeeTeacherPortalLinks,
  classifyPortalAccount,
  portalRedirectForAccount,
  visibleVersionSwitchOptions,
  type PortalAccountSignals,
} from "./portalGuard";

const HERE = dirname(fileURLToPath(import.meta.url));
const read = (...parts: string[]) =>
  readFileSync(join(HERE, "..", ...parts), "utf8");

let passed = 0;
function check(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`ok - ${name}`);
  } catch (e) {
    console.error(`FAIL - ${name}\n  ${(e as Error).message}`);
    process.exitCode = 1;
  }
}

const PORTALS = [
  "/teacher",
  "/school-admin",
  "/school-admin/executive",
  "/tech",
  "/school-admin/tech",
  "/admin",
  "/admin/outreach",
];

// The exact account shape from the preview check: signed in,
// signals settled, no membership row anywhere, no onboarding
// role, no stored site version.
const FRESH_STUDENT: PortalAccountSignals = {
  signedIn: true,
  signalsSettled: true,
  memberships: [],
  membershipRole: null,
  onboardingRole: null,
  storedSiteVersion: null,
  onboardingCompleted: false,
};

check("fresh no-signal student classifies as settled-student", () => {
  assert.strictEqual(classifyPortalAccount(FRESH_STUDENT), "settled-student");
  // Completed-as-individual and skipped-setup are both learners.
  assert.strictEqual(
    classifyPortalAccount({ ...FRESH_STUDENT, onboardingCompleted: true }),
    "settled-student",
  );
  assert.strictEqual(
    classifyPortalAccount({ ...FRESH_STUDENT, onboardingCompleted: null }),
    "settled-student",
  );
});

check("every student signal shape classifies as settled-student", () => {
  const shapes: PortalAccountSignals[] = [
    { memberships: [{ role: "student", status: "approved" }] },
    { membershipRole: "student" },
    { onboardingRole: "student" },
    { storedSiteVersion: "student" },
    { storedSiteVersion: "free" },
    // Student onboarding vetoes a stored Teacher version.
    { onboardingRole: "student", storedSiteVersion: "teacher" },
    // Approved student membership vetoes staff onboarding/version.
    {
      memberships: [{ role: "student", status: "approved" }],
      onboardingRole: "teacher",
      storedSiteVersion: "teacher",
    },
  ];
  for (const shape of shapes) {
    assert.strictEqual(
      classifyPortalAccount({ signedIn: true, signalsSettled: true, ...shape }),
      "settled-student",
      JSON.stringify(shape),
    );
  }
});

check("approved staff keep their portal, whatever else the account says", () => {
  for (const role of ["teacher", "school_admin", "tech_department"]) {
    assert.strictEqual(
      classifyPortalAccount({
        signedIn: true,
        signalsSettled: true,
        memberships: [{ role, status: "approved" }],
        // A teacher previewing the student version stays staff.
        storedSiteVersion: "student",
        onboardingRole: "student",
      }),
      "approved-staff",
      role,
    );
  }
  // Approved staff at another school + student member here.
  assert.strictEqual(
    classifyPortalAccount({
      signedIn: true,
      signalsSettled: true,
      memberships: [
        { role: "student", status: "approved" },
        { role: "teacher", status: "approved" },
      ],
    }),
    "approved-staff",
  );
  // Modal shape: approved membershipRole prop alone.
  assert.strictEqual(
    classifyPortalAccount({ membershipRole: "teacher", signalsSettled: true }),
    "approved-staff",
  );
});

check("pending staff see the waiting state, never a student redirect", () => {
  const pending: PortalAccountSignals = {
    signedIn: true,
    signalsSettled: true,
    memberships: [{ role: "teacher", status: "pending" }],
    // Student onboarding from before the request must not veto.
    onboardingRole: "student",
  };
  assert.strictEqual(classifyPortalAccount(pending), "pending-staff");
  assert.strictEqual(
    classifyPortalAccount({ pendingTeacher: true, signalsSettled: true }),
    "pending-staff",
  );
  for (const path of PORTALS) {
    assert.strictEqual(portalRedirectForAccount(path, pending), null, path);
  }
});

check("staff-intent keeps the join/request flow on a direct URL", () => {
  const shapes: PortalAccountSignals[] = [
    { memberships: [], onboardingRole: "teacher" },
    { memberships: [], onboardingRole: "administration" },
    { memberships: [], onboardingRole: "tech_department" },
    { memberships: [], storedSiteVersion: "teacher" },
    { memberships: [{ role: "teacher", status: "rejected" }] },
  ];
  for (const shape of shapes) {
    const input = { signedIn: true, signalsSettled: true, ...shape };
    assert.strictEqual(classifyPortalAccount(input), "staff-intent", JSON.stringify(shape));
    assert.strictEqual(portalRedirectForAccount("/school-admin", input), null);
    assert.strictEqual(portalRedirectForAccount("/teacher", input), null);
  }
});

check("guest and unsettled accounts are never redirected", () => {
  assert.strictEqual(
    classifyPortalAccount({ signedIn: false, memberships: [] }),
    "guest",
  );
  // Still loading: no decision yet, even with student signals.
  assert.strictEqual(
    classifyPortalAccount({ ...FRESH_STUDENT, signalsSettled: false }),
    "unsettled",
  );
  // Membership read failed (null = unknown, not "none").
  assert.strictEqual(
    classifyPortalAccount({ ...FRESH_STUDENT, memberships: null }),
    "unsettled",
  );
  for (const path of PORTALS) {
    assert.strictEqual(
      portalRedirectForAccount(path, { signedIn: false }),
      null,
      path,
    );
    assert.strictEqual(
      portalRedirectForAccount(path, { ...FRESH_STUDENT, memberships: null }),
      null,
      path,
    );
  }
  // But an already-known approved/pending staff row decides even
  // while other signals load.
  assert.strictEqual(
    classifyPortalAccount({
      signedIn: true,
      signalsSettled: false,
      memberships: [{ role: "teacher", status: "approved" }],
    }),
    "approved-staff",
  );
});

check("settled student is redirected home from every portal URL", () => {
  for (const path of PORTALS) {
    assert.strictEqual(portalRedirectForAccount(path, FRESH_STUDENT), "/", path);
  }
  // Non-portal paths never redirect.
  for (const path of ["/", "/schools", "/schools-partner", "/tasks"]) {
    assert.strictEqual(portalRedirectForAccount(path, FRESH_STUDENT), null, path);
  }
});

check("explicit join intent reaches only the teacher-portal join flow", () => {
  assert.strictEqual(
    portalRedirectForAccount("/school-admin", FRESH_STUDENT, {
      explicitJoinIntent: true,
    }),
    null,
  );
  assert.strictEqual(
    portalRedirectForAccount("/teacher", FRESH_STUDENT, {
      explicitJoinIntent: true,
    }),
    null,
  );
  // No join flow exists on tech/executive/founder portals.
  for (const path of ["/tech", "/school-admin/tech", "/school-admin/executive", "/admin"]) {
    assert.strictEqual(
      portalRedirectForAccount(path, FRESH_STUDENT, { explicitJoinIntent: true }),
      "/",
      path,
    );
  }
});

check("founder passcode exempts /admin only", () => {
  assert.strictEqual(
    portalRedirectForAccount("/admin", FRESH_STUDENT, { founderAuthed: true }),
    null,
  );
  assert.strictEqual(
    portalRedirectForAccount("/admin/outreach", FRESH_STUDENT, {
      founderAuthed: true,
    }),
    null,
  );
  assert.strictEqual(
    portalRedirectForAccount("/school-admin", FRESH_STUDENT, {
      founderAuthed: true,
    }),
    "/",
  );
});

check("version switcher: Teacher only with a staff source", () => {
  const versions = ["student", "teacher", "free"] as const;
  // The preview-check account: no Teacher option.
  assert.deepStrictEqual(visibleVersionSwitchOptions(versions, FRESH_STUDENT), [
    "student",
    "free",
  ]);
  assert.deepStrictEqual(
    visibleVersionSwitchOptions(versions, { membershipRole: "student" }),
    ["student", "free"],
  );
  assert.deepStrictEqual(
    visibleVersionSwitchOptions(versions, { onboardingRole: "student" }),
    ["student", "free"],
  );
  // Pending teacher: waiting, no Teacher switch yet.
  assert.deepStrictEqual(
    visibleVersionSwitchOptions(versions, {
      pendingTeacher: true,
      onboardingRole: "teacher",
      signalsSettled: true,
    }),
    ["student", "free"],
  );
  // Still loading fails closed.
  assert.deepStrictEqual(
    visibleVersionSwitchOptions(versions, {
      membershipRole: "teacher",
      signalsSettled: false,
      memberships: null,
    }),
    ["student", "teacher", "free"],
    "approved staff row already known keeps Teacher",
  );
  assert.deepStrictEqual(
    visibleVersionSwitchOptions(versions, { signalsSettled: false }),
    ["student", "free"],
  );
  // Approved staff and staff-intent keep every option.
  assert.deepStrictEqual(
    visibleVersionSwitchOptions(versions, { membershipRole: "teacher" }),
    ["student", "teacher", "free"],
  );
  assert.deepStrictEqual(
    visibleVersionSwitchOptions(versions, {
      onboardingRole: "teacher",
      signalsSettled: true,
    }),
    ["student", "teacher", "free"],
  );
  assert.deepStrictEqual(
    visibleVersionSwitchOptions(versions, {
      storedSiteVersion: "teacher",
      signalsSettled: true,
    }),
    ["student", "teacher", "free"],
  );
});

check("portal links: hidden for students, shown for staff sources", () => {
  const base = { versionSettled: true };
  assert.strictEqual(canSeeTeacherPortalLinks({ ...base }), false);
  assert.strictEqual(
    canSeeTeacherPortalLinks({ ...base, onboardingRole: "student", storedSiteVersion: "teacher" }),
    false,
  );
  assert.strictEqual(
    canSeeTeacherPortalLinks({ ...base, membershipRole: "student", storedSiteVersion: "teacher" }),
    false,
  );
  assert.strictEqual(canSeeTeacherPortalLinks({ ...base, membershipRole: "teacher" }), true);
  assert.strictEqual(canSeeTeacherPortalLinks({ ...base, onboardingRole: "administration" }), true);
  assert.strictEqual(canSeeTeacherPortalLinks({ ...base, storedSiteVersion: "teacher" }), true);
  assert.strictEqual(
    canSeeTeacherPortalLinks({ ...base, membershipRole: "teacher", pendingTeacher: true }),
    false,
  );
  assert.strictEqual(canSeeFounderAdminLink({ ...base }), false);
  assert.strictEqual(canSeeFounderAdminLink({ ...base, membershipRole: "school_admin" }), true);
});

// --- Wiring pins: every surface uses the shared classification ---

check("AuthModal: section, switcher and switch guards use classification", () => {
  const modal = read("components", "AuthModal.tsx");
  assert.match(modal, /classifyPortalAccount\(portalAccountSignals\)/);
  assert.match(modal, /\{showTeacherClassroomSection && \(/);
  assert.match(
    modal,
    /visibleVersionSwitchOptions\(SITE_VERSIONS, portalAccountSignals\)/,
  );
  // Both the switcher button and the version-code path refuse a
  // non-staff account switching into Teacher.
  assert.strictEqual(
    modal.split("!canSwitchToTeacherVersion").length - 1,
    2,
  );
  // The old membership/onboarding-only student check is gone.
  assert.ok(!modal.includes("isStudentRole(membershipRole)"));
});

check("portal pages classify from ALL memberships and redirect", () => {
  for (const page of [
    ["app", "school-admin", "page.tsx"],
    ["app", "school-admin", "tech", "page.tsx"],
    ["app", "school-admin", "executive", "page.tsx"],
  ]) {
    const src = read(...page);
    assert.match(src, /listMySchoolMemberships\(/, page.join("/"));
    assert.match(src, /portalRedirectForAccount\(/, page.join("/"));
    assert.match(src, /router\.replace\(portalRedirect\)/, page.join("/"));
    assert.ok(!src.includes("studentRedirectForPath"), page.join("/"));
  }
  // Tech/executive: pending/declined status branch before the
  // role-only permission gate.
  for (const page of [
    ["app", "school-admin", "tech", "page.tsx"],
    ["app", "school-admin", "executive", "page.tsx"],
  ]) {
    const src = read(...page);
    assert.ok(
      src.indexOf('membership.status !== "approved"') <
        src.indexOf("hasSchoolPermission(membership.role"),
      page.join("/"),
    );
  }
});

check("teacher portal: explicit join intent is the only learner exception", () => {
  const page = read("app", "school-admin", "page.tsx");
  assert.match(page, /explicitJoinIntent: joinIntent/);
  assert.match(page, /get\("join"\) === "1"/);
  const schools = read("app", "schools", "page.tsx");
  assert.match(schools, /href="\/school-admin\?join=1"/);
  const alias = read("app", "teacher", "page.tsx");
  assert.match(alias, /\/school-admin\?join=1/);
});

check("founder admin: layout guard with passcode exemption", () => {
  const layout = read("app", "admin", "layout.tsx");
  assert.match(layout, /portalRedirectForAccount\(/);
  assert.match(layout, /listMySchoolMemberships\(/);
  assert.match(layout, /\/api\/outreach\/auth/);
  assert.match(layout, /founderAuthed/);
  // The index itself no longer carries the weaker Wave 38 check.
  const index = read("app", "admin", "page.tsx");
  assert.ok(!index.includes("isStudentRole"));
});

console.log(`\n${passed} wave-39 job-b checks passed`);
