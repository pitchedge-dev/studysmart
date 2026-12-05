/**
 * Tests for the failed-request retry queue (lib/ai/retryQueue.ts).
 * Run: npx tsc lib/ai/retryQueue.test.ts --outDir .test-out --module
 *        commonjs --target es2020 --esModuleInterop --skipLibCheck
 *        && node .test-out/lib/ai/retryQueue.test.js; rm -rf .test-out
 * (Plain node:assert, no network, no DB.)
 */
import assert from "node:assert";
import {
  listFailedRequests,
  queueFailedRequest,
  resetRetryQueue,
  retryQueueDepth,
  retryQueueDropped,
  retryQueueTotal,
} from "./retryQueue";

function main() {
  resetRetryQueue();
  assert.equal(retryQueueTotal(), 0);

  // Failed requests are recorded per service tier.
  queueFailedRequest({
    serviceId: "guide-generation",
    tier: "complex",
    cacheKey: "abc123",
    failedAt: new Date().toISOString(),
    attempts: 5,
  });
  queueFailedRequest({
    serviceId: "guide-generation",
    tier: "complex",
    cacheKey: "def456",
    failedAt: new Date().toISOString(),
    attempts: 5,
  });
  queueFailedRequest({
    serviceId: "tutor-chat",
    tier: "easy",
    cacheKey: null,
    failedAt: new Date().toISOString(),
    attempts: 5,
  });
  assert.equal(retryQueueTotal(), 3);
  assert.equal(retryQueueDepth("guide-generation", "complex"), 2);
  assert.equal(retryQueueDepth("tutor-chat", "easy"), 1);
  assert.equal(retryQueueDepth("tutor-chat", "complex"), 0);
  assert.equal(listFailedRequests().length, 3);
  // Only the hash is stored — never the prompt.
  assert.equal(listFailedRequests()[0].cacheKey, "abc123");

  // The record is bounded: past 100 entries the oldest is dropped
  // and the drop is counted, never silently lost.
  for (let i = 0; i < 100; i++) {
    queueFailedRequest({
      serviceId: "music",
      tier: "complex",
      cacheKey: `k${i}`,
      failedAt: new Date().toISOString(),
      attempts: 5,
    });
  }
  assert.equal(retryQueueTotal(), 100);
  assert.ok(retryQueueDropped() > 0, "overflow must be counted");

  resetRetryQueue();
  assert.equal(retryQueueTotal(), 0);
  console.log("retryQueue.test.ts: all assertions passed");
}

main();
