/**
 * Brain Dump Pocket Cram Sheet (Wave 43 Job M).
 *
 * "Build My Pocket Cram Sheet" compiles a printable half-page from
 * ONLY two real sources, nothing invented:
 *
 * 1. The yellow blind spots — the `missingPoints` of the student's
 *    own Brain Dump AI grade (BrainDumpGradeResult in
 *    components/GuideSlots.tsx, graded against the guide's concepts
 *    from lib/brainDump.ts brainDumpConceptsForGuide). Covered points
 *    and misconceptions are NOT blind spots and never appear here.
 *    A point the grade also listed as covered is dropped (it was not
 *    missed). Where a missed point names one of the guide's own
 *    concepts, that concept's real definition/formula is attached as
 *    the detail line — taken verbatim from the guide, never written
 *    by this code.
 *
 * 2. The top 3 Pinned Formulas — AUDIT (Dec 12): the pinned feature
 *    is "Pin to top" in components/GuideSlots.tsx: the student pins
 *    guide concepts by title, stored per guide in localStorage as
 *    `studysmart-pins:<guideKey>` (a JSON string[] in pin order).
 *    There is no separate pinned-formula store and no formula text
 *    in the pin record itself, so a pinned formula here = a pinned
 *    concept title resolved against the guide's own concepts
 *    ({title, definition}, where definition is the concept's
 *    formulaOrDefinition). The first 3 pins, in the order the
 *    student pinned them. Fewer than 3 pinned (or a pin whose
 *    concept carries no formula text) is shown as-is — this code
 *    never pads the list with unpinned concepts or invented
 *    formulas.
 *
 * Pure compilation + text/print rendering in the top half (no
 * browser APIs, pinned by lib/pocketCramSheet.test.ts); the storage
 * wrappers at the bottom follow the existing per-guide save path
 * (GuideExtras' `studysmart-guide-extras:<guideKey>:<slot>`
 * localStorage slots — the same place brain dumps themselves are
 * saved), so "Save to guide" needs no migration and no new table.
 * Job E is building blind-spot persistence in parallel; this module
 * deliberately builds only on the existing grade/concept shapes so
 * E can feed persisted blind spots into compilePocketCramSheet's
 * `missingPoints` unchanged.
 */

export type PocketCramConcept = {
  title: string;
  /** The guide concept's formulaOrDefinition, when it has one. */
  definition?: string;
};

export type PocketCramBlindSpot = {
  /** The missed point, exactly as the Brain Dump grade named it. */
  text: string;
  /** The guide's own definition/formula for the named concept,
   *  when the missed point names a concept in this guide. */
  detail?: string;
};

export type PocketCramPinnedFormula = {
  /** The pinned concept's title, as pinned. */
  title: string;
  /** The guide's own formula/definition for that concept, when the
   *  guide carries one. Absent = shown title-only, never invented. */
  formula?: string;
};

export type PocketCramSheet = {
  guideTitle: string;
  blindSpots: PocketCramBlindSpot[];
  pinnedFormulas: PocketCramPinnedFormula[];
  /** True when the grade named no missed points at all — the UI
   *  shows the honest "nothing missed" card instead of a sheet of
   *  blind spots. */
  nothingMissed: boolean;
};

export const MAX_PINNED_FORMULAS = 3;

function normalize(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, " ");
}

function cleanStrings(values: readonly unknown[] | null | undefined): string[] {
  if (!Array.isArray(values)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    if (typeof value !== "string") continue;
    const text = value.trim();
    if (!text) continue;
    const key = normalize(text);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(text);
  }
  return out;
}

function cleanConcepts(
  concepts: readonly PocketCramConcept[] | null | undefined
): PocketCramConcept[] {
  if (!Array.isArray(concepts)) return [];
  const out: PocketCramConcept[] = [];
  for (const concept of concepts) {
    if (!concept || typeof concept.title !== "string") continue;
    const title = concept.title.trim();
    if (!title) continue;
    const definition =
      typeof concept.definition === "string" && concept.definition.trim()
        ? concept.definition.trim()
        : undefined;
    out.push(definition ? { title, definition } : { title });
  }
  return out;
}

/**
 * The guide concept a missed point names, if any: an exact title
 * match, or the point opening with the concept title ("Stomata —
 * pores that…", "Stomata: …"). No fuzzy matching — a wrong detail
 * line is worse than none.
 */
function conceptNamedBy(
  missedPoint: string,
  concepts: PocketCramConcept[]
): PocketCramConcept | undefined {
  const point = normalize(missedPoint);
  return concepts.find((concept) => {
    const title = normalize(concept.title);
    return (
      point === title ||
      point.startsWith(`${title} —`) ||
      point.startsWith(`${title} -`) ||
      point.startsWith(`${title}:`)
    );
  });
}

/**
 * Compile the sheet. Selection is the whole contract:
 * - blind spots = the grade's missingPoints only (deduped, blanks
 *   dropped, anything also listed as covered dropped);
 * - pinned formulas = the first MAX_PINNED_FORMULAS pinned titles,
 *   in pin order, deduped, resolved against the guide's concepts;
 * - nothing else from the grade or the guide is pulled in.
 */
export function compilePocketCramSheet(input: {
  guideTitle?: string | null;
  /** The Brain Dump grade's missingPoints — the yellow blind spots. */
  missingPoints?: readonly string[] | null;
  /** The grade's keyPointsCovered, only to exclude contradictions. */
  keyPointsCovered?: readonly string[] | null;
  /** The guide's own concepts (title + formulaOrDefinition). */
  concepts?: readonly PocketCramConcept[] | null;
  /** Pinned concept titles in pin order (studysmart-pins:<guideKey>). */
  pinnedTitles?: readonly string[] | null;
}): PocketCramSheet {
  const concepts = cleanConcepts(input.concepts);
  const covered = new Set(cleanStrings(input.keyPointsCovered).map(normalize));

  const blindSpots: PocketCramBlindSpot[] = cleanStrings(input.missingPoints)
    .filter((point) => !covered.has(normalize(point)))
    .map((point) => {
      const concept = conceptNamedBy(point, concepts);
      return concept?.definition
        ? { text: point, detail: concept.definition }
        : { text: point };
    });

  const pinnedFormulas: PocketCramPinnedFormula[] = cleanStrings(
    input.pinnedTitles
  )
    .slice(0, MAX_PINNED_FORMULAS)
    .map((title) => {
      const concept = concepts.find(
        (c) => normalize(c.title) === normalize(title)
      );
      return concept?.definition
        ? { title, formula: concept.definition }
        : { title };
    });

  return {
    guideTitle:
      typeof input.guideTitle === "string" && input.guideTitle.trim()
        ? input.guideTitle.trim()
        : "Study guide",
    blindSpots,
    pinnedFormulas,
    nothingMissed: blindSpots.length === 0,
  };
}

// ---------------------------------------------------------------------------
// Rendering: plain text (download) and a standalone print document.
// ---------------------------------------------------------------------------

/** The sheet as plain text/Markdown — the Download button's file. */
export function pocketCramSheetToText(sheet: PocketCramSheet): string {
  const lines: string[] = [
    `# Pocket Cram Sheet — ${sheet.guideTitle}`,
    "",
    "## Blind spots from my Brain Dump",
    "",
  ];
  if (sheet.nothingMissed) {
    lines.push(
      "Nothing missed — my Brain Dump covered every key point the check looked for.",
      ""
    );
  } else {
    for (const spot of sheet.blindSpots) {
      lines.push(`- ${spot.text}`);
      if (spot.detail) lines.push(`  ${spot.detail}`);
    }
    lines.push("");
  }
  lines.push("## My pinned formulas", "");
  if (sheet.pinnedFormulas.length === 0) {
    lines.push(
      "No pinned formulas yet — pin a concept to the top of the guide and it will show up here.",
      ""
    );
  } else {
    for (const pinned of sheet.pinnedFormulas) {
      lines.push(
        pinned.formula
          ? `- ${pinned.title}: ${pinned.formula}`
          : `- ${pinned.title}`
      );
    }
    lines.push("");
  }
  return lines.join("\n");
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Scoped print CSS for the sheet (Job E owns the global print CSS;
 * this is only the .pocket-cram-sheet rules): large type, half-page
 * width, and no blind spot / formula ever split across a page break.
 */
export const POCKET_CRAM_PRINT_CSS = `
.pocket-cram-sheet{font-family:system-ui,-apple-system,sans-serif;color:#111;max-width:7.5in;margin:0 auto;padding:24px}
.pocket-cram-sheet h1{font-size:26px;margin:0 0 4px}
.pocket-cram-sheet h2{font-size:19px;margin:22px 0 8px}
.pocket-cram-sheet .pocket-cram-meta{color:#555;font-size:15px;margin:0}
.pocket-cram-sheet ul{list-style:none;margin:0;padding:0}
.pocket-cram-sheet li{font-size:19px;line-height:1.45;margin:0 0 12px;padding:10px 14px;border-radius:10px;break-inside:avoid;page-break-inside:avoid}
.pocket-cram-sheet li.pocket-cram-blind-spot{background:#fef9c3;border:1px solid #fde047}
.pocket-cram-sheet li.pocket-cram-pinned{background:#eef2ff;border:1px solid #c7d2fe}
.pocket-cram-sheet .pocket-cram-detail{display:block;font-size:17px;color:#333;margin-top:4px}
.pocket-cram-sheet .pocket-cram-empty{font-size:18px;line-height:1.5;padding:12px 14px;border-radius:10px;background:#ecfdf5;border:1px solid #6ee7b7;break-inside:avoid;page-break-inside:avoid}
@media print{
  @page{margin:0.5in}
  /* Half-page by design (large type, short list); a long blind-spot
     list flows onto the next page rather than being clipped. */
  .pocket-cram-sheet{padding:0}
  .pocket-cram-sheet li,.pocket-cram-sheet .pocket-cram-empty{break-inside:avoid;page-break-inside:avoid}
  .pocket-cram-sheet li.pocket-cram-blind-spot,.pocket-cram-sheet li.pocket-cram-pinned,.pocket-cram-sheet .pocket-cram-empty{-webkit-print-color-adjust:exact;print-color-adjust:exact}
}
`.trim();

/**
 * A clean standalone print document holding only the sheet — the
 * WorksheetSection pattern: open it in a new window and print, so
 * "Save as PDF" produces the half-page PDF that opens in
 * Notability. There is no direct Notability upload from the browser
 * and the UI says so.
 */
export function pocketCramSheetPrintHtml(sheet: PocketCramSheet): string {
  const blindSpots = sheet.nothingMissed
    ? `<p class="pocket-cram-empty">Nothing missed — your Brain Dump covered every key point the check looked for. No blind spots to cram.</p>`
    : `<ul>${sheet.blindSpots
        .map(
          (spot) =>
            `<li class="pocket-cram-blind-spot">${escapeHtml(spot.text)}${
              spot.detail
                ? `<span class="pocket-cram-detail">${escapeHtml(spot.detail)}</span>`
                : ""
            }</li>`
        )
        .join("")}</ul>`;
  const pinned =
    sheet.pinnedFormulas.length === 0
      ? `<p class="pocket-cram-empty">No pinned formulas yet — pin a concept to the top of the guide and it will show up here.</p>`
      : `<ul>${sheet.pinnedFormulas
          .map(
            (formula) =>
              `<li class="pocket-cram-pinned"><strong>${escapeHtml(formula.title)}</strong>${
                formula.formula
                  ? `<span class="pocket-cram-detail">${escapeHtml(formula.formula)}</span>`
                  : ""
              }</li>`
          )
          .join("")}</ul>`;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Pocket Cram Sheet — ${escapeHtml(sheet.guideTitle)}</title><style>${POCKET_CRAM_PRINT_CSS}</style></head><body><main class="pocket-cram-sheet"><h1>Pocket Cram Sheet</h1><p class="pocket-cram-meta">${escapeHtml(sheet.guideTitle)} — only what my Brain Dump missed, plus my pinned formulas.</p><h2>Blind spots</h2>${blindSpots}<h2>My pinned formulas</h2>${pinned}</main></body></html>`;
}

// ---------------------------------------------------------------------------
// Browser storage — the existing per-guide save path.
// ---------------------------------------------------------------------------

type StorageLike = Pick<Storage, "getItem" | "setItem">;

function resolveStorage(storage?: StorageLike): StorageLike | null {
  return storage ?? (typeof window === "undefined" ? null : window.localStorage);
}

/** Where GuideSlots' "Pin to top" stores pinned concept titles. */
export function pinnedTitlesStorageKey(guideKey: string | null): string {
  return `studysmart-pins:${guideKey ?? "session"}`;
}

/** The student's real pinned concept titles for this guide, pin order. */
export function loadPinnedTitles(
  guideKey: string | null,
  storage?: StorageLike
): string[] {
  const store = resolveStorage(storage);
  if (!store) return [];
  try {
    const raw = store.getItem(pinnedTitlesStorageKey(guideKey));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? cleanStrings(parsed) : [];
  } catch {
    return [];
  }
}

/**
 * "Save to guide": the same per-guide localStorage slot family the
 * guide extras already use (`studysmart-guide-extras:<guideKey>:…`,
 * e.g. `:brain-dumps`), so the sheet lives with the guide on this
 * device with no migration.
 */
export function pocketCramSheetStorageKey(guideKey: string | null): string {
  return `studysmart-guide-extras:${guideKey ?? "session"}:pocket-cram-sheet`;
}

export type SavedPocketCramSheet = {
  sheet: PocketCramSheet;
  savedAt: string;
};

export function savePocketCramSheetToGuide(
  guideKey: string | null,
  sheet: PocketCramSheet,
  storage?: StorageLike,
  now: Date = new Date()
): SavedPocketCramSheet | null {
  const store = resolveStorage(storage);
  if (!store) return null;
  const saved: SavedPocketCramSheet = { sheet, savedAt: now.toISOString() };
  try {
    store.setItem(pocketCramSheetStorageKey(guideKey), JSON.stringify(saved));
    return saved;
  } catch {
    // Storage full/blocked — report the failure, never claim saved.
    return null;
  }
}

export function loadPocketCramSheetFromGuide(
  guideKey: string | null,
  storage?: StorageLike
): SavedPocketCramSheet | null {
  const store = resolveStorage(storage);
  if (!store) return null;
  try {
    const raw = store.getItem(pocketCramSheetStorageKey(guideKey));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedPocketCramSheet>;
    const sheet = parsed?.sheet;
    if (
      !sheet ||
      typeof sheet.guideTitle !== "string" ||
      !Array.isArray(sheet.blindSpots) ||
      !Array.isArray(sheet.pinnedFormulas) ||
      typeof parsed.savedAt !== "string"
    ) {
      return null;
    }
    return {
      sheet: {
        guideTitle: sheet.guideTitle,
        blindSpots: sheet.blindSpots.filter(
          (s) => s && typeof s.text === "string"
        ),
        pinnedFormulas: sheet.pinnedFormulas.filter(
          (p) => p && typeof p.title === "string"
        ),
        nothingMissed: sheet.blindSpots.length === 0,
      },
      savedAt: parsed.savedAt,
    };
  } catch {
    return null;
  }
}
