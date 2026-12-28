// Wave 90 — public profile pure logic (LinkedIn x Duolingo, school-safe).
// Privacy is decided here AND enforced again in the SQL RPC
// (migration 0107): the client never receives fields it must hide.

export type ProfileVisibility = "public" | "friends" | "private";

export type PublicProfileData = {
  userId: string;
  username: string;
  displayName: string;
  avatarChoice: string | null;
  headline: string | null;
  bio: string | null;
  gradeLabel: string | null;
  schoolLabel: string | null;
  coverStyle: string;
  visibility: ProfileVisibility;
  showGrade: boolean;
  showSchool: boolean;
  joinedAt: string | null;
  followers: number;
  following: number;
  viewerFollows: boolean;
  isSelf: boolean;
  isFriend: boolean;
  blocked: boolean;
  stats: {
    xp: number;
    streak: number;
    questionsCorrect: number;
    questionsAnswered: number;
    conceptsMastered: number;
    guidesCreated: number;
    arenaGames: number;
    goalDays: number;
    studyDays: number;
  };
  weekly: { date: string; xp: number; questions: number }[];
  subjects: { subject: string; count: number }[];
  featured: {
    id: string;
    topic: string;
    kind: string;
    subject: string | null;
    cover: string | null;
    publishedAt: string | null;
  }[];
  questsCompleted: number;
};

/** Who may see the full profile. Owner always; public everyone;
 *  friends = accepted friends only; private = owner only.
 *  A block in either direction hides everything. */
export function canViewProfile(args: {
  visibility: ProfileVisibility;
  isSelf: boolean;
  isFriend: boolean;
  blocked: boolean;
}): boolean {
  if (args.isSelf) return true;
  if (args.blocked) return false;
  if (args.visibility === "public") return true;
  if (args.visibility === "friends") return args.isFriend;
  return false;
}

/** First name only by default — never expose a full name the student
 *  did not choose to show. Display names with one word pass through. */
export function publicDisplayName(displayName: string, username: string): string {
  const first = (displayName || "").trim().split(/\s+/)[0];
  return first || username;
}

/** School-safe bio/headline: strip emails, phone-like runs and URLs.
 *  Returns the cleaned text plus whether anything was removed, so the
 *  editor can say so honestly instead of silently changing words. */
export function sanitizeProfileText(raw: string, max: number): { text: string; removed: boolean } {
  let text = (raw || "").slice(0, max);
  const before = text;
  text = text.replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "");
  text = text.replace(/https?:\/\/\S+|www\.\S+/gi, "");
  text = text.replace(/(\+?\d[\s().-]?){7,}\d/g, "");
  text = text.replace(/\s{2,}/g, " ").trim();
  return { text, removed: text !== before.trim() };
}

/** Duolingo-style level from lifetime coins: level n needs 100*(n-1)^2 coins.
 *  Returns level + progress fraction to the next level (0..1). */
export function levelForXp(xp: number): { level: number; into: number; needed: number; fraction: number } {
  const safe = Math.max(0, Math.floor(xp || 0));
  const level = Math.floor(Math.sqrt(safe / 100)) + 1;
  const floorXp = 100 * (level - 1) * (level - 1);
  const ceilXp = 100 * level * level;
  const into = safe - floorXp;
  const needed = ceilXp - floorXp;
  return { level, into, needed, fraction: needed > 0 ? Math.min(1, into / needed) : 0 };
}

/** Follow button state machine — optimistic toggle with exact counts,
 *  never below zero, never following yourself. */
export function toggleFollowState(
  state: { following: boolean; followers: number },
  isSelf: boolean
): { following: boolean; followers: number } {
  if (isSelf) return state;
  return state.following
    ? { following: false, followers: Math.max(0, state.followers - 1) }
    : { following: true, followers: state.followers + 1 };
}

/** Weekly activity bars: normalise to the busiest day, keep zero days
 *  visible as a stub so the week shape is honest. */
export function weeklyBars(weekly: { date: string; xp: number; questions: number }[]): {
  date: string; xp: number; questions: number; heightPct: number; label: string;
}[] {
  const max = Math.max(1, ...weekly.map((d) => d.xp));
  return weekly.map((d) => ({
    ...d,
    heightPct: d.xp === 0 ? 4 : Math.max(10, Math.round((d.xp / max) * 100)),
    label: new Date(`${d.date}T12:00:00`).toLocaleDateString(undefined, { weekday: "narrow" }),
  }));
}

export const COVER_STYLES: Record<string, string> = {
  aurora: "linear-gradient(120deg,#0f766e 0%,#0891b2 45%,#4f46e5 100%)",
  sunset: "linear-gradient(120deg,#f59e0b 0%,#ef4444 55%,#9333ea 100%)",
  forest: "linear-gradient(120deg,#14532d 0%,#16a34a 55%,#84cc16 100%)",
  midnight: "linear-gradient(120deg,#0f172a 0%,#1e3a8a 55%,#0ea5e9 100%)",
  berry: "linear-gradient(120deg,#831843 0%,#db2777 55%,#f97316 100%)",
};

export function coverGradient(style: string | null | undefined): string {
  return COVER_STYLES[style ?? "aurora"] ?? COVER_STYLES.aurora;
}

/** Parse the RPC jsonb defensively — unknown/missing fields become
 *  honest zeros/empties, never invented numbers. */
export function parsePublicProfile(raw: unknown): PublicProfileData | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.username !== "string" || !r.username) return null;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.floor(v)) : 0);
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v : null);
  const s = (r.stats ?? {}) as Record<string, unknown>;
  const vis = r.visibility;
  return {
    userId: typeof r.user_id === "string" ? r.user_id : "",
    username: r.username,
    displayName: str(r.display_name) ?? r.username,
    avatarChoice: str(r.avatar_choice),
    headline: str(r.headline),
    bio: str(r.bio),
    gradeLabel: str(r.grade_label),
    schoolLabel: str(r.school_label),
    coverStyle: str(r.cover_style) ?? "aurora",
    visibility: vis === "friends" || vis === "private" ? vis : "public",
    showGrade: r.show_grade === true,
    showSchool: r.show_school === true,
    joinedAt: str(r.joined_at),
    followers: num(r.followers),
    following: num(r.following),
    viewerFollows: r.viewer_follows === true,
    isSelf: r.is_self === true,
    isFriend: r.is_friend === true,
    blocked: r.blocked === true,
    stats: {
      xp: num(s.xp), streak: num(s.streak),
      questionsCorrect: num(s.questions_correct),
      questionsAnswered: num(s.questions_answered),
      conceptsMastered: num(s.concepts_mastered),
      guidesCreated: num(s.guides_created),
      arenaGames: num(s.arena_games),
      goalDays: num(s.goal_days),
      studyDays: num(s.study_days),
    },
    weekly: Array.isArray(r.weekly)
      ? r.weekly.filter((d): d is Record<string, unknown> => !!d && typeof d === "object")
          .map((d) => ({ date: String(d.date ?? ""), xp: num(d.xp), questions: num(d.questions) }))
          .filter((d) => d.date)
      : [],
    subjects: Array.isArray(r.subjects)
      ? r.subjects.filter((d): d is Record<string, unknown> => !!d && typeof d === "object")
          .map((d) => ({ subject: String(d.subject ?? ""), count: num(d.count) }))
          .filter((d) => d.subject)
      : [],
    featured: Array.isArray(r.featured)
      ? r.featured.filter((d): d is Record<string, unknown> => !!d && typeof d === "object")
          .map((d) => ({
            id: String(d.id ?? ""), topic: String(d.topic ?? ""),
            kind: String(d.kind ?? "guide"), subject: str(d.subject),
            cover: str(d.cover), publishedAt: str(d.published_at),
          }))
          .filter((d) => d.id && d.topic)
      : [],
    questsCompleted: num(r.quests_completed),
  };
}
