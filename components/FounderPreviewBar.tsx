"use client";

/**
 * FounderPreviewBar (Wave 48 Part B) — collapsible bottom bar that
 * lets the founder flip between the 7 preview states (Free / Scholar
 * / Family Child / Parent / Teacher / Admin / Tech).
 *
 * It asks GET /api/admin/preview-state who is looking and renders
 * NOTHING unless the server says the founder passcode cookie is
 * present — students, teachers and signed-out visitors never see it.
 * Switching POSTs the new state, then navigates to that state's
 * route. An active preview always shows a PREVIEW badge.
 *
 * Preview is display + navigation only: it grants no plan, role or
 * entitlement (lib/founderPreview.ts). Mount once in app/layout.tsx
 * (parent wiring) so it follows the founder across every page.
 */
import { useCallback, useEffect, useState } from "react";
import {
  FOUNDER_PREVIEW_STATES,
  previewBadgeLabel,
  type FounderPreviewStateId,
} from "@/lib/founderPreview";
import { setFounderPreviewSession } from "./FounderPreviewContext";

type PreviewStateResponse = {
  ok: boolean;
  founder: boolean;
  state: FounderPreviewStateId | null;
  route: string | null;
  error?: string;
};

export default function FounderPreviewBar() {
  const [founder, setFounder] = useState(false);
  const [state, setState] = useState<FounderPreviewStateId | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/admin/preview-state", { cache: "no-store" })
      .then((res) => res.json() as Promise<PreviewStateResponse>)
      .then((data) => {
        if (cancelled) return;
        setFounder(data.founder === true);
        setState(data.founder ? data.state : null);
      })
      .catch(() => {
        // No answer = not founder. Render nothing, say nothing.
        if (!cancelled) setFounder(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const switchTo = useCallback(
    async (next: FounderPreviewStateId | null) => {
      setBusy(true);
      setError(null);
      try {
        const res = await fetch("/api/admin/preview-state", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ state: next }),
        });
        const data = (await res.json()) as PreviewStateResponse;
        if (!res.ok || !data.ok) {
          setError(data.error ?? "Couldn't switch preview state.");
          setBusy(false);
          return;
        }
        setState(data.state); setFounderPreviewSession(data.state);
        if (data.state && data.route) {
          // Full navigation so server-rendered pages re-render for
          // the new view.
          window.location.assign(data.route);
        } else {
          // Exit: stay where the founder is, badge gone.
          window.location.reload();
        }
      } catch {
        setError("Couldn't reach the preview switch — check your connection.");
        setBusy(false);
      }
    },
    [],
  );

  if (!founder) return null;

  const badge = previewBadgeLabel(state);

  return (
    <div
      role="region"
      aria-label="Founder preview switcher"
      style={{
        position: "fixed",
        left: "50%",
        transform: "translateX(-50%)",
        bottom: 12,
        zIndex: 9999,
        maxWidth: "min(96vw, 880px)",
        background: "#111827",
        color: "#f9fafb",
        border: "1px solid #374151",
        borderRadius: 14,
        boxShadow: "0 10px 30px rgba(0,0,0,0.35)",
        padding: expanded ? "10px 12px" : "6px 10px",
        fontSize: 13,
        lineHeight: 1.35,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          flexWrap: "wrap",
          justifyContent: "center",
        }}
      >
        {badge ? (
          <span
            aria-label={`Active preview: ${badge}`}
            style={{
              background: "#f59e0b",
              color: "#111827",
              fontWeight: 800,
              letterSpacing: 0.4,
              borderRadius: 999,
              padding: "2px 10px",
              fontSize: 12,
            }}
          >
            {badge}
          </span>
        ) : (
          <span style={{ fontWeight: 700 }}>Founder Preview</span>
        )}
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          style={buttonStyle(false)}
        >
          {expanded ? "Collapse" : "Switch view"}
        </button>
        {state && (
          <button
            type="button"
            disabled={busy}
            onClick={() => switchTo(null)}
            style={buttonStyle(false)}
          >
            Exit preview
          </button>
        )}
      </div>

      {expanded && (
        <div style={{ marginTop: 10 }}>
          <div
            style={{
              display: "flex",
              gap: 6,
              flexWrap: "wrap",
              justifyContent: "center",
            }}
          >
            {FOUNDER_PREVIEW_STATES.map((s) => (
              <button
                key={s.id}
                type="button"
                disabled={busy}
                aria-pressed={state === s.id}
                title={`${s.description} → ${s.route}`}
                onClick={() => switchTo(s.id)}
                style={buttonStyle(state === s.id)}
              >
                {s.label}
              </button>
            ))}
          </div>
          <p style={{ margin: "8px 2px 0", color: "#d1d5db", textAlign: "center" }}>
            Preview is display + navigation only — it never grants a plan,
            role, or entitlement. Your real account access is unchanged.
          </p>
          {error && (
            <p role="alert" style={{ margin: "6px 2px 0", color: "#fca5a5", textAlign: "center" }}>
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function buttonStyle(active: boolean): React.CSSProperties {
  return {
    background: active ? "#f59e0b" : "#1f2937",
    color: active ? "#111827" : "#f9fafb",
    border: `1px solid ${active ? "#f59e0b" : "#4b5563"}`,
    borderRadius: 999,
    padding: "4px 12px",
    fontSize: 13,
    fontWeight: active ? 800 : 600,
    cursor: "pointer",
  };
}
