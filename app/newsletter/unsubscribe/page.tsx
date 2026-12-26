"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { CheckCircle2, MailX } from "lucide-react";

/** /newsletter/unsubscribe?token=… — confirm page for the email
 *  footer link. One tap, honest result, no dark patterns. */
function UnsubscribeInner() {
  const params = useSearchParams();
  const token = params.get("token") ?? "";
  const [state, setState] = useState<"idle" | "working" | "done" | "error">("idle");
  const [message, setMessage] = useState("");

  async function confirm() {
    setState("working");
    try {
      const res = await fetch("/api/newsletter/unsubscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error ?? "Could not unsubscribe.");
      setState("done");
    } catch (e) {
      setState("error");
      setMessage(e instanceof Error ? e.message : "Could not unsubscribe.");
    }
  }

  return (
    <main className="mx-auto flex min-h-[70vh] max-w-lg flex-col items-center justify-center px-4 text-center">
      <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-50 text-brand-600 ring-1 ring-inset ring-brand-100">
        {state === "done" ? <CheckCircle2 className="h-7 w-7" /> : <MailX className="h-7 w-7" />}
      </span>
      <h1 className="mt-5 text-3xl font-extrabold tracking-tight text-ink-900">
        {state === "done" ? "You're unsubscribed" : "Unsubscribe from the newsletter?"}
      </h1>
      <p className="mt-3 text-sm leading-relaxed text-ink-500">
        {state === "done"
          ? "No more weekly updates, milestone specials, or new-feature emails. You can rejoin any time from the popup on the home page."
          : "You'll stop getting the weekly update, milestone specials, and new-feature announcements. Your StudySMART account is untouched."}
      </p>
      {state === "error" && (
        <p className="mt-4 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">
          {message}
        </p>
      )}
      {state !== "done" && (
        <button
          type="button"
          onClick={confirm}
          disabled={state === "working" || !token}
          className="btn-primary mt-6 px-6 py-3"
        >
          {state === "working" ? "Unsubscribing…" : "Yes, unsubscribe me"}
        </button>
      )}
      <a href="/" className="mt-5 text-sm font-bold text-brand-600 hover:underline">
        Back to StudySMART
      </a>
    </main>
  );
}

export default function UnsubscribePage() {
  return (
    <Suspense fallback={null}>
      <UnsubscribeInner />
    </Suspense>
  );
}
