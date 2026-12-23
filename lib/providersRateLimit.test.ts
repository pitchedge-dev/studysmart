/**
 * Tests for the Pollinations rate-limit classification fix
 * (Wave 25 Job C).
 * Run: npx tsx lib/providersRateLimit.test.ts
 * (Plain node:assert, no network — same convention as the other
 * lib/*.test.ts files.)
 *
 * The bug (Dec 9 re-test): Pollinations' free-tier 429 answers
 * with the plain-text body "Free limit reached: 1 reply every 45
 * seconds per IP. Retry after 33s" — no "429", no "rate limit",
 * no "too many requests" in the text the AI SDK surfaces — so
 * isOverloadedError AND isRetryableProviderError both returned
 * false. The hint loop broke at Pollinations and returned that
 * raw provider message to the student, and the breaker never
 * cooled Pollinations down (attemptWithService only records
 * failures the classifier calls retryable), so the next hint
 * attempt hit the same 45s cooldown again. The fix: the
 * classifier reads the numeric status when the error carries one
 * and matches the phrasing free tiers actually use.
 */
import assert from "node:assert";
import {
  isOverloadedError,
  isRetryableProviderError,
} from "./providers";

/* ---- The Dec 9 re-test messages, verbatim ---- */

const pollinations33 = new Error(
  "Free limit reached: 1 reply every 45 seconds per IP. Retry after 33s"
);
assert.equal(
  isOverloadedError(pollinations33),
  true,
  "Pollinations 'Free limit reached' must count as overloaded"
);
assert.equal(
  isRetryableProviderError(pollinations33),
  true,
  "…and the chain must move on to the next provider for it"
);

const pollinations27 = new Error(
  "Free limit reached: 1 reply every 45 seconds per IP. Retry after 27s"
);
assert.equal(isOverloadedError(pollinations27), true);
assert.equal(isRetryableProviderError(pollinations27), true);

/* ---- The same failure as the AI SDK surfaces it: an APICallError
 *  whose message is body-only but whose statusCode is 429 ---- */

function apiCallError(message: string, statusCode: number): Error {
  const err = new Error(message) as Error & {
    statusCode: number;
    name: string;
  };
  err.name = "AI_APICallError";
  err.statusCode = statusCode;
  return err;
}

const api429 = apiCallError(
  "Free limit reached: 1 reply every 45 seconds per IP. Retry after 33s",
  429
);
assert.equal(
  isOverloadedError(api429),
  true,
  "a 429 statusCode classifies even with a body-only message"
);
assert.equal(isRetryableProviderError(api429), true);

// A body-only message with NO status anywhere still classifies
// on the phrasing alone.
const bareBody = apiCallError("limit reached — retry after 45s", 0);
assert.equal(
  isOverloadedError(bareBody),
  true,
  "'limit reached … retry after' classifies without any status"
);

const rateLimited = new Error("You are being rate limited.");
assert.equal(isOverloadedError(rateLimited), true);
assert.equal(isRetryableProviderError(rateLimited), true);

const http503 = apiCallError("Service Unavailable", 503);
assert.equal(isOverloadedError(http503), true);
assert.equal(isRetryableProviderError(http503), true);

/* ---- Previously-classifying inputs still classify ---- */

assert.equal(isOverloadedError(new Error("429 Too Many Requests")), true);
assert.equal(isOverloadedError(new Error("Too Many Requests")), true);
assert.equal(isOverloadedError(new Error("Rate limit exceeded")), true);
assert.equal(isOverloadedError(new Error("quota exceeded")), true);
assert.equal(isRetryableProviderError(new Error("401 Unauthorized")), true);
assert.equal(isRetryableProviderError(new Error("model not found")), true);

/* ---- Negative controls: failures about OUR request must still
 *  stop the chain instead of burning the whole fallback list ---- */

const ourBug = new Error("Something went wrong");
assert.equal(
  isOverloadedError(ourBug),
  false,
  "a generic failure is not an overload"
);
assert.equal(
  isRetryableProviderError(ourBug),
  false,
  "…and it must still stop the chain"
);
// "limit" on its own is not a rate limit — the match needs the
// full phrasing, so an unrelated message mentioning a limit does
// not get misread as one.
assert.equal(
  isOverloadedError(new Error("Character limit is 500")),
  false,
  "'Character limit is 500' is not a provider rate limit"
);
assert.equal(
  isOverloadedError(new Error("Please try again later")),
  false
);

/* ---- The chain decision the routes actually make: a rate-limit
 *  error continues the loop, a non-retryable error breaks it ---- */

function chainDecision(err: unknown): "continue" | "break" {
  return isOverloadedError(err) || isRetryableProviderError(err)
    ? "continue"
    : "break";
}
assert.equal(
  chainDecision(pollinations33),
  "continue",
  "the hint loop must continue past a Pollinations rate limit"
);
assert.equal(chainDecision(ourBug), "break");

// Dec 23: Pollinations 402 FREE_LIMIT, useful text only in statusCode/responseBody
const pollinations402 = Object.assign(new Error(""), { statusCode: 402, responseBody: '{"error":{"code":"FREE_LIMIT","message":"Free limit reached: 100 replies a day per network"}}' });
assert.equal(isOverloadedError(pollinations402), true, "402 quota must classify overloaded");
assert.equal(isRetryableProviderError(pollinations402), true, "402 quota must rotate chain, no simplified retry");
console.log("providersRateLimit.test: OK");
