"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  ArrowLeft,
  BookOpen,
  Brain,
  Check,
  CheckCircle2,
  EyeOff,
  FileUp,
  Flame,
  Globe,
  Heart,
  Layers,
  LayoutTemplate,
  Loader2,
  MessageSquareHeart,
  Play,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Swords,
  Timer,
  Trophy,
  Users,
  Maximize,
  Minimize,
  X,
  Volume2,
  VolumeX,
  XCircle,
  Zap,
} from "lucide-react";
import TutorPanel from "./TutorPanel";
import BlitzMode from "./BlitzMode";
import ArenaConceptPicker from "./ArenaConceptPicker";
import MathText from "./MathText";
import ShareWatermark from "./ShareWatermark";
import {
  ArenaCreationFlow,
  ArenaJoinCard,
  ArenaLiveRoom,
  ArenaRoyaleSolo,
  ArenaSoloRealm,
  type ArenaCreationChoice,
  type ArenaLiveLaunch,
} from "./ArenaLiveRoom";
import {
  buildRealmSpec,
  creationRoute,
  generationPlayerCount,
  oldModeForBand,
  parseBattleCodeInput,
  realmForConceptSpec,
} from "@/lib/arenaIntegration";
import {
  arenaRoomToRestore,
  loadActiveArenaRoom,
} from "@/lib/arenaRoomRestore";
import ArenaOverlay from "./ArenaOverlay";
import ArenaOrganizer, { type ArenaTab, type ArenaModePick } from "./ArenaOrganizer";
import { arenaFullscreenActive, arenaGameType, type ArenaGameTypeId } from "@/lib/arenaGameTypes";
import { arenaTypePipeline, threeArenaOptions } from "@/lib/arenaTypePipelines";
import { applyCorrect, applyWrong, buyShopItem, coinsForCorrect, freshEconomy, shopItemCost, SHOP_ITEMS, type ArenaEconomyState, type ArenaShopItemId } from "@/lib/arenaEconomy";
import { bankCoins } from "@/lib/coinWallet";
import ArenaRealm from "./ArenaRealm";
import { InfinitePracticeQuickStart } from "./InfinitePractice";
/** The 3D world (Wave 17, Job 4) loads LAZILY — dynamic import,
 *  no SSR — so the three.js bundle never joins the Arena's (or
 *  the app's) initial load. It mounts only when the Realm opens
 *  on a WebGL-capable browser; otherwise the 2D realm below shows
 *  instead, labelled as the fallback. */
const ArenaWorld3D = dynamic(() => import("./ArenaWorld3D"), {
  ssr: false,
  loading: () => (
    <div className="mt-4 rounded-2xl border border-ink-100 bg-white p-6 text-center text-sm font-medium text-ink-400">
      <Loader2 className="mx-auto h-5 w-5 animate-spin text-brand-600" />
      <p className="mt-2">Building your 3D world…</p>
    </div>
  ),
});
import FeedbackModal from "./FeedbackModal";
import ShareResultCard from "./ShareResultCard";
import { fireInviteMilestone } from "@/lib/invitePopup";
import { TournamentBracket, WeekendCup } from "./ArenaExtras";
import { findSchoolByEmail } from "@/lib/schoolSupabase";
import { playArenaSound } from "@/lib/arenaSound";
import { isPassAndPlay, livesApply, passPrompt } from "@/lib/passAndPlay";
import { resolveBlitzPlayMode } from "@/lib/blitz";
import type { ArenaSetup } from "@/lib/navGroups";
import { authedFetch } from "@/lib/authedFetch";
import type { AgeTierId } from "@/lib/ageTier";
import {
  ageTierForEducationLevel,
  bountyStealXp,
  buildConceptsRequest,
  buildFullGameRequest,
  buildSpotTheLieRequest,
  buildTemplatesRequest,
  canGenerateGame,
  clampArenaSeconds,
  correctAnswerAward,
  dedupeArenaCards,
  deriveCardsFromQuestions,
  lieRoundSourceText,
  matchingPairsFromCards,
  matchingProgressLabel,
  MAX_ARENA_QUESTIONS,
  shouldRetryShortGame,
  shouldStartArenaTimer,
  SPOT_THE_LIE_BASE_POINTS,
  validateArenaQuestionCount,
  validateSpotTheLieRound,
} from "@/lib/arenaGenerate";
import {
  avoidNamesForRegenerate,
  conceptWaitMessage,
  conceptsAfterRefresh,
  powerUpTileKind,
  lockConceptSelection,
  validateConcepts,
  type ArenaConcept,
} from "@/lib/arenaConcepts";
import {
  assertArenaLaunch,
  type BattleArenaGameSpec,
} from "@/lib/arenaGameSpec";
import { dedupeQuestions, sameAnswer } from "@/lib/arenaQuestions";
import {
  readPendingArenaExport,
  lengthForStudyHours,
  type ArenaExportSource,
} from "@/lib/arenaExport";
import {
  extractArenaFileText,
  type ArenaUploadedFile,
} from "@/lib/arenaUpload";
import {
  batchErrorMessage,
  processFilesInBatch,
  type BatchProgress,
} from "@/lib/imageUploadBatch";
import UploadProgressBar from "@/components/UploadProgressBar";
import {
  ExtractionProgressBar,
  StagedImagesSummary,
} from "@/components/ImageBatchStatus";
import {
  extractImagesInChunks,
  type ExtractionProgress,
} from "@/lib/extractImagesClient";
import {
  includedImagesCopy,
  needsChunkedExtraction,
} from "@/lib/imageBatch100";
import { safeDisplayName } from "@/lib/nameFilter";
import {
  processHomeworkFile,
  resizeImageToThumbnailDataUrl,
} from "@/lib/homeworkUploads";
import { STUDY_HOURS_OPTIONS, studyHoursLabel } from "@/lib/studyTime";
import {
  fetchArenaBoard,
  fetchArenaTitles,
  fetchBestGhostForUser,
  fetchGhostCandidates,
  fetchMyBest,
  fetchOverallBoard,
  fetchRank,
  getLocalBestForArena,
  getLocalBests,
  recordArenaScore,
  recordLocalResult,
  type LeaderboardEntry,
  type LocalArenaResult,
} from "@/lib/arenaScores";
import {
  detectWebGLSupport,
  resolveArenaWorldMode,
} from "@/lib/arenaWorldThemes";
import {
  applyBossCorrectAnswer,
  applyBossHit,
  applyWager,
  buildJoinUrl,
  buildRelayRoster,
  capWager,
  createBossBattle,
  ghostScoreAfterQuestions,
  isAheadOfGhost,
  isBossDefeated,
  isPlayerDefeated,
  isTie,
  isValidJoinCode,
  makeJoinCode,
  nextRelayTurnIndex,
  normaliseJoinCode,
  pickTiebreakerQuestions,
  relayHandoffMessage,
  relayPlayerResults,
  relayTeamScore,
  resolveSuddenDeathRound,
  tiedPlayerIndices,
  type BossBattleState,
  type BossDifficulty,
  type GhostRecording,
} from "@/lib/multiplayer";
import {
  ensureSessionForSave,
  getMyProfile,
  getProfilesByIds,
  getSupabase,
  listMyGuidesDetailed,
  saveGuideToAccount,
  setGuidePublic,
  type AppUser,
  type StudyGuideRow,
} from "@/lib/supabase";
import {
  SAVED_GAMES_LOAD_TIMEOUT_MS,
  loadSavedGamesWithRetry,
  selectSavedArenaGames,
  withLoadTimeout,
} from "@/lib/arenaSavedGames";
import Avatar from "./Avatar";
import AutoCover from "@/components/AutoCover";
import { resolveItemImage } from "@/lib/autoImage";
import { generateItemCover } from "@/lib/itemCover";
import { dispatchUpgradeModal } from "@/lib/scholarUpgrade";
import type { RealtimeChannel } from "@supabase/supabase-js";

export type GameQuestion = {
  question: string;
  options: string[];
  correctAnswer: string;
  explanation: string;
  points: number;
};

export type GameCard = { front: string; back: string };

export type GameData = {
  title: string;
  gameType?: string;
  gameDescription?: string;
  timedSecondsPerQuestion?: number;
  cards?: GameCard[];
  questions: GameQuestion[];
  /**
   * Export marker — NOT a playable game. "Turn into Battle Arena" sends
   * a guide through the existing `initialGame` channel as a GameData
   * with this field set: the guide's real content + the options it was
   * made with. BattleArena sees it, skips loading it as a game, and
   * builds the game templates from the guide instead. Never saved.
   */
  exportSource?: ArenaExportSource;
  /** Wave 43 Job S: the locked game spec for a picked concept
   *  (ideaId/theme/mechanic/flavour/questions). Absent on classic
   *  and pre-Wave-43 saved games. */
  gameSpec?: BattleArenaGameSpec;
  selectedIdeaId?: string;
};

/** Step 1 of the two-step Arena flow: a fast, INCOMPLETE game idea — just a
 *  title, a game type, a one-line description, and 1–2 sample questions as a
 *  taste. The user picks one and the AI finishes the full game from it. */
export type GameTemplate = {
  title: string;
  gameType: string;
  description: string;
  sampleQuestions: {
    question: string;
    options: string[];
    correctAnswer: string;
  }[];
};

type Mode = "1 Player" | "2 Player Local" | "Multiplayer";
/** "realm" is the new front door (Wave 9, item 4): the game plays on
 *  the animated board world. The old modes stay reachable from the
 *  toggle row below and the setup screen's direct buttons. */
type PlayMode =
  | "realm"
  | "trivia"
  | "flashcards"
  | "matching"
  | "blitz"
  | "spot-the-lie";

/** Display labels for the play-mode toggle row — "spot-the-lie"
 *  would render as "Spot-the-lie" under CSS capitalize, so the
 *  labels are explicit instead of the raw mode ids. */
const PLAY_MODE_LABELS: Record<PlayMode, string> = {
  realm: "Realm",
  trivia: "Trivia",
  blitz: "Blitz",
  flashcards: "Flashcards",
  matching: "Matching",
  "spot-the-lie": "Spot the Lie",
};

/** Sudden-death overtime state: the tied players take turns answering
 *  the same re-asked tiebreaker question; the first player to lead
 *  after a full round wins. `roundScores` accumulates overtime points
 *  per player (added to `baseScores` when the game finally finishes). */
type OvertimeState = {
  questions: GameQuestion[];
  qIndex: number;
  /** Position within tiedPlayers — whose turn it is to answer. */
  turnIdx: number;
  tiedPlayers: number[];
  baseScores: number[];
  roundScores: number[];
  selected: string | null;
};

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Game length: Quick 10 / Standard 20 (default) / Marathon 30. */
/** Wave 15, Job 2 — the question count is the student's EXACT
 *  choice, any whole number 1–100 (no 20-question floor — that is
 *  a GUIDE floor — and no cap at 5 or 30). Presets cover the
 *  common counts; a custom number covers the rest. */
type GameLength = number;
const GAME_LENGTHS: { value: GameLength; label: string; hint: string }[] = [
  { value: 10, label: "Quick", hint: "10 questions" },
  { value: 15, label: "Short", hint: "15 questions" },
  { value: 20, label: "Standard", hint: "20 questions" },
  { value: 30, label: "Marathon", hint: "30 questions" },
  { value: 50, label: "Epic", hint: "50 questions" },
  { value: 100, label: "Mega", hint: "100 questions" },
];

type PlayerStats = {
  correct: number;
  answered: number;
  bestStreak: number;
  bonus: number;
};
const emptyStats = (n: number): PlayerStats[] =>
  Array.from({ length: n }, () => ({
    correct: 0,
    answered: 0,
    bestStreak: 0,
    bonus: 0,
  }));

/** Rank title for the results screen, from accuracy + best streak. */
function rankFor(accuracy: number, bestStreak: number): string {
  if (accuracy >= 0.9 && bestStreak >= 5) return "Arena Legend";
  if (accuracy >= 0.75) return "Arena Champion";
  if (accuracy >= 0.5) return "Rising Challenger";
  return "Brave Rookie";
}

const CONFETTI_COLORS = [
  "rgb(var(--brand-500))",
  "rgb(var(--accent-500))",
  "var(--success)",
  "#f43f5e",
  "rgb(var(--brand-400))",
  "rgb(var(--accent-400))",
];

/** A game loaded from anywhere (fresh build, Your Study Guides,
 *  Browse) is cleaned before play: duplicate questions are dropped
 *  (keep the first) and any question whose stored correct answer does
 *  not match its options is repaired from its own explanation — or
 *  dropped if it cannot be trusted. A duplicate can never be shown
 *  twice in one game, even if the stored data contains one. And a
 *  game with no cards gets them derived from its questions (front =
 *  question, back = correct answer), so matching and flashcards can
 *  always play from the generated set — a matching-type game that
 *  came back card-less used to hide those modes entirely.
 *  Wave 25 Job B — two more clean-ups on load: the per-question
 *  seconds are clamped to the 15–60s floor/cap (a game stored
 *  before the Wave 23 clamp — cached, saved, or browsed — can
 *  otherwise arrive with a 5s timer that times Q1 out on launch),
 *  and model-provided cards are deduped by front AND back (two
 *  questions sharing one correct answer shipped two identical
 *  answer cards into Matching). */
function cleanGame(g: GameData): GameData {
  const questions = dedupeQuestions(g.questions);
  const cards =
    g.cards && g.cards.length > 0
      ? dedupeArenaCards(g.cards)
      : deriveCardsFromQuestions(questions);
  return {
    ...g,
    questions,
    cards,
    timedSecondsPerQuestion: clampArenaSeconds(g.timedSecondsPerQuestion),
  };
}

export default function BattleArena({
  guideTopic,
  guideContent,
  topicType,
  user,
  ageTier,
  initialGame,
  initialGameKey,
  /** Nav deep-link setup (Wave 5): pre-configures the Arena from a
   *  nav entry (e.g. Boss Battle, 60-Second Blitz). Applied by the
   *  effect below when initialSetupKey changes — only while no game
   *  is on screen. */
  initialSetup,
  /** Change this to re-apply initialSetup. */
  initialSetupKey,
  /** Called for every answered trivia question (drives XP + streak). */
  onAnswer,
  /** Called with the game's missed questions when the player asks to
   *  review them — the parent sends them into the Review queue. */
  onReviewMisses,
  /** Called once when a trivia game finishes, with total correct/answered. */
  onGameFinished,
  /** Open a saved arena game from the "Your saved games" list on the
   *  setup screen (Wave 26 Job B) — the parent loads it as the
   *  Arena's initialGame. Absent in contexts with no saved-game
   *  handoff (e.g. AssignmentBuilder), where the list stays hidden. */
  onOpenSavedGame,
}: {
  guideTopic?: string;
  guideContent?: string;
  topicType?: string;
  /** Signed-in user: generated games are auto-saved to their account. */
  user?: AppUser | null;
  /** Player's age/grade tier — threaded into every /api/generate-game
   *  call. Optional: when absent, the profile tier below is resolved
   *  from the signed-in user instead. (A picked education level
   *  still wins server-side — it is the game's declared audience —
   *  so the tier only fills the gap when no level was picked.) */
  ageTier?: AgeTierId;
  /** A saved or published game to load (from Your Study Guides / Browse). */
  initialGame?: GameData | null;
  /** Change this to re-load initialGame. */
  initialGameKey?: number;
  /** Nav deep-link setup (Wave 5) — see ArenaSetup above. */
  initialSetup?: ArenaSetup;
  /** Change this to re-apply initialSetup. */
  initialSetupKey?: number;
  onAnswer?: (correct: boolean) => void;
  onReviewMisses?: (
    misses: Array<{
      question: string;
      picked: string;
      correctAnswer: string;
      explanation: string;
    }>
  ) => void;
  onGameFinished?: (correct: number, answered: number) => void;
  /** Open a saved arena game from the setup screen's list. */
  onOpenSavedGame?: (game: GameData, topic: string) => void;
} = {}) {
  const [topic, setTopic] = useState("");
  const [mode, setMode] = useState<Mode>("1 Player");
  const [arenaTab, setArenaTab] = useState<ArenaTab>("generate");
  const [economy, setEconomy] = useState<ArenaEconomyState>(freshEconomy);
  const [lastCoins, setLastCoins] = useState<number | null>(null);
  const [shopNote, setShopNote] = useState<string | null>(null);
  // Wave 83: leftover Arena Coins bank into the account coin wallet
  // (egg/pet store) once per finished game.
  const [bankedNote, setBankedNote] = useState<string | null>(null);
  const coinGameKeyRef = useRef<string>("");
  const coinBankedRef = useRef(false);
  /** A 3-player game keeps Multiplayer mode but plays with 3 local
   *  players (Multiplayer defaults to 4). Set only by the
   *  player-count prompt; cleared when the mode buttons are used. */
  const [playerCountOverride, setPlayerCountOverride] = useState<
    number | null
  >(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [game, setGame] = useState<GameData | null>(null);
  const [gameSavedNote, setGameSavedNote] = useState<string | null>(null);
  /** Feedback offer (Wave 9, item 4e): the results screen offers the
   *  pinned FeedbackModal when a game finishes. */
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  // Two-step flow state: fast template previews, then the finished game.
  const [templates, setTemplates] = useState<GameTemplate[] | null>(null);
  const [templatesLoading, setTemplatesLoading] = useState(false);
  const [templatesError, setTemplatesError] = useState<string | null>(null);
  const [templatesSource, setTemplatesSource] = useState("");
  const [chosenTemplate, setChosenTemplate] = useState<GameTemplate | null>(null);
  // Wave 9, item 4 — the new front door: game CONCEPTS first, then
  // the full realm for the picked concept.
  const [concepts, setConcepts] = useState<ArenaConcept[] | null>(null);
  const [conceptsLoading, setConceptsLoading] = useState(false);
  const [conceptsElapsedSec, setConceptsElapsedSec] = useState(0);
  const [conceptsError, setConceptsError] = useState<string | null>(null);
  const [conceptsSource, setConceptsSource] = useState("");
  const [chosenConcept, setChosenConcept] = useState<ArenaConcept | null>(
    null
  );
  /** Wave 43 Job S: the validated spec that passed the launch
   *  gate for the picked idea (null on classic games). D3 hook:
   *  mechanic state/HUD derive from this, never from free text. */
  const [gameSpec, setGameSpec] = useState<BattleArenaGameSpec | null>(null);
  /** Set when a concept pick lands the game — the game opens in the
   *  Realm instead of trivia. A ref, not state, like the Blitz/Lie
   *  launch flags below. */
  const realmAfterGenerateRef = useRef(false);
  // Wave 86: the ONE game-type dropdown. Every type lives here;
  // picking one applies its player mode / flags, then Generate
  // dreams up ideas OF that type, and the picked idea builds the
  // full game, which always opens full screen.
  const [gameType, setGameType] = useState<ArenaGameTypeId>("brainstorm");
  // Wave 97 (Aarav Dec 27): home (Join first, Generate type cards
  // below) -> options (SEPARATE screen, not scroll) -> three ideas
  // -> full-screen game. Back walks one step up.
  const [arenaScreen, setArenaScreen] = useState<"home" | "options" | "join">("home");
  const [typeOptions, setTypeOptions] = useState<Record<string, string>>({});
  const playModeAfterGenerateRef = useRef<PlayMode | null>(null);
  const arenaRootRef = useRef<HTMLDivElement | null>(null);
  const [nativeFullscreen, setNativeFullscreen] = useState(false);
  /** WebGL probe for the 3D world (Wave 17, Job 4): null until the
   *  client-side probe has run (first mount), then true when this
   *  browser can really open a WebGL context, false when it cannot
   *  — in which case the Realm shows the 2D realm and labels it as
   *  the 2D fallback instead of pretending it is 3D. */
  const [webglAvailable, setWebglAvailable] = useState<boolean | null>(null);
  useEffect(() => {
    setWebglAvailable(detectWebGLSupport());
  }, []);
  // Wave 26 Job D — honest wait clock for concept generation: the
  // concepts call is one non-streaming request, so the loader
  // cannot know which model is being tried — but it can show the
  // real elapsed time and say so after 15s (see
  // conceptWaitMessage), instead of the old "just a few seconds"
  // while the chain rotates for minutes under a provider cooldown.
  useEffect(() => {
    if (!conceptsLoading) return;
    const iv = window.setInterval(
      () => setConceptsElapsedSec((s) => s + 1),
      1000
    );
    return () => window.clearInterval(iv);
  }, [conceptsLoading]);
  const arenaWorldMode = resolveArenaWorldMode(webglAvailable);
  /** Wave 23 Job C — the 3D world is ready (its scene built and
   *  its first frame rendered). The per-question timer does not
   *  start in the Realm until this is true: the world is a
   *  lazily-loaded chunk, so the timer used to tick while Q1 was
   *  still behind the "Building your 3D world…" fallback and the
   *  first question timed out before it could be answered.
   *  ArenaWorld3D fires onReady once per scene build; a new game
   *  resets this to false until its world is ready. Trivia and
   *  the 2D realm render their panels synchronously, so they never
   *  wait on this. */
  const [worldReady, setWorldReady] = useState(false);
  /** Wave 25 Job B — the trivia twin of worldReady: the Q1 panel
   *  is actually displayed. The per-question timer does not start
   *  in trivia mode until this is true — the panel mounts only
   *  once the build spinner is gone and the question is on screen,
   *  so the timer can no longer tick while Q1 is still behind the
   *  spinner or before its first paint (the Dec 9 re-test's "Quiz
   *  showdown" Q1 timeout on launch: the old gate was `loading`
   *  alone, and a game that landed with a short timer — or a slow
   *  first paint — arrived at "0s left"). The panel remounts per
   *  question (key={current}), so the ref fires null-then-node on
   *  every advance and the timer restarts only after the new
   *  question is displayed. A stable useCallback identity, so React
   *  calls it only on mount/unmount — an inline ref would detach
   *  and re-attach on every render. */
  const [triviaPanelReady, setTriviaPanelReady] = useState(false);
  /** The trivia panel's node, for the Q1 scroll-into-view in the
   *  timer effect (Wave 26 Job B) — the node the ref callback saw
   *  last. */
  const triviaPanelNodeRef = useRef<HTMLDivElement | null>(null);
  const triviaPanelRef = useCallback((node: HTMLDivElement | null) => {
    triviaPanelNodeRef.current = node;
    setTriviaPanelReady(node !== null);
  }, []);
  /** Wave 26 Job B — the realm twin of triviaPanelReady: the
   *  Realm's question panel (ArenaQuestionPanel, inside
   *  ArenaWorld3D or ArenaRealm) is actually mounted. The
   *  per-question timer does not start in realm mode until this
   *  is true — the Wave 25 gate only waited for the panel in
   *  trivia mode and only for worldReady in 3D: in the 2D
   *  fallback — and while WebGL support was still being probed
   *  ("loading" mode, when the Realm shows "Checking for 3D
   *  support…" and no question is on screen at all) — the timer
   *  started with no panel check, so a freshly built concept game
   *  ("Quiz showdown" opens in the Realm) could arrive at Q1
   *  already timed out. The panel wrapper fires this ref on
   *  mount/unmount, so it is false while the world is still
   *  resolving and true once the question is displayed. A stable
   *  useCallback identity, like triviaPanelRef. */
  const [realmPanelReady, setRealmPanelReady] = useState(false);
  /** The Realm panel's node, for the Q1 scroll-into-view. */
  const realmPanelNodeRef = useRef<HTMLDivElement | null>(null);
  const handleRealmPanelReady = useCallback(
    (node: HTMLDivElement | null) => {
      realmPanelNodeRef.current = node;
      setRealmPanelReady(node !== null);
    },
    []
  );
  /** Wave 26 Job B — Q1 scroll guard: the play-through id the Q1
   *  panel was last scrolled into view for, so the timer effect
   *  brings Q1 on screen once per play-through and never again. */
  const q1ScrolledPlayIdRef = useRef(-1);
  /** Player-count prompt (Wave 9, item 4d): a guide → Arena
   *  conversion asks how many people are playing BEFORE building.
   *  The pending build waits in this ref until the count is picked. */
  const [creationFlowOpen, setCreationFlowOpen] = useState(false);
  const pendingGuideBuildRef = useRef<{
    kind: "full" | "concepts";
    source: string;
    opts?: ArenaOptions;
  } | null>(null);
  /** Wave 43 D3: the creation-flow choice (band/sub-mode/count/
   *  realm-or-brainstorm) waiting for its generated game to land.
   *  Consumed in runFullGame, which opens the live room (or solo
   *  realm) instead of the classic play screen. */
  const liveChoiceRef = useRef<{
    choice: ArenaCreationChoice;
    kind: "realm" | "royale";
  } | null>(null);
  const [liveLaunch, setLiveLaunch] = useState<ArenaLiveLaunch | null>(null);
  const [liveJoin, setLiveJoin] = useState<{
    code: string;
    nickname: string;
  } | null>(null);
  const [royaleSoloOpen, setRoyaleSoloOpen] = useState(false);
  const [royaleTopic, setRoyaleTopic] = useState("");
  /** Wave 43 S/F: the 3D stage pause button actually pauses the
   *  per-question timer (read inside the timer interval). */
  const arenaPausedRef = useRef(false);
  const [realmPaused, setRealmPaused] = useState(false);
  /** Honest shortfall for the game on screen: how many questions
   *  short of the requested length the generator managed (0/null =
   *  the full game). Shown as a plain notice — a 17-question game
   *  is never passed off as the Marathon 30 asked for. */
  const [gameShortfall, setGameShortfall] = useState<number | null>(null);
  // The attached photo could not be read, but the game was still
  // built from the typed topic — shown next to the shortfall so the
  // student knows the photo was dropped, not silently ignored.
  const [gameImageWarning, setGameImageWarning] = useState<string | null>(
    null
  );
  const [playMode, setPlayMode] = useState<PlayMode>("trivia");
  /** 60-Second Blitz launch from the setup screen (Dec 5 fix — the
   *  setup screen only offered Quick / Standard / Marathon, and
   *  Blitz only existed as a play-mode toggle after a game was
   *  built). Set when the student taps "60-Second Blitz" and read
   *  once when the generated game lands, so the game opens
   *  straight in the Blitz round. A ref, not state — it has to
   *  survive the template-pick step without re-rendering. */
  const blitzAfterGenerateRef = useRef(false);
  /** Set only when Blitz was armed by a nav deep-link (initialSetup)
   *  — drives the one-line "Blitz armed" note in the setup area.
   *  Never set by the normal "60-Second Blitz" button path. */
  const [blitzArmedViaDeepLink, setBlitzArmedViaDeepLink] = useState(false);
  /** Spot the Lie setup launch (Wave 2): mirrors the Blitz launch
   *  above — set when the student taps "Spot the Lie" on the setup
   *  screen, read once when the generated game lands, so the game
   *  opens straight in the lie round with the first set generated. */
  const lieAfterGenerateRef = useRef(false);
  /** Spot the Lie round state (Wave 2): five statements from the
   *  guide's real content via /api/guide-extra kind "spot-the-lie"
   *  (the same kind GuideExtras uses) — four true, one lie. The
   *  player taps the lie; a correct pick scores exactly like a
   *  correct trivia answer (same points path, same XP). */
  const [lieStatements, setLieStatements] = useState<Array<{
    text: string;
    isLie: boolean;
    why: string;
  }> | null>(null);
  const [lieGuess, setLieGuess] = useState<number | null>(null);
  const [lieLoading, setLieLoading] = useState(false);
  const [lieError, setLieError] = useState<string | null>(null);
  const [current, setCurrent] = useState(0);
  const [scores, setScores] = useState<number[]>([0]);
  const [turn, setTurn] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [finished, setFinished] = useState(false);
  const [tutorOpen, setTutorOpen] = useState(false);
  const [tutorContext, setTutorContext] = useState<string | undefined>(undefined);
  const [timeLeft, setTimeLeft] = useState<number | null>(null);
  const [timedOut, setTimedOut] = useState(false);

  // Bigger, more immersive games: length choice, sound, lives, streaks.
  const [gameLength, setGameLength] = useState<GameLength>(20);
  // Wave 15, Job 2 — the custom question count (any whole number
  // 1–100). The text stays as typed so an out-of-range value can
  // be corrected; countError names the limit instead of silently
  // clamping the number the student asked for.
  const [customCount, setCustomCount] = useState("");
  const [countError, setCountError] = useState<string | null>(null);
  function applyCustomCount(raw: string) {
    setCustomCount(raw);
    if (raw.trim() === "") {
      setCountError(null);
      return;
    }
    const validated = validateArenaQuestionCount(Number(raw));
    if ("error" in validated) {
      setCountError(validated.error);
      return;
    }
    setCountError(null);
    setGameLength(validated.count);
  }

  // Arena generation options — the SAME options as the study-guide form
  // (education level, test timing, study time, file upload, and the two
  // toggles). All optional, nothing pre-selected; every choice is passed
  // to /api/generate-game and genuinely changes the game. The toggles
  // are the guide form's toggles translated to the Arena: "Include
  // Practice Quiz" = trivia questions, "Extract Key Concepts" =
  // flashcard/matching cards.
  const [arenaEducation, setArenaEducation] = useState("");
  const [arenaTestTiming, setArenaTestTiming] = useState("");
  const [arenaStudyHours, setArenaStudyHours] = useState("");
  /** The signed-in player's profile tier (Wave 10): the fallback
   *  for every /api/generate-game call when the owner threaded no
   *  ageTier prop — same profile.age_tier the app's effective tier
   *  reads first. Loaded once per user; null while unknown. */
  const [profileAgeTier, setProfileAgeTier] = useState<AgeTierId | null>(null);
  useEffect(() => {
    if (!user?.id) {
      setProfileAgeTier(null);
      return;
    }
    let cancelled = false;
    void getMyProfile(user.id)
      .then((profile) => {
        if (!cancelled) setProfileAgeTier(profile?.age_tier ?? null);
      })
      .catch(() => {
        if (!cancelled) setProfileAgeTier(null);
      });
    return () => {
      cancelled = true;
    };
  }, [user?.id]);
  /** The tier every generate-game builder call sends: the threaded
   *  prop first, else the signed-in profile tier. Undefined when
   *  neither is known — the builders then derive it from the
   *  picked education level, and the route falls back to the
   *  profile via the Bearer token. */
  const arenaAgeTier = ageTier ?? profileAgeTier ?? undefined;
  const [includeQuiz, setIncludeQuiz] = useState(true);
  const [includeConcepts, setIncludeConcepts] = useState(true);
  const [arenaFiles, setArenaFiles] = useState<ArenaUploadedFile[]>([]);
  /** Uploaded images for the game (Batch 4, A1) — photos/screenshots
   *  the vision models read as part of the material. At most 3; each
   *  is downscaled in the browser before it is sent. */
  const [arenaImages, setArenaImages] = useState<
    Array<{ name: string; dataUrl: string; thumbUrl: string }>
  >([]);
  const [arenaFileNotice, setArenaFileNotice] = useState<string | null>(null);
  const [arenaUploadProgress, setArenaUploadProgress] = useState<BatchProgress | null>(null);
  // Wave 41 Job A — 100+ photos: chunked-read progress + accounting;
  // cache so concepts -> full game doesn't re-read the same photos.
  const [extractionProgress, setExtractionProgress] =
    useState<ExtractionProgress | null>(null);
  const [imageIncludedNote, setImageIncludedNote] = useState<string | null>(null);
  const extractionCacheRef = useRef<{
    key: string;
    text: string;
    note: string;
    included: number;
  } | null>(null);
  // Publishing: the saved row id for the game on screen (set when a
  // generated game is auto-saved), and whether that game is published.
  const [savedGameRowId, setSavedGameRowId] = useState<string | null>(null);
  const [gamePublished, setGamePublished] = useState(false);
  const [publishingGame, setPublishingGame] = useState(false);
  const [publishNote, setPublishNote] = useState<string | null>(null);
  // A guide → Arena export is consumed once, even if the effect runs
  // twice (the marker's initialGameKey, or "local" for a pending export).
  const exportConsumedRef = useRef<number | "local" | null>(null);
  const [muted, setMuted] = useState<boolean>(
    () =>
      typeof window !== "undefined" &&
      window.localStorage.getItem("studysmart-arena-muted") === "1"
  );
  const [lives, setLives] = useState(3);
  const [streaks, setStreaks] = useState<number[]>([0]);
  /** Sabotage / Power-Up mystery boxes (Batch 4, B3): every 3-in-a-row
   *  streak unlocks one school-safe power-up. Freeze delays the next
   *  player's timer by 3s, 50/50 removes two wrong options, Double
   *  Points Shield doubles the next correct answer. */
  type PowerUpKind = "freeze" | "fifty" | "shield";
  const POWER_UP_LABELS: Record<PowerUpKind, string> = {
    freeze: "Freeze Opponent's Timer 3s",
    fifty: "50/50",
    shield: "Double Points Shield",
  };
  const [powerUps, setPowerUps] = useState<PowerUpKind[]>([]);
  const [shieldActive, setShieldActive] = useState(false);
  const [removedOptions, setRemovedOptions] = useState<string[]>([]);
  /** Freeze bonus seconds for the NEXT question's timer (the
   *  opponent's question, since turns alternate). A ref so the timer
   *  effect can consume it without re-running. */
  const freezeBonusRef = useRef(0);
  /** Bounty Hunter target mode (Batch 4, B3): 4+ player lobbies only.
   *  The top scorer holds a High-Value Bounty; beating their score
   *  next round steals it for double bonus points. The holder is
   *  stored per game title in localStorage so it survives between
   *  rounds. */
  const [bountyMode, setBountyMode] = useState(false);
  const [bountyNote, setBountyNote] = useState<string | null>(null);
  const [bountyHolder, setBountyHolder] = useState<{ playerIndex: number; score: number } | null>(null);
  /** The signed-in player's school, for the Weekend Cup (Batch 4,
   *  B3): resolved from their email domain so finished games count
   *  toward their school's cup total. */
  const [mySchoolId, setMySchoolId] = useState<string | null>(null);
  const [showTournament, setShowTournament] = useState(false);
  const [playerStats, setPlayerStats] = useState<PlayerStats[]>(emptyStats(1));
  const [lastAward, setLastAward] = useState<{
    base: number;
    speed: number;
    combo: number;
    total: number;
  } | null>(null);
  // Missed trivia questions this game, for the post-game
  // "Review your misses" button (they go into the Review queue).
  const [misses, setMisses] = useState<
    Array<{
      question: string;
      picked: string;
      correctAnswer: string;
      explanation: string;
    }>
  >([]);

  // Leaderboards: the shared boards live in Supabase (arena_scores); the
  // device-local list lives in localStorage for signed-out play and local
  // guest players. Nothing here ever invents a score.
  const [placement, setPlacement] = useState<{
    rank: number;
    gameTitle: string;
  } | null>(null);
  const [placementBusy, setPlacementBusy] = useState(false);
  const [boardOpen, setBoardOpen] = useState(false);
  const [boardTab, setBoardTab] = useState<"overall" | "arena">("overall");
  const [boardEntries, setBoardEntries] = useState<LeaderboardEntry[]>([]);
  /** Avatar choice per user id, for the leaderboard and lobby player
   *  lists — loaded from profiles (getProfilesByIds selects
   *  avatar_choice). Missing ids simply fall back to initials. */
  const [avatarByUserId, setAvatarByUserId] = useState<
    Record<string, string>
  >({});

  /** Best-effort: fill avatarByUserId for the given user ids. Never
   *  throws and never blocks the board or lobby — a failed lookup
   *  just leaves initials in place. */
  async function loadAvatarsFor(userIds: string[]): Promise<void> {
    const ids = [...new Set(userIds.filter(Boolean))];
    if (ids.length === 0) return;
    try {
      const found = await getProfilesByIds(ids);
      if (found.length === 0) return;
      const next: Record<string, string> = {};
      for (const p of found) {
        if (p.avatar_choice) next[p.user_id] = p.avatar_choice;
      }
      if (Object.keys(next).length > 0) {
        setAvatarByUserId((prev) => ({ ...prev, ...next }));
      }
    } catch {
      // Avatars are decoration — the board and lobby work without them.
    }
  }
  const [boardLoading, setBoardLoading] = useState(false);
  const [boardNote, setBoardNote] = useState<string | null>(null);
  const [boardTableMissing, setBoardTableMissing] = useState(false);
  const [arenaTitles, setArenaTitles] = useState<string[]>([]);
  const [boardGameTitle, setBoardGameTitle] = useState<string | null>(null);
  const [myBoardRank, setMyBoardRank] = useState<number | null>(null);
  const [myBoardBest, setMyBoardBest] = useState<LeaderboardEntry | null>(
    null
  );
  const [localBests, setLocalBests] = useState<LocalArenaResult[]>([]);
  /** Wave 26 Job B — "Your saved games" on the setup screen: the
   *  signed-in player's saved arena games (kind="game" rows in
   *  study_guides), each openable back into the Arena. Loaded fresh
   *  on every Arena visit — the Arena remounts per section visit,
   *  and the effect below also re-runs whenever the setup screen
   *  comes back (restart / back-to-templates), so the list can
   *  never go stale after a game is built and saved.
   *  Wave 27 Job B — three Dec 9 re-test fixes, all in
   *  loadSavedGames below: (a) the read used to go through
   *  listMyGuides, which swallows EVERY error as [] — a refused
   *  read (expired token at mount, RLS 401: the same stale-token
   *  failure Wave 21 proved on writes) read exactly like "no
   *  games", so the section said "No saved games yet" for an
   *  account full of games, and its error + Retry could never
   *  fire. The load now ensures a live session first
   *  (ensureSessionForSave, the write path's fix) and reads
   *  through listMyGuidesDetailed, which reports its error — a
   *  failed load shows the honest error + Retry, never a false
   *  empty list. (b) The load is raced against a 15s timeout, so
   *  a stalled request shows that error instead of spinning on
   *  "Loading your saved games…" for 60s+. (c) Overlapping loads
   *  can no longer resolve out of order: only the newest load
   *  may write state, and the effect no longer depends on the
   *  onOpenSavedGame identity (app/page re-creates it on every
   *  render, which re-fired the load on every render). Signed
   *  out, or where the parent passes no onOpenSavedGame
   *  (AssignmentBuilder), the section stays hidden entirely. */
  const [savedGames, setSavedGames] = useState<StudyGuideRow[]>([]);
  const [savedGamesLoading, setSavedGamesLoading] = useState(false);
  const [savedGamesError, setSavedGamesError] = useState<string | null>(null);
  /** Newest-load-wins: the effect can re-fire while a previous
   *  load is still in flight, so each load takes a sequence
   *  number and a stale resolution is dropped — a slow old load
   *  can never overwrite a fresh list with [] or an old error. */
  const savedGamesLoadSeqRef = useRef(0);
  /** The open handler's current identity, without depending on
   *  it: the parent passes a plain function re-created on every
   *  render, so listing it in the effect deps re-fired the load
   *  on every render. The ref is refreshed every render; the
   *  effect below reads it, and the Open buttons use the prop
   *  directly. */
  const onOpenSavedGameRef = useRef(onOpenSavedGame);
  onOpenSavedGameRef.current = onOpenSavedGame;
  async function loadSavedGames(): Promise<void> {
    if (!user) return;
    const seq = ++savedGamesLoadSeqRef.current;
    setSavedGamesLoading(true);
    setSavedGamesError(null);
    try {
      const { rows, error } = await withLoadTimeout(
        // Wave 29 Job D — one automatic retry inside the same 15s
        // race: a transient failure (expired token racing the
        // client's background refresh, or a network blip on the
        // single select) used to flash the honest error even
        // though the very next attempt succeeds — the Dec 9
        // re-test's second Arena visit showed the error and the
        // manual Retry recovered the identical 17-game list. The
        // retry re-runs the whole attempt (fresh session ensure +
        // read), so a token mid-refresh on the first try is live
        // on the second. A persistent failure still reports its
        // error after the retry, and the honest error + manual
        // Retry below stay as the fallback exactly as before.
        loadSavedGamesWithRetry(async () => {
          const sb = getSupabase();
          if (sb && !(await ensureSessionForSave(sb.auth, user.id)))
            return {
              rows: [] as StudyGuideRow[],
              error: "Couldn't load your saved games.",
            };
          return listMyGuidesDetailed(user.id);
        }),
        SAVED_GAMES_LOAD_TIMEOUT_MS,
        "Loading your saved games"
      );
      if (savedGamesLoadSeqRef.current !== seq) return;
      if (error) {
        setSavedGamesError(error);
        return;
      }
      setSavedGames(selectSavedArenaGames(rows));
    } catch {
      if (savedGamesLoadSeqRef.current !== seq) return;
      setSavedGamesError("Couldn't load your saved games.");
    } finally {
      if (savedGamesLoadSeqRef.current === seq) setSavedGamesLoading(false);
    }
  }
  useEffect(() => {
    if (!user || game || !onOpenSavedGameRef.current) return;
    void loadSavedGames();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, game === null]);
  // One play-through = one leaderboard row at most, even if the finish
  // path is somehow reached twice.
  const playIdRef = useRef(0);
  const recordedPlayRef = useRef(-1);
  // One play-through = one bounty XP award at most (same guard shape
  // as the leaderboard record above — finishGame's steal branch can
  // only pay the +10 XP once per game).
  const bountyXpAwardedForRef = useRef(-1);

  // ---- Battle Arena multiplayer (lobbies, Ghost, Wager, Sudden
  // Death, Boss Battles, Co-Op Relay). Local single-device play is untouched by
  // all of this — it works exactly as before with none of it set. ----
  /** Lobby the player is in (null = not in a lobby). The player list
   *  is the source of truth from the arena_lobby_players table. */
  const [lobbyId, setLobbyId] = useState<string | null>(null);
  const [lobbyCode, setLobbyCode] = useState<string | null>(null);
  const [lobbyPlayers, setLobbyPlayers] = useState<
    Array<{ userId: string; displayName: string; score: number }>
  >([]);
  /** "live" only when the Realtime channel is SUBSCRIBED; "polling"
   *  when the lobby exists but the live channel didn't connect (the
   *  table is still polled every 10s); "unavailable" when migration
   *  0023 hasn't been applied live yet. Never claims live when it
   *  isn't. */
  const [lobbyTransport, setLobbyTransport] = useState<
    "idle" | "live" | "polling" | "unavailable"
  >("idle");
  const [lobbyNote, setLobbyNote] = useState<string | null>(null);
  const [lobbyBusy, setLobbyBusy] = useState(false);
  const [joinInput, setJoinInput] = useState("");
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const lobbyChannelRef = useRef<RealtimeChannel | null>(null);
  /** Ghost Challenge: a friend's recorded result to race. */
  const [ghost, setGhost] = useState<GhostRecording | null>(null);
  const [ghostCandidates, setGhostCandidates] = useState<GhostRecording[]>([]);
  const [ghostLoading, setGhostLoading] = useState(false);
  const [ghostNote, setGhostNote] = useState<string | null>(null);
  /** Wager Mode: a bet on the final round, capped at 50% of points. */
  const [wagerBet, setWagerBet] = useState(0);
  const [wagerPlaced, setWagerPlaced] = useState(false);
  const [wagerResult, setWagerResult] = useState<{
    bet: number;
    delta: number;
  } | null>(null);
  /** Whether the last answered question was correct — the wager
   *  settles on the final answer, so pick()/time-out record it here. */
  const lastAnswerCorrectRef = useRef<boolean | null>(null);
  /** Boss Battle (solo only): a real boss entity with HP on both sides. */
  const [bossEnabled, setBossEnabled] = useState(false);
  const [bossDifficulty, setBossDifficulty] =
    useState<BossDifficulty>("medium");
  const [bossState, setBossState] = useState<BossBattleState | null>(null);
  const [bossOutcome, setBossOutcome] = useState<"won" | "lost" | null>(null);
  /** Sudden Death overtime (a tie at the end, 2+ players). */
  const [overtime, setOvertime] = useState<OvertimeState | null>(null);
  const [overtimeNote, setOvertimeNote] = useState<string | null>(null);
  /** Co-Op Relay (Multiplayer only): one team, taking turns, one
   *  shared score. `relayEnabled` is the setup-screen toggle;
   *  `relayRoster` is the team for the game on screen — the lobby's
   *  player list, fixed when the game starts (teammates who join
   *  later join the next relay game), or Player 1..N when no lobby
   *  is joined — and null when the game on screen is not a relay.
   *  `relayHandoff` is the visible "Now it's <name>'s turn" banner
   *  for the current turn. The shared team score is not a second
   *  counter: it is the sum of the roster's contributed points
   *  (relayTeamScore), so every correct answer adds to it through
   *  the Arena's normal scoring, and per-player correct counts are
   *  the playerStats the game already records. */
  const [relayEnabled, setRelayEnabled] = useState(false);
  const [relayRoster, setRelayRoster] = useState<string[] | null>(null);
  const [relayHandoff, setRelayHandoff] = useState<string | null>(null);

  // Flashcards state
  const [cardIndex, setCardIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [knownCount, setKnownCount] = useState(0);

  // Matching state
  const [matched, setMatched] = useState<Set<number>>(new Set());
  const [pickedFront, setPickedFront] = useState<number | null>(null);
  const [pickedBack, setPickedBack] = useState<number | null>(null);
  const [matchMessage, setMatchMessage] = useState<string | null>(null);
  const [matchScore, setMatchScore] = useState(0);
  /** Wave 25 Job B — the pairs Matching actually plays from
   *  (matchingPairsFromCards, lib/arenaGenerate.ts): "which of
   *  these" stems filtered out, each answer exactly once — so the
   *  right-hand column can never show a duplicate answer card and
   *  every pair is unique. Flashcards keep the full card set; only
   *  Matching plays from this pool. Indices in `matched` /
   *  `shuffledBacks` refer to THIS array, never to game.cards. */
  const matchingCards = useMemo(
    () => (game?.cards ? matchingPairsFromCards(game.cards) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [game]
  );
  const shuffledBacks = useMemo(
    () =>
      matchingCards.length > 0
        ? shuffle(matchingCards.map((c, i) => ({ back: c.back, index: i })))
        : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [matchingCards]
  );

  const playerCount =
    playerCountOverride ??
    (mode === "1 Player" ? 1 : mode === "2 Player Local" ? 2 : 4);

  /** A relay game is running when a roster was fixed at game start.
   *  Every relay branch in this file keys off this one flag, so solo
   *  and existing multiplayer flows never see a relay branch. */
  const relayActive = relayRoster !== null;
  /** The shared team score (sum of the roster's contributed points)
   *  and the per-player results for the team result screen — both
   *  derived from the real play state, never stored separately. */
  const relayScore =
    relayActive && relayRoster ? relayTeamScore(scores, relayRoster.length) : 0;
  const relayResults =
    relayActive && relayRoster
      ? relayPlayerResults(relayRoster, playerStats, scores)
      : [];
  /** Who answers next — for the handoff preview after an answer and
   *  the Next button label. */
  const relayNextName =
    relayActive && relayRoster
      ? relayRoster[nextRelayTurnIndex(turn, relayRoster.length)] ?? null
      : null;

  const hasCards = !!game?.cards && game.cards.length > 0;
  /** Spot the Lie is offered only when there is real content to
   *  build statements from (guide, topic/notes, or the game's own
   *  questions) — a card-less, question-less game has no source, so
   *  the mode stays hidden rather than failing on open. */
  const hasLieSource =
    !!game &&
    lieRoundSourceText({
      guideContent,
      topicOrNotes: templatesSource || topic,
      gameQuestions: game.questions,
    }).length > 0;
  const timedSeconds = game?.timedSecondsPerQuestion;

  // Confetti pieces for the results screen — deterministic positions, so
  // every render shows the same celebration (CSS animation only).
  const confettiPieces = useMemo(
    () =>
      Array.from({ length: 36 }, (_, i) => ({
        left: (i * 37 + 11) % 100,
        delay: ((i * 13) % 10) / 10,
        duration: 2.2 + ((i * 7) % 10) / 10,
        size: 6 + ((i * 5) % 8),
        color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
        round: i % 3 === 0,
      })),
    []
  );

  // Persist the mute preference.
  useEffect(() => {
    try {
      window.localStorage.setItem(
        "studysmart-arena-muted",
        muted ? "1" : "0"
      );
    } catch {
      // Storage unavailable — the preference just won't persist.
    }
  }, [muted]);

  // Resolve the signed-in player's school (Weekend Cup) from their
  // email domain — only when signed in with a school email.
  useEffect(() => {
    if (!user?.email) { setMySchoolId(null); return; }
    let cancelled = false;
    void findSchoolByEmail(user.email).then((s) => {
      if (!cancelled) setMySchoolId(s?.id ?? null);
    });
    return () => { cancelled = true; };
  }, [user?.email]);

  // Load the bounty holder for this game title (Bounty Hunter mode).
  useEffect(() => {
    if (!game?.title) { setBountyHolder(null); return; }
    try {
      const raw = window.localStorage.getItem(`studysmart-arena-bounty:${game.title}`);
      setBountyHolder(raw ? (JSON.parse(raw) as { playerIndex: number; score: number }) : null);
    } catch {
      setBountyHolder(null);
    }
  }, [game?.title]);

  // Device-local results (signed-out play, local guest players).
  useEffect(() => {
    setLocalBests(getLocalBests());
  }, []);

  // A scanned QR code lands here as ?join=CODE: open the Arena in
  // Multiplayer with the code pre-filled, so the friend only has to
  // tap Join. An invalid code is ignored silently — the field stays
  // empty and local play is unaffected.
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const code = params.get("join");
      if (code && isValidJoinCode(code)) {
        setMode("Multiplayer");
        setJoinInput(normaliseJoinCode(code));
      }
      // Wave 43 D3: a live battle join link (?arena=ARENA-XXXXXX)
      // opens straight into the live room — joining is one tap
      // after sign-in, mid-game included.
      // Wave 43.5: reload restore — with no ?arena= link, fall back
      // to the persisted active room (host mid-lobby reload included);
      // rejoining by code restores score/hearts/question/host role.
      const battleCode = arenaRoomToRestore({
        urlArenaParam: parseBattleCodeInput(params.get("arena")),
        stored: loadActiveArenaRoom(window.localStorage, Date.now()),
      });
      if (battleCode) {
        setLiveJoin({ code: battleCode, nickname: "" });
      }
    } catch {
      // No usable query string — nothing to pre-fill.
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Lobby polling: the player list is re-read from the
  // arena_lobby_players table every 10s while in a lobby, so the
  // room stays truthful even when the Realtime channel never
  // connects (then the transport reads "polling", not "live").
  useEffect(() => {
    if (!lobbyId) return;
    const id = setInterval(() => {
      void refreshLobbyPlayers(lobbyId);
    }, 10000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lobbyId]);

  // Leave the Realtime channel when the component unmounts.
  useEffect(() => {
    return () => {
      const ch = lobbyChannelRef.current;
      if (ch) {
        const sb = getSupabase();
        if (sb) void sb.removeChannel(ch);
        lobbyChannelRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Reset everything about a play-through (scores, lives, streaks, stats).
  function resetPlayState(playerN: number) {
    playIdRef.current += 1;
    setFeedbackOpen(false);
    setPlacement(null);
    setPlacementBusy(false);
    setCurrent(0);
    setScores(Array(playerN).fill(0));
    setTurn(0);
    setSelected(null);
    setFinished(false);
    setLives(3);
    setStreaks(Array(playerN).fill(0));
    setPlayerStats(emptyStats(playerN));
    setLastAward(null);
    setTimedOut(false);
    setCardIndex(0);
    setFlipped(false);
    setKnownCount(0);
    setMatched(new Set());
    setPickedFront(null);
    setPickedBack(null);
    setMatchScore(0);
    setMatchMessage(null);
    setMisses([]);
    // A new play-through starts with no lie round on screen — the
    // next set is generated fresh when the player opens the mode.
    setLieStatements(null);
    setLieGuess(null);
    setLieError(null);
    setLieLoading(false);
    // Multiplayer play-through state resets too: the wager is per
    // game, the boss starts at full HP again, and any overtime ends.
    setWagerBet(0);
    setWagerPlaced(false);
    setWagerResult(null);
    lastAnswerCorrectRef.current = null;
    setBossOutcome(null);
    setOvertime(null);
    setOvertimeNote(null);
    setBossState(bossEnabled ? createBossBattle(bossDifficulty) : null);
    setEconomy(freshEconomy());
    coinGameKeyRef.current = `arena-${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
    coinBankedRef.current = false;
    setBankedNote(null);
    setLastCoins(null);
    setShopNote(null);
  }

  // Load a saved / published game passed in from Your Study Guides or Browse.
  useEffect(() => {
    if (!initialGame) return;
    const g = initialGame;
    // Export marker: "Turn into Battle Arena" sends a guide through
    // this channel as a GameData with exportSource set. It is NOT a
    // playable game — build the templates from the guide's real
    // content instead, and open the Arena on them.
    if (g.exportSource) {
      if (exportConsumedRef.current !== initialGameKey) {
        exportConsumedRef.current = initialGameKey ?? null;
        void startFromExportSource(g.exportSource);
      }
      return;
    }
    const clean = cleanGame(g);
    // Wave 43 S/D3: a saved spec game reloads WITH its spec (it is
    // persisted on the saved game row) — never a guessed spec.
    setGameSpec(clean.gameSpec ?? null);
    setGame(clean);
    // A loaded game mounts a fresh 3D world: the timer waits until
    // it is ready (see worldReady above).
    setWorldReady(false);
    // Wave 27 Job B — and fresh question panels: the panel-ready
    // flags reset here too, so a saved game opened after a realm
    // game never inherits that game's ready flag (see runFullGame).
    setTriviaPanelReady(false);
    setRealmPanelReady(false);
    setPlayMode(clean.questions.length > 0 ? "trivia" : "flashcards");
    // A saved game loaded this way is not a relay game — the relay
    // roster is fixed only when a game is generated with Relay on.
    setRelayRoster(null);
    setRelayHandoff(null);
    resetPlayState(playerCount);
    // Wave 26 Job B — do NOT set the countdown here: the game is
    // loaded but its question panel has not mounted yet, so the
    // chip would read "Ns left" while the timer is not running —
    // and a stale value could outlive the panel. timeLeft is
    // cleared instead, exactly like runFullGame does for a fresh
    // build, and the timer effect sets the real value the moment
    // its gate passes (panel mounted, not loading).
    setTimeLeft(null);
    setTemplates(null);
    setChosenTemplate(null);
    setTemplatesError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialGameKey]);

  // Nav deep-link setup (Wave 5): a nav entry passes initialSetup +
  // initialSetupKey to open the Arena pre-configured (e.g. Boss
  // Battle, 60-Second Blitz). Applied ONLY while no game is on
  // screen — a mid-game deep-link is ignored, never disrupting
  // play. The setters batch, so the mode-gated checkboxes
  // (Bounty/Relay in Multiplayer, Boss in 1 Player) render
  // correctly on the next paint. Blitz is a ref, not state:
  // setting it arms the next generateFullGame call (read once
  // when the generated game lands), exactly like tapping the
  // "60-Second Blitz" button.
  useEffect(() => {
    if (!initialSetup || initialSetupKey === undefined) return;
    if (game !== null) return; // mid-game deep-link: ignore it
    const setup = initialSetup;
    if (setup.gameLength !== undefined) {
      // A deep-link count outside 1–100 is ignored, not clamped —
      // the student asked for a number and the setup form shows the
      // default instead of a silently different count.
      const validated = validateArenaQuestionCount(setup.gameLength);
      if (!("error" in validated)) setGameLength(validated.count);
    }
    if (setup.mode !== undefined) setMode(setup.mode);
    if (setup.bounty !== undefined) setBountyMode(setup.bounty);
    if (setup.relay !== undefined) setRelayEnabled(setup.relay);
    if (setup.boss !== undefined) setBossEnabled(setup.boss);
    if (setup.bossDifficulty !== undefined) setBossDifficulty(setup.bossDifficulty);
    if (setup.tournament) setShowTournament(true);
    if (setup.blitz !== undefined) {
      blitzAfterGenerateRef.current = setup.blitz;
      setBlitzArmedViaDeepLink(setup.blitz);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialSetupKey]);

  // Guide → Arena export from the standalone guide page (/guide/[id]):
  // that page has no "open game" callback, so it stores the export in
  // localStorage and sends the user home. When the Arena next mounts
  // with no saved game to load, the export is consumed and the game
  // templates generate themselves from the guide.
  useEffect(() => {
    if (initialGame) return;
    if (exportConsumedRef.current === "local") return;
    const pending = readPendingArenaExport();
    if (!pending) return;
    exportConsumedRef.current = "local";
    void startFromExportSource(pending);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Auto-save a generated game to the signed-in user's account, and
   *  return the saved row id (null when signed out or the save failed).
   *  The row id is what publishing needs — the results screen and the
   *  template Publish button publish this exact row. The game is saved
   *  with the arena options it was built with, so a saved game shows
   *  the same level / timing / study time as the guide it came from. */
  async function saveGameToAccount(
    g: GameData,
    source: string
  ): Promise<string | null> {
    if (!user) return null;
    const profile = await getMyProfile(user.id);
    const saved = await saveGuideToAccount({
      user,
      profile,
      topic: (guideTopic || source).slice(0, 500),
      educationLevel: arenaEducation,
      testTiming: arenaTestTiming,
      guide: {
        guideTitle: g.title,
        gameTitle: g.title,
        studyHours: arenaStudyHours || undefined,
      } as Record<string, unknown>,
      quiz: g.questions,
      kind: "game",
      game: g as unknown as Record<string, unknown>,
    });
    setGameSavedNote(saved ? "Game saved to your study guides." : null);
    const rowId = saved ? saved.id : null;
    setSavedGameRowId(rowId);
    setGamePublished(false);
    setPublishNote(null);
    return rowId;
  }

  /** The arena options as they travel to /api/generate-game. */
  type ArenaOptions = {
    educationLevel: string;
    testTiming: string;
    studyHours: string;
    topicType?: string;
    includeQuiz: boolean;
    includeConcepts: boolean;
  };
  function currentArenaOptions(): ArenaOptions {
    return {
      educationLevel: arenaEducation,
      testTiming: arenaTestTiming,
      studyHours: arenaStudyHours,
      includeQuiz,
      includeConcepts,
    };
  }

  /** Uploaded material, appended to the game source so the game is built
   *  from the student's own files as well as the topic. */
  function sourceWithUploads(source: string): string {
    if (arenaFiles.length === 0) return source;
    const extra = arenaFiles
      .map((f) => `\n\nFrom uploaded file "${f.name}":\n${f.text}`)
      .join("");
    return `${source}${extra}`.slice(0, 200000);
  }

  /**
   * Wave 41 Job A — the image parts of one Arena request. Small
   * sets ride inline as before (the route's vision read). A large
   * set (100+ photos, or over the body budget) is read in chunks
   * first and the combined extracted text joins the source, so
   * every photo contributes to templates, concepts and the full
   * game alike. The extraction is cached: concepts -> full game
   * reuses it instead of re-reading 100 photos. Throws plainly
   * when no photo could be read and there is no other material.
   */
  async function arenaRequestParts(source: string): Promise<{
    source: string;
    images?: string[];
    imageThumbs?: string[];
  }> {
    const base = sourceWithUploads(source);
    if (!needsChunkedExtraction(arenaImages)) {
      if (arenaImages.length > 0) {
        setImageIncludedNote(
          includedImagesCopy({
            picked: arenaImages.length,
            included: arenaImages.length,
            errors: [],
          }),
        );
      }
      return {
        source: base,
        images:
          arenaImages.length > 0
            ? arenaImages.map((i) => i.dataUrl)
            : undefined,
        imageThumbs: arenaImages.some((i) => i.thumbUrl)
          ? arenaImages.map((i) => i.thumbUrl)
          : undefined,
      };
    }
    const cacheKey = arenaImages
      .map((i) => `${i.name}:${i.dataUrl.length}`)
      .join("|");
    let cached = extractionCacheRef.current;
    if (cached?.key !== cacheKey) {
      const extracted = await extractImagesInChunks(arenaImages, {
        purpose: "notes",
        onProgress: setExtractionProgress,
      });
      setExtractionProgress(null);
      cached = {
        key: cacheKey,
        text: extracted.text,
        note: includedImagesCopy(extracted.accounting),
        included: extracted.accounting.included,
      };
      extractionCacheRef.current = cached;
    }
    setImageIncludedNote(cached.note);
    if (cached.included === 0 && !base.trim()) {
      throw new Error(cached.note);
    }
    const combined = [base, cached.text]
      .filter(Boolean)
      .join("\n\n--- Read from your photos ---\n");
    if (combined.length > 200000) {
      // Honest ceiling: the game source is capped at 200k chars —
      // say so instead of silently truncating the last pages.
      setImageIncludedNote(
        `${cached.note} The read text was very long, so the game uses the first 200,000 characters of it.`,
      );
    }
    return { source: combined.slice(0, 200000) };
  }

  /** Start the Arena from a guide export: carry the guide's options over
   *  (level, timing, study time → length), then ask how many people
   *  are playing (Wave 9, item 4d) BEFORE building — the game is
   *  built only once the count is picked. */
  async function startFromExportSource(source: ArenaExportSource) {
    setArenaEducation(source.educationLevel ?? "");
    setArenaTestTiming(source.testTiming ?? "");
    setArenaStudyHours(source.studyHours ?? "");
    const len = lengthForStudyHours(source.studyHours);
    if (len) setGameLength(len);
    setTopic(source.topic);
    setSavedGameRowId(null);
    setGamePublished(false);
    setPublishNote(null);
    setGameSavedNote(null);
    askPlayerCountForGuide({
      kind: "full",
      source: source.content,
      opts: {
        educationLevel: source.educationLevel ?? "",
        testTiming: source.testTiming ?? "",
        studyHours: source.studyHours ?? "",
        topicType: source.topicType,
        includeQuiz: true,
        includeConcepts: true,
      },
    });
  }

  /** Player-count prompt (Wave 9, item 4d): a guide → Arena build
   *  asks how many people are playing BEFORE any generation starts.
   *  The build waits in pendingGuideBuildRef until the count is
   *  picked; cancelling the prompt drops the build entirely. */
  function askPlayerCountForGuide(input: {
    kind: "full" | "concepts";
    source: string;
    opts?: ArenaOptions;
  }) {
    pendingGuideBuildRef.current = input;
    setCreationFlowOpen(true);
  }

  /** Wave 43 D3: the creation flow finished (band/sub-mode ->
   *  10–100 questions -> realm or brainstorm). Apply the band to
   *  the classic mode flags too (old modes keep working), remember
   *  the choice for runFullGame, then generate. Brainstorm goes
   *  through concepts (the picked blueprint locks in chooseConcept);
   *  a realm pick builds the full game directly. */
  function confirmCreation(choice: ArenaCreationChoice) {
    const pending = pendingGuideBuildRef.current;
    pendingGuideBuildRef.current = null;
    setCreationFlowOpen(false);
    if (!pending) return;
    setMode(oldModeForBand(choice.band));
    setPlayerCountOverride(null);
    setRelayEnabled(choice.subMode === "duo-relay");
    setBossEnabled(choice.subMode === "solo-ai-boss");
    setGameLength(choice.questionCount);
    setCustomCount("");
    setCountError(null);
    liveChoiceRef.current = { choice, kind: "realm" };
    blitzAfterGenerateRef.current = false;
    lieAfterGenerateRef.current = false;
    // Wave 43.1: a realm pick builds THAT realm directly (built-in
    // blueprint flavour + generated questions) — never through
    // brainstorm concepts, whatever entry opened the flow. Only an
    // explicit brainstorm choice needs concepts to succeed.
    if (creationRoute(choice, pending.kind) === "concepts") {
      void generateConcepts(pending.source, pending.opts);
      return;
    }
    void generateFullGame(
      pending.source,
      pending.opts,
      generationPlayerCount(choice.band),
      choice.questionCount
    );
  }

  /** Wave 43 K: create a multiplayer Royale room from a topic. The
   *  room runs a generated question set (30 by default); hearts,
   *  elimination, spectating and cheering are the K core carried in
   *  the room envelope, host-authoritative. */
  function createRoyaleRoom() {
    const source = (royaleTopic || topic || guideTopic || "").trim();
    if (!source && arenaImages.length === 0) {
      setError("Type a topic for the Royale first — the questions are built from it.");
      return;
    }
    const choice: ArenaCreationChoice = {
      band: "classroom",
      subMode: "classroom",
      questionCount: 30,
      realm: "crystal-vault",
      brainstorm: false,
    };
    setMode("Multiplayer");
    // Wave 43.1: the Royale room's 30 questions are its own state —
    // never overwrite the creation form's chosen count.
    liveChoiceRef.current = { choice, kind: "royale" };
    void generateFullGame(source, undefined, 30, choice.questionCount);
  }

  /** Upload .pdf / .txt / .md / .csv files — and now images too
   *  (Batch 4, A1). Text is extracted in the browser; images are
   *  downscaled in the browser and read by vision-capable models when
   *  the game is generated. Same 50 MB total limit as the guide form.
   *  Files are never published. */
  async function handleArenaUpload(files: FileList | null) {
    if (!files || files.length === 0) return;
    setArenaFileNotice(null);
    // Wave 38 Job C — no image-count cap, no total-size rejection:
    // batch with progress, images compressed, every file staged
    // or plainly errored (all errors shown).
    const incoming = Array.from(files);
    const batchCount =
      arenaImages.length +
      incoming.filter((f) => f.type.startsWith("image/")).length;
    const { values, errors } = await processFilesInBatch<
      File,
      { image?: { name: string; dataUrl: string; thumbUrl: string }; file?: ArenaUploadedFile }
    >(
      incoming,
      async (file) => {
        if (file.type.startsWith("image/")) {
          const result = await processHomeworkFile(file, batchCount);
          if ("error" in result) return { error: result.error };
          if (result.attachment.kind === "image" && result.attachment.dataUrl) {
            let thumbUrl = "";
            try {
              thumbUrl = await resizeImageToThumbnailDataUrl(file);
            } catch {
              thumbUrl = "";
            }
            return {
              value: {
                image: { name: file.name, dataUrl: result.attachment.dataUrl, thumbUrl },
              },
            };
          }
          return { error: `The image "${file.name}" couldn't be read — try attaching it again.` };
        }
        try {
          const text = await extractArenaFileText(file);
          if (!text.trim()) {
            return {
              error: `Could not read any text from ${file.name} — it may be a scanned image PDF.`,
            };
          }
          return {
            value: {
              file: { name: file.name, size: file.size, text: text.slice(0, 100000) } as ArenaUploadedFile,
            },
          };
        } catch {
          return {
            error: `${file.name} is not a supported file type. Upload .pdf, .txt, .md, .csv, or an image — other files can't be used for games.`,
          };
        }
      },
      setArenaUploadProgress,
    );
    setArenaUploadProgress(null);
    const doneFiles = values.flatMap((v) => ("file" in v && v.file ? [v.file] : []));
    const doneImages = values.flatMap((v) => ("image" in v && v.image ? [v.image] : []));
    if (doneFiles.length > 0) setArenaFiles((prev) => [...prev, ...doneFiles]);
    if (doneImages.length > 0) setArenaImages((prev) => [...prev, ...doneImages]);
    const notice = batchErrorMessage(errors);
    if (notice) setArenaFileNotice(notice);
  }

  // Secondary path: fast, incomplete template previews — three game
  // ideas in a few seconds, generated on demand from the topic
  // (lightest model first). "Browse game ideas" only; the primary
  // "Choose your game mode" button dreams up concepts first (see
  // generateConcepts), and "Build classic game" builds the full
  // game directly (see generateFullGame). `opts` lets a guide
  // export pass the guide's own options even before the form state
  // has caught up; otherwise the form's options are used.
  async function generateTemplates(source: string, opts?: ArenaOptions) {
    if (
      (!source.trim() && arenaImages.length === 0) ||
      templatesLoading ||
      loading
    )
      return;
    const o = opts ?? currentArenaOptions();
    setError(null);
    setTemplatesError(null);
    // Wave 25 Job B — clear the CONCEPTS error too: the two idea
    // paths share one setup screen, and a failed "Choose your game
    // mode" left its red banner visible next to the working
    // templates after "Browse game ideas" succeeded (Dec 9
    // re-test: the stale error banner stayed visible). Starting
    // either idea path clears both idea errors; a new failure sets
    // only its own.
    setConceptsError(null);
    setTemplatesLoading(true);
    setGame(null);
    setFinished(false);
    setTemplates(null);
    setChosenTemplate(null);
    setGameShortfall(null);
    setTemplatesSource(source.trim());
    try {
      const parts = await arenaRequestParts(source.trim());
      const res = await authedFetch("/api/generate-game", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          buildTemplatesRequest({
            source: parts.source,
            topicType: o.topicType ?? topicType,
            educationLevel: o.educationLevel,
            // ageTier (Wave 10): the player's profile tier when no
            // owner threaded one — the builder sends it, and the
            // route uses it whenever no education level was picked.
            ageTier: arenaAgeTier,
            testTiming: o.testTiming,
            studyHours: o.studyHours,
            includeQuiz: o.includeQuiz,
            includeConcepts: o.includeConcepts,
            images: parts.images,
            imageThumbs: parts.imageThumbs,
          })
        ),
      });
      const data = await res.json();
      if (!res.ok) { if (res.status === 429 || data.upgrade === "scholar") dispatchUpgradeModal("arena-limit"); throw new Error(data.error || "Failed to dream up game ideas."); }
      const list = data.templates as GameTemplate[];
      if (!Array.isArray(list) || list.length === 0) {
        throw new Error("No game ideas came back — try again.");
      }
      setTemplates(list);
    } catch (e) {
      setTemplatesError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setTemplatesLoading(false);
    }
  }

  // NEW FRONT DOOR (Wave 9, item 4): game CONCEPTS first. The AI
  // dreams up 3–4 DIFFERENT interactive game concepts from the
  // material (Kahoot / Blooket spirit — competitive, visual, fast)
  // and the student picks one; only then is the full game built, as
  // that concept, and played in the Realm. `opts` lets a guide pass
  // its own options even before the form state has caught up.
  // `regenerate` (Wave 27 Job D) is the "New ideas" button: a fresh
  // set, not the cached one — the current set's names ride along so
  // the route can refuse a repeat. `avoidNames` (Wave 29 Job D) is
  // those names as the PICKER passes them: the button and the cards
  // render from the same `concepts` prop in the same render, so the
  // names are the set actually on screen — not a state snapshot
  // from an older render. When no names are passed (no other caller
  // regenerates), the current state's names are the fallback.
  async function generateConcepts(source: string, opts?: ArenaOptions, regenerate = false, avoidNames?: string[]) {
    if (
      (!source.trim() && arenaImages.length === 0) ||
      conceptsLoading ||
      loading
    )
      return;
    const o = opts ?? currentArenaOptions();
    setError(null);
    setConceptsError(null);
    // Wave 25 Job B — clear the TEMPLATES error too (mirror of the
    // generateTemplates fix above): starting either idea path clears
    // both idea errors, so a stale banner from the other path can
    // never outlive a new attempt or a later success.
    setTemplatesError(null);
    setConceptsLoading(true);
    setConceptsElapsedSec(0);
    setGame(null);
    setFinished(false);
    // Wave 31 Job F — the previous set is NOT cleared here. The
    // Dec 10 combined re-test's "New ideas" click 1 failed with
    // the provider-busy error and wiped the four ideas on screen:
    // this cleared the set before the fetch, and only a success
    // ever replaced it, so a failure left an empty picker with
    // nothing to retry from. The old set stays visible through
    // the refresh (the picker renders under it), a success
    // replaces it via conceptsAfterRefresh below, and a failure
    // keeps it while the error shows alongside.
    setChosenConcept(null);
    setGameShortfall(null);
    setConceptsSource(source.trim());
    try {
      const parts = await arenaRequestParts(source.trim());
      const res = await authedFetch("/api/generate-game", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          buildConceptsRequest({
            source: parts.source,
            topicType: o.topicType ?? topicType,
            educationLevel: o.educationLevel,
            // ageTier (Wave 10): the player's profile tier when no
            // owner threaded one — the builder sends it, and the
            // route uses it whenever no education level was picked.
            ageTier: arenaAgeTier,
            testTiming: o.testTiming,
            studyHours: o.studyHours,
            includeQuiz: o.includeQuiz,
            includeConcepts: o.includeConcepts,
            images: parts.images,
            imageThumbs: parts.imageThumbs,
            // Wave 27 Job D — "New ideas" is a regenerate: skip
            // the cache read and name the current set, so the
            // route generates (and only accepts) a fresh one.
            // A plain load sends neither, so first visits still
            // serve the cache. Wave 29 Job D — the names come
            // from the picker (the set on screen), falling back
            // to the current state when no names were passed.
            gameType: gameType === "brainstorm" ? undefined : gameType,
            gameTypeOptions: typeOptions,
            regenerate: regenerate || undefined,
            avoidConcepts: regenerate
              ? avoidNamesForRegenerate(
                  avoidNames ?? (concepts ?? []).map((c) => c.name)
                )
              : undefined,
          })
        ),
      });
      const data = await res.json();
      if (!res.ok) { if (res.status === 429 || data.upgrade === "scholar") dispatchUpgradeModal("arena-limit"); throw new Error(data.error || "Failed to dream up game concepts."); }
      const { concepts: list, problems } = validateConcepts(data);
      if (!list) {
        throw new Error(
          problems[0] ?? "No game concepts came back — try again."
        );
      }
      setConcepts(conceptsAfterRefresh(concepts, list));
    } catch (e) {
      // Wave 31 Job F — a failed refresh keeps the old ideas:
      // conceptsAfterRefresh with a null fresh set returns the
      // previous set, so the error below renders alongside the
      // ideas the student was choosing from, and "New ideas" can
      // be retried. The provider-busy failure itself is a provider
      // issue, not a code bug — the code bug was wiping the set.
      setConcepts(conceptsAfterRefresh(concepts, null));
      setConceptsError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setConceptsLoading(false);
    }
  }

  // The student picked a concept — build the FULL game as that
  // concept (same runFullGame as every other path) and open it in
  // the Realm when it lands.
  async function chooseConcept(concept: ArenaConcept) {
    // Wave 43 Job S: lock the FULL blueprint into active state.
    // No blueprint = no build (never a generic substitute).
    if (!lockConceptSelection(concept)) {
      setError(
        "That idea is from an older set and can't be locked in — tap New ideas and pick a fresh one."
      );
      return;
    }
    setChosenConcept(concept);
    realmAfterGenerateRef.current = true;
    playModeAfterGenerateRef.current = arenaGameType(gameType).opensIn ?? "realm";
    blitzAfterGenerateRef.current = gameType === "blitz";
    lieAfterGenerateRef.current = gameType === "spot-the-lie";
    let parts;
    try {
      parts = await arenaRequestParts(conceptsSource);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Those photos couldn't be read.");
      return;
    }
    await runFullGame(
      buildFullGameRequest({
        source: parts.source,
        gameLength,
        playerCount,
        topicType,
        educationLevel: arenaEducation,
        // ageTier (Wave 10): the player's profile tier when no
        // owner threaded one — the builder sends it, and the route
        // uses it whenever no education level was picked.
        ageTier: arenaAgeTier,
        testTiming: arenaTestTiming,
        studyHours: arenaStudyHours,
        includeQuiz,
        includeConcepts,
        images: parts.images,
        imageThumbs: parts.imageThumbs,
        gameType: gameType === "brainstorm" ? undefined : gameType,
        gameTypeOptions: typeOptions,
        chosenConcept: concept,
      }),
      conceptsSource
    );
  }

  /**
   * The ONE full-game fetch: POSTs step=full to /api/generate-game
   * and lands the finished game. The route builds the FULL question
   * count for the chosen length (Quick 10 / Standard 20 / Marathon
   * 30) in chunked batches — never a template preview — and answers
   * honestly when it comes up short (`shortfall`), which is shown as
   * a plain notice instead of pretending the game is complete.
   * When the build lands short, the fetch retries the same request
   * ONCE (Wave 19 Job D — short games are no longer cached, so the
   * retry is a fresh build with a fresh fill); a second short
   * landing is kept and shown honestly. `publishAfter` (the Publish
   * button on a template card) publishes the game to Browse right
   * after it saves — one tap, build + publish. Both entry points
   * share this: "Build classic game" (no template) and a template
   * pick (with one).
   */
  async function runFullGame(
    body: Record<string, unknown>,
    source: string,
    publishAfter = false,
    /** Explicit player count (the player-count prompt's pick) — the
     *  mode state has not re-rendered yet when the prompt confirms,
     *  so the count is threaded through instead of read from state. */
    players?: number
  ) {
    if (loading) return;
    const resolvedPlayers = players ?? playerCount;
    setError(null);
    // Wave 25 Job B — a full-game build supersedes any stale idea
    // error too: the concepts/templates banners render whenever
    // their error is set (they are not gated on !game), so a failed
    // "Choose your game mode" would otherwise stay visible under
    // the game built afterwards. A new build clears both.
    setConceptsError(null);
    setTemplatesError(null);
    setLoading(true);
    setGame(null);
    // A new game means a new 3D world: the timer waits until it is
    // ready (see worldReady above).
    setWorldReady(false);
    // Wave 27 Job B — a new game means new question panels too:
    // the panel-ready flags are per-play-through, never carried
    // over. They were only ever cleared by the old panel's unmount
    // ref(null) — and never reset here — so a flag left true by a
    // previous game (in either mode: trivia and realm keep
    // separate flags, and a game in one mode never touches the
    // other's) could satisfy the timer gate the instant this
    // build's loading flipped false, before the fresh game's
    // panel had mounted — the Dec 9 "Calvin Cycle Showdown" Q1
    // arriving at "0s left". The flags go false here and only
    // the CURRENT game's panel mounting sets them true again.
    setTriviaPanelReady(false);
    setRealmPanelReady(false);
    setFinished(false);
    setGameShortfall(null);
    setGameImageWarning(null);
    try {
      // Wave 19 Job D — one automatic retry when the build lands
      // SHORT. The route's fill runs inside a 50s budget, so a
      // slow first pass can starve it and serve 19/20 — and before
      // this wave that short game was then cached, so retrying the
      // same concept build re-served the same short game. Short
      // games are no longer cached (see the route), so this retry
      // is a genuinely fresh build with a fresh fill, and it runs
      // at most once: a second short landing is shown honestly
      // with its shortfall instead of looping. The save below
      // happens once, for the final game — never once per attempt.
      let data: Record<string, unknown> | null = null;
      let retried = false;
      for (let attempt = 0; attempt < 2; attempt++) {
        const res = await authedFetch("/api/generate-game", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const attemptData = (await res.json()) as Record<string, unknown>;
        if (!res.ok)
          throw new Error(
            (typeof attemptData.error === "string" && attemptData.error) ||
              "Failed to generate the game."
          );
        data = attemptData;
        const shortfall =
          typeof attemptData.shortfall === "number" && attemptData.shortfall > 0
            ? attemptData.shortfall
            : 0;
        if (
          !shouldRetryShortGame({
            shortfall,
            alreadyRetried: retried,
            servedFromCache: attemptData.cached === true,
          })
        ) {
          break;
        }
        retried = true;
      }
      if (!data) throw new Error("Failed to generate the game.");
      // Wave 43 Job S pre-launch gate: a picked-idea build must
      // return a spec whose ideaId is the pick and whose question
      // count is exactly the requested 10-100. Failure blocks
      // launch with the gate's plain error (retry), it never
      // launches a generic/short game under the picked name.
      let gateSpec: BattleArenaGameSpec | null = null;
      if (typeof body.selectedIdeaId === "string") {
        const gate = assertArenaLaunch(data.gameSpec, {
          selectedIdeaId: body.selectedIdeaId,
          requestedCount:
            typeof body.questionCount === "number" ? body.questionCount : 0,
        });
        if (!gate.ok) throw new Error(gate.error);
        gateSpec = gate.spec;
        setGameSpec(gate.spec);
      } else {
        setGameSpec(null);
      }
      const cleaned = cleanGame(data as GameData);
      // Wave 43 S/D3: the spec rides on the game object itself, so
      // saveGameToAccount persists it and a reload restores it.
      const g: GameData = gateSpec
        ? { ...cleaned, gameSpec: gateSpec, selectedIdeaId: gateSpec.ideaId }
        : cleaned;
      // Wave 43 D3/K: a creation-flow build opens the live room (or
      // solo realm / Royale room) instead of the classic screen.
      // Realm picks build their spec via specForRealm and pass the
      // same assertArenaLaunch gate (exact 10–100) before launch;
      // a gate failure blocks launch honestly, never a generic game.
      const livePending = liveChoiceRef.current;
      let live: ArenaLiveLaunch | null = null;
      if (livePending) {
        liveChoiceRef.current = null;
        const { choice } = livePending;
        const realm =
          choice.realm ??
          (gateSpec ? realmForConceptSpec(gateSpec) : "crystal-vault");
        let spec = gateSpec;
        if (!spec) {
          const built = buildRealmSpec({
            realm,
            title: g.title,
            questions: g.questions,
            requestedCount: choice.questionCount,
          });
          if (!built.ok) throw new Error(built.error);
          spec = built.spec;
          setGameSpec(spec);
        }
        live = {
          kind: livePending.kind,
          band: choice.band,
          subMode: choice.subMode,
          realm,
          // Wave 43.1: realm builds are titled for the picked realm,
          // not a generic merged concept title.
          title: spec?.title || g.title,
          questions: g.questions,
          spec,
          requestedCount: choice.questionCount,
        };
      }
      setGame(live ? null : g);
      if (live) {
        setLiveLaunch(live);
        setConcepts(null);
        setChosenConcept(null);
      }
      // A new game means a new ghost: the old one raced a different
      // game, so it is cleared (load the new game's ghosts below).
      setGhost(null);
      setGhostCandidates([]);
      setGhostNote(null);
      // Honest count: the route reports how many questions short of
      // the requested length the game is (0 = the full game).
      const shortfall =
        typeof data.shortfall === "number" && data.shortfall > 0
          ? data.shortfall
          : null;
      setGameShortfall(shortfall);
      setGameImageWarning(
        typeof data.imageWarning === "string" && data.imageWarning
          ? data.imageWarning
          : null
      );
      // A "60-Second Blitz" setup launch opens the finished game
      // straight in the Blitz round (see resolveBlitzPlayMode — a
      // question-less game falls back to flashcards); a "Spot the Lie"
      // setup launch opens it straight in the lie round instead; a
      // normal launch opens trivia. The flags are consumed here, so a
      // later plain generation is never hijacked by a stale launch.
      const wantsLie = lieAfterGenerateRef.current;
      lieAfterGenerateRef.current = false;
      const wantsRealm = realmAfterGenerateRef.current;
      realmAfterGenerateRef.current = false;
      const blitzMode = resolveBlitzPlayMode(
        blitzAfterGenerateRef.current,
        g.questions.length
      );
      blitzAfterGenerateRef.current = false;
      const wantedPlayMode = playModeAfterGenerateRef.current;
      playModeAfterGenerateRef.current = null;
      setPlayMode(
        wantsLie
          ? "spot-the-lie"
          : blitzMode === "blitz"
            ? "blitz"
            : wantedPlayMode ?? (wantsRealm ? "realm" : "trivia")
      );
      // Co-Op Relay: the team for this game is the lobby's player
      // list at game start (or Player 1..N with no lobby), fixed now
      // so teammates joining later can't reshuffle the turn order
      // mid-game — and the play-through arrays are sized to the
      // roster, not the fixed 4-player Multiplayer count, so a
      // 2- or 6-player lobby each gets exactly its own turns.
      // With Relay off this is null and play is exactly as before.
      const nextRelayRoster =
        relayEnabled && mode === "Multiplayer"
          ? buildRelayRoster(
              lobbyPlayers.map((p) => p.displayName),
              resolvedPlayers
            )
          : null;
      setRelayRoster(nextRelayRoster);
      setRelayHandoff(
        nextRelayRoster ? relayHandoffMessage(nextRelayRoster[0]) : null
      );
      resetPlayState(
        nextRelayRoster ? nextRelayRoster.length : resolvedPlayers
      );
      // A "Spot the Lie" setup launch generates the first set of
      // five statements as soon as the game lands (the fresh game
      // and source are passed explicitly — the state has not caught
      // up yet). resetPlayState above cleared any stale lie round.
      if (wantsLie) void generateLieRound(g, source);
      // Record mode=relay on the lobby row (its existing `game`
      // column — no new column, no migration) so a teammate joining
      // later has Relay switched on for them. Best-effort, host-only
      // under RLS: relay play on this device never depends on it.
      if (nextRelayRoster && lobbyId) void markLobbyRelay(lobbyId);
      // Wave 23 Job C — do NOT set the countdown here: the game is
      // set but the build spinner is still up (the save below has
      // not finished), so the chip would read "Ns left" while the
      // timer is not running — the "timer runs while generating"
      // misreading from the Dec 9 re-test. timeLeft is cleared
      // instead (a previous game's leftover must not show), and
      // the timer effect sets the real value the moment it starts.
      setTimeLeft(null);
      // Signed in? Save the game to the account automatically.
      // An image-only game has no typed topic — save it under the
      // game's own title so it still has a name in Your Study Guides.
      const rowId = await saveGameToAccount(g, source.trim() || g.title);
      if (publishAfter) {
        if (rowId) {
          const ok = await setGuidePublic(rowId, true);
          if (ok) {
            setGamePublished(true);
            setPublishNote("Published ✓ — this game now appears in Browse.");
          } else {
            setPublishNote("The game was built, but publishing failed — try again from the results screen.");
          }
        } else {
          setPublishNote("This game couldn't be saved to your account, so it couldn't be published — it's still playable here.");
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setLoading(false);
    }
  }

  /**
   * Direct full-game build (Dec 5 fix; Wave 15: now the secondary
   * "Build classic game" path): builds the FULL game straight from
   * the topic — step=full with the exact question count chosen —
   * no template or concept pick needed. The same call serves
   * "60-Second Blitz": the blitz flag is kept in a ref and opens
   * the finished game straight in the Blitz round. `opts` lets a
   * guide export pass the guide's own options even before the form
   * state has caught up.
   */
  async function generateFullGame(
    source: string,
    opts?: ArenaOptions,
    /** Explicit player count (the creation flow's band). */
    explicitPlayerCount?: number,
    /** Explicit question count (creation flow 10–100; state may not
     *  have re-rendered yet when the flow confirms). */
    explicitQuestionCount?: number
  ) {
    // A photo alone is enough — the topic may be empty when images
    // are attached (Dec 5 fix: the buttons used to stay disabled
    // until a topic was typed, so a photo of notes could never
    // drive a game on its own).
    if ((!source.trim() && arenaImages.length === 0) || loading) return;
    const o = opts ?? currentArenaOptions();
    const resolvedPlayers = explicitPlayerCount ?? playerCount;
    setTemplates(null);
    setChosenTemplate(null);
    setConcepts(null);
    setChosenConcept(null);
    setTemplatesSource(source.trim());
    let parts;
    try {
      parts = await arenaRequestParts(source.trim());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Those photos couldn't be read.");
      return;
    }
    await runFullGame(
      buildFullGameRequest({
        source: parts.source,
        gameLength: explicitQuestionCount ?? gameLength,
        playerCount: resolvedPlayers,
        topicType: o.topicType ?? topicType,
        educationLevel: o.educationLevel,
        // ageTier (Wave 10): the player's profile tier when no
        // owner threaded one — the builder sends it, and the route
        // uses it whenever no education level was picked.
        ageTier: arenaAgeTier,
        testTiming: o.testTiming,
        studyHours: o.studyHours,
        includeQuiz: o.includeQuiz,
        includeConcepts: o.includeConcepts,
        images: parts.images,
        imageThumbs: parts.imageThumbs,
      }),
      source.trim(),
      false,
      resolvedPlayers
    );
  }

  // Secondary path: the user picked a template — the AI finishes the
  // full game from it (full question set, answers, cards where the
  // type uses them), through the same runFullGame as the direct path.
  async function chooseTemplate(template: GameTemplate, publishAfter = false) {
    setChosenTemplate(template);
    let parts;
    try {
      parts = await arenaRequestParts(templatesSource);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Those photos couldn't be read.");
      return;
    }
    await runFullGame(
      buildFullGameRequest({
        source: parts.source,
        gameLength,
        playerCount,
        topicType,
        educationLevel: arenaEducation,
        // ageTier (Wave 10): the player's profile tier when no
        // owner threaded one — the builder sends it, and the route
        // uses it whenever no education level was picked.
        ageTier: arenaAgeTier,
        testTiming: arenaTestTiming,
        studyHours: arenaStudyHours,
        includeQuiz,
        includeConcepts,
        images: parts.images,
        imageThumbs: parts.imageThumbs,
        chosenTemplate: template,
      }),
      templatesSource,
      publishAfter
    );
  }

  /** Publish the finished game on screen to Browse — one tap. The game
   *  must have been auto-saved first (savedGameRowId); games opened from
   *  Browse or Your Study Guides are published from their own card. */
  async function publishGame() {
    if (!savedGameRowId || publishingGame) return;
    setPublishingGame(true);
    const ok = await setGuidePublic(savedGameRowId, true);
    setPublishingGame(false);
    if (ok) {
      setGamePublished(true);
      setPublishNote("Published ✓ — this game now appears in Browse.");
    } else {
      setPublishNote("Couldn't publish — please try again.");
    }
  }

  async function unpublishGame() {
    if (!savedGameRowId || publishingGame) return;
    setPublishingGame(true);
    const ok = await setGuidePublic(savedGameRowId, false);
    setPublishingGame(false);
    if (ok) {
      setGamePublished(false);
      setPublishNote("Unpublished — it is private again.");
    } else {
      setPublishNote("Couldn't unpublish — please try again.");
    }
  }

  // Go back to the template choices to pick a different one instead.
  function backToTemplates() {
    setGame(null);
    setWorldReady(false);
    // Wave 27 Job B — same reset as restart(): a new play-through
    // starts with no panel ready (see runFullGame).
    setTriviaPanelReady(false);
    setRealmPanelReady(false);
    setFinished(false);
    setError(null);
    setGameShortfall(null);
  }

  // Open a leaderboard: overall (every player's best, all-time) or one
  // arena's board. Loads on demand; a failed refresh never clears the
  // board we already have — it just adds a quiet note.
  async function openBoard(
    tab: "overall" | "arena",
    gameTitle?: string | null
  ) {
    const title = gameTitle ?? boardGameTitle ?? game?.title ?? null;
    setBoardOpen(true);
    setBoardTab(tab);
    if (title) setBoardGameTitle(title);
    setBoardLoading(true);
    setBoardNote(null);
    setBoardTableMissing(false);
    try {
      const titles = await fetchArenaTitles();
      setArenaTitles(titles.titles);
      if (titles.tableMissing) setBoardTableMissing(true);
      if (tab === "overall") {
        const res = await fetchOverallBoard(10, user?.id ?? null);
        setBoardEntries(res.entries);
        void loadAvatarsFor(res.entries.map((e) => e.userId));
        if (res.tableMissing) setBoardTableMissing(true);
        if (user) {
          const mine = await fetchMyBest(user.id, null);
          setMyBoardBest(mine);
          setMyBoardRank(
            mine
              ? await fetchRank({ gameTitle: null, score: mine.score })
              : null
          );
        } else {
          setMyBoardBest(null);
          setMyBoardRank(null);
        }
      } else {
        const t = title ?? titles.titles[0] ?? null;
        if (!t) {
          setBoardEntries([]);
          setMyBoardBest(null);
          setMyBoardRank(null);
          return;
        }
        setBoardGameTitle(t);
        const res = await fetchArenaBoard(t, 10, user?.id ?? null);
        setBoardEntries(res.entries);
        void loadAvatarsFor(res.entries.map((e) => e.userId));
        if (res.tableMissing) setBoardTableMissing(true);
        if (user) {
          const mine = await fetchMyBest(user.id, t);
          setMyBoardBest(mine);
          setMyBoardRank(
            mine
              ? await fetchRank({ gameTitle: t, score: mine.score })
              : null
          );
        } else {
          setMyBoardBest(null);
          setMyBoardRank(null);
        }
      }
    } catch {
      setBoardNote(
        "Couldn't refresh the leaderboard — showing the last board we have."
      );
    } finally {
      setBoardLoading(false);
    }
  }

  // ---- Battle Arena multiplayer: lobbies, Ghost, Wager, Sudden
  // Death, Boss Battles, Co-Op Relay. The lobby is a waiting room only — the game
  // is generated and played per device, and live score sync across
  // devices is NOT built yet; the panel says so plainly. A relay game
  // is a lobby game with mode=relay: the lobby's player list is the
  // team, and the team takes turns on the device that starts it. ----

  /** Re-read a lobby's player list from the table (the source of
   *  truth for "who is in the room"). Returns false when the lobby
   *  tables don't exist yet (migration 0023 not applied). */
  async function refreshLobbyPlayers(id: string): Promise<boolean> {
    const sb = getSupabase();
    if (!sb) return false;
    const { data, error } = await sb
      .from("arena_lobby_players")
      .select("user_id, display_name, score")
      .eq("lobby_id", id)
      .order("joined_at", { ascending: true });
    if (error) {
      if (error.code === "42P01") {
        setLobbyTransport("unavailable");
        setLobbyNote(
          "Multiplayer lobbies need a database update (migration 0023) that hasn't been applied yet — local play still works."
        );
      }
      return false;
    }
    setLobbyPlayers(
      ((data ?? []) as Array<{
        user_id: string;
        display_name: string;
        score: number;
      }>).map((r) => ({
        userId: r.user_id,
        displayName: r.display_name || "Anonymous",
        score: r.score ?? 0,
      }))
    );
    void loadAvatarsFor(
      ((data ?? []) as Array<{ user_id: string }>).map((r) => r.user_id)
    );
    return true;
  }

  /** Subscribe to the lobby's Realtime presence channel. "live" is
   *  set ONLY on SUBSCRIBED; anything else leaves the transport on
   *  polling, and the 10s table poll keeps the player list honest. */
  function subscribeLobbyPresence(code: string, id: string) {
    const sb = getSupabase();
    if (!sb || !user) return;
    const prev = lobbyChannelRef.current;
    if (prev) void sb.removeChannel(prev);
    const channel = sb.channel(`arena-lobby:${code}`, {
      config: { presence: { key: user.id } },
    });
    lobbyChannelRef.current = channel;
    channel
      .on("presence", { event: "sync" }, () => {
        setLobbyTransport("live");
        void refreshLobbyPlayers(id);
      })
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          setLobbyTransport("live");
          void channel.track({
            display_name:
              user.user_metadata?.display_name ||
              user.user_metadata?.username ||
              "Anonymous",
          });
          void refreshLobbyPlayers(id);
        } else {
          // Not live — the 10s poll is the fallback, and the panel
          // says "polling" instead of pretending otherwise.
          setLobbyTransport((t) => (t === "live" ? "polling" : t));
        }
      });
  }

  /** Build the QR code for a lobby (client-side only — the `qrcode`
   *  package draws the code from the join URL; no third-party QR
   *  service is ever called). A failure just leaves no QR image. */
  async function showQrFor(code: string) {
    try {
      const QRCode = (await import("qrcode")).default;
      const url = await QRCode.toDataURL(
        buildJoinUrl(window.location.origin, code),
        { width: 220, margin: 1 }
      );
      setQrDataUrl(url);
    } catch {
      setQrDataUrl(null);
    }
  }

  /** Host a lobby: make a code, insert the lobby + yourself as the
   *  first player, and open the presence channel. Signed-in only —
   *  a lobby needs an identity in the room. */
  async function createLobby() {
    const sb = getSupabase();
    if (!sb || !user) {
      setLobbyNote("Sign in to host a lobby — a lobby needs an account to identify you in the room.");
      return;
    }
    setLobbyBusy(true);
    setLobbyNote(null);
    const code = makeJoinCode();
    const { data, error } = await sb
      .from("arena_lobbies")
      .insert({ join_code: code, host_id: user.id, game: null, status: "waiting" })
      .select("id")
      .single();
    if (error || !data) {
      setLobbyBusy(false);
      if (error?.code === "42P01") {
        setLobbyTransport("unavailable");
        setLobbyNote(
          "Multiplayer lobbies need a database update (migration 0023) that hasn't been applied yet — local play still works."
        );
      } else {
        setLobbyNote("Couldn't create the lobby — try again.");
      }
      return;
    }
    const id = (data as { id: string }).id;
    // Arena nickname filter (Wave 38): a blocked profile name
    // never reaches the lobby — it shows as Anonymous.
    const displayName = safeDisplayName(
      (user.user_metadata?.display_name as string | undefined) ||
        (user.user_metadata?.username as string | undefined) ||
        "Anonymous",
    );
    const joined = await sb.from("arena_lobby_players").insert({
      lobby_id: id,
      user_id: user.id,
      display_name: displayName.slice(0, 100),
      score: 0,
    });
    setLobbyBusy(false);
    if (joined.error) {
      setLobbyNote("The lobby was created, but joining it as a player failed — try joining with the code.");
    }
    setLobbyId(id);
    setLobbyCode(code);
    setLobbyTransport("polling");
    setLobbyPlayers([{ userId: user.id, displayName, score: 0 }]);
    void loadAvatarsFor([user.id]);
    void showQrFor(code);
    subscribeLobbyPresence(code, id);
  }

  /** Record that this lobby's game is a Co-Op Relay: mode=relay in
   *  the lobby row's existing `game` column (jsonb, always null
   *  until now) — no new column, no migration. Best-effort and
   *  host-only under RLS (only the host can update a lobby row), so
   *  a non-host relay start just skips it — relay play on this
   *  device never depends on the write succeeding. A teammate
   *  joining later reads it in joinLobbyCode and has Relay switched
   *  on for them. */
  async function markLobbyRelay(id: string) {
    const sb = getSupabase();
    if (!sb) return;
    await sb
      .from("arena_lobbies")
      .update({ game: { mode: "relay" } })
      .eq("id", id);
    // Any error (not the host, row gone) is ignored silently —
    // the relay on this device plays the same either way.
  }

  /** Join a lobby by its 6-character code. */
  async function joinLobbyCode(rawCode: string) {
    const code = normaliseJoinCode(rawCode);
    if (!isValidJoinCode(code)) {
      setLobbyNote("That doesn't look like a join code — it should be 6 characters, no 0/O, 1/I or l.");
      return;
    }
    const sb = getSupabase();
    if (!sb || !user) {
      setLobbyNote("Sign in to join a lobby — a lobby needs an account to identify you in the room.");
      return;
    }
    setLobbyBusy(true);
    setLobbyNote(null);
    const { data, error } = await sb
      .from("arena_lobbies")
      .select("id, join_code, status, game")
      .eq("join_code", code)
      .eq("status", "waiting")
      .maybeSingle();
    if (error || !data) {
      setLobbyBusy(false);
      if (error?.code === "42P01") {
        setLobbyTransport("unavailable");
        setLobbyNote(
          "Multiplayer lobbies need a database update (migration 0023) that hasn't been applied yet — local play still works."
        );
      } else {
        setLobbyNote(`No waiting lobby with code ${code} — check the code with your host, or host one yourself.`);
      }
      return;
    }
    const row = data as {
      id: string;
      join_code: string;
      status: string;
      game?: { mode?: string } | null;
    };
    // Arena nickname filter (Wave 38): a blocked profile name
    // never reaches the lobby — it shows as Anonymous.
    const displayName = safeDisplayName(
      (user.user_metadata?.display_name as string | undefined) ||
        (user.user_metadata?.username as string | undefined) ||
        "Anonymous",
    );
    const joined = await sb.from("arena_lobby_players").insert({
      lobby_id: row.id,
      user_id: user.id,
      display_name: displayName.slice(0, 100),
      score: 0,
    });
    setLobbyBusy(false);
    if (joined.error && joined.error.code !== "23505") {
      setLobbyNote("Couldn't join that lobby — try again.");
      return;
    }
    setLobbyId(row.id);
    setLobbyCode(row.join_code);
    setLobbyTransport("polling");
    void showQrFor(row.join_code);
    await refreshLobbyPlayers(row.id);
    subscribeLobbyPresence(row.join_code, row.id);
    // The host started a Co-Op Relay in this lobby: switch Relay on
    // for the joiner too, so they generate the same kind of game.
    if (row.game && row.game.mode === "relay") {
      setRelayEnabled(true);
      setLobbyNote("This lobby is playing Co-Op Relay — you're on the team. Generate the game below to start the relay.");
    }
  }

  /** Leave the lobby (removes your player row and the channel). */
  async function leaveLobby() {
    const sb = getSupabase();
    const ch = lobbyChannelRef.current;
    if (ch && sb) {
      void sb.removeChannel(ch);
      lobbyChannelRef.current = null;
    }
    if (sb && lobbyId && user) {
      await sb
        .from("arena_lobby_players")
        .delete()
        .eq("lobby_id", lobbyId)
        .eq("user_id", user.id);
    }
    setLobbyId(null);
    setLobbyCode(null);
    setLobbyPlayers([]);
    setLobbyTransport("idle");
    setLobbyNote(null);
    setQrDataUrl(null);
  }

  /** Load the recorded results on this game that can be raced as
   *  ghosts. Only real finished games appear — an empty list means
   *  nobody has finished this game yet. */
  async function loadGhostCandidates() {
    if (!game) return;
    setGhostLoading(true);
    setGhostNote(null);
    const res = await fetchGhostCandidates(game.title, 10);
    setGhostLoading(false);
    if (res.tableMissing) {
      setGhostNote("Ghost Challenges need the leaderboard database update before recorded results can be raced.");
      return;
    }
    setGhostCandidates(res.ghosts);
    if (res.ghosts.length === 0) {
      setGhostNote("Nobody has finished this game yet — play it once, and your own best becomes a ghost to race.");
    }
  }

  /** Race your own best recorded result on this game. */
  async function raceOwnBest() {
    if (!game || !user) return;
    setGhostLoading(true);
    setGhostNote(null);
    const mine = await fetchBestGhostForUser(user.id, game.title);
    setGhostLoading(false);
    if (!mine) {
      setGhostNote("You haven't finished this game yet — play it once first, then race your best.");
      return;
    }
    setGhost(mine);
    setGhostNote(null);
  }

  /** Start sudden-death overtime after a tie: the tied players
   *  answer re-asked tiebreaker questions from the same game until
   *  one of them leads. */
  function startOvertime(finalScores: number[]) {
    if (!game) return;
    const tied = tiedPlayerIndices(finalScores);
    const questions = pickTiebreakerQuestions(game.questions, new Set(), 5);
    if (questions.length === 0) {
      // No questions to break the tie with — the tie stands.
      setOvertimeNote("Tied at the top, and there are no questions left for a tiebreaker — the tie stands.");
      finishGame(finalScores);
      return;
    }
    setOvertime({
      questions,
      qIndex: 0,
      turnIdx: 0,
      tiedPlayers: tied,
      baseScores: finalScores,
      roundScores: Array(playerCount).fill(0),
      selected: null,
    });
    setOvertimeNote(
      `Tied at ${Math.max(...finalScores)} points — sudden death! ${tied.map((i) => `Player ${i + 1}`).join(" and ")} answer tiebreaker questions until one of you leads.`
    );
  }

  /** Answer the current overtime tiebreaker question. */
  function pickOvertime(option: string) {
    if (!overtime || overtime.selected || !game) return;
    const q = overtime.questions[overtime.qIndex];
    if (!q) return;
    const playerIdx = overtime.tiedPlayers[overtime.turnIdx] ?? 0;
    const correct = sameAnswer(option, q.correctAnswer);
    onAnswer?.(correct);
    setOvertime((prev) => {
      if (!prev) return prev;
      const roundScores = [...prev.roundScores];
      if (correct) roundScores[playerIdx] = (roundScores[playerIdx] ?? 0) + q.points;
      return { ...prev, selected: option, roundScores };
    });
    playArenaSound(correct ? "correct" : "wrong", muted);
  }

  /** Advance overtime: next tied player on the same question, or the
   *  next question once everyone has answered — resolving the round
   *  as soon as one tied player leads. */
  function nextOvertime() {
    if (!overtime) return;
    const { tiedPlayers, turnIdx, qIndex, questions, baseScores, roundScores } = overtime;
    if (turnIdx + 1 < tiedPlayers.length) {
      setOvertime({ ...overtime, turnIdx: turnIdx + 1, selected: null });
      return;
    }
    const totals = baseScores.map((s, i) => s + (roundScores[i] ?? 0));
    const winner = resolveSuddenDeathRound(baseScores, roundScores);
    if (winner !== null) {
      setOvertimeNote(`Sudden death — Player ${winner + 1} takes it, ${totals[winner]} to ${Math.max(...tiedPlayers.filter((i) => i !== winner).map((i) => totals[i]))}!`);
      setOvertime(null);
      finishGame(totals);
      return;
    }
    if (qIndex + 1 < questions.length) {
      setOvertime({ ...overtime, qIndex: qIndex + 1, turnIdx: 0, selected: null });
      return;
    }
    setOvertimeNote("Sudden death ran out of tiebreakers with the tie unbroken — the tie stands.");
    setOvertime(null);
    finishGame(totals);
  }

  /** Finish a game: bounty, results callbacks, and the leaderboard
   *  record. `finalScores` is the authoritative score list (wager
   *  and overtime adjustments already applied); the state scores are
   *  synced to it first so the results screen shows the same numbers
   *  that were recorded. */
  function finishGame(finalScores: number[]) {
    if (!game) return;
    setScores(finalScores);
    setFinished(true);
    // Wave 93 milestone: arena win (solo score, or Player 1 tops
    // the table) — pacing-gated invite popup.
    if ((finalScores[0] ?? 0) > 0 && finalScores.every((s2, i) => i === 0 || (finalScores[0] ?? 0) >= s2)) {
      fireInviteMilestone("arena-win", `arena:${game.title}:${Date.now()}`);
    }
    // Bounty Hunter (4+ players): the top scorer holds the bounty.
    // Beating the previous holder's score steals it for DOUBLE bonus
    // points (+100 instead of the usual +50 steal bonus). The new
    // holder is stored per game title for the next round.
    // Never in a relay — a bounty is a prize for beating the other
    // players, and in a relay there are no other players.
    if (bountyMode && playerCount >= 4 && !relayActive) {
      const topIndex = finalScores.reduce((best, s, i) => (s > finalScores[best] ? i : best), 0);
      const topScore = finalScores[topIndex] ?? 0;
      if (bountyHolder && topScore > bountyHolder.score) {
        const bonus = 100;
        setScores((prev) => {
          const next = [...prev];
          next[topIndex] = (next[topIndex] ?? 0) + bonus;
          return next;
        });
        const holder = { playerIndex: topIndex, score: topScore + bonus };
        setBountyHolder(holder);
        // Bounty Hunter XP (Wave 2): the steal's double bonus was
        // in-game points only — no account XP. A steal by Player 1
        // (the signed-in account holder) now also awards ONE
        // correct-answer equivalent of real XP (+10) through the
        // same onAnswer/recordQuestion path every correct answer
        // already uses — exactly once per steal (play-id guard),
        // and only for Player 1: a steal by another local player
        // is their win, not the account holder's. The +100 in-game
        // points stay: in-game score and account XP are separate
        // currencies counted separately, and the +100 is the bounty
        // mechanic itself (the stored target is topScore + 100).
        const steal = bountyStealXp({
          bountyMode,
          playerCount,
          relayActive,
          topIndex,
          holder: bountyHolder,
          topScore,
        });
        let note = `🎯 Player ${topIndex + 1} stole the High-Value Bounty from Player ${bountyHolder.playerIndex + 1} — +${bonus} bonus points (double)!`;
        if (
          steal.award &&
          bountyXpAwardedForRef.current !== playIdRef.current
        ) {
          bountyXpAwardedForRef.current = playIdRef.current;
          onAnswer?.(true);
          note += ` Bounty claimed: +${steal.xp} XP.`;
        }
        setBountyNote(note);
        try {
          window.localStorage.setItem(`studysmart-arena-bounty:${game.title}`, JSON.stringify(holder));
        } catch {
          // Storage unavailable — the bounty just won't persist.
        }
      } else if (!bountyHolder && topScore > 0) {
        const holder = { playerIndex: topIndex, score: topScore };
        setBountyHolder(holder);
        setBountyNote(`🎯 Player ${topIndex + 1} takes the High-Value Bounty (${topScore} pts) — beat it next round to steal it for double bonus points!`);
        try {
          window.localStorage.setItem(`studysmart-arena-bounty:${game.title}`, JSON.stringify(holder));
        } catch {
          // Storage unavailable — the bounty just won't persist.
        }
      } else {
        setBountyNote(null);
      }
    } else {
      setBountyNote(null);
    }
    onGameFinished?.(
      playerStats.reduce((n, s) => n + s.correct, 0),
      playerStats.reduce((n, s) => n + s.answered, 0)
    );
    // Leaderboard: Player 1 is the signed-in account holder (in 1 Player,
    // the only player). Record once per play-through, in the background —
    // a failed save never blocks the results screen.
    // Never in a relay: the team score is not one player's score, so
    // recording it as Player 1's would misrepresent the board. The
    // results screen says so instead of ranking the team.
    const myStats = playerStats[0] ?? {
      correct: 0,
      answered: 0,
      bestStreak: 0,
      bonus: 0,
    };
    const myScore = finalScores[0] ?? 0;
    const title = (game.title || "Battle Arena").slice(0, 200);
    const topic = (templatesSource || guideTopic || "").slice(0, 500);
    if (
      !relayActive &&
      myStats.answered > 0 &&
      game.questions.length > 0 &&
      recordedPlayRef.current !== playIdRef.current
    ) {
      recordedPlayRef.current = playIdRef.current;
      const accuracy = myStats.correct / myStats.answered;
      if (user) {
        setPlacementBusy(true);
        void recordArenaScore({
          user,
          gameTitle: title,
          gameType: game.gameType,
          topic: topic || null,
          mode,
          score: myScore,
          accuracy,
          bestStreak: myStats.bestStreak,
          correct: myStats.correct,
          answered: myStats.answered,
          questionCount: game.questions.length,
          // Weekend Cup: counts toward the player's school total.
          schoolId: mySchoolId,
        }).then(async (saved) => {
          if (!saved) {
            setPlacementBusy(false);
            return;
          }
          const rank = await fetchRank({
            gameTitle: title,
            score: myScore,
            excludeUserId: user.id,
          });
          if (rank !== null) setPlacement({ rank, gameTitle: title });
          setPlacementBusy(false);
        });
      } else {
        // Signed out: the best score stays on this device only.
        recordLocalResult({
          gameTitle: title,
          label: "You",
          score: myScore,
          accuracy,
        });
        setLocalBests(getLocalBests());
      }
      // 2-player / multiplayer: the other local players' scores stay on
      // this device only — a guest name must never appear on the shared
      // board.
      if (playerCount > 1) {
        playerStats.forEach((s, i) => {
          if (i === 0 || s.answered === 0) return;
          recordLocalResult({
            gameTitle: title,
            label: `Player ${i + 1}`,
            score: finalScores[i] ?? 0,
            accuracy: s.correct / s.answered,
          });
        });
        setLocalBests(getLocalBests());
      }
    }
  }

  // Timer for timed games (trivia mode only): counts down once per second.
  // It runs ONLY while the current question is actually on screen and
  // answerable — never while the game is still building/saving (the
  // "Building your game" wait after picking a template, when the game
  // is already set but the player is still watching the spinner), never
  // after the player has answered, and it restarts fresh for every
  // question. Before this fix the interval started on game load, so the
  // first question could time out before the player could answer it.
  // Wave 23 Job C — the Realm adds one more "not on screen yet":
  // the 3D world is a lazily-loaded chunk, so Q1's panel (inside
  // ArenaWorld3D) is not on screen until the world is ready — the
  // timer waits for worldReady there, or Q1 ticks away behind the
  // "Building your 3D world…" fallback.
  // Wave 25 Job B — trivia gets the same "on screen" gate
  // (shouldStartArenaTimer, lib/arenaGenerate.ts): the timer waits
  // for triviaPanelReady, set by the Q1 panel's mount ref — the
  // Dec 9 re-test's "Quiz showdown" Q1 timed out on launch with
  // only `loading` as the gate. The gate is the pure helper so the
  // node tests can pin every branch.
  // Wave 26 Job B — the Realm gets the same panel gate
  // (realmPanelReady): a concept pick opens in the Realm, and the
  // Wave 25 gate left the Realm waiting for its panel in NO mode
  // except 3D's worldReady — the 2D fallback and the "loading"
  // probe state started the timer with no panel check, so the
  // freshly built "Quiz showdown" still arrived at "0s left".
  // Q1 is also scrolled into view the moment its countdown
  // starts: the Realm's question panel sits below a tall board /
  // 3D canvas, so on a short viewport it can sit below the fold
  // while the timer runs — block:"nearest" only scrolls when the
  // panel is actually off-screen, and the play-id guard scrolls
  // once per play-through, never on Q2+.
  // Wave 27 Job B — the panel must be IN the document, not just
  // flagged ready: the ready flags are booleans nothing reset at
  // build start until this wave, so a stale true could start the
  // timer while the fresh game's panel was still behind the
  // "Building your 3D world…" fallback (lazy chunk still loading)
  // — the Dec 9 "Calvin Cycle Showdown" Q1 arriving dead. The
  // flags are now reset at every play-through start (runFullGame,
  // restart, backToTemplates, saved-game load), AND the effect
  // checks the live node: the ref is nulled the moment its panel
  // unmounts and set only when the CURRENT panel mounts, so
  // isConnected proves the question on screen is this game's.
  // A timer that cannot start cannot time out a question the
  // player never saw.
  useEffect(() => {
    if (
      !shouldStartArenaTimer({
        hasGame: !!game,
        playMode,
        timedSeconds,
        selected,
        finished,
        loading,
        arenaWorldMode,
        worldReady,
        triviaPanelReady,
        realmPanelReady,
      })
    )
      return;
    if (!timedSeconds) return;
    const panelNode =
      playMode === "trivia"
        ? triviaPanelNodeRef.current
        : realmPanelNodeRef.current;
    if (!panelNode?.isConnected) return;
    if (current === 0 && q1ScrolledPlayIdRef.current !== playIdRef.current) {
      q1ScrolledPlayIdRef.current = playIdRef.current;
      const node =
        playMode === "trivia"
          ? triviaPanelNodeRef.current
          : realmPanelNodeRef.current;
      node?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
    // A frozen opponent's timer starts 3s late (Freeze power-up).
    const bonus = freezeBonusRef.current;
    freezeBonusRef.current = 0;
    setTimeLeft(timedSeconds + bonus);
    const id = setInterval(() => {
      // Wave 43 S: the 3D stage pause button freezes this timer.
      if (arenaPausedRef.current) return;
      setTimeLeft((prev) => (prev === null ? prev : Math.max(0, prev - 1)));
    }, 1000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game, playMode, current, finished, loading, selected, worldReady, triviaPanelReady, realmPanelReady]);

  // Time ran out on this question: counts as a miss — streak lost, a life lost.
  useEffect(() => {
    if (timeLeft !== 0 || selected || !game || (playMode !== "trivia" && playMode !== "realm") || finished)
      return;
    setTimedOut(true);
    setSelected("__timeout__");
    setLastAward(null);
    if (game) {
      const q = game.questions[current];
      setMisses((prev) => [
        ...prev,
        {
          question: q.question,
          picked: "(time ran out)",
          correctAnswer: q.correctAnswer,
          explanation: q.explanation,
        },
      ]);
    }
    onAnswer?.(false);
    setStreaks((prev) => {
      const next = [...prev];
      next[turn] = 0;
      return next;
    });
    setPlayerStats((prev) =>
      prev.map((s, i) => (i === turn ? { ...s, answered: s.answered + 1 } : s))
    );
    if (livesApply(mode)) setLives((prev) => Math.max(0, prev - 1)); // Wave 85: shared lives never cut a pass-and-play game short
    playArenaSound("wrong", muted);
    // A time-out is a wrong answer for the wager (the final answer
    // was not correct) and for the boss (the boss hits the player).
    lastAnswerCorrectRef.current = false;
    setBossState((prev) => (prev ? applyBossHit(prev) : prev));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timeLeft]);

  // Urgency tick when the timer is almost out.
  useEffect(() => {
    if (
      timeLeft !== null &&
      timeLeft <= 5 &&
      timeLeft > 0 &&
      !selected &&
      game &&
      (playMode === "trivia" || playMode === "realm") &&
      !finished
    ) {
      playArenaSound("tick", muted);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timeLeft]);

  // Win fanfare when the game ends on a strong performance.
  useEffect(() => {
    if (!finished || !game) return;
    const top = playerStats.reduce(
      (best, s) => Math.max(best, s.answered ? s.correct / s.answered : 0),
      0
    );
    if (top >= 0.7) playArenaSound("win", muted);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finished]);

  // Wave 83: bank leftover coins to the pet store wallet at game end.
  useEffect(() => {
    if (!finished || !game || coinBankedRef.current) return;
    if (playMode !== "trivia" && playMode !== "realm") return;
    coinBankedRef.current = true;
    const coins = economy.coins;
    if (!user?.id) {
      if (coins > 0) setBankedNote(`🪙 ${coins} coins earned — sign in so they bank into your pet's store.`);
      return;
    }
    if (coins <= 0) return;
    const key = coinGameKeyRef.current || `arena-${game.title}-${coins}-${playerStats[0]?.answered ?? 0}`;
    bankCoins(user.id, coins, key).then(({ banked, state }) => {
      if (banked > 0) {
        setBankedNote(`🪙 ${banked} Arena Coins banked to your pet's store — balance ${state.balance}. Spend them in My Pet.`);
      }
    }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finished]);

  function pick(option: string) {
    if (selected || !game) return;
    const q = game.questions[current];
    setSelected(option);
    // Normalized comparison: the stored correct answer and the option
    // the player tapped can differ in case/punctuation/whitespace
    // (and older saved games were never repaired), so an exact string
    // match would mark a right answer wrong.
    if (sameAnswer(option, q.correctAnswer)) {
      onAnswer?.(true);
      lastAnswerCorrectRef.current = true;
      // Points scale with speed (up to +50% of the base for a fast answer)
      // and streaks pay a combo bonus: 3 in a row = +25, 4 = +50, and so on.
      // The formula lives in correctAnswerAward (lib/arenaGenerate) so
      // trivia and Spot the Lie score identically.
      const speedBonus =
        timedSeconds && timeLeft !== null
          ? Math.round(q.points * 0.5 * (timeLeft / timedSeconds))
          : 0;
      const newStreak = (streaks[turn] ?? 0) + 1;
      // Double Points Shield: the next correct answer scores double.
      const shield = shieldActive;
      if (shield) setShieldActive(false);
      const { total, comboBonus } = correctAnswerAward({
        basePoints: q.points,
        speedBonus,
        streakAfter: newStreak,
        shieldActive: shield,
      });
      // Every 3-in-a-row streak unlocks a mystery-box power-up.
      if (newStreak % 3 === 0) {
        const kinds: PowerUpKind[] = ["freeze", "fifty", "shield"];
        const kind = kinds[Math.floor(Math.random() * kinds.length)];
        setPowerUps((prev) => [...prev, kind]);
      }
      // Power-up tile (Wave 9, item 4; Wave 22 Job C): a correct
      // answer on a power-up tile earns that tile's power-up — in
      // the Realm AND in classic trivia, which labels the same
      // tiles. The old "Trivia has no board, so it never grants
      // one" left the classic game handing out power-ups only on
      // 3-streaks while the 3D game also granted them on tiles
      // 5/10/15…; the label below would have promised a power-up
      // trivia never gave.
      if (playMode === "realm" || playMode === "trivia") {
        const tileKind = powerUpTileKind(current);
        if (tileKind) setPowerUps((prev) => [...prev, tileKind]);
      }
      setLastAward({ base: q.points, speed: speedBonus, combo: comboBonus, total });
      // Wave 57 Gimkit economy: correct answers earn Arena Coins.
      const earnedCoins = coinsForCorrect({
        speedFraction: timedSeconds && timeLeft !== null ? timeLeft / timedSeconds : 0,
        streakAfter: newStreak,
        multiplierLevel: economy.multiplierLevel,
      });
      setLastCoins(earnedCoins);
      setEconomy((prev) => applyCorrect(prev, earnedCoins));
      // Boss Battle: a correct answer damages the boss — more with a
      // longer streak (10 base + 2 per streak step past the first).
      setBossState((prev) =>
        prev ? applyBossCorrectAnswer(prev, newStreak) : prev
      );
      setScores((prev) => {
        const next = [...prev];
        next[turn] += total;
        return next;
      });
      setStreaks((prev) => {
        const next = [...prev];
        next[turn] = newStreak;
        return next;
      });
      setPlayerStats((prev) =>
        prev.map((s, i) =>
          i === turn
            ? {
                ...s,
                correct: s.correct + 1,
                answered: s.answered + 1,
                bestStreak: Math.max(s.bestStreak, newStreak),
                bonus: s.bonus + speedBonus + comboBonus,
              }
            : s
        )
      );
      playArenaSound("correct", muted);
    } else {
      // A miss breaks the streak and costs a life.
      onAnswer?.(false);
      lastAnswerCorrectRef.current = false;
      // Boss Battle: a wrong answer lets the boss hit the player.
      setBossState((prev) => (prev ? applyBossHit(prev) : prev));
      setMisses((prev) => [
        ...prev,
        {
          question: q.question,
          picked: option,
          correctAnswer: q.correctAnswer,
          explanation: q.explanation,
        },
      ]);
      setLastAward(null);
      const wrongEconomy = applyWrong(economy);
      setEconomy(wrongEconomy.state);
      setLastCoins(wrongEconomy.coinsLost > 0 ? -wrongEconomy.coinsLost : 0);
      if (wrongEconomy.streakProtected) {
        setShopNote("🛡️ Streak Insurance used — your streak survives!");
      }
      if (!wrongEconomy.streakProtected) {
        setStreaks((prev) => {
          const next = [...prev];
          next[turn] = 0;
          return next;
        });
      }
      setPlayerStats((prev) =>
        prev.map((s, i) =>
          i === turn ? { ...s, answered: s.answered + 1 } : s
        )
      );
      if (livesApply(mode)) setLives((prev) => Math.max(0, prev - 1)); // Wave 85: shared lives never cut a pass-and-play game short
      playArenaSound("wrong", muted);
    }
  }

  /** Open the AI Tutor on the current question's miss — shared by
   *  the trivia block and the Realm, so a wrong answer gets the same
   *  explanation either way. */
  function openTutorForCurrentMiss() {
    if (!game || !selected || selected === "__timeout__") return;
    const q = game.questions[current];
    if (!q || sameAnswer(selected, q.correctAnswer)) return;
    setTutorContext(
      `In a Battle Arena game titled "${game.title}", the question was: "${q.question}". The options were: ${q.options.join("; ")}. The correct answer is "${q.correctAnswer}" but the player chose "${selected}". Explain why the chosen answer is wrong and why the correct answer is right.`
    );
    setTutorOpen(true);
  }

  /** Use a mystery-box power-up (Batch 4, B3). Freeze needs an
   *  opponent (2+ players) — in solo play the button is disabled. */
  function buyFromShop(id: ArenaShopItemId) {
    const result = buyShopItem(economy, id);
    if (!result.ok) { setShopNote(result.error); return; }
    setEconomy(result.state);
    if (id === "fifty" && game && !selected) {
      const q = game.questions[current];
      const wrong = q.options.filter((o) => !sameAnswer(o, q.correctAnswer));
      setRemovedOptions(wrong.slice(0, 2));
      setShopNote("50/50 used — two wrong options removed.");
    } else if (id === "time-bank") {
      setTimeLeft((t) => (t === null ? t : t + 10));
      setShopNote("⏱️ +10 seconds added to this question.");
    } else if (id === "multiplier") {
      setShopNote(`🪙 Coin Multiplier upgraded to ×${result.state.multiplierLevel} — every correct answer now earns more.`);
    } else {
      setShopNote("🛡️ Streak Insurance armed — your next miss keeps the streak.");
    }
  }

  /** Wave 86: apply a dropdown game type — player mode and the
   *  type's flags. This replaces the scattered type pickers. */
  function applyGameType(id: ArenaGameTypeId) {
    const t = arenaGameType(id);
    setGameType(id);
    setMode(t.playerMode);
    setPlayerCountOverride(null);
    setBossEnabled(id === "boss");
    setBountyMode(id === "bounty");
    setRelayEnabled(id === "relay");
    blitzAfterGenerateRef.current = id === "blitz";
    lieAfterGenerateRef.current = id === "spot-the-lie";
    playModeAfterGenerateRef.current = t.opensIn ?? null;
  }

  /** Wave 86 flow step 1->2: type + topic -> generated game ideas
   *  of that type. Dedicated types route to their own screens. */
  function generateIdeasForType() {
    const t = arenaGameType(gameType);
    if (t.route === "dedicated") {
      if (gameType === "tournament") { setShowTournament(true); setArenaTab("boards"); }
      else setArenaTab("modes");
      return;
    }
    const source = topic.trim() ? topic : guideContent ?? topic;
    void generateConcepts(source);
  }

  function pickArenaMode(pickMode: ArenaModePick) {
    // Mode cards now just set the dropdown type (one home for types).
    applyGameType(pickMode);
    const t = arenaGameType(pickMode);
    if (t.route === "dedicated") {
      if (pickMode === "tournament") { setShowTournament(true); setArenaTab("boards"); }
      else setArenaTab("modes");
      return;
    }
    setArenaTab("generate");
    setArenaScreen("options");
  }

  function usePowerUp(kind: PowerUpKind) {
    if (!game || selected || !powerUps.includes(kind)) return;
    if (kind === "freeze" && playerCount < 2) return;
    setPowerUps((prev) => {
      const idx = prev.indexOf(kind);
      if (idx === -1) return prev;
      const next = [...prev];
      next.splice(idx, 1);
      return next;
    });
    if (kind === "fifty") {
      const q = game.questions[current];
      const wrong = q.options.filter((o) => !sameAnswer(o, q.correctAnswer));
      setRemovedOptions(wrong.slice(0, 2));
    } else if (kind === "freeze") {
      // The next question's timer (the opponent's turn) starts 3s late.
      freezeBonusRef.current = 3;
    } else if (kind === "shield") {
      setShieldActive(true);
    }
  }

  function nextQuestion() {
    if (!game) return;
    setTimedOut(false);
    setLastAward(null);
    setRemovedOptions([]);
    const isLast = current + 1 >= game.questions.length || lives <= 0;
    // Wager Mode settles first: a bet placed on the final round pays
    // out whether the game ends on questions, lives, or a boss defeat.
    // Never in a relay — a wager is a bet on your own score against
    // the other players, and in a relay the score belongs to the team.
    let finalScores = [...scores];
    if (isLast && wagerPlaced && wagerBet > 0 && !relayActive) {
      const settled = applyWager(
        finalScores[turn] ?? 0,
        wagerBet,
        lastAnswerCorrectRef.current === true
      );
      finalScores = [...finalScores];
      finalScores[turn] = settled.points;
      setWagerResult({ bet: wagerBet, delta: settled.delta });
      setWagerBet(0);
      setWagerPlaced(false);
    }
    // Boss battle: the game ends the moment the boss hits 0 HP (you
    // win) or your HP hits 0 (the boss wins) — checked on Next, after
    // the answer that dealt the damage.
    if (bossState && (isBossDefeated(bossState) || isPlayerDefeated(bossState))) {
      setBossOutcome(isBossDefeated(bossState) ? "won" : "lost");
      finishGame(finalScores);
      return;
    }
    if (isLast) {
      // Sudden Death: a tie at the top with 2+ players goes to
      // overtime tiebreaker questions instead of ending the game.
      // Never in a relay — there is one team score, nothing to tie.
      if (playerCount > 1 && isTie(finalScores) && !relayActive) {
        startOvertime(finalScores);
        return;
      }
      finishGame(finalScores);
    } else {
      setCurrent(current + 1);
      setSelected(null);
      if (relayActive && relayRoster) {
        // Co-Op Relay handoff: the turn passes explicitly to the
        // next teammate in roster order (wrapping to the first),
        // and the banner names them — never a silent switch. The
        // per-question timer already restarted for the new question
        // (the existing timer effect), so a turn that times out
        // counts as a miss for that teammate and still passes on.
        const nextIdx = nextRelayTurnIndex(turn, relayRoster.length);
        setTurn(nextIdx);
        setRelayHandoff(relayHandoffMessage(relayRoster[nextIdx]));
      } else {
        setTurn((t) => (t + 1) % playerCount);
      }
    }
  }

  /**
   * Generate one Spot the Lie round: five statements from the guide's
   * real content via /api/guide-extra kind "spot-the-lie" — the SAME
   * kind and call shape GuideExtras uses (plain fetch, same body).
   * The source is the guide first, then the topic/notes the game was
   * built from, then the game's own questions + answers. `sourceGame`
   * / `sourceText` let the setup launch generate with the fresh game
   * before the state has caught up. A malformed reply (not 5
   * statements, not exactly 1 lie) is refused honestly — never played.
   */
  async function generateLieRound(sourceGame?: GameData, sourceText?: string) {
    const g = sourceGame ?? game;
    if (!g || lieLoading) return;
    const source = lieRoundSourceText({
      guideContent,
      topicOrNotes: sourceText ?? templatesSource ?? topic,
      gameQuestions: g.questions,
    });
    if (!source) {
      setLieError(
        "There is no guide or game content to build statements from — generate a game from a guide or topic first."
      );
      return;
    }
    setLieLoading(true);
    setLieError(null);
    setLieGuess(null);
    setLieStatements(null);
    try {
      const res = await fetch("/api/guide-extra", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          buildSpotTheLieRequest({
            guideText: source,
            ageTier: ageTierForEducationLevel(arenaEducation),
          })
        ),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          typeof (data as { error?: unknown })?.error === "string"
            ? (data as { error: string }).error
            : "The generator could not respond."
        );
      }
      const { round, problems } = validateSpotTheLieRound(data);
      if (!round) {
        throw new Error(
          problems[0] ??
            "The generator did not return five statements with one lie."
        );
      }
      setLieStatements(round.statements);
    } catch (e) {
      setLieError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setLieLoading(false);
    }
  }

  /**
   * Pick the lie: the same scoring path as a correct trivia answer
   * in pick() — onAnswer (the +10 XP path), the shared
   * correctAnswerAward formula (base 100, no speed bonus — no timer
   * in a lie round — streak combo, shield doubling), streak and
   * player stats, a power-up every 3-in-a-row streak. A wrong pick
   * is a miss exactly like a wrong trivia answer: onAnswer(false),
   * streak reset, a life lost, and the lie recorded in the misses
   * for "Review your misses". Boss battles are trivia-only: a lie
   * pick does not damage the boss or let it hit you.
   */
  function pickLie(index: number) {
    if (lieGuess !== null || !lieStatements || !game) return;
    const picked = lieStatements[index];
    if (!picked) return;
    setLieGuess(index);
    const lie = lieStatements.find((s) => s.isLie);
    if (picked.isLie) {
      onAnswer?.(true);
      const newStreak = (streaks[turn] ?? 0) + 1;
      const shield = shieldActive;
      if (shield) setShieldActive(false);
      const award = correctAnswerAward({
        basePoints: SPOT_THE_LIE_BASE_POINTS,
        streakAfter: newStreak,
        shieldActive: shield,
      });
      // Every 3-in-a-row streak unlocks a mystery-box power-up.
      if (newStreak % 3 === 0) {
        const kinds: PowerUpKind[] = ["freeze", "fifty", "shield"];
        const kind = kinds[Math.floor(Math.random() * kinds.length)];
        setPowerUps((prev) => [...prev, kind]);
      }
      setLastAward({
        base: SPOT_THE_LIE_BASE_POINTS,
        speed: 0,
        combo: award.comboBonus,
        total: award.total,
      });
      setScores((prev) => {
        const next = [...prev];
        next[turn] = (next[turn] ?? 0) + award.total;
        return next;
      });
      setStreaks((prev) => {
        const next = [...prev];
        next[turn] = newStreak;
        return next;
      });
      setPlayerStats((prev) =>
        prev.map((s, i) =>
          i === turn
            ? {
                ...s,
                correct: s.correct + 1,
                answered: s.answered + 1,
                bestStreak: Math.max(s.bestStreak, newStreak),
                bonus: s.bonus + award.comboBonus,
              }
            : s
        )
      );
      playArenaSound("correct", muted);
    } else {
      onAnswer?.(false);
      setMisses((prev) => [
        ...prev,
        {
          question: "Spot the Lie — which statement is false?",
          picked: picked.text,
          correctAnswer: lie?.text ?? "",
          explanation: lie?.why ?? "",
        },
      ]);
      setLastAward(null);
      setStreaks((prev) => {
        const next = [...prev];
        next[turn] = 0;
        return next;
      });
      setPlayerStats((prev) =>
        prev.map((s, i) =>
          i === turn ? { ...s, answered: s.answered + 1 } : s
        )
      );
      if (livesApply(mode)) setLives((prev) => Math.max(0, prev - 1)); // Wave 85: shared lives never cut a pass-and-play game short
      playArenaSound("wrong", muted);
    }
  }

  /** Next lie round: the turn passes exactly as nextQuestion passes
   *  it (relay roster order in a relay, round-robin otherwise), then
   *  a fresh set of five statements is generated. */
  function nextLieRound() {
    if (!game) return;
    setLieGuess(null);
    setLieStatements(null);
    setLieError(null);
    if (relayActive && relayRoster) {
      const nextIdx = nextRelayTurnIndex(turn, relayRoster.length);
      setTurn(nextIdx);
      setRelayHandoff(relayHandoffMessage(relayRoster[nextIdx]));
    } else {
      setTurn((t) => (t + 1) % playerCount);
    }
    void generateLieRound();
  }

  function replayGame() {
    if (!game) return;
    // A replay re-runs the same relay with the same team — the
    // roster (and its size) carries over, the scores reset.
    resetPlayState(relayRoster ? relayRoster.length : playerCount);
    setRelayHandoff(
      relayRoster ? relayHandoffMessage(relayRoster[0]) : null
    );
    // Wave 35 Job D: a replay mounts a fresh world/panel — the
    // readiness flags reset and the countdown is NOT pre-set, so
    // Q1's timer cannot run (or expire) while the 3D world is
    // still behind "Building your 3D world…". The timer effect
    // sets the full value once its gate passes.
    setWorldReady(false);
    setTriviaPanelReady(false);
    setRealmPanelReady(false);
    setTimeLeft(null);
  }

  function restart() {
    arenaPausedRef.current = false;
    setRealmPaused(false);
    setLiveLaunch(null);
    setLiveJoin(null);
    setRoyaleSoloOpen(false);
    liveChoiceRef.current = null;
    setGame(null);
    setWorldReady(false);
    // Wave 27 Job B — back to setup is a new play-through: the
    // panel-ready flags reset with the world (see runFullGame —
    // a stale true here would start the next game's Q1 timer
    // before its panel mounts).
    setTriviaPanelReady(false);
    setRealmPanelReady(false);
    setGhost(null);
    setGhostCandidates([]);
    setGhostNote(null);
    // A new game starts relay-free — Relay is re-armed from the
    // setup toggle when the next game is generated.
    setRelayRoster(null);
    setRelayHandoff(null);
    setTemplates(null);
    setChosenTemplate(null);
    setTemplatesError(null);
    // Wave 9, item 4: a new game also starts concept-free and
    // single-player — the next flow picks its own concept and count.
    setConcepts(null);
    setChosenConcept(null);
    setConceptsError(null);
    setPlayerCountOverride(null);
    setFeedbackOpen(false);
    setError(null);
    setGameSavedNote(null);
    setSavedGameRowId(null);
    setGamePublished(false);
    setPublishNote(null);
    resetPlayState(1);
    setTimeLeft(null);
  }

  function pickMatch(frontIdx: number | null, backIdx: number | null) {
    if (matchingCards.length === 0) return;
    if (frontIdx !== null) setPickedFront(frontIdx);
    if (backIdx !== null) setPickedBack(backIdx);
    const f = frontIdx !== null ? frontIdx : pickedFront;
    const b = backIdx !== null ? backIdx : pickedBack;
    if (f === null || b === null) return;
    const backEntry = shuffledBacks[b];
    if (backEntry && backEntry.index === f) {
      setMatched((prev) => new Set([...prev, f]));
      setMatchScore((s) => s + 100);
      setMatchMessage("Match! Nice work.");
      playArenaSound("match", muted);
    } else {
      setMatchMessage("Not a match — try again.");
      playArenaSound("wrong", muted);
    }
    setPickedFront(null);
    setPickedBack(null);
  }

  const question = game?.questions[current];
  /** The sudden-death tiebreaker question on screen (if any). */
  const overtimeQuestion = overtime
    ? overtime.questions[overtime.qIndex]
    : undefined;
  const cards = game?.cards ?? [];
  const matchDone =
    matchingCards.length > 0 && matched.size === matchingCards.length;
  const rankedPlayers = playerStats
    .map((s, i) => ({
      player: i + 1,
      score: scores[i] ?? 0,
      ...s,
      accuracy: s.answered ? s.correct / s.answered : 0,
    }))
    .sort((a, b) => b.score - a.score);
  const showConfetti = finished && (rankedPlayers[0]?.accuracy ?? 0) >= 0.7;
  // Signed-out player's best on this device for the arena being viewed.
  const signedOutArenaBest =
    !user && boardTab === "arena" && boardGameTitle
      ? getLocalBestForArena(boardGameTitle)
      : null;
  /** Wave 43 D3: live-room display name (nickname filter applies). */
  const liveDisplayName = safeDisplayName(
    (user?.user_metadata?.display_name as string | undefined) ||
      (user?.user_metadata?.username as string | undefined) ||
      "Player"
  );
  const liveActive = liveLaunch !== null || liveJoin !== null || royaleSoloOpen;
  // Wave 86: the final game is ALWAYS full screen — a full-viewport
  // overlay the moment a game is live, plus the Fullscreen API when
  // the browser allows it (async generation can outlive the click's
  // transient activation, so the overlay is the guarantee and the
  // API is the upgrade; the header button re-requests in-gesture).
  const fullscreenActive = arenaFullscreenActive({ hasGame: !!game, liveActive });
  useEffect(() => {
    const onChange = () => setNativeFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);
  useEffect(() => {
    if (!fullscreenActive) return;
    const el = arenaRootRef.current;
    if (el && !document.fullscreenElement) {
      el.requestFullscreen?.().catch(() => { /* overlay fallback */ });
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || document.fullscreenElement) return;
      const target = e.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      restart();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fullscreenActive]);

  return (
    <div
      ref={arenaRootRef}
      className={
        fullscreenActive
          ? "fixed inset-0 z-[90] overflow-y-auto bg-white p-4 dark:bg-ink-950 sm:p-6"
          : "card p-5 sm:p-6"
      }
    >
      <div className="flex items-start gap-2 sm:items-center">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-accent-400 to-accent-600 text-white shadow-glow">
          <Trophy className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-xl font-extrabold tracking-tight">Battle Arena</h2>
          <p className="text-sm leading-relaxed text-ink-400">
            Pick a game type in the dropdown and a topic, generate game ideas, choose one — then play the full game full screen, with every question you asked for (any number up to {MAX_ARENA_QUESTIONS}).
          </p>
        </div>
        {fullscreenActive && (
          <>
            <button
              type="button"
              onClick={() => {
                if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
                else arenaRootRef.current?.requestFullscreen?.().catch(() => {});
              }}
              className="btn-ghost ml-auto inline-flex min-h-11 shrink-0 items-center gap-1.5"
              aria-label={nativeFullscreen ? "Exit full screen" : "Enter full screen"}
            >
              {nativeFullscreen ? <Minimize className="h-4 w-4" /> : <Maximize className="h-4 w-4" />}
              <span className="hidden sm:inline">{nativeFullscreen ? "Exit full screen" : "Full screen"}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
                restart();
              }}
              className="btn-ghost inline-flex min-h-11 shrink-0 items-center gap-1.5"
              aria-label="Exit game"
            >
              <X className="h-4 w-4" /> <span className="hidden sm:inline">Exit game</span>
            </button>
          </>
        )}
        <button
          type="button"
          onClick={() => setMuted((m) => !m)}
          className="btn-ghost ml-auto inline-flex min-h-11 shrink-0 items-center gap-1.5"
          aria-label={muted ? "Turn sound on" : "Mute sound"}
          title={muted ? "Turn sound on" : "Mute sound"}
        >
          {muted ? (
            <VolumeX className="h-4 w-4" />
          ) : (
            <Volume2 className="h-4 w-4" />
          )}
          <span className="hidden sm:inline">{muted ? "Muted" : "Sound"}</span>
        </button>
      </div>

      {liveLaunch &&
        (liveLaunch.band === "solo" && liveLaunch.kind === "realm" ? (
          <ArenaSoloRealm
            launch={liveLaunch}
            displayName={liveDisplayName}
            onExit={restart}
            onAnswer={onAnswer}
          />
        ) : (
          <ArenaLiveRoom
            launch={liveLaunch}
            displayName={liveDisplayName}
            onExit={restart}
            onAnswer={onAnswer}
          />
        ))}
      {liveJoin && !liveLaunch && (
        <ArenaLiveRoom
          joinCode={liveJoin.code}
          displayName={liveJoin.nickname || liveDisplayName}
          onExit={restart}
          onAnswer={onAnswer}
        />
      )}
      {royaleSoloOpen && !liveLaunch && !liveJoin && (
        <ArenaRoyaleSolo
          topic={royaleTopic || topic || guideTopic || "General knowledge"}
          sourceText={guideContent}
          displayName={liveDisplayName}
          ageTier={arenaAgeTier}
          onExit={() => setRoyaleSoloOpen(false)}
        />
      )}

      {!liveActive && !game && !loading && !templates && !templatesLoading && !concepts && !conceptsLoading && (
        <div className="mt-4 space-y-3">
          {arenaScreen === "home" && (<ArenaOrganizer
            tab={arenaTab}
            onTab={(t) => { setArenaTab(t); setArenaScreen(t === "generate" ? "options" : t === "join" ? "join" : "home"); }}
            onJoin={() => { setArenaTab("join"); setArenaScreen("join"); }}
            topic={topic}
            onTopic={setTopic}
            questionCount={gameLength}
            canGenerate={canGenerateGame({ topic, imageCount: arenaImages.length }) || !!guideContent}
            onGenerate={generateIdeasForType}
            onPickMode={pickArenaMode}
            gameType={gameType}
            onGameType={applyGameType}
          />)}
          {arenaScreen !== "home" && (
            <div className="rounded-3xl border border-ink-100 bg-white p-4 shadow-sm sm:p-5">
              <button type="button" onClick={() => setArenaScreen("home")} className="btn-secondary px-3 py-1.5 text-sm">
                ← Back to Battle Arena
              </button>
              {arenaScreen === "join" ? (
                <>
                  <h3 className="mt-3 text-xl font-black tracking-tight">Join Battle Arena</h3>
                  <p className="mt-1 text-sm text-ink-500">Enter a battle code or scan a QR — you play the same game, live, on your own screen.</p>
                </>
              ) : (
                <>
                  <p className="mt-3 text-xs font-black uppercase tracking-[0.18em] text-brand-600">Generate a Battle Arena</p>
                  <h3 className="mt-1 text-xl font-black tracking-tight">{arenaGameType(gameType).name}</h3>
                  <p className="mt-1 text-sm text-ink-500">{arenaGameType(gameType).desc} Add your topic or material and options below — then you get three game options to pick from, and the one you choose is built in full and opens full screen.</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {arenaTypePipeline(gameType).options.map((o) => (
                      <label key={o.key} className="text-sm font-bold text-ink-700">
                        {o.label}
                        <select
                          value={typeOptions[o.key] ?? o.defaultChoice}
                          onChange={(e) => setTypeOptions((prev) => ({ ...prev, [o.key]: e.target.value }))}
                          aria-label={o.label}
                          className="input ml-2 py-1.5"
                        >
                          {o.choices.map((c) => (<option key={c} value={c}>{c}</option>))}
                        </select>
                      </label>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
          {/* Wave 43 D3 — Enter Battle Code + Scan QR, prominent at
              the top of the Arena landing. */}
          {arenaScreen === "join" && (<ArenaJoinCard
            defaultName={liveDisplayName}
            signedIn={!!user}
            onJoin={(code, nickname) => setLiveJoin({ code, nickname })}
          />)}
          {/* Wave 43 K — Endless Royale hub card: multiplayer room
              (host-authoritative, battle code) or solo vs AI. */}
          {arenaScreen === "home" && arenaTab === "modes" && (<div className="rounded-2xl border border-rose-200 bg-gradient-to-br from-rose-50 to-amber-50 p-4">
            <h3 className="flex items-center gap-2 text-base font-extrabold tracking-tight">
              <Swords className="h-5 w-5 text-rose-600" /> Endless Royale
            </h3>
            <p className="mt-1 text-sm text-ink-600">
              3 Hearts each, wrong answers cost a Heart, last one
              standing is the Final Champion. Eliminated players
              spectate and cheer.
            </p>
            <div className="mt-3 flex flex-wrap items-end gap-2">
              <label className="min-w-44 flex-1">
                <span className="text-xs font-bold uppercase tracking-wide text-ink-400">
                  Royale topic
                </span>
                <input
                  value={royaleTopic}
                  onChange={(e) => setRoyaleTopic(e.target.value)}
                  placeholder={guideTopic || topic || "e.g. Photosynthesis"}
                  aria-label="Royale topic"
                  className="input mt-1 w-full"
                />
              </label>
              <button
                type="button"
                onClick={createRoyaleRoom}
                disabled={loading}
                className="btn-primary disabled:opacity-50"
                title="Build 30 questions and open a Royale room — share the battle code so real players can join."
              >
                <Users className="h-4 w-4" /> Create Royale room
              </button>
              <button
                type="button"
                onClick={() => setRoyaleSoloOpen(true)}
                className="btn-secondary"
                title="Play Royale against labelled AI opponents with an endless question stream."
              >
                <Play className="h-4 w-4" /> Solo vs AI
              </button>
            </div>
          </div>)}
          {/* Wave 43 Job J — Infinite Practice Endless Mode quick-start
              (topic + Survival/Chill Zen) at the top of the Arena hub.
              Self-contained in components/InfinitePractice.tsx; uses
              the guide material / uploaded notes already loaded here. */}
          {arenaScreen === "home" && arenaTab === "modes" && (<><div id="infinite-practice" /><InfinitePracticeQuickStart
            guideTopic={guideTopic}
            guideContent={guideContent}
            uploadedText={arenaFiles
              .map((f) => f.text)
              .join("\n\n")
              .slice(0, 12000)}
            userId={user?.id ?? null}
            ageTier={arenaAgeTier}
          /></>)}
          {/* Wave 26 Job B — Your saved games: every arena game
              the account built is saved automatically, and this
              list opens one back into the Arena (a saved game's Q1
              plays from here). It loads fresh on every Arena visit
              (see loadSavedGames), so it is there on the second
              visit exactly as on the first. */}
          {arenaScreen === "home" && arenaTab === "boards" && onOpenSavedGame && user && (
            <div>
              <p className="text-xs font-bold uppercase tracking-wide text-ink-400">
                Your saved games
              </p>
              {savedGamesLoading ? (
                <p className="mt-2 flex items-center gap-2 text-sm text-ink-400">
                  <Loader2 className="h-4 w-4 animate-spin" /> Loading your
                  saved games…
                </p>
              ) : savedGamesError ? (
                <p className="mt-2 text-sm text-ink-500">
                  {savedGamesError}{" "}
                  <button
                    type="button"
                    onClick={() => void loadSavedGames()}
                    className="font-bold text-brand-600 underline"
                  >
                    Retry
                  </button>
                </p>
              ) : savedGames.length === 0 ? (
                <p className="mt-2 text-sm text-ink-400">
                  No saved games yet — build one and it saves here
                  automatically, then open it anytime.
                </p>
              ) : (
                <ul className="mt-2 space-y-2">
                  {savedGames.map((row) => {
                    const gameTitle =
                      typeof (row.game as { title?: unknown } | null)
                        ?.title === "string" &&
                      (
                        (row.game as { title?: string }).title ?? ""
                      ).trim()
                        ? (row.game as { title: string }).title
                        : row.topic;
                    const savedDate = (() => {
                      const d = new Date(row.created_at);
                      return Number.isNaN(d.getTime())
                        ? null
                        : d.toLocaleDateString(undefined, {
                            month: "short",
                            day: "numeric",
                            year: "numeric",
                          });
                    })();
                    return (
                      <li
                        key={row.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-ink-100 bg-white px-3 py-2"
                      >
                        <AutoCover
                          src={resolveItemImage({ title: row.topic, subject: row.subject_tag ?? undefined, kind: "arena", storedCover: row.cover_image_url })}
                          fallbackSrc={generateItemCover({ title: row.topic, subject: (row.subject_tag as never) ?? "Science", kind: "arena" })}
                          className="!h-[45px] !w-[72px]"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-bold text-ink-900">
                            {gameTitle}
                          </span>
                          <span className="block truncate text-xs text-ink-400">
                            Battle Arena game · {row.topic}
                            {savedDate ? ` · ${savedDate}` : ""}
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            onOpenSavedGame(
                              row.game as unknown as GameData,
                              row.topic
                            )
                          }
                          className="btn-secondary shrink-0 px-3 py-1.5 text-sm"
                        >
                          <Play className="h-4 w-4" /> Open
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
          {arenaScreen === "options" && (<>
          <p className="text-xs font-bold uppercase tracking-wide text-ink-400">
            Step 1 of 3 — Your material &amp; question count
          </p>
          {guideContent && (
            <div className="rounded-2xl bg-gradient-to-br from-brand-50 to-accent-50 p-4 ring-1 ring-inset ring-brand-100">
              <p className="text-sm font-bold text-brand-800">
                Play a game from this study guide
                {guideTopic ? ` — ${guideTopic}` : ""}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-brand-700">
                The AI builds the full {gameLength}-question game straight
                from this guide — every mode (trivia, matching,
                flashcards, Blitz, Spot the Lie) plays from the same generated set.
              </p>
              <button
                type="button"
                onClick={() =>
                  askPlayerCountForGuide({ kind: "full", source: guideContent })
                }
                className="btn-primary mt-3"
                title="First pick how many people are playing, then the game builds from this guide."
              >
                <Play className="h-4 w-4" /> Generate Guide Game
              </button>
              {/* Build a game realm from this guide (Wave 9, item 4):
                  dream up concepts first, then build the full realm
                  for the one picked. The player-count prompt comes
                  first here too — the realm is built for that many
                  players. */}
              <button
                type="button"
                onClick={() =>
                  askPlayerCountForGuide({
                    kind: "concepts",
                    source: guideContent,
                  })
                }
                className="btn-primary mt-3"
                title="Dream up a few fun game ideas from this guide, pick your favourite, and play it as a full game realm."
              >
                <Sparkles className="h-4 w-4" /> Build a game realm
              </button>
              {/* Spot the Lie setup launch (Wave 2) — mirrors the
                  60-Second Blitz launch below: builds the same full
                  game from this guide, then opens it straight in the
                  lie round (five statements from the guide, one lie). */}
              <button
                type="button"
                onClick={() => {
                  lieAfterGenerateRef.current = true;
                  blitzAfterGenerateRef.current = false;
                  void generateFullGame(guideContent);
                }}
                className="btn-secondary mt-3"
                title="Generate a classic game from this guide and jump straight into a Spot the Lie round — five statements from the guide, one is a lie."
              >
                <Swords className="h-4 w-4" /> Spot the Lie
              </button>
            </div>
          )}
          {/* Same generation options as a study guide — all optional,
              nothing pre-selected. Each one changes the game: level sets
              the difficulty, test timing sets the focus, study time sets
              the pace (and suggests the length), files add your own
              material, and the toggles choose trivia questions and/or
              flashcard & matching cards. */}
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label
                htmlFor="arena-education"
                className="text-sm font-bold tracking-tight text-ink-900"
              >
                Education level
              </label>
              <select
                id="arena-education"
                value={arenaEducation}
                onChange={(e) => setArenaEducation(e.target.value)}
                className="input mt-1.5"
              >
                <option value="" disabled>
                  Choose your level…
                </option>
                <option value="Elementary School">Elementary School</option>
                <option value="Middle School">Middle School</option>
                <option value="High School">High School</option>
                <option value="College / University">
                  College / University
                </option>
                <option value="Adult learning">Adult learning</option>
              </select>
              <p className="mt-1 text-xs leading-relaxed text-ink-400">
                College games are harder than elementary ones.
              </p>
            </div>
            <div>
              <label
                htmlFor="arena-test-timing"
                className="text-sm font-bold tracking-tight text-ink-900"
              >
                When is your test?
              </label>
              <select
                id="arena-test-timing"
                value={arenaTestTiming}
                onChange={(e) => setArenaTestTiming(e.target.value)}
                className="input mt-1.5"
              >
                <option value="" disabled>
                  Choose when your test is…
                </option>
                <option value="Today">Today</option>
                <option value="Tomorrow">Tomorrow</option>
                <option value="In 2–3 days">In 2–3 days</option>
                <option value="In a week">In a week</option>
                <option value="In 2+ weeks">In 2+ weeks</option>
                <option value="No test — just learning">
                  No test — just learning
                </option>
              </select>
              <p className="mt-1 text-xs leading-relaxed text-ink-400">
                A test tomorrow means rapid-fire, highest-yield facts.
              </p>
            </div>
            <div>
              <label
                htmlFor="arena-study-hours"
                className="text-sm font-bold tracking-tight text-ink-900"
              >
                How long will you study?
              </label>
              <select
                id="arena-study-hours"
                value={arenaStudyHours}
                onChange={(e) => {
                  const v = e.target.value;
                  setArenaStudyHours(v);
                  const len = lengthForStudyHours(v);
                  if (len) setGameLength(len);
                }}
                className="input mt-1.5"
              >
                <option value="" disabled>
                  Choose your study time…
                </option>
                {STUDY_HOURS_OPTIONS.map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-xs leading-relaxed text-ink-400">
                A 30-minute session gets a fast, punchy game.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-ink-200 bg-white px-3.5 py-2.5 text-sm font-semibold text-ink-700 shadow-sm transition hover:border-brand-300 hover:bg-brand-50/50">
              <input
                type="checkbox"
                checked={includeQuiz}
                onChange={(e) => setIncludeQuiz(e.target.checked)}
                className="h-4 w-4 accent-indigo-600"
              />
              Include trivia questions
            </label>
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-ink-200 bg-white px-3.5 py-2.5 text-sm font-semibold text-ink-700 shadow-sm transition hover:border-brand-300 hover:bg-brand-50/50">
              <input
                type="checkbox"
                checked={includeConcepts}
                onChange={(e) => setIncludeConcepts(e.target.checked)}
                className="h-4 w-4 accent-indigo-600"
              />
              Include flashcards &amp; matching cards
            </label>
            <p className="w-full text-xs leading-relaxed text-ink-400">
              The guide&apos;s &ldquo;Include Practice Quiz&rdquo; and
              &ldquo;Extract Key Concepts&rdquo; — for the Arena. Turn both
              off and the game keeps trivia questions (a game needs
              something to play).
            </p>
          </div>
          <div>
            <label
              htmlFor="arena-upload"
              className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-ink-200 bg-white px-3.5 py-2.5 text-sm font-semibold text-ink-700 shadow-sm transition hover:border-brand-300 hover:bg-brand-50/50"
            >
              <FileUp className="h-4 w-4 text-brand-600" /> Upload files
            </label>
            <input
              id="arena-upload"
              type="file"
              accept=".pdf,.txt,.md,.csv,image/*"
              multiple
              className="hidden"
              onChange={(e) => {
                void handleArenaUpload(e.target.files);
                e.target.value = "";
              }}
            />
            <span className="ml-2 text-xs leading-relaxed text-ink-400">
              .pdf, .txt, .md, .csv, or images — 100+ photos welcome, every one is read and used to build the game.
              A photo alone is enough — you don't need to type a topic.
              Your files are never published.
            </span>
            <UploadProgressBar progress={arenaUploadProgress} />
            <ExtractionProgressBar progress={extractionProgress} />
            <StagedImagesSummary images={arenaImages} />
            {imageIncludedNote && (
              <p className="mt-2 text-xs font-semibold text-ink-600" role="status">
                {imageIncludedNote}
              </p>
            )}
            {arenaFileNotice && (
              <p className="feedback-wrong mt-2">{arenaFileNotice}</p>
            )}
            {arenaImages.length > 0 && (
              <ul className="mt-2 flex flex-wrap gap-2">
                {arenaImages.map((img, i) => (
                  <li key={`${img.name}-${i}`} className="flex items-center gap-2 rounded-xl border border-ink-200 p-1.5 text-xs">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={img.dataUrl} alt={img.name} className="h-10 w-10 rounded-lg object-cover" />
                    <span className="max-w-[120px] truncate">{img.name}</span>
                    <button
                      type="button"
                      onClick={() => setArenaImages((prev) => prev.filter((_, j) => j !== i))}
                      className="btn-ghost px-2 py-0.5 text-xs"
                      aria-label={`Remove image ${img.name}`}
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {arenaFiles.length > 0 && (
              <ul className="mt-2 space-y-1">
                {arenaFiles.map((f, i) => (
                  <li
                    key={`${f.name}-${i}`}
                    className="flex items-center gap-2 text-sm text-ink-700"
                  >
                    <span className="truncate">
                      {f.name} · {(f.size / 1024).toFixed(0)} KB
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setArenaFiles((prev) =>
                          prev.filter((_, j) => j !== i)
                        )
                      }
                      className="btn-ghost px-2 py-0.5 text-xs"
                      aria-label={`Remove ${f.name}`}
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <textarea
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            rows={3}
            placeholder="Or enter a topic or paste notes to build a game from…"
            className="input"
          />
          {/* Wave 86: all game types live in the dropdown at the
              top — this tab only sets material/count, then generates
              ideas for the chosen type. */}
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-semibold text-ink-600">
              Game type: <strong>{arenaGameType(gameType).name}</strong> — go back to
              pick a different type card.
            </p>
            <button
              type="button"
              onClick={generateIdeasForType}
              disabled={!canGenerateGame({ topic, imageCount: arenaImages.length })}
              className="btn-primary ml-auto"
              title="Generate game ideas for the type you picked in the dropdown, choose one, and play the full game full screen."
            >
              <Sparkles className="h-4 w-4" /> Generate my three game options
            </button>
          </div>
          {blitzArmedViaDeepLink && (
            <p className="mt-1.5 text-xs text-ink-400">
              60-Second Blitz armed — generate a game to play it.
            </p>
          )}
          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-ink-400">
              How many questions?
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {GAME_LENGTHS.map((l) => (
                <button
                  key={l.value}
                  type="button"
                  onClick={() => {
                    setGameLength(l.value);
                    setCustomCount("");
                    setCountError(null);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium ${
                    gameLength === l.value && customCount === ""
                      ? "bg-gradient-to-b from-brand-500 to-brand-600 text-white shadow-glow"
                      : "bg-ink-100 text-ink-700 hover:bg-ink-200"
                  }`}
                >
                  {l.label} · {l.hint}
                </button>
              ))}
              <label className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-700">
                Custom
                <input
                  type="number"
                  min={1}
                  max={MAX_ARENA_QUESTIONS}
                  step={1}
                  inputMode="numeric"
                  value={customCount}
                  placeholder="1–100"
                  aria-label="Custom number of questions (1 to 100)"
                  onChange={(e) => applyCustomCount(e.target.value)}
                  className="input w-20 px-2 py-1.5 text-center"
                />
              </label>
            </div>
            {countError ? (
              <p className="feedback-wrong mt-1.5">{countError}</p>
            ) : (
              <p className="mt-1.5 text-xs text-ink-400">
                Your game will have exactly {gameLength} question
                {gameLength === 1 ? "" : "s"} — no cap, no minimum.
                {gameLength > 30 &&
                  " Bigger games build in parts and can take a little longer."}
                {arenaStudyHours &&
                  lengthForStudyHours(arenaStudyHours) === gameLength &&
                  ` Length set from your ${studyHoursLabel(arenaStudyHours) ?? arenaStudyHours} — change it if you like.`}
              </p>
            )}
          </div>
          </>)}
          {arenaScreen === "home" && arenaTab === "boards" && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => openBoard("overall")}
              className="btn-secondary"
            >
              <Trophy className="h-4 w-4" /> Leaderboards
            </button>
            <button
              type="button"
              onClick={() => setShowTournament((v) => !v)}
              className="btn-secondary"
              aria-expanded={showTournament}
            >
              <Swords className="h-4 w-4" /> {showTournament ? "Hide tournament bracket" : "Class Tournament Bracket"}
            </button>
            {!user && (
              <p className="text-xs text-ink-400">
                Sign in to put your scores on the shared board — you can
                still play and see the boards.
              </p>
            )}
          </div>
          )}
          {/* Bounty Hunter target mode (Batch 4, B3) — 4+ player lobbies
              (Multiplayer) only. The top scorer holds a High-Value
              Bounty; beating their score next round steals it for
              double bonus points. */}
          {arenaScreen === "join" && gameType === "bounty" && (
            <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2.5 text-sm leading-relaxed text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-100">
              <span>
                <span className="font-bold">Bounty Hunter mode.</span>{" "}
                The top scorer holds a High-Value Bounty{bountyHolder ? ` (Player ${bountyHolder.playerIndex + 1}, ${bountyHolder.score} pts)` : ""} — beat their score next round to steal it for double bonus points.
              </span>
            </div>
          )}
          {/* Co-Op Relay (Multiplayer only): one team, taking turns,
              one shared score. The team is the lobby below — host or
              join with the code, then generate the game. Teammates
              take turns answering on the device that starts the game
              (pass it to whoever's turn it is); every correct answer
              adds to the one team score. Without a lobby the team is
              Player 1–4 on this device. There is no live cross-device
              turn sync — the lobby is a waiting room and each device
              plays its own copy — so the relay plays on one shared
              device, and the panel says so instead of claiming
              teammates answer live from their own devices. */}
          {arenaScreen === "join" && gameType === "relay" && (
            <div className="mt-3 flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2.5 text-sm leading-relaxed text-emerald-900 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-100">
              <span>
                <span className="font-bold">Co-Op Relay — play as one team.</span>{" "}
                Teammates take turns answering on this device — pass it
                to whoever&apos;s turn it is. Every correct answer adds
                to the one team score.
                {lobbyPlayers.length > 0
                  ? ` Team so far: ${lobbyPlayers.map((p) => p.displayName).join(", ")}.`
                  : " Host or join a lobby below and your lobby becomes the team — without one, the team is Player 1–4."}
              </span>
            </div>
          )}
          {/* Boss Battle (solo only): fight a real boss with HP —
              correct answers damage it (more on a streak), wrong
              answers let it hit you. The game ends when either side
              hits 0 HP. */}
          {arenaScreen === "options" && gameType === "boss" && (
            <div className="mt-3 rounded-xl border border-ink-100 bg-white px-3 py-2.5 text-sm leading-relaxed shadow-sm">
              <p className="font-medium text-ink-900">
                <span className="font-bold">Boss Battle.</span> Fight a
                boss with real HP — your correct answers damage it,
                its hits cost you HP. Pick the boss tier:
              </p>
              {bossEnabled && (
                <div className="mt-2 flex flex-wrap gap-2 pl-6">
                  {(["easy", "medium", "hard"] as BossDifficulty[]).map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setBossDifficulty(d)}
                      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium capitalize ${
                        bossDifficulty === d
                          ? "bg-gradient-to-b from-rose-500 to-rose-600 text-white shadow-glow"
                          : "bg-ink-100 text-ink-700 hover:bg-ink-200"
                      }`}
                    >
                      {d === "easy" ? "Boss" : d === "medium" ? "Elite Boss" : "Final Boss"} · {d === "easy" ? "50 HP" : d === "medium" ? "100 HP" : "150 HP"}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          {/* Multiplayer lobby (Multiplayer mode): host a room and share
              the code + QR, or join a friend's room with their code.
              The lobby is a waiting room — it shows who has joined.
              Live score sync across devices is NOT built yet: each
              player plays the game on their own device once the host
              starts it. The panel never claims otherwise. */}
          {arenaScreen === "join" && mode === "Multiplayer" && (
            <div className="mt-3 rounded-xl border border-ink-100 bg-white px-3 py-3 text-sm leading-relaxed shadow-sm">
              <p className="font-bold text-ink-900">Multiplayer lobby</p>
              {lobbyTransport === "unavailable" ? (
                <p className="mt-1 text-ink-400">
                  Multiplayer lobbies need a database update (migration
                  0023) that hasn&apos;t been applied yet — local play
                  still works.
                </p>
              ) : !lobbyId ? (
                <div className="mt-2 space-y-2">
                  <p className="text-ink-400">
                    Host a room and share the code (or QR) with friends,
                    or join a room with a friend&apos;s code.{" "}
                    {relayEnabled
                      ? "Your lobby becomes the relay team — generate the game below and teammates take turns answering on this device."
                      : "Everyone plays the game on their own device."}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void createLobby()}
                      disabled={lobbyBusy || !user}
                      className="btn-primary"
                    >
                      <Users className="h-4 w-4" />{" "}
                      {lobbyBusy ? "Creating…" : "Host a lobby"}
                    </button>
                    <input
                      value={joinInput}
                      onChange={(e) => setJoinInput(e.target.value.toUpperCase())}
                      placeholder="Enter 6-char code"
                      maxLength={6}
                      aria-label="Join code"
                      className="input w-40 uppercase"
                    />
                    <button
                      type="button"
                      onClick={() => void joinLobbyCode(joinInput)}
                      disabled={lobbyBusy || !user || !isValidJoinCode(joinInput)}
                      className="btn-secondary"
                    >
                      Join lobby
                    </button>
                  </div>
                  {!user && (
                    <p className="text-xs text-ink-400">
                      Sign in to host or join a lobby — a lobby needs an
                      account to identify you in the room.
                    </p>
                  )}
                </div>
              ) : (
                <div className="mt-2 space-y-2">
                  <p>
                    <span className="font-bold">Room code: {lobbyCode}</span>
                    {" · "}
                    {lobbyPlayers.length} player{lobbyPlayers.length === 1 ? "" : "s"} in the room
                    {" · "}
                    {lobbyTransport === "live"
                      ? "Live — players joining show up instantly."
                      : "Polling every 10s — the live channel didn't connect, so new players show up within 10 seconds."}
                  </p>
                  {qrDataUrl && (
                    <div>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={qrDataUrl}
                        alt={`QR code to join lobby ${lobbyCode}`}
                        width={160}
                        height={160}
                        className="rounded-xl ring-1 ring-ink-100"
                      />
                      <p className="mt-1 text-xs text-ink-400">
                        Scan to join — it opens this site with code{" "}
                        {lobbyCode} pre-filled.
                      </p>
                    </div>
                  )}
                  {/* Wave 46 share watermark on the arena share surface. */}
                  <ShareWatermark variant="badge" />
                  <ul className="space-y-1">
                    {lobbyPlayers.map((p) => (
                      <li
                        key={p.userId}
                        className="flex items-center gap-2 font-medium text-ink-900"
                      >
                        <Avatar
                          displayName={p.displayName}
                          avatarChoice={avatarByUserId[p.userId] ?? null}
                          size={28}
                        />
                        <span>
                          {p.displayName}
                          {user && p.userId === user.id ? " (you)" : ""}
                        </span>
                      </li>
                    ))}
                  </ul>
                  {relayEnabled && (
                    <p className="text-xs font-medium text-emerald-700">
                      Co-Op Relay is on — this lobby is the team, in the
                      order above. Generate the game below to start the
                      relay; teammates who join after it starts join the
                      next relay game.
                    </p>
                  )}
                  <p className="text-xs text-ink-400">
                    {relayEnabled ? (
                      <>
                        Generate the game below when everyone is in — the
                        team takes turns answering on the device that
                        starts the game, passing it to whoever&apos;s turn
                        it is. Live turn sync across devices isn&apos;t
                        built yet, so the relay plays on one shared device.
                      </>
                    ) : (
                      <>
                        Waiting for players… Generate the game below when
                        everyone is in — each player plays it on their own
                        device. Live score sync across devices isn&apos;t
                        built yet.
                      </>
                    )}
                  </p>
                  <button
                    type="button"
                    onClick={() => void leaveLobby()}
                    className="btn-ghost"
                  >
                    Leave lobby
                  </button>
                </div>
              )}
              {lobbyNote && (
                <p className="mt-2 text-xs font-medium text-amber-700">{lobbyNote}</p>
              )}
            </div>
          )}
          {arenaScreen === "home" && arenaTab === "boards" && showTournament && (
            <div className="mt-3">
              <TournamentBracket />
            </div>
          )}
          {arenaScreen === "home" && arenaTab === "boards" && (<div id="weekend-cup" className="mt-3">
            <WeekendCup mySchoolId={mySchoolId} />
          </div>)}
          {(error || templatesError) && (
            <div className="feedback-wrong mt-3 font-medium">
              {error || templatesError}
            </div>
          )}
        </div>
      )}

      {/* Wave 43 D3 creation flow: "How many people are playing?"
          -> 10–100 questions -> realm picker or brainstorm, all
          BEFORE generation. Replaces the old 1/2/3/4 ask. */}
      {creationFlowOpen && (
        <ArenaCreationFlow
          initialCount={gameLength}
          onConfirm={confirmCreation}
          onCancel={() => {
            pendingGuideBuildRef.current = null;
            setCreationFlowOpen(false);
          }}
        />
      )}

      {/* Step 2 of the 3-step flow (Wave 15): the generated game
          concepts to choose from — ArenaConceptPicker. Step 3 is
          the game itself, built from the picked concept with the
          full chosen question count. */}
      {!game && !loading && concepts && (
        <ArenaConceptPicker
          concepts={threeArenaOptions(concepts)}
          gameLength={gameLength}
          building={loading}
          regenerating={conceptsLoading}
          onPick={(c) => void chooseConcept(c)}
          onRegenerate={(names) =>
            void generateConcepts(conceptsSource, undefined, true, names)
          }
          onBack={() => {
            setArenaScreen("options");
            setConcepts(null);
            setChosenConcept(null);
            setConceptsError(null);
          }}
        />
      )}
      {/* Wave 31 Job F — the error shows whether or not ideas are
          on screen: on a failed "New ideas" refresh the old ideas
          stay visible (see generateConcepts) and this error renders
          under them, with the button ready to retry. The old
          `!concepts` conjunct hid the error exactly when it was
          most needed — after a failed refresh. */}
      {conceptsError && (
        <div className="feedback-wrong mt-3 font-medium">{conceptsError}</div>
      )}
      {/* Wave 41 Job A: chunked photo-read progress stays visible
          outside the setup form too (concepts/templates/full). */}
      <ExtractionProgressBar progress={extractionProgress} />

      {/* Wave 31 Job F — the full-page "Dreaming up game ideas…"
          loader shows only when there are no ideas yet (a first
          load). During a "New ideas" refresh the old ideas stay
          on screen with the picker's own refreshing state, so the
          big loader no longer flashes over them. */}
      {conceptsLoading && !concepts && (
        <div className="mt-6 flex flex-col items-center gap-4 py-10 text-center">
          <Brain className="h-12 w-12 text-brand-600" />
          <div>
            <p className="text-lg font-semibold">Dreaming up game ideas…</p>
            <p className="text-sm text-ink-400">
              A few really fun game concepts for your topic.
            </p>
            {conceptWaitMessage(conceptsElapsedSec) && (
              <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-ink-500">
                {conceptWaitMessage(conceptsElapsedSec)}
              </p>
            )}
          </div>
          <div className="flex gap-2">
            {[0, 1, 2].map((i) => (
              <span
                key={i}
                className="brainstorm-dot h-3 w-3 rounded-full bg-brand-500"
                style={{ animationDelay: `${i * 0.15}s` }}
              />
            ))}
          </div>
        </div>
      )}

      {/* Step 1 result: three incomplete template previews to choose from */}
      {!game && !loading && templates && (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-extrabold tracking-tight">
                Pick a game style
              </h3>
              <p className="text-sm text-ink-400">
                Three quick ideas for your topic — choose one and the AI will
                finish the full {gameLength}-question game.
              </p>
              {(arenaEducation || arenaTestTiming || arenaStudyHours) && (
                <p className="mt-1 text-xs font-medium text-ink-400">
                  Built for{arenaEducation ? ` ${arenaEducation}` : ""}
                  {arenaTestTiming
                    ? ` · test ${arenaTestTiming.toLowerCase()}`
                    : ""}
                  {arenaStudyHours
                    ? ` · ${studyHoursLabel(arenaStudyHours) ?? arenaStudyHours}`
                    : ""}
                </p>
              )}
              {!user && (
                <p className="mt-1 text-xs text-ink-400">
                  Sign in to publish a game — playing works without it.
                </p>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {/* Skip the ideas: build the full game straight from the
                  topic, with the exact question count for the chosen
                  length. */}
              <button
                type="button"
                onClick={() => {
                  blitzAfterGenerateRef.current = false;
                  void generateFullGame(templatesSource);
                }}
                disabled={loading}
                className="btn-primary"
              >
                <Play className="h-4 w-4" /> Build the full game now
              </button>
              <button
                type="button"
                onClick={() => generateTemplates(templatesSource)}
                disabled={templatesLoading}
                className="btn-secondary"
              >
                <RefreshCw className="h-4 w-4" /> Regenerate templates
              </button>
              <button
                type="button"
                onClick={() => {
                  setTemplates(null);
                  setChosenTemplate(null);
                  setTemplatesError(null);
                }}
                className="btn-secondary"
              >
                <ArrowLeft className="h-4 w-4" /> Change topic
              </button>
            </div>
          </div>

          {templatesError && (
            <div className="feedback-wrong font-medium">{templatesError}</div>
          )}

          <div className="grid gap-3 md:grid-cols-3">
            {templates.map((t, i) => (
              <article
                key={`${t.title}-${i}`}
                className="card flex flex-col p-4"
              >
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-brand-500 to-brand-600 text-white shadow-glow">
                  <LayoutTemplate className="h-5 w-5" />
                </span>
                <h4 className="mt-3 text-base font-extrabold leading-snug tracking-tight">
                  {t.title}
                </h4>
                <span className="chip mt-2 self-start">{t.gameType}</span>
                <p className="mt-2 text-sm leading-relaxed text-ink-400">
                  {t.description}
                </p>
                {t.sampleQuestions?.length > 0 && (
                  <div className="mt-3 space-y-3 border-t border-ink-100 pt-3">
                    <p className="text-xs font-bold uppercase tracking-wide text-ink-400">
                      A taste
                    </p>
                    {t.sampleQuestions.map((q, qi) => (
                      <div key={qi}>
                        <p className="text-sm font-semibold leading-relaxed text-ink-900">
                          <MathText text={q.question} />
                        </p>
                        <ul className="mt-1 space-y-1">
                          {q.options.map((opt) => (
                            <li
                              key={opt}
                              className={`flex items-center gap-1.5 text-sm ${
                                sameAnswer(opt, q.correctAnswer)
                                  ? "font-semibold text-emerald-700"
                                  : "text-ink-400"
                              }`}
                            >
                              {sameAnswer(opt, q.correctAnswer) && (
                                <CheckCircle2 className="h-4 w-4 shrink-0" />
                              )}
                              <span>
                                <MathText text={opt} />
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => chooseTemplate(t)}
                  disabled={loading}
                  className="btn-primary mt-4 w-full justify-center"
                >
                  <Play className="h-4 w-4" /> Choose this one
                </button>
                <button
                  type="button"
                  onClick={() => chooseTemplate(t, true)}
                  disabled={loading || !user}
                  className="btn-secondary mt-2 w-full justify-center"
                  title={
                    user
                      ? "Build this game and publish it to Browse in one tap"
                      : "Sign in to publish games"
                  }
                >
                  <Globe className="h-4 w-4" /> Publish this game
                </button>
              </article>
            ))}
          </div>

          {error && (
            <div className="feedback-wrong font-medium">{error}</div>
          )}
        </div>
      )}

      {templatesLoading && (
        <div className="mt-6 flex flex-col items-center gap-4 py-10 text-center">
          <Brain className="h-12 w-12 text-brand-600" />
          <div>
            <p className="text-lg font-semibold">Dreaming up game ideas…</p>
            <p className="text-sm text-ink-400">
              A few quick game styles for your topic — just a few seconds.
            </p>
          </div>
          <div className="flex gap-2">
            {[0, 1, 2].map((i) => (
              <span
                key={i}
                className="brainstorm-dot h-3 w-3 rounded-full bg-brand-500"
                style={{ animationDelay: `${i * 0.15}s` }}
              />
            ))}
          </div>
        </div>
      )}

      {loading && (
        <div className="mt-6 flex flex-col items-center gap-4 py-10 text-center">
          <Brain className="h-12 w-12 text-brand-600" />
          <div>
            <p className="text-lg font-semibold">
              Building your {gameLength}-question game
              {chosenTemplate ? ` — ${chosenTemplate.title}` : ""}…
            </p>
            <p className="text-sm text-ink-400">
              Finishing the full game from the style you picked.
              {gameLength > 10
                ? " Longer games build in parts — sit tight."
                : ""}
            </p>
          </div>
          <div className="flex gap-2">
            {[0, 1, 2].map((i) => (
              <span
                key={i}
                className="brainstorm-dot h-3 w-3 rounded-full bg-brand-500"
                style={{ animationDelay: `${i * 0.15}s` }}
              />
            ))}
          </div>
        </div>
      )}

      {game && !finished && (
        <div className="mt-5">
          {/* Sudden Death overtime — the normal question view below is
              gated on !overtime while this runs. Tiebreaker questions
              are re-asked from the game just played (there are no
              unseen questions left at the end of a game). */}
          {overtime && overtimeQuestion && (
            <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 sm:p-5">
              <h3 className="text-lg font-extrabold tracking-tight">
                Sudden Death — overtime
              </h3>
              {overtimeNote && (
                <p className="mt-1 text-sm font-medium text-amber-900">{overtimeNote}</p>
              )}
              <p className="mt-1 text-xs leading-relaxed text-amber-800">
                Tiebreaker {overtime.qIndex + 1} of {overtime.questions.length} — re-asked
                from the game you just played. Player{" "}
                {(overtime.tiedPlayers[overtime.turnIdx] ?? 0) + 1}, your turn:{" "}
                {overtime.tiedPlayers.map((i) => `Player ${i + 1}: ${(overtime.baseScores[i] ?? 0) + (overtime.roundScores[i] ?? 0)} pts`).join(" · ")}
              </p>
              <p className="mt-3 text-base font-bold leading-relaxed text-ink-900">
                <MathText text={overtimeQuestion.question} />
              </p>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                {overtimeQuestion.options.map((opt) => {
                  const isCorrect = sameAnswer(opt, overtimeQuestion.correctAnswer);
                  const isPicked = opt === overtime.selected;
                  let cls = "";
                  if (overtime.selected) {
                    if (isCorrect) cls = "option-correct arena-flash";
                    else if (isPicked) cls = "option-wrong";
                    else cls = "option-dimmed";
                  }
                  return (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => pickOvertime(opt)}
                      disabled={!!overtime.selected}
                      className={`option-btn ${cls}`}
                    >
                      <span>
                        <MathText text={opt} />
                      </span>
                      {overtime.selected && isCorrect && (
                        <CheckCircle2 className="h-5 w-5 shrink-0 text-green-600" />
                      )}
                      {overtime.selected && isPicked && !isCorrect && (
                        <XCircle className="h-5 w-5 shrink-0 text-red-600" />
                      )}
                    </button>
                  );
                })}
              </div>
              {overtime.selected && (
                <div className="feedback-neutral mt-4">
                  <p>
                    <strong>Explanation:</strong>{" "}
                    <MathText text={overtimeQuestion.explanation} />
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={nextOvertime}
                      className="btn-primary"
                    >
                      {overtime.turnIdx + 1 < overtime.tiedPlayers.length ||
                      overtime.qIndex + 1 < overtime.questions.length
                        ? "Continue"
                        : "See Results"}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-lg font-extrabold tracking-tight">{game.title}</h3>
            <span className="chip">
              {game.gameType ? `${game.gameType} · ` : ""}
              {playMode === "trivia"
                ? `Question ${current + 1} of ${game.questions.length}`
                : playMode === "flashcards"
                  ? `Card ${cardIndex + 1} of ${cards.length}`
                  : playMode === "blitz"
                    ? "Blitz — 60 seconds, +3s per 5-streak"
                    : matchingProgressLabel(matched.size, matchingCards.length)}
            </span>
          </div>
          {game.gameDescription && (
            <p className="mt-1 text-sm leading-relaxed text-ink-400">{game.gameDescription}</p>
          )}
          {/* Honest shortfall (Dec 5 fix): when the generator could
              not fill the requested length, say so plainly — the
              game is still fully playable, and regenerating may fill
              it. Never a silent short game passed off as the length
              asked for. */}
          {gameShortfall !== null && gameShortfall > 0 && (
            <p className="mt-2 rounded-xl bg-amber-50 px-4 py-3 text-sm font-medium text-amber-800">
              The AI could only build {game.questions.length} of the{" "}
              {game.questions.length + gameShortfall} questions asked for
              — this game is still playable as it is. Generate again to
              try for the full set.
            </p>
          )}
          {gameImageWarning && (
            <p className="mt-2 rounded-xl bg-amber-50 px-4 py-3 text-sm font-medium text-amber-800">
              {gameImageWarning}
            </p>
          )}
          {gameSavedNote && (
            <p className="mt-1 text-xs font-semibold text-emerald-700">
              {gameSavedNote}
            </p>
          )}
          {publishNote && (
            <p className="mt-1 text-xs font-semibold text-emerald-700">
              {publishNote}
            </p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            {(
              [
                "realm",
                "trivia",
                "blitz",
                ...(hasLieSource ? (["spot-the-lie"] as PlayMode[]) : []),
                ...(hasCards ? (["flashcards"] as PlayMode[]) : []),
                // Wave 25 Job B — Matching is offered only when its
                // pool is non-empty: a game whose every card is a
                // "which of these" stem (or a duplicate answer) has
                // no pairs to play, so the mode stays hidden instead
                // of opening on a blank board.
                ...(matchingCards.length > 0
                  ? (["matching"] as PlayMode[])
                  : []),
              ] as PlayMode[]
            ).map((pm) => (
                <button
                  key={pm}
                  type="button"
                  onClick={() => {
                    // Wave 35 Job D: switching mode remounts the
                    // world/panel, so readiness from the previous
                    // mount must not carry over — a stale
                    // worldReady=true started Q1's 15s timer while
                    // the fresh world was still "Building your 3D
                    // world…", and it expired during the load.
                    if (pm !== playMode) {
                      if (pm === "realm") {
                        setWorldReady(false);
                        setRealmPanelReady(false);
                      }
                      if (pm === "trivia") setTriviaPanelReady(false);
                      setTimeLeft(null);
                    }
                    setPlayMode(pm);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium ${
                    playMode === pm
                      ? "bg-gradient-to-b from-brand-500 to-brand-600 text-white shadow-glow"
                      : "bg-ink-100 text-ink-700 hover:bg-ink-200"
                  }`}
                >
                  <Layers className="h-4 w-4" /> {PLAY_MODE_LABELS[pm]}
                </button>
              )
            )}
          </div>

          {/* Boss Battle HP bars: both sides' HP, always visible during
              play so the fight is real, not a label. Correct answers
              damage the boss (more on a streak); wrong answers and
              time-outs let it hit you for 10 HP. */}
          {bossState && (
            <div className="mt-3 space-y-2 rounded-xl border border-rose-100 bg-rose-50/60 p-3">
              <div>
                <div className="flex justify-between text-xs font-bold text-rose-900">
                  <span>{bossState.boss.name}</span>
                  <span>
                    {bossState.boss.hp} / {bossState.boss.maxHp} HP
                  </span>
                </div>
                <div className="progress-track mt-1">
                  <div
                    className="progress-fill"
                    style={{
                      width: `${(bossState.boss.hp / bossState.boss.maxHp) * 100}%`,
                      background: "#f43f5e",
                    }}
                  />
                </div>
              </div>
              <div>
                <div className="flex justify-between text-xs font-bold text-emerald-900">
                  <span>You</span>
                  <span>
                    {bossState.playerHp} / {bossState.playerMaxHp} HP
                  </span>
                </div>
                <div className="progress-track mt-1">
                  <div
                    className="progress-fill"
                    style={{
                      width: `${(bossState.playerHp / bossState.playerMaxHp) * 100}%`,
                      background: "#059669",
                    }}
                  />
                </div>
              </div>
              <p className="text-xs leading-relaxed text-rose-800">
                Correct answers damage the boss (10 + 2 per streak step);
                wrong answers let it hit you for 10 HP. The game ends
                when either side hits 0 HP.
              </p>
            </div>
          )}

          {/* Ghost Challenge: race a friend's RECORDED result on this
              game. The ghost's bar is an ESTIMATED pace — the
              leaderboard stores final scores, not per-question timing,
              so the ghost's score is spread evenly over the questions.
              It is never presented as their real per-question play.
              Hidden in a relay: the ghost races one player's score,
              and in a relay the score belongs to the team. */}
          {!relayActive && (
          <div className="mt-3 rounded-xl border border-ink-100 bg-white p-3 shadow-sm">
            <p className="text-sm font-bold text-ink-900">Ghost Challenge</p>
            {!ghost ? (
              <div className="mt-1 space-y-2">
                <p className="text-xs leading-relaxed text-ink-400">
                  Race a friend&apos;s recorded result on this game — the
                  ghost&apos;s bar moves as you play.
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void loadGhostCandidates()}
                    disabled={ghostLoading}
                    className="btn-secondary"
                  >
                    {ghostLoading ? "Loading…" : "Find ghosts for this game"}
                  </button>
                  {user && (
                    <button
                      type="button"
                      onClick={() => void raceOwnBest()}
                      disabled={ghostLoading}
                      className="btn-ghost"
                    >
                      Race my own best
                    </button>
                  )}
                </div>
                {ghostCandidates.length > 0 && (
                  <ul className="space-y-1">
                    {ghostCandidates.map((g) => (
                      <li
                        key={g.userId}
                        className="flex flex-wrap items-center justify-between gap-2 text-sm"
                      >
                        <span>
                          {g.displayName} — {g.score} pts ·{" "}
                          {Math.round(g.accuracy * 100)}% · {g.correct}/
                          {g.answered} correct
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setGhost(g);
                            setGhostNote(null);
                          }}
                          className="btn-ghost px-2 py-0.5 text-xs"
                        >
                          Race this ghost
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : (
              <div className="mt-1 space-y-2">
                {/* The ghost's live progress is only meaningful in trivia
                    (one question at a time, in order) — in flashcards /
                    matching / Blitz there is no "question N" to pace it
                    against, so no bar is shown there. */}
                {playMode === "trivia" ? (
                  <>
                    <p className="text-sm">
                      <span className="font-bold">Ghost — {ghost.displayName}:</span>{" "}
                      ~{ghostScoreAfterQuestions(ghost, current + (selected ? 1 : 0))} pts
                      after {current + (selected ? 1 : 0)} question
                      {current + (selected ? 1 : 0) === 1 ? "" : "s"} · You:{" "}
                      {scores[0] ?? 0} pts —{" "}
                      {isAheadOfGhost(scores[0] ?? 0, ghost, current + (selected ? 1 : 0))
                        ? "you're ahead!"
                        : "the ghost is ahead."}
                    </p>
                    <div className="progress-track">
                      <div
                        className="progress-fill"
                        style={{
                          width: `${Math.min(100, (ghostScoreAfterQuestions(ghost, current + (selected ? 1 : 0)) / Math.max(1, ghost.score)) * 100)}%`,
                          background: "#8b5cf6",
                        }}
                      />
                    </div>
                  </>
                ) : (
                  <p className="text-sm">
                    Racing <span className="font-bold">{ghost.displayName}</span> —{" "}
                    {ghost.score} pts ({ghost.correct}/{ghost.answered} correct).
                    The ghost&apos;s live bar runs during trivia play.
                  </p>
                )}
                <p className="text-xs leading-relaxed text-ink-400">
                  Estimated pace from {ghost.displayName}&apos;s final score
                  of {ghost.score} pts ({ghost.correct}/{ghost.answered}{" "}
                  correct) — per-question timing isn&apos;t recorded, so
                  this is their score spread evenly, not their real
                  question-by-question play.
                </p>
                <button
                  type="button"
                  onClick={() => setGhost(null)}
                  className="btn-ghost px-2 py-0.5 text-xs"
                >
                  Stop racing
                </button>
              </div>
            )}
            {ghostNote && (
              <p className="mt-1 text-xs font-medium text-amber-700">{ghostNote}</p>
            )}
          </div>
          )}

          {/* 60-Second Blitz (Batch 3, item 2): the same game questions,
              rapid-fire — 60 seconds, +3s per 5-in-a-row streak. XP is
              recorded per correct answer through onAnswer (the standard
              +10), and the round counts as a played game. */}
          {playMode === "blitz" && game && (
            <div className="mt-4">
              <BlitzMode
                items={game.questions.map((q) => ({
                  prompt: q.question,
                  answer: q.correctAnswer,
                  choices: q.options,
                }))}
                scope="arena"
                onFinish={(r) => {
                  for (let i = 0; i < r.correct; i++) onAnswer?.(true);
                  onGameFinished?.(r.correct, r.answered);
                }}
              />
            </div>
          )}

          {/* Spot the Lie (Wave 2): five statements from the guide's
              real content — four true, one lie the guide itself
              contradicts. Tap the lie. A correct pick scores exactly
              like a correct trivia answer (same points, same +10 XP);
              a wrong pick is a miss like any wrong answer (streak
              reset, a life lost). Played on this device — players
              take turns on the one screen, same as trivia, so it
              works in a lobby the same way trivia does (the lobby is
              a waiting room; no cross-device round sync exists for
              any mode). Boss battles are trivia-only: a lie pick
              neither damages the boss nor lets it hit you. */}
          {playMode === "spot-the-lie" && game && (
            <div className="mt-4 space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-gradient-to-b from-brand-500 to-brand-600 px-3 py-1 text-xs font-medium text-white shadow-glow">
                  {relayActive && relayRoster
                    ? `${relayRoster[turn] ?? `Player ${turn + 1}`} · Team score: ${relayScore} pts`
                    : `Player ${turn + 1}: ${scores[turn] ?? 0} pts`}
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-3 py-1 text-xs font-semibold text-rose-700 ring-1 ring-inset ring-rose-100">
                  <Heart className="h-3.5 w-3.5 fill-rose-500 text-rose-500" />{" "}
                  {lives} {lives === 1 ? "life" : "lives"} left
                </span>
                {streaks[turn] !== undefined && streaks[turn] >= 2 && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-700 ring-1 ring-inset ring-amber-100">
                    <Flame className="h-3.5 w-3.5" /> {streaks[turn]} in a row
                  </span>
                )}
              </div>
              <p className="text-sm leading-relaxed text-ink-600">
                Five statements from this game — four are true, one is a
                lie the guide itself contradicts. Find it. A correct
                pick scores like a correct trivia answer (
                {SPOT_THE_LIE_BASE_POINTS} base points, streak bonus, +10
                XP). Played on this device — players take turns, same
                as trivia.
              </p>
              {lieStatements === null && !lieLoading && (
                <button
                  type="button"
                  onClick={() => void generateLieRound()}
                  disabled={finished}
                  className="btn-primary"
                >
                  <Swords className="h-4 w-4" /> Generate Spot the Lie
                </button>
              )}
              {lieLoading && (
                <p className="flex items-center gap-2 text-sm font-medium text-ink-600">
                  <Loader2 className="h-4 w-4 animate-spin" /> Writing
                  the five statements…
                </p>
              )}
              {lieError && (
                <p className="rounded-xl bg-red-50 px-3 py-2 text-sm font-medium text-red-700">
                  {lieError}
                </p>
              )}
              {lieStatements && (
                <div className="space-y-2">
                  {lieStatements.map((s, i) => {
                    const guessed = lieGuess === i;
                    const showAnswer = lieGuess !== null;
                    return (
                      <button
                        key={i}
                        type="button"
                        disabled={showAnswer}
                        onClick={() => pickLie(i)}
                        className={`w-full rounded-xl border px-3 py-2 text-left text-sm ${
                          showAnswer && s.isLie
                            ? "border-red-300 bg-red-50 font-bold"
                            : showAnswer && guessed
                              ? "border-amber-300 bg-amber-50"
                              : "border-ink-200 bg-white hover:border-brand-300"
                        }`}
                      >
                        {s.text}
                        {showAnswer && s.isLie && (
                          <span className="mt-1 block text-xs font-normal text-red-700">
                            ← The lie. {s.why}
                          </span>
                        )}
                        {showAnswer && guessed && !s.isLie && (
                          <span className="mt-1 block text-xs font-normal text-amber-700">
                            Not the lie — this one is true according to
                            the guide.
                          </span>
                        )}
                      </button>
                    );
                  })}
                  {lieGuess !== null && (
                    <div className="space-y-2 rounded-xl bg-ink-50 px-3 py-2">
                      <p className="text-sm font-bold text-ink-900">
                        {lieStatements[lieGuess]?.isLie
                          ? `Correct — that was the lie! +${lastAward?.total ?? SPOT_THE_LIE_BASE_POINTS} pts (+10 XP).`
                          : "Wrong pick — the lie is marked in red above."}
                      </p>
                      {lives <= 0 ? (
                        <button
                          type="button"
                          onClick={() => finishGame(scores)}
                          className="btn-primary"
                        >
                          <Trophy className="h-4 w-4" /> Out of lives — see
                          results
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={nextLieRound}
                          disabled={lieLoading}
                          className="btn-secondary"
                        >
                          <RefreshCw className="h-4 w-4" /> Next Spot the
                          Lie
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {playMode === "trivia" && question && !overtime && (
            <div key={current} ref={triviaPanelRef} className="arena-slide-in mt-4">
              <div className="progress-track mt-3">
                <div
                  className="progress-fill"
                  style={{
                    width: `${((current + 1) / game.questions.length) * 100}%`,
                  }}
                />
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {relayActive && relayRoster ? (
                  <>
                    {/* Co-Op Relay scoreboard: the ONE team total, big
                        and first, then each teammate's contributed
                        points under their real name — the current
                        turn is highlighted. */}
                    <span className="rounded-full bg-gradient-to-b from-emerald-500 to-emerald-600 px-3 py-1 text-xs font-bold text-white shadow-glow">
                      Team score: {relayScore} pts
                    </span>
                    {relayRoster.map((name, i) => (
                      <span
                        key={`${name}-${i}`}
                        className={`rounded-full px-3 py-1 text-xs font-medium ${
                          i === turn
                            ? "bg-gradient-to-b from-brand-500 to-brand-600 text-white shadow-glow"
                            : "bg-ink-100 text-ink-700"
                        }`}
                      >
                        {name}: {scores[i] ?? 0} pts
                      </span>
                    ))}
                  </>
                ) : (
                  scores.map((s, i) => (
                    <span
                      key={i}
                      className={`rounded-full px-3 py-1 text-xs font-medium ${
                        i === turn
                          ? "bg-gradient-to-b from-brand-500 to-brand-600 text-white shadow-glow"
                          : "bg-ink-100 text-ink-700"
                      }`}
                    >
                      Player {i + 1}: {s} pts
                    </span>
                  ))
                )}
                <span
                  className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-3 py-1 text-xs font-semibold text-rose-700 ring-1 ring-inset ring-rose-100"
                  title="Wrong answers and time-outs cost a life"
                >
                  {[0, 1, 2].map((i) => (
                    <Heart
                      key={i}
                      className={`h-3.5 w-3.5 ${
                        i < lives
                          ? "fill-rose-500 text-rose-500"
                          : "text-rose-200"
                      }`}
                    />
                  ))}
                  {lives} {lives === 1 ? "life" : "lives"}
                </span>
                {streaks[turn] >= 2 && (
                  <span className="chip-amber">
                    <Flame className="h-3.5 w-3.5" /> {streaks[turn]} in a
                    row — combo bonus!
                  </span>
                )}
                <span className="chip-amber" aria-label={`${economy.coins} Arena Coins`}>
                  🪙 {economy.coins} coins{economy.multiplierLevel > 1 ? ` · ×${economy.multiplierLevel}` : ""}{economy.insuranceArmed ? " · 🛡️ insured" : ""}
                </span>
                {timedSeconds && timeLeft !== null && (
                  <span
                    className={
                      timeLeft <= 5
                        ? "inline-flex animate-pulse items-center gap-1 rounded-full bg-rose-100 px-3 py-1 text-xs font-bold text-rose-700 ring-1 ring-inset ring-rose-200"
                        : "chip-amber"
                    }
                  >
                    <Timer className="h-3.5 w-3.5" /> {timeLeft}s left
                  </span>
                )}
              </div>
              {/* Power-ups (Batch 4, B3): earned every 3-in-a-row streak
                  and on power-up tiles (every 5th question — see the
                  label under the question). Freeze needs an opponent;
                  50/50 removes two wrong options; Shield doubles the
                  next correct answer. */}
              {(powerUps.length > 0 || shieldActive || bountyMode) && (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {bountyMode && bountyHolder && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-800 ring-1 ring-inset ring-amber-200">
                      🎯 Bounty: Player {bountyHolder.playerIndex + 1} · {bountyHolder.score} pts
                    </span>
                  )}
                  {shieldActive && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-800 ring-1 ring-inset ring-emerald-200">
                      🛡️ Double Points Shield armed — next correct answer scores double
                    </span>
                  )}
                  {(["freeze", "fifty", "shield"] as PowerUpKind[]).map((kind) => {
                    const count = powerUps.filter((p) => p === kind).length;
                    if (count === 0) return null;
                    const disabled = !!selected || (kind === "freeze" && playerCount < 2);
                    return (
                      <button
                        key={kind}
                        type="button"
                        onClick={() => usePowerUp(kind)}
                        disabled={disabled}
                        title={kind === "freeze" && playerCount < 2 ? "Freeze needs an opponent (2+ players)" : POWER_UP_LABELS[kind]}
                        className="inline-flex items-center gap-1.5 rounded-full bg-violet-100 px-3 py-1.5 text-xs font-bold text-violet-800 ring-1 ring-inset ring-violet-200 transition hover:bg-violet-200 disabled:opacity-50"
                      >
                        🎁 {POWER_UP_LABELS[kind]}{count > 1 ? ` ×${count}` : ""}
                      </button>
                    );
                  })}
                </div>
              )}
              {/* Wave 57 Arena Coin shop (Gimkit economy): spend coins
                  between questions — multiplier compounds, insurance
                  protects the streak, time bank and 50/50 help now. */}
              <div className="mt-3 rounded-2xl border border-amber-200 bg-amber-50/70 p-3">
                <p className="text-xs font-black uppercase tracking-wide text-amber-800">
                  🪙 Arena Coin Shop — {economy.coins} coins
                  {lastCoins !== null && selected ? (
                    <span className="arena-pop ml-2 inline-block text-sm normal-case">
                      {lastCoins > 0 ? `+${lastCoins} coins!` : lastCoins < 0 ? `${lastCoins} coins` : ""}
                    </span>
                  ) : null}
                </p>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  {SHOP_ITEMS.map((item) => {
                    const cost = shopItemCost(item.id, economy);
                    return (
                      <button key={item.id} type="button" disabled={cost === null || economy.coins < cost}
                        onClick={() => buyFromShop(item.id)}
                        className="rounded-xl bg-white p-2.5 text-left ring-1 ring-inset ring-amber-200 transition hover:ring-amber-400 disabled:opacity-50">
                        <span className="block text-xs font-extrabold text-ink-900">
                          {item.name}{item.id === "multiplier" && economy.multiplierLevel < 3 ? ` → ×${economy.multiplierLevel + 1}` : ""} · {cost === null ? "Maxed/armed" : `${cost} coins`}
                        </span>
                        <span className="mt-0.5 block text-[11px] leading-snug text-ink-500">{item.blurb}</span>
                      </button>
                    );
                  })}
                </div>
                {shopNote && <p className="mt-2 text-xs font-bold text-amber-900" role="status">{shopNote}</p>}
              </div>
              {/* Co-Op Relay handoff banner: whose turn this question
                  is, in plain words — the turn passing is always
                  visible, never a silent switch. */}
              {relayActive && relayHandoff && (
                <p className="mt-4 rounded-xl bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-900 ring-1 ring-inset ring-emerald-200">
                  🤝 {relayHandoff}
                </p>
              )}
              {/* Power-up tile label (Wave 22 Job C): the classic
                  Arena never labelled its every-5th questions, while
                  the 2D realm and the 3D world both do — same label,
                  same tile, same power-up (granted above on a
                  correct answer). */}
              {powerUpTileKind(current) && (
                <p className="mt-3 text-xs font-bold uppercase tracking-wide text-violet-700">
                  Power-up tile — answer right to earn:{" "}
                  {POWER_UP_LABELS[powerUpTileKind(current) ?? "fifty"]}
                </p>
              )}
              <p className="mt-4 text-base font-bold leading-relaxed text-ink-900">
                <MathText text={question.question} />
              </p>
              {/* Wager Mode — final round only: bet up to half of the
                  current player's points on this last question. Win it
                  and the bet is added; lose it and the bet is taken
                  away. The bet locks once placed. Never in a relay:
                  the score belongs to the team, not to one player. */}
              {current + 1 >= game.questions.length && !selected && !relayActive && (scores[turn] ?? 0) > 0 && (
                <div className="mt-3 rounded-xl border border-violet-200 bg-violet-50/70 p-3">
                  {wagerPlaced ? (
                    <p className="text-sm font-medium text-violet-900">
                      Bet placed: {wagerBet} pts on this final question —
                      answer it right and you win {wagerBet} pts, miss it
                      and you lose {wagerBet} pts.
                    </p>
                  ) : (
                    <div>
                      <p className="text-sm font-medium text-violet-900">
                        <span className="font-bold">Wager Mode — final round.</span>{" "}
                        Player {turn + 1} has {scores[turn] ?? 0} pts. Bet up
                        to {capWager(scores[turn] ?? 0, Number.MAX_SAFE_INTEGER)} pts
                        (half your points) on this question.
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <input
                          type="range"
                          min={0}
                          max={capWager(scores[turn] ?? 0, Number.MAX_SAFE_INTEGER)}
                          step={5}
                          value={wagerBet}
                          onChange={(e) => setWagerBet(Number(e.target.value))}
                          aria-label="Wager amount"
                          className="w-48 accent-violet-600"
                        />
                        <span className="text-sm font-bold text-violet-900">
                          {wagerBet} pts
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            if (wagerBet > 0) setWagerPlaced(true);
                          }}
                          disabled={wagerBet <= 0}
                          className="btn-secondary"
                        >
                          Place bet
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                {question.options.filter((o) => !removedOptions.includes(o)).map((opt) => {
                  const isCorrect = sameAnswer(opt, question.correctAnswer);
                  const isPicked = opt === selected;
                  let cls = "";
                  if (selected) {
                    if (isCorrect) cls = "option-correct arena-flash";
                    else if (isPicked) cls = "option-wrong";
                    else cls = "option-dimmed";
                  }
                  return (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => pick(opt)}
                      disabled={!!selected}
                      className={`option-btn ${cls}`}
                    >
                      <span>
                        <MathText text={opt} />
                      </span>
                      {selected && isCorrect && (
                        <CheckCircle2 className="h-5 w-5 shrink-0 text-green-600" />
                      )}
                      {selected && isPicked && !isCorrect && (
                        <XCircle className="h-5 w-5 shrink-0 text-red-600" />
                      )}
                    </button>
                  );
                })}
              </div>
              {selected && (
                <div className="feedback-neutral mt-4">
                  {timedOut && (
                    <p className="font-semibold text-amber-700">
                      Time ran out — the correct answer is:{" "}
                    <MathText text={question.correctAnswer} />
                    </p>
                  )}
                  <p>
                    <strong>Explanation:</strong>{" "}
                    <MathText text={question.explanation} />
                  </p>
                  {timedOut ? (
                    <p className="mt-1.5 text-xs font-medium text-ink-400">
                      A life is lost — answer faster next time!
                    </p>
                  ) : sameAnswer(selected, question.correctAnswer) && lastAward ? (
                    <p className="mt-1.5 text-xs font-medium text-ink-400">
                      +{lastAward.base} base
                      {lastAward.speed > 0
                        ? ` · +${lastAward.speed} speed bonus`
                        : ""}
                      {lastAward.combo > 0
                        ? ` · +${lastAward.combo} streak bonus`
                        : ""}{" "}
                      = +{lastAward.total} points — correct, nice work!
                      {powerUpTileKind(current)
                        ? ` Power-up tile — you earned: ${POWER_UP_LABELS[powerUpTileKind(current) ?? "fifty"]}.`
                        : ""}
                      {relayActive ? " Those points go to the team score." : ""}
                    </p>
                  ) : (
                    <p className="mt-1.5 text-xs font-medium text-ink-400">
                      Not quite — the correct answer is highlighted above. A
                      life is lost.
                    </p>
                  )}
                  {/* Co-Op Relay handoff preview: who answers next, so
                      the device can be passed before tapping Next. */}
                  {relayActive && relayNextName &&
                    !(current + 1 >= game.questions.length || lives <= 0) && (
                    <p className="mt-1.5 text-xs font-bold text-emerald-700">
                      Next up: {relayNextName} — pass the device to them.
                    </p>
                  )}
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={nextQuestion}
                      className="btn-primary"
                    >
                      {current + 1 >= game.questions.length || lives <= 0
                        ? relayActive
                          ? "See team results"
                          : "See Results"
                        : relayActive && relayNextName
                          ? `Next — ${relayNextName}'s turn`
                          : playerCount > 1
                            ? passPrompt(turn, playerCount)
                            : "Next Question"}
                    </button>
                    {selected !== "__timeout__" && !sameAnswer(selected, question.correctAnswer) && (
                      <button
                        type="button"
                        onClick={() => {
                          setTutorContext(
                            `In a Battle Arena game titled "${game.title}", the question was: "${question.question}". The options were: ${question.options.join("; ")}. The correct answer is "${question.correctAnswer}" but the player chose "${selected}". Explain why the chosen answer is wrong and why the correct answer is right.`
                          );
                          setTutorOpen(true);
                        }}
                        className="btn-secondary"
                      >
                        <Sparkles className="h-4 w-4 text-brand-600" /> Ask AI Tutor
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* The Realm (Wave 9, item 4 — 3D world in Wave 17):
              the animated world for the chosen concept. Same
              questions, same scoring, same timer and lives as
              trivia — only the world around them changes. On a
              WebGL browser the game plays in the full interactive
              3D world (ArenaWorld3D, lazily loaded); without WebGL
              it plays in the 2D realm instead, and the banner says
              so plainly — never pretending the 2D board is 3D.
              Multiplayer (including two-player) plays here turn by
              turn on the shared device, with one token per player;
              a lobby's players are the tokens when the game was
              started from one. */}
          {playMode === "realm" && question && !overtime && (
            <>
              {arenaWorldMode === "3d" ? (
                <ArenaWorld3D
              concept={chosenConcept}
              gameSpec={gameSpec}
              questions={game.questions}
              current={current}
              turn={turn}
              playerLabels={
                relayActive && relayRoster
                  ? relayRoster
                  : scores.map((_, i) => `Player ${i + 1}`)
              }
              scores={scores}
              correctCounts={playerStats.map((s) => s.correct)}
              lives={lives}
              streaks={streaks}
              powerUps={powerUps}
              shieldActive={shieldActive}
              removedOptions={removedOptions}
              selected={selected}
              timedOut={timedOut}
              timeLeft={timeLeft}
              timedSeconds={timedSeconds}
              lastAward={lastAward}
              relayActive={relayActive}
              relayHandoff={relayHandoff}
              relayNextName={relayNextName}
              isLastQuestion={
                current + 1 >= game.questions.length || lives <= 0
              }
              onPick={pick}
              onNext={nextQuestion}
              onUsePowerUp={usePowerUp}
              onAskTutor={openTutorForCurrentMiss}
              onReady={(ready) => setWorldReady(ready)}
              onPausedChange={(paused) => {
                arenaPausedRef.current = paused;
              }}
              onQuestionPanelReady={handleRealmPanelReady}
                />
              ) : arenaWorldMode === "2d-fallback" ? (
                <ArenaOverlay label="Battle Realm game" className="space-y-4">
                  <div className="sticky top-0 z-20 -mx-1 flex flex-wrap items-center gap-2 rounded-2xl bg-white/95 px-2 py-2 shadow-sm backdrop-blur">
                    <h3 className="text-lg font-extrabold tracking-tight">
                      {gameSpec ? gameSpec.title : "Battle Realm"}
                    </h3>
                    <button
                      type="button"
                      className="btn-secondary ml-auto px-3 py-1.5 text-sm"
                      aria-pressed={realmPaused}
                      onClick={() => {
                        const next = !realmPaused;
                        setRealmPaused(next);
                        arenaPausedRef.current = next;
                      }}
                    >
                      {realmPaused ? "Resume" : "Pause"}
                    </button>
                    <button type="button" onClick={restart} className="btn-ghost">
                      Leave game
                    </button>
                  </div>
                  <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm font-medium text-amber-800 ring-1 ring-inset ring-amber-200">
                    2D fallback — this browser doesn&apos;t support WebGL 3D,
                    so you&apos;re playing the 2D realm instead. Everything
                    else is the same: the same questions, tiles, and
                    power-ups.
                  </p>
                  <ArenaRealm
              concept={chosenConcept}
              gameSpec={gameSpec}
              questions={game.questions}
              current={current}
              turn={turn}
              playerLabels={
                relayActive && relayRoster
                  ? relayRoster
                  : scores.map((_, i) => `Player ${i + 1}`)
              }
              scores={scores}
              correctCounts={playerStats.map((s) => s.correct)}
              lives={lives}
              streaks={streaks}
              powerUps={powerUps}
              shieldActive={shieldActive}
              removedOptions={removedOptions}
              selected={selected}
              timedOut={timedOut}
              timeLeft={timeLeft}
              timedSeconds={timedSeconds}
              lastAward={lastAward}
              relayActive={relayActive}
              relayHandoff={relayHandoff}
              relayNextName={relayNextName}
              isLastQuestion={
                current + 1 >= game.questions.length || lives <= 0
              }
              onPick={pick}
              onNext={nextQuestion}
              onUsePowerUp={usePowerUp}
              onAskTutor={openTutorForCurrentMiss}
              onQuestionPanelReady={handleRealmPanelReady}
                  />
                </ArenaOverlay>
              ) : (
                <div className="mt-4 rounded-2xl border border-ink-100 bg-white p-6 text-center text-sm font-medium text-ink-400">
                  <Loader2 className="mx-auto h-5 w-5 animate-spin text-brand-600" />
                  <p className="mt-2">Checking for 3D support…</p>
                </div>
              )}
            </>
          )}

          {playMode === "flashcards" && cards.length > 0 && (
            <div className="mt-4 text-center">
              <button
                type="button"
                onClick={() => setFlipped((v) => !v)}
                className="card card-hover mx-auto flex min-h-44 w-full max-w-md cursor-pointer flex-col items-center justify-center bg-gradient-to-br from-brand-50 to-white p-6 text-lg font-bold text-ink-900"
              >
                {flipped ? cards[cardIndex].back : cards[cardIndex].front}
                <span className="mt-2 text-xs font-medium text-ink-400">
                  Tap to flip
                </span>
              </button>
              <p className="mt-2 text-sm font-medium text-ink-400">
                {knownCount} marked as known
              </p>
              <div className="mt-3 flex justify-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setFlipped(false);
                    setCardIndex((i) => Math.max(0, i - 1));
                  }}
                  disabled={cardIndex === 0}
                  className="btn-secondary"
                >
                  Previous
                </button>
                <button
                  type="button"
                  onClick={() => setKnownCount((c) => c + 1)}
                  className="rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700 active:scale-[0.98]"
                >
                  I knew it
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFlipped(false);
                    setCardIndex((i) => Math.min(cards.length - 1, i + 1));
                  }}
                  disabled={cardIndex >= cards.length - 1}
                  className="btn-primary"
                >
                  Next
                </button>
              </div>
            </div>
          )}

          {playMode === "matching" && matchingCards.length > 0 && (
            <div className="mt-4">
              <p className="text-sm leading-relaxed text-ink-400">
                Tap one card on each side to make a pair. Score: {matchScore} pts
                · {matchingProgressLabel(matched.size, matchingCards.length)}.
              </p>
              {matchMessage && (
                <p className="mt-2 text-sm font-bold text-ink-700">{matchMessage}</p>
              )}
              <div className="mt-3 grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  {matchingCards.map((c, i) => (
                    <button
                      key={i}
                      type="button"
                      disabled={matched.has(i)}
                      onClick={() => pickMatch(i, null)}
                      className={`w-full rounded-lg border px-3 py-2.5 text-left text-sm font-medium ${
                        matched.has(i)
                          ? "option-correct"
                          : pickedFront === i
                            ? "border-brand-600 bg-brand-50"
                            : ""
                      }`}
                    >
                      {c.front}
                    </button>
                  ))}
                </div>
                <div className="space-y-2">
                  {shuffledBacks.map((entry, bi) => (
                    <button
                      key={bi}
                      type="button"
                      disabled={matched.has(entry.index)}
                      onClick={() => pickMatch(null, bi)}
                      className={`w-full rounded-lg border px-3 py-2.5 text-left text-sm font-medium ${
                        matched.has(entry.index)
                          ? "option-correct"
                          : pickedBack === bi
                            ? "border-brand-600 bg-brand-50"
                            : ""
                      }`}
                    >
                      {entry.back}
                    </button>
                  ))}
                </div>
              </div>
              {matchDone && (
                <p className="mt-3 text-center font-semibold text-green-700">
                  All matched! Final score: {matchScore} pts
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {game && finished && (playMode === "trivia" || playMode === "realm") && (
        <div className="arena-pop relative mt-6 overflow-hidden rounded-2xl border border-ink-100 bg-white p-6 text-center shadow-card">
          {showConfetti && (
            <div
              aria-hidden
              className="pointer-events-none absolute inset-0 overflow-hidden"
            >
              {confettiPieces.map((p, i) => (
                <span
                  key={i}
                  className="arena-confetti absolute top-0"
                  style={{
                    left: `${p.left}%`,
                    width: p.size,
                    height: p.round ? p.size : p.size * 0.5,
                    backgroundColor: p.color,
                    borderRadius: p.round ? "50%" : "2px",
                    animationDelay: `${p.delay}s`,
                    animationDuration: `${p.duration}s`,
                  }}
                />
              ))}
            </div>
          )}
          <Trophy className="mx-auto h-12 w-12 text-amber-500" />
          <h3 className="mt-2 text-2xl font-extrabold tracking-tight">
            {lives <= 0
              ? "Out of Lives!"
              : relayActive
                ? "Team Result!"
                : "Game Over!"}
          </h3>
          <p className="text-sm font-medium text-ink-400">{game.title}</p>
          {bountyNote && (
            <p className="mx-auto mt-2 max-w-md rounded-xl bg-amber-50 px-3 py-2 text-sm font-bold text-amber-900 ring-1 ring-inset ring-amber-200">
              {bountyNote}
            </p>
          )}
          {bankedNote && (
            <p className="mx-auto mt-2 max-w-md rounded-xl bg-amber-50 px-3 py-2 text-sm font-bold text-amber-900 ring-1 ring-inset ring-amber-200">
              {bankedNote}
            </p>
          )}
          {bossOutcome && bossState && (
            <p className="mx-auto mt-2 max-w-md rounded-xl bg-rose-50 px-3 py-2 text-sm font-bold text-rose-900 ring-1 ring-inset ring-rose-200">
              {bossOutcome === "won"
                ? `Boss beaten! You defeated ${bossState.boss.name} (${bossState.boss.difficulty}, ${bossState.boss.maxHp} HP) with ${bossState.playerHp} HP to spare.`
                : `${bossState.boss.name} beat you — the boss had ${bossState.boss.hp} HP left. Try again on an easier difficulty!`}
            </p>
          )}
          {wagerResult && (
            <p className="mx-auto mt-2 max-w-md rounded-xl bg-violet-50 px-3 py-2 text-sm font-bold text-violet-900 ring-1 ring-inset ring-violet-200">
              Wager settled: you bet {wagerResult.bet} pts on the final
              question and {wagerResult.delta >= 0 ? `won +${wagerResult.delta}` : `lost ${wagerResult.delta}`} pts.
            </p>
          )}
          {overtimeNote && (
            <p className="mx-auto mt-2 max-w-md rounded-xl bg-amber-50 px-3 py-2 text-sm font-bold text-amber-900 ring-1 ring-inset ring-amber-200">
              {overtimeNote}
            </p>
          )}
          {/* Co-Op Relay team result: the one team score, big, then
              each teammate's real contribution — correct/answered
              counted from the answers actually given, never
              estimated. No "Winner — Player X": the team won or lost
              together, so the ranked list below is replaced. */}
          {relayActive && relayRoster && (
            <div className="mx-auto mt-4 max-w-md space-y-2 text-left">
              <p className="rounded-xl bg-emerald-50 px-4 py-3 text-center ring-1 ring-inset ring-emerald-200">
                <span className="block text-sm font-bold text-emerald-900">
                  🤝 Team result — {relayRoster.join(", ")}
                </span>
                <span className="mt-1 block text-3xl font-extrabold text-emerald-900">
                  {relayScore} pts
                </span>
                <span className="mt-1 block text-xs font-medium text-emerald-800">
                  {relayResults.reduce((n, r) => n + r.correct, 0)} of{" "}
                  {relayResults.reduce((n, r) => n + r.answered, 0)} correct
                  as a team
                </span>
              </p>
              {relayResults.map((row, i) => (
                <div
                  key={`${row.name}-${i}`}
                  className="rounded-xl border border-ink-100 bg-white px-4 py-3 text-sm shadow-sm"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold">{row.name}</span>
                    <span className="font-extrabold">{row.points} pts</span>
                  </div>
                  <p className="mt-1 text-xs font-medium text-ink-400">
                    {row.correct} of {row.answered} correct ·{" "}
                    {row.answered > 0
                      ? Math.round((row.correct / row.answered) * 100)
                      : 0}
                    % accuracy
                  </p>
                </div>
              ))}
            </div>
          )}
          {!relayActive && rankedPlayers[0] && (
            <p className="mt-2">
              <span className="chip-amber">
                <Sparkles className="h-3.5 w-3.5" /> Player{" "}
                {rankedPlayers[0].player}:{" "}
                {rankFor(
                  rankedPlayers[0].accuracy,
                  rankedPlayers[0].bestStreak
                )}
              </span>
            </p>
          )}
          {!relayActive && (
          <div className="mx-auto mt-4 max-w-md space-y-2 text-left">
            {rankedPlayers.map((row, rank) => (
              <div
                key={row.player}
                className="rounded-xl border border-ink-100 bg-white px-4 py-3 text-sm shadow-sm"
              >
                <div className="flex items-center justify-between">
                  <span className="font-bold">
                    {rank === 0 ? "Winner — " : ""}Player {row.player}
                  </span>
                  <span className="font-extrabold">{row.score} pts</span>
                </div>
                <p className="mt-1 text-xs font-medium text-ink-400">
                  {row.correct} of {row.answered} correct ·{" "}
                  {Math.round(row.accuracy * 100)}% accuracy · best streak{" "}
                  {row.bestStreak}
                  {row.bonus > 0 ? ` · +${row.bonus} bonus pts` : ""}
                </p>
              </div>
            ))}
          </div>
          )}
          {/* Wave 63 (#4): shareable result card — real score,
              preview first, nothing sent until they tap share. */}
          <div className="mt-4 flex justify-center">
            {relayActive && relayRoster ? (
              <ShareResultCard
                data={{
                  kind: "arena",
                  headline: `${relayScore} pts`,
                  topic: game.title,
                  detail: `${relayResults.reduce((n, r) => n + r.correct, 0)} of ${relayResults.reduce((n, r) => n + r.answered, 0)} correct as a team`,
                }}
              />
            ) : rankedPlayers[0] ? (
              <ShareResultCard
                data={{
                  kind: "arena",
                  headline: `${rankedPlayers[0].score} pts`,
                  topic: game.title,
                  detail: `${rankedPlayers[0].correct} of ${rankedPlayers[0].answered} correct · ${Math.round(rankedPlayers[0].accuracy * 100)}% accuracy`,
                  streak: rankedPlayers[0].bestStreak,
                }}
              />
            ) : null}
          </div>
          {placementBusy && (
            <p className="mt-3 text-sm font-medium text-ink-400">
              Saving your score to the leaderboard…
            </p>
          )}
          {placement && (
            <p className="mt-3">
              <span className="chip-amber">
                <Trophy className="h-3.5 w-3.5" /> You placed #
                {placement.rank} on the {placement.gameTitle} board!
              </span>
            </p>
          )}
          {!user && !placementBusy && !relayActive && (
            <p className="mx-auto mt-3 max-w-md text-xs leading-relaxed text-ink-400">
              Sign in to put your scores on the shared leaderboard — for now
              your best score is saved on this device only.
            </p>
          )}
          {relayActive && (
            <p className="mx-auto mt-2 max-w-md text-xs leading-relaxed text-ink-400">
              Relay team scores aren&apos;t ranked on the shared board —
              the team score above is one team&apos;s result, not one
              player&apos;s. It&apos;s the total to beat next time.
            </p>
          )}
          {user && playerCount > 1 && !relayActive && (
            <p className="mx-auto mt-2 max-w-md text-xs leading-relaxed text-ink-400">
              Only Player 1&apos;s score goes on the shared board
              (that&apos;s you, the signed-in player) — the other
              players&apos; scores stay on this device.
            </p>
          )}
          {/* One-tap publishing for the finished game. The game was
              auto-saved when it was built, so Publish flips that exact
              saved game public — no dialog, no re-typing. */}
          {user && savedGameRowId && (
            <div className="mx-auto mt-4 max-w-md">
              {gamePublished ? (
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <span className="chip-amber">
                    <Check className="h-3.5 w-3.5" /> Published ✓
                  </span>
                  <button
                    type="button"
                    onClick={unpublishGame}
                    disabled={publishingGame}
                    className="btn-secondary"
                  >
                    <EyeOff className="h-4 w-4" /> Unpublish
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={publishGame}
                  disabled={publishingGame}
                  className="btn-primary"
                >
                  <Globe className="h-4 w-4" />
                  {publishingGame ? "Publishing…" : "Publish this game"}
                </button>
              )}
              <p className="mt-2 text-xs leading-relaxed text-ink-400">
                Publishing makes this game public — anyone can play it from
                Browse. Don&apos;t publish anything with personal information
                in it.
              </p>
              {publishNote && (
                <p className="mt-1 text-xs font-semibold text-emerald-700">
                  {publishNote}
                </p>
              )}
            </div>
          )}
          {!user && (
            <p className="mx-auto mt-3 max-w-md text-xs leading-relaxed text-ink-400">
              Sign in to publish this game to Browse.
            </p>
          )}
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            <button type="button" onClick={replayGame} className="btn-primary">
              <RotateCcw className="h-4 w-4" /> Replay this game
            </button>
            <button
              type="button"
              onClick={() => openBoard("arena", game.title)}
              className="btn-secondary"
            >
              <Trophy className="h-4 w-4" /> View leaderboard
            </button>
            {misses.length > 0 && onReviewMisses && (
              <button
                type="button"
                onClick={() => onReviewMisses(misses)}
                className="btn-secondary"
                title="Send the questions you missed into your Review queue for spaced practice"
              >
                <BookOpen className="h-4 w-4 text-brand-600" /> Review your
                misses ({misses.length})
              </button>
            )}
            {/* Feedback offer (Wave 9, item 4e): the pinned
                FeedbackModal contract — open, onClose, topic, userId. */}
            <button
              type="button"
              onClick={() => setFeedbackOpen(true)}
              className="btn-secondary"
              title="Tell us what you thought of this game"
            >
              <MessageSquareHeart className="h-4 w-4" /> How was this game?
            </button>
            <button type="button" onClick={restart} className="btn-secondary">
              <Play className="h-4 w-4" /> New Game
            </button>
          </div>
        </div>
      )}

      {game && (
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          {templates && templates.length > 0 && (
            <button
              type="button"
              onClick={backToTemplates}
              className="btn-secondary"
            >
              <ArrowLeft className="h-4 w-4" /> Back to templates
            </button>
          )}
          <button
            type="button"
            onClick={restart}
            className="btn-secondary"
          >
            <RotateCcw className="h-4 w-4" /> New Game
          </button>
        </div>
      )}

      {boardOpen && (
        <div className="mt-4 rounded-2xl border border-ink-100 bg-white p-5 shadow-card">
          <div className="flex items-center gap-2">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-accent-400 to-accent-600 text-white shadow-glow">
              <Trophy className="h-5 w-5" />
            </span>
            <div>
              <h3 className="text-lg font-extrabold tracking-tight">
                Leaderboards
              </h3>
              <p className="text-sm text-ink-400">
                Real scores from real finished games — nothing here is made
                up.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setBoardOpen(false)}
              className="btn-ghost ml-auto"
              aria-label="Close leaderboards"
            >
              <XCircle className="h-4 w-4" />
              <span className="hidden sm:inline">Close</span>
            </button>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            {(["overall", "arena"] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => openBoard(t)}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium ${
                  boardTab === t
                    ? "bg-gradient-to-b from-brand-500 to-brand-600 text-white shadow-glow"
                    : "bg-ink-100 text-ink-700 hover:bg-ink-200"
                }`}
              >
                {t === "overall" ? "Overall" : "By arena"}
              </button>
            ))}
            {boardTab === "arena" && arenaTitles.length > 0 && (
              <select
                value={boardGameTitle ?? ""}
                onChange={(e) => openBoard("arena", e.target.value)}
                className="input w-auto"
                aria-label="Choose an arena"
              >
                {arenaTitles.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            )}
          </div>

          {boardTableMissing && (
            <p className="feedback-neutral mt-3">
              Leaderboards need a quick database update before scores can
              appear — your games still save locally.
            </p>
          )}
          {boardNote && (
            <p className="feedback-neutral mt-3">{boardNote}</p>
          )}

          {boardLoading ? (
            <p className="mt-4 flex items-center gap-2 text-sm text-ink-400">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading the
              board…
            </p>
          ) : boardEntries.length === 0 ? (
            <p className="mt-4 text-sm font-medium text-ink-400">
              No scores yet — finish a game to be the first on the board!
            </p>
          ) : (
            <ol className="mt-4 space-y-2">
              {boardEntries.map((row) => (
                <li
                  key={`${row.userId}-${row.playedAt}`}
                  className={`flex items-center gap-3 rounded-xl border px-4 py-3 text-sm ${
                    row.isMe
                      ? "border-amber-300 bg-amber-50"
                      : "border-ink-100 bg-white"
                  }`}
                >
                  <span className="w-8 shrink-0 text-center font-extrabold">
                    #{row.rank}
                  </span>
                  <Avatar
                    displayName={row.displayName}
                    avatarChoice={avatarByUserId[row.userId] ?? null}
                    size={32}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-bold">
                      {row.displayName}
                      {row.isMe ? " (you)" : ""}
                    </span>
                    <span className="block truncate text-xs text-ink-400">
                      @{row.username} · {Math.round(row.accuracy * 100)}%
                      accuracy · best streak {row.bestStreak}
                    </span>
                  </span>
                  <span className="shrink-0 font-extrabold">
                    {row.score} pts
                  </span>
                </li>
              ))}
            </ol>
          )}

          {user && myBoardBest && myBoardRank !== null && (
            <p className="mt-3 text-sm font-semibold">
              You are #{myBoardRank} — your best: {myBoardBest.score} pts (
              {Math.round(myBoardBest.accuracy * 100)}% accuracy)
            </p>
          )}
          {user && !myBoardBest && !boardLoading && !boardTableMissing && (
            <p className="mt-3 text-sm text-ink-400">
              You haven&apos;t played a ranked game yet — finish one to get
              on the board.
            </p>
          )}
          {signedOutArenaBest && (
            <p className="mt-3 text-sm font-semibold">
              Your best on this device for {boardGameTitle}:{" "}
              {signedOutArenaBest.score} pts (
              {Math.round(signedOutArenaBest.accuracy * 100)}% accuracy)
            </p>
          )}

          {localBests.length > 0 && (
            <div className="mt-4 border-t border-ink-100 pt-3">
              <p className="text-xs font-bold uppercase tracking-wide text-ink-400">
                On this device only — not on the shared board
              </p>
              <ul className="mt-2 space-y-1.5">
                {localBests.slice(0, 5).map((r, i) => (
                  <li
                    key={`${r.gameTitle}-${r.playedAt}-${i}`}
                    className="flex items-center justify-between gap-2 text-sm"
                  >
                    <span className="truncate">
                      {r.label} · {r.gameTitle}
                    </span>
                    <span className="shrink-0 font-bold">
                      {r.score} pts · {Math.round(r.accuracy * 100)}%
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      <TutorPanel
        open={tutorOpen}
        onClose={() => setTutorOpen(false)}
        context={tutorContext}
        title="Battle Arena Tutor"
      />
      <FeedbackModal
        open={feedbackOpen}
        onClose={() => setFeedbackOpen(false)}
        topic={game?.title}
        userId={user?.id ?? null}
      />
    </div>
  );
}
