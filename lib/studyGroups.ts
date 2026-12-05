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

// ---------------------------------------------------------------------------
// Study Buddy pact server sync (Dec 5, gap-closure job 3) — minimal.
// A pact code maps to one shared row in study_buddy_pacts (migration
// 0025). Each device upserts its own member entry ({name, doneDates})
// into the row's `members` jsonb, so either side can see the other's
// check-ins. Everything degrades to local-only when the table is not
// applied yet, the user is signed out, or the network fails — the
// manual-confirmation flow in StudyBuddyPact keeps working either way.
// ---------------------------------------------------------------------------

export type PactMember = {
  name: string;
  doneDates: string[];
};

export type StudyBuddyPactRow = {
  pact_code: string;
  goal: string;
  goal_kind: "flashcards" | "pomodoro";
  goal_count: number;
  members: PactMember[];
  created_at?: string;
};

/** Pact codes are 6 chars, uppercase, no look-alikes (0/O/1/I). */
export function normalizePactCode(code: string | null | undefined): string {
  return (code ?? "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/**
 * Merge two member lists by name (case-insensitive): doneDates are
 * unioned and sorted, so a device that was offline and one that was
 * online converge on the same list instead of one overwriting the
 * other. Pure — round-trips in the tests.
 */
export function mergePactMembers(
  existing: PactMember[],
  incoming: PactMember[]
): PactMember[] {
  const byName = new Map<string, PactMember>();
  for (const m of [...existing, ...incoming]) {
    const key = m.name.trim().toLowerCase();
    if (!key) continue;
    const prev = byName.get(key);
    if (!prev) {
      byName.set(key, { name: m.name.trim(), doneDates: [...m.doneDates] });
    } else {
      const merged = Array.from(new Set([...prev.doneDates, ...m.doneDates])).sort();
      byName.set(key, { name: prev.name, doneDates: merged });
    }
  }
  return [...byName.values()];
}

/** The other member's entry (the partner), or null when unknown. */
export function partnerEntry(members: PactMember[], myName: string): PactMember | null {
  const mine = myName.trim().toLowerCase();
  return members.find((m) => m.name.trim().toLowerCase() !== mine) ?? null;
}

/** Read the shared row for a pact code, or null (missing table / no row). */
export async function fetchStudyBuddyPact(
  code: string
): Promise<StudyBuddyPactRow | null> {
  // Dynamic import: keeps this module loadable without the Supabase
  // client (pure-logic tests), the client is only needed at call time.
  const { getSupabase } = await import("./supabase");
  const sb = getSupabase();
  if (!sb) return null;
  const { data, error } = await sb
    .from("study_buddy_pacts")
    .select("pact_code, goal, goal_kind, goal_count, members, created_at")
    .eq("pact_code", normalizePactCode(code))
    .maybeSingle();
  if (error || !data) return null;
  const row = data as StudyBuddyPactRow;
  return { ...row, members: Array.isArray(row.members) ? row.members : [] };
}

/**
 * Create the row for a new pact, or merge my member entry into the
 * existing row when the code is already taken (joining). Returns the
 * merged member list, or null when the server is unavailable — the
 * caller keeps the pact local-only in that case.
 */
export async function upsertStudyBuddyPact(
  input: Omit<StudyBuddyPactRow, "created_at">,
  myName: string,
  myDoneDates: string[],
  createdBy?: string | null
): Promise<PactMember[] | null> {
  const { getSupabase } = await import("./supabase");
  const sb = getSupabase();
  if (!sb) return null;
  const code = normalizePactCode(input.pact_code);
  if (!code) return null;
  const existing = await fetchStudyBuddyPact(code);
  const merged = mergePactMembers(existing?.members ?? [], [
    { name: myName, doneDates: myDoneDates },
  ]);
  if (!existing) {
    const { error } = await sb.from("study_buddy_pacts").insert({
      pact_code: code,
      goal: input.goal,
      goal_kind: input.goal_kind,
      goal_count: input.goal_count,
      members: merged,
      created_by: createdBy ?? null,
    });
    if (error) return null;
    return merged;
  }
  const { error } = await sb
    .from("study_buddy_pacts")
    .update({ members: merged })
    .eq("pact_code", code);
  if (error) return null;
  return merged;
}
