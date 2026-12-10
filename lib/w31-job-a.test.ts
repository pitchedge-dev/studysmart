/**
 * Tests for Wave 31 Job A (Dec 10 2026) — school-code joins that
 * say "You're in!" but write no membership row.
 *
 * ROOT CAUSE (Dec 10 combined re-test, deployment 935c6a0): the
 * Free welcome popup's and the Account modal's code joins for
 * Admin (TEST-ADMIN-1003), Principal (TEST-PRINCIPAL-1005) and
 * Tech (TEST-TECH-1004) verified the code, showed "You're in!
 * You're set up as [Role] at Test School", and routed to the
 * portal — but wrote NO school_memberships row, so the portals
 * blocked with "You don't have a membership at this school yet."
 * The /?role= wizard joins for Teacher (pending row) and Student
 * (approved row) worked. The two paths make the SAME /complete
 * call, so the difference is not the request: student/teacher
 * have a client-side joinSchool fallback (RLS lets them
 * self-insert), while administration / tech_department have NO
 * client-side write at all (RLS 0016 forbids self-insert) — the
 * server RPC create_school_membership_for_onboarding is their
 * ONLY path, and live it returned membershipCreated: false.
 *
 * FIX: the membership helper (lib/membershipForVerifiedCode.ts)
 * gains a third rung — when both RPC attempts fail, the
 * service-role client inserts the row directly (same per-role
 * status rule, same 0050 in-place upgrade rule), so the RPC
 * function is no longer a single point of failure for admin /
 * tech. The Executive and Tech portals now pass the session
 * token to getMySchoolMembership (the Teacher portal already
 * did — the token-less read silently returns nothing). The
 * Account modal's reset effect no longer wipes the "You're in!"
 * banner when the profile settles after a join (the Tech join's
 * form resetting with no visible success banner).
 *
 * Every branch is proved with fakes: no network, no database.
 * The live proof (fresh accounts signup59 onward, one per code
 * section, each producing a school_memberships row and an
 * opening portal) is the parent's preview re-test.
 *
 * Run: npx tsx lib/w31-job-a.test.ts
 * (Plain node:assert, no test runner, no network — same
 * convention as the other lib/*.test.ts files. Relative imports
 * only. No top-level await: tsx in this repo compiles to CJS,
 * which rejects it — the async checks live in main() below.)
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  createMembershipForVerifiedCode,
  membershipStatusForRole,
  upgradedMembershipStatus,
  type MembershipDirectRow,
  type MembershipDirectStore,
  type MembershipRpcCaller,
} from "./membershipForVerifiedCode";
import {
  enterSchoolRoleCode,
  type RoleCodeVerifyResult,
} from "./roleCodeEntry";
import {
  onboardingRoleToMembershipRole,
  parseRoleCode,
  roleRoute,
} from "./roleCodes";
import { WELCOME_CODE_SECTIONS } from "./freeWelcomePopup";

const SCHOOL_ID = "00000000-0000-0000-0000-000000000001";
const USER_ID = "00000000-0000-0000-0000-000000000099";

type RpcCall = { fn: string; args: Record<string, unknown> };
type RpcResult = {
  data: unknown;
  error: { code?: string; message?: string } | null;
};

/** A scripted RPC caller: each function name maps to a queue of
 *  results (or a throw), and every call is recorded. */
function fakeCaller(
  script: Record<string, Array<RpcResult | Error>>,
): MembershipRpcCaller & { calls: RpcCall[] } {
  const calls: RpcCall[] = [];
  const queues = new Map<string, Array<RpcResult | Error>>(
    Object.entries(script).map(([fn, results]) => [fn, [...results]]),
  );
  return {
    calls,
    rpc: async (fn, args) => {
      calls.push({ fn, args });
      const queue = queues.get(fn);
      if (!queue || queue.length === 0) {
        throw new Error(`fakeCaller: no scripted result for ${fn}`);
      }
      const next = queue.shift() as RpcResult | Error;
      if (next instanceof Error) throw next;
      return next;
    },
  };
}

const OK: RpcResult = { data: true, error: null };
/** The RPC function is not visible to PostgREST — the Dec 10
 *  failure mode: the live call fails this way on both clients. */
const RPC_MISSING: RpcResult = {
  data: null,
  error: {
    code: "PGRST202",
    message:
      "Could not find the function public.create_school_membership_for_onboarding in the schema cache",
  },
};

function verifyRow(role: string, kind = "shared"): RpcResult {
  return {
    data: [
      {
        school_id: SCHOOL_ID,
        role,
        kind,
        expires_at: null,
        school_name: "Test School",
        subscription_status: "pilot",
        pilot_redeemed_at: null,
      },
    ],
    error: null,
  };
}

type DirectCall =
  | { kind: "insert"; row: MembershipDirectRow }
  | { kind: "read"; userId: string; schoolId: string }
  | {
      kind: "update";
      userId: string;
      schoolId: string;
      patch: { role: string; status: string };
    };

/** A fake direct store backed by an in-memory row list, so the
 *  insert/read/update ladder behaves like the table: an insert
 *  for an existing (school, user) conflicts with 23505, a read
 *  returns the held row, an update rewrites it in place.
 *  `failInsert` forces every insert to fail that way instead. */
function fakeDirectStore(
  seed: MembershipDirectRow[] = [],
  failInsert?: { code?: string; message?: string },
): MembershipDirectStore & {
  calls: DirectCall[];
  rows: MembershipDirectRow[];
} {
  const rows = [...seed];
  const calls: DirectCall[] = [];
  return {
    calls,
    rows,
    insertMembership: async (row) => {
      calls.push({ kind: "insert", row });
      if (failInsert) {
        return { ok: false, code: failInsert.code, message: failInsert.message };
      }
      if (
        rows.some(
          (r) => r.schoolId === row.schoolId && r.userId === row.userId,
        )
      ) {
        return {
          ok: false,
          code: "23505",
          message:
            'duplicate key value violates unique constraint "school_memberships_school_id_user_id_key"',
        };
      }
      rows.push({ ...row });
      return { ok: true };
    },
    readMembership: async (userId, schoolId) => {
      calls.push({ kind: "read", userId, schoolId });
      const found = rows.find(
        (r) => r.schoolId === schoolId && r.userId === userId,
      );
      return found ? { role: found.role, status: found.status } : null;
    },
    updateMembership: async (userId, schoolId, patch) => {
      calls.push({ kind: "update", userId, schoolId, patch });
      const found = rows.find(
        (r) => r.schoolId === schoolId && r.userId === userId,
      );
      if (!found) return { ok: false, message: "no row" };
      found.role = patch.role as MembershipDirectRow["role"];
      found.status = patch.status as MembershipDirectRow["status"];
      return { ok: true };
    },
  };
}

/** The live test code for each welcome-popup section — the codes
 *  the re-test types, one per section. */
const TEST_CODES: Record<string, string> = {
  admin: "TEST-ADMIN-1003",
  principal: "TEST-PRINCIPAL-1005",
  teacher: "TEST-TEACHER-1002",
  student: "TEST-STUDENT-1001",
  tech: "TEST-TECH-1004",
};

// ---------------------------------------------------------------------------
// The per-role status rule, from the wizard's existing behavior:
// teacher starts pending (an admin approves them); every other
// role is approved at once (the code itself is the vetting).
// ---------------------------------------------------------------------------
assert.equal(membershipStatusForRole("teacher"), "pending");
assert.equal(membershipStatusForRole("student"), "approved");
assert.equal(membershipStatusForRole("administration"), "approved");
assert.equal(membershipStatusForRole("tech_department"), "approved");

// The 0050 upgrade rule, mirrored from the RPC: an
// already-approved member keeps 'approved' whatever the new
// role's normal status is; otherwise the new role's status
// applies.
assert.equal(upgradedMembershipStatus("approved", "pending"), "approved");
assert.equal(upgradedMembershipStatus("approved", "approved"), "approved");
assert.equal(upgradedMembershipStatus("pending", "approved"), "approved");
assert.equal(upgradedMembershipStatus("pending", "pending"), "pending");
assert.equal(upgradedMembershipStatus("rejected", "pending"), "pending");

async function main(): Promise<void> {
  // 1. All five code sections: both RPC attempts fail (the Dec 10
  // live failure), the direct write still creates the row — with
  // the membership role and status the wizard produces for that
  // role. A fresh account per section, like the re-test.
  for (const section of WELCOME_CODE_SECTIONS) {
    const code = TEST_CODES[section.id];
    const parsed = parseRoleCode(code);
    assert.ok(parsed, `${section.id} test code must parse`);
    assert.equal(
      parsed.role,
      section.role,
      `${section.id} test code must grant ${section.role}`,
    );
    // The stored row's role: a principal code is stored as
    // 'administration' with kind 'principal' (migration 0053).
    const storedRole =
      section.id === "principal" ? "administration" : section.role;
    const storedKind = section.id === "principal" ? "principal" : "shared";
    const authed = fakeCaller({
      verify_school_role_code: [verifyRow(storedRole, storedKind)],
      create_school_membership_for_onboarding: [RPC_MISSING],
    });
    const service = fakeCaller({
      create_school_membership_for_onboarding: [RPC_MISSING],
    });
    const direct = fakeDirectStore();
    const result = await createMembershipForVerifiedCode(
      authed,
      service,
      USER_ID,
      SCHOOL_ID,
      section.role,
      code,
      direct,
    );
    assert.equal(
      result.created,
      true,
      `${section.id} join must create a row even when the RPC is dead`,
    );
    // Both RPC rungs were tried first — the direct write is a
    // fallback, never a replacement for the RPC.
    assert.ok(
      authed.calls.some(
        (c) => c.fn === "create_school_membership_for_onboarding",
      ),
      `${section.id}: the user-client RPC must be tried first`,
    );
    assert.ok(
      service.calls.some(
        (c) => c.fn === "create_school_membership_for_onboarding",
      ),
      `${section.id}: the service-role RPC must be tried second`,
    );
    assert.equal(
      direct.rows.length,
      1,
      `${section.id}: exactly one membership row must be written`,
    );
    const row = direct.rows[0] as MembershipDirectRow;
    assert.equal(row.userId, USER_ID);
    assert.equal(row.schoolId, SCHOOL_ID);
    assert.equal(
      row.role,
      onboardingRoleToMembershipRole(section.role),
      `${section.id}: the row carries the membership role`,
    );
    assert.equal(
      row.status,
      membershipStatusForRole(section.role),
      `${section.id}: the row carries the wizard's status for the role`,
    );
  }
  // The principal section's row is a school_admin row, approved
  // at once — there is no separate Principal membership role.
  {
    const authed = fakeCaller({
      verify_school_role_code: [verifyRow("administration", "principal")],
      create_school_membership_for_onboarding: [RPC_MISSING],
    });
    const service = fakeCaller({
      create_school_membership_for_onboarding: [RPC_MISSING],
    });
    const direct = fakeDirectStore();
    const result = await createMembershipForVerifiedCode(
      authed,
      service,
      USER_ID,
      SCHOOL_ID,
      "administration",
      "TEST-PRINCIPAL-1005",
      direct,
    );
    assert.equal(result.created, true);
    assert.deepEqual(direct.rows, [
      {
        schoolId: SCHOOL_ID,
        userId: USER_ID,
        role: "school_admin",
        status: "approved",
      },
    ]);
  }

  // 2. RPC success short-circuits: the direct store is never
  // touched when the user-client RPC creates the row.
  {
    const authed = fakeCaller({
      verify_school_role_code: [verifyRow("administration")],
      create_school_membership_for_onboarding: [OK],
    });
    const service = fakeCaller({
      create_school_membership_for_onboarding: [OK],
    });
    const direct = fakeDirectStore();
    const result = await createMembershipForVerifiedCode(
      authed,
      service,
      USER_ID,
      SCHOOL_ID,
      "administration",
      "TEST-ADMIN-1003",
      direct,
    );
    assert.equal(result.created, true);
    assert.equal(direct.calls.length, 0);
    assert.equal(service.calls.length, 0);
  }

  // 3. A conflicting direct insert upgrades the held row in
  // place (0050 rule): a student/approved member who verifies a
  // teacher code becomes teacher/APPROVED — the approval they
  // already hold is kept, never demoted to pending.
  {
    const authed = fakeCaller({
      verify_school_role_code: [verifyRow("teacher")],
      create_school_membership_for_onboarding: [RPC_MISSING],
    });
    const service = fakeCaller({
      create_school_membership_for_onboarding: [RPC_MISSING],
    });
    const direct = fakeDirectStore([
      {
        schoolId: SCHOOL_ID,
        userId: USER_ID,
        role: "student",
        status: "approved",
      },
    ]);
    const result = await createMembershipForVerifiedCode(
      authed,
      service,
      USER_ID,
      SCHOOL_ID,
      "teacher",
      "TEST-TEACHER-1002",
      direct,
    );
    assert.equal(result.created, true);
    assert.deepEqual(direct.rows, [
      {
        schoolId: SCHOOL_ID,
        userId: USER_ID,
        role: "teacher",
        status: "approved",
      },
    ]);
    assert.ok(
      direct.calls.some((c) => c.kind === "update"),
      "the stale row must be upgraded in place, not left behind",
    );
  }

  // 4. The other upgrade branch: a pending teacher who verifies
  // an admin code becomes school_admin/approved (the new role's
  // approved status wins over the held pending one).
  {
    const authed = fakeCaller({
      verify_school_role_code: [verifyRow("administration")],
      create_school_membership_for_onboarding: [RPC_MISSING],
    });
    const service = fakeCaller({
      create_school_membership_for_onboarding: [RPC_MISSING],
    });
    const direct = fakeDirectStore([
      {
        schoolId: SCHOOL_ID,
        userId: USER_ID,
        role: "teacher",
        status: "pending",
      },
    ]);
    const result = await createMembershipForVerifiedCode(
      authed,
      service,
      USER_ID,
      SCHOOL_ID,
      "administration",
      "TEST-ADMIN-1003",
      direct,
    );
    assert.equal(result.created, true);
    assert.deepEqual(direct.rows, [
      {
        schoolId: SCHOOL_ID,
        userId: USER_ID,
        role: "school_admin",
        status: "approved",
      },
    ]);
  }

  // 5. A conflicting insert for a row that already matches is
  // already correct — created, with no update written.
  {
    const authed = fakeCaller({
      verify_school_role_code: [verifyRow("administration")],
      create_school_membership_for_onboarding: [RPC_MISSING],
    });
    const service = fakeCaller({
      create_school_membership_for_onboarding: [RPC_MISSING],
    });
    const direct = fakeDirectStore([
      {
        schoolId: SCHOOL_ID,
        userId: USER_ID,
        role: "school_admin",
        status: "approved",
      },
    ]);
    const result = await createMembershipForVerifiedCode(
      authed,
      service,
      USER_ID,
      SCHOOL_ID,
      "administration",
      "TEST-ADMIN-1003",
      direct,
    );
    assert.equal(result.created, true);
    assert.equal(
      direct.calls.filter((c) => c.kind === "update").length,
      0,
      "an already-correct row must not be rewritten",
    );
  }

  // 6. The pilot teacher seat cap is a policy refusal, not a
  // technical failure: the 0048 trigger raises it on the direct
  // write too, and it still maps to teacher-seat-cap (the portal
  // is genuinely NOT open for this teacher).
  {
    const authed = fakeCaller({
      verify_school_role_code: [verifyRow("teacher")],
      create_school_membership_for_onboarding: [RPC_MISSING],
    });
    const service = fakeCaller({
      create_school_membership_for_onboarding: [RPC_MISSING],
    });
    const direct = fakeDirectStore([], {
      message: "pilot_teacher_cap_reached",
    });
    const result = await createMembershipForVerifiedCode(
      authed,
      service,
      USER_ID,
      SCHOOL_ID,
      "teacher",
      "TEST-TEACHER-1002",
      direct,
    );
    assert.deepEqual(result, {
      created: false,
      reason: "teacher-seat-cap",
      detail: "pilot_teacher_cap_reached",
    });
  }

  // 7. A direct write that fails for another reason is an honest
  // membership-error carrying the database's own message — the
  // next re-test can name the cause (e.g. a role CHECK the live
  // database does not widen yet) instead of guessing.
  {
    const authed = fakeCaller({
      verify_school_role_code: [verifyRow("tech_department")],
      create_school_membership_for_onboarding: [RPC_MISSING],
    });
    const service = fakeCaller({
      create_school_membership_for_onboarding: [RPC_MISSING],
    });
    const direct = fakeDirectStore([], {
      code: "23514",
      message:
        'new row for relation "school_memberships" violates check constraint "school_memberships_role_check"',
    });
    const result = await createMembershipForVerifiedCode(
      authed,
      service,
      USER_ID,
      SCHOOL_ID,
      "tech_department",
      "TEST-TECH-1004",
      direct,
    );
    assert.equal(result.created, false);
    if (!result.created) {
      assert.equal(result.reason, "membership-error");
      assert.match(result.detail ?? "", /school_memberships_role_check/);
    }
  }

  // 8. No service client, no direct rung: the RPC reason stands,
  // honestly — the old behavior is preserved when there is no
  // third rung to fall through to.
  {
    const authed = fakeCaller({
      verify_school_role_code: [verifyRow("administration")],
      create_school_membership_for_onboarding: [RPC_MISSING],
    });
    const result = await createMembershipForVerifiedCode(
      authed,
      null,
      USER_ID,
      SCHOOL_ID,
      "administration",
      "TEST-ADMIN-1003",
    );
    assert.deepEqual(result, {
      created: false,
      reason: "membership-missing",
      detail:
        "Could not find the function public.create_school_membership_for_onboarding in the schema cache",
    });
  }

  // 9. A code that does not match this school + role never
  // reaches any write — the direct rung included.
  {
    const authed = fakeCaller({
      verify_school_role_code: [verifyRow("student")],
      create_school_membership_for_onboarding: [OK],
    });
    const service = fakeCaller({
      create_school_membership_for_onboarding: [OK],
    });
    const direct = fakeDirectStore();
    const result = await createMembershipForVerifiedCode(
      authed,
      service,
      USER_ID,
      SCHOOL_ID,
      "teacher",
      "TEST-STUDENT-1001",
      direct,
    );
    assert.deepEqual(result, { created: false, reason: "verify-no-match" });
    assert.equal(direct.calls.length, 0);
    assert.equal(
      authed.calls.filter(
        (c) => c.fn === "create_school_membership_for_onboarding",
      ).length,
      0,
    );
  }

  // 10. The popup/modal path (enterSchoolRoleCode — the same
  // helper both surfaces use): every one of the five sections
  // verifies, gets its roster row from the server, and lands on
  // its own portal. This is the Dec 10 re-test's acceptance, at
  // the helper level: rosterOk true for ALL five roles, not just
  // the student/teacher fallback.
  for (const section of WELCOME_CODE_SECTIONS) {
    const code = TEST_CODES[section.id];
    const result = await enterSchoolRoleCode(
      {
        verifyCode: async (
          typed,
          verifyRole,
        ): Promise<RoleCodeVerifyResult> => {
          const parsed = parseRoleCode(typed);
          if (!parsed || parsed.role !== verifyRole) {
            return { ok: false, reason: "That code isn't recognised." };
          }
          return {
            ok: true,
            schoolId: SCHOOL_ID,
            schoolName: "Test School",
          };
        },
        completeOnboarding: async (body) => {
          // The verified code rides to /complete so the server
          // creates the membership row — the whole fix rides on
          // this body carrying the code.
          assert.equal(body.code, code);
          assert.equal(body.schoolId, SCHOOL_ID);
          assert.equal(body.role, section.role);
          return { ok: true, membershipCreated: true };
        },
        userId: USER_ID,
      },
      { code, role: section.role },
    );
    assert.equal(result.ok, true, `${section.id} code must verify`);
    if (result.ok) {
      assert.equal(result.role, section.role);
      assert.equal(result.rosterOk, true, `${section.id} must get a roster row`);
      assert.equal(result.rosterNote, null);
      assert.equal(
        roleRoute(result.role),
        section.portalRoute,
        `${section.id} code must land on ${section.portalRoute}`,
      );
    }
  }

  // 11. Admin/tech still have no client-side join: when the
  // server cannot create the row, the client reports it honestly
  // instead of faking a join — the server (with its new direct
  // rung) is now expected to create it, but a failure is never
  // papered over.
  {
    let joinCalls = 0;
    const result = await enterSchoolRoleCode(
      {
        verifyCode: async (): Promise<RoleCodeVerifyResult> => ({
          ok: true,
          schoolId: SCHOOL_ID,
          schoolName: "Test School",
        }),
        completeOnboarding: async () => ({
          ok: true,
          membershipCreated: false,
          membershipError:
            "We couldn't add you to your school's roster just yet — the roster update failed. Your code is verified and your portal is open.",
        }),
        joinSchool: async () => {
          joinCalls += 1;
          return true;
        },
        userId: USER_ID,
      },
      { code: "TEST-TECH-1004", role: "tech_department" },
    );
    assert.equal(joinCalls, 0);
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.rosterOk, false);
      assert.match(result.rosterNote ?? "", /roster update failed/);
    }
  }

  // 12. The portal read fix: the Executive and Tech portals pass
  // the session token to getMySchoolMembership, exactly like the
  // Teacher portal already does — the token-less read silently
  // returns nothing, which blocked the portals even for a user
  // whose row exists.
  {
    const executive = readFileSync(
      join(process.cwd(), "app", "school-admin", "executive", "page.tsx"),
      "utf8",
    );
    const tech = readFileSync(
      join(process.cwd(), "app", "school-admin", "tech", "page.tsx"),
      "utf8",
    );
    for (const [name, source] of [
      ["executive", executive],
      ["tech", tech],
    ] as const) {
      assert.ok(
        source.includes(
          "getMySchoolMembership(found.id, session.user.id, session.access_token)",
        ),
        `${name} portal must pass the session token to getMySchoolMembership`,
      );
    }
    // The /complete route wires the direct store from the service
    // client — the third rung is reachable from the real call.
    const completeRoute = readFileSync(
      join(process.cwd(), "app", "api", "onboarding", "complete", "route.ts"),
      "utf8",
    );
    assert.ok(
      completeRoute.includes("directStoreFor(service)"),
      "/api/onboarding/complete must wire the direct store",
    );
  }

  // 13. The Tech banner fix: the Account modal's message-clear
  // effect runs only on an open transition (guarded by refs), so
  // a successful join's "You're in!" banner survives the profile
  // settling via onAuthChanged(). The profile-sync effect keeps
  // the profile deps and never clears a message.
  {
    const modal = readFileSync(
      join(process.cwd(), "components", "AuthModal.tsx"),
      "utf8",
    );
    const resetStart = modal.indexOf("Wave 31 Job A — open-transition reset");
    assert.ok(resetStart > 0, "the reset effect must be marked");
    const resetEnd = modal.indexOf(
      "}, [open, initialMode, initialAccountSection, user?.id]);",
      resetStart,
    );
    assert.ok(resetEnd > resetStart, "the reset effect must end");
    const resetBlock = modal.slice(resetStart, resetEnd);
    assert.ok(
      resetBlock.includes("prevAuthModalOpenRef"),
      "the reset effect must be guarded by the open-transition ref",
    );
    assert.ok(
      resetBlock.includes("setRoleCodeMessage(null)"),
      "the reset effect must still clear the role-code message on open",
    );
    assert.ok(
      !resetBlock.includes("profile?.onboarding_school_role"),
      "the reset effect must NOT re-run when the profile settles after a join",
    );
    const syncStart = modal.indexOf("Profile sync (was the second half");
    assert.ok(syncStart > 0, "the profile-sync effect must be marked");
    const syncEnd = modal.indexOf("profile?.onboarding_school_role]);", syncStart);
    assert.ok(syncEnd > syncStart, "the profile-sync effect must end");
    const syncBlock = modal.slice(syncStart, syncEnd);
    assert.ok(
      syncBlock.includes("profile?.onboarding_school_role"),
      "the profile sync must still re-run when the profile settles",
    );
    assert.ok(
      !syncBlock.includes("setRoleCodeMessage(null)"),
      "the profile sync must never clear the role-code banner",
    );
  }
}

void main().then(() => {
  console.log("w31-job-a: all checks passed");
});
