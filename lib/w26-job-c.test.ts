/**
 * Logic tests for the Wave 26 Job C /?role= handoff hardening
 * (lib/onboarding.ts).
 *
 * Run: npx tsx lib/w26-job-c.test.ts
 * (Plain node:assert, no test runner, no network — same convention
 * as the other lib/*.test.ts files. Relative imports only.)
 *
 * Covered: the post-sign-up wizard's role resolution with the
 * verified-code handoff as a fourth source
 * (resolvePostAuthLinkedRole), the role-matched code pre-fill
 * (verifiedCodeForRole), and the role-aware clear on a manual
 * role re-pick (clearVerifiedTrialCodeUnlessRole).
 *
 * The Dec 9 re-test's teacher failure, replayed with the real
 * storage helpers: /?role=teacher verifies TEST-TEACHER-1002
 * pre-auth, both handoffs are saved, the account is created —
 * and the sign-in burst's sign-out cleanup wipes the stored
 * copies and the trialRole state (the wizard showed "ask" with
 * an empty code box, while the signup modal had shown "already
 * checked"). The page's in-memory verified code is the one copy
 * that cleanup never touches, so the wizard must recover the
 * role AND the code from it. The student path (nothing wiped)
 * must keep working exactly as before.
 */
import assert from "node:assert";
import {
  clearTrialRoleLocally,
  clearTrialRoleOnSessionLoss,
  clearVerifiedTrialCodeLocally,
  clearVerifiedTrialCodeOnSessionLoss,
  clearVerifiedTrialCodeUnlessRole,
  readTrialRoleLocally,
  readVerifiedTrialCodeLocally,
  resolveLinkedRole,
  resolvePostAuthLinkedRole,
  saveTrialRoleLocally,
  saveVerifiedTrialCodeLocally,
  verifiedCodeForRole,
  type OnboardingChoiceStorage,
  type VerifiedTrialCode,
} from "./onboarding";

function memoryStorage(): OnboardingChoiceStorage & {
  dump: () => Record<string, string>;
} {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
    dump: () => Object.fromEntries(map),
  };
}

// ---------------------------------------------------------------------------
// resolvePostAuthLinkedRole precedence: prop > stored > verified > URL.
// ---------------------------------------------------------------------------

assert.equal(
  resolvePostAuthLinkedRole("student", "teacher", "administration", "tech_department"),
  "student",
  "w26: prop wins over stored, verified and URL"
);
assert.equal(
  resolvePostAuthLinkedRole(undefined, "teacher", "administration", "tech_department"),
  "teacher",
  "w26: stored wins over verified and URL when no prop"
);
assert.equal(
  resolvePostAuthLinkedRole(undefined, null, "administration", "tech_department"),
  "administration",
  "w26: verified role applies when prop and stored are gone"
);
assert.equal(
  resolvePostAuthLinkedRole(null, null, null, "tech_department"),
  "tech_department",
  "w26: URL still applies when nothing else exists"
);
assert.equal(
  resolvePostAuthLinkedRole(undefined, null, undefined, null),
  null,
  "w26: nothing linked → no preselection"
);
assert.equal(
  resolvePostAuthLinkedRole(undefined, null, "teacher", null),
  "teacher",
  "w26: every role resolves from the verified handoff, not just student"
);
// The old resolver is unchanged: the pre-auth wizard (which has no
// verified copy yet) behaves exactly as before.
assert.equal(
  resolveLinkedRole(undefined, "teacher", null),
  "teacher",
  "w26: resolveLinkedRole keeps its old precedence"
);

// ---------------------------------------------------------------------------
// verifiedCodeForRole: only the matching role's code pre-fills.
// ---------------------------------------------------------------------------

const verifiedTeacher: VerifiedTrialCode = {
  code: "TEST-TEACHER-1002",
  role: "teacher",
  schoolId: "school-1",
  schoolName: "Test School",
};
assert.equal(
  verifiedCodeForRole(verifiedTeacher, "teacher"),
  "TEST-TEACHER-1002",
  "w26: the teacher code pre-fills the teacher step"
);
assert.equal(
  verifiedCodeForRole(verifiedTeacher, "student"),
  null,
  "w26: the teacher code never pre-fills the student step"
);
assert.equal(
  verifiedCodeForRole(null, "teacher"),
  null,
  "w26: no verified copy → no pre-fill"
);
assert.equal(
  verifiedCodeForRole(undefined, "teacher"),
  null,
  "w26: undefined verified copy → no pre-fill"
);
assert.equal(
  verifiedCodeForRole(verifiedTeacher, null),
  null,
  "w26: no role on screen → no pre-fill"
);

// ---------------------------------------------------------------------------
// The Dec 9 teacher sequence, replayed with the real helpers.
// ---------------------------------------------------------------------------

// 1. Signed-out /?role=teacher: the role is saved, the code
//    verifies pre-auth, the verified handoff is saved, and the
//    page keeps the verified code in React state (the prop).
const w26teacher = memoryStorage();
saveTrialRoleLocally(w26teacher, "teacher");
saveVerifiedTrialCodeLocally(w26teacher, verifiedTeacher);
const propCopy: VerifiedTrialCode = { ...verifiedTeacher };

// 2. The sign-in burst's sign-out cleanup wipes the stored copies
//    and the page's trialRole state — the exact loss the re-test
//    saw (wizard at "ask", code box empty). The in-memory prop
//    is the one copy that cleanup never touches.
clearTrialRoleOnSessionLoss(w26teacher, true);
clearVerifiedTrialCodeOnSessionLoss(w26teacher, true);
assert.equal(
  readTrialRoleLocally(w26teacher),
  null,
  "w26: the burst wipe deletes the stored trial role"
);
assert.equal(
  readVerifiedTrialCodeLocally(w26teacher),
  null,
  "w26: the burst wipe deletes the stored verified code"
);

// 3. The post-sign-up wizard mounts with no prop, no stored copy
//    and no URL param — and still lands on the code step with the
//    code pre-filled, from the in-memory verified handoff alone.
const recoveredRole = resolvePostAuthLinkedRole(
  undefined,
  readTrialRoleLocally(w26teacher),
  propCopy.role,
  null
);
assert.equal(
  recoveredRole,
  "teacher",
  "w26: teacher role recovers from the in-memory verified handoff after the burst wipe"
);
assert.equal(
  verifiedCodeForRole(propCopy, recoveredRole),
  "TEST-TEACHER-1002",
  "w26: teacher code pre-fills from the in-memory handoff after the burst wipe"
);
// Resolving is pure: a detection re-run remount reads the same
// role and code again.
assert.equal(
  resolvePostAuthLinkedRole(
    undefined,
    readTrialRoleLocally(w26teacher),
    propCopy.role,
    null
  ),
  "teacher",
  "w26: a remount re-resolves the same role from the prop"
);
assert.equal(
  verifiedCodeForRole(propCopy, "teacher"),
  "TEST-TEACHER-1002",
  "w26: a remount re-reads the same code from the prop"
);

// 4. The student path (nothing wiped) is unchanged: the stored
//    copies still win, and the code pre-fills from storage.
const w26student = memoryStorage();
const verifiedStudent: VerifiedTrialCode = {
  code: "TEST-STUDENT-1001",
  role: "student",
  schoolId: "school-1",
  schoolName: "Test School",
};
saveTrialRoleLocally(w26student, "student");
saveVerifiedTrialCodeLocally(w26student, verifiedStudent);
assert.equal(
  resolvePostAuthLinkedRole(
    "student",
    readTrialRoleLocally(w26student),
    verifiedStudent.role,
    null
  ),
  "student",
  "w26: student role still resolves from the prop first"
);
assert.equal(
  verifiedCodeForRole(
    readVerifiedTrialCodeLocally(w26student),
    "student"
  ),
  "TEST-STUDENT-1001",
  "w26: student code still pre-fills from the stored copy"
);

// 5. Resolving the handoff (code verifies post-auth) clears the
//    stored copies, so a later account on this device gets
//    nothing pre-filled.
clearTrialRoleLocally(w26student);
clearVerifiedTrialCodeLocally(w26student);
assert.equal(
  resolvePostAuthLinkedRole(
    undefined,
    readTrialRoleLocally(w26student),
    null,
    null
  ),
  null,
  "w26: after resolution a fresh mount preselects nothing"
);

// ---------------------------------------------------------------------------
// clearVerifiedTrialCodeUnlessRole: re-picking the same role keeps
// the code; picking a different role drops it.
// ---------------------------------------------------------------------------

const w26repick = memoryStorage();
saveVerifiedTrialCodeLocally(w26repick, verifiedTeacher);
clearVerifiedTrialCodeUnlessRole(w26repick, "teacher");
assert.deepEqual(
  readVerifiedTrialCodeLocally(w26repick),
  verifiedTeacher,
  "w26: re-picking teacher keeps the teacher code"
);
clearVerifiedTrialCodeUnlessRole(w26repick, "student");
assert.equal(
  readVerifiedTrialCodeLocally(w26repick),
  null,
  "w26: picking student drops the teacher code"
);
// No stored copy → a no-op, never a throw.
clearVerifiedTrialCodeUnlessRole(w26repick, "teacher");
assert.equal(
  readVerifiedTrialCodeLocally(w26repick),
  null,
  "w26: clearing with nothing stored is a no-op"
);
// A malformed copy can never pre-fill, so it clears.
const w26bogus = memoryStorage();
w26bogus.setItem(
  "studysmart:verified-trial-code",
  JSON.stringify({ code: "TEST-TEACHER-1002", role: "superintendent" })
);
clearVerifiedTrialCodeUnlessRole(w26bogus, "teacher");
assert.equal(
  readVerifiedTrialCodeLocally(w26bogus),
  null,
  "w26: a malformed copy clears instead of lingering"
);
// Null storage never throws.
clearVerifiedTrialCodeUnlessRole(null, "teacher");

console.log("w26-job-c: all assertions passed");
