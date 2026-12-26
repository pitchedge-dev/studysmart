"use client";

import { useEffect, useRef, useState } from "react";
import { CheckCircle2, MessageSquareHeart, Star, X } from "lucide-react";
import FeedbackBoard from "./FeedbackBoard";
import {
  FEEDBACK_NOTICE,
  requestTriage,
  saveFeedbackLocal,
  submitFeedback,
  type FeedbackEntry,
} from "@/lib/feedback";
import { markFeedbackSubmitted, sessionPromptStorage } from "@/lib/feedbackPrompt";

export { FEEDBACK_STORAGE_KEY } from "@/lib/feedback";
export type { FeedbackEntry } from "@/lib/feedback";

/**
 * localStorage fallback ONLY: when the server post fails (table not
 * applied yet, or the network is down), the suggestion is saved on
 * this device and the UI says so — it never pretends the suggestion
 * was sent. Kept from the old localStorage-only version; the server
 * is now the real destination.
 */
export function saveFeedback(entry: FeedbackEntry) {
  saveFeedbackLocal(entry);
}

const RATING_LABELS = [
  "",
  "Not great",
  "Okay",
  "Good",
  "Great",
  "Excellent",
];

type SubmitState =
  | { kind: "idle" }
  | { kind: "sending" }
  | { kind: "sent" }
  | { kind: "failed"; message: string };

export default function FeedbackModal({
  open,
  onClose,
  topic,
  userId,
  variant = "modal",
}: {
  open: boolean;
  onClose: () => void;
  topic?: string;
  userId?: string | null;
  /** "modal" is the full-screen overlay, for a prompt the student
   *  opened on purpose (menu / command palette / Arena). "toast"
   *  is the automatic prompt: a small card pinned to the bottom
   *  right that never covers actionable buttons and dismisses on
   *  any click outside it (Wave 18 Job D — the Dec 8 re-test
   *  showed the full-screen overlay popping over buttons after
   *  every guide generation). */
  variant?: "modal" | "toast";
}) {
  const [rating, setRating] = useState(0);
  const [hovered, setHovered] = useState(0);
  const [text, setText] = useState("");
  const [submitState, setSubmitState] = useState<SubmitState>({ kind: "idle" });
  const [boardOpen, setBoardOpen] = useState(false);
  const [toastExpanded, setToastExpanded] = useState(false);
  const toastRef = useRef<HTMLDivElement | null>(null);

  // Reset the form each time the modal is opened.
  useEffect(() => {
    if (open) {
      setRating(0);
      setHovered(0);
      setText("");
      setSubmitState({ kind: "idle" });
      setBoardOpen(false);
      setToastExpanded(false);
    }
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

  // Toast variant only: any click/tap outside the card dismisses
  // it, so the automatic prompt never sits on top of what the
  // student is doing — they can carry on studying and it just goes
  // away. The full modal keeps its backdrop click instead.
  useEffect(() => {
    if (!open || variant !== "toast") return;
    const onPointerDown = (e: PointerEvent) => {
      if (
        toastRef.current &&
        !toastRef.current.contains(e.target as Node)
      ) {
        onClose();
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [open, variant, onClose]);

  if (!open) return null;

  const activeRating = hovered || rating;
  const submitted = submitState.kind === "sent";

  async function submit() {
    if (rating < 1 || submitState.kind === "sending") return;
    setSubmitState({ kind: "sending" });
    const entry: FeedbackEntry = {
      date: new Date().toISOString(),
      rating,
      text: text.trim(),
      topic: topic?.trim() ? topic.trim() : undefined,
    };
    const result = await submitFeedback({
      rating,
      text: text.trim(),
      topic: entry.topic,
      userId: userId ?? null,
    });
    if (result.ok) {
      // Triage runs in the background — never awaited, never blocking.
      // If it fails, the row stays in the queue as "awaiting triage".
      requestTriage(result.id);
      // The student has spoken: stop automatic prompts for the rest
      // of this session (the menu's "Give feedback" and the board
      // stay available for more). A dismissal never sets this — only
      // a real submit does. Per-account (Wave 33 Job E): the flag
      // is keyed by this account's id, so one account's submit
      // never silences another account in the same tab.
      markFeedbackSubmitted(sessionPromptStorage(), userId ?? null);
      setSubmitState({ kind: "sent" });
      return;
    }
    // The suggestion could not be sent (table not applied yet, or the
    // network is down). Save it on this device and SAY SO — the student
    // must never be told it was sent when it was not.
    saveFeedbackLocal(entry);
    setSubmitState({
      kind: "failed",
      message:
        "needsMigration" in result
          ? "Suggestions can't be sent yet — this one was saved on this device only. It will not reach us until feedback is switched on, so please send it again later."
          : "Your suggestion couldn't be sent — it was saved on this device only. Please try again later.",
    });
  }

  // The form itself is identical in both variants — only the shell
  // differs: a blocking full-screen overlay, or a small corner card
  // that leaves the page usable.
  const cardBody = (
    <>
      <div className="h-1.5 w-full bg-gradient-to-r from-brand-500 via-brand-400 to-accent-400" />
          <div className="p-6">
            {submitted ? (
              <div className="py-2 text-center">
                <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
                  <CheckCircle2 className="h-7 w-7" />
                </span>
                <h3 className="mt-4 text-xl font-extrabold tracking-tight">
                  Thank you!
                </h3>
                <p className="mt-1.5 text-sm leading-relaxed text-ink-400">
                  Your suggestion was sent and will be reviewed — the ideas
                  that make sense get built.
                </p>
                <button
                  type="button"
                  onClick={() => setBoardOpen(true)}
                  className="btn-ghost mt-4 w-full justify-center"
                >
                  See suggestions &amp; what&apos;s been built
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="btn-primary mt-2 w-full"
                >
                  Back to studying
                </button>
              </div>
            ) : (
              <>
                <div className="flex items-start justify-between gap-3">
                  <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-brand-500 to-brand-700 text-white shadow-glow">
                    <MessageSquareHeart className="h-5 w-5" />
                  </span>
                  <button
                    type="button"
                    onClick={onClose}
                    aria-label="Close feedback"
                    className="rounded-lg p-2 text-ink-400 transition hover:bg-ink-100 hover:text-ink-700"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>
                <h3 className="mt-4 text-xl font-extrabold tracking-tight">
                  What could we improve?
                </h3>
                <p className="mt-1 text-sm leading-relaxed text-ink-400">
                  Rate your study guide and tell us what would make it better.
                  {topic ? (
                    <>
                      {" "}
                      You&apos;re reviewing{" "}
                      <span className="font-semibold text-ink-700">{topic}</span>.
                    </>
                  ) : null}
                </p>
                <p className="mt-3 rounded-xl bg-amber-50 p-3 text-sm font-semibold leading-relaxed text-amber-800">
                  {FEEDBACK_NOTICE}
                </p>

                <div className="mt-5">
                  <p className="eyebrow">Your rating</p>
                  <div
                    className="mt-2 flex items-center gap-1.5"
                    role="radiogroup"
                    aria-label="Star rating out of 5"
                  >
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button
                        key={n}
                        type="button"
                        role="radio"
                        aria-checked={rating === n}
                        aria-label={`${n} star${n === 1 ? "" : "s"}`}
                        onClick={() => setRating(n)}
                        onMouseEnter={() => setHovered(n)}
                        onMouseLeave={() => setHovered(0)}
                        className="rounded-lg p-1 transition hover:scale-110 active:scale-95"
                      >
                        <Star
                          className={`h-8 w-8 transition ${
                            n <= activeRating
                              ? "fill-accent-400 text-accent-500"
                              : "fill-ink-100 text-ink-300"
                          }`}
                        />
                      </button>
                    ))}
                    {activeRating > 0 && (
                      <span className="ml-2 text-sm font-bold text-ink-700">
                        {RATING_LABELS[activeRating]}
                      </span>
                    )}
                  </div>
                </div>

                <div className="mt-5">
                  <label
                    htmlFor="feedback-text"
                    className="eyebrow"
                  >
                    Tell us more <span className="normal-case">(optional)</span>
                  </label>
                  <textarea
                    id="feedback-text"
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    rows={4}
                    placeholder="What worked well? What was missing or confusing?"
                    className="input mt-2 resize-y leading-relaxed"
                  />
                </div>

                {submitState.kind === "failed" ? (
                  <p className="mt-4 rounded-xl bg-red-50 p-3 text-sm leading-relaxed text-red-700">
                    {submitState.message}
                  </p>
                ) : null}

                <div className="mt-5 flex gap-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="btn-ghost flex-1 justify-center"
                  >
                    Not now
                  </button>
                  <button
                    type="button"
                    onClick={submit}
                    disabled={rating < 1 || submitState.kind === "sending"}
                    className="btn-primary flex-1"
                  >
                    {submitState.kind === "sending"
                      ? "Sending…"
                      : "Submit feedback"}
                  </button>
                </div>
                {/* No "sent" claim lives in the form: the suggestion has
                    not been sent yet, and when a send fails the red
                    message above says so. The sent claim appears only
                    in the Thank-you panel, after a real send. */}
                <button
                  type="button"
                  onClick={() => setBoardOpen(true)}
                  className="mt-2 w-full text-center text-xs font-bold text-brand-600 underline-offset-2 hover:underline"
                >
                  See suggestions &amp; what&apos;s been built
                </button>
              </>
            )}
          </div>
    </>
  );

  if (variant === "toast") {
    // Automatic prompt: a small card pinned to the bottom right,
    // no backdrop, no page blocking — the guide and its buttons
    // stay fully usable underneath, and any click outside the card
    // dismisses it (see the pointerdown effect above).
    return (
      <>
        <div
          ref={toastRef}
          role="dialog"
          aria-label="Give feedback"
          className="fixed bottom-24 right-4 z-50 md:bottom-4 w-[calc(100vw-2rem)] max-w-xs"
        >
          {toastExpanded || submitted ? (
            <div className="card max-h-[70dvh] w-full overflow-y-auto shadow-xl">
              {cardBody}
            </div>
          ) : (
            /* Wave 55: compact pill — never covers the result.
               Tap to expand the full form; X dismisses for good
               (the once-per-day cap is already stamped). */
            <div className="flex items-center gap-2 rounded-full border border-ink-100 bg-white py-2 pl-4 pr-2 shadow-xl">
              <button type="button" onClick={() => setToastExpanded(true)}
                className="flex min-w-0 flex-1 items-center gap-2 text-left">
                <MessageSquareHeart className="h-4 w-4 shrink-0 text-brand-600" aria-hidden />
                <span className="truncate text-sm font-bold text-ink-900">What could we improve?</span>
              </button>
              <button type="button" onClick={onClose} aria-label="Dismiss feedback prompt"
                className="shrink-0 rounded-full p-2 text-ink-400 transition hover:bg-ink-100 hover:text-ink-700">
                <X className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>
        <FeedbackBoard open={boardOpen} onClose={() => setBoardOpen(false)} />
      </>
    );
  }

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-end justify-center bg-ink-900/50 p-4 backdrop-blur-sm sm:items-center"
        role="dialog"
        aria-modal="true"
        aria-label="Give feedback"
        onClick={onClose}
      >
        <div
          className="card animate-pop max-h-[90dvh] w-full max-w-md overflow-y-auto"
          onClick={(e) => e.stopPropagation()}
        >
          {cardBody}
        </div>
      </div>
      <FeedbackBoard open={boardOpen} onClose={() => setBoardOpen(false)} />
    </>
  );
}
