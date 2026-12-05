import { NextRequest, NextResponse } from "next/server";
import {
  parseWikiSearchResponse,
  wikipediaSearchApiUrl,
  type WikiArticle,
} from "@/lib/wikiArticle";

export const maxDuration = 15;

type WikiArticleResponse = { article: WikiArticle | null };

/**
 * GET /api/wiki-article?topic=Photosynthesis
 *
 * Resolves a topic to ONE real Wikipedia article via Wikipedia's
 * public search API (no key). The link is built only from the title
 * the API itself returned — never from the typed topic — so a
 * mistyped topic can never produce a link to a page that does not
 * exist. When Wikipedia finds nothing, errors, or times out, the
 * answer is { article: null } (HTTP 200): the Video Hub simply
 * shows its search links instead. No error is ever surfaced as a
 * broken link.
 */
export async function GET(req: NextRequest): Promise<NextResponse<WikiArticleResponse>> {
  const topic = (req.nextUrl.searchParams.get("topic") ?? "").trim();
  if (!topic) return NextResponse.json({ article: null });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(wikipediaSearchApiUrl(topic), {
      signal: controller.signal,
      headers: {
        // Wikipedia asks API clients to identify themselves.
        "User-Agent": "StudySMART/1.0 (https://studysmart-tau.vercel.app; educational study app)",
        Accept: "application/json",
      },
    });
    if (!res.ok) return NextResponse.json({ article: null });
    const json: unknown = await res.json();
    return NextResponse.json({ article: parseWikiSearchResponse(json) });
  } catch {
    return NextResponse.json({ article: null });
  } finally {
    clearTimeout(timeout);
  }
}
