import { isMusicInstrument, type MusicInstrument } from "./musicStudio";

/** Wave 59 — the student's music identity: instrument + experience
 *  level + goal, chosen once on first open, saved to the account
 *  (profiles.music_profile, migration 0085) with a localStorage
 *  fallback so it works before the migration is applied. Everything
 *  downstream — generated exercises, technique depth, practice plan,
 *  AI teacher persona — adapts from this. */
export type ExperienceLevel =
  | "just-starting" | "beginner" | "intermediate" | "advanced";
export type MusicGoal =
  | "school-ensemble" | "exams-grades" | "play-favourite-songs"
  | "audition" | "just-for-fun";

export interface MusicProfile {
  instrument: MusicInstrument;
  level: ExperienceLevel;
  goal: MusicGoal;
  /** Minutes a day they can practise (plan default). */
  minutesPerDay: number;
  updatedAt: string;
}

export const EXPERIENCE_LEVELS: {
  id: ExperienceLevel; label: string; blurb: string; exerciseLevel: 1 | 2 | 3;
}[] = [
  { id: "just-starting", label: "Just starting", exerciseLevel: 1,
    blurb: "First weeks — still learning where the notes live." },
  { id: "beginner", label: "Beginner", exerciseLevel: 1,
    blurb: "About 6 months to a year. Simple pieces, basic reading." },
  { id: "intermediate", label: "Intermediate", exerciseLevel: 2,
    blurb: "1–3 years. Comfortable reading, working on harder pieces." },
  { id: "advanced", label: "Advanced", exerciseLevel: 3,
    blurb: "3+ years. Wide range, fast passages, performing." },
];

export const MUSIC_GOALS: { id: MusicGoal; label: string; blurb: string }[] = [
  { id: "school-ensemble", label: "School band / orchestra / choir",
    blurb: "Nail my part and blend with the group." },
  { id: "exams-grades", label: "Exams & grades",
    blurb: "Scales, sight-reading and pieces at my grade." },
  { id: "play-favourite-songs", label: "Play my favourite songs",
    blurb: "Learn songs I actually love, note by note." },
  { id: "audition", label: "Audition coming up",
    blurb: "Polish excerpts and perform under pressure." },
  { id: "just-for-fun", label: "Just for fun",
    blurb: "No pressure — explore and enjoy making music." },
];

export const MUSIC_PROFILE_STORAGE_KEY = "studysmart-music-profile-v1";

export function isExperienceLevel(v: unknown): v is ExperienceLevel {
  return EXPERIENCE_LEVELS.some((l) => l.id === v);
}
export function isMusicGoal(v: unknown): v is MusicGoal {
  return MUSIC_GOALS.some((g) => g.id === v);
}
export function levelMeta(level: ExperienceLevel) {
  return EXPERIENCE_LEVELS.find((l) => l.id === level) ?? EXPERIENCE_LEVELS[1];
}
export function goalMeta(goal: MusicGoal) {
  return MUSIC_GOALS.find((g) => g.id === goal) ?? MUSIC_GOALS[4];
}

/** Validate untrusted JSON (localStorage / Supabase jsonb / API body). */
export function parseMusicProfile(v: unknown): MusicProfile | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (!isMusicInstrument(o.instrument)) return null;
  if (!isExperienceLevel(o.level)) return null;
  const goal = isMusicGoal(o.goal) ? o.goal : "just-for-fun";
  const mins = typeof o.minutesPerDay === "number" &&
    o.minutesPerDay >= 5 && o.minutesPerDay <= 120
    ? Math.round(o.minutesPerDay) : 20;
  return {
    instrument: o.instrument, level: o.level, goal, minutesPerDay: mins,
    updatedAt: typeof o.updatedAt === "string" ? o.updatedAt : "",
  };
}

/** How much technique content to show: new players get the two
 *  essentials in plain words; advanced players get everything plus
 *  part/section leadership advice. */
export function techniqueDepth(level: ExperienceLevel): {
  cards: number; showFixes: boolean; showPartAdvice: boolean; label: string;
} {
  switch (level) {
    case "just-starting":
      return { cards: 2, showFixes: true, showPartAdvice: false,
        label: "The two essentials first — master these before adding more." };
    case "beginner":
      return { cards: 3, showFixes: true, showPartAdvice: false,
        label: "Core technique for your first year." };
    case "intermediate":
      return { cards: 4, showFixes: true, showPartAdvice: true,
        label: "Full technique set, plus playing your part in a group." };
    case "advanced":
      return { cards: 4, showFixes: true, showPartAdvice: true,
        label: "Full depth — refine, don't just fix." };
  }
}

/** AI teacher persona/depth guidance appended to the music-part
 *  system prompt, so the breakdown teaches at the student's level
 *  for their instrument and goal. */
export function musicTeacherGuidance(
  instrument: MusicInstrument, level: ExperienceLevel, goal: MusicGoal
): string {
  const depth: Record<ExperienceLevel, string> = {
    "just-starting":
      "The student is in their first weeks. Use plain words, define every " +
      "musical term the first time you use it, keep each note's hint to one " +
      "simple physical action, and be encouraging about small wins. Do not " +
      "assume they can read notation fluently.",
    beginner:
      "The student has about 6-12 months of experience. They read basic " +
      "notation. Explain fingering/position choices briefly, flag the one " +
      "hardest spot and how to practise it slowly.",
    intermediate:
      "The student has 1-3 years of experience and reads comfortably. Go " +
      "deeper: phrasing, dynamics, articulation choices, and efficient " +
      "practice strategies for hard passages. Skip basic definitions.",
    advanced:
      "The student is advanced (3+ years, performing). Teach at a high " +
      "level: interpretation, tone colour, intonation tendencies, " +
      "alternative fingerings/positions and when to use them, performance " +
      "polish. Never talk down or define basics.",
  };
  const goalLine: Record<MusicGoal, string> = {
    "school-ensemble":
      "Their goal is their school ensemble: stress counting rests, entries, " +
      "and how this part fits with the rest of the group.",
    "exams-grades":
      "Their goal is exams/grades: stress accuracy, steady tempo, and what " +
      "an examiner listens for.",
    "play-favourite-songs":
      "Their goal is playing songs they love: keep it joyful and practical, " +
      "prioritise getting it sounding like the song.",
    audition:
      "They have an audition coming up: stress confident starts, recovery " +
      "from slips without stopping, and performance polish.",
    "just-for-fun":
      "They play for fun: keep pressure low and curiosity high.",
  };
  return `\n\nSTUDENT PROFILE: instrument=${instrument}, experience=${level}. ` +
    `${depth[level]} ${goalLine[goal]}`;
}
