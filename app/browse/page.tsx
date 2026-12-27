import type { Metadata } from "next";
import Link from "next/link";
import { browseSlug, SITE_URL } from "@/lib/seo";
import {
  applyBrowseCriteria,
  browseMetaOf,
  BROWSE_LEVELS,
  BROWSE_SUBJECTS,
  DEFAULT_BROWSE_CRITERIA,
  type BrowseCriteria,
  type BrowseItemMeta,
} from "@/lib/browseSearch";
import {
  publicCoverPath,
  publicGuideDescription,
  subjectShelves,
} from "@/lib/browseLibrary";
import { loadBrowseCounts, loadPublicGuides, type PublicGuideRow } from "@/lib/browseServer";
import { authorFirstName, feedPage, forYouScore, formatBrowseCount } from "@/lib/browseFeed";
import BrowseLikeButton from "@/components/BrowseLikeButton";
import BrowseForYou from "@/components/BrowseForYou";

/**
 * Wave 64 — Browse is the public SEO guide library (Aarav Dec 26).
 * Server-rendered so Google indexes real content: subject shelves,
 * search/filters/sort, cover cards, real counts. Only owner-published
 * rows (is_public) ever load — see lib/browseServer.ts.
 */

export const metadata: Metadata = {
  title: "Free Public Study Guides Library | StudySMART",
  description:
    "Browse free public study guides and Battle Arena games students and teachers published on StudySMART — key concepts, key terms and practice questions across every subject. Make your own from your notes free.",
  alternates: { canonical: "/browse" },
  openGraph: {
    title: "Free Public Study Guides Library | StudySMART",
    description:
      "Public study guides with practice questions across every subject — published by StudySMART students and teachers.",
    url: `${SITE_URL}/browse`,
    type: "website",
  },
};
export const revalidate = 60;

type Params = { q?: string; subject?: string; level?: string; type?: string; sort?: string; show?: string };
type Item = { row: PublicGuideRow; meta: BrowseItemMeta };

function GuideCard({ row, meta }: Item) {
  const cover = publicCoverPath(row);
  return (
    <li className="group overflow-hidden rounded-3xl border border-ink-100 bg-white shadow-sm transition hover:border-brand-300 hover:shadow-md dark:border-ink-800 dark:bg-ink-900">
      <Link href={`/browse/${browseSlug(meta.title, row.id)}`} className="block">
        {/* v5 cover: Wikipedia lead image or designed SVG via /api/cover-image */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={cover}
          alt={`${meta.title} cover`}
          loading="lazy"
          className="aspect-[16/9] w-full object-cover"
        />
        <span className="block p-4">
          <span className="block font-extrabold leading-snug tracking-tight text-ink-900 group-hover:text-brand-700 dark:text-ink-50">
            {meta.title}
          </span>
          <span className="mt-1.5 flex flex-wrap gap-x-2 gap-y-1 text-xs font-medium text-ink-500">
            <span>{row.kind === "game" ? "⚔️ Battle Arena game" : "📚 Study guide"}</span>
            {meta.subjectLabel && <span>· {meta.subjectLabel}</span>}
            {meta.levelLabel && <span>· {meta.levelLabel}</span>}
            <span>· {meta.questionCount} questions</span>
            {meta.durationLabel && <span>· {meta.durationLabel}</span>}
          </span>
          <span className="mt-2 line-clamp-2 block text-sm leading-relaxed text-ink-500">
            {publicGuideDescription(row)}
          </span>
          {authorFirstName(row.author_name) && (
            <span className="mt-2 block text-xs font-medium text-ink-400">
              by {authorFirstName(row.author_name)}
            </span>
          )}
        </span>
      </Link>
      <div className="flex items-center gap-3 px-4 pb-4">
        <BrowseLikeButton guideId={row.id} initialLikes={meta.likeCount} />
        {meta.viewCount !== null && (
          <span className="text-sm font-bold text-ink-500" aria-label={`${meta.viewCount} views`}>
            👁 {formatBrowseCount(meta.viewCount)}
          </span>
        )}
      </div>
    </li>
  );
}

export default async function BrowsePage({ searchParams }: { searchParams: Params }) {
  const rows = await loadPublicGuides(200);
  const countsById = await loadBrowseCounts(rows.map((r) => r.id));
  // Wave 78: two clear tabs — Study Guides | Battle Arena Games.
  const tab: "guide" | "game" = searchParams.type === "game" ? "game" : "guide";
  const sortParam = ["liked", "viewed", "questions", "title", "foryou"].includes(searchParams.sort ?? "")
    ? searchParams.sort
    : "recent";
  const criteria: BrowseCriteria = {
    ...DEFAULT_BROWSE_CRITERIA,
    query: searchParams.q ?? "",
    subject: (BROWSE_SUBJECTS.some((s) => s.id === searchParams.subject) ? searchParams.subject : "all") as BrowseCriteria["subject"],
    level: (BROWSE_LEVELS.some((l) => l.id === searchParams.level) ? searchParams.level : "all") as BrowseCriteria["level"],
    contentType: tab,
    sort: sortParam === "foryou" ? "recent" : (sortParam as BrowseCriteria["sort"]),
  };
  const withMeta: Item[] = rows.map((row) => ({
    row,
    meta: browseMetaOf(row, {
      likeCount: countsById ? (countsById[row.id]?.likes ?? 0) : null,
      viewCount: countsById ? (countsById[row.id]?.views ?? 0) : null,
    }),
  }));
  let visible = applyBrowseCriteria(withMeta, criteria);
  if (sortParam === "foryou") {
    const now = Date.now();
    visible = [...visible].sort(
      (a, b) =>
        forYouScore({ likes: b.meta.likeCount, views: b.meta.viewCount, publishedMs: b.meta.publishedMs, subjectMatch: false, nowMs: now }) -
        forYouScore({ likes: a.meta.likeCount, views: a.meta.viewCount, publishedMs: a.meta.publishedMs, subjectMatch: false, nowMs: now })
    );
  }
  const pagesShown = Math.max(1, parseInt(searchParams.show ?? "1", 10) || 1);
  const page = feedPage(visible, pagesShown);
  const counts: Record<string, number> = {};
  for (const i of withMeta) if (i.row.kind === tab && i.meta.subject) counts[i.meta.subject] = (counts[i.meta.subject] ?? 0) + 1;
  const guideCount = rows.filter((r) => r.kind !== "game").length;
  const gameCount = rows.length - guideCount;
  const filtering =
    criteria.query.trim() !== "" ||
    criteria.subject !== "all" ||
    criteria.level !== "all" ||
    sortParam !== "recent";
  const byId = new Map(visible.map((i) => [i.row.id, i]));
  const shelves = subjectShelves(visible.map((i) => i.row)).map((shelf) => ({
    subject: shelf.subject,
    items: shelf.items
      .map((row) => byId.get(row.id))
      .filter((i): i is Item => Boolean(i)),
  }));

  const qs = (patch: Partial<Params>) => {
    const p = new URLSearchParams();
    const merged = { ...searchParams, ...patch };
    for (const [k, v] of Object.entries(merged)) if (v && v !== "all") p.set(k, v);
    const s = p.toString();
    return s ? `/browse?${s}` : "/browse";
  };
  const chip = (active: boolean) =>
    `inline-flex min-h-10 items-center rounded-full px-3.5 py-2 text-xs font-bold ring-1 ring-inset ${active ? "bg-brand-600 text-white ring-brand-600" : "bg-white text-ink-700 ring-ink-200 hover:ring-brand-300 dark:bg-ink-900 dark:text-ink-200 dark:ring-ink-700"}`;

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: "Free Public Study Guides Library",
    url: `${SITE_URL}/browse`,
    isPartOf: { "@type": "WebSite", name: "StudySMART", url: SITE_URL },
    mainEntity: {
      "@type": "ItemList",
      numberOfItems: rows.length,
      itemListElement: withMeta.slice(0, 50).map(({ row, meta }, i) => ({
        "@type": "ListItem",
        position: i + 1,
        name: meta.title,
        url: `${SITE_URL}/browse/${browseSlug(meta.title, row.id)}`,
      })),
    },
  };

  return (
    <main className="relative mx-auto max-w-6xl px-4 py-12 sm:px-6 sm:py-16">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-80 bg-[radial-gradient(50rem_22rem_at_50%_-10%,rgba(79,70,229,0.16),transparent_65%),radial-gradient(36rem_18rem_at_90%_0%,rgba(20,184,166,0.12),transparent_60%)]"
      />
      <p className="text-center text-[11px] font-extrabold uppercase tracking-[0.22em] text-brand-600">
        The public library
      </p>
      <h1 className="mx-auto mt-3 max-w-3xl text-center text-4xl font-extrabold leading-[1.05] tracking-tight text-ink-900 dark:text-ink-50 sm:text-5xl">
        Free study guides,
        <br />
        <span className="gradient-text">published by students.</span>
      </h1>
      <p className="mx-auto mt-4 max-w-2xl text-center text-base leading-relaxed text-ink-500">
        Every guide and Battle Arena game here was made on StudySMART and
        published by its owner. Read one free — then make your own from your
        notes, a photo, or any topic.
      </p>
      <p className="mt-4 text-center text-sm font-bold text-ink-700 dark:text-ink-200">
        {rows.length} published {rows.length === 1 ? "item" : "items"}
        {guideCount > 0 && <> · {guideCount} study {guideCount === 1 ? "guide" : "guides"}</>}
        {gameCount > 0 && <> · {gameCount} Battle Arena {gameCount === 1 ? "game" : "games"}</>}
      </p>

      <nav aria-label="Browse tabs" className="mx-auto mt-8 flex max-w-md rounded-full bg-ink-100 p-1.5 dark:bg-ink-800">
        <Link href={qs({ type: "guide", show: undefined })} aria-current={tab === "guide" ? "page" : undefined}
          className={`flex-1 rounded-full px-4 py-2.5 text-center text-sm font-extrabold transition ${tab === "guide" ? "bg-white text-brand-700 shadow dark:bg-ink-900 dark:text-brand-300" : "text-ink-500 hover:text-ink-800 dark:hover:text-ink-100"}`}>
          📚 Study Guides ({guideCount})
        </Link>
        <Link href={qs({ type: "game", show: undefined })} aria-current={tab === "game" ? "page" : undefined}
          className={`flex-1 rounded-full px-4 py-2.5 text-center text-sm font-extrabold transition ${tab === "game" ? "bg-white text-brand-700 shadow dark:bg-ink-900 dark:text-brand-300" : "text-ink-500 hover:text-ink-800 dark:hover:text-ink-100"}`}>
          ⚔️ Battle Arena Games ({gameCount})
        </Link>
      </nav>

      <form
        method="get"
        action="/browse"
        className="mx-auto mt-8 flex max-w-2xl items-center gap-2 rounded-full border border-ink-200 bg-white p-2 shadow-lift focus-within:ring-2 focus-within:ring-brand-400 dark:border-ink-700 dark:bg-ink-900"
      >
        <label className="sr-only" htmlFor="browse-search">Search public guides</label>
        <input
          id="browse-search"
          name="q"
          defaultValue={criteria.query}
          placeholder="Search topics — photosynthesis, fractions, World War II…"
          className="min-w-0 flex-1 bg-transparent px-4 py-2 text-base outline-none placeholder:text-ink-400"
        />
        <input type="hidden" name="type" value={tab} />
        {criteria.subject !== "all" && <input type="hidden" name="subject" value={criteria.subject} />}
        {criteria.level !== "all" && <input type="hidden" name="level" value={criteria.level} />}
        <button type="submit" className="btn-primary shrink-0 px-5 py-2.5">Search</button>
      </form>

      <div className="mt-6 flex flex-wrap justify-center gap-1.5" aria-label="Subject filters">
        <Link className={chip(criteria.subject === "all")} href={qs({ subject: "all" })}>
          All subjects ({tab === "game" ? gameCount : guideCount})
        </Link>
        {BROWSE_SUBJECTS.filter((s) => counts[s.id]).map((s) => (
          <Link
            key={s.id}
            className={chip(criteria.subject === s.id)}
            href={qs({ subject: criteria.subject === s.id ? "all" : s.id })}
          >
            {s.label} ({counts[s.id]})
          </Link>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap justify-center gap-1.5" aria-label="Level, type and sort filters">
        {BROWSE_LEVELS.map((l) => (
          <Link key={l.id} className={chip(criteria.level === l.id)} href={qs({ level: criteria.level === l.id ? "all" : l.id })}>
            {l.label}
          </Link>
        ))}
        <Link className={chip(sortParam === "foryou")} href={qs({ sort: "foryou", show: undefined })}>{"✨ For you"}</Link>
        <Link className={chip(sortParam === "liked")} href={qs({ sort: "liked", show: undefined })}>❤️ Most liked</Link>
        <Link className={chip(sortParam === "viewed")} href={qs({ sort: "viewed", show: undefined })}>👁 Most viewed</Link>
        <Link className={chip(sortParam === "recent")} href={qs({ sort: "recent", show: undefined })}>Newest</Link>
        <Link className={chip(sortParam === "questions")} href={qs({ sort: "questions", show: undefined })}>Most questions</Link>
        {filtering && (
          <Link className={chip(false)} href="/browse">✕ Clear all filters</Link>
        )}
      </div>

      <p className="mt-6 text-center text-xs font-medium text-ink-400">
        Showing {page.shown.length} of {visible.length} {tab === "game" ? "games" : "guides"}
      </p>

      {visible.length === 0 ? (
        <div className="mx-auto mt-10 max-w-xl rounded-3xl border border-ink-100 bg-white p-8 text-center shadow-sm dark:border-ink-800 dark:bg-ink-900">
          <p className="text-lg font-extrabold text-ink-900 dark:text-ink-50">
            {rows.length === 0 ? "The library is just getting started." : tab === "game" && gameCount === 0 ? "No public Battle Arena games yet." : "Nothing matches that yet."}
          </p>
          <p className="mt-2 text-sm leading-relaxed text-ink-500">
            {rows.length === 0
              ? "Be the first to publish — make a guide, hit Publish, and it appears here for anyone to find."
              : "Try a different search, or make the guide yourself — it takes about a minute."}
          </p>
          <Link href="/?section=generate" className="btn-primary mt-5 inline-block px-6 py-3">
            Make my guide free
          </Link>
          {filtering && (
            <p className="mt-3 text-sm">
              <Link className="font-bold text-brand-700 underline" href="/browse">
                Clear filters
              </Link>
            </p>
          )}
        </div>
      ) : filtering ? (
        <>
          <ul className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {page.shown.map((item) => (
              <GuideCard key={item.row.id} {...item} />
            ))}
          </ul>
          {page.hasMore ? (
            <p className="mt-8 text-center">
              <Link href={qs({ show: String(pagesShown + 1) })} className="btn-primary inline-block px-6 py-3">
                Load more {tab === "game" ? "games" : "guides"}
              </Link>
            </p>
          ) : (
            visible.length > 12 && (
              <p className="mt-8 text-center text-sm font-medium text-ink-400">
                That's everything — nice scrolling. 🎉
              </p>
            )
          )}
        </>
      ) : (
        <>
          <BrowseForYou
            items={visible.map(({ row, meta }) => ({
              id: row.id,
              href: `/browse/${browseSlug(meta.title, row.id)}`,
              title: meta.title,
              cover: publicCoverPath(row),
              kind: row.kind,
              subjectLabel: meta.subjectLabel,
              questionCount: meta.questionCount,
              likes: meta.likeCount,
              views: meta.viewCount,
              publishedMs: meta.publishedMs,
            }))}
          />
          {shelves.map((shelf) => (
          <section key={shelf.subject} aria-label={`${shelf.subject} guides`} className="mt-12">
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="text-2xl font-extrabold tracking-tight text-ink-900 dark:text-ink-50">
                {shelf.subject}
              </h2>
              <span className="text-sm font-medium text-ink-400">
                {shelf.items.length} {shelf.items.length === 1 ? "item" : "items"}
              </span>
            </div>
            <ul className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {shelf.items.map((item) => (
                <GuideCard key={item.row.id} {...item} />
              ))}
            </ul>
          </section>
        ))}
        </>
      )}

      <section className="mt-16 rounded-3xl bg-gradient-to-r from-brand-600 to-teal-500 p-8 text-center text-white shadow-lift sm:p-10">
        <h2 className="text-2xl font-extrabold tracking-tight sm:text-3xl">
          Your notes in. A full study kit out.
        </h2>
        <p className="mx-auto mt-2 max-w-xl text-sm leading-relaxed text-white/90 sm:text-base">
          Turn any topic into a study guide with practice questions, hints
          instead of answers, and a Battle Arena game — free to start, no card.
        </p>
        <Link
          href="/?section=generate"
          className="mt-5 inline-block rounded-full bg-white px-6 py-3 font-extrabold text-brand-700 shadow transition hover:scale-[1.02]"
        >
          Make my guide free
        </Link>
      </section>
    </main>
  );
}
