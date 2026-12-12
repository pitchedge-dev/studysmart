"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import {
  AUDIENCE_FORMATS,
  MARKETING_SERIES,
  WEEKLY_CALENDAR,
  formatById,
  nextMarketingStatuses,
  weekKeyForDate,
  type MarketingQueueDraft,
  type MarketingStatus,
} from "@/lib/marketingEngine";

/**
 * /admin/marketing — founder viral marketing engine panel (Wave 46).
 *
 * Same founder passcode gate as /admin/outreach (the cookie minted
 * by /api/outreach/auth; validated server-side by
 * /api/admin/marketing on every request).
 *
 * The engine only PREPARES a ready-to-post queue: Sunday-night
 * trend scan results, the 3 original series, the 5 audience
 * formats, and the 7-day calendar queue. Nothing auto-posts —
 * there are no posting integrations. The founder approves the
 * exact wording/video here, posts by hand, then marks it posted.
 *
 * Honest states: unconfigured passcode says so; before migration
 * 0077 is applied the queue shown is the seed-structure preview,
 * labelled as such, with approve/post actions disabled and trend
 * notes empty (never invented).
 */

interface QueueRow extends MarketingQueueDraft {
  id: string;
  createdAt: string | null;
}

interface TrendScan {
  id: string;
  weekKey: string;
  findings: Record<string, unknown>;
  summary: string | null;
  createdAt: string | null;
}

type Phase =
  | { kind: "loading" }
  | { kind: "unconfigured" }
  | { kind: "locked" }
  | { kind: "error"; message: string }
  | {
      kind: "ready";
      preview: boolean;
      note: string | null;
      queue: QueueRow[];
      scans: TrendScan[];
    };

const STATUS_LABELS: Record<MarketingStatus, string> = {
  "ready-for-approval": "Ready for approval",
  approved: "Approved — post by hand",
  posted: "Posted",
  rejected: "Rejected",
};

const STATUS_ACTION_LABELS: Record<MarketingStatus, string> = {
  "ready-for-approval": "Re-queue for approval",
  approved: "Approve exact wording",
  posted: "Mark posted",
  rejected: "Reject",
};

function renderFindings(findings: Record<string, unknown>): string[] {
  const lines: string[] = [];
  for (const [key, value] of Object.entries(findings)) {
    if (Array.isArray(value)) {
      lines.push(`${key}:`);
      for (const item of value) {
        lines.push(
          `• ${typeof item === "string" ? item : JSON.stringify(item)}`
        );
      }
    } else if (value && typeof value === "object") {
      lines.push(`${key}: ${JSON.stringify(value)}`);
    } else {
      lines.push(`${key}: ${String(value)}`);
    }
  }
  return lines;
}

export default function AdminMarketingPage() {
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  const [passcode, setPasscode] = useState("");
  const [weekKey, setWeekKey] = useState(() => weekKeyForDate(new Date()));
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const load = useCallback(async (week: string) => {
    try {
      const authRes = await fetch("/api/outreach/auth");
      const auth = (await authRes.json().catch(() => ({}))) as {
        configured?: boolean;
        authed?: boolean;
      };
      if (!auth.configured) {
        setPhase({ kind: "unconfigured" });
        return;
      }
      if (!auth.authed) {
        setPhase({ kind: "locked" });
        return;
      }
      const res = await fetch(
        `/api/admin/marketing?week=${encodeURIComponent(week)}`
      );
      const data = (await res.json().catch(() => ({}))) as {
        queue?: QueueRow[];
        scans?: TrendScan[];
        preview?: boolean;
        note?: string;
        error?: string;
      };
      if (!res.ok || !Array.isArray(data.queue)) {
        setPhase({
          kind: "error",
          message: data.error ?? "Could not load the marketing queue.",
        });
        return;
      }
      setPhase({
        kind: "ready",
        preview: data.preview === true,
        note: data.note ?? null,
        queue: data.queue,
        scans: Array.isArray(data.scans) ? data.scans : [],
      });
    } catch {
      setPhase({ kind: "error", message: "Could not load the marketing queue." });
    }
  }, []);

  useEffect(() => {
    void load(weekKey);
    // Load once on mount; week changes reload via the button below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);

  async function unlock() {
    setNotice(null);
    try {
      const res = await fetch("/api/outreach/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ passcode }),
      });
      if (!res.ok) {
        setNotice("That passcode isn't right.");
        return;
      }
      setPasscode("");
      await load(weekKey);
    } catch {
      setNotice("Could not check the passcode. Try again.");
    }
  }

  async function postAction(body: Record<string, unknown>, busyKey: string) {
    setBusyId(busyKey);
    setNotice(null);
    try {
      const res = await fetch("/api/admin/marketing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setNotice(data.error ?? "That didn't save. Try again.");
        return;
      }
      await load(weekKey);
    } catch {
      setNotice("That didn't save. Try again.");
    } finally {
      setBusyId(null);
    }
  }

  async function copyText(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      setNotice("Copy didn't work in this browser — select the text instead.");
    }
  }

  const ready = phase.kind === "ready" ? phase : null;

  return (
    <main className="mx-auto max-w-4xl p-4 sm:p-6">
      <nav aria-label="Founder admin" className="flex flex-wrap gap-2 text-sm font-bold">
        <a href="/admin" className="rounded-full border border-ink-200 px-3 py-1.5 dark:border-ink-700">
          Founder admin
        </a>
        <a href="/admin/outreach" className="rounded-full border border-ink-200 px-3 py-1.5 dark:border-ink-700">
          Outreach
        </a>
        <a href="/admin/ai-lab" className="rounded-full border border-ink-200 px-3 py-1.5 dark:border-ink-700">
          AI Lab
        </a>
        <a href="/admin/reviews" className="rounded-full border border-ink-200 px-3 py-1.5 dark:border-ink-700">
          Reviews &amp; Praise
        </a>
        <span aria-current="page" className="rounded-full bg-amber-400 px-3 py-1.5 text-ink-900">
          Marketing
        </span>
      </nav>

      <h1 className="mt-5 text-2xl font-extrabold tracking-tight text-ink-900 dark:text-white">
        Marketing engine
      </h1>
      <p className="mt-1 max-w-2xl text-sm leading-relaxed text-ink-500 dark:text-ink-400">
        Zero-budget weekly queue: Sunday-night trend scan, original series,
        five audience formats, seven-day calendar. This panel only prepares
        ready-to-post rows — <strong>nothing auto-posts</strong>. You approve
        the exact wording/video, post by hand, then mark it posted.
      </p>

      {notice && (
        <p role="alert" className="mt-3 rounded-xl bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700 dark:bg-rose-950/50 dark:text-rose-300">
          {notice}
        </p>
      )}

      {phase.kind === "loading" && <p className="mt-6 text-sm">Loading…</p>}

      {phase.kind === "unconfigured" && (
        <p className="mt-6 rounded-2xl border border-dashed border-ink-300 p-5 text-sm dark:border-ink-600">
          Founder admin isn&apos;t configured yet — set OUTREACH_PASSCODE in
          the environment, then reload.
        </p>
      )}

      {phase.kind === "locked" && (
        <form
          className="mt-6 max-w-sm space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void unlock();
          }}
        >
          <label className="block text-sm font-bold" htmlFor="founder-passcode">
            Founder passcode
          </label>
          <input
            id="founder-passcode"
            type="password"
            value={passcode}
            onChange={(e) => setPasscode(e.target.value)}
            className="input w-full"
            autoComplete="current-password"
          />
          <button type="submit" className="btn-primary" disabled={!passcode}>
            Unlock
          </button>
        </form>
      )}

      {phase.kind === "error" && (
        <p className="mt-6 rounded-2xl border border-dashed border-ink-300 p-5 text-sm dark:border-ink-600">
          {phase.message}
        </p>
      )}

      {ready && (
        <>
          {ready.preview && (
            <p className="mt-4 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm font-semibold text-amber-900 dark:border-amber-400/40 dark:bg-amber-400/10 dark:text-amber-100">
              Seed-structure preview — not live data.{" "}
              {ready.note ??
                "Apply migration 0077_marketing_queue.sql to go live."}{" "}
              Approve/post actions are disabled until then.
            </p>
          )}

          <div className="mt-5 flex flex-wrap items-end gap-2">
            <label className="block text-sm font-bold">
              Week
              <input
                value={weekKey}
                onChange={(e) => setWeekKey(e.target.value.trim())}
                className="input mt-1 block w-36"
                placeholder="2026-W51"
                aria-label="Week key, for example 2026-W51"
              />
            </label>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => void load(weekKey)}
            >
              Load week
            </button>
            {!ready.preview && (
              <button
                type="button"
                className="btn-secondary disabled:opacity-50"
                disabled={busyId === "seed"}
                onClick={() =>
                  void postAction({ action: "seed-week", weekKey }, "seed")
                }
                title="Fill this week's 8 calendar slots from the seed structure (never overwrites existing rows)"
              >
                Fill this week&apos;s queue
              </button>
            )}
          </div>

          {/* Trend scanner results */}
          <section aria-label="Trend scanner results" className="mt-8">
            <h2 className="text-lg font-extrabold text-ink-900 dark:text-white">
              Trend scanner
            </h2>
            <p className="mt-1 text-sm text-ink-500 dark:text-ink-400">
              Sunday-night live research across TikTok/Reels/Shorts
              (StudyTok, EdTech, Student Founder, TeacherTok): hooks,
              pacing, audio. Findings appear here only from a real scan.
            </p>
            {ready.scans.length === 0 ? (
              <p className="mt-3 rounded-2xl border border-dashed border-ink-300 p-5 text-sm dark:border-ink-600">
                No trend scan yet. The first Sunday-night run fills this in —
                until then there is no trend data to show, and none is made up.
              </p>
            ) : (
              <ul className="mt-3 space-y-3">
                {ready.scans.map((scan) => (
                  <li
                    key={scan.id}
                    className="rounded-2xl border border-ink-200 bg-white/70 p-4 backdrop-blur dark:border-ink-700 dark:bg-white/5"
                  >
                    <p className="text-sm font-bold text-ink-900 dark:text-white">
                      {scan.weekKey}
                      {scan.createdAt
                        ? ` · ${new Date(scan.createdAt).toLocaleString()}`
                        : ""}
                    </p>
                    {scan.summary && (
                      <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-ink-700 dark:text-ink-200">
                        {scan.summary}
                      </p>
                    )}
                    <ul className="mt-2 space-y-0.5 text-sm text-ink-600 dark:text-ink-300">
                      {renderFindings(scan.findings).map((line, i) => (
                        <li key={i} className="whitespace-pre-wrap">{line}</li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Series + formats overview */}
          <section aria-label="Series and audience formats" className="mt-8">
            <h2 className="text-lg font-extrabold text-ink-900 dark:text-white">
              Series &amp; audience formats
            </h2>
            <ul className="mt-3 grid gap-3 sm:grid-cols-3">
              {MARKETING_SERIES.map((series) => (
                <li
                  key={series.id}
                  className="rounded-2xl border border-ink-200 bg-white/70 p-4 backdrop-blur dark:border-ink-700 dark:bg-white/5"
                >
                  <p className="font-extrabold text-ink-900 dark:text-white">
                    {series.name}
                  </p>
                  <p className="mt-1 text-sm leading-relaxed text-ink-500 dark:text-ink-400">
                    {series.premise}
                  </p>
                </li>
              ))}
            </ul>
            <ul className="mt-3 grid gap-3 sm:grid-cols-2">
              {AUDIENCE_FORMATS.map((format) => (
                <li
                  key={format.id}
                  className="rounded-2xl border border-ink-200 bg-white/70 p-4 backdrop-blur dark:border-ink-700 dark:bg-white/5"
                >
                  <p className="font-extrabold text-ink-900 dark:text-white">
                    Format {format.id} — {format.audience}
                  </p>
                  <p className="mt-1 text-sm text-ink-500 dark:text-ink-400">
                    {format.aspectRatio} · {format.durationLabel} ·{" "}
                    {format.platforms.join(", ")}
                  </p>
                  <p className="mt-1 text-sm text-ink-500 dark:text-ink-400">
                    {format.hashtags.join(" ")}
                  </p>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-sm text-ink-500 dark:text-ink-400">
              Calendar (EST):{" "}
              {WEEKLY_CALENDAR.map(
                (slot) =>
                  `${slot.day.slice(0, 3)} ${slot.timeLabel.replace(" EST", "")} ${slot.audienceFormats.join("&")}${slot.focus === "Arena" ? " Arena" : ""}`
              ).join(" · ")}
            </p>
          </section>

          {/* 7-day calendar queue */}
          <section aria-label="Weekly queue" className="mt-8">
            <h2 className="text-lg font-extrabold text-ink-900 dark:text-white">
              Queue — {weekKey}
              {ready.preview ? " (seed-structure preview)" : ""}
            </h2>
            {ready.queue.length === 0 ? (
              <p className="mt-3 rounded-2xl border border-dashed border-ink-300 p-5 text-sm dark:border-ink-600">
                No queue rows for this week yet. Use “Fill this week&apos;s
                queue” above, or wait for the Sunday-night engine run.
              </p>
            ) : (
              <ul className="mt-3 space-y-3">
                {ready.queue.map((row) => {
                  const format = formatById(row.audienceFormat);
                  return (
                    <li
                      key={row.id}
                      className="rounded-2xl border border-ink-200 bg-white/70 p-4 backdrop-blur dark:border-ink-700 dark:bg-white/5"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-extrabold text-ink-900 dark:text-white">
                          {row.day} · {row.scheduledTimeEst}
                        </span>
                        <span className="rounded-full border border-amber-300/70 bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-800 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-200">
                          Format {row.audienceFormat} — {format.audience} ·{" "}
                          {format.aspectRatio} · {format.durationLabel}
                        </span>
                        <span
                          className={`ml-auto rounded-full px-2 py-0.5 text-[11px] font-bold ${
                            row.status === "posted"
                              ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200"
                              : row.status === "approved"
                                ? "bg-amber-400 text-ink-900"
                                : row.status === "rejected"
                                  ? "bg-rose-100 text-rose-800 dark:bg-rose-900/50 dark:text-rose-200"
                                  : "bg-ink-100 text-ink-600 dark:bg-ink-800 dark:text-ink-300"
                          }`}
                        >
                          {STATUS_LABELS[row.status]}
                        </span>
                      </div>

                      <p className="mt-2 text-xs font-semibold uppercase tracking-wide text-ink-400">
                        {row.series}
                      </p>
                      <p className="mt-0.5 font-bold text-ink-900 dark:text-white">
                        {row.title}
                      </p>
                      <details className="mt-2">
                        <summary className="cursor-pointer text-sm font-semibold text-ink-500 dark:text-ink-400">
                          Script outline
                        </summary>
                        <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-ink-700 dark:text-ink-200">
                          {row.script}
                        </p>
                      </details>
                      <p className="mt-2 whitespace-pre-wrap text-sm text-ink-700 dark:text-ink-200">
                        {row.caption}
                      </p>
                      <p className="mt-1 text-sm text-ink-500 dark:text-ink-400">
                        {row.hashtags}
                      </p>
                      {row.trendNotes ? (
                        <p className="mt-2 whitespace-pre-wrap rounded-xl bg-ink-50 px-3 py-2 text-sm text-ink-600 dark:bg-white/5 dark:text-ink-300">
                          Trend notes: {row.trendNotes}
                        </p>
                      ) : (
                        <p className="mt-2 text-xs text-ink-400">
                          Trend notes: none yet — filled only by a real
                          Sunday trend scan.
                        </p>
                      )}
                      {row.videoUrl && (
                        <p className="mt-1 text-sm">
                          Video:{" "}
                          <a
                            href={row.videoUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="font-semibold text-brand-600 hover:underline"
                          >
                            {row.videoUrl}
                          </a>
                        </p>
                      )}

                      <div className="mt-3 flex flex-wrap gap-2">
                        <button
                          type="button"
                          className="btn-secondary btn-sm"
                          onClick={() =>
                            void copyText(
                              `${row.id}-caption`,
                              `${row.caption}\n${row.hashtags}`
                            )
                          }
                        >
                          {copiedKey === `${row.id}-caption` ? (
                            <Check className="h-4 w-4" />
                          ) : (
                            <Copy className="h-4 w-4" />
                          )}
                          Copy caption + hashtags
                        </button>
                        <button
                          type="button"
                          className="btn-secondary btn-sm"
                          onClick={() =>
                            void copyText(`${row.id}-hashtags`, row.hashtags)
                          }
                        >
                          {copiedKey === `${row.id}-hashtags` ? (
                            <Check className="h-4 w-4" />
                          ) : (
                            <Copy className="h-4 w-4" />
                          )}
                          Copy hashtags
                        </button>
                        {nextMarketingStatuses(row.status).map((to) => (
                          <button
                            key={to}
                            type="button"
                            disabled={ready.preview || busyId === row.id}
                            title={
                              ready.preview
                                ? "Disabled in seed-structure preview — apply migration 0077 first"
                                : undefined
                            }
                            onClick={() =>
                              void postAction(
                                { action: "status", id: row.id, status: to },
                                row.id
                              )
                            }
                            className="btn-secondary btn-sm disabled:opacity-50"
                          >
                            {STATUS_ACTION_LABELS[to]}
                          </button>
                        ))}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </>
      )}
    </main>
  );
}
