/**
 * Wave 54 — Your Path: a whole-site progress map.
 *
 * Built ONLY from the student's real answer records (guide_errors /
 * local error tracking, the same source Review Path and mastery use).
 * Nothing premade, no invented topics: a subject lane exists only
 * where the student has actually answered questions, and every node
 * is a real concept they attempted.
 *
 * Node status:
 *  - mastered: 2+ correct in a row (the existing MASTERY_STREAK rule)
 *  - weak:     missed at least once, not yet mastered
 *  - learning: attempted, no misses yet, not yet proven mastered
 * The first non-mastered node in each lane (weakest first) is "next".
 */
import type { GuideErrorRecord } from "./errorTracking";
import { MASTERY_STREAK } from "./errorTracking";
import { autoClassifySubject, type SubjectTag } from "./subjectClassifier";

export type PathNodeStatus = "mastered" | "weak" | "learning";

export type PathNode = {
  id: string;
  guideKey: string;
  conceptTitle: string;
  moduleTitle: string;
  subject: SubjectTag;
  status: PathNodeStatus;
  isNext: boolean;
  misses: number;
  totalAttempts: number;
  correctStreak: number;
  /** 0..1 share of attempts that were not misses (honest, derived). */
  accuracy: number;
};

export type PathLane = {
  subject: SubjectTag;
  nodes: PathNode[];
  mastered: number;
  weak: number;
  learning: number;
  /** mastered / total nodes, 0..1 */
  progress: number;
  nextNode: PathNode | null;
};

export type YourPath = {
  lanes: PathLane[];
  totalNodes: number;
  totalMastered: number;
  totalWeak: number;
  /** Single best next step across all lanes (weakest weak node). */
  nextStep: PathNode | null;
};

export function pathNodeStatus(r: GuideErrorRecord): PathNodeStatus {
  if (r.correctStreak >= MASTERY_STREAK) return "mastered";
  if (r.misses > 0) return "weak";
  return "learning";
}

const STATUS_ORDER: Record<PathNodeStatus, number> = {
  mastered: 0,
  learning: 1,
  weak: 2,
};

/** Dedupe the same concept answered under multiple guide copies:
 *  keep the record with the most attempts (most evidence). */
export function buildYourPath(
  entries: Array<{ guideKey: string; record: GuideErrorRecord }>
): YourPath {
  const byConcept = new Map<string, { guideKey: string; record: GuideErrorRecord }>();
  for (const e of entries) {
    if (!e.record.conceptTitle?.trim() || e.record.totalAttempts <= 0) continue;
    const key = e.record.conceptTitle.trim().toLowerCase();
    const prev = byConcept.get(key);
    if (!prev || e.record.totalAttempts > prev.record.totalAttempts) {
      byConcept.set(key, e);
    }
  }

  const bySubject = new Map<SubjectTag, PathNode[]>();
  for (const { guideKey, record } of byConcept.values()) {
    const subject = autoClassifySubject({
      title: `${record.conceptTitle} ${record.moduleTitle ?? ""}`,
      text: record.lastQuestion ?? "",
    }).subject_tag;
    const node: PathNode = {
      id: `${guideKey}:${record.conceptTitle}`,
      guideKey,
      conceptTitle: record.conceptTitle,
      moduleTitle: record.moduleTitle ?? "",
      subject,
      status: pathNodeStatus(record),
      isNext: false,
      misses: record.misses,
      totalAttempts: record.totalAttempts,
      correctStreak: record.correctStreak,
      accuracy:
        record.totalAttempts > 0
          ? Math.max(0, Math.min(1, 1 - record.misses / record.totalAttempts))
          : 0,
    };
    const arr = bySubject.get(subject) ?? [];
    arr.push(node);
    bySubject.set(subject, arr);
  }

  const lanes: PathLane[] = [...bySubject.entries()].map(([subject, nodes]) => {
    // Path order: mastered first (done), then learning, then weak —
    // within weak, most misses first so "next" is the weakest spot.
    nodes.sort(
      (a, b) =>
        STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
        b.misses - a.misses ||
        b.totalAttempts - a.totalAttempts ||
        a.conceptTitle.localeCompare(b.conceptTitle)
    );
    const nextNode =
      nodes
        .filter((n) => n.status !== "mastered")
        .sort((a, b) => b.misses - a.misses || b.totalAttempts - a.totalAttempts)[0] ??
      null;
    if (nextNode) nextNode.isNext = true;
    const mastered = nodes.filter((n) => n.status === "mastered").length;
    return {
      subject,
      nodes,
      mastered,
      weak: nodes.filter((n) => n.status === "weak").length,
      learning: nodes.filter((n) => n.status === "learning").length,
      progress: nodes.length ? mastered / nodes.length : 0,
      nextNode,
    };
  });

  // Lanes needing attention first, then biggest lanes.
  lanes.sort((a, b) => b.weak - a.weak || b.nodes.length - a.nodes.length);

  const all = lanes.flatMap((l) => l.nodes);
  const nextStep =
    all
      .filter((n) => n.status === "weak")
      .sort((a, b) => b.misses - a.misses || b.totalAttempts - a.totalAttempts)[0] ??
    all.find((n) => n.isNext) ??
    null;

  return {
    lanes,
    totalNodes: all.length,
    totalMastered: all.filter((n) => n.status === "mastered").length,
    totalWeak: all.filter((n) => n.status === "weak").length,
    nextStep,
  };
}

/** A guideKey that can be opened as /guide/<id> (saved-guide UUID). */
export function isOpenableGuideKey(guideKey: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    guideKey
  );
}
