"use client";
import { useEffect, useState } from "react";
import { Coins, Timer } from "lucide-react";
import { focusTimerKeyForUser, parseStoredFocusTimer } from "@/components/FocusTimer";
import { focusCoinsEarnedSoFar } from "@/lib/focusCoins";

/**
 * Wave 118 — running focus countdown at the top, right below the
 * news bar (Aarav Dec 29): time ticking down + coins earned so far
 * next to it (10 coins per minute). Tap opens the big clock circle.
 */
const PLANNED: Record<string, number> = { focus: 25 * 60 * 1000, break: 5 * 60 * 1000, "long-break": 15 * 60 * 1000 };
function fmt(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}
export default function FocusTimerBar({ userId, onOpen }: { userId: string | null; onOpen: () => void }) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setTick((t) => t + 1), 1000);
    return () => window.clearInterval(id);
  }, []);
  let stored = null;
  try { stored = parseStoredFocusTimer(window.localStorage.getItem(focusTimerKeyForUser(userId))); } catch { stored = null; }
  if (!stored) return null;
  const planned = stored.plannedMs ?? PLANNED[stored.mode] ?? PLANNED.focus;
  const remaining = stored.pausedMs ?? Math.max(0, (stored.endAt ?? Date.now()) - Date.now());
  const elapsed = Math.max(0, planned - remaining);
  const coins = stored.mode === "focus" ? focusCoinsEarnedSoFar(elapsed, planned / 60000) : 0;
  const pct = Math.min(100, Math.round((elapsed / planned) * 100));
  return (
    <button type="button" onClick={onOpen} aria-label="Open Focus Timer clock"
      className="relative flex w-full items-center justify-center gap-3 overflow-hidden bg-brand-700 px-4 py-2 text-sm font-extrabold text-white sm:gap-5">
      <span aria-hidden className="absolute inset-y-0 left-0 bg-brand-500/70 transition-[width] duration-1000" style={{ width: `${pct}%` }} />
      <span className="relative inline-flex items-center gap-1.5"><Timer className="h-4 w-4" /> {stored.mode === "focus" ? "Focusing" : "Break"}{stored.pausedMs ? " (paused)" : ""}</span>
      <span className="relative tabular-nums">{fmt(remaining)} left</span>
      <span className="relative inline-flex items-center gap-1 tabular-nums"><Coins className="h-4 w-4" /> {coins} coins earned so far</span>
    </button>
  );
}
