"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Star, X } from "lucide-react";
import {
  MAX_REVIEW_COMMENT,
  REVIEW_COMMENT_PROMPT,
  REVIEW_QUESTION,
  localReviewStorage,
  readReviewPromptState,
  submitReview,
  writeReviewPromptState,
  type ReviewMilestone,
} from "@/lib/reviews";

/**
 * Leave a Review (Wave 38 Job B) — the 1–5 gold-star popup.
 *
 * Two ways in, one form:
 *   - the automatic milestone popup (ReviewPromptHost decides when;
 *     this component never opens itself), with "Don't ask again";
 *   - the manual "Leave a Review" links in Profile Settings and the
 *     footer, any time.
 *
 * The verified role tag + "First name L." byline are attached
 * server-side from the real account — there is deliberately no
 * name/role field here to fake. The only identity choice offered
 * is whether to show the account's verified school (the server
 * only honours it with an approved membership).
 *
 * Honest outcomes: a safety-blocked comment says why and stays
 * editable for a resend; a not-yet-applied migration says reviews
 * aren't set up yet and nothing was saved; an already-reviewed
 * account is thanked, not double-counted.
 */

const RATING_LABELS = ["", "Not great", "Okay", "Good", "Great", "Excellent"];

type SubmitState =
  | { kind: "idle" }
  | { kind: "sending" }
  | { kind: "sent" }
  | { kind: "already" }
  | { kind: "failed"; message: string };

export default function LeaveReviewModal({
  open,
  onClose,
  milestone = null,
  showDontAskAgain = false,
  onDontAskAgain,
  userId = null,
}: {
  open: boolean;
  onClose: () => void;
  milestone?: ReviewMilestone | null;
  /** The automatic popup offers "Don't ask again"; the manual
   *  link does not need it. */
  showDontAskAgain?: boolean;
  onDontAskAgain?: () => void;
  userId?: string | null;
}) {
  const [rating, setRating] = useState(0);
  const [hovered, setHovered] = useState(0);
  const [comment, setComment] = useState("");
  const [showSchool, setShowSchool] = useState(false);
  const [submitState, setSubmitState] = useState<SubmitState>({ kind: "idle" });

  useEffect(() => {
    if (open) {
      setRating(0);
      setHovered(0);
      setComment("");
      setShowSchool(false);
      setSubmitState({ kind: "idle" });
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const activeRating = hovered || rating;
  const done = submitState.kind === "sent" || submitState.kind === "already";

  async function submit() {
    if (rating < 1 || submitState.kind === "sending") return;
    setSubmitState({ kind: "sending" });
    const result = await submitReview({
      rating,
      comment,
      milestone,
      showSchool,
    });
    if (result.ok) {
      // Silence the automatic popup for this account on this device
      // (the server row does the same across devices).
      const storage = localReviewStorage();
      writeReviewPromptState(storage, userId, {
        ...readReviewPromptState(storage, userId),
        reviewed: true,
      });
      setSubmitState({ kind: "sent" });
      return;
    }
    if ("alreadyReviewed" in result && result.alreadyReviewed) {
      const storage = localReviewStorage();
      writeReviewPromptState(storage, userId, {
        ...readReviewPromptState(storage, userId),
        reviewed: true,
      });
      setSubmitState({ kind: "already" });
      return;
    }
    // Blocked / not-ready / failed: the form stays open and
    // editable so the reviewer can fix and resend.
    setSubmitState({ kind: "failed", message: result.message });
  }

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center bg-ink-950/50 p-3 backdrop-blur-sm sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label="Leave a review"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-amber-200/70 bg-white/95 p-5 shadow-lift backdrop-blur dark:border-amber-500/20 dark:bg-ink-900/95"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-lg font-extrabold tracking-tight text-ink-900 dark:text-white">
            {done ? "Thank you!" : REVIEW_QUESTION}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-full p-1 text-ink-400 transition hover:bg-ink-100 hover:text-ink-700 dark:hover:bg-ink-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {done ? (
          <div className="mt-3">
            <p className="flex items-center gap-2 text-sm leading-relaxed text-ink-600 dark:text-ink-300">
              <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-500" />
              {submitState.kind === "sent"
                ? "Your review is in. It shows with your verified role tag — never your full name."
                : "You've already left a review — thank you for speaking up!"}
            </p>
            <button type="button" onClick={onClose} className="btn-primary mt-4 w-full">
              Done
            </button>
          </div>
        ) : (
          <>
            <div
              className="mt-3 flex items-center gap-1"
              role="radiogroup"
              aria-label="Star rating"
              onMouseLeave={() => setHovered(0)}
            >
              {[1, 2, 3, 4, 5].map((value) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={rating === value}
                  aria-label={`${value} star${value === 1 ? "" : "s"} — ${RATING_LABELS[value]}`}
                  onMouseEnter={() => setHovered(value)}
                  onFocus={() => setHovered(value)}
                  onBlur={() => setHovered(0)}
                  onClick={() => setRating(value)}
                  className="rounded-full p-0.5 transition-transform duration-150 hover:scale-125 active:scale-95"
                  style={{
                    transform:
                      hovered === value ? "scale(1.25)" : undefined,
                  }}
                >
                  <Star
                    className={`h-9 w-9 transition-colors duration-150 ${
                      value <= activeRating
                        ? "fill-amber-400 text-amber-400 drop-shadow-[0_0_6px_rgba(251,191,36,0.65)]"
                        : "text-ink-300 dark:text-ink-600"
                    }`}
                  />
                </button>
              ))}
              <span className="ml-2 text-sm font-bold text-amber-600 dark:text-amber-400">
                {RATING_LABELS[activeRating]}
              </span>
            </div>

            <label className="mt-4 block text-sm font-semibold text-ink-700 dark:text-ink-200">
              {REVIEW_COMMENT_PROMPT}
              <textarea
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                rows={3}
                maxLength={MAX_REVIEW_COMMENT}
                className="input mt-1.5 w-full"
                placeholder="Tell us what helped…"
              />
            </label>
            <p className="mt-1 text-xs text-ink-400">
              Shown with your first name, last initial, and verified role
              tag (like “Middle School Student” or “Classroom Teacher”) —
              never your full name or email.
            </p>

            <label className="mt-3 flex items-start gap-2 text-sm text-ink-600 dark:text-ink-300">
              <input
                type="checkbox"
                checked={showSchool}
                onChange={(e) => setShowSchool(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-amber-500"
              />
              Show my school (only if your account is verified with one)
            </label>

            {submitState.kind === "failed" && (
              <p role="alert" className="mt-3 rounded-xl bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700 dark:bg-rose-950/50 dark:text-rose-300">
                {submitState.message}
              </p>
            )}

            <button
              type="button"
              onClick={() => void submit()}
              disabled={rating < 1 || submitState.kind === "sending"}
              className="btn-primary mt-4 w-full disabled:opacity-50"
            >
              {submitState.kind === "sending" ? "Sending…" : "Send review"}
            </button>
            <div className="mt-2 flex items-center justify-between">
              <button
                type="button"
                onClick={onClose}
                className="text-sm font-semibold text-ink-400 transition hover:text-ink-600 dark:hover:text-ink-200"
              >
                Not now
              </button>
              {showDontAskAgain && (
                <button
                  type="button"
                  onClick={() => {
                    onDontAskAgain?.();
                    onClose();
                  }}
                  className="text-sm font-semibold text-ink-400 transition hover:text-ink-600 dark:hover:text-ink-200"
                >
                  Don&apos;t ask again
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
