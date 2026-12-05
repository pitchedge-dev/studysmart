/**
 * Citation & bibliography auto-builder (Dec 1–3 mega-spec, item 20).
 *
 * Formats a citation from source metadata the student (or the guide)
 * actually supplies — author, title, publisher, year, URL. Fields
 * that are missing are simply left out; nothing is invented to fill a
 * gap, and a source with only a title still formats as a title-only
 * citation rather than failing. Supports MLA 9, APA 7 and Chicago
 * (notes-bibliography, shortened to the bibliography form).
 *
 * This is pure formatting logic — it never fetches anything and never
 * guesses a URL, title, or date.
 */

export type CitationStyle = "mla" | "apa" | "chicago";

export type CitationSource = {
  authors?: string[];
  /** The work's title — the one field a citation needs. */
  title: string;
  /** Publisher, website, or container name. */
  publisher?: string;
  /** Publication year, as printed on the source. */
  year?: string | number;
  /** URL, only when the source actually has one. */
  url?: string;
  /** Date the student accessed it (for web sources), e.g. "4 Dec. 2026". */
  accessed?: string;
};

export const CITATION_STYLES: Array<{ id: CitationStyle; label: string }> = [
  { id: "mla", label: "MLA (9th ed.)" },
  { id: "apa", label: "APA (7th ed.)" },
  { id: "chicago", label: "Chicago (17th ed.)" },
];

/** "Ada Lovelace" → "Lovelace, Ada" for MLA/Chicago; APA uses initials. */
function surnameFirst(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length < 2) return name.trim();
  return `${parts[parts.length - 1]}, ${parts.slice(0, -1).join(" ")}`;
}

function apaAuthor(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length < 2) return name.trim();
  const initials = parts
    .slice(0, -1)
    .map((p) => `${p[0]}.`)
    .join(" ");
  return `${parts[parts.length - 1]}, ${initials}`;
}

function joinAuthors(authors: string[] | undefined, format: (n: string) => string, lastJoiner: string): string {
  if (!authors || authors.length === 0) return "";
  const formatted = authors.map(format);
  if (formatted.length === 1) return formatted[0];
  if (formatted.length === 2) return `${formatted[0]} ${lastJoiner} ${formatted[1]}`;
  return `${formatted.slice(0, -1).join(", ")}, ${lastJoiner} ${formatted[formatted.length - 1]}`;
}

/** Format one source as a citation in the chosen style. */
export function formatCitation(source: CitationSource, style: CitationStyle): string {
  const title = source.title.trim();
  const year = source.year !== undefined && source.year !== "" ? String(source.year).trim() : "";
  const publisher = (source.publisher ?? "").trim();
  const url = (source.url ?? "").trim();
  const accessed = (source.accessed ?? "").trim();

  if (style === "mla") {
    const author = joinAuthors(source.authors, surnameFirst, "and");
    const parts: string[] = [];
    if (author) parts.push(`${author}.`);
    parts.push(`"${title}."`);
    if (publisher) parts.push(`${publisher},`);
    if (year) parts.push(`${year}.`);
    if (url) parts.push(url + ".");
    if (accessed) parts.push(`Accessed ${accessed}.`);
    return parts.join(" ");
  }

  if (style === "apa") {
    const author = joinAuthors(source.authors, apaAuthor, "&");
    const parts: string[] = [];
    if (author) parts.push(`${author}`);
    if (year) parts.push(`(${year}).`);
    parts.push(`${title}.`);
    if (publisher) parts.push(`${publisher}.`);
    if (url) parts.push(url);
    return parts.join(" ");
  }

  // Chicago bibliography form.
  const author = joinAuthors(source.authors, surnameFirst, "and");
  const parts: string[] = [];
  if (author) parts.push(`${author}.`);
  parts.push(`"${title}."`);
  if (publisher) parts.push(`${publisher},`);
  if (year) parts.push(`${year}.`);
  if (url) parts.push(`${url}.`);
  if (accessed) parts.push(`Accessed ${accessed}.`);
  return parts.join(" ");
}

/** Format a whole bibliography: one citation per line, in source order. */
export function formatBibliography(sources: CitationSource[], style: CitationStyle): string {
  return sources
    .filter((s) => s.title && s.title.trim().length > 0)
    .map((s) => formatCitation(s, style))
    .join("\n");
}
