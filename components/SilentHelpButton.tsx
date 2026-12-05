"use client";

import { useEffect, useState } from "react";
import { Bell, Lock, ShieldAlert } from "lucide-react";

/**
 * Silent Help / Quietly Alert Teacher (Batch 3, item 8).
 *
 * A student button that pings the teacher dashboard with the
 * student's name and the exact problem / step they are stuck on —
 * without raising a hand in front of the class. The alert goes to
 * /api/silent-help (Supabase table when migration 0017 is applied;
 * the route says honestly when it isn't). The teacher sees it in
 * the /school-admin Alerts section.
 */
export default function SilentHelpButton({
  studentName,
  className,
}: {
  studentName: string;
  className?: string;
}) {
  const [problem, setProblem] = useState("");
  const [step, setStep] = useState("");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function send() {
    if (!problem.trim() || busy) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/silent-help", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          studentName: studentName.trim() || "A student",
          problem: problem.trim(),
          step: step.trim() || null,
          className: className ?? null,
        }),
      });
      const data = (await res.json()) as { stored?: boolean; error?: string };
      if (!res.ok) throw new Error(data.error ?? "Couldn't send the alert.");
      setMsg(
        data.stored
          ? "Sent quietly — your teacher can see it on their dashboard now."
          : "Your teacher's alert inbox isn't set up yet, so this couldn't be delivered — please raise your hand instead."
      );
      setProblem("");
      setStep("");
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Couldn't send the alert.");
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-2 rounded-full bg-indigo-600 px-4 py-2 text-sm font-bold text-white transition hover:bg-indigo-700"
      >
        <Bell className="h-4 w-4" /> Quietly alert my teacher
      </button>
    );
  }

  return (
    <div className="rounded-2xl border border-indigo-200 bg-indigo-50 p-4">
      <p className="flex items-center gap-2 text-sm font-extrabold text-indigo-900">
        <Lock className="h-4 w-4" /> Quiet help — only your teacher sees this
      </p>
      <label className="mt-2 block">
        <span className="text-xs font-bold text-ink-700">What are you stuck on?</span>
        <input
          type="text"
          value={problem}
          onChange={(e) => setProblem(e.target.value)}
          placeholder="e.g. Question 4 on the worksheet"
          className="mt-1 w-full rounded-xl border border-ink-200 px-3 py-2 text-sm font-medium"
        />
      </label>
      <label className="mt-2 block">
        <span className="text-xs font-bold text-ink-700">Which step? (optional)</span>
        <input
          type="text"
          value={step}
          onChange={(e) => setStep(e.target.value)}
          placeholder="e.g. Step 2 — isolating x"
          className="mt-1 w-full rounded-xl border border-ink-200 px-3 py-2 text-sm font-medium"
        />
      </label>
      <div className="mt-3 flex gap-2">
        <button type="button" onClick={send} disabled={busy || !problem.trim()} className="btn-primary text-xs">
          {busy ? "Sending…" : "Send quietly"}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="btn-secondary text-xs">
          Cancel
        </button>
      </div>
      {msg && (
        <p className="mt-2 flex items-start gap-1.5 text-xs font-medium text-ink-600">
          <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {msg}
        </p>
      )}
    </div>
  );
}
