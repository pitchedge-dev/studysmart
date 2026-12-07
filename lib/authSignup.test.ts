/**
 * Logic tests for the Wave 13 Fix 3 sign-up classifier
 * (lib/authSignup.ts) — the a.khanna@rivers.org report: signUp()
 * for an email that already belongs to a confirmed account returns
 * NO error when Confirm-email is on, just an obfuscated fake user
 * (empty identities, no session, no confirmation email sent), and
 * the old AuthModal treated that as a fresh account ("check your
 * email") — stranding the user forever.
 *
 * Run: npx tsx lib/authSignup.test.ts
 * (Plain node:assert, no test runner, no network, no DB — same
 * convention as the other lib/*.test.ts files. Relative imports only.)
 *
 * Covered:
 *   - isAlreadyRegisteredUser: empty identities [] = already
 *     registered (the fake user); one identity = a real new
 *     account; null / undefined user, or a user with no identities
 *     field, is NOT already registered — never guess.
 *   - classifySignupResponse: the fake user classifies as
 *     "already-registered" even though it has no session (the
 *     check order is the fix); a real user with no session is
 *     "needs-confirmation"; a real user with a session is
 *     "signed-in"; no user at all is "no-user".
 */
import assert from "node:assert";
import {
  classifySignupResponse,
  isAlreadyRegisteredUser,
} from "./authSignup";

const FAKE_USER = { identities: [] };
const NEW_USER = { identities: [{ id: "email", provider: "email" }] };
const NO_IDENTITIES_FIELD = {};

// isAlreadyRegisteredUser — the fake user, and only the fake user.
assert.strictEqual(
  isAlreadyRegisteredUser(FAKE_USER),
  true,
  "empty identities = Supabase's fake user for an already-registered email"
);
assert.strictEqual(
  isAlreadyRegisteredUser(NEW_USER),
  false,
  "one email identity = a genuinely new account"
);
assert.strictEqual(
  isAlreadyRegisteredUser(null),
  false,
  "no user is never already-registered"
);
assert.strictEqual(
  isAlreadyRegisteredUser(undefined),
  false,
  "undefined user is never already-registered"
);
assert.strictEqual(
  isAlreadyRegisteredUser(NO_IDENTITIES_FIELD),
  false,
  "a user with no identities field at all is never guessed as already-registered"
);
assert.strictEqual(
  isAlreadyRegisteredUser({ identities: null }),
  false,
  "null identities is never guessed as already-registered"
);

// classifySignupResponse — check order is the fix: the fake user
// has no session too, so the already-registered check must win.
assert.strictEqual(
  classifySignupResponse(FAKE_USER, false),
  "already-registered",
  "fake user with no session classifies as already-registered, not needs-confirmation"
);
assert.strictEqual(
  classifySignupResponse(FAKE_USER, true),
  "already-registered",
  "fake user classifies as already-registered even with a session present"
);
assert.strictEqual(
  classifySignupResponse(NEW_USER, false),
  "needs-confirmation",
  "new user with no session = confirmation email sent, needs-confirmation"
);
assert.strictEqual(
  classifySignupResponse(NEW_USER, true),
  "signed-in",
  "new user with a session = signed-in (autoconfirm)"
);
assert.strictEqual(
  classifySignupResponse(NO_IDENTITIES_FIELD, false),
  "needs-confirmation",
  "user with no identities field and no session = needs-confirmation, not already-registered"
);
assert.strictEqual(
  classifySignupResponse(null, false),
  "no-user",
  "no user at all = no-user"
);
assert.strictEqual(
  classifySignupResponse(undefined, true),
  "no-user",
  "undefined user = no-user even when a session is present"
);

console.log("\n13 checks passed");
