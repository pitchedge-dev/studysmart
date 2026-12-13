"use client";

import { useState } from "react";
import { Send, Star } from "lucide-react";
import { MAX_FEEDBACK_TEXT, requestTriage, submitFeedback } from "@/lib/feedback";

/**
 * "Send a Note to Aarav" — wired to the real feedback storage
 * (POST /api/feedback, `feedback` table). The storage requires a
 * 1–5 rating, so the box asks for one honestly instead of inventing
 * a default. Success is only claimed when the server returns a row
 * id; failures say so plainly and keep the note in the box.
 */
export default function FounderNoteBox() {
  const [rating, setRating] = useState(0);
  const [text, setText] = useState("");
  const [state, setState] = useState<
    | { kind: "idle" }
    | { kind: "sending" }
    | { kind: "sent" }
    | { kind: "error"; message: string }
  >({ kind: "idle" });

  async function send() {
    if (state.kind === "sending") return;
    if (!rating) {
      setState({ kind: "error", message: "Pick a star rating first." });
      return;
    }
    if (!text.trim()) {
      setState({ kind: "error", message: "Write your note first." });
      return;
    }
    setState({ kind: "sending" });
    const result = await submitFeedback({
      rating,
      text: text.trim(),
      topic: "Note to Aarav (founder page)",
    });
    if (result.ok) {
      requestTriage(result.id);
      setText("");
      setRating(0);
      setState({ kind: "sent" });
    } else if ("needsMigration" in result) {
      setState({
        kind: "error",
        message:
          "Notes aren't being received yet — please try again later. Your note is still in the box.",
      });
    } else {
      setState({ kind: "error", message: result.message });
    }
  }

  return (
    <section
      aria-labelledby="send-a-note"
      className="rounded-3xl border border-amber-200/70 bg-amber-50/60 p-6 shadow-sm dark:border-amber-900/50 dark:bg-amber-950/20 sm:p-8"
    >
      <h2 id="send-a-note" className="text-xl font-bold">
        Send a Note to Aarav
      </h2>
      <p className="mt-1 text-sm text-ink-500 dark:text-ink-400">
        Questions, ideas, or something that would make StudySMART better for
        you — it lands in the same feedback queue Aarav reviews.
      </p>

      <div className="mt-4 flex items-center gap-1" role="radiogroup" aria-label="Star rating">
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={rating === n}
            aria-label={`${n} star${n === 1 ? "" : "s"}`}
            onClick={() => setRating(n)}
            className="rounded-full p-1 transition hover:scale-110"
          >
            <Star
              className={`h-6 w-6 ${
                n <= rating
                  ? "fill-amber-400 text-amber-400"
                  : "text-ink-300 dark:text-ink-600"
              }`}
            />
          </button>
        ))}
      </div>

      <label htmlFor="founder-note" className="sr-only">
        Your note to Aarav
      </label>
      <textarea
        id="founder-note"
        value={text}
        onChange={(e) => setText(e.target.value)}
        maxLength={MAX_FEEDBACK_TEXT}
        rows={4}
        placeholder="Hi Aarav — …"
        className="mt-3 w-full rounded-2xl border border-ink-200 bg-white p-4 text-base outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-200 dark:border-ink-700 dark:bg-ink-900 dark:focus:ring-indigo-900"
      />

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={send}
          disabled={state.kind === "sending"}
          className="btn-primary inline-flex items-center gap-2 px-5 py-2.5 disabled:opacity-60"
        >
          <Send className="h-4 w-4" />
          {state.kind === "sending" ? "Sending…" : "Send note"}
        </button>
        {state.kind === "sent" && (
          <p role="status" className="text-sm font-medium text-emerald-700 dark:text-emerald-400">
            Sent — thank you! Aarav reviews these himself.
          </p>
        )}
        {state.kind === "error" && (
          <p role="alert" className="text-sm font-medium text-red-600 dark:text-red-400">
            {state.message}
          </p>
        )}
      </div>
    </section>
  );
}
