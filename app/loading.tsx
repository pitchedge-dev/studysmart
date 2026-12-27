/**
 * Wave 107 — skeleton loading (Notion/YouTube pattern): the shape of
 * the page arrives instantly, so navigation never feels frozen.
 * Reduced-motion users get a still skeleton via the global rule.
 */
export default function Loading() {
  return (
    <main aria-busy="true" aria-label="Loading" className="mx-auto w-full max-w-5xl px-4 py-10">
      <div className="h-9 w-64 max-w-full animate-pulse rounded-2xl bg-ink-100" />
      <div className="mt-3 h-5 w-96 max-w-full animate-pulse rounded-xl bg-ink-100/70" />
      <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="rounded-3xl bg-white p-5 ring-1 ring-ink-100">
            <div className="h-11 w-11 animate-pulse rounded-2xl bg-brand-100" />
            <div className="mt-4 h-5 w-3/4 animate-pulse rounded-lg bg-ink-100" />
            <div className="mt-2 h-4 w-full animate-pulse rounded-lg bg-ink-100/70" />
            <div className="mt-2 h-4 w-2/3 animate-pulse rounded-lg bg-ink-100/70" />
          </div>
        ))}
      </div>
      <span className="sr-only">Loading StudySMART…</span>
    </main>
  );
}
