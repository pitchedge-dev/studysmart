/**
 * Battle Arena live rooms — client transport (Wave 43 Job D1 + F1/F3).
 *
 * Fetch wrappers for /api/arena-room/* plus `subscribeArenaRoom()`:
 * Supabase Realtime (postgres_changes on arena_live_rooms /
 * arena_live_players + a presence channel `arena-live:<code>`) with
 * automatic reconnect (exponential backoff + jitter), full snapshot
 * resync on resubscribe / tab-visible / back-online, and a connection
 * status callback — the UI is NEVER silently frozen: it always knows
 * whether it is "live", "reconnecting" (polling fallback running), or
 * "unavailable".
 *
 * Wave 43.5 (two-screen test): the HOST lobby never showed the joiner
 * — roster truth depended on postgres_changes delivery plus a 10s
 * heartbeat version check, presence sync never refetched, and polling
 * only ran while "reconnecting". If Realtime events are dropped
 * (RLS/publication/auth hiccup, background-tab throttling) the lobby
 * silently froze at "1 in". Belt and suspenders now: an always-on
 * sinceVersion poll (unchanged room = ~60-byte stub, F3) AND
 * presence join/leave/sync scheduling a snapshot refetch, so the
 * server snapshot — the source of truth — reaches every screen
 * within one poll interval no matter what Realtime does.
 *
 * Wave 43.6 (two-screen round 2): the poll STILL did not deliver
 * live (host roster frozen, joiner never left the lobby, persistent
 * "Reconnecting"), while every POST (create/join/start/answer)
 * worked. The state poll was the ONLY GET in the flow — header-only
 * auth, no body token — and its failures were swallowed silently.
 * Fixes: state poll is now a POST with the same body-token auth
 * path as the proven actions; heartbeat carries a snapshot when
 * the caller's version is behind (propagation rides the proven
 * POST heartbeat too); poll/heartbeat success clears the
 * reconnecting banner (state IS syncing even if Realtime is dead);
 * errors are logged, never silent; Realtime gets setAuth(session)
 * before subscribing (joiner channel never subscribed); stale
 * out-of-order snapshots are dropped by version (host bounce).
 *
 * F1: reconnect resync goes through join/state, which return the
 * existing player row untouched — score, streak, current question, and
 * own answered-state survive Wi-Fi flickers and 30s-late joins.
 * F3 (30+ classroom): realtime row events never render directly; they
 * schedule a COALESCED snapshot refetch (min interval + trailing edge)
 * with sinceVersion, so 40 answers in a second become ~1 small fetch
 * per client, and an unchanged room costs a ~60-byte reply. Heartbeat
 * is throttled to 10s and returns no snapshot.
 *
 * Clock sync: every snapshot/heartbeat carries serverNowMs; the offset
 * estimate from the fastest round trip is kept and exposed via
 * getClockOffsetMs() so countdowns render from server timestamps
 * (lib/arenaRoom.ts remainingMs) even on a device with a wrong clock.
 */

import type { RealtimeChannel } from "@supabase/supabase-js";
import { getSupabase } from "./supabase";
import { authedFetch, getAccessToken } from "./authedFetch";
import {
  arenaSnapshotShapeProblems,
  estimateClockOffsetMs,
  mergeResyncSnapshot,
  parseArenaCode,
  shouldAcceptArenaSnapshot,
  type ArenaAnswerEvent,
  type ArenaPendingAnswer,
  type ArenaPlayerBand,
  type ArenaRealmId,
  type ArenaRoomSettings,
  type ArenaRoomSnapshot,
} from "./arenaRoom";

export type ArenaConnectionStatus = "live" | "reconnecting" | "unavailable";

export class ArenaRoomClientError extends Error {
  status: number;
  needsMigration: boolean;
  constructor(message: string, status: number, needsMigration = false) {
    super(message);
    this.status = status;
    this.needsMigration = needsMigration;
  }
}

// --- clock offset (module-level: one estimate serves every room) ----------
let bestOffsetMs = 0;
let bestRoundTripMs = Number.POSITIVE_INFINITY;

function observeServerTime(serverNowMs: unknown, sentAtMs: number): void {
  if (typeof serverNowMs !== "number" || !Number.isFinite(serverNowMs)) return;
  const receivedAtMs = Date.now();
  const roundTrip = receivedAtMs - sentAtMs;
  if (roundTrip < bestRoundTripMs) {
    bestRoundTripMs = roundTrip;
    bestOffsetMs = estimateClockOffsetMs({
      serverNowMs,
      clientSentAtMs: sentAtMs,
      clientReceivedAtMs: receivedAtMs,
    });
  }
}

/** Estimated (serverClock − clientClock) in ms; 0 until first sync. */
export function getArenaClockOffsetMs(): number {
  return bestOffsetMs;
}

// --- fetch wrappers --------------------------------------------------------

async function arenaFetch<T>(
  path: string,
  init: { method: "GET" | "POST"; body?: Record<string, unknown> }
): Promise<T> {
  const sentAt = Date.now();
  const token = await getAccessToken();
  const res = await authedFetch(path, {
    method: init.method,
    headers: { "Content-Type": "application/json" },
    body:
      init.method === "POST"
        ? JSON.stringify({ ...(init.body ?? {}), accessToken: token ?? undefined })
        : undefined,
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  const snapshot = data.snapshot as ArenaRoomSnapshot | undefined;
  observeServerTime(snapshot?.serverNowMs ?? data.serverNowMs, sentAt);
  if (!res.ok) {
    throw new ArenaRoomClientError(
      typeof data.error === "string"
        ? data.error
        : "The Arena room request failed. Try again.",
      res.status,
      data.needsMigration === true
    );
  }
  return data as T;
}

export type CreateArenaRoomArgs = {
  band: ArenaPlayerBand;
  realm: ArenaRealmId;
  /** 10–100 questions: {prompt, choices, correctIndex} or the
   *  generation shape {question, options, correctAnswer}. */
  questions: unknown[];
  displayName?: string;
  settings?: Partial<ArenaRoomSettings>;
};

export function createArenaRoom(
  args: CreateArenaRoomArgs
): Promise<{ snapshot: ArenaRoomSnapshot }> {
  return arenaFetch("/api/arena-room/create", {
    method: "POST",
    body: { ...args },
  });
}

/** Join or rejoin (F1: existing score/question preserved). */
export function joinArenaRoom(args: {
  code: string;
  displayName?: string;
}): Promise<{ snapshot: ArenaRoomSnapshot; rejoined: boolean; lateJoin: boolean }> {
  return arenaFetch("/api/arena-room/join", { method: "POST", body: { ...args } });
}

export type ArenaStateResult =
  | { unchanged: true; version: number; serverNowMs: number }
  | { unchanged: false; snapshot: ArenaRoomSnapshot };

export function fetchArenaRoomState(
  code: string,
  sinceVersion?: number
): Promise<ArenaStateResult> {
  // POST, not GET (Wave 43.6): this poll was the only GET in the
  // room flow and the only request that demonstrably failed live
  // while every POST worked. POST rides the identical body-token
  // auth path as create/join/start/answer. The route keeps GET for
  // diagnostics/back-compat.
  return arenaFetch("/api/arena-room/state", {
    method: "POST",
    body: {
      code,
      ...(typeof sinceVersion === "number" ? { sinceVersion } : {}),
    },
  });
}

export type ArenaRoomActionName =
  | "start"
  | "advance"
  | "sync"
  | "finish"
  | "realm-state";

export function arenaRoomAction(args: {
  code: string;
  action: ArenaRoomActionName;
  realmState?: Record<string, unknown>;
  expectedVersion?: number;
}): Promise<{ snapshot: ArenaRoomSnapshot; advanced: boolean }> {
  return arenaFetch("/api/arena-room/action", {
    method: "POST",
    body: { ...args },
  });
}

/** Idempotent: safe to resend after a reconnect (duplicate=true). */
export function submitArenaAnswer(args: {
  code: string;
  questionIndex: number;
  choiceIndex: number;
}): Promise<{
  event: ArenaAnswerEvent;
  duplicate: boolean;
  snapshot: ArenaRoomSnapshot;
}> {
  return arenaFetch("/api/arena-room/answer", {
    method: "POST",
    body: { ...args },
  });
}

export type ArenaHeartbeatResult = {
  serverNowMs: number;
  version: number;
  phase: ArenaRoomSnapshot["phase"];
  hostId: string;
  isHost: boolean;
  /** Present when knownVersion was behind (Wave 43.6): propagation
   *  rides the heartbeat POST, so roster/start/reveal reach every
   *  screen even if the state poll AND Realtime both fail. */
  snapshot?: ArenaRoomSnapshot;
};

export function heartbeatArenaRoom(
  code: string,
  knownVersion?: number
): Promise<ArenaHeartbeatResult> {
  return arenaFetch("/api/arena-room/heartbeat", {
    method: "POST",
    body: {
      code,
      ...(typeof knownVersion === "number" ? { knownVersion } : {}),
    },
  });
}

export function leaveArenaRoom(code: string): Promise<{ ok: true; hostId: string }> {
  return arenaFetch("/api/arena-room/leave", { method: "POST", body: { code } });
}

// --- live subscription -----------------------------------------------------

export type ArenaRoomSubscription = {
  /** Stop realtime, polling, heartbeat, and listeners. */
  unsubscribe: () => void;
  /** Force a full snapshot resync now (e.g. after answering). */
  resync: () => Promise<void>;
  /** Retry now (Wave 43.6): full resync + fresh Realtime channel.
   *  The UI Retry button must actually do this, not a lone fetch. */
  reconnect: () => Promise<void>;
  /** Last transport error message, or null — never silent. */
  getLastError: () => string | null;
  /** Latest snapshot seen, or null before the first sync. */
  getSnapshot: () => ArenaRoomSnapshot | null;
  getStatus: () => ArenaConnectionStatus;
  getClockOffsetMs: () => number;
};

export type SubscribeArenaRoomOptions = {
  code: string;
  /** Initial snapshot (from create/join) to avoid a first-fetch flash. */
  initialSnapshot?: ArenaRoomSnapshot | null;
  onSnapshot: (snapshot: ArenaRoomSnapshot) => void;
  onStatus?: (status: ArenaConnectionStatus) => void;
  /** Presence roster changed (userIds currently on the channel). */
  onPresence?: (userIds: string[]) => void;
  /** Own unconfirmed answer, reconciled on every resync (F1). */
  getPendingAnswer?: () => ArenaPendingAnswer | null;
  onPendingReconciled?: (
    result: "confirmed" | "still-pending" | "dropped"
  ) => void;
  /** Heartbeat cadence; default 10s (F3 throttle). 0 disables. */
  heartbeatMs?: number;
  /** Always-on sinceVersion poll cadence (Wave 43.5); default 3s.
   *  Runs even while Realtime reports "live" — an unchanged room
   *  costs a tiny stub reply, and a dropped Realtime event can
   *  never freeze the roster/leaderboard again. */
  pollMs?: number;
  /** Min interval between coalesced refetches; default 750ms (F3). */
  refetchMinIntervalMs?: number;
  /** Transport seam for the two-client simulation test (Wave
   *  43.6): inject a fake server + dead Realtime and prove poll/
   *  heartbeat propagation with the real subscription logic.
   *  Production never sets this. */
  transport?: {
    fetchState?: typeof fetchArenaRoomState;
    heartbeat?: typeof heartbeatArenaRoom;
    /** Return null to simulate dead/unconfigured Realtime. */
    getRealtimeClient?: () => ReturnType<typeof getSupabase>;
    log?: (message: string) => void;
  };
};

const RECONNECT_BASE_MS = 1_000;
const RECONNECT_MAX_MS = 30_000;

/**
 * Subscribe to a live room. Flow: initial state fetch (full resync) →
 * realtime channel (rooms/players postgres_changes + presence) →
 * coalesced sinceVersion refetches on events. On channel error/close:
 * status "reconnecting", polling fallback, resubscribe with backoff;
 * on resubscribe: full resync (server snapshot wins, own pending
 * answer reconciled). Tab-visible and browser-online also resync.
 * If Supabase realtime is not configured at all: status "unavailable"
 * and polling still runs — honest, never silently frozen.
 */
export function subscribeArenaRoom(
  options: SubscribeArenaRoomOptions
): ArenaRoomSubscription {
  const code = parseArenaCode(options.code) ?? options.code.trim().toUpperCase();
  const heartbeatMs = options.heartbeatMs ?? 10_000;
  const pollMs = options.pollMs ?? 3_000;
  const refetchMinIntervalMs = options.refetchMinIntervalMs ?? 750;

  const fetchState = options.transport?.fetchState ?? fetchArenaRoomState;
  const heartbeat = options.transport?.heartbeat ?? heartbeatArenaRoom;
  const realtimeClient =
    options.transport?.getRealtimeClient ?? getSupabase;
  const log =
    options.transport?.log ??
    ((message: string) => console.warn(`[arena-room] ${message}`));
  let lastError: string | null = null;

  let snapshot: ArenaRoomSnapshot | null = options.initialSnapshot ?? null;
  let status: ArenaConnectionStatus = "reconnecting";
  let disposed = false;
  let channel: RealtimeChannel | null = null;
  let reconnectAttempt = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  let refetchTimer: ReturnType<typeof setTimeout> | null = null;
  let lastRefetchAt = 0;
  let refetchInFlight = false;
  let refetchQueued = false;

  const setStatus = (next: ArenaConnectionStatus) => {
    if (disposed || status === next) return;
    status = next;
    options.onStatus?.(next);
  };

  const deliver = (next: ArenaRoomSnapshot) => {
    const problems = arenaSnapshotShapeProblems(next);
    if (problems.length > 0) {
      lastError = `Malformed room snapshot: ${problems.join("; ")}`;
      log(lastError);
      return;
    }
    // Monotonic guard (Wave 43.6): a slow poll that started before
    // start/answer must never overwrite newer state (host bounce
    // back to a stale lobby).
    if (!shouldAcceptArenaSnapshot(snapshot, next)) {
      log(
        `dropping stale snapshot v${next.version} (already at v${snapshot?.version})`
      );
      return;
    }
    const pending = options.getPendingAnswer?.() ?? null;
    const merged = mergeResyncSnapshot({
      local: snapshot,
      server: next,
      pendingAnswer: pending,
    });
    snapshot = merged.snapshot;
    options.onSnapshot(merged.snapshot);
    if (pending && merged.pending !== "none") {
      options.onPendingReconciled?.(merged.pending);
    }
  };

  const resync = async (forceFull = false): Promise<void> => {
    if (disposed) return;
    if (refetchInFlight) {
      refetchQueued = true;
      return;
    }
    refetchInFlight = true;
    lastRefetchAt = Date.now();
    try {
      const result = await fetchState(
        code,
        forceFull ? undefined : snapshot?.version
      );
      if (disposed) return;
      if (!result.unchanged) deliver(result.snapshot);
      // Poll success = state IS syncing (Wave 43.6): clear the
      // reconnecting banner even if the Realtime channel is dead.
      lastError = null;
      setStatus("live");
    } catch (error) {
      // Never silent (Wave 43.6): the round-2 poll failed for a
      // whole game with zero diagnostics. Log + remember + banner.
      lastError =
        error instanceof Error ? error.message : "Room state poll failed.";
      log(`state poll failed for ${code}: ${lastError}`);
      setStatus("reconnecting");
      startPolling();
    } finally {
      refetchInFlight = false;
      if (refetchQueued && !disposed) {
        refetchQueued = false;
        scheduleRefetch();
      }
    }
  };

  /** Coalesced refetch (F3): many row events → one fetch, trailing edge. */
  const scheduleRefetch = () => {
    if (disposed || refetchTimer) return;
    const wait = Math.max(0, refetchMinIntervalMs - (Date.now() - lastRefetchAt));
    refetchTimer = setTimeout(() => {
      refetchTimer = null;
      void resync();
    }, wait);
  };

  const startPolling = () => {
    if (pollTimer || disposed) return;
    pollTimer = setInterval(() => void resync(), pollMs);
  };
  const stopPolling = () => {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = null;
  };

  const scheduleReconnect = () => {
    if (disposed || reconnectTimer) return;
    reconnectAttempt += 1;
    const backoff = Math.min(
      RECONNECT_MAX_MS,
      RECONNECT_BASE_MS * 2 ** Math.min(reconnectAttempt - 1, 5)
    );
    const jitter = Math.random() * 500;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      void connect();
    }, backoff + jitter);
  };

  const connect = async (): Promise<void> => {
    if (disposed) return;
    const sb = realtimeClient();
    if (!sb) {
      // Dead Realtime alone is NOT "unavailable" while the poll is
      // delivering state (Wave 43.6) — only say so before any
      // successful sync.
      if (status !== "live") setStatus("unavailable");
      startPolling();
      return;
    }
    // Room id is needed to filter player-row events; the initial full
    // resync also guarantees we never render a stale pre-disconnect
    // snapshot as if it were live (F1).
    if (!snapshot) {
      try {
        const result = await fetchState(code);
        if (!result.unchanged) deliver(result.snapshot);
      } catch (error) {
        lastError =
          error instanceof Error ? error.message : "Initial room sync failed.";
        log(`initial state fetch failed for ${code}: ${lastError}`);
        setStatus("reconnecting");
        startPolling();
        scheduleReconnect();
        return;
      }
    }
    if (disposed) return;
    // Realtime RLS checks need the USER token, not just the anon
    // key (Wave 43.6: joiner channel never subscribed, banner
    // stuck on "Reconnecting" all game). Hand the session token
    // to the realtime socket before subscribing.
    try {
      const token = await getAccessToken();
      if (token) sb.realtime.setAuth(token);
    } catch (error) {
      log(
        `realtime setAuth failed: ${error instanceof Error ? error.message : "unknown"}`
      );
    }
    const roomId = snapshot?.roomId;
    if (channel) {
      await sb.removeChannel(channel).catch(() => undefined);
      channel = null;
    }
    const next = sb.channel(`arena-live:${code}`, {
      config: { presence: { key: snapshot?.own.userId ?? "player" } },
    });
    next.on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "arena_live_rooms",
        filter: `code=eq.${code}`,
      },
      () => scheduleRefetch()
    );
    if (roomId) {
      next.on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "arena_live_players",
          filter: `room_id=eq.${roomId}`,
        },
        () => scheduleRefetch()
      );
    }
    // Presence is a roster-change signal, not just connected dots
    // (Wave 43.5): a join/leave on the channel schedules a server
    // snapshot refetch, so the player list itself — names, hearts,
    // scores — updates even if postgres_changes never arrives.
    const onPresenceChange = () => {
      const state = next.presenceState();
      options.onPresence?.(Object.keys(state));
      scheduleRefetch();
    };
    next.on("presence", { event: "sync" }, onPresenceChange);
    next.on("presence", { event: "join" }, onPresenceChange);
    next.on("presence", { event: "leave" }, onPresenceChange);
    channel = next;
    next.subscribe((subscribeStatus, err) => {
      if (disposed) return;
      if (subscribeStatus === "SUBSCRIBED") {
        reconnectAttempt = 0;
        setStatus("live");
        // Polling deliberately keeps running while "live" (Wave
        // 43.5): it is the guarantee that a silently dropped
        // Realtime event heals within one poll interval.
        void next
          .track({ onlineAt: new Date().toISOString() })
          .catch(() => undefined);
        // Full resync on (re)subscribe: anything missed while the
        // socket was down is healed from the server snapshot (F1).
        void resync(true);
      } else if (
        subscribeStatus === "CHANNEL_ERROR" ||
        subscribeStatus === "TIMED_OUT" ||
        subscribeStatus === "CLOSED"
      ) {
        // Loud, with the real reason (Wave 43.6). Polling keeps
        // state syncing meanwhile; success there clears the banner.
        lastError = `Realtime ${subscribeStatus}${err?.message ? `: ${err.message}` : ""}`;
        log(`channel ${code}: ${lastError}`);
        if (status !== "live") setStatus("reconnecting");
        startPolling();
        scheduleReconnect();
      }
    });
  };

  const onVisible = () => {
    if (typeof document !== "undefined" && document.visibilityState === "visible") {
      void resync(true);
    }
  };
  const onOnline = () => {
    void resync(true);
    if (status !== "live") void connect();
  };
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", onVisible);
  }
  if (typeof window !== "undefined") {
    window.addEventListener("online", onOnline);
  }

  if (heartbeatMs > 0) {
    heartbeatTimer = setInterval(() => {
      void heartbeat(code, snapshot?.version)
        .then((hb) => {
          // Snapshot rides the heartbeat when we were behind
          // (Wave 43.6) — deliver it directly; no second fetch
          // that could fail on its own.
          if (hb.snapshot) deliver(hb.snapshot);
          else if (!snapshot || hb.version !== snapshot.version) {
            scheduleRefetch();
          }
          lastError = null;
          setStatus("live");
        })
        .catch((error: unknown) => {
          lastError =
            error instanceof Error ? error.message : "Room heartbeat failed.";
          log(`heartbeat failed for ${code}: ${lastError}`);
          setStatus("reconnecting");
          startPolling();
        });
    }, heartbeatMs);
  }

  // Always-on poll from the start (Wave 43.5) — not only while
  // reconnecting. sinceVersion makes the steady state a stub reply.
  startPolling();
  void connect();

  return {
    unsubscribe: () => {
      disposed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (refetchTimer) clearTimeout(refetchTimer);
      stopPolling();
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisible);
      }
      if (typeof window !== "undefined") {
        window.removeEventListener("online", onOnline);
      }
      const sb = realtimeClient();
      if (sb && channel) void sb.removeChannel(channel).catch(() => undefined);
      channel = null;
    },
    resync: () => resync(true),
    reconnect: async () => {
      reconnectAttempt = 0;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      await resync(true);
      await connect();
    },
    getLastError: () => lastError,
    getSnapshot: () => snapshot,
    getStatus: () => status,
    getClockOffsetMs: getArenaClockOffsetMs,
  };
}
