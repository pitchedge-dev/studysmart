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
    `come from. Text read from photos is grouped under "--- Read from photos: <names> ---" ` +
    `headers that map each photo to its real upload-order label, e.g. [Page 3] "notes.jpg": ` +
    `cite "[Page 3]" (or "[Uploaded Note #3]") ONLY when the concept clearly comes from that ` +
    `page's group; never cite the first page for concepts taken from other pages — when the ` +
    `exact page is not clear, cite "your uploaded photos" collectively instead of guessing. ` +
    `Synthesise across pages in logical learning order (not necessarily upload order), ` +
    `merging overlapping/duplicate material from different photos into one concept cited ` +
    `to the earliest page it clearly appears on.`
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

/**
 * Inline fact-to-source link (Wave 3, item b): the exact uploaded
 * file a concept was taken from, read from its own sourceRef — or
 * null when it carries none. Never a guessed source: null means the
 * concept is uncited, and the UI flags it as such instead of showing
 * a source that does not exist.
 */
export function conceptSourceRef(
  concept: { sourceRef?: string } | null | undefined
): string | null {
  const ref = concept?.sourceRef?.trim();
  return ref ? ref : null;
}

/** The honest collective attribution for a multi-file guide. */
export function collectiveSourceLabel(
  resources: Array<{ kind?: string }>
): string {
  const photos = resources.filter((r) => r.kind === "image").length;
  if (photos === resources.length && photos > 0) {
    return `your ${photos} uploaded photo${photos === 1 ? "" : "s"}`;
  }
  return `your ${resources.length} uploaded file${resources.length === 1 ? "" : "s"}`;
}

/**
 * Normalise concept sourceRefs against the real uploaded resources
 * (Wave 42: a 33-photo guide cited "notes-001.jpg" on EVERY
 * concept — the model grabbed the first filename it saw, and
 * chunked photo extraction gives no per-photo boundaries, so that
 * attribution was not knowable). Deterministic honesty rules:
 *
 * - A ref naming a real uploaded file is kept — unless EVERY cited
 *   concept names the SAME single file while several were uploaded,
 *   which is the first-filename grab, not tracing: those become the
 *   collective label ("your 33 uploaded photos").
 * - A ref naming no uploaded file (invented/guessed name) becomes
 *   the collective label when resources exist — never shown as a
 *   real file. The generic collective wording itself is kept.
 * - With ≤1 resource, or no resources, refs are untouched.
 * Returns new module objects; the input is never mutated.
 */
export function normalizeConceptSourceRefs<
  M extends { concepts?: Array<{ sourceRef?: string }> },
>(
  modules: M[] | null | undefined,
  resources: Array<{ name?: string; kind?: string }> | null | undefined
): M[] {
  const mods = modules ?? [];
  const res = resources ?? [];
  if (res.length <= 1) return mods;
  const names = new Set(
    res.map((r) => r.name?.trim()).filter((n): n is string => Boolean(n))
  );
  const collective = collectiveSourceLabel(res);
  const citedRefs: string[] = [];
  for (const mod of mods) {
    for (const concept of mod.concepts ?? []) {
      const ref = concept.sourceRef?.trim();
      if (ref) citedRefs.push(ref);
    }
  }
  const pageRef = (ref: string): number | null => {
    const m = ref.match(/^\[(?:Page|Uploaded Note #)\s*(\d+)\]$/i);
    return m ? Number(m[1]) : null;
  };
  const singleFileGrab =
    citedRefs.length >= 2 &&
    new Set(citedRefs).size === 1 &&
    (names.has(citedRefs[0]) || pageRef(citedRefs[0]) !== null);
  return mods.map((mod) => ({
    ...mod,
    concepts: (mod.concepts ?? []).map((concept) => {
      const ref = concept.sourceRef?.trim();
      if (!ref) return concept;
      if (singleFileGrab) return { ...concept, sourceRef: collective };
      const page = pageRef(ref);
      if (page !== null) {
        // Real page label within the uploaded set: keep. A page
        // number beyond what was uploaded was invented: collective.
        return page >= 1 && page <= res.length
          ? concept
          : { ...concept, sourceRef: collective };
      }
      if (names.size > 0 && !names.has(ref) && ref !== collective) {
        return { ...concept, sourceRef: collective };
      }
      return concept;
    }),
  }));
}

/**
 * Roast My Essay rubric block (Wave 3, item a): the prompt text a
 * pasted rubric adds to the roast. Empty when no rubric was pasted,
 * so the no-rubric prompt — and behaviour — is exactly as before.
 * A rubric is student-supplied grounding material, like an uploaded
 * file: the critique must judge against the rubric's own criteria
 * and standards, never generic ones, and the criterion names in the
 * returned scores come from the rubric itself — so the critique
 * references the rubric criteria it was graded against.
 */
export function roastEssayRubricBlock(rubric: string | undefined): string {
  const text = rubric?.trim();
  if (!text) return "";
  return (
    `The student's rubric — grade against THESE criteria, not generic ` +
    `ones: use the rubric's own criterion names in "scores" and judge ` +
    `each one against the standard the rubric states. The rubric:\n` +
    `${text.slice(0, 4000)}\n`
  );
}
