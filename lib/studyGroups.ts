/**
 * Auto-Balanced Study Groups (Batch 4, B5) — pure logic.
 *
 * Groups are built from real class mastery data (the student tracker:
 * 7-day accuracy + struggling concepts from recorded wrong answers).
 * Nothing is invented: a student with too few answered questions has
 * accuracy null and counts as "developing" until there is evidence.
 */

export type GroupStudent = {
  id: string;
  name: string;
  /** 0..1, or null when fewer than 5 questions were answered. */
  accuracy: number | null;
  answered: number;
  strugglingConcepts: string[];
};

export type MasteryBand = "mastered" | "developing" | "struggling";

/** Mastered: ≥80% accuracy on ≥5 questions and no struggling concept.
 *  Struggling: accuracy <60% (≥5 questions) or 2+ struggling concepts.
 *  Everyone else is developing. */
export function classifyMastery(s: GroupStudent): MasteryBand {
  if (s.strugglingConcepts.length >= 2) return "struggling";
  if (s.accuracy !== null && s.answered >= 5) {
    if (s.accuracy >= 0.8 && s.strugglingConcepts.length === 0) return "mastered";
    if (s.accuracy < 0.6) return "struggling";
  }
  return "developing";
}

export type StudyGroup = {
  name: string;
  members: GroupStudent[];
  /** Why these students are together, in plain words. */
  rationale: string;
};

function accuracyOf(s: GroupStudent): number {
  return s.accuracy ?? 0.5;
}

/** Balanced groups (default): snake-draft students sorted by accuracy
 *  across groups, so every group mixes mastered and struggling
 *  students — the mastered students can support the struggling ones. */
export function buildBalancedGroups(students: GroupStudent[], groupSize = 4): StudyGroup[] {
  if (students.length === 0) return [];
  const sorted = [...students].sort((a, b) => accuracyOf(b) - accuracyOf(a));
  const groupCount = Math.max(1, Math.ceil(sorted.length / groupSize));
  const buckets: GroupStudent[][] = Array.from({ length: groupCount }, () => []);
  // Snake draft: strongest to group 0, next to group 1, … then reverse.
  sorted.forEach((s, i) => {
    const round = Math.floor(i / groupCount);
    const idx = round % 2 === 0 ? i % groupCount : groupCount - 1 - (i % groupCount);
    buckets[idx].push(s);
  });
  return buckets
    .filter((b) => b.length > 0)
    .map((members, i) => {
      const bands = members.map(classifyMastery);
      const mastered = bands.filter((b) => b === "mastered").length;
      const struggling = bands.filter((b) => b === "struggling").length;
      return {
        name: `Study Group ${String.fromCharCode(65 + i)}`,
        members,
        rationale:
          mastered > 0 && struggling > 0
            ? `${mastered} mastered · ${struggling} struggling — mixed levels so stronger students support the ones who need it.`
            : `${members.length} students, mixed levels.`,
      };
    });
}

/** Shared-weakness groups: students who struggle with the same
 *  concepts go together, so the teacher can target one weak spot per
 *  group. Students with no struggling concepts form a mixed group. */
export function buildSharedWeaknessGroups(students: GroupStudent[], groupSize = 4): StudyGroup[] {
  if (students.length === 0) return [];
  const remaining = [...students];
  const groups: StudyGroup[] = [];
  let letter = 0;
  while (remaining.length > 0) {
    // Seed: the student with the most struggling concepts.
    remaining.sort((a, b) => b.strugglingConcepts.length - a.strugglingConcepts.length);
    const seed = remaining.shift()!;
    const members = [seed];
    const concepts = new Set(seed.strugglingConcepts);
    while (members.length < groupSize && remaining.length > 0) {
      // Best next member: most struggling concepts shared with the group.
      let bestIdx = -1;
      let bestShared = -1;
      remaining.forEach((s, i) => {
        const shared = s.strugglingConcepts.filter((c) => concepts.has(c)).length;
        if (shared > bestShared) {
          bestShared = shared;
          bestIdx = i;
        }
      });
      if (bestShared <= 0) break;
      const [next] = remaining.splice(bestIdx, 1);
      members.push(next);
      next.strugglingConcepts.forEach((c) => concepts.add(c));
    }
    const sharedConcepts = [...concepts].slice(0, 3);
    groups.push({
      name: `Study Group ${String.fromCharCode(65 + letter)}`,
      members,
      rationale:
        sharedConcepts.length > 0
          ? `Shared weak spot${sharedConcepts.length > 1 ? "s" : ""}: ${sharedConcepts.join(", ")}.`
          : "No shared weak spots recorded — mixed group.",
    });
    letter += 1;
  }
  return groups;
}

export function buildStudyGroups(
  students: GroupStudent[],
  groupSize = 4,
  mode: "balanced" | "shared-weakness" = "balanced"
): StudyGroup[] {
  return mode === "shared-weakness"
    ? buildSharedWeaknessGroups(students, groupSize)
    : buildBalancedGroups(students, groupSize);
}
