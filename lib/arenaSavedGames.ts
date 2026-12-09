/**
 * Wave 27 Job B — the Arena's "Your saved games" list (Dec 9 re-test
 * follow-ups at 218f79d).
 *
 * The Dec 9 re-test found the list broken three ways at once:
 *
 *  (1) It said "No saved games yet" for an account whose arena games
 *      (Calvin Cycle Showdown, Moon Match Sprint, Quiz Showdown:
 *      Solar System, …) were all listed in Your Study Guides. The
 *      load went through listMyGuides, which swallows EVERY error
 *      and returns [] — so a refused read (an expired token at Arena
 *      mount is refused by RLS, the same stale-token failure Wave 21
 *      proved on writes) read exactly like "no games", and the
 *      error + Retry UI the section already has could never fire.
 *  (2) It hung on "Loading your saved games…" for 60s+: the read
 *      had no timeout, so a stalled request never resolved.
 *  (3) The load effect depended on onOpenSavedGame, which app/page
 *      re-creates on every render — so the load re-fired on every
 *      parent render, and overlapping loads could resolve out of
 *      order (a slow stale load overwriting a fresh list with []).
 *
 * This module holds the parts of that fix a node test can prove
 * without a network, a database, or a browser: which rows count as
 * a saved arena game, and the timeout race that bounds every load.
 * The Supabase read itself (listMyGuidesDetailed, which reports
 * its error instead of swallowing it) and the session refresh
 * before it live in lib/supabase.ts and components/BattleArena.tsx,
 * pinned by source assertions in lib/w27-job-b.test.ts.
 */

/** A load that has not answered in this long is a failed load, not
 *  a slow one — the section shows its honest error + Retry instead
 *  of spinning forever (the Dec 9 60s+ hang). Reads normally
 *  resolve in well under two seconds. */
export const SAVED_GAMES_LOAD_TIMEOUT_MS = 15_000;

/** The rows listMyGuides returns: only kind + game matter here. */
export type SavedGameRowShape = {
  kind: string;
  game?: unknown;
};

/** True when a study_guides row is a saved arena game: kind "game"
 *  (the value saveGameToAccount writes) AND a real game payload.
 *  A kind="game" row whose game column is null — or not an object —
 *  is not openable, so it is not listed: its Open button would
 *  open nothing. Study guides (kind "guide") are never listed
 *  here, even if a stray row carried a game payload. */
export function isSavedArenaGameRow(
  row: SavedGameRowShape | null | undefined
): boolean {
  if (!row || typeof row !== "object") return false;
  if (row.kind !== "game") return false;
  const game = (row as { game?: unknown }).game;
  return typeof game === "object" && game !== null;
}

/** The account's saved arena games, in the order they arrived
 *  (listMyGuides orders newest first — selection never reorders).
 *  Null / empty input is an empty list, never a crash. */
export function selectSavedArenaGames<T extends SavedGameRowShape>(
  rows: readonly T[] | null | undefined
): T[] {
  if (!Array.isArray(rows)) return [];
  return rows.filter(isSavedArenaGameRow);
}

/**
 * Race a promise against a clock: resolves / rejects with the
 * promise's own outcome when it answers in time, and rejects with
 * a timeout error when it does not. A late answer is swallowed, so
 * a promise that resolves after the timeout can never surface as
 * an unhandled rejection.
 */
export function withLoadTimeout<T>(
  promise: Promise<T>,
  ms: number,
  label = "load"
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${ms}ms`));
    }, ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}
