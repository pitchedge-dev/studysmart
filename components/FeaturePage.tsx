import Link from "next/link";

/** Shared static, fast SEO feature-page shell (Wave 49). */
export default function FeaturePage({ h1, intro, bullets }: {
  h1: string; intro: string; bullets: string[];
}) {
  return (
    <main className="mx-auto max-w-3xl px-4 py-14 sm:px-6">
      <p className="text-sm font-semibold uppercase tracking-wide text-indigo-600">StudySMART</p>
      <h1 className="mt-2 text-4xl font-extrabold">{h1}</h1>
      <p className="mt-4 text-lg text-ink-600 dark:text-ink-300">{intro}</p>
      <ul className="mt-8 space-y-3">
        {bullets.map((b) => (
          <li key={b} className="rounded-xl border border-ink-100 p-4 dark:border-ink-800">{b}</li>
        ))}
      </ul>
      <Link href="/" className="mt-10 inline-block rounded-full bg-indigo-600 px-6 py-3 font-semibold text-white">
        Try StudySMART free
      </Link>
      <nav className="mt-12 flex flex-wrap gap-4 text-sm underline">
        <Link href="/features/study-guides">Study Guides</Link>
        <Link href="/features/battle-arena">Battle Arena</Link>
        <Link href="/features/music-studio">Music Studio</Link>
        <Link href="/features/graphing-calculator">Graphing Calculator</Link>
        <Link href="/features/live-tutor">Live Tutor</Link>
        <Link href="/features/memorize">Memorize</Link>
        <Link href="/features/homework-help">Homework Help</Link>
        <Link href="/schools">For Schools</Link>
        <Link href="/browse">Browse Guides</Link>
        <Link href="/about">Our Story</Link>
      </nav>
    </main>
  );
}
