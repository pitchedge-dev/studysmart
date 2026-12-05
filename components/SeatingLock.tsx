"use client";

import { useEffect, useState } from "react";
import { Lock, ShieldAlert } from "lucide-react";

/**
 * Test-Day Seating & Anti-Cheat Lockscreen (Batch 3, item 16).
 *
 * Full-screen test mode: copy/paste, right-click and keyboard
 * shortcuts are blocked, and switching tabs or windows fires an
 * alert to the teacher dashboard (via onTabSwitch — the parent
 * posts it to /api/silent-help). The mode is honest about its
 * limits: a browser page cannot stop the operating system from
 * switching apps, so the alert is a record of the switch, not a
 * lock on the device. Exit needs the teacher's exit code when one
 * is set (the parent supplies it); without one, the student can
 * leave with the Exit button and the exit is logged too.
 */
export default function SeatingLock({
  studentName,
  seat,
  exitCode,
  onTabSwitch,
  onExit,
}: {
  studentName: string;
  seat?: string;
  /** Teacher-set exit code; when empty, Exit is a plain button. */
  exitCode?: string;
  onTabSwitch: (detail: string) => void;
  onExit: () => void;
}) {
  const [active, setActive] = useState(false);
  const [alerts, setAlerts] = useState<string[]>([]);
  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState<string | null>(null);

  useEffect(() => {
    if (!active) return;
    const onCopy = (e: Event) => e.preventDefault();
    const onContext = (e: Event) => e.preventDefault();
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && ["c", "v", "x", "a", "p", "u"].includes(e.key.toLowerCase())) {
        e.preventDefault();
      }
      if (e.key === "F12") e.preventDefault();
    };
    const onVisibility = () => {
      if (document.hidden) {
        const detail = `${studentName} switched tabs/windows at ${new Date().toLocaleTimeString()}`;
        setAlerts((prev) => [...prev, detail]);
        onTabSwitch(detail);
      }
    };
    document.addEventListener("copy", onCopy);
    document.addEventListener("cut", onCopy);
    document.addEventListener("paste", onCopy);
    document.addEventListener("contextmenu", onContext);
    document.addEventListener("keydown", onKey);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("blur", onVisibility);
    return () => {
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("cut", onCopy);
      document.removeEventListener("paste", onCopy);
      document.removeEventListener("contextmenu", onContext);
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("blur", onVisibility);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, studentName]);

  function tryExit() {
    if (exitCode && code !== exitCode) {
      setCodeError("That exit code is wrong — ask your teacher.");
      return;
    }
    setActive(false);
    onExit();
  }

  if (!active) {
    return (
      <button
        type="button"
        onClick={() => setActive(true)}
        className="inline-flex items-center gap-2 rounded-full bg-ink-900 px-4 py-2 text-sm font-bold text-white"
      >
        <Lock className="h-4 w-4" /> Start test-day lockscreen
      </button>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-ink-950 p-6 text-white">
      <Lock className="h-10 w-10 text-white/70" />
      <p className="mt-3 text-2xl font-extrabold tracking-tight">Test Mode — Lockscreen on</p>
      <p className="mt-1 text-sm font-medium text-white/70">
        {studentName}
        {seat ? ` · Seat ${seat}` : ""} · Copy, paste and right-click are blocked. Switching tabs or windows alerts
        your teacher.
      </p>
      <p className="mt-1 max-w-md text-center text-xs font-medium text-white/50">
        This page can't lock the whole device — it records tab/window switches and alerts the teacher dashboard.
      </p>
      {alerts.length > 0 && (
        <div className="mt-4 w-full max-w-md rounded-xl bg-red-500/20 p-3">
          <p className="flex items-center gap-1.5 text-sm font-bold text-red-200">
            <ShieldAlert className="h-4 w-4" /> {alerts.length} tab/window switch{alerts.length === 1 ? "" : "es"}{" "}
            recorded and sent to your teacher
          </p>
          <ul className="mt-1 space-y-1 text-xs font-medium text-red-100">
            {alerts.map((a, i) => (
              <li key={i}>{a}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
        {exitCode ? (
          <>
            <input
              type="text"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="Teacher exit code"
              className="rounded-xl border border-white/30 bg-white/10 px-3 py-2 text-sm font-medium text-white placeholder:text-white/50"
            />
            <button type="button" onClick={tryExit} className="rounded-full bg-white px-4 py-2 text-sm font-bold text-ink-900">
              Exit test mode
            </button>
          </>
        ) : (
          <button type="button" onClick={tryExit} className="rounded-full bg-white px-4 py-2 text-sm font-bold text-ink-900">
            Exit test mode
          </button>
        )}
      </div>
      {codeError && <p className="mt-2 text-sm font-medium text-red-300">{codeError}</p>}
    </div>
  );
}
