/**
 * Tests for the per-service circuit breaker (lib/ai/breaker.ts).
 * Run: npx tsc lib/ai/breaker.test.ts --outDir .test-out --module
 *        commonjs --target es2020 --esModuleInterop --skipLibCheck
 *        && node .test-out/lib/ai/breaker.test.js; rm -rf .test-out
 * (Plain node:assert, no network, no DB.)
 */
import assert from "node:assert";
import {
  CircuitBreaker,
  breakerForService,
  resetAllBreakers,
} from "./breaker";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  // A fresh breaker lets everything through.
  const breaker = new CircuitBreaker({ failureThreshold: 2, cooldownMs: 60 });
  assert.equal(breaker.isAvailable("google"), true);
  assert.equal(breaker.cooledDownCount(), 0);

  // One failure: still available (below threshold).
  breaker.recordFailure("google");
  assert.equal(breaker.isAvailable("google"), true);

  // Second consecutive failure: cooled down.
  breaker.recordFailure("google");
  assert.equal(breaker.isAvailable("google"), false);
  assert.equal(breaker.cooledDownCount(), 1);
  assert.ok(breaker.cooldownRemainingMs("google") > 0);

  // Other providers are unaffected by google's cooldown.
  assert.equal(breaker.isAvailable("groq"), true);

  // A success resets the failure count.
  breaker.recordSuccess("groq");
  breaker.recordFailure("groq");
  breaker.recordSuccess("groq");
  breaker.recordFailure("groq");
  assert.equal(
    breaker.isAvailable("groq"),
    true,
    "success must reset consecutive failures"
  );

  // After the cooldown expires the provider is tried again (probe).
  await sleep(80);
  assert.equal(breaker.isAvailable("google"), true);
  assert.equal(breaker.cooledDownCount(), 0);

  // A failure during the probe cools it down again immediately.
  breaker.recordFailure("google");
  assert.equal(
    breaker.isAvailable("google"),
    false,
    "probe failure must re-cool the provider"
  );

  // Default options are the production behaviour the task pins:
  // 3 consecutive failures → 60s cooldown. A fresh default
  // breaker must NOT cool after 2 failures, MUST cool after 3,
  // and must report ~60s remaining.
  const defaults = new CircuitBreaker();
  defaults.recordFailure("google/gemini-3.8-flash");
  defaults.recordFailure("google/gemini-3.8-flash");
  assert.equal(
    defaults.isAvailable("google/gemini-3.8-flash"),
    true,
    "2 failures must not cool the default breaker"
  );
  defaults.recordFailure("google/gemini-3.8-flash");
  assert.equal(
    defaults.isAvailable("google/gemini-3.8-flash"),
    false,
    "3rd consecutive failure must cool the default breaker"
  );
  const remaining = defaults.cooldownRemainingMs("google/gemini-3.8-flash");
  assert.ok(remaining > 55_000 && remaining <= 60_000, `cooldown must be ~60s, was ${remaining}ms`);
  assert.equal(defaults.cooledDownCount(), 1);

  // Breakers are per service: cooling google for Guide AI does not
  // cool it for Tutor AI.
  resetAllBreakers();
  const guide = breakerForService("guide-generation:complex");
  const tutor = breakerForService("tutor-chat:complex");
  guide.recordFailure("google");
  guide.recordFailure("google");
  guide.recordFailure("google");
  assert.equal(guide.isAvailable("google"), false);
  assert.equal(
    tutor.isAvailable("google"),
    true,
    "a failure in one service must not change another service's provider choice"
  );
  resetAllBreakers();

  console.log("breaker.test.ts: all assertions passed");
}

void main();
