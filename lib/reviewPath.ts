/**
 * Review Path — Duolingo-style subject-by-subject review before a test.
 *
 * Two honest sources, nothing premade:
 *  1. The student's OWN weak concepts (error records), grouped into
 *     subject lanes and chunked into path nodes (≤3 concepts/node).
 *  2. A full review the student asks for: subject + topic/test typed
 *     by them; the five nodes are generic stages (structure only) and
 *     every question is generated on demand by /api/review-path.
 *
 * Progress (completed nodes, path coins) persists per account in
 * localStorage; coins/streak themselves still flow through the existing
 * activity system via onActivity in the component.
 */
import { autoClassifySubject, SUBJECT_TAGS, type SubjectTag } from "./subjectClassifier";
import type { DueConcept } from "./review";

export { SUBJECT_TAGS, type SubjectTag };

export const REVIEW_PATH_STAGES = [
  { id: "foundations", label: "Foundations", focus: "the core definitions and mechanisms everything else builds on, tested through scenarios not recall" },
  { id: "mechanisms", label: "Core mechanisms", focus: "causal chains: why each step happens and what breaks if one part changes" },
  { id: "hard-scenarios", label: "Hard scenarios", focus: "unfamiliar multi-step scenarios and data the student must interpret, above test difficulty" },
  { id: "traps", label: "Trap drill", focus: "the classic misconceptions and near-miss traps for this topic, each question baiting the common wrong answer" },
  { id: "final-boss", label: "Final boss", focus: "a mixed, hardest set combining every part of the topic under test-like pressure" },
] as const;

export type ReviewNode = {
  id: string;
  subject: SubjectTag;
  label: string;
  /** Weak concepts in this node (empty for full-review stage nodes). */
  concepts: DueConcept[];
  stageId?: string;
};

export type SubjectPath = {
  subject: SubjectTag;
  nodes: ReviewNode[];
  dueCount: number;
  weakestMisses: number;
};

export function subjectOfConcept(d: DueConcept): SubjectTag {
  return autoClassifySubject({
    title: `${d.record.conceptTitle} ${d.record.moduleTitle ?? ""}`,
    text: d.record.lastQuestion ?? "",
  }).subject_tag;
}

/** Group due weak concepts into subject lanes, weakest first within a
 *  lane, chunked into nodes of ≤3 concepts. Lanes with nothing due
 *  still appear (empty) so the subject map is complete. */
export function buildSubjectPaths(due: DueConcept[]): SubjectPath[] {
  const bySubject = new Map<SubjectTag, DueConcept[]>();
  for (const d of due) {
    const s = subjectOfConcept(d);
    const arr = bySubject.get(s) ?? [];
    arr.push(d);
    bySubject.set(s, arr);
  }
  return SUBJECT_TAGS.map((subject) => {
    const concepts = (bySubject.get(subject) ?? []).sort(
      (a, b) => b.record.misses - a.record.misses || b.overdueDays - a.overdueDays
    );
    const nodes: ReviewNode[] = [];
    for (let i = 0; i < concepts.length; i += 3) {
      const chunk = concepts.slice(i, i + 3);
      nodes.push({
        id: `weak:${subject}:${chunk.map((c) => c.record.conceptTitle).join("|")}`,
        subject,
        label: chunk.map((c) => c.record.conceptTitle).join(" · "),
        concepts: chunk,
      });
    }
    return {
      subject,
      nodes,
      dueCount: concepts.length,
      weakestMisses: concepts[0]?.record.misses ?? 0,
    };
  }).sort((a, b) => b.dueCount - a.dueCount);
}

/** Five stage nodes for a student-requested full review. */
export function fullReviewNodes(subject: SubjectTag, topic: string): ReviewNode[] {
  return REVIEW_PATH_STAGES.map((s) => ({
    id: `full:${subject}:${topic.trim().toLowerCase()}:${s.id}`,
    subject,
    label: s.label,
    concepts: [],
    stageId: s.id,
  }));
}

export type ReviewPathProgress = {
  completedNodeIds: string[];
  pathXp: number;
  lessonsDone: number;
};

export function reviewPathKey(userId: string | null | undefined): string {
  const safe = (userId ?? "guest").replace(/[^a-zA-Z0-9_-]/g, "");
  return `studysmart:review-path:${safe || "guest"}`;
}

export function loadReviewPathProgress(userId: string | null | undefined): ReviewPathProgress {
  try {
    const raw = window.localStorage.getItem(reviewPathKey(userId));
    if (!raw) return { completedNodeIds: [], pathXp: 0, lessonsDone: 0 };
    const p = JSON.parse(raw) as Partial<ReviewPathProgress>;
    return {
      completedNodeIds: Array.isArray(p.completedNodeIds) ? p.completedNodeIds.filter((x) => typeof x === "string") : [],
      pathXp: typeof p.pathXp === "number" ? p.pathXp : 0,
      lessonsDone: typeof p.lessonsDone === "number" ? p.lessonsDone : 0,
    };
  } catch {
    return { completedNodeIds: [], pathXp: 0, lessonsDone: 0 };
  }
}

export function saveReviewPathProgress(userId: string | null | undefined, p: ReviewPathProgress): void {
  try {
    window.localStorage.setItem(reviewPathKey(userId), JSON.stringify(p));
  } catch {
    // Storage unavailable — progress just won't persist.
  }
}

/** A node is unlocked when it's first, already done, or the previous
 *  node in its lane is done (Duolingo path rule). */
export function nodeState(
  nodes: ReviewNode[],
  index: number,
  completed: string[]
): "done" | "current" | "locked" {
  if (completed.includes(nodes[index].id)) return "done";
  if (index === 0 || completed.includes(nodes[index - 1].id)) return "current";
  return "locked";
}

/** coins for a finished lesson: base per correct + completion bonus,
 *  scaled by accuracy so guessing through earns less. */
export function lessonXp(correct: number, total: number): number {
  if (total <= 0) return 0;
  return correct * 10 + Math.round(20 * (correct / total));
}

/** Pet mood tie-in: driven by the student's overall question % this
 *  session (same signal the pet habitat uses). */
export function petMoodFor(correct: number, answered: number): { label: string; face: string } {
  if (answered === 0) return { label: "Your pet is watching, ready when you are.", face: "🐾" };
  const pct = correct / answered;
  if (pct >= 0.85) return { label: "Your pet is proud and bouncing around its habitat.", face: "🤩" };
  if (pct >= 0.6) return { label: "Your pet is happy and active.", face: "😊" };
  if (pct >= 0.4) return { label: "Your pet is cheering you on — keep going.", face: "💪" };
  return { label: "Your pet believes in you. The teach cards will get you there.", face: "🌱" };
}
