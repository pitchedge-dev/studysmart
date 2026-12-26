import type { MetadataRoute } from "next";
import { SITE_URL, PUBLIC_PATHS, browseSlug } from "@/lib/seo";
import { browseTitleOf } from "@/lib/browseSearch";
import { loadPublicGuides } from "@/lib/browseServer";

export const revalidate = 3600;

/** Dynamic sitemap: public landing/feature pages + every item in the
 *  public Browse library (owner-published guides and games only —
 *  loadPublicGuides filters is_public explicitly). Private/admin/
 *  checkout pages never appear. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const entries: MetadataRoute.Sitemap = PUBLIC_PATHS.map((p) => ({
    url: `${SITE_URL}${p === "/" ? "" : p}`,
    changeFrequency: p === "/" || p === "/browse" || p === "/whats-new" ? "daily" : "weekly",
    priority: p === "/" ? 1 : ["/browse", "/schools", "/demo"].includes(p) ? 0.9 : p.startsWith("/features/") ? 0.8 : 0.7,
  }));
  try {
    const rows = await loadPublicGuides(1000);
    for (const row of rows) {
      entries.push({
        url: `${SITE_URL}/browse/${browseSlug(browseTitleOf(row), row.id)}`,
        lastModified: row.published_at || row.created_at,
        changeFrequency: "monthly",
        priority: 0.6,
      });
    }
  } catch {
    /* sitemap still serves public pages */
  }
  return entries;
}
