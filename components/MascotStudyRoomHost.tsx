"use client";

/**
 * Silent Mascot Study Room host (Wave 43 integration-rest, Job N
 * wiring). Owns everything MascotStudyRoom.tsx deliberately does
 * not: the accepted Study Pact (Job B list API), Supabase Realtime
 * Presence on mascot-study-room:<pactId>, the self-session reducer
 * fed by FocusTimer transitions, and the bonus award flow against
 * migration 0070's completion + award tables.
 *
 * Award honesty: coins are credited ONLY after the award-row insert
 * succeeds (unique room_session_id+user_id). Missing 0070 tables,
 * a friend who has not finished, or any insert failure leaves the
 * bonus in a plainly-worded pending state — never silently paid.
 *
 * Render-prop children receive the FocusTimer transition handler,
 * so timer state lives here and the 500ms tick never re-renders
 * the whole Study Hub page.
 */

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import MascotStudyRoom from "@/components/MascotStudyRoom";
import type { FocusTimerStateChange } from "@/components/FocusTimer";
import { getSupabase } from "@/lib/supabase";
import {
  fetchStudyPacts,
  STUDY_PACT_CHANGED_EVENT,
  type StudyPactListItem,
} from "@/lib/studyPactClient";
import type { PetEggState } from "@/lib/petEgg";
import {
  completedRecord,
  evaluatePairBonus,
  IDLE_SELF_SESSION,
  mascotSnapshotFromEgg,
  mascotStudyRoomChannel,
  parsePresencePayload,
  reduceSelfSession,
  ROOM_MIN_SESSION_MS,
  ROOM_START_WINDOW_MS,
  type BonusEvaluation,
  type CompletedSessionRecord,
  type PactRef,
  type ParticipantPresence,
  type SelfSessionState,
} from "@/lib/mascotStudyRoom";

const HEARTBEAT_MS = 15_000;
const SETTLE_POLL_MS = 15_000;

type CompletionRow = {
  user_id: string;
  pact_id: string;
  room_session_id: string;
  planned_duration_ms: number;
  focused_ms: number;
  paused_ms: number;
  left_tab_during_run: boolean;
  started_at: string;
  completed_at: string;
};

function rowToRecord(row: CompletionRow): CompletedSessionRecord {
  return {
    userId: row.user_id,
    pactId: row.pact_id,
    roomSessionId: row.room_session_id,
    plannedDurationMs: row.planned_duration_ms,
    focusedMs: row.focused_ms,
    pausedMs: row.paused_ms,
    startedAt: new Date(row.started_at).getTime(),
    completedAt: new Date(row.completed_at).getTime(),
    leftTabDuringRun: row.left_tab_during_run,
  };
}

/** 0070 not applied yet (or PostgREST schema cache has not seen it). */
export function isMissingRoomTable(message: string): boolean {
  return /mascot_study_room_(completions|bonus_awards)/.test(message) &&
    /(does not exist|schema cache|not find|PGRST205|42P01)/i.test(message);
}

export default function MascotStudyRoomHost({
  userId,
  displayName,
  petEgg,
  xp,
  onBonusXp,
  children,
}: {
  userId: string | null;
  displayName: string;
  petEgg: PetEggState | null;
  xp: number;
  /** Credit bonus coins — called only after the award insert lands. */
  onBonusXp: (bonusXp: number) => void;
  children: (
    onTimerStateChange: (change: FocusTimerStateChange) => void
  ) => ReactNode;
}) {
  const [pact, setPact] = useState<StudyPactListItem | null>(null);
  const [session, setSession] = useState<SelfSessionState>(IDLE_SELF_SESSION);
  const [friend, setFriend] = useState<ParticipantPresence | null>(null);
  const [evaluation, setEvaluation] = useState<BonusEvaluation | null>(null);
  const [pendingNote, setPendingNote] = useState<string | null>(null);
  const [visible, setVisible] = useState(true);
  const [remainingMs, setRemainingMs] = useState<number | null>(null);

  const sessionRef = useRef(session);
  sessionRef.current = session;
  const friendRef = useRef(friend);
  friendRef.current = friend;
  const pactRef = useRef(pact);
  pactRef.current = pact;
  const prevTimerRef = useRef<FocusTimerStateChange | null>(null);
  const channelRef = useRef<ReturnType<
    NonNullable<ReturnType<typeof getSupabase>>["channel"]
  > | null>(null);
  const subscribedRef = useRef(false);
  /** Room sessions whose award insert already succeeded (or was a
   *  unique-conflict): never credit coins twice from this device. */
  const paidRef = useRef<Set<string>>(new Set());
  /** Room sessions with a final verdict — stop polling. */
  const finalRef = useRef<Set<string>>(new Set());
  const settlingRef = useRef(false);
  const onBonusXpRef = useRef(onBonusXp);
  onBonusXpRef.current = onBonusXp;

  const pactRefValue: PactRef | null = useMemo(
    () =>
      pact && userId
        ? {
            pactId: pact.id,
            participantIds: [userId, pact.friend.userId],
            accepted: pact.status === "active",
            // Pacts are friends-only server-side (Job B create gate);
            // an active pact row is the proof available here.
            areFriends: pact.status === "active",
          }
        : null,
    [pact, userId]
  );

  // ---- Active pact (first one; the desk is a two-seat room).
  // Wave 43.3 root cause: this searched status "accepted", but
  // Study Pact rows are "pending" | "active" | "declined" |
  // "ended" (lib/studyPact.ts) — pact was always null and the
  // room never rendered, even with an active pact. ----
  useEffect(() => {
    if (!userId) {
      setPact(null);
      return;
    }
    let cancelled = false;
    const load = async () => {
      const list = await fetchStudyPacts();
      if (cancelled || !list) return;
      const accepted =
        list.pacts.find((p) => p.status === "active") ?? null;
      setPact((prev) =>
        prev?.id === accepted?.id ? prev : accepted
      );
    };
    void load();
    const id = window.setInterval(load, 60_000);
    window.addEventListener(STUDY_PACT_CHANGED_EVENT, load);
    return () => {
      cancelled = true;
      window.clearInterval(id);
      window.removeEventListener(STUDY_PACT_CHANGED_EVENT, load);
    };
  }, [userId]);

  const dispatch = useCallback(
    (event: Parameters<typeof reduceSelfSession>[1]) => {
      setSession((prev) => reduceSelfSession(prev, event));
    },
    []
  );

  // ---- Visibility latch (also reported by the desk component) ----
  useEffect(() => {
    const onVisibility = () => {
      setVisible(!document.hidden);
      dispatch({
        type: "visibility",
        now: Date.now(),
        hidden: document.hidden,
      });
    };
    setVisible(!document.hidden);
    document.addEventListener("visibilitychange", onVisibility);
    return () =>
      document.removeEventListener("visibilitychange", onVisibility);
  }, [dispatch]);

  // ---- FocusTimer transitions -> session reducer ----
  const onTimerStateChange = useCallback(
    (change: FocusTimerStateChange) => {
      const prev = prevTimerRef.current;
      prevTimerRef.current = change;
      if (change.mode !== "focus") return; // breaks are not room sessions
      setRemainingMs(
        change.state === "running" || change.state === "paused"
          ? change.remainingMs
          : null
      );
      const currentPact = pactRef.current;
      const now = Date.now();
      const state = sessionRef.current;
      if (change.state === "running") {
        if (state.status === "paused") {
          dispatch({ type: "resumed", now });
        } else if (state.status !== "running") {
          if (!currentPact) return; // solo: no room session
          // Adopt the friend's room session when they started first
          // inside the pairing window; otherwise mint our own and
          // the friend adopts it from our presence.
          const f = friendRef.current;
          const adopt =
            f &&
            f.roomSessionId &&
            f.startedAt !== null &&
            (f.timerState === "running" || f.timerState === "paused") &&
            Math.abs(f.startedAt - now) <= ROOM_START_WINDOW_MS
              ? f.roomSessionId
              : null;
          const elapsed = Math.max(0, change.plannedMs - change.remainingMs);
          dispatch({
            type: "started",
            now: now - elapsed,
            roomSessionId:
              adopt ?? `room-${currentPact.id.slice(0, 8)}-${now}`,
            pactId: currentPact.id,
            plannedDurationMs: Math.max(
              change.plannedMs,
              ROOM_MIN_SESSION_MS
            ),
          });
          setEvaluation(null);
          setPendingNote(null);
          // A timer resumed after reload (elapsed already large)
          // cannot prove it stayed on-tab — same rule as Tab-Lock.
          if (elapsed > 5_000 && !prev) {
            dispatch({ type: "visibility", now, hidden: true });
          }
        }
      } else if (change.state === "paused") {
        if (state.status === "running") dispatch({ type: "paused", now });
      } else if (change.state === "done") {
        if (state.status === "running" || state.status === "paused") {
          dispatch({ type: "completed", now });
        }
      } else if (change.state === "idle") {
        if (state.status === "running" || state.status === "paused") {
          dispatch({ type: "abandoned", now });
        }
      }
    },
    [dispatch]
  );

  // ---- Self presence payload ----
  const selfPresence: ParticipantPresence | null = useMemo(() => {
    if (!userId || !petEgg) return null;
    return {
      userId,
      displayName: displayName || "You",
      mascot: mascotSnapshotFromEgg(petEgg, xp),
      timerState:
        session.status === "done"
          ? "done"
          : session.status === "abandoned"
            ? "left"
            : session.status,
      visible,
      leftTabDuringRun: session.leftTabDuringRun,
      roomSessionId: session.roomSessionId,
      startedAt: session.startedAt,
      remainingMs,
      updatedAt: Date.now(),
    };
    // remainingMs ticks every 500ms; presence track is throttled
    // below, the desk readout uses this local copy.
  }, [userId, petEgg, xp, displayName, session, visible, remainingMs]);

  const selfPresenceRef = useRef(selfPresence);
  selfPresenceRef.current = selfPresence;

  // ---- Realtime presence channel + heartbeat ----
  useEffect(() => {
    if (!pact || !userId) return;
    const sb = getSupabase();
    if (!sb) return;
    const channel = sb.channel(mascotStudyRoomChannel(pact.id), {
      config: { presence: { key: userId } },
    });
    channelRef.current = channel;
    subscribedRef.current = false;

    const readFriend = () => {
      const state = channel.presenceState() as Record<string, unknown[]>;
      for (const entries of Object.values(state)) {
        for (const raw of entries) {
          const parsed = parsePresencePayload(raw);
          if (parsed && parsed.userId === pact.friend.userId) {
            setFriend(parsed);
            return;
          }
        }
      }
      setFriend(null);
    };
    channel
      .on("presence", { event: "sync" }, readFriend)
      .on("presence", { event: "join" }, readFriend)
      .on("presence", { event: "leave" }, readFriend)
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          subscribedRef.current = true;
          const self = selfPresenceRef.current;
          if (self) void channel.track(self);
          readFriend();
        }
      });

    const heartbeat = window.setInterval(() => {
      const self = selfPresenceRef.current;
      if (self && subscribedRef.current) {
        void channel.track({ ...self, updatedAt: Date.now() });
      }
    }, HEARTBEAT_MS);

    return () => {
      window.clearInterval(heartbeat);
      subscribedRef.current = false;
      channelRef.current = null;
      void channel.untrack();
      void sb.removeChannel(channel);
      setFriend(null);
    };
  }, [pact, userId]);

  // Track promptly on session/visibility transitions (not ticks).
  useEffect(() => {
    const channel = channelRef.current;
    const self = selfPresenceRef.current;
    if (channel && self && subscribedRef.current) {
      void channel.track({ ...self, updatedAt: Date.now() });
    }
  }, [session, visible]);

  // ---- Bonus settlement against migration 0070 ----
  const settle = useCallback(async () => {
    const currentPact = pactRef.current;
    const record = userId
      ? completedRecord(sessionRef.current, userId)
      : null;
    if (!currentPact || !userId || !record || settlingRef.current) return;
    if (
      paidRef.current.has(record.roomSessionId) ||
      finalRef.current.has(record.roomSessionId)
    )
      return;
    const sb = getSupabase();
    if (!sb) {
      setPendingNote(
        "Bonus pending — StudySMART isn't connected, so the room bonus can't be recorded yet. Normal session coins already counts."
      );
      return;
    }
    settlingRef.current = true;
    try {
      // Friend's completion row (RLS: pair read via friend_id).
      const friendQuery = await sb
        .from("mascot_study_room_completions")
        .select("*")
        .eq("room_session_id", record.roomSessionId)
        .eq("user_id", currentPact.friend.userId)
        .maybeSingle();
      if (friendQuery.error) {
        setPendingNote(
          isMissingRoomTable(friendQuery.error.message)
            ? "Bonus pending — the study-room bonus ledger (migration 0070) isn't set up yet, so no bonus coins has been paid. Normal session coins already counts."
            : "Bonus pending — the room bonus couldn't be checked just now. Normal session coins already counts."
        );
        return;
      }
      const friendRecord = friendQuery.data
        ? rowToRecord(friendQuery.data as CompletionRow)
        : null;

      // Own completion row (unique per room session; a conflict
      // means an earlier settle already recorded it).
      const ownInsert = await sb
        .from("mascot_study_room_completions")
        .insert({
          user_id: userId,
          friend_id: currentPact.friend.userId,
          pact_id: record.pactId,
          room_session_id: record.roomSessionId,
          planned_duration_ms: record.plannedDurationMs,
          focused_ms: record.focusedMs,
          paused_ms: record.pausedMs,
          left_tab_during_run: record.leftTabDuringRun,
          started_at: new Date(record.startedAt).toISOString(),
          completed_at: new Date(record.completedAt).toISOString(),
        });
      const ownInsertFailed =
        ownInsert.error !== null &&
        !/duplicate|unique/i.test(ownInsert.error.message);
      if (ownInsert.error && isMissingRoomTable(ownInsert.error.message)) {
        setPendingNote(
          "Bonus pending — the study-room bonus ledger (migration 0070) isn't set up yet, so no bonus coins has been paid. Normal session coins already counts."
        );
        return;
      }

      // Daily cap + idempotency from the award ledger.
      const dayStart = new Date();
      dayStart.setHours(0, 0, 0, 0);
      const awardsQuery = await sb
        .from("mascot_study_room_bonus_awards")
        .select("room_session_id, created_at")
        .eq("user_id", userId)
        .gte("created_at", dayStart.toISOString());
      if (awardsQuery.error) {
        setPendingNote(
          isMissingRoomTable(awardsQuery.error.message)
            ? "Bonus pending — the study-room bonus ledger (migration 0070) isn't set up yet, so no bonus coins has been paid. Normal session coins already counts."
            : "Bonus pending — the room bonus couldn't be checked just now. Normal session coins already counts."
        );
        return;
      }
      const awards = (awardsQuery.data ?? []) as Array<{
        room_session_id: string;
      }>;
      const verdict = evaluatePairBonus({
        self: record,
        friend: friendRecord,
        pact: {
          pactId: currentPact.id,
          participantIds: [userId, currentPact.friend.userId],
          accepted: currentPact.status === "active",
          areFriends: currentPact.status === "active",
        },
        // Tab-Lock base: 50 coins stayed-on-tab, 25 otherwise.
        baseXp: record.leftTabDuringRun ? 25 : 50,
        bonusesAwardedToday: awards.length,
        awardedKeys: awards.map(
          (a) => `mascot-room:${a.room_session_id}:${userId}`
        ),
      });

      if (!friendRecord) {
        // Not a verdict yet — wait for the friend's row (poll below).
        if (
          verdict.rejections.every((r) => r === "friend-not-finished")
        ) {
          setPendingNote(
            "Bonus pending — it lands when your friend finishes their full session too. Normal session coins already counts."
          );
          return;
        }
      }
      if (!verdict.eligible) {
        finalRef.current.add(record.roomSessionId);
        setEvaluation(verdict);
        setPendingNote(null);
        return;
      }
      if (ownInsertFailed) {
        setPendingNote(
          "Bonus pending — your finished session couldn't be recorded, so no bonus coins has been paid yet. Normal session coins already counts."
        );
        return;
      }
      // Award insert FIRST; coins only on success.
      const awardInsert = await sb
        .from("mascot_study_room_bonus_awards")
        .insert({
          user_id: userId,
          pact_id: record.pactId,
          room_session_id: record.roomSessionId,
          bonus_xp: verdict.bonusXp,
        });
      if (awardInsert.error) {
        if (/duplicate|unique/i.test(awardInsert.error.message)) {
          paidRef.current.add(record.roomSessionId);
          finalRef.current.add(record.roomSessionId);
          setEvaluation({
            ...verdict,
            eligible: false,
            bonusXp: 0,
            rejections: ["already-awarded"],
            message: "This session's room bonus was already awarded.",
          });
          setPendingNote(null);
        } else {
          setPendingNote(
            isMissingRoomTable(awardInsert.error.message)
              ? "Bonus pending — the study-room bonus ledger (migration 0070) isn't set up yet, so no bonus coins has been paid. Normal session coins already counts."
              : "Bonus pending — the bonus couldn't be recorded just now, so no bonus coins has been paid yet. Normal session coins already counts."
          );
        }
        return;
      }
      paidRef.current.add(record.roomSessionId);
      finalRef.current.add(record.roomSessionId);
      onBonusXpRef.current(verdict.bonusXp);
      setEvaluation(verdict);
      setPendingNote(null);
    } finally {
      settlingRef.current = false;
    }
  }, [userId]);

  // Settle on completion, when the friend's presence flips to done,
  // and on a poll while pending (friend may finish after we leave
  // the desk view but stay on the hub).
  useEffect(() => {
    if (session.status !== "done") return;
    void settle();
    const id = window.setInterval(() => void settle(), SETTLE_POLL_MS);
    return () => window.clearInterval(id);
  }, [session.status, session.roomSessionId, settle]);

  useEffect(() => {
    if (session.status === "done" && friend?.timerState === "done") {
      void settle();
    }
  }, [friend?.timerState, session.status, settle]);

  return (
    <>
      {children(onTimerStateChange)}
      {/* Wave 43.3: the room entry is ALWAYS visible under the
          Focus Timer — with an active pact it is the desk; without
          one it says plainly what is needed instead of vanishing. */}
      <div className="mt-4" id="mascot-study-room">
        {pact && selfPresence ? (
          <>
          <MascotStudyRoom
            pact={pactRefValue}
            self={selfPresence}
            friend={friend}
            evaluation={evaluation}
            friendName={pact.friend.displayName}
            onSelfVisibility={(hidden) => {
              setVisible(!hidden);
              dispatch({
                type: "visibility",
                now: Date.now(),
                hidden,
              });
            }}
          />
          {pendingNote && (
            <p className="mt-2 text-xs font-medium text-ink-500" role="status">
              {pendingNote}
            </p>
          )}
          </>
        ) : (
          <section className="card p-4 sm:p-5" aria-label="Silent Mascot Study Room">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-extrabold tracking-tight text-ink-900">
                Silent Mascot Study Room
              </p>
              <span className="chip">+25% coins together</span>
            </div>
            <p className="mt-2 text-sm leading-relaxed text-ink-500">
              {!userId
                ? "Sign in and start a Study Pact with a friend to study side by side here — your mascots sit at one silent desk, no chat, and you both earn +25% coins when you each finish a full 25-minute session staying on this tab."
                : pact
                  ? "Your mascot is still loading — the desk appears here in a moment. Start the Focus Timer above when you're both ready; finish a full 25-minute session staying on this tab and you both earn +25% coins."
                  : "Start a Study Pact with a friend below and your mascots get a silent shared desk here — no chat, just presence. When you both finish a full 25-minute Focus session staying on this tab, you both earn +25% coins (up to 4 bonuses a day). Leaving the tab loses the bonus for both; normal session coins still counts."}
            </p>
          </section>
        )}
      </div>
    </>
  );
}
