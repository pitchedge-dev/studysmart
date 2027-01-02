"use client";
import { useMemo, useState } from "react";
import { ArrowLeft, Hand, Music2, Search, Wind } from "lucide-react";
import {
  INSTRUMENT_CATALOG, MUSIC_LEVELS, instrumentPage, searchInstruments,
  type CatalogInstrument, type MusicLevel,
} from "@/lib/musicCatalog";

/** Wave 119: search any instrument (typed results pop up), scroll
 * the full catalogue, open an in-depth page per instrument+level. */
export default function MusicExplorer({ defaultLevel = "beginner" }: { defaultLevel?: MusicLevel }) {
  const [query, setQuery] = useState("");
  const [focused, setFocused] = useState(false);
  const [selected, setSelected] = useState<CatalogInstrument | null>(null);
  const [level, setLevel] = useState<MusicLevel>(defaultLevel);
  const results = useMemo(() => searchInstruments(query), [query]);
  const popup = focused && query.trim().length > 0;

  if (selected) {
    const page = instrumentPage(selected, level);
    return (
      <section aria-label={`${selected.name} page`} className="overflow-hidden rounded-3xl border border-violet-200 bg-white shadow-card dark:border-violet-900 dark:bg-ink-900">
        <div className="bg-gradient-to-r from-violet-600 via-fuchsia-500 to-sky-500 p-5 text-white sm:p-6">
          <button type="button" onClick={() => setSelected(null)} className="inline-flex min-h-11 items-center gap-1 rounded-full bg-white/20 px-3 text-sm font-extrabold hover:bg-white/35">
            <ArrowLeft className="h-4 w-4" /> All instruments
          </button>
          <h3 className="mt-3 text-2xl font-extrabold">{selected.emoji} {selected.name}</h3>
          <p className="mt-1 max-w-2xl text-sm text-white/90">{selected.family} · {selected.note}</p>
          <div className="mt-4 flex flex-wrap gap-2" role="tablist" aria-label="Your level">
            {MUSIC_LEVELS.map((l) => (
              <button key={l.id} type="button" role="tab" aria-selected={level === l.id}
                onClick={() => setLevel(l.id)}
                className={`min-h-11 rounded-full px-4 text-sm font-extrabold ${level === l.id ? "bg-white text-violet-700" : "bg-white/20 text-white hover:bg-white/35"}`}>
                {l.label}
              </button>
            ))}
          </div>
        </div>
        <div className="grid gap-4 p-5 sm:p-6 lg:grid-cols-2">
          <article className="rounded-2xl bg-violet-50 p-4 dark:bg-violet-950/40">
            <h4 className="flex items-center gap-2 font-extrabold"><Hand className="h-5 w-5 text-violet-600" /> Fingerings &amp; positions</h4>
            <p className="mt-2 text-sm leading-relaxed">{page.fingering}</p>
          </article>
          <article className="rounded-2xl bg-sky-50 p-4 dark:bg-sky-950/40">
            <h4 className="flex items-center gap-2 font-extrabold"><Wind className="h-5 w-5 text-sky-600" /> Mouth, embouchure &amp; breath</h4>
            <p className="mt-2 text-sm leading-relaxed">{page.mouth}</p>
          </article>
          <article className="rounded-2xl bg-emerald-50 p-4 dark:bg-emerald-950/40">
            <h4 className="flex items-center gap-2 font-extrabold"><Hand className="h-5 w-5 text-emerald-600" /> Hands &amp; posture</h4>
            <p className="mt-2 text-sm leading-relaxed">{page.hands}</p>
          </article>
          <article className="rounded-2xl bg-amber-50 p-4 dark:bg-amber-950/40">
            <h4 className="flex items-center gap-2 font-extrabold"><Music2 className="h-5 w-5 text-amber-600" /> {page.levelLabel} practice</h4>
            <p className="mt-2 text-sm font-semibold">{page.focus}</p>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
              {page.daily.map((d) => <li key={d}>{d}</li>)}
            </ul>
            <p className="mt-3 text-sm"><strong>Milestone:</strong> {page.milestone}</p>
          </article>
        </div>
      </section>
    );
  }

  return (
    <section aria-label="Find your instrument" className="rounded-3xl border border-violet-200 bg-white p-5 shadow-card dark:border-violet-900 dark:bg-ink-900 sm:p-6">
      <h3 className="text-lg font-extrabold">Find your instrument</h3>
      <p className="mt-1 text-sm text-ink-500">Search {INSTRUMENT_CATALOG.length} instruments — or scroll them all. Tap one for its own page, tuned to your level.</p>
      <div className="relative mt-4">
        <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-ink-400" />
        <input value={query} onChange={(e) => setQuery(e.target.value)}
          onFocus={() => setFocused(true)} onBlur={() => setTimeout(() => setFocused(false), 150)}
          placeholder="Type an instrument — cello, sax, tabla…"
          aria-label="Search instruments"
          className="min-h-12 w-full rounded-2xl border border-ink-200 bg-white py-3 pl-12 pr-4 text-base font-semibold dark:border-ink-700 dark:bg-ink-800" />
        {popup && (
          <ul aria-label="Matching instruments" className="absolute inset-x-0 top-full z-30 mt-2 max-h-72 overflow-y-auto rounded-2xl border border-ink-100 bg-white p-1.5 shadow-lift dark:border-ink-700 dark:bg-ink-800">
            {results.length === 0 && <li className="px-3 py-3 text-sm font-semibold text-ink-500">No instrument matches “{query}” yet — try its family, like “brass”.</li>}
            {results.slice(0, 12).map((inst) => (
              <li key={inst.name}>
                <button type="button" onMouseDown={(e) => { e.preventDefault(); setSelected(inst); }}
                  className="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 py-2 text-left font-bold hover:bg-violet-50 dark:hover:bg-violet-950/40">
                  <span aria-hidden>{inst.emoji}</span> {inst.name}
                  <span className="ml-auto text-xs font-semibold text-ink-400">{inst.family}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="mt-4 max-h-[26rem] overflow-y-auto overscroll-contain pr-1" aria-label="All instruments, scrollable">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {results.map((inst) => (
            <button key={inst.name} type="button" onClick={() => setSelected(inst)}
              className="min-h-20 rounded-2xl border border-ink-100 bg-gradient-to-br from-violet-50 to-sky-50 p-3 text-left transition hover:border-violet-300 hover:shadow dark:border-ink-700 dark:from-violet-950/40 dark:to-sky-950/40">
              <span className="text-xl" aria-hidden>{inst.emoji}</span>
              <span className="mt-1 block text-sm font-extrabold leading-tight">{inst.name}</span>
              <span className="block text-[11px] font-semibold text-ink-500">{inst.family}</span>
            </button>
          ))}
        </div>
        {results.length === 0 && <p className="py-6 text-center text-sm font-semibold text-ink-500">Nothing matches — clear the search to scroll everything.</p>}
      </div>
    </section>
  );
}
