"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import ReactMarkdown from "react-markdown";
import {
  Bell,
  BookOpen,
  Calculator,
  ClipboardList,
  Music,
  NotebookPen,
  Bot,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileUp,
  GraduationCap,
  Home as HomeIcon,
  ImagePlus,
  Lightbulb,
  Loader2,
  Menu,
  MoreHorizontal,
  Calculator as CalculatorIcon,
  Moon,
  Pencil,
  Plus,
  Printer,
  RotateCcw,
  Sparkles,
  Sun,
  Swords,
  Upload,
  User,
  UserPlus,
  Users,
  Wand2,
  Wrench,
  X,
  XCircle,
} from "lucide-react";
import TutorPanel from "@/components/TutorPanel";
import BattleArena, { type GameData } from "@/components/BattleArena";
import TargetedPractice, { type StudyModule } from "@/components/TargetedPractice";
import PersonalizedPractice from "@/components/PersonalizedPractice";
import {
  applyAnswer,
  loadErrors,
  localGuideKey,
  MASTERY_STREAK,
  saveErrors,
  useGuideErrors,
  weakConcepts,
  type ErrorAnswerInput,
} from "@/lib/errorTracking";
import { clearGuestActivity, isStudyDay, useActivity } from "@/lib/activity";
import {
  applyPetEggDailyCheck,
  adoptAnotherPet,
  choosePetSpecies,
  reconcilePetSpecies,
  canonicalPetSpecies,
  computeProtectedStreak,
  namePet,
  needsPetChoice,
  eggDisplayName,
  isPetEggDead,
  petDisplayName,
  recordEggActivity,
  addShieldToEgg,
  type PetEggState,
} from "@/lib/petEgg";
import {
  clearGuestPetEgg,
  ensurePetEggForUser,
  savePetEgg,
  syncPetChoiceToSupabase,
  syncPetEggToSupabase,
} from "@/lib/petEggStore";
import { notifyPetDeath } from "@/lib/petDeathNotify";
import { loadShop } from "@/lib/shopStore";
import {
  FINAL_REVIEW_CHECKPOINT_KEY,
  checkpointKeyForModule,
  checkpointTotals,
  emptyGuideProgress,
  loadGuideProgress,
  updateGuideProgress,
  type FinalTestResult,
  type GuideProgressSnapshot,
} from "@/lib/guideProgress";
import {
  resolveDisplaySiteVersion,
  resolveEffectiveSiteVersion,
  SITE_VERSION_LABELS,
} from "@/lib/accessCodes";
import { isEducationLevel } from "@/lib/videoHub";
import { computeAchievementStats, useAchievements } from "@/lib/achievements";
import Achievements from "@/components/Achievements";
import { clearGuestBrainSaverOptIn, dueCount as dueCountOf, loadAllErrors } from "@/lib/review";
import { listMyGroups } from "@/lib/groupChats";
import { loadReads, totalUnreadGroups } from "@/lib/messaging";
import { notify, OPEN_NOTIFICATION_SETTINGS_EVENT, INBOX_CHANGED_EVENT, loadInbox, syncStandingNotification, unreadInboxCount } from "@/lib/notifications";
import { useCoinBalance } from "@/lib/coinBalance";
import {
  ALL_NAV_SECTIONS,
  isDropdownGroup,
  navItemDisplayLabel,
  visibleNavGroups,
  type AccountSection,
  type ArenaSetup,
  type SectionId,
} from "@/lib/navGroups";
import { ageLabelsFor } from "@/lib/ageLabels";
import { canSeeTeacherPortalLinks } from "@/lib/portalGuard";
import {
  processFilesInBatch,
  batchErrorMessage,
  type BatchProgress,
} from "@/lib/imageUploadBatch";
import { resizeImageToDataUrl } from "@/lib/homeworkUploads";
import UploadProgressBar from "@/components/UploadProgressBar";
import VoicePhotoGuideInputs from "@/components/VoicePhotoGuideInputs";
import { appendNotesBlock } from "@/lib/voicePhotoGuide";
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
import {
  hasEnrichment,
  requestEnrichment,
  type EnrichmentFields,
} from "@/lib/enrichGuide";
import { getTheme, toggleTheme } from "@/lib/theme";
/** Dec 5 fix — the header count below must be the TRUE question
 *  total (practice + checkpoints + quiz + final review +
 *  curveballs), not just practice + checkpoints: the live test
 *  showed "4 practice questions" on a guide that also had a quiz
 *  and a final review. Wave 20 Job B: the progress line next to it
 *  now reads the same canonical total for "answered" and the
 *  scored total (total minus the unscored curveballs) for
 *  "correct" — the old practice + checkpoint denominator said 18
 *  next to a header saying 25, and the final review, the quiz and
 *  the curveballs were never counted at all. */
import {
  countGuideQuestions,
  describeQuestionGrowth,
  guideQuestionTotal,
  scoredQuestionTotal,
  MIN_GUIDE_QUESTIONS,
  questionFloorNote,
} from "@/lib/questionCount";
import { topUpGuideToFloor, topUpMissing } from "@/lib/questionTopUpClient";
import {
  applyStyle,
  getStyle,
  loadStyleFromProfile,
  type StyleId,
} from "@/lib/style";
import ThemePicker from "@/components/ThemePicker";
import StreakWidget from "@/components/StreakWidget";
import CommandPalette, { type PaletteAction } from "@/components/CommandPalette";
import { ClassroomMute, ResumeBanner } from "@/components/GlobalUx";
import PracticeWorksheet from "@/components/PracticeWorksheet";
import BrainDumpStandalone from "@/components/BrainDumpStandalone";
import { TryItLive, DemoTours, EmergencySubPlan, NextTestPill } from "@/components/Wave51Extras";
import SectionNav from "@/components/SectionNav";
import { filterHub } from "@/lib/hubDirectory";
import NewsTicker from "@/components/NewsTicker";
import ReviewQueue, { BrainSaverDrip } from "@/components/ReviewQueue";
import FocusTimer, { FOCUS_TIMER_STORAGE_KEY } from "@/components/FocusTimer";
import PomodoroPill from "@/components/PomodoroPill";
import type { HomeworkToolId } from "@/components/HomeworkSubTools";
import { StudyPactTopBanner } from "@/components/StudyPact";
import { recordStudyPactActivity } from "@/lib/studyPactClient";
import GuideExtras from "@/components/GuideExtras";
import FloatingCalculator from "@/components/FloatingCalculator";
import CornerDock from "@/components/CornerDock";
import { CollapsibleBlock } from "@/components/Responsive";
import WorksheetSection from "@/components/WorksheetSection";
import FinalTestCard from "@/components/FinalTestCard";
import Flashcards from "@/components/Flashcards";
import PricingTiers from "@/components/PricingTiers";
import SchoolBranding from "@/components/SchoolBranding";
import SchoolStudentPanel from "@/components/SchoolStudentPanel";
import MessageTeacherCard from "@/components/MessageTeacherCard";
import ExitTicketStudent from "@/components/ExitTicketStudent";
import StudyModeStudent, { type ActiveStudyMode } from "@/components/StudyModeStudent";
import {
  detectSchoolAccess,
  emailDomain,
  isSchoolPlanActive,
  type RegisteredSchool,
  type SchoolDetectResult,
  type SchoolRole,
} from "@/lib/school";
import { isSchoolStyleDomain } from "@/lib/googleSchoolAccess";
import {
  askTeacher,
  findSchoolByEmail,
  findSchoolById,
  getMySchoolMembership,
  listSchoolTasks,
  listStudySquads,
  listTaskFeedback,
  listTaskProgress,
  setTaskProgress,
  syncMyMetricsToSupabase,
  type SchoolFeedback,
  type SchoolTask,
  type StudySquad,
  type TaskProgress,
} from "@/lib/schoolSupabase";
import TeachBack, { type TeachBackResult } from "@/components/TeachBack";
import Confetti from "@/components/Confetti";
import { MasteryBadge, MasterySummary } from "@/components/MasteryBadge";
import StudyPlan from "@/components/StudyPlan";
import ConfidencePulse from "@/components/ConfidencePulse";
import ExplainButtons from "@/components/ExplainButtons";
import EmptyState from "@/components/EmptyState";
import Pronunciation from "@/components/Pronunciation";
import ShowYourReasoning from "@/components/ShowYourReasoning";
import SectionCheckpoint from "@/components/SectionCheckpoint";
import OpenEndedAnswer from "@/components/OpenEndedAnswer";
import CurveballSection from "@/components/CurveballSection";
import GuideVideos from "@/components/GuideVideos";
import GivenResources from "@/components/GivenResources";
import GuideSources from "@/components/GuideSources";
import type { ResolvedGuideVideos } from "@/lib/guideSources";
import {
  writePendingArenaExport,
  type ArenaExportSource,
} from "@/lib/arenaExport";
/** Wave 15 Job 4 — bookmarklet import handoff from /import. */
import {
  buildImportedTextRecord,
  clearImportStorage,
  consumeImportHandoff,
  importTextKey,
  parseImportDestination,
  readImportedText,
  shouldResetLandingViewOnSessionLoss,
  updateImportedTextGuide,
  writeImportedText,
} from "@/lib/bookmarklet";
import type { GivenResource } from "@/lib/guideSchema";
import { citationCoverage, conceptSourceRef } from "@/lib/sourceGrounding";
import PreTest from "@/components/PreTest";
import WhyWrongList, { type WhyWrongEntryLike } from "@/components/WhyWrongList";
import ProgressDashboard from "@/components/ProgressDashboard";
import GuideNavBar, { type GuideNavSection } from "@/components/GuideNavBar";
import FeedbackModal from "@/components/FeedbackModal";
import HelpUsDecidePopup from "@/components/HelpUsDecidePopup";
import {
  FEEDBACK_PROMPT_DELAY_MS,
  decideAutomaticPrompt,
  feedbackCapReached,
  hasSubmittedFeedback,
  localPromptStorage,
  markGuidePrompted,
  markPromptedToday,
  readPromptedGuideKeys,
  sessionPromptStorage,
} from "@/lib/feedbackPrompt";
import GeneratingPopup, {
  type GeneratingStage,
  shouldShowGeneratingPill,
  shouldShowGeneratingPopup,
  formatElapsed,
} from "@/components/GeneratingPopup";
// Real generation progress (2026-11-28): /api/generate streams one
// Server-Sent Event per real step, and the popup's bar moves only on
// those events — never on elapsed time (see lib/generationProgress.ts
// and lib/generationStream.ts).
import {
  applyProgressEvent,
  initialProgressState,
  type GenerationProgressState,
} from "@/lib/generationProgress";
import { isLimitError, streamGenerate } from "@/lib/generationStream";
import { authedFetch } from "@/lib/authedFetch";
import ScholarCheckoutButton from "@/components/ScholarCheckoutButton";
import UpgradeScholarModal from "@/components/UpgradeScholarModal";
import FreePlanHeader from "@/components/FreePlanHeader";
import { dispatchUpgradeModal } from "@/lib/scholarUpgrade";
import {
  clearOnboardingChoiceLocally,
  clearOnboardingSkippedLocally,
  clearTrialRoleLocally,
  clearTrialRoleOnSessionLoss,
  clearVerifiedTrialCodeLocally,
  clearVerifiedTrialCodeOnSessionLoss,
  earlyPanelSchoolId,
  effectiveSchoolRole,
  isApprovedMembershipStatus,
  isJustCreatedAccount,
  isRecentlyCreatedProfile,
  localChoiceToCompleteBody,
  markOnboardingSkippedLocally,
  onboardingLocalStorage,
  readOnboardingChoiceLocally,
  readTrialRoleLocally,
  readVerifiedTrialCodeLocally,
  resolveSchoolDetectionSource,
  saveOnboardingChoice,
  saveTrialRoleLocally,
  shouldShowOnboarding,
  shouldWaitForWizardChoice,
  wasOnboardingSkippedLocally,
  type VerifiedTrialCode,
} from "@/lib/onboarding";
import { strayMembershipIdsForIndividual } from "@/lib/membershipRepair";
import {
  isOnboardingRole,
  roleFromQueryParam,
  roleRoute,
  type OnboardingRole,
} from "@/lib/roleCodes";
import {
  freeWelcomeSeenForGate,
  shouldShowFreeWelcomePopup,
} from "@/lib/freeWelcomePopup";
import FreeWelcomePopup from "@/components/FreeWelcomePopup";
import PraiseForStudySMART from "@/components/PraiseForStudySMART";
import ReviewPromptHost from "@/components/ReviewPromptHost";
import {
  isPendingTeacherMembership,
  pendingTeacherDisplayVersion,
  pendingTeacherWaitingMessage,
  shouldHoldVersionForMembershipCheck,
  shouldMountOnboardingWizard,
} from "@/lib/accountModalUx";
import { sectionFromQueryParam, urlWithoutQueryParam } from "@/lib/homeDeepLinks";
import {
  arenaRoomToRestore,
  loadActiveArenaRoom,
} from "@/lib/arenaRoomRestore";
import { hasBrowseUrlParams } from "@/lib/browseCriteriaUrl";
import { sanitizeGuide, moduleOnePreviewReady } from "@/lib/guideQuality";
import {
  pendingCodeFromUrl,
  savePendingClassCode,
  stripPendingCodeParams,
} from "@/lib/pendingCode";
import { savePendingSignupCode } from "@/lib/signupCode";
import {
  isIndividualLearner,
  shouldShowTeacherTasksForUser,
} from "@/lib/studentPortal";
import PathTasks, { type PathTaskAction } from "@/components/PathTasks";
import ExamCountdown from "@/components/ExamCountdown";
import JoinClassButton from "@/components/JoinClassButton";
import { GUIDED_TOUR_OPEN_EVENT } from "@/lib/guidedTour";
import NewsletterPopup from "@/components/NewsletterPopup";
import PersonalizationHost from "@/components/PersonalizationHost";
import GuideFeedbackSection from "@/components/GuideFeedbackSection";
import {
  claimAutoPopup,
  notePopupClosed,
  registerPopupIntent,
  setPopupAccountContext,
} from "@/lib/popupCoordinator";
import type { Personalization } from "@/lib/personalization";
import MeetYourBots from "@/components/MeetYourBots";
import FooterSitemap from "@/components/FooterSitemap";
import LearnPracticeTabs from "@/components/LearnPracticeTabs";
import HubScreenBar from "@/components/HubScreenBar";
import { hashForScreen, hostSectionForAnchor, hubForAnchor, isHubScreen, parseScreenHash, screenIsolationCss } from "@/lib/hubScreens";
import FocusTimerBar from "@/components/FocusTimerBar";
import PetMark from "@/components/PetMark";
import { InfinitePracticeQuickStart } from "@/components/InfinitePractice";
import GrandHero from "@/components/GrandHero";
import WhatsNewCard from "@/components/WhatsNewCard";
import ReferralClaim from "@/components/ReferralClaim";
import ReferralPanel from "@/components/ReferralPanel";
import InviteFriendPopup from "@/components/InviteFriendPopup";
import { fireInviteMilestone } from "@/lib/invitePopup";
import StreakRescueCard from "@/components/StreakRescueCard";
import { EarnedFreezeCard, WeakSpotCard } from "@/components/Wave108HomeCards";
import YourPath from "@/components/YourPath";
import { isOpenableGuideKey } from "@/lib/yourPath";
import {
  STUDY_HOURS_OPTIONS,
  studyHoursLabel,
  thinGuideNote,
} from "@/lib/studyTime";
import type { CurveballQuestion } from "@/lib/curveball";
import AuthModal from "@/components/AuthModal";
import { ensureProfile } from "@/lib/profileRepair";
import { tierForGradeRange, type AgeTierId } from "@/lib/ageTier";
import {
  HOMEWORK_CHAT_KEY,
  HOMEWORK_SKETCH_KEY,
} from "@/lib/homeworkTutor";
import {
  PLAN_STORAGE_KEY,
  SCHOLAR_REMINDER_STORAGE_KEY,
  SCHOOL_CODE_STORAGE_KEY,
  SCHOOL_NAME_STORAGE_KEY,
  USAGE_STORAGE_KEY,
} from "@/lib/pricing";
import type { PanicFact } from "@/lib/panic";
import YourGuides from "@/components/YourGuides";
import Browse from "@/components/Browse";
import FriendsHub from "@/components/FriendsHub";
import { friendsPanelFromAnchor, hashForFriendsPanel } from "@/lib/friendsHub";
import { type FriendEntry } from "@/components/Friends";
import HomeworkStudio from "@/components/HomeworkStudio";
import MemorizeTool, { type MemorizePreset } from "@/components/MemorizeTool";
import { memorizeTitleFromInput } from "@/lib/memorize";
import MusicStudio from "@/components/MusicStudio";
import VirtualEnsemble from "@/components/VirtualEnsemble";
import SectionErrorBoundary from "@/components/SectionErrorBoundary";
import MascotStudyRoomHost from "@/components/MascotStudyRoomHost";
import { CallParentButton, useFamilyStatus } from "@/components/FamilyCall";
import { hiddenSectionsForPermissions } from "@/lib/familyPortal";
import VideoResearchHub from "@/components/VideoResearchHub";
import PetSection from "@/components/PetSection";
import MascotWidget from "@/components/MascotWidget";
import PetChoiceModal from "@/components/PetChoiceModal";
import { isPetMaxed } from "@/lib/petHabitat";
import Avatar from "@/components/Avatar";
import PanicMode from "@/components/PanicMode";
import SyllabusScanner from "@/components/SyllabusScanner";
import VideoStudio from "@/components/VideoStudio";
import LabSimulator from "@/components/LabSimulator";
import MegaMerge from "@/components/MegaMerge";
import BookmarkletPanel from "@/components/BookmarkletPanel";
import WrappedRecap from "@/components/WrappedRecap";
import GuideBatch3Tools from "@/components/GuideBatch3Tools";
import GuideSlots from "@/components/GuideSlots";
import WalkQuiz from "@/components/WalkQuiz";
import GroupWhiteboard from "@/components/GroupWhiteboard";
import SilentHelpButton from "@/components/SilentHelpButton";
import SeatingLock from "@/components/SeatingLock";
import ConfessionsPoll from "@/components/ConfessionsPoll";
import { guidePollPeriod, guidePollTopics } from "@/lib/classPoll";
import ParentReport from "@/components/ParentReport";
import { todayKey } from "@/lib/activity";
import type { AutopsyAttempt } from "@/lib/autopsy";
import {
  getGuideById,
  listMyGuides,
  listPublicGuides,
  getProfilesByIds,
  getSupabase,
  listFriendships,
  saveGuideToAccount,
  updateGuideContent,
  type AppUser,
  type Profile,
} from "@/lib/supabase";

const Sketchpad = dynamic(() => import("@/components/Sketchpad"), {
  ssr: false,
  loading: () => (
    <div className="card p-6 text-sm font-medium text-ink-400">
      Loading workspace…
    </div>
  ),
});

type QuizQuestion = { question: string; correctAnswer: string; explanation: string };

export type GenerateResult = {
  topicType?: string;
  languageCode?: string;
  guideTitle?: string;
  studyGuide: string;
  summary?: string;
  /** "How long will you study?" — echoed back by /api/generate. */
  studyHours?: string;
  keyTerms?: { term: string; definition: string }[];
  keyConcepts: string[];
  modules?: StudyModule[];
  quiz?: QuizQuestion[];
  /** Learning objectives — added by the enrichment pass. */
  objectives?: string[];
  /** One-page cheat sheet in Markdown — added by the enrichment pass. */
  cheatSheet?: string;
  /** Real-world applications — added by the enrichment pass. */
  realWorldApplications?: string[];
  /** Frequently asked questions — added by the enrichment pass. */
  faq?: { question: string; answer: string }[];
  /** Final review quiz covering the whole guide. */
  finalReview?: { questions: QuizQuestion[] };
  /** Exactly 2 curveball application questions (Dec 1–3 mega-spec). */
  curveballQuestions?: CurveballQuestion[];
  /** Honest label when the guide came back below the 20-question floor. */
  questionNote?: string;
  /** Exact test date (YYYY-MM-DD) for the day-by-day plan, when given. */
  testDate?: string;
  /** Cover image chosen by the publisher (data URL) — shown in Browse. */
  coverImage?: string;
  /** Materials the teacher gave for this unit (files uploaded when generating). */
  givenResources?: GivenResource[];
};

/** Section ids live in lib/navGroups.ts — the grouping is the nav bar. */
type Section = SectionId;
type ResultView = "guide" | "quiz";

/** Keyboard shortcuts shown by the `?` help overlay — every one of
 *  these is wired up (see the keydown effect and CommandPalette). */
const SHORTCUTS: Array<{ keys: string; description: string }> = [
  { keys: "Ctrl/⌘ K", description: "Open the command palette" },
  { keys: "?", description: "Show this shortcut help" },
  { keys: "G then D", description: "Go to Generate" },
  { keys: "G then L", description: "Go to Flashcards" },
  { keys: "G then G", description: "Go to Your Study Guides" },
  { keys: "G then B", description: "Go to Browse" },
  { keys: "G then A", description: "Go to Battle Arena" },
  { keys: "G then H", description: "Go to Homework Help" },
  { keys: "G then R", description: "Go to Review queue" },
  { keys: "G then T", description: "Go to My Tasks" },
  { keys: "G then P", description: "Go to My Progress" },
  { keys: "G then F", description: "Go to Friends" },
  { keys: "G then C", description: "Go to Achievements" },
  { keys: "1–4", description: "Answer a Review question (in the Review queue)" },
  { keys: "Enter", description: "Continue to the next Review question" },
  { keys: "Space", description: "Flip flashcard" },
  { keys: "1–4", description: "Grade flashcard Again/Hard/Good/Instant" },
  { keys: "C", description: "Toggle calculator" },
];

/** The top nav bar is the section navigation — one section at a time.
 *  Its headings and dropdowns live in lib/navGroups.ts (NAV_GROUPS)
 *  and components/SectionNav.tsx. */

type UploadedFile = {
  name: string;
  size: number;
  kind: "text" | "image";
  /** Extracted text for text/PDF files. */
  text?: string;
  /** Data URL for images (sent to Gemini as image input). */
  dataUrl?: string;
};

/**
 * Total upload cap across all files (Dec 1–3 mega-spec, item 10):
 * raised from 10 MB to 50 MB — image uploads are effectively
 * unlimited in count, and each image is downscaled in the browser
 * before it is sent (see downscaleImage below), so the total payload
 * stays small. PLATFORM GUARD, stated honestly: the hosted app runs
 * on Vercel serverless functions, whose request body limit is ~4.5 MB
 * — a very large image set can still be refused by the platform
 * itself, and the error message says so. The 50 MB cap is the app's
 * own guard; the platform's is below it and out of our control.
 */
const MAX_PDF_PAGES = 50;
const MAX_FILE_CHARS = 100000;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function Home() {
  const router = useRouter();
  const [inputText, setInputText] = useState("");
  const [images, setImages] = useState<string[]>([]);
  const [uploadedFiles, setUploadedFiles] = useState<UploadedFile[]>([]);
  const [fileNotice, setFileNotice] = useState<string | null>(null);
  // Blurry-shot warnings (Wave 43 Job T): named files with
  // Retake / Use anyway. Advisory only — the photo is staged
  // either way and generation is never blocked.
  const [blurWarnings, setBlurWarnings] = useState<
    Array<{ name: string; message: string }>
  >([]);
  // Real Music Studio scorecard overall for Virtual Ensemble
  // takes; null = not measured.
  const [measuredScore, setMeasuredScore] = useState<number | null>(null);
  const [uploadProgress, setUploadProgress] = useState<BatchProgress | null>(null);
  // Wave 41 Job A — 100+ photos: chunked-read progress + the plain
  // "Built from your N photos" accounting after generation.
  const [extractionProgress, setExtractionProgress] =
    useState<ExtractionProgress | null>(null);
  const [imageIncludedNote, setImageIncludedNote] = useState<string | null>(null);
  // Guide type toggle (Dec 23): Memorize merged into Make a Study
  // Guide — no standalone Memorize section. Normal = full guide;
  // Memorize = hardcore recall deck built from the same notes.
  const [guideMode, setGuideMode] = useState<"normal" | "memorize">("normal");
  const [memorizePreset, setMemorizePreset] = useState<MemorizePreset | null>(null);
  const [includeQuiz, setIncludeQuiz] = useState(true);
  const [extractConcepts, setExtractConcepts] = useState(true);
  const [educationLevel, setEducationLevel] = useState("");
  const [testTiming, setTestTiming] = useState("");
  // "How long will you study?" — nothing pre-selected; no choice means
  // standard depth. Scales how deep the generated guide is.
  const [studyHours, setStudyHours] = useState("");
  // Test date (Dec 1–3 mega-spec, item 4): an exact calendar date for
  // the day-by-day plan. Optional — the "When is your test?" buckets
  // still work on their own, and the date wins when both are given.
  const [testDate, setTestDate] = useState("");
  // YouTube / Google Docs paste (item 20): the pasted link + status.
  const [linkUrl, setLinkUrl] = useState("");
  const [linkBusy, setLinkBusy] = useState(false);
  const [linkNote, setLinkNote] = useState<string | null>(null);
  // Wave 81: voice-note + textbook-photo inputs live in
  // components/VoicePhotoGuideInputs.tsx (own state).
  const [loading, setLoading] = useState(false);
  // "Generating" popup state — the popup explains the wait while a
  // guide is being built. `generatingStage` advances only on real
  // milestones the frontend knows (see components/GeneratingPopup.tsx):
  // the /api/generate request is in flight ("providers"), the response
  // arrived ("checking"), the background enrich pass started
  // ("finishing"). Hiding the popup never cancels the request — the
  // guide still appears when it is done.
  const [generatingStage, setGeneratingStage] =
    useState<GeneratingStage>("providers");
  // Real progress state for the popup's bar: reduced from the
  // server's progress events only (see lib/generationProgress.ts).
  // It never moves on elapsed time — the elapsed ticker above is
  // only the "Xs so far" caption, not the bar.
  const [generatingProgress, setGeneratingProgress] =
    useState<GenerationProgressState>(() => initialProgressState());
  const [generatingStartedAt, setGeneratingStartedAt] = useState<
    number | null
  >(null);
  const [generatingElapsedMs, setGeneratingElapsedMs] = useState(0);
  const [generatingPopupHidden, setGeneratingPopupHidden] = useState(false);
  // Wave 43 Job R staged delivery: sanitized core guide streamed
  // before repair/top-up finish — Module 1 readable early, shimmer
  // rows for the questions still generating. Replaced by the final
  // guide on done; kept (with the error + retry) if the stream fails.
  const [partialGuide, setPartialGuide] = useState<GenerateResult | null>(null);
  // Elapsed-time ticker for the popup (and its reopen pill): one
  // interval while generation runs, stopped the moment it ends.
  useEffect(() => {
    if (!loading || generatingStartedAt === null) return;
    const tick = () => setGeneratingElapsedMs(Date.now() - generatingStartedAt);
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [loading, generatingStartedAt]);
  const [error, setError] = useState<string | null>(null);
  // True when the current `error` is a Free-plan limit refusal (HTTP
  // 429 from a metered route) — the banner then offers the Scholar
  // upgrade button next to the message. Reset wherever `error` is
  // cleared before a new attempt.
  const [limitError, setLimitError] = useState(false);
  const [result, setResult] = useState<GenerateResult | null>(null);
  const [section, setSection] = useState<Section>("home");
  // Wave 34 Job E — a class code scanned from a teacher's QR
  // (`/?section=tasks&classCode=ALGEBRA-P2`): held here until the
  // school detection has run (Tasks is gated on it — see below),
  // then My Tasks opens with the Join Class dialog pre-filled.
  // Cleared the moment JoinClassButton consumes it, so navigating
  // away from Tasks and back never re-opens the dialog.
  const [pendingClassCode, setPendingClassCode] = useState<string | null>(null);
  // Wave 43 Job H — a code this landing URL carried (?classCode=
  // class QR, ?code= role/Scholar QR or OAuth round-trip), saved
  // pending in localStorage by the mount effect below. Once auth
  // settles the Account modal opens: signed out it asks for
  // sign-in with the code kept, signed in it binds the code and
  // shows the outcome. One-shot latch, never render input.
  const landingPendingCodeRef = useRef(false);
  const [resultView, setResultView] = useState<ResultView>("guide");
  const [menuOpen, setMenuOpen] = useState(false);
  const [helpSheetOpen, setHelpSheetOpen] = useState(false);
  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  // Whether the open feedback prompt is the automatic one: it
  // renders as the small corner toast (never over buttons),
  // while a prompt the student opened on purpose renders as the
  // full modal. Reset whenever the prompt closes.
  const [feedbackToast, setFeedbackToast] = useState(false);
  // Current prompt state for the delayed automatic triggers below:
  // the 1.5s timer fires after the render that scheduled it, so it
  // must not re-open a prompt the student just closed by hand.
  const feedbackOpenRef = useRef(false);
  useEffect(() => {
    feedbackOpenRef.current = feedbackOpen;
  }, [feedbackOpen]);
  // Mobile menu (Wave 14, Job 2): Escape closes it, and while it
  // is open the page behind it does not scroll — the menu is the
  // scroll container (see .nav-drawer-scroll). Tapping outside
  // closes it via the backdrop rendered after the header below.
  useEffect(() => {
    if (!menuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [menuOpen]);
  // Automatic feedback prompts (Wave 9 item 5, anti-nag tightened
  // Wave 18 Job D) — see lib/feedbackPrompt.ts for the rules. One
  // prompt per trigger event, never twice for the same guide, never
  // again in this session once the student has submitted feedback,
  // never while the prompt is already open — and at most ONE
  // automatic prompt per day PER ACCOUNT across both triggers.
  // The automatic prompt opens as the corner toast, never the
  // full-screen modal — it cannot cover buttons, and any click
  // outside it dismisses it. Dismissing is "not now", not "never":
  // the next day may prompt again, and the menu's "Give feedback"
  // is always there. The manual "Give feedback" path never touches
  // this cap.
  //
  // Wave 23 Job D — how the prompt is scheduled (the Dec 9
  // re-test's toast never fired at all, after the Wave 22 fix
  // over-corrected):
  //   1. DEFER, never drop, while auth is unsettled: the event
  //      retries every 500ms for up to ~5s, then gives up only if
  //      auth genuinely never settles. The old code returned
  //      immediately, so a guide generated in the first seconds
  //      after sign-in — or a focus session ending while
  //      refreshAuth was still awaiting — lost its only prompt
  //      event. (The decision itself is the pure
  //      decideAutomaticPrompt in lib/feedbackPrompt.ts.)
  //   2. STAMP ON SHOW, not on schedule: the day cap and the
  //      per-guide mark are written inside the 1.5s timer, at the
  //      moment the toast actually opens, after re-reading the
  //      LIVE account id and re-checking every gate. The old code
  //      stamped at schedule time, so a prompt whose timer fired
  //      while the prompt was already open (or after a sign-out)
  //      consumed the day with no toast ever shown — and every
  //      later guide that day then correctly suppressed, leaving
  //      a session with no toast at all. A toast that never opens
  //      never consumes the day now, and two events racing each
  //      other still prompt once: the second timer re-checks the
  //      day cap and stands down.
  //   3. A sign-out invalidates pending timers: feedbackPromptRun
  //      is bumped in clearSignedInClientState, so a timer
  //      scheduled before the sign-out can never open the toast
  //      (or stamp the next account's day) afterwards.
  // The run id is captured at schedule time; the account id is
  // always read LIVE from userIdRef at fire time, never from a
  // click-time closure's stale user (Wave 22 Job C).
  const feedbackPromptRunRef = useRef(0);
  function scheduleAutomaticFeedback(guideKey: string | null) {
    const run = feedbackPromptRunRef.current;
    // Bound the unsettled retry: 10 x 500ms ≈ 5s. refreshAuth's
    // session read normally resolves in well under a second; a
    // longer stall means auth is genuinely broken, and the event
    // is dropped rather than retried forever.
    const attempt = (triesLeft: number) => {
      if (feedbackPromptRunRef.current !== run) return;
      const storage = sessionPromptStorage();
      const dayStorage = localPromptStorage();
      const decision = decideAutomaticPrompt({
        authSettled: authSettledRef.current,
        guideKey,
        promptedGuideKeys: readPromptedGuideKeys(storage),
        submittedThisSession: hasSubmittedFeedback(
          storage,
          userIdRef.current
        ),
        promptOpen: feedbackOpenRef.current,
        promptedToday: feedbackCapReached(
          dayStorage,
          new Date(),
          userIdRef.current,
        ),
      });
      if (decision === "defer") {
        if (triesLeft > 0) {
          window.setTimeout(() => attempt(triesLeft - 1), 500);
        }
        return;
      }
      if (decision !== "fire") return;
      const fire = (retriesLeft: number) => {
        if (feedbackPromptRunRef.current !== run) return;
        // Re-check every gate at fire time, with the LIVE account
        // id: a prompt that fired for this account in the
        // meantime (the other trigger, or a racing guide) caps
        // the day, and a prompt the student opened by hand in
        // the meantime blocks the automatic one. Nothing is
        // stamped unless the toast actually opens below.
        const fireStorage = sessionPromptStorage();
        const fireDayStorage = localPromptStorage();
        const accountId = userIdRef.current;
        if (
          decideAutomaticPrompt({
            authSettled: authSettledRef.current,
            guideKey,
            promptedGuideKeys: readPromptedGuideKeys(fireStorage),
            submittedThisSession: hasSubmittedFeedback(
              fireStorage,
              accountId
            ),
            promptOpen: feedbackOpenRef.current,
            promptedToday: feedbackCapReached(
              fireDayStorage,
              new Date(),
              accountId,
            ),
          }) !== "fire"
        ) {
          return;
        }
        // Wave 72: coordinator slot (5-min spacing from any
        // other popup, signup grace, never over a dialog).
        // Denied = queue and retry; nothing is stamped until
        // the toast actually opens.
        registerPopupIntent("feedback");
        const claim = claimAutoPopup("feedback", {
          suppressed: document.querySelector('[role="dialog"]') !== null,
        });
        if (!claim.granted) {
          if (retriesLeft > 0) {
            window.setTimeout(
              () => fire(retriesLeft - 1),
              Math.min(Math.max(claim.retryAfterMs, 5_000), 60_000),
            );
          }
          return;
        }
        if (guideKey) markGuidePrompted(guideKey, fireStorage);
        markPromptedToday(fireDayStorage, new Date(), accountId);
        setFeedbackToast(true);
        setFeedbackOpen(true);
      };
      window.setTimeout(() => fire(20), FEEDBACK_PROMPT_DELAY_MS);
    };
    attempt(10);
  }
  // Wave 72: guide feedback prompts live in GuideFeedbackSection
  // (bottom of guide + 4-minute use timer); only the focus-session
  // trigger still schedules from here.
  function promptFeedbackAfterFocusSession() {
    scheduleAutomaticFeedback(null);
  }
  const [welcomeOpen] = useState(false);
  // Wave 66 personalization quiz answers (null = not done yet).
  const [personalization, setPersonalization] =
    useState<Personalization | null>(null);
  // Wave 30 Job B — Free-plan welcome popup: session-only dismissal
  // for this tab. The durable dismissal is per-account localStorage
  // (lib/freeWelcomePopup.ts); this flag covers the gap between
  // closing the popup and the next render, and is cleared on
  // sign-out so a different account signing in on this tab is not
  // silenced by the previous account's dismissal.
  const [freeWelcomeDismissed, setFreeWelcomeDismissed] = useState(false);
  // Row id of the just-generated guide once it is saved to the account —
  // the post-generation Builder Bot banner links to it.
  const [savedGuideId, setSavedGuideId] = useState<string | null>(null);

  // School Plan (Batch 2 integration point): the registered school
  // matching the signed-in user's email domain, when one exists —
  // null for standard Free/Scholar users. Tasks / progress /
  // feedback / squads load only for a matched student.
  // Wave 37 Job B — there is NO automatic portal landing and no
  // routing flag: detection records role/membership state only,
  // and the portal is reached solely by an explicit portal-link
  // click. Closing any modal therefore can never navigate, on a
  // first sign-in or any later one.
  const [matchedSchool, setMatchedSchool] = useState<RegisteredSchool | null>(null);
  // Wave 15 Job 1: the verified active school the detection effect
  // matched for this email while the user still has no membership
  // (waiting-for-wizard-choice). Passed to the wizard so its ask
  // step can name the school and highlight the school path — the
  // name here is never a bare domain guess: the detect route only
  // returns matched schools with an ACTIVE plan (paid or active
  // pilot). Null whenever there is no such match, so the wizard's
  // ask step and the unregistered-school banner below stay honest.
  const [wizardSchoolHint, setWizardSchoolHint] = useState<string | null>(null);
  // Wave 12 Fix 7: whether the signed-in user holds an APPROVED
  // school membership. Students get this via matchedSchool above
  // (a matched school implies an approved membership); teachers
  // and admins never match a school on the Hub (their route clears
  // it), so the detection effect records it here from the
  // /school-admin branch instead. The wizard gate uses it to stay
  // quiet for existing members. Reset every detection run and
  // re-derived from the detect result — never carried across users.
  const [hasApprovedMembership, setHasApprovedMembership] = useState(false);
  // Wave 27 Job C — the signed-in user's APPROVED school-membership
  // role + school name, as the detect result reports them. The
  // onboarding columns are NOT this source: an account can hold an
  // approved membership while profiles.onboarding_school_role is
  // null (the School Admin who created the school — registerSchool
  // writes school_memberships, never the onboarding columns), and
  // the version badge / Account modal / Plan & billing all read
  // their role from here when the onboarding role is missing. The
  // name feeds the modal's School Plan line (a School Plan account
  // must never be presented as Free). Reset every detection run
  // and re-derived from the detect result — never carried across
  // users. The name is set only for an APPROVED membership: a
  // waiting-for-choice user matched to a school by domain has not
  // joined it, so naming it as their plan would be a lie.
  const [membershipRole, setMembershipRole] = useState<SchoolRole | null>(null);
  const [membershipSchoolName, setMembershipSchoolName] = useState<string | null>(null);
  // Wave 35 Job B — a PENDING membership (a teacher request waiting
  // for a School Admin), recorded from detection like the approved
  // role above. Nothing recorded it before, so a pending teacher
  // read as a full Teacher (badge, modal version, portal link)
  // from the onboarding role alone, with no waiting message.
  // Reset everywhere membershipRole is reset; re-derived every
  // detection run, never carried across users.
  const [pendingMembership, setPendingMembership] = useState<{
    role: SchoolRole;
    schoolName: string | null;
  } | null>(null);
  const [schoolTasks, setSchoolTasks] = useState<SchoolTask[]>([]);
  // Wave 33 Job F — true while the "From Your Teachers" task list
  // is still loading. Starts TRUE: the panel mounts as soon as the
  // school matches (before the tasks arrive), and with tasks
  // starting as [] the panel would otherwise render the false
  // "No assigned tasks yet" empty state for one paint — the Dec 10
  // re-test's flicker. loadStudentSchool clears it in a finally
  // (a throw mid-load must never strand the panel on "Loading…");
  // clearSchool clears it too, so a settled no-school run never
  // leaves a stale loading flag behind. The section-open refresh
  // (refreshSchoolTasks) deliberately does NOT touch it: a refresh
  // updates the already-shown list in place, and two concurrent
  // loads must not let the first finisher clear the flag while the
  // other is still in flight.
  const [schoolTasksLoading, setSchoolTasksLoading] = useState(true);
  const [schoolProgressByTask, setSchoolProgressByTask] = useState<Record<string, TaskProgress | undefined>>({});
  const [schoolFeedbackByTask, setSchoolFeedbackByTask] = useState<Record<string, SchoolFeedback[]>>({});
  const [schoolSquads, setSchoolSquads] = useState<StudySquad[]>([]);

  // Student portal gating (Wave 8): the onboarding rewrite splits
  // accounts into individual learners (Path A) and school students
  // (Path B). The rule itself lives in lib/studentPortal.ts so the
  // Hub and /tasks can never disagree — this block only holds the
  // signals that feed it.
  // onboardingState — the three onboarding columns from migration
  // 0037. They are NOT in getMyProfile's PROFILE_COLUMNS, so
  // refreshAuth reads them directly below (a missing-column error
  // means the migration is not applied live yet, and the state
  // stays null — the wizard then shows, which is the safe
  // direction for a new sign-up).
  // Wave 11: tri-state. undefined = not loaded yet (refreshAuth
  // has not returned) — the school-detection effect waits and
  // does NOT settle while undefined, so the wizard can never
  // mount and no school home can flash before the choice is
  // known. null = loaded but no onboarding data (a legacy
  // account, or the columns missing) — domain detection decides,
  // exactly as before. object = the stored choice.
  const [onboardingState, setOnboardingState] = useState<{
    completed: boolean | null;
    schoolId: string | null;
    role: OnboardingRole | null;
  } | null | undefined>(undefined);
  // Session-only wizard dismissal (Skip, or Done): the wizard never
  // reappears until the next page load, and onDone also refreshes
  // the profile so the gate re-evaluates from the stored row.
  const [onboardingDismissed, setOnboardingDismissed] = useState(false);
  // Wave 16 Job D(d): the "Finish setup" nudge re-opens the wizard
  // for an account that skipped it — the persisted skip (see the
  // gate below) would otherwise hide it again. Set only by that
  // nudge; cleared by onSkip/onDone and by sign-out.
  const [forceShowOnboarding, setForceShowOnboarding] = useState(false);
  // School detection settlement: the wizard must never mount before
  // the detection effect has determined this user's membership
  // (an approved member must never be intercepted by the wizard).
  // False at the start of every detection run, true in the finally.
  const [schoolDetectionSettled, setSchoolDetectionSettled] = useState(false);
  // Wave 33 Job D — whether the membership role has actually been
  // DETERMINED for this user in this detection run (recorded, or
  // definitively absent). schoolDetectionSettled alone is not
  // that signal: it is set in a `finally` that also runs when the
  // detect fetch failed or a fallback returned before the
  // membership lookup — and the version resolver treats
  // "settled" as "every source reported nothing", so a settled-
  // without-role run flashed the shared device mirror's
  // "Student" for a teacher member whose role had not landed
  // yet (Dec 10 re-test (2)). knownVersion below passes
  // `schoolDetectionSettled && membershipDetermined` as its
  // settled signal, so the version stays "Loading…" until the
  // membership source has actually reported, never a guess.
  // Reset at every detection start (and on user change /
  // sign-out, with the rest of the school state); set true at
  // exactly the points where the membership is known — the
  // individual branch (no membership can exist), the no-email
  // branch, the early membership read, the /api/school/detect
  // answer (hasMembership is definitive there), and each
  // fallback's membership read.
  const [membershipDetermined, setMembershipDetermined] = useState(false);
  // Scholar status for the navbar Upgrade button: null until the
  // own-subscription read resolves (the button stays hidden while
  // unknown, so a Scholar never sees it flash), false = Free.
  const [isScholar, setIsScholar] = useState<boolean | null>(null);
  // Wave 14 Job 1: bumped by refreshAuth (which the Account modal
  // calls via onAuthChanged after any plan change — e.g. a Scholar
  // code redemption). The isScholar effect below depends on it, so
  // the navbar Upgrade button disappears as soon as Scholar
  // switches on, without waiting for the next sign-in. A plain
  // counter: the value itself means nothing.
  const [planVersion, setPlanVersion] = useState(0);
  // The onboarding wizard (Worker B, components/OnboardingWizard):
  // loaded lazily by a computed specifier so a missing module is a
  // runtime no-op (caught) rather than a build break while Worker
  // B's file is still landing in this shared worktree. Once the
  // file exists, webpack's `@/components/` context includes it and
  // the wizard mounts for real.
  const [OnboardingWizard, setOnboardingWizard] = useState<ComponentType<{
    email: string | null;
    // Wave 12 Fix 4: the role a signed-out /?role= deep link
    // preselected, so the wizard jumps to that role's code step.
    initialRole?: OnboardingRole;
    // Wave 15 Job 1: the verified active school detection matched
    // for this email — the wizard names it on the ask step.
    verifiedSchoolName?: string | null;
    // Wave 25 Job C: signed-out code-first mode (the wizard opens
    // directly on the code step before any account exists) and the
    // callback that carries a verified code into account creation.
    preAuth?: boolean;
    onCodeVerified?: (verified: VerifiedTrialCode) => void;
    // Wave 26 Job C: the verified code, carried in page state so
    // the post-sign-up wizard pre-fills from the copy the
    // sign-out cleanup never touches.
    verifiedTrialCode?: VerifiedTrialCode;
    // Wave 26 Job C: resume on the individual screen after a
    // detection re-run remounts the wizard.
    resumeStep?: "individual";
    // Wave 25 Job C: the user picked a role by hand in the wizard
    // — the page's trialRole state tracks the pick, so a remount
    // re-applies the picked role, not the stale link role.
    onManualRolePick?: (role: OnboardingRole) => void;
    // Wave 26 Job C: the wizard's step just changed to one that
    // resolves the /?role= handoff — the page clears its
    // in-memory trial state now, not when the wizard finishes.
    onStepChange?: (
      step:
        | "ask"
        | "individual"
        | "roles"
        | "code"
        | "success"
        | "scholar-code"
        | "scholar-success",
    ) => void;
    onDone: () => void;
    onSkip: () => void;
  }> | null>(null);

  // Welcome walkthrough auto-show lives below, after the popup
  // gates are defined (Wave 60: per-account, re-offer current
  // accounts, never stacked). Manual reopen: header "How it
  // works" / command palette "Show welcome" — unlimited.

  // Account / library state
  const [user, setUser] = useState<AppUser | null>(null);
  // Wave 45 Part 5 — family status: a linked child's parent-set
  // permissions hide nav sections (Battle Arena off = no Arena in
  // the menu) and unlock Call Parent. Renders nothing / hides
  // nothing for everyone else, incl. pre-migration.
  const familyStatus = useFamilyStatus(user?.id ?? null);
  // Wave 33 Job D — whether refreshAuth has read the session at
  // least once in this tab (true forever after the first read:
  // after a sign-out it means "known signed-out"). The /?role=
  // restore/open effect below keys on it: the old code awaited a
  // fresh getSession() before handling the ?role= param, so on a
  // cold preview / stale stored session the pre-auth wizard
  // opened only after the visitor had already acted (Dec 10
  // re-test (4): plain home, plain signup form). Set in
  // refreshAuth, right after the session read.
  const [authSettled, setAuthSettled] = useState(false);
  const [profile, setProfile] = useState<Profile | null>(null);
  // Wave 22 Job C — live identity for the automatic feedback cap
  // (see promptFeedbackForGuide below): the generate handler that
  // calls it was created at click time, so the `user` it closes
  // over can predate the sign-in — a guide generated in the first
  // seconds after sign-in prompted under the GUEST key, and the
  // next guide prompted again under the account key (Dec 9
  // re-test: account B got the toast twice in one day). The ref
  // is read at prompt time, never from a closure, and
  // authSettledRef says whether the session read has actually
  // returned — while it has not, the prompt is skipped for this
  // guide (a later guide prompts), never fired under a guessed
  // identity. Both refs are written in refreshAuth, the one place
  // that reads the session.
  const userIdRef = useRef<string | null>(null);
  const authSettledRef = useRef(false);
  // Wave 23 Job D — the user id whose profile + onboarding role
  // have actually finished loading in refreshAuth (see the version
  // comment on refreshAuth below). The header badge and the
  // Account modal gate on `profileUserId === user.id`: the old
  // gate (`onboardingState !== undefined`) also passed for the
  // STALE null the signed-out refreshAuth left behind, so the
  // moment setUser landed for a teacher-role account — before its
  // profile arrived — the badge rendered "Student" from the
  // device mirror (the Dec 9 re-test's "Account Student" flash).
  // Null until this user's own load settles, so nothing renders
  // a version for a user whose role is not known yet. The ref
  // mirrors it for refreshAuth, whose auth-listener closure is
  // stale (mount render) and must never read state.
  const [profileUserId, setProfileUserId] = useState<string | null>(null);
  const profileUserIdRef = useRef<string | null>(null);

  // Wave 75: Tasks is for every signed-in account (Your Path
  // improvement plan). This gate decides only the "From Your
  // Teachers" block inside it: true only for school-linked users
  // (lib/studentPortal.ts). A matched school implies an existing
  // approved membership — the wizard creates it on the
  // verified-code school path (Wave 12: the detection effect never
  // auto-joins) — so matchedSchool feeds both the membership and
  // the legacy domain-match signals.
  const showTeacherTasks = shouldShowTeacherTasksForUser({
    onboardingCompleted: onboardingState?.completed ?? null,
    onboardingSchoolId: onboardingState?.schoolId ?? null,
    hasSchoolMembership: matchedSchool !== null,
    schoolMatched: matchedSchool !== null,
  });
  // Wave 45 Part 5 — nav sections hidden by parent-set child
  // permissions (arena/friends/video/music). Tasks is never hidden
  // (Wave 75).
  const navHiddenSections: Array<"arena" | "friends" | "video-studio" | "video-hub" | "music"> = [
    ...(hiddenSectionsForPermissions(
      familyStatus.role === "child" ? familyStatus.permissions : null
    ) as Array<"arena" | "friends" | "video-studio" | "video-hub" | "music">),
  ];
  // Wave 12 Fix 3: ?section= deep link (the /friends route
  // redirects here as /?section=friends — Friends is an in-page
  // section, not a page of its own). Read once on mount from
  // window.location.search and open that section; an unknown value
  // is ignored and the home opens on its default section. Tasks
  // respects the same gate as the nav — an individual learner
  // landing on ?section=tasks stays on the default section instead
  // of an empty one. The param is deliberately NOT cleared: it is
  // a real deep link, so a reload or a shared link re-opens the
  // same section.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    // Wave 43 Job H — a scanned code in the URL (class QR
    // ?classCode=, role/Scholar QR or OAuth round-trip ?code=)
    // is saved pending in localStorage at once, so it survives
    // sign-in and binds automatically after; the params are
    // stripped so a reload never re-binds. An unknown/invalid
    // code value is ignored, never saved. (Wave 34's pre-filled
    // Join dialog is superseded by the auto-bind: the Account
    // modal applies the code and shows the plain outcome.)
    const landingPending = pendingCodeFromUrl(window.location.search);
    if (landingPending) {
      try {
        if (landingPending.kind === "class") {
          savePendingClassCode(window.localStorage, landingPending.code);
        } else {
          savePendingSignupCode(
            window.localStorage,
            landingPending.kind === "role"
              ? {
                  code: landingPending.code,
                  kind: "role",
                  role: landingPending.role,
                }
              : { code: landingPending.code, kind: landingPending.kind },
          );
        }
      } catch {
        // Storage unavailable — the modal still opens below and
        // the code box is the manual path.
      }
      landingPendingCodeRef.current = true;
      window.history.replaceState(
        null,
        "",
        stripPendingCodeParams(window.location.href),
      );
    }
    // Wave 43.1 — Browse search/filter params (with or without the
    // explicit section=browse marker) open Browse on cold load /
    // Back-from-guide reload, with Browse itself restoring the
    // criteria from the same URL. Plain / stays Study Hub.
    const linked =
      sectionFromQueryParam(params.get("section")) ??
      // Wave 43.5: reload inside a live Arena room (?arena= link or
      // persisted active room) re-opens Battle Arena, which rejoins
      // the room — never Study Hub with the game silently gone.
      (arenaRoomToRestore({
        urlArenaParam: params.get("arena"),
        stored: loadActiveArenaRoom(window.localStorage, Date.now()),
      })
        ? "arena"
        : null) ??
      (hasBrowseUrlParams(window.location.search) ? "browse" : null);
    if (!linked) return;
    // Wave 75: ?section=tasks opens for everyone — personal Path
    // tasks for all signed-in accounts, teacher block school-only.
    setSection(linked);
    // Wave 68: /features deep-links carry ?section=…&anchor=… so a
    // directory tap lands on the exact tool, not just the section.
    // Wave 91: /features + footer deep links carry ?tool= (homework
    // sub-tool) and ?action=open-calculator so a directory tap lands
    // on the exact tool, not the section top.
    const toolParam = params.get("tool");
    const validTools = ["research","mnemonics","citation","scratchpad","roast-essay","thesis","word-problem","bug-hunter","roleplay","lab-graph","source-decode","unit-conversion","calculator","video-studio"];
    if (toolParam && validTools.includes(toolParam)) {
      // Wave 116: defer past the signed-out session reset, which
      // clears homeworkToolRequest on load and used to swallow
      // ?tool= deep links entirely (panel never opened).
      window.setTimeout(
        () => setHomeworkToolRequest({ tool: toolParam as HomeworkToolId, nonce: Date.now() }),
        800
      );
    }
    if (params.get("action") === "open-calculator") {
      window.setTimeout(() => window.dispatchEvent(new Event("calculator-open")), 600);
    }
    const anchorParam = params.get("anchor");
    if (anchorParam && linked && isHubScreen(linked, anchorParam)) {
      setHubScreen(anchorParam);
      const host = hostSectionForAnchor(anchorParam);
      if (host && host !== linked) setSection(host as SectionId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Wave 34 Job E — the deferred half of the scanned-code deep
  // link: open Tasks so the Join Class dialog (pre-filled with the scanned
  // code) is what the student sees. Runs once per scanned code —
  // the flag below stops it yanking the student back to Tasks
  // after they navigate away, and JoinClassButton clears the code
  // once it has consumed it.
  const classCodeRedirectDone = useRef(false);
  useEffect(() => {
    if (!pendingClassCode || classCodeRedirectDone.current) return;
    classCodeRedirectDone.current = true;
    if (section !== "tasks") setSection("tasks");
  }, [pendingClassCode, section]);
  // Navbar Upgrade button: signed-in Free individual learners only
  // (isScholar === false; null while the subscription read is still
  // resolving). School users and Scholars never see it.
  const showUpgradeButton =
    user !== null &&
    isScholar === false &&
    isIndividualLearner({
      onboardingCompleted: onboardingState?.completed ?? null,
      onboardingSchoolId: onboardingState?.schoolId ?? null,
      hasSchoolMembership: matchedSchool !== null,
      schoolMatched: matchedSchool !== null,
    });
  // Wave 37 Job B — the immediate-landing machinery that used to
  // live here (a sessionStorage flag armed at sign-in, peeked by
  // the wizard gate, and a land-or-drop push when detection
  // decided a portal route) is REMOVED ENTIRELY. Wave 36 kept an
  // immediate landing for sign-ins completing with no modal open,
  // and the re-test still saw Teacher B's FIRST sign-in redirect
  // to /school-admin on closing the auto-opened modal (later
  // sign-ins stayed home): any armed-flag + late-detection race
  // can fire after a close. Now nothing arms, nothing is stored,
  // and detection never navigates — an approved teacher/admin
  // reaches the portal only by clicking its explicit link, and
  // closing any modal never navigates, first sign-in or later.
  // Wave 29 Job A — the user id the Account modal just created in
  // this tab (AuthModal's onSignUpSuccess). It separates a fresh
  // sign-up — whose wizard is the next step once the user closes
  // the modal (Wave 36 Job B: the modal itself never auto-closes)
  // — from a returning user signing in to look at their account.
  // Declared here, above the wizard gate, because the gate reads
  // it (Wave 32 Job F bypass below).
  //
  // Wave 32 Job F — LIFECYCLE: the id is cleared when the wizard
  // RESOLVES (onDone / onSkip in the wizard render below) or on
  // sign-out (the SIGNED_OUT branch) — NOT when the modal closes.
  // The Wave 31 close fires the moment the session user lands,
  // which is BEFORE the profile read lands, and the wizard gate's
  // just-created bypass below needs the id until that profile read
  // lands; clearing it early would strand the wizard behind the
  // detection gate again on every sign-up. A user who skipped or
  // finished setup clears it. (Wave 36 Job B removed the modal
  // close rules that also read this id: nothing auto-closes the
  // modal for a fresh account any more.)
  const [signedUpUserId, setSignedUpUserId] = useState<string | null>(null);
  // Wave 32 Job F — whether the signed-in account is the one this
  // tab's modal session just created (lib/onboarding.ts
  // isJustCreatedAccount). The wizard gate below bypasses the
  // detection-settled and admin-flag waits for exactly this case.
  //
  // Wave 33 Job D — the second disjunct covers the email-
  // confirmation reload: sign-up returned no session, so
  // onSignUpSuccess never fired and signedUpUserId is null in
  // the fresh page load — but the profile row's created_at
  // survives the reload, and a profile created minutes ago with
  // onboarding still incomplete is a just-created account by
  // construction (no membership row can exist yet for it, and no
  // admin redirect can fire before the wizard completes). The
  // Dec 10 re-test's signup69 (~40s), signup71 (~10s+) and
  // signup72 (~2min) wizard delays are exactly this path: the
  // gate waited for the /api/school/detect cold-start because
  // the bypass only recognised the in-memory id.
  const justCreatedAccount =
    isJustCreatedAccount(signedUpUserId, user?.id ?? null) ||
    isRecentlyCreatedProfile(profile?.created_at, Date.now());
  // The wizard mounts only when every condition holds: signed in
  // with a loaded profile, onboarding not completed, school
  // detection settled for this user, and not dismissed this
  // session. Wave 12 Fix 7: an
  // approved school membership also hides it — a member is already
  // set up, even when onboarding_completed was never written
  // (legacy / pre-wizard accounts were nagged on every home visit).
  // Students count via matchedSchool; teachers/admins via the
  // approved-membership flag the detection effect records.
  //
  // Wave 16 Job D(d): a persisted "Skip for now" also hides it —
  // the old dismissal was useState only, so the wizard reappeared
  // on every fresh tab for accounts that skipped it. The skip is
  // per-account (studysmart:onboarding-skipped:<userId>), never
  // completion, and the "Finish setup" nudge re-opens the wizard
  // through forceShowOnboarding.
  //
  // Wave 32 Job F — the just-created bypass: a JUST-CREATED
  // account does not wait for school detection to settle before
  // the wizard mounts. The Dec 10 re-test's signup59–67 never saw
  // the wizard after creation — only on a later reload: the gate
  // waited for the /api/school/detect round trip, which
  // cold-starts for up to ~60s on the preview deployment, and the
  // tester reloaded before it landed (the reload only looked like
  // the fix — the fetch was warm by then). The wait buys nothing
  // for a brand-new account: no membership row can exist yet for
  // it (memberships are created only by the wizard's own
  // /complete or an explicit join, both after the wizard runs),
  // so the Wave 12 Fix 7 suppression cannot apply; and detection
  // never navigates anyway (Wave 37 Job B). The wizard therefore
  // mounts as soon
  // as the profile loads — one Supabase read after the modal
  // closes — on every role path, with no reload.
  const showOnboardingWizard =
    user !== null &&
    profile !== null &&
    shouldShowOnboarding(
      {
        onboarding_completed: onboardingState?.completed ?? null,
      },
      {
        hasSchoolMembership:
          matchedSchool !== null || hasApprovedMembership,
      },
    ) &&
    (schoolDetectionSettled || justCreatedAccount) &&
    (!onboardingDismissed || forceShowOnboarding) &&
    (!wasOnboardingSkippedLocally(onboardingLocalStorage(), user?.id) ||
      forceShowOnboarding);
  // Wave 15 Job 1 — the unregistered-school banner (AuthModal,
  // Plan & billing): the signed-in user's email is school-style
  // but detection settled with no active School Plan behind it —
  // no matched school, no approved membership, and no verified
  // school waiting in the wizard. An individual learner with a
  // .edu address gets it; a member of an active school never does.
  const showUnregisteredSchoolBanner =
    user !== null &&
    schoolDetectionSettled &&
    isSchoolStyleDomain(emailDomain(user.email)) &&
    matchedSchool === null &&
    !hasApprovedMembership &&
    wizardSchoolHint === null;
  const [authOpen, setAuthOpen] = useState(false);
  // Wave 36 Job B — there is deliberately NO modal-origin state
  // any more. Wave 35 tracked how the modal was opened so only
  // the sign-in-flow session could auto-close / fire a held
  // redirect on close, and the Dec 11 re-test failed exactly
  // that session (fresh signup78/79 self-closed; closing the
  // auto-opened post-sign-in modal redirected A/B). Now every
  // session behaves the same: nothing auto-closes the modal,
  // closing it never navigates, and the wizard / welcome popup
  // wait behind it until the user closes it.
  // Wave 36 Job B — the wizard MOUNTS only once the Account
  // modal is closed by the user (shouldMountOnboardingWizard,
  // lib/accountModalUx.ts). showOnboardingWizard above stays
  // the setup-owed gate; this is the render gate, so a fresh
  // sign-up sees their account modal stay open, and the wizard
  // appears the moment they close it — never instead of it.
  const onboardingWizardVisible = shouldMountOnboardingWizard({
    wizardGateOpen: showOnboardingWizard,
    authModalOpen: authOpen,
  });
  // Wave 30 Job B — Free-plan welcome popup: signed-in Free
  // individual learners whose onboarding is resolved (finished, or
  // skipped with "Skip for now"), who have not seen it yet, and
  // while neither the wizard nor the generic welcome modal is open
  // — so it appears AFTER onboarding, never on top of the wizard
  // (Wave 29 modal-over-wizard rule), and never for a school-code
  // signup (an onboarding school id or a membership hides it) or
  // a Scholar. The gate itself lives in lib/freeWelcomePopup.ts.
  // Wave 36 Job B — the welcome popup also waits behind the
  // Account modal: it must never stack over a modal the user
  // has not closed, and it appears once they close it.
  const showFreeWelcomePopup =
    !authOpen &&
    shouldShowFreeWelcomePopup({
      userId: user?.id ?? null,
      onboardingResolved:
        onboardingState?.completed === true ||
        wasOnboardingSkippedLocally(onboardingLocalStorage(), user?.id),
      onboardingSchoolId: onboardingState?.schoolId ?? null,
      hasSchoolMembership: matchedSchool !== null || hasApprovedMembership,
      schoolMatched: matchedSchool !== null,
      isScholar,
      wizardOpen: showOnboardingWizard,
      welcomeOpen,
      seen: freeWelcomeSeenForGate(onboardingLocalStorage(), user?.id),
      dismissedThisSession: freeWelcomeDismissed,
    });
  // Wave 72 — popup pacing: register account age for the
  // coordinator's 5-minute signup grace (profile created_at; a
  // just-created account counts from first sight this session).
  const signupGraceStartRef = useRef<number | null>(null);
  useEffect(() => {
    if (!user?.id) {
      setPopupAccountContext(null, null);
      return;
    }
    // Wave 96: auth user.created_at is available immediately;
    // waiting for the profile row left a window with NO grace.
    const createdRaw =
      profile?.created_at ??
      (user as { created_at?: string } | null)?.created_at ??
      null;
    const parsed = createdRaw ? Date.parse(createdRaw) : NaN;
    let createdMs: number | null = Number.isFinite(parsed) ? parsed : null;
    if (createdMs === null && justCreatedAccount) {
      if (signupGraceStartRef.current === null) {
        signupGraceStartRef.current = Date.now();
      }
      createdMs = signupGraceStartRef.current;
    }
    setPopupAccountContext(user.id, createdMs);
  }, [user, profile?.created_at, justCreatedAccount]);

  // Wave 72 — FreeWelcome is render-derived, so gate its opening
  // on a coordinator claim: eligible != open until a slot grants
  // (5-min spacing, signup grace). Denied retries; eligibility
  // ending (dismissed/joined) resets the grant.
  const [freeWelcomeGranted, setFreeWelcomeGranted] = useState(false);
  useEffect(() => {
    if (!showFreeWelcomePopup) {
      setFreeWelcomeGranted(false);
      return;
    }
    if (freeWelcomeGranted) return;
    let cancelled = false;
    let timer: number | undefined;
    const attempt = () => {
      if (cancelled) return;
      registerPopupIntent("free-welcome");
      const claim = claimAutoPopup("free-welcome", {
        suppressed:
          activeStudyMode !== null ||
          document.querySelector('[role="dialog"]') !== null,
      });
      if (claim.granted) {
        setFreeWelcomeGranted(true);
        return;
      }
      timer = window.setTimeout(
        attempt,
        Math.min(Math.max(claim.retryAfterMs, 5_000), 60_000),
      );
    };
    attempt();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showFreeWelcomePopup, freeWelcomeGranted]);
  const freeWelcomeOpen = showFreeWelcomePopup && freeWelcomeGranted;

  // Wave 60 — welcome walkthrough auto-show: per-account state,
  // Wave 69: the WelcomeModal auto-show is retired — the guided
  // spotlight tour (components/GuidedTour.tsx, layout-mounted)
  // is the ONE first-run walkthrough. welcomeOpen stays as a
  // permanently-false gate input for the popup blockers below.

  // Wave 12 Fix 4: the role a signed-out /?role=<role> deep link
  // preselected (validated by roleFromQueryParam — only the four
  // real roles ever land here). Shown in the make-an-account modal
  // and handed to the wizard as initialRole, so the wizard jumps
  // to that role's code step after sign-up. Cleared when the wizard
  // is done or skipped — a reload never re-opens the modal, because
  // the ?role= param is stripped from the URL when the modal opens.
  const [trialRole, setTrialRole] = useState<OnboardingRole | null>(null);
  // Wave 25 Job C — the signed-out /?role= code-first wizard: true
  // while the pre-auth wizard is open directly on the code step
  // (no account yet). Cleared when a code verifies (the AuthModal
  // signup opens instead) or the wizard is skipped.
  const [preAuthWizardOpen, setPreAuthWizardOpen] = useState(false);
  // Wave 33 Job D — whether the pre-auth wizard has RESOLVED
  // this visit (a code verified, or the wizard skipped): once
  // resolved it must never re-open on its own — the restore/open
  // effect below would otherwise re-open it over the signup
  // modal the verify step just opened (same trialRole, still
  // signed out). A ref, not state: it is a one-way latch, never
  // render input.
  const preAuthWizardResolvedRef = useRef(false);
  // Wave 33 Job D — whether the ?role= param was present on THIS
  // load (fresh deep link, not a restored copy): only a fresh
  // param — or a restored verified code, i.e. a code-first flow
  // already in progress — auto-opens the pre-auth wizard for a
  // signed-out visitor. A merely restored trial role (an
  // abandoned link click, param stripped long ago) only stashes
  // the role for the wizard / signup modal; it must not pop the
  // wizard open on a plain home visit.
  const roleParamFreshRef = useRef(false);
  // The code a pre-auth /?role= visitor already verified, for the
  // AuthModal's signup notice ("your code is already checked").
  // The durable copy lives in localStorage (the verified-code
  // handoff, lib/onboarding.ts); this is only the notice text.
  const [verifiedTrialCode, setVerifiedTrialCode] =
    useState<VerifiedTrialCode | null>(null);
  // Wave 26 Job C — the wizard step to resume after a detection
  // re-run remounts it: the individual screen, whose choice is
  // already saved, must come back instead of "ask" with the stale
  // link role re-applied. Set by the wizard's onStepChange;
  // cleared on done / skip / sign-out.
  const [wizardResumeStep, setWizardResumeStep] = useState<
    "individual" | null
  >(null);
  const [authInitialMode, setAuthInitialMode] =
    useState<"signin" | "signup">("signin");
  // Open the account modal on a specific tab — "Sign in" for existing
  // users, "Make an account" for new ones. The mode resets on every
  // open, so a previous choice never leaks into the next one.
  // Wave 37 Job B — opening/closing Account touches no routing
  // state: there is no landing flag to spend, and closing the
  // modal never navigates (see the note above signedUpUserId).
  function openSignIn() {
    setAuthInitialMode("signin");
    setAuthOpen(true);
  }
  function openSignUp() {
    setAuthInitialMode("signup");
    setAuthOpen(true);
  }
  // Wave 43 Job H — landing with a scanned code: once auth has
  // settled, open the Account modal exactly once. Signed out it
  // is the sign-in form with the code saved pending (shown in
  // the code box); signed in, the modal's pending-code effect
  // binds it and shows the outcome. Closing the modal never
  // navigates, and the code stays pending if they sign in later.
  useEffect(() => {
    if (!landingPendingCodeRef.current || !authSettled) return;
    landingPendingCodeRef.current = false;
    if (!user) setAuthInitialMode("signin");
    setAuthOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authSettled, user?.id]);
  // Wave 36 Job B — NOTHING here closes the Account modal. The
  // effects that used to live at this spot are removed, all of
  // them: the wizard-mount effect that hid the modal when setup
  // mounted, the just-created-account auto-close (level-triggered
  // on signedUpUserId in Waves 29/31, scoped to the sign-in-flow
  // session in Wave 35 — still self-closing fresh signup78/79 in
  // the Dec 11 re-test), and the held-redirect effect that fired
  // a stored admin route on modal close (redirecting A/B when
  // they closed the auto-opened post-sign-in modal). The modal
  // now stays open until the user closes it (its onClose below is
  // the only setAuthOpen(false) in this file); the wizard and the
  // Free welcome popup wait behind it and appear after that
  // close, and no close ever navigates.
  // Sign out from the You menu (Wave 19 Job C): the SIGNED_OUT
  // listener above clears the previous account's client state and
  // the guest buckets, then refreshAuth sets the user to null.
  // The Account modal's own sign-out button does the same sign-out
  // and additionally closes the modal.
  async function handleSignOut() {
    const sb = getSupabase();
    if (!sb) return;
    await sb.auth.signOut();
  }
  // Site version (Wave 19 Job C): one shared read path with the
  // Account modal — the stored choice wins, otherwise the
  // account's school role (a teacher-role account reads Teacher
  // even though nothing ever wrote site_version for it), otherwise
  // the device mirror, otherwise student. The header badge below
  // shows this version for every signed-in account (Wave 21 Job C
  // — Student accounts used to show no badge at all).
  //
  // Wave 27 Job C — the role fed in here is the account's role
  // from EVERY per-account source, in precedence order: the
  // onboarding columns first, then the approved membership role
  // (the detect result — an approved School Admin's membership
  // says "school_admin" while the onboarding columns are null).
  // The badge and the modal must NEVER render a role label until
  // the version is KNOWN for this user (knownVersion below): the
  // old gate (profileUserId === user.id) passed while the role
  // sources were still null, so the pill resolved from the shared
  // device mirror and flashed "Student" right after sign-in — the
  // Dec 9 re-test saw it twice, right after sign-in and on the
  // Arena page. While unknown the pill shows a neutral
  // "Loading…" instead (and the modal its "Loading your version…"
  // line). knownVersion is null exactly while a source is still
  // in flight; once every source has reported, a role-less account
  // is a genuine individual learner and the mirror / student
  // default is the true version, not a guess.
  // Wave 31 Job F — one refinement to that last sentence: "every
  // source reported, no role" is ALSO the state of a just-created
  // teacher-to-be whose setup is still open (detection settled on
  // "waiting-for-choice"), and for that account the mirror's
  // "Student" is a guess — the Dec 10 re-test's flash. So
  // knownVersion below goes through resolveDisplaySiteVersion
  // with onboardingSetupOpen: an open setup with no per-account
  // source stays null (loading) until its own role lands.
  // Wave 31 Job F — whether this account's onboarding setup is
  // still OPEN (incomplete, not skipped/dismissed, no approved
  // membership standing in for it): the same gate as
  // showOnboardingWizard above, minus the detection-settled
  // conjunct (that is timing, not setup state). The Account modal and the header badge use it to
  // decide whether the shared device mirror may speak for this
  // account: while setup is open and no per-account version source
  // has reported, the version is unknown (loading), never the
  // mirror's "Student" — the Dec 10 re-test's flash for a fresh
  // teacher-to-be. A decided setup (complete, or skipped — an
  // individual learner either way) lets the mirror apply, so a
  // skipped individual learner still reads Student instead of
  // loading forever.
  const onboardingSetupOpen =
    user !== null &&
    profile !== null &&
    shouldShowOnboarding(
      {
        onboarding_completed: onboardingState?.completed ?? null,
      },
      {
        hasSchoolMembership:
          matchedSchool !== null || hasApprovedMembership,
      },
    ) &&
    (!onboardingDismissed || forceShowOnboarding) &&
    (!wasOnboardingSkippedLocally(onboardingLocalStorage(), user?.id) ||
      forceShowOnboarding);
  // Wave 35 Job B — pending teacher: the onboarding role says
  // "teacher" before approval, so (a) the version stays loading
  // until the membership check determines pending vs approved
  // (shouldHoldVersionForMembershipCheck — no Teacher flash), and
  // (b) once pending is known the displayed version is the
  // standard one with a "Pending" badge, never Teacher, until a
  // School Admin approves the request.
  const pendingTeacher = isPendingTeacherMembership({
    membershipRole: pendingMembership?.role ?? null,
    membershipStatus: pendingMembership ? "pending" : null,
  });
  const versionHeldForMembership = shouldHoldVersionForMembershipCheck({
    onboardingRole:
      onboardingState?.role ?? profile?.onboarding_school_role ?? null,
    approvedMembershipRole: membershipRole,
    membershipDetermined,
  });
  const knownVersion =
    user !== null && profileUserId === user.id && !versionHeldForMembership
      ? (pendingTeacherDisplayVersion({
          membershipRole: pendingMembership?.role ?? null,
          membershipStatus: pendingMembership ? "pending" : null,
        }) ??
        resolveDisplaySiteVersion(
          profile,
          onboardingState?.role ?? profile?.onboarding_school_role ?? null,
          membershipRole,
          // Wave 33 Job D — settled = detection settled AND
          // membership determined (see membershipDetermined):
          // detection's finally also fires on a failed fetch, and
          // "settled" then flashed the mirror's "Student".
          schoolDetectionSettled && membershipDetermined,
          onboardingSetupOpen,
        ))
      : null;
  const versionReady = knownVersion !== null;
  // Wave 38 Job C — Teacher nav group is staff-only: students,
  // guests and still-loading accounts see no Teacher links.
  const canSeeTeacherPortal = canSeeTeacherPortalLinks({
    membershipRole,
    onboardingRole:
      onboardingState?.role ?? profile?.onboarding_school_role ?? null,
    storedSiteVersion: profile?.site_version ?? null,
    versionSettled: versionReady && user !== null,
    pendingTeacher,
  });
  const effectiveSiteVersion = pendingTeacher
    ? "student"
    : resolveEffectiveSiteVersion(
        profile,
        onboardingState?.role ?? profile?.onboarding_school_role ?? null,
        membershipRole,
      );
  // Account modal deep-link (Wave 5, nav "You" items): which
  // signed-in account block the modal lands on. Cleared when the
  // modal closes, so reopening without a nav item opens at the top.
  const [authAccountSection, setAuthAccountSection] =
    useState<AccountSection | null>(null);
  function openAccountTo(s: AccountSection) {
    setAuthAccountSection(s);
    setAuthOpen(true);
  }
  const [friends, setFriends] = useState<FriendEntry[]>([]);
  const [savedGame, setSavedGame] = useState<{
    game: GameData;
    topic: string;
    key: number;
  } | null>(null);
  const [saveNote, setSaveNote] = useState<string | null>(null);
  /** Wave 23 Job A — how THIS guide arrived: the /api/generate
   *  `done` event's cache outcome ("exact" / "topic" when it was
   *  served from the cache, null when built fresh). Drives the
   *  "Loaded from your saved guide" chip under the guide title,
   *  so the cached state is determinable from the UI alone — no
   *  DevTools, no logs. Reset on every new run and when a saved
   *  guide is opened from the library (that guide wasn't served
   *  from the generation cache in this session). The save note
   *  above is untouched: a fresh account's first generation —
   *  cached or not — still says "Saved to Your Study Guides."
   *  when the save lands. */
  const [guideFromCache, setGuideFromCache] = useState<
    "exact" | "topic" | null
  >(null);

  // Streaks + coins + daily goal, from real activity only (0 for a new user).
  const activity = useActivity(user?.id ?? null);

  // Study Mascot egg (Wave 34 Job A) — the account's ONE egg, created
  // exactly once the first time this account loads (a brand-new account
  // loads with no stored egg, so creation here IS account creation for
  // the egg). Legacy shop shields / accessories are adopted at creation
  // only, never on later loads — see lib/petEggStore.ts.
  const [petEgg, setPetEgg] = useState<PetEggState | null>(null);
  // Hatch-moment pet chooser (Dec 23): "choose later" hides it for
  // this session only — it returns next visit until a pet is chosen,
  // and the Mascot widget keeps a Choose button meanwhile.
  const [petChoiceDismissed, setPetChoiceDismissed] = useState(false);
  const [adoptRequested, setAdoptRequested] = useState(false);

  const handlePetEggChange = useCallback(
    (next: PetEggState) => {
      const userId = user?.id ?? null;
      setPetEgg(next);
      savePetEgg(userId, next);
      void syncPetEggToSupabase(userId, next);
    },
    [user?.id]
  );

  // The chosen pet becomes the user's logo everywhere: egg state +
  // profiles.avatar_choice (read by the shared Avatar in header,
  // profile, Arena, Friends, chats). Permanent — choosePetSpecies
  // refuses a second choice.
  const handleChoosePet = useCallback(
    (speciesId: string, petName: string) => {
      if (!petEgg) return;
      let next = petEgg.petSpeciesId
        ? isPetMaxed(protectedStreak.streak, petEgg.habitatTier)
          ? adoptAnotherPet(petEgg, speciesId)
          : null
        : choosePetSpecies(petEgg, speciesId);
      if (!next) return;
      if (petName.trim()) next = namePet(next, petName) ?? next;
      handlePetEggChange(next);
      void syncPetChoiceToSupabase(user?.id ?? null, speciesId);
      setPetChoiceDismissed(false);
      setAdoptRequested(false);
      setCelebration("Your pet is now your logo everywhere — header, Arena, Friends!");
    },
    [petEgg, handlePetEggChange, user?.id]
  );

  useEffect(() => {
    const userId = user?.id ?? null;
    // Wave 35 Job D: a guest gets NO egg (the signed-out home must
    // not show a pet), and legacy adoption reads only THIS
    // account's shop ledger — the old device-wide shop leaked the
    // last account's shields/accessories into every new egg.
    if (!userId) {
      setPetEgg(null);
      return;
    }
    const ownShop = loadShop(userId);
    const egg = ensurePetEggForUser(userId, todayKey(), {
      shieldsOwned: ownShop.shieldsOwned,
      accessoryIds: ownShop.ownedIds,
    });
    setPetEgg(egg);
    if (egg) void syncPetEggToSupabase(userId, egg);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  // Wave 89 unity: a pre-pet avatar pick IS the pet species.
  // Adopt it onto the egg so habitat/store/logo never disagree.
  useEffect(() => {
    if (!petEgg) return;
    if (!petEgg.petSpeciesId && profile?.avatar_choice) {
      const next = reconcilePetSpecies(petEgg, profile.avatar_choice);
      if (next !== petEgg) handlePetEggChange(next);
      return;
    }
    // Egg species is canonical (picker = latest explicit choice):
    // a stale/divergent profile value is overwritten, never shown.
    if (
      petEgg.petSpeciesId &&
      profile &&
      profile.avatar_choice !== petEgg.petSpeciesId
    ) {
      setProfile({ ...profile, avatar_choice: petEgg.petSpeciesId });
      void syncPetChoiceToSupabase(user?.id ?? null, petEgg.petSpeciesId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [petEgg?.eggId, petEgg?.petSpeciesId, profile?.avatar_choice]);

  // Shield-aware streak (Wave 34): the freeze is applied by the walk
  // itself — a gap day spends a shield instead of breaking the streak.
  // The old code never did this: the Wake Up button only decremented
  // a counter while computeStreak still reset on the gap day.
  const protectedStreak = useMemo(() => {
    if (!petEgg || isPetEggDead(petEgg)) {
      return {
        streak: activity.streak,
        shieldsOwned: petEgg?.shieldsOwned ?? 0,
        shieldedDates: petEgg?.shieldedDates ?? [],
      };
    }
    const days: Record<string, boolean> = {};
    for (const [key, day] of Object.entries(activity.state.days)) {
      days[key] = isStudyDay(day);
    }
    return computeProtectedStreak({
      days,
      shieldsOwned: petEgg.shieldsOwned,
      shieldedDates: petEgg.shieldedDates,
      today: todayKey(),
    });
  }, [activity.state.days, activity.streak, petEgg]);

  // Persist shields the protected-streak walk spent (shielded dates
  // only ever grow, so the length + count guard below is a complete
  // "nothing changed" check — no setState loop).
  useEffect(() => {
    if (!petEgg || isPetEggDead(petEgg)) return;
    if (
      protectedStreak.shieldsOwned === petEgg.shieldsOwned &&
      protectedStreak.shieldedDates.length === petEgg.shieldedDates.length
    ) {
      return;
    }
    const next: PetEggState = {
      ...petEgg,
      shieldsOwned: protectedStreak.shieldsOwned,
      shieldedDates: protectedStreak.shieldedDates,
    };
    setPetEgg(next);
    const userId = user?.id ?? null;
    savePetEgg(userId, next);
    void syncPetEggToSupabase(userId, next);
  }, [protectedStreak, petEgg, user?.id]);

  // Daily egg lifecycle (Wave 34): record today's activity on the egg,
  // then run the hatch/death check with the shield-aware streak. On a
  // fresh pet death, fire the pet-death email trigger exactly once
  // (the route's (recipient_id, died_at) upsert is the second layer).
  useEffect(() => {
    if (!activity.ready || !petEgg) return;
    const today = todayKey();
    let next = petEgg;
    if (isStudyDay(activity.state.days[today])) {
      const recorded = recordEggActivity(next, today);
      if (recorded) next = recorded;
    }
    const wasDead = isPetEggDead(next);
    const checked = applyPetEggDailyCheck(next, {
      streak: protectedStreak.streak,
      today,
    });
    if (checked !== next) {
      next = checked;
      const userId = user?.id ?? null;
      setPetEgg(next);
      savePetEgg(userId, next);
      void syncPetEggToSupabase(userId, next);
    }
    if (!wasDead && isPetEggDead(next) && next.hatched && next.petDiedAt) {
      void notifyPetDeath({
        petName: petDisplayName(next),
        eggName: eggDisplayName(next),
        diedAt: next.petDiedAt,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    activity.ready,
    activity.state.days,
    petEgg,
    protectedStreak.streak,
    user?.id,
  ]);

  /* Teacher metrics sync (Dec 5, job 3): a student's own device
     syncs Music /100 + Pomodoro minutes to Supabase so the teacher
     tracker can read them. Best-effort, once per sign-in, never
     blocks the page. */
  useEffect(() => {
    if (!user?.id) return;
    const userId = user.id;
    let cancelled = false;
    void (async () => {
      const sb = getSupabase();
      if (!sb) return;
      const { data } = await sb.auth.getSession();
      if (cancelled) return;
      await syncMyMetricsToSupabase(userId, data.session?.access_token ?? null);
    })();
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  // Achievements — evaluated from real activity only (see
  // lib/achievements.ts). Study hours come from measured focus-timer
  // sessions; nothing here is granted for opening the app.
  const achievementStats = useMemo(
    () =>
      computeAchievementStats(
        activity.state.days,
        activity.streak,
        activity.xp
      ),
    [activity.state.days, activity.streak, activity.xp]
  );
  // Certificate name: the profiles row loads async, so `profile` can
  // still be null when a certificate is opened for an account that
  // DOES have a display name — fall back through the auth metadata
  // (set at sign-up, available with the session) and the email prefix
  // before the generic label.
  const certificateName =
    profile?.display_name?.trim() ||
    (user?.user_metadata?.display_name as string | undefined)?.trim() ||
    (user?.user_metadata?.username as string | undefined)?.trim() ||
    profile?.username?.trim() ||
    user?.email?.split("@")[0] ||
    "StudySMART Learner";
  // Age & grade tier (Batch 4, B8): the student's own profile tier
  // wins; a School Plan student without one gets the tier auto-detected
  // from the school's grade range; everyone else defaults to Middle.
  // Threaded into generation, the tutor, Homework Help, GuideExtras
  // and Video Studio below.
  const effectiveAgeTier: AgeTierId =
    profile?.age_tier ??
    (matchedSchool
      ? tierForGradeRange(
          matchedSchool.gradeRangeMin ?? null,
          matchedSchool.gradeRangeMax ?? null
        )
      : "middle");
  // Age-tier nav labels (lib/ageLabels.ts) — the mobile menu's
  // Homework Help heading is tier-adapted, like the desktop bar.
  const labels = ageLabelsFor(effectiveAgeTier);
  const achievements = useAchievements(user?.id ?? null, achievementStats);
  const [darkMode, setDarkMode] = useState(false);
  const [celebration, setCelebration] = useState<string | null>(null);
  const [dueCount, setDueCount] = useState(0);
  // Wave 94: real unread-message count for the bell. Before this
  // the bell badge showed review-due cards and new messages had
  // no badge anywhere.
  const [unreadChats, setUnreadChats] = useState(0);
  // Wave 118: badge = unread in the real notification inbox only.
  const [inboxUnread, setInboxUnread] = useState(0);
  useEffect(() => {
    const read = () => setInboxUnread(unreadInboxCount(loadInbox()));
    read();
    window.addEventListener(INBOX_CHANGED_EVENT, read);
    return () => window.removeEventListener(INBOX_CHANGED_EVENT, read);
  }, []);
  useEffect(() => {
    syncStandingNotification("unread-chats", "friend-message",
      unreadChats === 1 ? "1 unread message" : `${unreadChats} unread messages`,
      "A friend sent you a message.", "/#friends/messages", unreadChats > 0);
  }, [unreadChats]);
  // Wave 118: one spendable coin balance for header/pet/shop.
  const coinBalance = useCoinBalance(user?.id ?? null, activity.xp);
  const [focusClockOpen, setFocusClockOpen] = useState(false);
  useEffect(() => {
    const open = () => setFocusClockOpen(true);
    window.addEventListener("focus-clock-open", open);
    return () => window.removeEventListener("focus-clock-open", open);
  }, []);
  const prevUnreadRef = useRef<number | null>(null);
  useEffect(() => {
    if (prevUnreadRef.current !== null && unreadChats > prevUnreadRef.current) {
      notify("friend-message", "New message", "A friend sent you a message.", "/#friends/messages");
    }
    prevUnreadRef.current = unreadChats;
  }, [unreadChats]);
  useEffect(() => {
    if (!user?.id) { setUnreadChats(0); return; }
    let cancelled = false;
    const load = async () => {
      const [groups, reads] = await Promise.all([listMyGroups(user.id), loadReads(user.id)]);
      if (!cancelled) setUnreadChats(totalUnreadGroups(groups, reads, user.id));
    };
    void load();
    const t = setInterval(() => void load(), 20000);
    return () => { cancelled = true; clearInterval(t); };
  }, [user?.id, section]);
  const [tutorPrefill, setTutorPrefill] = useState<{
    message: string;
    key: number;
  } | null>(null);

  // Dark mode follows the saved preference (lib/theme.ts).
  useEffect(() => {
    setDarkMode(getTheme() === "dark");
  }, []);

  function toggleDark() {
    setDarkMode(toggleTheme() === "dark");
  }

  // Site style follows the saved preference (lib/style.ts). When signed
  // in, the profile's saved style wins so the look follows the user.
  const [style, setStyle] = useState<StyleId>("indigo");
  useEffect(() => {
    // Kids colors (Dec 23): elementary learners who never picked a
    // style start in Kids Rainbow; an explicit choice always wins.
    let saved: string | null = null;
    try { saved = window.localStorage.getItem("studysmart-style"); } catch {}
    if (!saved && (effectiveAgeTier === "early-elementary" || effectiveAgeTier === "upper-elementary")) {
      applyStyle("kids", user?.id ?? null);
      setStyle("kids");
    } else {
      setStyle(getStyle());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveAgeTier]);
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    loadStyleFromProfile(user.id).then((saved) => {
      if (!cancelled && saved && saved !== getStyle()) {
        applyStyle(saved, user.id);
        setStyle(saved);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [user]);

  // Celebrate a streak milestone (3/7/14/30 days) once, when crossed.
  useEffect(() => {
    if (activity.milestone !== null) {
      setCelebration(`🔥 ${activity.milestone}-day streak!`);
      fireInviteMilestone("streak", `streak:${activity.milestone}`);
    }
  }, [activity.milestone]);

  // Deep link from a standalone guide's "Turn into Battle Arena" button:
  // /?arena=1 opens the Arena, which consumes the pending export and
  // auto-generates the game templates from that guide.
  // Stripe checkout landing (?checkout=success / ?checkout=cancelled):
  // route to the pricing section so PricingTiers mounts and reads the
  // params itself (it verifies server-side, then strips them). Do NOT
  // strip the params here — PricingTiers needs them on mount.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const checkout = params.get("checkout");
    if (checkout === "success" || checkout === "cancelled") {
      goToSection("pricing");
    }
    // Wave 64: public-library "Make your own like this" deep link
    // (/?section=generate&topic=Photosynthesis) prefills the
    // generator with that topic; param stripped so reloads don't
    // overwrite what the student typed.
    const topicParam = params.get("topic");
    if (topicParam && topicParam.trim()) {
      setInputText(topicParam.trim().slice(0, 300));
      params.delete("topic");
      const rest = params.toString();
      window.history.replaceState(
        null,
        "",
        window.location.pathname + (rest ? `?${rest}` : "")
      );
      goToSection("generate");
    }
    if (params.get("arena") === "1") {
      params.delete("arena");
      const rest = params.toString();
      window.history.replaceState(
        null,
        "",
        window.location.pathname + (rest ? `?${rest}` : "")
      );
      goToSection("arena");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Pet guide bubble: tap jumps from the habitat to studying.
  useEffect(() => {
    const jump = () => {
      goToSection("generate");
      window.setTimeout(() => {
        document.getElementById("study-input")?.focus({ preventScroll: false });
      }, 120);
    };
    window.addEventListener("pet-jump-study", jump);
    const openPet = () => goToSection("pet");
    window.addEventListener("pet-habitat-open", openPet);
    return () => {
      window.removeEventListener("pet-jump-study", jump);
      window.removeEventListener("pet-habitat-open", openPet);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Wave 25 Job C — dedupe window for IMPORT saves (the /import →
  // /?imported=guide|flashcards handoff below): when set, a guide
  // on this topic the user already saved inside the window is
  // reused instead of inserting a second row. The Dec 9 re-test
  // ended with two "Photosynthesis Study Guide" rows — a
  // re-import whose text differed slightly defeats the
  // sessionStorage text-hash dedupe, and a regenerated guide
  // defeats the content-match verify, so topic + window is the
  // only identity that catches it. Only the import handoff sets
  // this; the normal generate form passes nothing, so a
  // deliberate regeneration still gets a fresh guide.
  const IMPORT_DEDUPE_WINDOW_MS = 60 * 60 * 1000;

  // Wave 15 Job 4 — bookmarklet import handoff from /import:
  // /?imported=guide|flashcards|video|homework plus a sessionStorage
  // payload. Waits until auth has settled (onboardingState !==
  // undefined) so a guide generated here is saved to the right
  // account — generate() reads `user` from its closure, and on a cold
  // load that is still null. Consumed once (the ref + the handoff's
  // own delete), so a reload never re-generates the same guide. The
  // ?imported= param is stripped once read. Guide and Flashcards both
  // run the existing generate() flow — flashcards come from saved
  // guides, so Flashcards first needs the guide to exist; signed-out
  // students still get the guide, and Flashcards shows its usual
  // sign-in note until they sign in.
  //
  // Wave 19 Job D — two fixes on top of that:
  // (a) PERSISTENCE: the consume-once handoff fed exactly ONE
  // destination, so the text vanished for the other three and the
  // student had to re-paste per route. The handoff is now ALSO
  // written to the persistent session record (lib/bookmarklet.ts),
  // and ALL FOUR destinations are prefilled from it at once — the
  // guide form, the video studio notes, and the homework helper —
  // so the same import serves every route until the tab closes.
  // (b) DEDUPE: a second import of the SAME text reuses the guide
  // the first import already created (its row id is stored in the
  // persistent record) instead of generating — and saving — a
  // duplicate guide entry.
  const importHandoffConsumedRef = useRef(false);
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (onboardingState === undefined) return;
    if (importHandoffConsumedRef.current) return;
    const params = new URLSearchParams(window.location.search);
    const destination = parseImportDestination(params.get("imported"));
    if (!destination) return;
    const handoff = consumeImportHandoff(window.sessionStorage);
    if (!handoff || handoff.destination !== destination) return;
    importHandoffConsumedRef.current = true;
    params.delete("imported");
    const rest = params.toString();
    window.history.replaceState(
      null,
      "",
      window.location.pathname + (rest ? `?${rest}` : "")
    );
    const text = handoff.text.trim();
    if (!text) return;
    // Read the PREVIOUS persistent record FIRST: it remembers the
    // guide row a same-text import already created. (Reading it
    // after the write below would find only the fresh record, whose
    // savedGuideId is still null.)
    let priorGuideId: string | null = null;
    try {
      const prior = readImportedText(window.sessionStorage);
      if (prior && prior.key === importTextKey(text)) {
        priorGuideId = prior.savedGuideId;
      }
    } catch {
      priorGuideId = null;
    }
    // (a) Persist the text for the session AND prefill every
    // destination from it — whichever route the student visits
    // next already has the text, with no re-paste. The prior guide
    // id carries forward on the new record, so the dedupe memory
    // survives the rewrite.
    try {
      writeImportedText(
        window.sessionStorage,
        buildImportedTextRecord(
          {
            title: handoff.title,
            url: handoff.url,
            text,
            source: "selection",
          },
          priorGuideId
        )
      );
    } catch {
      // Storage unavailable — this import still works for its own
      // destination; only the cross-route persistence is lost.
    }
    setInputText(text);
    setVideoImport({ topic: handoff.title, notes: text });
    setImportedHomeworkText(text);
    setImportedHomeworkMeta({ title: handoff.title, url: handoff.url });
    if (destination === "guide" || destination === "flashcards") {
      // (b) Reuse the guide this text already created, when there
      // is one: the persistent record remembers its row id, and
      // the row is loaded back into the guide view instead of
      // generating (and saving) a second copy of the same guide.
      void (async () => {
        if (priorGuideId) {
          const row = await getGuideById(priorGuideId);
          if (row) {
            openGuide(row.guide as unknown as GenerateResult, row.id);
            if (destination === "flashcards") goToSection("flashcards");
            return;
          }
        }
        const savedId = await generate(text, {
          // Wave 25 Job C: the sessionStorage dedupe above cannot
          // catch a re-import whose text differs slightly, so the
          // save below ALSO dedupes server-side — same topic /
          // title saved within the hour is reused instead of
          // inserting a second "Photosynthesis Study Guide" row
          // (Dec 9 re-test).
          dedupeTopicWindowMs: IMPORT_DEDUPE_WINDOW_MS,
        });
        if (savedId) {
          try {
            updateImportedTextGuide(window.sessionStorage, savedId);
          } catch {
            // The guide is saved; only the dedupe memory is lost.
          }
        }
        if (destination === "flashcards") goToSection("flashcards");
      })();
    } else if (destination === "video") {
      goToSection("video-studio");
    } else if (destination === "homework") {
      goToSection("homework");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onboardingState]);

  // Wave 19 Job D — prefill from the persistent imported text when
  // the home page loads WITHOUT an ?imported= handoff (for example
  // after navigating back from /import, or a reload mid-session):
  // the guide form, video studio, and homework helper pick up the
  // session's import instead of starting empty. Runs once per
  // mount, and only into fields the student has not already typed
  // in — it never overwrites their own text.
  const importTextPrefillRef = useRef(false);
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (importTextPrefillRef.current) return;
    importTextPrefillRef.current = true;
    if (parseImportDestination(new URLSearchParams(window.location.search).get("imported"))) return;
    let record: ReturnType<typeof readImportedText> = null;
    try {
      record = readImportedText(window.sessionStorage);
    } catch {
      return;
    }
    if (!record || !record.text.trim()) return;
    const imported = record;
    setInputText((prev) => (prev.trim() ? prev : imported.text));
    setVideoImport((prev) =>
      prev ? prev : { topic: imported.title, notes: imported.text }
    );
    setImportedHomeworkText((prev) => prev ?? imported.text);
    setImportedHomeworkMeta((prev) =>
      prev ?? { title: imported.title, url: imported.url }
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // How many weak concepts are due for review (nav badge).
  useEffect(() => {
    let cancelled = false;
    loadAllErrors(user?.id ?? null)
      .then((entries) => {
        if (!cancelled) setDueCount(dueCountOf(entries));
      })
      .catch(() => {
        if (!cancelled) setDueCount(0);
      });
    return () => {
      cancelled = true;
    };
  }, [user, section]);

  // "Continue where you left off" must never point at a guide this
  // session cannot open. The entry lives in localStorage, so it can
  // outlive its guide: the guide may have been deleted, or it may be
  // private to another account while this browser is signed out (the
  // "Guide not found" dead end). Validate the saved entry whenever it
  // changes and whenever the sign-in changes; clear it when the guide
  // is unreadable. An entry with no guide id is an unsaved in-session
  // guide, which is gone after a reload — clear that too.
  const lastGuideId = activity.state.lastGuide?.guideId ?? null;
  useEffect(() => {
    const entry = activity.state.lastGuide;
    if (!entry) return;
    if (!entry.guideId) {
      activity.clearLastGuide();
      return;
    }
    let cancelled = false;
    getGuideById(entry.guideId).then((found) => {
      if (!cancelled && !found) activity.clearLastGuide();
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastGuideId, user?.id]);

  // `g` then a letter jumps to a section (Linear-style, reliable only
  // because every target is a real section). Never fires while typing.
  const gPendingRef = useRef(false);
  // Generation counter: each call to generate() bumps it, so a
  // background /api/enrich result can tell whether the student has
  // already generated a newer guide (and drop its own result then).
  const enrichmentTokenRef = useRef(0);
  // Dec 23 speed-3: `loading` now clears when the usable core guide
  // lands (pill/popup done, finishing in background), so concurrency
  // is guarded by this ref, not by `loading`.
  const generatingRef = useRef(false);
  const topUpRunningRef = useRef(false);
  // Wave 13 Fix 4 — sign-out counter: clearSignedInClientState
  // bumps this, so a generate() that was already awaiting its
  // stream when the user signed out can tell the session ended
  // mid-flight and must not setResult() the previous user's guide
  // onto the signed-out view.
  const signOutCountRef = useRef(0);
  // Wave 19 Job B — whether a session user was ever seen in this
  // tab: clearSignedInClientState may delete the pending /?role=
  // handoff only for a genuine sign-out (see
  // clearTrialRoleOnSessionLoss, lib/onboarding.ts). A fresh
  // signed-out load runs that cleanup with no user ever signed
  // in, and must keep the handoff for the wizard.
  const hadSignedInUserRef = useRef(false);
  // Finishing-sections status for the guide on screen: while the
  // Finishing-sections status for the guide on screen: while the
  // background enrichment is running the guide shows a subtle
  // "Adding finishing sections…" line; if every retry fails it shows
  // a Retry button instead of silently leaving the sections out
  // (2026-11-26: a one-shot background call failed and the five
  // sections were permanently absent with nothing saying so).
  const [enrichmentStatus, setEnrichmentStatus] = useState<
    "idle" | "pending" | "done" | "failed"
  >("idle");
  // Client-side question top-up status (Dec 5 fix — the floor must
  // hold on a fresh generation): while the background top-up is
  // running the guide shows honest progress ("Adding more
  // questions… 13/20"); when it cannot add enough, the thin-guide
  // note below stays instead of pretending the guide is complete.
  const [topUpStatus, setTopUpStatus] = useState<{
    state: "running" | "done" | "failed";
    total: number;
  } | null>(null);
  // Honest growth note (Wave 19 Job A): the question total can
  // legitimately rise AFTER first render — the finishing sections
  // land in the background and add final-review questions — and
  // the Dec 8 re-test caught the count growing 21 → 26 with no
  // note at all. When enrichment adds questions, this names
  // exactly what arrived ("+5 final-review questions"), so the
  // new total in "Topics to master" is never a silent change.
  // Cleared whenever a new guide shows.
  const [growthNote, setGrowthNote] = useState<string | null>(null);
  // Latest guide on screen, for the background top-up to check
  // before applying: a Builder Bot edit or a newer generation
  // changes the object, and the top-up must never clobber it.
  const resultRef = useRef<GenerateResult | null>(null);
  useEffect(() => {
    resultRef.current = result;
  }, [result]);
  // The notes/images the last enrichment ran on, so the Retry button
  // can re-fire it for the same guide.
  const lastEnrichInputRef = useRef<{
    notes: string;
    images: string[];
    generated: GenerateResult;
    savedId: string | null;
    ageTier: string;
  } | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      )
        return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (gPendingRef.current) {
        gPendingRef.current = false;
        const map: Record<string, Section> = {
          d: "generate",
          l: "flashcards",
          g: "my-guides",
          b: "browse",
          a: "arena",
          h: "homework",
          r: "review",
          t: "tasks",
          m: "music",
          v: "video-hub",
          s: "video-studio",
          p: "progress",
          f: "friends",
          c: "achievements",
        };
        const next = map[e.key.toLowerCase()];
        if (next) {
          e.preventDefault();
          goToSection(next);
        }
        return;
      }
      if (e.key.toLowerCase() === "g") {
        gPendingRef.current = true;
        window.setTimeout(() => {
          gPendingRef.current = false;
        }, 1200);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Guide navigation state
  const [collapsedModules, setCollapsedModules] = useState<Record<number, boolean>>({});
  const [showBackToTop, setShowBackToTop] = useState(false);
  // In-guide nav bar (inline guide view): which section is on screen + reading progress.
  const [activeInlineSection, setActiveInlineSection] = useState("overview");
  const [inlineScrollProgress, setInlineScrollProgress] = useState(0);

  // Per-user error tracking for the guide currently on screen — one copy,
  // one key. Saved guides use their row id; unsaved in-session guides use
  // a content hash. Errors are private to this user and never travel with
  // a published or shared guide.
  const [currentGuideId, setCurrentGuideId] = useState<string | null>(null);
  const guideErrors = useGuideErrors(currentGuideId, user?.id ?? null);

  /** Record an answer: error tracking + coins/streak, and celebrate when a
   *  concept crosses into Mastered (2 correct in a row after a miss). */
  function recordAnswer(answer: ErrorAnswerInput) {
    const title = answer.conceptTitle.trim() || "Practice Quiz";
    const before = guideErrors.records.find((r) => r.conceptTitle === title);
    const after = applyAnswer(guideErrors.records, answer).find(
      (r) => r.conceptTitle === title
    );
    guideErrors.record(answer);
    activity.recordQuestion(answer.correct);
    if (
      after &&
      after.misses > 0 &&
      after.correctStreak >= MASTERY_STREAK &&
      (!before || before.correctStreak < MASTERY_STREAK)
    ) {
      activity.recordConceptMastered();
      setCelebration(`Mastered: ${after.conceptTitle}`);
    }
  }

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
   * Review queue. Middle scores (5–7) leave tracking untouched.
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

  /** Post-game "Review your misses": Battle Arena misses become weak
   *  concepts on an arena guide key, so the Review queue picks them up
   *  (due tomorrow, then 1 → 3 → 7 → 16 days). */
  async function handleArenaMisses(
    misses: Array<{
      question: string;
      picked: string;
      correctAnswer: string;
      explanation: string;
    }>
  ) {
    const topic = result?.guideTitle ?? savedGame?.topic ?? "Battle Arena";
    const key = `arena:${topic.slice(0, 80)}`;
    try {
      const records = await loadErrors(user?.id ?? null, key);
      let next = records;
      for (const m of misses) {
        next = applyAnswer(next, {
          source: "quiz",
          moduleTitle: topic,
          conceptTitle: `${topic} — Arena`,
          question: m.question,
          picked: m.picked,
          correctAnswer: m.correctAnswer,
          explanation: m.explanation,
          correct: false,
        });
      }
      await saveErrors(user?.id ?? null, key, next);
    } catch {
      // Best effort — the misses just won't appear in the queue.
    }
    goToSection("review");
  }

  /** Battle My Mistakes (Batch 3, item 6): a solo AI Boss Battle
   *  built ONLY from the questions this student actually missed
   *  (the weak concepts' last missed question + correct answer).
   *  Nothing is invented — a concept with no recorded miss never
   *  appears. */
  function handleBattleMistakes() {
    const weak = weakConcepts(guideErrors.records);
    const missed = weak.filter((r) => r.lastQuestion && r.lastCorrect);
    if (missed.length === 0) return;
    const content = [
      `# ${result?.guideTitle ?? "My Mistakes"} — Boss Battle (my missed questions only)`,
      ...missed.map(
        (r) =>
          `Q: ${r.lastQuestion}\nCorrect answer: ${r.lastCorrect}${r.lastExplanation ? `\nWhy: ${r.lastExplanation}` : ""}`
      ),
    ].join("\n\n");
    writePendingArenaExport({
      topic: `${result?.guideTitle ?? "My Mistakes"} — My Mistakes`,
      content,
    });
    goToSection("arena");
  }

  // Command palette actions — every one of these really works.
  const globalSearch = async (q: string): Promise<PaletteAction[]> => {
    const out: PaletteAction[] = [];
    try {
      const [mine, pub] = await Promise.all([
        user?.id ? listMyGuides(user.id).catch(() => []) : Promise.resolve([]),
        listPublicGuides().catch(() => []),
      ]);
      const match = (t: string) => t.toLowerCase().includes(q.toLowerCase());
      for (const g of mine as any[]) {
        if (!match(g.topic || "")) continue;
        const cat = g.kind === "game" ? "Arena Sets" : "My Study Guides";
        out.push({ id: `g-${g.id}`, label: g.topic, group: cat, run: () => openGuideDetail(g.id) });
        out.push({ id: `f-${g.id}`, label: `${g.topic} flashcards`, group: "Flashcard Decks", run: () => goToSection("flashcards") });
      }
      for (const g of pub as any[]) if (match(g.topic || "")) out.push({ id: `b-${g.id}`, label: g.topic, group: "Public Browse", run: () => openGuideDetail(g.id) });
    } catch {}
    // Features + sections from the one catalogue (descriptive
    // group names), so header search finds tools, not just guides.
    for (const g of filterHub(q)) for (const i of g.items) {
      out.push({ id: `feat-${g.id}-${i.label}`, label: i.label, group: g.label, hint: i.desc,
        run: () => { if (i.href) window.location.href = i.href; else if (i.section && i.anchor) goToAnchor(i.section, i.anchor); else if (i.section) goToSection(i.section); } });
    }
    if ("help support bug contact founder".includes(q.toLowerCase())) out.push({ id: "help-center", label: "Help & contact the founder", group: "Profile", run: () => { window.location.href = "/founder#note"; } });
    return out.slice(0, 30);
  };
  const paletteActions: PaletteAction[] = [
    { id: "go-generate", label: "Make a Study Guide", group: "Navigate", hint: "G D", run: () => goToSection("generate") },
    { id: "go-flashcards", label: "Open Flashcards", group: "Navigate", hint: "G L", run: () => goToSection("flashcards") },
    { id: "go-guides", label: "Go to Your Study Guides", group: "Navigate", hint: "G G", run: () => goToSection("my-guides") },
    { id: "go-browse", label: "Go to Browse", group: "Navigate", hint: "G B", run: () => goToSection("browse") },
    { id: "go-arena", label: "Start Battle Arena", group: "Navigate", hint: "G A", run: () => goToSection("arena") },
    { id: "go-homework", label: "AI Tutor — homework help", group: "Navigate", hint: "G H", run: () => goToSection("homework") },
    { id: "go-review", label: "Open Review queue", group: "Navigate", hint: "G R", run: () => goToSection("review") },
    { id: "go-tasks", label: "Open My Tasks — Your Path plan", group: "Navigate", hint: "G T", run: () => goToSection("tasks") },
    { id: "go-friends", label: "Friends", group: "Navigate", hint: "G F", run: () => goToSection("friends") },
    { id: "go-music", label: "Open Music Studio", group: "Navigate", hint: "G M", run: () => goToSection("music") },
    { id: "go-mascot-room", label: "Open Silent Mascot Study Room", group: "Navigate", run: () => goToAnchor("generate", "mascot-study-room") },
    { id: "go-video-hub", label: "Open Video & Research Hub", group: "Navigate", hint: "G V", run: () => goToSection("video-hub") },
    { id: "go-video-studio", label: "Open Video Studio", group: "Navigate", hint: "G S", run: () => goToSection("video-studio") },
    { id: "go-achievements", label: "View Achievements", group: "Navigate", hint: "G C", run: () => goToSection("achievements") },
    ...(activity.state.lastGuide?.guideId
      ? [
          {
            id: "continue",
            label: `Continue: ${activity.state.lastGuide.title}`,
            group: "Guide",
            run: () => openGuideDetail(activity.state.lastGuide!.guideId!),
          },
        ]
      : []),
    {
      id: "toggle-dark",
      label: darkMode ? "Switch to light mode" : "Switch to dark mode",
      group: "Appearance",
      run: toggleDark,
    },
    {
      id: "change-style",
      label: "Change site style",
      group: "Appearance",
      run: () =>
        window.dispatchEvent(new Event("studysmart:open-style-picker")),
    },
    { id: "open-tutor", label: "Open AI tutor", group: "Actions", run: () => setTutorOpen(true) },
    { id: "show-welcome", label: "Take the tour — how StudySMART works", group: "Support", run: () => { claimAutoPopup("welcome", { userInvoked: true }); window.dispatchEvent(new Event(GUIDED_TOUR_OPEN_EVENT)); } },
    { id: "give-feedback", label: "Give feedback", group: "Support", run: () => { setFeedbackToast(false); setFeedbackOpen(true); } },
  ];

  // AI Edit
  const [editOpen, setEditOpen] = useState(false);
  const [editInstructions, setEditInstructions] = useState("");
  const [editLoading, setEditLoading] = useState(false);

  // Quiz state
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const [quizCorrect, setQuizCorrect] = useState<Record<number, boolean>>({});
  /** Seconds from when the Practice Quiz view opened until each answer
   *  was picked — the Wrong Answer Autopsy's rushing check reads this.
   *  It is a per-question proxy (all questions show at once), not a
   *  per-question stopwatch, and the autopsy treats it as such. */
  const quizShownAtRef = useRef<number | null>(null);
  const [quizSeconds, setQuizSeconds] = useState<Record<number, number>>({});
  useEffect(() => {
    if (resultView === "quiz") quizShownAtRef.current = Date.now();
  }, [resultView]);
  const [tutorOpen, setTutorOpen] = useState(false);
  const [tutorContext, setTutorContext] = useState<string | undefined>(undefined);
  const [tutorTitle, setTutorTitle] = useState<string | undefined>(undefined);

  const fileInputRef = useRef<HTMLInputElement>(null);

  // Switching sections never clears the input or the generated guide —
  // all of that state lives here and survives the switch.
  const [hubScreen, setHubScreen] = useState<string | null>(null);
  useEffect(() => {
    const onTourNav = (e: Event) => { const sec = (e as CustomEvent).detail?.section; if (typeof sec === "string") goToSection(sec as Section, true); };
    window.addEventListener("studysmart:tour-navigate", onTourNav);
    return () => window.removeEventListener("studysmart:tour-navigate", onTourNav);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section]);
  function goToSection(next: Section, keepScreen = false) {
    if (!keepScreen) setHubScreen(null);
    if (next !== section && typeof window !== "undefined") {
      // Tag the entry being left with its section (the initial load
      // has no state) and push one for the new section, so the
      // browser Back button walks back through sections instead of
      // leaving the app. The popstate listener below restores the
      // section; an untagged entry (Back past the first section)
      // is ignored, so leaving the app still works from there.
      const current = window.history.state as { section?: unknown } | null;
      if (typeof current?.section !== "string") {
        window.history.replaceState({ section }, "");
      }
      // Wave 95: leaving Friends drops the #friends/<tab> hash so
      // it never lingers on another section's URL.
      window.history.pushState(
        { section: next },
        "",
        next === "friends"
          ? undefined
          : window.location.pathname + window.location.search,
      );
    }
    setSection(next);
    setMenuOpen(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // Browser Back / Forward across sections: a history entry tagged
  // by goToSection restores that section (state lives in React, so
  // the section's own content is exactly as the student left it).
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onPopState = (e: PopStateEvent) => {
      const s = (e.state as { section?: unknown } | null)?.section;
      if (
        typeof s === "string" &&
        (ALL_NAV_SECTIONS as readonly string[]).includes(s)
      ) {
        setSection(s as Section);
        const scr = (e.state as { screen?: unknown })?.screen;
        setHubScreen(typeof scr === "string" ? scr : parseScreenHash(window.location.hash)?.anchor ?? null);
        setMenuOpen(false);
        window.scrollTo({ top: 0 });
        return;
      }
      // Wave 43.1 — untagged entry carrying Browse params (Back
      // from /guide/[id] to the Browse URL): restore Browse; the
      // Browse component's own popstate listener re-applies the
      // search/filters from the URL.
      if (hasBrowseUrlParams(window.location.search)) {
        setSection("browse");
        setMenuOpen(false);
        window.scrollTo({ top: 0 });
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Homework Help dropdown (Dec 3 restructure): open Homework Help
   *  with a specific sub-tool preselected. The nonce lets the same
   *  tool be re-requested twice in a row. */
  const [homeworkToolRequest, setHomeworkToolRequest] = useState<{
    tool: HomeworkToolId;
    nonce: number;
  } | null>(null);
  /** Wave 15 Job 4 — bookmarklet import: the text /import handed off
   *  as Homework Help context (used as the helper's studyGuide until
   *  a guide exists), and the topic + notes pre-fill for Video Studio. */
  const [importedHomeworkText, setImportedHomeworkText] = useState<string | null>(null);
  /** Wave 31 Job E — the /import card the homework text came from
   *  (title + source URL), kept in lockstep with
   *  importedHomeworkText so the helper's imported-context banner
   *  can name the article — the same topic+notes pairing the
   *  video route already carries in videoImport. Null unless the
   *  text came from an import (a saved guide's context shows no
   *  banner). */
  const [importedHomeworkMeta, setImportedHomeworkMeta] = useState<{
    title: string;
    url: string;
  } | null>(null);
  const [videoImport, setVideoImport] = useState<{ topic: string; notes: string } | null>(null);
  function goToHomeworkTool(tool: HomeworkToolId) {
    setHomeworkToolRequest((prev) => ({
      tool,
      nonce: (prev?.nonce ?? 0) + 1,
    }));
    goToSection("homework");
  }

  /** Battle Arena nav deep-link (Wave 5): open Battle Arena with a
   *  specific setup preselected (e.g. Boss Battle, 60-Second Blitz).
   *  The nonce lets the same setup be re-requested twice in a row. */
  const [arenaSetupRequest, setArenaSetupRequest] = useState<{
    setup: ArenaSetup;
    nonce: number;
  } | null>(null);
  function goToArenaSetup(setup: ArenaSetup) {
    setArenaSetupRequest((prev) => ({
      setup,
      nonce: (prev?.nonce ?? 0) + 1,
    }));
    goToSection("arena");
  }

  /** Wave 75 — a personal Path task's exact action. */
  function onPathTaskAction(action: PathTaskAction) {
    if (action.kind === "review") {
      goToSection("review");
    } else if (action.kind === "arena") {
      goToSection("arena");
    } else if (action.kind === "open-guide" && action.guideId) {
      openGuideDetail(action.guideId);
    } else {
      // make-guide / memorize / test (mock): prefill topic, set toggle;
      // the guide's final test is the mock run.
      if (action.topic) setInputText(action.topic);
      setGuideMode(action.kind === "memorize" ? "memorize" : "normal");
      goToSection("generate");
      window.setTimeout(() => {
window.scrollTo({ top: 0 });
      }, 80);
    }
  }

  /** Study Hub / Play anchor deep-link (Wave 5): land on a section
   *  then scroll to an element on it (e.g. the Focus Timer on the
   *  hub). The effect below scrolls once the section has rendered;
   *  the nonce lets the same anchor be re-requested twice in a row,
   *  including when already on the section — goToSection is a
   *  history no-op then, but the effect still fires. */
  function goToAnchor(section: SectionId, anchor: string) {
    // Wave 95: Friends options are separate screens routed by hash.
    const friendsPanel =
      section === "friends" ? friendsPanelFromAnchor(anchor) : null;
    if (friendsPanel) {
      if (window.location.hash !== hashForFriendsPanel(friendsPanel)) {
        window.location.hash = hashForFriendsPanel(friendsPanel);
      }
      goToSection("friends");
      return;
    }
    // Wave 103: every tool is its OWN screen. Never scroll-jump
    // down a long page — swap the whole screen, name it in the
    // URL hash, and push history so Back returns here.
    if (isHubScreen(section, anchor) || anchor === "make-guide") {
      const screen = anchor === "make-guide" ? null : anchor;
      // Wave 111: owner = taxonomy home (URL + tab bar), host =
      // section that physically renders the tool element.
      const owner = screen ? (hubForAnchor(screen)?.section ?? section) : section;
      const host = (screen ? hostSectionForAnchor(screen) : null) ?? section;
      if (typeof window !== "undefined") {
        window.history.pushState(
          { section: host, screen },
          "",
          screen ? hashForScreen(owner, screen) : window.location.pathname + window.location.search,
        );
      }
      setHubScreen(screen);
      if (host === "music" && screen) window.dispatchEvent(new Event("studysmart:music-tools"));
      goToSection(host as SectionId, true);
      window.scrollTo({ top: 0 });
      return;
    }
    goToSection(section);
  }
  /** Activate Study Mode (Batch 4, B6): the teacher's live session
   *  for this student's school, or null. The StudyModeStudent banner
   *  (rendered with the school panel below) reports it; the locks
   *  below enforce it while it lasts. */
  const [activeStudyMode, setActiveStudyMode] = useState<ActiveStudyMode | null>(null);

  /** Video & Research Hub → study guide: prefill the generator with
   *  the video's topic and its summary. The generator has one input
   *  (inputText) that serves as both topic and notes — combinedNotes
   *  is built from it — so the topic goes first and the summary
   *  follows as the source notes. The education level the student
   *  already picked in the hub carries over too, so the guide is
   *  generated at the same level (live test 2026-12-04: the notes
   *  carried over but the level did not). An unrecognised level is
   *  ignored rather than written into the select. The previous
   *  guide, if any, is left alone: the form is always visible on
   *  the generate section, so the prefilled text is what the
   *  student sees. */
  function handleTurnIntoGuide(
    topic: string,
    summary: string,
    level?: string
  ) {
    const prefill = [topic.trim(), summary.trim()]
      .filter(Boolean)
      .join("\n\n");
    setInputText(prefill);
    if (level && isEducationLevel(level)) {
      setEducationLevel(level);
    }
    goToSection("generate");
  }

  // ---- Account session -------------------------------------------------
  async function refreshAuth() {
    const sb = getSupabase();
    if (!sb) {
      setUser(null);
      setProfile(null);
      setOnboardingState(null);
      // Wave 33 Job D — no client, no session: the identity is
      // known (nobody) and settled.
      setAuthSettled(true);
      // Wave 22 Job C — no client, no session: the identity is
      // known (nobody) and settled; see userIdRef above.
      userIdRef.current = null;
      authSettledRef.current = true;
      // Wave 23 Job D — no profile is loaded for anybody.
      profileUserIdRef.current = null;
      setProfileUserId(null);
      // Wave 13 Fix 4 — no client, no session: nothing signed-in
      // may linger on screen.
      clearSignedInClientState();
      return;
    }
    const { data } = await sb.auth.getSession();
    const sessionUser = data.session?.user ?? null;
    setUser(sessionUser);
    // Wave 33 Job D — the session read has returned (see the
    // authSettled state): the /?role= restore/open effect keys
    // on this, not on its own getSession() await.
    setAuthSettled(true);
    // Wave 22 Job C — the session read is the moment the identity
    // is known: record it (and that auth has settled) HERE, before
    // the profile/onboarding awaits below, so a prompt firing later
    // reads the live id, never a click-time closure's stale user.
    userIdRef.current = sessionUser?.id ?? null;
    authSettledRef.current = true;
    // Wave 19 Job B — remember that a session user was seen in
    // this tab: the no-session branch below may delete the pending
    // /?role= handoff only when a signed-in user is actually being
    // signed out (a fresh signed-out load must keep it).
    if (sessionUser) hadSignedInUserRef.current = true;
    // Wave 14 Job 1: a plan change (Scholar code redemption, Stripe
    // checkout) re-reads the subscription below — the navbar
    // Upgrade button follows the plan without a reload.
    setPlanVersion((v) => v + 1);
    // Wave 23 Job D — a different account (or a first load) must
    // never render the previous account's profile / role, even
    // briefly: the header badge and the Account modal read the
    // version from them, and the old badge gate passed for the
    // stale signed-out null, so a teacher-role account flashed
    // "Student" the moment setUser landed. Clear both here and
    // re-arm "not loaded" (undefined) until this user's own load
    // settles below. A same-user refresh (token refresh, plan
    // change) keeps the loaded values — no flicker.
    if (sessionUser?.id !== profileUserIdRef.current) {
      profileUserIdRef.current = null;
      setProfileUserId(null);
      setProfile(null);
      setOnboardingState(undefined);
      // Wave 32 Job F — the same "different account" reset for
      // the detection-derived school state (F2 root cause): the
      // detection effect re-derives all of this at its start, but
      // it runs AFTER the render where the new user lands, and
      // the version computation in that render reads
      // matchedSchool / hasApprovedMembership / membershipRole.
      // A stale matchedSchool from the previous account makes a
      // just-created student look like a member, so
      // shouldShowOnboarding goes false, onboardingSetupOpen goes
      // false, and the version resolves from the shared device
      // mirror instead of loading — a "teacher" mirror left by
      // an earlier teacher on this device then shows the Teacher
      // Portal link to a student for one frame, while the version
      // line still says "Loading your version…". Clearing here —
      // in the same batch as setUser above — means no render ever
      // sees the previous account's school. A same-user refresh
      // (token refresh, plan change) keeps the loaded values, so
      // the school panel never flickers off for it.
      setMatchedSchool(null);
      setSchoolTasks([]);
      setSchoolProgressByTask({});
      setSchoolFeedbackByTask({});
      setSchoolSquads([]);
      setHasApprovedMembership(false);
      setMembershipRole(null);
    setPendingMembership(null);
      setMembershipSchoolName(null);
      setWizardSchoolHint(null);
      // Wave 33 Job D — the membership determination belongs to
      // the previous account too: a stale "determined" would let
      // the new account's version settle from the mirror before
      // its own membership is known.
      setMembershipDetermined(false);
    }
    // A signed-in user with no profile row is invisible to friend
    // search (see lib/profileRepair.ts) — the sign-up insert is the
    // only place a row is created, and if it failed once nothing ever
    // retried it. Repair it here, from the name stored at sign-up, so
    // stranded accounts heal themselves on their next sign-in.
    // Wave 23 Job D — a failed profile read must not strand the
    // version signal below: the account still loads (from the
    // role the onboarding read finds, or the device fallback),
    // instead of leaving the badge hidden forever.
    try {
      setProfile(
        sessionUser ? await ensureProfile(sb, sessionUser) : null
      );
    } catch {
      setProfile(null);
    }
    // Onboarding state (Wave 8): read the three migration-0037
    // columns directly — getMyProfile's PROFILE_COLUMNS does not
    // select them, so the wizard gate and the Tasks gate would
    // otherwise never see them. A failed select (columns not
    // applied live yet) leaves the state null: the wizard treats
    // that as "not completed" and shows, and the Tasks gate falls
    // back to the school-domain match.
    if (!sessionUser) {
      setOnboardingState(null);
      // Wave 23 Job D — the session ended: no profile is loaded
      // for anybody, so the badge/modal gates close with it.
      profileUserIdRef.current = null;
      setProfileUserId(null);
      // Wave 13 Fix 4 — signed out (or the session expired): the
      // guide and per-user state go now, not on the next reload.
      // Runs synchronously inside refreshAuth, before any await
      // after this point — the AuthModal sign-out path calls this
      // via onAuthChanged, so it covers that route too.
      // Wave 19 Job B — the pending /?role= handoff is deleted
      // only when a signed-in user is actually being signed out:
      // hadSignedInUserRef is false on a fresh signed-out load
      // (no user was ever seen), so the mount refreshAuth and the
      // INITIAL_SESSION echo can no longer delete the copy the
      // /?role= effect just saved. Reset here: the next sign-in
      // in this tab re-arms it.
      const hadSignedInUser = hadSignedInUserRef.current;
      hadSignedInUserRef.current = false;
      clearSignedInClientState({ hadSignedInUser });
      return;
    }
    const readOnboardingRow = async () => {
      const { data: ob, error: obError } = await sb
        .from("profiles")
        .select(
          "onboarding_completed, onboarding_school_id, onboarding_school_role"
        )
        .eq("user_id", sessionUser.id)
        .maybeSingle();
      if (obError || !ob) return null;
      const obRow = ob as {
        onboarding_completed?: boolean | null;
        onboarding_school_id?: string | null;
        onboarding_school_role?: string | null;
      };
      return {
        completed: obRow.onboarding_completed ?? null,
        schoolId: obRow.onboarding_school_id ?? null,
        role: isOnboardingRole(obRow.onboarding_school_role)
          ? obRow.onboarding_school_role
          : null,
      };
    };
    // Wave 23 Job D — a throwing onboarding read used to leave
    // onboardingState undefined forever (setOnboardingState never
    // ran) while the profile had loaded fine, so the header badge
    // never appeared in a fresh tab even though the name did. A
    // failed read is "loaded, nothing found" (null), and the
    // version then resolves from the profile's own role — the
    // badge renders instead of hanging.
    let obState: {
      completed: boolean | null;
      schoolId: string | null;
      role: OnboardingRole | null;
    } | null = null;
    try {
      obState = await readOnboardingRow();
    } catch {
      obState = null;
    }
    setOnboardingState(obState);
    // Wave 23 Job D — this user's profile + role have now
    // settled (whether the reads succeeded or degraded to null):
    // the badge and the Account modal may render this user's
    // version. Set before the best-effort mirror retry below, so
    // a slow server save never holds the badge hostage.
    profileUserIdRef.current = sessionUser.id;
    setProfileUserId(sessionUser.id);
    // Wave 11: a choice the wizard could only save on this device
    // (the server was unreachable when the user tapped No or
    // verified a code) retries here, on the next refreshAuth — the
    // server save is retried verbatim from the mirror, and the
    // mirror clears once the server has it. A completed onboarding
    // clears a stale mirror. Best-effort: a failed retry leaves
    // the mirror for the next sign-in and never blocks the page.
    const mirrored = readOnboardingChoiceLocally(onboardingLocalStorage());
    if (mirrored && obState?.completed !== true) {
      try {
        const res = await saveOnboardingChoice(
          async (body) => {
            const r = await authedFetch("/api/onboarding/complete", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
            });
            const json = (await r.json().catch(() => null)) as {
              ok?: unknown;
              reason?: unknown;
            } | null;
            return {
              ok: json?.ok === true,
              reason:
                typeof json?.reason === "string" ? json.reason : undefined,
            };
          },
          onboardingLocalStorage(),
          localChoiceToCompleteBody(mirrored)
        );
        if (res.saved === "server") {
          const refreshed = await readOnboardingRow();
          if (refreshed) setOnboardingState(refreshed);
        }
      } catch {
        // The mirror stays for the next refreshAuth.
      }
    } else if (mirrored) {
      clearOnboardingChoiceLocally(onboardingLocalStorage());
    }
  }

  // Wave 13 Fix 4 — ROOT CAUSE: refreshAuth() cleared user /
  // profile / onboardingState on sign-out, but the generated guide
  // lives in `result` (plus its saved id, answers, school data and
  // friends), and nothing ever cleared those — so after B signed
  // out, B's Water Cycle guide stayed rendered in the DOM until a
  // reload (Dec 7 live re-test). This resets every piece of
  // per-user / per-guide client state synchronously, so the
  // signed-out view can never show the previous user's guides,
  // even briefly. It runs in the SIGNED_OUT listener (immediate)
  // and in refreshAuth's no-session branches (covers the AuthModal
  // sign-out path, which calls onAuthChanged → refreshAuth).
  //
  // Wave 16 Job D(c): React state alone was NOT enough — the Dec 8
  // re-test showed the next account inheriting the previous
  // account's 75 coins / 1-day streak, paused focus timer and
  // answered homework. FocusTimer and HomeworkHelp rehydrate
  // mount-once from GLOBAL localStorage keys, and the plan /
  // school keys are global too, so this also removes those keys
  // (and the generate form's draft — the next account must not
  // see the previous account's topic, files or images). The two
  // components are also remounted per account (key={user?.id}) so
  // they re-read fresh state on the next sign-in.
  //
  // Wave 18 Job D — the focus timer is the exception to the
  // clearing above: its key is now namespaced per account
  // (focusTimerKeyForUser), so the previous account's paused timer
  // can no longer leak into the next account — and deleting the
  // key on sign-out was itself the Dec 8 bug (a paused timer
  // reset to 25:00 Ready on sign-in for the SAME account). Sign-out
  // removes only the legacy global key (a timer paused before the
  // per-account keys existed); each account's own key survives,
  // so the same account resumes exactly where it paused.
  // NOT cleared: device prefs (darkMode / style), and the Wave 11
  // localStorage onboarding mirror — the mirror is the signed-in
  // user's fallback for a server save that could not land, and
  // refreshAuth retries it on their next sign-in; only a completed
  // onboarding clears it, exactly as before. (Known latent gap,
  // flagged not fixed: the mirror carries no user id, so a
  // server-save failure followed by a different account signing
  // in on the same device could replay the first user's choice —
  // it only ever writes on a failed server save.)
  // Wave 19 Job B — the pending /?role= handoff is the same kind
  // of exception as the focus timer above, for the opposite
  // reason: it is NOT signed-in state, it belongs to an account
  // that does not exist yet, so it is deleted only when a
  // signed-in user is actually being signed out
  // (opts.hadSignedInUser). A fresh signed-out load runs this
  // cleanup with no user ever signed in — twice, mount
  // refreshAuth plus the INITIAL_SESSION echo — and the echo runs
  // AFTER the /?role= effect saved the role, so an unconditional
  // clear here deleted the only surviving copy before sign-up
  // (Dec 8 re-test: wizard showed "ask", then all four role
  // cards plain). Callers that know a sign-out happened pass
  // hadSignedInUser: true; refreshAuth's no-session branch passes
  // its hadSignedInUserRef; the no-client branch passes nothing
  // (no user could exist without a client).
  // Only ever called after mount (from the auth listener and from
  // refreshAuth), so the setters it references — including the ones
  // declared later in this component — are all initialised.
  function clearSignedInClientState(opts?: { hadSignedInUser?: boolean }) {
    // Invalidate any in-flight enrichment / top-up: their staleness
    // checks compare against enrichmentTokenRef, so a late result
    // can never land on the signed-out view. The sign-out counter
    // does the same for a generate() awaiting its stream.
    enrichmentTokenRef.current += 1;
    signOutCountRef.current += 1;
    // Wave 23 Job D — a feedback toast scheduled before the
    // sign-out must never open (or stamp a day) afterwards: the
    // pending timer checks this run id at fire time and stands
    // down when it has moved on. Without it, a toast scheduled
    // 1.5s before a sign-out would pop up on the signed-out view
    // and stamp the next account's day.
    feedbackPromptRunRef.current += 1;
    resultRef.current = null;
    lastEnrichInputRef.current = null;
    hubPanicGuideIdRef.current = null;
    quizShownAtRef.current = null;
    // Per-user browser state (Wave 16 Job D(c)): global
    // localStorage keys that no React reset ever touched. Never
    // throws (private mode): a key that cannot be removed simply
    // stays, and the per-account remount below still re-reads.
    // The focus timer is deliberately NOT cleared here (Wave 18
    // Job D): its key is per account, so the next account cannot
    // inherit it, and the same account must find its paused timer
    // waiting on sign-in. Only the legacy global key is removed —
    // a timer paused before the per-account keys existed.
    try {
      const storage = onboardingLocalStorage();
      if (storage) {
        storage.removeItem(FOCUS_TIMER_STORAGE_KEY);
        storage.removeItem(HOMEWORK_CHAT_KEY);
        storage.removeItem(HOMEWORK_SKETCH_KEY);
        storage.removeItem(PLAN_STORAGE_KEY);
        storage.removeItem(USAGE_STORAGE_KEY);
        storage.removeItem(SCHOOL_CODE_STORAGE_KEY);
        storage.removeItem(SCHOOL_NAME_STORAGE_KEY);
        storage.removeItem(SCHOLAR_REMINDER_STORAGE_KEY);
        // Wave 19 Job B — guarded: only a genuine sign-out
        // deletes the pending /?role= handoff (see the comment on
        // this function). A fresh signed-out load keeps it.
        clearTrialRoleOnSessionLoss(
          storage,
          opts?.hadSignedInUser === true
        );
        // Wave 25 Job C — the same guard for the verified-code
        // handoff: a genuine sign-out deletes it, a fresh
        // signed-out load keeps it.
        clearVerifiedTrialCodeOnSessionLoss(
          storage,
          opts?.hadSignedInUser === true
        );
      }
      // Wave 31 Job F — the same genuine-sign-out guard for the
      // IMPORT session (sessionStorage, not localStorage): the
      // persistent imported-text record and any unconsumed handoff
      // belong to the account that imported them — the record even
      // remembers that account's saved guide id for dedupe. The
      // sign-out above already clears the generator textbox in
      // React state, but the stored record survived, and the next
      // account's mount-once prefill read it back into the textbox
      // — the Dec 10 re-test's Moon text leaking across accounts
      // on this shared browser. A fresh signed-out load keeps the
      // record (a signed-out visitor may still be mid-import, and
      // a sign-in keeps it: the import belongs to the account
      // signing in); only a genuine sign-out drops it.
      if (opts?.hadSignedInUser === true) {
        try {
          if (typeof window !== "undefined" && window.sessionStorage) {
            clearImportStorage(window.sessionStorage);
          }
        } catch {
          // Storage unavailable — the React resets below still apply.
        }
      }
    } catch {
      // Storage unavailable — the React resets below still apply.
    }
    // The generate form's draft is per-user input, not a device
    // preference: the next account starts with an empty topic box.
    // Wave 31 Job E — gated on a genuine sign-out (see the
    // landing-view reset below): on a fresh signed-out load the
    // draft is already empty, and clearing it here would wipe the
    // /?imported= handoff's prefill when a duplicate refreshAuth
    // (mount + INITIAL_SESSION echo) or an init-time SIGNED_OUT
    // echo lands after the handoff effect ran.
    if (shouldResetLandingViewOnSessionLoss(opts?.hadSignedInUser)) {
      setInputText("");
    }
    setUploadedFiles([]);
    setImages([]);
    // Wave 31 Job F — the import's other destinations are the same
    // per-user draft: the video studio's imported topic/notes and
    // the homework helper's imported text came from the same record
    // above, so they reset with it instead of leaking into the
    // next account's video/homework views.
    // Wave 34 Job C — these three resets are gated on a genuine
    // sign-out, exactly like setInputText / setSection above
    // (shouldResetLandingViewOnSessionLoss): clearSignedInClientState
    // runs on EVERY no-session auth settle, and the home page mounts
    // with TWO concurrent refreshAuth runs (mount effect + the auth
    // listener's INITIAL_SESSION echo). The /?imported= handoff
    // effect runs after the FIRST settle — it prefills videoImport /
    // importedHomeworkText and navigates to the section — and a
    // second clear landing AFTER it wiped that prefill with no
    // recovery (the one-shot handoff is already consumed and
    // deleted, the mount-once prefill effect already ran). The
    // section itself survived (gated since Wave 31 Job E), so the
    // student landed on an EMPTY Video Studio / Homework Help —
    // the video/homework half of the Dec 10 "bookmark isn't
    // working at all" report. The guide destination never hit
    // this because setInputText was already gated. On a fresh
    // signed-out load these values are already null, so skipping
    // the reset changes nothing there; on a genuine sign-out they
    // still clear, so nothing leaks into the next account.
    if (shouldResetLandingViewOnSessionLoss(opts?.hadSignedInUser)) {
      setVideoImport(null);
      setImportedHomeworkText(null);
      setImportedHomeworkMeta(null);
    }
    // The guide itself, and everything that describes it.
    setResult(null);
    setSavedGuideId(null);
    setCurrentGuideId(null);
    setAnswers({});
    setQuizSeconds({});
    setPracticeProgress({ answered: 0, correct: 0 });
    setCheckpointByModule({});
    setFinalReviewProgress({ answered: 0, correct: 0 });
    setCurveballAttempted({});
    setBestScores({});
    setCollapsedModules({});
    setActiveInlineSection("overview");
    setInlineScrollProgress(0);
    setShowBackToTop(false);
    setEnrichmentStatus("idle");
    setTopUpStatus(null);
    setSaveNote(null);
    setError(null);
    setLimitError(false);
    setEditOpen(false);
    setEditInstructions("");
    setEditLoading(false);
    // The school / friends data that belongs to the signed-in user.
    setMatchedSchool(null);
    setHasApprovedMembership(false);
    // Wave 33 Job D — the membership determination belongs to
    // the signed-in user too: a sign-out drops it, so the next
    // account never inherits a settled membership it never had.
    setMembershipDetermined(false);
    // Wave 27 Job C — the membership role / school name belong to
    // the signed-in user too: a stale "school_admin" must never
    // survive into the next account's version badge or Plan line.
    setMembershipRole(null);
    setPendingMembership(null);
    setMembershipSchoolName(null);
    setSchoolTasks([]);
    setSchoolProgressByTask({});
    setSchoolFeedbackByTask({});
    setSchoolSquads([]);
    setFriends([]);
    setIsScholar(null);
    // Per-guide UI that must not survive the session.
    setSavedGame(null);
    setTutorOpen(false);
    setTutorContext(undefined);
    setTutorTitle(undefined);
    setTutorPrefill(null);
    setHomeworkToolRequest(null);
    setArenaSetupRequest(null);
    setActiveStudyMode(null);
    setHubPanicFacts([]);
    setCelebration(null);
    setDueCount(0);
    setFeedbackOpen(false);
    setFeedbackToast(false);
    setMenuOpen(false);
    setWorkspaceOpen(false);
    // Wave 55: do NOT close the welcome walkthrough here — it is
    // device-level (localStorage seen flag), and this clear runs
    // on every signed-out load, which silently killed the
    // new-account popup before it could be read.
    // Session-only wizard / routing flags, so the next sign-in in
    // this tab starts clean (a stale dismissal would hide the
    // wizard from a different account).
    setOnboardingDismissed(false);
    setFreeWelcomeDismissed(false);
    setForceShowOnboarding(false);
    setWizardResumeStep(null);
    setSchoolDetectionSettled(false);
    // Back to the landing view: the generate tab with no guide.
    // Wave 31 Job E — ONLY on a genuine sign-out (this tab saw a
    // session user). On a fresh signed-out load there is no
    // previous user's section to return to — it is already
    // "generate" — except when the /?imported= handoff effect
    // already ran: it navigated to the homework / video-studio
    // section, and an unconditional reset here (from the duplicate
    // refreshAuth on mount, or an init-time SIGNED_OUT echo)
    // silently destroys that navigation with no recovery — the
    // one-shot handoff is already consumed and deleted. The
    // Dec 10 re-test's homework route lost exactly this race
    // (guide / flashcards / video won the timing that day).
    if (shouldResetLandingViewOnSessionLoss(opts?.hadSignedInUser)) {
      setSection("generate");
      setResultView("guide");
    }
  }

  useEffect(() => {
    refreshAuth();
    const sb = getSupabase();
    if (!sb) return;
    // Wave 37 Job B — the auth listener records NO routing
    // state. It used to arm a once-per-sign-in portal-landing
    // flag on a genuine SIGNED_IN (with recovery-echo
    // discrimination); that flag plus a late detection result
    // could still navigate after the user closed the post-sign-in
    // modal on a first sign-in. With the flag gone, every event
    // here only refreshes auth (plus the sign-out cleanup below),
    // and the portal is reached only by an explicit link click.
    const { data: listener } = sb.auth.onAuthStateChange((event, session) => {
      void session;
      if (event === "SIGNED_OUT") {
        // Wave 29 Job A — a stale just-signed-up id must never
        // survive into the next account on this device.
        setSignedUpUserId(null);
        // Wave 13 Fix 4 — clear the previous user's guide and
        // per-user state SYNCHRONOUSLY, in the event itself, before
        // refreshAuth's async session read: the guide must vanish
        // the moment the session ends, not after an await.
        // Wave 23 Job D — a SIGNED_OUT event is not always a
        // sign-out: client init can emit it for a stale stored
        // session this tab never used (a failed token refresh on
        // a fresh load). The pending /?role= handoff belongs to
        // an account that does not exist yet, so it goes only
        // when this tab actually saw a session user
        // (hadSignedInUserRef) — the genuine sign-out case, where
        // it must not leak into the next account on this device.
        // The old code passed hadSignedInUser: true
        // unconditionally, so an init-time SIGNED_OUT deleted the
        // handoff before the confirmation reload's wizard could
        // read it. The in-memory trialRole goes with a genuine
        // sign-out too, so a later account in this tab never
        // inherits the stale role through the wizard's
        // initialRole prop. Reset the ref first: the sign-out is
        // handled here, so the refreshAuth() below must not
        // re-run the clear on a stale "a user was signed in" flag.
        const hadSignedInUser = hadSignedInUserRef.current;
        hadSignedInUserRef.current = false;
        clearSignedInClientState({ hadSignedInUser });
        if (hadSignedInUser) setTrialRole(null);
        // Wave 19 Job C — the unattributed guest buckets go too,
        // and ONLY here (a real sign-out transition, never a plain
        // page load while signed out — that would wipe a guest's
        // own progress on every reload). The shared activity key
        // holds whatever the last signed-out session earned,
        // including pre-per-user-key activity, so without this the
        // signed-out home showed the previous account's coins/streak
        // and checked checklist items; the shared Brain-Saver
        // opt-in key did the same for its checkbox. Signed-in
        // state lives under per-user keys and is untouched.
        clearGuestActivity();
        clearGuestPetEgg();
        clearGuestBrainSaverOptIn();
      }
      refreshAuth();
    });
    return () => listener.subscription.unsubscribe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Wave 12 Fix 4 — /?role=<role> trial deep link from the
  // schools-partner trial page for a SIGNED-OUT visitor.
  // Signed-in visitors keep the current behaviour (no modal —
  // the wizard's own ?role= deep link jumps to the code step
  // once it mounts). The role is validated by
  // roleFromQueryParam (only the four exact roles count;
  // anything else is ignored, never rendered). The param is
  // stripped from the URL as the wizard opens, so a reload does
  // not re-open it; the role survives in trialRole state and
  // reaches the wizard through its initialRole prop.
  //
  // Wave 25 Job C — the signed-out visitor NO LONGER gets the
  // generic make-an-account modal first: the Dec 9 re-test
  // found /?role=teacher and /?role=student opening that signup
  // form ("after creating your account, you'll enter the school
  // code") instead of the code step directly. The wizard now
  // opens FIRST, directly on the code step, in pre-auth mode —
  // the code check needs no session
  // (/api/onboarding/verify-role-code runs through the anon
  // client), so the code verifies first and the account is
  // created second. On a verified code the wizard saves the
  // verified-code handoff and the page opens the signup modal;
  // after account creation the wizard mounts again with the
  // code pre-filled from that handoff, the role preselected,
  // and "← Pick a different role" present — the post-sign-up
  // landing the Dec 9 re-test already confirmed works.
  //
  // Wave 16 Job D(b): the role ALSO survives in localStorage
  // (saveTrialRoleLocally) — the in-memory copy dies on the
  // email-confirmation reload that follows sign-up. Wave 18 Job
  // B: the stored copy is NOT consumed when the wizard applies
  // it — the wizard remounts during the confirmation-reload
  // sign-in burst (refreshAuth lands fresh onboardingState
  // objects and every detection re-run unmounts it), so a copy
  // consumed by the first mount was gone for the remount and
  // the roles step showed all four cards plain (Dec 8 re-test).
  // The copy survives remounts and is cleared only when the
  // handoff resolves (role picked, individual chosen, code
  // verified, Scholar redeemed, wizard done/skipped).
  //
  // Wave 33 Job D — the param stash is SYNCHRONOUS now: the old
  // effect awaited sb.auth.getSession() before it even read the
  // param, so on a cold preview / stale stored session the role
  // landed only after the visitor had already acted — the Dec
  // 10 re-test's (4): signed-out /?role=teacher showed the
  // plain home, "Make an account" opened the plain signup form,
  // and the role only surfaced ~2min later in the post-sign-up
  // wizard (by which time no code had ever been verified, so
  // the code box was empty and the "already checked" notice
  // never appeared). The stash below runs on mount with no
  // await; the session-dependent half (restore the handoffs,
  // open the pre-auth wizard) runs in the authSettled effect
  // below, keyed on the page's own auth state.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const linked = roleFromQueryParam(
      new URLSearchParams(window.location.search).get("role"),
    );
    if (!linked) return;
    // A fresh deep link this load: the pre-auth wizard may
    // auto-open for it (see the effect below).
    roleParamFreshRef.current = true;
    setTrialRole(linked);
    saveTrialRoleLocally(onboardingLocalStorage(), linked);
    try {
      window.history.replaceState(
        null,
        "",
        urlWithoutQueryParam(window.location.href, "role"),
      );
    } catch {
      // The param stays — worst case a reload re-opens the
      // wizard, never a broken page.
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Wave 33 Job D — once the session is known, restore the
  // /?role= handoffs into page state and open the pre-auth
  // wizard for a signed-out visitor. Signed-in: the stored
  // copies are what the post-sign-up wizard reads after the
  // email-confirmation reload (Wave 23 Job D — the in-memory
  // copies died in the reload), so they are restored into the
  // initialRole / verifiedTrialCode props here. Signed-out:
  // the same restore feeds the signup modal's notices ("You're
  // signing up as a Teacher", "your school code … is already
  // checked") — which the Dec 10 re-test never observed,
  // because the verified code lived only in React state and
  // died in the reload. The pre-auth wizard opens only for a
  // fresh param this load, or for a restored verified code (a
  // code-first flow already in progress) — a merely restored
  // trial role (an abandoned link click) only stashes the role,
  // it never pops the wizard open on a plain home visit. And
  // it never opens over the signup modal, or after it resolved
  // (verified / skipped).
  useEffect(() => {
    if (!authSettled) return;
    if (trialRole === null) {
      const stored = readTrialRoleLocally(onboardingLocalStorage());
      if (stored) setTrialRole(stored);
    }
    if (verifiedTrialCode === null) {
      const storedCode = readVerifiedTrialCodeLocally(
        onboardingLocalStorage(),
      );
      if (storedCode) setVerifiedTrialCode(storedCode);
    }
    if (user !== null) return;
    if (authOpen) return;
    if (preAuthWizardOpen || preAuthWizardResolvedRef.current) return;
    if (trialRole === null) return;
    if (!roleParamFreshRef.current && verifiedTrialCode === null) return;
    setPreAuthWizardOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    authSettled,
    user,
    trialRole,
    verifiedTrialCode,
    preAuthWizardOpen,
    authOpen,
  ]);

  // Onboarding wizard loader (Wave 8): resolve Worker B's
  // components/OnboardingWizard lazily, once. The specifier is
  // built at runtime so a not-yet-landed module rejects the import
  // instead of breaking the build — caught below, the wizard
  // simply stays unmounted until the file exists and the app
  // rebuilds. The `// @ts-expect-error` is NOT used: a template
  // import expression types as Promise<any>, so tsc passes with
  // or without the file present.
  useEffect(() => {
    let cancelled = false;
    void import(`@/components/${"OnboardingWizard"}`)
      .then((m) => {
        if (!cancelled && m?.default) {
          setOnboardingWizard(
            () =>
              m.default as ComponentType<{
                email: string | null;
                initialRole?: OnboardingRole;
                onDone: () => void;
                onSkip: () => void;
              }>,
          );
        }
      })
      .catch(() => {
        // OnboardingWizard hasn't landed yet — nothing mounts.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Scholar status for the navbar Upgrade button (Wave 8): the
  // page previously never knew the plan client-side — the Account
  // modal always shows the upgrade button and the limit banners
  // only appear after a 429. This reads the signed-in user's OWN
  // subscriptions row, the same source lib/planServer.ts resolves
  // from server-side (migration 0027 RLS: users read their own
  // row; an active/trialing Scholar row wins). No row, or any
  // error, means Free — never a wrong "Scholar". Wave 14 Job 1:
  // planVersion (bumped by refreshAuth) re-runs this after a plan
  // change, so a Scholar code redemption hides the Upgrade button
  // without a reload.
  useEffect(() => {
    if (!user?.id) {
      setIsScholar(null);
      return;
    }
    const userId = user.id;
    let cancelled = false;
    void (async () => {
      const sb = getSupabase();
      if (!sb) {
        if (!cancelled) setIsScholar(false);
        return;
      }
      const { data, error } = await sb
        .from("subscriptions")
        .select("plan, status, ends_at")
        .eq("user_id", userId)
        .maybeSingle();
      if (cancelled) return;
      if (error || !data) {
        setIsScholar(false);
        return;
      }
      const row = data as { plan?: string; status?: string; ends_at?: string | null };
      // Wave 45: a Family subscription is paid too — the Free
      // pill/nav/Upgrade button must hide for family accounts.
      setIsScholar(
        (row.plan === "scholar" || row.plan === "family") &&
          (row.status === "active" || row.status === "trialing") &&
          // Wave 62: an expired referral week is Free again.
          !(row.ends_at && new Date(row.ends_at).getTime() <= Date.now()),
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [user?.id, planVersion]);

  // School Plan detection (Batch 2 integration point, Dec 5 wiring):
  // POST /api/school/detect is the source of truth — the server does
  // the multi-domain lookup with the caller's token and returns the
  // role + membership + route. The client-side lookup below it is
  // ONLY a fallback for when the API call itself fails (network /
  // 500); it behaves exactly as the old effect did. This effect runs
  // on every sign-in AND sign-up (onAuthStateChange → refreshAuth →
  // setUser), so both paths are covered in this one place.
  // Wave 37 Job B — detection NEVER navigates: a teacher/admin
  // route from the detect result only records membership state
  // (role, pending, school name) for the badge/modal; the portal
  // is reached solely by an explicit portal-link click, so
  // closing a modal can never redirect, first sign-in or later.
  // Wave 12 Fix 1: NOBODY joins a school here any more — no
  // auto-join by email domain, ever. A membership is created only
  // by the wizard's verified-code school path (components/
  // OnboardingWizard.tsx) or an explicit join in /school-admin.
  // Detection is read-only: it checks for an EXISTING membership
  // and otherwise waits for the wizard choice.
  useEffect(() => {
    let cancelled = false;
    // Wave 11: the onboarding choice is not loaded yet — detection
    // cannot decide anything, and must NOT settle: the wizard gate
    // waits on schoolDetectionSettled, and settling now would let
    // the wizard mount (or a school home flash) before the choice
    // is known. refreshAuth sets the state and this effect re-runs.
    // Note the early return happens before the settled flag is
    // touched, so a not-yet-loaded state never counts as decided.
    if (onboardingState === undefined) return;
    // Wave 8: a new detection run re-opens the onboarding question
    // — the wizard stays unmounted until this run settles and the
    // admin decision below is known.
    setSchoolDetectionSettled(false);
    // Wave 12 Fix 7: the approved-membership flag is re-derived
    // every run, never carried across users or runs.
    setHasApprovedMembership(false);
    // Wave 33 Job D — the membership determination is re-derived
    // every run too (see the membershipDetermined state): a run
    // that ends without determining the membership must not keep
    // the previous run's "determined".
    setMembershipDetermined(false);
    // Wave 27 Job C — same for the membership role / school name
    // (see the state comment): a run that ends without a
    // membership must not keep the previous run's admin role on
    // the version badge.
    setMembershipRole(null);
    setPendingMembership(null);
    setMembershipSchoolName(null);
    // Wave 15 Job 1: the wizard's verified-school hint is
    // re-derived every run too — a stale school name must never
    // survive into another user's wizard.
    setWizardSchoolHint(null);
    const clearSchool = () => {
      if (cancelled) return;
      setMatchedSchool(null);
      setSchoolTasks([]);
      setSchoolTasksLoading(false);
      setSchoolProgressByTask({});
      setSchoolFeedbackByTask({});
      setSchoolSquads([]);
    };
    // Load the student version's tasks / progress / feedback / squads
    // for a matched school. Shared by the API path and the fallback.
    const loadStudentSchool = async (school: RegisteredSchool, userId: string) => {
      setMatchedSchool(school);
      // Wave 33 Job F — the task list is unknown until this load
      // lands: the flag is set here (before the first await) and
      // cleared in the finally, so the panel shows "Loading your
      // tasks…" instead of the false empty state, and a throw
      // mid-load never strands it on "Loading…".
      setSchoolTasksLoading(true);
      try {
        const tasks = await listSchoolTasks(school.id);
        if (cancelled) return;
        setSchoolTasks(tasks);
        const progress: Record<string, TaskProgress | undefined> = {};
        const feedback: Record<string, SchoolFeedback[]> = {};
        for (const task of tasks) {
          const rows = await listTaskProgress(task.id);
          const mine = rows.find((r) => r.user_id === userId);
          if (mine) progress[task.id] = mine;
          feedback[task.id] = await listTaskFeedback(task.id);
        }
        if (cancelled) return;
        setSchoolProgressByTask(progress);
        setSchoolFeedbackByTask(feedback);
        setSchoolSquads(await listStudySquads(school.id));
      } finally {
        if (!cancelled) setSchoolTasksLoading(false);
      }
    };
    // Wave 11: the stored onboarding choice decides the source
    // (lib/onboarding.ts resolveSchoolDetectionSource) — a
    // completed individual choice never reaches the domain match,
    // and a completed school choice loads THAT school.
    // Wave 12 Fix 1 (self-heal): an individual-complete account
    // must hold no school memberships — domain detection used to
    // create them at sign-up, and Wave 11 only hid the display.
    // Delete any stray rows with the user's own token (RLS
    // "School admins remove memberships" permits delete where
    // auth.uid() = user_id). Best-effort and never blocking: a
    // failed heal leaves the rows for the next sign-in, and the
    // home still shows the individual home either way. Only
    // individual-complete accounts are healed — the helper
    // returns [] for school accounts and incomplete onboarding.
    const healStrayMemberships = async (userId: string) => {
      try {
        const sb = getSupabase();
        if (!sb) return;
        const { data, error } = await sb
          .from("school_memberships")
          .select("id, school_id")
          .eq("user_id", userId);
        if (error || !data) return;
        const ids = strayMembershipIdsForIndividual(
          {
            completed: onboardingState?.completed ?? null,
            schoolId: onboardingState?.schoolId ?? null,
          },
          data as Array<{ id: string; school_id: string }>
        );
        if (cancelled || ids.length === 0) return;
        await sb.from("school_memberships").delete().in("id", ids);
      } catch {
        // Best-effort: see the comment above.
      }
    };
    const detectionSource = resolveSchoolDetectionSource({
      onboardingState,
      userEmail: user?.email ?? null,
    });
    (async () => {
      // Completed onboarding as an individual learner: the choice
      // wins over any domain match — never call /api/school/detect,
      // never auto-join, never load a school home. The finally
      // below still settles, so the wizard gate can evaluate (it
      // stays hidden: onboarding is completed).
      if (detectionSource.kind === "individual") {
        clearSchool();
        // Wave 33 Job D — an individual-complete account holds no
        // school membership by definition: the membership is
        // determined (none), so the version may settle from the
        // decided setup instead of loading forever.
        setMembershipDetermined(true);
        // Wave 12 Fix 1: heal any membership rows domain
        // detection created for this account before the fix.
        if (user?.id) void healStrayMemberships(user.id);
        return;
      }
      if (!user?.email) {
        clearSchool();
        // Wave 33 Job D — no email, no lookup possible: the
        // membership is determined (none).
        setMembershipDetermined(true);
        return;
      }
      const sb = getSupabase();
      const session = sb ? (await sb.auth.getSession()).data.session : null;
      const token = session?.access_token ?? null;
      // Wave 32 Job F — early school panel (F4): a student whose
      // onboarding already recorded a school does not wait for the
      // /api/school/detect round trip to see the school panel —
      // the panel ("StudySMART × Test School — School Plan
      // Active") was missing on home loads where the detect fetch
      // cold-started, and only appeared after a reload (warm
      // fetch). The school is already known from the onboarding
      // columns, so load it by id NOW, in parallel with the detect
      // fetch below: one direct read, and the panel renders as
      // soon as it lands. The same access rule as the normal path
      // applies (plan must be active — an expired plan loads
      // nothing), and the gate is the pure earlyPanelSchoolId
      // helper (completed school onboarding, student role or none
      // recorded): non-student roles never get the student panel,
      // and an incomplete onboarding never loads a school before
      // the wizard's choice. The detect fetch below still runs
      // for routing / flags, and its loadStudentSchool still
      // fills in the tasks — this only moves the panel's school
      // earlier, and it loads the same school the settled path
      // would, so it can never show a school the settled path
      // would not. Fire-and-forget with the run's cancelled flag:
      // a superseded run never sets state.
      const panelSchoolId = earlyPanelSchoolId(onboardingState);
      if (panelSchoolId) {
        void findSchoolById(panelSchoolId, token)
          .then((school) => {
            if (cancelled || !school) return;
            if (!isSchoolPlanActive(school)) return;
            setMatchedSchool(school);
          })
          .catch(() => {
            // The detect fetch below is the fallback — a failed
            // early load never blocks the panel, it just arrives
            // with the settled path instead.
          });
      }
      // Wave 37 Job B — early membership read (record-only): a
      // user whose onboarding recorded a school + non-student role
      // gets their membership determined before the
      // /api/school/detect round trip (which cold-starts on the
      // preview deployment), so the version/badge and the pending
      // waiting state settle early. This NEVER navigates — the
      // fast-path portal push that used to live here is removed;
      // the portal is an explicit link click only. Detection
      // still runs below and re-records the same state.
      if (
        detectionSource.kind === "onboarded-school" &&
        user?.id &&
        detectionSource.role !== null &&
        detectionSource.role !== "student"
      ) {
        const existing = await getMySchoolMembership(
          detectionSource.schoolId,
          user.id,
          token,
        );
        if (cancelled) return;
        // Wave 33 Job D — the membership read completed: the role
        // is determined (an approved row, a pending / rejected
        // row, or no row at all), so the version may resolve from
        // it at once instead of waiting for the detect fetch.
        setMembershipDetermined(true);
        // Wave 27 Job C — record the approved membership role for
        // the version badge / Account modal (approved only — a
        // pending or rejected membership grants no school access
        // yet). Wave 33 Job F — the approved-membership flag too.
        if (existing && isApprovedMembershipStatus(existing.status) && existing.role) {
          setMembershipRole(existing.role);
          setHasApprovedMembership(true);
        }
        // Wave 35 Job B — record a pending request (waiting
        // message + standard version, not Teacher, no portal
        // landing — the user stays home until approved).
        if (existing && existing.status === "pending" && existing.role) {
          setPendingMembership({
            role: existing.role,
            schoolName: null,
          });
        }
      }
      // Primary path: server-side detection (multi-domain aware).
      // An onboarded-school user passes the school they joined
      // with, so the server loads that school, not the domain match.
      try {
        const res = await fetch("/api/school/detect", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: user.email,
            userId: user.id,
            accessToken: token,
            ...(detectionSource.kind === "onboarded-school"
              ? {
                  schoolId: detectionSource.schoolId,
                  onboardingRole: detectionSource.role,
                }
              : {}),
          }),
        });
        if (!res.ok) throw new Error(`school detect ${res.status}`);
        const api = (await res.json()) as SchoolDetectResult;
        if (cancelled) return;
        // Wave 33 Job D — the server has answered: whether this
        // user holds a membership is now definitive
        // (api.hasMembership), so the membership is determined
        // and the version may settle. A malformed answer (no
        // boolean) leaves it undetermined — the version stays
        // loading rather than guessing from the mirror.
        if (typeof api.hasMembership === "boolean") {
          setMembershipDetermined(true);
        }
        // Wave 33 Job F — record an APPROVED membership HERE, for
        // EVERY role, the moment the detect result lands — not only
        // in the /school-admin branch below. The banner / wizard /
        // version gates read hasApprovedMembership, and students
        // never take the admin branch, so an approved student whose
        // school never loads (waiting-for-choice with a missed
        // membership read, a failed detect, an inactive plan) kept
        // seeing the "Your setup isn't finished yet" nudge despite
        // being an approved member (Dec 10 re-test, signup68).
        // Approved-only (isApprovedMembershipStatus): a pending or
        // rejected membership grants no school access yet. This is
        // the same rule the admin branch used to apply on its own —
        // that branch's set is now redundant and removed.
        if (isApprovedMembershipStatus(api.membershipStatus)) {
          setHasApprovedMembership(true);
        }
        // Wave 27 Job C — record the APPROVED membership role for
        // the version badge / Account modal / Plan line: the
        // onboarding columns can be null for an approved member
        // (the School Admin who created the school — registerSchool
        // writes school_memberships, never the onboarding columns),
        // and this is the per-account source that saves the badge
        // from the device mirror. Pending / rejected memberships
        // are NOT recorded: the member has no school access yet,
        // so the onboarding role (or the individual default) is
        // the honest version until approval lands. A matched user
        // with no membership reports the onboarding role as
        // api.role — that source already feeds the badge through
        // onboardingState, so it needs no second copy here.
        if (
          api.hasMembership &&
          api.membershipStatus === "approved" &&
          api.role
        ) {
          setMembershipRole(api.role);
        }
        // Wave 35 Job B — record a pending membership the same
        // way (see pendingMembership): the waiting message and
        // the not-Teacher version read from here.
        if (
          api.hasMembership &&
          api.membershipStatus === "pending" &&
          api.role
        ) {
          setPendingMembership({
            role: api.role,
            schoolName: api.school?.name ?? null,
          });
        }
        if (!api.matched || !api.school) {
          clearSchool();
          return;
        }
        // Wave 12 Fix 1 + Fix 6: onboarding is incomplete and this
        // user holds no membership yet — wait for the wizard
        // choice. Do NOT join, do NOT load the school, do NOT show
        // the school banner: the wizard mounts once this run
        // settles, and the choice comes from the user, never from
        // their email domain. A user WITH a membership falls
        // through to the normal handling below (legacy A/B/C keep
        // working — the detect call above is read-only).
        if (shouldWaitForWizardChoice(detectionSource, api.hasMembership)) {
          // Wave 15 Job 1: detection matched a VERIFIED ACTIVE
          // school (the route only returns matched schools with an
          // active plan) but this user holds no membership yet —
          // the wizard names it on the ask step so the school path
          // is pre-selected, not guessed. The user still chooses;
          // No goes to Free (with the banner).
          if (api.school) setWizardSchoolHint(api.school.name);
          clearSchool();
          return;
        }
        if (api.route.startsWith("/school-admin")) {
          clearSchool();
          // Wave 12 Fix 7 / Wave 27 Job C: teachers/admins never
          // match a school on the Hub (clearSchool above), so the
          // school name for the Account modal's School Plan line
          // comes from here, not matchedSchool — a School Plan
          // account must never be presented as Free. Only for an
          // approved membership: the name is the plan holder, not
          // a domain guess. The approved-membership flag itself is
          // recorded for every role from the detect result above
          // (Wave 33 Job F), not in this branch.
          if (api.hasMembership && api.membershipStatus === "approved") {
            if (api.school) setMembershipSchoolName(api.school.name);
          }
          // Wave 37 Job B — a portal route records state only
          // (above); it NEVER navigates. Approved teacher/admin
          // and pending teacher alike stay home until they click
          // the explicit portal link.
          return;
        }
        if (api.route === "standard") {
          clearSchool();
          return;
        }
        // Student route: load the school the user already belongs
        // to. Wave 12 Fix 1: NO auto-join here any more — the
        // membership was created by the wizard's verified-code
        // school path (or an explicit join). A waiting-for-choice
        // user only reaches this line with an existing membership
        // (see the gate above); an onboarded-school user verified
        // a code, so their school loads even if the wizard's join
        // failed — the row is missing, not the entitlement.
        await loadStudentSchool(api.school, user.id);
        return;
      } catch {
        // API unreachable — fall through to the client-side
        // fallback below (record-only, like every detection path:
        // teachers/admins stay on the Hub and reach the portal by
        // its explicit link).
      }
      // FALLBACK (client-side detection, pre-Dec-5 behavior): only
      // used when the API call itself failed. Teachers/admins stay
      // on the standard Hub here, as on every detection path.
      // Wave 11: an onboarded-school user falls back to the school
      // they joined with (by id), not the domain match — their
      // email domain may not match their school at all. Students
      // only here, same as the domain fallback below.
      if (detectionSource.kind === "onboarded-school") {
        const school = await findSchoolById(
          detectionSource.schoolId,
          token
        );
        if (cancelled) return;
        if (!school) {
          clearSchool();
          return;
        }
        // Wave 15 Job 1 — ACCESS SECURITY RULE (fallback path):
        // an onboarded school whose plan is no longer active
        // (expired pilot, lapsed subscription) loads nothing.
        if (!isSchoolPlanActive(school)) {
          clearSchool();
          return;
        }
        const membership = await getMySchoolMembership(
          school.id,
          user.id,
          token
        );
        if (cancelled) return;
        // Wave 33 Job D — the membership read completed (a row or
        // no row — the school lookup just above already proved
        // the token and the connection): the membership is
        // determined and the version may settle.
        setMembershipDetermined(true);
        // Wave 27 Job C — approved membership role for the version
        // badge / Account modal (fallback path; same approved-only
        // rule as the API path above). Wave 33 Job F — the
        // approved-membership flag too (see the API path).
        if (membership && isApprovedMembershipStatus(membership.status) && membership.role) {
          setMembershipRole(membership.role);
          setMembershipSchoolName(school.name);
          setHasApprovedMembership(true);
        }
        if (membership && membership.status === "pending" && membership.role) {
          setPendingMembership({ role: membership.role, schoolName: school.name });
        }
        if (
          effectiveSchoolRole(
            membership?.role ?? null,
            detectionSource.role
          ) !== "student"
        ) {
          clearSchool();
          return;
        }
        await loadStudentSchool(school, user.id);
        return;
      }
      const school = await findSchoolByEmail(user.email, token);
      if (cancelled) return;
      if (!school) {
        clearSchool();
        return;
      }
      // Wave 15 Job 1 — ACCESS SECURITY RULE (fallback path): a
      // domain match on a school whose plan is not active loads
      // nothing — the email domain alone never grants school access.
      if (!isSchoolPlanActive(school)) {
        clearSchool();
        return;
      }
      const membership = await getMySchoolMembership(school.id, user.id, token);
      if (cancelled) return;
      // Wave 33 Job D — the membership read completed (a row or
      // no row — the school lookup just above already proved the
      // token and the connection): the membership is determined
      // and the version may settle.
      setMembershipDetermined(true);
      // Wave 12 Fix 1 + Fix 6: the fallback used to load the
      // school home for any domain match, membership or not —
      // that showed the school banner to a user who had not
      // chosen a school. Only an EXISTING membership loads here
      // now (a waiting user without one waits for the wizard).
      if (!membership) {
        clearSchool();
        return;
      }
      // Wave 27 Job C — approved membership role for the version
      // badge / Account modal (fallback path; same approved-only
      // rule as the API path above). A student member's school
      // name comes from matchedSchool via loadStudentSchool
      // below; a non-student member's comes from here. Wave 33
      // Job F — the approved-membership flag too (see the API path).
      if (membership.status === "pending" && membership.role) {
        setPendingMembership({ role: membership.role, schoolName: school.name });
      }
      if (isApprovedMembershipStatus(membership.status) && membership.role) {
        setMembershipRole(membership.role);
        setHasApprovedMembership(true);
        if (membership.role !== "student") {
          setMembershipSchoolName(school.name);
        }
      }
      const access = detectSchoolAccess(user.email, [school], membership?.role ?? null);
      if (!access.matched || access.role !== "student") {
        clearSchool();
        return;
      }
      await loadStudentSchool(school, user.id);
    })()
      .catch(() => {
        // The fallback path above already degrades to clearSchool /
        // the client-side lookup; a throw here only means detection
        // never settled the school — the finally below still runs.
      })
      .finally(() => {
        // Wave 8: detection has decided this user's route, whatever
        // it was — the wizard gate may now evaluate.
        if (!cancelled) setSchoolDetectionSettled(true);
      });
    return () => {
      cancelled = true;
    };
    // Wave 11: the effect re-runs when the onboarding choice loads
    // or changes (undefined → null/object) — the choice decides
    // the detection source, so the effect must see it.
    // Wave 31 Job F — VALUE deps, not object deps: refreshAuth
    // lands a FRESH onboardingState object (and a fresh user
    // object from getSession) on EVERY call, and sign-up runs
    // refreshAuth two or three times (the SIGNED_IN echo plus
    // onAuthChanged). With `[user, onboardingState]` each landing
    // restarted detection — resetting schoolDetectionSettled and
    // cancelling the in-flight /api/school/detect fetch — so the
    // wizard waited for the LAST run's cold fetch instead of the
    // first, which is why signup53/54/57 needed a reload for the
    // wizard to appear (Dec 10 combined re-test). The effect body
    // only reads the user id + email and the onboarding values
    // (completed / schoolId / role), so those values are the deps:
    // identical values never restart a run, a real change still
    // does. The two boolean deps are the tri-state itself:
    // `onboardingState?.completed` is undefined for BOTH the
    // not-loaded (undefined) and the loaded-but-empty (null)
    // states, so without them an undefined → null transition (a
    // failed or empty onboarding read) would never re-run
    // detection and the wizard would never mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    user?.id,
    user?.email,
    onboardingState === undefined,
    onboardingState === null,
    onboardingState?.completed,
    onboardingState?.schoolId,
    onboardingState?.role,
  ]);

  // Re-load the student's school tasks whenever the My Tasks
  // section is opened (Dec 5 fix): tasks are first loaded at
  // sign-in, but a teacher can assign work after that — opening
  // the section re-reads school_tasks + progress so newly
  // assigned work shows up without a full page reload. Mirrors
  // loadStudentSchool above (tasks + progress + feedback only;
  // squads rarely change and stay as loaded at sign-in).
  const refreshSchoolTasks = useCallback(async () => {
    if (!matchedSchool || !user) return;
    const tasks = await listSchoolTasks(matchedSchool.id);
    const progress: Record<string, TaskProgress | undefined> = {};
    const feedback: Record<string, SchoolFeedback[]> = {};
    for (const task of tasks) {
      const rows = await listTaskProgress(task.id);
      const mine = rows.find((r) => r.user_id === user.id);
      if (mine) progress[task.id] = mine;
      feedback[task.id] = await listTaskFeedback(task.id);
    }
    setSchoolTasks(tasks);
    setSchoolProgressByTask(progress);
    setSchoolFeedbackByTask(feedback);
  }, [matchedSchool, user]);

  useEffect(() => {
    if (section !== "tasks") return;
    void refreshSchoolTasks();
  }, [section, refreshSchoolTasks]);

  // Keep the accepted-friends list loaded for Your Study Guides'
  // send-to-friend dropdown, even when the Friends section is not on screen.
  useEffect(() => {
    if (!user) {
      setFriends([]);
      return;
    }
    let cancelled = false;
    (async () => {
      const list = await listFriendships(user.id);
      const ids = list.flatMap((r) => [r.requester_id, r.addressee_id]);
      const found = await getProfilesByIds([...new Set(ids)]);
      const byId: Record<string, Profile> = {};
      for (const p of found) byId[p.user_id] = p;
      if (cancelled) return;
      setFriends(
        list
          .filter((r) => r.status === "accepted")
          .map((r) => ({
            friendshipId: r.id,
            profile:
              byId[
                r.requester_id === user.id ? r.addressee_id : r.requester_id
              ] ?? null,
          }))
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [user]);

  useEffect(() => {
    const onScroll = () => setShowBackToTop(window.scrollY > 600);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  function readFileAsText(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve((reader.result as string) || "");
      reader.onerror = () => reject(new Error("Could not read file."));
      reader.readAsText(file);
    });
  }


  async function extractPdfText(file: File): Promise<string> {
    // pdfjs-dist is loaded in the browser only, on demand.
    const pdfjs = await import("pdfjs-dist");
    pdfjs.GlobalWorkerOptions.workerSrc = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${"6.5.438"}/build/pdf.worker.min.mjs`;
    const buffer = await file.arrayBuffer();
    const pdf = await pdfjs.getDocument({ data: buffer }).promise;
    const pages = Math.min(pdf.numPages, MAX_PDF_PAGES);
    const chunks: string[] = [];
    for (let i = 1; i <= pages; i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      chunks.push(
        content.items
          .map((item) => ("str" in item ? item.str : ""))
          .join(" ")
      );
    }
    return chunks.join("\n");
  }

  /** Upload .pdf / .txt / .md / .csv files and images. Text is extracted in
   *  the browser and appended to the notes at generate time; images keep the
   *  existing image path to Gemini. */
  async function handleUploadFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    setFileNotice(null);
    // Wave 38 Job C — no count cap and no total-size rejection:
    // every picked file is processed in a batch with progress;
    // images are compressed in the browser; a file that cannot
    // be read gets a plain per-file error (all of them shown,
    // none silently dropped).
    const incoming = Array.from(files);
    // Wave 41 Job A: compression budget scales with the whole batch
    // (already-staged + incoming images), so 100+ photos stage at a
    // bounded total size. See lib/imageBatch100.ts.
    const batchCount =
      images.length +
      incoming.filter(
        (f) =>
          /\.(png|jpe?g|webp|gif)$/.test(f.name.toLowerCase()) ||
          f.type.startsWith("image/"),
      ).length;
    const batchBlurWarnings: Array<{ name: string; message: string }> = [];
    const { values, errors } = await processFilesInBatch<File, UploadedFile>(
      incoming,
      async (file) => {
        const lower = file.name.toLowerCase();
        if (/\.(png|jpe?g|webp|gif)$/.test(lower) || file.type.startsWith("image/")) {
          const dataUrl = await resizeImageToDataUrl(
            file,
            batchCount,
            (assessment) => {
              if (assessment.warn && assessment.message) {
                batchBlurWarnings.push({
                  name: assessment.name,
                  message: assessment.message,
                });
              }
            }
          );
          return {
            value: { name: file.name, size: file.size, kind: "image" as const, dataUrl },
          };
        }
        if (/\.pdf$/.test(lower)) {
          const text = await extractPdfText(file);
          if (!text.trim()) {
            return {
              error: `Could not read any text from ${file.name} — it may be a scanned image PDF.`,
            };
          }
          return {
            value: {
              name: file.name,
              size: file.size,
              kind: "text" as const,
              text: text.slice(0, MAX_FILE_CHARS),
            },
          };
        }
        if (/\.(txt|md|csv)$/.test(lower)) {
          const text = await readFileAsText(file);
          return {
            value: {
              name: file.name,
              size: file.size,
              kind: "text" as const,
              text: text.slice(0, MAX_FILE_CHARS),
            },
          };
        }
        return {
          error: `${file.name} is not a supported file type. Upload .pdf, .txt, .md, .csv, or an image.`,
        };
      },
      setUploadProgress,
    );
    setUploadProgress(null);
    if (values.length > 0) {
      const newImages = values
        .filter((f) => f.kind === "image" && f.dataUrl)
        .map((f) => f.dataUrl as string);
      if (newImages.length > 0) setImages((prev) => [...prev, ...newImages]);
      setUploadedFiles((prev) => [...prev, ...values]);
    }
    if (batchBlurWarnings.length > 0) {
      setBlurWarnings((prev) => [...prev, ...batchBlurWarnings]);
    }
    const notice = batchErrorMessage(errors);
    if (notice) setFileNotice(notice);
  }

  function removeUploadedFile(index: number) {
    setUploadedFiles((prev) => {
      const removed = prev[index];
      if (removed?.kind === "image" && removed.dataUrl) {
        setImages((imgs) => imgs.filter((src) => src !== removed.dataUrl));
      }
      return prev.filter((_, i) => i !== index);
    });
  }

  const fileTextChars = uploadedFiles.reduce(
    (n, f) => n + (f.text?.length ?? 0),
    0
  );
  const combinedNotes = [
    inputText.trim(),
    ...uploadedFiles
      .filter((f) => f.kind === "text" && f.text?.trim())
      .map((f) => `--- From file: ${f.name} ---\n${f.text}`),
  ]
    .filter(Boolean)
    .join("\n\n");

  /**
   * Finishing sections (objectives, cheat sheet, applications, FAQ,
   * final review) arrive via /api/enrich AFTER the core guide lands —
   * see app/api/enrich/route.ts. This runs in the background: the
   * guide is already usable, and a slow or failed enrichment never
   * fails the generation. When the sections arrive they are merged
   * into the guide on screen — but only when that guide is still the
   * one showing (the merge checks object identity, so opening another
   * guide meanwhile never gets the wrong sections) — and, when the
   * guide was saved, into the saved row too, merged into the CURRENT
   * saved content so a Builder Bot edit made meanwhile is never
   * clobbered. The generation token drops the result when the student
   * has already generated a newer guide.
   *
   * The fetch retries transient failures (see lib/enrichGuide.ts):
   * a one-shot call that fails once used to lose the five sections
   * permanently and silently (live re-test 2026-11-26). Now a failed
   * run sets the status to "failed" and the guide view offers a
   * Retry button instead of leaving the sections out with no word.
   */
  async function enrichGuideInBackground(args: {
    notes: string;
    images: string[];
    generated: GenerateResult;
    savedId: string | null;
    generation: number;
    ageTier: string;
  }): Promise<GenerateResult | null> {
    lastEnrichInputRef.current = args;
    setEnrichmentStatus("pending");
    const enrichment = await requestEnrichment({
      text: args.notes,
      images: args.images,
      ageTier: args.ageTier,
      isStale: () => enrichmentTokenRef.current !== args.generation,
    });
    if (!enrichment) {
      // Stale (a newer guide was generated) or every retry failed.
      // Only show "failed" when this is still the current guide —
      // a stale result must stay silent.
      if (enrichmentTokenRef.current === args.generation)
        setEnrichmentStatus("failed");
      return null;
    }
    if (enrichmentTokenRef.current !== args.generation) return null;
    const fields: EnrichmentFields = {
      objectives: enrichment.objectives ?? [],
      cheatSheet: enrichment.cheatSheet,
      realWorldApplications: enrichment.realWorldApplications ?? [],
      faq: enrichment.faq ?? [],
      finalReview: enrichment.finalReview,
    };
    // The merged guide is built once, here, so the caller can chain
    // the question top-up on exactly the guide now on screen (the
    // final-review questions count toward the floor).
    //
    // Wave 16 Job C: the top-up now runs IN PARALLEL with
    // enrichment (see generate()), so the guide on screen may
    // already be the topped-up guide — a different object from
    // args.generated. The merge therefore matches on CONTENT
    // (title + study text), not object identity, and overlays the
    // finishing sections onto whatever the current guide is, so
    // the top-up's added questions survive. The generation token
    // above still keeps a late result off a newer guide.
    const sameGuide = (
      a: GenerateResult | null | undefined,
      b: GenerateResult
    ): boolean =>
      !!a && a.guideTitle === b.guideTitle && a.studyGuide === b.studyGuide;
    const merged: GenerateResult = { ...args.generated, ...fields };
    // Wave 19 Job A: name the growth, never silently. The merged
    // guide can carry more questions than the one first shown —
    // the final-review quiz (5–10 questions) arrives with the
    // finishing sections — so the count in "Topics to master"
    // rises after first render. The note states exactly what
    // arrived; the live total next to it shows the new number.
    // (The top-up's own growth already has its "Added questions"
    // banner, so this note only ever names enrichment growth.)
    const growth = describeQuestionGrowth(
      countGuideQuestions(args.generated),
      countGuideQuestions(merged),
    );
    if (growth) {
      setGrowthNote(
        `This guide grew after it first opened: ${growth} arrived with the finishing sections.`
      );
    }
    setResult((prev) => {
      if (!prev || !sameGuide(prev, args.generated)) return prev;
      return { ...prev, ...fields };
    });
    setEnrichmentStatus("done");
    if (args.savedId && user) {
      const current = await getGuideById(args.savedId);
      if (!current) return merged;
      const base = current.guide as unknown as GenerateResult;
      const savedMerged = { ...base, ...fields };
      await updateGuideContent({
        id: args.savedId,
        userId: user.id,
        guide: savedMerged as unknown as Record<string, unknown>,
        quiz: savedMerged.quiz,
      });
    }
    return merged;
  }

  /**
   * Client-side question top-up (Dec 5 fix): after a guide is
   * generated AND its finishing sections have landed, bring it up
   * to the 20-question floor in the background — no user click.
   * Runs outside the /api/generate wall clock, which is exactly
   * where the in-route pass is skipped (a thin guide's core pass
   * lands late). `base` is the enriched guide on screen; the loop
   * stops immediately if a newer guide was generated meanwhile, and
   * the result is only applied when the guide on screen is still
   * `base` — a Builder Bot edit made during the top-up is never
   * clobbered. The topped-up guide is re-saved when the guide was
   * saved. When the models do not answer, nothing is faked: the
   * thin-guide note stays and the status says so.
   *
   * Wave 18 Job C: returns the guide to show — the topped-up guide
   * when questions landed, `base` unchanged when nothing did, null
   * when a newer guide made this run stale — so generate() can
   * AWAIT the top-up and hold a thin guide's first render behind
   * the "Generating" popup until it reaches the floor. `onPopupTotal`
   * reports the live total to the popup while the first render is
   * held (the banner's own progress is not visible yet).
   *
   * Wave 20 Job B: `announceGrowth` — true when the guide is
   * already on screen (the parallel run, the second chance after
   * enrichment, the open-guide runs). Then added questions get
   * named in the emerald growth note, same as the enrichment
   * merge does: before this, a post-render top-up grew the total
   * with no emerald note at all, which is how the Dec 8 re-test
   * saw a guide grow with nothing said. False (the default) for
   * the held pre-render run — the first render is clean by design.
   */
  async function topUpGuideAfterGenerate(args: {
    base: GenerateResult;
    savedId: string | null;
    generation: number;
    onPopupTotal?: (total: number) => void;
    announceGrowth?: boolean;
  }): Promise<GenerateResult | null> {
    // One top-up at a time: the parallel run and the after-enrich
    // second chance used to race and discard each other.
    if (topUpRunningRef.current) return null;
    topUpRunningRef.current = true;
    try {
      return await topUpGuideAfterGenerateInner(args);
    } finally {
      topUpRunningRef.current = false;
    }
  }

  async function topUpGuideAfterGenerateInner(args: {
    base: GenerateResult;
    savedId: string | null;
    generation: number;
    onPopupTotal?: (total: number) => void;
    announceGrowth?: boolean;
  }): Promise<GenerateResult | null> {
    if (enrichmentTokenRef.current !== args.generation) return null;
    // Wave 35 Job A: 20 total with <20 auto-gradeable MCQs still
    // needs topping up, or the final test cannot reach 20.
    if (topUpMissing(args.base) === 0) {
      setTopUpStatus(null);
      return args.base;
    }
    setTopUpStatus({
      state: "running",
      total: countGuideQuestions(args.base).total,
    });
    const topped = await topUpGuideToFloor({
      guide: args.base as unknown as Record<string, unknown>,
      isStale: () => enrichmentTokenRef.current !== args.generation,
      onProgress: (total) => {
        if (enrichmentTokenRef.current === args.generation) {
          setTopUpStatus({ state: "running", total });
          args.onPopupTotal?.(total);
        }
      },
    });
    if (enrichmentTokenRef.current !== args.generation) return null;
    // Still the same guide on screen? Only then apply — otherwise
    // the student has moved on and this result belongs to the past.
    if (resultRef.current !== args.base) return null;
    if (topped.added > 0) {
      const next = topped.guide as unknown as GenerateResult;
      setResult(next);
      setTopUpStatus({
        state: topped.reachedFloor ? "done" : "failed",
        total: topped.total,
      });
      // Wave 20 Job B: name post-render growth in the emerald
      // note — the guide was already open, so the new questions
      // are never a silent change. (The held pre-render run passes
      // no announceGrowth, so the first render stays clean.)
      if (args.announceGrowth) {
        const growth = describeQuestionGrowth(
          countGuideQuestions(args.base),
          countGuideQuestions(next),
        );
        if (growth) {
          setGrowthNote(
            `This guide grew after it first opened: ${growth} arrived.`
          );
        }
      }
      if (args.savedId && user) {
        // Merge-save, not overwrite (Wave 16 Job C): the top-up
        // runs in parallel with enrichment, so the saved copy may
        // already carry the finishing sections — overwriting it
        // with the topped guide (built from the pre-enrichment
        // base) would delete them. Only the question-bearing
        // fields the top-up changed (quiz + modules) are overlaid
        // onto the saved copy; everything else is kept.
        const current = await getGuideById(args.savedId);
        const savedBase = (current?.guide ?? topped.guide) as unknown as GenerateResult;
        await updateGuideContent({
          id: args.savedId,
          userId: user.id,
          guide: { ...savedBase, quiz: next.quiz, modules: next.modules } as unknown as Record<string, unknown>,
          quiz: next.quiz,
        });
      }
      return next;
    } else {
      setTopUpStatus({ state: "failed", total: topped.total });
      return args.base;
    }
  }

  /** Manual "Generate more questions" — the same top-up loop, on
   *  demand, for a thin guide on screen (saved or not). The button
   *  sits next to the thin-guide note; one tap grows the guide to
   *  the floor when the providers answer, and says so honestly
   *  when they do not. */
  async function runTopUpNow() {
    const current = resultRef.current;
    if (!current || topUpStatus?.state === "running") return;
    if (topUpMissing(current) === 0) return;
    setTopUpStatus({
      state: "running",
      total: countGuideQuestions(current).total,
    });
    const topped = await topUpGuideToFloor({
      guide: current as unknown as Record<string, unknown>,
      isStale: () => resultRef.current !== current,
      onProgress: (total) => setTopUpStatus({ state: "running", total }),
    });
    if (resultRef.current !== current) return;
    if (topped.added > 0) {
      const next = topped.guide as unknown as GenerateResult;
      setResult(next);
      setTopUpStatus({
        state: topped.reachedFloor ? "done" : "failed",
        total: topped.total,
      });
      // Wave 20 Job B: a manual tap grows a guide that is already
      // open — name what arrived in the emerald note, same as the
      // enrichment merge and the automatic top-up runs.
      const growth = describeQuestionGrowth(
        countGuideQuestions(current),
        countGuideQuestions(next),
      );
      if (growth) {
        setGrowthNote(
          `This guide grew after it first opened: ${growth} arrived.`
        );
      }
      if (savedGuideId && user) {
        await updateGuideContent({
          id: savedGuideId,
          userId: user.id,
          guide: topped.guide,
          quiz: next.quiz,
        });
      }
    } else {
      setTopUpStatus({ state: "failed", total: topped.total });
    }
  }

  /** Re-run the finishing-sections fetch for the guide on screen —
   *  the Retry button shown when the background enrichment failed. */
  function retryEnrichment() {
    const last = lastEnrichInputRef.current;
    if (!last || enrichmentStatus === "pending") return;
    const generation = ++enrichmentTokenRef.current;
    void enrichGuideInBackground({ ...last, generation });
  }

  /** Demo pills (Dec 3 order, Study Hub): real topics that generate a
   *  REAL guide on demand via the provider chain — never premade
   *  content. The pill fills the topic and generates immediately. */
  const DEMO_PILLS = ["AP Bio: Cell Division", "World War II Timeline", "Algebra Quadratics"];
  async function runDemo(topic: string) {
    setInputText(topic);
    await generate(topic);
  }

  /** YouTube / Google Docs direct paste (Dec 1–3 mega-spec, item 20):
   *  /api/fetch-doc reads a public Doc's text or verifies a YouTube
   *  video's real title; the result is appended to the notes, and
   *  the note says honestly what was (and wasn't) fetched. */
  async function addLink() {
    const url = linkUrl.trim();
    if (!url || linkBusy) return;
    setLinkBusy(true);
    setLinkNote(null);
    try {
      const res = await fetch("/api/fetch-doc", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
      });
      const data = (await res.json()) as { source?: string; title?: string; text?: string; videoUrl?: string; note?: string; error?: string };
      if (!res.ok) throw new Error(data.error ?? "Couldn't read that link.");
      if (data.source === "google-docs" && data.text) {
        setInputText((prev) =>
          [prev.trim(), `--- From Google Doc: ${data.title} ---\n${data.text}`].filter(Boolean).join("\n\n")
        );
        setLinkNote(data.note ?? "Added the document's text to your notes.");
      } else if (data.source === "youtube") {
        setInputText((prev) =>
          [prev.trim(), `YouTube video: ${data.title} (${data.videoUrl})`].filter(Boolean).join("\n\n")
        );
        setLinkNote(data.note ?? "Added the video as a topic.");
      }
      setLinkUrl("");
    } catch (err) {
      setLinkNote(err instanceof Error ? err.message : "Couldn't read that link.");
    } finally {
      setLinkBusy(false);
    }
  }

  /**
   * Generate a guide from the notes (or the override) and save it
   * when signed in. Returns the saved guide row id, or null when
   * nothing was saved (signed out, or the run never produced a
   * guide) — the bookmarklet import flow uses it to remember which
   * guide this text already created, so a second import of the same
   * text reuses it instead of saving a duplicate (Wave 19 Job D).
   */
  async function generate(
    notesOverride?: string,
    opts?: { dedupeTopicWindowMs?: number }
  ): Promise<string | null> {
    const baseNotes = notesOverride ?? combinedNotes;
    if ((!baseNotes && images.length === 0) || generatingRef.current) return null;
    generatingRef.current = true;
    let notes = baseNotes;
    let effectiveImages = images;
    let includedNote: string | null = null;
    // Wave 42: the exact files this generation is built from, sent
    // as metadata so the guide's Sources list every photo (the
    // chunked path sends no images inline, so without this the
    // server recorded zero resources for a photo-built guide).
    let includedFiles = uploadedFiles.map((f) => ({
      name: f.name,
      kind: f.kind,
      size: f.size,
    }));
    setImageIncludedNote(null);
    // Wave 13 Fix 4 — the sign-out count at the start of this run:
    // if the user signs out while the stream is still awaiting,
    // the guide below must never land on the signed-out view.
    const signOutCountAtStart = signOutCountRef.current;
    setError(null);
    setLimitError(false);
    setLoading(true);
    // "Generating" popup: a fresh run starts at the first stage, with
    // a fresh clock, and the popup visible again even if the last run
    // was hidden.
    setGeneratingStage("providers");
    setGeneratingProgress(initialProgressState());
    setGeneratingStartedAt(Date.now());
    setGeneratingElapsedMs(0);
    setGeneratingPopupHidden(false);
    setPartialGuide(null);
    setResult(null);
    setGrowthNote(null);
    setSaveNote(null);
    setGuideFromCache(null);
    setSavedGuideId(null);
    try {
      // Wave 41 Job A — 100+ photos: a large set never rides inline in
      // one request (body limit) or one vision call (provider caps).
      // It is read in chunks first and the combined extracted text
      // feeds generation, so every photo contributes. Small sets keep
      // the direct inline path. No silent drops: the accounting copy
      // names any photo that could not be read.
      const staged = images.map((dataUrl, i) => ({
        name:
          uploadedFiles.find((f) => f.kind === "image" && f.dataUrl === dataUrl)
            ?.name ?? `Photo ${i + 1}`,
        dataUrl,
      }));
      if (needsChunkedExtraction(staged)) {
        setError(null);
        const extracted = await extractImagesInChunks(staged, {
          purpose: "notes",
          onProgress: setExtractionProgress,
        });
        setExtractionProgress(null);
        includedNote = includedImagesCopy(extracted.accounting);
        if (extracted.accounting.included === 0 && !baseNotes) {
          setError(includedImagesCopy(extracted.accounting));
          return null;
        }
        notes = [baseNotes, extracted.text]
          .filter(Boolean)
          .join("\n\n--- Read from your photos ---\n");
        effectiveImages = [];
        const unread = new Set(extracted.accounting.errors.map((e) => e.name));
        includedFiles = includedFiles.filter(
          (f) => f.kind !== "image" || !unread.has(f.name)
        );
      } else if (images.length > 0) {
        includedNote = includedImagesCopy({
          picked: images.length,
          included: images.length,
          errors: [],
        });
    }
      // Streamed generation: the route sends one event per real step
      // and ends with the finished guide. The bar moves only on
      // those events (see lib/generationProgress.ts); the stage
      // advances to "checking" when the core guide has actually
      // landed server-side — a real milestone the frontend can now
      // see, where before it could only guess from the response
      // arriving. Errors throw with the same messages as the old
      // fetch, so the catch below — and the error UI — are unchanged.
      let partialShown = false;
      const rawGenerated = (await streamGenerate({
        body: {
          text: notes,
          images: effectiveImages,
          files: includedFiles,
          includeQuiz,
          extractConcepts,
          educationLevel: educationLevel || undefined,
          testTiming: testTiming || undefined,
          studyHours: studyHours || undefined,
          ageTier: effectiveAgeTier,
        },
        onProgress: (event) => {
          setGeneratingProgress((prev) => applyProgressEvent(prev, event));
          // Wave 23 Job A — the `done` event carries the cache
          // outcome (lib/generationStream.ts forwards it now);
          // remember it so the guide view can show the "Loaded
          // from your saved guide" chip. Null = built fresh.
          if (event.type === "done") {
            setGuideFromCache(event.cache?.hit ?? null);
          }
          if (
            event.type === "attempt-succeeded" ||
            event.type === "checking" ||
            event.type === "repair-start" ||
            event.type === "repair-done"
          ) {
            setGeneratingStage("checking");
          }
        },
        onPartial: (guide) => {
          // Dec 23 speed-3: the core guide is USABLE now — show it
          // as the guide (not a preview card), clear the popup/pill,
          // and let top-up + finishing sections merge in behind it.
          const usable = guide as GenerateResult;
          partialShown = true;
          setPartialGuide(usable);
          resultRef.current = usable;
          setResult(usable);
          setSection("generate");
          setResultView("guide");
          setGeneratingPopupHidden(true);
          setLoading(false);
        },
      })) as GenerateResult;
      setPartialGuide(null);
      // Wave 13 Fix 4 — the session ended while this generation
      // was in flight: drop the result instead of showing the
      // previous user's guide to whoever is looking now. The
      // finally below still closes the "Generating" popup.
      if (signOutCountRef.current !== signOutCountAtStart) return null;
      // Attach the exact test date (when given) so the guide's
      // day-by-day plan can use the real calendar date instead of a
      // timing bucket. It is client-side metadata, like studyHours.
      const generated: GenerateResult = testDate ? { ...rawGenerated, testDate } : rawGenerated;
      notify("guide-ready", "Your study guide is ready", generated.guideTitle || "Tap to start studying.", "/#generate");
      if (includedNote) setImageIncludedNote(includedNote);
      // "Generating" popup: the core guide arrived — the request is no
      // longer waiting on providers; the guide is now being checked
      // (and saved, when signed in) before it is shown.
      setGeneratingStage("checking");
      // NOTE (Wave 18 Job C): the guide is NOT shown yet. A thin
      // core guide used to be put on screen immediately and topped
      // up in the background, so the first render showed "3 modules ·
      // 18 practice questions" with an "Adding more questions…"
      // note (Dec 8 re-test). The show-guide block below now runs
      // only after the save AND, when the guide is thin, after the
      // top-up has had its chance to reach the 20-question floor —
      // the "Generating" popup stays open meanwhile with live
      // top-up progress, so the first render is already complete.
      // Signed in? Save the guide to the account automatically.
      // Either way, the guide copy gets its error-tracking key: the saved
      // row id when it was saved, a content hash otherwise.
      let savedId: string | null = null;
      // Hoisted so the feedback prompt below can key on this guide:
      // the saved row id when signed in, a content hash otherwise.
      let guideKey: string;
      if (user) {
        const saved = await saveGuideToAccount({
          user,
          profile,
          topic: (inputText.trim() || generated.guideTitle || "Study guide").slice(0, 500),
          educationLevel,
          testTiming,
          guide: generated as unknown as Record<string, unknown>,
          quiz: generated.quiz,
          kind: "guide",
          ...(opts?.dedupeTopicWindowMs
            ? { dedupeTopicWindowMs: opts.dedupeTopicWindowMs }
            : {}),
        });
        // The saved row id powers the "Edit with Builder Bot" banner
        // shown right under a fresh guide.
        setSavedGuideId(saved?.id ?? null);
        savedId = saved?.id ?? null;
        setSaveNote(
          saved
            ? "Saved to Your Study Guides."
            : "Generated, but could not save it to your account."
        );
        guideKey = saved
          ? `guide:${saved.id}`
          : localGuideKey(
              generated.guideTitle ?? "Study guide",
              generated.studyGuide
            );
        setCurrentGuideId(guideKey);
        activity.recordGuideGenerated(
          (inputText.trim() || generated.guideTitle || "Study guide").slice(0, 500),
          saved?.id ?? null,
          guideKey
        );
      } else {
        guideKey = localGuideKey(
          generated.guideTitle ?? "Study guide",
          generated.studyGuide
        );
        setCurrentGuideId(guideKey);
        activity.recordGuideGenerated(
          (inputText.trim() || generated.guideTitle || "Study guide").slice(0, 500),
          null,
          guideKey
        );
      }
      // Dec 23 speed-3: NO held top-up. The Wave 18 held run made
      // a thin guide wait behind the popup for the whole top-up
      // (preview total 134s for a 10-question guide). The guide is
      // usable at core-landing; the retrying top-up and the
      // finishing sections run in parallel in the background and
      // merge in with honest progress ("Adding more questions…
      // 10/20"). The thin note stays until the floor is reached.
      const generation = ++enrichmentTokenRef.current;
      resultRef.current = generated;
      let guideToShow: GenerateResult = generated;
      guideToShow = sanitizeGuide(guideToShow as never) as typeof guideToShow;
      resultRef.current = guideToShow;
      setResult(guideToShow);
      if (!partialShown) {
        setAnswers({});
        setPracticeProgress({ answered: 0, correct: 0 });
        setCheckpointByModule({});
        setFinalReviewProgress({ answered: 0, correct: 0 });
        setCurveballAttempted({});
        setBestScores({});
        setCollapsedModules({});
        setActiveInlineSection("overview");
      }
      setSection("generate");
      setResultView("guide");
      setWorkspaceOpen(false);
      // Wave 93 milestone: guide finished (pacing-gated invite).
      fireInviteMilestone("guide-finished", guideKey);
      // Finishing sections (objectives, cheat sheet, FAQ, final
      // review) now arrive in the background via /api/enrich — the
      // core guide above is already showing and saved, so a slow
      // finishing pass can no longer push the generation past the
      // 60s timeout. Fire-and-forget: enrichGuideInBackground
      // merges the sections in when they arrive and never throws.
      //
      // Wave 16 Job C: the question top-up ALSO starts here, in
      // PARALLEL with enrichment — not chained behind it — but only
      // when the guide was NOT thin: a thin guide already ran its
      // top-up above, held behind the popup, and re-running it here
      // would double-call /api/more-practice for the same questions.
      // The .then below still runs the top-up a second time on the
      // enriched guide — it no-ops when the floor is already met
      // (the final-review questions count), and tops up when the
      // held run failed or was discarded as stale.
      const enrichPromise = enrichGuideInBackground({
        notes,
        images: effectiveImages,
        generated: guideToShow,
        savedId,
        generation,
        ageTier: effectiveAgeTier,
      });
      void topUpGuideAfterGenerate({
        base: guideToShow,
        savedId,
        generation,
        announceGrowth: true,
      });
      void enrichPromise.then((enriched) => {
        if (enrichmentTokenRef.current !== generation) return;
        const base = enriched ?? guideToShow;
        // Point the ref at the guide now on screen before the
        // top-up's staleness checks run: the effect that syncs the
        // ref only fires after a render, which may not have happened
        // yet for a signed-out guide.
        resultRef.current = base;
        void topUpGuideAfterGenerate({ base, savedId, generation, announceGrowth: true });
      });
      // "Generating" popup: the finishing-sections pass has started in
      // the background. The popup closes with `loading` in the finally
      // below and the guide appears; the sections keep arriving with
      // their own inline status in the guide view.
      setGeneratingStage("finishing");
      // Automatic feedback prompt (Wave 9 item 5, anti-nag
      // tightened Wave 18 Job D): ask once for this guide, 1.5s
      // after it lands — never on the blank landing page. The rules
      // (once per guide, at most one automatic prompt per day, silent
      // once feedback was submitted this session) live in
      // lib/feedbackPrompt.ts; the prompt opens as a small corner
      // toast that never covers buttons, and dismissing it snoozes
      // automatic prompts until tomorrow.
      // Wave 72: NO feedback prompt at generation time — it used
      // to pop before the student could even look at the guide.
      // GuideFeedbackSection (bottom of the guide) asks after
      // 4 minutes of actually using the guide.
      return savedId;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
      // Wave 43 Job R: keep already-generated sections on failure —
      // the partial guide stays readable next to the error/retry.
      const kept = (e as { partialGuide?: unknown })?.partialGuide;
      if (kept) setPartialGuide(kept as GenerateResult);
      // A Free-plan limit refusal carries the marker from
      // lib/generationStream.ts — the banner then offers the Scholar
      // upgrade button next to the message.
      setLimitError(isLimitError(e));
      if (isLimitError(e)) dispatchUpgradeModal("guide-limit");
      return null;
    } finally {
      generatingRef.current = false;
      setLoading(false);
    }
  }

  function openGuide(saved: GenerateResult, guideId?: string | null) {
    // Wave 23 Job D — latch this copy's key BEFORE the result
    // lands: progressGuideKey is currentGuideId ?? a content
    // hash, so a render between setResult and setCurrentGuideId
    // (reachable when openGuide runs outside a React batch)
    // would compute the hash for the new guide, load the WRONG
    // snapshot for it, then swap keys on the next render and
    // remount every practice component — wiping typed drafts.
    // The opened copy gets its own error-tracking key — the saved
    // row id when known, so your errors on it persist; a content
    // hash otherwise.
    const guideKey = guideId
      ? `guide:${guideId}`
      : localGuideKey(saved.guideTitle ?? "Study guide", saved.studyGuide);
    setCurrentGuideId(guideKey);
    saved = sanitizeGuide(saved as never) as typeof saved;
    setResult(saved);
    setGrowthNote(null);
    // Wave 23 Job A — a saved guide opened from the library
    // wasn't served from the generation cache in this session,
    // so it carries no cache chip (the chip belongs to the run
    // that was served from the cache).
    setGuideFromCache(null);
    // Keep the top-up staleness ref in step synchronously: the
    // effect that syncs it only runs after a render, and a
    // background top-up finishing in that window must see the
    // guide actually on screen.
    resultRef.current = saved;
    setAnswers({});
    setPracticeProgress({ answered: 0, correct: 0 });
    setCheckpointByModule({});
    setFinalReviewProgress({ answered: 0, correct: 0 });
    setCurveballAttempted({});
    setBestScores({});
    setCollapsedModules({});
    setActiveInlineSection("overview");
    setSection("generate");
    setResultView("guide");
    setWorkspaceOpen(false);
    // A saved guide that never got its finishing sections (the
    // background enrichment failed when it was generated) gets them
    // now, from the guide's own text — in the background, so opening
    // the guide never waits on it. Either way, a thin saved guide
    // (below the 20-question floor) is topped up in the background
    // too, once its finishing sections have landed — the same
    // enforcement as a fresh generation.
    if (hasEnrichment(saved)) {
      setEnrichmentStatus("done");
      void topUpGuideAfterGenerate({
        base: saved,
        savedId: guideId ?? null,
        generation: enrichmentTokenRef.current,
        announceGrowth: true,
      });
    } else {
      const generation = ++enrichmentTokenRef.current;
      resultRef.current = saved;
      const enrichPromise = enrichGuideInBackground({
        notes: saved.studyGuide,
        images: [],
        generated: saved,
        savedId: guideId ?? null,
        generation,
        ageTier: effectiveAgeTier,
      });
      // Wave 16 Job C: same parallel top-up as a fresh generation
      // — a thin saved guide must not sit thin while enrichment
      // retries. The serial run below is the second chance on the
      // enriched guide.
      void topUpGuideAfterGenerate({
        base: saved,
        savedId: guideId ?? null,
        generation,
        announceGrowth: true,
      });
      void enrichPromise.then((enriched) => {
        if (enrichmentTokenRef.current !== generation) return;
        const base = enriched ?? saved;
        resultRef.current = base;
        void topUpGuideAfterGenerate({
          base,
          savedId: guideId ?? null,
          generation,
          announceGrowth: true,
        });
      });
    }
    activity.saveLastGuide({
      title: saved.guideTitle ?? "Study guide",
      guideId: guideId ?? null,
      guideKey,
      openedAt: new Date().toISOString(),
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  /** Opening a saved guide jumps to its own dedicated page — the guide
   *  as its own mini-site — instead of loading it into the Generate tab. */
  function openGuideDetail(id: string) {
    router.push(`/guide/${id}`);
  }

  function openGame(game: GameData, topic: string) {
    setSavedGame({ game, topic, key: Date.now() });
    setSection("arena");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function applyEdit() {
    if (!result || !editInstructions.trim() || editLoading) return;
    setEditLoading(true);
    setError(null);
    setLimitError(false);
    try {
      // Signed-in users send their session token so the route can
      // resolve the plan and count server-side usage (see
      // lib/authedFetch.ts); signed out, plain fetch as before.
      const res = await authedFetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: [
            {
              role: "user",
              content: `Rewrite the study guide according to these instructions: ${editInstructions.trim()}. Return the full updated study guide in Markdown.`,
            },
          ],
          studyGuide: result.studyGuide,
          ageTier: effectiveAgeTier,
        }),
      });
      const data = (await res.json()) as { error?: string; reply: string; upgrade?: string };
      if (!res.ok) {
        // Free-plan limit refusal (HTTP 429, upgrade: "scholar") —
        // the banner offers the Scholar upgrade button next to it.
        if (data.upgrade === "scholar") { setLimitError(true); dispatchUpgradeModal("homework-limit"); }
        throw new Error(data.error || "The edit could not be applied.");
      }
      setResult({ ...result, studyGuide: data.reply });
      setEditInstructions("");
      setEditOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setEditLoading(false);
    }
  }

  function openWrongAnswerTutor(q: QuizQuestion, picked: string) {
    setTutorContext(
      `The quiz question was: "${q.question}". The model answer is "${q.correctAnswer}" but the student wrote "${picked}". Explain why the chosen answer is wrong and why the correct answer is right.`
    );
    setTutorTitle("Why was this answer wrong?");
    setTutorOpen(true);
  }

  /** Answering a quiz question records it in this user's error tracking
   *  for this guide copy — wrong answers become weak spots, correct ones
   *  count toward mastering a weak concept. */
  function pickQuizAnswer(qi: number, opt: string, wasCorrect?: boolean) {
    const q = quiz[qi];
    if (!q || answers[qi]) return;
    setAnswers((prev) => ({ ...prev, [qi]: opt })); setQuizCorrect((prev) => ({ ...prev, [qi]: wasCorrect ?? opt === q.correctAnswer }));
    if (quizShownAtRef.current !== null) {
      const secs = Math.round((Date.now() - quizShownAtRef.current) / 1000);
      setQuizSeconds((prev) => ({ ...prev, [qi]: secs }));
    }
    recordAnswer({
      source: "quiz",
      moduleTitle: result?.guideTitle ?? "Practice Quiz",
      conceptTitle: "Practice Quiz",
      question: q.question,
      picked: opt,
      correctAnswer: q.correctAnswer,
      explanation: q.explanation,
      correct: wasCorrect ?? opt === q.correctAnswer,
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

  const modules = result?.modules ?? [];

  /** Inline source chips (Wave 6): the same citation coverage
   *  GuideView computes for /guide/[id] — the inline Study Hub view
   *  renders its own concept cards, so without this the chips could
   *  never appear here (Wave 4 live failure: the Water Cycle guide's
   *  Sources section proved givenResources arrived, yet no card
   *  showed a chip — the ternary only existed in GuideView). The
   *  StudyModule concept type does not carry sourceRef, so it is
   *  read through a cast, exactly as GuideView does. */
  const inlineCoverage = citationCoverage({
    modules: modules.map((m) => ({
      concepts: m.concepts.map((c) => ({
        title: c.title,
        sourceRef: (c as { sourceRef?: string }).sourceRef,
      })),
    })),
    givenResources: result?.givenResources ?? [],
  });

  /** Honest thin-guide label (see lib/studyTime.ts thinGuideNote):
   *  null when the guide meets its session's depth floor. The live
   *  canonical question total rides along (Wave 21 Job B): a
   *  compact guide that still meets the 20-question floor is
   *  labelled as shorter on sections with a complete question set,
   *  not as "below depth". Computed inline here because this runs
   *  before the `guideTotal` const below. */
  const thinNote = result
    ? thinGuideNote(
        modules.length,
        modules.reduce((n, m) => n + (m.concepts?.length ?? 0), 0),
        result.studyHours,
        guideQuestionTotal(result)
      )
    : null;

  // Videos for the inline Sources section — GuideVideos resolves
  // them lazily and reports them through onResolved; null until
  // then. Deduped by payload so a re-fetch of identical data never
  // re-renders the section. Reset whenever a new guide lands so the
  // previous guide's videos never show here.
  const [inlineVideoSources, setInlineVideoSources] =
    useState<ResolvedGuideVideos | null>(null);
  const inlineVideoSourcesJsonRef = useRef<string | null>(null);
  const handleInlineVideosResolved = useCallback(
    (resolved: ResolvedGuideVideos) => {
      const json = JSON.stringify(resolved);
      if (inlineVideoSourcesJsonRef.current === json) return;
      inlineVideoSourcesJsonRef.current = json;
      setInlineVideoSources(resolved);
    },
    []
  );
  const inlineGuideKey = result
    ? `${result.guideTitle}::${result.studyGuide.length}`
    : null;
  useEffect(() => {
    setInlineVideoSources(null);
    inlineVideoSourcesJsonRef.current = null;
  }, [inlineGuideKey]);

  // Sections for the in-guide nav bar (inline view): only the sections
  // this guide actually has, in document order.
  const inlineNavSections: GuideNavSection[] = result
    ? [
        ...(result.guideTitle || result.summary
          ? [{ id: "overview", label: "Overview" }]
          : []),
        ...(result.givenResources && result.givenResources.length > 0
          ? [{ id: "given-resources", label: "Given resources", shortLabel: "Resources" }]
          : []),
        ...(result.objectives && result.objectives.length > 0
          ? [{ id: "objectives", label: "What you'll learn", shortLabel: "Learn" }]
          : []),
        ...(result.keyTerms && result.keyTerms.length > 0
          ? [{ id: "glossary", label: "Glossary" }]
          : []),
        ...(result.cheatSheet
          ? [{ id: "cheat-sheet", label: "Cheat sheet" }]
          : []),
        ...modules.map((m) => ({
          id: `module-${m.moduleNumber}`,
          label: `Module ${m.moduleNumber}: ${m.title}`,
          shortLabel: `Module ${m.moduleNumber}`,
        })),
        ...(result.realWorldApplications &&
        result.realWorldApplications.length > 0
          ? [{ id: "applications", label: "Real life", shortLabel: "Real life" }]
          : []),
        ...(result.faq && result.faq.length > 0
          ? [{ id: "faq", label: "FAQ" }]
          : []),
        ...(result.finalReview && result.finalReview.questions.length > 0
          ? [{ id: "final-review", label: "Final review" }]
          : []),
        // Printable worksheet (Dec 5 fix — the live test found no
        // worksheet in the inline guide view; it only existed in
        // GuideView). The section renders whenever the guide has
        // questions to put on it.
        { id: "worksheet", label: "Printable worksheet", shortLabel: "Worksheet" },
        ...(result.keyConcepts.length > 0
          ? [{ id: "key-concepts", label: "Key concepts" }]
          : []),
        { id: "videos", label: "Videos" },
        // Sources always renders — even with no external sources it
        // says so honestly — so it is always a nav target.
        { id: "sources", label: "Sources" },
      ]
    : [];

  // Reading progress + scroll-spy for the inline guide view (mirrors GuideView).
  useEffect(() => {
    const onScroll = () => {
      const el = document.documentElement;
      const max = el.scrollHeight - el.clientHeight;
      setInlineScrollProgress(
        max > 0 ? Math.min(100, (el.scrollTop / max) * 100) : 0
      );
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
            setActiveInlineSection(
              entry.target.getAttribute("data-guide-section") ?? "overview"
            );
          }
        }
      },
      { rootMargin: "-15% 0px -70% 0px" }
    );
    sections.forEach((s) => observer.observe(s));
    return () => observer.disconnect();
  }, [result, resultView]);
  const totalCards = modules.reduce((n, m) => n + m.concepts.length, 0);
  const totalCheckpointQuestions = modules.reduce(
    (n, m) => n + (m.checkpoint?.questions.length ?? 0),
    0
  );
  let cardIndex = 0;

  // Live progress, saved automatically as you work — and restored
  // on load (Wave 22 Job B). It used to live only in this state,
  // so a reload reset "Your progress" to 0 and the readiness meter
  // to its module-only score; it now persists per (account, guide
  // copy) in localStorage (lib/guideProgress.ts) — see the restore
  // / save effects below. Checkpoint keys are the canonical
  // `module-<n>` shape both views share (GuideView already used
  // it; this view used bare numbers before this wave, which would
  // have double-counted a checkpoint answered in both views).
  const [practiceProgress, setPracticeProgress] = useState({
    answered: 0,
    correct: 0,
  });
  const [checkpointByModule, setCheckpointByModule] = useState<
    Record<string, { answered: number; correct: number }>
  >({});
  const checkpointProgress = Object.values(checkpointByModule).reduce(
    (acc, v) => ({ answered: acc.answered + v.answered, correct: acc.correct + v.correct }),
    { answered: 0, correct: 0 }
  );
  // Wave 20 Job B: the final review is its own quiz, not a module
  // checkpoint — before this its answers were never counted in
  // "Your progress" at all (its SectionCheckpoint had no
  // onProgress), which is part of why the card said 18 next to a
  // header saying 25. Curveballs are attempted by revealing the
  // answer (never scored — see lib/questionCount.ts).
  const [finalReviewProgress, setFinalReviewProgress] = useState({
    answered: 0,
    correct: 0,
  });
  // Wave 31 Job C — the Graded Final Test's best result, recorded
  // by the test page into the snapshot (lib/guideProgress.ts
  // recordFinalTestResult). Read-only here: the test page owns
  // this slice, so it is deliberately NOT in the save effect
  // below — a stale open guide tab must never write a null over
  // a just-recorded result.
  const [finalTestBest, setFinalTestBest] = useState<FinalTestResult | null>(null);
  const [curveballAttempted, setCurveballAttempted] = useState<
    Record<number, boolean>
  >({});
  const [bestScores, setBestScores] = useState<Record<number, number>>({});
  const bestTestScore =
    Object.values(bestScores).length > 0
      ? Math.max(...Object.values(bestScores))
      : null;

  // Progress persistence (Wave 22 Job B) — the guide copy on
  // screen, and the restored snapshot the child components sync
  // their own answer maps from. The guide key is the saved row id
  // when known (`guide:<id>`, set together with the guide when it
  // is generated or opened), else the content-hash local key — the
  // same identity GuideExtras and the error tracker use, so the
  // progress follows the guide between this view and /guide/[id].
  // `progressRestoredKey` is null until the snapshot for THIS
  // account + guide has actually loaded, so the mount-time empty
  // state can never be saved over stored progress. The key carries
  // the signed-in user id, so one account's answers never leak to
  // the next account on a shared device.
  const progressGuideKey = result
    ? currentGuideId ??
      localGuideKey(result.guideTitle ?? "Study guide", result.studyGuide ?? "")
    : null;
  const [progressSnapshot, setProgressSnapshot] = useState<GuideProgressSnapshot>(() => emptyGuideProgress());
  const [progressRestoredKey, setProgressRestoredKey] = useState<string | null>(null);
  useEffect(() => {
    if (!progressGuideKey) return;
    const snapshot = loadGuideProgress(user?.id ?? null, progressGuideKey) ?? emptyGuideProgress();
    setProgressSnapshot(snapshot);
    setProgressRestoredKey(`${user?.id ?? "guest"}:${progressGuideKey}`);
    setAnswers(snapshot.quizAnswers);
    setPracticeProgress(snapshot.practiceProgress);
    setCheckpointByModule(snapshot.checkpointProgress);
    setFinalReviewProgress(snapshot.finalReviewProgress);
    setFinalTestBest(snapshot.finalTestBest);
    setCurveballAttempted(snapshot.curveballAttempted);
    setBestScores(snapshot.bestScores);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [progressGuideKey, user?.id]);
  useEffect(() => {
    if (!progressGuideKey || !progressRestoredKey) return;
    if (progressRestoredKey !== `${user?.id ?? "guest"}:${progressGuideKey}`) return;
    updateGuideProgress(user?.id ?? null, progressGuideKey, {
      quizAnswers: answers,
      practiceProgress,
      checkpointProgress: checkpointByModule,
      finalReviewProgress,
      curveballAttempted,
      bestScores,
    });
  }, [answers, practiceProgress, checkpointByModule, finalReviewProgress, curveballAttempted, bestScores, progressGuideKey, user?.id, progressRestoredKey]);
  const guideContentForGame = result
    ? [
        result.studyGuide,
        ...modules.flatMap((m) => [
          `Module ${m.moduleNumber}: ${m.title}`,
          ...(m.coreIdeas ?? []),
          ...m.concepts.map(
            (c) => `${c.title}: ${c.formulaOrDefinition}. Example: ${c.example}`
          ),
        ]),
      ].join("\n")
    : "";

  const quiz = result?.quiz ?? [];
  const answeredCount = Object.keys(answers).length;
  const correctCount = quiz.filter((q, i) => quizCorrect[i] ?? answers[i] === q.correctAnswer).length;

  // Wave 20 Job B — the ONE "Your progress" totals for the inline
  // guide (GuideView has the same shape): "answered" reads the
  // canonical guideQuestionTotal() — practice + checkpoints +
  // final review + quiz + curveball attempts — and "correct" reads
  // the scored total (the canonical total minus the unscored
  // curveballs). The old card read practice + checkpoints only
  // (18 on a 25-question guide) and never counted the final
  // review, the quiz or the curveballs at all.
  const guideTotal = result ? guideQuestionTotal(result) : 0;
  const scoredTotal = result ? scoredQuestionTotal(result) : 0;
  const curveballTotal = guideTotal - scoredTotal;
  const curveballAttemptedCount = Object.values(curveballAttempted).filter(Boolean).length;
  const progressAnswered =
    practiceProgress.answered +
    checkpointProgress.answered +
    finalReviewProgress.answered +
    answeredCount +
    curveballAttemptedCount;
  const progressCorrect =
    practiceProgress.correct +
    checkpointProgress.correct +
    finalReviewProgress.correct +
    correctCount;

  // Wave 31 Job C — the ONE checkpoint composition for the
  // readiness meter (lib/guideProgress.ts checkpointTotals):
  // module checkpoints + the inline final review (Wave 22) form
  // the section ratio; the Graded Final Test's best result,
  // recorded by the test page, earns its own points ON TOP
  // (finalTestBonus) instead of being mixed into the ratio.
  // Wave 32 Job C: mixing it in let a 15/16 final test drag a
  // perfect 15/15 down to 14 pts and readiness 39% → 38%
  // (Dec 10 re-test) — adding it on top reads 29/30 pts and
  // readiness 53%. Same composition as GuideView.
  const checkpoints = checkpointTotals({
    moduleCorrect: checkpointProgress.correct,
    moduleTotal: totalCheckpointQuestions,
    finalReviewCorrect: finalReviewProgress.correct,
    finalReviewTotal: result?.finalReview?.questions.length ?? 0,
    finalTestBest,
  });

  /** Panic Mode facts (Batch 3, item 11): the guide's concepts,
   *  weighted by module order — earlier modules are the core
   *  material, so they rank higher. */
  const panicFacts = useMemo(() => {
    const facts: Array<{ title: string; detail: string; weight: number }> = [];
    const mods = result?.modules ?? [];
    mods.forEach((m, mi) => {
      const weight = mods.length - mi;
      for (const c of m.concepts) {
        facts.push({ title: c.title, detail: c.formulaOrDefinition, weight });
      }
    });
    return facts;
  }, [result]);

  /** Panic Mode on the Study Hub LANDING page (Dec 5 fix — the
   *  button only existed inside a generated guide, so a text
   *  search for "Panic" on the hub found nothing). The landing
   *  has no guide of its own, so the button ranks the concepts of
   *  the student's most recently opened saved guide — fetched
   *  once when the landing shows. Signed out, or with no saved
   *  guide yet, the button still renders; tapping it says honestly
   *  to generate a guide first (see PanicMode). */
  const [hubPanicFacts, setHubPanicFacts] = useState<PanicFact[]>([]);
  const hubPanicGuideIdRef = useRef<string | null>(null);
  useEffect(() => {
    const lastGuideId = activity.state.lastGuide?.guideId ?? null;
    if (!user || !lastGuideId || section !== "generate" || result) {
      if (!lastGuideId) {
        hubPanicGuideIdRef.current = null;
        setHubPanicFacts([]);
      }
      return;
    }
    if (hubPanicGuideIdRef.current === lastGuideId) return;
    hubPanicGuideIdRef.current = lastGuideId;
    let cancelled = false;
    void getGuideById(lastGuideId)
      .then((found) => {
        if (cancelled || !found) return;
        const guide = found.guide as unknown as GenerateResult;
        const mods = guide.modules ?? [];
        const facts: PanicFact[] = [];
        mods.forEach((m, mi) => {
          const weight = mods.length - mi;
          for (const c of m.concepts ?? []) {
            facts.push({ title: c.title, detail: c.formulaOrDefinition, weight });
          }
        });
        setHubPanicFacts(facts);
      })
      .catch(() => {
        // No facts — the button stays and explains itself.
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, activity.state.lastGuide?.guideId, section, result]);

  /** Autopsy attempts (Batch 3, item 4) from the inline practice quiz. */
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
          secondsSpent: quizSeconds[qi],
        } as AutopsyAttempt;
      })
      .filter((a): a is AutopsyAttempt => a !== null);
  }, [quiz, answers, quizSeconds]);

  /** Last study day (YYYY-MM-DD) for the mascot's sleepy check. */
  const lastStudyDate = useMemo(() => {
    const keys = Object.keys(activity.state.days).filter((d) => {
      const day = activity.state.days[d];
      return (
        day.questionsAnswered > 0 ||
        day.sectionsCompleted > 0 ||
        day.guidesGenerated > 0 ||
        (day.focusSessions ?? 0) > 0
      );
    });
    keys.sort();
    return keys.length > 0 ? (keys[keys.length - 1] ?? null) : null;
  }, [activity.state.days]);

  // "From Your Teachers" — the one SchoolStudentPanel instance,
  // rendered both at the top of the Study Hub AND as its own My
  // Tasks section (Dec 5 fix: the panel used to exist only on the
  // generate section, so students on any other section found no
  // Tasks view). Same tasks, same handlers, same assignment flow
  // in both places — never two copies that can drift.
  const schoolStudentPanel = (
    <SchoolStudentPanel
      tasks={schoolTasks}
      tasksLoading={schoolTasksLoading}
      progressByTask={schoolProgressByTask}
      feedbackByTask={schoolFeedbackByTask}
      squads={schoolSquads}
      // Wave 30 Job C — the "Message your teacher" card resolves the
      // student's teacher(s) from this school.
      schoolId={matchedSchool?.id ?? null}
      studentId={user?.id ?? null}
      onSetProgress={(taskId, status) => {
        if (!user) return;
        void setTaskProgress(taskId, user.id, status, false).then((ok) => {
          if (ok) {
            setSchoolProgressByTask((prev) => ({
              ...prev,
              [taskId]: { ...(prev[taskId] ?? { task_id: taskId, user_id: user.id }), status } as TaskProgress,
            }));
          }
        });
      }}
      onFlagTask={(taskId) => {
        if (!user) return;
        const current = schoolProgressByTask[taskId]?.status ?? "not_started";
        void setTaskProgress(taskId, user.id, current, true);
      }}
      onAskTeacher={(taskId, question) => {
        if (!user || !matchedSchool) return;
        void askTeacher({
          school_id: matchedSchool.id,
          task_id: taskId,
          student_id: user.id,
          teacher_id: null,
          question,
          answer: null,
        });
      }}
    />
  );

  return (
    <div className="min-h-screen pb-48 md:pb-24">
      {/* Floating calculator pill (Batch 4, B7.2): draggable overlay,
          bottom-right next to the Pomodoro timer. Blocked (or
          scientific-only) while a teacher's Study Mode session is
          active — see the StudyModeStudent banner below. */}
      <FloatingCalculator
        hidePill
        permission={activeStudyMode?.calculatorPermission ?? "full"}
      />
      {celebration && (
        <>
          <Confetti
            onDone={() => {
              setCelebration(null);
              activity.dismissMilestone();
            }}
          />
          <div className="fixed bottom-24 left-1/2 z-[75] -translate-x-1/2 whitespace-nowrap md:bottom-5 rounded-full bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white shadow-lift">
            🎉 {celebration}
          </div>
        </>
      )}
      {/* Top navigation bar — the section navigation for the whole app */}
      <header className="sticky top-0 z-50 border-b border-ink-100/70 bg-white/90 backdrop-blur-lg">
        <div className="mx-auto flex w-full max-w-[1440px] flex-nowrap items-center gap-1.5 px-3 py-3 sm:px-4 xl:gap-2">
          <button
            type="button"
            onClick={() => goToSection("home")}
            aria-label="StudySMART home"
            className="flex shrink-0 items-center gap-2.5"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-brand-500 to-brand-700 text-white shadow-glow sm:h-10 sm:w-10">
              <GraduationCap className="h-5 w-5 sm:h-6 sm:w-6" />
            </span>
            <span className="text-left">
              <span className="block text-lg font-extrabold leading-tight tracking-tight sm:text-xl">
                Study<span className="gradient-text">SMART</span>
              </span>
              <span className="hidden text-xs font-medium text-ink-400 2xl:block">
                Learn anything, smarter — powered by AI.
              </span>
            </span>
          </button>
          {/* School branding (Wave 8): a small "StudySMART × {School}"
              badge next to the logo, only when the signed-in user
              matched a school — the name comes from the already-loaded
              matched school object, never hardcoded. Hidden for
              individuals and Scholars. */}
          {matchedSchool && (
            <span
              className="hidden max-w-48 shrink items-center gap-1.5 truncate whitespace-nowrap rounded-full bg-indigo-50 px-2.5 py-1 text-xs font-bold text-indigo-700 ring-1 ring-inset ring-indigo-100 xl:inline-flex"
              title={`School Plan — ${matchedSchool.name}`}
            >
              <GraduationCap className="h-3.5 w-3.5" aria-hidden />
              StudySMART × {matchedSchool.name}
            </span>
          )}

          <div className="ml-auto flex min-w-0 items-center gap-2">
            <div className="hidden shrink-0 xl:block">
              <StreakWidget
                streak={activity.streak}
                xp={coinBalance}
                todayAnswered={activity.today.questionsAnswered}
                todayCorrect={activity.today.questionsCorrect}
                loading={!activity.ready}
              />
            </div>
            {/* Command palette + style picker live in the header on
                tablet and desktop. On phones they are hidden to keep the
                header fitting — the palette is keyboard-first, and the
                style picker also lives in the Account modal. */}
            <CommandPalette actions={paletteActions} shortcuts={SHORTCUTS} onSearch={globalSearch} />
            {/* Pomodoro pill (Dec 3 restructure): live timer readout in
                the header — tap it to jump to the Study Hub timer. */}
            {/* Wave 45 Part 5 — Call Parent (linked family children
                only; renders nothing otherwise). */}
            <span className="hidden sm:inline-flex"><NextTestPill /></span><button type="button" aria-label="Notifications" title="Notifications" onClick={()=>window.dispatchEvent(new Event(OPEN_NOTIFICATION_SETTINGS_EVENT))} className="relative inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-ink-200 bg-white text-ink-700 shadow-sm"><Bell className="h-6 w-6" strokeWidth={2.4}/>{inboxUnread>0&&<span className="absolute -right-1 -top-1 rounded-full bg-rose-500 px-1.5 py-0.5 text-[10px] font-bold text-white">{inboxUnread}</span>}</button><span className="hidden sm:inline-flex"><ClassroomMute /></span><CallParentButton userId={user?.id ?? null} />
            <span className="hidden shrink-0 xl:inline-flex">
              <PomodoroPill
                onOpen={() => setFocusClockOpen(true)}
                userId={user?.id ?? null}
              />
            </span>
            <div className="hidden shrink-0 sm:block">
              <ThemePicker
                style={style}
                onStyleChange={setStyle}
                userId={user?.id ?? null}
              />
            </div>
            <button
              type="button"
              onClick={toggleDark}
              aria-label={darkMode ? "Switch to light mode" : "Switch to dark mode"}
              title={darkMode ? "Switch to light mode" : "Switch to dark mode"}
              className="hidden h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-ink-200 bg-white text-ink-700 shadow-sm transition hover:border-brand-300 hover:text-brand-700 md:inline-flex"
            >
              {darkMode ? (
                <Sun className="h-6 w-6" strokeWidth={2.4} />
              ) : (
                <Moon className="h-6 w-6" strokeWidth={2.4} />
              )}
            </button>
            <button
              type="button"
              data-tour="account"
              onClick={openSignIn}
              className="inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-ink-200 bg-white px-3 py-1.5 text-xs font-semibold text-ink-600 shadow-sm transition hover:border-brand-300 hover:bg-brand-50/50 hover:text-brand-700"
            >
              {user && (petEgg?.petSpeciesId || profile?.avatar_choice) ? (
                <Avatar
                  displayName={profile?.display_name ?? "Account"}
                  avatarChoice={canonicalPetSpecies(petEgg, profile?.avatar_choice)}
                  size={30}
                />
              ) : (
                <User className="h-3.5 w-3.5" />
              )}
              <span className="max-w-20 truncate max-[430px]:hidden" title={user ? (profile?.display_name ?? "Account") : "Sign in"}>
                {user ? (profile?.display_name ?? "Account") : "Sign in"}
              </span>
              {/* Site version (Wave 6): once the switcher is unlocked,
                  show which version this account is on — every
                  signed-in account gets its badge, Student included:
                  fresh accounts used to show none (Dec 8 re-test —
                  only the Teacher account had a badge), so a student
                  could not tell the header knew their role. Tapping
                  the button opens Your Account, where the switcher
                  lives. Wave 19 Job C: the badge reads the same
                  effective version as the Account modal (stored
                  choice, else the account's school role, else the
                  device mirror) — a teacher-role account shows
                  Teacher even with no stored choice. Wave 23 Job D:
                  the badge renders only once THIS user's profile +
                  role have loaded (profileUserId === user.id):
                  the old gate (onboardingState !== undefined)
                  also passed for the stale null the signed-out
                  load left behind, so a teacher-role account
                  flashed "Student" the moment setUser landed,
                  before its profile arrived (Dec 9 re-test). No
                  badge while the role is unknown beats a wrong
                  badge — and a failed onboarding read degrades to
                  null instead of leaving the badge hidden forever
                  (see refreshAuth). Wave 27 Job C: the Wave 23
                  gate was not enough — profileUserId lands while
                  the role sources are still null (a failed
                  onboarding read, or the membership role still
                  in flight from detection), and the badge then
                  resolved from the shared device mirror: the Dec
                  9 re-test still saw "Student" right after
                  sign-in and on the Arena page, before it
                  resolved to Teacher. The badge now renders only
                  when the version is KNOWN for this user
                  (knownVersion — a stored choice, a role from
                  either source, or every source settled with no
                  role); until then it shows a neutral "Loading…"
                  pill, never a guessed role. */}
              {user && !versionReady && (
                <span className="rounded-full bg-ink-100 px-1.5 py-0.5 text-[10px] font-bold text-ink-500 ring-1 ring-inset ring-ink-200">
                  Loading…
                </span>
              )}
              {user && versionReady && (
                <span className="rounded-full bg-brand-50 px-1.5 py-0.5 text-[10px] font-bold text-brand-700 ring-1 ring-inset ring-brand-100">
                  {pendingTeacher
                    ? "Pending"
                    : SITE_VERSION_LABELS[effectiveSiteVersion]}
                </span>
              )}
            </button>
            {/* Upgrade to Scholar (Wave 8): prominent navbar CTA,
                Free individual learners only — school users and
                Scholars never see it. The button is the shared
                ScholarCheckoutButton (real Stripe Checkout). */}
            {showUpgradeButton && (
              <>
                {/* Wave 45: Free pill (X/2 guides left → modal) +
                    free-only Upgrade & Pricing nav. Hidden for
                    scholar/family/school via showUpgradeButton. */}
                <FreePlanHeader />
                <span className="hidden shrink-0 whitespace-nowrap xl:inline-flex">
                  <button type="button" onClick={() => dispatchUpgradeModal("upgrade-badge")} className="btn-primary btn-sm whitespace-nowrap">
                    Upgrade to Scholar
                  </button>
                </span>
              </>
            )}
            {!user && (
              <button
                type="button"
                onClick={openSignUp}
                className="btn-primary hidden min-h-11 px-4 py-2 text-xs lg:inline-flex"
              >
                <UserPlus className="h-3.5 w-3.5" /> Make an account
              </button>
            )}
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              aria-label={menuOpen ? "Close menu" : "Open menu"}
              aria-expanded={menuOpen}
              aria-controls="mobile-menu"
              className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-ink-200 bg-white text-ink-700 shadow-sm transition hover:border-brand-300 hover:text-brand-700 lg:hidden"
            >
              {menuOpen ? (
                <X className="h-7 w-7" strokeWidth={2.4} />
              ) : (
                <Menu className="h-7 w-7" strokeWidth={2.4} />
              )}
            </button>
          </div>
        </div>

        {/* Row 2 — section navigation (SectionNav): a few main headings
            with dropdown submenus, on its own row — the old nine-link
            row overflowed the page at every width from iPad portrait
            up. Shown where it fits (lg+); below that the hamburger
            menu is the navigation. */}
        <SectionNav
          section={section}
          goToSection={goToSection}
          dueCount={dueCount}
          onHomeworkTool={goToHomeworkTool}
          onArenaSetup={goToArenaSetup}
          onGoToAnchor={goToAnchor}
          onOpenAccount={openAccountTo}
          ageTier={effectiveAgeTier}
          hiddenSections={navHiddenSections.length ? navHiddenSections : undefined}
          signedIn={user !== null}
          canSeeTeacherPortal={canSeeTeacherPortal}
          onGiveFeedback={() => {
            setFeedbackToast(false);
            setFeedbackOpen(true);
          }}
          onSignOut={() => {
            void handleSignOut();
          }}
        />

        {menuOpen && (
          <nav
            id="mobile-menu"
            aria-label="Sections"
            // Wave 9: the menu is in-flow inside the sticky header, so
            // without a cap it grows taller than a phone viewport and
            // its bottom items can never be scrolled to. Cap it to the
            // visible viewport minus the ~68px header row and let it
            // scroll with momentum on phone Safari.
            className="nav-drawer-scroll fixed right-0 top-0 z-50 h-dvh w-[min(85vw,340px)] overflow-y-auto border-l border-ink-100 bg-white px-4 py-3 shadow-lift lg:hidden"
          >
            <div className="mb-1 flex items-center justify-between">
              <span className="text-sm font-extrabold">Menu</span>
              <button
                type="button"
                aria-label="Close menu"
                onClick={() => setMenuOpen(false)}
                className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-ink-200 bg-white p-2 text-ink-600"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {!user && (
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  openSignUp();
                }}
                className="btn-primary mt-1 w-full justify-center"
              >
                <UserPlus className="h-4 w-4" /> Make an account
              </button>
            )}
            {showUpgradeButton && (
              <a href="/upgrade-pricing" onClick={() => setMenuOpen(false)}
                className="mt-2 flex w-full items-center gap-2.5 rounded-xl px-3 py-3 text-sm font-extrabold text-brand-700 hover:bg-brand-50">
                Upgrade &amp; Pricing
              </a>
            )}
            {/* Same grouping as the desktop bar — the main heading
                above its sub-items, with small-caps subheading rows
                inside dropdown groups; single-item groups are just
                the button, with no heading. Same filter as the
                desktop bar (visibleNavGroups) and same age-tier
                labels (navItemDisplayLabel) — the menu used to
                render NAV_GROUPS directly with raw labels, so a
                K–2 learner saw "Study Hub" on their phone and
                "Study Time" on desktop (Wave 14, Job 2). */}
            {visibleNavGroups(navHiddenSections.length ? navHiddenSections : undefined, user !== null, { canSeeTeacherPortal }).map((group) => (
              <div
                key={group.id}
                className={isDropdownGroup(group) ? "mt-3" : undefined}
              >
                {isDropdownGroup(group) && (
                  <p className="px-3 text-[11px] font-extrabold uppercase tracking-wider text-ink-400">
                    {group.label}
                  </p>
                )}
                {group.items.map((item, index) => {
                  const Icon = item.icon;
                  // Subheading run: a small-caps heading above the
                  // first item of each run sharing a subheading
                  // (same as the desktop dropdowns).
                  const prevSubheading =
                    index > 0
                      ? group.items[index - 1].subheading
                      : undefined;
                  const showSubheading =
                    item.subheading !== undefined &&
                    item.subheading !== prevSubheading;
                  // Plain section items can be the current page;
                  // sub-tool / setup / anchor / href / account items
                  // are actions, not pages of their own.
                  const isPlainSection =
                    item.section !== undefined &&
                    item.homeworkTool === undefined &&
                    item.arenaSetup === undefined &&
                    item.anchor === undefined &&
                    item.href === undefined &&
                    item.accountSection === undefined;
                  const isCurrent = isPlainSection && section === item.section;
                  const rowClassName = `mt-1 flex w-full items-center gap-2.5 rounded-xl px-3 py-3 text-sm font-semibold transition ${
                    isCurrent
                      ? "bg-brand-50 text-brand-700"
                      : "text-ink-600 hover:bg-ink-100/70"
                  }`;
                  const onSelect = () => {
                    setMenuOpen(false);
                    // You-menu account actions (Wave 19 Job C):
                    // Give feedback always opens the full modal,
                    // Sign out always signs out.
                    if (item.action === "give-feedback") {
                      setFeedbackToast(false);
                      setFeedbackOpen(true);
                      return;
                    }
                    if (item.action === "sign-out") {
                      void handleSignOut();
                      return;
                    }
                    if (item.action === "open-pet") {
                      goToSection("pet");
                      return;
                    }
                    if (item.action === "help-us-decide") {
                      window.dispatchEvent(new Event("help-us-decide-open"));
                      return;
                    }
                    if (item.action === "open-calculator") {
                      window.dispatchEvent(new Event("calculator-open"));
                      return;
                    }
                    if (item.accountSection !== undefined) {
                      openAccountTo(item.accountSection);
                    } else if (item.arenaSetup !== undefined) {
                      goToArenaSetup(item.arenaSetup);
                    } else if (
                      item.anchor !== undefined &&
                      item.section !== undefined
                    ) {
                      goToAnchor(item.section, item.anchor);
                    } else {
                      if (item.homeworkTool)
                        goToHomeworkTool(item.homeworkTool);
                      if (item.section !== undefined)
                        goToSection(item.section);
                    }
                  };
                  return (
                    <Fragment key={item.key}>
                      {showSubheading && (
                        <p
                          className={`px-3 text-[11px] font-extrabold uppercase tracking-wider text-ink-400 ${
                            index > 0 ? "mt-2" : ""
                          }`}
                        >
                          {item.subheading}
                        </p>
                      )}
                      {item.href !== undefined ? (
                        <a
                          href={item.href}
                          onClick={() => setMenuOpen(false)}
                          aria-current={isCurrent ? "page" : undefined}
                          className={rowClassName}
                        >
                          <Icon className="h-4 w-4" /> {navItemDisplayLabel(item, labels.nav)}
                        </a>
                      ) : (
                        <button
                          type="button"
                          onClick={onSelect}
                          aria-current={isCurrent ? "page" : undefined}
                          className={rowClassName}
                        >
                          <Icon className="h-4 w-4" /> {navItemDisplayLabel(item, labels.nav)}
                          {item.section === "review" && dueCount > 0 && (
                            <span className="ml-auto rounded-full bg-rose-500 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white">
                              {dueCount}
                            </span>
                          )}
                        </button>
                      )}
                    </Fragment>
                  );
                })}
              </div>
            ))}
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                claimAutoPopup("welcome", { userInvoked: true });
                window.setTimeout(() => window.dispatchEvent(new Event(GUIDED_TOUR_OPEN_EVENT)), 150);
              }}
              className="mt-1 flex w-full items-center gap-2.5 rounded-xl px-3 py-3 text-sm font-semibold text-ink-600 transition hover:bg-ink-100/70"
            >
              <Sparkles className="h-4 w-4" /> Take the tour
            </button>
            {/* Wave 19 Job C: no standalone "Give feedback" button
                here any more — it lives permanently in the You menu
                above (same row the desktop dropdown shows), so the
                two menus can never disagree about it again. */}
          </nav>
        )}
      </header>

      {/* Mobile menu backdrop (Wave 14, Job 2): tapping outside the
          open menu closes it. Rendered as a sibling of the header,
          not inside it — the header's backdrop-blur makes it a
          containing block for fixed descendants, so a backdrop
          inside the header would pin to the header's box instead
          of the viewport. z-40 sits below the header (z-50, so the
          menu itself stays tappable) and above the page content. */}
      {menuOpen && (
        <button
          type="button"
          aria-label="Close menu"
          onClick={() => setMenuOpen(false)}
          className="fixed inset-0 z-40 bg-black/20 lg:hidden"
        />
      )}

      {/* Wave 118: news bar back at the top on every screen, auto-rotating. */}
      {!activeStudyMode && <NewsTicker />}
      <FocusTimerBar userId={user?.id ?? null} onOpen={() => setFocusClockOpen(true)} />
      <main
        data-hub-screen={hubScreen ?? undefined}
        className="shell-xl mx-auto w-full max-w-5xl px-4 pb-28 sm:px-6 lg:pb-10"
        // Study Mode (Batch 4, B6): when the teacher blocked copy /
        // paste & right-click, the main content blocks them (browser
        // events only — a student can still screenshot or retype, and
        // the UI says so in the Study Mode banner).
        onCopy={
          activeStudyMode?.locks.blockCopyPaste
            ? (e) => e.preventDefault()
            : undefined
        }
        onPaste={
          activeStudyMode?.locks.blockCopyPaste
            ? (e) => e.preventDefault()
            : undefined
        }
        onContextMenu={
          activeStudyMode?.locks.blockCopyPaste
            ? (e) => e.preventDefault()
            : undefined
        }
      >
      {/* Study Pact top notifications (Wave 43 Job B): incoming pact
          requests (Accept Pact / Decline in-banner), friend-finished
          and streak-at-risk alerts — the same big bold surface as the
          Friends incoming friend-request alert, at the top of every
          section. Renders nothing when there is nothing to show. */}
      {user && <StudyPactTopBanner key={user.id} userId={user.id} />}
      <LearnPracticeTabs section={section} onSection={goToSection} onAnchor={goToAnchor} />
      {hubScreen && <style>{screenIsolationCss(hubScreen)}</style>}
      <HubScreenBar section={section} screen={hubScreen} onMain={() => { const owner = hubScreen ? hubForAnchor(hubScreen)?.section : undefined; if (owner && owner !== section) { setHubScreen(null); goToSection(owner as SectionId); } else goToAnchor(section, "make-guide"); }} onScreen={(a) => goToAnchor(section, a)} />

      {/* Wave 35 Job B — pending teacher waiting state, in flow at
          the top of home (never a fixed overlay covering content):
          the request is with a School Admin and the Teacher Portal
          is not open yet. */}
      {pendingTeacher && user && (
        <div
          role="status"
          className="mt-6 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-medium leading-relaxed text-amber-900 dark:border-amber-500/40 dark:bg-amber-950 dark:text-amber-100"
        >
          {pendingTeacherWaitingMessage(pendingMembership?.schoolName)}
        </div>
      )}

      {/* School Plan (Batch 2 integration point): school branding +
          "From Your Teachers" panel at the top of the Study Hub, only
          when the signed-in user's email domain matched a registered
          school. Standard users never see this. */}
      {/* Wave 55: school banner / Message your teacher / From Your
          Teachers / My Study Squads moved OFF the homepage into
          My Classroom (Tasks section + account quick links).
          Only live-classroom signals stay here. */}
      {section === "generate" && matchedSchool && (
        <div className="mt-6 space-y-4">
          {/* Live Classroom Pulse exit ticket (Batch 4, B5) — a
              teacher's 60-second question appears here while it is
              live; answers go through /api/exit-tickets, which grades
              them server-side. */}
          {user && (
            <ExitTicketStudent
              schoolId={matchedSchool.id}
              userId={user.id}
              studentName={certificateName}
            />
          )}
          {/* Activate Study Mode (Batch 4, B6): the lock badge, tab-exit
              warning banner, and full-screen button while a teacher's
              session is live for this school. */}
          {user && (
            <StudyModeStudent
              schoolId={matchedSchool.id}
              userId={user.id}
              studentName={certificateName}
              onSessionChange={setActiveStudyMode}
            />
          )}
        </div>
      )}

      {/* My Tasks (Wave 75 rework): personal Your Path improvement
          plan for EVERY signed-in account first; the "From Your
          Teachers" block below it ONLY for school-linked accounts
          (lib/studentPortal.ts — showTeacherTasks). Individual /
          family / free accounts never see teacher-task UI, not
          even an empty state — just their path tasks and a small
          join-a-class entry for a class code. */}
      {section === "tasks" && (
        <div id="classroom" className="mt-6 scroll-mt-32 space-y-4">
          <div>
            <h2 className="text-xl font-extrabold tracking-tight text-ink-900 dark:text-white">
              My Tasks
            </h2>
            <p className="mt-0.5 text-sm text-ink-500 dark:text-ink-400">
              {showTeacherTasks
                ? "Your path plan, plus work from your teachers."
                : "What to do next to improve Your Path."}
            </p>
          </div>
          <ExamCountdown userId={user?.id ?? null} onAction={onPathTaskAction} />
          {user ? (
            <PathTasks userId={user.id} onAction={onPathTaskAction} />
          ) : (
            <div className="rounded-2xl border border-ink-200 bg-white p-4 shadow-sm dark:border-ink-700 dark:bg-ink-800">
              <h3 className="font-bold text-ink-900 dark:text-white">Your path tasks</h3>
              <p className="mt-2 text-sm text-ink-500 dark:text-ink-400">
                Sign in and your tasks build themselves from your real
                progress — due reviews, weak spots, and your streak.
              </p>
              <button
                type="button"
                onClick={openSignUp}
                className="btn-primary mt-3 justify-center"
              >
                Sign in
              </button>
            </div>
          )}
          {showTeacherTasks &&
            (matchedSchool ? (
              <>
                <SchoolBranding school={matchedSchool} />
                {/* Keyed per account (Wave 36 Job C): an account switch
                    remounts, so the joined-classes list (and any
                    just-joined entry) never carries across accounts. */}
                <JoinClassButton
                  key={user?.id ?? "signed-out"}
                  initialCode={pendingClassCode}
                  onInitialCodeConsumed={() => setPendingClassCode(null)}
                />
                {schoolStudentPanel}
              </>
            ) : (
              <>
                <div className="rounded-2xl border border-ink-200 bg-white p-4 shadow-sm dark:border-ink-700 dark:bg-ink-800">
                  <h3 className="font-bold text-ink-900 dark:text-white">From Your Teachers</h3>
                  <p className="mt-2 text-sm text-ink-500 dark:text-ink-400">
                    Your school is connected, but your teacher tasks
                    haven&apos;t loaded yet — your school email domain
                    needs to match a registered school for assigned work
                    to appear here. You can already join your classes
                    below with the Class Code your teacher gave you.
                  </p>
                </div>
                <JoinClassButton
                  key={user?.id ?? "signed-out"}
                  initialCode={pendingClassCode}
                  onInitialCodeConsumed={() => setPendingClassCode(null)}
                />
              </>
            ))}
          {!showTeacherTasks && user && (
            <div className="rounded-2xl border border-dashed border-ink-200 p-4 dark:border-ink-700">
              <p className="text-sm font-semibold text-ink-700 dark:text-ink-200">
                Have a class code from a teacher?
              </p>
              <p className="mt-0.5 text-xs text-ink-500 dark:text-ink-400">
                Joining a class adds your teacher&apos;s tasks here, under
                your path tasks.
              </p>
              <div className="mt-3">
                <JoinClassButton
                  key={user.id}
                  initialCode={pendingClassCode}
                  onInitialCodeConsumed={() => setPendingClassCode(null)}
                />
              </div>
            </div>
          )}
        </div>
      )}

      {/* Finish setup (Wave 16 Job D(d)): the way back for an
          account that skipped onboarding — the wizard is hidden by
          the persisted skip, so without this there would be no way
          to complete setup later. Only for a signed-in account
          whose setup is still incomplete. */}
      {section === "home" &&
        user !== null &&
        profile !== null &&
        schoolDetectionSettled &&
        !showOnboardingWizard &&
        shouldShowOnboarding(
          { onboarding_completed: onboardingState?.completed ?? null },
          {
            hasSchoolMembership:
              matchedSchool !== null || hasApprovedMembership,
          }
        ) &&
        wasOnboardingSkippedLocally(onboardingLocalStorage(), user.id) && (
          <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-brand-200 bg-brand-50 p-4 shadow-sm">
            <p className="text-sm leading-relaxed text-brand-900">
              <strong>Your setup isn&apos;t finished yet.</strong> Finish
              it to unlock your school portal or confirm you&apos;re
              learning on your own.
            </p>
            <button
              type="button"
              onClick={() => setForceShowOnboarding(true)}
              className="btn-primary justify-center"
            >
              Finish setup
            </button>
          </div>
        )}

      {/* Wave 62 streak rescue / comeback (real activity only) */}
      {section === "home" && user !== null && (
        <div className="mt-6">
          <StreakRescueCard
            userId={user.id}
            inTest={false}
            onResume={() => {
              window.scrollTo({ top: 0 });
              window.setTimeout(() => document.getElementById("study-input")?.focus(), 450);
            }}
          />
        </div>
      )}

      {/* Wave 55 grand public entry */}
      {section === "home" && (
        <>
          <GrandHero
            signedIn={user !== null}
            displayName={profile?.display_name ?? null}
            hasClassroom={matchedSchool !== null}
            personalization={personalization}
            onTopic={(topic) => {
              if (topic.trim()) setInputText(topic);
              window.scrollTo({ top: 0 });
              window.setTimeout(() => document.getElementById("study-input")?.focus(), 450);
            }}
            onSection={goToSection}
            onSignUp={openSignUp}
          />
          <ResumeBanner onResume={(r)=>{ if(r.kind==="Flashcards") goToSection("flashcards"); else if(r.href) window.location.href=r.href; }} />
          <WhatsNewCard userId={user?.id ?? null} accountCreatedAt={profile?.created_at ?? null} />
        </>
      )}

      {/* Continue where you left off + first-run checklist — from real
          activity only. The checklist hides itself once all three steps
          are genuinely done. */}
      {section === "home" && (
        <div id="exam-countdown" className="mt-6 space-y-4 scroll-mt-32">
          <ExamCountdown
            userId={user?.id ?? null}
            onAction={onPathTaskAction}
            variant="compact"
            onOpenTasks={() => goToSection("tasks")}
          />
          {/* Wave 108: earned streak freeze + weak-spot of the day */}
          <EarnedFreezeCard
            userId={user?.id ?? null}
            studyDays={Object.values(activity.state.days).filter((d) => isStudyDay(d)).length}
            shieldsOwned={petEgg?.shieldsOwned ?? 0}
            onClaim={() => {
              if (!petEgg || isPetEggDead(petEgg)) return false;
              const next = addShieldToEgg(petEgg);
              if (!next) return false;
              handlePetEggChange(next);
              return true;
            }}
          />
          <WeakSpotCard
            userId={user?.id ?? null}
            onPractice={(concept) => {
              setInputText(concept);
              goToSection("generate");
              window.setTimeout(() => document.getElementById("study-input")?.focus(), 150);
            }}
          />
          {activity.state.lastGuide?.guideId && (
            <div className="card flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-ink-400">
                  Continue where you left off
                </p>
                <p className="mt-1 truncate text-base font-bold text-ink-900">
                  {activity.state.lastGuide.title}
                </p>
                <p className="text-xs font-medium text-ink-400">
                  Last opened{" "}
                  {new Date(
                    activity.state.lastGuide.openedAt
                  ).toLocaleDateString(undefined, {
                    month: "short",
                    day: "numeric",
                  })}
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  openGuideDetail(activity.state.lastGuide!.guideId!)
                }
                className="btn-primary"
              >
                <BookOpen className="h-4 w-4" /> Continue
              </button>
            </div>
          )}
          {!(
            activity.checklist.generatedGuide &&
            activity.checklist.answeredFive &&
            activity.checklist.triedArena
          ) && (
            <div className="card p-4 sm:p-5">
              <p className="text-sm font-bold tracking-tight text-ink-900">
                Your first steps
              </p>
              <ul className="mt-2.5 space-y-2">
                <li className="flex items-center gap-2.5 text-sm font-medium text-ink-700">
                  {activity.checklist.generatedGuide ? (
                    <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-500" />
                  ) : (
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 border-ink-200 text-[11px] font-extrabold text-ink-400">
                      1
                    </span>
                  )}
                  <span
                    className={
                      activity.checklist.generatedGuide
                        ? "text-ink-400 line-through"
                        : ""
                    }
                  >
                    Generate your first guide
                  </span>
                </li>
                <li className="flex items-center gap-2.5 text-sm font-medium text-ink-700">
                  {activity.checklist.answeredFive ? (
                    <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-500" />
                  ) : (
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 border-ink-200 text-[11px] font-extrabold text-ink-400">
                      2
                    </span>
                  )}
                  <span
                    className={
                      activity.checklist.answeredFive
                        ? "text-ink-400 line-through"
                        : ""
                    }
                  >
                    Answer 5 questions ({activity.totalQuestionsAnswered}{" "}
                    answered so far)
                  </span>
                </li>
                <li className="flex items-center gap-2.5 text-sm font-medium text-ink-700">
                  {activity.checklist.triedArena ? (
                    <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-500" />
                  ) : (
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 border-ink-200 text-[11px] font-extrabold text-ink-400">
                      3
                    </span>
                  )}
                  <span
                    className={
                      activity.checklist.triedArena
                        ? "text-ink-400 line-through"
                        : ""
                    }
                  >
                    Try Battle Arena
                  </span>
                  {!activity.checklist.triedArena && (
                    <button
                      type="button"
                      onClick={() => goToSection("arena")}
                      className="ml-auto rounded-full bg-brand-50 px-3 py-1 text-xs font-bold text-brand-700 ring-1 ring-inset ring-brand-100 transition hover:bg-brand-100"
                    >
                      Play now
                    </button>
                  )}
                </li>
              </ul>
            </div>
          )}
        </div>
      )}

      {/* Create / Input view */}
      {section === "generate" && (
      <section id="make-guide" className="card mt-6 scroll-mt-32 overflow-hidden">
        <div className="h-1.5 w-full bg-gradient-to-r from-brand-500 via-brand-400 to-accent-400" />
        <div className="p-5 sm:p-7">
          <h2 className="text-xl font-extrabold tracking-tight text-ink-900">Make a study guide</h2>
          <p className="mt-1 text-sm text-ink-500">Three clear ways in: type or paste below, record a <strong>voice note</strong>, or add a <strong>textbook photo</strong>. Everything lands in one guide.</p>
          <label
            htmlFor="study-input"
            className="text-base font-bold tracking-tight text-ink-900"
          >
            What do you want to learn today?
          </label>
          <p className="mt-0.5 text-sm text-ink-400">
            Paste notes, record a voice note, snap your textbook, or type a topic.
          </p>
          <textarea
            id="study-input"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            rows={6}
            placeholder="What do you want to learn today? Paste your notes, upload an image, or type a topic"
            className="input mt-3 min-h-32 resize-y leading-relaxed"
          />

          {/* Wave 81 (ideas 3+4): voice note + textbook photo,
              right here in the generate section. Both land in the
              notes above (editable first), then the normal guide
              pipeline builds the guide + quiz. */}
          <VoicePhotoGuideInputs
            disabled={loading}
            onAddNotes={(block) =>
              setInputText((prev) => appendNotesBlock(prev, block))
            }
            onGenerateWith={(block) => {
              setInputText((prev) => appendNotesBlock(prev, block));
              void generate(appendNotesBlock(combinedNotes, block));
            }}
          />

          {/* Demo pills (Dec 3 order): one tap generates a REAL guide
              on demand for that topic — never premade content. */}
          {guideMode === "normal" && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold text-ink-500">Try one:</span>
            {DEMO_PILLS.map((pill) => (
              <button
                key={pill}
                type="button"
                onClick={() => void runDemo(pill)}
                disabled={loading}
                className="rounded-full border border-brand-200 bg-brand-50/60 px-3 py-1.5 text-xs font-bold text-brand-700 transition hover:border-brand-400 hover:bg-brand-100 disabled:opacity-60"
              >
                {pill}
              </button>
            ))}
            <span className="text-xs text-ink-400">Each one builds a fresh guide from the topic.</span>
          </div>
          )}

          {/* Guide type — one of the generation options (Dec 23).
              Memorize lives here now, not as its own section. */}
          <div className="mt-4">
            <span className="text-sm font-bold tracking-tight text-ink-900">How do you want to make your study guide?</span>
            <div data-tour="guide-mode" className="mt-1.5 inline-flex rounded-full border border-ink-200 bg-ink-50 p-1" role="group" aria-label="Guide type">
              {([["normal", "Normal"], ["memorize", "🧠 Memorization"]] as const).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={guideMode === mode}
                  onClick={() => setGuideMode(mode)}
                  className={`rounded-full px-4 py-2 text-sm font-bold transition ${guideMode === mode ? "bg-indigo-600 text-white shadow" : "text-ink-600 hover:text-ink-900"}`}
                >
                  {label}
                </button>
              ))}
            </div>
            <p className="mt-1 text-xs leading-relaxed text-ink-400">
              {guideMode === "memorize"
                ? "Hardcore recall from your own notes: heavy cloze, mutation traps, then blank-page reconstruction. Paste at least a paragraph of notes."
                : "The full guide: modules, practice questions, quiz, and games."}
            </p>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label
                htmlFor="education-level"
                className="text-sm font-bold tracking-tight text-ink-900"
              >
                Education level
              </label>
              <select
                id="education-level"
                value={educationLevel}
                onChange={(e) => setEducationLevel(e.target.value)}
                className="input mt-1.5"
              >
                <option value="" disabled>
                  Choose your level…
                </option>
                <option value="Elementary School">Elementary School</option>
                <option value="Middle School">Middle School</option>
                <option value="High School">High School</option>
                <option value="College / University">College / University</option>
                <option value="Adult learning">Adult learning</option>
              </select>
              <p className="mt-1 text-xs leading-relaxed text-ink-400">
                The guide is written at the right level for you.
              </p>
            </div>
            <div>
              <label
                htmlFor="test-timing"
                className="text-sm font-bold tracking-tight text-ink-900"
              >
                When is your test?
              </label>
              <select
                id="test-timing"
                value={testTiming}
                onChange={(e) => setTestTiming(e.target.value)}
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
                Closer tests get a shorter, high-yield guide.
              </p>
            </div>
            <div>
              <label
                htmlFor="study-hours"
                className="text-sm font-bold tracking-tight text-ink-900"
              >
                How long will you study?
              </label>
              <select
                id="study-hours"
                value={studyHours}
                onChange={(e) => setStudyHours(e.target.value)}
                className="input mt-1.5"
              >
                <option value="" disabled>
                  Choose your study time…
                </option>
                {STUDY_HOURS_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-xs leading-relaxed text-ink-400">
                Shorter sessions get a tighter guide; longer ones go deeper.
              </p>
            </div>
            <div>
              <label
                htmlFor="test-date"
                className="text-sm font-bold tracking-tight text-ink-900"
              >
                Test date (optional)
              </label>
              <input
                id="test-date"
                type="date"
                value={testDate}
                onChange={(e) => setTestDate(e.target.value)}
                className="input mt-1.5"
              />
              <p className="mt-1 text-xs leading-relaxed text-ink-400">
                An exact date builds your day-by-day plan from the calendar.
              </p>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.txt,.md,.csv,.png,.jpg,.jpeg,.webp"
              multiple
              className="hidden"
              onChange={(e) => {
                void handleUploadFiles(e.target.files);
                e.target.value = "";
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="btn-secondary"
            >
              <FileUp className="h-4 w-4 text-brand-600" /> Upload files
            </button>
            <button type="button" onClick={() => document.getElementById("textbook-photo-guide")?.scrollIntoView({behavior:"smooth",block:"center"})} className="btn-secondary">Upload photo of textbook</button>
            <button type="button" onClick={() => document.getElementById("voice-note-guide")?.scrollIntoView({behavior:"smooth",block:"center"})} className="btn-secondary">Upload voice note</button>
            <button type="button" onClick={() => document.getElementById("study-input")?.focus()} className="btn-secondary">Type a topic or paste notes</button>
            <span className="text-xs font-medium text-ink-400">
              .pdf, .txt, .md, .csv, or images — 100+ photos welcome; text is read from your files and every photo is read and used
            </span>
            {guideMode === "normal" && (<>
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-ink-200 bg-white px-3.5 py-2.5 text-sm font-semibold text-ink-700 shadow-sm transition hover:border-brand-300 hover:bg-brand-50/50">
              <input
                type="checkbox"
                checked={includeQuiz}
                onChange={(e) => setIncludeQuiz(e.target.checked)}
                className="h-4 w-4 accent-indigo-600"
              />
              Include Practice Quiz
            </label>
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-ink-200 bg-white px-3.5 py-2.5 text-sm font-semibold text-ink-700 shadow-sm transition hover:border-brand-300 hover:bg-brand-50/50">
              <input
                type="checkbox"
                checked={extractConcepts}
                onChange={(e) => setExtractConcepts(e.target.checked)}
                className="h-4 w-4 accent-indigo-600"
              />
              Extract Key Concepts
            </label>
            </>)}
            <button
              type="button"
              onClick={() => {
                if (guideMode === "memorize") {
                  setMemorizePreset((prev) => ({
                    title: memorizeTitleFromInput(combinedNotes),
                    source: combinedNotes,
                    nonce: (prev?.nonce ?? 0) + 1,
                  }));
                  window.setTimeout(() => document.getElementById("memorize-guide")?.scrollIntoView({ behavior: "smooth", block: "start" }), 80);
                } else {
                  void generate();
                }
              }}
              disabled={loading || (guideMode === "memorize" ? !combinedNotes : (!combinedNotes && images.length === 0))}
              className="btn-primary ml-auto px-6 py-2.5"
            >
              {loading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" /> Generating…
                </>
              ) : guideMode === "memorize" ? (
                <>
                  <Brain className="h-4 w-4" /> Generate my Memorize guide
                </>
              ) : (
                <>
                  <Wand2 className="h-4 w-4" /> Generate my study guide
                </>
              )}
            </button>
          </div>

          <UploadProgressBar progress={uploadProgress} />
          <ExtractionProgressBar progress={extractionProgress} />
          {/* Wave 43.1 — "Module 1 is ready" only with real readable
              content; a meta-copy partial shows nothing here and
              the generating popup/status stays the honest state. */}
          {partialGuide && !result && moduleOnePreviewReady(partialGuide) && partialGuide.modules?.[0] && (
            <div className="mt-4 rounded-xl border border-brand-100 bg-white p-4" role="status">
              <p className="text-xs font-bold uppercase tracking-wide text-brand-600">
                {loading
                  ? "Module 1 is ready — the rest is still building…"
                  : "What was built before the error — press Generate to retry"}
              </p>
              <h3 className="mt-1 text-lg font-bold text-ink-900">
                {partialGuide.modules[0].title}
              </h3>
              {partialGuide.modules[0].concepts.slice(0, 3).map((c) => (
                <div key={c.title} className="mt-2">
                  <p className="font-semibold text-ink-800">{c.title}</p>
                  <p className="text-sm text-ink-600">{c.formulaOrDefinition}</p>
                </div>
              ))}
              {loading && (
                <div className="mt-3 space-y-2" aria-hidden="true">
                  <div className="h-3 w-2/3 animate-pulse rounded bg-ink-100" />
                  <div className="h-3 w-1/2 animate-pulse rounded bg-ink-100" />
                  <p className="text-xs font-medium text-ink-500">
                    Generating 20+ questions…
                  </p>
                </div>
              )}
            </div>
          )}
          <StagedImagesSummary
            images={images.map((dataUrl) => ({ dataUrl }))}
          />
          {imageIncludedNote && (
            <p className="mt-2 text-xs font-semibold text-ink-600" role="status">
              {imageIncludedNote}
            </p>
          )}
          {/* YouTube / Google Docs paste + audio lectures (Dec 1–3
              mega-spec, item 20). A Doc's text is read in; a YouTube
              link is verified and added as its real topic (no
              transcript is available without a key — the note says
              so). Voice notes + textbook photos: Wave 81 panel
              above, under the notes box. */}
          <div className="mt-4 space-y-2 rounded-xl border border-ink-100 bg-white p-3">
            <div className="flex flex-wrap items-center gap-2">
              <input
                value={linkUrl}
                onChange={(e) => setLinkUrl(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void addLink();
                  }
                }}
                placeholder="Paste a YouTube or Google Docs link…"
                className="input min-w-0 flex-1"
                aria-label="YouTube or Google Docs link"
              />
              <button type="button" onClick={() => void addLink()} disabled={linkBusy || !linkUrl.trim()} className="btn-secondary px-3 py-2 text-sm">
                {linkBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <BookOpen className="h-4 w-4" />}
                {linkBusy ? "Reading…" : "Add link"}
              </button>
            </div>
            {linkNote && <p className="text-xs font-medium text-ink-600">{linkNote}</p>}
          </div>

          {images.length > 0 && (
            <div className="mt-4 flex flex-wrap gap-2">
              {images.map((src, i) => (
                <div key={i} className="relative">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={src}
                    alt={`Uploaded note ${i + 1}`}
                    className="h-20 w-20 rounded-xl border border-ink-200 object-cover shadow-sm"
                  />
                  <button
                    type="button"
                    aria-label="Remove image"
                    onClick={() =>
                      setImages((prev) => prev.filter((_, idx) => idx !== i))
                    }
                    className="absolute -right-1.5 -top-1.5 rounded-full bg-ink-900 p-2 text-white shadow-md transition hover:bg-rose-600"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {uploadedFiles.length > 0 && (
            <div className="mt-4 space-y-2">
              {uploadedFiles.map((f, i) => (
                <div
                  key={`${f.name}-${i}`}
                  className="flex items-center gap-3 rounded-xl border border-ink-100 bg-white px-3 py-2 text-sm shadow-sm"
                >
                  <FileUp className="h-4 w-4 shrink-0 text-brand-600" />
                  <span className="min-w-0 flex-1 truncate font-semibold text-ink-800">
                    {f.name}
                  </span>
                  <span className="shrink-0 text-xs font-medium text-ink-400">
                    {formatBytes(f.size)}
                    {f.kind === "text"
                      ? ` · ${(f.text?.length ?? 0).toLocaleString()} characters read`
                      : " · image"}
                  </span>
                  <button
                    type="button"
                    aria-label={`Remove ${f.name}`}
                    onClick={() => removeUploadedFile(i)}
                    className="rounded-full p-2 text-ink-400 hover:bg-rose-50 hover:text-rose-600"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              ))}
              {fileTextChars > 0 && (
                <p className="text-xs font-medium text-ink-400">
                  {fileTextChars.toLocaleString()} characters read from your
                  files — they will be added to your notes when you generate.
                  Your files are never published.
                </p>
              )}
            </div>
          )}

          {fileNotice && (
            <p className="feedback-neutral mt-4">{fileNotice}</p>
          )}
          {blurWarnings.map((warning, i) => (
            <div
              key={`${warning.name}-${i}`}
              role="status"
              className="mt-3 flex flex-wrap items-center gap-2 rounded-2xl border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-700 dark:bg-amber-950/40"
            >
              <span className="min-w-0 flex-1">{warning.message}</span>
              <button
                type="button"
                className="rounded-full border border-amber-400 px-3 py-1 font-bold"
                onClick={() => {
                  // Retake: drop that staged photo; pick it again
                  // with the upload button above.
                  const index = uploadedFiles.findIndex(
                    (f) => f.name === warning.name && f.kind === "image"
                  );
                  if (index >= 0) removeUploadedFile(index);
                  setBlurWarnings((prev) =>
                    prev.filter((_, j) => j !== i)
                  );
                }}
              >
                Retake
              </button>
              <button
                type="button"
                className="rounded-full bg-amber-600 px-3 py-1 font-bold text-white"
                onClick={() =>
                  setBlurWarnings((prev) => prev.filter((_, j) => j !== i))
                }
              >
                Use anyway
              </button>
            </div>
          ))}

          {error && (
            <div className="feedback-wrong mt-4 font-medium">
              {error}
              {limitError && (
                <span className="mt-2 block">
                  <ScholarCheckoutButton />
                </span>
              )}
            </div>
          )}
        </div>
      </section>
      )}

      {/* Memorize guide — built from the form above when the Guide
          type toggle is set to Memorize (Dec 23 merge). */}
      {section === "generate" && guideMode === "memorize" && memorizePreset && (
        <div id="memorize-guide" className="mt-6 scroll-mt-24">
          <MemorizeTool preset={memorizePreset} onSendToArena={() => goToSection("arena")} />
        </div>
      )}

      {/* Loading state */}
      {section === "generate" && loading && (
        <div className="card animate-fade-up mt-6 flex flex-col items-center gap-3 py-14 text-center">
          <span className="flex h-16 w-16 animate-float items-center justify-center rounded-2xl bg-gradient-to-br from-brand-500 to-brand-700 text-white shadow-glow">
            <Brain className="h-8 w-8" />
          </span>
          <p className="text-lg font-bold tracking-tight">
            Building your study guide…
          </p>
          <p className="max-w-sm text-sm leading-relaxed text-ink-400">
            Reading your notes and building your complete guide — deep modules
            first, then the cheat sheet, FAQ, and final review. Nothing
            pre-made, everything fresh.
          </p>
          <div className="w-full max-w-sm">
            <ExtractionProgressBar progress={extractionProgress} />
          </div>
          <div className="shimmer-bar mt-1 h-2 w-56 rounded-full" />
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

      {/* Results — Study Guide / Practice Quiz live inside the Generate
          section; the other destinations live in the top nav bar. */}
      {section === "generate" && !loading && (
        <section className="mt-8 animate-fade-up">
          {result && (
          <div className="flex flex-wrap gap-1.5 rounded-2xl bg-ink-100/70 p-1.5">
            <button
              type="button"
              onClick={() => setResultView("guide")}
              className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl px-4 py-2.5 text-sm font-semibold transition-all sm:flex-none ${
                resultView === "guide"
                  ? "bg-white text-brand-700 shadow-soft"
                  : "text-ink-500 hover:text-ink-800"
              }`}
            >
              <BookOpen className="h-4 w-4" /> Study Guide
            </button>
            {quiz.length > 0 && (
              <button
                type="button"
                onClick={() => setResultView("quiz")}
                className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl px-4 py-2.5 text-sm font-semibold transition-all sm:flex-none ${
                  resultView === "quiz"
                    ? "bg-white text-brand-700 shadow-soft"
                    : "text-ink-500 hover:text-ink-800"
                }`}
              >
                <Lightbulb className="h-4 w-4" /> Practice Quiz
                {answeredCount > 0 && (
                  <span className="rounded-full bg-brand-50 px-2 py-0.5 text-xs font-bold text-brand-700">
                    {correctCount}/{quiz.length}
                  </span>
                )}
              </button>
            )}
            {/* Print Worksheet — the Dec 2 top-bar slot for the
                printable worksheet (length options, answer space,
                Notability/PDF export live in the section below).
                Switches to the guide view first when the quiz tab
                is showing, then jumps to the worksheet. */}
            <button
              type="button"
              onClick={() => {
                setResultView("guide");
                window.setTimeout(() => {
                  document
                    .getElementById("worksheet")
                    ?.scrollIntoView({ behavior: "smooth" });
                }, 100);
              }}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl px-4 py-2.5 text-sm font-semibold text-ink-500 transition-all hover:text-ink-800 sm:flex-none"
            >
              <Printer className="h-4 w-4" /> Print Worksheet
            </button>
          </div>)}

          {!result && (
            <p className="card mt-6 p-5 text-sm leading-relaxed text-ink-500">
              Generate a study guide above and it will appear here.
            </p>
          )}

          {resultView === "guide" && result && (
            <div id="guide-root" className="mt-6 space-y-5">
              {result.guideTitle && (
                <div
                  id="overview"
                  data-guide-section="overview"
                  className="scroll-mt-32"
                >
                  <h1 className="text-3xl font-extrabold tracking-tight text-ink-900 sm:text-4xl">
                    {result.guideTitle}
                  </h1>
                  <p className="mt-2 flex flex-wrap items-center gap-2 text-sm text-ink-500">
                    {/* Wave 23 Job A — visible cache indicator:
                        when this guide was served from the cache
                        (same topic + settings as a guide already
                        built), the chip says so right under the
                        title — determinable from the UI alone, no
                        DevTools, no logs. */}
                    {guideFromCache && (
                      <span
                        className="chip"
                        title="This guide was already built, so it loaded from your saved guides instead of being rebuilt."
                      >
                        Loaded from your saved guide
                      </span>
                    )}
                    {result.topicType && (
                      <span className="chip capitalize">
                        {result.topicType}
                      </span>
                    )}
                    {studyHoursLabel(result.studyHours) && (
                      <span className="chip">
                        Built for a {studyHoursLabel(result.studyHours)}
                      </span>
                    )}
                    {thinNote && (
                      <span className="chip-amber">{thinNote}</span>
                    )}
                  </p>
                </div>
              )}
              {!result.guideTitle && result.topicType && (
                <p>
                  <span className="chip capitalize">{result.topicType}</span>
                </p>
              )}

              {/* Wave 30 Job C — "Message your teacher" in the guide
                  view, right under the title: a question about this
                  guide reaches the teacher in one tap. Renders
                  nothing for non-school accounts. */}
              <MessageTeacherCard
                schoolId={matchedSchool?.id ?? null}
                studentId={user?.id ?? null}
                about={result.guideTitle ?? null}
              />

              {saveNote && (
                <p className="text-sm font-semibold text-emerald-700">
                  {saveNote}
                </p>
              )}

              {/* Builder Bot, unmissable, right after a guide is made:
                  a bright banner with one big button. It needs the saved
                  guide, so signed-out users get the sign-in nudge instead. */}
              {savedGuideId ? (
                <div className="rounded-2xl bg-gradient-to-r from-amber-500 to-orange-500 p-4 text-white shadow-lift sm:p-5">
                  <p className="flex items-center gap-2 text-base font-extrabold tracking-tight">
                    <Wrench className="h-5 w-5 shrink-0" /> Want this guide changed?
                  </p>
                  <p className="mt-1 text-sm leading-relaxed text-amber-50">
                    Builder Bot edits this guide in plain words — just tell it
                    what to fix, add, shorten or simplify.
                  </p>
                  <button
                    type="button"
                    onClick={() => router.push(`/guide/${savedGuideId}?bot=1`)}
                    className="mt-3 inline-flex items-center gap-2 rounded-full bg-white px-5 py-2.5 text-sm font-extrabold text-amber-700 shadow-sm transition hover:bg-amber-50"
                  >
                    <Wrench className="h-4 w-4" /> Edit with Builder Bot
                  </button>
                </div>
              ) : (
                <div className="rounded-2xl border border-amber-300 bg-amber-50/70 p-4 text-sm leading-relaxed text-ink-700">
                  <strong className="font-bold">Want this guide changed?</strong>{" "}
                  Sign in to save it — then Builder Bot can edit it in plain
                  words, right from Your Study Guides.
                  <button
                    type="button"
                    onClick={openSignIn}
                    className="ml-2 inline-flex items-center gap-1.5 rounded-full bg-amber-500 px-3 py-1.5 text-xs font-bold text-white shadow-sm transition hover:bg-amber-600"
                  >
                    Sign in
                  </button>
                </div>
              )}

              {/* Finishing sections (objectives, cheat sheet, FAQ,
                  final review) arrive in the background after the core
                  guide lands. While they are on their way the guide
                  shows a subtle line.
                  Wave 18 Job C: when every retry failed, the old
                  amber box ("Finishing sections couldn't load. The
                  guide is complete without them…") alarmed the
                  student over sections they never asked for — and
                  claimed the guide was complete while offering a
                  Retry for the missing parts. Now it is a quiet
                  muted line with a Retry link: the guide itself is
                  unaffected, and the sections arrive on their own
                  next time the guide is opened (or on Retry). */}
              {enrichmentStatus === "pending" && (
                <p className="flex items-center gap-2 text-sm font-medium text-ink-500">
                  <Loader2 className="h-4 w-4 animate-spin text-brand-600" />
                  Adding finishing sections — objectives, cheat sheet, FAQ…
                </p>
              )}
              {enrichmentStatus === "failed" && (
                <p className="text-sm text-ink-500">
                  The finishing sections (objectives, cheat sheet, FAQ,
                  final review) didn&apos;t load yet — your guide is still
                  here to study.{" "}
                  <button
                    type="button"
                    onClick={retryEnrichment}
                    className="inline-flex items-center gap-1 font-bold text-brand-600 underline underline-offset-2 hover:text-brand-700"
                  >
                    <RotateCcw className="h-3.5 w-3.5" /> Retry
                  </button>
                </p>
              )}

              {result && inlineNavSections.length > 0 && (
                <GuideNavBar
                  title={result.guideTitle ?? "Study Guide"}
                  backHref="/"
                  onBack={() => setSection("my-guides")}
                  sections={inlineNavSections}
                  activeSection={activeInlineSection}
                  progress={inlineScrollProgress}
                  onNavigate={(id) =>
                    document
                      .getElementById(id)
                      ?.scrollIntoView({ behavior: "smooth" })
                  }
                  stickyTopClass="top-[72px] lg:top-[130px]"
                />
              )}

              {/* Honest question-floor banner (Dec 5 fix): the count is
                  computed LIVE from the guide on screen — the old
                  server-attached note was written before the
                  enrichment pass landed, so it said "7 questions"
                  on a guide that really held 13+. One tap on
                  "Generate more questions" grows a thin guide to
                  the 20-question floor; the automatic background
                  top-up normally does this already, so this is the
                  fallback when it could not. */}
              {result &&
                (() => {
                  const liveNote = questionFloorNote(result);
                  const liveTotal = countGuideQuestions(result).total;
                  if (!liveNote && !topUpStatus) return null;
                  return (
                    <div className="rounded-2xl border border-amber-300 bg-amber-50/70 p-4 text-sm leading-relaxed text-ink-700">
                      {topUpStatus?.state === "running" && (
                        <p className="flex items-center gap-2 font-medium">
                          <Loader2 className="h-4 w-4 animate-spin text-brand-600" />
                          Adding more questions… {topUpStatus.total}/
                          {MIN_GUIDE_QUESTIONS} — the guide grows on its
                          own, keep studying.
                        </p>
                      )}
                      {topUpStatus?.state === "done" && liveTotal >= MIN_GUIDE_QUESTIONS && (
                        <p className="font-medium text-emerald-700">
                          Added questions — this guide now has {liveTotal}{" "}
                          questions.
                        </p>
                      )}
                      {topUpStatus?.state === "failed" && liveNote && (
                        <p className="font-medium">
                          {liveNote} The automatic top-up could not add
                          more right now — try the button below, or try
                          again in a moment.
                        </p>
                      )}
                      {liveNote && topUpStatus?.state !== "running" && (
                        <p className="font-medium">{liveNote}</p>
                      )}
                      {liveNote && (
                        <button
                          type="button"
                          onClick={() => void runTopUpNow()}
                          disabled={topUpStatus?.state === "running"}
                          className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-amber-500 px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-amber-600 disabled:opacity-50"
                        >
                          <Plus className="h-3.5 w-3.5" /> Generate more
                          questions
                        </button>
                      )}
                    </div>
                  );
                })()}

              {/* Test yourself first — a short diagnostic from this guide's
                  own questions, before studying. See components/PreTest.tsx. */}
              <PreTest
                guideKey={
                  currentGuideId ??
                  localGuideKey(
                    result.guideTitle ?? "Study guide",
                    result.studyGuide
                  )
                }
                modules={modules}
                finalReviewQuestions={result.finalReview?.questions}
              />

              <MasterySummary records={guideErrors.records} totalConcepts={totalCards} />
              <StudyPlan testTiming={testTiming} testDate={testDate || undefined} modules={modules} studyHours={result.studyHours} guideKey={progressGuideKey} userId={user?.id ?? null} />

              {/* In-guide slots (Dec 5, job 5 — guide-path symmetry):
                  reading themes, pin-to-top, Commute Cram, confidence
                  pulse check, 60-second brain dump — the same slots
                  the saved-guide route shows. The guideKey is the
                  stable per-guide identity (guide:<id> when saved,
                  content hash otherwise — the same key PreTest and
                  the saved-guide page use), NOT title::length: the
                  length key changed between the inline view and
                  /guide/[id], so Brain Dumps saved here were
                  invisible after a reload (Dec 5, Wave 4). */}
              <GuideSlots
                result={result}
                ageTier={effectiveAgeTier}
                guideKey={
                  currentGuideId ??
                  localGuideKey(
                    result.guideTitle ?? "Study guide",
                    result.studyGuide
                  )
                }
                studyModeLocks={activeStudyMode?.locks}
              />

              {result.summary && (
                <div className="card p-5 sm:p-6">
                  <h2 className="text-sm font-bold tracking-tight text-ink-900">
                    Summary
                  </h2>
                  <p className="mt-2 text-sm leading-relaxed text-ink-600">
                    {result.summary}
                  </p>
                </div>
              )}

              {result.objectives && result.objectives.length > 0 && (
                <div
                  id="objectives"
                  data-guide-section="objectives"
                  className="card scroll-mt-32 p-5 sm:p-6"
                >
                  <h2 className="text-sm font-bold tracking-tight text-ink-900">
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
              )}

              {result.keyTerms && result.keyTerms.length > 0 && (
                <div
                  id="glossary"
                  data-guide-section="glossary"
                  className="card scroll-mt-32 p-5 sm:p-6"
                >
                  <h2 className="text-sm font-bold tracking-tight text-ink-900">
                    Glossary
                  </h2>
                  <p className="mt-1 text-xs font-medium text-ink-400">
                    Key terms and definitions for this topic.
                  </p>
                  <dl className="mt-3 space-y-2">
                    {result.keyTerms.map((kt) => (
                      <div key={kt.term} className="text-sm leading-relaxed">
                        <dt className="inline font-bold text-ink-900">
                          {kt.term}:{" "}
                        </dt>
                        <dd className="inline text-ink-600">
                          {kt.definition}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </div>
              )}

              {result.cheatSheet && (
                <div
                  id="cheat-sheet"
                  data-guide-section="cheat-sheet"
                  className="card scroll-mt-32 overflow-hidden"
                >
                  <div className="border-b border-ink-100 bg-gradient-to-r from-brand-50 to-accent-50 px-5 py-4 sm:px-6">
                    <h2 className="text-sm font-bold tracking-tight text-ink-900">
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
              )}

              {modules.length > 0 && (
                <div className="card overflow-hidden p-5 sm:p-6">
                  <div className="flex flex-wrap items-end justify-between gap-4">
                    <div className="flex items-center gap-4">
                      {/* Wave 20 Job B: the big number is a TOPIC
                          count, not a question count — the Dec 8
                          re-test read the bare "9" next to "25
                          practice questions" as two totals that
                          should agree. The unit now rides with the
                          number, and the subtitle names each count. */}
                      <span className="flex h-14 w-14 flex-col items-center justify-center rounded-2xl bg-gradient-to-br from-brand-500 to-brand-700 text-white shadow-glow">
                        <span className="text-2xl font-extrabold leading-none">{totalCards}</span>
                        <span className="mt-0.5 text-[10px] font-bold uppercase tracking-wide text-white/80">topics</span>
                      </span>
                      <div>
                        <p className="text-base font-bold text-ink-900">
                          Topics to master
                        </p>
                        <p className="text-sm text-ink-400">
                          {modules.length} module
                          {modules.length === 1 ? "" : "s"} ·{" "}
                          {guideTotal}{" "}
                          questions
                        </p>
                      </div>
                    </div>
                    <div className="text-left sm:text-right">
                      <p className="text-sm font-bold text-ink-900">
                        {progressCorrect} of {scoredTotal} scored
                        questions correct · {progressAnswered} of{" "}
                        {guideTotal} questions answered · Your progress
                      </p>
                      {curveballTotal > 0 && (
                        <p className="mt-0.5 text-xs font-medium text-ink-400">
                          {curveballTotal} curveball {curveballTotal === 1 ? "question is" : "questions are"} try-it-yourself — revealing the answer counts as attempting {curveballTotal === 1 ? "it" : "one"}, not as a correct answer.
                        </p>
                      )}
                      <p className="mt-0.5 text-xs font-medium text-ink-400">
                        Saved automatically · Best test score:{" "}
                        {bestTestScore === null ? (
                          "—"
                        ) : (
                          <span className="chip-amber">
                            {bestTestScore}/10
                          </span>
                        )}
                      </p>
                    </div>
                  </div>
                  <div className="progress-track mt-4">
                    <div
                      className="progress-fill"
                      style={{
                        width: `${
                          guideTotal
                            ? (progressAnswered / guideTotal) * 100
                            : 0
                        }%`,
                      }}
                    />
                  </div>
                </div>
              )}

              {/* Honest growth note (Wave 19 Job A): the total above
                  can rise after first render when the finishing
                  sections land — the note names what arrived, so
                  the new number is never a silent change. */}
              {growthNote && (
                <p className="rounded-xl bg-emerald-50 px-4 py-2 text-sm font-medium text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
                  {growthNote}
                </p>
              )}

              {modules.length > 0 &&
                modules.map((mod) => {
                  const isVocabulary =
                    (mod.format ?? "").toLowerCase().includes("vocab");
                  const isCoreIdeas =
                    (mod.format ?? "").toLowerCase().includes("core");
                  const conceptCards = (
                    <div className="grid gap-4 sm:grid-cols-2">
                      {mod.concepts.map((concept) => {
                        cardIndex += 1;
                        const thisCard = cardIndex;
                        /** Inline fact-to-source link (Wave 6): the
                         *  exact file this concept was taken from, from
                         *  its own sourceRef — null when it carries
                         *  none. Same ternary as GuideView's cards. */
                        const sourceRef = conceptSourceRef(
                          concept as { sourceRef?: string }
                        );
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
                            {/* Inline source link (Wave 6): a cited
                                concept shows the exact file it was taken
                                from (full name on hover, visible name on
                                tap); an uncited concept in a guide made
                                with uploads is flagged inline. Guides
                                made from typed notes only show neither
                                chip. Same markup as GuideView — the
                                inline view renders its own cards, so
                                the chips have to live here too. */}
                            {sourceRef ? (
                              <p className="mt-1.5">
                                <span
                                  title={`Taken from ${sourceRef}`}
                                  className="inline-block max-w-full truncate rounded-full bg-sky-50 px-2 py-0.5 text-xs font-semibold text-sky-700 ring-1 ring-inset ring-sky-100"
                                >
                                  Source: {sourceRef}
                                </span>
                              </p>
                            ) : inlineCoverage.hasUploadedSources ? (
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
                              <p className="eyebrow mt-1.5">
                                {concept.category}
                              </p>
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
                              <strong className="font-bold text-ink-800">
                                Example:
                              </strong>{" "}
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
                                <strong className="font-bold text-ink-800">
                                  How it works:
                                </strong>{" "}
                                {concept.explanation}
                              </p>
                            )}
                            {concept.commonMistake && (
                              <p className="mt-2 rounded-xl bg-rose-50/80 px-3 py-2 text-sm leading-relaxed text-rose-800 ring-1 ring-inset ring-rose-100">
                                <strong className="font-bold">
                                  Common mistake:
                                </strong>{" "}
                                {concept.commonMistake}
                              </p>
                            )}
                            {concept.tip && (
                              <p className="mt-2 rounded-xl bg-amber-50/80 px-3 py-2 text-sm leading-relaxed text-amber-800 ring-1 ring-inset ring-amber-100">
                                <strong className="font-bold">
                                  Watch out:
                                </strong>{" "}
                                {concept.tip}
                              </p>
                            )}
                            {concept.memoryTip && (
                              <p className="mt-2 rounded-xl bg-emerald-50/80 px-3 py-2 text-sm leading-relaxed text-emerald-800 ring-1 ring-inset ring-emerald-100">
                                <strong className="font-bold">
                                  Remember it:
                                </strong>{" "}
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
                                educationLevel={educationLevel}
                                ageTier={effectiveAgeTier}
                                onAnswer={(_strong, result) =>
                                  handleTeachBack(
                                    mod.title,
                                    concept.title,
                                    result
                                  )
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
                      <h3 className="text-base font-bold tracking-tight">
                        Core ideas
                      </h3>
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
                  const collapsed =
                    collapsedModules[mod.moduleNumber] ?? false;
                  return (
                    <section
                      key={mod.moduleNumber}
                      id={`module-${mod.moduleNumber}`}
                      data-module={mod.moduleNumber}
                      data-guide-section={`module-${mod.moduleNumber}`}
                      className="scroll-mt-36 space-y-5"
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
                              {isVocabulary && (
                                <span className="chip-amber">Spotlight</span>
                              )}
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
                          ageTier={effectiveAgeTier}
                          onAnswer={recordAnswer}
                        />
                      )}

                      {mod.checkpoint && (
                        <SectionCheckpoint
                          // Wave 23 Job D — namespaced key: every
                          // keyed practice surface under the guide
                          // must have a distinct key among its
                          // siblings (see TargetedPractice below).
                          key={`checkpoint-${checkpointKeyForModule(mod.moduleNumber)}:${progressGuideKey ?? "local"}`}
                          moduleTitle={mod.title}
                          questions={mod.checkpoint.questions}
                          onAnswer={recordAnswer}
                          onProgress={(answered, correct) =>
                            setCheckpointByModule((prev) => ({
                              ...prev,
                              [checkpointKeyForModule(mod.moduleNumber)]: { answered, correct },
                            }))
                          }
                          onFinish={(score) => {
                            activity.recordSectionCompleted();
                            // Study Pact: a finished module checkpoint
                            // is real progress (final review has no
                            // onFinish and never counts).
                            recordStudyPactActivity("guide_module");
                            setBestScores((prev) => ({
                              ...prev,
                              [mod.moduleNumber]: Math.max(
                                prev[mod.moduleNumber] ?? 0,
                                score
                              ),
                            }));
                          }}
                          guideKey={progressGuideKey}
                          userId={user?.id ?? null}
                          progressId={checkpointKeyForModule(mod.moduleNumber)}
                          initialAnswers={
                            progressSnapshot.checkpointAnswers[checkpointKeyForModule(mod.moduleNumber)]
                          }
                          progressRestoredKey={progressRestoredKey}
                        />
                      )}
                      {/* Wave 43 Job E — end-of-section Confidence Pulse. */}
                      <ConfidencePulse
                        guideKey={progressGuideKey}
                        userId={user?.id ?? null}
                        sectionKey={`module-${mod.moduleNumber}`}
                        sectionTitle={`Module ${mod.moduleNumber}: ${mod.title}`}
                      />
                        </>
                      )}
                    </section>
                  );
                })}

              {modules.length > 0 && (
                <TargetedPractice
                  // Wave 23 Job D — namespaced key. This and
                  // CurveballSection below are DIRECT siblings
                  // under #guide-root and both used the bare
                  // `key={progressGuideKey ?? "local"}`: React
                  // keys must be unique among siblings, so on
                  // every parent re-render (progress save,
                  // enrichment/top-up merge, banner appearing)
                  // the reconciler mis-matched the two fibers —
                  // remounting TargetedPractice and wiping its
                  // local `drafts` (typed short answers vanished)
                  // and mis-placing nodes (the Dec 9 re-test's
                  // duplicated practice sections and dead
                  // textboxes). Each practice surface now carries
                  // its own namespace, so a re-render reconciles
                  // each component against itself.
                  key={`targeted-practice:${progressGuideKey ?? "local"}`}
                  modules={modules}
                  onAskTutor={openPracticeTutor}
                  onAnswer={recordAnswer}
                  ageTier={effectiveAgeTier}
                  onProgress={(answered, correct) =>
                    setPracticeProgress({ answered, correct })
                  }
                  studyModeLocks={activeStudyMode?.locks}
                  guideKey={progressGuideKey}
                  userId={user?.id ?? null}
                  initialAnswers={progressSnapshot.practiceAnswers}
                  progressRestoredKey={progressRestoredKey}
                />
              )}

              {/* Personalized practice from this user's own errors on this
                  guide copy — never from another user's data, and never
                  from a published or shared copy. */}
              <PersonalizedPractice
                guideKey={currentGuideId}
                guideTitle={result.guideTitle ?? "Study guide"}
                educationLevel={educationLevel}
                ageTier={effectiveAgeTier}
                weak={guideErrors.weak}
                mastered={guideErrors.mastered}
                signedIn={Boolean(user)}
                onAnswer={recordAnswer}
                onClearErrors={guideErrors.clear}
              />

              {result.realWorldApplications &&
                result.realWorldApplications.length > 0 && (
                  <div
                    id="applications"
                    data-guide-section="applications"
                    className="card scroll-mt-32 p-5 sm:p-6"
                  >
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
                )}

              {result.faq && result.faq.length > 0 && (
                <div
                  id="faq"
                  data-guide-section="faq"
                  className="card scroll-mt-32 p-5 sm:p-6"
                >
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
                        <p className="mt-2 text-sm leading-relaxed text-ink-600">
                          {item.answer}
                        </p>
                      </details>
                    ))}
                  </div>
                </div>
              )}

              {result.finalReview && result.finalReview.questions.length > 0 && (
                <div
                  id="final-review"
                  data-guide-section="final-review"
                  className="scroll-mt-32"
                >
                  <h2 className="text-xl font-extrabold tracking-tight">
                    Final review — test yourself on the whole guide
                  </h2>
                  <p className="mt-1 text-sm leading-relaxed text-ink-400">
                    One question at a time. Finish it to see your score.
                  </p>
                  <div className="mt-4">
                    <SectionCheckpoint
                      // Wave 23 Job D — namespaced key (see
                      // TargetedPractice above): the bare progress
                      // key was shared with the other practice
                      // surfaces.
                      key={`final-review:${progressGuideKey ?? "local"}`}
                      moduleTitle="Final review"
                      questions={result.finalReview.questions}
                      onAnswer={recordAnswer}
                      onProgress={(answered, correct) =>
                        setFinalReviewProgress({ answered, correct })
                      }
                      guideKey={progressGuideKey}
                      userId={user?.id ?? null}
                      progressId={FINAL_REVIEW_CHECKPOINT_KEY}
                      initialAnswers={progressSnapshot.checkpointAnswers[FINAL_REVIEW_CHECKPOINT_KEY]}
                      progressRestoredKey={progressRestoredKey}
                    />
                  </div>
                </div>
              )}

              {/* Curveball application questions (Wave 20 Job B):
                  the inline guide never rendered this section, so
                  the 2 curveballs were counted in the header total
                  but invisible — and unanswerable — here. They
                  render with the same component as the standalone
                  view, and revealing an answer counts as attempting
                  one for "Your progress" above. */}
              <CurveballSection
                // Wave 23 Job D — namespaced key (see
                // TargetedPractice above): this shared the bare
                // progress key with TargetedPractice as a direct
                // sibling, which mis-reconciled both components.
                key={`curveball:${progressGuideKey ?? "local"}`}
                questions={result.curveballQuestions ?? []}
                onAttempt={(i) =>
                  setCurveballAttempted((prev) => ({ ...prev, [i]: true }))
                }
                attempted={curveballAttempted}
              />

              {/* Printable worksheet (Dec 1–3 mega-spec, item 1; Dec 5
                  fix — it only existed in GuideView, so the inline
                  guide the live test used had no worksheet at all).
                  Length options, lined answer space, answer-key
                  toggle, Print / Save-as-PDF for Notability. */}
              <WorksheetSection result={result} />

              {/* Graded Final Test (Dec 1–3 mega-spec, item 7; Dec 5
                  fix — the inline guide had no link to the final
                  test at all). Saved guides link to /final-test/[id];
                  unsaved in-session guides run from this tab. */}
              <FinalTestCard guideId={savedGuideId} result={result} />

              {result.keyConcepts.length > 0 && (
                <div
                  id="key-concepts"
                  data-guide-section="key-concepts"
                  className="card scroll-mt-32 p-5"
                >
                  <h2 className="text-sm font-bold tracking-tight text-ink-900">
                    Key Concepts
                  </h2>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {result.keyConcepts.map((concept, i) => (
                      <span key={i} className="chip">
                        {concept}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <GivenResources resources={result.givenResources} />

              <div
                id="videos"
                data-guide-section="videos"
                className="scroll-mt-32"
              >
                <GuideVideos
                  topic={result.guideTitle || "Study guide"}
                  moduleTitles={modules.map((m) => m.title)}
                  ageTier={effectiveAgeTier}
                  guideKey={`${result.guideTitle}::${result.studyGuide.length}`}
                  onResolved={handleInlineVideosResolved}
                />
              </div>

              {/* Sources — every source actually used in this guide:
                  the materials uploaded when it was made, the
                  verified videos suggested for it, and an honest note
                  that the guide text was generated by AI. Never an
                  invented citation. */}
              <GuideSources
                resources={result.givenResources}
                videos={inlineVideoSources}
              />

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => setWorkspaceOpen((v) => !v)}
                  className="btn-secondary"
                >
                  <Pencil className="h-4 w-4 text-brand-600" />
                  {workspaceOpen ? "Close Workspace" : "Open Workspace"}
                </button>
                <p className="text-xs font-medium text-ink-400">
                  Sketchpad for handwritten notes alongside your guide.
                </p>
              </div>

              <div
                className={`grid gap-5 ${
                  workspaceOpen ? "lg:grid-cols-2" : "grid-cols-1"
                }`}
              >
                <article className="markdown card p-5 sm:p-7">
                  <ReactMarkdown>{result.studyGuide}</ReactMarkdown>
                </article>
                {workspaceOpen && <Sketchpad />}
              </div>

              {/* Guide extras (Batch 4, B1 + A3/A4): readiness meter,
                  re-levelling, highlighting + notes, blur recall, Spot
                  the Lie, career connector, night-before mode, dinner
                  quiz, What-If, compare, refresher, hint ladder,
                  Brain-Saver — all from this guide's real progress. */}
              <GuideExtras
                result={result}
                guideKey={
                  currentGuideId ??
                  localGuideKey(
                    result.guideTitle ?? "Study guide",
                    result.studyGuide
                  )
                }
                // Wave 20 Job B: the same "Your progress" totals
                // as the card above — final review + curveball
                // attempts included, so the readiness meter's
                // question coverage agrees with "Topics to master".
                answeredTotal={progressAnswered}
                correctTotal={progressCorrect}
                // Wave 21 Job B: the readiness meter's accuracy
                // divides by the SCORED questions answered —
                // `progressAnswered` includes the curveball
                // attempts, which are never scored right or wrong.
                scoredAnsweredTotal={progressAnswered - curveballAttemptedCount}
                // Wave 19 Job A: the ONE total (lib/questionCount.ts)
                // — practice + checkpoints + quiz + final review +
                // curveballs — so the readiness meter's question
                // count agrees with "Topics to master" above. The
                // old sum left the final review and curveballs out.
                totalQuestions={guideQuestionTotal(result)}
                // Wave 22 Job B + Wave 31 Job C — the ONE checkpoint
                // composition (see `checkpoints` above): module
                // checkpoints + the inline final review form the
                // section ratio; the Graded Final Test's best
                // result ADDS its points on top (Wave 32 Job C —
                // mixing it into the ratio let a 15/16 final test
                // drag a perfect 15/15 down to 14 pts). Same
                // composition as GuideView.
                checkpointsPassed={checkpoints.passed}
                checkpointsTotal={checkpoints.total}
                checkpointsBonus={checkpoints.finalTestBonus}
                checkpointsBonusMax={checkpoints.finalTestMax}
                studyModeLocks={activeStudyMode?.locks}
                ageTier={effectiveAgeTier}
                userId={user?.id ?? null}
              />

              {/* Wave 72: Give feedback at the bottom of the guide
                  (+ auto prompt after 4 minutes of using it). */}
              <GuideFeedbackSection
                guideKey={
                  currentGuideId ??
                  localGuideKey(result.guideTitle ?? "Study guide", result.studyGuide)
                }
                topic={result.guideTitle}
                userId={user?.id ?? null}
                suppressed={activeStudyMode !== null || loading}
              />

              {/* Floating AI Edit button */}
              <button
                type="button"
                onClick={() => setEditOpen((v) => !v)}
                className="fixed bottom-64 right-3 z-40 inline-flex items-center gap-1.5 rounded-full bg-gradient-to-b from-accent-400 md:bottom-72 md:right-5 to-accent-500 px-4 py-2.5 text-sm font-bold text-white shadow-lift transition hover:from-accent-500 hover:to-accent-600 active:scale-95"
              >
                <Sparkles className="h-4 w-4" /> AI Edit
              </button>

              {editOpen && (
                <div className="card animate-pop fixed bottom-80 right-3 z-40 md:right-5 w-[calc(100vw-2.5rem)] max-w-sm p-4 shadow-lift">
                  <h3 className="text-sm font-bold tracking-tight">
                    Edit with AI
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-ink-400">
                    Describe how to rewrite the study guide — for example,
                    simplify a section, add more detail, or change the tone.
                  </p>
                  <textarea
                    value={editInstructions}
                    onChange={(e) => setEditInstructions(e.target.value)}
                    rows={3}
                    placeholder="Rewrite instructions…"
                    className="input mt-3"
                  />
                  <div className="mt-2 flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setEditOpen(false)}
                      className="btn-ghost"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={applyEdit}
                      disabled={editLoading || !editInstructions.trim()}
                      className="btn-primary px-4 py-2"
                    >
                      {editLoading ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Wand2 className="h-4 w-4" />
                      )}
                      Apply Edit
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {resultView === "quiz" && (
            <div className="mt-6 space-y-5">
              <div className="card p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-lg font-extrabold tracking-tight">
                    Practice Quiz
                  </h2>
                  <span className="chip">
                    {answeredCount} of {quiz.length} answered · {correctCount}{" "}
                    correct
                  </span>
                </div>
                <div className="progress-track mt-3">
                  <div
                    className="progress-fill"
                    style={{
                      width: `${quiz.length ? (answeredCount / quiz.length) * 100 : 0}%`,
                    }}
                  />
                </div>
              </div>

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
                    <OpenEndedAnswer question={q.question} correctAnswer={q.correctAnswer} explanation={q.explanation} initialText={picked} initialCorrect={quizCorrect[qi]} onGraded={(text, correct) => pickQuizAnswer(qi, text, correct)} />
                    {picked && quizCorrect[qi] === false && (
                      <button type="button" onClick={() => openWrongAnswerTutor(q, picked)} className="btn-secondary mt-3 px-3 py-1.5">
                        <Sparkles className="h-4 w-4 text-brand-600" /> Ask AI Tutor
                      </button>
                    )}
                  </div>
                );
              })}
              {/* Graded Final Test — right after the practice quiz (the
                  Dec 2 slot), so a student finishing the quiz sees the
                  exam next. */}
              {result && <FinalTestCard guideId={savedGuideId} result={result} />}
            </div>
          )}

        </section>
      )}

      {/* Batch 3 in-guide tools (item 11 Panic Mode + GuideBatch3Tools:
          mini-explainers, mind map, autopsy, Battle My Mistakes,
          debate) — under the guide, in the Study Hub. */}
      {section === "generate" && result && !loading && (
        <section className="mt-8 space-y-5">
          {/* Wave 62: invite after a win — compact, hides pre-migration */}
          {user !== null && <ReferralPanel compact />}
          <PanicMode facts={panicFacts} />
          <GuideBatch3Tools
            result={result}
            records={guideErrors.records}
            quizAttempts={quizAttempts}
            educationLevel={educationLevel}
            ageTier={effectiveAgeTier}
            onLaunchArena={(topic, content) => {
              writePendingArenaExport({ topic, content });
              goToSection("arena");
            }}
            onBattleMistakes={handleBattleMistakes}
          />
          {/* Walk-to-School oral quiz (item 19) + Group whiteboard
              (item 22) + Seating lockscreen (item 16) + Silent Help
              (item 8) + Class Confessions poll (item 18) — all from
              this guide's own material. */}
          {result.quiz && result.quiz.length > 0 && (
            <WalkQuiz
              questions={result.quiz.map((q) => ({
                question: q.question,
                correctAnswer: q.correctAnswer,
              }))}
            />
          )}
          <GroupWhiteboard room={`guide-${result.guideTitle ?? "study"}`} displayName={certificateName} />
          <div className="flex flex-wrap gap-2">
            <SilentHelpButton studentName={certificateName} />
            <SeatingLock
              studentName={certificateName}
              onTabSwitch={(detail) => {
                void fetch("/api/silent-help", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    studentName: certificateName,
                    problem: detail,
                    kind: "tab-switch",
                  }),
                });
              }}
              onExit={() => setCelebration("Test mode off — good luck!")}
            />
          </div>
          {/* Wave 36 Job C: period/topics via the shared helpers, so
              this inline poll and the one on the shared guide page
              (/guide/[id]) are the identical poll — classmates who
              open the published guide vote in these same totals. */}
          <ConfessionsPoll
            period={guidePollPeriod(result.guideTitle)}
            periodLabel={result.guideTitle ?? "this guide"}
            topics={guidePollTopics(result.modules)}
            userId={user?.id ?? null}
            onGroupReview={(topic) => {
              setInputText(topic);
              goToSection("video-studio");
            }}
          />
        </section>
      )}

      {/* Battle Arena — standalone, straight into arenas (Wave 115:
          no Choose screen; legacy "practice" lands here too) */}
      {(section === "arena" || section === "practice") && (
        <section id="battle-arena-root" className="mt-4 animate-fade-up">
          <SectionErrorBoundary section="Battle Arena">
          <BattleArena
            guideTopic={result?.guideTitle}
            guideContent={result ? guideContentForGame : undefined}
            topicType={result?.topicType}
            ageTier={effectiveAgeTier}
            user={user}
            initialGame={savedGame?.game}
            initialGameKey={savedGame?.key}
            onOpenSavedGame={openGame}
            initialSetup={arenaSetupRequest?.setup}
            initialSetupKey={arenaSetupRequest?.nonce}
            onAnswer={activity.recordQuestion}
            onReviewMisses={handleArenaMisses}
            onGameFinished={(correct, answered) => {
              activity.recordArenaPlayed();
              // A win is a finished game at >= 70% accuracy — the app's
              // own win line (see lib/achievements.ts ARENA_WIN_ACCURACY).
              if (answered > 0 && correct / answered >= 0.7)
                activity.recordArenaWin();
            }}
          />
          </SectionErrorBoundary>
        </section>
      )}


      {/* Wave 115 — Focus Timer: its own big, simple section.
          Start it here; while it runs, the bar under the news
          ticker shows countdown / elapsed / coins earned. */}
      {section === "focus" && (
        <section aria-label="Focus Timer" className="mx-auto mt-8 max-w-3xl animate-fade-up">
          <h2 className="text-3xl font-extrabold tracking-tight text-ink-900">Focus Timer</h2>
          <p className="mt-1 text-base text-ink-500">Pick how long you will study — you earn 10 coins for every minute. 60 minutes = 600 coins.</p>
          <div className="mt-5">
      <div id="focus-timer">
        {/* Wave 16 Job D(c): remounted per account, so the
            timer re-reads fresh state on the next sign-in
            instead of showing the previous account's paused
            timer from mount-once memory. Wave 18 Job D: the
            timer state itself is namespaced per account
            (focusTimerKeyForUser), so the same account's paused
            timer survives sign-out and the next account starts
            fresh — sign-out no longer deletes the key. */}
        <MascotStudyRoomHost
          userId={user?.id ?? null}
          displayName={certificateName}
          petEgg={petEgg}
          xp={activity.xp}
          onBonusXp={(bonusXp) => {
            activity.recordBonusXp(bonusXp);
            setCelebration(
              `Study room bonus — +${bonusXp} coins for staying locked in together!`
            );
          }}
        >
          {(onTimerStateChange) => (
        <FocusTimer
          key={user?.id ?? "signed-out"}
          userId={user?.id ?? null}
          onTimerStateChange={onTimerStateChange}
          completedSessions={activity.totalFocusSessions}
          onFocusComplete={(tabLocked, minutes) => {
            activity.recordFocusSession(tabLocked, minutes);
            // Study Pact: a completed Pomodoro is real progress.
            recordStudyPactActivity("pomodoro");
            setCelebration(`Focus session done — +${minutes * 10} coins!`);
            // Automatic feedback prompt (Wave 9 item 5): a
            // completed focus session is a study session ending —
            // ask once for it, 1.5s after the celebration lands.
            promptFeedbackAfterFocusSession();
          }}
        />
          )}
        </MascotStudyRoomHost>
      </div>
          </div>
        </section>
      )}

      {/* Homework Help — hint-first AI helper + sketchpad, so the
          student can work a problem out in one place. The helper
          never just gives the answer (homeworkMode in /api/chat). */}
      {section === "homework" && (
        <section id="homework-help" className="mt-4 scroll-mt-32 animate-fade-up sm:mt-6">
          {/* Wave 56: one screen, big [AI Video] / [AI Text
              Assistance] toggle. Wave 16 Job D(c): remounted per
              account, so the chat and sketchpad re-read fresh
              (cleared) state instead of showing the previous
              account's answered problems. */}
          <HomeworkStudio
            key={user?.id ?? "signed-out"}
            studyGuide={
              importedHomeworkText ??
              (result ? guideContentForGame : undefined)
            }
            importedFrom={importedHomeworkMeta}
            requestedTool={homeworkToolRequest?.tool ?? null}
            requestedToolNonce={homeworkToolRequest?.nonce ?? 0}
            hintsBlocked={activeStudyMode?.locks.blockHints ?? false}
            strictHintOnly={
              familyStatus.role === "child" &&
              familyStatus.permissions?.strictHintOnly === true
            }
            ageTier={effectiveAgeTier}
          />
        </section>
      )}

      {/* Review queue — spaced repetition from your own mistakes */}
      {section === "review" && (
        <section className="mt-8 animate-fade-up">
          <ReviewQueue
            userId={user?.id ?? null}
            educationLevel={educationLevel}
            ageTier={effectiveAgeTier}
            onActivity={activity.recordQuestion}
            onGenerate={() => goToSection("generate")}
          />
        </section>
      )}

      {/* Flashcards — standalone spaced-repetition decks from your own guides */}
      {section === "flashcards" && (
        <section className="mt-8 animate-fade-up">
          <Flashcards userId={user?.id ?? null} />
        </section>
      )}

      {/* Pricing — Free / Scholar / School tiers + school code unlock */}
      {section === "pricing" && (
        <section className="mt-8 animate-fade-up">
          <PricingTiers />
        </section>
      )}

      {/* My Progress — your real activity, accuracy, mastery, weekly
          goal and review forecast. See components/ProgressDashboard.tsx. */}
      {section === "progress" && (
        <section className="mt-8 animate-fade-up space-y-5">
          <ProgressDashboard
            userId={user?.id ?? null}
            days={activity.state.days}
            streak={activity.streak}
            xp={activity.xp}
            onGenerate={() => goToSection("generate")}
          />
          {/* Wrapped recap (Batch 3, item 26) + coins Theme Shop (item 17),
              from this student's real activity only. */}
          <WrappedRecap
            input={{
              days: Object.values(activity.state.days),
              subjectMinutes: {},
              musicHighScore: null,
            }}
          />
          {/* Parent–Teacher 1-click report card (item 24). */}
          <ParentReport
            studentName={certificateName}
            days={Object.values(activity.state.days)}
          />
        </section>
      )}

      {/* Your Study Guides — saved guides, Favorites, Shared with you */}
      {section === "my-guides" && (
        <section className="mt-8 animate-fade-up">
          <YourGuides
            user={user}
            profile={profile}
            friends={friends}
            onOpenGuide={openGuide}
            onOpenGuideDetail={openGuideDetail}
            onOpenGame={openGame}
            onTurnGuideIntoArena={(source: ArenaExportSource) => {
              writePendingArenaExport(source);
              goToSection("arena");
            }}
            onViewInBrowse={() => goToSection("browse")}
            onGenerate={() => goToSection("generate")}
          />
        </section>
      )}

      {/* Browse — public published guides and games */}
      {section === "browse" && (
        <section className="mt-8 animate-fade-up">
          <SectionErrorBoundary section="Browse">
          <Browse
            user={user}
            onOpenGuide={openGuide}
            onOpenGuideDetail={openGuideDetail}
            onOpenGame={openGame}
            onGenerate={() => goToSection("generate")}
            onGenerateWithTopic={(topic) => {
              // Browse zero-results: prefill the generator's one
              // input with the search text as the topic (same
              // prefill mechanism as handleTurnIntoGuide).
              if (topic) setInputText(topic);
              goToSection("generate");
            }}
          />
          </SectionErrorBoundary>
        </section>
      )}

      {/* Friends hub (Wave 74) — people, squads & pact, quests,
          invite, consolidated in one findable section. */}
      {section === "friends" && (
        <section className="mt-8 animate-fade-up" id="friends-root">
          <FriendsHub
            user={user}
            friends={friends}
            onFriendsChanged={setFriends}
            squads={schoolSquads}
            onSection={goToSection}
            onSignIn={openSignIn}
          />
        </section>
      )}

      {/* Achievements — real-activity milestones + certificates */}
      {section === "achievements" && (
        <section className="mt-8 animate-fade-up">
          <Achievements
            stats={achievementStats}
            earned={achievements.earned}
            newlyUnlocked={achievements.newlyUnlocked}
            onDismissNew={achievements.dismissNewlyUnlocked}
            displayName={certificateName}
            userId={user?.id ?? null}
            onSignIn={openSignIn}
            statsReady={activity.ready}
          />
        </section>
      )}

      {/* Wave 71 — My Pet: its own section, next to AI Tutor +
          Calculator in the Tools & friends nav cluster. */}
      {section === "pet" && (<div id="my-pet-root"><PetSection
          userId={user?.id ?? null}
          egg={petEgg}
          onEggChange={handlePetEggChange}
          onChoosePet={() => { setAdoptRequested(true); setPetChoiceDismissed(false); }}
          xp={activity.xp}
          coinBalance={coinBalance}
          streak={activity.streak}
          displayStreak={protectedStreak.streak}
          lastStudyDate={lastStudyDate}
          todayKey={todayKey()}
          accuracyPct={(() => {
            let answered = 0, correct = 0;
            for (const d of Object.values(activity.state.days)) {
              answered += d.questionsAnswered; correct += d.questionsCorrect;
            }
            return answered > 0 ? Math.round((correct / answered) * 100) : null;
          })()}
          onStudy={() => goToSection("generate")}
          onSignUp={openSignIn}
        /></div>
      )}

      {/* Music Studio — note-by-note music coach: part breakdown,
          camera positioning coach, mic pitch test, performance
          recording and scoring. */}
      {section === "music" && (
        <section className="mt-8 animate-fade-up space-y-6" id="music-studio-root">
          <SectionErrorBoundary section="Music Studio">
            <MusicStudio
              userId={user?.id ?? null}
              ageTier={effectiveAgeTier}
              onMeasuredScore={setMeasuredScore}
            />
          </SectionErrorBoundary>
          {/* Virtual Ensemble (Wave 43 Job L): same Music section,
              no new nav tab. measuredScore is the real Music
              Studio scorecard overall, or null = not measured. */}
          <SectionErrorBoundary section="Virtual Ensemble">
            <VirtualEnsemble
              userId={user?.id ?? null}
              measuredScore={measuredScore}
            />
          </SectionErrorBoundary>
        </section>
      )}

      {/* Video & Research Hub — AI video summarizer + curated Watch
          Next / Read More links; a summary turns into a study guide
          via handleTurnIntoGuide, which prefills the generator. */}
      {section === "video-hub" && (
        <section className="mt-8 animate-fade-up">
          <VideoResearchHub
            userId={user?.id ?? null}
            ageTier={effectiveAgeTier}
            onTurnIntoGuide={handleTurnIntoGuide}
          />
        </section>
      )}

      {/* Video Studio (Batch 3, item 10) — standalone nav section:
          AI Video Explainer with animated scenes, synced voiceover,
          chapters, captions and download. */}
      {section === "video-studio" && (
        <section className="mt-8 animate-fade-up">
          <VideoStudio
            ageTier={effectiveAgeTier}
            initialTopic={videoImport?.topic}
            initialNotes={videoImport?.notes}
            onWatchComplete={() => {
              activity.recordSectionCompleted();
              setCelebration("Video watched to the end — +15 coins");
            }}
            onLaunchArena={(topic, content) => {
              writePendingArenaExport({ topic, content });
              goToSection("arena");
            }}
          />
        </section>
      )}

      {/* Empty state hint */}
      {section === "generate" && !result && !loading && (
        <div className="mt-6 flex items-start gap-3 rounded-2xl border border-dashed border-brand-300 bg-white/70 p-5 text-sm leading-relaxed text-ink-500">
          <Upload className="mt-0.5 h-5 w-5 shrink-0 text-brand-500" />
          <p>
            Your study guide, quiz, and Battle Arena game will appear here once
            you generate them. Everything is created fresh from your own notes —
            nothing is pre-filled.
          </p>
        </div>
      )}

      {/* Wave 68: full feature directory moved to /features —
          one quiet strip here instead of the whole catalogue. */}
      {section === "home" && (
        <div className="mt-10 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-ink-100 bg-white p-5 shadow-sm">
          <div>
            <p className="text-base font-extrabold tracking-tight text-ink-900">Everything in StudySMART, organized by what you want to do</p>
            <p className="mt-0.5 text-sm text-ink-500">Home · Study Guides · Battle Arena · Homework · Music · Friends · My Pet · Focus</p>
          </div>
          <a href="/features" className="shrink-0 rounded-full border border-ink-200 bg-white px-4 py-2 text-sm font-bold text-brand-700 shadow-sm transition hover:border-brand-300">Browse all features</a>
        </div>
      )}

      {/* Wave 54 — Your Path progress map: subject lanes of real
          mastered/weak/next concept nodes, tap → guide/review/test. */}
      {section === "home" && (
        <div id="your-path" className="mt-10 scroll-mt-32">
          <YourPath
            userId={user?.id ?? null}
            onOpenGuide={openGuideDetail}
            onReview={() => goToSection("review")}
            onMakeGuide={(topic) => {
              if (topic) setInputText(topic);
              goToSection("generate");
              window.scrollTo({ top: 0, behavior: "smooth" });
            }}
            onTest={(node) => {
              if (isOpenableGuideKey(node.guideKey)) {
                openGuideDetail(node.guideKey);
              } else {
                setInputText(node.conceptTitle);
                goToSection("generate");
                window.scrollTo({ top: 0, behavior: "smooth" });
              }
            }}
          />
        </div>
      )}

      {/* Meet your bots — the three AI helpers, introduced up front on
          the Generate landing page, not buried in menus. */}
      {section === "home" && (
        <div className="mt-16">
        <CollapsibleBlock title="More ways to study" hint="AI helpers and live demos">
        <div className="hub-grid">
          <MeetYourBots />
          <TryItLive onPreset={(t)=>setInputText(t)} /><DemoTours /><EmergencySubPlan />
        </div>
        </CollapsibleBlock>
        </div>
      )}

      {/* Wave 112 — Brain Dump + Practice Worksheets, fixed. The
          brain-dump anchor used to wrap <PracticeWorksheet />, so
          Battle Arena → Brain Dump (and nav/search//features)
          showed the worksheet, and the real BrainDump only existed
          collapsed inside a generated guide. Both tools are Battle
          Arena screens hosted on this section (lib/hubScreens.ts),
          so they must render whenever their screen is open — even
          with a guide result on screen or one loading — or the
          screen-isolation CSS hides everything else and the student
          gets a blank page. They also show on the Generate landing
          (no result yet) so they are findable without the nav. */}
      {(section === "arena" || section === "practice") &&
        (hubScreen === "brain-dump" || hubScreen === "practice-worksheet") && (
          <div
            className={
              hubScreen === "brain-dump" || hubScreen === "practice-worksheet"
                ? "mx-auto mt-10 w-full max-w-3xl"
                : "mt-10 grid items-start gap-5 lg:grid-cols-2"
            }
          >
            <div id="practice-worksheet" className="scroll-mt-32">
              <PracticeWorksheet ageTier={effectiveAgeTier} />
            </div>
            <BrainDumpStandalone
              ageTier={effectiveAgeTier}
              onMakeGuide={(topic) => {
                setInputText(topic);
                goToAnchor("generate", "make-guide");
              }}
            />
          </div>
        )}


      {(section === "arena" || section === "practice") && hubScreen === "infinite-practice" && (
        <div id="infinite-practice" className="mx-auto mt-10 w-full max-w-3xl scroll-mt-32">
          <InfinitePracticeQuickStart guideTopic={result?.guideTitle} guideContent={result ? guideContentForGame : undefined} userId={user?.id ?? null} ageTier={effectiveAgeTier} />
        </div>
      )}

      {/* Hub tools below the fold (Wave 68 declutter): focus timer +
          pet study room, Panic Mode, Study Pact, mascot, syllabus
          scanner — same anchors, no longer above the generator. */}
      {(section === "focus" || section === "tasks" || section === "home") && (
        <div className="mt-10">
        <CollapsibleBlock title="Focus, pet & study tools" hint="Timer, Panic Mode, Study Pact, syllabus scanner">
        <div className="hub-grid">
          {/* Panic Mode on the hub itself (Dec 5 fix) — the bright red
              "Test Starts in 15 Mins!" button, ranking the top 20% of
              your most recent guide's concepts, plus the 3-minute
              rapid-fire check. With no saved guide yet it still shows
              and says to generate one first. */}
          {section === "focus" && (<div id="panic-mode"><PanicMode facts={hubPanicFacts} /></div>)}
          {/* Study Pact (Wave 43 Job B): friends-only daily goal,
              tracked from real activity — replaces the old manual
              check-in Study Buddy Pact card. */}
          {/* Wave 45 Part 5 — Call Parent card by the mascot room
              (linked family children only). */}
          {section === "home" && <CallParentButton userId={user?.id ?? null} variant="card" />}
          {/* Evolving Mascot (Batch 3, item 1) + Syllabus Scanner
              (item 3) — on the Study Hub, next to the focus timer. */}
          {section === "home" && (<MascotWidget
            key={user?.id ?? "guest"}
            userId={user?.id ?? null}
            xp={activity.xp}
            streak={activity.streak}
            lastStudyDate={lastStudyDate}
            todayKey={todayKey()}
            egg={petEgg}
            onEggChange={handlePetEggChange}
            onChoosePet={() => { setAdoptRequested(true); setPetChoiceDismissed(false); }}
            accuracyPct={(() => {
              let answered = 0, correct = 0;
              for (const d of Object.values(activity.state.days)) {
                answered += d.questionsAnswered; correct += d.questionsCorrect;
              }
              return answered > 0 ? Math.round((correct / answered) * 100) : null;
            })()}
            displayStreak={protectedStreak.streak}
          />)}
{section === "tasks" && (<div id="syllabus-scanner"><SyllabusScanner onPlanFromDate={(d) => setTestDate(d)} /></div>)}
        </div>
        </CollapsibleBlock>
        </div>
      )}

      {/* Study Tools (Batch 3): Lab Simulator (item 21), Mega-Merge
          (item 20) and the Send-to-StudySMART bookmarklet (item 14) —
          on the Study Hub, available before a guide exists. */}
      {(section === "homework" || section === "generate" || section === "home") && (
        <div className="mt-6">
        <CollapsibleBlock title="Additional features — Labs & extra tools" hint="Reviews due, lab simulator, mega-merge">
        <div className="hub-grid">
          {/* Brain-Saver drip (Dec 5, job 5): the real in-app
              due-review queue — opted-in students see today's due
              reviews here on the Hub daily. No push notification;
              the queue below is the drip. */}
          {section === "home" && <BrainSaverDrip userId={user?.id ?? null} onOpenReview={() => goToSection("review")} />}
{section === "homework" && (<div id="lab-simulator"><LabSimulator /></div>)}
          {section === "generate" && (<div id="mega-merge"><MegaMerge userId={user?.id ?? null} /></div>)}
          {section === "homework" && (<div id="bookmarklet"><BookmarkletPanel /></div>)}
        </div>
        </CollapsibleBlock>
        </div>
      )}

      {user && petEgg && (needsPetChoice(petEgg) || (adoptRequested && isPetMaxed(protectedStreak.streak, petEgg.habitatTier))) && !petChoiceDismissed && (
        <PetChoiceModal
          eggName={petEgg.eggName}
          onChoose={handleChoosePet}
          onLater={() => setPetChoiceDismissed(true)}
        />
      )}

      </main>
      {/* Wave 76 IA mobile bottom nav: the four most-used top
          sections + More, which opens the full grouped sheet
          (same seven sections as desktop). */}
      {helpSheetOpen && (
        <div className="fixed inset-x-0 bottom-0 z-[60] md:hidden" role="dialog" aria-label="Homework">
          <button type="button" aria-label="Close Help" onClick={()=>setHelpSheetOpen(false)} className="fixed inset-0 bg-black/30" />
          <div className="relative mx-3 mb-[calc(env(safe-area-inset-bottom)+4.5rem)] rounded-3xl border border-ink-100 bg-white p-3 shadow-lift">
            <p className="px-2 pb-2 text-[11px] font-extrabold uppercase tracking-wider text-ink-400">Everyday helpers</p>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={()=>{setHelpSheetOpen(false);goToSection("homework");}} className="flex min-h-16 flex-col items-center justify-center gap-1 rounded-2xl bg-brand-50 px-2 text-sm font-extrabold text-ink-900"><NotebookPen className="h-6 w-6 text-brand-600"/>AI Tutor</button>
              <button type="button" onClick={()=>{setHelpSheetOpen(false);window.dispatchEvent(new Event("calculator-open"));}} className="flex min-h-16 flex-col items-center justify-center gap-1 rounded-2xl bg-brand-50 px-2 text-sm font-extrabold text-ink-900"><Calculator className="h-6 w-6 text-brand-600"/>Calculator</button>
            </div>
            <button type="button" onClick={()=>{setHelpSheetOpen(false);setMenuOpen(true);}} className="mt-2 w-full rounded-2xl px-3 py-2.5 text-sm font-bold text-brand-700">All Homework →</button>
          </div>
        </div>
      )}
      <nav aria-label="Mobile" className="fixed inset-x-0 bottom-0 z-50 grid grid-cols-7 border-t border-ink-100 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden">
        {([
          ["home","Home",HomeIcon],["generate","Guides",BookOpen],["arena","Arena",Swords],
        ] as const).map(([sec,label,Icon])=>(
          <button key={sec} type="button" onClick={()=>goToSection(sec)} aria-current={section===sec?"page":undefined} className={`flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-bold ${section===sec?"text-brand-700":"text-ink-500"}`}>
            <Icon className="h-6 w-6"/>{label}
          </button>))}
        <button type="button" onClick={()=>setHelpSheetOpen((v)=>!v)} aria-expanded={helpSheetOpen} aria-current={section==="homework"?"page":undefined} className={`flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-bold ${section==="homework"?"text-brand-700":"text-ink-500"}`}>
          <NotebookPen className="h-5 w-5"/><span className="whitespace-nowrap text-[10px]">Homework</span>
        </button>
        <button type="button" onClick={()=>goToSection("music")} aria-current={section==="music"?"page":undefined} className={`flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-bold ${section==="music"?"text-brand-700":"text-ink-500"}`}>
          <Music className="h-5 w-5"/>Music
        </button>
        <button type="button" onClick={()=>goToSection("friends")} aria-current={section==="friends"?"page":undefined} className={`flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-bold ${section==="friends"?"text-brand-700":"text-ink-500"}`}>
          <Users className="h-5 w-5"/>Friends
        </button>
        <button type="button" onClick={()=>goToSection("pet")} aria-current={section==="pet"?"page":undefined} className={`flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-bold ${section==="pet"?"text-brand-700":"text-ink-500"}`}>
          <PetMark className="h-7 w-7"/>My Pet
        </button>
      </nav>
      {helpSheetOpen && (
        <div className="fixed inset-0 z-[60] md:hidden" role="dialog" aria-modal="true" aria-label="Homework: AI Assistant, AI Tutor and Calculator">
          <button type="button" aria-label="Close help" onClick={()=>setHelpSheetOpen(false)} className="absolute inset-0 bg-ink-900/40" />
          <div className="absolute inset-x-0 bottom-0 rounded-t-3xl bg-white p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-lift">
            <p className="text-center text-[11px] font-extrabold uppercase tracking-[0.18em] text-ink-400">Help</p>
            <div className="mt-3 grid grid-cols-3 gap-3">
              <button type="button" onClick={()=>{setHelpSheetOpen(false); setTutorTitle("AI Study Assistant"); setTutorContext(undefined); setTutorOpen(true);}} className="flex min-h-20 flex-col items-center justify-center gap-1.5 rounded-2xl bg-gradient-to-br from-brand-500 to-brand-700 p-4 text-white shadow-glow">
                <Bot className="h-7 w-7" aria-hidden /><span className="text-sm font-extrabold">AI Assistant</span><span className="text-[11px] opacity-90">Ask anything</span>
              </button>
              <button type="button" onClick={()=>{setHelpSheetOpen(false); goToSection("homework");}} className="flex min-h-20 flex-col items-center justify-center gap-1.5 rounded-2xl border border-brand-100 bg-brand-50 p-4 text-ink-900">
                <NotebookPen className="h-7 w-7 text-brand-600" aria-hidden /><span className="text-sm font-extrabold">AI Tutor</span><span className="text-[11px] text-ink-500">Homework Help</span>
              </button>
              <button type="button" onClick={()=>{setHelpSheetOpen(false); window.dispatchEvent(new Event("calculator-open"));}} className="flex min-h-20 flex-col items-center justify-center gap-1.5 rounded-2xl bg-ink-900 p-4 text-white">
                <CalculatorIcon className="h-7 w-7" aria-hidden /><span className="text-sm font-extrabold">Calculator</span><span className="text-[11px] opacity-90">Graphing + scientific</span>
              </button>
            </div>
            <button type="button" onClick={()=>setHelpSheetOpen(false)} className="mt-3 w-full rounded-full border border-ink-200 py-3 text-sm font-bold text-ink-600">Close</button>
          </div>
        </div>
      )}


      {/* Main footer (Wave 38 Job B): the "Praise for StudySMART"
          band is the footer's top band — real curated reviews
          only, honest empty state until they exist — with the
          subtle Leave a Review link in its header. */}
      <footer className={`mx-auto max-w-7xl px-4 pb-24 pt-4 sm:px-6 ${hubScreen ? "hidden" : ""}`}>
        <PraiseForStudySMART />
        <p className="mt-4 text-center text-xs text-ink-400">
          StudySMART — learn anything, smarter. Reviews shown here are from
          real verified accounts; nobody is paid or prompted to write a
          positive one.
        </p>
        <FooterSitemap onSection={goToSection} hiddenSections={navHiddenSections.length ? navHiddenSections : undefined} signedIn={user !== null} canSeeTeacherPortal={canSeeTeacherPortal} />
        <nav className="mt-2 flex flex-wrap justify-center gap-x-3 gap-y-0 text-xs underline [&>a]:inline-flex [&>a]:min-h-10 [&>a]:items-center [&>a]:px-1 [&>button]:inline-flex [&>button]:min-h-10 [&>button]:items-center [&>button]:px-1">
          <a href="/features/study-guides">AI Study Guides</a>
          <a href="/features/battle-arena">3D Battle Arena</a>
          <a href="/features/music-studio">Music Studio</a>
          <a href="/features/graphing-calculator">Graphing Calculator</a>
          <a href="/features/live-tutor">AI Video</a>
          <a href="/features/memorize">Memorize</a>
          <a href="/features/homework-help">Homework Help</a>
          <a href="/schools">For Schools</a>
          <a href="/browse">Browse Guides</a>
          <a href="/demo">Teacher Demo</a>
          <a href="/whats-new">What&apos;s New</a>
          <a href="/help-center">Help Center</a>
          <a href="/upgrade-pricing">Pricing</a>
          <a href="/about">Our Story</a>
          <a href="/founder">About the Founder</a>
          <a href="/founder#note">Talk to the Founder</a>
          <button type="button" onClick={() => window.dispatchEvent(new Event("help-us-decide-open"))}>Help us decide</button>
        </nav>
      </footer>

      {/* Wave 38 Job B — milestone review popup host (Brain Dump /
          Music Studio milestones announce from their components;
          the popup asks once per account, ever). */}
      <ReviewPromptHost />


      {/* Wave 118: big centered Focus Timer clock (dock clock button). */}
      {focusClockOpen && (
        <div className="fixed inset-0 z-[95] flex items-center justify-center bg-ink-950/60 p-3" role="dialog" aria-modal="true" aria-label="Focus Timer clock" onClick={() => setFocusClockOpen(false)}>
          <div className="max-h-[94dvh] w-full max-w-lg overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="mb-2 flex justify-end">
              <button type="button" onClick={() => setFocusClockOpen(false)} aria-label="Close Focus Timer clock" className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full bg-white text-lg font-black text-ink-700 shadow">✕</button>
            </div>
            <FocusTimer
              key={`clock-${user?.id ?? "signed-out"}`}
              userId={user?.id ?? null}
              completedSessions={activity.totalFocusSessions}
              onFocusComplete={(tabLocked, minutes) => {
                activity.recordFocusSession(tabLocked, minutes);
                recordStudyPactActivity("pomodoro");
                setCelebration(`Focus session done — +${minutes * 10} coins!`);
              }}
            />
          </div>
        </div>
      )}

      <CornerDock
        showBackToTop={showBackToTop}
        onAiTutor={() => { setTutorTitle("AI Study Assistant"); setTutorContext(undefined); setTutorOpen(true); }}
        onPet={() => goToSection("pet")}
        petLabel={petEgg?.petName ? `${petEgg.petName} (My Pet)` : "My Pet"}
        petAvatar={user && canonicalPetSpecies(petEgg, profile?.avatar_choice) ? <Avatar displayName={petEgg?.petName ?? "Pet"} avatarChoice={canonicalPetSpecies(petEgg, profile?.avatar_choice)} size={36} /> : undefined}
      />
      <TutorPanel
        open={tutorOpen}
        onClose={() => setTutorOpen(false)}
        studyGuide={result?.studyGuide}
        context={tutorContext}
        title={tutorTitle}
        prefill={tutorPrefill}
        ageTier={effectiveAgeTier}
      />

      {/* The subtitle names the generated guide only. Never fall back
          to the raw topic-box input: before a guide exists that input
          is whatever the student happened to type (e.g. "feedback"),
          and echoing it makes the subtitle read "You're reviewing
          feedback". With no guide, the modal stays generic. */}
      <FeedbackModal
        open={feedbackOpen}
        onClose={() => {
          if (feedbackToast) notePopupClosed("feedback");
          setFeedbackOpen(false);
          setFeedbackToast(false);
        }}
        variant={feedbackToast ? "toast" : "modal"}
        topic={result?.guideTitle}
        userId={user?.id ?? null}
      />

      {/* Wave 63 (#10 popup-only): explicit opens only (nav /
          account / footer) — never auto-open and block the page. */}
      <HelpUsDecidePopup
        userId={user?.id ?? null}
        allowAuto={false}
      />

      <ReferralClaim userId={user?.id ?? null} />
      {/* Wave 93 invite popup: Friends Invite button + milestone
          moments, coordinator-paced, never test/generating. */}
      <InviteFriendPopup
        userId={user?.id ?? null}
        suppressed={activeStudyMode !== null || resultView === "quiz" || loading}
        blocked={welcomeOpen || authOpen || feedbackOpen || showFreeWelcomePopup || showOnboardingWizard || menuOpen}
      />
      {/* Wave 60 newsletter signup popup — new accounts, current
          accounts, and signed-out visitors alike. Blocked while
          any other popup/modal is open (one at a time, queued),
          suppressed during test/focus sessions. Frequency rules
          in lib/newsletter.ts. */}
      <NewsletterPopup
        userId={user?.id ?? null}
        userEmail={user?.email ?? null}
        sectionId={section}
        blocked={
          welcomeOpen ||
          authOpen ||
          showOnboardingWizard ||
          preAuthWizardOpen ||
          showFreeWelcomePopup ||
          feedbackOpen ||
          tutorOpen ||
          menuOpen
        }
        suppressed={activeStudyMode !== null || resultView === "quiz" || loading || result !== null}
      />

      {/* Wave 66 personalization quiz: after the welcome
          walkthrough for new accounts, offered once to current
          accounts, never stacked, never during a test/result. */}
      <PersonalizationHost
        userId={user?.id ?? null}
        blocked={
          welcomeOpen || authOpen || feedbackOpen ||
          showFreeWelcomePopup || showOnboardingWizard ||
          section !== "generate" || result !== null || loading
        }
        onPersonalization={setPersonalization}
      />

      {/* Free-plan welcome popup (Wave 30 Job B): Upgrade to
          Scholar + join-your-school with five code sections.
          Mounts only when showFreeWelcomePopup holds — a Free
          individual learner whose onboarding is resolved, while
          the wizard and the generic welcome are both closed.
          onCodeJoined refreshes auth and routes to the portal
          for the just-verified role. */}
      <UpgradeScholarModal isScholarOrSchool={isScholar === true || matchedSchool !== null} />
      <FreeWelcomePopup
        open={freeWelcomeOpen}
        userId={user?.id ?? null}
        onClose={() => {
          setFreeWelcomeDismissed(true);
          notePopupClosed("free-welcome");
        }}
        onCodeJoined={(role, _schoolName, ownerBypass) => {
          // Wave 35 Job B — a teacher join lands PENDING: the
          // popup stays open showing the waiting message and the
          // user stays home (refresh picks up the pending state);
          // no portal route until a School Admin approves.
          if (role === "teacher" && !ownerBypass) {
            void refreshAuth();
            return;
          }
          setFreeWelcomeDismissed(true);
          notePopupClosed("free-welcome");
          // Explicit join action (not a modal close): land in the
          // portal for the just-verified role.
          router.push(roleRoute(role));
          void refreshAuth();
        }}
      />

      <AuthModal
        // Wave 36 Job B — open is exactly authOpen. Nothing
        // derives it from the wizard, detection, or version
        // state: those completing must never hide the modal.
        // The wizard waits behind it (onboardingWizardVisible)
        // and mounts only after the user closes this modal.
        open={authOpen}
        onClose={() => {
          setAuthOpen(false);
          setAuthAccountSection(null);
        }}
        initialMode={authInitialMode}
        initialAccountSection={authAccountSection ?? undefined}
        // Wave 12 Fix 4: the role the /?role= trial link
        // preselected, shown on the sign-up form.
        initialRole={trialRole ?? undefined}
        // Wave 25 Job C: the code this visitor already verified
        // in the pre-auth wizard — the signup notice says so
        // instead of "after creating your account, you'll enter
        // the school code".
        verifiedTrialCode={verifiedTrialCode ?? undefined}
        // Wave 15 Job 1: the unregistered-school banner in the
        // Plan & billing block (see the flag above).
        showUnregisteredSchoolBanner={showUnregisteredSchoolBanner}
        user={user}
        profile={profile}
        // Wave 23 Job D — whether THIS user's profile/role has
        // finished loading (profileUserId === user.id): the modal
        // must not render a version until the role is known, or
        // a teacher-role account flashes "Student" right after
        // sign-in. The old signal (onboardingState !== undefined)
        // also passed for the stale signed-out null. See
        // AuthModal's currentVersion.
        profileLoaded={user !== null && profileUserId === user.id}
        // Wave 27 Job C — the approved membership role (the detect
        // result) and whether the version is KNOWN for this user:
        // the modal resolves its version from the membership role
        // when the onboarding columns are null (the School Admin
        // who created the school), and stays on "Loading your
        // version…" until every role source has reported instead
        // of guessing from the device mirror. schoolPlanName is
        // the School Plan line: a School Plan account must never
        // be presented as Free in Plan & billing.
        membershipRole={membershipRole ?? undefined}
        versionReady={versionReady}
        // Wave 33 Job D — the onboarding role, from the same
        // read the page's knownVersion uses (onboardingState):
        // the modal used to read it only from the profile row,
        // a different query that lands at a different time (and
        // degrades separately), so the modal's derivation could
        // see "no role" while the page already knew "teacher" —
        // and then settle to the mirror's "Student". The profile
        // column is still the fallback when the prop is omitted
        // (the portal modals do not track onboarding).
        onboardingRole={onboardingState?.role ?? undefined}
        // Wave 31 Job F — whether this account's setup is still
        // open (see onboardingSetupOpen above): while open, the
        // modal never renders the shared device mirror's version
        // for an account with no per-account source — it shows
        // "Loading your version…" until the account's own role
        // lands (the Dec 10 re-test's Student flash).
        onboardingSetupOpen={onboardingSetupOpen}
        pendingTeacher={pendingTeacher}
        pendingSchoolName={pendingMembership?.schoolName ?? null}
        // Wave 29 Job B — tri-state: undefined while school
        // detection is still in flight (the modal shows "Loading
        // your plan…" instead of the Free copy), null once
        // detection has settled with no School Plan behind the
        // account (the Free copy is then honest), the school name
        // when a School Plan covers the account.
        schoolPlanName={
          schoolDetectionSettled
            ? (matchedSchool?.name ?? membershipSchoolName ?? null)
            : undefined
        }
        onAuthChanged={refreshAuth}
        // Wave 29 Job A — the account this modal session just
        // created: the wizard gate's just-created bypass reads
        // it. Wave 36 Job B — it never closes this modal; the
        // wizard mounts after the user closes it.
        onSignUpSuccess={(id) => setSignedUpUserId(id)}
        style={style}
        onStyleChange={setStyle}
      />

      {/* Onboarding wizard (Wave 8, Worker B's component — loaded
          lazily above, so this renders nothing until the file has
          landed). Mounts only when onboardingWizardVisible holds
          (the setup gate, and the Account modal closed by the user):
          signed in, profile loaded, onboarding not completed, school
          detection settled, no admin redirect pending or taken, and
          not dismissed this session. onDone refreshes the profile so
          the gate re-evaluates from the stored row; onSkip hides it
          for this session only. */}
      {onboardingWizardVisible && OnboardingWizard !== null && (
        <OnboardingWizard
          email={user?.email ?? null}
          // Wave 15 Job 1: the verified active school detection
          // matched for this email — the wizard names it on the
          // ask step. Null when no verified school matched.
          verifiedSchoolName={wizardSchoolHint ?? undefined}
          // Wave 12 Fix 4: the role the signed-out /?role= deep
          // link preselected — the wizard jumps to that role's
          // code step. Cleared here so a later manual sign-up in
          // the same session does not inherit a stale trial role.
          initialRole={trialRole ?? undefined}
          // Wave 26 Job C: the verified code, carried in page
          // state — the copy the sign-out cleanup racing the
          // sign-in burst never touches. Without it the wizard
          // could only read localStorage, and the Dec 9 re-test's
          // teacher run lost both stored copies there (wizard at
          // "ask", code box empty, while the signup modal had
          // shown "already checked").
          verifiedTrialCode={verifiedTrialCode ?? undefined}
          // Wave 26 Job C: resume on the individual screen after
          // a detection re-run remounts the wizard mid-choice.
          resumeStep={wizardResumeStep ?? undefined}
          onManualRolePick={(role) => {
            // Wave 25 Job C: the wizard's hand-picked role is the
            // role now — a remount re-applies this, not the stale
            // link role, and the signup modal names it too.
            setTrialRole(role);
            saveTrialRoleLocally(onboardingLocalStorage(), role);
          }}
          onStepChange={(step) => {
            // Wave 26 Job C — a step that resolves the /?role=
            // handoff clears the page's in-memory trial state
            // NOW, not when the wizard finishes: a detection
            // re-run remount before "Start learning" / "Enter
            // your portal" would otherwise re-apply the stale
            // initialRole prop and yank the user back to the code
            // step (the wizard already cleared the stored copies
            // at these transitions; the prop is the copy it could
            // not clear itself). The individual step also records
            // the resume step, so the remount comes back to the
            // individual screen instead of "ask".
            if (step === "individual") {
              setWizardResumeStep("individual");
              setTrialRole(null);
              setVerifiedTrialCode(null);
            } else if (step === "success" || step === "scholar-success") {
              setTrialRole(null);
              setVerifiedTrialCode(null);
            }
          }}
          onDone={() => {
            // Finishing setup is the user's explicit choice (Enter
            // your portal / Continue home inside the wizard).
            // Completion clears any persisted skip for this
            // account (Wave 16 Job D(d)): a finished setup must
            // not leave a stale skip behind.
            clearOnboardingSkippedLocally(
              onboardingLocalStorage(),
              user?.id
            );
            // Wave 18 Job B: the stored /?role= copy is cleared
            // here too (the wizard clears it when the handoff
            // resolves) — a finished setup must not preselect a
            // role for a later account on this device. Wave 25
            // Job C: the verified-code handoff clears here too.
            clearTrialRoleLocally(onboardingLocalStorage());
            clearVerifiedTrialCodeLocally(onboardingLocalStorage());
            // Wave 32 Job F — the just-created id clears here:
            // setup resolved, so the wizard gate's bypass stands
            // down.
            setSignedUpUserId(null);
            setOnboardingDismissed(true);
            setForceShowOnboarding(false);
            setWizardResumeStep(null);
            setTrialRole(null);
            setVerifiedTrialCode(null);
            void refreshAuth();
          }}
          onSkip={() => {
            // Wave 16 Job D(d): "Skip for now" persists per
            // account on this device — the old dismissal was
            // useState only, so the wizard reappeared on every
            // fresh tab. The "Finish setup" nudge re-opens it.
            markOnboardingSkippedLocally(
              onboardingLocalStorage(),
              user?.id
            );
            // Wave 18 Job B: skipping resolves the /?role=
            // handoff too — clear the stored copy (the wizard
            // clears it as well). Wave 25 Job C: the verified-code
            // handoff clears here too.
            clearTrialRoleLocally(onboardingLocalStorage());
            clearVerifiedTrialCodeLocally(onboardingLocalStorage());
            // Wave 32 Job F — the just-created id clears here
            // too: setup was skipped, the bypass stands down.
            setSignedUpUserId(null);
            setOnboardingDismissed(true);
            setForceShowOnboarding(false);
            setWizardResumeStep(null);
            setTrialRole(null);
            setVerifiedTrialCode(null);
          }}
        />
      )}

      {/* Pre-auth wizard (Wave 25 Job C): a signed-out /?role=
          visitor lands here DIRECTLY on the code step — no
          account yet, so the wizard runs in pre-auth mode (roles
          + code steps only). On a verified code the wizard saves
          the verified-code handoff and this opens the
          make-an-account modal instead; after account creation
          the wizard above mounts with the code pre-filled. On
          skip, both handoffs clear and the visitor is back on the
          plain home page. */}
      {user === null && preAuthWizardOpen && OnboardingWizard !== null && (
        <OnboardingWizard
          email={null}
          initialRole={trialRole ?? undefined}
          preAuth
          onCodeVerified={(verified) => {
            setVerifiedTrialCode(verified);
            // Wave 33 Job D — the pre-auth wizard has RESOLVED:
            // the restore/open effect must never re-open it over
            // the signup modal below.
            preAuthWizardResolvedRef.current = true;
            // The role is the verified one: the visitor may have
            // picked a different role inside the pre-auth wizard,
            // and the page's trialRole state still holds the
            // original link role. (onManualRolePick keeps it in
            // sync on every pick; this is the backstop.)
            setTrialRole(verified.role);
            saveTrialRoleLocally(onboardingLocalStorage(), verified.role);
            setPreAuthWizardOpen(false);
            setAuthInitialMode("signup");
            setAuthOpen(true);
          }}
          onManualRolePick={(role) => {
            setTrialRole(role);
            saveTrialRoleLocally(onboardingLocalStorage(), role);
          }}
          onDone={() => {
            setPreAuthWizardOpen(false);
          }}
          onSkip={() => {
            clearTrialRoleLocally(onboardingLocalStorage());
            clearVerifiedTrialCodeLocally(onboardingLocalStorage());
            // Wave 33 Job D — the pre-auth wizard has RESOLVED
            // (skipped): it must never re-open on its own.
            preAuthWizardResolvedRef.current = true;
            setPreAuthWizardOpen(false);
            setTrialRole(null);
            setVerifiedTrialCode(null);
          }}
        />
      )}

      {/* "Generating" popup: shown only while a guide is being built
          (loading) and not hidden. Hiding never cancels the request —
          the guide still appears when it is done. On failure `loading`
          goes false in generate()'s finally, so the popup closes and
          the existing error message shows exactly as before. */}
      {section === "generate" &&
        shouldShowGeneratingPopup({
          loading,
          hidden: generatingPopupHidden,
        }) && (
          <GeneratingPopup
            stage={generatingStage}
            elapsedMs={generatingElapsedMs}
            topic={inputText.trim() || undefined}
            progress={generatingProgress}
            onHide={() => setGeneratingPopupHidden(true)}
          />
        )}

      {/* Reopen pill while the popup is hidden and generation is still
          running — the visible status that brings the popup back. */}
      {section === "generate" &&
        shouldShowGeneratingPill({
          loading,
          hidden: generatingPopupHidden,
        }) && (
          <button
            type="button"
            onClick={() => setGeneratingPopupHidden(false)}
            className="fixed bottom-24 left-1/2 z-40 inline-flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-full bg-ink-900 px-4 py-2.5 text-sm font-bold text-white shadow-lift transition hover:bg-ink-800"
            aria-label={`Show generation progress, ${generatingProgress.percent}% done, ${formatElapsed(generatingElapsedMs)} so far`}
          >
            <Loader2 className="h-4 w-4 animate-spin" />
            Building your guide… {generatingProgress.percent}% ·{" "}
            {formatElapsed(generatingElapsedMs)} — show progress
          </button>
        )}

    </div>
  );
}
