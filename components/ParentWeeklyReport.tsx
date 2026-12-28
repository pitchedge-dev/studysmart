"use client";

/**
 * Wave 65 — Parent weekly report tab (in Parent Portal).
 * Sunday summary from the linked child's REAL activity via
 * GET /api/family/weekly-report. "Queue email draft" stores the
 * rendered email as a draft — sending is off until a sender email
 * exists, and the UI says so plainly.
 */
import { useCallback, useEffect, useState } from "react";
import { CalendarRange, MailPlus } from "lucide-react";
import { authedFetch } from "@/lib/authedFetch";
import type { ParentWeeklyReport as Report } from "@/lib/parentWeeklyReport";

type Payload = {
  ok: boolean;
  message?: string;
  report?: Report;
  queued?: boolean;
  queueNote?: string;
};

export default function ParentWeeklyReport({
  childId,
  childName,
}: {
  childId: string;
  childName: string;
}) {
  const [data, setData] = useState<Payload | null>(null);
  const [queueNote, setQueueNote] = useState<string | null>(null);
  const [queueing, setQueueing] = useState(false);

  const load = useCallback(async () => {
    setData(null);
    setQueueNote(null);
    try {
      const res = await authedFetch(
        `/api/family/weekly-report?childId=${encodeURIComponent(childId)}`
      );
      const json = (await res.json().catch(() => null)) as Payload | null;
      setData(
        json ?? { ok: false, message: "Could not load the weekly report." }
      );
    } catch {
      setData({ ok: false, message: "Could not reach the server — reload to retry." });
    }
  }, [childId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function queueDraft() {
    setQueueing(true);
    try {
      const res = await authedFetch("/api/family/weekly-report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ childId }),
      });
      const json = (await res.json().catch(() => null)) as Payload | null;
      setQueueNote(
        json?.queueNote ??
          json?.message ??
          "Could not queue the draft — try again in a moment."
      );
    } catch {
      setQueueNote("Could not reach the server — try again in a moment.");
    } finally {
      setQueueing(false);
    }
  }

  if (!data)
    return (
      <p className="card p-6 text-center font-semibold text-ink-500">
        Building {childName}&apos;s weekly report…
      </p>
    );
  if (!data.ok || !data.report)
    return (
      <div className="card p-6 text-center">
        <p className="font-bold">Weekly report unavailable</p>
        <p className="mt-1 text-ink-500">{data.message}</p>
      </div>
    );

  const r = data.report;
  const stats: Array<[string, string]> = [
    ["Active days", `${r.activeDays}/7`],
    ["Streak", `${r.streak} day${r.streak === 1 ? "" : "s"}`],
    ["Questions", String(r.questionsAnswered)],
    ["Accuracy", r.accuracyPercent === null ? "—" : `${r.accuracyPercent}%`],
    ["Guides made", String(r.guidesMade)],
    ["Arena games", String(r.arenaGames)],
    ["Arena wins", String(r.arenaWins)],
    ["coins earned", String(r.xp)],
  ];

  return (
    <section className="card p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-extrabold tracking-tight">
            <CalendarRange className="h-6 w-6 text-brand-600" />
            {r.childName}&apos;s week
          </h2>
          <p className="mt-1 text-sm text-ink-500">
            {r.weekLabel} · Sunday summary, built only from recorded
            activity — the same progress {r.childName} sees in My Progress.
          </p>
        </div>
        <button
          type="button"
          className="btn-secondary"
          onClick={queueDraft}
          disabled={queueing}
        >
          <MailPlus className="h-4 w-4" />
          {queueing ? "Queueing…" : "Queue email draft"}
        </button>
      </div>

      {queueNote && (
        <p
          role="status"
          className="mt-3 rounded-2xl border border-brand-200 bg-brand-50 p-3 text-sm font-semibold text-brand-900"
        >
          {queueNote}
        </p>
      )}

      {r.quietWeek ? (
        <p className="mt-4 rounded-2xl bg-ink-50 p-4 text-ink-600">
          No study activity was recorded for {r.childName} this week. A
          short session counts — even one guide keeps the streak alive.
        </p>
      ) : (
        <>
          <dl className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {stats.map(([label, value]) => (
              <div key={label} className="rounded-2xl bg-brand-50 p-3 text-center">
                <dd className="text-xl font-extrabold text-ink-900">{value}</dd>
                <dt className="text-[11px] font-extrabold uppercase tracking-wide text-brand-700">
                  {label}
                </dt>
              </div>
            ))}
          </dl>

          {r.topicsStudied.length > 0 && (
            <div className="mt-5">
              <h3 className="font-extrabold">Studied this week</h3>
              <ul className="mt-1 list-disc space-y-0.5 pl-5 text-ink-600">
                {r.topicsStudied.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            </div>
          )}

          {r.masteryBySubject.length > 0 && (
            <div className="mt-5">
              <h3 className="font-extrabold">Mastery by subject</h3>
              <div className="mt-2 space-y-3">
                {r.masteryBySubject.map((m) => (
                  <div key={m.subject}>
                    <div className="flex justify-between text-sm">
                      <span className="font-bold">{m.subject}</span>
                      <span className="text-ink-500">
                        {m.mastered}/{m.total} concepts mastered
                      </span>
                    </div>
                    <div className="mt-1 h-2.5 rounded-full bg-brand-100">
                      <div
                        className="h-2.5 rounded-full bg-brand-600"
                        style={{ width: `${Math.round(m.progress * 100)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {r.weakTopics.length > 0 && (
            <div className="mt-5">
              <h3 className="font-extrabold">Worth another look</h3>
              <ul className="mt-1 list-disc space-y-0.5 pl-5 text-ink-600">
                {r.weakTopics.map((w) => (
                  <li key={`${w.subject}-${w.concept}`}>
                    {w.concept}{" "}
                    <span className="text-ink-400">({w.subject})</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}

      <p className="mt-5 border-t border-ink-100 pt-3 text-xs text-ink-400">
        Transparency: {r.childName} can see this same progress in their own
        My Progress page — there is no hidden tracking. Email sending is
        off until StudySMART&apos;s sender address is set up; drafts queue
        safely in the meantime.
      </p>
    </section>
  );
}
