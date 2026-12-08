/**
 * Logic tests for Wave 13 Fix 1: the membership row for a verified
 * admin/tech code is created by the server RPC — with a service-role
 * fallback when the signed-in user's own call fails — and a failure
 * reports its exact reason instead of a bare false.
 *
 * Run: npx tsx lib/wave13-membership.test.ts
 * (Plain node:assert, no test runner, no network — same convention
 * as the other lib/*.test.ts files. Relative imports only. No
 * top-level await: tsx in this repo compiles to CJS, which
 * rejects it — the async checks live in main() below.)
 */
import assert from "node:assert";
import {
  createMembershipForVerifiedCode,
  membershipFailureMessage,
  type MembershipFailureReason,
  type MembershipRpcCaller,
} from "./membershipForVerifiedCode";
import { saveOnboardingChoice } from "./onboarding";

const SCHOOL_ID = "00000000-0000-0000-0000-000000000001";
const OTHER_SCHOOL_ID = "00000000-0000-0000-0000-000000000002";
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
const MISSING_FN: RpcResult = {
  data: null,
  error: {
    code: "PGRST202",
    message: "Could not find the function public.create_school_membership_for_onboarding in the schema cache",
  },
};
const DENIED: RpcResult = {
  data: null,
  error: { code: "42501", message: "permission denied for function" },
};
const DB_ERROR: RpcResult = {
  data: null,
  error: { code: "XX000", message: "internal error" },
};
const REFUSED: RpcResult = { data: false, error: null };

function verifyRow(overrides: Record<string, unknown> = {}): RpcResult {
  return {
    data: [
      {
        school_id: SCHOOL_ID,
        role: "administration",
        kind: "shared",
        expires_at: null,
        school_name: "Test School",
        subscription_status: "pilot",
        pilot_redeemed_at: null,
        ...overrides,
      },
    ],
    error: null,
  };
}

// ---------------------------------------------------------------------------
// The failure messages are distinct and name the cause
// ---------------------------------------------------------------------------
const reasons: MembershipFailureReason[] = [
  "verify-failed",
  "verify-no-match",
  "membership-missing",
  "membership-denied",
  "membership-error",
  "membership-refused",
];
const messages = reasons.map((r) => membershipFailureMessage(r));
assert.equal(
  new Set(messages).size,
  reasons.length,
  "every failure reason has its own sentence",
);
for (const message of messages) {
  assert.match(message, /roster/, "each message names the roster");
  assert.match(
    message,
    /portal is open/,
    "each message says the portal is still open (the code verified)",
  );
}
assert.match(
  membershipFailureMessage("membership-missing"),
  /hasn't been applied yet/,
  "a missing function names the unapplied migration",
);
assert.match(
  membershipFailureMessage("verify-no-match"),
  /doesn't match this school and role/,
  "a mismatch names the mismatch",
);
// Wave 15 Job 1 — the teacher-seat-cap message is the deliberate
// exception to the "portal is open" rule above: the pilot already
// has 5 teachers, so the portal is genuinely NOT open for this
// teacher, and the message must never claim otherwise.
assert.match(
  membershipFailureMessage("teacher-seat-cap"),
  /already has 5 teachers/,
  "the seat cap names the 5-teacher cap",
);
assert.doesNotMatch(
  membershipFailureMessage("teacher-seat-cap"),
  /portal is open/,
  "the seat cap never claims the portal is open",
);

async function main(): Promise<void> {
  // 1. Happy path (admin): the user client creates the row, the
  // service client is never touched, and no user id is passed —
  // the function uses auth.uid().
  {
    const authed = fakeCaller({
      verify_school_role_code: [verifyRow()],
      create_school_membership_for_onboarding: [OK],
    });
    const service = fakeCaller({});
    const out = await createMembershipForVerifiedCode(
      authed,
      service,
      USER_ID,
      SCHOOL_ID,
      "administration",
      "TEST-ADMIN-1003",
    );
    assert.deepEqual(out, { created: true }, "admin happy path creates");
    assert.equal(service.calls.length, 0, "no service fallback on success");
    const call = authed.calls.find(
      (c) => c.fn === "create_school_membership_for_onboarding",
    );
    assert.ok(call, "membership RPC called");
    assert.equal(call?.args.p_role, "school_admin", "admin maps to school_admin");
    assert.equal(
      "p_user_id" in (call?.args ?? {}),
      false,
      "the user client never names a user id (auth.uid() owns it)",
    );
  }

  // 2. Teacher: the membership role is teacher (pending server-side).
  {
    const authed = fakeCaller({
      verify_school_role_code: [verifyRow({ role: "teacher" })],
      create_school_membership_for_onboarding: [OK],
    });
    const out = await createMembershipForVerifiedCode(
      authed,
      null,
      USER_ID,
      SCHOOL_ID,
      "teacher",
      "TEST-TEACHER-1002",
    );
    assert.deepEqual(out, { created: true }, "teacher happy path creates");
    const call = authed.calls.find(
      (c) => c.fn === "create_school_membership_for_onboarding",
    );
    assert.equal(call?.args.p_role, "teacher", "teacher stays teacher");
  }

  // 3. The user-client call fails as "function does not exist" —
  // the service fallback (naming the validated user) creates it.
  {
    const authed = fakeCaller({
      verify_school_role_code: [verifyRow()],
      create_school_membership_for_onboarding: [MISSING_FN],
    });
    const service = fakeCaller({
      create_school_membership_for_onboarding: [OK],
    });
    const out = await createMembershipForVerifiedCode(
      authed,
      service,
      USER_ID,
      SCHOOL_ID,
      "administration",
      "TEST-ADMIN-1003",
    );
    assert.deepEqual(out, { created: true }, "service fallback recovers a missing-function failure");
    const call = service.calls.find(
      (c) => c.fn === "create_school_membership_for_onboarding",
    );
    assert.equal(
      call?.args.p_user_id,
      USER_ID,
      "the service fallback names the validated user id",
    );
  }

  // 4. Permission denied on the user client — same recovery.
  {
    const authed = fakeCaller({
      verify_school_role_code: [verifyRow()],
      create_school_membership_for_onboarding: [DENIED],
    });
    const service = fakeCaller({
      create_school_membership_for_onboarding: [OK],
    });
    const out = await createMembershipForVerifiedCode(
      authed,
      service,
      USER_ID,
      SCHOOL_ID,
      "administration",
      "TEST-ADMIN-1003",
    );
    assert.deepEqual(out, { created: true }, "service fallback recovers a denial");
  }

  // 5. The user-client call raises (any other error) — fallback.
  {
    const authed = fakeCaller({
      verify_school_role_code: [verifyRow()],
      create_school_membership_for_onboarding: [DB_ERROR],
    });
    const service = fakeCaller({
      create_school_membership_for_onboarding: [OK],
    });
    const out = await createMembershipForVerifiedCode(
      authed,
      service,
      USER_ID,
      SCHOOL_ID,
      "administration",
      "TEST-ADMIN-1003",
    );
    assert.deepEqual(out, { created: true }, "service fallback recovers a raised error");
  }

  // 6. The user-client call runs but returns false — fallback.
  {
    const authed = fakeCaller({
      verify_school_role_code: [verifyRow()],
      create_school_membership_for_onboarding: [REFUSED],
    });
    const service = fakeCaller({
      create_school_membership_for_onboarding: [OK],
    });
    const out = await createMembershipForVerifiedCode(
      authed,
      service,
      USER_ID,
      SCHOOL_ID,
      "administration",
      "TEST-ADMIN-1003",
    );
    assert.deepEqual(out, { created: true }, "service fallback recovers a refusal");
  }

  // 7. Both clients report the function missing — the reason names
  // it, so the re-test knows the migration is not live.
  {
    const authed = fakeCaller({
      verify_school_role_code: [verifyRow()],
      create_school_membership_for_onboarding: [MISSING_FN],
    });
    const service = fakeCaller({
      create_school_membership_for_onboarding: [MISSING_FN],
    });
    const out = await createMembershipForVerifiedCode(
      authed,
      service,
      USER_ID,
      SCHOOL_ID,
      "administration",
      "TEST-ADMIN-1003",
    );
    assert.equal(out.created, false, "both missing: not created");
    assert.equal(
      (out as { reason?: string }).reason,
      "membership-missing",
      "both missing: the reason names the missing function",
    );
  }

  // 8. Both clients denied — the reason names the denial.
  {
    const authed = fakeCaller({
      verify_school_role_code: [verifyRow()],
      create_school_membership_for_onboarding: [DENIED],
    });
    const service = fakeCaller({
      create_school_membership_for_onboarding: [DENIED],
    });
    const out = await createMembershipForVerifiedCode(
      authed,
      service,
      USER_ID,
      SCHOOL_ID,
      "administration",
      "TEST-ADMIN-1003",
    );
    assert.equal(
      (out as { reason?: string }).reason,
      "membership-denied",
      "both denied: the reason names the denial",
    );
  }

  // 9. No service key configured — the user-client failure stands
  // alone, with its own reason (never a silent false).
  {
    const authed = fakeCaller({
      verify_school_role_code: [verifyRow()],
      create_school_membership_for_onboarding: [DENIED],
    });
    const out = await createMembershipForVerifiedCode(
      authed,
      null,
      USER_ID,
      SCHOOL_ID,
      "administration",
      "TEST-ADMIN-1003",
    );
    assert.deepEqual(
      out,
      {
        created: false,
        reason: "membership-denied",
        detail: "permission denied for function",
      },
      "no service key: the user-client reason is reported",
    );
  }

  // 10. Re-verification says the code belongs to another role —
  // no membership RPC is ever called (a code can never create a
  // row for a role it does not belong to).
  {
    const authed = fakeCaller({
      verify_school_role_code: [verifyRow({ role: "student" })],
    });
    const service = fakeCaller({
      create_school_membership_for_onboarding: [OK],
    });
    const out = await createMembershipForVerifiedCode(
      authed,
      service,
      USER_ID,
      SCHOOL_ID,
      "administration",
      "TEST-ADMIN-1003",
    );
    assert.equal(out.created, false, "wrong role: not created");
    assert.equal(
      (out as { reason?: string }).reason,
      "verify-no-match",
      "wrong role: the reason names the mismatch",
    );
    assert.equal(
      authed.calls.filter(
        (c) => c.fn === "create_school_membership_for_onboarding",
      ).length,
      0,
      "wrong role: the membership RPC is never called",
    );
    assert.equal(service.calls.length, 0, "wrong role: no fallback either");
  }

  // 11. Wrong school — same guard.
  {
    const authed = fakeCaller({
      verify_school_role_code: [verifyRow({ school_id: OTHER_SCHOOL_ID })],
    });
    const out = await createMembershipForVerifiedCode(
      authed,
      null,
      USER_ID,
      SCHOOL_ID,
      "administration",
      "TEST-ADMIN-1003",
    );
    assert.equal(
      (out as { reason?: string }).reason,
      "verify-no-match",
      "wrong school: the reason names the mismatch",
    );
    assert.equal(
      authed.calls.filter(
        (c) => c.fn === "create_school_membership_for_onboarding",
      ).length,
      0,
      "wrong school: the membership RPC is never called",
    );
  }

  // 12. The re-verification itself errors — verify-failed, and the
  // membership RPC is never called.
  {
    const authed = fakeCaller({
      verify_school_role_code: [DB_ERROR],
    });
    const out = await createMembershipForVerifiedCode(
      authed,
      null,
      USER_ID,
      SCHOOL_ID,
      "administration",
      "TEST-ADMIN-1003",
    );
    assert.equal(
      (out as { reason?: string }).reason,
      "verify-failed",
      "verify error: the reason names the failed re-check",
    );
    assert.equal(
      authed.calls.filter(
        (c) => c.fn === "create_school_membership_for_onboarding",
      ).length,
      0,
      "verify error: the membership RPC is never called",
    );
  }

  // 13. The re-verification returns no rows (unknown code) — the
  // code does not match this school + role, never a membership row.
  {
    const authed = fakeCaller({
      verify_school_role_code: [{ data: [], error: null }],
    });
    const out = await createMembershipForVerifiedCode(
      authed,
      null,
      USER_ID,
      SCHOOL_ID,
      "administration",
      "TEST-ADMIN-1003",
    );
    assert.equal(
      (out as { reason?: string }).reason,
      "verify-no-match",
      "no verify row: the code does not match",
    );
  }

  // 14. Wave 15 Job 1 — the pilot already has 5 teachers: the
  // membership RPC raises 'pilot_teacher_cap_reached' (migration
  // 0048) on both clients, and the reason names the seat cap —
  // never a generic failure, never a silent false.
  {
    const CAP: RpcResult = {
      data: null,
      error: { code: "P0001", message: "pilot_teacher_cap_reached" },
    };
    const authed = fakeCaller({
      verify_school_role_code: [verifyRow({ role: "teacher" })],
      create_school_membership_for_onboarding: [CAP],
    });
    const service = fakeCaller({
      create_school_membership_for_onboarding: [CAP],
    });
    const out = await createMembershipForVerifiedCode(
      authed,
      service,
      USER_ID,
      SCHOOL_ID,
      "teacher",
      "TEST-TEACHER-1002",
    );
    assert.equal(out.created, false, "seat cap: not created");
    assert.equal(
      (out as { reason?: string }).reason,
      "teacher-seat-cap",
      "seat cap: the reason names the cap",
    );
  }

  // 15. saveOnboardingChoice threads the server's exact reason
  // through to the wizard (and never invents one).
  {
    const memory = new Map<string, string>();
    const storage = {
      getItem: (k: string) => memory.get(k) ?? null,
      setItem: (k: string, v: string) => {
        memory.set(k, v);
      },
      removeItem: (k: string) => {
        memory.delete(k);
      },
    };
    const withReason = await saveOnboardingChoice(
      async () => ({
        ok: true,
        membershipCreated: false,
        membershipError: membershipFailureMessage("membership-missing"),
      }),
      storage,
      { schoolId: SCHOOL_ID, role: "administration", code: "TEST-ADMIN-1003" },
    );
    assert.equal(withReason.saved, "server", "server save reports server");
    assert.equal(
      (withReason as { membershipError?: string }).membershipError,
      membershipFailureMessage("membership-missing"),
      "the exact reason rides back to the wizard",
    );
    const withoutReason = await saveOnboardingChoice(
      async () => ({ ok: true, membershipCreated: true }),
      storage,
      { schoolId: SCHOOL_ID, role: "administration", code: "TEST-ADMIN-1003" },
    );
    assert.equal(
      "membershipError" in withoutReason,
      false,
      "a created membership carries no error",
    );
  }
}

void main().then(() => {
  console.log("lib/wave13-membership.test.ts: all checks passed");
});
