/**
 * AiHealthStatus — small read-only view of the per-section AI
 * services' health (GET /api/ai/health).
 *
 * Shows every service with both tiers (Easy / Complex): status,
 * last latency, cache hit rate, queue depth, and the real fallback
 * chain depth per tier. It fetches the endpoint — it never imports
 * lib/ai/* server code directly (only the pure payload normalizer
 * lib/ai/healthView.ts).
 *
 * MOUNTED (Dec 5 follow-up): the desktop "You" dropdown no longer
 * exists — Job B's nav restructure removed it — so the component
 * mounts in the signed-in "Your Account" modal
 * (components/AuthModal.tsx), inside a collapsed-by-default
 * <details> so the table does not dominate the modal:
 *   <AiHealthStatus />
 *
 * P0 FIX (live re-test Dec 5 10:25–11:06): the modal crashed on open
 * because this panel read the endpoint's `services` ARRAY as if it
 * were a record of { name, easy, complex } — `svc[tierKey]` was
 * undefined and `tier.status` threw, crashing the whole app. The
 * payload is now parsed through normalizeHealthResponse
 * (lib/ai/healthView.ts), which understands the endpoint's real
 * shape and NEVER throws: a bad payload shows "Health check
 * unavailable" inside the panel instead of crashing the modal.
 */
"use client";

import { useEffect, useState } from "react";
import {
  normalizeHealthResponse,
  type NormalizedHealth,
  type NormalizedTier,
} from "@/lib/ai/healthView";

function statusColor(status: NormalizedTier["status"]): string {
  if (status === "up") return "#15803d";
  if (status === "degraded") return "#b45309";
  return "#b91c1c";
}

function cacheHitRate(tier: NormalizedTier): string {
  const total = tier.cacheHits + tier.cacheMisses;
  if (total === 0) return "—";
  return `${Math.round((tier.cacheHits / total) * 100)}%`;
}

function chainCell(tier: NormalizedTier): string {
  if (tier.chainDepth === null) return "—";
  const providers =
    tier.distinctProviders === null ? "?" : String(tier.distinctProviders);
  return `${tier.chainDepth} deep · ${providers} providers`;
}

export default function AiHealthStatus() {
  const [data, setData] = useState<NormalizedHealth | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/ai/health")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((json: unknown) => {
        if (cancelled) return;
        const normalized = normalizeHealthResponse(json);
        if (normalized) setData(normalized);
        else setError("The health endpoint returned a shape this panel doesn't recognize.");
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load AI health.");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (error) {
    return (
      <div style={{ padding: 12 }}>
        <strong>AI services</strong>
        <p style={{ margin: "4px 0 0" }}>Health check unavailable: {error}</p>
      </div>
    );
  }
  if (!data) {
    return (
      <div style={{ padding: 12 }}>
        <strong>AI services</strong>
        <p style={{ margin: "4px 0 0" }}>Loading health…</p>
      </div>
    );
  }
  return (
    <div style={{ padding: 12 }}>
      <strong>AI services</strong>
      <p style={{ margin: "4px 0 8px", fontSize: 12, opacity: 0.75 }}>
        Each section runs its own AI with its own cache, queue and fallback chain.
        {data.retryQueued > 0 ? ` ${data.retryQueued} failed request(s) queued for retry.` : ""}
        {data.memoryEntries !== null ? ` Memory cache: ${data.memoryEntries} entries on this server instance.` : ""}
      </p>
      <div style={{ overflowX: "auto", maxWidth: "100%", minWidth: 0 }}>
      <table style={{ width: "100%", minWidth: 340, fontSize: 11.5, borderCollapse: "collapse" }}>
        <thead>
          <tr>
            <th style={{ textAlign: "left", padding: "4px 6px" }}>Service</th>
            <th style={{ textAlign: "left", padding: "4px 6px" }}>Tier</th>
            <th style={{ textAlign: "left", padding: "4px 6px" }}>Status</th>
            <th style={{ textAlign: "right", padding: "4px 6px" }}>Latency</th>
            <th style={{ textAlign: "right", padding: "4px 6px" }}>Cache</th>
            <th style={{ textAlign: "right", padding: "4px 6px" }}>Queue</th>
            <th style={{ textAlign: "right", padding: "4px 6px" }}>Chain</th>
          </tr>
        </thead>
        <tbody>
          {data.services.map((svc) =>
            (["easy", "complex"] as const).map((tierKey) => {
              const tier = svc[tierKey];
              return (
                <tr key={`${svc.id}:${tierKey}`} style={{ borderTop: "1px solid #e5e5e5" }}>
                  <td style={{ padding: "4px 6px" }}>{tierKey === "easy" ? svc.name : ""}</td>
                  <td style={{ padding: "4px 6px" }}>{tierKey === "easy" ? "Easy" : "Complex"}</td>
                  <td style={{ padding: "4px 6px", color: statusColor(tier.status) }}>{tier.status}</td>
                  <td style={{ padding: "4px 6px", textAlign: "right" }}>
                    {tier.lastLatencyMs === null ? "—" : `${tier.lastLatencyMs} ms`}
                  </td>
                  <td style={{ padding: "4px 6px", textAlign: "right" }}>{cacheHitRate(tier)}</td>
                  <td style={{ padding: "4px 6px", textAlign: "right" }}>{tier.queueDepth}</td>
                  <td style={{ padding: "4px 6px", textAlign: "right" }}>{chainCell(tier)}</td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
      </div>
    </div>
  );
}
