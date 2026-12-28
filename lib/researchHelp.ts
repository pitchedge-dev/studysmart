/**
 * Wave 116 — Research Help (Homework section).
 *
 * Aarav (Dec 28): "put a research help in the homework help
 * section." Research Help answers from REAL sources only: it
 * searches Wikipedia's public API, reads the top articles'
 * extracts, and the AI synthesis may only use those extracts,
 * citing them as [1], [2]… If no source is found it says so —
 * nothing is invented, and no source URL is ever guessed: every
 * link comes from the Wikipedia API response itself.
 */

export type ResearchSource = {
  title: string;
  url: string;
  extract: string;
};

/** Wikipedia search + intro extracts in one API call. */
export function wikipediaResearchUrl(question: string): string {
  const params = new URLSearchParams({
    action: "query",
    format: "json",
    generator: "search",
    gsrsearch: question,
    gsrlimit: "5",
    prop: "extracts|info",
    exintro: "1",
    explaintext: "1",
    exchars: "1400",
    inprop: "url",
  });
  return `https://en.wikipedia.org/w/api.php?${params.toString()}`;
}

type WikiPage = {
  index?: number;
  title?: string;
  fullurl?: string;
  extract?: string;
};

/** Parse the Wikipedia API payload into ordered, usable sources.
 *  Pages without a real URL or extract are dropped, never faked. */
export function parseWikipediaSources(payload: unknown): ResearchSource[] {
  const pages = (
    payload as { query?: { pages?: Record<string, WikiPage> } } | null
  )?.query?.pages;
  if (!pages) return [];
  return Object.values(pages)
    .filter(
      (p): p is Required<Pick<WikiPage, "title" | "fullurl" | "extract">> & WikiPage =>
        typeof p.title === "string" &&
        p.title.trim().length > 0 &&
        typeof p.fullurl === "string" &&
        p.fullurl.startsWith("https://en.wikipedia.org/") &&
        typeof p.extract === "string" &&
        p.extract.trim().length >= 80
    )
    .sort((a, b) => (a.index ?? 99) - (b.index ?? 99))
    .slice(0, 5)
    .map((p) => ({
      title: p.title.trim(),
      url: p.fullurl,
      extract: p.extract.replace(/\s+/g, " ").trim().slice(0, 1400),
    }));
}

/** Grounded synthesis prompt: sources are the only allowed facts. */
export function researchPrompt(question: string, sources: ResearchSource[]): string {
  const blocks = sources
    .map((s, i) => `[${i + 1}] ${s.title}\n${s.extract}`)
    .join("\n\n");
  return [
    `A student is researching: "${question}"`,
    "",
    "Use ONLY the numbered sources below. Every factual claim in",
    "the summary and key points must end with its source marker,",
    "like [1] or [2]. If the sources do not answer part of the",
    "question, say that plainly instead of guessing. Do not invent",
    "authors, dates, statistics or quotes that are not in the sources.",
    "",
    blocks,
  ].join("\n");
}

/** Source-evaluation checklist shown with every result — teaching
 *  the student to judge sources, not just consume them. */
export const SOURCE_CHECKLIST = [
  "Who wrote it, and are they an expert on this topic?",
  "When was it published or last updated — is it still current?",
  "Does another independent source say the same thing?",
  "Is it trying to inform you, or to sell/persuade you?",
  "Can you trace each fact back to evidence, not just opinion?",
] as const;
