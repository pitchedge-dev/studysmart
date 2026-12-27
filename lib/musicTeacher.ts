/**
 * Music Teacher role — pure logic (Wave 100, Dec 27 2026).
 *
 * Aarav: schools already get role codes (Student / Teacher /
 * Administration / Tech Department); add a fifth — Music Teacher —
 * for band, orchestra and choir directors who use Music Studio to
 * assign practice and run ensembles.
 *
 * Boundary, by construction:
 *  - A music teacher gets the Music Teacher dashboard (/music-teacher):
 *    their school's students (music view), ensembles they create,
 *    practice assignments, and student music progress.
 *  - A music teacher is NOT a school admin: no roster management, no
 *    teacher approval, no billing, no school settings. Those stay
 *    with Administration. Regular Teachers and Administration may
 *    also open the dashboard (a teacher who runs the band should not
 *    need a second account); students and tech never see it.
 *  - Ensembles/assignments belong to the teacher who created them
 *    (RLS in migration 0110); a student only ever sees assignments
 *    for an ensemble they are in, or school-wide music assignments
 *    from their own school's music teacher.
 *
 * No invented data: completion counts come only from real
 * music_assignment_completions rows; an assignment nobody has
 * completed honestly reads 0.
 */

export type MusicTeacherAccessRole =
  | "music_teacher"
  | "teacher"
  | "school_admin"
  | "administration"
  | "student"
  | "tech_department"
  | null
  | undefined;

/** Who may open the Music Teacher dashboard. Music teachers, plus
 *  regular teachers and administration (same school staff, wider
 *  job). Students/tech/signed-out never. */
export function canAccessMusicTeacherDashboard(
  role: MusicTeacherAccessRole,
): boolean {
  return (
    role === "music_teacher" ||
    role === "teacher" ||
    role === "school_admin" ||
    role === "administration"
  );
}

/** True when the role is a full school admin — music teachers are
 *  deliberately NOT, and the dashboard must never offer admin
 *  actions to them. */
export function isSchoolAdminRole(role: MusicTeacherAccessRole): boolean {
  return role === "school_admin" || role === "administration";
}

/** The real Music Studio tools a music teacher can assign. Keys
 *  match the nav anchors (lib/navGroups.ts) so an assignment can
 *  deep-link the student straight into the tool. */
export const MUSIC_ASSIGNABLE_TOOLS = [
  {
    key: "music-warmup",
    label: "Warmup & Scale Builder",
    blurb: "Daily warmup routine and scales at the student's level.",
  },
  {
    key: "music-tuner",
    label: "Smart Tuner",
    blurb: "Tune up and check intonation before rehearsal.",
  },
  {
    key: "music-sight-reading",
    label: "Sight-Reading Challenge",
    blurb: "Read a fresh passage at sight, timed to their level.",
  },
  {
    key: "music-tricky-loop",
    label: "Tricky Measure Loop",
    blurb: "Loop the hard measures of a piece until they stick.",
  },
  {
    key: "music-duet",
    label: "Duet Accompaniment",
    blurb: "Play their part against the accompaniment track.",
  },
  {
    key: "music-studio",
    label: "Music Studio practice",
    blurb: "Open practice in Music Studio — instrument coach and plan.",
  },
] as const;

export type MusicToolKey = (typeof MUSIC_ASSIGNABLE_TOOLS)[number]["key"];

export function isMusicToolKey(value: unknown): value is MusicToolKey {
  return (
    typeof value === "string" &&
    MUSIC_ASSIGNABLE_TOOLS.some((t) => t.key === value)
  );
}

export function musicToolLabel(key: string): string {
  return (
    MUSIC_ASSIGNABLE_TOOLS.find((t) => t.key === key)?.label ??
    "Music Studio practice"
  );
}

/** Ensemble kinds a school music program actually runs. */
export const ENSEMBLE_KINDS = [
  "Band",
  "Orchestra",
  "Choir",
  "Jazz Band",
  "String Ensemble",
  "Chamber Group",
  "Other",
] as const;

/** Suggested sections/parts per kind — a starting point the teacher
 *  edits, never a fixed roster. */
export const ENSEMBLE_SECTIONS: Record<string, string[]> = {
  Band: ["Flute", "Clarinet", "Saxophone", "Trumpet", "Trombone", "Percussion"],
  Orchestra: ["Violin I", "Violin II", "Viola", "Cello", "Bass", "Winds", "Percussion"],
  Choir: ["Soprano", "Alto", "Tenor", "Bass"],
  "Jazz Band": ["Saxophone", "Trumpet", "Trombone", "Rhythm Section"],
  "String Ensemble": ["Violin I", "Violin II", "Viola", "Cello", "Bass"],
  "Chamber Group": ["Part 1", "Part 2", "Part 3", "Part 4"],
  Other: ["Section 1", "Section 2"],
};

export type MusicAssignmentInput = {
  title: string;
  toolKey: string;
  /** Ensemble id, or null for all of the teacher's students. */
  ensembleId: string | null;
  piece: string;
  instructions: string;
  minutes: number;
  dueDate: string; // YYYY-MM-DD
};

/** Validate an assignment before saving. Returns the honest error
 *  to show, or null when it is good. */
export function validateMusicAssignment(
  input: MusicAssignmentInput,
  today: Date = new Date(),
): string | null {
  if (!input.title.trim()) return "Give the assignment a title.";
  if (input.title.trim().length > 140)
    return "Keep the title under 140 characters.";
  if (!isMusicToolKey(input.toolKey))
    return "Pick which Music Studio tool students should use.";
  if (
    !Number.isFinite(input.minutes) ||
    input.minutes < 1 ||
    input.minutes > 240
  )
    return "Practice minutes should be between 1 and 240.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.dueDate))
    return "Pick a due date.";
  const due = new Date(`${input.dueDate}T23:59:59`);
  if (Number.isNaN(due.getTime())) return "That due date isn't real.";
  const startOfToday = new Date(today);
  startOfToday.setHours(0, 0, 0, 0);
  if (due.getTime() < startOfToday.getTime())
    return "The due date is in the past — pick today or later.";
  if (input.instructions.trim().length > 1000)
    return "Keep instructions under 1,000 characters.";
  return null;
}

/** Completion summary from real completion rows. `assigned` is how
 *  many students the assignment targets; percent is null when
 *  nobody is assigned yet (never a fake 0% or 100%). */
export function assignmentCompletion(input: {
  assigned: number;
  completedStudentIds: string[];
}): { completed: number; assigned: number; percent: number | null } {
  const completed = new Set(input.completedStudentIds).size;
  const assigned = Math.max(0, input.assigned);
  return {
    completed,
    assigned,
    percent:
      assigned === 0
        ? null
        : Math.min(100, Math.round((completed / assigned) * 100)),
  };
}

/** Due-date state for display: overdue only when past due AND not
 *  everyone has completed it. */
export function assignmentDueState(
  dueDate: string,
  percent: number | null,
  today: Date = new Date(),
): "done" | "overdue" | "due-today" | "upcoming" {
  if (percent === 100) return "done";
  const due = new Date(`${dueDate}T23:59:59`);
  const startOfToday = new Date(today);
  startOfToday.setHours(0, 0, 0, 0);
  const endOfToday = new Date(today);
  endOfToday.setHours(23, 59, 59, 999);
  if (due.getTime() < startOfToday.getTime()) return "overdue";
  if (due.getTime() <= endOfToday.getTime()) return "due-today";
  return "upcoming";
}
