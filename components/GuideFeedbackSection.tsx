"use client";

import { useEffect, useRef, useState } from "react";
import { CheckCircle2, MessageSquareHeart, Star, X } from "lucide-react";
import { FEEDBACK_NOTICE, saveFeedbackLocal, submitFeedback } from "@/lib/feedback";
import {
  decideAutomaticPrompt,
  feedbackCapReached,
  hasSubmittedFeedback,
  localPromptStorage,
  markFeedbackSubmitted,
  markGuidePrompted,
  markPromptedToday,
  readPromptedGuideKeys,
  sessionPromptStorage,
} from "@/lib/feedbackPrompt";
import {
  EMPTY_GUIDE_VIEW_TIME,
  accumulateGuideViewTime,
  markGuideFeedbackPrompted,
  shouldPromptGuideFeedback,
  type GuideViewTimeState,
} from "@/lib/guideFeedback";
import {
  claimAutoPopup,
  notePopupClosed,
  registerPopupIntent,
} from "@/lib/popupCoordinator";

/**
 * Wave 72 — "Give feedback" at the bottom of every study guide,
 * plus the delayed auto prompt (Aarav, Dec 26 night).
 *
 * The old flow popped the feedback toast seconds after a guide
 * was generated, before the student had even looked at it. Now:
 *   - This section sits permanently at the bottom of the guide
 *     (inline Study Hub guide AND /guide/[id]) — stars + comment
 *     through the existing feedback path, genuine only, honest
 *     local fallback if the post fails.
 *   - The automatic prompt is a small bottom-corner pill that
 *     may appear only after 4 minutes of visible use of THIS
 *     guide (lib/guideFeedback.ts), once per guide, under the
 *     Wave 60 caps (2/day/account, ≥4h apart, silent after a
 *     submit this session) and a coordinator slot (5-minute
 *     spacing from any other popup, signup grace). It never
 *     covers the guide top; tapping it scrolls to this section.
 *   - `suppressed` (quiz/test/generating/Study Mode) pauses the
 *     clock and blocks the prompt.
 */

const RATING_LABELS = ["", "Not great", "Okay", "Good", "Great", "Excellent"];

export default function GuideFeedbackSection({
  guideKey,
  topic,
  userId,
  suppressed = false,
  promptAfterMs,
}: {
  /** Stable per-guide key (row id, or title+content hash). */
  guideKey: string;
  topic?: string;
  userId?: string | null;
  suppressed?: boolean;
  /** Test/preview override for the 4-minute use threshold. */
  promptAfterMs?: number;
}) {
  const [rating, setRating] = useState(0);
  const [hovered, setHovered] = useState(0);
  const [text, setText] = useState("");
  const [phase, setPhase] = useState<"idle" | "sending" | "sent" | "saved-local" | "error">("idle");
  const [error, setError] = useState("");
  const [pillOpen, setPillOpen] = useState(false);
  const sectionRef = useRef<HTMLElement | null>(null);
  const viewTimeRef = useRef<GuideViewTimeState>(EMPTY_GUIDE_VIEW_TIME);
  const suppressedRef = useRef(suppressed);
  suppressedRef.current = suppressed;
  const userIdRef = useRef(userId ?? null);
  userIdRef.current = userId ?? null;
  const pillOpenRef = useRef(false);
  pillOpenRef.current = pillOpen;

  // New guide: fresh form, fresh 4-minute clock.
  useEffect(() => {
    setRating(0);
    setText("");
    setPhase("idle");
    setPillOpen(false);
    viewTimeRef.current = EMPTY_GUIDE_VIEW_TIME;
  }, [guideKey]);

  // Visible-use ticker: 1s steps while this guide is on screen.
  // At 4 minutes, try to open the pill — caps first, then a
  // coordinator slot; a spacing denial retries on later ticks
  // (the guide keeps being used), a cap denial ends it for this
  // guide.
  useEffect(() => {
    if (!guideKey) return;
    const tick = window.setInterval(() => {
      viewTimeRef.current = accumulateGuideViewTime(viewTimeRef.current, {
        guideKey,
        deltaMs: 1000,
        visible: document.visibilityState === "visible",
        suppressed: suppressedRef.current,
      });
      if (pillOpenRef.current) return;
      const due =
        promptAfterMs !== undefined
          ? viewTimeRef.current.guideKey === guideKey &&
            !viewTimeRef.current.prompted &&
            viewTimeRef.current.visibleMs >= promptAfterMs
          : shouldPromptGuideFeedback(viewTimeRef.current);
      if (!due) return;
      if (suppressedRef.current) return;
      const session = sessionPromptStorage();
      const local = localPromptStorage();
      const decision = decideAutomaticPrompt({
        authSettled: true,
        guideKey,
        promptedGuideKeys: readPromptedGuideKeys(session),
        submittedThisSession: hasSubmittedFeedback(session, userIdRef.current),
        promptOpen: false,
        promptedToday: feedbackCapReached(local, new Date(), userIdRef.current),
      });
      if (decision !== "fire") {
        // Caps/submitted/already-prompted: done for this guide.
        viewTimeRef.current = markGuideFeedbackPrompted(viewTimeRef.current);
        return;
      }
      registerPopupIntent("feedback");
      const claim = claimAutoPopup("feedback", {
        suppressed:
          suppressedRef.current ||
          document.querySelector('[role="dialog"]') !== null,
      });
      if (!claim.granted) return; // spacing/grace/queue: retry next ticks
      viewTimeRef.current = markGuideFeedbackPrompted(viewTimeRef.current);
      markGuidePrompted(guideKey, session);
      markPromptedToday(local, new Date(), userIdRef.current);
      setPillOpen(true);
    }, 1000);
    return () => window.clearInterval(tick);
  }, [guideKey, promptAfterMs]);

  function closePill() {
    setPillOpen(false);
    notePopupClosed("feedback");
  }

  function scrollToSection() {
    closePill();
    sectionRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  async function send() {
    if (rating === 0 || phase === "sending") return;
    setPhase("sending");
    setError("");
    const result = await submitFeedback({
      rating,
      text: text.trim() || RATING_LABELS[rating],
      topic,
      userId: userId ?? null,
    });
    if (result.ok) {
      markFeedbackSubmitted(sessionPromptStorage(), userId ?? null);
      setPhase("sent");
    } else {
      // Honest fallback, same as the feedback modal: keep it on
      // this device and say so — never pretend it was sent.
      saveFeedbackLocal({
        date: new Date().toISOString(),
        rating,
        text: text.trim() || RATING_LABELS[rating],
        topic,
      });
      markFeedbackSubmitted(sessionPromptStorage(), userId ?? null);
      setPhase("saved-local");
    }
  }

  return (
    <>
      <section
        ref={sectionRef}
        id="guide-feedback"
        aria-label="Give feedback on this guide"
        className="card scroll-mt-32 p-5 sm:p-6"
      >
        <h2 className="flex items-center gap-2 text-base font-extrabold tracking-tight text-ink-900">
          <MessageSquareHeart className="h-5 w-5 text-brand-600" aria-hidden />
          Give feedback
        </h2>
        {phase === "sent" || phase === "saved-local" ? (
          <p className="mt-3 flex items-start gap-2 text-sm leading-relaxed text-ink-600">
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-500" aria-hidden />
            {phase === "sent"
              ? "Thank you — your feedback was sent. It genuinely helps decide what gets fixed and built next."
              : "Thank you — we couldn't reach the server, so your feedback is saved on this device for now."}
          </p>
        ) : (
          <>
            <p className="mt-1.5 text-sm leading-relaxed text-ink-500">
              You've used this guide — how was it? {FEEDBACK_NOTICE}
            </p>
            <div className="mt-3 flex items-center gap-1" role="radiogroup" aria-label="Rate this guide">
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={rating === n}
                  aria-label={`${n} star${n > 1 ? "s" : ""} — ${RATING_LABELS[n]}`}
                  onClick={() => setRating(n)}
                  onMouseEnter={() => setHovered(n)}
                  onMouseLeave={() => setHovered(0)}
                  className="rounded-lg p-1 transition hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400"
                >
                  <Star
                    className={`h-7 w-7 ${
                      n <= (hovered || rating)
                        ? "fill-amber-400 text-amber-400"
                        : "text-ink-300"
                    }`}
                    aria-hidden
                  />
                </button>
              ))}
              <span className="ml-2 text-sm font-bold text-ink-500">
                {RATING_LABELS[hovered || rating]}
              </span>
            </div>
            <label className="sr-only" htmlFor={`guide-feedback-text-${guideKey}`}>
              What should we improve?
            </label>
            <textarea
              id={`guide-feedback-text-${guideKey}`}
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={3}
              maxLength={2000}
              placeholder="What worked, what didn't, what's missing…"
              className="input mt-3 w-full"
            />
            {phase === "error" && (
              <p className="mt-2 text-sm font-medium text-rose-600">{error}</p>
            )}
            <button
              type="button"
              onClick={send}
              disabled={rating === 0 || phase === "sending"}
              className="btn-primary mt-3 px-5 py-2.5 disabled:opacity-50"
            >
              {phase === "sending" ? "Sending…" : "Send feedback"}
            </button>
            {rating === 0 && (
              <span className="ml-3 text-xs font-medium text-ink-400">
                Pick a star rating first
              </span>
            )}
          </>
        )}
      </section>

      {pillOpen && (
        <div
          role="dialog"
          aria-label="How is this guide?"
          className="fixed bottom-5 right-5 z-50 w-[calc(100vw-2.5rem)] max-w-xs rounded-3xl border border-ink-100 bg-white p-4 shadow-lift"
        >
          <button
            type="button"
            onClick={closePill}
            aria-label="Not now"
            className="absolute right-3 top-3 rounded-lg p-1 text-ink-400 transition hover:bg-ink-50 hover:text-ink-700"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
          <p className="flex items-center gap-2 pr-6 text-sm font-extrabold text-ink-900">
            <MessageSquareHeart className="h-5 w-5 shrink-0 text-brand-600" aria-hidden />
            How's this guide so far?
          </p>
          <p className="mt-1.5 text-sm leading-relaxed text-ink-500">
            You've been using it a few minutes — a quick rating helps us
            make the next one better.
          </p>
          <div className="mt-3 flex gap-2">
            <button type="button" onClick={scrollToSection} className="btn-primary px-4 py-2 text-sm">
              Give feedback
            </button>
            <button type="button" onClick={closePill} className="btn-secondary px-4 py-2 text-sm">
              Not now
            </button>
          </div>
        </div>
      )}
    </>
  );
}
