import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getSupabase } from "@/lib/supabase";
import { SITE_URL, browseSlug, idFromBrowseSlug } from "@/lib/seo";

export const revalidate = 3600;

async function loadGuide(slug: string) {
  const id = idFromBrowseSlug(slug);
  if (!id) return null;
  const sb = getSupabase();
  if (!sb) return null;
  const { data } = await sb.from("study_guides")
    .select("id, topic, guide, author_name, published_at, created_at, education_level")
    .eq("id", id).eq("is_public", true).maybeSingle();
  return data;
}
function titleOf(row: { topic: string; guide: unknown }) {
  return (row.guide as { guideTitle?: string } | null)?.guideTitle || `${row.topic} Study Guide`;
}

export async function generateMetadata({ params }: { params: { slug: string } }): Promise<Metadata> {
  const row = await loadGuide(params.slug);
  if (!row) return { title: "Study Guide | StudySMART", robots: "noindex" };
  const title = titleOf(row);
  return {
    title: `${title} | StudySMART`,
    description: `Free ${row.topic} study guide created on StudySMART — key concepts, practice questions, and hints for active-recall studying.`,
    alternates: { canonical: `/browse/${browseSlug(title, row.id)}` },
  };
}

export default async function BrowseGuidePage({ params }: { params: { slug: string } }) {
  const row = await loadGuide(params.slug);
  if (!row) notFound();
  const title = titleOf(row);
  const guide = row.guide as { summary?: string; modules?: Array<{ title?: string }> } | null;
  const modules = (guide?.modules ?? []).map((m) => m.title).filter(Boolean) as string[];
  const jsonLd = {
    "@context": "https://schema.org", "@type": "LearningResource",
    name: title, url: `${SITE_URL}/browse/${browseSlug(title, row.id)}`,
    educationalLevel: row.education_level || undefined,
    datePublished: row.published_at || row.created_at,
    isPartOf: { "@type": "WebSite", name: "StudySMART", url: SITE_URL },
    provider: { "@type": "Organization", name: "StudySMART" },
  };
  return (
    <main className="mx-auto max-w-3xl px-4 py-14 sm:px-6">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <p className="text-sm text-ink-500">Created on StudySMART{row.author_name ? ` by ${row.author_name}` : ""}</p>
      <h1 className="mt-2 text-4xl font-extrabold">{title}</h1>
      {guide?.summary && <p className="mt-4 text-lg text-ink-600 dark:text-ink-300">{guide.summary}</p>}
      {modules.length > 0 && (
        <>
          <h2 className="mt-8 text-2xl font-bold">What this guide covers</h2>
          <ul className="mt-3 list-disc space-y-1 pl-6">
            {modules.map((m) => <li key={m}>{m}</li>)}
          </ul>
        </>
      )}
      <Link href="/" className="mt-10 inline-block rounded-full bg-indigo-600 px-6 py-3 font-semibold text-white">
        Study this guide free on StudySMART
      </Link>
      <p className="mt-6 text-sm"><Link className="underline" href="/browse">← All public study guides</Link></p>
    </main>
  );
}
