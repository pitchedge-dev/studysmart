/**
 * Tests for the Silent Mascot Study Room pure core (Wave 43 Job N).
 * Run: npx tsx lib/mascotStudyRoom.test.ts
 * (Plain node:assert — the core is pure, no React, no network.)
 *
 * Required cases: both locked in for a full session (bonus paid),
 * one leaves the tab (bonus lost for both), pause/resume (bonus
 * survives, paused time never counts as focused), and short-session
 * farming (rejected). Plus the presence state machine, caps,
 * idempotency, and untrusted-payload validation for Job D.
 */
import assert from "node:assert";
import {
  bonusXpForBase,
  completedRecord,
  deriveRoomView,
  evaluatePairBonus,
  focusedMs,
  IDLE_SELF_SESSION,
  mascotSnapshotFromEgg,
  mascotStudyRoomChannel,
  parsePresencePayload,
  pausedMs,
  reduceSelfSession,
  ROOM_MAX_BONUSES_PER_DAY,
  ROOM_MIN_SESSION_MS,
  snapshotAccessories,
  type CompletedSessionRecord,
  type PactRef,
  type ParticipantPresence,
  type SelfSessionState,
} from "./mascotStudyRoom";
import { createPetEgg } from "./petEgg";

const MIN = 60_000;
const T0 = 1_700_000_000_000;
const PACT: PactRef = {
  pactId: "pact-1",
  participantIds: ["user-a", "user-b"],
  accepted: true,
  areFriends: true,
};

/** Run one student through the reducer: start, optional script of
 *  (offsetMs, event) steps, complete at the given offset. */
function runSession(
  steps: Array<{ at: number; type: "paused" | "resumed" | "hide" | "show" }>,
  completeAt: number,
  plannedDurationMs: number = ROOM_MIN_SESSION_MS
): SelfSessionState {
  let s = reduceSelfSession(IDLE_SELF_SESSION, {
    type: "started",
    now: T0,
    roomSessionId: "room-1",
    pactId: "pact-1",
    plannedDurationMs,
  });
  for (const step of steps) {
    s = reduceSelfSession(
      s,
      step.type === "hide" || step.type === "show"
        ? { type: "visibility", now: T0 + step.at, hidden: step.type === "hide" }
        : { type: step.type, now: T0 + step.at }
    );
  }
  return reduceSelfSession(s, { type: "completed", now: T0 + completeAt });
}

function record(
  userId: string,
  overrides: Partial<CompletedSessionRecord> = {}
): CompletedSessionRecord {
  return {
    userId,
    pactId: "pact-1",
    roomSessionId: "room-1",
    plannedDurationMs: ROOM_MIN_SESSION_MS,
    focusedMs: ROOM_MIN_SESSION_MS,
    pausedMs: 0,
    startedAt: T0,
    completedAt: T0 + ROOM_MIN_SESSION_MS,
    leftTabDuringRun: false,
    ...overrides,
  };
}

function evaluate(
  self: CompletedSessionRecord,
  friend: CompletedSessionRecord | null,
  overrides: Partial<Parameters<typeof evaluatePairBonus>[0]> = {}
) {
  return evaluatePairBonus({
    self,
    friend,
    pact: PACT,
    baseXp: 50,
    bonusesAwardedToday: 0,
    awardedKeys: [],
    ...overrides,
  });
}

function presence(
  overrides: Partial<ParticipantPresence> = {}
): ParticipantPresence {
  return {
    userId: "user-a",
    displayName: "Aarav",
    mascot: {
      name: "Pip",
      emoji: "🐣",
      tier: "Rookie",
      hatched: true,
      dead: false,
      accessoryIds: ["cap"],
    },
    timerState: "running",
    visible: true,
    leftTabDuringRun: false,
    roomSessionId: "room-1",
    startedAt: T0,
    remainingMs: 20 * MIN,
    updatedAt: T0,
    ...overrides,
  };
}

function must<T>(value: T | null): T {
  if (value === null) throw new Error("expected a value, got null");
  return value;
}

function main() {
  /* ---- Both locked in for the full session: bonus paid ---- */
  {
    const a = must(completedRecord(runSession([], 25 * MIN), "user-a"));
    const b = must(completedRecord(runSession([], 25 * MIN), "user-b"));
    assert.strictEqual(a.focusedMs, ROOM_MIN_SESSION_MS);
    assert.strictEqual(a.leftTabDuringRun, false);
    const verdict = evaluate(a, b);
    assert.strictEqual(verdict.eligible, true, verdict.message);
    // +25% of the tab-locked 50 XP session, rounded: 13.
    assert.strictEqual(verdict.bonusXp, 13);
    assert.deepStrictEqual(verdict.rejections, []);
    assert.strictEqual(verdict.awardKey, "mascot-room:room-1:user-a");
    // Mirrored evaluation for the friend pays the same bonus.
    const mirrored = evaluate(b, a);
    assert.strictEqual(mirrored.eligible, true);
    assert.strictEqual(mirrored.bonusXp, 13);
    assert.strictEqual(mirrored.awardKey, "mascot-room:room-1:user-b");
    // On the plain 25 XP base the bonus is 6 (25% rounded).
    assert.strictEqual(bonusXpForBase(25), 6);
    assert.strictEqual(bonusXpForBase(50), 13);
    assert.strictEqual(bonusXpForBase(0), 0);
    assert.strictEqual(bonusXpForBase(10_000), 13, "bonus is capped");
  }

  /* ---- One leaves the tab while running: bonus lost for BOTH ---- */
  {
    const a = must(completedRecord(runSession([], 25 * MIN), "user-a"));
    const b = must(
      completedRecord(
        runSession(
          [
            { at: 10 * MIN, type: "hide" },
            { at: 11 * MIN, type: "show" },
          ],
          25 * MIN
        ),
        "user-b"
      )
    );
    assert.strictEqual(b.leftTabDuringRun, true, "hide while running latches");
    for (const verdict of [evaluate(a, b), evaluate(b, a)]) {
      assert.strictEqual(verdict.eligible, false);
      assert.strictEqual(verdict.bonusXp, 0);
      assert.ok(verdict.rejections.includes("left-tab"));
      assert.match(verdict.message, /bonus is lost for both/);
      assert.match(verdict.message, /Normal session XP still counts/);
    }
  }

  /* ---- Pause: bonus survives, paused time is not focused time ---- */
  {
    // Run 10, pause 5 (tab hidden during the pause — allowed), run 15.
    const state = runSession(
      [
        { at: 10 * MIN, type: "paused" },
        { at: 11 * MIN, type: "hide" },
        { at: 14 * MIN, type: "show" },
        { at: 15 * MIN, type: "resumed" },
      ],
      30 * MIN
    );
    assert.strictEqual(state.leftTabDuringRun, false, "hide while paused is fine");
    assert.strictEqual(focusedMs(state, T0 + 30 * MIN), 25 * MIN);
    assert.strictEqual(pausedMs(state, T0 + 30 * MIN), 5 * MIN);
    const a = must(completedRecord(state, "user-a"));
    const verdict = evaluate(a, record("user-b"));
    assert.strictEqual(verdict.eligible, true, verdict.message);

    // Pausing past the cap kills the bonus (parked-open farm).
    const parked = evaluate(
      record("user-a", {
        pausedMs: 11 * MIN,
        completedAt: T0 + 36 * MIN,
      }),
      record("user-b")
    );
    assert.strictEqual(parked.eligible, false);
    assert.ok(parked.rejections.includes("paused-too-long"));
  }

  /* ---- Short-session farm: rejected, however it is dressed up ---- */
  {
    // A fully-completed 5-minute "session" is not a Pomodoro.
    const short = must(
      completedRecord(runSession([], 5 * MIN, 5 * MIN), "user-a")
    );
    const v1 = evaluate(short, record("user-b"));
    assert.strictEqual(v1.eligible, false);
    assert.ok(v1.rejections.includes("session-too-short"));

    // Claiming a 25-minute session done after 5 focused minutes.
    const v2 = evaluate(
      record("user-a", { focusedMs: 5 * MIN, completedAt: T0 + 5 * MIN }),
      record("user-b")
    );
    assert.strictEqual(v2.eligible, false);
    assert.ok(v2.rejections.includes("session-not-full"));

    // An abandoned session produces no record at all.
    let s = reduceSelfSession(IDLE_SELF_SESSION, {
      type: "started",
      now: T0,
      roomSessionId: "room-1",
      pactId: "pact-1",
      plannedDurationMs: ROOM_MIN_SESSION_MS,
    });
    s = reduceSelfSession(s, { type: "abandoned", now: T0 + 25 * MIN });
    assert.strictEqual(completedRecord(s, "user-a"), null);
  }

  /* ---- Pairing rules: same room, two people, pact, timing ---- */
  {
    const a = record("user-a");
    assert.ok(
      evaluate(a, null).rejections.includes("friend-not-finished")
    );
    assert.ok(
      evaluate(a, record("user-a")).rejections.includes("same-user")
    );
    assert.ok(
      evaluate(a, record("user-b", { roomSessionId: "room-2" })).rejections.includes(
        "different-room-session"
      )
    );
    assert.ok(
      evaluate(
        a,
        record("user-b", {
          startedAt: T0 + 6 * MIN,
          completedAt: T0 + 31 * MIN,
        })
      ).rejections.includes("started-too-far-apart")
    );
    assert.ok(
      evaluate(a, record("user-b"), { pact: null }).rejections.includes("no-pact")
    );
    assert.ok(
      evaluate(a, record("user-b"), {
        pact: { ...PACT, accepted: false },
      }).rejections.includes("pact-not-accepted")
    );
    assert.ok(
      evaluate(a, record("user-b"), {
        pact: { ...PACT, areFriends: false },
      }).rejections.includes("not-friends")
    );
    assert.ok(
      evaluate(a, record("user-c")).rejections.includes(
        "not-pact-participants"
      )
    );
  }

  /* ---- Caps + idempotency ---- */
  {
    const a = record("user-a");
    const b = record("user-b");
    const capped = evaluate(a, b, {
      bonusesAwardedToday: ROOM_MAX_BONUSES_PER_DAY,
    });
    assert.strictEqual(capped.eligible, false);
    assert.ok(capped.rejections.includes("daily-cap-reached"));
    const again = evaluate(a, b, {
      awardedKeys: ["mascot-room:room-1:user-a"],
    });
    assert.strictEqual(again.eligible, false);
    assert.ok(again.rejections.includes("already-awarded"));
    const noBase = evaluate(a, b, { baseXp: 0 });
    assert.strictEqual(noBase.eligible, false);
    assert.ok(noBase.rejections.includes("no-base-xp"));
  }

  /* ---- Presence state machine (deriveRoomView) ---- */
  {
    const self = presence();
    const friend = presence({ userId: "user-b", displayName: "Maya" });
    const view = (over: Partial<Parameters<typeof deriveRoomView>[0]>) =>
      deriveRoomView({
        pact: PACT,
        self,
        friend,
        evaluation: null,
        now: T0 + 1000,
        ...over,
      });

    // Solo: no pact → solo phase (component renders nothing).
    assert.strictEqual(view({ pact: null }).phase, "solo");
    // Pact but friend not here yet → waiting, empty seat.
    const waiting = view({ friend: null });
    assert.strictEqual(waiting.phase, "waiting");
    assert.strictEqual(waiting.friendLabel, "Not here yet");
    // Both running + visible → locked in, bonus alive.
    const locked = view({});
    assert.strictEqual(locked.phase, "locked-in");
    assert.strictEqual(locked.bothLockedIn, true);
    assert.strictEqual(locked.bonusStatus, "alive");
    assert.strictEqual(locked.friendLabel, "Locked in");
    // Friend paused / self paused / both paused.
    assert.strictEqual(
      view({ friend: presence({ userId: "user-b", timerState: "paused" }) }).phase,
      "friend-paused"
    );
    assert.strictEqual(
      view({ self: presence({ timerState: "paused" }) }).phase,
      "self-paused"
    );
    assert.strictEqual(
      view({
        self: presence({ timerState: "paused" }),
        friend: presence({ userId: "user-b", timerState: "paused" }),
      }).phase,
      "both-paused"
    );
    // Friend away from tab right now: not locked in.
    const away = view({
      friend: presence({ userId: "user-b", visible: false }),
    });
    assert.strictEqual(away.bothLockedIn, false);
    assert.strictEqual(away.friendLabel, "Away from tab");
    // Stale heartbeat reads disconnected, never locked in.
    const stale = view({ now: T0 + 10 * MIN });
    assert.strictEqual(stale.friendLabel, "Disconnected");
    assert.strictEqual(stale.bothLockedIn, false);
    // Latched tab-leave → bonus-lost phase, plainly.
    const lost = view({
      friend: presence({ userId: "user-b", leftTabDuringRun: true }),
    });
    assert.strictEqual(lost.phase, "bonus-lost");
    assert.strictEqual(lost.bonusStatus, "lost");
    assert.match(lost.detail, /bonus is lost for both/);
    // One done, other still going.
    assert.strictEqual(
      view({ self: presence({ timerState: "done" }) }).phase,
      "self-done"
    );
    assert.strictEqual(
      view({ friend: presence({ userId: "user-b", timerState: "done" }) }).phase,
      "friend-done"
    );
    // Both done with an eligible verdict → complete + earned.
    const done = view({
      self: presence({ timerState: "done" }),
      friend: presence({ userId: "user-b", timerState: "done" }),
      evaluation: evaluate(record("user-a"), record("user-b")),
    });
    assert.strictEqual(done.phase, "complete");
    assert.strictEqual(done.bonusStatus, "earned");
  }

  /* ---- Mascot snapshot: real name + accessories from the egg ---- */
  {
    const egg = {
      ...createPetEgg("egg-1", "2026-12-01"),
      eggName: "Pip",
      petName: "Pippa",
      hatched: true,
      hatchedAt: "2026-12-02",
      accessoryIds: ["cap", "glasses", "not-real"],
    };
    const snap = mascotSnapshotFromEgg(egg, 600);
    assert.strictEqual(snap.name, "Pippa");
    assert.strictEqual(snap.tier, "Scholar");
    assert.deepStrictEqual(
      snapshotAccessories(snap).map((a) => a.id),
      ["cap", "glasses"],
      "unknown accessory ids are dropped"
    );
    const unhatched = mascotSnapshotFromEgg(
      { ...createPetEgg("egg-2", "2026-12-01"), eggName: "Nugget" },
      5000
    );
    assert.strictEqual(unhatched.name, "Nugget");
    assert.strictEqual(unhatched.emoji, "🥚", "unhatched stays an egg at any XP");
  }

  /* ---- Untrusted presence payloads (Job D wire) ---- */
  {
    const good = must(
      parsePresencePayload({
      ...presence(),
        mascot: { ...presence().mascot, accessoryIds: ["cap", "evil", "cap"] },
      })
    );
    assert.deepStrictEqual(good.mascot.accessoryIds, ["cap"]);
    assert.strictEqual(parsePresencePayload(null), null);
    assert.strictEqual(parsePresencePayload("hello"), null);
    assert.strictEqual(
      parsePresencePayload({ ...presence(), timerState: "chatting" }),
      null,
      "no chat state exists"
    );
    assert.strictEqual(
      parsePresencePayload({ ...presence(), userId: "" }),
      null
    );
    // A smuggled chat field does not survive parsing.
    const smuggled = parsePresencePayload({
      ...presence(),
      message: "hi!!",
    }) as unknown as Record<string, unknown>;
    assert.ok(smuggled);
    assert.strictEqual("message" in smuggled, false);
    // Channel names cannot escape their namespace.
    assert.strictEqual(
      mascotStudyRoomChannel("pact/../admin"),
      "mascot-study-room:pactadmin"
    );
  }

  console.log("mascotStudyRoom: all tests passed");
}

main();
