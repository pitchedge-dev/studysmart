/**
 * Sign-up result classification (Wave 13 Fix 3, Dec 7 2026) — the
 * a.khanna@rivers.org report: "can't make an account" with that
 * email, even though the old account was deleted from live Supabase
 * on Dec 6 (verified 0 rows).
 *
 * The code-level trap: when signUp() is called for an email that
 * already belongs to a CONFIRMED account and Confirm-email is on,
 * Supabase returns NO error — it returns an obfuscated "fake user"
 * (auth-js 2.119.2, GoTrueClient.signUp remarks: "an
 * obfuscated/fake user object is returned"), with an empty
 * `identities` array, no session — and it sends NO confirmation
 * email for that address. A genuinely new account returns a user
 * whose identities carry the email identity (or a session when
 * autoconfirm is on). So an empty identities array on a returned
 * user means "already registered", never "created".
 *
 * The old AuthModal code treated ANY returned user without a
 * session as a fresh account ("Account created — check your email
 * for a confirmation link"), so a user re-registering an email
 * that still exists in auth.users waited forever for an email
 * that never comes — and concluded he "can't make an account".
 * The fix: detect the fake user here and send the user to sign-in
 * instead, with a plain-language message.
 *
 * Nothing here is specific to @rivers.org: there is no email-domain
 * blocklist anywhere in the codebase, and Rivers is not a registered
 * school (no row in `schools`, no role codes ever issued for it),
 * so /api/school/detect returns route "standard" for a rivers.org
 * address and the wizard's school path stays optional and
 * skippable — the school-domain flow cannot block this sign-up.
 * If the live DB check finds a residual auth.users row for
 * a.khanna@rivers.org, THAT row is the data-side cause and this
 * fix is what makes the app say so instead of stranding the user;
 * the row itself must be deleted live by the main agent, never
 * from this worktree.
 *
 * Pure logic, no Supabase, no React — tested in
 * lib/authSignup.test.ts.
 */

/** The shape signUp() returns for the user: only `identities`
 *  matters here. A `User` from @supabase/supabase-js satisfies
 *  this (identities?: UserIdentity[]). */
export type SignupUserLike = {
  identities?: Array<unknown> | null;
} | null | undefined;

/**
 * True when the returned user is Supabase's obfuscated fake user
 * for an already-registered email: a user object whose identities
 * array exists but is empty. `null` / `undefined` user, or a user
 * with no identities field at all, is NOT classified as already
 * registered — that shape is never the fake user, and guessing
 * "already registered" there would block a genuine sign-up.
 */
export function isAlreadyRegisteredUser(user: SignupUserLike): boolean {
  return (
    !!user && Array.isArray(user.identities) && user.identities.length === 0
  );
}

export type SignupResponseClass =
  /** The email already belongs to a confirmed account — sign in. */
  | "already-registered"
  /** Fresh account, confirmation email sent — no session yet. */
  | "needs-confirmation"
  /** Fresh account, signed straight in (autoconfirm on). */
  | "signed-in"
  /** No user came back at all (unexpected — caller keeps its
   *  existing fallback message). */
  | "no-user";

/**
 * Classify a signUp() response the way AuthModal branches on it.
 * The already-registered check comes FIRST: the fake user also
 * has no session, so checking the session first is exactly the
 * bug this file fixes.
 */
export function classifySignupResponse(
  user: SignupUserLike,
  hasSession: boolean
): SignupResponseClass {
  if (!user) return "no-user";
  if (isAlreadyRegisteredUser(user)) return "already-registered";
  if (!hasSession) return "needs-confirmation";
  return "signed-in";
}
