"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Heart, Loader2, Send, X } from "lucide-react";
import {
  AUTO_INVITE_DELAY_MS,
  DECIDE_CHOICES,
  HELP_US_DECIDE_DONE_KEY,
  HELP_US_DECIDE_EVENT,
  HELP_US_DECIDE_SEEN_KEY,
  MAX_DECIDE_NOTE,
  decideNoteText,
  readTimestamp,
  shouldAutoInvite,
  writeTimestamp,
} from "@/lib/helpUsDecide";
import { saveFeedbackLocal, submitFeedback } from "@/lib/feedback";
import {
  claimAutoPopup,
  notePopupClosed,
  registerPopupIntent,
} from "@/lib/popupCoordinator";

/**
 * Wave 63 (#10, scoped down by Aarav) — "Help us decide" popup.
 *
 * Not a voting system: no tallies, no leaderboard, no promise
 * that the most-picked thing gets built. It asks one question —
 * what would you like more of? — and sends the answer as a note
 * through the existing feedback queue. Copy says exactly that:
 * "Your choice helps our decision making."
 *
 * Opens from nav (Tasks → Help us decide), the account quick
 * links, and the footer, via the HELP_US_DECIDE_EVENT window
 * event. A gentle auto-invite may appear at most once per
 * 30 days (90 after answering), only when allowAuto is true —
 * the page mounts this with allowAuto=false during tests/arena,
 * so it never interrupts either.
 */
export default function HelpUsDecidePopup({
  userId,
  allowAuto,
}: {
  userId?: string | null;
  allowAuto: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<string>("");
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState<"sent" | "saved-local" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const openPopup = useCallback((userInvoked = true) => {
    // Wave 72: manual opens are exempt but record their slot;
    // the auto-invite claims below before calling this.
    if (userInvoked) claimAutoPopup("help-us-decide", { userInvoked: true });
    setDone(null);
    setError(null);
    setOpen(true);
    writeTimestamp(HELP_US_DECIDE_SEEN_KEY, Date.now());
  }, []);

  useEffect(() => {
    const onOpen = () => openPopup();
    window.addEventListener(HELP_US_DECIDE_EVENT, onOpen);
    return () => window.removeEventListener(HELP_US_DECIDE_EVENT, onOpen);
  }, [openPopup]);

  useEffect(() => {
    if (!allowAuto) return;
    // Wave 72: retry on an interval so a coordinator denial
    // (5-min spacing / signup grace) queues the invite instead
    // of dropping it; its own 30/90-day cadence is unchanged.
    // Wave 69: never stack over the guided tour or any dialog
    // (claim below suppresses on [role="dialog"]).
    let waited = 0;
    const timer = window.setInterval(() => {
      waited += 15_000;
      if (waited < AUTO_INVITE_DELAY_MS) return;
      if (
        shouldAutoInvite({
          now: Date.now(),
          lastSeenAt: readTimestamp(HELP_US_DECIDE_SEEN_KEY),
          lastAnsweredAt: readTimestamp(HELP_US_DECIDE_DONE_KEY),
          allowAuto: true,
        })
      ) {
        registerPopupIntent("help-us-decide");
        if (
          claimAutoPopup("help-us-decide", {
            suppressed: document.querySelector('[role="dialog"]') !== null,
          }).granted
        ) {
          window.clearInterval(timer);
          openPopup(false);
        }
      } else {
        window.clearInterval(timer);
      }
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [allowAuto, openPopup]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { setOpen(false); notePopupClosed("help-us-decide"); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  async function send() {
    if (!choice || sending) return;
    setSending(true);
    setError(null);
    const text = decideNoteText(choice, note);
    const result = await submitFeedback({
      rating: 5,
      text,
      topic: "Help us decide",
      userId: userId ?? null,
    });
    setSending(false);
    writeTimestamp(HELP_US_DECIDE_DONE_KEY, Date.now());
    if (result.ok) {
      setDone("sent");
    } else {
      // Honest fallback: keep it on this device and say so —
      // never pretend it reached us when it didn't.
      saveFeedbackLocal({ date: new Date().toISOString(), rating: 5, text, topic: "Help us decide" });
      setDone("saved-local");
    }
  }

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[90] flex items-end justify-center bg-ink-950/60 p-3 sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label="Help us decide what to build next"
      onClick={() => { setOpen(false); notePopupClosed("help-us-decide"); }}
    >
      <div
        className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-3xl bg-white shadow-2xl dark:bg-ink-900"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-gradient-to-r from-brand-600 via-violet-600 to-accent-500 p-5 text-white sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="flex items-center gap-2 text-xl font-extrabold tracking-tight">
                <Heart className="h-6 w-6" /> Help us decide
              </h3>
              <p className="mt-1 text-sm leading-relaxed text-white/90">
                What should StudySMART build more of? Your choice helps
                our decision making — we read every one of these.
              </p>
            </div>
            <button
              type="button"
              aria-label="Close"
              onClick={() => { setOpen(false); notePopupClosed("help-us-decide"); }}
              className="rounded-full bg-white/20 p-2 transition hover:bg-white/35"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="p-5 sm:p-6">
          {done ? (
            <div className="py-4 text-center">
              <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
                <Check className="h-7 w-7" />
              </span>
              <p className="mt-3 text-lg font-extrabold tracking-tight text-ink-900 dark:text-white">
                Thank you!
              </p>
              <p className="mx-auto mt-1 max-w-sm text-sm leading-relaxed text-ink-500">
                {done === "sent"
                  ? "Your choice is with us and helps our decision making. We can't build everything at once, but this genuinely shapes what comes next."
                  : "We couldn't reach the server just now, so your choice is saved on this device. It helps our decision making once it reaches us — try Give feedback later if it matters a lot to you."}
              </p>
              <button type="button" className="btn-primary mt-4" onClick={() => { setOpen(false); notePopupClosed("help-us-decide"); }}>
                Done
              </button>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-2">
                {DECIDE_CHOICES.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    aria-pressed={choice === c.id}
                    onClick={() => setChoice(c.id)}
                    className={`rounded-2xl border-2 p-3.5 text-left transition ${
                      choice === c.id
                        ? "border-brand-500 bg-brand-50 dark:bg-brand-950"
                        : "border-ink-100 hover:border-brand-300 dark:border-ink-700"
                    }`}
                  >
                    <span className="block text-sm font-extrabold tracking-tight text-ink-900 dark:text-white">
                      {c.label}
                    </span>
                    <span className="mt-0.5 block text-xs leading-relaxed text-ink-500">
                      {c.blurb}
                    </span>
                  </button>
                ))}
              </div>

              <label className="mt-4 block text-sm font-bold text-ink-900 dark:text-white">
                Anything specific? <span className="font-medium text-ink-400">(optional)</span>
                <textarea
                  value={note}
                  onChange={(e) => setNote(e.target.value.slice(0, MAX_DECIDE_NOTE))}
                  rows={3}
                  placeholder="e.g. A boss-rush mode in Battle Arena…"
                  className="mt-1.5 w-full rounded-2xl border border-ink-200 bg-white p-3 text-sm font-normal text-ink-900 outline-none transition focus:border-brand-400 focus:ring-2 focus:ring-brand-200 dark:border-ink-700 dark:bg-ink-800 dark:text-white"
                />
              </label>

              {error && <p className="mt-2 text-sm font-semibold text-rose-700">{error}</p>}

              <div className="mt-4 flex items-center justify-between gap-3">
                <p className="text-xs leading-relaxed text-ink-400">
                  One note to the team — not a vote count, and no
                  promise we can build it. We&apos;ll consider it.
                </p>
                <button
                  type="button"
                  className="btn-primary shrink-0 disabled:opacity-50"
                  disabled={!choice || sending}
                  onClick={() => void send()}
                >
                  {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                  Send my choice
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
