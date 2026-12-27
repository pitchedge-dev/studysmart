"use client";
import { useMemo, useState } from "react";
import { Search, ArrowRight, ChevronRight } from "lucide-react";
import { filterHub, type HubItem } from "@/lib/hubDirectory";

/**
 * /features — the whole catalogue on one page (Wave 76 IA), grouped
 * by the seven top sections with search. Data is lib/hubDirectory.ts,
 * the same catalogue the homepage directory uses, so the two can
 * never disagree about what exists or where it lives.
 */
function destination(i: HubItem): string {
  if (i.href) return i.href;
  if (i.section) return `/?section=${i.section}${i.anchor ? `&anchor=${i.anchor}` : ""}`;
  return "/";
}

export default function FeaturesDirectory() {
  const [q, setQ] = useState("");
  const groups = useMemo(() => filterHub(q), [q]);
  return (
    <main className="mx-auto max-w-6xl px-4 pb-24 pt-10 sm:px-6">
      <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-sm font-semibold text-ink-400">
        <a href="/" className="transition hover:text-brand-700">Home</a>
        <ChevronRight className="h-4 w-4" />
        <span aria-current="page" className="text-ink-700">All Features</span>
      </nav>
      <h1 className="mt-4 text-3xl font-extrabold tracking-tight text-ink-900 sm:text-4xl">
        Everything StudySMART offers
      </h1>
      <p className="mt-2 max-w-2xl text-base leading-relaxed text-ink-500">
        Seven sections, grouped by what you are trying to do. Search if you know the name,
        or browse — every feature is one tap from here.
      </p>
      <label className="mt-6 flex max-w-lg items-center gap-2 rounded-full border border-ink-200 bg-white px-4 py-3 shadow-sm focus-within:ring-2 focus-within:ring-brand-400">
        <Search className="h-4 w-4 shrink-0 text-ink-400" />
        <span className="sr-only">Search features</span>
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search features — try “pet”, “arena” or “timer”"
          className="w-full bg-transparent text-sm outline-none"
        />
      </label>
      {groups.length === 0 && (
        <p className="mt-10 text-sm text-ink-500">No feature matches “{q}”. Try a shorter word.</p>
      )}
      <div className="mt-12 space-y-14">
        {groups.map((g) => (
          <section key={g.id} aria-label={g.label}>
            <div className="flex flex-wrap items-baseline gap-x-3">
              <h2 className="text-xl font-extrabold text-ink-900">{g.label}</h2>
              <p className="text-sm text-ink-400">{g.blurb}</p>
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {g.items.map((i) => (
                <a
                  key={i.label}
                  href={destination(i)}
                  className="group rounded-2xl border border-ink-100 bg-white p-5 shadow-sm transition hover:-translate-y-0.5 hover:border-brand-300 hover:shadow-md"
                >
                  <span className="flex items-center justify-between font-bold text-ink-900">
                    {i.label}
                    <ArrowRight className="h-4 w-4 text-ink-300 transition group-hover:translate-x-0.5 group-hover:text-brand-600" />
                  </span>
                  <span className="mt-1 block text-sm leading-relaxed text-ink-500">{i.desc}</span>
                </a>
              ))}
            </div>
          </section>
        ))}
      </div>
    </main>
  );
}
