/**
 * Silent Mascot Study Room (Wave 43 Job N) — pure core.
 *
 * Two Study Pact friends who are BOTH running a Pomodoro see each
 * other's mascot (name + accessories) sitting at a virtual desk.
 * ZERO chat: there is no message type, no input, and no free text
 * anywhere in this module's contracts — presence carries only a
 * mascot snapshot and a timer state. If both stay on-tab for the
 * whole session they each earn +25% bonus coins on that session's coins;
 * if either leaves the tab while their timer is running, the bonus
 * is lost for BOTH (normal session coins still counts — leaving never
 * takes away coins already earned by finishing).
 *
 * This file is the pure core + component contract only. Its two
 * dependencies are being built in parallel and are NOT in this tree:
 *   - Job B (Study Pact): supplies the accepted pact + friendship.
 *     This core never decides who is friends — it only checks the
 *     flags Job B hands it (`PactRef.accepted`, `PactRef.areFriends`,
 *     `PactRef.participantIds`) and refuses the bonus when they say no.
 *   - Job D (Supabase Realtime): transports presence. This core
 *     defines the payload (`buildPresencePayload` /
 *     `parsePresencePayload`) and the channel name; Job D moves the
 *     bytes. Presence is ephemeral — nothing here needs a table.
 * coins itself stays with lib/activity.ts: a finished focus session is
 * +25 coins, or +50 tab-locked (`applyFocusSession`). The room bonus is
 * +25% of THAT session coins (rounded to the nearest coins, capped), and
 * integration adds it through the same activity mutation — see
 * `BonusEvaluation.awardKey` for the idempotency contract and
 * migration 0070 for the durable award ledger.
 *
 * Anti-farm rules (all enforced in `evaluatePairBonus`, all plain in
 * the UI copy):
 *   - Completed FULL sessions only: planned duration must be at
 *     least the real 25-minute Pomodoro, and measured running time
 *     (pauses excluded) must reach the planned duration. A 5-minute
 *     "session", or claiming completion early, earns no bonus.
 *   - Paired means the same room session: both records must carry
 *     the same `roomSessionId` + `pactId`, be two different users,
 *     both be pact participants, and have started within
 *     `ROOM_START_WINDOW_MS` of each other.
 *   - Neither may have hidden the tab while their timer was running
 *     (the same visibility rule as FocusTimer's Tab-Lock; hiding
 *     while PAUSED does not break it — a pause is a pause).
 *   - Pauses are capped (`ROOM_MAX_PAUSED_MS` total) and total wall
 *     time is capped, so a session cannot be parked open all day.
 *   - Daily cap: at most `ROOM_MAX_BONUSES_PER_DAY` bonused sessions
 *     per student per day, and one award per room session per
 *     student, ever (`awardKey` + the 0070 unique constraint).
 *
 * Honest limit: visibility and completion are measured on each
 * student's own device, exactly like the existing Tab-Lock. This
 * core makes the rules exact and testable; it cannot prove a remote
 * device really stayed visible. The server-side checks that CAN be
 * made (both completion rows present, pact membership, caps,
 * idempotency) are specified in migration 0070's header.
 *
 * Solo is unchanged: with no pact, `deriveRoomView` returns the
 * "solo" phase and the component renders nothing.
 */

import { MASCOT_ACCESSORIES, mascotDisplay, type MascotPhase } from "./mascot";
import { isPetEggDead, mascotDisplayName, type PetEggState } from "./petEgg";

/** The real Pomodoro focus length (components/FocusTimer.tsx FOCUS_MS).
 *  A room session shorter than this can never earn the bonus. */
export const ROOM_MIN_SESSION_MS = 25 * 60 * 1000;
/** Bonus rate: +25% of the session's coins. */
export const ROOM_BONUS_RATE = 0.25;
/** Hard cap on one session's bonus coins. 25% of the tab-locked 50 coins
 *  session is 12.5 → 13 rounded; the cap keeps any future base-coins
 *  change from inflating the bonus past that. */
export const ROOM_MAX_BONUS_XP = 13;
/** Both friends must start within this window to count as paired. */
export const ROOM_START_WINDOW_MS = 5 * 60 * 1000;
/** Total paused time allowed inside one bonused session. */
export const ROOM_MAX_PAUSED_MS = 10 * 60 * 1000;
/** Wall-clock slack beyond planned + max pause (tick/clock jitter). */
export const ROOM_WALL_SLACK_MS = 5 * 60 * 1000;
/** Anti-farm daily cap on bonused room sessions per student. */
export const ROOM_MAX_BONUSES_PER_DAY = 4;
/** Grace on measured running time vs planned (500ms timer tick,
 *  clock jitter). Two seconds cannot farm anything. */
export const ROOM_FOCUSED_TOLERANCE_MS = 2_000;
/** Presence older than this is treated as disconnected, not locked in. */
export const ROOM_PRESENCE_STALE_MS = 45_000;

/* ------------------------------------------------------------------ */
/* Mascot snapshot — what the friend's desk seat shows                 */
/* ------------------------------------------------------------------ */

/**
 * The display-only mascot snapshot carried in presence. Built from
 * the real egg/pet state (`mascotSnapshotFromEgg`) so the name and
 * accessories are the student's actual ones, never invented.
 */
export type MascotSnapshot = {
  /** Egg name before hatching, pet name after (mascotDisplayName). */
  name: string;
  /** Tier emoji from mascotDisplay (🥚 unhatched, 🐣/🦉/🦊/🐉 after). */
  emoji: string;
  tier: string;
  hatched: boolean;
  dead: boolean;
  /** Accessory ids attached to the egg (lib/mascot.ts catalogue). */
  accessoryIds: string[];
};

export function mascotSnapshotFromEgg(
  egg: PetEggState,
  xp: number
): MascotSnapshot {
  const phase: MascotPhase = egg.hatched ? "hatched" : "unhatched";
  const display = mascotDisplay(xp, phase);
  return {
    name: mascotDisplayName(egg),
    emoji: display.tier.emoji,
    tier: display.tier.tier,
    hatched: egg.hatched,
    dead: isPetEggDead(egg),
    accessoryIds: [...egg.accessoryIds],
  };
}

/** Accessory catalogue entries for a snapshot, unknown ids dropped
 *  (a presence payload from another client is untrusted input). */
export function snapshotAccessories(
  snapshot: MascotSnapshot
): Array<{ id: string; name: string; emoji: string }> {
  const out: Array<{ id: string; name: string; emoji: string }> = [];
  for (const id of snapshot.accessoryIds) {
    const found = MASCOT_ACCESSORIES.find((a) => a.id === id);
    if (found && !out.some((a) => a.id === found.id)) {
      out.push({ id: found.id, name: found.name, emoji: found.emoji });
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Pact reference — supplied by Job B, only checked here               */
/* ------------------------------------------------------------------ */

export type PactRef = {
  pactId: string;
  /** Exactly the two pact members. Order does not matter. */
  participantIds: [string, string];
  /** Job B: the pact request was accepted by both. */
  accepted: boolean;
  /** Job B: the two are accepted friends (pacts are friends-only). */
  areFriends: boolean;
};

/* ------------------------------------------------------------------ */
/* Presence — transported by Job D, shaped + validated here            */
/* ------------------------------------------------------------------ */

export type PresenceTimerState =
  | "idle" // in the room, timer not started
  | "running"
  | "paused"
  | "done" // finished this room session
  | "left"; // explicitly left / abandoned

export type ParticipantPresence = {
  userId: string;
  displayName: string;
  mascot: MascotSnapshot;
  timerState: PresenceTimerState;
  /** Tab currently visible on that device. */
  visible: boolean;
  /** Latched: the tab was hidden at least once while the timer was
   *  running this session. Once true, the pair bonus is lost. */
  leftTabDuringRun: boolean;
  roomSessionId: string | null;
  /** Epoch ms the current session started, null when idle. */
  startedAt: number | null;
  /** Milliseconds left on their timer, for the desk readout. */
  remainingMs: number | null;
  /** Epoch ms this presence was last refreshed (staleness check). */
  updatedAt: number;
};

/** Realtime channel for one pact's study room (Job D subscribes).
 *  The pact id is sanitised so a hostile id cannot escape the
 *  namespace. Presence only — no chat events exist on this channel. */
export function mascotStudyRoomChannel(pactId: string): string {
  const safe = pactId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80);
  return `mascot-study-room:${safe}`;
}

const TIMER_STATES: PresenceTimerState[] = [
  "idle",
  "running",
  "paused",
  "done",
  "left",
];

function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const clean = value.trim().replace(/\s+/g, " ").slice(0, max);
  return clean.length > 0 ? clean : null;
}

function cleanMs(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : null;
}

/**
 * Validate an untrusted presence payload from the wire (Job D hands
 * whatever arrived; a modified client can send anything). Returns
 * null for anything malformed. Strings are length-capped, accessory
 * ids are whitelisted against the real catalogue, and there is no
 * field a chat message could hide in.
 */
export function parsePresencePayload(
  raw: unknown
): ParticipantPresence | null {
  if (!raw || typeof raw !== "object") return null;
  const p = raw as Record<string, unknown>;
  const userId = cleanText(p.userId, 80);
  const displayName = cleanText(p.displayName, 60);
  const timerState = TIMER_STATES.includes(p.timerState as PresenceTimerState)
    ? (p.timerState as PresenceTimerState)
    : null;
  const updatedAt = cleanMs(p.updatedAt);
  if (!userId || !displayName || !timerState || updatedAt === null) {
    return null;
  }
  const m =
    p.mascot && typeof p.mascot === "object"
      ? (p.mascot as Record<string, unknown>)
      : null;
  if (!m) return null;
  const mascotName = cleanText(m.name, 30);
  const emoji = cleanText(m.emoji, 8);
  const tier = cleanText(m.tier, 30);
  if (!mascotName || !emoji || !tier) return null;
  const accessoryIds = Array.isArray(m.accessoryIds)
    ? m.accessoryIds.filter(
        (id): id is string =>
          typeof id === "string" &&
          MASCOT_ACCESSORIES.some((a) => a.id === id)
      )
    : [];
  return {
    userId,
    displayName,
    mascot: {
      name: mascotName,
      emoji,
      tier,
      hatched: m.hatched === true,
      dead: m.dead === true,
      accessoryIds: [...new Set(accessoryIds)],
    },
    timerState,
    visible: p.visible === true,
    leftTabDuringRun: p.leftTabDuringRun === true,
    roomSessionId: cleanText(p.roomSessionId, 80),
    startedAt: cleanMs(p.startedAt),
    remainingMs: cleanMs(p.remainingMs),
    updatedAt,
  };
}

/** True when a presence heartbeat is too old to trust as "here". */
export function isPresenceStale(
  presence: ParticipantPresence,
  now: number
): boolean {
  return now - presence.updatedAt > ROOM_PRESENCE_STALE_MS;
}

/* ------------------------------------------------------------------ */
/* Self session tracking — visibility + pause aware state machine      */
/* ------------------------------------------------------------------ */

export type SelfSessionStatus =
  | "idle"
  | "running"
  | "paused"
  | "done"
  | "abandoned";

export type SelfSessionState = {
  status: SelfSessionStatus;
  roomSessionId: string | null;
  pactId: string | null;
  plannedDurationMs: number;
  startedAt: number | null;
  /** Running time banked before the current run segment. */
  bankedRunMs: number;
  /** When the current run segment began (null unless running). */
  runStartedAt: number | null;
  /** Paused time banked before the current pause. */
  bankedPausedMs: number;
  pauseStartedAt: number | null;
  /** Latched bonus-killer: hidden while running. */
  leftTabDuringRun: boolean;
  completedAt: number | null;
};

export const IDLE_SELF_SESSION: SelfSessionState = {
  status: "idle",
  roomSessionId: null,
  pactId: null,
  plannedDurationMs: 0,
  startedAt: null,
  bankedRunMs: 0,
  runStartedAt: null,
  bankedPausedMs: 0,
  pauseStartedAt: null,
  leftTabDuringRun: false,
  completedAt: null,
};

export type SelfSessionEvent =
  | {
      type: "started";
      now: number;
      roomSessionId: string;
      pactId: string;
      plannedDurationMs: number;
    }
  | { type: "paused"; now: number }
  | { type: "resumed"; now: number }
  | { type: "visibility"; now: number; hidden: boolean }
  | { type: "completed"; now: number }
  | { type: "abandoned"; now: number }
  | { type: "reset" };

/**
 * Pure reducer for one student's room session. The parent feeds it
 * FocusTimer transitions + `visibilitychange`; every event carries
 * its own `now` so the whole machine is unit-testable. Rules:
 *   - hiding the tab while RUNNING latches `leftTabDuringRun`
 *     (bonus lost, plainly); hiding while paused/idle does not —
 *     the same rule FocusTimer's Tab-Lock already uses;
 *   - pause banks running time, resume banks paused time — focused
 *     time never includes pauses;
 *   - a finished/abandoned session ignores further events except
 *     `reset` / a fresh `started`.
 */
export function reduceSelfSession(
  state: SelfSessionState,
  event: SelfSessionEvent
): SelfSessionState {
  switch (event.type) {
    case "reset":
      return IDLE_SELF_SESSION;
    case "started":
      return {
        status: "running",
        roomSessionId: event.roomSessionId,
        pactId: event.pactId,
        plannedDurationMs: Math.max(0, Math.floor(event.plannedDurationMs)),
        startedAt: event.now,
        bankedRunMs: 0,
        runStartedAt: event.now,
        bankedPausedMs: 0,
        pauseStartedAt: null,
        leftTabDuringRun: false,
        completedAt: null,
      };
    case "paused": {
      if (state.status !== "running" || state.runStartedAt === null) {
        return state;
      }
      return {
        ...state,
        status: "paused",
        bankedRunMs:
          state.bankedRunMs + Math.max(0, event.now - state.runStartedAt),
        runStartedAt: null,
        pauseStartedAt: event.now,
      };
    }
    case "resumed": {
      if (state.status !== "paused" || state.pauseStartedAt === null) {
        return state;
      }
      return {
        ...state,
        status: "running",
        bankedPausedMs:
          state.bankedPausedMs +
          Math.max(0, event.now - state.pauseStartedAt),
        pauseStartedAt: null,
        runStartedAt: event.now,
      };
    }
    case "visibility": {
      if (event.hidden && state.status === "running") {
        return { ...state, leftTabDuringRun: true };
      }
      return state;
    }
    case "completed": {
      if (state.status !== "running" && state.status !== "paused") {
        return state;
      }
      const bankedRunMs =
        state.status === "running" && state.runStartedAt !== null
          ? state.bankedRunMs + Math.max(0, event.now - state.runStartedAt)
          : state.bankedRunMs;
      const bankedPausedMs =
        state.status === "paused" && state.pauseStartedAt !== null
          ? state.bankedPausedMs +
            Math.max(0, event.now - state.pauseStartedAt)
          : state.bankedPausedMs;
      return {
        ...state,
        status: "done",
        bankedRunMs,
        bankedPausedMs,
        runStartedAt: null,
        pauseStartedAt: null,
        completedAt: event.now,
      };
    }
    case "abandoned": {
      if (state.status !== "running" && state.status !== "paused") {
        return state;
      }
      return {
        ...state,
        status: "abandoned",
        runStartedAt: null,
        pauseStartedAt: null,
      };
    }
  }
}

/** Measured running (focused) milliseconds, pauses excluded. */
export function focusedMs(state: SelfSessionState, now: number): number {
  if (state.status === "running" && state.runStartedAt !== null) {
    return state.bankedRunMs + Math.max(0, now - state.runStartedAt);
  }
  return state.bankedRunMs;
}

/** Total paused milliseconds, including a pause in progress. */
export function pausedMs(state: SelfSessionState, now: number): number {
  if (state.status === "paused" && state.pauseStartedAt !== null) {
    return state.bankedPausedMs + Math.max(0, now - state.pauseStartedAt);
  }
  return state.bankedPausedMs;
}

/* ------------------------------------------------------------------ */
/* Completed session record + pair bonus evaluation                    */
/* ------------------------------------------------------------------ */

/**
 * One student's finished room session — the unit the bonus is judged
 * on, and the row migration 0070 stores so the pair can be verified
 * across devices. Built from the reducer via `completedRecord`.
 */
export type CompletedSessionRecord = {
  userId: string;
  pactId: string;
  roomSessionId: string;
  plannedDurationMs: number;
  /** Measured running time, pauses excluded. */
  focusedMs: number;
  pausedMs: number;
  startedAt: number;
  completedAt: number;
  leftTabDuringRun: boolean;
};

/** The record for a finished self session, or null when the session
 *  is not done (an abandoned/idle session produces no record and can
 *  never earn a bonus). */
export function completedRecord(
  state: SelfSessionState,
  userId: string
): CompletedSessionRecord | null {
  if (
    state.status !== "done" ||
    state.roomSessionId === null ||
    state.pactId === null ||
    state.startedAt === null ||
    state.completedAt === null
  ) {
    return null;
  }
  return {
    userId,
    pactId: state.pactId,
    roomSessionId: state.roomSessionId,
    plannedDurationMs: state.plannedDurationMs,
    focusedMs: state.bankedRunMs,
    pausedMs: state.bankedPausedMs,
    startedAt: state.startedAt,
    completedAt: state.completedAt,
    leftTabDuringRun: state.leftTabDuringRun,
  };
}

export type BonusRejection =
  | "no-pact"
  | "pact-not-accepted"
  | "not-friends"
  | "not-pact-participants"
  | "same-user"
  | "friend-not-finished"
  | "different-room-session"
  | "started-too-far-apart"
  | "session-too-short"
  | "session-not-full"
  | "left-tab"
  | "paused-too-long"
  | "session-too-long"
  | "daily-cap-reached"
  | "already-awarded"
  | "no-base-xp";

export type BonusEvaluation = {
  eligible: boolean;
  /** Bonus coins for EACH student when eligible, else 0. */
  bonusXp: number;
  /** Every rule that failed (empty when eligible). */
  rejections: BonusRejection[];
  /** Plain-language line for the UI — says exactly what happened. */
  message: string;
  /**
   * Idempotency key for the award: one per room session per student.
   * Integration must record it (migration 0070 unique constraint)
   * BEFORE/with adding coins, so a remount, reload, or second device
   * can never pay the same bonus twice.
   */
  awardKey: string;
};

const REJECTION_MESSAGES: Record<BonusRejection, string> = {
  "no-pact": "No Study Pact — solo sessions earn their normal coins.",
  "pact-not-accepted": "This pact has not been accepted by both friends yet.",
  "not-friends": "Study Pacts are for accepted friends only.",
  "not-pact-participants": "This session is not part of your pact.",
  "same-user": "A study room needs two different students.",
  "friend-not-finished": "Your friend has not finished their session yet.",
  "different-room-session": "You were not in the same study room session.",
  "started-too-far-apart":
    "You started too far apart to count as studying together.",
  "session-too-short":
    "Only a full 25-minute Pomodoro can earn the room bonus.",
  "session-not-full":
    "The full session was not completed, so there is no room bonus.",
  "left-tab":
    "Someone left the tab during the session, so the +25% bonus is lost for both. Normal session coins still counts.",
  "paused-too-long":
    "The session was paused too long to earn the room bonus. Normal session coins still counts.",
  "session-too-long":
    "The session ran too long to earn the room bonus. Normal session coins still counts.",
  "daily-cap-reached":
    "Daily study-room bonus limit reached — normal session coins still counts.",
  "already-awarded": "This session's room bonus was already awarded.",
  "no-base-xp": "No session coins was earned, so there is no bonus on top.",
};

/** +25% of the session coins, rounded to the nearest coins, capped. */
export function bonusXpForBase(baseXp: number): number {
  if (!Number.isFinite(baseXp) || baseXp <= 0) return 0;
  return Math.min(
    ROOM_MAX_BONUS_XP,
    Math.round(Math.floor(baseXp) * ROOM_BONUS_RATE)
  );
}

export type PairBonusInput = {
  self: CompletedSessionRecord;
  /** The friend's finished record, null while they are still going. */
  friend: CompletedSessionRecord | null;
  pact: PactRef | null;
  /** coins this session earned through lib/activity.ts (25, or 50
   *  tab-locked). The bonus is +25% of this. */
  baseXp: number;
  /** Room bonuses already awarded to THIS student today (cap check). */
  bonusesAwardedToday: number;
  /** Award keys already paid to this student (idempotency check). */
  awardedKeys: string[];
};

/**
 * Judge the pair bonus. Pure and total: every failed rule is listed,
 * nothing is awarded on a partial pass, and the message says plainly
 * why. Both students run the same evaluation on mirrored inputs and
 * get the same verdict; each is paid their own `bonusXp` once,
 * under their own `awardKey`.
 */
export function evaluatePairBonus(input: PairBonusInput): BonusEvaluation {
  const { self, friend, pact } = input;
  const awardKey = `mascot-room:${self.roomSessionId}:${self.userId}`;
  const rejections: BonusRejection[] = [];
  const reject = (r: BonusRejection) => {
    if (!rejections.includes(r)) rejections.push(r);
  };

  if (!pact) reject("no-pact");
  else {
    if (!pact.accepted) reject("pact-not-accepted");
    if (!pact.areFriends) reject("not-friends");
    if (self.pactId !== pact.pactId) reject("not-pact-participants");
    if (!pact.participantIds.includes(self.userId)) {
      reject("not-pact-participants");
    }
    if (friend && !pact.participantIds.includes(friend.userId)) {
      reject("not-pact-participants");
    }
  }

  if (!friend) reject("friend-not-finished");
  else {
    if (friend.userId === self.userId) reject("same-user");
    if (
      friend.roomSessionId !== self.roomSessionId ||
      friend.pactId !== self.pactId
    ) {
      reject("different-room-session");
    }
    if (Math.abs(friend.startedAt - self.startedAt) > ROOM_START_WINDOW_MS) {
      reject("started-too-far-apart");
    }
  }

  for (const record of [self, friend]) {
    if (!record) continue;
    if (record.plannedDurationMs < ROOM_MIN_SESSION_MS) {
      reject("session-too-short");
    }
    if (
      record.focusedMs <
      record.plannedDurationMs - ROOM_FOCUSED_TOLERANCE_MS
    ) {
      reject("session-not-full");
    }
    if (record.leftTabDuringRun) reject("left-tab");
    if (record.pausedMs > ROOM_MAX_PAUSED_MS) reject("paused-too-long");
    if (
      record.completedAt - record.startedAt >
      record.plannedDurationMs + ROOM_MAX_PAUSED_MS + ROOM_WALL_SLACK_MS
    ) {
      reject("session-too-long");
    }
  }

  if (input.bonusesAwardedToday >= ROOM_MAX_BONUSES_PER_DAY) {
    reject("daily-cap-reached");
  }
  if (input.awardedKeys.includes(awardKey)) reject("already-awarded");
  const bonusXp = bonusXpForBase(input.baseXp);
  if (bonusXp <= 0) reject("no-base-xp");

  const eligible = rejections.length === 0;
  return {
    eligible,
    bonusXp: eligible ? bonusXp : 0,
    rejections,
    message: eligible
      ? `You both stayed locked in — +${bonusXp} bonus coins each (+25%).`
      : REJECTION_MESSAGES[rejections[0]],
    awardKey,
  };
}

/* ------------------------------------------------------------------ */
/* Room view — presence state machine for the desk                      */
/* ------------------------------------------------------------------ */

export type RoomPhase =
  | "solo" // no pact: render nothing, solo Pomodoro unchanged
  | "waiting" // pact exists, friend not in a session yet
  | "locked-in" // both running + visible: bonus alive
  | "self-paused"
  | "friend-paused"
  | "both-paused"
  | "friend-done" // friend finished, self still going
  | "self-done" // self finished, friend still going
  | "bonus-lost" // someone left the tab while running
  | "complete"; // both done (verdict in bonusStatus/message)

export type RoomBonusStatus =
  | "not-started"
  | "alive"
  | "lost"
  | "earned"
  | "not-earned";

export type RoomView = {
  phase: RoomPhase;
  bonusStatus: RoomBonusStatus;
  /** Both timers running and both tabs visible right now. */
  bothLockedIn: boolean;
  headline: string;
  detail: string;
  selfLabel: string;
  friendLabel: string;
};

function presenceLabel(p: ParticipantPresence, now: number): string {
  if (isPresenceStale(p, now) && p.timerState !== "done") {
    return "Disconnected";
  }
  switch (p.timerState) {
    case "running":
      return p.visible ? "Locked in" : "Away from tab";
    case "paused":
      return "Paused";
    case "done":
      return "Done";
    case "left":
      return "Left";
    case "idle":
      return "Not started";
  }
}

const BONUS_ALIVE_DETAIL =
  "Stay on this tab until you both finish for +25% bonus coins each. If either of you leaves the tab while the timer runs, the bonus is lost for both — normal session coins still counts.";
const BONUS_LOST_DETAIL =
  "Someone left the tab while the timer was running, so the +25% bonus is lost for both. Finish anyway — your normal session coins still counts.";

/**
 * Derive what the desk shows from the two presences. `friend` is
 * null until Job D delivers their presence; `evaluation` is the
 * pair verdict once both are done (null before that). A stale
 * friend heartbeat reads "Disconnected", never "Locked in" — the
 * desk must not claim a friend is studying when their device has
 * gone silent.
 */
export function deriveRoomView(input: {
  pact: PactRef | null;
  self: ParticipantPresence;
  friend: ParticipantPresence | null;
  evaluation: BonusEvaluation | null;
  now: number;
}): RoomView {
  const { pact, self, friend, evaluation, now } = input;
  const selfLabel = presenceLabel(self, now);
  const friendLabel = friend ? presenceLabel(friend, now) : "Not here yet";

  if (!pact) {
    return {
      phase: "solo",
      bonusStatus: "not-started",
      bothLockedIn: false,
      headline: "",
      detail: "",
      selfLabel,
      friendLabel,
    };
  }

  const bonusLost = self.leftTabDuringRun || (friend?.leftTabDuringRun ?? false);
  const selfDone = self.timerState === "done";
  const friendDone = friend?.timerState === "done";
  const bothLockedIn = Boolean(
    friend &&
      self.timerState === "running" &&
      friend.timerState === "running" &&
      self.visible &&
      friend.visible &&
      !isPresenceStale(friend, now)
  );

  if (selfDone && friendDone) {
    const earned = evaluation?.eligible ?? false;
    return {
      phase: "complete",
      bonusStatus: earned ? "earned" : "not-earned",
      bothLockedIn: false,
      headline: earned ? "Session complete — bonus earned" : "Session complete",
      detail:
        evaluation?.message ??
        "Both sessions are done. The bonus is checked when both records are in.",
      selfLabel,
      friendLabel,
    };
  }

  if (bonusLost && (self.timerState === "running" || self.timerState === "paused" || friend?.timerState === "running" || friend?.timerState === "paused")) {
    return {
      phase: "bonus-lost",
      bonusStatus: "lost",
      bothLockedIn: false,
      headline: "Bonus lost — keep going",
      detail: BONUS_LOST_DETAIL,
      selfLabel,
      friendLabel,
    };
  }

  if (selfDone && !friendDone) {
    return {
      phase: "self-done",
      bonusStatus: bonusLost ? "lost" : "alive",
      bothLockedIn: false,
      headline: "You finished — waiting for your friend",
      detail: bonusLost
        ? BONUS_LOST_DETAIL
        : "Your bonus lands when your friend finishes their full session too.",
      selfLabel,
      friendLabel,
    };
  }
  if (friendDone && !selfDone) {
    return {
      phase: "friend-done",
      bonusStatus: bonusLost ? "lost" : "alive",
      bothLockedIn: false,
      headline: "Your friend finished — your turn to land it",
      detail: bonusLost ? BONUS_LOST_DETAIL : BONUS_ALIVE_DETAIL,
      selfLabel,
      friendLabel,
    };
  }

  if (!friend || friend.timerState === "idle" || friend.timerState === "left") {
    return {
      phase: "waiting",
      bonusStatus: "not-started",
      bothLockedIn: false,
      headline: "Waiting for your pact friend",
      detail:
        "When you are both running a Pomodoro, your mascots study side by side here. No chat — just company. Finish a full session together, both staying on-tab, for +25% bonus coins each.",
      selfLabel,
      friendLabel,
    };
  }

  const selfPaused = self.timerState === "paused";
  const friendPaused = friend.timerState === "paused";
  if (selfPaused && friendPaused) {
    return {
      phase: "both-paused",
      bonusStatus: "alive",
      bothLockedIn: false,
      headline: "Both paused",
      detail: BONUS_ALIVE_DETAIL,
      selfLabel,
      friendLabel,
    };
  }
  if (selfPaused) {
    return {
      phase: "self-paused",
      bonusStatus: "alive",
      bothLockedIn: false,
      headline: "You are paused",
      detail: BONUS_ALIVE_DETAIL,
      selfLabel,
      friendLabel,
    };
  }
  if (friendPaused) {
    return {
      phase: "friend-paused",
      bonusStatus: "alive",
      bothLockedIn: false,
      headline: "Your friend is paused",
      detail: BONUS_ALIVE_DETAIL,
      selfLabel,
      friendLabel,
    };
  }

  return {
    phase: "locked-in",
    bonusStatus: "alive",
    bothLockedIn,
    headline: bothLockedIn
      ? "Locked in together"
      : "Studying side by side",
    detail: BONUS_ALIVE_DETAIL,
    selfLabel,
    friendLabel,
  };
}
