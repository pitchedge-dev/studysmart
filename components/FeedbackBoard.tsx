"use client";

import { useEffect, useState } from "react";
import { Lightbulb, Star, X } from "lucide-react";
import {
  boardStateFromFetch,
  listFeedback,
  publicStatusLabel,
  triageVerdictLabel,
  type FeedbackBoardState,
  type FeedbackRow,
} from "@/lib/feedback";
import { exactTimeTitle, relativeTime } from "@/lib/relativeTime";

/**
 * The public Suggestions board: what students asked for, what the
 * triage AI thought of it, and what happened to it. Driven ONLY by
 * real rows from GET /api/feedback — never mock suggestions, never
 * invented statuses. Empty states are honest: no rows yet means "be
 * the first", and a missing table means "not ready yet".
 *
 * Status meanings (Muse sets these by SQL — see
 * docs/feedback-owner-guide.md; the AI never changes a status):
 *   Under review — Muse has not decided yet.
 *   Planned — Muse approved it; it will be built.
 *   Done — it was built.
 *   Considered — not planned — Muse looked at it and decided against it.
 */

const STATUS_STYLES: Record<string, string> = {
  pending: "bg-amber-100 text-amber-800",
  approved: "bg-sky-100 text-sky-800",
  implemented: "bg-emerald-100 text-emerald-700",
  declined: "bg-ink-100 text-ink-500",
};

function Stars({ rating }: { rating: number }) {
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={`${rating} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star
          key={n}
          className={`h-3.5 w-3.5 ${
            n <= rating ? "fill-accent-400 text-accent-500" : "fill-ink-100 text-ink-300"
          }`}
        />
      ))}
    </span>
  );
}

function SuggestionCard({ row }: { row: FeedbackRow }) {
  const hasText = row.text.trim().length > 0;
  return (
    <li className="rounded-2xl border border-ink-100 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span
          className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${STATUS_STYLES[row.status] ?? STATUS_STYLES.pending}`}
        >
          {publicStatusLabel(row.status)}
        </span>
        {row.triage_verdict ? (
          <span className="rounded-full bg-ink-100 px-2.5 py-0.5 text-xs font-bold text-ink-600">
            AI: {triageVerdictLabel(row.triage_verdict)}
          </span>
        ) : (
          <span className="rounded-full bg-ink-100 px-2.5 py-0.5 text-xs font-bold text-ink-500">
            Awaiting triage
          </span>
        )}
        <span className="ml-auto">
          <Stars rating={row.rating} />
        </span>
      </div>
      {hasText ? (
        <p className="mt-2.5 text-sm leading-relaxed text-ink-700">
          &ldquo;{row.text}&rdquo;
        </p>
      ) : (
        <p className="mt-2.5 text-sm italic text-ink-400">
          Rated the guide — no suggestion written.
        </p>
      )}
      {row.topic ? (
        <p className="mt-2 text-xs font-semibold text-ink-400">
          About: {row.topic}
        </p>
      ) : null}
      {row.triage_reasoning ? (
        <p className="mt-2 text-xs leading-relaxed text-ink-500">
          <span className="font-bold text-ink-600">Why the AI thinks so: </span>
          {row.triage_reasoning}
        </p>
      ) : null}
      {row.triage_implementation ? (
        <p className="mt-1.5 text-xs leading-relaxed text-ink-500">
          <span className="font-bold text-ink-600">Suggested next step: </span>
          {row.triage_implementation}
        </p>
      ) : null}
      <p className="mt-2 text-xs text-ink-500 dark:text-ink-300">
        <time dateTime={row.created_at} title={exactTimeTitle(row.created_at)}>
          {relativeTime(row.created_at)}
        </time>
      </p>
    </li>
  );
}

export default function FeedbackBoard({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [state, setState] = useState<FeedbackBoardState>({ kind: "loading" });

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setState({ kind: "loading" });
    void listFeedback().then((result) => {
      if (cancelled) return;
      if (!result.ok && "needsMigration" in result) {
        setState(boardStateFromFetch({ loading: false, needsMigration: true }));
      } else if (!result.ok) {
        setState(boardStateFromFetch({ loading: false, error: result.message }));
      } else {
        setState(boardStateFromFetch({ loading: false, rows: result.rows }));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [open ]);

  // Close on Escape.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-ink-900/50 p-4 backdrop-blur-sm sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label="Suggestions and what's been built"
      onClick={onClose}
    >
      <div
        className="card animate-pop max-h-[90dvh] w-full max-w-lg overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="h-1.5 w-full bg-gradient-to-r from-brand-500 via-brand-400 to-accent-400" />
        <div className="p-6">
          <div className="flex items-start justify-between gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-brand-500 to-brand-700 text-white shadow-glow">
              <Lightbulb className="h-5 w-5" />
            </span>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close suggestions"
              className="rounded-lg p-2 text-ink-400 transition hover:bg-ink-100 hover:text-ink-700"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
          <h3 className="mt-4 text-xl font-extrabold tracking-tight">
            Suggestions &amp; what&apos;s been built
          </h3>
          <p className="mt-1 text-sm leading-relaxed text-ink-400">
            What students asked for, what the triage AI thought, and what
            happened to it. Nothing here is made up — every item is a real
            suggestion someone sent.
          </p>

          <div className="mt-5">
            {state.kind === "loading" ? (
              <p className="py-8 text-center text-sm text-ink-400">
                Loading suggestions…
              </p>
            ) : state.kind === "not_ready" ? (
              <p className="rounded-2xl bg-amber-50 p-4 text-center text-sm leading-relaxed text-amber-800">
                Suggestions aren&apos;t ready yet — check back soon.
              </p>
            ) : state.kind === "error" ? (
              <p className="rounded-2xl bg-red-50 p-4 text-center text-sm leading-relaxed text-red-700">
                {state.message}
              </p>
            ) : state.kind === "empty" ? (
              <p className="rounded-2xl bg-ink-50 p-4 text-center text-sm leading-relaxed text-ink-500">
                No suggestions yet — be the first to share one.
              </p>
            ) : (
              <ul className="space-y-3">
                {state.rows.map((row) => (
                  <SuggestionCard key={row.id} row={row} />
                ))}
              </ul>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            className="btn-primary mt-5 w-full"
          >
            Back to studying
          </button>
        </div>
      </div>
    </div>
  );
}
