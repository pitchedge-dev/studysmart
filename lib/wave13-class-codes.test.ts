/**
 * Logic tests for Wave 13 Fix 2: the class-codes panel agrees with
 * the pill and roster.
 *
 * ROOT CAUSE (Dec 7 follow-up re-test): the panel said "You don't
 * belong to a school yet" for A and B while the pill showed Test
 * School and the roster listed students. Wave 12 Fix 8 gated the
 * panel's mount on the portal membership — that gate was correct —
 * but the panel's DATA still came from /api/classes/list +
 * /api/classes/create, and both routes resolved the caller ONLY
 * through the service-role client and collapsed ANY lookup failure
 * into "You don't belong to a school yet". The service key in
 * Preview is known-unreliable, so a failed service-role membership
 * read made real members look like non-members.
 *
 * These tests pin the fix: the caller resolves through the user's
 * own client first (service role only as a fallback), a lookup
 * error is a 500 — never "you don't belong" — and the panel gate
 * reads the roster row above it, so it cannot contradict the roster.
 *
 * Run: npx tsx lib/wave13-class-codes.test.ts
 * (Plain node:assert, no test runner, no network — same convention
 * as the other lib/*.test.ts files. Relative imports only. No
 * top-level await: tsx in this repo compiles to CJS, which
 * rejects it — the async checks live in main() below.)
 */
import assert from "node:assert";
import {
  panelMembershipForRoster,
  resolveClassesCaller,
  type MembershipLookupResult,
} from "./classCodesServer";

const USER_ID = "00000000-0000-0000-0000-000000000099";
const SCHOOL_ID = "00000000-0000-0000-0000-000000000001";
const OTHER_SCHOOL_ID = "00000000-0000-0000-0000-000000000002";

const FOUND_TEACHER: MembershipLookupResult = {
  status: "found",
  schoolId: SCHOOL_ID,
  role: "teacher",
};
const FOUND_ADMIN: MembershipLookupResult = {
  status: "found",
  schoolId: SCHOOL_ID,
  role: "school_admin",
};
const NOT_FOUND: MembershipLookupResult = { status: "not-found" };
const LOOKUP_FAILED: MembershipLookupResult = {
  status: "lookup-failed",
  message: "permission denied for relation school_memberships",
};

async function main(): Promise<void> {
  // 1. No token at all — 401, before any lookup runs.
  {
    let lookups = 0;
    const out = await resolveClassesCaller({
      token: null,
      getUserId: async () => USER_ID,
      lookupMembership: async () => {
        lookups += 1;
        return FOUND_TEACHER;
      },
    });
    assert.equal(out.ok, false, "no token: not resolved");
    assert.equal(
      (out as { status?: number }).status,
      401,
      "no token: 401",
    );
    assert.equal(lookups, 0, "no token: no lookup runs");
  }

  // 2. Token that resolves to no user — 401.
  {
    const out = await resolveClassesCaller({
      token: "bad-token",
      getUserId: async () => null,
      lookupMembership: async () => FOUND_TEACHER,
    });
    assert.equal(
      (out as { status?: number }).status,
      401,
      "unknown token: 401",
    );
  }

  // 3. The user-client lookup finds the membership — the caller
  // resolves and the service lookup is never touched.
  {
    let serviceLookups = 0;
    const out = await resolveClassesCaller({
      token: "good-token",
      getUserId: async () => USER_ID,
      lookupMembership: async () => FOUND_TEACHER,
      lookupMembershipViaService: async () => {
        serviceLookups += 1;
        return FOUND_ADMIN;
      },
    });
    assert.deepEqual(
      out,
      { ok: true, userId: USER_ID, schoolId: SCHOOL_ID, role: "teacher" },
      "user-client lookup resolves the caller",
    );
    assert.equal(
      serviceLookups,
      0,
      "user-client hit: the service fallback never runs",
    );
  }

  // 4. The user-client lookup runs and finds NO approved row —
  // 403 "don't belong", and it is TRUE (the lookup ran).
  {
    let serviceLookups = 0;
    const out = await resolveClassesCaller({
      token: "good-token",
      getUserId: async () => USER_ID,
      lookupMembership: async () => NOT_FOUND,
      lookupMembershipViaService: async () => {
        serviceLookups += 1;
        return FOUND_TEACHER;
      },
    });
    assert.equal(out.ok, false, "no row: not resolved");
    assert.equal(
      (out as { status?: number }).status,
      403,
      "no row: 403",
    );
    assert.match(
      (out as { error?: string }).error ?? "",
      /don't belong to a school yet/,
      "no row: the don't-belong message",
    );
    assert.equal(
      serviceLookups,
      0,
      "no row found by the user client: no service retry (the answer is definitive)",
    );
  }

  // 5. The user-client lookup ERRORS — the service fallback
  // resolves the caller (the Dec 7 failure: a failed service-role
  // read used to be the ONLY path, and its error became "don't
  // belong").
  {
    const out = await resolveClassesCaller({
      token: "good-token",
      getUserId: async () => USER_ID,
      lookupMembership: async () => LOOKUP_FAILED,
      lookupMembershipViaService: async () => FOUND_ADMIN,
    });
    assert.deepEqual(
      out,
      { ok: true, userId: USER_ID, schoolId: SCHOOL_ID, role: "school_admin" },
      "user-client error + service hit: the caller resolves",
    );
  }

  // 6. The user-client lookup errors AND the service lookup finds
  // no row — 403, from the service answer.
  {
    const out = await resolveClassesCaller({
      token: "good-token",
      getUserId: async () => USER_ID,
      lookupMembership: async () => LOOKUP_FAILED,
      lookupMembershipViaService: async () => NOT_FOUND,
    });
    assert.equal(
      (out as { status?: number }).status,
      403,
      "both paths, no row anywhere: 403",
    );
  }

  // 7. BOTH lookups fail — 500 "couldn't check", NEVER the
  // don't-belong message. This is the exact Dec 7 bug: a lookup
  // error used to render as "You don't belong to a school yet".
  {
    const out = await resolveClassesCaller({
      token: "good-token",
      getUserId: async () => USER_ID,
      lookupMembership: async () => LOOKUP_FAILED,
      lookupMembershipViaService: async () => LOOKUP_FAILED,
    });
    assert.equal(out.ok, false, "both failed: not resolved");
    assert.equal(
      (out as { status?: number }).status,
      500,
      "both failed: 500, not 403",
    );
    assert.match(
      (out as { error?: string }).error ?? "",
      /Couldn't check your school membership/,
      "both failed: the error names the failed lookup",
    );
    assert.doesNotMatch(
      (out as { error?: string }).error ?? "",
      /don't belong/,
      "both failed: never the don't-belong message",
    );
  }

  // 8. The user-client lookup errors and there is no service key
  // — 500, still never "don't belong".
  {
    const out = await resolveClassesCaller({
      token: "good-token",
      getUserId: async () => USER_ID,
      lookupMembership: async () => LOOKUP_FAILED,
    });
    assert.equal(
      (out as { status?: number }).status,
      500,
      "no service key + user-client error: 500",
    );
    assert.doesNotMatch(
      (out as { error?: string }).error ?? "",
      /don't belong/,
      "no service key: never the don't-belong message on a lookup error",
    );
  }

  // 9. The service fallback itself throws — 500, not a crash.
  {
    const out = await resolveClassesCaller({
      token: "good-token",
      getUserId: async () => USER_ID,
      lookupMembership: async () => LOOKUP_FAILED,
      lookupMembershipViaService: async () => {
        throw new Error("network down");
      },
    });
    assert.equal(
      (out as { status?: number }).status,
      500,
      "service fallback throws: 500",
    );
  }

  // 10. The getUserId step throws — 401 (an unprovable token is
  // not a membership answer).
  {
    const out = await resolveClassesCaller({
      token: "good-token",
      getUserId: async () => {
        throw new Error("auth down");
      },
      lookupMembership: async () => FOUND_TEACHER,
    });
    assert.equal(
      (out as { status?: number }).status,
      401,
      "getUserId throws: 401",
    );
  }
}

// ---------------------------------------------------------------------------
// The panel gate reads the roster row above it
// ---------------------------------------------------------------------------
type Row = {
  user_id: string;
  school_id: string;
  status: "approved" | "pending";
};
const propRow: Row = {
  user_id: USER_ID,
  school_id: SCHOOL_ID,
  status: "approved",
};
const rosterRow: Row = {
  user_id: USER_ID,
  school_id: SCHOOL_ID,
  status: "approved",
};
const otherUserRow: Row = {
  user_id: "someone-else",
  school_id: SCHOOL_ID,
  status: "approved",
};

// The Dec 7 scenario: the portal's membership prop came back empty
// while the roster above lists this user — the roster row decides.
assert.deepEqual(
  panelMembershipForRoster(null, [rosterRow], USER_ID),
  rosterRow,
  "roster row wins over a null prop",
);
// The roster row also wins over a prop for a DIFFERENT school.
assert.deepEqual(
  panelMembershipForRoster(
    { user_id: USER_ID, school_id: OTHER_SCHOOL_ID, status: "approved" },
    [rosterRow],
    USER_ID,
  ),
  rosterRow,
  "roster row wins over a mismatched prop",
);
// While the roster has not loaded yet (empty list), the prop stands
// — no flash of the wrong message.
assert.deepEqual(
  panelMembershipForRoster(propRow, [], USER_ID),
  propRow,
  "empty roster: the prop stands",
);
// Neither source has a row — the panel honestly says no school.
assert.equal(
  panelMembershipForRoster(null, [], USER_ID),
  null,
  "neither source: null",
);
// A roster row for another user is not this user's membership.
assert.deepEqual(
  panelMembershipForRoster(propRow, [otherUserRow], USER_ID),
  propRow,
  "another user's roster row is ignored",
);

void main().then(() => {
  console.log("lib/wave13-class-codes.test.ts: all checks passed");
});
