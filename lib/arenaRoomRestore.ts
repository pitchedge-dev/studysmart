/**
 * Battle Arena live rooms — reload restore (Wave 43.5).
 *
 * Two-screen test finding: host reloading mid-lobby landed on Study
 * Hub with the room gone — the room code lived only in React state.
 * Fix: while a live room is open, its code is persisted (localStorage)
 * AND mirrored into the URL (?section=arena&arena=ARENA-XXXXXX via
 * replaceState, no history spam). On cold load the home page opens
 * the Arena section when either signal is present, and BattleArena
 * rejoins by code — the server join path is a rejoin for existing
 * members, so score/hearts/question/host role come back intact
 * (lib/arenaRoomServer.ts joinArenaRoom F1). Leaving the room (or a
 * finished/full/not-found join) clears both signals, so a stale code
 * can never yank a student back into a dead room days later: stored
 * codes also expire after ACTIVE_ROOM_TTL_MS.
 */

import { formatArenaCode, parseArenaCode } from "./arenaRoom";

export const ACTIVE_ARENA_ROOM_KEY = "studysmart-arena-active-room";
/** A classroom game never legitimately spans this; past it the stored
 *  code is treated as abandoned and dropped. */
export const ACTIVE_ARENA_ROOM_TTL_MS = 6 * 60 * 60 * 1000;

export type ActiveArenaRoom = { code: string; savedAtMs: number };

type StorageLike = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
};

export function saveActiveArenaRoom(
  storage: StorageLike,
  code: string,
  nowMs: number
): void {
  const parsed = parseArenaCode(code);
  if (!parsed) return;
  try {
    storage.setItem(
      ACTIVE_ARENA_ROOM_KEY,
      JSON.stringify({ code: parsed, savedAtMs: nowMs } satisfies ActiveArenaRoom)
    );
  } catch {
    // Storage full/blocked — the URL param still carries the code.
  }
}

export function loadActiveArenaRoom(
  storage: StorageLike,
  nowMs: number
): ActiveArenaRoom | null {
  let raw: string | null = null;
  try {
    raw = storage.getItem(ACTIVE_ARENA_ROOM_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<ActiveArenaRoom>;
    const code = parseArenaCode(parsed.code);
    const savedAtMs =
      typeof parsed.savedAtMs === "number" && Number.isFinite(parsed.savedAtMs)
        ? parsed.savedAtMs
        : null;
    if (!code || savedAtMs === null) {
      clearActiveArenaRoom(storage);
      return null;
    }
    if (nowMs - savedAtMs > ACTIVE_ARENA_ROOM_TTL_MS || savedAtMs > nowMs) {
      clearActiveArenaRoom(storage);
      return null;
    }
    return { code, savedAtMs };
  } catch {
    clearActiveArenaRoom(storage);
    return null;
  }
}

export function clearActiveArenaRoom(storage: StorageLike): void {
  try {
    storage.removeItem(ACTIVE_ARENA_ROOM_KEY);
  } catch {
    // Nothing to clear if storage is unavailable.
  }
}

/**
 * URL for "this tab is in live room CODE": section=arena so a reload
 * re-opens Battle Arena, arena=ARENA-XXXXXX so BattleArena rejoins.
 * Other params (browse criteria etc.) are preserved.
 */
export function urlWithActiveArenaRoom(url: string, code: string): string {
  const parsed = parseArenaCode(code);
  if (!parsed) return url;
  try {
    const u = new URL(url);
    u.searchParams.set("section", "arena");
    u.searchParams.set("arena", formatArenaCode(parsed));
    return u.toString();
  } catch {
    return url;
  }
}

/** Drop the arena param on leave; section stays so Back/reload lands
 *  on the Arena hub, not inside a room the player just left. */
export function urlWithoutActiveArenaRoom(url: string): string {
  try {
    const u = new URL(url);
    u.searchParams.delete("arena");
    return u.toString();
  } catch {
    return url;
  }
}

/**
 * Which room (if any) a cold load should restore into: an explicit
 * ?arena= link wins (shared join link / QR), else the persisted
 * active room from before the reload. Null = plain Arena hub.
 */
export function arenaRoomToRestore(args: {
  urlArenaParam: string | null | undefined;
  stored: ActiveArenaRoom | null;
}): string | null {
  return parseArenaCode(args.urlArenaParam) ?? args.stored?.code ?? null;
}
