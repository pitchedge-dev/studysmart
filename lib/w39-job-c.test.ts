/**
 * Wave 39 Job C tests (Dec 12 2026) — sign-up code validated too
 * late. Wave 38 verified only role codes before account creation;
 * an invalid Scholar/VIP code was format-checked alone, created
 * the account, and only then failed. These tests pin the fix:
 * every code that would bind after creation is collected for a
 * server pre-check, the verdict logic fails closed, unknown and
 * already-used codes are indistinguishable, and the verify path
 * is read-only (never consumes a code).
 * Run: npx tsx lib/w39-job-c.test.ts
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseSignupCode } from "./signupCode";
import { roleForAliasCode } from "./roleCodes";
import {
  classifySignupCodeVerifyResponse,
  collectSignupCodesToVerify,
  evaluateSignupCodeRow,
  evaluateSignupCodeRpcResult,
  SIGNUP_CODE_CHECK_FAILED_MESSAGE,
  SIGNUP_CODE_NOT_RECOGNISED_MESSAGE,
  signupCodeVerifyEndpoint,
} from "./signupCodeVerify";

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

const empty = {
  signupInput: "",
  scholarInput: "",
  pendingSignupCode: null,
  pendingScholarCode: null,
};

check("empty code everywhere = no pre-check, normal sign-up", () => {
  assert.deepStrictEqual(collectSignupCodesToVerify(empty), {
    ok: true,
    codes: [],
  });
  assert.deepStrictEqual(
    collectSignupCodesToVerify({ ...empty, signupInput: "  " }),
    { ok: true, codes: [] },
  );
});

check("invalid Scholar code in sign-up box is collected for server check (the reported bug)", () => {
  const result = collectSignupCodesToVerify({
    ...empty,
    signupInput: "SCH-XXXX-XXXX",
  });
  assert.strictEqual(result.ok, true);
  if (!result.ok) return;
  assert.deepStrictEqual(result.codes, [
    {
      parsed: { kind: "scholar", code: "SCHOLAR-XXXX-XXXX" },
      source: "signup-box",
    },
  ]);
  assert.strictEqual(
    signupCodeVerifyEndpoint(result.codes[0].parsed),
    "/api/signup-code/verify",
  );
});

check("every code type routes to a server pre-check", () => {
  const cases: [string, string][] = [
    ["SCHOLAR-ABCD-1234", "/api/signup-code/verify"],
    ["SCH-ABCD-1234", "/api/signup-code/verify"],
    ["MENLO-VIP30", "/api/signup-code/verify"],
    ["TEST-STUDENT-1001", "/api/onboarding/verify-role-code"],
    ["TEST-TEACHER-1002", "/api/onboarding/verify-role-code"],
    ["TEST-ADMIN-1003", "/api/onboarding/verify-role-code"],
    ["TEST-TECH-1004", "/api/onboarding/verify-role-code"],
    ["TEST-PRINCIPAL-1005", "/api/onboarding/verify-role-code"],
    ["FREETRIAL-TEST-001", "/api/onboarding/verify-role-code"],
    ["STU-4821", "/api/onboarding/verify-role-code"],
    ["TCH-4821", "/api/onboarding/verify-role-code"],
    ["ADM-4821", "/api/onboarding/verify-role-code"],
    ["TECH-4821", "/api/onboarding/verify-role-code"],
  ];
  for (const [raw, endpoint] of cases) {
    const result = collectSignupCodesToVerify({
      ...empty,
      signupInput: raw,
    });
    assert.strictEqual(result.ok, true, raw);
    if (!result.ok) continue;
    assert.strictEqual(result.codes.length, 1, raw);
    assert.strictEqual(
      signupCodeVerifyEndpoint(result.codes[0].parsed),
      endpoint,
      raw,
    );
  }
});

check("both boxes + saved pending codes are all checked, deduped", () => {
  const result = collectSignupCodesToVerify({
    signupInput: "MENLO-TEACHER-4821",
    scholarInput: "SCH-ABCD-1234",
    pendingSignupCode: { code: "MENLO-VIP30", kind: "vip" },
    // Same Scholar code as the scholar box, long spelling: once.
    pendingScholarCode: "SCHOLAR-ABCD-1234",
  });
  assert.strictEqual(result.ok, true);
  if (!result.ok) return;
  assert.deepStrictEqual(
    result.codes.map((c) => `${c.source}:${c.parsed.kind}:${c.parsed.code}`),
    [
      "signup-box:role:MENLO-TEACHER-4821",
      "scholar-box:scholar:SCHOLAR-ABCD-1234",
      "pending-signup:vip:MENLO-VIP30",
    ],
  );
});

check("a saved pending code alone is checked before creation", () => {
  const result = collectSignupCodesToVerify({
    ...empty,
    pendingScholarCode: "SCHOLAR-XXXX-XXXX",
  });
  assert.strictEqual(result.ok, true);
  if (!result.ok) return;
  assert.deepStrictEqual(result.codes, [
    {
      parsed: { kind: "scholar", code: "SCHOLAR-XXXX-XXXX" },
      source: "pending-scholar",
    },
  ]);
});

check("format-invalid entered code blocks with a plain message", () => {
  for (const [input, source] of [
    [{ signupInput: "hello" }, "signup-box"],
    [{ scholarInput: "not-a-code" }, "scholar-box"],
  ] as const) {
    const result = collectSignupCodesToVerify({ ...empty, ...input });
    assert.strictEqual(result.ok, false);
    if (result.ok) continue;
    assert.strictEqual(result.source, source);
    assert.ok(result.message.length > 0);
  }
});

check("verify response classification fails closed", () => {
  assert.deepStrictEqual(classifySignupCodeVerifyResponse({ ok: true }), {
    ok: true,
  });
  for (const body of [null, undefined, {}, { ok: "true" }, { ok: 1 }, []]) {
    const outcome = classifySignupCodeVerifyResponse(body);
    assert.strictEqual(outcome.ok, false, JSON.stringify(body));
  }
  assert.deepStrictEqual(
    classifySignupCodeVerifyResponse({
      ok: false,
      message: SIGNUP_CODE_NOT_RECOGNISED_MESSAGE,
    }),
    {
      ok: false,
      message: SIGNUP_CODE_NOT_RECOGNISED_MESSAGE,
      checkFailed: false,
    },
  );
  assert.deepStrictEqual(
    classifySignupCodeVerifyResponse({ ok: false, checkFailed: true }),
    {
      ok: false,
      message: SIGNUP_CODE_CHECK_FAILED_MESSAGE,
      checkFailed: true,
    },
  );
});

check("unknown and already-used codes are indistinguishable (no existence leak)", () => {
  const unknownScholar = evaluateSignupCodeRow("scholar", null);
  const usedScholar = evaluateSignupCodeRow("scholar", {
    status: "redeemed",
  });
  assert.deepStrictEqual(unknownScholar, usedScholar);
  assert.deepStrictEqual(unknownScholar, {
    ok: false,
    message: SIGNUP_CODE_NOT_RECOGNISED_MESSAGE,
    checkFailed: false,
  });
  const unknownVip = evaluateSignupCodeRow("vip", null);
  const usedVip = evaluateSignupCodeRow("vip", {
    redeemed_at: "2026-12-01T00:00:00Z",
  });
  assert.deepStrictEqual(unknownVip, usedVip);
  // RPC false (unknown or used — the function does not say which).
  assert.deepStrictEqual(evaluateSignupCodeRpcResult(false), unknownScholar);
});

check("unused codes pass; a non-boolean RPC result is a check failure, not a verdict", () => {
  assert.deepStrictEqual(
    evaluateSignupCodeRow("scholar", { status: "unused" }),
    { ok: true },
  );
  assert.deepStrictEqual(
    evaluateSignupCodeRow("vip", { redeemed_at: null }),
    { ok: true },
  );
  assert.deepStrictEqual(evaluateSignupCodeRpcResult(true), { ok: true });
  for (const data of [null, undefined, "true", 1, {}]) {
    assert.deepStrictEqual(evaluateSignupCodeRpcResult(data), {
      ok: false,
      message: SIGNUP_CODE_CHECK_FAILED_MESSAGE,
      checkFailed: true,
    });
  }
});

check("role aliases name their role and still parse as role codes", () => {
  assert.strictEqual(roleForAliasCode("STU-4821"), "student");
  assert.strictEqual(roleForAliasCode("tch-4821"), "teacher");
  assert.strictEqual(roleForAliasCode("ADM-4821"), "administration");
  assert.strictEqual(roleForAliasCode("TECH-4821"), "tech_department");
  assert.strictEqual(roleForAliasCode("MENLO-TEACHER-4821"), null);
  assert.strictEqual(roleForAliasCode("SCHOLAR-ABCD-1234"), null);
  assert.deepStrictEqual(parseSignupCode("STU-4821"), {
    kind: "role",
    code: "STU-4821",
    role: "student",
  });
});

// Source pins: the wiring itself — pre-check runs before signUp,
// and the verify path never writes (never consumes a code).
const root = join(__dirname, "..");
const authModal = readFileSync(join(root, "components/AuthModal.tsx"), "utf8");
const verifyRoute = readFileSync(
  join(root, "app/api/signup-code/verify/route.ts"),
  "utf8",
);
const roleVerifyRoute = readFileSync(
  join(root, "app/api/onboarding/verify-role-code/route.ts"),
  "utf8",
);
const migration = readFileSync(
  join(root, "supabase/migrations/0061_verify_signup_code.sql"),
  "utf8",
);

check("AuthModal verifies collected codes before sb.auth.signUp", () => {
  const collectAt = authModal.indexOf("collectSignupCodesToVerify({");
  const signUpAt = authModal.indexOf("sb.auth.signUp({");
  assert.ok(collectAt > -1, "collect call present");
  assert.ok(signUpAt > -1, "signUp call present");
  assert.ok(collectAt < signUpAt, "pre-check precedes account creation");
  assert.ok(
    authModal.includes("signupCodeVerifyEndpoint(parsed)"),
    "each collected code is sent to its verify endpoint",
  );
  assert.ok(
    !authModal.includes('} else {\n            pendingSignup'),
    "the old unverified scholar/vip else-branch is gone",
  );
});

check("verify endpoint + RPC are read-only (code not consumed)", () => {
  for (const write of [".insert(", ".update(", ".delete(", ".upsert("]) {
    assert.ok(!verifyRoute.includes(write), `route has no ${write}`);
  }
  assert.ok(
    !verifyRoute.includes("redeem_scholar_code"),
    "route never redeems",
  );
  assert.ok(migration.includes("verify_signup_code"), "RPC defined");
  assert.ok(
    !/\b(update|insert into|delete from)\b/i.test(
      migration.replace(/--.*$/gm, ""),
    ),
    "migration function writes nothing",
  );
  assert.ok(
    migration.includes("grant execute on function public.verify_signup_code(text) to anon"),
    "anon can run the pre-check before an account exists",
  );
});

check("role verify route looks up alias codes instead of format-rejecting them", () => {
  assert.ok(roleVerifyRoute.includes("roleForAliasCode(code)"));
  assert.ok(roleVerifyRoute.includes("parsedKind"));
});

console.log(`\n${passed} wave-39 job-c checks passed`);
