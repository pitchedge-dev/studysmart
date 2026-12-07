/**
 * Scholar access codes (Wave 14 Job 1, Dec 7 2026) — the code system
 * behind "Enter Scholar access code".
 *
 * A Scholar access code upgrades ONE account to the Scholar plan
 * when redeemed (POST /api/scholar-code/redeem → the
 * redeem_scholar_code SECURITY DEFINER function, migration 0046).
 * Codes come from two sources, both recorded in the
 * scholar_access_codes table:
 *   - "owner": the owner's own code, seeded live by the parent
 *     (its value is NEVER in this repo — not in code, not in a
 *     migration, not in a commit message).
 *   - "checkout": one code per paid Scholar subscription, issued
 *     when Stripe confirms the payment (webhook) or, as a backstop,
 *     when the buyer lands on the success page (GET
 *     /api/scholar-code, which only issues against a Stripe-verified
 *     active Scholar subscription row). The buyer's own Scholar
 *     comes from the subscription itself; the code is a spare that
 *     upgrades ONE more account — share it, or keep it for another
 *     account of yours.
 *
 * Format: SCHOLAR-XXXX-XXXX, 8 characters from an unambiguous
 * alphabet (no 0/O, no 1/I — a phone keyboard must not be able to
 * mistype it). Entropy: 32^8 ≈ 1.1e12. Codes are case-insensitive
 * on input, stored upper-case.
 *
 * Pure logic, no Supabase, no React — tested in
 * lib/scholarCodes.test.ts. The database half (table + RPCs) lives
 * in supabase/migrations/0046_scholar_access_codes.sql.
 */

/** Characters a Scholar code may contain — no 0/O, no 1/I. */
export const SCHOLAR_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** A Scholar code is SCHOLAR-XXXX-XXXX (8 alphabet chars). */
export const SCHOLAR_CODE_RE = /^SCHOLAR-([A-Z0-9]{4})-([A-Z0-9]{4})$/;

/** localStorage key for a code typed before the account existed:
 *  the sign-up form saves it here when the account still needs
 *  email confirmation, and the signed-in Account view redeems it
 *  on open. Never a password, never a secret that unlocks anything
 *  without the code itself — the code IS the credential, and it is
 *  single-use, so a stale copy here is harmless. */
export const PENDING_SCHOLAR_CODE_KEY = "studysmart-pending-scholar-code-v1";

/** Normalise a code as typed: trim stray spaces, upper-case. */
export function normalizeScholarCode(input: string): string {
  return input.trim().toUpperCase();
}

/** True when the input is a Scholar code by format alone
 *  (case-insensitive, trimmed). Format only — whether the code is
 *  unused and exists is checked server-side, never here. */
export function isScholarCodeFormat(input: string): boolean {
  return SCHOLAR_CODE_RE.test(normalizeScholarCode(input));
}

/**
 * Generate one Scholar code. crypto.getRandomValues where
 * available, Math.random fallback (same pattern as role codes in
 * lib/roleCodes.ts — the fallback only ever runs where WebCrypto
 * is absent, and the code's single-use redemption in the database
 * is the real gate). Two generated codes are distinct by entropy,
 * never by construction — the table's unique constraint is the
 * backstop, and the issue RPC retries on collision.
 */
export function generateScholarCode(): string {
  const bytes = new Uint8Array(8);
  const cryptoObj =
    typeof globalThis !== "undefined"
      ? (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto
      : undefined;
  if (cryptoObj?.getRandomValues) {
    cryptoObj.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let chars = "";
  for (const b of bytes) {
    chars += SCHOLAR_CODE_ALPHABET[b % SCHOLAR_CODE_ALPHABET.length];
  }
  return `SCHOLAR-${chars.slice(0, 4)}-${chars.slice(4)}`;
}

// ---------------------------------------------------------------------------
// Redemption outcomes — the route returns { ok, reason }; this maps
// each reason to the plain sentence the user sees. The server is
// the authority (the RPC decides); these strings never grant
// anything, they only explain.
// ---------------------------------------------------------------------------

export type ScholarRedeemReason =
  | "not-recognised"
  | "already-redeemed"
  | "already-scholar"
  | "already-school"
  | "redeem-failed";

/** The sentence shown for each redemption outcome. */
export const SCHOLAR_REDEEM_MESSAGES: Record<ScholarRedeemReason, string> = {
  "not-recognised":
    "That Scholar code isn't recognised — check it and try again.",
  "already-redeemed":
    "That Scholar code has already been used — each code works once.",
  "already-scholar":
    "You're already on Scholar — everything is unlimited.",
  "already-school":
    "You're already covered by your School plan — everything is unlimited, so this code stays unused.",
  "redeem-failed":
    "That code couldn't be applied just now — try again in a moment.",
};

/** The success sentence — Scholar is on, nothing more to do. */
export const SCHOLAR_REDEEM_SUCCESS_MESSAGE =
  "Welcome to Scholar — everything is unlimited now.";

export type ScholarRedeemResult =
  | { ok: true; message: string }
  | { ok: false; reason: ScholarRedeemReason; message: string };

/**
 * Classify a redemption response from POST /api/scholar-code/redeem
 * (or the RPC's { ok, reason } JSON) into the sentence the UI
 * shows. An unknown reason fails closed to the generic message —
 * never a fake success.
 */
export function classifyScholarRedeemResult(body: {
  ok?: unknown;
  reason?: unknown;
}): ScholarRedeemResult {
  if (body.ok === true) {
    return { ok: true, message: SCHOLAR_REDEEM_SUCCESS_MESSAGE };
  }
  const reason =
    typeof body.reason === "string" &&
    (body.reason === "not-recognised" ||
      body.reason === "already-redeemed" ||
      body.reason === "already-scholar" ||
      body.reason === "already-school" ||
      body.reason === "redeem-failed")
      ? body.reason
      : "redeem-failed";
  return { ok: false, reason, message: SCHOLAR_REDEEM_MESSAGES[reason] };
}

/**
 * Issue the buyer's spare Scholar code from the Stripe webhook
 * (Wave 14 Job 4, Dec 7 2026) — the `issueScholarCode` dep in
 * lib/checkout.ts, wired in app/api/checkout/webhook/route.ts.
 *
 * One code per paid Scholar subscription, idempotent: when a code
 * already exists for the subscription it is returned as already
 * issued (a duplicate webhook delivery, or the success-page
 * backstop GET /api/scholar-code having run first, never makes a
 * second code). The code VALUE is never returned or logged — the
 * buyer sees it on their own success page.
 *
 * The webhook has no user token, so it cannot use the
 * issue_scholar_code_for_subscription RPC (migration 0046 — that
 * function requires auth.uid() = p_user_id). It inserts through
 * the service-role client instead, which is the legitimate RLS
 * bypass for server-side billing writes. With no service-role
 * client, this returns { ok: false } and the GET backstop still
 * issues the code — the grant already happened, so this never
 * fails a webhook.
 *
 * `client` is the minimal table surface this needs, so tests can
 * pass a fake; the real service-role client satisfies it.
 */
export type ScholarCodeIssueClient = {
  from(table: string): {
    select(columns: string): {
      eq(
        column: string,
        value: string
      ): {
        maybeSingle(): Promise<{
          data: { code?: string | null } | null;
          error: { message: string; code?: string } | null;
        }>;
      };
    };
    insert(
      row: Record<string, unknown>
    ): Promise<{ error: { message: string; code?: string } | null }>;
  };
};

export type IssueScholarCodeResult =
  | { ok: true; alreadyIssued: boolean }
  | { ok: false; error: string };

/** Code-generation attempts per issue: a collision retries with a
 *  fresh code (the unique constraint is the backstop); a repeated
 *  subscription-index collision means a concurrent delivery already
 *  issued the code, and the re-check finds it. */
const ISSUE_MAX_ATTEMPTS = 5;

export async function issueScholarCodeForSubscription(
  client: ScholarCodeIssueClient | null,
  args: { subscriptionId: string }
): Promise<IssueScholarCodeResult> {
  const subscriptionId = args.subscriptionId.trim();
  if (!subscriptionId) return { ok: false, error: "no subscription id" };
  if (!client) {
    return { ok: false, error: "service role not configured" };
  }
  for (let attempt = 0; attempt < ISSUE_MAX_ATTEMPTS; attempt++) {
    const { data: existing, error: readError } = await client
      .from("scholar_access_codes")
      .select("code")
      .eq("stripe_subscription_id", subscriptionId)
      .maybeSingle();
    if (readError) {
      return { ok: false, error: readError.message };
    }
    if (existing?.code) return { ok: true, alreadyIssued: true };
    const code = generateScholarCode();
    const { error: insertError } = await client
      .from("scholar_access_codes")
      .insert({
        code,
        plan: "scholar",
        status: "unused",
        source: "checkout",
        stripe_subscription_id: subscriptionId,
      });
    if (!insertError) return { ok: true, alreadyIssued: false };
    // Unique violation: either the generated code collided (retry
    // with a fresh code) or a concurrent delivery inserted this
    // subscription's code first (the next loop's re-check finds
    // it). Any other error is a real failure — stop here.
    if (insertError.code !== "23505") {
      return { ok: false, error: insertError.message };
    }
  }
  return { ok: false, error: "could not issue a scholar code" };
}

// ---------------------------------------------------------------------------
// Pending code (typed before sign-in) — localStorage mirror.
// ---------------------------------------------------------------------------

/** The storage surface the helpers need — window.localStorage
 *  satisfies it; tests pass a fake. Null storage is a no-op. */
export type ScholarCodeStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
} | null;

/** Save a typed code to apply after sign-in. Only a
 *  format-valid code is saved — anything else is dropped, never
 *  stored, so a typo can never be "redeemed" later. */
export function savePendingScholarCode(
  storage: ScholarCodeStorage,
  code: string,
): boolean {
  if (!storage) return false;
  const clean = normalizeScholarCode(code);
  if (!isScholarCodeFormat(clean)) return false;
  try {
    storage.setItem(PENDING_SCHOLAR_CODE_KEY, clean);
    return true;
  } catch {
    return false;
  }
}

/** The pending code, or null when there is none / it is invalid. */
export function readPendingScholarCode(
  storage: ScholarCodeStorage,
): string | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(PENDING_SCHOLAR_CODE_KEY);
    if (!raw) return null;
    const clean = normalizeScholarCode(raw);
    return isScholarCodeFormat(clean) ? clean : null;
  } catch {
    return null;
  }
}

/** Clear the pending code (after it was redeemed, or rejected). */
export function clearPendingScholarCode(storage: ScholarCodeStorage): void {
  if (!storage) return;
  try {
    storage.removeItem(PENDING_SCHOLAR_CODE_KEY);
  } catch {
    // Storage failure: the code stays pending and is retried on
    // the next open — never a lost code, never a crash.
  }
}
