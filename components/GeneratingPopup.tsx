"use client";

import { useEffect, useRef } from "react";
import { Check, Clock3, Loader2, X } from "lucide-react";
import type { GenerationProgressState } from "@/lib/generationProgress";

/**
 * "Generating" popup — shown while a study guide is being built, so the
 * 17–38 second wait is explained instead of a bare spinner. It states
 * the complex process in plain words and apologises for the wait — the
 * user asked for both, so both are front and centre, not buried.
 *
 * Honesty rules for this popup (do not weaken them):
 * - The stages advance ONLY on real milestones the frontend knows:
 *   the /api/generate request is in flight, the response arrived, the
 *   background enrich pass started.
 * - THE BAR advances ONLY on real server progress events (see
 *   lib/generationProgress.ts): an attempt started/failed/succeeded,
 *   checking, a repair starting/finishing, done. It NEVER advances on
 *   elapsed time, a timer, or an animation. A slow first attempt
 *   leaves the bar at 0% with the label naming that attempt — that
 *   is the truth, not a bug. A fast success jumps the bar to 100%
 *   in the last second. The `progress` prop carries the % and the
 *   label; this component renders exactly what it is given.
 * - The API now streams which step Guide AI is on, so the bar's
 *   label names OUR service ("Guide AI") and what it is doing —
 *   never an external provider name, never a model id, never a
 *   credential. Provider names live only in server logs and lib/ai
 *   internals (see lib/generationProgress.ts).
 * - The popup covers the core generation (loading === true). When the
 *   core guide lands the popup closes and the guide appears; the
 *   finishing sections keep arriving in the background with their own
 *   inline status in the guide view ("Adding finishing sections…").
 * - Hiding the popup never cancels the request: the guide still
 *   appears when it is done. Escape hides, it never cancels.
 * - On failure the popup closes and the existing error message shows
 *   exactly as before — it never hangs on a spinner.
 * - On a cache hit (progress.done with progress.cacheHit set, from
 *   the `done` event's cache field) the heading, apology and
 *   process text say the guide was loaded from the saved copy —
 *   the fresh-build copy ("built from scratch", "made fresh")
 *   would lie, since nothing was built (Wave 23 Job A).
 */

export type GeneratingStage = "providers" | "checking" | "finishing";

export interface GeneratingStageMeta {
  id: GeneratingStage;
  title: string;
  description: string;
}

/** The stages, in the order they are reached. Never reorder silently:
 *  the stage machine and the tests rely on this order.
 *  Wave 15.1: the checking title carries the "Guide AI is" prefix
 *  so it matches the progress-bar label ("Guide AI is checking
 *  your guide…") — the old "Checking your guide" did not. The
 *  providers title gains the live attempt counter at render time
 *  (see the stage list below): the static title cannot hold a
 *  counter, so the counter comes from progress state, never from
 *  a guess. */
export const GENERATING_STAGES: readonly GeneratingStageMeta[] = [
  {
    id: "providers",
    title: "Guide AI is building your guide",
    description:
      "Guide AI builds your guide from scratch, working through its own backup services until one answers.",
  },
  {
    id: "checking",
    title: "Guide AI is checking your guide",
    description:
      "Making sure the structure, practice questions and worked examples are solid before we show it to you.",
  },
  {
    id: "finishing",
    title: "Adding finishing sections",
    description:
      "Objectives, cheat sheet, real-world uses, FAQ and final review — added in the background.",
  },
] as const;

/** The apology, as one exported string so tests can assert it is
 *  present and reads as a real apology. */
export const GENERATING_APOLOGY =
  "Sorry this is taking a while — your guide is built from scratch just for you, and that takes real work. Thanks for bearing with us.";

/** Wave 23 Job A — the popup's copy when the guide came from the
 *  cache instead of being built fresh (progress.done with
 *  progress.cacheHit set). The fresh-build apology and process text
 *  below would lie on a hit — a cached guide was NOT built from
 *  scratch and did NOT take real work — so the cached variants say
 *  what actually happened. Which pair renders is decided by the
 *  progress state, never hardcoded. */
export const GENERATING_CACHED_APOLOGY =
  "This guide was already built, so it loaded in seconds — no need to build it again.";
export const GENERATING_CACHED_PROCESS =
  "Your saved guides are kept so an identical request loads straight away instead of being rebuilt. A new topic is still built fresh by Guide AI the moment you ask.";

/** Plain-words explanation of the whole process behind the wait. */
export const GENERATING_PROCESS =
  "Every guide is made fresh by AI the moment you ask — nothing here is premade. Guide AI builds it, working through its own backup services until one answers. Then we check the guide — its structure, practice questions and worked examples — and fix anything thin or cut off. Finally we add the objectives, cheat sheet, real-world uses, FAQ and final review.";

export type GeneratingStageStatus = "done" | "active" | "upcoming";

/**
 * Pure stage status: earlier stages are done, the current stage is
 * active, later stages are upcoming. A stage is never reported as done
 * or active before it has been reached.
 */
export function stageStatus(
  current: GeneratingStage,
  stage: GeneratingStage
): GeneratingStageStatus {
  const currentIndex = GENERATING_STAGES.findIndex((s) => s.id === current);
  const stageIndex = GENERATING_STAGES.findIndex((s) => s.id === stage);
  if (stageIndex < currentIndex) return "done";
  if (stageIndex === currentIndex) return "active";
  return "upcoming";
}

/** "12s", "1m 05s", "2m 03s" — seconds under a minute, m:ss above it. */
export function formatElapsed(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
}

/** Honest caption for the elapsed time, against the measured 17–38s
 *  a live generation takes. Never promises a finish time. */
export function elapsedCaption(elapsedMs: number): string {
  if (elapsedMs < 45_000) return "Most guides take under a minute.";
  if (elapsedMs < 60_000)
    return "Taking a little longer than usual — still working.";
  return "This one is taking a while — sorry. It's still working, and your guide will appear when it's ready.";
}

/**
 * Pure visibility rules, so the hide/reopen behaviour is testable:
 * the popup shows only while generation is running and not hidden;
 * the reopen pill shows only while generation is running and hidden.
 * Hiding never touches the request itself — `loading` is an input
 * here, never an output.
 */
export function shouldShowGeneratingPopup(args: {
  loading: boolean;
  hidden: boolean;
}): boolean {
  return args.loading && !args.hidden;
}

export function shouldShowGeneratingPill(args: {
  loading: boolean;
  hidden: boolean;
}): boolean {
  return args.loading && args.hidden;
}

export default function GeneratingPopup({
  stage,
  elapsedMs,
  topic,
  progress,
  onHide,
}: {
  /** The stage the frontend has actually reached. */
  stage: GeneratingStage;
  /** Milliseconds since generation started. */
  elapsedMs: number;
  /** The topic being generated, when the user typed one. */
  topic?: string;
  /** Real server-driven progress (see lib/generationProgress.ts):
   *  the % and the current step. The bar renders exactly this —
   *  never an elapsed-time estimate. */
  progress: GenerationProgressState;
  /** Hide the popup. Generation continues in the background. */
  onHide: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);

  // Close (hide) on Escape — never cancels the request.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onHide();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onHide]);

  // Move focus into the dialog when it opens.
  useEffect(() => {
    dialogRef.current?.focus();
  }, []);

  // Wave 23 Job A — on a cache hit the progress state says so
  // (progress.done with progress.cacheHit set, from the `done`
  // event's cache field). The heading, apology and process text
  // then say the guide was loaded from the saved copy — never
  // "Building your study guide…" / "built from scratch" / "made
  // fresh", which is what the Dec 9 re-test caught on a repeat
  // that completed in seconds. While the run is still in flight
  // the outcome is unknown, so the neutral building copy stands.
  const fromCache = progress.done && progress.cacheHit !== null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center overflow-y-auto bg-ink-900/50 p-4 backdrop-blur-sm sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label={
        fromCache ? "Loaded from your saved guide" : "Building your study guide"
      }
      onClick={onHide}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="card animate-pop my-4 w-full max-w-lg overflow-hidden outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="h-1.5 w-full bg-gradient-to-r from-brand-500 via-brand-400 to-accent-400" />
        <div className="max-h-[85dvh] overflow-y-auto p-6">
          <div className="flex items-start justify-between gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-brand-500 to-brand-700 text-white shadow-glow">
              <Loader2 className="h-5 w-5 animate-spin" />
            </span>
            <button
              type="button"
              onClick={onHide}
              aria-label="Hide progress — generation keeps running"
              className="rounded-lg p-2 text-ink-400 transition hover:bg-ink-100 hover:text-ink-700"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <h3 className="mt-4 text-xl font-extrabold tracking-tight">
            {fromCache
              ? "Loaded from your saved guide"
              : "Building your study guide…"}
          </h3>
          {topic ? (
            <p className="mt-1 truncate text-sm font-semibold text-ink-600">
              {topic}
            </p>
          ) : null}
          <p className="mt-2 text-sm leading-relaxed text-ink-600">
            {fromCache ? GENERATING_CACHED_APOLOGY : GENERATING_APOLOGY}
          </p>

          {/* Real progress bar — driven ONLY by server progress
              events (see lib/generationProgress.ts). The width is
              exactly progress.percent; nothing here is time-based.
              A slow first attempt honestly sits at 0% with the label
              naming what Guide AI is doing; a fast success jumps to
              100%. */}
          <div className="mt-5">
            <div className="flex items-baseline justify-between gap-2">
              <p className="text-sm font-bold text-ink-900">
                {progress.label}
              </p>
              <p className="shrink-0 text-sm font-extrabold text-brand-600">
                {progress.percent}%
              </p>
            </div>
            <div
              role="progressbar"
              aria-valuenow={progress.percent}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={progress.label}
              className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-ink-100"
            >
              <div
                className="h-full rounded-full bg-gradient-to-r from-brand-500 to-accent-400 transition-[width] duration-500"
                style={{ width: `${progress.percent}%` }}
              />
            </div>
            {progress.detail ? (
              <p className="mt-2 text-xs leading-relaxed text-ink-500">
                {progress.detail}
              </p>
            ) : null}
          </div>

          <p className="mt-4 text-sm leading-relaxed text-ink-500">
            {fromCache ? GENERATING_CACHED_PROCESS : GENERATING_PROCESS}
          </p>

          <ol className="mt-5 space-y-2">
            {GENERATING_STAGES.map((s) => {
              const status = stageStatus(stage, s.id);
              // Wave 15.1: while the providers stage is active, its
              // title shows the LIVE attempt counter from progress
              // state — the same "(attempt N of M)" the bar label
              // carries — so the checklist matches what Wave 14
              // claimed. Before the first attempt-start event
              // arrives (attempt 0) there is no counter to show,
              // so the plain title stands — never a guessed number.
              const title =
                s.id === "providers" &&
                status === "active" &&
                progress.attempt >= 1 &&
                progress.totalAttempts >= 1
                  ? `${s.title} (attempt ${progress.attempt} of ${progress.totalAttempts})`
                  : s.title;
              return (
                <li
                  key={s.id}
                  className={`flex items-start gap-3 rounded-2xl border p-3 ${
                    status === "active"
                      ? "border-brand-300 bg-brand-50/60"
                      : status === "done"
                        ? "border-green-200 bg-green-50/50"
                        : "border-ink-100 bg-ink-50/50"
                  }`}
                >
                  <span
                    className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${
                      status === "active"
                        ? "bg-brand-500 text-white"
                        : status === "done"
                          ? "bg-green-500 text-white"
                          : "bg-ink-200 text-ink-500"
                    }`}
                  >
                    {status === "active" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : status === "done" ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Clock3 className="h-3.5 w-3.5" />
                    )}
                  </span>
                  <span>
                    <span
                      className={`block text-sm font-bold tracking-tight ${
                        status === "upcoming" ? "text-ink-400" : "text-ink-900"
                      }`}
                    >
                      {title}
                      {status === "active" ? "…" : ""}
                    </span>
                    <span className="mt-0.5 block text-xs leading-relaxed text-ink-500">
                      {s.description}
                    </span>
                  </span>
                </li>
              );
            })}
          </ol>

          <p className="mt-4 text-center text-sm font-bold text-ink-700">
            {formatElapsed(elapsedMs)} so far · {elapsedCaption(elapsedMs)}
          </p>

          <button
            type="button"
            onClick={onHide}
            className="btn-primary mt-4 w-full justify-center"
          >
            Hide — keep building in the background
          </button>
          <p className="mt-3 text-center text-xs font-medium text-ink-400">
            Hiding this doesn&apos;t stop anything — your guide will appear
            here when it&apos;s ready.
          </p>
        </div>
      </div>
    </div>
  );
}
