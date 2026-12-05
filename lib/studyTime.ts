/**
 * "How long will you study?" — the Generate form asks this, and the
 * answer scales how deep the generated guide is. Nothing is pre-selected
 * in the form: no choice means standard depth.
 *
 * The values are plain strings, the same pattern as education level and
 * test timing, so they travel through the /api/generate request body and
 * are stored on the saved guide (inside the guide JSON) unchanged.
 */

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
 */
export function thinGuideNote(
  moduleCount: number,
  conceptCount: number,
  studyHours: string | undefined
): string | null {
  const { minModules, minConcepts } = depthFloor(studyHours);
  if (moduleCount >= minModules && conceptCount >= minConcepts) return null;
  const label = studyHoursLabel(studyHours);
  const session = label ? `a ${label}` : "this session";
  return (
    `Compact guide — ${moduleCount} module${moduleCount === 1 ? "" : "s"} · ` +
    `${conceptCount} concept${conceptCount === 1 ? "" : "s"}, below the ` +
    `${minModules}-module / ${minConcepts}-concept depth for ${session}.`
  );
}
