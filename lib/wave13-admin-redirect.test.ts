/**
 * Logic tests for Wave 13 Fix 6: the once-per-sign-in admin
 * redirect fires without waiting for /api/school/detect.
 *
 * CAUSE (Dec 7 follow-up re-test): on the final sign-in the
 * redirect to /school-admin fired about a minute late, and on
 * three earlier sign-ins it had not fired before the tester
 * navigated away. The redirect waited on the full detection chain
 * — refreshAuth's sequential reads, then the /api/school/detect
 * server round trip, which cold-starts on the preview deployment.
 * For a user whose onboarding already recorded a school +
 * non-student role, the route is already determined by that role
 * (the detect route itself falls back to the onboarding role when
 * no membership exists), so the home page pushes as soon as the
 * flag is known to be pending.
 *
 * Run: npx tsx lib/wave13-admin-redirect.test.ts
 * (Plain node:assert, no test runner, no network — same convention
 * as the other lib/*.test.ts files. Relative imports only.)
 */
import assert from "node:assert";
import {
  earlyAdminRouteForPendingSignIn,
  isRejectedNonStudentMembership,
} from "./onboarding";

// An administration onboarding + a pending route fires at once,
// to the executive portal (the Dec 7 case: fresh admin).
assert.equal(
  earlyAdminRouteForPendingSignIn("administration", true),
  "/school-admin/executive",
  "admin + pending routes to the executive portal",
);
assert.equal(
  earlyAdminRouteForPendingSignIn("teacher", true),
  "/school-admin",
  "teacher + pending routes to /school-admin",
);
assert.equal(
  earlyAdminRouteForPendingSignIn("tech_department", true),
  "/school-admin/tech",
  "tech + pending routes to the tech portal",
);
// Students never route to a portal — they load the school home.
assert.equal(
  earlyAdminRouteForPendingSignIn("student", true),
  null,
  "student + pending: no early push",
);
// Not pending (a reload, or a return to the Hub) never fires.
assert.equal(
  earlyAdminRouteForPendingSignIn("administration", false),
  null,
  "admin + not pending: no early push",
);
assert.equal(
  earlyAdminRouteForPendingSignIn("teacher", false),
  null,
  "teacher + not pending: no early push",
);
// No onboarding role recorded — nothing to route on.
assert.equal(
  earlyAdminRouteForPendingSignIn(null, true),
  null,
  "no role + pending: no early push",
);

// The one case the early push must not fire for: an existing
// membership the school already rejected (non-student role) —
// detect returns "standard" for those users.
assert.equal(
  isRejectedNonStudentMembership({
    role: "teacher",
    status: "rejected",
  }),
  true,
  "rejected teacher blocks the early push",
);
assert.equal(
  isRejectedNonStudentMembership({
    role: "school_admin",
    status: "rejected",
  }),
  true,
  "rejected admin blocks the early push",
);
assert.equal(
  isRejectedNonStudentMembership({
    role: "student",
    status: "rejected",
  }),
  false,
  "a rejected STUDENT row does not block (students never route anyway)",
);
assert.equal(
  isRejectedNonStudentMembership({ role: "teacher", status: "approved" }),
  false,
  "approved teacher does not block",
);
assert.equal(
  isRejectedNonStudentMembership({ role: "teacher", status: "pending" }),
  false,
  "pending teacher does not block (the portal explains the wait)",
);
assert.equal(
  isRejectedNonStudentMembership(null),
  false,
  "no membership does not block",
);
assert.equal(
  isRejectedNonStudentMembership({ role: null, status: "rejected" }),
  false,
  "no role does not block",
);

console.log("lib/wave13-admin-redirect.test.ts: all checks passed");
