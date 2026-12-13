/**
 * Wave 45 Part 5 — Family plan / Parent Portal pure helpers.
 *
 * Schema (Worker A migration 0076, applied in parallel):
 *   family_groups(id, owner_user_id, parent_code_1, parent_user_id_1,
 *     parent_code_2, parent_user_id_2, child_code_1, child_user_id_1,
 *     child_code_2, child_user_id_2, referral_code,
 *     stripe_subscription_id, created_at)
 *   child_permissions(family_group_id?, child_user_id,
 *     allow_battle_arena, allow_friends_and_pacts, allow_video_studio,
 *     allow_music_studio, strict_hint_only, locked_age_tier)
 *   share_code_requests(id, family_group_id, child_user_id, code,
 *     recipient_name, recipient_email, status, created_at)
 *
 * Column-name note: the task spec names the seats "parent_code_1/2 +
 * user_ids" without pinning the user-id column spelling. Readers here
 * accept BOTH `parent_user_id_1` and `parent_1_user_id` (same for
 * children) so this branch works whichever spelling 0076 landed;
 * writers (share-approve binding) try the first spelling and fall
 * back to the second on a column error. Everything in this file is
 * pure — no React, no network — so lib/w45c-*.test.ts can pin it.
 */

import type { AgeTierId } from "./ageTier";
import { AGE_TIERS } from "./ageTier";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type FamilySeatKind = "parent" | "child";
export type FamilySeatId = "parent1" | "parent2" | "child1" | "child2";

export type FamilySeat = {
  id: FamilySeatId;
  kind: FamilySeatKind;
  /** e.g. "Parent 1", "Child 2" — plain English for the portal. */
  label: string;
  code: string | null;
  userId: string | null;
  /** DB column that holds this seat's user id (first spelling). */
  userColumn: string;
  /** Alternate spelling accepted on read / write fallback. */
  userColumnAlt: string;
};

export type FamilyGroup = {
  id: string;
  ownerUserId: string | null;
  referralCode: string | null;
  stripeSubscriptionId: string | null;
  seats: FamilySeat[];
};

export type ChildPermissions = {
  allowBattleArena: boolean;
  allowFriendsAndPacts: boolean;
  allowVideoStudio: boolean;
  allowMusicStudio: boolean;
  allowNewsTicker: boolean;
  strictHintOnly: boolean;
  /** Parent-locked age tier, or null = no lock (child's own tier). */
  lockedAgeTier: AgeTierId | null;
};

/** Everything on, no locks — the state before a parent changes it. */
export const DEFAULT_CHILD_PERMISSIONS: ChildPermissions = {
  allowBattleArena: true,
  allowFriendsAndPacts: true,
  allowVideoStudio: true,
  allowMusicStudio: true,
  allowNewsTicker: true,
  strictHintOnly: false,
  lockedAgeTier: null,
};

export type ShareCodeRequest = {
  id: string;
  familyGroupId: string;
  childUserId: string;
  code: string;
  recipientName: string;
  recipientEmail: string;
  status: "pending" | "approved" | "declined" | string;
  createdAt: string | null;
};

// ---------------------------------------------------------------------------
// Row parsing (tolerant of the two seat user-id spellings)
// ---------------------------------------------------------------------------

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

const SEAT_DEFS: Array<{
  id: FamilySeatId;
  kind: FamilySeatKind;
  label: string;
  codeCol: string;
  userColumn: string;
  userColumnAlt: string;
}> = [
  { id: "parent1", kind: "parent", label: "Parent 1", codeCol: "parent_code_1", userColumn: "parent_user_id_1", userColumnAlt: "parent_1_user_id" },
  { id: "parent2", kind: "parent", label: "Parent 2", codeCol: "parent_code_2", userColumn: "parent_user_id_2", userColumnAlt: "parent_2_user_id" },
  { id: "child1", kind: "child", label: "Child 1", codeCol: "child_code_1", userColumn: "child_user_id_1", userColumnAlt: "child_1_user_id" },
  { id: "child2", kind: "child", label: "Child 2", codeCol: "child_code_2", userColumn: "child_user_id_2", userColumnAlt: "child_2_user_id" },
];

export function parseFamilyGroup(row: Record<string, unknown>): FamilyGroup {
  return {
    id: String(row.id ?? ""),
    ownerUserId: str(row.owner_user_id),
    referralCode: str(row.referral_code),
    stripeSubscriptionId: str(row.stripe_subscription_id),
    seats: SEAT_DEFS.map((d) => ({
      id: d.id,
      kind: d.kind,
      label: d.label,
      code: str(row[d.codeCol]),
      userId: str(row[d.userColumn]) ?? str(row[d.userColumnAlt]),
      userColumn: d.userColumn,
      userColumnAlt: d.userColumnAlt,
    })),
  };
}

export function parseChildPermissions(
  row: Record<string, unknown> | null | undefined
): ChildPermissions {
  if (!row) return { ...DEFAULT_CHILD_PERMISSIONS };
  const bool = (v: unknown, fallback: boolean) =>
    typeof v === "boolean" ? v : fallback;
  const tier = str(row.locked_age_tier);
  return {
    allowBattleArena: bool(row.allow_battle_arena, true),
    allowFriendsAndPacts: bool(row.allow_friends_and_pacts, true),
    allowVideoStudio: bool(row.allow_video_studio, true),
    allowMusicStudio: bool(row.allow_music_studio, true),
    allowNewsTicker: bool(row.allow_news_ticker, true),
    strictHintOnly: bool(row.strict_hint_only, false),
    lockedAgeTier: AGE_TIERS.some((t) => t.id === tier)
      ? (tier as AgeTierId)
      : null,
  };
}

/** DB column patch for a permissions save (snake_case, 0076 names). */
export function childPermissionsToRow(p: ChildPermissions): Record<string, unknown> {
  return {
    allow_battle_arena: p.allowBattleArena,
    allow_friends_and_pacts: p.allowFriendsAndPacts,
    allow_video_studio: p.allowVideoStudio,
    allow_music_studio: p.allowMusicStudio,
    allow_news_ticker: p.allowNewsTicker,
    strict_hint_only: p.strictHintOnly,
    locked_age_tier: p.lockedAgeTier,
  };
}

/** Validate/normalise an untrusted permissions payload from the client. */
export function normalizeChildPermissions(input: unknown): ChildPermissions {
  const o = (input ?? {}) as Record<string, unknown>;
  const bool = (v: unknown, fallback: boolean) =>
    typeof v === "boolean" ? v : fallback;
  const tier = typeof o.lockedAgeTier === "string" ? o.lockedAgeTier : null;
  return {
    allowBattleArena: bool(o.allowBattleArena, true),
    allowFriendsAndPacts: bool(o.allowFriendsAndPacts, true),
    allowVideoStudio: bool(o.allowVideoStudio, true),
    allowMusicStudio: bool(o.allowMusicStudio, true),
    allowNewsTicker: bool(o.allowNewsTicker, true),
    strictHintOnly: bool(o.strictHintOnly, false),
    lockedAgeTier: AGE_TIERS.some((t) => t.id === tier)
      ? (tier as AgeTierId)
      : null,
  };
}

export function parseShareCodeRequest(
  row: Record<string, unknown>
): ShareCodeRequest {
  return {
    id: String(row.id ?? ""),
    familyGroupId: String(row.family_group_id ?? ""),
    childUserId: String(row.child_user_id ?? ""),
    code: String(row.code ?? ""),
    recipientName: String(row.recipient_name ?? ""),
    recipientEmail: String(row.recipient_email ?? ""),
    status: String(row.status ?? "pending"),
    createdAt: str(row.created_at),
  };
}

// ---------------------------------------------------------------------------
// Membership (the child-safety core — every family route checks these)
// ---------------------------------------------------------------------------

export type FamilyRole = "parent" | "child" | null;

export function familyRoleOf(family: FamilyGroup, userId: string | null): FamilyRole {
  if (!userId) return null;
  const seat = family.seats.find((s) => s.userId === userId);
  if (seat) return seat.kind;
  // The buyer owns the group even before their seat code is redeemed.
  if (family.ownerUserId === userId) return "parent";
  return null;
}

export function isFamilyMember(family: FamilyGroup, userId: string | null): boolean {
  return familyRoleOf(family, userId) !== null;
}

/** Linked child seats (a real account is bound to the seat). */
export function linkedChildren(family: FamilyGroup): FamilySeat[] {
  return family.seats.filter((s) => s.kind === "child" && s.userId);
}

export function linkedParents(family: FamilyGroup): FamilySeat[] {
  return family.seats.filter((s) => s.kind === "parent" && s.userId);
}

/** True only when `parentId` is a parent seat (or owner) AND
 *  `childId` is a linked child seat of the SAME family. */
export function isParentOfChild(
  family: FamilyGroup,
  parentId: string | null,
  childId: string | null
): boolean {
  if (!parentId || !childId) return false;
  if (familyRoleOf(family, parentId) !== "parent") return false;
  return linkedChildren(family).some((s) => s.userId === childId);
}

export function seatForCode(family: FamilyGroup, code: string): FamilySeat | null {
  const norm = normalizeFamilyCode(code);
  if (!norm) return null;
  return (
    family.seats.find(
      (s) => s.code && normalizeFamilyCode(s.code) === norm
    ) ?? null
  );
}

/**
 * The code a student may ask to share: the first UNUSED seat code
 * that is not the requester's own seat. Child seats first (a sibling
 * or friend joining as a child), then parent seats. Null when every
 * seat is taken — the honest "no spare codes" state.
 */
export function pickShareableCode(
  family: FamilyGroup,
  requesterUserId: string
): FamilySeat | null {
  const order: FamilySeatId[] = ["child2", "child1", "parent2", "parent1"];
  for (const id of order) {
    const seat = family.seats.find((s) => s.id === id);
    if (seat && seat.code && !seat.userId && seat.userId !== requesterUserId) {
      return seat;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Codes + links
// ---------------------------------------------------------------------------

export function normalizeFamilyCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, "");
}

export function isParentCodeFormat(raw: string): boolean {
  return /^FAM-PAR[-A-Z0-9]*$/.test(normalizeFamilyCode(raw)) &&
    normalizeFamilyCode(raw).length >= "FAM-PAR".length + 2;
}

export function isChildCodeFormat(raw: string): boolean {
  return /^FAM-KID[-A-Z0-9]*$/.test(normalizeFamilyCode(raw)) &&
    normalizeFamilyCode(raw).length >= "FAM-KID".length + 2;
}

/** Deep link a code travels in (Part 4's /connect route redeems it). */
export function connectLink(origin: string, code: string): string {
  return `${origin.replace(/\/$/, "")}/connect?code=${encodeURIComponent(code)}`;
}

/** FRIEND10 referral share link — the code rides the same /connect
 *  door; the 10% itself is Worker A's Stripe promo, never faked here. */
export function referralLink(origin: string, referralCode: string): string {
  return connectLink(origin, referralCode);
}

// ---------------------------------------------------------------------------
// Permission enforcement mapping (client nav hiding)
// ---------------------------------------------------------------------------

/** Section ids (lib/navGroups SectionId) a child's permissions hide. */
export function hiddenSectionsForPermissions(
  p: ChildPermissions | null
): string[] {
  if (!p) return [];
  const hidden: string[] = [];
  if (!p.allowBattleArena) hidden.push("arena");
  if (!p.allowFriendsAndPacts) hidden.push("friends");
  if (!p.allowVideoStudio) hidden.push("video-studio", "video-hub");
  if (!p.allowMusicStudio) hidden.push("music");
  return hidden;
}

// ---------------------------------------------------------------------------
// Real-activity stats aggregation (rows come from real tables only)
// ---------------------------------------------------------------------------

export type ActivityDayRow = {
  activity_date: string;
  xp?: number | null;
  questions_answered?: number | null;
  questions_correct?: number | null;
  guides_generated?: number | null;
  sections_completed?: number | null;
  concepts_mastered?: number | null;
  arena_games?: number | null;
};

export type ChildWeekStats = {
  questionsAnswered: number;
  questionsCorrect: number;
  /** % correct this week, or null when nothing was answered (—). */
  avgScorePercent: number | null;
  guidesGenerated: number;
  sectionsCompleted: number;
  conceptsMastered: number;
  arenaGames: number;
  xp: number;
  activeDays: number;
};

/** Monday-start week window containing `now` (local dates, YYYY-MM-DD). */
export function weekWindow(now: Date): { startKey: string; endKey: string } {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const dow = (d.getDay() + 6) % 7; // Mon=0 … Sun=6
  const start = new Date(d);
  start.setDate(d.getDate() - dow);
  const end = new Date(start);
  end.setDate(start.getDate() + 6);
  const key = (x: Date) =>
    `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(
      x.getDate()
    ).padStart(2, "0")}`;
  return { startKey: key(start), endKey: key(end) };
}

export function summarizeWeek(
  rows: ActivityDayRow[],
  now: Date
): ChildWeekStats {
  const { startKey, endKey } = weekWindow(now);
  const week = rows.filter(
    (r) => r.activity_date >= startKey && r.activity_date <= endKey
  );
  const sum = (pick: (r: ActivityDayRow) => number | null | undefined) =>
    week.reduce((n, r) => n + (Number(pick(r)) || 0), 0);
  const answered = sum((r) => r.questions_answered);
  const correct = sum((r) => r.questions_correct);
  return {
    questionsAnswered: answered,
    questionsCorrect: correct,
    avgScorePercent:
      answered > 0 ? Math.round((correct / answered) * 100) : null,
    guidesGenerated: sum((r) => r.guides_generated),
    sectionsCompleted: sum((r) => r.sections_completed),
    conceptsMastered: sum((r) => r.concepts_mastered),
    arenaGames: sum((r) => r.arena_games),
    xp: sum((r) => r.xp),
    activeDays: week.filter(
      (r) =>
        (Number(r.questions_answered) || 0) > 0 ||
        (Number(r.sections_completed) || 0) > 0 ||
        (Number(r.guides_generated) || 0) > 0
    ).length,
  };
}

/** Consecutive active days ending today (or yesterday — a streak is
 *  not broken until a full day is missed). */
export function streakFromRows(rows: ActivityDayRow[], now: Date): number {
  const active = new Set(
    rows
      .filter(
        (r) =>
          (Number(r.questions_answered) || 0) > 0 ||
          (Number(r.sections_completed) || 0) > 0 ||
          (Number(r.guides_generated) || 0) > 0
      )
      .map((r) => r.activity_date)
  );
  const key = (x: Date) =>
    `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(
      x.getDate()
    ).padStart(2, "0")}`;
  const cursor = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (!active.has(key(cursor))) cursor.setDate(cursor.getDate() - 1);
  let streak = 0;
  while (active.has(key(cursor))) {
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

// ---------------------------------------------------------------------------
// Family quests + leaderboard (computed from real family activity)
// ---------------------------------------------------------------------------

export type QuestMetric =
  | "focusMinutes"
  | "questionsAnswered"
  | "guidesGenerated"
  | "sectionsCompleted"
  | "arenaGames";

export type FamilyQuest = {
  id: string;
  title: string;
  plain: string;
  metric: QuestMetric;
  target: number;
  current: number;
  /** 0–1, capped. */
  progress: number;
  complete: boolean;
};

export const QUEST_DEFS: Array<{
  id: string;
  title: string;
  plain: string;
  metric: QuestMetric;
  /** Whole-family weekly target. */
  familyTarget: number;
  /** Per-child weekly target (quest stars on the leaderboard). */
  childTarget: number;
}> = [
  { id: "focus-100", title: "Focus Together", plain: "100 minutes of focus-timer study as a family this week", metric: "focusMinutes", familyTarget: 100, childTarget: 50 },
  { id: "questions-50", title: "Question Quest", plain: "Answer 50 questions as a family this week", metric: "questionsAnswered", familyTarget: 50, childTarget: 25 },
  { id: "guides-4", title: "Guide Makers", plain: "Make 4 study guides as a family this week", metric: "guidesGenerated", familyTarget: 4, childTarget: 2 },
  { id: "sections-10", title: "Section Finishers", plain: "Finish 10 guide sections as a family this week", metric: "sectionsCompleted", familyTarget: 10, childTarget: 5 },
  { id: "arena-6", title: "Arena Team", plain: "Play 6 Battle Arena games as a family this week", metric: "arenaGames", familyTarget: 6, childTarget: 3 },
];

export type ChildQuestInput = {
  focusMinutes: number | null;
  week: ChildWeekStats;
};

function metricValue(input: ChildQuestInput, metric: QuestMetric): number {
  switch (metric) {
    case "focusMinutes":
      return input.focusMinutes ?? 0;
    case "questionsAnswered":
      return input.week.questionsAnswered;
    case "guidesGenerated":
      return input.week.guidesGenerated;
    case "sectionsCompleted":
      return input.week.sectionsCompleted;
    case "arenaGames":
      return input.week.arenaGames;
  }
}

export function computeFamilyQuests(children: ChildQuestInput[]): FamilyQuest[] {
  return QUEST_DEFS.map((def) => {
    const current = children.reduce(
      (n, c) => n + metricValue(c, def.metric),
      0
    );
    return {
      id: def.id,
      title: def.title,
      plain: def.plain,
      metric: def.metric,
      target: def.familyTarget,
      current,
      progress:
        def.familyTarget > 0
          ? Math.min(1, current / def.familyTarget)
          : 0,
      complete: current >= def.familyTarget,
    };
  });
}

/** Stars = per-child quests this child has completed this week. */
export function questStarsForChild(input: ChildQuestInput): number {
  return QUEST_DEFS.filter(
    (def) => metricValue(input, def.metric) >= def.childTarget
  ).length;
}

export type LeaderboardEntry = {
  userId: string;
  name: string;
  streak: number;
  questionsAnswered: number;
  questStars: number;
};

export function sortLeaderboard(entries: LeaderboardEntry[]): LeaderboardEntry[] {
  return [...entries].sort(
    (a, b) =>
      b.questStars - a.questStars ||
      b.questionsAnswered - a.questionsAnswered ||
      b.streak - a.streak ||
      a.name.localeCompare(b.name)
  );
}

// ---------------------------------------------------------------------------
// Call Parent signaling state machine (pure; components drive WebRTC)
// ---------------------------------------------------------------------------

export type CallState =
  | "idle"
  | "ringing-out" // child tapped Call Parent, waiting for an answer
  | "ringing-in" // parent sees the incoming banner
  | "connecting" // answered, WebRTC handshake in flight
  | "in-call"
  | "ended";

export type CallEvent =
  | "ring" // child starts a call
  | "incoming" // parent receives a ring
  | "answer" // parent answers
  | "answer-ready" // child hears the parent answered
  | "connected" // peer connection established
  | "decline"
  | "quick-reply"
  | "hangup"
  | "timeout"
  | "reset";

/**
 * Legal transitions only — anything else returns the current state
 * unchanged, so a stray/duplicate broadcast can never wedge the UI
 * (e.g. an "answer" arriving after a decline is ignored).
 */
export function callTransition(state: CallState, event: CallEvent): CallState {
  switch (state) {
    case "idle":
      if (event === "ring") return "ringing-out";
      if (event === "incoming") return "ringing-in";
      return state;
    case "ringing-out":
      if (event === "answer-ready") return "connecting";
      if (event === "decline" || event === "quick-reply" || event === "hangup" || event === "timeout")
        return "ended";
      return state;
    case "ringing-in":
      if (event === "answer") return "connecting";
      if (event === "decline" || event === "quick-reply" || event === "hangup" || event === "timeout")
        return "ended";
      return state;
    case "connecting":
      if (event === "connected") return "in-call";
      if (event === "hangup" || event === "decline" || event === "timeout")
        return "ended";
      return state;
    case "in-call":
      if (event === "hangup") return "ended";
      return state;
    case "ended":
      if (event === "reset") return "idle";
      return state;
  }
}

/** Broadcast channel name — revealed only by /api/family/call-token
 *  after server-side membership validation. */
export function familyCallChannel(familyGroupId: string): string {
  return `family:${familyGroupId}`;
}

/** Is the family tables migration (0076) missing? PostgREST reports
 *  PGRST205 (table not in schema cache); Postgres 42P01. */
export function isFamilyTableMissing(error: {
  code?: string | null;
  message?: string | null;
} | null | undefined): boolean {
  if (!error) return false;
  if (error.code === "PGRST205" || error.code === "42P01") return true;
  const m = (error.message ?? "").toLowerCase();
  return (
    m.includes("family_groups") ||
    m.includes("child_permissions") ||
    m.includes("share_code_requests")
  ) && (m.includes("does not exist") || m.includes("schema cache") || m.includes("not find"));
}
