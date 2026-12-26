"use client";

import { useState } from "react";
import { Mail } from "lucide-react";

/**
 * Wave 77 — inline newsletter signup for the founder page. Uses the
 * real Wave 60 endpoint (POST /api/newsletter/subscribe, source
 * "footer"). Honest states only: success is claimed only when the
 * server accepts; errors show the server's message.
 */
export default function FounderNewsletter() {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<
    | { kind: "idle" }
    | { kind: "sending" }
    | { kind: "done" }
    | { kind: "error"; message: string }
  >({ kind: "idle" });

  async function join() {
    if (state.kind === "sending") return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setState({ kind: "error", message: "That email doesn't look right — check it and try again." });
      return;
    }
    setState({ kind: "sending" });
    try {
      const res = await fetch("/api/newsletter/subscribe", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: email.trim(), source: "footer" }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (res.ok) {
        setState({ kind: "done" });
        setEmail("");
      } else {
        setState({ kind: "error", message: data.error ?? "Couldn't sign you up just now — try again in a bit." });
      }
    } catch {
      setState({ kind: "error", message: "Couldn't reach the server — check your connection and try again." });
    }
  }

  return (
    <section
      aria-labelledby="founder-newsletter"
      className="rounded-3xl border border-brand-100 bg-brand-50/60 p-6 shadow-sm dark:border-brand-900/50 dark:bg-brand-950/20 sm:p-8"
    >
      <h2 id="founder-newsletter" className="flex items-center gap-2 text-xl font-bold">
        <Mail className="h-5 w-5 text-brand-600" aria-hidden />
        Follow along
      </h2>
      <p className="mt-1 text-sm text-ink-500 dark:text-ink-400">
        One short email a week: how the site is doing, what shipped, and
        new features the moment they go public. No spam, unsubscribe anytime.
      </p>
      {state.kind === "done" ? (
        <p role="status" className="mt-4 text-sm font-medium text-emerald-700 dark:text-emerald-400">
          You&apos;re in — thank you! First issue lands once sending switches on.
        </p>
      ) : (
        <form
          className="mt-4 flex flex-col gap-2 sm:flex-row"
          onSubmit={(e) => {
            e.preventDefault();
            void join();
          }}
        >
          <label htmlFor="founder-newsletter-email" className="sr-only">
            Email address
          </label>
          <input
            id="founder-newsletter-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            className="min-w-0 flex-1 rounded-full border border-ink-200 bg-white px-4 py-2.5 text-base outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-200 dark:border-ink-700 dark:bg-ink-900"
          />
          <button
            type="submit"
            disabled={state.kind === "sending"}
            className="btn-primary shrink-0 px-5 py-2.5 disabled:opacity-60"
          >
            {state.kind === "sending" ? "Joining…" : "Join free"}
          </button>
        </form>
      )}
      {state.kind === "error" && (
        <p role="alert" className="mt-3 text-sm font-medium text-red-600 dark:text-red-400">
          {state.message}
        </p>
      )}
    </section>
  );
}
