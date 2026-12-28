"use client";

/**
 * Battle Arena live integration — Wave 43 Jobs D3 + K + S + F.
 *
 * One component file, four surfaces, so BattleArena edits stay small:
 *  - ArenaCreationFlow: the ONE clear creation step — "How many
 *    people are playing?" (Solo AI Boss/Speed Run, Duo Relay/Duel,
 *    Small Group 3–6, Full Classroom 7–40+) -> question count
 *    10–100 -> Realm picker OR brainstorm-a-concept. Shown BEFORE
 *    any generation, from a guide or a fresh Arena alike.
 *  - ArenaJoinCard: prominent Enter Battle Code + Scan QR at the
 *    top of the Arena landing. Joining is code -> nickname -> in.
 *  - ArenaLiveRoom: host creates a D1 room from generated questions
 *    (keys stay server-side), players join by code, presence lobby,
 *    host start, server-synced countdowns, idempotent answers,
 *    reveal, band-shaped leaderboard, D2 realm stage for everyone,
 *    host-validated power-ups/purchases, reconnect/late-join resync
 *    with an honest connection status. Royale rooms carry the K
 *    state in the same opaque slot (host-authoritative).
 *  - ArenaSoloRealm / ArenaRoyaleSolo: solo band plays locally —
 *    realm mechanics with a pausable timer, and Royale vs labelled
 *    AI opponents fed by the Job J endless stream.
 *
 * Host-authoritative realm/Royale sync: see lib/arenaIntegration.ts.
 * Non-host answer events + requests reach the host over a Supabase
 * broadcast channel; the host applies the pure reducers and syncs
 * the envelope through the room's version-checked realm-state
 * action. Reveal reconciliation covers a missed broadcast.
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Check,
  Copy,
  Crown,
  Loader2,
  Pause,
  Play,
  QrCode,
  RefreshCw,
  ScanLine,
  Swords,
  Trophy,
  Users,
  Wifi,
  WifiOff,
} from "lucide-react";
import ArenaOverlay from "./ArenaOverlay";
import ArenaRealmPicker from "./ArenaRealmPicker";
import ArenaRealmStage from "./ArenaRealmStage";
import { ArenaRoyale } from "./ArenaRoyale";
import MathText from "./MathText";
import QrCodeScanner from "./QrCodeScanner";
import { getSupabase } from "@/lib/supabase";
import { authedFetch } from "@/lib/authedFetch";
import { checkNameAllowed, safeDisplayName } from "@/lib/nameFilter";
import { playArenaSound } from "@/lib/arenaSound";
import { arenaInviteShareText } from "@/lib/shareWatermark";
import ShareWatermark from "./ShareWatermark";
import {
  remainingMs,
  shouldAcceptArenaSnapshot,
  type ArenaPlayerBand,
  type ArenaRoomSnapshot,
} from "@/lib/arenaRoom";
import {
  clearActiveArenaRoom,
  saveActiveArenaRoom,
  urlWithActiveArenaRoom,
  urlWithoutActiveArenaRoom,
} from "@/lib/arenaRoomRestore";
import {
  ArenaRoomClientError,
  arenaRoomAction,
  createArenaRoom,
  fetchArenaRoomState,
  getArenaClockOffsetMs,
  joinArenaRoom,
  leaveArenaRoom,
  subscribeArenaRoom,
  submitArenaAnswer,
  type ArenaConnectionStatus,
  type ArenaRoomSubscription,
} from "@/lib/arenaRoomClient";
import {
  REALM_BY_ID,
  applyRealmAnswer,
  applyRealmPowerUp,
  applyRealmPurchase,
  applyRealmTick,
  type RealmId,
  type RealmState,
} from "@/lib/arenaRealms";
import type { BattleArenaGameSpec } from "@/lib/arenaGameSpec";
import {
  answerRoyale,
  canRoyaleAnswer,
  cheerRoyale,
  createRoyale,
  endRoyale,
  joinRoyale,
  royalePlayer,
  setRoyalePacing,
  startRoyale,
  type RoyaleCheer,
  type RoyaleState,
} from "@/lib/arenaRoyale";
import {
  arenaPreloadSteps,
  createArenaPreloadCache,
  createPreloadProgress,
  type PreloadProgressState,
} from "@/lib/arenaPreload";
import {
  ARENA_BAND_OPTIONS,
  SOLO_ROYALE_AI,
  addRealmPlayer,
  applyHostAnswer,
  applyHostRequest,
  arenaJoinUrl,
  createEnvelope,
  createSoloRealmState,
  endRoyaleEnvelope,
  envelopeToRoomState,
  pacingForBand,
  parseBattleCodeInput,
  parseEnvelope,
  reconcileReveal,
  royaleFromEnvelope,
  soloShopCurrencyName,
  soloShopItems,
  soloRoyaleAiCorrect,
  startRealmEnvelope,
  startRoyaleEnvelope,
  syncRoyaleRoster,
  validateLiveQuestionCount,
  type ArenaLiveEnvelope,
  type ArenaLiveQuestion,
  type ArenaLiveRequest,
  type ArenaSubMode,
  type HostAnswerEvent,
} from "@/lib/arenaIntegration";
import {
  acceptBatch,
  buildBatchRequest,
  createRun,
  emptySeen,
  type EndlessQuestion,
  type SeenQuestions,
} from "@/lib/infinitePractice";

export type ArenaLiveLaunch = {
  kind: "realm" | "royale";
  band: ArenaPlayerBand;
  subMode: ArenaSubMode;
  realm: RealmId;
  title: string;
  questions: ArenaLiveQuestion[];
  spec: BattleArenaGameSpec | null;
  requestedCount: number;
};

export type ArenaCreationChoice = {
  band: ArenaPlayerBand;
  subMode: ArenaSubMode;
  questionCount: number;
  /** Realm pick, or null when the student chose brainstorm instead. */
  realm: RealmId | null;
  brainstorm: boolean;
};

// ---------------------------------------------------------------------------
// Creation flow: band -> count -> realm-or-brainstorm, before generation
// ---------------------------------------------------------------------------

export function ArenaCreationFlow({
  initialCount,
  onConfirm,
  onCancel,
}: {
  initialCount: number;
  onConfirm: (choice: ArenaCreationChoice) => void;
  onCancel: () => void;
}) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [band, setBand] = useState<ArenaPlayerBand | null>(null);
  const [subMode, setSubMode] = useState<ArenaSubMode | null>(null);
  const [count, setCount] = useState(
    Math.min(100, Math.max(10, initialCount || 20))
  );
  const [countText, setCountText] = useState(String(count));
  const [countError, setCountError] = useState<string | null>(null);
  const [realm, setRealm] = useState<RealmId | null>(null);
  const pacing = band ? pacingForBand(band, subMode ?? undefined) : null;

  function pickBand(b: ArenaPlayerBand, sub: ArenaSubMode) {
    setBand(b);
    setSubMode(sub);
    if (sub === "solo-ai-boss") setRealm("dragons-keep");
    // Wave 43.1: question count is asked ONCE, in the outer form
    // (initialCount). This flow no longer re-asks it.
    setStep(3);
  }

  function confirmCount() {
    const validated = validateLiveQuestionCount(Number(countText));
    if ("error" in validated) {
      setCountError(validated.error);
      return;
    }
    setCountError(null);
    setCount(validated.count);
    setStep(3);
  }

  return (
    <div className="mt-4 rounded-2xl border border-brand-200 bg-gradient-to-br from-brand-50 to-accent-50 p-4 sm:p-5">
      {step === 1 && (
        <div>
          <h3 className="flex items-center gap-2 text-base font-extrabold tracking-tight">
            <Users className="h-5 w-5 text-brand-600" /> How many people
            are playing?
          </h3>
          <p className="mt-1 text-sm leading-relaxed text-ink-600">
            Pick first — the game is built for exactly this group, with
            the right pacing and leaderboard. Nothing generates until
            you choose.
          </p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {ARENA_BAND_OPTIONS.map((option) => (
              <div
                key={option.band}
                className="rounded-2xl border border-ink-100 bg-white p-3"
              >
                <p className="text-sm font-extrabold text-ink-900">
                  {option.label}{" "}
                  <span className="font-semibold text-ink-400">
                    · {option.playersLabel}
                  </span>
                </p>
                <p className="mt-0.5 text-xs leading-relaxed text-ink-500">
                  {option.blurb}
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {option.subModes.map((sub) => (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() => pickBand(option.band, sub.id)}
                      title={sub.blurb}
                      className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-b from-brand-500 to-brand-600 px-3.5 py-1.5 text-sm font-bold text-white shadow-glow transition hover:opacity-90"
                    >
                      <Users className="h-4 w-4" /> {sub.label}
                    </button>
                  ))}
                </div>
                {option.subModes.length > 1 && (
                  <p className="mt-1.5 text-xs text-ink-400">
                    {option.subModes.map((s) => `${s.label}: ${s.blurb}`).join(" ")}
                  </p>
                )}
              </div>
            ))}
          </div>
          <button type="button" onClick={onCancel} className="btn-secondary mt-3">
            Cancel
          </button>
        </div>
      )}

      {step === 2 && band && (
        <div>
          <h3 className="text-base font-extrabold tracking-tight">
            How many questions?
          </h3>
          <p className="mt-1 text-sm leading-relaxed text-ink-600">
            Realm and live games run 10–100 questions — pick any whole
            number. {pacing ? `${pacing.questionSeconds} seconds per question for this group.` : ""}
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {[10, 15, 20, 30, 50, 100].map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => {
                  setCount(n);
                  setCountText(String(n));
                  setCountError(null);
                }}
                className={`rounded-full px-3.5 py-1.5 text-sm font-bold ${
                  count === n && countText === String(n)
                    ? "bg-gradient-to-b from-brand-500 to-brand-600 text-white shadow-glow"
                    : "bg-white text-ink-700 ring-1 ring-inset ring-ink-200 hover:bg-ink-50"
                }`}
              >
                {n} questions
              </button>
            ))}
            <label className="inline-flex items-center gap-1.5 text-sm font-semibold text-ink-700">
              Custom
              <input
                type="number"
                min={10}
                max={100}
                step={1}
                inputMode="numeric"
                value={countText}
                onChange={(e) => setCountText(e.target.value)}
                aria-label="Custom question count, 10 to 100"
                className="input w-20 px-2 py-1.5"
              />
            </label>
          </div>
          {countError && (
            <p className="mt-2 text-sm font-semibold text-rose-700">{countError}</p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={() => setStep(1)} className="btn-secondary">
              Back
            </button>
            <button type="button" onClick={confirmCount} className="btn-primary">
              Next — pick your realm
            </button>
          </div>
        </div>
      )}

      {step === 3 && band && subMode && (
        <div>
          <h3 className="text-base font-extrabold tracking-tight">
            Pick a realm — or brainstorm a brand-new game idea
          </h3>
          <p className="mt-1 text-sm leading-relaxed text-ink-600">
            {count} questions, as set in step 1. Each realm plays differently. Or let the AI dream up game
            ideas from your material and pick your favorite — the
            picked idea is locked in and built exactly as chosen.
          </p>
          <div className="mt-3">
            <ArenaRealmPicker
              value={realm}
              onSelect={setRealm}
              playerCount={
                band === "solo" ? 1 : band === "duo" ? 2 : band === "group" ? 4 : 30
              }
              questionCount={count}
            />
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={() => setStep(1)} className="btn-secondary">
              Back
            </button>
            <button
              type="button"
              disabled={!realm}
              onClick={() =>
                realm &&
                onConfirm({
                  band,
                  subMode,
                  questionCount: count,
                  realm,
                  brainstorm: false,
                })
              }
              className="btn-primary disabled:opacity-50"
            >
              <Play className="h-4 w-4" /> Build this realm game
            </button>
            <button
              type="button"
              onClick={() =>
                onConfirm({
                  band,
                  subMode,
                  questionCount: count,
                  realm: null,
                  brainstorm: true,
                })
              }
              className="btn-secondary"
            >
              <Swords className="h-4 w-4" /> Brainstorm game ideas instead
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Landing: Enter Battle Code + Scan QR (top of the Arena)
// ---------------------------------------------------------------------------

export function ArenaJoinCard({
  defaultName,
  signedIn,
  onJoin,
}: {
  defaultName: string;
  signedIn: boolean;
  onJoin: (code: string, nickname: string) => void;
}) {
  const [codeText, setCodeText] = useState("");
  const [nickname, setNickname] = useState(defaultName);
  const [error, setError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const parsed = parseBattleCodeInput(codeText);

  function submit(rawCode?: string) {
    const code = parseBattleCodeInput(rawCode ?? codeText);
    if (!code) {
      setError("That doesn't look like a battle code — it looks like ARENA-ABC234.");
      return;
    }
    const nameCheck = checkNameAllowed(nickname);
    if (nickname.trim() && !nameCheck.ok) {
      setError(nameCheck.message ?? "Pick a different nickname.");
      return;
    }
    if (!signedIn) {
      setError("Sign in first — a live room needs your account so your score survives a reconnect.");
      return;
    }
    setError(null);
    onJoin(code, safeDisplayName(nickname.trim() || defaultName || "Player"));
  }

  return (
    <div className="rounded-2xl border-2 border-brand-200 bg-gradient-to-br from-brand-50 to-accent-50 p-4">
      <h3 className="flex items-center gap-2 text-base font-extrabold tracking-tight">
        <Swords className="h-5 w-5 text-brand-600" /> Join a live battle
      </h3>
      <p className="mt-1 text-sm text-ink-600">
        Got a code from your host? Type it or scan the QR — you are in
        the lobby in seconds, even mid-game.
      </p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="block min-w-0">
          <span className="text-xs font-bold uppercase tracking-wide text-ink-400">
            Enter Battle Code
          </span>
          <input
            value={codeText}
            onChange={(e) => setCodeText(e.target.value.toUpperCase())}
            onKeyDown={(e) => {
              if (e.key === "Enter") submit();
            }}
            placeholder="ARENA-ABC234"
            aria-label="Enter Battle Code"
            className="input mt-1 w-full font-mono text-base font-bold tracking-widest"
            autoComplete="off"
          />
        </label>
        <label className="block min-w-0">
          <span className="text-xs font-bold uppercase tracking-wide text-ink-400">
            Nickname
          </span>
          <input
            value={nickname}
            onChange={(e) => setNickname(e.target.value)}
            placeholder="Your name in the game"
            aria-label="Nickname"
            maxLength={40}
            className="input mt-1 w-full"
          />
        </label>
        <button
          type="button"
          onClick={() => submit()}
          disabled={!parsed}
          className="btn-primary min-h-12 justify-center disabled:opacity-50"
        >
          <Play className="h-4 w-4" /> Join battle
        </button>
        <button
          type="button"
          onClick={() => setScanning(true)}
          className="btn-secondary min-h-12 justify-center"
        >
          <ScanLine className="h-4 w-4" /> Scan QR
        </button>
      </div>
      {error && <p className="mt-2 text-sm font-semibold text-rose-700">{error}</p>}
      {scanning && (
        <QrCodeScanner
          onResult={(code) => {
            setScanning(false);
            setCodeText(code.toUpperCase());
            submit(code);
          }}
          onClose={() => setScanning(false)}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Live room (host create / join by code)
// ---------------------------------------------------------------------------

const preloadCache = createArenaPreloadCache<{ theme: string; mechanic: string }>(3);
let requestCounter = 0;
function nextRequestId(playerId: string): string {
  requestCounter += 1;
  return `${playerId}-${Date.now()}-${requestCounter}`;
}

type BroadcastPayload =
  | { type: "answer"; event: HostAnswerEvent }
  | { type: "request"; request: ArenaLiveRequest };

export function ArenaLiveRoom({
  launch,
  joinCode,
  displayName,
  onExit,
  onAnswer,
}: {
  /** Host path: generated questions ready to open a room with. */
  launch?: ArenaLiveLaunch;
  /** Join path: a battle code (bare or ARENA-XXXXXX). */
  joinCode?: string;
  displayName: string;
  onExit: () => void;
  onAnswer?: (correct: boolean) => void;
}) {
  const [snapshot, setSnapshot] = useState<ArenaRoomSnapshot | null>(null);
  const [status, setStatus] = useState<ArenaConnectionStatus>("reconnecting");
  const [presence, setPresence] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState<number | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [smartboard, setSmartboard] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [preload, setPreload] = useState<PreloadProgressState | null>(null);
  const [envelopeTick, setEnvelopeTick] = useState(0);

  const snapshotRef = useRef<ArenaRoomSnapshot | null>(null);
  snapshotRef.current = snapshot;
  const subRef = useRef<ArenaRoomSubscription | null>(null);
  // Monotonic acceptance (Wave 43.6): every network snapshot goes
  // through here; a stale out-of-order response (lower version,
  // same room) can never bounce the UI back to an old lobby.
  const acceptSnapshot = useCallback((next: ArenaRoomSnapshot) => {
    setSnapshot((prev) =>
      shouldAcceptArenaSnapshot(prev, next) ? next : prev
    );
  }, []);
  const envelopeRef = useRef<ArenaLiveEnvelope | null>(
    launch
      ? createEnvelope({
          kind: launch.kind,
          band: launch.band,
          subMode: launch.subMode,
          realm: launch.realm,
          title: launch.title,
          spec: launch.spec,
        })
      : null
  );
  const startedRef = useRef(false);
  const pendingRef = useRef<{ questionIndex: number; choiceIndex: number } | null>(null);
  const reconciledRef = useRef(-1);
  const rosterKeyRef = useRef("");
  const syncingRef = useRef(false);
  const channelRef = useRef<ReturnType<NonNullable<ReturnType<typeof getSupabase>>["channel"]> | null>(null);

  const isHost = snapshot?.own.isHost ?? false;
  const envelope = useMemo(() => {
    if (isHost && envelopeRef.current) return envelopeRef.current;
    return parseEnvelope(snapshot?.realmState) ?? envelopeRef.current;
    // snapshot + host envelope tick drive re-derivation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot, isHost, envelopeTick]);
  const royale = envelope?.kind === "royale" ? royaleFromEnvelope(envelope) : null;
  const realmState: RealmState | null =
    envelope?.kind === "realm" ? envelope.realmState : null;
  const band: ArenaPlayerBand = envelope?.band ?? snapshot?.band ?? launch?.band ?? "group";
  const pacing = pacingForBand(band, envelope?.subMode);

  // --- envelope sync (host only, version-checked with retry) ---
  const syncEnvelope = useCallback(async (env: ArenaLiveEnvelope) => {
    envelopeRef.current = env;
    const snap = snapshotRef.current;
    if (!snap || !snap.own.isHost) return;
    if (syncingRef.current) return;
    syncingRef.current = true;
    try {
      let version = snap.version;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const result = await arenaRoomAction({
            code: snap.code,
            action: "realm-state",
            realmState: envelopeToRoomState(envelopeRef.current),
            expectedVersion: version,
          });
          acceptSnapshot(result.snapshot);
          return;
        } catch (e) {
          if (e instanceof ArenaRoomClientError && e.status === 409) {
            const fresh = await fetchArenaRoomState(snap.code);
            if (!fresh.unchanged) {
              acceptSnapshot(fresh.snapshot);
              version = fresh.snapshot.version;
              continue;
            }
          }
          throw e;
        }
      }
    } catch {
      setNote("Realm state could not sync just now — scores and questions are unaffected, and it retries on the next answer.");
    } finally {
      syncingRef.current = false;
    }
  }, []);

  const applyAndSync = useCallback(
    (env: ArenaLiveEnvelope) => {
      envelopeRef.current = env;
      setEnvelopeTick((t) => t + 1);
      void syncEnvelope(env);
    },
    [syncEnvelope]
  );

  // --- create or join, once ---
  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    void (async () => {
      setBusy(true);
      try {
        if (launch) {
          const result = await createArenaRoom({
            band: launch.band,
            realm: launch.realm,
            questions: launch.questions,
            displayName,
            settings: {
              questionSeconds: pacingForBand(launch.band, launch.subMode)
                .questionSeconds,
            },
          });
          acceptSnapshot(result.snapshot);
          // Publish the envelope before the code is shared, so a
          // joiner immediately knows the realm / Royale + spec.
          const env = envelopeRef.current;
          if (env) {
            snapshotRef.current = result.snapshot;
            await syncEnvelope(env);
          }
        } else if (joinCode) {
          const result = await joinArenaRoom({ code: joinCode, displayName });
          acceptSnapshot(result.snapshot);
          if (result.rejoined) {
            setNote("Welcome back — your score and place in the game were kept exactly as you left them.");
          } else if (result.lateJoin) {
            setNote("You joined mid-game — you are on the current question with everyone else.");
          }
        }
      } catch (e) {
        // Dead room (finished/full/not found): drop reload-restore
        // so the next reload doesn't retry a room that can't open.
        if (
          e instanceof ArenaRoomClientError &&
          (e.status === 404 || e.status === 409) &&
          typeof window !== "undefined"
        ) {
          clearActiveArenaRoom(window.localStorage);
          const next = urlWithoutActiveArenaRoom(window.location.href);
          if (next !== window.location.href) {
            window.history.replaceState(window.history.state, "", next);
          }
        }
        setError(
          e instanceof ArenaRoomClientError && e.needsMigration
            ? "Live rooms are not switched on yet (a database update is pending) — classic and solo realm games still work."
            : e instanceof Error
              ? e.message
              : "Could not open the live room."
        );
      } finally {
        setBusy(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // --- reload restore (Wave 43.5): persist the room code + mirror
  // it into the URL while the room is open, so a reload (host
  // mid-lobby included) rejoins this exact room with score/hearts/
  // question/host role intact instead of landing on Study Hub.
  // Cleared on leave and on a dead-room join error below.
  const code = snapshot?.code ?? null;
  useEffect(() => {
    if (!code || typeof window === "undefined") return;
    saveActiveArenaRoom(window.localStorage, code, Date.now());
    const next = urlWithActiveArenaRoom(window.location.href, code);
    if (next !== window.location.href) {
      window.history.replaceState(window.history.state, "", next);
    }
  }, [code]);

  // --- live subscription (realtime + polling fallback + heartbeat) ---
  useEffect(() => {
    if (!code) return;
    const sub = subscribeArenaRoom({
      code,
      initialSnapshot: snapshotRef.current,
      onSnapshot: acceptSnapshot,
      onStatus: setStatus,
      onPresence: setPresence,
      getPendingAnswer: () => pendingRef.current,
      onPendingReconciled: (result) => {
        if (result === "confirmed") pendingRef.current = null;
        if (result === "dropped") {
          pendingRef.current = null;
          setNote("That answer arrived after the question closed, so it did not count — the game moved on without it.");
        }
      },
    });
    subRef.current = sub;
    return () => {
      subRef.current = null;
      sub.unsubscribe();
    };
  }, [code, acceptSnapshot]);

  // --- broadcast channel: answer events + requests to the host ---
  useEffect(() => {
    if (!code) return;
    const sb = getSupabase();
    if (!sb) return;
    const channel = sb.channel(`arena-live-events:${code}`, {
      config: { broadcast: { self: false } },
    });
    channel.on("broadcast", { event: "arena-event" }, (msg) => {
      const payload = msg.payload as BroadcastPayload | undefined;
      const snap = snapshotRef.current;
      if (!payload || !snap?.own.isHost) return;
      const env = envelopeRef.current ?? parseEnvelope(snap.realmState);
      if (!env) return;
      if (payload.type === "answer") {
        const result = applyHostAnswer(env, payload.event);
        if (result.applied || result.envelope !== env) applyAndSync(result.envelope);
        if (result.messages.length > 0) setNote(result.messages[0]);
      } else if (payload.type === "request") {
        const result = applyHostRequest(env, payload.request);
        applyAndSync(result.envelope);
      }
    });
    void channel.subscribe();
    channelRef.current = channel;
    return () => {
      channelRef.current = null;
      void sb.removeChannel(channel);
    };
  }, [code, applyAndSync]);

  const broadcast = useCallback((payload: BroadcastPayload) => {
    const channel = channelRef.current;
    if (!channel) return;
    void channel.send({ type: "broadcast", event: "arena-event", payload });
  }, []);

  // --- clock tick + phase expiry sync (any member; server guards) ---
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 250);
    return () => clearInterval(id);
  }, []);
  const remaining = snapshot
    ? remainingMs({
        phaseEndsAtMs: snapshot.phaseEndsAtMs,
        clientNowMs: nowMs,
        offsetMs: getArenaClockOffsetMs(),
      })
    : null;
  const lastSyncAtRef = useRef(0);
  useEffect(() => {
    if (!snapshot || remaining === null || remaining > 0) return;
    if (snapshot.phase === "lobby" || snapshot.phase === "finished") return;
    const now = Date.now();
    if (now - lastSyncAtRef.current < 1500) return;
    lastSyncAtRef.current = now;
    void arenaRoomAction({ code: snapshot.code, action: "sync" })
      .then((r) => acceptSnapshot(r.snapshot))
      .catch(() => undefined);
  }, [snapshot, remaining]);

  // Reset the local pick when the question changes.
  useEffect(() => {
    setPicked(snapshot?.own.currentAnswer?.choiceIndex ?? null);
  }, [snapshot?.questionIndex, snapshot?.own.currentAnswer?.choiceIndex]);

  // --- host: roster sync (late joiners enter realm / Royale) ---
  useEffect(() => {
    if (!snapshot?.own.isHost || snapshot.phase === "lobby") return;
    const env = envelopeRef.current;
    if (!env) return;
    const key = snapshot.players.map((p) => p.userId).join(",");
    if (key === rosterKeyRef.current) return;
    rosterKeyRef.current = key;
    if (env.kind === "royale") {
      const result = syncRoyaleRoster(
        env,
        snapshot.players.map((p) => ({ id: p.userId, name: p.displayName })),
        Date.now()
      );
      if (result.changed) applyAndSync(result.envelope);
    } else if (env.realmState) {
      let state = env.realmState;
      let changed = false;
      for (const p of snapshot.players) {
        if (!state.playerIds.includes(p.userId)) {
          state = addRealmPlayer(state, p.userId);
          changed = true;
        }
      }
      if (changed) applyAndSync({ ...env, realmState: state });
    }
  }, [snapshot, applyAndSync]);

  // --- host: reveal reconciliation (missed-broadcast safety net) ---
  useEffect(() => {
    if (!snapshot?.own.isHost) return;
    if (snapshot.phase !== "reveal" && snapshot.phase !== "leaderboard") return;
    if (reconciledRef.current === snapshot.questionIndex) return;
    const env = envelopeRef.current;
    if (!env || (env.kind === "realm" && !env.realmState)) return;
    reconciledRef.current = snapshot.questionIndex;
    const result = reconcileReveal(env, snapshot);
    applyAndSync(result.envelope);
  }, [snapshot, applyAndSync]);

  // --- QR for the join link ---
  const joinUrl =
    snapshot && typeof window !== "undefined"
      ? arenaJoinUrl(window.location.origin, snapshot.displayCode)
      : null;
  useEffect(() => {
    if (!joinUrl) return;
    let cancelled = false;
    void (async () => {
      try {
        const QRCode = (await import("qrcode")).default;
        const url = await QRCode.toDataURL(joinUrl, { width: 220, margin: 1 });
        if (!cancelled) setQrDataUrl(url);
      } catch {
        if (!cancelled) setQrDataUrl(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [joinUrl]);

  // --- lobby preload: real steps, honest progress, LRU cache ---
  const specTheme = envelope?.spec?.environmentTheme ?? REALM_BY_ID[envelope?.realm ?? launch?.realm ?? "crystal-vault"].name;
  const specMechanic = envelope?.spec?.mechanicType ?? (envelope?.realm ?? launch?.realm ?? "crystal-vault");
  useEffect(() => {
    if (!snapshot || snapshot.phase !== "lobby") return;
    let cancelled = false;
    const steps = arenaPreloadSteps(specTheme, specMechanic);
    const progress = createPreloadProgress(steps);
    setPreload(progress.state());
    void (async () => {
      const cached = preloadCache.get(specTheme, specMechanic);
      const tasks: Array<() => Promise<void>> = [
        async () => {
          await import("qrcode");
        },
        async () => {
          // The 3D world chunk is the expensive one — pay it in the
          // lobby, not mid-question. Failure is honest: the 2D realm
          // stage still plays.
          await import("./ArenaWorld3D");
        },
        async () => {
          if (launch?.spec) {
            const { assembleArenaScene } = await import("@/lib/arenaSceneAssembler");
            assembleArenaScene(launch.spec, {
              webglAvailable: typeof window !== "undefined" && "WebGLRenderingContext" in window,
              playerCount: snapshot.players.length,
            });
          }
        },
        async () => {
          preloadCache.put(specTheme, specMechanic, {
            theme: specTheme,
            mechanic: specMechanic,
          });
        },
        async () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => resolve())
          ),
      ];
      for (let i = 0; i < steps.length; i++) {
        if (cancelled) return;
        try {
          if (!cached) await tasks[i]();
          if (!cancelled) setPreload(progress.advance(steps[i].id));
        } catch {
          if (!cancelled) setPreload(progress.fail(steps[i].id));
          return;
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot?.phase, specTheme, specMechanic]);

  async function copyText(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      setNote(`Copy this ${label}: ${text}`);
    }
  }

  async function hostStart() {
    if (!snapshot?.own.isHost || busy) return;
    const env = envelopeRef.current ?? parseEnvelope(snapshot.realmState);
    if (!env) {
      setError("This room has no realm set up — the host needs to recreate it.");
      return;
    }
    if (env.kind === "royale" && snapshot.players.length < 2) {
      setNote("A Royale needs at least 2 players — share the code and wait for someone to join.");
      return;
    }
    setBusy(true);
    try {
      const started =
        env.kind === "royale"
          ? startRoyaleEnvelope(env, {
              hostId: snapshot.own.userId,
              hostName: displayName,
              joinCode: snapshot.code,
              players: snapshot.players.map((p) => ({
                id: p.userId,
                name: p.displayName,
              })),
              secondsPerQuestion: snapshot.settings.questionSeconds,
              nowMs: Date.now(),
            })
          : startRealmEnvelope(
              env,
              snapshot.players.map((p) => p.userId),
              snapshot.questionCount
            );
      envelopeRef.current = started;
      await syncEnvelope(started);
      const result = await arenaRoomAction({ code: snapshot.code, action: "start" });
      acceptSnapshot(result.snapshot);
      playArenaSound("correct", false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start the game.");
    } finally {
      setBusy(false);
    }
  }

  async function hostAction(action: "advance" | "finish") {
    if (!snapshot?.own.isHost || busy) return;
    setBusy(true);
    try {
      if (action === "finish" && envelopeRef.current?.kind === "royale") {
        const ended = endRoyaleEnvelope(
          envelopeRef.current,
          snapshot.own.userId,
          Date.now()
        );
        envelopeRef.current = ended;
        await syncEnvelope(ended);
      }
      const result = await arenaRoomAction({ code: snapshot.code, action });
      acceptSnapshot(result.snapshot);
    } catch (e) {
      setError(e instanceof Error ? e.message : "That action failed — try again.");
    } finally {
      setBusy(false);
    }
  }

  async function answer(choiceIndex: number) {
    if (!snapshot || snapshot.phase !== "question" || picked !== null) return;
    if (royale && !canRoyaleAnswer(royale, snapshot.own.userId)) {
      setNote("You are spectating this Royale — cheer for the players still standing.");
      return;
    }
    setPicked(choiceIndex);
    pendingRef.current = { questionIndex: snapshot.questionIndex, choiceIndex };
    try {
      const result = await submitArenaAnswer({
        code: snapshot.code,
        questionIndex: snapshot.questionIndex,
        choiceIndex,
      });
      pendingRef.current = null;
      acceptSnapshot(result.snapshot);
      onAnswer?.(result.event.correct);
      playArenaSound(result.event.correct ? "correct" : "wrong", false);
      const event: HostAnswerEvent = {
        playerId: snapshot.own.userId,
        questionIndex: result.event.questionIndex,
        correct: result.event.correct,
        speedMs: result.event.speedMs,
        streak: result.event.streak,
        points: result.event.points,
      };
      if (snapshot.own.isHost && envelopeRef.current) {
        const applied = applyHostAnswer(envelopeRef.current, event);
        if (applied.messages.length > 0) setNote(applied.messages[0]);
        applyAndSync(applied.envelope);
      } else {
        broadcast({ type: "answer", event });
      }
    } catch (e) {
      pendingRef.current = null;
      setPicked(null);
      setNote(
        e instanceof Error
          ? e.message
          : "That answer did not go through — tap again."
      );
    }
  }

  function sendRequest(request: ArenaLiveRequest) {
    if (!snapshot) return;
    if (snapshot.own.isHost && envelopeRef.current) {
      const result = applyHostRequest(envelopeRef.current, request);
      if (!result.ok && result.reason) setNote(result.reason);
      applyAndSync(result.envelope);
    } else {
      broadcast({ type: "request", request });
      setNote("Sent to the host to validate…");
    }
  }

  async function leave() {
    // Leaving clears reload-restore (Wave 43.5): a later reload must
    // land on the Arena hub, never back inside a room just left.
    if (typeof window !== "undefined") {
      clearActiveArenaRoom(window.localStorage);
      const next = urlWithoutActiveArenaRoom(window.location.href);
      if (next !== window.location.href) {
        window.history.replaceState(window.history.state, "", next);
      }
    }
    if (snapshot) {
      try {
        await leaveArenaRoom(snapshot.code);
      } catch {
        // Leaving locally still exits; rejoining by code restores.
      }
    }
    onExit();
  }

  if (error && !snapshot) {
    return (
      <div className="mt-4 rounded-2xl border border-rose-200 bg-rose-50 p-4">
        <p className="font-bold text-rose-800">{error}</p>
        <button type="button" onClick={onExit} className="btn-secondary mt-3">
          Back to the Arena
        </button>
      </div>
    );
  }
  if (!snapshot) {
    return (
      <div className="mt-4 flex items-center gap-2 rounded-2xl border border-ink-100 bg-white p-5 text-sm font-semibold text-ink-500">
        <Loader2 className="h-5 w-5 animate-spin text-brand-600" />
        {launch ? "Opening your live room…" : "Joining the battle…"}
      </div>
    );
  }

  const question = snapshot.question;
  const secondsLeft =
    remaining === null ? null : Math.ceil(remaining / 1000);
  const playersForStage = snapshot.players.map((p) => ({
    id: p.userId,
    name: p.displayName,
  }));
  const boardRows = snapshot.leaderboard.slice(0, pacing.leaderboardMaxRows);
  const ownRow = snapshot.leaderboard.find((r) => r.userId === snapshot.own.userId);
  const showOwnRow =
    ownRow && !boardRows.some((r) => r.userId === ownRow.userId) ? ownRow : null;
  const relayTeamScore =
    envelope?.subMode === "duo-relay"
      ? snapshot.players.reduce((sum, p) => sum + p.score, 0)
      : null;

  const inGame = snapshot.phase !== "lobby";
  const roomStage = (
    <div className={inGame ? "space-y-4" : "mt-4 space-y-4"}>
      {/* Sticky battle-code banner (lobby) / pinned corner code (game) */}
      <div className="sticky top-2 z-20 flex flex-wrap items-center gap-3 rounded-2xl border-2 border-brand-300 bg-white/95 p-3 shadow-lift backdrop-blur">
        <div className="min-w-0">
          <p className="text-[11px] font-bold uppercase tracking-widest text-ink-400">
            Battle Code{envelope?.title ? ` · ${envelope.title}` : ""}
          </p>
          <p className="font-mono text-2xl font-black tracking-widest text-ink-900 sm:text-3xl">
            {snapshot.displayCode}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void copyText(snapshot.displayCode, "code")}
            className="btn-secondary px-3 py-1.5 text-sm"
          >
            {copied === "code" ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            Copy Code
          </button>
          {joinUrl && (
            <button
              type="button"
              onClick={() => void copyText(joinUrl, "join link")}
              className="btn-secondary px-3 py-1.5 text-sm"
            >
              {copied === "join link" ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              Copy Join Link
            </button>
          )}
          {/* Wave 46: shareable invite text carries the watermark
              (the bare join link above stays paste-clean). */}
          <button
            type="button"
            onClick={() =>
              void copyText(
                arenaInviteShareText(snapshot.displayCode, joinUrl),
                "invite"
              )
            }
            className="btn-secondary px-3 py-1.5 text-sm"
          >
            {copied === "invite" ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            Copy Invite
          </button>
        </div>
        <ShareWatermark variant="badge" />
        <span
          className={`ml-auto inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${
            status === "live"
              ? "bg-emerald-100 text-emerald-800"
              : status === "reconnecting"
                ? "bg-amber-100 text-amber-800"
                : "bg-rose-100 text-rose-800"
          }`}
          role="status"
        >
          {status === "live" ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
          {status === "live"
            ? "Live"
            : status === "reconnecting"
              ? "Reconnecting — your score is safe"
              : "Connection unavailable — retrying"}
        </span>
        {status !== "live" && (
          <button
            type="button"
            onClick={() => void subRef.current?.reconnect()}
            className="btn-ghost px-2 py-1 text-xs"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Retry now
          </button>
        )}
      </div>

      {note && (
        <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900 ring-1 ring-inset ring-amber-200">
          {note}
        </p>
      )}
      {error && (
        <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm font-medium text-rose-800 ring-1 ring-inset ring-rose-200">
          {error}
        </p>
      )}

      {snapshot.phase === "lobby" && (
        <div className="grid gap-4 sm:grid-cols-[1fr_auto]">
          <div className="rounded-2xl border border-ink-100 bg-white p-4">
            <h3 className="flex items-center gap-2 text-base font-extrabold">
              <Users className="h-5 w-5 text-brand-600" /> Lobby —{" "}
              {snapshot.players.length} in
              <span className="text-sm font-semibold text-ink-400">
                ({band === "classroom" ? "7–40+" : band === "group" ? "3–6" : band} ·{" "}
                {snapshot.questionCount} questions ·{" "}
                {envelope?.kind === "royale"
                  ? "Endless Royale"
                  : REALM_BY_ID[snapshot.realm].name})
              </span>
            </h3>
            <ul className="mt-3 grid gap-2 sm:grid-cols-2">
              {snapshot.players.map((p) => {
                const here = presence.includes(p.userId) || p.connected;
                return (
                  <li
                    key={p.userId}
                    className="flex items-center gap-2 rounded-xl bg-ink-50 px-3 py-2 text-sm font-semibold"
                  >
                    <span
                      className={`h-2.5 w-2.5 shrink-0 rounded-full ${here ? "bg-emerald-500" : "bg-ink-300"}`}
                      aria-label={here ? "connected" : "reconnecting"}
                    />
                    <span className="min-w-0 flex-1 truncate">{p.displayName}</span>
                    {p.isHost && (
                      <span className="inline-flex items-center gap-1 text-xs font-bold text-amber-700">
                        <Crown className="h-3.5 w-3.5" /> Host
                      </span>
                    )}
                    {p.userId === snapshot.own.userId && (
                      <span className="text-xs font-bold text-brand-700">You</span>
                    )}
                  </li>
                );
              })}
            </ul>
            {preload && (
              <div className="mt-3">
                <p className="text-xs font-semibold text-ink-500">
                  {preload.complete
                    ? "Realm ready — loaded while you wait."
                    : preload.failed.length > 0
                      ? "The 3D world could not preload on this device — the 2D realm stage will play instead."
                      : `Loading the realm… ${preload.currentLabel ?? ""} (${preload.percent}%)`}
                </p>
                <div
                  className="mt-1 h-2 overflow-hidden rounded-full bg-ink-100"
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={preload.percent}
                  aria-label="Realm loading progress"
                >
                  <div
                    className="h-full bg-brand-500 transition-all duration-300"
                    style={{ width: `${preload.percent}%` }}
                  />
                </div>
              </div>
            )}
            <div className="mt-4 flex flex-wrap gap-2">
              {isHost ? (
                <button
                  type="button"
                  onClick={() => void hostStart()}
                  disabled={busy}
                  className="btn-primary disabled:opacity-50"
                >
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                  Start game
                </button>
              ) : (
                <p className="text-sm font-semibold text-ink-500">
                  Waiting for the host to start…
                </p>
              )}
              <button type="button" onClick={() => void leave()} className="btn-ghost">
                Leave room
              </button>
            </div>
          </div>
          {qrDataUrl && (
            <div className="rounded-2xl border border-ink-100 bg-white p-4 text-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={qrDataUrl}
                alt={`QR code to join battle ${snapshot.displayCode}`}
                className="mx-auto h-44 w-44 rounded-xl"
              />
              <p className="mt-2 inline-flex items-center gap-1 text-xs font-bold text-ink-500">
                <QrCode className="h-3.5 w-3.5" /> Scan to join
              </p>
            </div>
          )}
        </div>
      )}

      {snapshot.phase !== "lobby" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-ink-700">
            <span className="chip">
              Question {Math.min(snapshot.questionIndex + 1, snapshot.questionCount)} of{" "}
              {snapshot.questionCount}
            </span>
            {secondsLeft !== null && snapshot.phase !== "finished" && (
              <span className="chip" aria-live="polite">
                {snapshot.phase === "countdown"
                  ? `Starting in ${secondsLeft}…`
                  : `${secondsLeft}s`}
              </span>
            )}
            <span className="chip">
              {snapshot.answeredThisQuestion} answered
            </span>
            {relayTeamScore !== null && (
              <span className="chip">Team score {relayTeamScore}</span>
            )}
            {envelope?.kind === "royale" && (
              <label className="ml-auto inline-flex items-center gap-2 text-xs font-bold text-ink-500">
                Smartboard view
                <input
                  type="checkbox"
                  checked={smartboard}
                  onChange={(e) => setSmartboard(e.target.checked)}
                  className="h-4 w-4 accent-brand-600"
                />
              </label>
            )}
          </div>

          {snapshot.phase === "countdown" && (
            <p className="rounded-2xl bg-brand-50 p-6 text-center text-3xl font-black text-brand-800">
              Get ready… {secondsLeft ?? ""}
            </p>
          )}

          {(snapshot.phase === "question" ||
            snapshot.phase === "reveal" ||
            snapshot.phase === "leaderboard") &&
            question && (
              <div className="rounded-2xl border border-ink-100 bg-white p-4 sm:p-5">
                <p className="text-lg font-bold leading-relaxed text-ink-900">
                  <MathText text={question.prompt} />
                </p>
                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                  {question.choices.map((choice, i) => {
                    const revealed = question.correctIndex !== null;
                    const isCorrect = revealed && i === question.correctIndex;
                    const isPicked = picked === i;
                    return (
                      <button
                        key={`${i}-${choice}`}
                        type="button"
                        disabled={snapshot.phase !== "question" || picked !== null}
                        onClick={() => void answer(i)}
                        className={`option-btn ${
                          revealed && isCorrect
                            ? "option-correct arena-flash"
                            : revealed && isPicked
                              ? "option-wrong"
                              : isPicked
                                ? "ring-2 ring-brand-500"
                                : ""
                        }`}
                      >
                        <span>
                          <MathText text={choice} />
                        </span>
                        {revealed && isCorrect && <Check className="h-5 w-5 shrink-0 text-green-600" />}
                      </button>
                    );
                  })}
                </div>
                {picked !== null && snapshot.phase === "question" && (
                  <p className="mt-3 text-sm font-semibold text-ink-500">
                    Answer locked in — waiting for everyone else…
                  </p>
                )}
                {question.correctIndex !== null && question.explanation && (
                  <p className="feedback-neutral mt-4">
                    <strong>Explanation:</strong>{" "}
                    <MathText text={question.explanation} />
                  </p>
                )}
              </div>
            )}

          {royale ? (
            <ArenaRoyale
              state={royale}
              meId={snapshot.own.userId}
              joinUrl={joinUrl}
              smartboard={smartboard}
              currentQuestion={null}
              onCheer={(cheer: RoyaleCheer) =>
                sendRequest({
                  requestId: nextRequestId(snapshot.own.userId),
                  playerId: snapshot.own.userId,
                  kind: "cheer",
                  cheer,
                  nowMs: Date.now(),
                })
              }
              onStart={() => void hostStart()}
              onEnd={() => void hostAction("finish")}
              onPacingChange={(seconds) => {
                if (!isHost || !envelopeRef.current) return;
                const current = royaleFromEnvelope(envelopeRef.current);
                if (!current) return;
                const paced = setRoyalePacing(current, {
                  byId: snapshot.own.userId,
                  secondsPerQuestion: seconds,
                });
                if (paced.ok) {
                  applyAndSync({
                    ...envelopeRef.current,
                    royale: JSON.stringify(paced.state),
                  });
                  setNote("Royale pacing updated. The room question timer itself was set when the room was created.");
                }
              }}
              onCopyCode={() => void copyText(snapshot.displayCode, "code")}
            />
          ) : realmState ? (
            <ArenaRealmStage
              realm={realmState.realm}
              state={realmState}
              players={playersForStage}
              currentPlayerId={snapshot.own.userId}
              onPowerUp={(event) =>
                sendRequest({
                  requestId: nextRequestId(snapshot.own.userId),
                  playerId: snapshot.own.userId,
                  kind: "power-up",
                  event,
                })
              }
              onPurchase={(event) =>
                sendRequest({
                  requestId: nextRequestId(snapshot.own.userId),
                  playerId: snapshot.own.userId,
                  kind: "purchase",
                  event,
                })
              }
            />
          ) : null}

          {(snapshot.phase === "leaderboard" || snapshot.phase === "finished") && (
            <div className="rounded-2xl border border-ink-100 bg-white p-4">
              <h3 className="flex items-center gap-2 text-base font-extrabold">
                <Trophy className="h-5 w-5 text-amber-500" />
                {snapshot.phase === "finished" ? "Final leaderboard" : "Leaderboard"}
              </h3>
              {pacing.leaderboardLayout === "head-to-head" ? (
                <div className="mt-3 grid grid-cols-2 gap-3">
                  {snapshot.leaderboard.map((row) => (
                    <div
                      key={row.userId}
                      className={`rounded-2xl p-4 text-center ${
                        row.rank === 1 ? "bg-amber-50 ring-2 ring-amber-300" : "bg-ink-50"
                      }`}
                    >
                      <p className="truncate text-sm font-bold">{row.displayName}</p>
                      <p className="text-3xl font-black tabular-nums">{row.score}</p>
                      <p className="text-xs font-semibold text-ink-400">
                        {row.correctCount} correct · streak {row.streak}
                      </p>
                    </div>
                  ))}
                </div>
              ) : (
                <ol
                  className={`mt-3 grid gap-1.5 ${
                    pacing.leaderboardLayout === "compact-multi-column"
                      ? "sm:grid-cols-2 lg:grid-cols-3"
                      : pacing.leaderboardLayout === "grid"
                        ? "sm:grid-cols-2"
                        : ""
                  }`}
                >
                  {[...boardRows, ...(showOwnRow ? [showOwnRow] : [])].map((row) => (
                    <li
                      key={row.userId}
                      className={`flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm ${
                        row.userId === snapshot.own.userId
                          ? "bg-brand-50 font-extrabold"
                          : "bg-ink-50"
                      }`}
                    >
                      <span className="w-7 shrink-0 text-xs font-bold text-ink-400">
                        #{row.rank}
                      </span>
                      <span className="min-w-0 flex-1 truncate">{row.displayName}</span>
                      {!row.connected && (
                        <span className="text-[11px] font-semibold text-amber-700">
                          reconnecting
                        </span>
                      )}
                      <span className="shrink-0 font-bold tabular-nums">{row.score}</span>
                    </li>
                  ))}
                </ol>
              )}
              {snapshot.leaderboard.length > boardRows.length && (
                <p className="mt-2 text-xs font-semibold text-ink-400">
                  Showing the top {boardRows.length} of {snapshot.leaderboard.length}
                  {showOwnRow ? " plus your row" : ""}.
                </p>
              )}
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            {isHost && snapshot.phase !== "finished" && (
              <>
                <button
                  type="button"
                  onClick={() => void hostAction("advance")}
                  disabled={busy}
                  className="btn-secondary disabled:opacity-50"
                >
                  Next phase
                </button>
                <button
                  type="button"
                  onClick={() => void hostAction("finish")}
                  disabled={busy}
                  className="btn-ghost disabled:opacity-50"
                >
                  End game
                </button>
              </>
            )}
            <button type="button" onClick={() => void leave()} className="btn-ghost ml-auto">
              {snapshot.phase === "finished" ? "Back to the Arena" : "Leave room"}
            </button>
          </div>
          {snapshot.phase !== "finished" && (
            <p className="text-xs text-ink-400">
              Late joiners can still enter with {snapshot.displayCode} — the
              code stays pinned above. Leaving and rejoining by code keeps
              your score.
            </p>
          )}
        </div>
      )}
    </div>
  );
  // Wave 43.2: in-game stage must escape the transformed Arena
  // section ancestor (animate-fade-up retains a transform, which
  // traps fixed descendants) — portal to body, above page chrome.
  return inGame ? (
    <ArenaOverlay label={`${snapshot.displayCode} live battle game`}>
      {roomStage}
    </ArenaOverlay>
  ) : (
    roomStage
  );
}

// ---------------------------------------------------------------------------
// Solo realm (local, pausable timer — no room needed)
// ---------------------------------------------------------------------------

export function ArenaSoloRealm({
  launch,
  displayName,
  onExit,
  onAnswer,
}: {
  launch: ArenaLiveLaunch;
  displayName: string;
  onExit: () => void;
  onAnswer?: (correct: boolean) => void;
}) {
  const [state, setState] = useState<RealmState>(() =>
    createSoloRealmState(launch.realm, launch.questions.length)
  );
  const [index, setIndex] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [shopOpen, setShopOpen] = useState(false);
  const [spent, setSpent] = useState(0);
  const [removed, setRemoved] = useState<string[]>([]);
  const [streakShield, setStreakShield] = useState(false);
  const [secondChance, setSecondChance] = useState(false);
  const [bonusPoints, setBonusPoints] = useState(false);
  const [displayStreak, setDisplayStreak] = useState(0);
  const secondsPerQuestion = pacingForBand("solo", launch.subMode).questionSeconds;
  const [timeLeft, setTimeLeft] = useState(secondsPerQuestion);
  const startedAtRef = useRef(Date.now());
  const pausedTotalRef = useRef(0);
  const pauseStartedRef = useRef<number | null>(null);

  const question = launch.questions[index];
  const finished = index >= launch.questions.length || state.finished;

  useEffect(() => {
    if (picked !== null || paused || finished) return;
    const id = setInterval(
      () => setTimeLeft((t) => Math.max(0, t - 1)),
      1000
    );
    return () => clearInterval(id);
  }, [picked, paused, finished, index]);

  useEffect(() => {
    if (timeLeft === 0 && picked === null && !finished && !paused) {
      pick("__timeout__");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timeLeft]);

  function togglePause() {
    if (paused) {
      if (pauseStartedRef.current !== null) {
        pausedTotalRef.current += Date.now() - pauseStartedRef.current;
        pauseStartedRef.current = null;
      }
      setPaused(false);
    } else {
      pauseStartedRef.current = Date.now();
      setPaused(true);
    }
  }

  function pick(option: string) {
    if (!question || picked !== null || paused) return;
    const correct = option === question.correctAnswer;
    if (!correct && secondChance && option !== "__timeout__") {
      setSecondChance(false);
      setRemoved((r) => [...r, option]);
      setNote("Second chance used — that pick didn't lock. Try again!");
      playArenaSound("wrong", false);
      return;
    }
    setDisplayStreak((s) =>
      correct ? s + 1 : streakShield ? s : 0
    );
    if (!correct && streakShield) {
      setStreakShield(false);
      setNote("Streak shield used — your streak survives that miss.");
    }
    const speedMs = Math.max(
      0,
      Date.now() - startedAtRef.current - pausedTotalRef.current
    );
    setPicked(option);
    onAnswer?.(correct);
    playArenaSound(correct ? "correct" : "wrong", false);
    let next = applyRealmAnswer(state, {
      playerId: "you",
      correct,
      speedMs,
    }).state;
    if (bonusPoints && correct) {
      // Shop "bonus-points" effect: +50% of the points this answer
      // actually earned, exactly as the item label promises.
      const gained = Math.max(
        0,
        (next.score.you ?? 0) - (state.score.you ?? 0)
      );
      const bonus = Math.round(gained * 0.5);
      if (bonus > 0) {
        next = {
          ...next,
          score: { ...next.score, you: (next.score.you ?? 0) + bonus },
        };
        setNote(`Points boost: +${bonus} bonus points on that answer.`);
      }
      setBonusPoints(false);
    }
    if (next.realm === "cyber-factory") {
      next = applyRealmTick(next, { playerId: "you" }).state;
    }
    setState(next);
  }

  function next() {
    setPicked(null);
    setRemoved([]);
    setNote(null);
    setTimeLeft(secondsPerQuestion);
    startedAtRef.current = Date.now();
    pausedTotalRef.current = 0;
    setIndex((i) => i + 1);
  }

  const shopItems = soloShopItems(launch.spec, launch.realm);
  const currencyName = soloShopCurrencyName(launch.spec, launch.realm);
  const balance = Math.max(0, (state.score.you ?? 0) - spent);
  function buy(item: (typeof shopItems)[number]) {
    if (balance < item.cost || picked !== null || finished) return;
    setSpent((s) => s + item.cost);
    if (item.effect === "hint" && question) {
      const wrong = question.options.filter(
        (o) => o !== question.correctAnswer && !removed.includes(o)
      );
      setRemoved((r) => [...r, ...wrong.slice(0, 2)]);
    } else if (item.effect === "extra-time") {
      setTimeLeft((t) => t + 15);
    } else if (item.effect === "streak-shield") {
      setStreakShield(true);
    } else if (item.effect === "second-chance") {
      setSecondChance(true);
    } else if (item.effect === "bonus-points") {
      setBonusPoints(true);
    }
    setNote(`${item.name} bought — ${item.effectLabel}.`);
    setShopOpen(false);
  }
  return (
    <ArenaOverlay
      label={`${launch.title} — ${REALM_BY_ID[launch.realm].name} game`}
      className="space-y-4"
    >
      <div className="sticky top-0 z-20 -mx-1 flex flex-wrap items-center gap-2 rounded-2xl bg-white/95 px-2 py-2 shadow-sm backdrop-blur">
        <h3 className="text-lg font-extrabold tracking-tight">
          {launch.title} — {REALM_BY_ID[launch.realm].name}
        </h3>
        <span className="chip" aria-label={`Streak ${displayStreak}`}>
          🔥 Streak {displayStreak}
        </span>
        <span className="chip">
          {balance} {currencyName}
        </span>
        {!finished && (
          <button
            type="button"
            onClick={() => setShopOpen((o) => !o)}
            className="btn-secondary px-3 py-1.5 text-sm"
            aria-expanded={shopOpen}
          >
            🛒 Shop
          </button>
        )}
        <span className="chip">Solo game — no join code needed</span>
        <span className="chip">
          {launch.subMode === "solo-speed-run" ? "Speed Run" : "AI Boss"} · solo
        </span>
        {!finished && (
          <>
            <span className="chip" aria-live="polite">
              {paused ? "Paused" : `${timeLeft}s left`}
            </span>
            <button
              type="button"
              onClick={togglePause}
              className="btn-secondary px-3 py-1.5 text-sm"
              aria-pressed={paused}
            >
              {paused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
              {paused ? "Resume" : "Pause"}
            </button>
          </>
        )}
        <button type="button" onClick={onExit} className="btn-ghost ml-auto">
          Leave game
        </button>
      </div>

      <ArenaRealmStage
        realm={launch.realm}
        state={state}
        players={[{ id: "you", name: displayName || "You" }]}
        currentPlayerId="you"
        onPowerUp={(event) => {
          const result = applyRealmPowerUp(state, event);
          if (!result.ok && result.reason) setNote(result.reason);
          else setState(result.state);
        }}
        onPurchase={(event) => {
          const result = applyRealmPurchase(state, event);
          if (!result.ok && result.reason) setNote(result.reason);
          else setState(result.state);
        }}
      />
      {note && <p className="text-sm font-semibold text-amber-800">{note}</p>}
      {shopOpen && !finished && (
        <div className="rounded-2xl border border-brand-200 bg-white p-4" aria-label="Power-up shop">
          <h4 className="text-base font-extrabold">
            {REALM_BY_ID[launch.realm].name} shop — {balance} {currencyName} to spend
          </h4>
          <p className="mt-0.5 text-xs text-ink-500">
            Earned from your score as you play; spending never lowers your score.
          </p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {shopItems.map((item) => (
              <button
                key={item.name}
                type="button"
                disabled={balance < item.cost || picked !== null}
                onClick={() => buy(item)}
                className="rounded-2xl border border-ink-100 bg-ink-50 p-3 text-left disabled:opacity-50"
              >
                <span className="block text-sm font-extrabold">{item.name} · {item.cost} {currencyName}</span>
                {/* Wave 43.3: description IS the effect statement
                    (43.2 alignment) — render it once, not twice. */}
                <span className="mt-1 block text-xs font-bold text-brand-700">{item.effectLabel}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {finished ? (
        <div className="rounded-2xl border border-ink-100 bg-white p-5 text-center">
          <Trophy className="mx-auto h-10 w-10 text-amber-500" />
          <p className="mt-2 text-xl font-extrabold">
            {state.realm === "dragons-keep"
              ? state.outcome === "won"
                ? "The dragon is defeated — raid won!"
                : "Out of questions — the dragon survives this time."
              : `Finished with ${state.score.you ?? 0} points`}
          </p>
          <p className="mt-1 text-sm text-ink-500">
            {state.correctCount.you ?? 0} of {launch.questions.length} correct.
          </p>
          <button type="button" onClick={onExit} className="btn-primary mt-4">
            Back to the Arena
          </button>
        </div>
      ) : question ? (
        <div className="relative rounded-2xl border border-ink-100 bg-white p-4 sm:p-5">
          <p className="text-xs font-bold uppercase tracking-wide text-ink-400">
            Question {index + 1} of {launch.questions.length}
          </p>
          <p className="mt-2 text-lg font-bold leading-relaxed text-ink-900">
            <MathText text={question.question} />
          </p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {question.options.map((option) => {
              const isCorrect = option === question.correctAnswer;
              const isPicked = picked === option;
              return (
                <button
                  key={option}
                  type="button"
                  disabled={picked !== null || paused || removed.includes(option)}
                  onClick={() => pick(option)}
                  className={`option-btn ${removed.includes(option) ? "opacity-40 line-through" : ""} ${
                    picked !== null && isCorrect
                      ? "option-correct arena-flash"
                      : picked !== null && isPicked
                        ? "option-wrong"
                        : ""
                  }`}
                >
                  <span>
                    <MathText text={option} />
                  </span>
                  {picked !== null && isCorrect && (
                    <Check className="h-5 w-5 shrink-0 text-green-600" />
                  )}
                </button>
              );
            })}
          </div>
          {paused && (
            <p className="absolute inset-0 flex items-center justify-center rounded-2xl bg-white/80 text-xl font-black text-ink-900">
              Paused — timer stopped
            </p>
          )}
          {picked !== null && (
            <div className="feedback-neutral mt-4">
              {picked === "__timeout__" && (
                <p className="font-semibold text-amber-700">
                  Time ran out — the correct answer is:{" "}
                  <MathText text={question.correctAnswer} />
                </p>
              )}
              <p>
                <strong>Explanation:</strong>{" "}
                <MathText text={question.explanation} />
              </p>
              <button type="button" onClick={next} className="btn-primary mt-3">
                {index + 1 >= launch.questions.length ? "See results" : "Next question"}
              </button>
            </div>
          )}
        </div>
      ) : null}
    </ArenaOverlay>
  );
}

// ---------------------------------------------------------------------------
// Solo Royale vs AI (Job J endless stream for my questions)
// ---------------------------------------------------------------------------

export function ArenaRoyaleSolo({
  topic,
  sourceText,
  displayName,
  ageTier,
  onExit,
}: {
  topic: string;
  sourceText?: string;
  displayName: string;
  ageTier?: string;
  onExit: () => void;
}) {
  const meId = "you";
  const [state, setState] = useState<RoyaleState | null>(null);
  const [queue, setQueue] = useState<EndlessQuestion[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [smartboard, setSmartboard] = useState(false);
  const [answeredCount, setAnsweredCount] = useState(0);
  const seenRef = useRef<SeenQuestions>(emptySeen());
  const batchRef = useRef(0);
  const fetchingRef = useRef(false);
  const runRef = useRef(createRun("survival"));

  const fetchBatch = useCallback(async () => {
    if (fetchingRef.current) return;
    fetchingRef.current = true;
    setLoading(true);
    try {
      const request = buildBatchRequest({
        state: runRef.current,
        topic,
        sourceText: sourceText ?? "",
        sourceKind: sourceText ? "guide" : "topic",
        seen: seenRef.current,
        ageTier,
        batchIndex: batchRef.current,
      });
      const res = await authedFetch("/api/infinite-practice", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request),
      });
      const data = (await res.json().catch(() => ({}))) as {
        questions?: EndlessQuestion[];
        error?: string;
      };
      if (!res.ok || !Array.isArray(data.questions)) {
        throw new Error(
          data.error ?? "Couldn't generate Royale questions right now — tap Retry."
        );
      }
      const accepted = acceptBatch(data.questions, seenRef.current);
      seenRef.current = accepted.seen;
      if (accepted.accepted.length === 0) {
        throw new Error("The new questions came back as repeats — tap Retry for a fresh batch.");
      }
      batchRef.current += 1;
      setQueue((prev) => [...prev, ...accepted.accepted]);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Question stream failed — tap Retry.");
    } finally {
      fetchingRef.current = false;
      setLoading(false);
    }
  }, [topic, sourceText, ageTier]);

  useEffect(() => {
    if (queue.length <= 2 && state?.phase === "live") void fetchBatch();
  }, [queue.length, state?.phase, fetchBatch]);

  function start() {
    let royale = createRoyale({
      hostId: meId,
      hostName: displayName || "You",
      nowMs: Date.now(),
    });
    for (const ai of SOLO_ROYALE_AI) {
      royale = joinRoyale(royale, { id: ai.id, name: ai.name, nowMs: Date.now() }).state;
    }
    royale = startRoyale(royale, { byId: meId, nowMs: Date.now() }).state;
    setState(royale);
    void fetchBatch();
  }

  function answer(questionId: string, option: string) {
    const question = queue[0];
    if (!state || !question) return;
    const correct = option === question.correctAnswer;
    const qNumber = answeredCount + 1;
    let next = answerRoyale(state, {
      playerId: meId,
      questionId,
      correct,
      nowMs: Date.now(),
    }).state;
    // AI opponents answer the same round at their seeded pace.
    for (const ai of SOLO_ROYALE_AI) {
      next = answerRoyale(next, {
        playerId: ai.id,
        questionId: `${questionId}-${ai.id}`,
        correct: soloRoyaleAiCorrect(ai.id, ai.skill, qNumber),
        nowMs: Date.now(),
      }).state;
    }
    runRef.current = {
      ...runRef.current,
      answered: runRef.current.answered + 1,
      correct: runRef.current.correct + (correct ? 1 : 0),
    };
    setAnsweredCount(qNumber);
    setQueue((prev) => prev.slice(1));
    setState(next);
    playArenaSound(correct ? "correct" : "wrong", false);
  }

  // Wave 43.1: after elimination the AI battle keeps going without
  // you — rounds advance on a timer so you can spectate + cheer
  // until a Final Champion is crowned.
  const meSpectating =
    state?.phase === "live" && royalePlayer(state, meId)?.role === "spectator";
  useEffect(() => {
    if (!meSpectating) return;
    const id = setInterval(() => {
      setState((prev) => {
        if (!prev || prev.phase !== "live") return prev;
        let next = prev;
        const round = next.seq + 1;
        for (const ai of SOLO_ROYALE_AI) {
          next = answerRoyale(next, {
            playerId: ai.id,
            questionId: `spectate-${round}-${ai.id}`,
            correct: soloRoyaleAiCorrect(ai.id, ai.skill, round),
            nowMs: Date.now(),
          }).state;
        }
        return next;
      });
    }, 3500);
    return () => clearInterval(id);
  }, [meSpectating]);

  const current = queue[0];
  return (
    <div className="mt-4 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-lg font-extrabold tracking-tight">
          Endless Royale — solo vs AI
        </h3>
        <span className="chip">AI opponents, labeled — not real players</span>
        <label className="ml-auto inline-flex items-center gap-2 text-xs font-bold text-ink-500">
          Smartboard view
          <input
            type="checkbox"
            checked={smartboard}
            onChange={(e) => setSmartboard(e.target.checked)}
            className="h-4 w-4 accent-brand-600"
          />
        </label>
        <button type="button" onClick={onExit} className="btn-ghost">
          Leave Royale
        </button>
      </div>
      {!state ? (
        <div className="rounded-2xl border border-ink-100 bg-white p-5">
          <p className="text-sm leading-relaxed text-ink-600">
            3 Hearts each against three AI opponents. Questions stream
            endlessly from {topic ? `"${topic}"` : "your material"} and
            get harder every 10 correct. Wrong answers cost a Heart;
            last one standing is the Final Champion. For real players,
            create a Royale room and share the battle code instead.
          </p>
          <button type="button" onClick={start} className="btn-primary mt-3">
            <Swords className="h-4 w-4" /> Start solo Royale
          </button>
        </div>
      ) : (
        <>
          {error && (
            <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm font-medium text-rose-800">
              {error}{" "}
              <button type="button" onClick={() => void fetchBatch()} className="font-bold underline">
                Retry
              </button>
            </p>
          )}
          {loading && !current && state.phase === "live" && (
            <p className="flex items-center gap-2 text-sm font-semibold text-ink-500">
              <Loader2 className="h-4 w-4 animate-spin" /> Generating the next questions…
            </p>
          )}
          <ArenaRoyale
            state={state}
            meId={meId}
            smartboard={smartboard}
            currentQuestion={
              current && canRoyaleAnswer(state, meId)
                ? {
                    id: `solo-q${answeredCount + 1}`,
                    question: current.question,
                    options: current.options,
                  }
                : null
            }
            onAnswer={answer}
            onCheer={(cheer: RoyaleCheer) => {
              const result = cheerRoyale(state, {
                playerId: meId,
                cheer,
                nowMs: Date.now(),
              });
              if (result.accepted) setState(result.state);
            }}
            onEnd={() =>
              setState(endRoyale(state, { byId: meId, nowMs: Date.now() }).state)
            }
            onPacingChange={(seconds) =>
              setState(
                setRoyalePacing(state, {
                  byId: meId,
                  secondsPerQuestion: seconds,
                }).state
              )
            }
          />
        </>
      )}
    </div>
  );
}
