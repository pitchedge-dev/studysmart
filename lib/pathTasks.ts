/**
 * Wave 75 — Personal Tasks: the Your Path improvement plan.
 *
 * Aarav (Dec 26 night): "manage the task section better instead of
 * just adding tasks from your teachers. Make it so that the tasks
 * from your teachers only pop up on school accounts and then make
 * it so there's your task[s] [for your] path, what you need to do
 * to improve your path."
 *
 * Every task here is DERIVED from the student's real records —
 * due spaced-repetition reviews and weak concepts (guide_errors,
 * via lib/review + lib/yourPath), today's/this week's real
 * activity (lib/activity), and their last opened guide. Nothing
 * premade, no invented topics: a concept task exists only for a
 * concept the student actually attempted.
 *
 * Completion is never faked and never a manual checkbox: a task
 * reads done only when the real activity behind it happened
 * (studied today, hit the daily question goal, played an Arena
 * game this week…). Open concept tasks clear themselves by
 * leaving the due/weak set once the student answers them right —
 * the derivation simply stops producing them.
 */
import type { YourPath } from "./yourPath";
import { DAILY_GOAL_QUESTIONS, type ActivityDay, type LastGuide } from "./activity";

export type PathTaskActionKind =
  | "review"
  | "make-guide"
  | "memorize"
  | "arena"
  | "open-guide"
  | "test";

export type PathTask = {
  id: string;
  group: "today" | "week";
  title: string;
  /** Why this task is on the list — the real number behind it. */
  why: string;
  actionLabel: string;
  action: {
    kind: PathTaskActionKind;
    topic?: string;
    guideId?: string;
  };
  done: boolean;
  /** e.g. "3 of 5" for the daily question goal. */
  progressLabel?: string;
};

export type PathTaskPlan = {
  today: PathTask[];
  week: PathTask[];
  /** Today's completion, for the progress ring. */
  todayDone: number;
  todayTotal: number;
  /** 0..1 */
  todayProgress: number;
};

export type DueConceptInput = {
  conceptTitle: string;
  misses: number;
  overdueDays: number;
};

export type PathTaskInput = {
  path: YourPath;
  /** Weak concepts due for review today, most overdue first. */
  due: DueConceptInput[];
  days: Record<string, ActivityDay>;
  streak: number;
  lastGuide: LastGuide | null;
  /** Local date key YYYY-MM-DD for "today" (injectable for tests). */
  todayKey: string;
};

function dayOf(days: Record<string, ActivityDay>, key: string): ActivityDay | undefined {
  return days[key];
}

function isStudyDay(day: ActivityDay | undefined): boolean {
  if (!day) return false;
  return (
    day.questionsAnswered > 0 ||
    day.guidesGenerated > 0 ||
    day.sectionsCompleted > 0 ||
    day.arenaGames > 0 ||
    day.focusSessions > 0
  );
}

/** Monday of the week containing a YYYY-MM-DD key, as a key. */
export function weekStartKey(todayKey: string): string {
  const d = new Date(`${todayKey}T12:00:00`);
  const dow = d.getDay(); // 0 Sun … 6 Sat
  const back = dow === 0 ? 6 : dow - 1;
  d.setDate(d.getDate() - back);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function sumWeek(
  days: Record<string, ActivityDay>,
  todayKey: string,
  pick: (d: ActivityDay) => number
): number {
  const start = weekStartKey(todayKey);
  let total = 0;
  for (const [key, day] of Object.entries(days)) {
    if (key >= start && key <= todayKey) total += pick(day);
  }
  return total;
}

export function buildPathTasks(input: PathTaskInput): PathTaskPlan {
  const { path, due, days, streak, lastGuide, todayKey } = input;
  const today = dayOf(days, todayKey);
  const studiedToday = isStudyDay(today);
  const questionsToday = today?.questionsAnswered ?? 0;
  const guidesThisWeek = sumWeek(days, todayKey, (d) => d.guidesGenerated);
  const arenaThisWeek = sumWeek(days, todayKey, (d) => d.arenaGames);
  const hasAnyGuide =
    Object.values(days).some((d) => d.guidesGenerated > 0) || path.totalNodes > 0;

  const todayTasks: PathTask[] = [];
  const weekTasks: PathTask[] = [];
  const usedConcepts = new Set<string>();
  const claim = (title: string) => usedConcepts.add(title.trim().toLowerCase());
  const claimed = (title: string) => usedConcepts.has(title.trim().toLowerCase());

  // --- Today -------------------------------------------------------

  // Streak: start / keep / kept — done only by really studying today.
  todayTasks.push({
    id: "streak",
    group: "today",
    title: studiedToday
      ? streak > 0
        ? `Streak kept — ${streak} day${streak === 1 ? "" : "s"}`
        : "Studied today"
      : streak > 0
        ? `Keep your ${streak}-day streak alive`
        : "Start a streak — study something today",
    why: studiedToday
      ? "You already studied today, so today counts."
      : streak > 0
        ? "One real study session today keeps the streak going."
        : "Your first study session today starts day 1.",
    actionLabel: studiedToday ? "Study more" : "Study now",
    action: { kind: due.length > 0 ? "review" : "make-guide" },
    done: studiedToday,
  });

  // Daily question goal (the app's existing DAILY_GOAL_QUESTIONS).
  todayTasks.push({
    id: "daily-goal",
    group: "today",
    title: `Answer ${DAILY_GOAL_QUESTIONS} questions`,
    why:
      questionsToday >= DAILY_GOAL_QUESTIONS
        ? `Done — ${questionsToday} answered today.`
        : "Small daily reps are what move Your Path nodes to mastered.",
    actionLabel: "Answer questions",
    action: { kind: due.length > 0 ? "review" : "make-guide" },
    done: questionsToday >= DAILY_GOAL_QUESTIONS,
    progressLabel: `${Math.min(questionsToday, DAILY_GOAL_QUESTIONS)} of ${DAILY_GOAL_QUESTIONS}`,
  });

  // Due reviews: up to 3 named concepts, most overdue first. Each
  // clears itself once answered right (it leaves the due set).
  for (const concept of due.slice(0, 3)) {
    claim(concept.conceptTitle);
    todayTasks.push({
      id: `review:${concept.conceptTitle.toLowerCase()}`,
      group: "today",
      title: `Review ${concept.conceptTitle}`,
      why:
        concept.overdueDays > 0
          ? `Due ${concept.overdueDays} day${concept.overdueDays === 1 ? "" : "s"} ago — missed ${concept.misses} time${concept.misses === 1 ? "" : "s"} so far.`
          : `Due today — missed ${concept.misses} time${concept.misses === 1 ? "" : "s"} so far.`,
      actionLabel: "Review it",
      action: { kind: "review", topic: concept.conceptTitle },
      done: false,
    });
  }
  if (due.length > 3) {
    const extra = due.length - 3;
    todayTasks.push({
      id: "review:more",
      group: "today",
      title: `Clear ${extra} more due review${extra === 1 ? "" : "s"}`,
      why: `${due.length} concepts are due today in total.`,
      actionLabel: "Open review",
      action: { kind: "review" },
      done: false,
    });
  }

  // Weakest weak spot not already due today.
  const weakest = path.lanes
    .flatMap((l) => l.nodes)
    .filter((n) => n.status === "weak" && !claimed(n.conceptTitle))
    .sort((a, b) => b.misses - a.misses || b.totalAttempts - a.totalAttempts)[0];
  if (weakest && due.length === 0) {
    claim(weakest.conceptTitle);
    todayTasks.push({
      id: `weak:${weakest.conceptTitle.toLowerCase()}`,
      group: "today",
      title: `Fix your weak spot: ${weakest.conceptTitle}`,
      why: `Missed ${weakest.misses} of ${weakest.totalAttempts} attempts — your weakest node on Your Path.`,
      actionLabel: "Make a guide on it",
      action: { kind: "make-guide", topic: weakest.conceptTitle },
      done: false,
    });
  }

  // Continue the last guide, if it wasn't already today's work.
  if (
    lastGuide?.guideId &&
    lastGuide.title.trim() &&
    (lastGuide.openedAt.slice(0, 10) !== todayKey ||
      (today?.sectionsCompleted ?? 0) === 0)
  ) {
    todayTasks.push({
      id: "continue-guide",
      group: "today",
      title: `Continue ${lastGuide.title}`,
      why: "The last guide you opened — finishing it moves its concepts along your path.",
      actionLabel: "Open guide",
      action: { kind: "open-guide", guideId: lastGuide.guideId },
      done: false,
    });
  }

  // Brand-new student: the honest first step, nothing invented.
  if (!hasAnyGuide) {
    todayTasks.push({
      id: "first-guide",
      group: "today",
      title: "Make your first study guide",
      why: "Your Path builds itself from the questions you answer — it starts with one guide.",
      actionLabel: "Make a guide",
      action: { kind: "make-guide" },
      done: false,
    });
  }

  // --- This week -----------------------------------------------------

  const weakestLane = path.lanes.find((l) => l.weak > 0) ?? path.lanes[0];
  weekTasks.push({
    id: "week-arena",
    group: "week",
    title: weakestLane
      ? `Play a Battle Arena game on ${weakestLane.subject}`
      : "Play a Battle Arena game",
    why:
      arenaThisWeek > 0
        ? `Done — ${arenaThisWeek} game${arenaThisWeek === 1 ? "" : "s"} played this week.`
        : weakestLane && weakestLane.weak > 0
          ? `${weakestLane.subject} has ${weakestLane.weak} weak spot${weakestLane.weak === 1 ? "" : "s"} — a game is the fastest reps.`
          : "A game a week keeps recall sharp.",
    actionLabel: "Play Arena",
    action: { kind: "arena", topic: weakestLane?.nextNode?.conceptTitle },
    done: arenaThisWeek > 0,
  });

  // Memorization on the weakest concept not already tasked today.
  const memorizeTarget =
    weakest ??
    path.lanes
      .flatMap((l) => l.nodes)
      .filter((n) => n.status !== "mastered" && !claimed(n.conceptTitle))
      .sort((a, b) => b.misses - a.misses)[0];
  if (memorizeTarget) {
    claim(memorizeTarget.conceptTitle);
    weekTasks.push({
      id: `week-memorize:${memorizeTarget.conceptTitle.toLowerCase()}`,
      group: "week",
      title: `Memorize ${memorizeTarget.conceptTitle}`,
      why:
        memorizeTarget.misses > 0
          ? "Memorization mode drills exactly the facts you keep missing."
          : "Memorization mode drills it until it sticks for good.",
      actionLabel: "Memorize it",
      action: { kind: "memorize", topic: memorizeTarget.conceptTitle },
      done: false,
    });
  }

  // One correct answer from mastered (correctStreak 1 of MASTERY 2).
  const almostMastered = path.lanes
    .flatMap((l) => l.nodes)
    .filter(
      (n) =>
        n.status === "learning" && n.correctStreak >= 1 && !claimed(n.conceptTitle)
    )
    .sort((a, b) => b.totalAttempts - a.totalAttempts)[0];
  if (almostMastered) {
    claim(almostMastered.conceptTitle);
    weekTasks.push({
      id: `week-master:${almostMastered.conceptTitle.toLowerCase()}`,
      group: "week",
      title: `Master ${almostMastered.conceptTitle}`,
      why: "One more correct answer in a row and this node turns mastered.",
      actionLabel: "Review it",
      action: { kind: "review", topic: almostMastered.conceptTitle },
      done: false,
    });
  }

  weekTasks.push({
    id: "week-guides",
    group: "week",
    title: "Make 2 study guides this week",
    why:
      guidesThisWeek >= 2
        ? `Done — ${guidesThisWeek} guides made this week.`
        : "New guides add new nodes to Your Path to master.",
    actionLabel: "Make a guide",
    action: { kind: "make-guide" },
    done: guidesThisWeek >= 2,
    progressLabel: `${Math.min(guidesThisWeek, 2)} of 2`,
  });

  const todayCapped = todayTasks.slice(0, 6);
  const weekCapped = weekTasks.slice(0, 4);
  const todayDone = todayCapped.filter((t) => t.done).length;
  return {
    today: todayCapped,
    week: weekCapped,
    todayDone,
    todayTotal: todayCapped.length,
    todayProgress: todayCapped.length ? todayDone / todayCapped.length : 0,
  };
}
