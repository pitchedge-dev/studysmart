import { NextResponse } from "next/server";
import { cleanTopicForImage, conceptForTopic, isRelevantArticle } from "@/lib/autoImage";

/**
 * Wave 58 auto-image reset: resolves a topic to a real, curated
 * Wikipedia lead image (free, no key/card) and 302-redirects to the
 * Wikimedia thumbnail. 404 when no relevant image exists — the
 * client (AutoCover) then shows the designed SVG cover. Results are
 * cached in-process and via Cache-Control, so a page of cards costs
 * at most one Wikipedia lookup per distinct topic, then CDN hits.
 * Replaces Pollinations, whose anonymous 1-image/45s/network limit
 * meant most v4 covers never generated (measured Dec 26: HTTP 402).
 */

const cache = new Map<string, string | null>();
const UA = "StudySMART/1.0 (educational app; topic cover images)";

async function fetchJson(url: string): Promise<unknown> {
  const res = await fetch(url, {
    headers: { "User-Agent": UA, Accept: "application/json" },
    signal: AbortSignal.timeout(4500),
    next: { revalidate: 86400 },
  });
  if (!res.ok) throw new Error(`upstream ${res.status}`);
  return res.json();
}

async function resolveCover(title: string): Promise<string | null> {
  const concept = conceptForTopic(title);
  const curated = concept !== cleanTopicForImage(title);
  // Exact article first (Wave 110): search ranked "Probability density"
  // above "Density" for a Density guide — wrong cover. The concept
  // article itself is the intended visual when it has a lead image.
  try {
    const summary = (await fetchJson(
      `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(concept.replace(/ /g, "_"))}`
    )) as { thumbnail?: { source?: string; width?: number }; type?: string };
    const thumb = summary.thumbnail?.source?.split("?")[0];
    if (thumb && summary.type !== "disambiguation" && (summary.thumbnail?.width ?? 0) >= 200) return thumb;
  } catch { /* fall through to search */ }
  // Search first (handles plurals/synonyms), then take the lead image.
  const search = (await fetchJson(
    "https://en.wikipedia.org/w/api.php?" +
      new URLSearchParams({
        action: "query",
        format: "json",
        list: "search",
        srsearch: concept,
        srlimit: "3",
      }).toString()
  )) as { query?: { search?: Array<{ title: string }> } };
  const hits = search.query?.search ?? [];
  for (const hit of hits) {
    // Relevance gate: a search hit that shares no content token with
    // the topic/concept is an off-topic image waiting to happen.
    if (!curated && !isRelevantArticle(title, hit.title)) continue;
    if (curated && !isRelevantArticle(concept, hit.title)) continue;
    try {
      const summary = (await fetchJson(
        `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(hit.title.replace(/ /g, "_"))}`
      )) as { thumbnail?: { source?: string; width?: number } };
      const thumb = summary.thumbnail?.source?.split("?")[0];
      if (thumb && (summary.thumbnail?.width ?? 0) >= 200) return thumb;
    } catch {
      // try next hit
    }
  }
  return null;
}

export async function GET(req: Request) {
  const title = new URL(req.url).searchParams.get("title")?.slice(0, 120) ?? "";
  if (!title.trim()) return NextResponse.json({ error: "title required" }, { status: 400 });
  const key = title.toLowerCase();
  let url = cache.get(key);
  if (url === undefined) {
    try {
      url = await resolveCover(title);
    } catch {
      url = null; // upstream hiccup: SVG fallback now, retry next day via cache headers
    }
    if (cache.size > 2000) cache.clear();
    cache.set(key, url);
  }
  if (!url) {
    return NextResponse.json(
      { error: "no relevant image" },
      { status: 404, headers: { "Cache-Control": "public, s-maxage=86400, stale-while-revalidate=604800" } }
    );
  }
  return NextResponse.redirect(url, {
    status: 302,
    headers: { "Cache-Control": "public, s-maxage=604800, stale-while-revalidate=2592000" },
  });
}
