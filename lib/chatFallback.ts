/**
 * Homework Help chat fallback — per-provider caps, error
 * classification, and the client auto-retry decision
 * (2026-11-29, branch fix-homework-help).
 *
 * WHY THIS EXISTS: the tutor failed the SAME two questions
 * (Q2 "Give me a hint for solving 3x + 5 = 20", Q3 "Why do we use
 * the Pythagorean theorem?") in two live re-tests under TWO
 * different chains (dad01fa: Pollinations first, 12s caps,
 * classifier gate; f499907: Gemini-lite first, 8s caps, no gate).
 * The failure is NOT the chain order, NOT the early-abort
 * classifier, and NOT the question wording:
 *
 *  - No code in the request path branches on question content.
 *    The route passes messages straight to generateText, and
 *    buildChatSystemPrompt never sees the question. Q5 uses Q2's
 *    exact equation (3x + 5 = 20, x = 10) and succeeds; Q3 has no
 *    maths at all and fails. Content cannot be the cause.
 *  - What varies is PROVIDER STATE OVER TIME. The live chat chain
 *    has exactly ONE provider that can serve a short reply quickly
 *    when healthy: Gemini-lite (first). Every other live model
 *    fails when Gemini is in an overload wave: Pollinations is
 *    throttled to 1 reply / 45s per Vercel shared egress IP (shared
 *    with other tenants, so often already consumed) and needs
 *    ~10-12s for a substantive reply — an 8s cap guarantees it
 *    aborts; Cohere's trial key is effectively exhausted (~33
 *    calls/day ceiling) and it timed out on every full-shape
 *    attempt; Gemini 3.1-lite / 3.8 are the same overloaded family.
 *    The timings prove it: Q2 failed in 20-30s (fast failures —
 *    503s/429s across the chain), Q3 in 40-50s (full 42s budget
 *    burn — every model timing out), Q1 took 15-30s (first server
 *    attempt failed, client retry succeeded as the wave edge
 *    passed), Q4/Q5 succeeded in 10-15s (first attempt, healthy
 *    Gemini). The "same two questions" is the overload wave
 *    covering the middle of each test session, not the wording.
 *
 * THE FIX (three layers, all in this file + the route + client):
 *
 *  1. A SECOND SERVER. Sarvam is re-added to the chat chain
 *     (2nd, after Gemini-lite). Its key IS set in Vercel, it is
 *     independent of Google, and it was removed in f499907 on
 *     "zero proven serves" — which is a reason to TRY it, not to
 *     drop it while the chain is starving for a second server.
 *     It stays in the guides chain too.
 *  2. PER-PROVIDER CAPS. One flat cap cannot fit providers whose
 *     serve times differ by 2x: Pollinations needs ~10-12s, so it
 *     gets 14s; Sarvam runs reasoning by default (slow first
 *     reply), so it gets 12s; Cohere gets 10s for short replies;
 *     the Gemini models keep 8s (they fail fast on overload).
 *     The total budget is 50s, so the route still answers well
 *     before the 60s wall (cold start included).
 *  3. DIAGNOSIS + A RETRY THAT ISN'T BLIND. The route now records
 *     every attempt (model, ms, failure kind) and returns a
 *     `retryable` flag + `retryAfterMs` with the error. The client
 *     auto-retries ONLY when a quick retry could help (fast
 *     failures, short wait); it does NOT retry into a 45s
 *     Pollinations window or after the route already burned its
 *     whole budget on timeouts — both used to waste another full
 *     chain. The student still sees the same honest generic error.
 *
 * Pure functions only — no network, no keys — so the logic test
 * can pin every rule without a browser.
 */

/** The route must answer by ~50s: the Vercel wall is 60s and a cold
 *  start eats 1-3s before the route even runs. */
export const CHAT_TOTAL_BUDGET_MS = 50000;

/** Pollinations' documented throttle: 1 reply / 45s per egress IP.
 *  An auto-retry inside this window cannot succeed. */
export const POLLINATIONS_RETRY_AFTER_MS = 45000;

/** Longest the client will auto-wait before a retry. Waiting out a
 *  45s window in the UI is worse than letting the student retry by
 *  hand, so anything longer skips the auto-retry entirely. */
export const CLIENT_MAX_AUTO_RETRY_WAIT_MS = 10000;

/** Per-attempt abort cap for one model, by its "provider/model"
 *  label (see modelLabel in lib/providers.ts). Gemini fails fast on
 *  overload (503 in 1-4s) and answers in seconds when healthy, so
 *  8s is plenty; Pollinations needs ~10-12s for a substantive
 *  reply, so 8s guaranteed it aborted — it gets 14s; Sarvam runs
 *  reasoning by default (slow first reply), so it gets 12s; Cohere
 *  timed out on full-shape guide calls but short chat replies are
 *  cheaper, so it gets 10s. Anything unknown gets the safe 8s. */
export function chatAttemptCapMs(specKey: string): number {
  if (specKey.startsWith("pollinations/")) return 14000;
  if (specKey.startsWith("sarvam/")) return 12000;
  if (specKey.startsWith("cohere/")) return 10000;
  return 8000;
}

export type ChatFailureKind =
  | "timeout"
  | "rate_limited"
  | "overloaded"
  | "provider_error";

export interface ClassifiedChatError {
  kind: ChatFailureKind;
  /** HTTP status when the provider gave one (APICallError keeps it
   *  in a separate statusCode property — never in the message). */
  status?: number;
  /** How long the client should wait before retrying this provider
   *  (0 = a quick retry may help; 45000 = Pollinations' window). */
  retryAfterMs: number;
}

/** Read an HTTP status off an error the way the AI SDK actually
 *  carries it: `statusCode` (APICallError), falling back to
 *  `status`. Returns undefined when there is none. */
export function chatErrorStatus(err: unknown): number | undefined {
  if (typeof err !== "object" || err === null) return undefined;
  const rec = err as Record<string, unknown>;
  if (typeof rec.statusCode === "number") return rec.statusCode;
  if (typeof rec.status === "number") return rec.status;
  return undefined;
}

/** Classify one failed attempt. Timeouts are aborts (the model hung
 *  past its cap); 429 is a rate limit; 503 is provider overload;
 *  anything else is a generic provider error. The status is read
 *  off the error object — matching substrings of the message was
 *  the f499907 classifier hole (a 500/502/404/network error matches
 *  no message pattern). */
export function classifyChatError(
  err: unknown,
  specKey: string
): ClassifiedChatError {
  const name =
    typeof err === "object" && err !== null && "name" in err
      ? String((err as { name?: unknown }).name)
      : "";
  const message = err instanceof Error ? err.message : String(err);
  if (
    name === "TimeoutError" ||
    name === "AbortError" ||
    /timed out|timeout|aborted/i.test(message)
  ) {
    return { kind: "timeout", status: chatErrorStatus(err), retryAfterMs: 0 };
  }
  const status = chatErrorStatus(err);
  if (status === 429 || /too many requests|rate limit/i.test(message)) {
    return {
      kind: "rate_limited",
      status: status ?? 429,
      retryAfterMs: specKey.startsWith("pollinations/")
        ? POLLINATIONS_RETRY_AFTER_MS
        : 0,
    };
  }
  if (
    status === 503 ||
    /service unavailable|overloaded/i.test(message)
  ) {
    return {
      kind: "overloaded",
      status: status ?? 503,
      retryAfterMs: 0,
    };
  }
  return { kind: "provider_error", status, retryAfterMs: 0 };
}

export interface ChatAttemptRecord {
  model: string;
  ms: number;
  kind: ChatFailureKind;
  status?: number;
  retryAfterMs: number;
  /** True when this attempt could see an attached image (a
   *  vision-capable model). Absent for text-only attempts and for
   *  messages without images — so a failed image question is
   *  attributable in the error body without Vercel logs. */
  vision?: boolean;
}

/** Summarise a whole failed chain for the error body. `retryable`
 *  is false when the route already burned (nearly) its whole
 *  budget on timeouts — a blind retry would just burn another
 *  ~50s for nothing. It is true when the failures were fast
 *  (rate limits / overloads), where a quick retry can catch the
 *  flap clearing. `retryAfterMs` is the longest wait any attempt
 *  asked for (a Pollinations 429 dominates with 45s). */
export function summarizeChatAttempts(
  attempts: ChatAttemptRecord[],
  elapsedMs: number
): { retryable: boolean; retryAfterMs: number } {
  const retryAfterMs = attempts.reduce(
    (max, a) => Math.max(max, a.retryAfterMs),
    0
  );
  const allTimeouts =
    attempts.length > 0 && attempts.every((a) => a.kind === "timeout");
  const budgetBurned = elapsedMs >= CHAT_TOTAL_BUDGET_MS * 0.9;
  return {
    retryable: !allTimeouts && !budgetBurned,
    retryAfterMs,
  };
}

/**
 * The client's auto-retry decision, from the error body the route
 * returned. Returns the ms to wait before the ONE retry, or null
 * when no auto-retry should happen: the server already said the
 * failure is not retryable (budget burned on timeouts), or the
 * wait is longer than a student should sit through (a 45s
 * Pollinations window — they can tap Send again instead). Missing
 * fields (an older server) fall back to the old behaviour: one
 * retry after 2s.
 */
export function clientRetryDelayMs(errorBody: {
  retryable?: boolean;
  retryAfterMs?: number;
}): number | null {
  if (errorBody.retryable === false) return null;
  const wait = errorBody.retryAfterMs ?? 0;
  if (wait > CLIENT_MAX_AUTO_RETRY_WAIT_MS) return null;
  return Math.max(2000, wait);
}
