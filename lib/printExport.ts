/**
 * Printable / Notability PDF export CSS (Wave 43 Job E) — shared by
 * the worksheet export (components/WorksheetSection.tsx) and the
 * assignment export (components/AssignmentBuilder.tsx), which each
 * used to carry their own one-line style string.
 *
 * The rule (user, Dec 12): an exported question is NEVER split from
 * its blank show-your-work box across a page break. The old CSS had
 * only the legacy `page-break-inside: avoid` on `.q`, no @page
 * margins (so the browser's own margins plus the body's 32px/24px
 * padding shrank the printable area unpredictably), no orphans/
 * widows control, and multi-part questions were one giant `.q` —
 * taller than a page, the browser had to split it somewhere, and it
 * split between a part prompt and its work lines.
 *
 * Now: every question is a `.q` unit and every part/option block a
 * `.q-part` unit, both `break-inside: avoid` (modern + legacy
 * property), the work lines live in a `.work` box that also avoids
 * breaking, headings keep with the next block, images cannot split,
 * and @page sets real margins so pagination is the same in the
 * print dialog, Save-as-PDF, and Notability. A single unit taller
 * than a full page still has to break somewhere — that is a
 * physical limit of paper, and the orphans/widows rules keep at
 * least two lines with the prompt when it happens.
 */

export const PRINT_EXPORT_CSS = [
  "@page{margin:18mm 16mm}",
  "body{font-family:system-ui,sans-serif;color:#111;margin:0;padding:0}",
  "h1{font-size:20px;break-after:avoid;page-break-after:avoid}",
  "h2{font-size:17px;margin-top:32px;break-after:avoid;page-break-after:avoid}",
  "p{orphans:2;widows:2}",
  ".meta{color:#666;font-size:14px}",
  // One question + its show-your-work box: never split across pages.
  ".q{margin:0 0 20px;break-inside:avoid;page-break-inside:avoid}",
  // One part of a multi-part question + its work lines: same rule,
  // so a long multi-part question breaks BETWEEN parts, never
  // between a part prompt and its blank lines.
  ".q-part{break-inside:avoid;page-break-inside:avoid}",
  ".work{break-inside:avoid;page-break-inside:avoid}",
  ".line{border-bottom:1px solid #ccc;height:24px}",
  ".opts{list-style-type:lower-alpha;break-inside:avoid;page-break-inside:avoid}",
  ".src{color:#888;font-size:12px}",
  ".note{color:#666;font-size:13px}",
  ".key{color:#047857;font-size:14px}",
  ".key-section{break-before:page;page-break-before:always}",
  "table{border-collapse:collapse;break-inside:avoid;page-break-inside:avoid}",
  "td{padding:4px 16px 4px 0}",
  "img{max-width:100%;break-inside:avoid;page-break-inside:avoid}",
].join("");

/** Escape text for the standalone print document. */
export function escapePrintHtml(s: string): string {
  return (s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** The blank show-your-work box: ruled lines in one unbreakable unit. */
export function workLinesHtml(count: number): string {
  const lines = Array.from({ length: Math.max(0, count) }, () =>
    '<div class="line">&nbsp;</div>'
  ).join("");
  return `<div class="work">${lines}</div>`;
}

/** Wrap export body HTML in the standalone print document. */
export function printExportDocument(title: string, bodyHtml: string): string {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapePrintHtml(title)}</title><style>${PRINT_EXPORT_CSS}</style></head><body>${bodyHtml}</body></html>`;
}
