"use client";

import { useEffect, useState } from "react";
import { Lock, Timer } from "lucide-react";
import { focusTimerKeyForUser } from "@/components/FocusTimer";

/**
 * Pomodoro pill (Dec 3 nav restructure, Batch 4 A2) — a compact
 * focus-timer readout in the header, next to the theme controls.
 * It reads the same per-account localStorage key the FocusTimer
 * card persists (focusTimerKeyForUser), so it always agrees with
 * the card on the Study Hub, and it polls once a second while it
 * is visible. Clicking it jumps to the Study Hub, where the full
 * timer lives. When no timer is running it shows "Focus" with the
 * Tab-Lock hint: staying on the tab for a whole session earns
 * double coins (50).
 */

type Stored = { mode?: "focus" | "break" | "long-break"; endAt?: number };

function loadStored(storageKey: string): Stored | null {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Stored;
    if (!parsed.endAt || parsed.endAt <= Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

function formatMs(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export default function PomodoroPill({
  onOpen,
  userId,
}: {
  onOpen: () => void;
  /** The signed-in account, or null when signed out — the pill
   *  reads that account's timer key, never another account's. */
  userId?: string | null;
}) {
  const [stored, setStored] = useState<Stored | null>(null);
  const storageKey = focusTimerKeyForUser(userId);

  useEffect(() => {
    const refresh = () => setStored(loadStored(storageKey));
    refresh();
    const id = window.setInterval(refresh, 1000);
    return () => window.clearInterval(id);
  }, [storageKey]);

  const running = stored !== null;
  const remaining = running ? stored.endAt! - Date.now() : 0;
  const label = running
    ? stored.mode === "focus"
      ? `Focus ${formatMs(remaining)}`
      : `Break ${formatMs(remaining)}`
    : "Focus";

  return (
    <button
      type="button"
      onClick={onOpen}
      title={
        running
          ? "Focus timer — tap to open the Study Hub timer"
          : "Start a 25-minute focus session — stay on this tab for the whole session (Tab-Lock) and earn double coins (50 instead of 25)"
      }
      className="hidden min-h-11 items-center gap-1.5 rounded-full border border-ink-200 bg-white px-3 py-1.5 text-xs font-semibold text-ink-600 shadow-sm transition hover:border-brand-300 hover:bg-brand-50/50 hover:text-brand-700 sm:inline-flex"
    >
      <Timer className="h-3.5 w-3.5" />
      <span className="tabular-nums">{label}</span>
      {!running && (
        <span className="inline-flex items-center gap-0.5 rounded-full bg-brand-50 px-1.5 py-0.5 text-[10px] font-bold text-brand-700 ring-1 ring-inset ring-brand-100">
          <Lock className="h-3 w-3" /> 2x coins
        </span>
      )}
    </button>
  );
}
