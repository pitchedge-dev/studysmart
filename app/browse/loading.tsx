/** Wave 78 — skeleton while the Browse feed loads (no blank flash). */
export default function BrowseLoading() {
  return (
    <main className="mx-auto max-w-6xl px-4 py-12 sm:px-6 sm:py-16" aria-busy="true">
      <div className="mx-auto h-10 w-72 animate-pulse rounded-full bg-ink-100 dark:bg-ink-800" />
      <div className="mx-auto mt-6 h-12 max-w-xl animate-pulse rounded-full bg-ink-100 dark:bg-ink-800" />
      <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="overflow-hidden rounded-3xl border border-ink-100 bg-white dark:border-ink-800 dark:bg-ink-900">
            <div className="aspect-[16/9] animate-pulse bg-ink-100 dark:bg-ink-800" />
            <div className="space-y-2 p-4">
              <div className="h-4 w-3/4 animate-pulse rounded bg-ink-100 dark:bg-ink-800" />
              <div className="h-3 w-1/2 animate-pulse rounded bg-ink-100 dark:bg-ink-800" />
              <div className="h-8 w-24 animate-pulse rounded-full bg-ink-100 dark:bg-ink-800" />
            </div>
          </div>
        ))}
      </div>
    </main>
  );
}
