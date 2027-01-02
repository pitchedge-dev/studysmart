/**
 * Wave 121 — family seasonal quests + custom family quest/event.
 * Seasonal quest is generated from the real calendar date (no fake
 * progress: progress comes from real family activity metrics).
 * A custom quest/event auto-includes every linked family-plan
 * member — participants are never hand-picked.
 */
import type { QuestMetric } from "./familyPortal";

export type SeasonalQuest = {
  id: string; title: string; plain: string; metric: QuestMetric;
  target: number; season: string; endsOn: string;
};

const SEASONS: Array<{ months: number[]; name: string; title: string; metric: QuestMetric; target: number; plain: string }> = [
  { months: [11, 0, 1], name: "Winter", title: "Winter Warm-Up", metric: "focusMinutes", target: 300, plain: "300 focus minutes together before spring" },
  { months: [2, 3, 4], name: "Spring", title: "Spring Sprint", metric: "questionsAnswered", target: 200, plain: "Answer 200 questions as a family this spring" },
  { months: [5, 6, 7], name: "Summer", title: "Summer Explorers", metric: "guidesGenerated", target: 12, plain: "Make 12 study guides together this summer" },
  { months: [8, 9, 10], name: "Fall", title: "Fall Focus", metric: "sectionsCompleted", target: 40, plain: "Finish 40 guide sections as a family this fall" },
];

export function seasonalQuest(now: Date): SeasonalQuest {
  const s = SEASONS.find((x) => x.months.includes(now.getMonth())) ?? SEASONS[0];
  // Season end: last day of the season's final month (wrapping year for winter).
  const lastMonth = s.months[s.months.length - 1];
  const year = now.getFullYear() + (s.name === "Winter" && now.getMonth() === 11 ? 1 : 0);
  const end = new Date(year, lastMonth + 1, 0);
  const p = (n: number) => String(n).padStart(2, "0");
  return {
    id: `seasonal-${s.name.toLowerCase()}-${year}`,
    title: s.title, plain: s.plain, metric: s.metric, target: s.target,
    season: s.name,
    endsOn: `${end.getFullYear()}-${p(end.getMonth() + 1)}-${p(end.getDate())}`,
  };
}

export type FamilyEventInput = {
  title: string; kind: "quest" | "event"; metric?: QuestMetric | null;
  target?: number | null; startsOn: string; endsOn: string;
};

export function validateFamilyEvent(input: FamilyEventInput): string | null {
  if (!input.title.trim()) return "Give it a name.";
  if (input.title.trim().length > 80) return "Keep the name under 80 characters.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.startsOn) || !/^\d{4}-\d{2}-\d{2}$/.test(input.endsOn))
    return "Pick a start and end date.";
  if (input.endsOn < input.startsOn) return "The end date is before the start date.";
  if (input.kind === "quest") {
    if (!input.metric) return "Pick what the quest counts.";
    if (!input.target || input.target < 1 || input.target > 100000) return "Set a target between 1 and 100,000.";
  }
  return null;
}

/** Every linked member joins — deduped, order preserved. */
export function allFamilyParticipants(seats: Array<{ userId: string | null }>): string[] {
  return [...new Set(seats.map((s) => s.userId).filter((x): x is string => Boolean(x)))];
}
