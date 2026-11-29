"use client";

import { useEffect, useRef, useState } from "react";
import { Bot, Eraser, Lightbulb, Loader2, RotateCcw, Send } from "lucide-react";
import Sketchpad from "./Sketchpad";
import { HOMEWORK_CHAT_KEY, HOMEWORK_SKETCH_KEY } from "@/lib/homeworkTutor";
import { clientRetryDelayMs } from "@/lib/chatFallback";

type Message = { role: "user" | "assistant"; content: string };

const MAX_STORED_MESSAGES = 50;

/** Load the saved conversation, or [] when there is none / it is corrupt. */
function loadMessages(): Message[] {
  try {
    const raw = window.localStorage.getItem(HOMEWORK_CHAT_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (m): m is Message =>
        typeof m === "object" &&
        m !== null &&
        (m as Record<string, unknown>).role !== undefined &&
        ((m as Record<string, unknown>).role === "user" ||
          (m as Record<string, unknown>).role === "assistant") &&
        typeof (m as Record<string, unknown>).content === "string"
    );
  } catch {
    return [];
  }
}

/**
 * Homework Help — a hint-first AI helper next to an online sketchpad,
 * so the student can do everything in one place.
 *
 * The AI NEVER just gives the answer: every request goes to /api/chat
 * with homeworkMode: true (see lib/homeworkTutor.ts), which asks what
 * the student tried, explains the underlying principle first, then
 * gives one small hint at a time. There is no way to turn that off
 * from this screen.
 */
export default function HomeworkHelp({
  studyGuide,
}: {
  /** The student's current guide text, when one exists — the helper
   *  uses it as context. Homework works without it too. */
  studyGuide?: string;
}) {
  const [messages, setMessages] = useState<Message[]>(() => loadMessages());
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  /** True while the one automatic retry (see sendMessage) is running. */
  const [retrying, setRetrying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Bumping this remounts the sketchpad blank for a new problem. */
  const [sketchResetKey, setSketchResetKey] = useState(0);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        HOMEWORK_CHAT_KEY,
        JSON.stringify(messages.slice(-MAX_STORED_MESSAGES))
      );
    } catch {
      // Storage unavailable — the conversation just won't persist.
    }
  }, [messages]);

  /** One POST to /api/chat. Throws with the route's honest error
   *  message when the tutor could not respond. The route's
   *  `retryable` / `retryAfterMs` ride on the thrown error so the
   *  caller can decide whether an auto-retry could help (see
   *  clientRetryDelayMs in lib/chatFallback.ts). */
  async function postChat(msgs: Message[]): Promise<string> {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: msgs,
        studyGuide,
        homeworkMode: true,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      const err = new Error(
        (typeof data?.error === "string" && data.error) ||
          "The helper could not respond."
      ) as Error & { retryable?: boolean; retryAfterMs?: number };
      if (typeof data?.retryable === "boolean") err.retryable = data.retryable;
      if (typeof data?.retryAfterMs === "number")
        err.retryAfterMs = data.retryAfterMs;
      throw err;
    }
    return data.reply as string;
  }

  async function sendMessage(text: string) {
    setError(null);
    const next: Message[] = [...messages, { role: "user", content: text }];
    setMessages(next);
    setLoading(true);
    // One honest retry — but only when the server says a quick
    // retry could help. Retrying 2s after a failure is useless
    // when the route already burned its whole budget on timeouts
    // (nothing will have changed) or when Pollinations asked for
    // 45s (its 1-reply-per-45s window); both used to waste another
    // full chain before the student saw the error. When the
    // failures were fast (rate limits / overloads), a quick retry
    // can catch the flap clearing. Exactly one retry, then the
    // same honest error as before — never a fake reply, never an
    // endless loop.
    let reply: string | null = null;
    let lastError: unknown = null;
    for (let attempt = 0; attempt < 2 && reply === null; attempt++) {
      if (attempt > 0) {
        const delayMs = clientRetryDelayMs(
          lastError instanceof Error
            ? (lastError as Error & {
                retryable?: boolean;
                retryAfterMs?: number;
              })
            : {}
        );
        if (delayMs === null) break;
        setRetrying(true);
        await new Promise((r) => setTimeout(r, delayMs));
      }
      try {
        reply = await postChat(next);
      } catch (e) {
        lastError = e;
      }
    }
    setRetrying(false);
    if (reply !== null) {
      setMessages([...next, { role: "assistant", content: reply }]);
    } else {
      setError(lastError instanceof Error ? lastError.message : "Something went wrong.");
    }
    setLoading(false);
    setTimeout(
      () => bottomRef.current?.scrollIntoView({ behavior: "smooth" }),
      50
    );
  }

  async function send() {
    const text = input.trim();
    if (!text || loading) return;
    setInput("");
    await sendMessage(text);
  }

  /** Start a fresh problem: clears the chat and the sketchpad. */
  function newProblem() {
    setMessages([]);
    setError(null);
    try {
      window.localStorage.removeItem(HOMEWORK_CHAT_KEY);
      window.localStorage.removeItem(HOMEWORK_SKETCH_KEY);
    } catch {
      // Storage unavailable — the in-memory state is already cleared.
    }
    setSketchResetKey((k) => k + 1);
  }

  return (
    <div className="animate-fade-up">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold tracking-tight sm:text-2xl">
            Homework Help
          </h2>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-ink-500">
            Paste your homework question, work it out on the sketchpad, and
            the helper will guide you to the answer — explaining the idea
            behind it, one hint at a time.
          </p>
        </div>
        <button
          type="button"
          onClick={newProblem}
          className="btn-secondary"
        >
          <RotateCcw className="h-4 w-4" /> New problem
        </button>
      </div>

      <div className="mt-4 flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50/70 p-4 text-sm leading-relaxed text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-100">
        <Lightbulb className="mt-0.5 h-5 w-5 shrink-0 text-amber-500" />
        <p>
          <span className="font-bold">I won&apos;t just give you the answer.</span>{" "}
          I&apos;ll ask what you&apos;ve tried, explain the principle the
          problem turns on, and give you one hint at a time — so you
          understand it and can do the next one yourself.
        </p>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        {/* Chat — hint-first helper */}
        <div className="card flex min-h-[480px] flex-col overflow-hidden">
          <div className="flex items-center gap-3 border-b border-ink-100 bg-gradient-to-r from-brand-50 to-white px-4 py-3 dark:border-ink-700 dark:from-ink-800 dark:to-ink-800">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-brand-500 to-brand-700 text-white shadow-glow">
              <Bot className="h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1">
              <h3 className="text-base font-semibold">Homework Helper</h3>
              <p className="truncate text-xs font-medium text-ink-400">
                Hints and explanations — not just answers
              </p>
            </div>
          </div>

          <div className="flex-1 space-y-3 overflow-y-auto px-4 py-4">
            {messages.length === 0 && (
              <div className="rounded-xl bg-brand-50/70 p-4 text-sm leading-relaxed text-ink-600 ring-1 ring-inset ring-brand-100 dark:bg-brand-950/50 dark:text-ink-200">
                Paste your homework question below — and tell me what
                you&apos;ve tried so far, even if it&apos;s just your first
                idea. I&apos;ll start from the principle behind it, then
                give you one hint at a time while you work it out on the
                sketchpad.
              </div>
            )}
            {messages.map((m, i) => (
              <div
                key={i}
                className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm leading-relaxed whitespace-pre-wrap ${
                  m.role === "user"
                    ? "ml-auto bg-gradient-to-b from-brand-500 to-brand-600 text-white shadow-glow"
                    : "bg-ink-100 text-ink-800 dark:bg-ink-700 dark:text-ink-100"
                }`}
              >
                {m.content}
              </div>
            ))}
            {loading && (
              <div className="flex items-center gap-2 text-sm font-medium text-ink-400">
                <Loader2 className="h-4 w-4 animate-spin" />{" "}
                {retrying ? "No answer yet — trying again…" : "Thinking…"}
              </div>
            )}
            {error && (
              <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
                {error}
              </div>
            )}
            <div ref={bottomRef} />
          </div>

          <div className="border-t border-ink-100 bg-white p-3 dark:border-ink-700 dark:bg-ink-800">
            <div className="flex gap-2">
              <textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void send();
                  }
                }}
                rows={3}
                placeholder="Paste your homework question here… (Enter to send, Shift+Enter for a new line)"
                className="input min-w-0 flex-1 resize-none"
              />
              <button
                type="button"
                onClick={send}
                disabled={loading || !input.trim()}
                aria-label="Send to the homework helper"
                className="btn-primary self-end px-4 py-3"
              >
                <Send className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Sketchpad — work the problem out right here */}
        <div>
          <Sketchpad storageKey={HOMEWORK_SKETCH_KEY} resetKey={sketchResetKey} />
          <p className="mt-2 flex items-start gap-2 text-xs leading-relaxed text-ink-400">
            <Eraser className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            Your sketch is saved in this browser, so it&apos;s still here if
            you leave and come back. &ldquo;New problem&rdquo; clears it.
          </p>
        </div>
      </div>
    </div>
  );
}
