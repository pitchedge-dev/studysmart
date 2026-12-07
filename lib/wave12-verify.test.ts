/**
 * Logic tests for the Wave 12 school-code RPC helpers
 * (lib/supabase.ts: isRpcFunctionMissing, parseVerifyRoleCodeRpcResult,
 * isRlsDenied) — the pure pieces behind the verify-role-code /
 * complete route rework (Dec 7 2026).
 *
 * Run: npx tsx lib/wave12-verify.test.ts
 * (Plain node:assert, no test runner, no network, no DB — same
 * convention as the other lib/*.test.ts files. Relative imports only.)
 *
 * Covered:
 *   - isRpcFunctionMissing: PGRST202 / 42883 / "Could not find the
 *     function" / "function ... does not exist" all read as a
 *     missing function (migration 0042 not applied live yet);
 *     a missing COLUMN (42703 — "column ... does not exist") and
 *     permission / generic errors do NOT — a lookup that ran and
 *     failed is a different failure from a function that is not
 *     there, and the routes must never confuse the two.
 *   - parseVerifyRoleCodeRpcResult: the array supabase-js returns
 *     for a table-returning function (one row, or none) and a bare
 *     object both normalise to the typed row; a missing school_id
 *     / role / kind, or a non-string expires_at, reads as no row
 *     ("not recognised", never a partial match); null school
 *     columns stay null.
 *   - isRlsDenied: 42501 and row-level-security / permission-denied
 *     messages read as an RLS denial (the /complete route's
 *     service-role retry trigger); unique violations and null do not.
 */
import assert from "node:assert";
import {
  isRlsDenied,
  isRpcFunctionMissing,
  parseVerifyRoleCodeRpcResult,
} from "./supabase";

let checks = 0;
function check(ok: unknown, message: string): void {
  checks++;
  assert.ok(ok, message);
}

// ---------------------------------------------------------------------------
// isRpcFunctionMissing
// ---------------------------------------------------------------------------

check(isRpcFunctionMissing(null) === false, "null error is not a missing function");
check(
  isRpcFunctionMissing(undefined) === false,
  "undefined error is not a missing function"
);
check(
  isRpcFunctionMissing({ code: "PGRST202" }) === true,
  "PGRST202 (PostgREST missing function) is a missing function"
);
check(
  isRpcFunctionMissing({ code: "42883" }) === true,
  "42883 (Postgres undefined_function) is a missing function"
);
check(
  isRpcFunctionMissing({
    code: "PGRST202",
    message:
      "Could not find the function public.verify_school_role_code(p_code) in the schema cache",
  }) === true,
  "PostgREST 'Could not find the function' message is a missing function"
);
check(
  isRpcFunctionMissing({
    message: "function public.verify_school_role_code(text) does not exist",
  }) === true,
  "'function ... does not exist' message is a missing function"
);
check(
  isRpcFunctionMissing({
    code: "42703",
    message: 'column "school_role_codes"."expires_at" does not exist',
  }) === false,
  "a missing COLUMN (42703) is a lookup failure, NOT a missing function"
);
check(
  isRpcFunctionMissing({
    code: "42501",
    message: "permission denied for function verify_school_role_code",
  }) === false,
  "a permission denial is not a missing function"
);
check(
  isRpcFunctionMissing({ message: "something went wrong" }) === false,
  "a generic error is not a missing function"
);
check(
  isRpcFunctionMissing({ code: "XX000", message: "internal error" }) === false,
  "an internal error is not a missing function"
);

// ---------------------------------------------------------------------------
// parseVerifyRoleCodeRpcResult
// ---------------------------------------------------------------------------

const fullRow = {
  school_id: "ce19065e-d189-4ede-aa4c-997b86663eb6",
  role: "student",
  kind: "shared",
  expires_at: null,
  school_name: "Test School",
  subscription_status: "pilot",
  pilot_redeemed_at: null,
};

const parsed = parseVerifyRoleCodeRpcResult([fullRow]);
check(parsed !== null, "a one-row array parses");
check(parsed?.schoolId === fullRow.school_id, "school_id maps to schoolId");
check(parsed?.role === "student", "role passes through");
check(parsed?.kind === "shared", "kind passes through");
check(parsed?.expiresAt === null, "null expires_at stays null");
check(parsed?.schoolName === "Test School", "school_name maps to schoolName");
check(
  parsed?.subscriptionStatus === "pilot",
  "subscription_status maps to subscriptionStatus"
);
check(
  parsed?.pilotRedeemedAt === null,
  "null pilot_redeemed_at stays null"
);

const parsedSingle = parseVerifyRoleCodeRpcResult({
  ...fullRow,
  kind: "freetrial",
  expires_at: "2027-01-05T00:00:00.000Z",
  school_name: null,
  subscription_status: null,
  pilot_redeemed_at: "2026-12-06T00:00:00.000Z",
});
check(parsedSingle !== null, "a bare object row parses too");
check(parsedSingle?.kind === "freetrial", "freetrial kind passes through");
check(
  parsedSingle?.expiresAt === "2027-01-05T00:00:00.000Z",
  "a real expires_at passes through"
);
check(parsedSingle?.schoolName === null, "null school_name stays null");
check(
  parsedSingle?.pilotRedeemedAt === "2026-12-06T00:00:00.000Z",
  "a real pilot_redeemed_at passes through"
);

check(parseVerifyRoleCodeRpcResult([]) === null, "an empty array is no row");
check(parseVerifyRoleCodeRpcResult(null) === null, "null data is no row");
check(
  parseVerifyRoleCodeRpcResult(undefined) === null,
  "undefined data is no row"
);
check(
  parseVerifyRoleCodeRpcResult("nope") === null,
  "a non-object result is no row"
);
check(
  parseVerifyRoleCodeRpcResult([{ ...fullRow, school_id: "" }]) === null,
  "a blank school_id is no row"
);
check(
  parseVerifyRoleCodeRpcResult([{ ...fullRow, school_id: 42 }]) === null,
  "a non-string school_id is no row"
);
check(
  parseVerifyRoleCodeRpcResult([{ ...fullRow, role: "" }]) === null,
  "a blank role is no row"
);
check(
  parseVerifyRoleCodeRpcResult([{ ...fullRow, kind: "" }]) === null,
  "a blank kind is no row"
);
check(
  parseVerifyRoleCodeRpcResult([{ ...fullRow, expires_at: 12345 }]) === null,
  "a non-string expires_at is no row (never a partial match)"
);
const degraded = parseVerifyRoleCodeRpcResult([
  { ...fullRow, school_name: 7, subscription_status: true },
]);
check(
  degraded !== null &&
    degraded.schoolName === null &&
    degraded.subscriptionStatus === null,
  "non-string nullable columns degrade to null instead of failing the row"
);
check(
  parseVerifyRoleCodeRpcResult([
    fullRow,
    { ...fullRow, role: "teacher" },
  ])?.role === "student",
  "only the first row is used — the function returns at most one row"
);

// ---------------------------------------------------------------------------
// isRlsDenied
// ---------------------------------------------------------------------------

check(isRlsDenied(null) === false, "null error is not an RLS denial");
check(
  isRlsDenied(undefined) === false,
  "undefined error is not an RLS denial"
);
check(
  isRlsDenied({ code: "42501" }) === true,
  "42501 (insufficient_privilege) is an RLS denial"
);
check(
  isRlsDenied({
    message: 'new row violates row-level security policy for table "profiles"',
  }) === true,
  "'violates row-level security policy' is an RLS denial"
);
check(
  isRlsDenied({ message: "permission denied for table profiles" }) === true,
  "'permission denied' is an RLS denial"
);
check(
  isRlsDenied({ code: "23505", message: "duplicate key value" }) === false,
  "a unique violation is not an RLS denial"
);
check(
  isRlsDenied({
    code: "42703",
    message: 'column "onboarding_completed" does not exist',
  }) === false,
  "a missing column is not an RLS denial"
);

console.log(`wave12-verify: all ${checks} checks passed`);
