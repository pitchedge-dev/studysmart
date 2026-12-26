import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { SITE_URL, browseSlug, idFromBrowseSlug } from "@/lib/seo";
import { browseMetaOf, browseTitleOf } from "@/lib/browseSearch";
import {
  cleanTopicLabel,
  publicCoverPath,
  publicGuideDescription,
  publicGuideFaqs,
  relatedPublicGuides,
} from "@/lib/browseLibrary";
import {
  loadBrowseCounts,
  loadPublicGuideById,
  loadPublicGuides,
  type PublicGuideRow,
} from "@/lib/browseServer";
import { authorFirstName, formatBrowseCount } from "@/lib/browseFeed";
import BrowseLikeButton from "@/components/BrowseLikeButton";
import BrowseViewTracker from "@/components/BrowseViewTracker";

/**
 * Wave 64 — one public guide/game in the SEO library.
 * URL: /browse/<topic-slug>-study-guide--<uuid> (stable: the uuid is
 * the identity, the slug is descriptive; canonical always points at
 * the current title's slug). Only owner-published rows load
 * (is_public filter in lib/browseServer.ts) — private guides 404.
 */

export const revalidate = 3600;

async function loadGuide(slug: string): Promise<PublicGuideRow | null> {
  const id = idFromBrowseSlug(slug);
  if (!id) return null;
  return loadPublicGuideById(id);
}

function absoluteCover(row: PublicGuideRow): string {
  const cover = publicCoverPath(row);
  return cover.startsWith("/") ? `${SITE_URL}${cover}` : cover;
}

export async function generateMetadata({
  params,
}: {
  params: { slug: string };
}): Promise<Metadata> {
  const row = await loadGuide(params.slug);
  if (!row) return { title: "Study Guide | StudySMART", robots: "noindex" };
  const title = browseTitleOf(row);
  const description = publicGuideDescription(row);
  const canonical = `/browse/${browseSlug(title, row.id)}`;
  const cover = absoluteCover(row);
  return {
    title: `${title} — Free Study Guide | StudySMART`,
    description,
    alternates: { canonical },
    openGraph: {
      title: `${title} — Free Study Guide`,
      description,
      url: `${SITE_URL}${canonical}`,
      type: "article",
      images: [{ url: cover, alt: `${title} cover` }],
      publishedTime: row.published_at ?? row.created_at,
    },
    twitter: {
      card: "summary_large_image",
      title: `${title} — Free Study Guide`,
      description,
      images: [cover],
    },
  };
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}
function asArray(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}
function asString(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

/** Render the guide's own studyGuide markdown as safe text blocks
 *  (headings + paragraphs + bullets). No HTML injection: every line
 *  is a React text node. Capped so the page stays a page, with the
 *  full interactive guide one click away. */
function StudyGuideText({ markdown }: { markdown: string }) {
  const lines = markdown.slice(0, 9000).split("\n");
  const blocks: Array<{ kind: "h" | "p" | "li"; text: string }> = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const clean = line
      .replace(/^#{1,6}\s+/, "")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/\*([^*]+)\*/g, "$1")
      .replace(/`([^`]+)`/g, "$1");
    if (/^#{1,6}\s+/.test(line)) blocks.push({ kind: "h", text: clean });
    else if (/^[-*•]\s+/.test(line)) blocks.push({ kind: "li", text: clean.replace(/^[-*•]\s+/, "") });
    else blocks.push({ kind: "p", text: clean });
    if (blocks.length >= 80) break;
  }
  if (blocks.length === 0) return null;
  return (
    <div className="mt-4 space-y-3 leading-relaxed text-ink-700 dark:text-ink-200">
      {blocks.map((b, i) =>
        b.kind === "h" ? (
          <h3 key={i} className="pt-3 text-lg font-extrabold tracking-tight text-ink-900 dark:text-ink-50">
            {b.text}
          </h3>
        ) : b.kind === "li" ? (
          <p key={i} className="pl-5 -indent-3">• {b.text}</p>
        ) : (
          <p key={i}>{b.text}</p>
        )
      )}
    </div>
  );
}

export default async function BrowseGuidePage({
  params,
}: {
  params: { slug: string };
}) {
  const row = await loadGuide(params.slug);
  if (!row) notFound();

  const title = browseTitleOf(row);
  const topic = cleanTopicLabel(row);
  const countsById = await loadBrowseCounts([row.id]);
  const meta = browseMetaOf(row, {
    likeCount: countsById ? (countsById[row.id]?.likes ?? 0) : null,
    viewCount: countsById ? (countsById[row.id]?.views ?? 0) : null,
  });
  const guide = asRecord(row.guide) ?? {};
  const summary = asString(guide.summary);
  const objectives = asArray(guide.objectives).map(asString).filter(Boolean);
  const keyConcepts = asArray(guide.keyConcepts).map(asString).filter(Boolean);
  const keyTerms = asArray(guide.keyTerms)
    .map((t) => {
      const rec = asRecord(t);
      return { term: asString(rec?.term), definition: asString(rec?.definition) };
    })
    .filter((t) => t.term && t.definition);
  const modules = asArray(guide.modules)
    .map((m) => asString(asRecord(m)?.title))
    .filter(Boolean);
  const faqs = publicGuideFaqs(row);
  const cover = publicCoverPath(row);
  const canonical = `${SITE_URL}/browse/${browseSlug(title, row.id)}`;
  const isGame = row.kind === "game";
  const makeOwnHref = `/?section=generate&topic=${encodeURIComponent(topic)}`;

  const all = await loadPublicGuides(200);
  const related = relatedPublicGuides(row, all, 6).map((r) => ({
    row: r,
    meta: browseMetaOf(r),
  }));

  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": ["Article", "LearningResource"],
        headline: title,
        name: title,
        description: publicGuideDescription(row),
        url: canonical,
        image: absoluteCover(row),
        datePublished: row.published_at || row.created_at,
        educationalLevel: row.education_level || undefined,
        about: row.subject_tag || undefined,
        isPartOf: { "@type": "WebSite", name: "StudySMART", url: SITE_URL },
        provider: { "@type": "Organization", name: "StudySMART" },
        ...(row.author_name
          ? { author: { "@type": "Person", name: row.author_name } }
          : {}),
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "StudySMART", item: SITE_URL },
          { "@type": "ListItem", position: 2, name: "Public Study Guides Library", item: `${SITE_URL}/browse` },
          { "@type": "ListItem", position: 3, name: title, item: canonical },
        ],
      },
      ...(faqs.length > 0
        ? [
            {
              "@type": "FAQPage",
              mainEntity: faqs.map((f) => ({
                "@type": "Question",
                name: f.q,
                acceptedAnswer: { "@type": "Answer", text: f.a },
              })),
            },
          ]
        : []),
    ],
  };

  return (
    <main className="mx-auto max-w-4xl px-4 py-10 sm:px-6 sm:py-14">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <nav aria-label="Breadcrumb" className="text-sm font-medium text-ink-400">
        <Link className="hover:text-brand-700 hover:underline" href="/browse">
          Public library
        </Link>
        {row.subject_tag && (
          <>
            {" / "}
            <Link
              className="hover:text-brand-700 hover:underline"
              href={`/browse?subject=${encodeURIComponent(
                meta.subject ?? "all"
              )}`}
            >
              {row.subject_tag}
            </Link>
          </>
        )}
      </nav>

      <div className="mt-5 overflow-hidden rounded-3xl border border-ink-100 shadow-sm dark:border-ink-800">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={cover} alt={`${title} cover`} className="aspect-[21/9] w-full object-cover" />
      </div>

      <p className="mt-6 text-sm font-medium text-ink-500">
        {isGame ? "⚔️ Battle Arena game" : "📚 Study guide"} · Created on
        StudySMART{authorFirstName(row.author_name) ? ` by ${authorFirstName(row.author_name)}` : ""}
      </p>
      <h1 className="mt-2 text-4xl font-extrabold leading-[1.08] tracking-tight text-ink-900 dark:text-ink-50 sm:text-5xl">
        {title}
      </h1>
      <p className="mt-4 flex flex-wrap gap-1.5 text-xs font-bold">
        {meta.subjectLabel && (
          <span className="rounded-full bg-brand-50 px-2.5 py-1 text-brand-700 dark:bg-brand-950 dark:text-brand-200">
            {meta.subjectLabel}
          </span>
        )}
        {row.subtopic && (
          <span className="rounded-full bg-ink-100 px-2.5 py-1 text-ink-600 dark:bg-ink-800 dark:text-ink-200">
            {row.subtopic}
          </span>
        )}
        {meta.levelLabel && (
          <span className="rounded-full bg-ink-100 px-2.5 py-1 text-ink-600 dark:bg-ink-800 dark:text-ink-200">
            {meta.levelLabel}
          </span>
        )}
        <span className="rounded-full bg-ink-100 px-2.5 py-1 text-ink-600 dark:bg-ink-800 dark:text-ink-200">
          {meta.questionCount} practice questions
        </span>
        {meta.durationLabel && (
          <span className="rounded-full bg-ink-100 px-2.5 py-1 text-ink-600 dark:bg-ink-800 dark:text-ink-200">
            {meta.durationLabel}
          </span>
        )}
      </p>

      {summary && (
        <p className="mt-5 text-lg leading-relaxed text-ink-600 dark:text-ink-300">
          {summary}
        </p>
      )}

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <BrowseLikeButton guideId={row.id} initialLikes={meta.likeCount} />
        {meta.viewCount !== null && (
          <span className="text-sm font-bold text-ink-500">👁 {formatBrowseCount(meta.viewCount)} views</span>
        )}
      </div>
      <BrowseViewTracker guideId={row.id} />

      <div className="mt-7 flex flex-wrap gap-3">
        <Link href={`/guide/${row.id}`} className="btn-primary px-6 py-3">
          {isGame ? "Play this game free" : "Study this guide free"}
        </Link>
        <Link
          href={makeOwnHref}
          className="inline-flex items-center rounded-full border border-brand-300 px-6 py-3 font-extrabold text-brand-700 transition hover:bg-brand-50 dark:border-brand-800 dark:text-brand-200 dark:hover:bg-brand-950"
        >
          Make your own like this
        </Link>
      </div>
      <p className="mt-2 text-xs font-medium text-ink-400">
        Free to start, no card. Your version is built from your own notes or
        topic — every guide is generated on demand, never premade.
      </p>

      {objectives.length > 0 && (
        <section aria-label="Learning objectives" className="mt-10">
          <h2 className="text-2xl font-extrabold tracking-tight text-ink-900 dark:text-ink-50">
            What you&apos;ll learn
          </h2>
          <ul className="mt-3 list-disc space-y-1.5 pl-6 leading-relaxed text-ink-700 dark:text-ink-200">
            {objectives.map((o) => (
              <li key={o}>{o}</li>
            ))}
          </ul>
        </section>
      )}

      {modules.length > 0 && (
        <section aria-label="Guide contents" className="mt-10">
          <h2 className="text-2xl font-extrabold tracking-tight text-ink-900 dark:text-ink-50">
            What this {isGame ? "game" : "guide"} covers
          </h2>
          <ol className="mt-3 space-y-2">
            {modules.map((m, i) => (
              <li
                key={m}
                className="flex items-center gap-3 rounded-2xl border border-ink-100 bg-white px-4 py-3 font-semibold text-ink-800 shadow-sm dark:border-ink-800 dark:bg-ink-900 dark:text-ink-100"
              >
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-600 text-xs font-extrabold text-white">
                  {i + 1}
                </span>
                {m}
              </li>
            ))}
          </ol>
        </section>
      )}

      {keyConcepts.length > 0 && (
        <section aria-label="Key concepts" className="mt-10">
          <h2 className="text-2xl font-extrabold tracking-tight text-ink-900 dark:text-ink-50">
            Key concepts
          </h2>
          <ul className="mt-3 flex flex-wrap gap-1.5">
            {keyConcepts.map((c) => (
              <li
                key={c}
                className="rounded-full bg-teal-50 px-3 py-1 text-sm font-semibold text-teal-800 dark:bg-teal-950 dark:text-teal-200"
              >
                {c}
              </li>
            ))}
          </ul>
        </section>
      )}

      {keyTerms.length > 0 && (
        <section aria-label="Key terms" className="mt-10">
          <h2 className="text-2xl font-extrabold tracking-tight text-ink-900 dark:text-ink-50">
            Key terms
          </h2>
          <dl className="mt-4 grid gap-3 sm:grid-cols-2">
            {keyTerms.map((t) => (
              <div
                key={t.term}
                className="rounded-2xl border border-ink-100 bg-white p-4 shadow-sm dark:border-ink-800 dark:bg-ink-900"
              >
                <dt className="font-extrabold text-ink-900 dark:text-ink-50">{t.term}</dt>
                <dd className="mt-1 text-sm leading-relaxed text-ink-500">{t.definition}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      {asString(guide.studyGuide) && (
        <section aria-label="Study guide text" className="mt-10">
          <h2 className="text-2xl font-extrabold tracking-tight text-ink-900 dark:text-ink-50">
            {topic} — the study guide
          </h2>
          <StudyGuideText markdown={asString(guide.studyGuide)} />
        </section>
      )}

      {faqs.length > 0 && (
        <section aria-label="Frequently asked questions" className="mt-10">
          <h2 className="text-2xl font-extrabold tracking-tight text-ink-900 dark:text-ink-50">
            Questions about {topic}
          </h2>
          <div className="mt-4 space-y-3">
            {faqs.map((f) => (
              <div
                key={f.q}
                className="rounded-2xl border border-ink-100 bg-white p-4 shadow-sm dark:border-ink-800 dark:bg-ink-900"
              >
                <h3 className="font-extrabold text-ink-900 dark:text-ink-50">{f.q}</h3>
                <p className="mt-1 leading-relaxed text-ink-600 dark:text-ink-300">{f.a}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="mt-12 rounded-3xl bg-gradient-to-r from-brand-600 to-teal-500 p-8 text-center text-white shadow-lift">
        <h2 className="text-2xl font-extrabold tracking-tight">
          Make your own {topic} study kit
        </h2>
        <p className="mx-auto mt-2 max-w-xl text-sm leading-relaxed text-white/90 sm:text-base">
          Paste your notes or just type the topic — StudySMART builds your
          guide, practice questions and Battle Arena game in about a minute.
        </p>
        <Link
          href={makeOwnHref}
          className="mt-5 inline-block rounded-full bg-white px-6 py-3 font-extrabold text-brand-700 shadow transition hover:scale-[1.02]"
        >
          Make your own like this — free
        </Link>
      </section>

      {related.length > 0 && (
        <section aria-label="Related public guides" className="mt-12">
          <h2 className="text-2xl font-extrabold tracking-tight text-ink-900 dark:text-ink-50">
            More from the library
          </h2>
          <ul className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {related.map(({ row: r, meta: m }) => (
              <li
                key={r.id}
                className="group overflow-hidden rounded-3xl border border-ink-100 bg-white shadow-sm transition hover:border-brand-300 hover:shadow-md dark:border-ink-800 dark:bg-ink-900"
              >
                <Link href={`/browse/${browseSlug(m.title, r.id)}`} className="block">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={publicCoverPath(r)}
                    alt={`${m.title} cover`}
                    loading="lazy"
                    className="aspect-[16/9] w-full object-cover"
                  />
                  <span className="block p-4">
                    <span className="block font-extrabold leading-snug text-ink-900 group-hover:text-brand-700 dark:text-ink-50">
                      {m.title}
                    </span>
                    <span className="mt-1 block text-xs font-medium text-ink-500">
                      {r.kind === "game" ? "Battle Arena game" : "Study guide"}
                      {m.subjectLabel ? ` · ${m.subjectLabel}` : ""} ·{" "}
                      {m.questionCount} questions
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <p className="mt-10 text-sm">
        <Link className="font-bold text-brand-700 underline" href="/browse">
          ← All public study guides
        </Link>
      </p>
    </main>
  );
}
