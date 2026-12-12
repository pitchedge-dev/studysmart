/**
 * Study signals (Wave 43 Job E) — the two per-student signals the
 * guide used to throw away:
 *
 * 1. Brain Dump BLIND SPOTS: the yellow "Missing — go back and learn
 *    these" points (and misconceptions) from an AI-graded Brain Dump.
 *    Before this, only the score was stored (lib/brainDump.ts), so
 *    the Graded Final Test could not weight its toughest questions
 *    toward what the student actually missed. Now the latest graded
 *    dump's blind spots persist per (account, guide) and feed
 *    lib/blindSpotWeighting.ts.
 *
 * 2. CONFIDENCE PULSES: the end-of-section Still confused / Getting
 *    it / Mastered taps. Before this there was only a whole-guide
 *    1–5 check that fed nothing. Pulses persist per (account, guide,
 *    section), move the Test Readiness gauge live (lib/readiness.ts)
 *    and put Still-confused sections first in the next-day countdown
 *    plan (lib/dayPlan.ts via components/StudyPlan.tsx).
 *
 * Persistence, honestly: localStorage per (account, guide) is always
 * written first — it works signed-out and before migration 0065 is
 * applied. When signed in, the same rows are ALSO upserted to
 * Supabase (brain_dump_blind_spots / confidence_pulses, migration
 * 0065, RLS own-rows-only) and read back merged by recordedAt, so a
 * second device sees them. Every server call is best-effort: a
 * missing table (migration not applied yet), offline, or signed-out
 * state leaves the local copy standing and never throws into the UI.
 * Nothing here invents a signal: blind spots exist only after a real
 * graded dump named them, pulses only after a real tap.
 */

export type BlindSpotKind = "missing" | "misconception";

export type BlindSpot = {
  /** The exact point the graded dump missed / got wrong. */
  concept: string;
  kind: BlindSpotKind;
  recordedAt: string;
};

export type ConfidenceLevel = "confused" | "getting" | "mastered";

export type ConfidencePulse = {
  /** Stable section identity inside the guide (e.g. "module-2"). */
  sectionKey: string;
  /** The section's real title, for the countdown plan. */
  sectionTitle: string;
  level: ConfidenceLevel;
  recordedAt: string;
};

export const BLIND_SPOTS_EVENT = "studysmart:blind-spots";
export const CONFIDENCE_PULSE_EVENT = "studysmart:confidence-pulse";

export const MAX_BLIND_SPOTS = 12;

function safeKeyPart(value: string | null | undefined): string {
  const safe = (value ?? "anon").replace(/[^a-zA-Z0-9:_-]/g, "");
  return safe || "anon";
}

export function blindSpotsStorageKey(userId: string | null, guideKey: string): string {
  return `studysmart-blind-spots:v1:${safeKeyPart(userId)}:${safeKeyPart(guideKey)}`;
}

export function confidencePulsesStorageKey(userId: string | null, guideKey: string): string {
  return `studysmart-confidence-pulses:v1:${safeKeyPart(userId)}:${safeKeyPart(guideKey)}`;
}

/** Normalise one blind-spot text for dedupe/matching. */
export function normalizeBlindSpotText(text: string): string {
  return (text ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * The blind spots from one graded dump: missing points first (the
 * yellow highlights), then misconceptions, trimmed, de-duplicated
 * case-insensitively, capped. An empty result is a real result — a
 * dump that covered everything has no blind spots, and the final
 * test then behaves exactly as it did before this feature.
 */
export function blindSpotsFromGrade(
  grade: { missingPoints?: unknown; misconceptions?: unknown } | null | undefined,
  recordedAt: string
): BlindSpot[] {
  if (!grade) return [];
  const out: BlindSpot[] = [];
  const seen = new Set<string>();
  const add = (list: unknown, kind: BlindSpotKind) => {
    if (!Array.isArray(list)) return;
    for (const raw of list) {
      if (typeof raw !== "string") continue;
      const concept = raw.trim().replace(/\s+/g, " ").slice(0, 240);
      if (!concept) continue;
      const key = normalizeBlindSpotText(concept);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ concept, kind, recordedAt });
      if (out.length >= MAX_BLIND_SPOTS) return;
    }
  };
  add(grade.missingPoints, "missing");
  add(grade.misconceptions, "misconception");
  return out;
}

export function isBlindSpot(value: unknown): value is BlindSpot {
  if (typeof value !== "object" || value === null) return false;
  const b = value as Record<string, unknown>;
  return (
    typeof b.concept === "string" &&
    b.concept.trim().length > 0 &&
    (b.kind === "missing" || b.kind === "misconception") &&
    typeof b.recordedAt === "string" &&
    b.recordedAt.length > 0
  );
}

export function isConfidencePulse(value: unknown): value is ConfidencePulse {
  if (typeof value !== "object" || value === null) return false;
  const p = value as Record<string, unknown>;
  return (
    typeof p.sectionKey === "string" &&
    p.sectionKey.trim().length > 0 &&
    typeof p.sectionTitle === "string" &&
    (p.level === "confused" || p.level === "getting" || p.level === "mastered") &&
    typeof p.recordedAt === "string" &&
    p.recordedAt.length > 0
  );
}

/**
 * Merge two pulse lists: the latest tap per section wins (a student
 * who was confused yesterday and mastered it today is mastered).
 * Pure — used for local+server merge and for applying one new tap.
 */
export function mergeConfidencePulses(
  a: ConfidencePulse[],
  b: ConfidencePulse[]
): ConfidencePulse[] {
  const bySection = new Map<string, ConfidencePulse>();
  for (const pulse of [...a, ...b].filter(isConfidencePulse)) {
    const prev = bySection.get(pulse.sectionKey);
    if (!prev || pulse.recordedAt >= prev.recordedAt) {
      bySection.set(pulse.sectionKey, pulse);
    }
  }
  return [...bySection.values()].sort((x, y) =>
    x.sectionKey.localeCompare(y.sectionKey)
  );
}

/**
 * Merge two blind-spot sets: the set from the LATEST graded dump
 * wins whole (a re-grade that covers a point retires it; mixing sets
 * from different dumps would keep targeting gaps already closed).
 * An empty newer set therefore clears older spots — but only when it
 * carries a recordedAt at least as new, which callers pass via
 * `emptyRecordedAt` (the grade time of a dump with no misses).
 */
export function mergeBlindSpots(
  a: BlindSpot[],
  b: BlindSpot[],
  emptyRecordedAt?: { a?: string; b?: string }
): BlindSpot[] {
  const latestOf = (list: BlindSpot[], emptyAt?: string) =>
    list.length > 0
      ? list.reduce((m, s) => (s.recordedAt > m ? s.recordedAt : m), "")
      : (emptyAt ?? "");
  const aAt = latestOf(a, emptyRecordedAt?.a);
  const bAt = latestOf(b, emptyRecordedAt?.b);
  if (!aAt && !bAt) return [];
  return bAt >= aAt ? b.filter(isBlindSpot) : a.filter(isBlindSpot);
}

/** Counts for the readiness formula (lib/readiness.ts). */
export function confidencePulseCounts(pulses: ConfidencePulse[]): {
  confused: number;
  getting: number;
  mastered: number;
  pulsed: number;
} {
  const valid = mergeConfidencePulses(pulses, []);
  return {
    confused: valid.filter((p) => p.level === "confused").length,
    getting: valid.filter((p) => p.level === "getting").length,
    mastered: valid.filter((p) => p.level === "mastered").length,
    pulsed: valid.length,
  };
}

/** Still-confused section titles, most recent tap first — the
 *  countdown plan's priority list. */
export function stillConfusedTitles(pulses: ConfidencePulse[]): string[] {
  return mergeConfidencePulses(pulses, [])
    .filter((p) => p.level === "confused" && p.sectionTitle.trim())
    .sort((x, y) => (y.recordedAt > x.recordedAt ? 1 : -1))
    .map((p) => p.sectionTitle.trim());
}

// ---------------------------------------------------------------------------
// Browser storage (localStorage) — thin wrappers over the pure helpers.
// ---------------------------------------------------------------------------

type StorageLike = Pick<Storage, "getItem" | "setItem">;

function defaultStorage(storage?: StorageLike): StorageLike | null {
  return storage ?? (typeof window === "undefined" ? null : window.localStorage);
}

function readJsonList<T>(
  key: string,
  guard: (v: unknown) => v is T,
  storage?: StorageLike
): T[] {
  const store = defaultStorage(storage);
  if (!store) return [];
  try {
    const raw = store.getItem(key);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(guard);
  } catch {
    return [];
  }
}

function writeJsonList(key: string, list: unknown[], storage?: StorageLike): void {
  const store = defaultStorage(storage);
  if (!store) return;
  try {
    store.setItem(key, JSON.stringify(list));
  } catch {
    // Storage full/blocked — the in-memory value still stands.
  }
}

function announce(event: string, detail: Record<string, unknown>): void {
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(new CustomEvent(event, { detail }));
  } catch {
    // Event dispatch never blocks the save.
  }
}

export function loadBlindSpots(
  userId: string | null,
  guideKey: string,
  storage?: StorageLike
): BlindSpot[] {
  return readJsonList(blindSpotsStorageKey(userId, guideKey), isBlindSpot, storage);
}

/** Persist the latest graded dump's blind spots (replacing any older
 *  set for this guide) and announce it so a mounted final-test card /
 *  readiness meter can refresh without a reload. */
export function saveBlindSpots(
  userId: string | null,
  guideKey: string,
  spots: BlindSpot[],
  storage?: StorageLike
): BlindSpot[] {
  const clean = spots.filter(isBlindSpot).slice(0, MAX_BLIND_SPOTS);
  writeJsonList(blindSpotsStorageKey(userId, guideKey), clean, storage);
  announce(BLIND_SPOTS_EVENT, { guideKey, count: clean.length });
  if (userId) void syncBlindSpotsToServer(userId, guideKey, clean);
  return clean;
}

export function loadConfidencePulses(
  userId: string | null,
  guideKey: string,
  storage?: StorageLike
): ConfidencePulse[] {
  return mergeConfidencePulses(
    readJsonList(confidencePulsesStorageKey(userId, guideKey), isConfidencePulse, storage),
    []
  );
}

/** Record one end-of-section tap: latest per section wins, persisted
 *  locally, announced for the live readiness gauge + countdown plan,
 *  and best-effort synced to the server when signed in. */
export function saveConfidencePulse(
  userId: string | null,
  guideKey: string,
  pulse: ConfidencePulse,
  storage?: StorageLike
): ConfidencePulse[] {
  const next = mergeConfidencePulses(loadConfidencePulses(userId, guideKey, storage), [pulse]);
  writeJsonList(confidencePulsesStorageKey(userId, guideKey), next, storage);
  announce(CONFIDENCE_PULSE_EVENT, { guideKey, sectionKey: pulse.sectionKey, level: pulse.level });
  if (userId) void syncConfidencePulseToServer(userId, guideKey, pulse);
  return next;
}

// ---------------------------------------------------------------------------
// Server sync (migration 0065) — best-effort, never throws. The tables
// may not exist yet (the migration ships file-only until applied), so
// every failure is silent and the local copy remains the truth.
// ---------------------------------------------------------------------------

async function supabaseClient() {
  try {
    const mod = await import("./supabase");
    return mod.getSupabase();
  } catch {
    return null;
  }
}

export async function syncBlindSpotsToServer(
  userId: string,
  guideKey: string,
  spots: BlindSpot[]
): Promise<boolean> {
  try {
    const sb = await supabaseClient();
    if (!sb) return false;
    // Replace the whole set for this guide: delete then insert, so a
    // re-grade that closed a gap retires it server-side too.
    const del = await sb
      .from("brain_dump_blind_spots")
      .delete()
      .eq("user_id", userId)
      .eq("guide_key", guideKey);
    if (del.error) return false;
    if (spots.length === 0) return true;
    const { error } = await sb.from("brain_dump_blind_spots").insert(
      spots.map((s) => ({
        user_id: userId,
        guide_key: guideKey,
        concept: s.concept,
        kind: s.kind,
        recorded_at: s.recordedAt,
      }))
    );
    return !error;
  } catch {
    return false;
  }
}

export async function syncConfidencePulseToServer(
  userId: string,
  guideKey: string,
  pulse: ConfidencePulse
): Promise<boolean> {
  try {
    const sb = await supabaseClient();
    if (!sb) return false;
    const { error } = await sb.from("confidence_pulses").upsert(
      {
        user_id: userId,
        guide_key: guideKey,
        section_key: pulse.sectionKey,
        section_title: pulse.sectionTitle,
        level: pulse.level,
        recorded_at: pulse.recordedAt,
      },
      { onConflict: "user_id,guide_key,section_key" }
    );
    return !error;
  } catch {
    return false;
  }
}

/** Read the server copy and merge it into local (latest wins). Safe
 *  to call signed-out / pre-migration: returns the local copy. */
export async function loadBlindSpotsMerged(
  userId: string | null,
  guideKey: string
): Promise<BlindSpot[]> {
  const local = loadBlindSpots(userId, guideKey);
  if (!userId) return local;
  try {
    const sb = await supabaseClient();
    if (!sb) return local;
    const { data, error } = await sb
      .from("brain_dump_blind_spots")
      .select("concept,kind,recorded_at")
      .eq("user_id", userId)
      .eq("guide_key", guideKey);
    if (error || !Array.isArray(data)) return local;
    const remote: BlindSpot[] = data
      .map((r) => ({
        concept: String((r as Record<string, unknown>).concept ?? ""),
        kind: (r as Record<string, unknown>).kind as BlindSpotKind,
        recordedAt: String((r as Record<string, unknown>).recorded_at ?? ""),
      }))
      .filter(isBlindSpot);
    const merged = mergeBlindSpots(local, remote);
    if (merged !== local) {
      writeJsonList(blindSpotsStorageKey(userId, guideKey), merged);
    }
    return merged;
  } catch {
    return local;
  }
}

export async function loadConfidencePulsesMerged(
  userId: string | null,
  guideKey: string
): Promise<ConfidencePulse[]> {
  const local = loadConfidencePulses(userId, guideKey);
  if (!userId) return local;
  try {
    const sb = await supabaseClient();
    if (!sb) return local;
    const { data, error } = await sb
      .from("confidence_pulses")
      .select("section_key,section_title,level,recorded_at")
      .eq("user_id", userId)
      .eq("guide_key", guideKey);
    if (error || !Array.isArray(data)) return local;
    const remote: ConfidencePulse[] = data
      .map((r) => ({
        sectionKey: String((r as Record<string, unknown>).section_key ?? ""),
        sectionTitle: String((r as Record<string, unknown>).section_title ?? ""),
        level: (r as Record<string, unknown>).level as ConfidenceLevel,
        recordedAt: String((r as Record<string, unknown>).recorded_at ?? ""),
      }))
      .filter(isConfidencePulse);
    const merged = mergeConfidencePulses(local, remote);
    writeJsonList(confidencePulsesStorageKey(userId, guideKey), merged);
    return merged;
  } catch {
    return local;
  }
}
