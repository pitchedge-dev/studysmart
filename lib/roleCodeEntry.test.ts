/**
 * Tests for lib/roleCodeEntry.ts (Wave 18 Job A) — the in-app
 * "Enter a school role code" flow for already-onboarded users.
 * Every branch is proved with fakes: no network, no database.
 * The live proof (B enters TEST-TEACHER-1002 and becomes a
 * Teacher) is the main agent's preview re-test — this file pins
 * the wiring so the re-test exercises the real path, not a
 * broken one.
 *
 * Run: npx tsx lib/roleCodeEntry.test.ts
 * (Plain node:assert, no test runner, no network — same
 * convention as the other lib/*.test.ts files. No top-level
 * await: tsx in this repo compiles to CJS, which rejects it —
 * the async checks live in main() below.)
 */
import assert from "node:assert";
import {
  enterSchoolRoleCode,
  ROLE_CODE_NETWORK_MESSAGE,
  ROLE_CODE_ROSTER_FAILED_NOTE,
  type EnterRoleCodeDeps,
  type RoleCodeCompleteResult,
  type RoleCodeVerifyResult,
} from "./roleCodeEntry";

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

async function main(): Promise<void> {
  // 1. An empty code never reaches the server.
  {
    let verifyCalls = 0;
    const result = await enterSchoolRoleCode(
      deps({
        verifyCode: async () => {
          verifyCalls += 1;
          return { ok: true, schoolId: "s", schoolName: "Test School" };
        },
      }),
      { code: "   ", role: "teacher" },
    );
    assert.deepEqual(result, {
      ok: false,
      message: "Enter your school's code first.",
    });
    assert.equal(verifyCalls, 0);
  }

  // 2. A verify failure shows the server's reason verbatim and
  // never calls /complete.
  {
    let completeCalls = 0;
    const result = await enterSchoolRoleCode(
      deps({
        verifyCode: async () => ({
          ok: false,
          reason: "That code isn't recognised. Check it with your school — codes are case-insensitive.",
        }),
        completeOnboarding: async () => {
          completeCalls += 1;
          return { ok: true };
        },
      }),
      { code: "TEST-TEACHER-1002", role: "teacher" },
    );
    assert.deepEqual(result, {
      ok: false,
      message:
        "That code isn't recognised. Check it with your school — codes are case-insensitive.",
    });
    assert.equal(completeCalls, 0);
  }

  // 3. A verify network failure is the connection message, not a
  // fake "not recognised".
  {
    const result = await enterSchoolRoleCode(
      deps({
        verifyCode: async () => {
          throw new Error("fetch failed");
        },
      }),
      { code: "TEST-TEACHER-1002", role: "teacher" },
    );
    assert.deepEqual(result, {
      ok: false,
      message: ROLE_CODE_NETWORK_MESSAGE,
    });
  }

  // 4. The B path: teacher code verifies, /complete creates the
  // membership (0050 RPC) — roster ok, school name rides through
  // for the "You're set up as Teacher at Test School." message.
  {
    let completedBody: unknown = null;
    const result = await enterSchoolRoleCode(
      deps({
        verifyCode: async (code, role) => {
          assert.equal(code, "TEST-TEACHER-1002");
          assert.equal(role, "teacher");
          return { ok: true, schoolId: "school-1", schoolName: "Test School" };
        },
        completeOnboarding: async (body) => {
          completedBody = body;
          return { ok: true, membershipCreated: true };
        },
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
    // The verified code rides to /complete so the server can
    // create/upgrade the membership row — a body without it
    // creates no row. (Case is the server's job: the wizard
    // posts the trimmed code and the route upper-cases it.)
    assert.deepEqual(completedBody, {
      schoolId: "school-1",
      role: "teacher",
      code: "TEST-TEACHER-1002",
    });
  }

  // 5. A /complete failure is an honest error — no fake success,
  // and no device-mirror save (refreshAuth clears a mirror for a
  // completed account unapplied, so the user retries instead).
  {
    const result = await enterSchoolRoleCode(
      deps({
        completeOnboarding: async () => ({
          ok: false,
          reason: "That sign-in isn't valid any more — sign in again and try once more.",
        }),
      }),
      { code: "TEST-TEACHER-1002", role: "teacher" },
    );
    assert.deepEqual(result, {
      ok: false,
      message:
        "That sign-in isn't valid any more — sign in again and try once more.",
    });
  }

  // 6. Server did not create the row, client join succeeds
  // (student/teacher fallback, wizard parity) — roster ok.
  {
    let joinArgs: unknown = null;
    const result = await enterSchoolRoleCode(
      deps({
        completeOnboarding: async () => ({
          ok: true,
          membershipCreated: false,
          membershipError: "We couldn't add you to your school's roster just yet — the roster update failed. Your code is verified and your portal is open.",
        }),
        joinSchool: async (schoolId, userId, role) => {
          joinArgs = { schoolId, userId, role };
          return true;
        },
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
    assert.deepEqual(joinArgs, {
      schoolId: "school-1",
      userId: "user-1",
      role: "teacher",
    });
  }

  // 7. Server did not create the row and the client join fails —
  // the code still verified and the role still saved, so the
  // result is a success WITH the server's exact roster note.
  // This is a SOFT roster failure (the roster update failed but
  // the portal is open). The teacher-seat-cap case does NOT land
  // here any more (Wave 32 Job B): the cap is a policy refusal
  // — the portal is not open — so it fails with the cap message
  // instead; see lib/w32-job-b.test.ts.
  {
    const softMessage =
      "We couldn't add you to your school's roster just yet — the roster update failed. Your code is verified and your portal is open.";
    const result = await enterSchoolRoleCode(
      deps({
        completeOnboarding: async (): Promise<RoleCodeCompleteResult> => ({
          ok: true,
          membershipCreated: false,
          membershipError: softMessage,
          membershipReason: "membership-error",
        }),
        joinSchool: async () => false,
      }),
      { code: "TEST-TEACHER-1002", role: "teacher" },
    );
    assert.deepEqual(result, {
      ok: true,
      role: "teacher",
      schoolName: "Test School",
      ownerBypass: false,
      rosterOk: false,
      rosterNote: softMessage,
    });
  }

  // 8. Admin/tech have no client-side join (RLS forbids
  // self-insert) — when the server does not create the row, the
  // generic roster note is the fallback, never a fake join.
  {
    let joinCalls = 0;
    const result = await enterSchoolRoleCode(
      deps({
        verifyCode: async (): Promise<RoleCodeVerifyResult> => ({
          ok: true,
          schoolId: "school-1",
          schoolName: "Test School",
        }),
        completeOnboarding: async () => ({
          ok: true,
          membershipCreated: false,
        }),
        joinSchool: async () => {
          joinCalls += 1;
          return true;
        },
      }),
      { code: "TEST-ADMIN-1003", role: "administration" },
    );
    assert.equal(joinCalls, 0);
    assert.deepEqual(result, {
      ok: true,
      role: "administration",
      schoolName: "Test School",
      ownerBypass: false,
      rosterOk: false,
      rosterNote: ROLE_CODE_ROSTER_FAILED_NOTE,
    });
  }

  // 9. Owner bypass: /complete carries { role, ownerBypass: true }
  // with no school and no code — exactly as the wizard does — and
  // there is no roster to join.
  {
    let completedBody: unknown = null;
    const result = await enterSchoolRoleCode(
      deps({
        verifyCode: async () => ({
          ok: true,
          ownerBypass: true,
          role: "teacher",
          schoolId: null,
          schoolName: null,
        }),
        completeOnboarding: async (body) => {
          completedBody = body;
          return { ok: true };
        },
      }),
      { code: "TEACH-ROCKET-4821", role: "teacher" },
    );
    assert.deepEqual(completedBody, {
      schoolId: null,
      role: "teacher",
      ownerBypass: true,
    });
    assert.deepEqual(result, {
      ok: true,
      role: "teacher",
      schoolName: null,
      ownerBypass: true,
      rosterOk: true,
      rosterNote: null,
    });
  }
}

void main().then(() => {
  console.log("roleCodeEntry.test: all cases pass — OK");
});
