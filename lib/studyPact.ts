/**
 * Study Pact (Wave 43 Job B) — pure rules, no I/O.
 *
 * A Study Pact is a daily-goal agreement between two ACCEPTED
 * friends. The rules that matter, in one place:
 *   - Friends only: a request may only be sent to someone on the
 *     sender's accepted Friends list (an accepted row in the real
 *     `friendships` table, either direction). Enforced server-side
 *     in /api/study-pact/create AND by the insert RLS policy in
 *     migration 0063 — never just by hiding names in the picker.
 *   - One open pact per pair: at most one pending OR active pact
 *     between the same two people (partial unique index on the
 *     canonical pair in 0063). After a decline or an end, a fresh
 *     request is allowed again.
 *   - Real activity only: progress is incremented server-side by
 *     exactly 1 per real event the app already measures —
 *     a graded flashcard review (components/Flashcards.tsx grade()),
 *     a completed 25-minute focus/Pomodoro session
 *     (FocusTimer onFocusComplete), or a finished Study Guide
 *     module checkpoint (SectionCheckpoint onFinish for a module,
 *     never the final review). There is no manual "mark done"
 *     button anywhere: nobody can check a box and call it tracked.
 *   - Streak: a day counts only when BOTH people completed that
 *     day's goal. The streak is the run of both-complete days
 *     ending today (or yesterday, while today is still open). A
 *     missed day breaks it — the next both-complete day starts a
 *     new streak at 1. Same-day repeat events are idempotent:
 *     progress is capped at the goal and completion fires once.
 *   - At-risk alert: after 8pm the student's local time, if their
 *     own goal is still incomplete and a streak is on the line
 *     (streak >= 1 counting through yesterday), one in-app alert
 *     per pact per day is generated in the same big top banner as
 *     every other pact notification. In-app only — no push, no
 *     email, and nothing fires while the app is closed (the alert
 *     is generated when the banner next polls after 8pm).
 *
 * Until migration 0063 is applied live, every /api/study-pact/*
 * route answers needsMigration and the UI says plainly "Study
 * Pacts aren't set up yet" — no fake pacts, no localStorage-only
 * progress pretending to be shared.
 */

export type StudyPactGoalKind = "flashcards" | "pomodoro" | "guide_module";

export type StudyPactGoal = {
  kind: StudyPactGoalKind;
  count: number;
  /** Picker / banner label, e.g. "15 flashcards". */
  label: string;
  /** How the goal is really tracked, shown in the setup modal. */
  trackedBy: string;
};

/** The three daily goals (owner spec). Counts are fixed presets —
 *  the server derives the count from the kind, so a client can
 *  never propose a 1-flashcard "goal". */
export const STUDY_PACT_GOALS: StudyPactGoal[] = [
  {
    kind: "flashcards",
    count: 15,
    label: "15 flashcards",
    trackedBy: "Counts each flashcard you grade (Again / Hard / Good / Easy) in Flashcards.",
  },
  {
    kind: "pomodoro",
    count: 1,
    label: "1 Pomodoro session",
    trackedBy: "Counts a completed 25-minute focus session on the Study Hub timer.",
  },
  {
    kind: "guide_module",
    count: 1,
    label: "1 Study Guide module",
    trackedBy: "Counts finishing a guide module's checkpoint quiz.",
  },
];

export function studyPactGoal(kind: unknown): StudyPactGoal | null {
  if (typeof kind !== "string") return null;
  return STUDY_PACT_GOALS.find((g) => g.kind === kind) ?? null;
}

export function isStudyPactGoalKind(
  value: unknown
): value is StudyPactGoalKind {
  return studyPactGoal(value) !== null;
}

export function studyPactGoalLabel(
  kind: string,
  count: number
): string {
  const goal = studyPactGoal(kind);
  if (goal && goal.count === count) return goal.label;
  // Defensive: a row written some other way still reads plainly.
  if (kind === "flashcards") return `${count} flashcards`;
  if (kind === "pomodoro")
    return `${count} Pomodoro session${count === 1 ? "" : "s"}`;
  if (kind === "guide_module")
    return `${count} Study Guide module${count === 1 ? "" : "s"}`;
  return `${count} per day`;
}

export type StudyPactStatus = "pending" | "active" | "declined" | "ended";

export const NOT_FRIENDS_MESSAGE =
  "You can only send a Study Pact request to someone on your Friends list. Add them as a friend first, and once they accept you can start a pact.";
export const STUDY_PACT_NOT_SET_UP_MESSAGE =
  "Study Pacts aren't set up yet — please try again later. Nothing was saved.";

/** Canonical pair ordering (matches the generated user_low /
 *  user_high columns + partial unique index in migration 0063). */
export function canonicalPair(
  a: string,
  b: string
): { low: string; high: string } {
  return a < b ? { low: a, high: b } : { low: b, high: a };
}

export type FriendshipLike = {
  requester_id: string;
  addressee_id: string;
  status: string;
};

/**
 * The friends-only gate, pure: true only when an ACCEPTED
 * friendship row exists between the two people (either direction).
 * A pending friend request is NOT enough — the other person has
 * not accepted you as a friend yet, so they are still a stranger
 * for pact purposes. Self-pacts are never allowed.
 */
export function areAcceptedFriends(
  rows: FriendshipLike[],
  userId: string,
  otherId: string
): boolean {
  if (!userId || !otherId || userId === otherId) return false;
  return rows.some(
    (r) =>
      r.status === "accepted" &&
      ((r.requester_id === userId && r.addressee_id === otherId) ||
        (r.requester_id === otherId && r.addressee_id === userId))
  );
}

/** True when an open (pending or active) pact already exists for
 *  the pair — a second request must wait for a decline/end. */
export function hasOpenPact(
  pacts: Array<{
    requester_id: string;
    addressee_id: string;
    status: string;
  }>,
  userId: string,
  otherId: string
): boolean {
  return pacts.some(
    (p) =>
      (p.status === "pending" || p.status === "active") &&
      ((p.requester_id === userId && p.addressee_id === otherId) ||
        (p.requester_id === otherId && p.addressee_id === userId))
  );
}

// ---------------------------------------------------------------------------
// Dates (local YYYY-MM-DD keys, same shape as lib/activityDays)
// ---------------------------------------------------------------------------

const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isDateKey(value: unknown): value is string {
  if (typeof value !== "string" || !DATE_KEY_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** Shift a YYYY-MM-DD key by whole days (UTC math — no DST traps). */
export function shiftDateKey(key: string, deltaDays: number): string {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

/**
 * A client-supplied local date is believable only within one day
 * of the server's UTC date (every real timezone is within ±1 day
 * of UTC). Anything else is backdating / future-dating progress
 * and is refused — progress lands on the server's date instead is
 * NOT done silently; the route rejects so nothing is misfiled.
 */
export function isPlausibleLocalDate(
  localDate: string,
  serverNow: Date = new Date()
): boolean {
  if (!isDateKey(localDate)) return false;
  const serverKey = serverNow.toISOString().slice(0, 10);
  return (
    localDate === serverKey ||
    localDate === shiftDateKey(serverKey, -1) ||
    localDate === shiftDateKey(serverKey, 1)
  );
}

// ---------------------------------------------------------------------------
// Progress + streak math
// ---------------------------------------------------------------------------

/** Next progress count after ONE real event: +1, capped at the
 *  goal. Repeat events after completion change nothing
 *  (same-day idempotent). */
export function nextProgressCount(current: number, goalCount: number): number {
  const safeCurrent = Math.max(0, Math.floor(current) || 0);
  return Math.min(safeCurrent + 1, Math.max(1, goalCount));
}

export function isGoalComplete(count: number, goalCount: number): boolean {
  return count >= Math.max(1, goalCount);
}

/**
 * True exactly on the event that crosses the goal — the one
 * moment the friend gets their "finished today's goal"
 * notification. Events before or after the crossing never
 * re-notify (the dedupe key in 0063 is the second lock).
 */
export function crossedGoal(
  beforeCount: number,
  afterCount: number,
  goalCount: number
): boolean {
  return (
    !isGoalComplete(beforeCount, goalCount) &&
    isGoalComplete(afterCount, goalCount)
  );
}

export type PactDayCompletion = {
  date: string; // YYYY-MM-DD
  mineDone: boolean;
  friendDone: boolean;
};

/**
 * The pact streak: consecutive days BOTH people completed the
 * goal, ending today if today is already both-complete, else
 * ending yesterday (today is still open and must not break the
 * streak before midnight). A day where either person missed —
 * including a day with no progress rows at all — breaks the run;
 * the next both-complete day restarts at 1.
 */
export function computePactStreak(
  days: PactDayCompletion[],
  today: string
): number {
  const bothByDate = new Map<string, boolean>();
  for (const d of days) {
    bothByDate.set(d.date, d.mineDone && d.friendDone);
  }
  let cursor = bothByDate.get(today) ? today : shiftDateKey(today, -1);
  let streak = 0;
  while (bothByDate.get(cursor)) {
    streak += 1;
    cursor = shiftDateKey(cursor, -1);
  }
  return streak;
}

/** Evening threshold for the at-risk alert (local time). */
export const PACT_AT_RISK_HOUR = 20; // 8pm

/**
 * Should the at-risk alert fire right now? Only in the evening
 * (local hour >= 20), only while the student's OWN goal is still
 * incomplete today, and only when a streak is actually on the
 * line (streak >= 1 — with no streak there is nothing about to
 * expire, and nagging would be noise).
 */
export function shouldWarnStreakAtRisk(args: {
  localHour: number;
  myCountToday: number;
  goalCount: number;
  streak: number;
}): boolean {
  return (
    Number.isFinite(args.localHour) &&
    args.localHour >= PACT_AT_RISK_HOUR &&
    args.localHour <= 23 &&
    !isGoalComplete(args.myCountToday, args.goalCount) &&
    args.streak >= 1
  );
}

// ---------------------------------------------------------------------------
// Notifications (rows in study_pact_notifications, migration 0063;
// rendered in the SAME big top banner as incoming pact requests —
// the surface components/Friends.tsx uses for friend requests).
// ---------------------------------------------------------------------------

export type StudyPactNotificationType =
  | "pact_accepted"
  | "pact_declined"
  | "pact_ended"
  | "friend_completed"
  | "streak_at_risk";

/** One notification per event per recipient, forever — the unique
 *  dedupe_key column makes re-generation a no-op. */
export function pactNotificationDedupeKey(args: {
  type: StudyPactNotificationType;
  pactId: string;
  recipientId: string;
  progressDate?: string | null;
}): string {
  const datePart =
    args.type === "friend_completed" || args.type === "streak_at_risk"
      ? `:${args.progressDate ?? ""}`
      : "";
  return `${args.type}:${args.pactId}:${args.recipientId}${datePart}`;
}

/** Banner copy for one notification. Names/goals come from real
 *  rows (profile + pact) at render time — the notification row
 *  itself stores no free text a client could forge. */
export function pactNotificationText(args: {
  type: StudyPactNotificationType;
  actorName: string;
  goalLabel: string;
  streak?: number;
}): { headline: string; body: string } {
  const name = args.actorName.trim() || "Your friend";
  switch (args.type) {
    case "pact_accepted":
      return {
        headline: "Study Pact accepted!",
        body: `${name} accepted your Study Pact — ${args.goalLabel} every day, tracked from your real studying. Your streak starts when you both finish today.`,
      };
    case "pact_declined":
      return {
        headline: "Study Pact declined",
        body: `${name} declined the Study Pact request (${args.goalLabel}). You can send a new request any time.`,
      };
    case "pact_ended":
      return {
        headline: "Study Pact ended",
        body: `${name} ended your Study Pact (${args.goalLabel}). You can start a new one from the Study Hub or Friends.`,
      };
    case "friend_completed":
      return {
        headline: `${name} finished today's goal!`,
        body: `${name} completed ${args.goalLabel} today. Finish yours before midnight to keep your pact streak going.`,
      };
    case "streak_at_risk":
      return {
        headline: "Your pact streak is about to expire!",
        body: `You haven't finished ${args.goalLabel} yet today${
          args.streak && args.streak > 0
            ? ` — your ${args.streak}-day streak with ${name} ends at midnight`
            : ` — your streak with ${name} ends at midnight`
        }. A little studying now saves it.`,
      };
  }
}

// ---------------------------------------------------------------------------
// Missing-migration detection (reviews pattern, lib/reviews.ts)
// ---------------------------------------------------------------------------

const PACT_TABLE_NAME_RE =
  /study_pacts|study_pact_progress|study_pact_notifications/i;

export function isMissingStudyPactTable(
  error: { code?: string; message?: string } | null | undefined
): boolean {
  if (!error) return false;
  const message = error.message ?? "";
  if (error.code === "42P01" || error.code === "PGRST205") {
    return !message || PACT_TABLE_NAME_RE.test(message);
  }
  if (!PACT_TABLE_NAME_RE.test(message)) return false;
  return (
    /relation .* does not exist/i.test(message) ||
    /could not find the table .* in the schema cache/i.test(message)
  );
}

// ---------------------------------------------------------------------------
// Top-banner batching (Wave 43 Job I2)
//
// There is no bell drawer in this app, and overdue tasks never
// render as top alerts (they are inline labels in the school
// panels) — so batching lives inside the top banner component
// itself (components/StudyPact.tsx StudyPactTopBanner), reusing
// the same big bold surface. Rapid-fire similar alerts collapse
// into ONE grouped entry that expands to the individual items;
// every per-item action (Accept Pact / Decline / Dismiss) stays
// available on the expanded items exactly as ungrouped.
// ---------------------------------------------------------------------------

export type PactBannerKind = "pact_request" | StudyPactNotificationType;

export type PactBannerItemLike = {
  id: string;
  kind: PactBannerKind;
  createdAt: string; // ISO timestamp
};

export type PactBannerEntry<T extends PactBannerItemLike> = {
  /** Stable key for expand/collapse state. */
  key: string;
  kind: PactBannerKind;
  items: T[];
  /** True when 2+ similar items collapsed into one entry. */
  grouped: boolean;
};

/** Similar alerts arriving within this gap chain into one group. */
export const PACT_BANNER_GROUP_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Banner priority (Wave 43 Job T): actionable/urgent first —
 * Study Pact requests (someone is waiting on your answer), then
 * streak-at-risk (the urgent deadline: expires at midnight),
 * then friend-finished, then pact outcome updates. There is no
 * due-date alert surface in this banner (overdue tasks are
 * inline labels in the school panels), so streak-at-risk is the
 * urgent-deadline entry that pins near the top.
 */
export const PACT_BANNER_KIND_PRIORITY: Record<PactBannerKind, number> = {
  pact_request: 0,
  streak_at_risk: 1,
  friend_completed: 2,
  pact_accepted: 3,
  pact_declined: 4,
  pact_ended: 5,
};

/**
 * Group banner items by kind: items of the same kind whose
 * timestamps chain within the window (each consecutive gap
 * <= window) collapse into one grouped entry; a lone item stays
 * a single entry; different kinds never merge. Entries are
 * ordered by PACT_BANNER_KIND_PRIORITY (requests + urgent
 * deadlines first, banner uncluttered), ties keeping
 * first-appearance order; items keep input order inside their
 * entry. Items with unparseable timestamps never group (they
 * render singly rather than disappearing into a cluster).
 */
export function groupPactBannerItems<T extends PactBannerItemLike>(
  items: T[],
  windowMs: number = PACT_BANNER_GROUP_WINDOW_MS
): Array<PactBannerEntry<T>> {
  const clusters: Array<{ kind: PactBannerKind; items: T[] }> = [];
  for (const item of items) {
    const time = Date.parse(item.createdAt);
    let placed = false;
    if (!Number.isNaN(time)) {
      for (const cluster of clusters) {
        if (cluster.kind !== item.kind) continue;
        const chains = cluster.items.some((other) => {
          const otherTime = Date.parse(other.createdAt);
          return (
            !Number.isNaN(otherTime) &&
            Math.abs(time - otherTime) <= windowMs
          );
        });
        if (chains) {
          cluster.items.push(item);
          placed = true;
          break;
        }
      }
    }
    if (!placed) clusters.push({ kind: item.kind, items: [item] });
  }
  return clusters
    .map((cluster, index) => ({
      // Keyed on the OLDEST item so dismissing/answering the newest
      // does not collapse an expanded group mid-interaction.
      key: `${cluster.kind}:${cluster.items[cluster.items.length - 1].id}`,
      kind: cluster.kind,
      items: cluster.items,
      grouped: cluster.items.length > 1,
      index,
    }))
    .sort(
      (a, b) =>
        PACT_BANNER_KIND_PRIORITY[a.kind] -
          PACT_BANNER_KIND_PRIORITY[b.kind] || a.index - b.index
    )
    .map(({ index: _index, ...entry }) => entry);
}

/** Headline for a grouped entry, e.g. "3 new Study Pact requests!" */
export function pactBannerGroupHeadline(
  kind: PactBannerKind,
  count: number
): string {
  switch (kind) {
    case "pact_request":
      return `${count} new Study Pact requests!`;
    case "friend_completed":
      return `${count} pact friends finished today's goal!`;
    case "streak_at_risk":
      return `${count} pact streaks are about to expire!`;
    case "pact_accepted":
      return `${count} Study Pacts accepted!`;
    case "pact_declined":
      return `${count} Study Pact requests declined`;
    case "pact_ended":
      return `${count} Study Pacts ended`;
  }
}

/** Pure expand/collapse toggle for grouped entries. */
export function toggleExpandedGroup(
  expanded: ReadonlySet<string>,
  key: string
): Set<string> {
  const next = new Set(expanded);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return next;
}
