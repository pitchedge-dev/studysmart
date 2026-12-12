"use client";

import { useEffect, useRef, useState } from "react";
import { AlarmClock, Check, Send } from "lucide-react";

/**
 * Live Classroom Pulse — student side (Batch 4, B5).
 *
 * Shows the teacher's live exit ticket on the Study Hub: one
 * question, 60 seconds from when it appears. The answer goes to
 * /api/exit-tickets, which grades it server-side by symbol-equivalence-aware text match
 * — the student client never receives the expected answer.
 * One answer per student per ticket; the timer is honest (it starts
 * when the ticket first appears on this device).
 */

type OpenTicket = {
  id: string;
  question: string;
  created_at?: string;
};

export default function ExitTicketStudent({
  schoolId,
  userId,
  studentName,
}: {
  schoolId: string;
  userId: string;
  studentName: string;
}) {
  const [tickets, setTickets] = useState<OpenTicket[]>([]);
  const [answered, setAnswered] = useState<Record<string, { correct: boolean }>>({});
  const [answerText, setAnswerText] = useState("");
  const [secondsLeft, setSecondsLeft] = useState(60);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsMigration, setNeedsMigration] = useState(false);
  const startedAtRef = useRef<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch(`/api/exit-tickets?schoolId=${encodeURIComponent(schoolId)}`);
        const body = (await res.json()) as { tickets?: OpenTicket[]; needsMigration?: boolean };
        if (cancelled) return;
        if (body.needsMigration) {
          setNeedsMigration(true);
          return;
        }
        setTickets(body.tickets ?? []);
      } catch {
        // Poll again next round; the ticket is a live feature, not a blocker.
      }
    };
    void load();
    const id = window.setInterval(load, 15000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [schoolId]);

  const ticket = tickets[0] ?? null;

  // 60-second countdown starts when a ticket first appears.
  useEffect(() => {
    if (!ticket) {
      startedAtRef.current = null;
      return;
    }
    if (startedAtRef.current === null) {
      startedAtRef.current = Date.now();
      setSecondsLeft(60);
      setAnswerText("");
    }
    const id = window.setInterval(() => {
      if (startedAtRef.current === null) return;
      const left = 60 - Math.floor((Date.now() - startedAtRef.current) / 1000);
      setSecondsLeft(Math.max(0, left));
    }, 500);
    return () => window.clearInterval(id);
  }, [ticket?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (needsMigration || !ticket) return null;
  if (answered[ticket.id]) {
    return (
      <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 dark:border-emerald-800 dark:bg-emerald-950">
        <p className="flex items-center gap-2 text-sm font-bold text-emerald-800 dark:text-emerald-200">
          <Check className="h-4 w-4" /> Exit ticket answered — {answered[ticket.id].correct ? "that matched your teacher's expected answer." : "recorded. Your teacher will go over it with you."}
        </p>
      </div>
    );
  }

  async function submit() {
    if (!ticket || answerText.trim().length === 0 || secondsLeft <= 0) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/exit-tickets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "respond",
          ticketId: ticket.id,
          studentId: userId,
          studentName,
          answer: answerText.trim(),
          secondsTaken: 60 - secondsLeft,
        }),
      });
      const body = (await res.json()) as { ok?: boolean; correct?: boolean; error?: string; needsMigration?: boolean };
      if (!res.ok) {
        setError(body.error ?? "Could not save that answer — try again.");
      } else {
        setAnswered((prev) => ({ ...prev, [ticket.id]: { correct: body.correct === true } }));
      }
    } catch {
      setError("Could not reach the server — try again.");
    }
    setBusy(false);
  }

  return (
    <div className="rounded-2xl border border-indigo-200 bg-indigo-50 p-4 dark:border-indigo-800 dark:bg-indigo-950">
      <p className="flex items-center gap-2 font-bold text-indigo-900 dark:text-indigo-100">
        <AlarmClock className="h-4 w-4" /> Exit ticket — {secondsLeft}s left
      </p>
      <p className="mt-2 text-sm font-semibold text-ink-900 dark:text-white">{ticket.question}</p>
      <p className="mt-0.5 text-xs text-ink-500">One question, 60 seconds. Your answer is graded against your teacher&apos;s expected answer — equivalent forms count (1/2 = 0.5, x^2 = x²).</p>
      <div className="mt-2 flex gap-2">
        <input
          value={answerText}
          onChange={(e) => setAnswerText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void submit();
          }}
          disabled={secondsLeft <= 0 || busy}
          placeholder="Your answer…"
          className="min-w-0 flex-1 rounded-lg border border-ink-300 bg-white px-3 py-2 text-sm dark:border-ink-600 dark:bg-ink-900"
        />
        <button
          type="button"
          onClick={submit}
          disabled={secondsLeft <= 0 || busy || answerText.trim().length === 0}
          className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-2 text-sm font-bold text-white disabled:opacity-50"
        >
          <Send className="h-4 w-4" /> {busy ? "Sending…" : "Answer"}
        </button>
      </div>
      {secondsLeft <= 0 && <p className="mt-2 text-sm font-medium text-rose-700">Time&apos;s up — the ticket has moved on. Your teacher will cover it in class.</p>}
      {error && <p className="mt-2 text-sm font-medium text-red-600">{error}</p>}
    </div>
  );
}
