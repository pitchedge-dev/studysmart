/**
 * Wave 84 — offline saved guides (idea 8).
 *
 * Real saved guides only: entries are copied verbatim from the
 * account's own saved-guide rows (or a guide just opened) into
 * IndexedDB on this device. Nothing is seeded or invented; an empty
 * cache shows an empty library.
 *
 * Two kinds of entries:
 *  - "explicit": the student tapped "Save offline" — never pruned.
 *  - "recent": auto-cached when a saved guide is opened — pruned to
 *    the most recent RECENT_CAP so the cache cannot grow forever.
 *
 * The pure helpers (manifest, pruning, extraction) are unit-tested;
 * the IndexedDB wrapper is browser-only and fails honestly (throws)
 * when storage is unavailable instead of pretending to save.
 */

export const OFFLINE_DB_NAME = "studysmart-offline";
export const OFFLINE_STORE = "guides";
export const RECENT_CAP = 20;

export type OfflineSource = "explicit" | "recent";

export type OfflineGuideEntry = {
  id: string;
  title: string;
  topic: string;
  subject: string | null;
  source: OfflineSource;
  savedAt: number;
  lastOpenedAt: number;
  /** The saved guide JSON exactly as stored on the account row. */
  guide: Record<string, unknown>;
  /** Row-level quiz JSON when present. */
  quiz: unknown;
  bytes: number;
};

export type OfflineManifest = {
  count: number;
  explicitCount: number;
  recentCount: number;
  totalBytes: number;
};

export function estimateBytes(value: unknown): number {
  try {
    return new TextEncoder().encode(JSON.stringify(value) ?? "").length;
  } catch {
    return 0;
  }
}

export function formatOfflineBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function buildOfflineEntry(input: {
  id: string;
  title: string;
  topic: string;
  subject?: string | null;
  guide: Record<string, unknown>;
  quiz?: unknown;
  source: OfflineSource;
  now: number;
  existing?: OfflineGuideEntry | null;
}): OfflineGuideEntry {
  const entry: OfflineGuideEntry = {
    id: input.id,
    title: input.title || input.topic || "Study guide",
    topic: input.topic || input.title || "Study guide",
    subject: input.subject ?? null,
    source:
      input.existing?.source === "explicit" ? "explicit" : input.source,
    savedAt: input.existing?.savedAt ?? input.now,
    lastOpenedAt: input.now,
    guide: input.guide,
    quiz: input.quiz ?? null,
    bytes: 0,
  };
  entry.bytes = estimateBytes({ guide: entry.guide, quiz: entry.quiz });
  return entry;
}

export function isOfflineGuideEntry(value: unknown): value is OfflineGuideEntry {
  if (!value || typeof value !== "object") return false;
  const e = value as Record<string, unknown>;
  return (
    typeof e.id === "string" &&
    e.id.length > 0 &&
    typeof e.title === "string" &&
    typeof e.topic === "string" &&
    (e.source === "explicit" || e.source === "recent") &&
    typeof e.savedAt === "number" &&
    typeof e.lastOpenedAt === "number" &&
    !!e.guide &&
    typeof e.guide === "object" &&
    typeof e.bytes === "number"
  );
}

export function offlineManifest(entries: OfflineGuideEntry[]): OfflineManifest {
  return {
    count: entries.length,
    explicitCount: entries.filter((e) => e.source === "explicit").length,
    recentCount: entries.filter((e) => e.source === "recent").length,
    totalBytes: entries.reduce((sum, e) => sum + (e.bytes || 0), 0),
  };
}

/**
 * Ids to evict so only the newest RECENT_CAP auto-cached guides stay.
 * Explicit saves are never evicted. Pure — tested.
 */
export function pruneRecentIds(
  entries: OfflineGuideEntry[],
  cap: number = RECENT_CAP,
): string[] {
  const recent = entries
    .filter((e) => e.source === "recent")
    .sort((a, b) => b.lastOpenedAt - a.lastOpenedAt);
  return recent.slice(Math.max(0, cap)).map((e) => e.id);
}

export function sortOfflineEntries(
  entries: OfflineGuideEntry[],
): OfflineGuideEntry[] {
  return [...entries].sort((a, b) => b.lastOpenedAt - a.lastOpenedAt);
}

export type OfflineFlashcard = { term: string; definition: string };
export type OfflineQuizQuestion = {
  question: string;
  correctAnswer: string;
  explanation: string;
};

/** Flashcards come from the guide's own key terms — never invented. */
export function extractFlashcards(
  guide: Record<string, unknown>,
): OfflineFlashcard[] {
  const terms = guide.keyTerms;
  if (!Array.isArray(terms)) return [];
  return terms
    .filter(
      (t): t is OfflineFlashcard =>
        !!t &&
        typeof t === "object" &&
        typeof (t as OfflineFlashcard).term === "string" &&
        typeof (t as OfflineFlashcard).definition === "string",
    )
    .map((t) => ({ term: t.term, definition: t.definition }));
}

/** Quiz from the guide's own quiz/final review, else the row quiz. */
export function extractQuiz(entry: {
  guide: Record<string, unknown>;
  quiz: unknown;
}): OfflineQuizQuestion[] {
  const candidates: unknown[] = [
    entry.guide.quiz,
    (entry.guide.finalReview as { questions?: unknown } | undefined)?.questions,
    entry.quiz,
  ];
  for (const candidate of candidates) {
    if (!Array.isArray(candidate)) continue;
    const questions = candidate
      .filter(
        (q): q is OfflineQuizQuestion =>
          !!q &&
          typeof q === "object" &&
          typeof (q as OfflineQuizQuestion).question === "string" &&
          typeof (q as OfflineQuizQuestion).correctAnswer === "string",
      )
      .map((q) => ({
        question: q.question,
        correctAnswer: q.correctAnswer,
        explanation:
          typeof q.explanation === "string" ? q.explanation : "",
      }));
    if (questions.length > 0) return questions;
  }
  return [];
}

export function guideMarkdown(guide: Record<string, unknown>): string {
  return typeof guide.studyGuide === "string" ? guide.studyGuide : "";
}

/* ---------------- IndexedDB (browser only) ---------------- */

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("Offline storage is not available in this browser."));
      return;
    }
    const req = indexedDB.open(OFFLINE_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(OFFLINE_STORE)) {
        db.createObjectStore(OFFLINE_STORE, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
      reject(req.error ?? new Error("Could not open offline storage."));
  });
}

function tx<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const transaction = db.transaction(OFFLINE_STORE, mode);
        const request = run(transaction.objectStore(OFFLINE_STORE));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () =>
          reject(request.error ?? new Error("Offline storage failed."));
        transaction.oncomplete = () => db.close();
        transaction.onerror = () => db.close();
      }),
  );
}

export async function listOfflineGuides(): Promise<OfflineGuideEntry[]> {
  const all = await tx<unknown[]>("readonly", (store) => store.getAll());
  return sortOfflineEntries(all.filter(isOfflineGuideEntry));
}

export async function getOfflineGuide(
  id: string,
): Promise<OfflineGuideEntry | null> {
  const value = await tx<unknown>("readonly", (store) => store.get(id));
  return isOfflineGuideEntry(value) ? value : null;
}

export async function saveOfflineGuide(
  input: Omit<Parameters<typeof buildOfflineEntry>[0], "now" | "existing">,
): Promise<OfflineGuideEntry> {
  const existing = await getOfflineGuide(input.id).catch(() => null);
  const entry = buildOfflineEntry({ ...input, now: Date.now(), existing });
  await tx("readwrite", (store) => store.put(entry));
  const entries = await listOfflineGuides();
  for (const evictId of pruneRecentIds(entries)) {
    await tx("readwrite", (store) => store.delete(evictId));
  }
  return entry;
}

export async function removeOfflineGuide(id: string): Promise<void> {
  await tx("readwrite", (store) => store.delete(id));
}

export async function clearOfflineGuides(): Promise<void> {
  await tx("readwrite", (store) => store.clear());
}
