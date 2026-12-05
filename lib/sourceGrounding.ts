/**
 * Strict source grounding / citations (Dec 1–3 mega-spec, item 8).
 *
 * Every concept in a guide should be traceable to the material the
 * student supplied: when files were uploaded, each concept carries a
 * `sourceRef` naming the file it came from (see
 * lib/guideSchema.ts ConceptSchema). This module is the honest
 * accounting for that: how much of the guide is actually cited, and
 * which concepts are not — so the UI can flag uncited claims instead
 * of presenting the whole guide as fully sourced.
 *
 * It never invents a source: a concept with no sourceRef is listed as
 * uncited, and a guide built from typed text only (no files) is
 * reported as "no uploaded sources" rather than given fake citations.
 *
 * Pure logic, no imports, unit tested in lib/batch1.test.ts.
 */

export type CitationCoverage = {
  /** Concepts in the guide. */
  total: number;
  /** Concepts carrying a sourceRef. */
  cited: number;
  /** Concepts with no sourceRef — flagged in the UI as uncited. */
  uncited: number;
  /** Titles of the uncited concepts (for the flag list). */
  uncitedTitles: string[];
  /** True when files were uploaded for this guide. */
  hasUploadedSources: boolean;
  /** Honest one-line summary, or null when there is nothing to flag. */
  note: string | null;
};

/** Prompt text for /api/generate: cite the student's own material. */
export function sourceGroundingPrompt(hasUploadedFiles: boolean): string {
  if (!hasUploadedFiles) {
    return (
      `SOURCE GROUNDING — this guide is built from the student's typed notes: every fact must ` +
      `come from those notes or from the topic itself as the student stated it. Never invent a ` +
      `fact, a study, a statistic, or a source the student did not supply.`
    );
  }
  return (
    `SOURCE GROUNDING — the student uploaded files: every concept MUST name the file it was ` +
    `taken from in its sourceRef field (the exact file name as uploaded). Every fact in the ` +
    `guide must come from the uploaded material or the student's notes — never invent a fact, ` +
    `a study, a statistic, or a source the student did not supply. A concept that cannot be ` +
    `traced to an uploaded file must say so honestly instead of citing a file it did not ` +
    `come from.`
  );
}

export function citationCoverage(
  guide: {
    modules?: Array<{
      concepts?: Array<{ title?: string; sourceRef?: string }>;
    }>;
    givenResources?: Array<{ name?: string }>;
  } | null | undefined
): CitationCoverage {
  const empty: CitationCoverage = {
    total: 0,
    cited: 0,
    uncited: 0,
    uncitedTitles: [],
    hasUploadedSources: false,
    note: null,
  };
  if (!guide) return empty;
  const hasUploadedSources = (guide.givenResources ?? []).length > 0;
  const uncitedTitles: string[] = [];
  let total = 0;
  let cited = 0;
  for (const mod of guide.modules ?? []) {
    for (const concept of mod.concepts ?? []) {
      total++;
      if (concept.sourceRef && concept.sourceRef.trim().length > 0) cited++;
      else uncitedTitles.push(concept.title?.trim() || "Untitled concept");
    }
  }
  const uncited = total - cited;
  let note: string | null = null;
  if (total > 0 && hasUploadedSources && uncited > 0) {
    note =
      `${uncited} of ${total} concepts aren't traced to an uploaded file — ` +
      `those claims come from the model's knowledge of the topic, not from your material. ` +
      `Check them against your notes.`;
  } else if (total > 0 && !hasUploadedSources) {
    note = null; // Typed notes only: nothing uploaded to cite, so no flag.
  }
  return { total, cited, uncited, uncitedTitles, hasUploadedSources, note };
}
