"use client";

import { useRef, useState } from "react";
import { CalendarDays, Camera, Loader2 } from "lucide-react";
import { daysUntil, type SyllabusDate } from "@/lib/syllabus";

/**
 * Syllabus Scanner (Batch 3, item 3).
 *
 * Upload a photo/screenshot of the syllabus (or paste its text) and
 * the scanner extracts quiz / test / project dates — only dates that
 * are actually written there, never guessed. Each date gets a
 * days-until countdown, and one click builds the day-by-day
 * countdown modules for it (via onPlanFromDate — the parent sets
 * that date as the guide's test date). When no date can be read, the
 * UI says so honestly instead of inventing one.
 */
export default function SyllabusScanner({
  onPlanFromDate,
}: {
  /** Called with the chosen test date (YYYY-MM-DD) when the student picks one. */
  onPlanFromDate?: (dateIso: string) => void;
}) {
  const [text, setText] = useState("");
  const [dates, setDates] = useState<SyllabusDate[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  async function scan(payload: { text?: string; image?: string }) {
    setLoading(true);
    setError(null);
    setNote(null);
    setDates(null);
    try {
      const res = await fetch("/api/syllabus-scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        dates?: Array<SyllabusDate & { daysUntil?: number }>;
        unreadable?: boolean;
        note?: string;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error ?? "Couldn't scan that syllabus.");
      setDates(data.dates ?? []);
      setNote(data.note ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't scan that syllabus.");
    } finally {
      setLoading(false);
    }
  }

  function handlePhoto(file: File | undefined) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result ?? "");
      void scan({ image: dataUrl });
    };
    reader.onerror = () => setError("Could not read that photo.");
    reader.readAsDataURL(file);
  }

  return (
    <div className="card p-4 sm:p-5">
      <p className="flex items-center gap-2 text-base font-extrabold tracking-tight text-ink-900">
        <CalendarDays className="h-5 w-5 text-brand-600" /> Syllabus Scanner
      </p>
      <p className="mt-1 text-sm font-medium text-ink-500">
        Upload a photo of your syllabus or paste its text — every quiz, test and project date comes out with a
        countdown. Dates are only ever read from your syllabus, never guessed.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={() => fileInputRef.current?.click()} className="btn-secondary text-xs">
          <Camera className="h-4 w-4" /> Upload syllabus photo
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => handlePhoto(e.target.files?.[0])}
        />
      </div>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={3}
        placeholder="Or paste your syllabus text here…"
        className="mt-3 w-full rounded-xl border border-ink-200 px-3 py-2 text-sm font-medium"
      />
      <button
        type="button"
        onClick={() => void scan({ text })}
        disabled={loading || !text.trim()}
        className="btn-primary mt-2 text-xs"
      >
        {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarDays className="h-4 w-4" />}
        Scan for dates
      </button>
      {loading && <p className="mt-2 text-sm font-medium text-ink-500">Reading your syllabus…</p>}
      {error && <p className="mt-2 text-sm font-medium text-red-600">{error}</p>}
      {note && <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-sm font-medium text-amber-800">{note}</p>}
      {dates && dates.length > 0 && (
        <ul className="mt-3 space-y-2">
          {dates.map((d) => {
            const left = daysUntil(d.date);
            return (
              <li key={d.date} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-ink-200 px-3 py-2">
                <span className="text-sm font-bold text-ink-900">
                  {d.kind === "assessment" ? "Assessment" : d.kind[0].toUpperCase() + d.kind.slice(1)} —{" "}
                  {new Date(`${d.date}T12:00:00`).toLocaleDateString(undefined, {
                    weekday: "short",
                    month: "short",
                    day: "numeric",
                    year: "numeric",
                  })}
                  <span className="ml-2 text-xs font-semibold text-ink-400">
                    {left < 0 ? `${-left} days ago` : left === 0 ? "Today!" : `in ${left} days`}
                    {d.yearAssumed ? " · year not written — next occurrence used" : ""}
                  </span>
                </span>
                {onPlanFromDate && left >= 0 && (
                  <button type="button" onClick={() => onPlanFromDate(d.date)} className="btn-primary text-xs">
                    Build countdown plan
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
