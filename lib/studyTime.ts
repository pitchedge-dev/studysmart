/**
 * "How long will you study?" — the Generate form asks this, and the
 * answer scales how deep the generated guide is. Nothing is pre-selected
 * in the form: no choice means standard depth.
 *
 * The values are plain strings, the same pattern as education level and
 * test timing, so they travel through the /api/generate request body and
 * are stored on the saved guide (inside the guide JSON) unchanged.
 */

import { countGuideQuestions, MIN_GUIDE_QUESTIONS } from "./questionCount";

/** The choices offered in the Generate form, in order. */
export const STUDY_HOURS_OPTIONS = [
  "30 minutes",
  "1 hour",
  "2 hours",
  "3 hours",
  "4 hours",
  "5 hours",
  "No set time",
] as const;

export type StudyHours = (typeof STUDY_HOURS_OPTIONS)[number];

/** True only for the real durations — "No set time" is not a duration.
 *  "4+ hours" is a legacy value (the old top option, replaced by
 *  "4 hours" / "5 hours" in Dec 2026): it still counts as real so
 *  older saved guides keep their depth instead of silently dropping
 *  to standard. */
export function isRealStudyHours(value: string | undefined): boolean {
  return (
    value === "30 minutes" ||
    value === "1 hour" ||
    value === "2 hours" ||
    value === "3 hours" ||
    value === "4 hours" ||
    value === "5 hours" ||
    value === "4+ hours"
  );
}

export function isValidStudyHours(value: string | undefined): boolean {
  return (
    typeof value === "string" &&
    ((STUDY_HOURS_OPTIONS as readonly string[]).includes(value) || value === "4+ hours")
  );
}

/** Total minutes for a real duration, or null for "No set time". */
export function studyHoursMinutes(value: string | undefined): number | null {
  switch (value) {
    case "30 minutes":
      return 30;
    case "1 hour":
      return 60;
    case "2 hours":
      return 120;
    case "3 hours":
      return 180;
    case "4 hours":
      return 240;
    case "5 hours":
      return 300;
    case "4+ hours":
      return 240;
    default:
      return null;
  }
}

/** Short label for display, e.g. "2-hour session". Null when no real
 *  duration was chosen, so nothing is shown for "No set time". */
export function studyHoursLabel(value: string | undefined): string | null {
  switch (value) {
    case "30 minutes":
      return "30-minute session";
    case "1 hour":
      return "1-hour session";
    case "2 hours":
      return "2-hour session";
    case "3 hours":
      return "3-hour session";
    case "4 hours":
      return "4-hour session";
    case "5 hours":
      return "5-hour session";
    case "4+ hours":
      return "4+ hour session";
    default:
      return null;
  }
}

/**
 * Depth guidance for the /api/generate prompt. Short sessions get a
 * tight but COMPLETE guide (never a stub — the material is still fully
 * covered, just concisely); long sessions get the full depth. No choice
 * (or "No set time") means standard depth, exactly as before.
 *
 * Every duration states a FLOOR as well as a ceiling ("at least N
 * modules with at least M concepts each"). The old text said only
 * "up to 6 modules with up to 6 concepts each", and the model read
 * that as permission to stop at 1 module with 2 concepts — two live
 * guides in a row came back that thin (2026-11-26), one for a
 * 2-hour session. A floor tied to the session length keeps short
 * guides tight without letting a long session come back as a stub.
 */
export function studyTimeGuidance(value: string | undefined): string {
  switch (value) {
    case "30 minutes":
      return "The student will study for 30 minutes: keep this guide tight — at least 1 module with at least 2 concepts, at most 2 modules with at most 3 concepts each, one practice problem per concept, explanations of one or two sentences. It must still be a COMPLETE guide covering the material — just concise, with the most important points first.";
    case "1 hour":
      return "The student will study for 1 hour: keep this guide focused — at least 2 modules with at least 2 concepts each, at most 3 modules with at most 4 concepts each, one or two practice problems per concept, and concise explanations. It must still be a COMPLETE guide covering the material.";
    case "2 hours":
      return "The student will study for 2 hours: give a standard-depth guide — at least 3 modules with at least 3 concepts each (9 or more concepts in total), up to 6 modules with up to 6 concepts each, two practice problems per concept, and full explanations.";
    case "3 hours":
      return "The student will study for 3 hours: go deep — at least 4 modules with at least 3 concepts each, up to 6 modules with up to 6 concepts each, two practice problems per concept, extra worked examples, and full explanations.";
    case "4 hours":
      return "The student will study for 4 hours: go as deep as the material supports — at least 4 modules with at least 3 concepts each, up to 6 modules with up to 6 concepts each, extra worked examples, and full practice (two problems per concept). This is the fullest version of the guide.";
    case "5 hours":
      return "The student will study for 5 hours: this is a long session — about 5 hours of material and practice. Go as deep as the material supports: at least 5 modules with at least 3 concepts each (15 or more concepts), up to 6 modules with up to 6 concepts each, extra worked examples, three practice problems per concept where the material supports it, and full explanations. The guide must contain enough material and practice to actually fill ~5 hours of study — a short guide for a 5-hour session is incomplete.";
    case "4+ hours":
      return "The student will study for 4 or more hours: go as deep as the material supports — at least 4 modules with at least 3 concepts each, up to 6 modules with up to 6 concepts each, extra worked examples, and full practice (two problems per concept). This is the fullest version of the guide.";
    default:
      return "";
  }
}

/** Minimum modules for the thin-guide repair pass, so a short-session
 *  guide is not "repaired" into a long one. */
export function repairMinModules(value: string | undefined): number {
  if (value === "30 minutes") return 1;
  if (value === "1 hour") return 2;
  return 3;
}

/**
 * Depth floor for the self-check in /api/generate (see missingParts):
 * the fewest modules and concepts a guide for this study time may
 * have before it counts as thin and gets one repair attempt. The
 * concept floor is at least 3 even for a 30-minute session — a guide
 * with 1–2 concepts is a stub at any length.
 */
export function depthFloor(value: string | undefined): {
  minModules: number;
  minConcepts: number;
} {
  const minModules = repairMinModules(value);
  return { minModules, minConcepts: Math.max(3, minModules * 2) };
}

/**
 * Honest label for a guide that came back below its session's depth
 * floor — the case the live 2026-11-27 volcano guide hit: 2 modules
 * / 4 concepts for a 2-hour session, whose floor is 3 modules / 6
 * concepts. Returns null when the guide meets its floor, so a guide
 * that is deep enough shows nothing extra. The label states the real
 * counts and the floor it missed — it never makes the guide look
 * deeper than it is, and it never promises depth the guide does not
 * have. The repair pass and the enrich pass are the routes to a
 * deeper guide; when both have had their chance and the guide is
 * still thin, this label is what the student sees, next to the
 * "Built for a 2-hour session" chip that would otherwise overstate it.
 *
 * Wave 21 Job B — the depth floor is about MODULES and CONCEPTS,
 * not questions, and the two must not be conflated in the wording.
 * A compact guide (1 module / 2 concepts, the Pollinations-served
 * shape — see app/api/generate/route.ts) still reaches the
 * 20-question floor through the top-up path, which places fresh
 * questions on a 1-module guide exactly as on a full one (quiz,
 * then practice groups, then a checkpoint, then extra groups — see
 * lib/questionTopUp.ts). When `questionTotal` is passed and the
 * guide meets the floor, the note says so plainly — fewer sections
 * than the session's depth, but a complete question set — instead
 * of "below the depth", which the Dec 8 re-test read as the guide
 * being incomplete. When the guide is also below the question
 * floor (or the total is unknown), the old "below the depth"
 * wording stands: the guide really is thin on both axes then, and
 * the question-floor note next to it covers the question shortfall.
 */
export function thinGuideNote(
  moduleCount: number,
  conceptCount: number,
  studyHours: string | undefined,
  questionTotal?: number
): string | null {
  const { minModules, minConcepts } = depthFloor(studyHours);
  if (moduleCount >= minModules && conceptCount >= minConcepts) return null;
  const label = studyHoursLabel(studyHours);
  const session = label ? `a ${label}` : "this session";
  const shape =
    `Compact guide — ${moduleCount} module${moduleCount === 1 ? "" : "s"} · ` +
    `${conceptCount} concept${conceptCount === 1 ? "" : "s"}`;
  if (
    typeof questionTotal === "number" &&
    questionTotal >= MIN_GUIDE_QUESTIONS
  ) {
    return (
      `${shape}. Fewer sections than the ${minModules}-module / ` +
      `${minConcepts}-concept depth for ${session}, but the question ` +
      `set is complete (${questionTotal} questions).`
    );
  }
  return (
    `${shape}, below the ` +
    `${minModules}-module / ${minConcepts}-concept depth for ${session}.`
  );
}

/**
 * Study-time scaling enforcement (Wave 3, item c): the target size
 * a guide for this study time must fit. The ceilings match the
 * floors/ceilings studyTimeGuidance already states in the prompt, so
 * the prompt and the enforcement agree — a short session's target is
 * genuinely smaller than the schema's 6-module / 6-concept cap, while
 * a 2-hour-plus session's target IS the schema cap (no trim needed
 * there). Null when no real duration was chosen: no target, no trim,
 * exactly as before.
 */
export type StudyTimeTarget = {
  maxModules: number;
  maxConceptsPerModule: number;
  maxConcepts: number;
};

export function studyTimeTarget(value: string | undefined): StudyTimeTarget | null {
  switch (value) {
    case "30 minutes":
      return { maxModules: 2, maxConceptsPerModule: 3, maxConcepts: 6 };
    case "1 hour":
      return { maxModules: 3, maxConceptsPerModule: 4, maxConcepts: 12 };
    case "2 hours":
    case "3 hours":
    case "4 hours":
    case "5 hours":
    case "4+ hours":
      return { maxModules: 6, maxConceptsPerModule: 6, maxConcepts: 36 };
    default:
      return null;
  }
}

/**
 * Hard target line for the /api/generate prompt: the model is told
 * the exact maximum size, not just guidance. Empty when there is no
 * real duration, so the prompt is unchanged for "No set time".
 */
export function studyTimeTargetPrompt(value: string | undefined): string {
  const target = studyTimeTarget(value);
  if (!target) return "";
  const label = studyHoursLabel(value) ?? "this session";
  return (
    `TARGET SIZE — this is a ${label}: deliver at most ${target.maxModules} ` +
    `module${target.maxModules === 1 ? "" : "s"} with at most ` +
    `${target.maxConceptsPerModule} concepts each (${target.maxConcepts} ` +
    `concepts in total). Do not exceed this size — a guide bigger than ` +
    `the session is not a better guide.`
  );
}

/**
 * Honest fit note for the guide view: the delivered guide's real
 * reading time (from its actual word count, at the same 200 wpm the
 * view already uses) against the session length the student chose.
 * Null when no real duration was chosen or the reading time cannot
 * be computed, so nothing is shown then — never a faked estimate.
 * The note states the comparison only; it never claims how long the
 * practice will take, because that is not measured.
 */
export function studyTimeFitNote(
  readingMinutes: number,
  studyHours: string | undefined
): string | null {
  const session = studyHoursMinutes(studyHours);
  if (session === null || !(readingMinutes > 0)) return null;
  if (readingMinutes <= session) {
    return `About ${readingMinutes} min of reading in your ${session}-minute session.`;
  }
  return `About ${readingMinutes} min of reading — longer than your ${session}-minute session.`;
}

/**
 * The smallest shape the trim needs — a subset of GenerateResult.
 * Practice groups carry their conceptTitle so a trimmed concept's
 * practice goes with it instead of orphaning. Standalone (not an
 * intersection with CountableGuide): intersecting the two module
 * shapes collapses the derived element type and loses `concepts`.
 */
export type TrimmableModule = {
  concepts?: Array<{ title?: string }>;
  practice?: Array<{
    conceptTitle?: string;
    problems?: Array<{ question?: string }>;
  }>;
  checkpoint?: { questions?: Array<{ question?: string }> };
  quiz?: { questions?: Array<{ question?: string }> };
};

export type TrimmableGuide = {
  modules?: TrimmableModule[];
  quiz?: Array<{ question?: string }>;
  finalReview?: { questions?: Array<{ question?: string }> };
  curveballQuestions?: Array<{ question?: string }>;
};

type TrimModule = TrimmableModule;

function trimTotalConcepts(mods: TrimModule[]): number {
  return mods.reduce((n, m) => n + (m.concepts?.length ?? 0), 0);
}

function trimOverTarget(mods: TrimModule[], target: StudyTimeTarget): boolean {
  if (mods.length > target.maxModules) return true;
  if (mods.some((m) => (m.concepts?.length ?? 0) > target.maxConceptsPerModule))
    return true;
  return trimTotalConcepts(mods) > target.maxConcepts;
}

/**
 * Post-generation trim: cut a guide that overshot its session's
 * target down to size, from the end (last module / last concept
 * first, so the most important material — which the model puts
 * first — survives). A trimmed concept's practice group goes with
 * it; a trimmed module takes its checkpoint with it; the guide-level
 * quiz, final review and curveballs are never touched.
 *
 * Floors always win over the target: a cut is only taken when the
 * guide still meets its depth floor AND the 20-question floor
 * afterwards. When a cut would break a floor the trim stops — the
 * guide may stay above its target, but it never ships below the
 * minimums the app promises. Returns the input guide unchanged
 * (same reference) when nothing was trimmed.
 */
export function trimGuideToStudyTime<T extends TrimmableGuide>(
  guide: T,
  studyHours: string | undefined
): T {
  const target = studyTimeTarget(studyHours);
  if (!target) return guide;
  const sourceModules = guide.modules ?? [];
  if (sourceModules.length === 0) return guide;
  const { minModules, minConcepts } = depthFloor(studyHours);
  // Hoisted past the narrowing: nested function declarations below
  // do not see the early-return narrowing of `target`, so the cap is
  // read once here, in direct code.
  const maxConceptsPerModule = target.maxConceptsPerModule;

  // A cut is only legal while the guide still meets both floors.
  function violatesFloors(mods: TrimModule[]): boolean {
    if (mods.length < minModules) return true;
    if (trimTotalConcepts(mods) < minConcepts) return true;
    return (
      countGuideQuestions({ ...guide, modules: mods }).total <
      MIN_GUIDE_QUESTIONS
    );
  }

  function dropLastModule(mods: TrimModule[]): TrimModule[] {
    return mods.slice(0, -1);
  }

  // Drop the last concept of the last module over its per-module cap;
  // when only the total is over, the last concept of the last module.
  // Returns null when there is no concept left to drop.
  function dropLastConcept(mods: TrimModule[]): TrimModule[] | null {
    let idx = -1;
    for (let i = mods.length - 1; i >= 0; i--) {
      if ((mods[i].concepts?.length ?? 0) > maxConceptsPerModule) {
        idx = i;
        break;
      }
    }
    if (idx === -1) {
      for (let i = mods.length - 1; i >= 0; i--) {
        if ((mods[i].concepts?.length ?? 0) > 0) {
          idx = i;
          break;
        }
      }
    }
    if (idx === -1) return null;
    const mod = mods[idx];
    const concepts = mod.concepts ?? [];
    const droppedTitle = concepts[concepts.length - 1]?.title;
    const practice = (mod.practice ?? []).filter(
      (g) => !droppedTitle || g.conceptTitle !== droppedTitle
    );
    const nextMod: TrimModule = {
      ...mod,
      concepts: concepts.slice(0, -1),
      practice,
    };
    return [...mods.slice(0, idx), nextMod, ...mods.slice(idx + 1)];
  }

  let current: TrimModule[] = sourceModules.map((m) => ({
    ...m,
    concepts: [...(m.concepts ?? [])],
    practice: [...(m.practice ?? [])],
  }));
  if (!trimOverTarget(current, target)) return guide;
  let trimmed = false;
  for (;;) {
    if (!trimOverTarget(current, target)) break;
    // Whole modules go first; when dropping a module would break a
    // floor, try the finer cut (one concept) instead before giving up.
    let next =
      current.length > target.maxModules
        ? dropLastModule(current)
        : dropLastConcept(current);
    if (next && violatesFloors(next) && current.length > target.maxModules) {
      next = dropLastConcept(current);
    }
    if (!next || violatesFloors(next)) break;
    current = next;
    trimmed = true;
  }
  if (!trimmed) return guide;
  return { ...guide, modules: current } as T;
}
