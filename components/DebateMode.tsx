"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, MessageSquareWarning, Scale } from "lucide-react";
import type { AgeTierId } from "@/lib/ageTier";

/**
 * Debate the AI (Batch 3, item 12) — 3-minute devil's-advocate mode
 * for History & English.
 *
 * The AI argues the opposite side, challenges the student's weakest
 * point, and asks for evidence from their own notes. A 3-minute
 * timer keeps it sharp; "Grade me" scores persuasiveness 1–10 from
 * the exchange itself. The debate history is sent each round and
 * stored nowhere server-side.
 *
 * The student's age tier is sent to /api/debate (Dec 5, Wave 1):
 * the route already adapted tone + vocabulary from it, but the
 * client never sent it, so every debate ran at the default middle
 * tier — too wordy for a K–2 student, too simple for a college one.
 */
type Turn = { role: "student" | "ai"; text: string };

export default function DebateMode({
  topic,
  subject,
  notes,
  ageTier,
}: {
  topic: string;
  subject: "History" | "English";
  notes: string;
  /** Student's age/grade tier — the debate API adapts tone + vocabulary. */
  ageTier?: AgeTierId;
}) {
  const [position, setPosition] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [reply, setReply] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(180);
  const [started, setStarted] = useState(false);
  const [grade, setGrade] = useState<{ score: number; strong: string; missing: string } | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearInterval(timerRef.current);
    };
  }, []);

  async function ask(gradeMe: boolean) {
    if (!position.trim() && turns.length === 0) {
      setError("State your position first — what are you arguing?");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/debate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          topic,
          subject,
          position: position.trim(),
          notes,
          history: turns,
          gradeMe,
          ageTier,
        }),
      });
      const data = (await res.json()) as { challenge?: string; evidenceAskedFor?: string; grade?: { score: number; strong: string; missing: string } | null; error?: string };
      if (!res.ok) throw new Error(data.error ?? "Couldn't continue the debate.");
      const text = `${data.challenge ?? ""}\n\nEvidence needed: ${data.evidenceAskedFor ?? ""}`;
      setTurns((prev) => [...prev, { role: "ai", text }]);
      if (data.grade) setGrade(data.grade);
      if (!started) {
        setStarted(true);
        timerRef.current = window.setInterval(() => {
          setSecondsLeft((s) => {
            if (s <= 1) {
              window.clearInterval(timerRef.current ?? undefined);
              return 0;
            }
            return s - 1;
          });
        }, 1000);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't continue the debate.");
    } finally {
      setLoading(false);
    }
  }

  function sendReply() {
    if (!reply.trim()) return;
    setTurns((prev) => [...prev, { role: "student", text: reply.trim() }]);
    setReply("");
    void ask(false);
  }

  return (
    <div className="card p-4 sm:p-5">
      <p className="flex items-center gap-2 text-base font-extrabold tracking-tight text-ink-900">
        <Scale className="h-5 w-5 text-brand-600" /> Debate the AI — {subject}
      </p>
      <p className="mt-1 text-sm font-medium text-ink-500">
        3 minutes. The AI takes the opposite side and attacks your weakest point. Defend your position with evidence
        from your notes — {topic}.
      </p>
      <p className="mt-2 text-sm font-bold text-ink-900">
        ⏱ {Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, "0")} left
        {secondsLeft === 0 && " — time! Hit “Grade me” for your score."}
      </p>
      <label className="mt-3 block">
        <span className="text-sm font-bold text-ink-900">Your position</span>
        <input
          type="text"
          value={position}
          onChange={(e) => setPosition(e.target.value)}
          placeholder="e.g. The New Deal did more harm than good"
          className="mt-1 w-full rounded-xl border border-ink-200 px-3 py-2 text-sm font-medium"
        />
      </label>
      {!started && (
        <button type="button" onClick={() => void ask(false)} disabled={loading} className="btn-primary mt-3">
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <MessageSquareWarning className="h-4 w-4" />}
          Start the debate
        </button>
      )}
      {error && <p className="mt-2 text-sm font-medium text-red-600">{error}</p>}
      {turns.length > 0 && (
        <div className="mt-4 space-y-3">
          {turns.map((t, i) => (
            <div
              key={i}
              className={`whitespace-pre-line rounded-xl px-4 py-3 text-sm font-medium ${
                t.role === "ai" ? "bg-amber-50 text-amber-900" : "bg-brand-50 text-brand-900"
              }`}
            >
              <span className="block text-[11px] font-bold uppercase tracking-wide opacity-70">
                {t.role === "ai" ? "Devil's advocate" : "You"}
              </span>
              {t.text}
            </div>
          ))}
        </div>
      )}
      {started && (
        <div className="mt-3 flex gap-2">
          <input
            type="text"
            value={reply}
            onChange={(e) => setReply(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") sendReply();
            }}
            placeholder="Answer with evidence from your notes…"
            className="flex-1 rounded-xl border border-ink-200 px-3 py-2 text-sm font-medium"
          />
          <button type="button" onClick={sendReply} disabled={loading} className="btn-primary">
            Send
          </button>
          <button type="button" onClick={() => void ask(true)} disabled={loading} className="btn-secondary">
            Grade me
          </button>
        </div>
      )}
      {grade && (
        <div className="mt-3 rounded-xl bg-emerald-50 px-4 py-3 text-sm">
          <p className="font-extrabold text-emerald-800">Persuasiveness: {grade.score}/10</p>
          <p className="mt-1 font-medium text-ink-700">Strong: {grade.strong}</p>
          <p className="mt-1 font-medium text-ink-700">Missing: {grade.missing}</p>
        </div>
      )}
    </div>
  );
}
