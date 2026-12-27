"use client";

/**
 * Wave 107 — error state with retry (Khan/Linear pattern): honest
 * message, one-tap retry, and a path to a human. Never a blank page.
 */
import Link from "next/link";
import { LifeBuoy, RefreshCw } from "lucide-react";

export default function ErrorPage({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="mx-auto flex min-h-[70dvh] w-full max-w-xl flex-col items-center justify-center px-4 py-16 text-center">
      <div className="flex h-16 w-16 items-center justify-center rounded-3xl bg-amber-50 text-3xl ring-1 ring-amber-100" aria-hidden>
        ⚠️
      </div>
      <h1 className="mt-6 text-3xl font-extrabold tracking-tight text-ink-900">
        Something broke on our side
      </h1>
      <p className="mt-3 max-w-md text-base font-medium text-ink-500">
        Your work is saved. Try again — most hiccups clear on the second
        attempt. If it keeps happening, tell us in the Help Center and
        we&apos;ll fix it.
      </p>
      <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
        <button
          type="button"
          onClick={reset}
          className="inline-flex min-h-12 items-center gap-2 rounded-2xl bg-brand-600 px-5 font-bold text-white transition hover:bg-brand-700"
        >
          <RefreshCw className="h-5 w-5" aria-hidden /> Try again
        </button>
        <Link
          href="/help-center"
          className="inline-flex min-h-12 items-center gap-2 rounded-2xl bg-white px-5 font-bold text-ink-700 ring-1 ring-ink-200 transition hover:ring-brand-300"
        >
          <LifeBuoy className="h-5 w-5" aria-hidden /> Help Center
        </Link>
      </div>
    </main>
  );
}
