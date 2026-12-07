import { NextResponse } from "next/server";
import {
  healthSnapshot,
  publicChainReport,
  publicHealthSnapshot,
} from "@/lib/ai/health";
import { serviceNames } from "@/lib/ai/services";
import { serviceQueue } from "@/lib/ai/queue";
import { memoryCacheSize, supabaseCacheStatus } from "@/lib/ai/cache";
import { chainReport } from "@/lib/ai/run";
import {
  listFailedRequests,
  retryQueueDropped,
  retryQueueTotal,
} from "@/lib/ai/retryQueue";
import { getSupabase } from "@/lib/supabase";

/**
 * GET /api/ai/health — read-only status of every per-section AI
 * service, BOTH tiers (Easy / Complex): up / degraded / down, call
 * counts, last latency, cache hit rate, queue depth, cooled-down
 * providers, per-backup model health, real fallback-chain depth,
 * and the failed-request retry queue.
 *
 * No auth: the payload is counters and service names only — no user
 * data, no keys, no prompt text, and no external provider/model
 * names (per-backup model labels are stripped by
 * publicHealthSnapshot / publicChainReport in lib/ai/health.ts —
 * the panel renders depth and counts, never model names). Health
 * is tracked per serverless instance (the response says so); the
 * shared cache status is reported separately. The snapshot is also
 * written best-effort to the ai_health table when migration 0026
 * is applied — a failure there never fails this response.
 */
export async function GET() {
  const names = serviceNames();
  const queueDepths: Record<string, number> = {};
  for (const id of Object.keys(names)) {
    queueDepths[`${id}:easy`] = serviceQueue.depth(`${id}:easy`);
    queueDepths[`${id}:complex`] = serviceQueue.depth(`${id}:complex`);
  }
  const services = publicHealthSnapshot(healthSnapshot(names, queueDepths));
  const body = {
    services,
    chains: publicChainReport(chainReport()),
    retryQueue: {
      total: retryQueueTotal(),
      dropped: retryQueueDropped(),
      failed: listFailedRequests().slice(-20),
    },
    cache: {
      memoryEntries: memoryCacheSize(),
      // null = not probed yet (no cache lookup has run in this instance).
      supabaseAvailable: supabaseCacheStatus(),
    },
    scope: "per-instance (serverless) health; shared Supabase cache reported separately",
    at: new Date().toISOString(),
  };

  // Best-effort persistence to ai_health (migration 0026). One row
  // per service, using the WORST tier status. Never blocks or fails
  // the response.
  try {
    const sb = getSupabase();
    if (sb) {
      const rows = services.map((s) => ({
        service: s.serviceId,
        status: s.status,
        calls: s.tiers.easy.calls + s.tiers.complex.calls,
        failures: s.tiers.easy.failures + s.tiers.complex.failures,
        last_latency_ms:
          s.tiers.complex.lastLatencyMs ?? s.tiers.easy.lastLatencyMs,
        cache_hits: s.tiers.easy.cacheHits + s.tiers.complex.cacheHits,
        cache_misses:
          s.tiers.easy.cacheMisses + s.tiers.complex.cacheMisses,
        updated_at: new Date().toISOString(),
      }));
      void sb.from("ai_health").upsert(rows, { onConflict: "service" });
    }
  } catch {
    // Best-effort only.
  }

  return NextResponse.json(body);
}
