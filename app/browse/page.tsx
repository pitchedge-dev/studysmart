import type { Metadata } from "next";
import Link from "next/link";
import { getSupabase } from "@/lib/supabase";
import { browseSlug } from "@/lib/seo";

export const metadata: Metadata = {
  title: "Browse Public Study Guides | StudySMART",
  description: "Public study guides created on StudySMART — active-recall guides with practice questions across every subject.",
  alternates: { canonical: "/browse" },
};
export const revalidate = 3600;

export default async function BrowsePage({ searchParams }: { searchParams: { q?: string } }) {
  let rows: Array<{ id: string; topic: string; guide: unknown }> = [];
  try {
    const sb = getSupabase();
    if (sb) {
      let query = sb.from("study_guides").select("id, topic, guide")
        .eq("is_public", true).eq("kind", "guide")
        .order("published_at", { ascending: false, nullsFirst: false }).limit(200);
      if (searchParams.q) query = query.ilike("topic", `%${searchParams.q}%`);
      rows = (await query).data ?? [];
    }
  } catch { rows = []; }
  return (
    <main className="mx-auto max-w-4xl px-4 py-14 sm:px-6">
      <h1 className="text-4xl font-extrabold">Browse Public Study Guides</h1>
      <p className="mt-3 text-ink-600 dark:text-ink-300">Guides students and teachers chose to publish on StudySMART.</p>
      {rows.length === 0 ? (
        <p className="mt-8">No public guides yet — <Link className="underline" href="/">create the first one free</Link>.</p>
      ) : (
        <ul className="mt-8 grid gap-3 sm:grid-cols-2">
          {rows.map((r) => {
            const title = (r.guide as { guideTitle?: string } | null)?.guideTitle || r.topic;
            return (
              <li key={r.id} className="rounded-xl border border-ink-100 p-4 dark:border-ink-800">
                <Link className="font-semibold underline" href={`/browse/${browseSlug(title, r.id)}`}>{title}</Link>
              </li>
            );
          })}
        </ul>
      )}
    </main>
  );
}
