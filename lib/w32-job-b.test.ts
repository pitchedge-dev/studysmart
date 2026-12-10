/**
 * Tests for Wave 32 Job B — the teacher join that failed silently
 * when the 5-teacher pilot cap was saturated (Dec 10 re-test,
 * signup63 / TEST-TEACHER-1002).
 *
 * THE BUG: the welcome popup's Join closed with NO banner/message
 * and NO membership row, while the badge flipped to Teacher
 * anyway — and /school-admin showed the join page, not "Your
 * teacher request is waiting for a School Admin to approve it."
 * The retry via the Account modal DID show the honest cap
 * message, so the join path returned the error all along: the
 * failure was shaped as a success upstream, and the popup took
 * its success branch.
 *
 * ROOT CAUSE (three layers, one mistake — a policy refusal was
 * treated as a soft roster note):
 *   1. /api/onboarding/complete saved onboarding_school_role =
 *      teacher on the profile BEFORE attempting the membership
 *      row, then returned { ok: true, membershipCreated: false,
 *      membershipError: <cap message> } — success-shaped.
 *   2. enterSchoolRoleCode mapped ANY membershipCreated: false
 *      (+ a failed client join) to { ok: true, rosterOk: false,
 *      rosterNote: <cap message> } — success-shaped again.
 *   3. The popup's success branch showed "You're in! You're set
 *      up as Teacher … <cap message> Taking you to your portal…",
 *      marked the popup seen, and routed to the teacher portal
 *      after 1.2s — so the user saw the Join close with no
 *      message. The profile now claimed teacher, so the badge
 *      flipped to Teacher and the popup gate (no onboarding
 *      school id) closed forever: no retry path from the popup.
 *
 * THE FIX (the cap is enforced exactly as before — no seat is
 * weakened; only the failure is now honest):
 *   - lib/roleCodeEntry.ts: a cap refusal is a FAILED join
 *     (ok: false, message = the cap message), before any
 *     client-side join is attempted. Every other roster failure
 *     keeps the old success-with-note shape — the code verified
 *     and the portal is open for those.
 *   - app/api/onboarding/complete/route.ts: on a cap, a finished
 *     onboarding is restored to its pre-call columns (the badge
 *     stays Free, the popup gate stays open), and the response
 *     carries membershipReason so clients can tell the cap from
 *     a soft failure. The response stays { ok: true,
 *     membershipCreated: false, membershipError } — the wizard
 *     depends on that shape for its success screen. A fresh
 *     wizard onboarding was deliberately NOT restored here
 *     ("would loop the wizard") — Wave 33 Job B removes that
 *     special case (see lib/w33-job-b.test.ts case 2): the
 *     wizard now stays on its code step on a cap, so restoring
 *     a fresh onboarding to incomplete cannot loop it.
 *   - The popup's !ok branch (unchanged logic) now runs for a
 *     cap: the message shows in red under the section's input,
 *     the popup stays open, is not marked seen, and does not
 *     route — the user can retry here once a seat frees.
 *
 * Every branch is proved with fakes: no network, no database.
 * The live proof is the parent's preview re-test: popup Join
 * with a saturated cap shows the cap message and does not close;
 * after School Admin A rejects signup53teacher (frees a seat),
 * a fresh teacher join writes a pending row and shows "Your
 * teacher request is waiting for a School Admin to approve it."
 *
 * Run: npx tsx lib/w32-job-b.test.ts
 * (Plain node:assert, no test runner, no network — same
 * convention as the other lib/*.test.ts files. No top-level
 * await: tsx in this repo compiles to CJS, which rejects it —
 * the async checks live in main() below.)
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { resolveDisplaySiteVersion } from "./accessCodes";
import { shouldShowFreeWelcomePopup } from "./freeWelcomePopup";
import { membershipFailureMessage } from "./membershipForVerifiedCode";
import {
  restoreOnboardingAfterRefusedJoin,
  type OnboardingCompleteStore,
  type PreviousOnboardingColumns,
} from "./onboarding";
import {
  enterSchoolRoleCode,
  isTeacherSeatCapFailure,
  type EnterRoleCodeDeps,
  type RoleCodeCompleteResult,
} from "./roleCodeEntry";

const CAP_MESSAGE = membershipFailureMessage("teacher-seat-cap");
const SOFT_MESSAGE = membershipFailureMessage("membership-error");

function deps(overrides: Partial<EnterRoleCodeDeps>): EnterRoleCodeDeps {
  return {
    verifyCode: async () => ({
      ok: true,
      schoolId: "school-1",
      schoolName: "Test School",
    }),
    completeOnboarding: async () => ({
      ok: true,
      membershipCreated: true,
    }),
    userId: "user-1",
    ...overrides,
  };
}

function fakeStore(
  update: OnboardingCompleteStore["updateOnboarding"],
): OnboardingCompleteStore {
  return {
    updateOnboarding: update,
    insertProfile: async () => ({ ok: true }),
  };
}

async function main(): Promise<void> {
  // 1. The Dec 10 re-test case, at the helper level: the pilot
  // cap is saturated (5 teachers), /complete refuses the row
  // with the machine-readable reason — the join FAILS with the
  // cap message, and the client-side join is never attempted
  // (the 0048 trigger backstop would refuse that write too).
  // The popup's !ok branch shows this message and stays open.
  {
    let joinCalls = 0;
    const result = await enterSchoolRoleCode(
      deps({
        completeOnboarding: async (): Promise<RoleCodeCompleteResult> => ({
          ok: true,
          membershipCreated: false,
          membershipError: CAP_MESSAGE,
          membershipReason: "teacher-seat-cap",
        }),
        joinSchool: async () => {
          joinCalls += 1;
          return true;
        },
      }),
      { code: "TEST-TEACHER-1002", role: "teacher" },
    );
    assert.deepEqual(result, { ok: false, message: CAP_MESSAGE });
    assert.equal(joinCalls, 0, "a cap refusal must not attempt a client join");
  }

  // 2. The same cap, signalled only by the exact cap sentence
  // (a response that carries no membershipReason) — still a
  // failed join, never a success with a note.
  {
    let joinCalls = 0;
    const result = await enterSchoolRoleCode(
      deps({
        completeOnboarding: async (): Promise<RoleCodeCompleteResult> => ({
          ok: true,
          membershipCreated: false,
          membershipError: CAP_MESSAGE,
        }),
        joinSchool: async () => {
          joinCalls += 1;
          return true;
        },
      }),
      { code: "TEST-TEACHER-1002", role: "teacher" },
    );
    assert.deepEqual(result, { ok: false, message: CAP_MESSAGE });
    assert.equal(joinCalls, 0);
  }

  // 3. The cap detector itself: the reason is the signal; the
  // exact sentence is the fallback; a soft reason (or nothing)
  // is not a cap.
  {
    assert.equal(
      isTeacherSeatCapFailure({ ok: true, membershipReason: "teacher-seat-cap" }),
      true,
    );
    assert.equal(
      isTeacherSeatCapFailure({ ok: true, membershipError: CAP_MESSAGE }),
      true,
    );
    assert.equal(
      isTeacherSeatCapFailure({
        ok: true,
        membershipCreated: false,
        membershipError: SOFT_MESSAGE,
        membershipReason: "membership-error",
      }),
      false,
    );
    assert.equal(isTeacherSeatCapFailure({ ok: true }), false);
  }

  // 4. A SOFT roster failure is unchanged: the code verified and
  // the portal is open, so the result is still a success WITH
  // the server's roster note — and the client-side join IS still
  // attempted (the cap short-circuit in case 1 must not swallow
  // the fallback for every other failure).
  {
    let joinCalls = 0;
    const result = await enterSchoolRoleCode(
      deps({
        completeOnboarding: async (): Promise<RoleCodeCompleteResult> => ({
          ok: true,
          membershipCreated: false,
          membershipError: SOFT_MESSAGE,
          membershipReason: "membership-error",
        }),
        joinSchool: async () => {
          joinCalls += 1;
          return false;
        },
      }),
      { code: "TEST-TEACHER-1002", role: "teacher" },
    );
    assert.equal(joinCalls, 1, "a soft failure still tries the client join");
    assert.deepEqual(result, {
      ok: true,
      role: "teacher",
      schoolName: "Test School",
      ownerBypass: false,
      rosterOk: false,
      rosterNote: SOFT_MESSAGE,
    });
  }

  // 5. A successful teacher join is untouched: roster ok, and
  // the role + school name ride through for the popup's
  // "You're in! You're set up as Teacher at Test School."
  // message and the portal route.
  {
    const result = await enterSchoolRoleCode(
      deps({
        completeOnboarding: async () => ({
          ok: true,
          membershipCreated: true,
        }),
      }),
      { code: "TEST-TEACHER-1002", role: "teacher" },
    );
    assert.deepEqual(result, {
      ok: true,
      role: "teacher",
      schoolName: "Test School",
      ownerBypass: false,
      rosterOk: true,
      rosterNote: null,
    });
  }

  // 6. The profile restore — signup63's shape: a finished Free
  // individual (completed, no school, no role) whose teacher
  // join the cap refused. The pre-call columns go back exactly,
  // so the badge stays Free and the popup gate stays open.
  {
    const written: unknown[] = [];
    const store = fakeStore(async (_userId, values) => {
      written.push(values);
      return { status: "updated" };
    });
    const previous: PreviousOnboardingColumns = {
      completed: true,
      schoolId: null,
      role: null,
    };
    assert.equal(
      await restoreOnboardingAfterRefusedJoin(store, "user-1", previous),
      "restored",
    );
    assert.deepEqual(written, [
      {
        onboarding_completed: true,
        onboarding_school_id: null,
        onboarding_school_role: null,
      },
    ]);
  }

  // 7. A failed teacher join must not upgrade an existing role
  // either: a student at a school who tries a teacher code
  // under a saturated cap stays a student.
  {
    const written: unknown[] = [];
    const store = fakeStore(async (_userId, values) => {
      written.push(values);
      return { status: "updated" };
    });
    assert.equal(
      await restoreOnboardingAfterRefusedJoin(store, "user-1", {
        completed: true,
        schoolId: "school-1",
        role: "student",
      }),
      "restored",
    );
    assert.deepEqual(written, [
      {
        onboarding_completed: true,
        onboarding_school_id: "school-1",
        onboarding_school_role: "student",
      },
    ]);
  }

  // 8. Wave 33 Job B — the fresh-onboarding case changed: a
  // fresh wizard user (no previous row, or onboarding
  // incomplete) is now restored to INCOMPLETE with no school
  // and no role, so no teacher role is left saved when no
  // membership row was created. (Wave 32 returned "not-needed"
  // and wrote nothing here — the signup71 wizard failure kept
  // the teacher role, flipped the badge, and closed the popup
  // gate. The loop fear behind the old skip is answered by the
  // wizard staying on its code step on a cap — see
  // lib/w33-job-b.test.ts case 2.)
  {
    const written: unknown[] = [];
    const store = fakeStore(async (_userId, values) => {
      written.push(values);
      return { status: "updated" };
    });
    assert.equal(
      await restoreOnboardingAfterRefusedJoin(store, "user-1", null),
      "restored",
    );
    assert.equal(
      await restoreOnboardingAfterRefusedJoin(store, "user-1", {
        completed: false,
        schoolId: null,
        role: null,
      }),
      "restored",
    );
    assert.deepEqual(written, [
      {
        onboarding_completed: false,
        onboarding_school_id: null,
        onboarding_school_role: null,
      },
      {
        onboarding_completed: false,
        onboarding_school_id: null,
        onboarding_school_role: null,
      },
    ]);
  }

  // 9. A restore write that does not land reports "failed" (the
  // route logs it) instead of claiming the profile is back.
  {
    const store = fakeStore(async () => ({ status: "no-row" }));
    assert.equal(
      await restoreOnboardingAfterRefusedJoin(store, "user-1", {
        completed: true,
        schoolId: null,
        role: null,
      }),
      "failed",
    );
    const throwing = fakeStore(async () => {
      throw new Error("db down");
    });
    assert.equal(
      await restoreOnboardingAfterRefusedJoin(throwing, "user-1", {
        completed: true,
        schoolId: null,
        role: null,
      }),
      "failed",
    );
  }

  // 10. The badge after a failed join: with the profile restored
  // (no onboarding role, no membership) the version resolves to
  // Student — the Free plan — not Teacher. The second half pins
  // the bug shape: a profile left claiming teacher resolves to
  // Teacher, which is exactly what the restore prevents.
  {
    const freeProfile = { site_version: null, version_toggle_unlocked: false };
    assert.equal(
      resolveDisplaySiteVersion(freeProfile, null, null, true, false),
      "student",
    );
    assert.equal(
      resolveDisplaySiteVersion(freeProfile, "teacher", null, true, false),
      "teacher",
    );
  }

  // 11. The retry path stays open: a Free individual whose join
  // failed (no onboarding school, no membership, popup never
  // marked seen) still gets the welcome popup — so the same
  // teacher can retry from the popup once a seat frees. The
  // old buggy profile (an onboarding school id, from the
  // unrestored save) hides the popup forever.
  {
    const base = {
      userId: "user-1",
      onboardingResolved: true,
      hasSchoolMembership: false,
      schoolMatched: false,
      isScholar: false as const,
      wizardOpen: false,
      welcomeOpen: false,
      seen: false,
      dismissedThisSession: false,
    };
    assert.equal(
      shouldShowFreeWelcomePopup({ ...base, onboardingSchoolId: null }),
      true,
      "a failed join must leave the popup available for a retry",
    );
    assert.equal(
      shouldShowFreeWelcomePopup({ ...base, onboardingSchoolId: "school-1" }),
      false,
      "the unrestored profile (school id saved) hid the popup for good",
    );
  }

  // 12. Wiring, pinned by source (same precedent as
  // lib/w31-job-a.test.ts case 12): the /complete route restores
  // on a cap and sends the machine-readable reason, and both
  // join surfaces pass that reason into enterSchoolRoleCode.
  {
    const route = readFileSync(
      join(process.cwd(), "app", "api", "onboarding", "complete", "route.ts"),
      "utf8",
    );
    assert.ok(
      route.includes("restoreOnboardingAfterRefusedJoin"),
      "/api/onboarding/complete must restore a finished onboarding on a cap",
    );
    assert.ok(
      route.includes('outcome.reason === "teacher-seat-cap"'),
      "/api/onboarding/complete must restore only for the cap, not every roster failure",
    );
    assert.ok(
      route.includes("membershipReason"),
      "/api/onboarding/complete must send the machine-readable membershipReason",
    );
    for (const [name, file] of [
      ["popup", "components/FreeWelcomePopup.tsx"],
      ["modal", "components/AuthModal.tsx"],
    ] as const) {
      const source = readFileSync(join(process.cwd(), file), "utf8");
      assert.ok(
        source.includes("membershipReason"),
        `${name} must pass membershipReason into enterSchoolRoleCode`,
      );
    }
  }

  // 13. The popup's failure branch itself (source-pinned — there
  // is no DOM test harness in this repo): on !result.ok the
  // handler shows the message and returns — no markSeen, no
  // route to a portal, no delayed onCodeJoined. That is the
  // exact branch the cap now takes, and the exact branch the
  // Dec 10 re-test never reached.
  {
    const popup = readFileSync(
      join(process.cwd(), "components", "FreeWelcomePopup.tsx"),
      "utf8",
    );
    const at = popup.indexOf("if (!result.ok) {");
    assert.ok(at !== -1, "the popup must have a !result.ok branch");
    // The branch runs to its first return — the slice must cover
    // the comment above the setSection call, not just the code.
    const branchEnd = popup.indexOf("return;", at);
    assert.ok(branchEnd !== -1, "the failure branch must return");
    const branch = popup.slice(at, branchEnd);
    assert.ok(
      branch.includes("message: { ok: false, text: result.message }"),
      "the popup failure branch must show the failure message",
    );
    assert.ok(
      !branch.includes("markSeen") && !branch.includes("onCodeJoined"),
      "the popup failure branch must not dismiss or route",
    );
  }
}

void main().then(() => {
  console.log("w32-job-b.test: all cases pass — OK");
});
