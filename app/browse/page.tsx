import type { Metadata } from "next";
import Link from "next/link";
import { getSupabase, getSupabaseServiceRole } from "@/lib/supabase";
import { browseSlug } from "@/lib/seo";
import {
  applyBrowseCriteria,
  browseMetaOf,
  BROWSE_LEVELS,
  BROWSE_SUBJECTS,
  DEFAULT_BROWSE_CRITERIA,
  type BrowseCriteria,
} from "@/lib/browseSearch";

export const metadata: Metadata = {
  title: "Browse Public Study Guides | StudySMART",
  description: "Public study guides created on StudySMART — active-recall guides with practice questions across every subject.",
  alternates: { canonical: "/browse" },
};
export const revalidate = 60;

type Params = { q?: string; subject?: string; level?: string; type?: string; sort?: string };

export default async function BrowsePage({ searchParams }: { searchParams: Params }) {
  let rows: any[] = [];
  // Anon read first (RLS: is_public only). Known live defect: the
  // School Vault policy on study_guides (migration 0072) references
  // school_vault_items, which anon cannot select, so the whole anon
  // query fails 42501 and Browse showed 0. Migration 0083 fixes the
  // policy/grant; until it is applied, fall back to the server-only
  // service-role client with the same explicit is_public filter and
  // only the columns this page renders.
  const cols = "id,user_id,topic,education_level,course,guide,quiz,kind,game,published_at,author_name,created_at,subject_tag";
  for (const sb of [getSupabase(), getSupabaseServiceRole()]) {
    if (!sb) continue;
    const { data, error } = await sb.from("study_guides").select(cols)
      .eq("is_public", true)
      .order("published_at", { ascending: false, nullsFirst: false }).limit(200);
    if (!error) { rows = data ?? []; break; }
    console.error("[browse] public query failed:", error.code, error.message);
  }
  const criteria: BrowseCriteria = {
    ...DEFAULT_BROWSE_CRITERIA,
    query: searchParams.q ?? "",
    subject: (BROWSE_SUBJECTS.some((s) => s.id === searchParams.subject) ? searchParams.subject : "all") as BrowseCriteria["subject"],
    level: (BROWSE_LEVELS.some((l) => l.id === searchParams.level) ? searchParams.level : "all") as BrowseCriteria["level"],
    contentType: searchParams.type === "game" || searchParams.type === "guide" ? searchParams.type : "all",
    sort: searchParams.sort === "questions" || searchParams.sort === "title" ? searchParams.sort : "recent",
  };
  const withMeta = rows.map((row) => ({ row, meta: browseMetaOf(row) }));
  const visible = applyBrowseCriteria(withMeta, criteria);
  const counts: Record<string, number> = {};
  for (const i of withMeta) if (i.meta.subject) counts[i.meta.subject] = (counts[i.meta.subject] ?? 0) + 1;
  const qs = (patch: Partial<Params>) => {
    const p = new URLSearchParams();
    const merged = { ...searchParams, ...patch };
    for (const [k, v] of Object.entries(merged)) if (v && v !== "all") p.set(k, v);
    const s = p.toString();
    return s ? `/browse?${s}` : "/browse";
  };
  const chip = (active: boolean) =>
    `rounded-full px-3 py-1 text-xs font-bold ring-1 ring-inset ${active ? "bg-brand-600 text-white ring-brand-600" : "bg-white text-ink-700 ring-ink-200 hover:ring-brand-300"}`;
  return (
    <main className="mx-auto max-w-4xl px-4 py-14 sm:px-6">
      <h1 className="text-4xl font-extrabold">Browse Public Study Guides</h1>
      <p className="mt-3 text-ink-600 dark:text-ink-300">Guides and Battle Arena games students and teachers chose to publish on StudySMART.</p>
      <form method="get" action="/browse" className="mt-6 flex gap-2">
        <input name="q" defaultValue={criteria.query} placeholder="Search topics, classes, keywords…"
          aria-label="Search public guides" className="input flex-1" />
        {criteria.subject !== "all" && <input type="hidden" name="subject" value={criteria.subject} />}
        {criteria.level !== "all" && <input type="hidden" name="level" value={criteria.level} />}
        <button type="submit" className="btn-primary px-4 py-2 text-sm">Search</button>
      </form>
      <div className="mt-4 flex flex-wrap gap-1.5" aria-label="Subject filters">
        <Link className={chip(criteria.subject === "all")} href={qs({ subject: "all" })}>All ({rows.length})</Link>
        {BROWSE_SUBJECTS.filter((s) => counts[s.id]).map((s) => (
          <Link key={s.id} className={chip(criteria.subject === s.id)} href={qs({ subject: criteria.subject === s.id ? "all" : s.id })}>
            {s.label} ({counts[s.id]})
          </Link>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5" aria-label="Level, type and sort filters">
        {BROWSE_LEVELS.map((l) => (
          <Link key={l.id} className={chip(criteria.level === l.id)} href={qs({ level: criteria.level === l.id ? "all" : l.id })}>{l.label}</Link>
        ))}
        <Link className={chip(criteria.contentType === "guide")} href={qs({ type: criteria.contentType === "guide" ? "all" : "guide" })}>Study guides</Link>
        <Link className={chip(criteria.contentType === "game")} href={qs({ type: criteria.contentType === "game" ? "all" : "game" })}>Battle Arena games</Link>
        <Link className={chip(criteria.sort === "recent")} href={qs({ sort: "recent" })}>Most recent</Link>
        <Link className={chip(criteria.sort === "questions")} href={qs({ sort: "questions" })}>Most questions</Link>
        <Link className={chip(criteria.sort === "title")} href={qs({ sort: "title" })}>Title A–Z</Link>
        {(criteria.query || criteria.subject !== "all" || criteria.level !== "all" || criteria.contentType !== "all") && (
          <Link className={chip(false)} href="/browse">✕ Clear all filters</Link>
        )}
      </div>
      <p className="mt-4 text-xs font-medium text-ink-400">{visible.length} of {rows.length} published items</p>
      {visible.length === 0 ? (
        <p className="mt-8">No public guides match — <Link className="underline" href="/browse">clear filters</Link> or <Link className="underline" href="/">create one free</Link>.</p>
      ) : (
        <ul className="mt-4 grid gap-3 sm:grid-cols-2">
          {visible.map(({ row: r, meta }) => (
            <li key={r.id} className="rounded-xl border border-ink-100 p-4 dark:border-ink-800">
              <Link className="font-semibold underline" href={`/browse/${browseSlug(meta.title, r.id)}`}>{meta.title}</Link>
              <p className="mt-1.5 flex flex-wrap gap-1.5 text-xs text-ink-500">
                <span>{r.kind === "game" ? "Battle Arena game" : "Study guide"}</span>
                {meta.subjectLabel && <span>· {meta.subjectLabel}</span>}
                {meta.levelLabel && <span>· {meta.levelLabel}</span>}
                <span>· {meta.questionCount} questions</span>
              </p>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
