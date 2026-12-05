/**
 * Failed-request retry queue (StudySMART "own AIs", Dec 5).
 *
 * WHEN: all 5 backups in a service tier's chain fail AND there is no
 * cache hit. The request is NOT faked and NO canned answer is served
 * as if it were generated — the caller gets an honest error
 * (retryable, with a retry delay), and the request is recorded here
 * so the failure is visible in the health endpoint instead of
 * vanishing.
 *
 * WHAT IT IS (honest limit): a bounded in-memory record of failed
 * requests per service tier, with a count of how many were dropped
 * when the record filled up. The RETRY itself happens on the client
 * side: the error response carries retryable: true + retryAfterMs,
 * and the next identical request re-runs the providers (a cache miss
 * means a fresh attempt — the providers may have recovered by then).
 * The request payload is never stored here — only the service, tier,
 * cache key and failure time — so no student content sits in a queue.
 *
 * State is in-memory per serverless instance.
 */

import type { ServiceTier } from "./dispatcher";

export type FailedRequest = {
  serviceId: string;
  tier: ServiceTier;
  /** Cache key of the failed request (a hash — never the prompt). */
  cacheKey: string | null;
  failedAt: string;
  attempts: number;
};

const MAX_ENTRIES = 100;

const failed: FailedRequest[] = [];
let dropped = 0;

/** Record a request whose whole chain failed. Never throws. */
export function queueFailedRequest(entry: FailedRequest): void {
  failed.push(entry);
  if (failed.length > MAX_ENTRIES) {
    failed.shift();
    dropped += 1;
  }
}

/** How many failed requests are recorded for a service tier. */
export function retryQueueDepth(serviceId: string, tier: ServiceTier): number {
  return failed.filter((f) => f.serviceId === serviceId && f.tier === tier)
    .length;
}

/** Total failed requests recorded across all services. */
export function retryQueueTotal(): number {
  return failed.length;
}

/** How many failed requests were dropped because the record filled up. */
export function retryQueueDropped(): number {
  return dropped;
}

/** All recorded failed requests, oldest first (read-only copy). */
export function listFailedRequests(): FailedRequest[] {
  return [...failed];
}

/** Test/ops reset. */
export function resetRetryQueue(): void {
  failed.length = 0;
  dropped = 0;
}
