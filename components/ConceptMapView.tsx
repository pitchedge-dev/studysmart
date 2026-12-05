"use client";

import { useState } from "react";
import { Loader2, Map as MapIcon, ListOrdered } from "lucide-react";
import type { GenerateResult } from "@/app/page";
import type { AgeTierId } from "@/lib/ageTier";

/**
 * Diagram & concept map generator + interactive timeline / sequence
 * (Dec 1–3 mega-spec, items 19 + 20).
 *
 * Toggle between two views of the SAME guide:
 *  - Concept map: nodes/edges from /api/concept-map (only the
 *    guide's own concepts, arranged + related by the model), drawn
 *    as a simple SVG — nodes on a circle, edges as lines with labels.
 *  - Timeline (sequence): the guide's modules in learning order,
 *    with a slider that steps through them — each step shows that
 *    module's concepts. No dates are invented: a guide has no dates,
 *    so the timeline is a learning sequence, and it says so.
 *
 * The student's age tier is sent to /api/concept-map (Dec 5,
 * Wave 1): the route already adapted tone + vocabulary from it,
 * but the client never sent it, so every map ran at the default
 * middle tier.
 */

type MapNode = { id: string; label: string; detail: string };
type MapEdge = { from: string; to: string; label: string };

function nodePosition(i: number, total: number, w: number, h: number): { x: number; y: number } {
  const cx = w / 2;
  const cy = h / 2;
  const rx = w / 2 - 90;
  const ry = h / 2 - 60;
  const angle = (2 * Math.PI * i) / total - Math.PI / 2;
  return { x: cx + rx * Math.cos(angle), y: cy + ry * Math.sin(angle) };
}

export default function ConceptMapView({
  result,
  ageTier,
}: {
  result: GenerateResult;
  /** Student's age/grade tier — the concept-map API adapts tone + vocabulary. */
  ageTier?: AgeTierId;
}) {
  const [view, setView] = useState<"map" | "timeline">("map");
  const [nodes, setNodes] = useState<MapNode[] | null>(null);
  const [edges, setEdges] = useState<MapEdge[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [step, setStep] = useState(0);

  const modules = result.modules ?? [];
  const concepts = modules.flatMap((m) => m.concepts ?? []).map((c) => ({ title: c.title, definition: c.formulaOrDefinition }));

  async function buildMap() {
    if (nodes || loading) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/concept-map", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ guideTitle: result.guideTitle, concepts, ageTier }),
      });
      const data = (await res.json()) as { nodes?: MapNode[]; edges?: MapEdge[]; error?: string };
      if (!res.ok) throw new Error(data.error ?? "Couldn't build the concept map.");
      setNodes(data.nodes ?? []);
      setEdges(data.edges ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't build the concept map.");
    } finally {
      setLoading(false);
    }
  }

  const W = 640;
  const H = 420;

  return (
    <section className="card p-4 sm:p-5" aria-label="Concept map and timeline">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="flex items-center gap-2 text-base font-bold tracking-tight text-ink-900">
          <MapIcon className="h-5 w-5 text-brand-600" /> Diagram &amp; timeline
        </h3>
        <div className="ml-auto flex gap-1.5" role="group" aria-label="Diagram view">
          <button
            type="button"
            onClick={() => setView("map")}
            aria-pressed={view === "map"}
            className={`rounded-full border px-3 py-1.5 text-sm font-semibold ${view === "map" ? "border-brand-500 bg-brand-50 text-brand-700" : "border-ink-200 bg-white text-ink-700"}`}
          >
            Concept map
          </button>
          <button
            type="button"
            onClick={() => setView("timeline")}
            aria-pressed={view === "timeline"}
            className={`rounded-full border px-3 py-1.5 text-sm font-semibold ${view === "timeline" ? "border-brand-500 bg-brand-50 text-brand-700" : "border-ink-200 bg-white text-ink-700"}`}
          >
            <ListOrdered className="mr-1 inline h-4 w-4" /> Timeline
          </button>
        </div>
      </div>

      {view === "map" && (
        <div className="mt-3">
          {!nodes && (
            <div>
              <p className="text-sm leading-relaxed text-ink-600">
                A diagram of how this guide&apos;s concepts connect — built from the guide itself, nothing added.
              </p>
              <button type="button" onClick={() => void buildMap()} disabled={loading || concepts.length < 2} className="btn-primary mt-3 px-3 py-1.5 text-sm">
                {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <MapIcon className="h-4 w-4" />}
                {loading ? "Building map…" : "Build the concept map"}
              </button>
              {concepts.length < 2 && <p className="mt-2 text-sm text-ink-500">This guide has fewer than 2 concepts, so there&apos;s nothing to map.</p>}
            </div>
          )}
          {error && <p className="mt-2 text-sm font-medium text-rose-700">{error}</p>}
          {nodes && nodes.length > 0 && (
            <svg viewBox={`0 0 ${W} ${H}`} className="mt-2 w-full rounded-xl border border-ink-100 bg-white" role="img" aria-label="Concept map diagram">
              {edges.map((e, i) => {
                const fromIdx = nodes.findIndex((n) => n.id === e.from);
                const toIdx = nodes.findIndex((n) => n.id === e.to);
                if (fromIdx < 0 || toIdx < 0) return null;
                const a = nodePosition(fromIdx, nodes.length, W, H);
                const b = nodePosition(toIdx, nodes.length, W, H);
                return (
                  <g key={i}>
                    <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#c7d2fe" strokeWidth={1.5} />
                    <text x={(a.x + b.x) / 2} y={(a.y + b.y) / 2 - 4} fontSize={11} fill="#64748b" textAnchor="middle">
                      {e.label}
                    </text>
                  </g>
                );
              })}
              {nodes.map((n, i) => {
                const p = nodePosition(i, nodes.length, W, H);
                return (
                  <g key={n.id}>
                    <rect x={p.x - 72} y={p.y - 26} width={144} height={52} rx={12} fill="#eef2ff" stroke="#818cf8" />
                    <text x={p.x} y={p.y - 4} fontSize={12} fontWeight={700} fill="#1e293b" textAnchor="middle">
                      {n.label.length > 20 ? `${n.label.slice(0, 20)}…` : n.label}
                    </text>
                    <text x={p.x} y={p.y + 12} fontSize={10} fill="#64748b" textAnchor="middle">
                      {n.detail.length > 24 ? `${n.detail.slice(0, 24)}…` : n.detail}
                    </text>
                    <title>{`${n.label} — ${n.detail}`}</title>
                  </g>
                );
              })}
            </svg>
          )}
          {nodes && nodes.length === 0 && <p className="mt-2 text-sm text-ink-500">No map came back — try again.</p>}
        </div>
      )}

      {view === "timeline" && (
        <div className="mt-3">
          <p className="text-sm leading-relaxed text-ink-600">
            Your learning sequence — the guide&apos;s modules in order. This is a sequence, not dated history: the
            guide has no dates, so none are shown.
          </p>
          {modules.length > 0 ? (
            <div className="mt-3">
              <label htmlFor="timeline-slider" className="text-sm font-bold text-ink-900">
                Step {step + 1} of {modules.length}: {modules[Math.min(step, modules.length - 1)].title}
              </label>
              <input
                id="timeline-slider"
                type="range"
                min={0}
                max={modules.length - 1}
                value={step}
                onChange={(e) => setStep(Number(e.target.value))}
                className="mt-2 w-full accent-indigo-600"
              />
              <div className="mt-2 flex flex-wrap gap-2">
                {modules.map((m, i) => (
                  <button
                    key={m.moduleNumber}
                    type="button"
                    onClick={() => setStep(i)}
                    className={`rounded-full border px-3 py-1 text-xs font-bold ${i === step ? "border-brand-500 bg-brand-50 text-brand-700" : i < step ? "border-emerald-300 bg-emerald-50 text-emerald-700" : "border-ink-200 bg-white text-ink-600"}`}
                  >
                    {i + 1}. {m.title}
                  </button>
                ))}
              </div>
              <ul className="mt-3 space-y-1 text-sm text-ink-700">
                {(modules[Math.min(step, modules.length - 1)].concepts ?? []).map((c) => (
                  <li key={c.title} className="flex gap-2">
                    <span className="text-brand-600">→</span> {c.title}
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="mt-2 text-sm text-ink-500">This guide has no modules to sequence.</p>
          )}
        </div>
      )}
    </section>
  );
}
