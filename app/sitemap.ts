import type { MetadataRoute } from "next";
import { SITE_URL, PUBLIC_PATHS, browseSlug } from "@/lib/seo";
import { getSupabase } from "@/lib/supabase";

export const revalidate = 3600;

/** Dynamic sitemap: public landing/feature pages + every publicly
 * published Browse guide. Private/admin/checkout pages never appear. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const entries: MetadataRoute.Sitemap = PUBLIC_PATHS.map((p) => ({
    url: `${SITE_URL}${p === "/" ? "" : p}`,
    changeFrequency: p === "/" ? "daily" : "weekly",
    priority: p === "/" ? 1 : 0.8,
  }));
  try {
    const sb = getSupabase();
    if (sb) {
      const { data } = await sb.from("study_guides")
        .select("id, topic, guide, published_at, created_at")
        .eq("is_public", true).eq("kind", "guide")
        .order("published_at", { ascending: false, nullsFirst: false })
        .limit(1000);
      for (const row of data ?? []) {
        const title = (row.guide as { guideTitle?: string } | null)?.guideTitle || row.topic || "Study Guide";
        entries.push({
          url: `${SITE_URL}/browse/${browseSlug(title, row.id)}`,
          lastModified: row.published_at || row.created_at,
          changeFrequency: "monthly", priority: 0.6,
        });
      }
    }
  } catch { /* sitemap still serves public pages */ }
  return entries;
}
