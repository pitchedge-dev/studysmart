/**
 * Wrong Answer Autopsy (Batch 3, item 4) — pure logic.
 *
 * Detects patterns in a student's own wrong answers and names their
 * #1 Test Trap. Patterns are computed ONLY from attempts the student
 * actually made (with measured seconds per question) — nothing is
 * inferred from a single miss, and a pattern needs at least 2
 * matching misses before it is named.
 *
 * Patterns:
 *  - rushing: wrong in under 10 seconds
 *  - second-guessing: changed an answer away from the correct one
 *  - similar-vocab confusion: picked an option that shares most of
 *    its words with the correct answer
 *  - slow-but-wrong: wrong after a long think (30s+) — a knowledge gap
 */

export type AutopsyAttempt = {
  question: string;
  picked: string;
  correctAnswer: string;
  correct: boolean;
  /** Seconds spent on the question, measured by the quiz timer.
   *  Optional: when the timing wasn't measured, the rushing and
   *  slow-but-wrong checks are skipped rather than guessed. */
  secondsSpent?: number;
  /** First pick, when the student changed their answer. */
  firstPick?: string | null;
};

export type TrapKind = "rushing" | "second-guessing" | "similar-vocab" | "slow-but-wrong" | "none";

export type AutopsyResult = {
  totalWrong: number;
  counts: Record<Exclude<TrapKind, "none">, number>;
  topTrap: TrapKind;
  /** Human-readable card line, or null when no pattern is strong enough. */
  card: string | null;
  advice: string | null;
};

const TRAP_COPY: Record<Exclude<TrapKind, "none">, { card: string; advice: string }> = {
  rushing: {
    card: "Your #1 Test Trap: Rushing",
    advice:
      "You get questions wrong in under 10 seconds. Slow down: read the whole question, cover the options, and answer in your head before you look.",
  },
  "second-guessing": {
    card: "Your #1 Test Trap: Second-Guessing",
    advice:
      "You keep changing correct first answers to wrong ones. Trust your first instinct unless you can point to a fact that proves it wrong.",
  },
  "similar-vocab": {
    card: "Your #1 Test Trap: Look-Alike Words",
    advice:
      "You mix up terms that sound or look alike. Make a flashcard pair for each confused pair and drill the difference, not just the definition.",
  },
  "slow-but-wrong": {
    card: "Your #1 Test Trap: Slow But Stuck",
    advice:
      "You think a long time and still miss it — that is a knowledge gap, not a speed problem. Re-study the concept, then re-test it tomorrow.",
  },
};

function wordSet(s: string): Set<string> {
  return new Set(
    s
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2)
  );
}

function similarVocab(picked: string, correct: string): boolean {
  const p = wordSet(picked);
  const c = wordSet(correct);
  if (p.size === 0 || c.size === 0) return false;
  let shared = 0;
  for (const w of p) if (c.has(w)) shared += 1;
  // Most of the picked answer's words also appear in the correct one.
  return shared / p.size >= 0.6 && shared >= 2;
}

export function autopsy(attempts: AutopsyAttempt[]): AutopsyResult {
  const wrong = attempts.filter((a) => !a.correct);
  const counts: Record<Exclude<TrapKind, "none">, number> = {
    rushing: 0,
    "second-guessing": 0,
    "similar-vocab": 0,
    "slow-but-wrong": 0,
  };
  for (const a of wrong) {
    if (typeof a.secondsSpent === "number") {
      if (a.secondsSpent < 10) counts.rushing += 1;
      if (a.secondsSpent >= 30) counts["slow-but-wrong"] += 1;
    }
    if (
      a.firstPick &&
      a.firstPick.trim().toLowerCase() === a.correctAnswer.trim().toLowerCase() &&
      a.picked.trim().toLowerCase() !== a.correctAnswer.trim().toLowerCase()
    ) {
      counts["second-guessing"] += 1;
    }
    if (similarVocab(a.picked, a.correctAnswer)) counts["similar-vocab"] += 1;
  }
  const order: Array<Exclude<TrapKind, "none">> = [
    "rushing",
    "second-guessing",
    "similar-vocab",
    "slow-but-wrong",
  ];
  let topTrap: TrapKind = "none";
  let topCount = 0;
  for (const kind of order) {
    if (counts[kind] > topCount) {
      topCount = counts[kind];
      topTrap = kind;
    }
  }
  // A trap needs at least 2 matching misses — one bad question is noise.
  if (topCount < 2) {
    return { totalWrong: wrong.length, counts, topTrap: "none", card: null, advice: null };
  }
  const copy = TRAP_COPY[topTrap as Exclude<TrapKind, "none">];
  return {
    totalWrong: wrong.length,
    counts,
    topTrap,
    card: `${copy.card} — ${topCount} of your last ${wrong.length} misses.`,
    advice: copy.advice,
  };
}

// ---------------------------------------------------------------------------
// Snap-to-Solve persistence (Dec 5, gap-closure job 3).
//
// Mistakes Snap-to-Solve detects used to live only in component state
// — gone on refresh, invisible to Autopsy. They are now saved in
// localStorage AND (best-effort, signed-in only) in the snap_mistakes
// table (migration 0025), so Autopsy can see them across sessions.
// The detection itself stays AI-assisted best-effort: a persisted
// mistake is still labelled low/medium/high confidence, never fact.
// ---------------------------------------------------------------------------

export type SnapMistake = {
  questionRef: string;
  whatWentWrong: string;
  misconception: string;
  confidence: "low" | "medium" | "high";
  topic?: string | null;
  detectedAt: string;
};

const SNAP_MISTAKES_KEY = "studysmart-snap-mistakes:v1";

/** Snap mistakes as Autopsy attempts: wrong answers with no timing
 *  (rushing / slow-but-wrong checks are skipped, never guessed) and
 *  no correct answer recorded — they count toward totalWrong only. */
export function snapMistakesToAttempts(mistakes: SnapMistake[]): AutopsyAttempt[] {
  return mistakes.map((m) => ({
    question: m.questionRef,
    picked: m.whatWentWrong,
    correctAnswer: "",
    correct: false,
  }));
}

function dedupeMistakes(list: SnapMistake[]): SnapMistake[] {
  const seen = new Set<string>();
  return list.filter((m) => {
    const key = `${m.questionRef}|||${m.whatWentWrong}`.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function loadSnapMistakesLocal(): SnapMistake[] {
  try {
    const raw = window.localStorage.getItem(SNAP_MISTAKES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as SnapMistake[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveSnapMistakesLocal(list: SnapMistake[]): void {
  try {
    window.localStorage.setItem(SNAP_MISTAKES_KEY, JSON.stringify(list.slice(0, 100)));
  } catch {
    // Storage unavailable — mistakes stay in memory for this session.
  }
}

/**
 * Persist newly detected mistakes locally + to Supabase (best-effort).
 * Returns the merged local list. Server failures never throw — the
 * local copy is the fallback Autopsy reads.
 */
export async function recordSnapMistakes(
  mistakes: Array<Omit<SnapMistake, "detectedAt"> & { detectedAt?: string }>,
  studentId?: string | null,
  topic?: string | null
): Promise<SnapMistake[]> {
  const stamped: SnapMistake[] = mistakes.map((m) => ({
    ...m,
    topic: topic ?? m.topic ?? null,
    detectedAt: m.detectedAt ?? new Date().toISOString(),
  }));
  const merged = dedupeMistakes([...loadSnapMistakesLocal(), ...stamped]);
  saveSnapMistakesLocal(merged);
  // Dynamic import: keeps this module loadable without the Supabase
  // client (pure-logic tests); the client is only needed at call time.
  const { getSupabase } = await import("./supabase");
  const sb = getSupabase();
  if (sb && studentId) {
    try {
      await sb.from("snap_mistakes").insert(
        stamped.map((m) => ({
          student_id: studentId,
          topic: m.topic,
          question_ref: m.questionRef,
          mistake: m.whatWentWrong,
          misconception: m.misconception,
          confidence: m.confidence,
          detected_at: m.detectedAt,
        }))
      );
    } catch {
      // Server unavailable or migration 0025 not applied — local copy stands.
    }
  }
  return merged;
}

/** All persisted mistakes: local first, then the server rows (deduped). */
export async function loadSnapMistakes(
  studentId?: string | null
): Promise<SnapMistake[]> {
  const local = loadSnapMistakesLocal();
  const { getSupabase } = await import("./supabase");
  const sb = getSupabase();
  if (!sb || !studentId) return local;
  try {
    const { data, error } = await sb
      .from("snap_mistakes")
      .select("question_ref, mistake, misconception, confidence, topic, detected_at")
      .eq("student_id", studentId)
      .order("detected_at", { ascending: false })
      .limit(100);
    if (error || !data) return local;
    const server = (data as Array<Record<string, string>>).map((r) => ({
      questionRef: r.question_ref,
      whatWentWrong: r.mistake,
      misconception: r.misconception,
      confidence: (r.confidence ?? "low") as SnapMistake["confidence"],
      topic: r.topic ?? null,
      detectedAt: r.detected_at,
    }));
    return dedupeMistakes([...local, ...server]);
  } catch {
    return local;
  }
}
