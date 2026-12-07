/**
 * Logic tests for the Wave 12 coordinator follow-up: the verified
 * school code rides with the /complete body so the server can
 * create the membership row for roles that cannot self-insert
 * (admin/tech), and the server's membershipCreated answer rides
 * back through saveOnboardingChoice to the wizard.
 *
 * Run: npx tsx lib/wave12-membership-server.test.ts
 * (Plain node:assert, no test runner, no network — same convention
 * as the other lib/*.test.ts files. Relative imports only. No
 * top-level await: tsx in this repo compiles to CJS, which
 * rejects it — the async checks live in main() below.)
 */
import assert from "node:assert";
import {
  localChoiceToCompleteBody,
  readOnboardingChoiceLocally,
  saveOnboardingChoice,
  saveOnboardingChoiceLocally,
  type OnboardingChoiceStorage,
  type OnboardingCompleteBody,
} from "./onboarding";

// ---------------------------------------------------------------------------
// In-memory Storage fake (same shape as the one in
// lib/wave11-onboarding.test.ts).
// ---------------------------------------------------------------------------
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

const schoolBody: OnboardingCompleteBody = {
  schoolId: "00000000-0000-0000-0000-000000000001",
  role: "administration",
  code: "TEST-ADMIN-1003",
};

// ---------------------------------------------------------------------------
// The code threads through the local mirror and back out again
// ---------------------------------------------------------------------------

const storage = memoryStorage();
saveOnboardingChoiceLocally(storage, {
  schoolId: schoolBody.schoolId,
  role: "administration",
  code: "TEST-ADMIN-1003",
});
const mirrored = readOnboardingChoiceLocally(storage);
assert.ok(mirrored, "mirror round-trips a school choice");
assert.equal(
  "code" in (mirrored ?? {})
    ? (mirrored as { code?: string }).code
    : undefined,
  "TEST-ADMIN-1003",
  "mirror keeps the verified code"
);
const backOut = localChoiceToCompleteBody(
  mirrored as { schoolId: string; role: "administration"; code: string }
);
assert.equal(
  "code" in backOut ? (backOut as { code?: string }).code : undefined,
  "TEST-ADMIN-1003",
  "localChoiceToCompleteBody re-sends the code for the retry"
);

// A choice without a code round-trips without one (no code is
// invented, and no membership can be created from it).
const storage2 = memoryStorage();
saveOnboardingChoiceLocally(storage2, {
  schoolId: "00000000-0000-0000-0000-000000000002",
  role: "student",
});
const mirrored2 = readOnboardingChoiceLocally(storage2);
const backOut2 = localChoiceToCompleteBody(
  mirrored2 as { schoolId: string; role: "student" }
);
assert.equal(
  "code" in backOut2,
  false,
  "a choice saved without a code stays without one"
);

async function main(): Promise<void> {
  // saveOnboardingChoice passes the code to the server and the
  // membershipCreated answer back to the caller.
  const posted: OnboardingCompleteBody[] = [];
  const storage3 = memoryStorage();
  const serverResult = await saveOnboardingChoice(
    async (body) => {
      posted.push(body);
      return { ok: true, membershipCreated: true };
    },
    storage3,
    schoolBody
  );
  assert.equal(serverResult.saved, "server", "server save reports server");
  assert.equal(
    (serverResult as { membershipCreated?: boolean }).membershipCreated,
    true,
    "membershipCreated rides back from the server"
  );
  assert.equal(posted.length, 1, "one post");
  assert.equal(
    "code" in posted[0] ? (posted[0] as { code?: string }).code : undefined,
    "TEST-ADMIN-1003",
    "the code is posted to /complete"
  );
  assert.deepEqual(
    storage3.dump(),
    {},
    "a server save clears the device mirror"
  );

  // A device save keeps the code in the mirror for the retry.
  const storage4 = memoryStorage();
  const deviceResult = await saveOnboardingChoice(
    async () => ({ ok: false, reason: "offline" }),
    storage4,
    schoolBody
  );
  assert.equal(deviceResult.saved, "device", "failed save reports device");
  const retryBody = localChoiceToCompleteBody(
    readOnboardingChoiceLocally(storage4) as {
      schoolId: string;
      role: "administration";
      code: string;
    }
  );
  assert.equal(
    "code" in retryBody ? (retryBody as { code?: string }).code : undefined,
    "TEST-ADMIN-1003",
    "the device-mirror retry still carries the code"
  );
}

void main().then(() => {
  console.log("lib/wave12-membership-server.test.ts: all checks passed");
});
