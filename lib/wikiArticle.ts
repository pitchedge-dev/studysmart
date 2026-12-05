/**
 * Wikipedia article resolver (Dec 5, Wave 1 gap closure).
 *
 * THE GAP: the Video Hub's "Read More" links were search/browse
 * URLs only — never a direct article — because no article URL had
 * been verified for the topic. Wikipedia's public search API needs
 * no key, so the topic can now be resolved to a real article:
 * the API returns the actual matching article title, and the link
 * is built from THAT title — never from the student's typed words,
 * so a mistyped topic can never produce a link to a page that
 * does not exist.
 *
 * HONESTY RULES:
 * - The URL is built only from a title the Wikipedia API itself
 *   returned for this topic. If the API finds nothing, errors, or
 *   returns no title, there is no article link at all — the search
 *   links stay, and nothing is invented.
 * - Pure functions only (no network here) so the logic test can
 *   pin every rule without a browser; the fetch lives in
 *   app/api/wiki-article/route.ts.
 */

export type WikiArticle = {
  title: string;
  url: string;
};

/** Canonical article URL for a Wikipedia page title. */
export function wikipediaArticleUrl(title: string): string {
  const clean = title.trim().replace(/ /g, "_");
  return `https://en.wikipedia.org/wiki/${encodeURIComponent(clean)}`;
}

/**
 * Wikipedia search API URL for a topic (action=query, list=search,
 * one best match). The `origin=*` param is harmless server-side
 * and keeps the same URL usable from a browser if ever needed.
 */
export function wikipediaSearchApiUrl(topic: string): string {
  const params = new URLSearchParams({
    action: "query",
    format: "json",
    list: "search",
    srsearch: topic.trim(),
    srlimit: "1",
    origin: "*",
  });
  return `https://en.wikipedia.org/w/api.php?${params.toString()}`;
}

/**
 * Parse a Wikipedia search-API response into the best-matching
 * article, or null when there is none. Only the API-returned title
 * is trusted — a response with no search results yields null, and
 * malformed shapes degrade to null instead of throwing.
 */
export function parseWikiSearchResponse(json: unknown): WikiArticle | null {
  if (typeof json !== "object" || json === null) return null;
  const query = (json as Record<string, unknown>).query;
  if (typeof query !== "object" || query === null) return null;
  const search = (query as Record<string, unknown>).search;
  if (!Array.isArray(search) || search.length === 0) return null;
  const first = search[0] as Record<string, unknown> | null;
  if (!first || typeof first.title !== "string" || first.title.trim() === "") {
    return null;
  }
  const title = first.title.trim();
  return { title, url: wikipediaArticleUrl(title) };
}
