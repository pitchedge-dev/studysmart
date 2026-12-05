/**
 * AiHealthStatus — small read-only view of the per-section AI
 * services' health (GET /api/ai/health).
 *
 * Shows every service with both tiers (Easy / Complex): status,
 * last latency, cache hit rate, queue depth, and the real fallback
 * chain depth per tier. It fetches the endpoint — it never imports
 * lib/ai/* (server-only code).
 *
 * MOUNTED (Dec 5 follow-up): the desktop "You" dropdown no longer
 * exists — Job B's nav restructure removed it — so the component
 * mounts in the signed-in "Your Account" modal
 * (components/AuthModal.tsx), inside a collapsed-by-default
 * <details> so the 48-row table does not dominate the modal:
 *   <AiHealthStatus />
 */
"use client";

import { useEffect, useState } from "react";

type TierHealth = {
  status: "up" | "degraded" | "down";
  calls: number;
  failures: number;
  lastLatencyMs: number | null;
  cacheHits: number;
  cacheMisses: number;
  queueDepth: number;
  chainDepth: number;
  distinctProviders: number;
};

type ServiceHealth = {
  name: string;
  easy: TierHealth;
  complex: TierHealth;
};

type HealthResponse = {
  scope: string;
  services: Record<string, ServiceHealth>;
  retryQueue: { total: number; dropped: number };
  generatedAt: string;
};

function statusColor(status: TierHealth["status"]): string {
  if (status === "up") return "#15803d";
  if (status === "degraded") return "#b45309";
  return "#b91c1c";
}

function cacheHitRate(tier: TierHealth): string {
  const total = tier.cacheHits + tier.cacheMisses;
  if (total === 0) return "—";
  return `${Math.round((tier.cacheHits / total) * 100)}%`;
}

export default function AiHealthStatus() {
  const [data, setData] = useState<HealthResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/ai/health")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((json: HealthResponse) => {
        if (!cancelled) setData(json);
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
  const services = Object.entries(data.services);
  return (
    <div style={{ padding: 12 }}>
      <strong>AI services</strong>
      <p style={{ margin: "4px 0 8px", fontSize: 12, opacity: 0.75 }}>
        Each section runs its own AI with its own cache, queue and fallback chain.
        {data.retryQueue.total > 0 ? ` ${data.retryQueue.total} failed request(s) queued for retry.` : ""}
      </p>
      <table style={{ width: "100%", fontSize: 12, borderCollapse: "collapse" }}>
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
          {services.map(([id, svc]) =>
            (["easy", "complex"] as const).map((tierKey) => {
              const tier = svc[tierKey];
              return (
                <tr key={`${id}:${tierKey}`} style={{ borderTop: "1px solid #e5e5e5" }}>
                  <td style={{ padding: "4px 6px" }}>{tierKey === "easy" ? svc.name : ""}</td>
                  <td style={{ padding: "4px 6px" }}>{tierKey === "easy" ? "Easy" : "Complex"}</td>
                  <td style={{ padding: "4px 6px", color: statusColor(tier.status) }}>{tier.status}</td>
                  <td style={{ padding: "4px 6px", textAlign: "right" }}>
                    {tier.lastLatencyMs === null ? "—" : `${tier.lastLatencyMs} ms`}
                  </td>
                  <td style={{ padding: "4px 6px", textAlign: "right" }}>{cacheHitRate(tier)}</td>
                  <td style={{ padding: "4px 6px", textAlign: "right" }}>{tier.queueDepth}</td>
                  <td style={{ padding: "4px 6px", textAlign: "right" }}>
                    {tier.chainDepth} deep · {tier.distinctProviders} providers
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}
