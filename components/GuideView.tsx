"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import ReactMarkdown from "react-markdown";
import {
  ArrowLeft,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  EyeOff,
  Focus,
  Globe,
  GraduationCap,
  Lightbulb,
  ListTree,
  Loader2,
  Plus,
  RotateCcw,
  Search,
  Send,
  Sparkles,
  Swords,
  Wrench,
  XCircle,
} from "lucide-react";
import {
  getGuideById,
  getProfilesByIds,
  listFriendships,
  sendGuideToFriend,
  setGuidePublic,
  updateGuideContent,
  type Profile,
} from "@/lib/supabase";
import {
  filterProfilesToSchoolMembers,
  listSameSchoolUserIds,
} from "@/lib/friends";
import {
  hasEnrichment,
  requestEnrichment,
} from "@/lib/enrichGuide";
import {
  countGuideQuestions,
  describeQuestionGrowth,
  guideQuestionTotal,
  scoredQuestionTotal,
  MIN_GUIDE_QUESTIONS,
  questionFloorNote,
} from "@/lib/questionCount";
import {
  shouldAutoTopUpOnOpen,
  topUpGuideToFloor,
  topUpMissing,
} from "@/lib/questionTopUpClient";
import { countAutoGradeableQuestions } from "@/lib/finalTest";
import Avatar from "@/components/Avatar";
import MessageTeacherCard from "@/components/MessageTeacherCard";
import TargetedPractice, { type StudyModule } from "./TargetedPractice";
import PersonalizedPractice from "./PersonalizedPractice";
import {
  applyAnswer, MASTERY_STREAK, useGuideErrors, type ErrorAnswerInput, localGuideKey,
} from "@/lib/errorTracking";
import {
  FINAL_REVIEW_CHECKPOINT_KEY,
  checkpointKeyForModule,
  checkpointTotals,
  clearGuideProgress,
  emptyGuideProgress,
  loadGuideProgress,
  updateGuideProgress,
  type FinalTestResult,
  type GuideProgressSnapshot,
} from "@/lib/guideProgress";
import { recordActivityNow } from "@/lib/activity";
import { recordStudyPactActivity } from "@/lib/studyPactClient";
import { MasteryBadge, MasterySummary } from "./MasteryBadge";
import StudyPlan from "./StudyPlan";
import ConfidencePulse from "./ConfidencePulse";
import ExplainButtons from "./ExplainButtons";
import TeachBack, { type TeachBackResult } from "./TeachBack";
import Confetti from "./Confetti";
import Pronunciation from "./Pronunciation";
import ShowYourReasoning from "./ShowYourReasoning";
import SectionCheckpoint from "./SectionCheckpoint";
import GuideVideos from "./GuideVideos";
import GuideNavBar, { type GuideNavSection } from "./GuideNavBar";
import GivenResources from "./GivenResources";
import GuideSources from "./GuideSources";
import GuideExtras from "./GuideExtras";
import { weakConcepts } from "@/lib/errorTracking";
import type { ResolvedGuideVideos } from "@/lib/guideSources";
import type { GivenResource } from "@/lib/guideSchema";
import WhyWrongList, { type WhyWrongEntryLike } from "./WhyWrongList";
import PreTest from "./PreTest";
import TutorPanel from "./TutorPanel";
import BuilderBot from "./BuilderBot";
import MeetYourBots from "./MeetYourBots";
import { studyHoursLabel, studyTimeFitNote, thinGuideNote } from "@/lib/studyTime";
import WorksheetSection from "./WorksheetSection";
import CurveballSection from "./CurveballSection";
import GuideSlots from "./GuideSlots";
import ConceptMapView from "./ConceptMapView";
import SnapToSolve from "./SnapToSolve";
import ExamWarmup from "./ExamWarmup";
import GuideBatch3Tools from "./GuideBatch3Tools";
import ConfessionsPoll from "./ConfessionsPoll";
import { guidePollPeriod, guidePollTopics } from "@/lib/classPoll";
import FinalTestCard from "./FinalTestCard";
import { InfinitePracticeLaunch } from "./InfinitePractice";
import type { AutopsyAttempt } from "@/lib/autopsy";
import { citationCoverage, conceptSourceRef } from "@/lib/sourceGrounding";
import {
  buildArenaExportSourceFromResult,
  writePendingArenaExport,
  type ArenaExportSource,
} from "@/lib/arenaExport";
import type { GenerateResult } from "@/app/page";

type QuizQuestion = {
  question: string;
  options: string[];
  correctAnswer: string;
  explanation: string;
  /** One entry per wrong option, saying why it is wrong. */
  whyWrong?: WhyWrongEntryLike[];
};

type TocEntry = {
  id: string;
  label: string;
  kind: string;
};

function formatDate(value?: string): string {
  if (!value) return "";
  try {
    return new Date(value).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  } catch {
    return value;
  }
}

/**
 * A saved guide rendered as its own mini-site: sidebar table of contents,
 * search-within-guide, reading progress, collapsible modules, and every
 * section of a deep guide (objectives, cheat sheet, glossary, real-world
 * applications, FAQ, final review) plus practice, checkpoints, and quiz.
 * Self-contained — used by the dedicated /guide/[id] page.
 */
export default function GuideView({
  result,
  meta,
  backHref = "/",
  guideKey = null,
  userId = null,
  /** The saved row id — Builder Bot needs it to save edits. Null for
   *  unsaved in-session guides (no bot there). */
  guideId = null,
  /** True only when the signed-in user owns this guide. Builder Bot
   *  only ever edits the owner's own guides. */
  isOwner = false,
  /** Called with the updated guide after Builder Bot saves a change,
   *  so the page re-renders with the new content. */
  onGuideUpdated,
  /** Open Builder Bot on first render (from ?bot=1). */
  builderBotOpen = false,
  /** Optional direct handoff for "Turn into Battle Arena". When the
   *  parent wires it, the export jumps straight to the Arena; when
   *  absent, the export is stored as a pending export and the Arena
   *  picks it up the next time it mounts (see turnIntoArena). */
  onTurnIntoArena,
  /** Study Mode locks (Batch 4, B6) — when a teacher's session is
   *  active, hints / re-levelling / similar problems / pinned notes
   *  are blocked in the guide. Absent on the /guide/[id] page, which
   *  has no school context: no lock there. */
  studyModeLocks,
  /** Age & grade tier (Batch 4, B8) — passed to GuideExtras so its
   *  AI extras (re-levelling, Spot the Lie, career connector, …)
   *  use the student's level. Absent on the /guide/[id] page: the
   *  GuideExtras default (Middle) applies there. */
  ageTier,
  /** Wave 30 Job C — the signed-in student's school, for the
   *  "Message your teacher" card under the title. Absent (null) for
   *  non-school accounts: the card then renders nothing. */
  schoolId = null,
}: {
  result: GenerateResult;
  meta?: {
    authorName?: string;
    createdAt?: string;
    educationLevel?: string;
    testTiming?: string;
  };
  backHref?: string;
  /**
   * The guide copy's error-tracking key — "guide:<study_guides row id>"
   * for a saved/published/shared guide. Errors are private to the
   * signed-in user (userId): opening someone else's published guide
   * starts with a clean slate, and your errors on it are tracked only
   * for you. Null when the guide has no stable copy (errors then stay
   * in this session only).
   */
  guideKey?: string | null;
  userId?: string | null;
  guideId?: string | null;
  isOwner?: boolean;
  onGuideUpdated?: (guide: GenerateResult) => void;
  builderBotOpen?: boolean;
  onTurnIntoArena?: (source: ArenaExportSource) => void;
  studyModeLocks?: import("@/lib/studyMode").StudyModeLocks;
  ageTier?: import("@/lib/ageTier").AgeTierId;
  schoolId?: string | null;
}) {
  const modules: StudyModule[] = result.modules ?? [];
  const quiz: QuizQuestion[] = result.quiz ?? [];
  /** Honest thin-guide label (see lib/studyTime.ts thinGuideNote):
   *  null when the guide meets its session's depth floor. The live
   *  canonical question total rides along (Wave 21 Job B): a
   *  compact guide that still meets the 20-question floor is
   *  labelled as shorter on sections with a complete question set,
   *  not as "below depth". Computed inline here because this runs
   *  before the `totalQuestions` const below. */
  const thinNote = thinGuideNote(
    modules.length,
    modules.reduce((n, m) => n + (m.concepts?.length ?? 0), 0),
    result.studyHours,
    guideQuestionTotal(result)
  );

  /** Honest question-floor + source-grounding notes (Dec 1–3
   *  mega-spec, items 2 + 8): the 20-question floor label, computed
   *  LIVE from the guide on screen — the server-attached note was
   *  written before the enrichment pass landed, so it said "7
   *  questions" on a guide that really held 13+ (Dec 5 live bug).
   *  The source-grounding flag covers concepts not traced to an
   *  uploaded file. Both render as plain banners near the top. */
  const questionNote = questionFloorNote(result);
  // Manual "Generate more questions" (Dec 5 fix): the same top-up
  // loop the fresh-generation flow runs automatically. A thin guide
  // opened here grows to the floor on one tap; the result is saved
  // back to the row when this is the owner's copy.
  const [topUpStatus, setTopUpStatus] = useState<{
    state: "running" | "done" | "failed";
    total: number;
  } | null>(null);
  async function runTopUpNow() {
    if (topUpStatus?.state === "running") return;
    // Wave 35 Job A: also run when total >= 20 but auto-gradeable
    // MCQs < 20, or the final test can never start.
    if (topUpMissing(result) === 0) return;
    setTopUpStatus({
      state: "running",
      total: countGuideQuestions(result).total,
    });
    const topped = await topUpGuideToFloor({
      guide: result as unknown as Record<string, unknown>,
      ageTier,
      onProgress: (total) => setTopUpStatus({ state: "running", total }),
    });
    if (topped.added > 0) {
      const next = topped.guide as unknown as typeof result;
      setTopUpStatus({
        state: topped.reachedFloor ? "done" : "failed",
        total: topped.total,
      });
      // Wave 20 Job B: this runs AFTER first render (manual tap,
      // or the auto top-up once enrichment settles) — name the
      // growth in the emerald note, same as the enrichment merge
      // above, so the total never rises silently.
      const growth = describeQuestionGrowth(
        countGuideQuestions(result),
        countGuideQuestions(next),
      );
      if (growth) {
        setGrowthNote(
          `This guide grew after it first opened: ${growth} arrived.`
        );
      }
      onGuideUpdated?.(next);
      if (isOwner && guideId && userId) {
        await updateGuideContent({
          id: guideId,
          userId,
          guide: topped.guide,
          quiz: next.quiz,
        });
      }
    } else {
      setTopUpStatus({ state: "failed", total: topped.total });
    }
  }
  const coverage = citationCoverage({
    modules: modules.map((m) => ({
      concepts: m.concepts.map((c) => ({
        title: c.title,
        sourceRef: (c as { sourceRef?: string }).sourceRef,
      })),
    })),
    givenResources: (result as unknown as { givenResources?: GivenResource[] }).givenResources ?? [],
  });

  /** "Given resources" — the materials the teacher gave for this unit
   *  (the files uploaded when the guide was made). Stored in the saved
   *  guide JSON by /api/generate. Read defensively: page.tsx's
   *  GenerateResult type does not carry the field yet, so a cast keeps
   *  this compiling until that type is extended. */
  const givenResources: GivenResource[] =
    (result as unknown as { givenResources?: GivenResource[] })
      .givenResources ?? [];

  /** Fields Builder Bot must not lose when it saves a new version:
   *  the study time (its schema does not carry the field) and the
   *  given resources (in the guide schema, but the model may still
   *  drop the field — re-attach the current list then, so the section
   *  never vanishes after the first edit). */
  function withPreservedFields(next: GenerateResult): GenerateResult {
    const nextResources = (
      next as unknown as { givenResources?: GivenResource[] }
    ).givenResources;
    return {
      ...next,
      studyHours: next.studyHours ?? result.studyHours,
      ...(nextResources && nextResources.length > 0
        ? { givenResources: nextResources }
        : givenResources.length > 0
          ? { givenResources }
          : {}),
    } as unknown as GenerateResult;
  }

  const [collapsedModules, setCollapsedModules] = useState<Record<number, boolean>>({});
  const [activeSection, setActiveSection] = useState("overview");
  const [searchQuery, setSearchQuery] = useState("");
  const [scrollProgress, setScrollProgress] = useState(0);

  // Quiz state (local to this view)
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const [quizOpen, setQuizOpen] = useState(false);

  // Practice / checkpoint progress (local to this view)
  const [practiceProgress, setPracticeProgress] = useState({ answered: 0, correct: 0 });
  const [checkpointByModule, setCheckpointByModule] = useState<
    Record<string, { answered: number; correct: number }>
  >({});
  // Final review is its own quiz (SectionCheckpoint), not a module
  // checkpoint — Wave 20 Job B keeps it in its own state instead of
  // the old `final` key inside checkpointByModule, so the module
  // checkpoint totals the readiness meter reads stay module-only.
  const [finalReviewProgress, setFinalReviewProgress] = useState({ answered: 0, correct: 0 });
  // Wave 31 Job C — the Graded Final Test's best result, recorded
  // by the test page into the snapshot (lib/guideProgress.ts
  // recordFinalTestResult). Read-only here: the test page owns
  // this slice, so it is deliberately NOT in the save effect
  // below — a stale open guide tab must never write a null over
  // a just-recorded result.
  const [finalTestBest, setFinalTestBest] = useState<FinalTestResult | null>(null);
  // Curveballs attempted: revealing a curveball's answer counts as
  // attempting it (they are never scored — see
  // lib/questionCount.ts scoredQuestionTotal).
  const [curveballAttempted, setCurveballAttempted] = useState<Record<number, boolean>>({});

  // Progress persistence (Wave 22 Job B): practice / checkpoint /
  // quiz / curveball answers used to live only in the state above,
  // so a reload reset "Your progress" to 0 and the readiness meter
  // to its module-only score — the Dec 9 re-test's 68% → 35% drop.
  // The answers now persist per (account, guide copy) in
  // localStorage (lib/guideProgress.ts) and are restored on load.
  // `progressSnapshot` is the restored snapshot the child
  // components sync their own answer maps from;
  // `progressRestoredKey` is null until the snapshot for THIS
  // account + guide has actually loaded, so the mount-time empty
  // state can never be saved over stored progress (and so the
  // children know when it is safe to start saving their slices).
  // The key is `${userId ?? "guest"}:${guideKey}` — one account's
  // answers never leak to the next account on a shared device.
  const [progressSnapshot, setProgressSnapshot] = useState<GuideProgressSnapshot>(() => emptyGuideProgress());
  const [progressRestoredKey, setProgressRestoredKey] = useState<string | null>(null);
  useEffect(() => {
    if (!guideKey) return;
    const snapshot = loadGuideProgress(userId ?? null, guideKey) ?? emptyGuideProgress();
    setProgressSnapshot(snapshot);
    setProgressRestoredKey(`${userId ?? "guest"}:${guideKey}`);
    setAnswers(snapshot.quizAnswers);
    setPracticeProgress(snapshot.practiceProgress);
    setCheckpointByModule(snapshot.checkpointProgress);
    setFinalReviewProgress(snapshot.finalReviewProgress);
    setFinalTestBest(snapshot.finalTestBest);
    setCurveballAttempted(snapshot.curveballAttempted);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guideKey, userId]);
  useEffect(() => {
    if (!guideKey || !progressRestoredKey) return;
    if (progressRestoredKey !== `${userId ?? "guest"}:${guideKey}`) return;
    updateGuideProgress(userId ?? null, guideKey, {
      quizAnswers: answers,
      practiceProgress,
      checkpointProgress: checkpointByModule,
      finalReviewProgress,
      curveballAttempted,
    });
  }, [answers, practiceProgress, checkpointByModule, finalReviewProgress, curveballAttempted, guideKey, userId, progressRestoredKey]);

  // AI Tutor (local to this view)
  const [tutorOpen, setTutorOpen] = useState(false);
  const [tutorContext, setTutorContext] = useState<string | undefined>(undefined);
  const [tutorTitle, setTutorTitle] = useState<string | undefined>(undefined);
  const [tutorPrefill, setTutorPrefill] = useState<{
    message: string;
    key: number;
  } | null>(null);

  // Builder Bot — edits this guide in plain words. Only for the owner
  // of a saved guide (guideId + isOwner); never on someone else's guide.
  const [builderBotOpenState, setBuilderBotOpenState] = useState(builderBotOpen);

  // Finishing sections (objectives, cheat sheet, applications, FAQ,
  // final review) for a guide that never got them. The standalone view
  // used to have no enrich path at all (2026-11-26), so a guide whose
  // background enrichment failed when it was generated could never
  // gain the sections here. Owner only, once per guide: enrich from
  // the guide's own text, persist to the saved row, and hand the
  // merged guide to the parent so this view re-renders with them.
  // While the sections are on their way the view shows a subtle
  // line; if every retry failed it offers a Retry button instead of
  // silently leaving the sections out.
  const enrichAttemptedForRef = useRef<string | null>(null);
  // Which saved guide the auto top-up below already ran for — once
  // per guide, so a re-render never starts a second top-up.
  const autoTopUpGuideRef = useRef<string | null>(null);
  const [enrichmentStatus, setEnrichmentStatus] = useState<
    "idle" | "pending" | "done" | "failed"
  >("idle");
  // Honest growth note (Wave 19 Job A): same as the inline view —
  // when the finishing sections land after first render, the
  // question total rises (final-review questions), and the Dec 8
  // re-test caught that rise happening with no note. Names exactly
  // what arrived. Cleared when a different guide opens.
  const [growthNote, setGrowthNote] = useState<string | null>(null);
  useEffect(() => {
    setGrowthNote(null);
  }, [guideId]);

  async function runEnrichment(): Promise<boolean> {
    if (!isOwner || !guideId || !userId) return false;
    setEnrichmentStatus("pending");
    const fields = await requestEnrichment({
      text: result.studyGuide,
      images: [],
      ageTier,
    });
    if (!fields) {
      setEnrichmentStatus("failed");
      return false;
    }
    const merged = { ...result, ...fields };
    // Wave 19 Job A: name the growth, never silently — the merged
    // guide can carry more questions than the one first shown (the
    // final-review quiz arrives with the finishing sections).
    const growth = describeQuestionGrowth(
      countGuideQuestions(result),
      countGuideQuestions(merged),
    );
    if (growth) {
      setGrowthNote(
        `This guide grew after it first opened: ${growth} arrived with the finishing sections.`
      );
    }
    await updateGuideContent({
      id: guideId,
      userId,
      guide: merged as unknown as Record<string, unknown>,
      quiz: merged.quiz,
    });
    setEnrichmentStatus("done");
    onGuideUpdated?.(merged);
    return true;
  }

  useEffect(() => {
    if (!isOwner || !guideId || !userId) return;
    if (hasEnrichment(result)) {
      setEnrichmentStatus("done");
      return;
    }
    if (enrichAttemptedForRef.current === guideId) return;
    enrichAttemptedForRef.current = guideId;
    void runEnrichment();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guideId, isOwner, userId]);

  // Auto top-up on open (Dec 5 fix): opening a saved guide on its
  // dedicated page (/guide/[id]) never ran the top-up — only the
  // manual "Generate more questions" button existed — so a thin
  // saved guide stayed thin until the student tapped. The inline
  // open path already tops up in the background; this mirrors it
  // here, reusing the same runTopUpNow (same "Adding more
  // questions… X/20" progress UI, same save back to the row).
  // Owner only, once per guide. It waits for the enrichment pass
  // above to settle first: both passes rewrite the guide object,
  // and a top-up applied on the pre-enrichment copy would be
  // clobbered by it (and vice versa). Anyone else keeps the manual
  // button.
  useEffect(() => {
    if (enrichmentStatus === "pending" || enrichmentStatus === "idle")
      return;
    if (
      !shouldAutoTopUpOnOpen({
        total: countGuideQuestions(result).total,
        autoGradeable: countAutoGradeableQuestions(result),
        isOwner: !!isOwner,
        guideId: guideId ?? null,
        alreadyAttemptedFor: autoTopUpGuideRef.current,
      })
    )
      return;
    autoTopUpGuideRef.current = guideId ?? null;
    void runTopUpNow();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guideId, isOwner, enrichmentStatus]);

  // One-tap Publish / Unpublish for the guide owner. The published
  // state is read from the saved row (GuideView only gets the guide
  // JSON, not the row), so it loads once when the owner opens the page.
  const [isPublic, setIsPublic] = useState<boolean | null>(null);
  const [publishing, setPublishing] = useState(false);
  // "Turn into Battle Arena" from the standalone page: the export is
  // stored and the Arena picks it up when it next mounts.
  const [arenaReady, setArenaReady] = useState(false);

  useEffect(() => {
    if (!guideId || !isOwner) return;
    let cancelled = false;
    getGuideById(guideId).then((row) => {
      if (!cancelled && row) setIsPublic(row.is_public ?? false);
    });
    return () => {
      cancelled = true;
    };
  }, [guideId, isOwner]);

  /** Build a Battle Arena game FROM this guide's actual content — its
   *  topic, modules, concepts and key facts, plus the options it was
   *  made with — without retyping anything. */
  function turnIntoArena() {
    const source = buildArenaExportSourceFromResult(
      result,
      {
        educationLevel: meta?.educationLevel,
        testTiming: meta?.testTiming,
      },
      guideId ?? undefined
    );
    if (onTurnIntoArena) {
      onTurnIntoArena(source);
      return;
    }
    writePendingArenaExport(source);
    setArenaReady(true);
  }

  /** Battle My Mistakes (Batch 3, item 6): a solo AI Boss Battle
   *  built ONLY from the questions this student actually missed on
   *  this guide copy (the weak concepts' last missed question +
   *  correct answer) — the same handler the inline guide has, so the
   *  saved-guide route offers it too. Nothing is invented: a concept
   *  with no recorded miss never appears. Hands the export to the
   *  parent when it wired onTurnIntoArena, else stores it as a
   *  pending export like turnIntoArena does. */
  function handleBattleMistakes() {
    const weak = weakConcepts(guideErrors.records);
    const missed = weak.filter((r) => r.lastQuestion && r.lastCorrect);
    if (missed.length === 0) return;
    const content = [
      `# ${result.guideTitle ?? "My Mistakes"} — Boss Battle (my missed questions only)`,
      ...missed.map(
        (r) =>
          `Q: ${r.lastQuestion}\nCorrect answer: ${r.lastCorrect}${r.lastExplanation ? `\nWhy: ${r.lastExplanation}` : ""}`
      ),
    ].join("\n\n");
    const source: ArenaExportSource = {
      topic: `${result.guideTitle ?? "My Mistakes"} — My Mistakes`,
      content,
    };
    if (onTurnIntoArena) {
      onTurnIntoArena(source);
      return;
    }
    writePendingArenaExport(source);
    setArenaReady(true);
  }

  /** MiniExplainer's "Turn into Battle Arena" (Batch 3): the same
   *  handoff as turnIntoArena, for one explainer topic + content. */
  function launchArenaFromTools(topic: string, content: string) {
    const source: ArenaExportSource = { topic, content };
    if (onTurnIntoArena) {
      onTurnIntoArena(source);
      return;
    }
    writePendingArenaExport(source);
    setArenaReady(true);
  }

  async function setPublic(next: boolean) {
    if (!guideId || publishing) return;
    setPublishing(true);
    const ok = await setGuidePublic(guideId, next);
    setPublishing(false);
    if (ok) setIsPublic(next);
  }

  // One-tap send to a friend (owner only, saved guide). Friends load
  // here so the guide page needs no extra plumbing.
  const [sendFriends, setSendFriends] = useState<Profile[]>([]);
  const [sendingTo, setSendingTo] = useState<string | null>(null);
  const [sendNotice, setSendNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!isOwner || !guideId || !userId) return;
    let alive = true;
    void (async () => {
      const list = await listFriendships(userId);
      const ids = list
        .filter((r) => r.status === "accepted")
        .map((r) =>
          r.requester_id === userId ? r.addressee_id : r.requester_id
        );
      const found = await getProfilesByIds([...new Set(ids)]);
      // School-only friending (Wave 9): a school account is only ever
      // offered same-school friends here; individuals pass through.
      const sameSchoolIds = await listSameSchoolUserIds(userId);
      if (alive)
        setSendFriends(filterProfilesToSchoolMembers(found, sameSchoolIds));
    })();
    return () => {
      alive = false;
    };
  }, [isOwner, guideId, userId]);

  async function sendToFriend(profile: Profile) {
    if (!userId || !guideId || sendingTo) return;
    setSendingTo(profile.user_id);
    const ok = await sendGuideToFriend({
      senderId: userId,
      recipientId: profile.user_id,
      guideId,
      snapshot: {
        topic: result.guideTitle ?? "Shared guide",
        education_level: meta?.educationLevel ?? null,
        test_timing: meta?.testTiming ?? null,
        guide: result as unknown as Record<string, unknown>,
        quiz: result.quiz ?? null,
        kind: "guide",
        game: null,
        author_name: meta?.authorName ?? null,
      },
    });
    setSendingTo(null);
    setSendNotice(
      ok
        ? `Sent to @${profile.username}.`
        : "Could not send that guide. Try again."
    );
  }

  // Videos for the Sources section — GuideVideos resolves them
  // lazily and reports them through onResolved; null until then.
  // Deduped by payload so a re-fetch of identical data never
  // re-renders the section.
  const [videoSources, setVideoSources] = useState<ResolvedGuideVideos | null>(null);
  const videoSourcesJsonRef = useRef<string | null>(null);
  const handleVideosResolved = useCallback((resolved: ResolvedGuideVideos) => {
    const json = JSON.stringify(resolved);
    if (videoSourcesJsonRef.current === json) return;
    videoSourcesJsonRef.current = json;
    setVideoSources(resolved);
  }, []);

  // When Builder Bot saves a new version, the guide content changes
  // under this view — reset per-question state so old answers can't
  // map onto changed questions.
  //
  // Wave 22 Job B — this used to fire on EVERY result change,
  // including the mount (which would wipe the progress the restore
  // effect above just loaded) and the enrichment / top-up merges
  // (which only ADD questions — wiping answers when a guide grows
  // is wrong). It now fires only when the guide's own text
  // actually changes: the signature is the content hash of the
  // study-guide markdown, which enrichment and top-up leave alone
  // (they add finishing sections / questions, never rewrite the
  // markdown) and Builder Bot rewrites. The first loaded version
  // only records the signature — the restore above owns the state
  // then. A rewrite also drops the stored snapshot, so the old
  // answers cannot come back on the next open.
  const contentSignatureRef = useRef<string | null>(null);
  const contentSignature = localGuideKey(
    result.guideTitle ?? "Study guide",
    result.studyGuide ?? ""
  );
  useEffect(() => {
    if (contentSignatureRef.current === null) {
      contentSignatureRef.current = contentSignature;
      return;
    }
    if (contentSignatureRef.current === contentSignature) return;
    contentSignatureRef.current = contentSignature;
    setAnswers({});
    setPracticeProgress({ answered: 0, correct: 0 });
    setCheckpointByModule({});
    setFinalReviewProgress({ answered: 0, correct: 0 });
    setCurveballAttempted({});
    setProgressSnapshot(emptyGuideProgress());
    if (guideKey) clearGuideProgress(userId ?? null, guideKey);
    setVideoSources(null);
    videoSourcesJsonRef.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contentSignature]);

  // Focus reading mode (Readwise pattern): hides the sidebar, narrows
  // the measure to ~65ch, larger type, warm key-term highlights.
  const [focusMode, setFocusMode] = useState(false);
  // Celebration message when a concept (or the whole guide) is mastered.
  const [celebration, setCelebration] = useState<string | null>(null);

  // Per-user error tracking for this guide copy — wrong answers become
  // weak spots, correct ones count toward mastering them. Private to the
  // signed-in user; never shared with a published or shared copy.
  const guideErrors = useGuideErrors(guideKey, userId);

  /** Record an answer: error tracking + XP/streak, and celebrate when a
   *  concept crosses into Mastered (2 correct in a row after a miss). */
  function recordAnswer(answer: ErrorAnswerInput) {
    const title = answer.conceptTitle.trim() || "Practice Quiz";
    const before = guideErrors.records.find((r) => r.conceptTitle === title);
    const after = applyAnswer(guideErrors.records, answer).find(
      (r) => r.conceptTitle === title
    );
    guideErrors.record(answer);
    recordActivityNow("question", { correct: answer.correct, userId });
    if (
      after &&
      after.misses > 0 &&
      after.correctStreak >= MASTERY_STREAK &&
      (!before || before.correctStreak < MASTERY_STREAK)
    ) {
      recordActivityNow("mastery", { userId });
      setCelebration(`Mastered: ${after.conceptTitle}`);
    }
  }

  // Celebrate once per session when every missed concept in this guide
  // is mastered.
  useEffect(() => {
    const withMisses = guideErrors.records.filter((r) => r.misses > 0);
    if (withMisses.length === 0) return;
    if (!withMisses.every((r) => r.correctStreak >= MASTERY_STREAK)) return;
    const key = `studysmart-mastered-guide:${guideKey ?? "local"}`;
    try {
      if (window.sessionStorage.getItem(key)) return;
      window.sessionStorage.setItem(key, "1");
    } catch {
      return;
    }
    setCelebration("Guide fully mastered");
  }, [guideErrors.records, guideKey]);

  /** "Explain simpler / deeper" — asks the tutor about one concept. */
  function explainConcept(
    level: "simpler" | "deeper",
    conceptTitle: string,
    definition: string
  ) {
    const message =
      level === "simpler"
        ? `Explain the concept "${conceptTitle}" in simpler terms, as if to a younger student. The definition given is: "${definition}". Use a short everyday analogy, then check I understood with one quick question.`
        : `Go deeper on the concept "${conceptTitle}". The definition given is: "${definition}". Explain the underlying idea in more depth, with a harder example and one thing that often confuses people about it.`;
    setTutorTitle(level === "simpler" ? "Explain it simpler" : "Go deeper");
    setTutorContext(undefined);
    setTutorPrefill({ message, key: Date.now() });
    setTutorOpen(true);
  }

  /**
   * "Teach it back" grading → error tracking. A strong explanation
   * (8+/10) counts as a correct answer for the concept; a weak one
   * (4 or less) counts as a miss, so the concept comes back in the
   * Review queue. Middle scores (5–7) are partial understanding — the
   * feedback stands on its own and tracking is left untouched.
   */
  function handleTeachBack(
    moduleTitle: string,
    conceptTitle: string,
    result: TeachBackResult
  ) {
    if (result.score >= 8) {
      recordAnswer({
        source: "teachback",
        moduleTitle,
        conceptTitle,
        question: `Teach it back: ${conceptTitle}`,
        picked: "Explained from memory",
        correctAnswer: "Complete, accurate explanation",
        explanation: result.feedback,
        correct: true,
      });
    } else if (result.score <= 4) {
      recordAnswer({
        source: "teachback",
        moduleTitle,
        conceptTitle,
        question: `Teach it back: ${conceptTitle}`,
        picked: "Explanation had gaps",
        correctAnswer: "Complete, accurate explanation",
        explanation:
          result.missingPoints[0] ??
          result.misconceptions[0] ??
          result.feedback,
        correct: false,
      });
    }
  }

  // Reading-time estimate from the real word count (200 wpm).
  const wordCount = useMemo(() => {
    const text = [
      result.studyGuide,
      result.summary ?? "",
      result.cheatSheet ?? "",
      ...modules.flatMap((m) => [
        m.title,
        m.intro ?? "",
        ...(m.coreIdeas ?? []),
        ...m.concepts.map(
          (c) =>
            `${c.title} ${c.formulaOrDefinition} ${c.example} ${c.explanation ?? ""}`
        ),
      ]),
    ].join(" ");
    return text.split(/\s+/).filter(Boolean).length;
  }, [result, modules]);
  const readingMinutes = Math.max(1, Math.round(wordCount / 200));

  /** Study-time fit (Wave 3, item c): the delivered guide's real
   *  reading time — from the word count above — against the session
   *  length the student chose. Null when no real duration was chosen,
   *  so nothing is shown then. */
  const studyFitNote = studyTimeFitNote(readingMinutes, result.studyHours);

  const totalCheckpointQuestions = modules.reduce(
    (n, m) => n + (m.checkpoint?.questions.length ?? 0),
    0
  );
  // Wave 19 Job A: the ONE total (lib/questionCount.ts) — practice
  // + checkpoints + quiz + final review + curveballs — so "Your
  // progress" agrees with the floor banner's count and with the
  // inline view's "Topics to master". The old sum left the
  // curveballs out and counted raw lengths (including empty
  // questions the canonical count filters).
  const totalQuestions = guideQuestionTotal(result);
  // Wave 20 Job B: the scored total — the canonical total minus
  // the curveballs, which are try-it-yourself and never scored.
  // "Correct" reads this denominator, so a student who gets every
  // scored question right sees a full score; "answered" reads the
  // canonical total, so the bar can still reach 100%.
  const scoredTotal = scoredQuestionTotal(result);
  const curveballCount = totalQuestions - scoredTotal;
  const curveballAttemptedCount = Object.values(curveballAttempted).filter(Boolean).length;
  const checkpointProgress = Object.values(checkpointByModule).reduce(
    (acc, v) => ({ answered: acc.answered + v.answered, correct: acc.correct + v.correct }),
    { answered: 0, correct: 0 }
  );
  // Wave 22 Job B — the final review IS a section checkpoint (it
  // renders the same SectionCheckpoint component and its results
  // screen reads "Section checkpoint complete"), so the readiness
  // meter's "Section checkpoints" part counts it: the Dec 9
  // re-test's 5/5 final review awarded 0/15 because only module
  // checkpoints fed the part. Wave 20 moved the final review out
  // of checkpointByModule so it would stop INFLATING the
  // module-only totals — the honest accounting counts it in BOTH
  // the passed count and the total, so the part stays proportional
  // and reaches 15/15 when every section checkpoint is aced.
  // Wave 31 Job C added the Graded Final Test's best result the
  // same way; Wave 32 Job C fixed the mixing — the final test
  // now earns its own points ON TOP (finalTestBonus) instead of
  // being folded into the section ratio, which let a 15/16 final
  // test drag a perfect 15/15 down to 14 pts (Dec 10 re-test).
  // The ONE composition lives in lib/guideProgress.ts
  // checkpointTotals; both views use it. The final test's
  // questions are sampled from the guide's own questions, so
  // they belong ONLY here — never in "Your progress" totals.
  const finalReviewQuestionCount = result.finalReview?.questions.length ?? 0;
  const { passed: checkpointsPassedTotal, total: checkpointsTotalCount, finalTestBonus: checkpointsFinalTestBonus, finalTestMax: checkpointsFinalTestMax } = checkpointTotals({
    moduleCorrect: checkpointProgress.correct,
    moduleTotal: totalCheckpointQuestions,
    finalReviewCorrect: finalReviewProgress.correct,
    finalReviewTotal: finalReviewQuestionCount,
    finalTestBest,
  });
  const answeredTotal =
    practiceProgress.answered +
    checkpointProgress.answered +
    finalReviewProgress.answered +
    Object.keys(answers).length +
    curveballAttemptedCount;
  const correctTotal =
    practiceProgress.correct +
    checkpointProgress.correct +
    finalReviewProgress.correct +
    quiz.filter((q, i) => answers[i] === q.correctAnswer).length;

  /** Autopsy attempts (Batch 3, item 4) from this view's practice
   *  quiz — the same shape the inline guide builds. No seconds are
   *  measured here (the quiz shows all questions at once with no
   *  per-question timer), so secondsSpent is left out and the
   *  autopsy skips its timing checks rather than guessing. */
  const quizAttempts: AutopsyAttempt[] = useMemo(() => {
    return quiz
      .map((q, qi) => {
        const picked = answers[qi];
        if (!picked) return null;
        return {
          question: q.question,
          picked,
          correctAnswer: q.correctAnswer,
          correct: picked === q.correctAnswer,
        } as AutopsyAttempt;
      })
      .filter((a): a is AutopsyAttempt => a !== null);
  }, [quiz, answers]);

  // Table of contents: guide sections + modules + concepts + key terms.
  const toc: TocEntry[] = useMemo(() => {
    const entries: TocEntry[] = [{ id: "overview", label: "Overview", kind: "section" }];
    if (givenResources.length > 0)
      entries.push({ id: "given-resources", label: "Given resources", kind: "section" });
    if (result.objectives?.length)
      entries.push({ id: "objectives", label: "What you'll learn", kind: "section" });
    if (result.cheatSheet)
      entries.push({ id: "cheat-sheet", label: "Cheat sheet", kind: "section" });
    for (const m of modules) {
      entries.push({ id: `module-${m.moduleNumber}`, label: `Module ${m.moduleNumber}: ${m.title}`, kind: "module" });
      for (const c of m.concepts) {
        entries.push({ id: `module-${m.moduleNumber}`, label: c.title, kind: "concept" });
      }
    }
    if (result.keyTerms?.length)
      entries.push({ id: "glossary", label: "Glossary", kind: "section" });
    if (result.realWorldApplications?.length)
      entries.push({ id: "applications", label: "Real-world applications", kind: "section" });
    if (result.faq?.length)
      entries.push({ id: "faq", label: "Frequently asked questions", kind: "section" });
    if (result.finalReview?.questions.length)
      entries.push({ id: "final-review", label: "Final review", kind: "section" });
    if (result.curveballQuestions?.length)
      entries.push({ id: "curveball", label: "Curveball questions", kind: "section" });
    if (modules.some((m) => m.practice.length > 0))
      entries.push({ id: "practice", label: "Targeted practice", kind: "section" });
    if (result.keyConcepts.length > 0)
      entries.push({ id: "key-concepts", label: "Key concepts", kind: "section" });
    // Videos always render — even with no verified video the section
    // shows YouTube search links — so it is always a nav target.
    entries.push({ id: "videos", label: "Videos that explain this", kind: "section" });
    if (quiz.length > 0)
      entries.push({ id: "practice-quiz", label: "Practice quiz", kind: "section" });
    entries.push({ id: "worksheet", label: "Printable worksheet", kind: "section" });
    // Sources always renders — even with no external sources it says
    // so honestly — so it is always a nav target.
    entries.push({ id: "sources", label: "Sources", kind: "section" });
    return entries;
  }, [modules, quiz.length, result]);

  // Short labels for the sticky in-guide nav bar: modules read as
  // "Module 1", long section names get a short form; the full label
  // stays on the button's title attribute.
  const NAV_SHORT_LABELS: Record<string, string> = {
    objectives: "What you'll learn",
    "cheat-sheet": "Cheat sheet",
    glossary: "Glossary",
    applications: "Real life",
    faq: "FAQ",
    "final-review": "Final review",
    curveball: "Curveball",
    worksheet: "Worksheet",
    practice: "Practice",
    "key-concepts": "Key concepts",
    videos: "Videos",
    "practice-quiz": "Quiz",
    sources: "Sources",
  };
  const navSections: GuideNavSection[] = useMemo(
    () =>
      toc
        .filter((e) => e.kind !== "concept")
        .map((e) => ({
          id: e.id,
          label: e.label,
          shortLabel:
            e.kind === "module"
              ? e.label.split(":")[0]
              : (NAV_SHORT_LABELS[e.id] ?? e.label),
        })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [toc]
  );

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (q.length < 2) return [];
    return toc.filter((e) => e.label.toLowerCase().includes(q)).slice(0, 8);
  }, [searchQuery, toc]);

  // Reading progress bar (page scroll) + which section is on screen.
  useEffect(() => {
    const onScroll = () => {
      const el = document.documentElement;
      const max = el.scrollHeight - el.clientHeight;
      setScrollProgress(max > 0 ? Math.min(100, (el.scrollTop / max) * 100) : 0);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    const sections = Array.from(
      document.querySelectorAll<HTMLElement>("[data-guide-section]")
    );
    if (sections.length === 0) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setActiveSection(entry.target.getAttribute("data-guide-section") ?? "overview");
          }
        }
      },
      { rootMargin: "-15% 0px -70% 0px" }
    );
    sections.forEach((s) => observer.observe(s));
    return () => observer.disconnect();
  }, [result]);

  function scrollToId(id: string) {
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth" });
    setSearchQuery("");
  }

  function openWrongAnswerTutor(q: QuizQuestion, picked: string) {
    setTutorContext(
      `The quiz question was: "${q.question}". The options were: ${q.options.join("; ")}. The correct answer is "${q.correctAnswer}" but the student chose "${picked}". Explain why the chosen answer is wrong and why the correct answer is right.`
    );
    setTutorTitle("Why was this answer wrong?");
    setTutorOpen(true);
  }

  /** Answering a quiz question records it in this user's error tracking
   *  for this guide copy. */
  function pickQuizAnswer(qi: number, opt: string) {
    const q = quiz[qi];
    if (!q || answers[qi]) return;
    setAnswers((prev) => ({ ...prev, [qi]: opt }));
    recordAnswer({
      source: "quiz",
      moduleTitle: result.guideTitle ?? "Practice Quiz",
      conceptTitle: "Practice Quiz",
      question: q.question,
      picked: opt,
      correctAnswer: q.correctAnswer,
      explanation: q.explanation,
      correct: opt === q.correctAnswer,
    });
  }

  function openPracticeTutor(args: {
    question: string;
    picked: string;
    correctAnswer: string;
    explanation: string;
    conceptTitle: string;
  }) {
    setTutorContext(
      `The student is working on the concept "${args.conceptTitle}". The practice problem was: "${args.question}". The correct answer is "${args.correctAnswer}" but the student answered "${args.picked}". The explanation given was: "${args.explanation}". Give a step-by-step breakdown of why the student's answer is wrong and how to reach the correct answer.`
    );
    setTutorTitle("Why was this answer wrong?");
    setTutorOpen(true);
  }

  let cardIndex = 0;
  const totalCards = modules.reduce((n, m) => n + m.concepts.length, 0);

  const sidebar = (
    <div className="space-y-4">
      <div className="card p-4">
        <label className="flex items-center gap-2 rounded-xl border border-ink-200 bg-white px-3 py-2 shadow-sm focus-within:border-brand-500 focus-within:ring-4 focus-within:ring-brand-500/15">
          <Search className="h-4 w-4 shrink-0 text-ink-400" />
          <input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search this guide…"
            aria-label="Search this guide"
            className="w-full bg-transparent text-sm outline-none placeholder:text-ink-400"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              aria-label="Clear search"
              className="text-xs font-bold text-ink-400 hover:text-ink-700"
            >
              ✕
            </button>
          )}
        </label>
        {searchQuery.trim().length >= 2 && (
          <div className="mt-2">
            {searchResults.length === 0 ? (
              <p className="px-1 py-2 text-xs font-medium text-ink-400">
                No matches in this guide.
              </p>
            ) : (
              <ul className="space-y-1">
                {searchResults.map((r) => (
                  <li key={`${r.kind}-${r.label}`}>
                    <button
                      type="button"
                      onClick={() => scrollToId(r.id)}
                      className="block w-full rounded-lg px-2 py-1.5 text-left text-xs font-semibold text-brand-700 hover:bg-brand-50"
                    >
                      <span className="mr-1.5 text-[10px] font-bold uppercase tracking-wide text-ink-400">
                        {r.kind}
                      </span>
                      {r.label}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      <nav aria-label="Guide contents" className="card p-4">
        <p className="flex items-center gap-2 text-sm font-bold tracking-tight text-ink-900">
          <ListTree className="h-4 w-4 text-brand-600" /> On this page
        </p>
        <div className="mt-3 flex items-center gap-3">
          <span className="relative inline-flex h-12 w-12 shrink-0 items-center justify-center">
            <svg width="48" height="48" viewBox="0 0 48 48" aria-hidden>
              <circle cx="24" cy="24" r="19" fill="none" strokeWidth="5" className="stroke-ink-100 dark:stroke-ink-700" />
              <circle cx="24" cy="24" r="19" fill="none" style={{ stroke: "rgb(var(--brand-500))" }} strokeWidth="5" strokeLinecap="round" strokeDasharray={2 * Math.PI * 19} strokeDashoffset={2 * Math.PI * 19 * (1 - scrollProgress / 100)} transform="rotate(-90 24 24)" />
            </svg>
            <span className="absolute text-[10px] font-extrabold text-ink-900">
              {Math.round(scrollProgress)}%
            </span>
          </span>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-ink-500">Reading progress</p>
            <p className="text-xs font-medium text-ink-400">
              {readingMinutes} min read · {wordCount.toLocaleString()} words
            </p>
          </div>
        </div>
        <ul className="mt-3 space-y-0.5">
          {toc
            .filter((e) => e.kind !== "concept")
            .map((e) => (
              <li key={e.id}>
                <button
                  type="button"
                  onClick={() => scrollToId(e.id)}
                  className={`block w-full rounded-lg px-2.5 py-1.5 text-left text-sm transition ${
                    activeSection === e.id
                      ? "bg-brand-50 font-bold text-brand-700"
                      : "font-medium text-ink-600 hover:bg-ink-100/70 hover:text-ink-900"
                  }`}
                >
                  {e.label}
                </button>
              </li>
            ))}
        </ul>
      </nav>

      {totalQuestions > 0 && (
        <div className="card p-4">
          <p className="text-sm font-bold tracking-tight text-ink-900">Your progress</p>
          {/* Wave 20 Job B: "correct" reads the SCORED total (the
              canonical total minus the unscored curveballs) and
              "answered" reads the canonical total — both labelled,
              so neither number looks like the other one is wrong.
              The curveball line below says why the two denominators
              differ, when the guide has any. */}
          <p className="mt-1 text-xs leading-relaxed text-ink-500">
            {correctTotal} of {scoredTotal} scored questions correct · {answeredTotal}{" "}
            of {totalQuestions} questions answered
          </p>
          {curveballCount > 0 && (
            <p className="mt-1 text-xs leading-relaxed text-ink-400">
              {curveballCount} curveball {curveballCount === 1 ? "question is" : "questions are"} try-it-yourself — revealing the answer counts as attempting {curveballCount === 1 ? "it" : "one"}, not as a correct answer.
            </p>
          )}
          <div className="progress-track mt-2">
            <div
              className="progress-fill"
              style={{
                width: `${totalQuestions ? (answeredTotal / totalQuestions) * 100 : 0}%`,
              }}
            />
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div
      id="guide-root"
      className={`mx-auto max-w-6xl px-4 pb-24 sm:px-6${focusMode ? " focus-mode" : ""}`}
    >      {celebration && (
        <>
          <Confetti onDone={() => setCelebration(null)} />
          <div className="fixed bottom-5 left-1/2 z-[75] -translate-x-1/2 rounded-full bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white shadow-lift">
            🎉 {celebration}!
          </div>
        </>
      )}
      {/* Reading progress bar */}
      <div className="fixed inset-x-0 top-0 z-50 h-1 bg-ink-100">
        <div
          className="h-full bg-gradient-to-r from-brand-500 via-brand-400 to-accent-400 transition-all duration-150"
          style={{ width: `${scrollProgress}%` }}
        />
      </div>

      {/* Guide hero */}
      <div className="pt-6">
        <Link
          href={backHref}
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-ink-500 transition hover:text-brand-700"
        >
          <ArrowLeft className="h-4 w-4" /> Back to StudySMART
        </Link>
        <div className="mt-4 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-3xl font-extrabold tracking-tight text-ink-900 sm:text-4xl">
              {result.guideTitle ?? "Study Guide"}
            </h1>
            <p className="mt-2 flex flex-wrap items-center gap-2 text-sm text-ink-500">
              {result.topicType && (
                <span className="chip capitalize">{result.topicType}</span>
              )}
              {meta?.authorName && <span>by {meta.authorName}</span>}
              {meta?.createdAt && <span>· {formatDate(meta.createdAt)}</span>}
              {meta?.educationLevel && <span>· {meta.educationLevel}</span>}
              {meta?.testTiming && <span>· Test: {meta.testTiming}</span>}
              {studyHoursLabel(result.studyHours) && (
                <span>· Built for a {studyHoursLabel(result.studyHours)}</span>
              )}
              {thinNote && <span className="chip-amber">{thinNote}</span>}
              {studyFitNote && <span className="chip">{studyFitNote}</span>}
              <span>· {readingMinutes} min read</span>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {isOwner && guideId && (
              <button
                type="button"
                onClick={() => setBuilderBotOpenState(true)}
                className="inline-flex items-center gap-1.5 rounded-full bg-amber-500 px-4 py-1.5 text-sm font-bold text-white shadow-sm transition hover:bg-amber-600"
                title="Builder Bot: ask for changes to this guide in plain words"
              >
                <Wrench className="h-4 w-4" />
                Edit with Builder Bot
              </button>
            )}
            <button
              type="button"
              onClick={() => setFocusMode((v) => !v)}
              aria-pressed={focusMode}
              className="btn-secondary px-3 py-1.5 text-sm"
              title="Focus mode: hide the sidebar, narrow the text, larger type"
            >
              <Focus className="h-4 w-4 text-brand-600" />
              {focusMode ? "Exit focus" : "Focus mode"}
            </button>
            <button
              type="button"
              onClick={turnIntoArena}
              className="btn-secondary px-3 py-1.5 text-sm"
              title="Build a Battle Arena game from this guide's actual content — no retyping"
            >
              <Swords className="h-4 w-4" /> Turn into Battle Arena
            </button>
            {/* Wave 43 Job J — Infinite Practice Endless Mode from
                this guide, alongside the standard Arena button. */}
            <InfinitePracticeLaunch
              topic={result.guideTitle ?? "Study guide"}
              sourceKind="guide"
              sourceText={() =>
                buildArenaExportSourceFromResult(
                  result,
                  {
                    educationLevel: meta?.educationLevel,
                    testTiming: meta?.testTiming,
                  },
                  guideId ?? undefined
                ).content
              }
              userId={userId}
              ageTier={ageTier}
            />
            {isOwner && guideId && isPublic !== null && (
              isPublic ? (
                <>
                  <span className="chip-amber">
                    <Check className="h-3.5 w-3.5" /> Published ✓
                  </span>
                  <button
                    type="button"
                    onClick={() => void setPublic(false)}
                    disabled={publishing}
                    className="btn-secondary px-3 py-1.5 text-sm"
                  >
                    <EyeOff className="h-4 w-4" /> Unpublish
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => void setPublic(true)}
                  disabled={publishing}
                  className="btn-secondary px-3 py-1.5 text-sm"
                >
                  {publishing ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Globe className="h-4 w-4" />
                  )}
                  Publish
                </button>
              )
            )}
            <span className="chip-amber">
              <GraduationCap className="h-3.5 w-3.5" /> Complete guide
            </span>
          </div>
        </div>
      </div>
      {isOwner && guideId && (
        <p className="mt-2 text-xs leading-relaxed text-ink-400">
          Publishing makes this guide public — anyone can view it in Browse.
          Don&apos;t publish anything with personal information in it.
        </p>
      )}

      {/* Builder Bot, unmissable: a bright banner right under the title
          for the guide owner, plus the three bots introduced up front. */}
      {isOwner && guideId && (
        <div className="mt-5 rounded-2xl bg-gradient-to-r from-amber-500 to-orange-500 p-4 text-white shadow-lift sm:p-5">
          <p className="flex items-center gap-2 text-base font-extrabold tracking-tight">
            <Wrench className="h-5 w-5 shrink-0" /> Want this guide changed?
          </p>
          <p className="mt-1 text-sm leading-relaxed text-amber-50">
            Builder Bot edits this guide in plain words — just tell it what to
            fix, add, shorten or simplify. It confirms big changes, and you
            can undo.
          </p>
          <button
            type="button"
            onClick={() => setBuilderBotOpenState(true)}
            className="mt-3 inline-flex items-center gap-2 rounded-full bg-white px-5 py-2.5 text-sm font-extrabold text-amber-700 shadow-sm transition hover:bg-amber-50"
          >
            <Wrench className="h-4 w-4" /> Edit with Builder Bot
          </button>
        </div>
      )}
      {/* Wave 30 Job C — "Message your teacher" in the guide view,
          right under the title: a question about this guide reaches
          the teacher in one tap. Only for signed-in school students. */}
      {schoolId && userId && (
        <div className="mt-5">
          <MessageTeacherCard
            schoolId={schoolId}
            studentId={userId}
            about={result.guideTitle ?? null}
          />
        </div>
      )}
      {arenaReady && (
        <div className="mt-5 rounded-2xl border border-brand-200 bg-brand-50 p-4 sm:p-5">
          <p className="flex items-center gap-2 text-base font-extrabold tracking-tight text-brand-800">
            <Swords className="h-5 w-5 shrink-0" /> Your Battle Arena game is
            ready to build
          </p>
          <p className="mt-1 text-sm leading-relaxed text-brand-700">
            The game ideas for &ldquo;{result.guideTitle ?? "this guide"}
            &rdquo; are waiting — open Battle Arena and they will appear
            automatically, built from this guide.
          </p>
          <Link href="/?arena=1" className="btn-primary mt-3">
            Open Battle Arena
          </Link>
        </div>
      )}
      <div className="mt-5">
        <MeetYourBots
          compact
          onOpenBuilderBot={
            isOwner && guideId
              ? () => setBuilderBotOpenState(true)
              : undefined
          }
        />
      </div>

      {/* Finishing sections arrive in the background (see the
          enrich-on-open effect above). While they are on their way
          the guide shows a subtle line.
          Wave 18 Job C: when every retry failed, the old amber box
          ("Finishing sections couldn't load. The guide is complete
          without them…") alarmed the student over sections they
          never asked for — and claimed the guide was complete while
          offering a Retry for the missing parts. Now it is a quiet
          muted line with a Retry link: the guide itself is
          unaffected. */}
      {enrichmentStatus === "pending" && (
        <p className="mt-5 flex items-center gap-2 text-sm font-medium text-ink-500">
          <Loader2 className="h-4 w-4 animate-spin text-brand-600" />
          Adding finishing sections — objectives, cheat sheet, FAQ…
        </p>
      )}
      {enrichmentStatus === "failed" && (
        <p className="mt-5 text-sm text-ink-500">
          The finishing sections (objectives, cheat sheet, FAQ, final
          review) didn&apos;t load yet — your guide is still here to
          study.{" "}
          <button
            type="button"
            onClick={() => void runEnrichment()}
            className="inline-flex items-center gap-1 font-bold text-brand-600 underline underline-offset-2 hover:text-brand-700"
          >
            <RotateCcw className="h-3.5 w-3.5" /> Retry
          </button>
        </p>
      )}

      {/* Sticky in-guide nav bar — the guide's own navigation: back to
          Your Study Guides, the title, jump links to this guide's real
          sections (only the ones it has), and reading progress. It sticks
          just under the /guide/[id] header (64px), so scroll offsets
          below use scroll-mt-32. */}
      <div className="mt-6">
        <GuideNavBar
          title={result.guideTitle ?? "Study Guide"}
          backHref={backHref}
          sections={navSections}
          activeSection={activeSection}
          progress={scrollProgress}
          onNavigate={scrollToId}
        />
      </div>

      {/* Send to a friend — one tap per friend (owner only, saved guide). */}
      {isOwner && guideId && sendFriends.length > 0 && (
        <div className="mt-5 rounded-2xl border border-ink-100 bg-white p-4 shadow-sm">
          <p className="flex items-center gap-2 text-sm font-extrabold tracking-tight text-ink-900">
            <Send className="h-4 w-4 text-brand-600" /> Send this guide to a
            friend
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {sendFriends.map((f) => (
              <button
                key={f.user_id}
                type="button"
                onClick={() => void sendToFriend(f)}
                disabled={sendingTo !== null}
                className="inline-flex items-center gap-2 rounded-full border border-brand-200 bg-white py-1.5 pl-1.5 pr-3 text-sm font-semibold text-ink-800 shadow-sm transition hover:border-brand-400 hover:bg-brand-50 disabled:opacity-60"
              >
                <Avatar
                  displayName={f.display_name}
                  avatarChoice={f.avatar_choice ?? null}
                  size={28}
                />
                {sendingTo === f.user_id ? "Sending…" : f.display_name}
              </button>
            ))}
          </div>
          {sendNotice && (
            <p className="mt-2 text-xs font-semibold text-emerald-600">
              {sendNotice}
            </p>
          )}
          <p className="mt-1 text-xs text-ink-400">
            Private — only that one friend receives it.
          </p>
        </div>
      )}

      {/* Test yourself first — a short diagnostic from this guide's own
          questions, before studying. See components/PreTest.tsx. */}
      <div className="mt-6">
        <PreTest
          guideKey={guideKey}
          modules={modules}
          finalReviewQuestions={result.finalReview?.questions}
        />
      </div>

      {/* Mastery summary + study plan, from this user's real answers and
          the test date they gave. */}
      <div className="mt-6 space-y-4">
        <MasterySummary records={guideErrors.records} totalConcepts={modules.reduce((n, m) => n + m.concepts.length, 0)} />
        <StudyPlan
          testTiming={meta?.testTiming}
          testDate={result.testDate}
          modules={modules}
          studyHours={result.studyHours}
          guideKey={guideKey}
          userId={userId}
        />
      </div>

      {/* Guide extras (Batch 4, B1 + A3/A4): readiness meter, re-levelling,
          highlighting + notes, blur recall, Spot the Lie, career connector,
          night-before mode, dinner quiz, What-If, compare, refresher,
          hint ladder, Brain-Saver. Scores come from this guide's real
          progress only — nothing is guessed. */}
      <div className="mt-6">
        <GuideExtras
          result={result}
          guideKey={guideKey}
          answeredTotal={answeredTotal}
          correctTotal={correctTotal}
          totalQuestions={totalQuestions}
          // Wave 21 Job B: the readiness meter's accuracy divides
          // by the SCORED questions answered — `answeredTotal`
          // includes the curveball attempts, which are never scored
          // right or wrong.
          scoredAnsweredTotal={answeredTotal - curveballAttemptedCount}
          checkpointsPassed={checkpointsPassedTotal}
          checkpointsTotal={checkpointsTotalCount}
          checkpointsBonus={checkpointsFinalTestBonus}
          checkpointsBonusMax={checkpointsFinalTestMax}
          strugglingConcepts={weakConcepts(guideErrors.records).map((r) => r.conceptTitle)}
          studyModeLocks={studyModeLocks}
          ageTier={ageTier}
          userId={userId}
        />
      </div>

      {/* Mobile contents — hidden in focus mode */}
      {!focusMode && (
        <details className="card mt-6 p-4 lg:hidden">
          <summary className="cursor-pointer text-sm font-bold text-ink-900">
            Contents &amp; search
          </summary>
          <div className="mt-3">{sidebar}</div>
        </details>
      )}

      <div className={focusMode ? "mt-6" : "mt-6 grid gap-6 lg:grid-cols-[280px_minmax(0,1fr)]"}>
        <aside className={focusMode ? "hidden" : "hidden lg:block"}>
          <div className="sticky top-6 space-y-4">{sidebar}</div>
        </aside>

        <div className={focusMode ? "focus-measure min-w-0 space-y-5" : "min-w-0 space-y-5"}>
          {/* Overview */}
          <section id="overview" data-guide-section="overview" className="scroll-mt-32 space-y-5">
            {result.summary && (
              <div className="card p-5 sm:p-6">
                <h2 className="text-sm font-bold tracking-tight text-ink-900">Summary</h2>
                <p className="mt-2 text-sm leading-relaxed text-ink-600">{result.summary}</p>
              </div>
            )}
          </section>

          {/* Given resources — the materials the teacher gave for this
              unit. Only renders when the guide was made with uploads;
              GivenResources returns null otherwise, so guides made
              from typed notes never show the section. */}
          <GivenResources resources={givenResources} />

          {/* Honest quality notes (Dec 1–3 mega-spec, items 2 + 8):
              the 20-question floor label from /api/generate, and the
              source-grounding flag for concepts not traced to an
              uploaded file. Both are plain banners, never hidden. */}
          {(questionNote || topUpStatus) && (
            <div className="rounded-xl bg-amber-50 px-4 py-3 text-sm font-medium text-amber-800">
              {topUpStatus?.state === "running" && (
                <p className="flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Adding more questions… {topUpStatus.total}/
                  {MIN_GUIDE_QUESTIONS} — the guide grows on its own,
                  keep studying.
                </p>
              )}
              {topUpStatus?.state === "done" &&
                countGuideQuestions(result).total >=
                  MIN_GUIDE_QUESTIONS && (
                  <p className="font-medium text-emerald-700">
                    Added questions — this guide now has{" "}
                    {countGuideQuestions(result).total} questions.
                  </p>
                )}
              {questionNote &&
                topUpStatus?.state !== "running" && (
                  <p>{questionNote}</p>
                )}
              {questionNote && (
                <button
                  type="button"
                  onClick={() => void runTopUpNow()}
                  disabled={topUpStatus?.state === "running"}
                  className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-amber-500 px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-amber-600 disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5" /> Generate more questions
                </button>
              )}
            </div>
          )}
          {/* Honest growth note (Wave 19 Job A): the total above can
              rise after first render when the finishing sections
              land — the note names what arrived, so the new number
              is never a silent change. */}
          {growthNote && (
            <div className="rounded-xl bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">
              {growthNote}
            </div>
          )}
          {coverage.note && (
            <div className="rounded-xl bg-amber-50 px-4 py-3 text-sm font-medium text-amber-800">
              {coverage.note}
              {coverage.uncitedTitles.length > 0 && (
                <details className="mt-1">
                  <summary className="cursor-pointer font-semibold">Which concepts aren&apos;t traced</summary>
                  <ul className="mt-1 list-disc pl-5">
                    {coverage.uncitedTitles.map((t) => (
                      <li key={t}>{t}</li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          )}

          {/* In-guide slots (Dec 1–3 mega-spec, item 19): reading
              themes, pin-to-top, Commute Cram, confidence pulse check,
              60-second brain dump. */}
          <GuideSlots result={result} guideKey={guideKey} ageTier={ageTier} studyModeLocks={studyModeLocks} />

          {/* Objectives */}
          {result.objectives && result.objectives.length > 0 && (
            <section id="objectives" data-guide-section="objectives" className="scroll-mt-32">
              <div className="card p-5 sm:p-6">
                <h2 className="text-base font-bold tracking-tight text-ink-900">
                  What you&apos;ll learn
                </h2>
                <ul className="mt-3 space-y-2">
                  {result.objectives.map((objective, i) => (
                    <li key={i} className="flex gap-3 text-sm leading-relaxed text-ink-600">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-100 text-xs font-extrabold text-brand-700">
                        {i + 1}
                      </span>
                      <span className="pt-0.5">{objective}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </section>
          )}

          {/* Cheat sheet */}
          {result.cheatSheet && (
            <section id="cheat-sheet" data-guide-section="cheat-sheet" className="scroll-mt-32">
              <div className="card overflow-hidden">
                <div className="border-b border-ink-100 bg-gradient-to-r from-brand-50 to-accent-50 px-5 py-4 sm:px-6">
                  <h2 className="text-base font-bold tracking-tight text-ink-900">
                    Cheat sheet — the whole guide on one page
                  </h2>
                  <p className="mt-0.5 text-xs font-medium text-ink-400">
                    Glance at this right before the test.
                  </p>
                </div>
                <article className="markdown p-5 sm:p-6">
                  <ReactMarkdown>{result.cheatSheet}</ReactMarkdown>
                </article>
              </div>
            </section>
          )}

          {/* Modules */}
          {modules.map((mod) => {
            const isVocabulary = (mod.format ?? "").toLowerCase().includes("vocab");
            const isCoreIdeas = (mod.format ?? "").toLowerCase().includes("core");
            const collapsed = collapsedModules[mod.moduleNumber] ?? false;
            const conceptCards = (
              <div className="grid gap-4 sm:grid-cols-2">
                {mod.concepts.map((concept) => {
                  cardIndex += 1;
                  const thisCard = cardIndex;
                  /** Inline fact-to-source link (Wave 3, item b): the
                   *  exact file this concept was taken from, from its
                   *  own sourceRef — null when it carries none. */
                  const sourceRef = conceptSourceRef(concept as { sourceRef?: string });
                  return (
                    <article
                      key={`${mod.moduleNumber}-${concept.title}`}
                      className="card card-hover animate-fade-up p-5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="chip">{concept.label}</span>
                        <span className="flex items-center gap-1.5">
                          <MasteryBadge
                            record={guideErrors.records.find(
                              (r) => r.conceptTitle === concept.title
                            )}
                          />
                          <span className="text-xs font-semibold text-ink-400">
                            Card {thisCard} of {totalCards}
                          </span>
                        </span>
                      </div>
                      <h3 className="mt-3 text-lg font-extrabold tracking-tight text-ink-900">
                        {concept.title}
                      </h3>
                      {/* Inline source link (Wave 3, item b): a cited
                          concept shows the exact file it was taken
                          from (full name on hover, visible name on
                          tap); an uncited concept in a guide made with
                          uploads is flagged inline. The label says
                          only that the fact was taken from that file —
                          nothing stronger. Guides made from typed
                          notes only show neither chip. */}
                      {sourceRef ? (
                        <p className="mt-1.5">
                          <span
                            title={`Taken from ${sourceRef}`}
                            className="inline-block max-w-full truncate rounded-full bg-sky-50 px-2 py-0.5 text-xs font-semibold text-sky-700 ring-1 ring-inset ring-sky-100"
                          >
                            Source: {sourceRef}
                          </span>
                        </p>
                      ) : coverage.hasUploadedSources ? (
                        <p className="mt-1.5">
                          <span
                            title="This concept isn't traced to an uploaded file — check it against your notes"
                            className="inline-block rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800 ring-1 ring-inset ring-amber-100"
                          >
                            Not traced to a file
                          </span>
                        </p>
                      ) : null}
                      {concept.translation && (
                        <p className="mt-1 text-base font-semibold text-brand-700">
                          {concept.translation}
                        </p>
                      )}
                      {concept.category && (
                        <p className="eyebrow mt-1.5">{concept.category}</p>
                      )}
                      {/* Wave 27 Job A — a definition that WAS
                          only a meta-definition sentence ("The
                          supplied material identifies…") is
                          stripped to empty by sanitizeGuide; the
                          card skips the box instead of showing a
                          blank one. */}
                      {concept.formulaOrDefinition?.trim() ? (
                        <p className="mt-3 rounded-xl bg-brand-50/70 px-3.5 py-2.5 font-mono text-sm font-semibold leading-relaxed text-brand-800 ring-1 ring-inset ring-brand-100">
                          {concept.formulaOrDefinition}
                        </p>
                      ) : null}
                      <p className="mt-3 text-sm leading-relaxed text-ink-500">
                        <strong className="font-bold text-ink-800">Example:</strong>{" "}
                        {concept.example}
                      </p>
                      {concept.workedExample &&
                        concept.workedExample.steps.length >= 2 && (
                          <div className="mt-3 rounded-xl bg-sky-50/80 px-3.5 py-3 ring-1 ring-inset ring-sky-100">
                            <p className="text-sm font-bold text-sky-900">
                              Worked example
                            </p>
                            <p className="mt-1 text-sm leading-relaxed text-ink-700">
                              {concept.workedExample.problem}
                            </p>
                            <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm leading-relaxed text-ink-600">
                              {concept.workedExample.steps.map((step, si) => (
                                <li key={si}>{step}</li>
                              ))}
                            </ol>
                            <p className="mt-2 text-sm leading-relaxed text-ink-700">
                              <strong className="font-bold text-ink-800">
                                Answer:
                              </strong>{" "}
                              {concept.workedExample.answer}
                            </p>
                          </div>
                        )}
                      {concept.explanation && (
                        <p className="mt-3 text-sm leading-relaxed text-ink-600">
                          <strong className="font-bold text-ink-800">How it works:</strong>{" "}
                          {concept.explanation}
                        </p>
                      )}
                      {concept.commonMistake && (
                        <p className="mt-2 rounded-xl bg-rose-50/80 px-3 py-2 text-sm leading-relaxed text-rose-800 ring-1 ring-inset ring-rose-100">
                          <strong className="font-bold">Common mistake:</strong>{" "}
                          {concept.commonMistake}
                        </p>
                      )}
                      {concept.tip && (
                        <p className="mt-2 rounded-xl bg-amber-50/80 px-3 py-2 text-sm leading-relaxed text-amber-800 ring-1 ring-inset ring-amber-100">
                          <strong className="font-bold">Watch out:</strong> {concept.tip}
                        </p>
                      )}
                      {concept.memoryTip && (
                        <p className="mt-2 rounded-xl bg-emerald-50/80 px-3 py-2 text-sm leading-relaxed text-emerald-800 ring-1 ring-inset ring-emerald-100">
                          <strong className="font-bold">Remember it:</strong>{" "}
                          {concept.memoryTip}
                        </p>
                      )}
                      <ExplainButtons
                        conceptTitle={concept.title}
                        definition={concept.formulaOrDefinition}
                        onExplain={explainConcept}
                      />
                      <div className="mt-2 flex flex-wrap gap-2">
                        <TeachBack
                          conceptTitle={concept.title}
                          definition={concept.formulaOrDefinition}
                          explanation={concept.explanation}
                          educationLevel={meta?.educationLevel ?? ""}
                          ageTier={ageTier}
                          onAnswer={(_strong, result) =>
                            handleTeachBack(mod.title, concept.title, result)
                          }
                        />
                      </div>
                      {(concept.pronunciation || isVocabulary) && (
                        <Pronunciation
                          term={concept.title}
                          pronunciation={concept.pronunciation}
                          languageCode={result.languageCode}
                        />
                      )}
                    </article>
                  );
                })}
              </div>
            );
            const coreIdeas = mod.coreIdeas && mod.coreIdeas.length > 0 && (
              <div className="card p-5 sm:p-6">
                <h3 className="text-base font-bold tracking-tight">Core ideas</h3>
                <ol className="mt-3 space-y-3">
                  {mod.coreIdeas.map((idea, i) => (
                    <li key={i} className="flex gap-3 text-sm leading-relaxed text-ink-600">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-100 text-xs font-extrabold text-brand-700">
                        {i + 1}
                      </span>
                      <span className="pt-0.5">{idea}</span>
                    </li>
                  ))}
                </ol>
              </div>
            );
            return (
              <section
                key={mod.moduleNumber}
                id={`module-${mod.moduleNumber}`}
                data-guide-section={`module-${mod.moduleNumber}`}
                className="scroll-mt-32 space-y-5"
              >
                <div className="card relative overflow-hidden p-5 sm:p-6">
                  <div className="absolute inset-y-0 left-0 w-1.5 bg-gradient-to-b from-brand-500 to-accent-400" />
                  <button
                    type="button"
                    onClick={() =>
                      setCollapsedModules((prev) => ({
                        ...prev,
                        [mod.moduleNumber]: !collapsed,
                      }))
                    }
                    aria-expanded={!collapsed}
                    className="block w-full pl-2 text-left"
                  >
                    <span className="flex items-center justify-between gap-2">
                      <span className="eyebrow">
                        Module {mod.moduleNumber}
                        {mod.format ? ` · ${mod.format}` : ""}
                      </span>
                      <span className="flex items-center gap-2">
                        {isVocabulary && <span className="chip-amber">Spotlight</span>}
                        {collapsed ? (
                          <ChevronDown className="h-5 w-5 text-ink-400" />
                        ) : (
                          <ChevronUp className="h-5 w-5 text-ink-400" />
                        )}
                      </span>
                    </span>
                    <span className="mt-1.5 block text-2xl font-extrabold tracking-tight text-ink-900">
                      {mod.title}
                    </span>
                    {mod.intro && (
                      <span className="mt-1 block text-sm leading-relaxed text-ink-400">
                        {mod.intro}
                      </span>
                    )}
                  </button>
                </div>

                {!collapsed && (
                  <>
                    {isCoreIdeas ? (
                      <>
                        {coreIdeas}
                        {conceptCards}
                      </>
                    ) : (
                      <>
                        {conceptCards}
                        {coreIdeas}
                      </>
                    )}
                    {mod.reasoningExample && (
                      <ShowYourReasoning
                        example={mod.reasoningExample}
                        moduleTitle={mod.title}
                        conceptTitle={mod.concepts[0]?.title ?? mod.title}
                        ageTier={ageTier}
                        onAnswer={recordAnswer}
                      />
                    )}
                    {mod.checkpoint && (
                      <SectionCheckpoint
                        key={guideKey ?? "local"}
                        moduleTitle={mod.title}
                        questions={mod.checkpoint.questions}
                        onAnswer={recordAnswer}
                        onFinish={() => {
                          recordActivityNow("section", { userId });
                          // Study Pact: finished module checkpoint.
                          if (userId)
                            recordStudyPactActivity("guide_module");
                        }}
                        onProgress={(answered, correct) =>
                          setCheckpointByModule((prev) => ({
                            ...prev,
                            [checkpointKeyForModule(mod.moduleNumber)]: { answered, correct },
                          }))
                        }
                        guideKey={guideKey}
                        userId={userId}
                        progressId={checkpointKeyForModule(mod.moduleNumber)}
                        initialAnswers={
                          progressSnapshot.checkpointAnswers[checkpointKeyForModule(mod.moduleNumber)]
                        }
                        progressRestoredKey={progressRestoredKey}
                      />
                    )}
                    {/* Wave 43 Job E — end-of-section Confidence
                        Pulse: moves the readiness gauge live and
                        prioritises Still-confused sections in
                        tomorrow's countdown plan. */}
                    <ConfidencePulse
                      guideKey={guideKey}
                      userId={userId}
                      sectionKey={`module-${mod.moduleNumber}`}
                      sectionTitle={`Module ${mod.moduleNumber}: ${mod.title}`}
                    />
                  </>
                )}
              </section>
            );
          })}

          {/* Glossary */}
          {result.keyTerms && result.keyTerms.length > 0 && (
            <section id="glossary" data-guide-section="glossary" className="scroll-mt-32">
              <div className="card p-5 sm:p-6">
                <h2 className="text-base font-bold tracking-tight text-ink-900">Glossary</h2>
                <p className="mt-1 text-xs font-medium text-ink-400">
                  Key terms and definitions for this topic.
                </p>
                <dl className="mt-3 space-y-2">
                  {result.keyTerms.map((kt) => (
                    <div key={kt.term} className="text-sm leading-relaxed">
                      <dt className="inline font-bold text-ink-900">{kt.term}: </dt>
                      <dd className="inline text-ink-600">{kt.definition}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            </section>
          )}

          {/* Real-world applications */}
          {result.realWorldApplications && result.realWorldApplications.length > 0 && (
            <section id="applications" data-guide-section="applications" className="scroll-mt-32">
              <div className="card p-5 sm:p-6">
                <h2 className="text-base font-bold tracking-tight text-ink-900">
                  Where this shows up in real life
                </h2>
                <ul className="mt-3 space-y-2">
                  {result.realWorldApplications.map((app, i) => (
                    <li key={i} className="flex gap-3 text-sm leading-relaxed text-ink-600">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent-100 text-xs font-extrabold text-accent-700">
                        {i + 1}
                      </span>
                      <span className="pt-0.5">{app}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </section>
          )}

          {/* FAQ */}
          {result.faq && result.faq.length > 0 && (
            <section id="faq" data-guide-section="faq" className="scroll-mt-32">
              <div className="card p-5 sm:p-6">
                <h2 className="text-base font-bold tracking-tight text-ink-900">
                  Frequently asked questions
                </h2>
                <div className="mt-3 space-y-2">
                  {result.faq.map((item, i) => (
                    <details
                      key={i}
                      className="rounded-xl border border-ink-100 bg-white px-4 py-3"
                    >
                      <summary className="cursor-pointer text-sm font-bold leading-relaxed text-ink-900">
                        {item.question}
                      </summary>
                      <p className="mt-2 text-sm leading-relaxed text-ink-600">{item.answer}</p>
                    </details>
                  ))}
                </div>
              </div>
            </section>
          )}

          {/* Final review */}
          {result.finalReview && result.finalReview.questions.length > 0 && (
            <section id="final-review" data-guide-section="final-review" className="scroll-mt-32">
              <h2 className="text-xl font-extrabold tracking-tight">
                Final review — test yourself on the whole guide
              </h2>
              <p className="mt-1 text-sm leading-relaxed text-ink-400">
                One question at a time. Finish it to see your score.
              </p>
              <div className="mt-4">
                <SectionCheckpoint
                  key={guideKey ?? "local"}
                  moduleTitle="Final review"
                  questions={result.finalReview.questions}
                  onAnswer={recordAnswer}
                  onProgress={(answered, correct) =>
                    setFinalReviewProgress({ answered, correct })
                  }
                  guideKey={guideKey}
                  userId={userId}
                  progressId={FINAL_REVIEW_CHECKPOINT_KEY}
                  initialAnswers={progressSnapshot.checkpointAnswers[FINAL_REVIEW_CHECKPOINT_KEY]}
                  progressRestoredKey={progressRestoredKey}
                />
              </div>
            </section>
          )}

          {/* Targeted practice */}
          {modules.length > 0 && (
            <section id="practice" data-guide-section="practice" className="scroll-mt-32">
              <TargetedPractice
                key={guideKey ?? "local"}
                modules={modules}
                onAskTutor={openPracticeTutor}
                onAnswer={recordAnswer}
                ageTier={ageTier}
                onProgress={(answered, correct) => setPracticeProgress({ answered, correct })}
                studyModeLocks={studyModeLocks}
                guideKey={guideKey}
                userId={userId}
                initialAnswers={progressSnapshot.practiceAnswers}
                progressRestoredKey={progressRestoredKey}
              />
            </section>
          )}

          {/* Personalized practice from this user's own errors on this
              guide copy — never from another user's data, and never from
              a published or shared copy. */}
          <PersonalizedPractice
            guideKey={guideKey}
            guideTitle={result.guideTitle ?? "Study guide"}
            educationLevel={meta?.educationLevel ?? ""}
            ageTier={ageTier}
            weak={guideErrors.weak}
            mastered={guideErrors.mastered}
            signedIn={Boolean(userId)}
            onAnswer={recordAnswer}
            onClearErrors={guideErrors.clear}
          />

          {/* Full Markdown guide */}
          <section className="space-y-5">
            <article className="markdown card p-5 sm:p-7">
              <ReactMarkdown>{result.studyGuide}</ReactMarkdown>
            </article>
          </section>

          {/* Key concepts */}
          {result.keyConcepts.length > 0 && (
            <div
              id="key-concepts"
              data-guide-section="key-concepts"
              className="card scroll-mt-32 p-5"
            >
              <h2 className="text-sm font-bold tracking-tight text-ink-900">Key Concepts</h2>
              <div className="mt-3 flex flex-wrap gap-2">
                {result.keyConcepts.map((concept, i) => (
                  <span key={i} className="chip">
                    {concept}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Videos that explain this topic — anchored so the nav bar
              and the contents list can jump to it, and the scroll-spy
              can highlight it. */}
          <section id="videos" data-guide-section="videos" className="scroll-mt-32">
            <GuideVideos
              topic={result.guideTitle ?? "Study guide"}
              moduleTitles={modules.map((m) => m.title)}
              ageTier={ageTier}
              guideKey={
                guideKey ??
                `${result.guideTitle}::${result.studyGuide.length}`
              }
              onResolved={handleVideosResolved}
            />
          </section>

          {/* Curveball application questions (Dec 1–3 mega-spec,
              item 5) — the guide's 2 unfamiliar problems, in their own
              dedicated section, right after the final review. */}
          <CurveballSection
            key={guideKey ?? "local"}
            questions={result.curveballQuestions ?? []}
            onAttempt={(i) =>
              setCurveballAttempted((prev) => ({ ...prev, [i]: true }))
            }
            attempted={curveballAttempted}
          />

          {/* Practice quiz */}
          {quiz.length > 0 && (
            <section id="practice-quiz" data-guide-section="practice-quiz" className="scroll-mt-32 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-xl font-extrabold tracking-tight">Practice Quiz</h2>
                <button
                  type="button"
                  onClick={() => setQuizOpen((v) => !v)}
                  className="btn-secondary px-3 py-1.5 text-sm"
                >
                  <Lightbulb className="h-4 w-4" />
                  {quizOpen ? "Hide quiz" : `Start quiz (${quiz.length} questions)`}
                </button>
              </div>
              {quizOpen && (
                <div className="space-y-5">
                  {quiz.map((q, qi) => {
                    const picked = answers[qi];
                    return (
                      <div key={qi} className="card animate-fade-up p-5 sm:p-6">
                        <p className="text-base font-bold leading-relaxed text-ink-900">
                          <span className="mr-2 inline-flex h-7 w-7 items-center justify-center rounded-full bg-brand-100 text-xs font-extrabold text-brand-700">
                            {qi + 1}
                          </span>
                          {q.question}
                        </p>
                        <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
                          {q.options.map((opt) => {
                            const isCorrect = opt === q.correctAnswer;
                            const isPicked = opt === picked;
                            let cls = "";
                            if (picked) {
                              if (isCorrect) cls = "option-correct";
                              else if (isPicked) cls = "option-wrong";
                              else cls = "option-dimmed";
                            }
                            return (
                              <button
                                key={opt}
                                type="button"
                                onClick={() => pickQuizAnswer(qi, opt)}
                                disabled={!!picked}
                                className={`option-btn ${cls}`}
                              >
                                <span>{opt}</span>
                                {picked && isCorrect && (
                                  <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />
                                )}
                                {picked && isPicked && !isCorrect && (
                                  <XCircle className="h-5 w-5 shrink-0 text-rose-500" />
                                )}
                              </button>
                            );
                          })}
                        </div>
                        {picked && (
                          <div className="feedback-neutral mt-4">
                            <p>
                              <strong>Explanation:</strong> {q.explanation}
                            </p>
                            <WhyWrongList
                              whyWrong={q.whyWrong}
                              correctAnswer={q.correctAnswer}
                            />
                            {picked !== q.correctAnswer && (
                              <button
                                type="button"
                                onClick={() => openWrongAnswerTutor(q, picked)}
                                className="btn-secondary mt-3 px-3 py-1.5"
                              >
                                <Sparkles className="h-4 w-4 text-brand-600" />
                                Ask AI Tutor
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* Printable worksheet (Dec 1–3 mega-spec, item 1) + the
              Graded Final Exam Simulator link (item 7, right after the
              practice quiz). The exam needs a saved guide id — an
              unsaved in-session guide says so instead of linking
              nowhere. */}
          <WorksheetSection result={result} />
          {/* Concept map / timeline toggle + Snap-to-Solve + Exam-Day
              warmup (Dec 1–3 mega-spec, items 19 + 20). */}
          <ConceptMapView result={result} ageTier={ageTier} />
          <SnapToSolve topic={result.guideTitle} ageTier={ageTier} />
          <ExamWarmup result={result} ageTier={ageTier} />
          {/* Batch 3 in-guide tools (Dec 5, job 5 — guide-path
              symmetry): mini-explainers, mind map, autopsy, Battle My
              Mistakes, debate — the same tools the fresh inline guide
              has. The "Still confused?" offer inside is the
              MiniExplainer auto-open wiring: a concept missed twice
              gets an automatic explainer offer. MiniExplainer itself
              has no auto-open prop yet (its open state is parent
              controlled), so this is the wiring its current props
              support. */}
          <GuideBatch3Tools
            result={result}
            records={guideErrors.records}
            quizAttempts={quizAttempts}
            educationLevel={meta?.educationLevel}
            ageTier={ageTier}
            onLaunchArena={launchArenaFromTools}
            onBattleMistakes={handleBattleMistakes}
          />

          {/* Class Confessions poll (Wave 36 Job C) — the SAME poll
              the owner sees inline in the generated-guide view: same
              period key (guidePollPeriod, title-based) and same
              topics (the module titles), so the live totals here and
              there are one poll. This page is the shared surface: a
              private guide loads only for its owner (RLS), so a
              classmate reaches this poll only once the owner
              publishes the guide — then any signed-in account opening
              /guide/[id] sees the same totals and votes once under
              its own per-account flag, anonymously. */}
          <section id="class-confessions-poll" className="scroll-mt-32">
            <ConfessionsPoll
              period={guidePollPeriod(result.guideTitle)}
              periodLabel={result.guideTitle ?? "this guide"}
              topics={guidePollTopics(modules)}
              userId={userId}
            />
            {isOwner && guideId && isPublic === false && (
              <p className="mt-2 text-xs leading-relaxed text-ink-400">
                This guide is private, so only you can open this page and
                vote in this poll. Publish it (top of the page) and share
                this page&apos;s link so your class can vote in the same
                poll.
              </p>
            )}
            {isOwner && guideId && isPublic === true && (
              <p className="mt-2 text-xs leading-relaxed text-ink-400">
                This guide is published — anyone who opens this page can
                vote in this same poll, and everyone sees the same live
                totals.
              </p>
            )}
          </section>

          {/* Graded Final Test (Dec 5, job 5 — guide-path symmetry):
              the same FinalTestCard the fresh inline guide shows
              right after the practice quiz. A saved guide links
              straight to /final-test/[id]; an unsaved in-session
              guide stashes the guide in this tab's sessionStorage
              instead — the old block below linked nowhere for unsaved
              guides. */}
          <FinalTestCard guideId={guideId} result={result} />

          {/* Sources — every source actually used in this guide: the
              materials uploaded when it was made, the verified videos
              suggested for it, and an honest note that the guide text
              was generated by AI. Never an invented citation. */}
          <GuideSources resources={givenResources} videos={videoSources} />

          <p className="flex items-center gap-2 pt-2 text-center text-xs font-medium text-ink-400">
            <BookOpen className="h-4 w-4" />
            Generated on demand by StudySMART — nothing pre-made.
          </p>
        </div>
      </div>

      <TutorPanel
        open={tutorOpen}
        onClose={() => setTutorOpen(false)}
        studyGuide={result.studyGuide}
        context={tutorContext}
        title={tutorTitle}
        prefill={tutorPrefill}
      />
      <BuilderBot
        open={builderBotOpenState}
        onClose={() => setBuilderBotOpenState(false)}
        guide={result}
        guideId={guideId}
        isOwner={isOwner}
        userId={userId}
        ageTier={ageTier}
        // Keep the study time and the given resources on the guide when
        // Builder Bot saves a new version — see withPreservedFields.
        onGuideUpdated={(next) =>
          onGuideUpdated?.(withPreservedFields(next))
        }
      />
    </div>
  );
}
