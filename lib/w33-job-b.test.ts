/**
 * Tests for Wave 33 Job B — the WIZARD's teacher join that failed
 * silently when the 5-teacher pilot cap was saturated (Dec 10
 * re-test, signup71 / TEST-TEACHER-1002).
 *
 * THE BUG: B1 passed (signup70 joined while a seat was free —
 * "You're in! You're set up as Teacher at Test School.", a
 * pending membership row, portal shows "Your teacher request is
 * waiting for a School Admin to approve it."). B2 failed: with
 * the cap saturated again after B1 filled the seat, the wizard
 * closed silently — NO red cap message anywhere, NO error in the
 * Account modal, the header badge wrongly showed "Teacher" (not
 * Free), the popup did NOT reappear on reload, and the DB
 * confirmed NO membership row for signup71. The cap correctly
 * blocked the insert; the UI failed honestly.
 *
 * ROOT CAUSE (the Wave 32 fix covered the POPUP/modal cap-error
 * path but NOT the wizard path — three layers, one gap):
 *   1. /api/onboarding/complete saved onboarding_school_role =
 *      teacher on the profile BEFORE attempting the membership
 *      row, and on a cap the Wave 32 restore deliberately skipped
 *      a fresh wizard onboarding ("would loop the wizard") — so
 *      the profile kept claiming teacher with no row.
 *   2. The wizard's postComplete DROPPED membershipReason, so
 *      the wizard could not tell a cap refusal from a soft
 *      roster failure at all.
 *   3. handleVerifyCode therefore fell through to the
 *      client-side joinSchool fallback (the 0048 trigger refused
 *      it too) and then to setStep("success") — "You're in!
 *      You're set up as Teacher" plus the GENERIC "your portal
 *      is open" note (the teacher branch never set joinReason
 *      from membershipError), "Enter your portal", and the
 *      /?role= handoff cleared. Badge Teacher, popup gate closed
 *      (an onboarding school id was saved), no retry.
 *
 * THE FIX (the cap enforcement itself is untouched — no seat is
 * weakened; only the failure is now honest):
 *   - lib/onboarding.ts: saveOnboardingChoice passes
 *     membershipReason through, and
 *     restoreOnboardingAfterRefusedJoin now restores a FRESH
 *     wizard onboarding too — to incomplete with no school and
 *     no role, which ARE its pre-call columns. The loop fear is
 *     answered on the client: the wizard stays on its code step
 *     on a cap (no setStep("success"), no onDone, no
 *     onStepChange), nothing re-submits, and the device mirror
 *     was already cleared by the ok:true save, so the home
 *     retry has nothing to re-send. On a later load the wizard
 *     simply opens again, as any incomplete onboarding does.
 *   - app/api/onboarding/complete/route.ts: the pre-call read
 *     now distinguishes a failed read ("unknown" — restore
 *     skipped, never a blind write) from no row (null — fresh
 *     onboarding, restore to incomplete).
 *   - components/OnboardingWizard.tsx: postComplete passes
 *     membershipReason through, and handleVerifyCode checks
 *     isTeacherSeatCapFailure right after the save — on a cap
 *     the exact cap message shows in red (feedback-wrong) on
 *     the code step, the client join is never attempted, the
 *     /?role= handoff is kept for a retry, and the wizard never
 *     reaches its success screen. Retry is re-tapping "Check my
 *     code" once a seat frees; "Pick a different role" is the
 *     existing Back button.
 *   - The popup / Account-modal cap path (Wave 32) is unchanged:
 *     a finished onboarding is still restored to its exact
 *     pre-call columns, and a cap is still a failed join.
 *
 * Every branch is proved with fakes plus source pins (the repo's
 * established precedent — there is no DOM test harness): no
 * network, no database. The live proof is the parent's preview
 * re-test: a fresh teacher join with a saturated cap shows the
 * cap message in the wizard, the badge stays Free, the popup
 * reappears once the wizard is resolved (skip / individual),
 * and NO membership row is written; after Admin A rejects
 * signup70 (frees a seat), a fresh teacher join writes a
 * pending row and shows "Your teacher request is waiting for a
 * School Admin to approve it."
 *
 * Run: npx tsx lib/w33-job-b.test.ts
 * (Plain node:assert, no test runner, no network — same
 * convention as the other lib/*.test.ts files. No top-level
 * await: tsx in this repo compiles to CJS, which rejects it —
 * the async checks live in main() below.)
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { resolveDisplaySiteVersion } from "./accessCodes";
import {
  hasSeenFreeWelcomePopup,
  shouldShowFreeWelcomePopup,
} from "./freeWelcomePopup";
import {
  createMembershipForVerifiedCode,
  membershipFailureMessage,
  membershipStatusForRole,
  type MembershipRpcCaller,
} from "./membershipForVerifiedCode";
import {
  ONBOARDING_CHOICE_STORAGE_KEY,
  restoreOnboardingAfterRefusedJoin,
  saveOnboardingChoice,
  type OnboardingChoiceStorage,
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
const SCHOOL_ID = "00000000-0000-0000-0000-000000000001";
const USER_ID = "00000000-0000-0000-0000-000000000099";

function fakeStore(
  update: OnboardingCompleteStore["updateOnboarding"],
): OnboardingCompleteStore {
  return {
    updateOnboarding: update,
    insertProfile: async () => ({ ok: true }),
  };
}

/** In-memory Storage fake, recording every write. */
function fakeStorage(): OnboardingChoiceStorage & {
  map: Map<string, string>;
} {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

function roleCodeDeps(
  overrides: Partial<EnterRoleCodeDeps>,
): EnterRoleCodeDeps {
  return {
    verifyCode: async () => ({
      ok: true,
      schoolId: SCHOOL_ID,
      schoolName: "Test School",
    }),
    completeOnboarding: async () => ({
      ok: true,
      membershipCreated: true,
    }),
    userId: USER_ID,
    ...overrides,
  };
}

/** A scripted RPC caller (same shape as lib/w31-job-a.test.ts). */
function fakeCaller(
  script: Record<
    string,
    Array<{
      data: unknown;
      error: { code?: string; message?: string } | null;
    }>
  >,
): MembershipRpcCaller {
  const queues = new Map(
    Object.entries(script).map(([fn, results]) => [fn, [...results]]),
  );
  return {
    rpc: async (fn, args) => {
      const queue = queues.get(fn);
      if (!queue || queue.length === 0) {
        throw new Error(`fakeCaller: no scripted result for ${fn}`);
      }
      return queue.shift() as {
        data: unknown;
        error: { code?: string; message?: string } | null;
      };
    },
  };
}

async function main(): Promise<void> {
  // 1. The wizard path, at the lib level: the Dec 10 re-test's
  // B2 case — /complete answers ok:true with the cap (the route
  // already restored the profile to incomplete by then). The
  // wizard's save must carry the machine-readable reason
  // through, so handleVerifyCode can tell the cap from a soft
  // failure; the exact cap sentence alone is the same signal
  // for an older response. A soft reason is not a cap — the
  // wizard proceeds to its success screen with the roster note.
  {
    const storage = fakeStorage();
    const cap = await saveOnboardingChoice(
      async () => ({
        ok: true,
        membershipCreated: false,
        membershipError: CAP_MESSAGE,
        membershipReason: "teacher-seat-cap",
      }),
      storage,
      { schoolId: SCHOOL_ID, role: "teacher", code: "TEST-TEACHER-1002" },
    );
    assert.equal(cap.saved, "server");
    if (cap.saved !== "server") throw new Error("unreachable");
    assert.equal(cap.membershipCreated, false);
    assert.equal(cap.membershipError, CAP_MESSAGE);
    assert.equal(cap.membershipReason, "teacher-seat-cap");
    assert.equal(
      isTeacherSeatCapFailure({
        ok: true,
        membershipCreated: cap.membershipCreated,
        membershipError: cap.membershipError,
        membershipReason: cap.membershipReason,
      }),
      true,
      "the wizard must detect the cap from membershipReason",
    );
    // The ok:true save clears the device mirror — the home
    // retry in refreshAuth has nothing to re-send, so restoring
    // the profile to incomplete cannot loop the wizard.
    assert.equal(
      storage.map.has(ONBOARDING_CHOICE_STORAGE_KEY),
      false,
      "a server save must clear the device mirror",
    );
    assert.equal(
      isTeacherSeatCapFailure({ ok: true, membershipError: CAP_MESSAGE }),
      true,
      "the exact cap sentence is the same signal without a reason",
    );
    const soft = await saveOnboardingChoice(
      async () => ({
        ok: true,
        membershipCreated: false,
        membershipError: SOFT_MESSAGE,
        membershipReason: "membership-error",
      }),
      fakeStorage(),
      { schoolId: SCHOOL_ID, role: "teacher", code: "TEST-TEACHER-1002" },
    );
    assert.equal(soft.saved, "server");
    if (soft.saved !== "server") throw new Error("unreachable");
    assert.equal(soft.membershipReason, "membership-error");
    assert.equal(
      isTeacherSeatCapFailure({
        ok: true,
        membershipCreated: soft.membershipCreated,
        membershipError: soft.membershipError,
        membershipReason: soft.membershipReason,
      }),
      false,
      "a soft roster failure is not a cap — the wizard's success screen still runs",
    );
  }

  // 2. The server side of the wizard path: a FRESH onboarding
  // (no previous row, or onboarding incomplete) is restored to
  // INCOMPLETE with no school and no role — no teacher role is
  // left saved when no membership row was created. This is the
  // Wave 33 change to the Wave 32 helper (which returned
  // "not-needed" and wrote nothing here — the signup71 failure).
  {
    const written: unknown[] = [];
    const store = fakeStore(async (_userId, values) => {
      written.push(values);
      return { status: "updated" };
    });
    assert.equal(
      await restoreOnboardingAfterRefusedJoin(store, USER_ID, null),
      "restored",
    );
    assert.equal(
      await restoreOnboardingAfterRefusedJoin(store, USER_ID, {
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
    const failing = fakeStore(async () => ({ status: "no-row" }));
    assert.equal(
      await restoreOnboardingAfterRefusedJoin(failing, USER_ID, null),
      "failed",
    );
  }

  // 3. The popup / modal path is unchanged (Wave 32): a
  // FINISHED onboarding goes back to its exact pre-call
  // columns — a Free individual stays Free, a student at a
  // school stays a student.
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
      await restoreOnboardingAfterRefusedJoin(store, USER_ID, previous),
      "restored",
    );
    assert.deepEqual(written, [
      {
        onboarding_completed: true,
        onboarding_school_id: null,
        onboarding_school_role: null,
      },
    ]);
    const studentStore = fakeStore(async (_userId, values) => {
      written.push(values);
      return { status: "updated" };
    });
    assert.equal(
      await restoreOnboardingAfterRefusedJoin(studentStore, USER_ID, {
        completed: true,
        schoolId: SCHOOL_ID,
        role: "student",
      }),
      "restored",
    );
    assert.deepEqual(written[1], {
      onboarding_completed: true,
      onboarding_school_id: SCHOOL_ID,
      onboarding_school_role: "student",
    });
  }

  // 4. The badge after a wizard cap refusal: with the profile
  // restored to incomplete (no onboarding role, no membership)
  // the version resolves to Student — the Free plan — not
  // Teacher. The second half pins the bug shape: a profile left
  // claiming teacher resolves to Teacher, which is exactly what
  // the restore prevents.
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

  // 5. The popup is not marked seen and its gate stays open: a
  // cap refusal writes no popup key (the wizard never calls
  // markFreeWelcomePopupSeen — pinned in case 9), and once the
  // wizard is resolved (skip / individual) the Free welcome
  // popup still appears for a retry — the unrestored profile
  // (an onboarding school id saved) hid it forever.
  {
    const storage = fakeStorage();
    assert.equal(
      hasSeenFreeWelcomePopup(storage, USER_ID),
      false,
      "nothing marks the popup seen on a cap refusal",
    );
    const base = {
      userId: USER_ID,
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
      "a failed wizard join must leave the popup available for a retry",
    );
    assert.equal(
      shouldShowFreeWelcomePopup({
        ...base,
        onboardingSchoolId: SCHOOL_ID,
      }),
      false,
      "the unrestored profile (school id saved) hid the popup for good",
    );
  }

  // 6. A successful teacher join is untouched (the B1 shape):
  // the membership helper creates the row, the teacher's row is
  // PENDING (an admin approves them), and the shared role-code
  // path reports a clean success — the portal then shows the
  // waiting message for that pending row.
  {
    const authed = fakeCaller({
      verify_school_role_code: [
        {
          data: [
            {
              school_id: SCHOOL_ID,
              role: "teacher",
              kind: "shared",
              expires_at: null,
              school_name: "Test School",
              subscription_status: "pilot",
              pilot_redeemed_at: null,
            },
          ],
          error: null,
        },
      ],
      create_school_membership_for_onboarding: [
        { data: true, error: null },
      ],
    });
    const created = await createMembershipForVerifiedCode(
      authed,
      null,
      USER_ID,
      SCHOOL_ID,
      "teacher",
      "TEST-TEACHER-1002",
      null,
    );
    assert.deepEqual(created, { created: true });
    assert.equal(
      membershipStatusForRole("teacher"),
      "pending",
      "a fresh teacher row is pending, never approved at once",
    );
    const joined = await enterSchoolRoleCode(
      roleCodeDeps({
        completeOnboarding: async (): Promise<RoleCodeCompleteResult> => ({
          ok: true,
          membershipCreated: true,
        }),
      }),
      { code: "TEST-TEACHER-1002", role: "teacher" },
    );
    assert.deepEqual(joined, {
      ok: true,
      role: "teacher",
      schoolName: "Test School",
      ownerBypass: false,
      rosterOk: true,
      rosterNote: null,
    });
    const schoolAdmin = readFileSync(
      join(process.cwd(), "app", "school-admin", "page.tsx"),
      "utf8",
    );
    assert.ok(
      schoolAdmin.includes(
        "Your teacher request is waiting for a School Admin to approve it",
      ),
      "the pending-teacher portal state must still show the waiting message",
    );
  }

  // 7. The popup / modal cap path still behaves as Wave 32
  // fixed it: a cap refusal is a FAILED join with the cap
  // message, and the client-side join is never attempted (the
  // 0048 trigger backstop would refuse that write too). A soft
  // roster failure is unchanged: success WITH the server's note,
  // and the client join IS still attempted.
  {
    let joinCalls = 0;
    const capped = await enterSchoolRoleCode(
      roleCodeDeps({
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
    assert.deepEqual(capped, { ok: false, message: CAP_MESSAGE });
    assert.equal(joinCalls, 0, "a cap refusal must not attempt a client join");
    const soft = await enterSchoolRoleCode(
      roleCodeDeps({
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
    assert.deepEqual(soft, {
      ok: true,
      role: "teacher",
      schoolName: "Test School",
      ownerBypass: false,
      rosterOk: false,
      rosterNote: SOFT_MESSAGE,
    });
  }

  // 8. The wizard's wiring, pinned by source (same precedent as
  // lib/w32-job-b.test.ts case 12 — there is no DOM test harness
  // in this repo): postComplete passes membershipReason through,
  // and handleVerifyCode's cap branch returns BEFORE the
  // client-side join, the success step, the handoff clear, and
  // the step-change — so the wizard stays on the code step with
  // the error shown.
  {
    const wizard = readFileSync(
      join(process.cwd(), "components", "OnboardingWizard.tsx"),
      "utf8",
    );
    const postAt = wizard.indexOf("async function postComplete(");
    assert.ok(postAt !== -1, "the wizard must have a postComplete");
    const postEnd = wizard.indexOf(
      "async function handleIndividualNo(",
      postAt,
    );
    assert.ok(postEnd !== -1);
    assert.ok(
      wizard.slice(postAt, postEnd).includes("membershipReason"),
      "postComplete must pass membershipReason through to saveOnboardingChoice",
    );
    const capAt = wizard.indexOf("isTeacherSeatCapFailure({", postEnd);
    assert.ok(
      capAt !== -1,
      "handleVerifyCode must check isTeacherSeatCapFailure after the save",
    );
    const capReturn = wizard.indexOf("return;", capAt);
    assert.ok(capReturn !== -1, "the cap branch must return early");
    const capBranch = wizard.slice(capAt, capReturn);
    assert.ok(
      capBranch.includes("setMessageIsError(true)"),
      "the cap branch must flag the message as an error (red)",
    );
    for (const forbidden of [
      "joinSchool",
      'setStep("success")',
      "clearStoredTrialRole",
      "clearStoredVerifiedCode",
      "onStepChange",
    ]) {
      assert.ok(
        !capBranch.includes(forbidden),
        `the cap branch must not reach ${forbidden} — the wizard stays on the code step`,
      );
    }
    // The success step is still reachable AFTER the cap branch
    // — a non-cap join proceeds exactly as before.
    const successAt = wizard.indexOf('setStep("success")', capReturn);
    assert.ok(
      successAt !== -1,
      "a non-cap join must still reach the success screen",
    );
    // Wave 35 Job B: the red styling moved to the shared
    // joinMessageClassName helper (feedback-wrong + visibly rose
    // utilities, pinned in lib/w35-job-b.test.ts) so the wizard,
    // Account modal and welcome popup cannot drift apart.
    assert.ok(
      wizard.includes("joinMessageClassName(false)"),
      "the code step must render the cap message red (joinMessageClassName)",
    );
    assert.ok(
      !wizard.includes("markFreeWelcomePopupSeen"),
      "the wizard must never mark the Free welcome popup seen",
    );
  }

  // 9. The /complete route's wiring, pinned by source: the cap
  // still restores (now including a fresh wizard onboarding),
  // the pre-call read distinguishes a failed read ("unknown" —
  // restore skipped, never a blind write) from no row, and the
  // response still carries membershipReason for the wizard.
  {
    const route = readFileSync(
      join(process.cwd(), "app", "api", "onboarding", "complete", "route.ts"),
      "utf8",
    );
    assert.ok(
      route.includes("restoreOnboardingAfterRefusedJoin"),
      "/api/onboarding/complete must restore on a cap",
    );
    assert.ok(
      route.includes('outcome.reason === "teacher-seat-cap"'),
      "/api/onboarding/complete must restore only for the cap, not every roster failure",
    );
    assert.ok(
      route.includes('if (error) return "unknown";'),
      "the pre-call read must distinguish a failed read from no row",
    );
    assert.ok(
      route.includes('previousOnboarding !== "unknown"'),
      "the restore must be skipped when the pre-call columns are unknown",
    );
    assert.ok(
      route.includes("membershipReason"),
      "/api/onboarding/complete must send the machine-readable membershipReason",
    );
  }
}

void main().then(() => {
  console.log("w33-job-b.test: all cases pass — OK");
});
