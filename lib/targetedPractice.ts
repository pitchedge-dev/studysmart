/**
 * Targeted-practice grouping (Wave 31 Job F) — the inline practice
 * list renders one card per practice group, headed by the group's
 * concept title. When the SAME concept title appears in more than
 * one module (the Dec 10 combined re-test's Moon guide: "Orbit
 * and phases" in module 1 and again in module 2), the flat list
 * shows the identical heading twice and the reader cannot tell
 * which card is which module's — module-2 content sits under what
 * looks like a module-1 heading.
 *
 * The fix is display-only: groups whose concept title is repeated
 * anywhere in the guide carry their module (number + title) so the
 * card can label itself, e.g. "Module 2". Nothing is merged and
 * no index changes — the answer keys in TargetedPractice are
 * `${moduleIdx}-${groupIdx}-${problemIdx}`, and merging or
 * reordering groups would shift stored progress onto the wrong
 * problems. Titles compare case-insensitively on the trimmed
 * text, so "Orbit and Phases" and "orbit and phases" count as the
 * same heading.
 */

export type PracticeGroupInput = {
  conceptTitle: string;
};

export type PracticeModuleInput = {
  moduleNumber: number;
  title: string;
  practice: PracticeGroupInput[];
};

export type PracticeGroupDisplay = {
  /** Index of the module in the guide's module array. */
  moduleIdx: number;
  /** Index of the group inside its module's practice array. */
  groupIdx: number;
  /** The guide's own module number (1-based), for the label. */
  moduleNumber: number;
  /** The module's title, for the label. */
  moduleTitle: string;
  conceptTitle: string;
  /** True when this concept title appears in more than one group
   *  anywhere in the guide — the card must show its module, or
   *  two identical headings render with nothing to tell them
   *  apart. */
  showModuleLabel: boolean;
};

/** Normalise a concept title for duplicate comparison. */
export function normalizePracticeConceptTitle(title: string): string {
  return (title ?? "").trim().toLowerCase();
}

/** Flatten the guide's modules into practice groups, flagging the
 *  ones whose concept title repeats — those cards show their
 *  module label. Order is untouched: module order, then group
 *  order inside each module. */
export function practiceGroupsForDisplay(
  modules: readonly PracticeModuleInput[],
): PracticeGroupDisplay[] {
  const flat: PracticeGroupDisplay[] = [];
  for (let mi = 0; mi < modules.length; mi++) {
    const m = modules[mi];
    if (!m) continue;
    for (let gi = 0; gi < (m.practice ?? []).length; gi++) {
      const g = m.practice[gi];
      if (!g) continue;
      flat.push({
        moduleIdx: mi,
        groupIdx: gi,
        moduleNumber: m.moduleNumber,
        moduleTitle: m.title,
        conceptTitle: g.conceptTitle,
        showModuleLabel: false,
      });
    }
  }
  const counts = new Map<string, number>();
  for (const g of flat) {
    const key = normalizePracticeConceptTitle(g.conceptTitle);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  for (const g of flat) {
    g.showModuleLabel =
      (counts.get(normalizePracticeConceptTitle(g.conceptTitle)) ?? 0) > 1;
  }
  return flat;
}
