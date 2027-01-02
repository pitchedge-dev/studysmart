"use client";
import TrophyCard from "@/components/TrophyCard";

import { useEffect, useRef, useState } from "react";
import {
  Camera,
  Check,
  ChevronRight,
  Download,
  FileText,
  ImagePlus,
  Link2,
  Loader2,
  Mic,
  Music,
  Pause,
  Play,
  RotateCcw,
  Square,
  Video,
  Volume2,
  X,
} from "lucide-react";
import { recordActivityNow, XP_PER_SECTION } from "@/lib/activity";
import { recordBinderItem } from "@/lib/binderItems";
import { authedFetch } from "@/lib/authedFetch";
import type { AgeTierId } from "@/lib/ageTier";
import MusicStudioExtras from "@/components/MusicStudioExtras";
import MusicInstrumentHub from "@/components/MusicInstrumentHub";
import MusicExplorer from "@/components/MusicExplorer";
import MusicOnboarding from "@/components/MusicOnboarding";
import type { MusicProfile } from "@/lib/musicProfile";
import {
  loadMusicProfileLocal, loadMusicProfileFromAccount,
  newestMusicProfile, saveMusicProfile,
} from "@/lib/musicProfileStore";
import MusicCalibration from "@/components/MusicCalibration";
import { useLookaheadMetronome } from "@/components/musicAudio";
import {
  calibrationCaveat,
  type CalibrationResult,
} from "@/lib/musicCalibration";
import { isSupabaseConfigured } from "@/lib/supabase";
import { announceReviewMilestone } from "@/lib/reviews";
import {
  processHomeworkFile,
  type PreparedAttachment,
} from "@/lib/homeworkUploads";
import {
  batchErrorMessage,
  chunkByCharBudget,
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
  splitExtractedTextAttachments,
} from "@/lib/imageBatch100";
import {
  buildScorecardSummary,
  centsBetween,
  centsToDirection,
  computeOverallScore,
  detectPitch,
  fluencyScoreFromGaps,
  frequencyToNearestNote,
  loadScorecards,
  meanOrNull,
  MUSIC_INSTRUMENTS,
  MUSIC_PARTS,
  noteNameToFrequency,
  pitchScoreFromCents,
  postureScoreFromSelfCheck,
  rhythmScoreFromTiming,
  saveScorecard,
  SCORE_CATEGORY_LABELS,
  toneScoreFromDynamics,
  PITCH_MIN_CONFIDENCE,
  RECORDING_SHARE_UNAVAILABLE_MESSAGE,
  uploadRecordingToStorage,
  type CategoryScores,
  type MusicInstrument,
  type MusicNote,
  type MusicPart,
  type SavedScorecard,
} from "@/lib/musicStudio";

/**
 * Music Studio — learn one part of a piece, note by note.
 *
 * STAGES: 1) upload + choose instrument/part, 2) AI part breakdown,
 * 3) camera coach (guided self-check — the camera is a mirror, it
 * does NOT verify you), 4) mic pitch test (note by note), 5) full
 * performance + scorecard.
 *
 * HONESTY RULES:
 * - No premade content: every note comes from the /api/music-part
 *   breakdown of what the student actually supplied. Nothing is
 *   pre-filled — instrument and part start unselected.
 * - An audio/YouTube URL is a reference link only. The audio itself
 *   is never analysed, and the UI says so.
 * - The camera never verifies posture or fingering. The coach shows
 *   the current note and its positioning guidance, the student
 *   confirms each note's position themselves, and the UI highlights
 *   it green. That is a self-check with the camera as a mirror.
 * - Scores come only from real measurements (pitch test cents,
 *   metronome timing, self-check confirmations, mic dynamics,
 *   silence gaps). A category with no data shows "not measured"
 *   and is left out of the overall score.
 * - There is no recording-upload backend, so there is no shareable
 *   recording link. Sharing is the downloaded file plus a copied
 *   plain-text scorecard summary. No link is ever fabricated.
 *   (Dec 5 gap closure: sharing now uploads the recording to the
 *   public "recordings" bucket in Supabase Storage — see
 *   uploadRecordingToStorage in lib/musicStudio.ts — and returns
 *   the real public URL. Until that bucket is created in the
 *   Supabase dashboard, the UI shows one honest line instead of a
 *   share button and download keeps working.)
 * - The app has no URL scheme for opening Music Studio directly
 *   (the only deep link in app/page.tsx is ?arena=1 for Battle
 *   Arena), so no "Open Music Studio" link is offered either.
 */

const STAGE_LABELS = [
  "Upload & choose part",
  "Part breakdown",
  "Camera coach",
  "Pitch test",
  "Perform & score",
] as const;

type Stage = 0 | 1 | 2 | 3 | 4;

interface PitchTestResult {
  /** Mean cents off at the moment the note was held in tune. */
  centsOff: number;
  heldMs: number;
}

interface PerformanceMeasurements {
  /** ms deviation of each detected onset vs its metronome beat. */
  onsetDeviationsMs: number[];
  /** Silence gaps between notes, in ms. */
  gapsMs: number[];
  rmsMin: number | null;
  rmsMax: number | null;
}

const SOUND_RMS_THRESHOLD = 0.02;
/** Hold a note within ±25 cents for this long to pass it. */
const PITCH_HOLD_MS = 800;
/** Chords for the optional backing track (C major, I–V–vi–IV).
 *  Labelled in the UI as generic chords that may not match the
 *  piece's key — they are a practice aid, not the piece. */
const BACKING_CHORDS: number[][] = [
  [261.63, 329.63, 392.0], // C
  [196.0, 246.94, 293.66], // G
  [220.0, 261.63, 329.63], // Am
  [174.61, 220.0, 261.63], // F
];

/** Generic positioning guidance per instrument (practice advice
 *  shown beside the diagram — not a measurement, not a verdict). */
const INSTRUMENT_GUIDANCE: Record<MusicInstrument, string> = {
  Piano:
    "Sit tall with both feet flat, wrists level with the keys, fingers curved like you're holding a small ball.",
  Guitar:
    "Keep the guitar body steady, thumb behind the neck, fingertips close to the frets — not on top of them.",
  Violin:
    "Hold the violin level on your shoulder, bow arm relaxed, left-hand fingers curved over the fingerboard.",
  Flute:
    "Stand tall, elbows relaxed away from your body, headjoint level — blow across the embouchure hole, not into it.",
  Clarinet:
    "Keep the clarinet at about 45°, chin flat, bottom lip over your teeth, fingers curved over the keys.",
  Trumpet:
    "Sit or stand tall, trumpet level, valves pressed straight down with your fingertips — don't palm them.",
  Saxophone:
    "Neck strap takes the weight, mouthpiece comes to you (not your head to it), fingers curved over the keys.",
  "Vocals/Choir":
    "Stand tall, shoulders relaxed, breathe low into your belly, jaw loose — let the sound come from the breath.",
  "Drums/Percussion":
    "Sit centered on the throne, sticks held loosely near the balance point, wrists do the work — not your arms.",
};

/** A simple labelled diagram for the selected instrument, drawn
 *  with plain SVG — a practice reference, not a stock image. The
 *  highlighted key/string/valve follows the current note's letter
 *  where the instrument has a fixed layout. */
function InstrumentDiagram({
  instrument,
  noteLetter,
}: {
  instrument: MusicInstrument;
  noteLetter: string;
}) {
  const letter = noteLetter.replace(/[^A-G]/g, "").toUpperCase();
  const whiteKeys = ["C", "D", "E", "F", "G", "A", "B"];
  if (instrument === "Piano") {
    return (
      <svg viewBox="0 0 280 90" className="w-full" role="img" aria-label="Piano keyboard diagram">
        {whiteKeys.map((k, i) => (
          <g key={k}>
            <rect
              x={10 + i * 38}
              y={10}
              width={36}
              height={70}
              rx={3}
              fill={k === letter ? "#a7f3d0" : "#ffffff"}
              stroke="#334155"
            />
            <text x={28 + i * 38} y={70} textAnchor="middle" fontSize={13} fill="#334155">
              {k}
            </text>
          </g>
        ))}
        <text x={140} y={88} textAnchor="middle" fontSize={10} fill="#64748b">
          Piano keys — the highlighted key is the current note
        </text>
      </svg>
    );
  }
  if (instrument === "Guitar") {
    const frets = [1, 2, 3, 4, 5];
    return (
      <svg viewBox="0 0 280 110" className="w-full" role="img" aria-label="Guitar fretboard diagram">
        {[0, 1, 2, 3, 4, 5].map((s) => (
          <line key={s} x1={10} y1={18 + s * 14} x2={270} y2={18 + s * 14} stroke="#94a3b8" strokeWidth={s === 0 ? 2 : 1} />
        ))}
        {frets.map((f) => (
          <line key={f} x1={10 + f * 48} y1={10} x2={10 + f * 48} y2={100} stroke="#64748b" strokeWidth={2} />
        ))}
        <circle cx={82} cy={53} r={8} fill="#34d399" />
        <text x={140} y={108} textAnchor="middle" fontSize={10} fill="#64748b">
          Fretboard — press just behind the fret, fingertip on the string
        </text>
      </svg>
    );
  }
  if (instrument === "Violin") {
    return (
      <svg viewBox="0 0 280 110" className="w-full" role="img" aria-label="Violin fingerboard diagram">
        <polygon points="110,10 170,10 190,100 90,100" fill="#fde68a" stroke="#92400e" />
        {[0, 1, 2, 3].map((s) => (
          <line key={s} x1={118 + s * 16} y1={12} x2={106 + s * 24} y2={98} stroke="#78350f" />
        ))}
        <circle cx={140} cy={45} r={7} fill="#34d399" />
        <text x={140} y={108} textAnchor="middle" fontSize={10} fill="#64748b">
          Fingerboard — curved fingers, fingertip stops the string
        </text>
      </svg>
    );
  }
  if (instrument === "Trumpet") {
    return (
      <svg viewBox="0 0 280 90" className="w-full" role="img" aria-label="Trumpet valves diagram">
        {[0, 1, 2].map((v) => (
          <g key={v}>
            <circle cx={80 + v * 60} cy={40} r={22} fill={v === 0 ? "#a7f3d0" : "#ffffff"} stroke="#334155" strokeWidth={2} />
            <text x={80 + v * 60} y={45} textAnchor="middle" fontSize={13} fill="#334155">
              {v + 1}
            </text>
          </g>
        ))}
        <text x={140} y={80} textAnchor="middle" fontSize={10} fill="#64748b">
          Valves 1–2–3 — press straight down with your fingertips
        </text>
      </svg>
    );
  }
  if (instrument === "Vocals/Choir") {
    return (
      <svg viewBox="0 0 280 110" className="w-full" role="img" aria-label="Singing posture diagram">
        <circle cx={140} cy={28} r={16} fill="#fde68a" stroke="#92400e" />
        <line x1={140} y1={44} x2={140} y2={85} stroke="#334155" strokeWidth={3} />
        <line x1={140} y1={55} x2={110} y2={70} stroke="#334155" strokeWidth={3} />
        <line x1={140} y1={55} x2={170} y2={70} stroke="#334155" strokeWidth={3} />
        <line x1={140} y1={85} x2={120} y2={105} stroke="#334155" strokeWidth={3} />
        <line x1={140} y1={85} x2={160} y2={105} stroke="#334155" strokeWidth={3} />
        <text x={140} y={108} textAnchor="middle" fontSize={10} fill="#64748b">
          Tall posture, low belly breath, loose jaw
        </text>
      </svg>
    );
  }
  if (instrument === "Drums/Percussion") {
    return (
      <svg viewBox="0 0 280 100" className="w-full" role="img" aria-label="Drum kit diagram">
        <circle cx={70} cy={55} r={24} fill="#ffffff" stroke="#334155" strokeWidth={2} />
        <text x={70} y={59} textAnchor="middle" fontSize={10} fill="#334155">Snare</text>
        <circle cx={150} cy={40} r={18} fill="#fde68a" stroke="#92400e" strokeWidth={2} />
        <text x={150} y={44} textAnchor="middle" fontSize={10} fill="#334155">Hi-hat</text>
        <circle cx={215} cy={60} r={26} fill="#ffffff" stroke="#334155" strokeWidth={2} />
        <text x={215} y={64} textAnchor="middle" fontSize={10} fill="#334155">Kick</text>
        <text x={140} y={95} textAnchor="middle" fontSize={10} fill="#64748b">
          Sit centered — wrists do the work, not your arms
        </text>
      </svg>
    );
  }
  // Flute, Clarinet, Saxophone — wind instruments: key layout.
  return (
    <svg viewBox="0 0 280 90" className="w-full" role="img" aria-label="Wind instrument keys diagram">
      <rect x={20} y={34} width={240} height={14} rx={7} fill="#e2e8f0" stroke="#64748b" />
      {[0, 1, 2, 3, 4, 5].map((k) => (
        <circle key={k} cx={55 + k * 36} cy={41} r={11} fill={k === 1 ? "#a7f3d0" : "#ffffff"} stroke="#334155" strokeWidth={2} />
      ))}
      <text x={140} y={80} textAnchor="middle" fontSize={10} fill="#64748b">
        Keys in a row — curved fingers, press the center of each key
      </text>
    </svg>
  );
}

export default function MusicStudio({
  userId = null,
  ageTier,
  onMeasuredScore,
}: {
  /** Signed-in user id, when one exists (same pattern as
   *  ReviewQueue / ProgressDashboard in app/page.tsx). Scores and
   *  coins are stored per account; signed-out play uses the shared
   *  local key, like the rest of the app. */
  userId?: string | null;
  /** Student's age/grade tier — the fingering hints are worded
   *  for it. Optional: when absent, authedFetch below lets the
   *  route read the signed-in profile tier instead. */
  ageTier?: AgeTierId;
  /** Reports the real scorecard overall (fresh performance first,
   *  else the latest saved scorecard) for the Virtual Ensemble
   *  take contract; null = not measured, never invented. */
  onMeasuredScore?: (overall: number | null) => void;
}) {
  // ---- Stage 1: source material + instrument/part -------------------------
  const [stage, setStage] = useState<Stage>(0);
  const [pieceTitle, setPieceTitle] = useState("");
  const [pastedText, setPastedText] = useState("");
  const [audioUrl, setAudioUrl] = useState("");
  const [attachments, setAttachments] = useState<PreparedAttachment[]>([]);
  const [attachError, setAttachError] = useState<string | null>(null);
  /** A file is being read (image resize / PDF text extraction are
   *  async) — shown so the student sees something is happening
   *  between picking the file and the attachment appearing. */
  const [attachBusy, setAttachBusy] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<BatchProgress | null>(null);
  // Wave 41 Job A — 100+ sheet-music photos: chunked-read progress
  // + accounting; cache so regenerating doesn't re-read them.
  const [extractionProgress, setExtractionProgress] =
    useState<ExtractionProgress | null>(null);
  const [imageIncludedNote, setImageIncludedNote] = useState<string | null>(null);
  const extractionCacheRef = useRef<{
    key: string;
    textAttachments: { kind: "text"; name: string; text: string }[];
    note: string;
  } | null>(null);
  const [instrument, setInstrument] = useState<MusicInstrument | "">("");
  // Wave 59: onboarding profile (instrument + experience + goal),
  // saved to the account; studio organized into three tabs instead
  // of one endless scroll.
  const [musicProfile, setMusicProfile] = useState<MusicProfile | null>(null);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [studioTab, setStudioTab] = useState<"instrument" | "learn" | "tools">("instrument");
  // Wave 103: a Music tool screen (Tuner/Warmup/…) opens the
  // Practice tools tab directly — its own screen, no scrolling.
  useEffect(() => {
    const open = () => { setStudioTab("tools"); setShowOnboarding(false); };
    if (window.location.hash.startsWith("#music/") || new URLSearchParams(window.location.search).get("anchor")?.startsWith("music-")) open();
    window.addEventListener("studysmart:music-tools", open);
    return () => window.removeEventListener("studysmart:music-tools", open);
  }, []);
  useEffect(() => {
    let cancelled = false;
    const local = loadMusicProfileLocal(userId);
    if (local) { setMusicProfile(local); setInstrument(local.instrument); }
    void loadMusicProfileFromAccount(userId).then((account) => {
      if (cancelled) return;
      const best = newestMusicProfile(local, account);
      if (best) {
        setMusicProfile(best); setInstrument(best.instrument);
        if (best === account && account) void saveMusicProfile(userId, account);
      } else {
        let skipped = false;
        try {
          // Wave 60: skip is timestamped; re-offer after 30 days
          // (legacy "1" = skipped long ago, one re-offer due).
          const raw = localStorage.getItem("studysmart-music-onboarding-skipped");
          if (raw && raw !== "1") {
            const at = Date.parse(raw);
            skipped = Number.isFinite(at) && Date.now() - at < 30 * 24 * 60 * 60 * 1000;
          }
        } catch { /* ignore */ }
        if (!skipped && !window.location.hash.startsWith("#music/") && !new URLSearchParams(window.location.search).get("anchor")?.startsWith("music-")) setShowOnboarding(true);
      }
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);
  function handleOnboardingDone(profile: MusicProfile) {
    setMusicProfile(profile);
    setInstrument(profile.instrument);
    setShowOnboarding(false);
    void saveMusicProfile(userId, profile);
  }
  function handleOnboardingSkip() {
    setShowOnboarding(false);
    try { localStorage.setItem("studysmart-music-onboarding-skipped", new Date().toISOString()); } catch { /* ignore */ }
  }
  const [part, setPart] = useState<MusicPart | "">("");
  const imageInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // ---- Stage 2: part breakdown ---------------------------------------------
  const [notes, setNotes] = useState<MusicNote[] | null>(null);
  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);
  const [tempoBpm, setTempoBpm] = useState(80);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [previewIndex, setPreviewIndex] = useState(0);

  // ---- Stage 3: camera coach ------------------------------------------------
  const videoRef = useRef<HTMLVideoElement>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const [cameraOn, setCameraOn] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState<number[]>([]);
  const [coachNoteIndex, setCoachNoteIndex] = useState(0);

  // ---- Stage 4: mic pitch test ----------------------------------------------
  const micStreamRef = useRef<MediaStream | null>(null);
  const micAnalyserRef = useRef<AnalyserNode | null>(null);
  const [micError, setMicError] = useState<string | null>(null);
  const [pitchTestRunning, setPitchTestRunning] = useState(false);
  const [testIndex, setTestIndex] = useState(0);
  const [livePitch, setLivePitch] = useState<{
    frequencyHz: number;
    confidence: number;
    cents: number | null;
  } | null>(null);
  const [heldMs, setHeldMs] = useState(0);
  const [pitchResults, setPitchResults] = useState<
    Record<number, PitchTestResult>
  >({});
  const [pitchSkipped, setPitchSkipped] = useState<number[]>([]);
  const heldMsRef = useRef(0);
  const pitchIntervalRef = useRef<number | null>(null);
  // The pitch-test interval reads the current test index through
  // this ref so it never works on a stale note.
  const testIndexRef = useRef(0);
  useEffect(() => {
    testIndexRef.current = testIndex;
  }, [testIndex]);

  // ---- Stage 5: performance + scorecard --------------------------------------
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const [recording, setRecording] = useState(false);
  const [recordedUrl, setRecordedUrl] = useState<string | null>(null);
  /** The recorded file itself, kept so "Copy share link" can
   *  upload it — the object URL above is only for playback /
   *  download and cannot be uploaded. */
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  /** Share-link state: idle → uploading → copied (link shown) /
   *  unavailable (Supabase not configured, or the recordings
   *  bucket does not exist yet — one honest line, download still
   *  works) / failed (upload error — a plain retry message). */
  const [shareStatus, setShareStatus] = useState<
    "idle" | "uploading" | "copied" | "unavailable" | "failed"
  >("idle");
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [shareMessage, setShareMessage] = useState<string | null>(null);
  const [metronomeOn, setMetronomeOn] = useState(true);
  // Wave 43 Job G — 3s mic/camera calibration gates every scored
  // run (pitch test + performance). The result (incl. a too-loud
  // warning the student chose to continue past) is attached to the
  // score display as a caveat.
  const [calibration, setCalibration] = useState<CalibrationResult | null>(null);
  const [pendingCalibration, setPendingCalibration] = useState<
    "pitch" | "performance" | null
  >(null);
  const calibrationRef = useRef<CalibrationResult | null>(null);
  const [backingOn, setBackingOn] = useState(false);
  const [perfError, setPerfError] = useState<string | null>(null);
  const [scorecard, setScorecard] = useState<{
    categories: CategoryScores;
    overall: number | null;
    measurements: PerformanceMeasurements;
    calibration: CalibrationResult | null;
  } | null>(null);
  const [xpAwarded, setXpAwarded] = useState(false);
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  const [savedCards, setSavedCards] = useState<SavedScorecard[]>([]);
  const perfRef = useRef<{
    startTime: number;
    nextNoteIndex: number;
    sounding: boolean;
    silentSince: number | null;
    onsetDeviationsMs: number[];
    gapsMs: number[];
    rmsMin: number | null;
    rmsMax: number | null;
  } | null>(null);
  const perfIntervalRef = useRef<number | null>(null);

  // ---- Shared audio -----------------------------------------------------------
  const audioCtxRef = useRef<AudioContext | null>(null);
  const previewTimersRef = useRef<number[]>([]);

  useEffect(() => {
    const cards = loadScorecards(userId);
    setSavedCards(cards);
    onMeasuredScore?.(
      cards.find((c) => c.overall !== null)?.overall ?? null
    );
    return () => {
      // Stop any live streams / timers when the section unmounts.
      cameraStreamRef.current?.getTracks().forEach((t) => t.stop());
      micStreamRef.current?.getTracks().forEach((t) => t.stop());
      if (pitchIntervalRef.current !== null)
        window.clearInterval(pitchIntervalRef.current);
      if (perfIntervalRef.current !== null)
        window.clearInterval(perfIntervalRef.current);
      previewTimersRef.current.forEach((t) => window.clearTimeout(t));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function getAudioCtx(): AudioContext | null {
    try {
      if (!audioCtxRef.current) {
        const Ctor =
          window.AudioContext ??
          (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext;
        if (!Ctor) return null;
        audioCtxRef.current = new Ctor();
      }
      if (audioCtxRef.current.state === "suspended") {
        void audioCtxRef.current.resume();
      }
      return audioCtxRef.current;
    } catch {
      return null;
    }
  }

  // Lookahead metronome + backing on the one audio clock (Wave 43
  // Job G) — beat n at anchor + n × seconds-per-beat exactly, no
  // setInterval drift against the onset measurements.
  const perfMetronome = useLookaheadMetronome(getAudioCtx);

  function playTone(
    frequencyHz: number,
    startAtSec: number,
    durationSec: number,
    volume = 0.2,
    type: OscillatorType = "triangle"
  ): void {
    const ctx = getAudioCtx();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.value = frequencyHz;
    gain.gain.setValueAtTime(0, ctx.currentTime + startAtSec);
    gain.gain.linearRampToValueAtTime(
      volume,
      ctx.currentTime + startAtSec + 0.02
    );
    gain.gain.exponentialRampToValueAtTime(
      0.001,
      ctx.currentTime + startAtSec + Math.max(durationSec, 0.05)
    );
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(ctx.currentTime + startAtSec);
    osc.stop(ctx.currentTime + startAtSec + Math.max(durationSec, 0.05) + 0.05);
  }

  // ---- Upload handling (same patterns as lib/homeworkUploads.ts) --------------
  async function handlePickedFiles(files: FileList | null): Promise<void> {
    if (!files || files.length === 0) return;
    // Wave 38 Job C — no count cap; batch with progress, every
    // file staged or plainly errored.
    setAttachError(null);
    setAttachBusy(true);
    try {
      const incoming = Array.from(files);
      const batchCount =
        attachments.filter((a) => a.kind === "image").length +
        incoming.filter((f) => f.type.startsWith("image/")).length;
      const { values, errors } = await processFilesInBatch<File, PreparedAttachment>(
        incoming,
        async (file) => {
          const result = await processHomeworkFile(file, batchCount);
          return "error" in result
            ? { error: result.error }
            : { value: result.attachment };
        },
        setUploadProgress,
      );
      if (values.length > 0) setAttachments((prev) => [...prev, ...values]);
      const notice = batchErrorMessage(errors);
      if (notice) setAttachError(notice);
    } finally {
      setUploadProgress(null);
      setAttachBusy(false);
    }
  }

  function removeAttachment(index: number): void {
    setAttachments((prev) => prev.filter((_, i) => i !== index));
  }

  function audioUrlValid(value: string): boolean {
    if (value.trim().length === 0) return true;
    try {
      const parsed = new URL(value.trim());
      return parsed.protocol === "http:" || parsed.protocol === "https:";
    } catch {
      return false;
    }
  }

  const hasSource =
    attachments.length > 0 ||
    pastedText.trim().length > 0 ||
    audioUrl.trim().length > 0;
  const canGenerate =
    hasSource && instrument !== "" && part !== "" && audioUrlValid(audioUrl);

  // ---- Part generation ---------------------------------------------------------
  async function generatePart(): Promise<void> {
    if (!canGenerate || !instrument || !part) return;
    setGenerating(true);
    setGenError(null);
    setNotes(null);
    setScorecard(null);
    setPitchResults({});
    setPitchSkipped([]);
    setConfirmed([]);
    setTestIndex(0);
    setXpAwarded(false);
    try {
      // Wave 41 Job A: 100+ sheet-music photos are read in chunks
      // first (notation transcribed per chunk) and the combined
      // text feeds ONE part breakdown — every page contributes.
      // Small sets keep the direct vision path.
      let effectiveAttachments = attachments;
      const imageAttachments = attachments.filter(
        (a) => a.kind === "image" && a.dataUrl,
      );
      if (
        needsChunkedExtraction(
          imageAttachments.map((a) => ({ dataUrl: a.dataUrl as string })),
        )
      ) {
        const cacheKey = imageAttachments
          .map((a) => `${a.name}:${(a.dataUrl as string).length}`)
          .join("|");
        let textAttachments;
        if (extractionCacheRef.current?.key === cacheKey) {
          textAttachments = extractionCacheRef.current.textAttachments;
          setImageIncludedNote(extractionCacheRef.current.note);
        } else {
          const extracted = await extractImagesInChunks(
            imageAttachments.map((a) => ({
              name: a.name,
              dataUrl: a.dataUrl as string,
            })),
            { purpose: "music", onProgress: setExtractionProgress },
          );
          setExtractionProgress(null);
          const note = includedImagesCopy(extracted.accounting);
          setImageIncludedNote(note);
          if (extracted.accounting.included === 0) {
            setGenError(note);
            return;
          }
          textAttachments = splitExtractedTextAttachments(
            extracted.text,
            `Read from your ${extracted.accounting.included} sheet-music photos`,
          );
          extractionCacheRef.current = { key: cacheKey, textAttachments, note };
        }
        effectiveAttachments = [
          ...attachments.filter((a) => a.kind !== "image"),
          ...textAttachments,
        ];
      } else if (imageAttachments.length > 0) {
        setImageIncludedNote(
          includedImagesCopy({
            picked: imageAttachments.length,
            included: imageAttachments.length,
            errors: [],
          }),
        );
      }
      const bodyAttachments = [
        ...effectiveAttachments.map((a) => ({
          kind: a.kind,
          name: a.name,
          ...(a.dataUrl ? { dataUrl: a.dataUrl } : {}),
          ...(a.text ? { text: a.text } : {}),
          ...(a.truncated ? { truncated: true } : {}),
        })),
        ...(pastedText.trim().length > 0
          ? [
              {
                kind: "text" as const,
                name: "Pasted notes / lyrics",
                text: pastedText.trim().slice(0, 20000),
              },
            ]
          : []),
      ];
      // authedFetch (Wave 10): the route reads ageTier from the
      // body first, then the signed-in profile — so the fingering
      // hints are worded for this student even before an owner
      // threads the prop down. Signed out, plain fetch + default.
      // Chunked sends (Wave 38): attachments travel in batches
      // under the body budget; notes from every batch are merged
      // (deduped) so no image is dropped however many there are.
      const batches = chunkByCharBudget(bodyAttachments, (a) =>
        ("dataUrl" in a && typeof a.dataUrl === "string" ? a.dataUrl.length : 0) +
        ("text" in a && typeof a.text === "string" ? a.text.length : 0),
      );
      recordBinderItem("music", pieceTitle.trim() || "Untitled piece", instrument);
      const mergedNotes: MusicNote[] = [];
      const seenNotes = new Set<string>();
      for (const batch of batches.length > 0 ? batches : [[]]) {
        // eslint-disable-next-line no-await-in-loop
        const res = await authedFetch("/api/music-part", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            instrument,
            part,
            title: pieceTitle.trim() || "Untitled piece",
            audioUrl: audioUrl.trim() || undefined,
            attachments: batch,
            ageTier,
            experienceLevel: musicProfile?.level,
            musicGoal: musicProfile?.goal,
          }),
        });
        // eslint-disable-next-line no-await-in-loop
        const data = (await res.json()) as {
          notes?: MusicNote[];
          error?: string;
        };
        if (!res.ok || !data.notes) {
          setGenError(
            data.error ??
              "The part breakdown could not be generated. Please try again."
          );
          return;
        }
        for (const note of data.notes) {
          const key = JSON.stringify(note);
          if (!seenNotes.has(key)) {
            seenNotes.add(key);
            mergedNotes.push(note);
          }
        }
      }
      setNotes(mergedNotes);
      setStage(1);
    } catch {
      setGenError(
        "The part breakdown could not be generated. Please try again."
      );
    } finally {
      setGenerating(false);
    }
  }

  // ---- Synth preview ------------------------------------------------------------
  function stopPreview(): void {
    previewTimersRef.current.forEach((t) => window.clearTimeout(t));
    previewTimersRef.current = [];
    setPreviewPlaying(false);
  }

  function playPreview(fromIndex = 0): void {
    if (!notes || notes.length === 0) return;
    stopPreview();
    const beatSec = 60 / tempoBpm;
    setPreviewPlaying(true);
    setPreviewIndex(fromIndex);
    let delayMs = 0;
    for (let i = fromIndex; i < notes.length; i++) {
      const note = notes[i];
      const freq = noteNameToFrequency(note.note);
      const durationSec = Math.max(note.durationBeats, 0.25) * beatSec;
      if (freq !== null) {
        const atMs = delayMs;
        const dur = durationSec;
        const idx = i;
        previewTimersRef.current.push(
          window.setTimeout(() => {
            playTone(freq, 0, dur * 0.95, 0.2);
            setPreviewIndex(idx);
          }, atMs)
        );
      }
      delayMs += durationSec * 1000;
    }
    previewTimersRef.current.push(
      window.setTimeout(() => setPreviewPlaying(false), delayMs + 100)
    );
  }

  // ---- Camera coach (guided self-check — camera is a mirror) -------------------
  async function startCamera(): Promise<void> {
    setCameraError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user" },
        audio: false,
      });
      cameraStreamRef.current?.getTracks().forEach((t) => t.stop());
      cameraStreamRef.current = stream;
      setCameraOn(true);
      requestAnimationFrame(() => {
        if (videoRef.current && cameraStreamRef.current) {
          videoRef.current.srcObject = cameraStreamRef.current;
          videoRef.current.play().catch(() => undefined);
        }
      });
    } catch {
      setCameraError(
        "The camera couldn't be opened — check the browser permission and try again. You can still do the self-check below without video."
      );
      setCameraOn(false);
    }
  }

  function stopCamera(): void {
    cameraStreamRef.current?.getTracks().forEach((t) => t.stop());
    cameraStreamRef.current = null;
    setCameraOn(false);
    if (videoRef.current) videoRef.current.srcObject = null;
  }

  function confirmCoachNote(index: number): void {
    setConfirmed((prev) => (prev.includes(index) ? prev : [...prev, index]));
    if (notes && index < notes.length - 1) setCoachNoteIndex(index + 1);
  }

  // ---- Mic + pitch test -----------------------------------------------------------
  async function ensureMic(): Promise<AnalyserNode | null> {
    setMicError(null);
    try {
      if (!micStreamRef.current) {
        micStreamRef.current = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        });
      }
      const ctx = getAudioCtx();
      if (!ctx) {
        setMicError("Audio isn't available in this browser.");
        return null;
      }
      if (!micAnalyserRef.current) {
        const source = ctx.createMediaStreamSource(micStreamRef.current);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 4096;
        source.connect(analyser);
        micAnalyserRef.current = analyser;
      }
      return micAnalyserRef.current;
    } catch {
      setMicError(
        "The microphone couldn't be opened — check the browser permission and try again. The pitch test needs the mic."
      );
      return null;
    }
  }

  function stopPitchLoop(): void {
    if (pitchIntervalRef.current !== null) {
      window.clearInterval(pitchIntervalRef.current);
      pitchIntervalRef.current = null;
    }
    setPitchTestRunning(false);
    setLivePitch(null);
    setHeldMs(0);
    heldMsRef.current = 0;
  }

  function startPitchTest(): void {
    if (!notes || notes.length === 0) return;
    // Calibration first — no note-by-note scoring in an unchecked room.
    setPendingCalibration("pitch");
  }

  async function beginPitchTest(): Promise<void> {
    if (!notes || notes.length === 0) return;
    const analyser = await ensureMic();
    if (!analyser) return;
    setTestIndex(0);
    setPitchResults({});
    setPitchSkipped([]);
    heldMsRef.current = 0;
    setPitchTestRunning(true);
    const buffer = new Float32Array(4096);
    pitchIntervalRef.current = window.setInterval(() => {
      analyser.getFloatTimeDomainData(buffer);
      const detected = detectPitch(buffer, analyser.context.sampleRate);
      const current = notes[testIndexRef.current];
      if (!current) return;
      const targetFreq = noteNameToFrequency(current.note);
      if (!detected || detected.confidence < PITCH_MIN_CONFIDENCE) {
        setLivePitch(null);
        heldMsRef.current = 0;
        setHeldMs(0);
        return;
      }
      const cents =
        targetFreq !== null ? centsBetween(detected.frequencyHz, targetFreq) : null;
      setLivePitch({ frequencyHz: detected.frequencyHz, confidence: detected.confidence, cents });
      if (cents !== null && Math.abs(cents) <= 25) {
        heldMsRef.current += 100;
        setHeldMs(heldMsRef.current);
        if (heldMsRef.current >= PITCH_HOLD_MS) {
          const idx = testIndexRef.current;
          setPitchResults((prev) => ({
            ...prev,
            [idx]: { centsOff: cents, heldMs: heldMsRef.current },
          }));
          heldMsRef.current = 0;
          setHeldMs(0);
          if (idx + 1 >= notes.length) {
            stopPitchLoop();
            setTestIndex(notes.length);
          } else {
            setTestIndex(idx + 1);
          }
        }
      } else {
        heldMsRef.current = 0;
        setHeldMs(0);
      }
    }, 100);
  }

  function skipPitchNote(index: number): void {
    setPitchSkipped((prev) => (prev.includes(index) ? prev : [...prev, index]));
    heldMsRef.current = 0;
    setHeldMs(0);
    if (!notes) return;
    if (index + 1 >= notes.length) {
      stopPitchLoop();
      setTestIndex(notes.length);
    } else {
      setTestIndex(index + 1);
    }
  }

  const pitchTestComplete =
    !!notes &&
    notes.length > 0 &&
    notes.every((_, i) => pitchResults[i] !== undefined || pitchSkipped.includes(i));
  const pitchTestedCount = notes
    ? notes.filter((_, i) => pitchResults[i] !== undefined).length
    : 0;

  // ---- Performance recording + measurement ---------------------------------------
  function expectedOnsetMs(index: number): number {
    if (!notes) return 0;
    const beatMs = (60 / tempoBpm) * 1000;
    let beats = 0;
    for (let i = 0; i < index && i < notes.length; i++) {
      beats += notes[i].durationBeats;
    }
    return beats * beatMs;
  }

  function stopPerformanceTimers(): void {
    if (perfIntervalRef.current !== null) {
      window.clearInterval(perfIntervalRef.current);
      perfIntervalRef.current = null;
    }
    perfMetronome.stop();
  }

  function startPerformance(): void {
    if (!notes || notes.length === 0 || recording) return;
    // Calibration first — no /100 run in an unchecked room.
    setPendingCalibration("performance");
  }

  async function beginPerformance(): Promise<void> {
    if (!notes || notes.length === 0 || recording) return;
    setPerfError(null);
    setScorecard(null);
    setRecordedUrl(null);
    setRecordedBlob(null);
    setShareStatus("idle");
    setShareUrl(null);
    setShareMessage(null);
    setXpAwarded(false);
    // The mic is needed for timing / dynamics / gap measurement.
    // If it is denied, the performance still records nothing
    // measurable — the scorecard then says so instead of guessing.
    const analyser = await ensureMic().catch(() => null);
    const tracks: MediaStreamTrack[] = [];
    if (micStreamRef.current) {
      tracks.push(...micStreamRef.current.getAudioTracks());
    }
    if (cameraOn && cameraStreamRef.current) {
      tracks.push(...cameraStreamRef.current.getVideoTracks());
    }
    if (tracks.length === 0) {
      setPerfError(
        "Nothing to record with — the microphone is off and the camera is off. Allow the microphone to record a performance."
      );
      return;
    }
    const combined = new MediaStream(tracks);
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(combined);
    } catch {
      setPerfError("Recording isn't supported in this browser.");
      return;
    }
    recordedChunksRef.current = [];
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) recordedChunksRef.current.push(event.data);
    };
    recorder.onstop = () => {
      const blob = new Blob(recordedChunksRef.current, {
        type: recorder.mimeType || "audio/webm",
      });
      setRecordedBlob(blob);
      setRecordedUrl(URL.createObjectURL(blob));
    };
    perfRef.current = {
      // Provisional; re-anchored to the metronome's audio-clock
      // anchor below so expected onsets line up with the clicks.
      startTime: performance.now(),
      nextNoteIndex: 0,
      sounding: false,
      silentSince: null,
      onsetDeviationsMs: [],
      gapsMs: [],
      rmsMin: null,
      rmsMax: null,
    };
    try {
      recorder.start(250);
    } catch {
      setPerfError("Recording couldn't start — try again.");
      return;
    }
    recorderRef.current = recorder;
    setRecording(true);
    // Metronome + backing on the one audio clock; beat 0 is the
    // anchor, and onset measurement is mapped onto the same instant
    // so rhythm deviations are measured against the real grid.
    const anchor = perfMetronome.start({
      tempoBpm,
      beatsPerMeasure: 4,
      metronomeOn,
      backingChords: backingOn ? BACKING_CHORDS : null,
    });
    const ctx = getAudioCtx();
    if (anchor !== null && ctx && perfRef.current) {
      perfRef.current.startTime =
        performance.now() + (anchor - ctx.currentTime) * 1000;
    }
    if (analyser) {
      const buffer = new Float32Array(4096);
      perfIntervalRef.current = window.setInterval(() => {
        const perf = perfRef.current;
        if (!perf) return;
        analyser.getFloatTimeDomainData(buffer);
        let sum = 0;
        for (let i = 0; i < buffer.length; i++) sum += buffer[i] * buffer[i];
        const rms = Math.sqrt(sum / buffer.length);
        const now = performance.now();
        if (rms > SOUND_RMS_THRESHOLD) {
          if (perf.rmsMin === null || rms < perf.rmsMin) perf.rmsMin = rms;
          if (perf.rmsMax === null || rms > perf.rmsMax) perf.rmsMax = rms;
          if (!perf.sounding) {
            // Rising edge = a note onset.
            perf.sounding = true;
            if (perf.silentSince !== null) {
              perf.gapsMs.push(now - perf.silentSince);
              perf.silentSince = null;
            }
            if (perf.nextNoteIndex < (notes?.length ?? 0)) {
              const expected = expectedOnsetMs(perf.nextNoteIndex);
              perf.onsetDeviationsMs.push(now - perf.startTime - expected);
              perf.nextNoteIndex += 1;
            }
          }
        } else if (perf.sounding) {
          perf.sounding = false;
          perf.silentSince = now;
        }
      }, 50);
    }
  }

  function stopPerformance(): void {
    stopPerformanceTimers();
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      try {
        recorder.stop();
      } catch {
        // Already stopped.
      }
    }
    recorderRef.current = null;
    setRecording(false);
    const perf = perfRef.current;
    const measurements: PerformanceMeasurements = {
      onsetDeviationsMs: perf?.onsetDeviationsMs ?? [],
      gapsMs: perf?.gapsMs ?? [],
      rmsMin: perf?.rmsMin ?? null,
      rmsMax: perf?.rmsMax ?? null,
    };
    perfRef.current = null;
    finishPerformance(measurements);
  }

  function finishPerformance(measurements: PerformanceMeasurements): void {
    if (!notes) return;
    const testedCents = Object.values(pitchResults).map((r) =>
      Math.abs(r.centsOff)
    );
    const categories: CategoryScores = {
      pitch: pitchScoreFromCents(meanOrNull(testedCents)),
      rhythm: rhythmScoreFromTiming(
        meanOrNull(measurements.onsetDeviationsMs.map((d) => Math.abs(d)))
      ),
      posture: postureScoreFromSelfCheck(confirmed.length, notes.length),
      tone: toneScoreFromDynamics(measurements.rmsMin, measurements.rmsMax),
      fluency: fluencyScoreFromGaps(meanOrNull(measurements.gapsMs)),
    };
    const { overall } = computeOverallScore(categories);
    setScorecard({ categories, overall, measurements, calibration: calibrationRef.current });
    onMeasuredScore?.(overall);
    // Wave 38 Job B — a real Music Studio score of 85+/100 is a
    // review milestone (the host asks once per account, ever,
    // after a delay so the scorecard is seen first). A null
    // overall (not measured) never announces.
    if (overall !== null && overall >= 85) {
      announceReviewMilestone("music-studio");
    }
    // One completion coins award per finished performance (the same
    // +15 "completed section" award the rest of the app uses).
    // Guarded so re-renders never double-award.
    if (!xpAwarded) {
      recordActivityNow("section", { userId });
      setXpAwarded(true);
    }
    const card: SavedScorecard = {
      id: `music-${Date.now()}`,
      pieceTitle: pieceTitle.trim() || "Untitled piece",
      instrument: instrument || "—",
      part: part || "—",
      overall,
      categories,
      notesPlayed: notes.length,
      recordedAt: new Date().toISOString(),
    };
    setSavedCards(saveScorecard(card, userId));
  }

  function downloadRecording(): void {
    if (!recordedUrl) return;
    const a = document.createElement("a");
    a.href = recordedUrl;
    a.download = "music-studio-performance.webm";
    a.click();
  }

  /**
   * Share the recording: upload the file to the public recordings
   * bucket in Supabase Storage and copy the real public URL. This
   * is the student's own tap — nothing uploads on its own. When
   * Supabase is not configured, or the bucket has not been created
   * in the dashboard yet, there is no link to offer: the status
   * becomes "unavailable" and the UI shows the one honest line
   * while download keeps working. No URL is ever fabricated.
   */
  async function shareRecording(): Promise<void> {
    if (!recordedBlob || shareStatus === "uploading") return;
    setShareStatus("uploading");
    setShareMessage(null);
    const result = await uploadRecordingToStorage(recordedBlob, {
      pieceTitle: pieceTitle.trim() || "Untitled piece",
      userId,
    });
    if (result.ok) {
      setShareUrl(result.url);
      try {
        await navigator.clipboard.writeText(result.url);
        setShareStatus("copied");
        setShareMessage("Share link copied — anyone with the link can play the recording.");
      } catch {
        // Clipboard blocked: the link is shown below to copy by hand.
        setShareStatus("copied");
        setShareMessage("Share link ready — copy it below.");
      }
      return;
    }
    if (result.reason === "not-configured" || result.reason === "bucket-missing") {
      setShareStatus("unavailable");
      return;
    }
    setShareStatus("failed");
    setShareMessage("Couldn't upload the recording — try again, or download it instead.");
  }

  async function copyScorecardSummary(): Promise<void> {
    if (!scorecard || !notes) return;
    const summary = buildScorecardSummary({
      pieceTitle: pieceTitle.trim() || "Untitled piece",
      instrument: instrument || "—",
      part: part || "—",
      categories: scorecard.categories,
      overall: scorecard.overall,
      notesPlayed: notes.length,
      recordedAt: new Date().toLocaleString(),
    });
    try {
      await navigator.clipboard.writeText(summary);
      setCopyStatus("Copied — paste it anywhere.");
    } catch {
      // Clipboard blocked: fall back to selecting the text.
      const textarea = document.createElement("textarea");
      textarea.value = summary;
      document.body.appendChild(textarea);
      textarea.select();
      try {
        document.execCommand("copy");
        setCopyStatus("Copied — paste it anywhere.");
      } catch {
        setCopyStatus("Copy didn't work — select the summary below by hand.");
      }
      document.body.removeChild(textarea);
    }
  }

  function resetAll(): void {
    stopPreview();
    stopPitchLoop();
    stopCamera();
    setStage(0);
    setNotes(null);
    setScorecard(null);
    setRecordedUrl(null);
    setRecordedBlob(null);
    setShareStatus("idle");
    setShareUrl(null);
    setShareMessage(null);
    setConfirmed([]);
    setPitchResults({});
    setPitchSkipped([]);
    setTestIndex(0);
    setGenError(null);
    setXpAwarded(false);
  }

  const currentTestNote = notes?.[testIndex] ?? null;
  const currentTestTarget =
    currentTestNote !== null
      ? noteNameToFrequency(currentTestNote.note)
      : null;
  const currentTestNearest =
    livePitch !== null
      ? frequencyToNearestNote(livePitch.frequencyHz)
      : null;
  const coachNote = notes?.[coachNoteIndex] ?? null;
  const coachNoteFreq =
    coachNote !== null ? noteNameToFrequency(coachNote.note) : null;

  return (
    <div className="animate-fade-up">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-extrabold tracking-tight sm:text-2xl">
            <Music className="h-5 w-5" /> Music Studio
          </h2>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-ink-500">
            Learn one part of a piece, note by note: break it down, check
            your position with the camera as a mirror, test each note with
            the mic, then perform it and get a score from real measurements.
          </p>
        </div>
        {notes && (
          <button type="button" className="btn-secondary" onClick={resetAll}>
            <RotateCcw className="h-4 w-4" /> Start a new piece
          </button>
        )}
      </div>

      <div className="mt-5"><MusicExplorer /></div>
      {showOnboarding ? (
        <div className="mt-5">
          <MusicOnboarding initial={musicProfile}
            onDone={handleOnboardingDone} onSkip={handleOnboardingSkip} />
        </div>
      ) : (
      <>
      <div className="chip-rail mt-5" role="tablist" aria-label="Music Studio sections">
        {([
          ["instrument", "🎻 My Instrument"],
          ["learn", "🎼 Learn a Piece"],
          ["tools", "🛠 Practice Tools"],
        ] as const).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={studioTab === id}
            onClick={() => setStudioTab(id)}
            className={`rounded-full px-4 py-2 text-sm font-extrabold shadow transition ${
              studioTab === id
                ? "bg-gradient-to-r from-violet-600 to-fuchsia-500 text-white scale-105"
                : "bg-ink-100 text-ink-600 hover:bg-ink-200 dark:bg-ink-800 dark:text-ink-200"}`}>
            {label}
          </button>
        ))}
      </div>

      {studioTab === "instrument" && (
        <div className="space-y-5">
          <MusicInstrumentHub instrument={instrument} musicProfile={musicProfile}
            onEditProfile={() => setShowOnboarding(true)} />
        </div>
      )}

      {studioTab === "learn" && (
      <>

      {/* Step indicator */}
      <ol className="mt-4 flex flex-wrap gap-2">
        {STAGE_LABELS.map((label, i) => (
          <li
            key={label}
            className={`rounded-full px-3 py-1 text-xs font-semibold ${
              stage === i
                ? "bg-brand-600 text-white"
                : i < stage
                  ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"
                  : "bg-ink-100 text-ink-500 dark:bg-ink-800"
            }`}
          >
            {i + 1}. {label}
          </li>
        ))}
      </ol>

      {/* ------------------------------------------------ Stage 1: upload */}
      {stage === 0 && (
        <div className="mt-4 space-y-4">
          <div>
            <label htmlFor="music-title" className="text-sm font-semibold">
              Piece title
            </label>
            <input
              id="music-title"
              type="text"
              value={pieceTitle}
              onChange={(e) => setPieceTitle(e.target.value)}
              placeholder="e.g. the name of the piece you're learning"
              className="mt-1 w-full rounded-xl border border-ink-200 bg-white px-3 py-2 text-sm dark:border-ink-700 dark:bg-ink-800"
            />
          </div>

          <div>
            <p className="text-sm font-semibold">Sheet music or notes</p>
            <p className="text-xs text-ink-500">
              Add at least one source — 100+ sheet-music photos welcome,
              every page is read and used. Photos are resized in the
              browser before sending; PDFs are read as text here, on
              your device.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                className="btn-secondary"
                disabled={attachBusy}
                onClick={() => imageInputRef.current?.click()}
              >
                <ImagePlus className="h-4 w-4" /> Photos of sheet music (100+ OK)
              </button>
              <button
                type="button"
                className="btn-secondary"
                disabled={attachBusy}
                onClick={() => fileInputRef.current?.click()}
              >
                <FileText className="h-4 w-4" /> PDF or text file
              </button>
              <input
                ref={imageInputRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(e) => {
                  void handlePickedFiles(e.target.files);
                  e.target.value = "";
                }}
              />
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.txt,.md"
                multiple
                className="hidden"
                onChange={(e) => {
                  void handlePickedFiles(e.target.files);
                  e.target.value = "";
                }}
              />
            </div>
            {attachments.length > 0 && (
              <ul className="mt-2 space-y-2">
                {attachments.map((a, i) => (
                  <li
                    key={`${a.name}-${i}`}
                    className="flex items-center gap-3 rounded-xl border border-ink-200 p-2 text-sm dark:border-ink-700"
                  >
                    {a.dataUrl ? (
                      <img
                        src={a.dataUrl}
                        alt={a.name}
                        className="h-12 w-12 rounded-lg object-cover"
                      />
                    ) : (
                      <FileText className="h-5 w-5 shrink-0 text-ink-400" />
                    )}
                    <span className="min-w-0 flex-1 truncate">{a.name}</span>
                    <button
                      type="button"
                      aria-label={`Remove ${a.name}`}
                      onClick={() => removeAttachment(i)}
                      className="rounded-lg p-1 text-ink-400 hover:bg-ink-100 dark:hover:bg-ink-700"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <UploadProgressBar progress={uploadProgress} />
            <ExtractionProgressBar progress={extractionProgress} />
            <StagedImagesSummary
              images={attachments
                .filter((a) => a.kind === "image" && a.dataUrl)
                .map((a) => ({ dataUrl: a.dataUrl as string }))}
            />
            {imageIncludedNote && (
              <p className="mt-2 text-xs font-semibold text-ink-600" role="status">
                {imageIncludedNote}
              </p>
            )}
            {attachBusy && !uploadProgress && (
              <p className="mt-2 text-sm text-ink-500">
                Reading your file…
              </p>
            )}
            {attachError && (
              <p className="mt-2 text-sm text-red-600">{attachError}</p>
            )}
          </div>

          <div>
            <label htmlFor="music-pasted" className="text-sm font-semibold">
              Or paste notes, lyrics or tabs
            </label>
            <textarea
              id="music-pasted"
              value={pastedText}
              onChange={(e) => setPastedText(e.target.value)}
              rows={5}
              placeholder="Paste the notes, lyrics or tab here…"
              className="mt-1 w-full rounded-xl border border-ink-200 bg-white px-3 py-2 text-sm dark:border-ink-700 dark:bg-ink-800"
            />
          </div>

          <div>
            <label htmlFor="music-url" className="text-sm font-semibold">
              Or a YouTube / audio link (reference only)
            </label>
            <input
              id="music-url"
              type="url"
              value={audioUrl}
              onChange={(e) => setAudioUrl(e.target.value)}
              placeholder="https://…"
              className="mt-1 w-full rounded-xl border border-ink-200 bg-white px-3 py-2 text-sm dark:border-ink-700 dark:bg-ink-800"
            />
            {!audioUrlValid(audioUrl) && (
              <p className="mt-1 text-sm text-red-600">
                That doesn&apos;t look like a web link.
              </p>
            )}
            {audioUrlValid(audioUrl) && audioUrl.trim().length > 0 && (
              <p className="mt-1 text-sm">
                <a
                  href={audioUrl.trim()}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-brand-600 underline"
                >
                  <Link2 className="h-4 w-4" /> Open the link
                </a>{" "}
                <span className="text-ink-500">
                  — the audio itself is not analyzed. The breakdown works
                  from your pasted text or the named piece.
                </span>
              </p>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="music-instrument" className="text-sm font-semibold">
                Instrument
              </label>
              <select
                id="music-instrument"
                value={instrument}
                onChange={(e) =>
                  setInstrument(e.target.value as MusicInstrument | "")
                }
                className="mt-1 w-full rounded-xl border border-ink-200 bg-white px-3 py-2 text-sm dark:border-ink-700 dark:bg-ink-800"
              >
                <option value="">Choose an instrument…</option>
                {MUSIC_INSTRUMENTS.map((inst) => (
                  <option key={inst} value={inst}>
                    {inst}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="music-part" className="text-sm font-semibold">
                Specific part
              </label>
              <select
                id="music-part"
                value={part}
                onChange={(e) => setPart(e.target.value as MusicPart | "")}
                className="mt-1 w-full rounded-xl border border-ink-200 bg-white px-3 py-2 text-sm dark:border-ink-700 dark:bg-ink-800"
              >
                <option value="">Choose a part…</option>
                {MUSIC_PARTS.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {!canGenerate && (
            <p className="text-sm text-ink-500">
              To break down a part, add a source above and choose both an
              instrument and a part.
            </p>
          )}
          <button
            type="button"
            className="btn-primary"
            disabled={!canGenerate || generating}
            onClick={() => void generatePart()}
          >
            {generating ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" /> Breaking down
                your part…
              </>
            ) : (
              <>
                Break down my part <ChevronRight className="h-4 w-4" />
              </>
            )}
          </button>
          {genError && <p className="text-sm text-red-600">{genError}</p>}
        </div>
      )}

      {/* ------------------------------------------- Stage 2: part breakdown */}
      {stage === 1 && notes && (
        <div className="mt-4 space-y-4">
          <p className="text-sm text-ink-500">
            {notes.length} note{notes.length === 1 ? "" : "s"} in the{" "}
            {part} part for {instrument} —{" "}
            {pieceTitle.trim() || "Untitled piece"}. Hear it below, then
            check each note&apos;s position with the camera coach.
          </p>
          <div className="overflow-x-auto rounded-2xl border border-ink-200 dark:border-ink-700">
            <table className="w-full min-w-[520px] text-sm">
              <thead>
                <tr className="border-b border-ink-200 bg-ink-50 text-left dark:border-ink-700 dark:bg-ink-800">
                  <th className="px-3 py-2">#</th>
                  <th className="px-3 py-2">Note</th>
                  <th className="px-3 py-2">Letter</th>
                  <th className="px-3 py-2">Beats</th>
                  <th className="px-3 py-2">Sound</th>
                  <th className="px-3 py-2">Fingering hint</th>
                </tr>
              </thead>
              <tbody>
                {notes.map((n, i) => {
                  const freq = noteNameToFrequency(n.note);
                  return (
                    <tr
                      key={`${n.note}-${i}`}
                      className={`border-b border-ink-100 dark:border-ink-800 ${
                        previewPlaying && previewIndex === i
                          ? "bg-brand-50 dark:bg-brand-950/40"
                          : ""
                      }`}
                    >
                      <td className="px-3 py-2">{i + 1}</td>
                      <td className="px-3 py-2 font-semibold">{n.note}</td>
                      <td className="px-3 py-2">{n.letter}</td>
                      <td className="px-3 py-2">{n.durationBeats}</td>
                      <td className="px-3 py-2">
                        {freq !== null ? `${freq.toFixed(1)} Hz` : "—"}
                      </td>
                      <td className="px-3 py-2">{n.fingeringHint || "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="rounded-2xl border border-ink-200 p-4 dark:border-ink-700">
            <p className="text-sm font-semibold">
              Hear your part (synthesized — no audio files)
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-3">
              {previewPlaying ? (
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={stopPreview}
                >
                  <Pause className="h-4 w-4" /> Pause
                </button>
              ) : (
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => playPreview(previewIndex)}
                >
                  <Play className="h-4 w-4" /> Play part
                </button>
              )}
              <label className="flex items-center gap-2 text-sm">
                Tempo
                <input
                  type="range"
                  min={40}
                  max={160}
                  value={tempoBpm}
                  onChange={(e) => setTempoBpm(Number(e.target.value))}
                  aria-label="Tempo in beats per minute"
                />
                <span className="font-semibold">{tempoBpm} BPM</span>
              </label>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn-primary"
              onClick={() => setStage(2)}
            >
              Continue to camera coach <ChevronRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setStage(0)}
            >
              Back to upload
            </button>
          </div>
        </div>
      )}

      {/* --------------------------------------------- Stage 3: camera coach */}
      {stage === 2 && notes && instrument && (
        <div className="mt-4 space-y-4">
          <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 text-sm leading-relaxed text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-100">
            <strong>How this works:</strong> the camera is a mirror, not a
            judge. It cannot verify your posture or fingering. Look at the
            note and its guidance, check your own position, and confirm
            each note yourself — confirmed notes turn green.
          </div>

          {instrument && coachNote && (
            <div className="rounded-2xl border border-ink-200 p-4 dark:border-ink-700">
              <InstrumentDiagram
                instrument={instrument}
                noteLetter={coachNote.letter}
              />
              <p className="mt-2 text-sm text-ink-500">
                {INSTRUMENT_GUIDANCE[instrument]}
              </p>
            </div>
          )}

          <div className="relative overflow-hidden rounded-2xl border border-ink-200 bg-black dark:border-ink-700">
            {cameraOn ? (
              <video
                ref={videoRef}
                playsInline
                muted
                className="aspect-video w-full object-cover"
              />
            ) : (
              <div className="flex aspect-video w-full flex-col items-center justify-center gap-3 p-6 text-center">
                <Video className="h-8 w-8 text-ink-400" />
                <p className="max-w-md text-sm text-ink-400">
                  Camera off. Turn it on to use it as a mirror while you
                  check each note — or do the self-check without video.
                </p>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => void startCamera()}
                >
                  <Camera className="h-4 w-4" /> Turn on camera
                </button>
              </div>
            )}
            {cameraOn && (
              <>
                {/* Alignment guide overlay */}
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-0"
                >
                  <div className="absolute inset-x-8 top-1/2 h-px bg-white/70" />
                  <div className="absolute inset-y-8 left-1/2 w-px bg-white/70" />
                  <div className="absolute left-1/2 top-8 -translate-x-1/2 rounded-full bg-black/60 px-3 py-1 text-xs font-semibold text-white">
                    Line your hands up with the guides
                  </div>
                </div>
                <button
                  type="button"
                  className="btn-secondary absolute bottom-3 right-3"
                  onClick={stopCamera}
                >
                  Turn camera off
                </button>
              </>
            )}
          </div>
          {cameraError && (
            <p className="text-sm text-red-600">{cameraError}</p>
          )}

          {coachNote && (
            <div className="rounded-2xl border border-ink-200 p-4 dark:border-ink-700">
              <p className="text-sm text-ink-500">
                Note {coachNoteIndex + 1} of {notes.length}
              </p>
              <p className="mt-1 text-2xl font-extrabold">
                {coachNote.note} <span className="text-base font-semibold text-ink-500">({coachNote.letter})</span>
              </p>
              <p className="mt-1 text-sm">{coachNote.fingeringHint}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => {
                    const freq = coachNoteFreq;
                    if (freq !== null) playTone(freq, 0, 0.8, 0.2);
                  }}
                >
                  <Volume2 className="h-4 w-4" /> Hear this note
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  disabled={confirmed.includes(coachNoteIndex)}
                  onClick={() => confirmCoachNote(coachNoteIndex)}
                >
                  <Check className="h-4 w-4" />
                  {confirmed.includes(coachNoteIndex)
                    ? "Position confirmed ✓"
                    : "Confirm my position"}
                </button>
              </div>
              <p className="mt-2 text-sm text-ink-500">
                {confirmed.length} of {notes.length} notes confirmed. Notes
                you don&apos;t confirm simply don&apos;t count toward the
                posture score.
              </p>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn-primary"
              onClick={() => setStage(3)}
            >
              Continue to pitch test <ChevronRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setStage(1)}
            >
              Back to breakdown
            </button>
          </div>
        </div>
      )}

      {/* ----------------------------------------------- Stage 4: pitch test */}
      {stage === 3 && notes && (
        <div className="mt-4 space-y-4">
          <p className="text-sm leading-relaxed text-ink-500">
            Play or sing each note into the microphone. Hold it in tune
            (within ±25 cents) for just under a second to pass it. The
            performance unlocks only once every note has a result — or
            you&apos;ve skipped it, in which case it simply isn&apos;t
            scored for pitch.
          </p>
          {micError && <p className="text-sm text-red-600">{micError}</p>}

          {pendingCalibration === "pitch" && (
            <MusicCalibration
              purpose="the pitch test"
              existing={calibration}
              onDone={(result) => {
                setCalibration(result);
                calibrationRef.current = result;
                setPendingCalibration(null);
                void beginPitchTest();
              }}
              onCancel={() => setPendingCalibration(null)}
            />
          )}

          {!pitchTestRunning && !pitchTestComplete && pendingCalibration !== "pitch" && (
            <button
              type="button"
              className="btn-primary"
              onClick={startPitchTest}
            >
              <Mic className="h-4 w-4" /> Start pitch test
            </button>
          )}
          {calibration && !pitchTestRunning && pendingCalibration !== "pitch" && (
            <p className="text-xs text-ink-500">{calibrationCaveat(calibration)}</p>
          )}
          {pitchTestRunning && currentTestNote && (
            <div className="rounded-2xl border border-ink-200 p-4 dark:border-ink-700">
              <p className="text-sm text-ink-500">
                Note {testIndex + 1} of {notes.length}
              </p>
              <p className="mt-1 text-2xl font-extrabold">
                {currentTestNote.note}{" "}
                <span className="text-base font-semibold text-ink-500">
                  ({currentTestNote.letter}
                  {currentTestTarget !== null
                    ? ` — target ${currentTestTarget.toFixed(1)} Hz`
                    : ""}
                  )
                </span>
              </p>
              <p className="mt-1 text-sm">{currentTestNote.fingeringHint}</p>
              <div className="mt-3 text-sm">
                {livePitch === null ? (
                  <p className="text-ink-500">
                    Listening… play or sing the note.
                  </p>
                ) : (
                  <>
                    <p>
                      Heard:{" "}
                      <strong>
                        {livePitch.frequencyHz.toFixed(1)} Hz
                      </strong>{" "}
                      {currentTestNearest !== null &&
                        `(${currentTestNearest.note})`}{" "}
                      — confidence {(livePitch.confidence * 100).toFixed(0)}%
                    </p>
                    <p>
                      {livePitch.cents !== null ? (
                        <>
                          {Math.abs(livePitch.cents).toFixed(0)} cents{" "}
                          {centsToDirection(livePitch.cents)} of the target
                        </>
                      ) : (
                        "No target pitch for this note."
                      )}
                    </p>
                    <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-ink-100 dark:bg-ink-700">
                      <div
                        className="h-full bg-emerald-500"
                        style={{
                          width: `${Math.min(100, (heldMs / PITCH_HOLD_MS) * 100)}%`,
                        }}
                      />
                    </div>
                    <p className="mt-1 text-xs text-ink-500">
                      Held in tune: {(heldMs / 1000).toFixed(1)}s /{" "}
                      {(PITCH_HOLD_MS / 1000).toFixed(1)}s
                    </p>
                  </>
                )}
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => {
                    const freq = currentTestTarget;
                    if (freq !== null) playTone(freq, 0, 0.8, 0.2);
                  }}
                >
                  <Volume2 className="h-4 w-4" /> Hear target note
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => skipPitchNote(testIndex)}
                >
                  Skip this note (not scored for pitch)
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={stopPitchLoop}
                >
                  <Square className="h-4 w-4" /> Stop test
                </button>
              </div>
            </div>
          )}

          {notes.length > 0 && (
            <ul className="space-y-1">
              {notes.map((n, i) => {
                const result = pitchResults[i];
                const skipped = pitchSkipped.includes(i);
                return (
                  <li
                    key={`${n.note}-${i}`}
                    className={`flex items-center justify-between rounded-xl border px-3 py-2 text-sm ${
                      result
                        ? "border-emerald-200 bg-emerald-50 dark:border-emerald-900 dark:bg-emerald-950/40"
                        : skipped
                          ? "border-ink-200 dark:border-ink-700"
                          : "border-ink-200 dark:border-ink-700"
                    }`}
                  >
                    <span>
                      {i + 1}. {n.note} ({n.letter})
                    </span>
                    <span className="text-ink-500">
                      {result
                        ? `✓ ${Math.abs(result.centsOff).toFixed(0)} cents off, held ${(result.heldMs / 1000).toFixed(1)}s`
                        : skipped
                          ? "Skipped — not measured"
                          : testIndex === i && pitchTestRunning
                            ? "Testing…"
                            : "Not tested yet"}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}

          {pitchTestComplete && (
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 text-sm dark:border-emerald-900/50 dark:bg-emerald-950/40">
              Pitch test complete — {pitchTestedCount} of {notes.length}{" "}
              note{pitchTestedCount === 1 ? "" : "s"} measured. The
              performance is now unlocked.
              {calibration && (
                <span className="mt-1 block text-xs">
                  {calibrationCaveat(calibration)}
                </span>
              )}
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn-primary"
              disabled={!pitchTestComplete}
              onClick={() => setStage(4)}
            >
              Continue to performance <ChevronRight className="h-4 w-4" />
            </button>
            {!pitchTestComplete && (
              <span className="self-center text-sm text-ink-500">
                Finish or skip every note to unlock the performance.
              </span>
            )}
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setStage(2)}
            >
              Back to camera coach
            </button>
          </div>
        </div>
      )}

      {/* ------------------------------------- Stage 5: perform + scorecard */}
      {stage === 4 && notes && (
        <div className="mt-4 space-y-4">
          <p className="text-sm leading-relaxed text-ink-500">
            Play the whole part from the top. The metronome keeps the
            beat; your onsets are measured against it, and the mic
            measures dynamics and the gaps between notes. The recording
            is saved as a file on your device. Sharing uploads a copy
            to the recordings bucket and gives you a link — nothing is
            uploaded unless you tap &ldquo;Copy share link&rdquo;.
          </p>

          <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-ink-200 p-4 dark:border-ink-700">
            <label className="flex items-center gap-2 text-sm font-semibold">
              <input
                type="checkbox"
                checked={metronomeOn}
                disabled={recording}
                onChange={(e) => setMetronomeOn(e.target.checked)}
              />
              Metronome ({tempoBpm} BPM)
            </label>
            <label className="flex items-center gap-2 text-sm font-semibold">
              <input
                type="checkbox"
                checked={backingOn}
                disabled={recording}
                onChange={(e) => setBackingOn(e.target.checked)}
              />
              Simple backing chords
            </label>
            <span className="text-xs text-ink-500">
              Backing chords are generic C-major chords (C–G–Am–F) and may
              not match your piece&apos;s key.
            </span>
          </div>

          {perfError && <p className="text-sm text-red-600">{perfError}</p>}
          {pendingCalibration === "performance" && !recording && (
            <MusicCalibration
              purpose="the scored performance"
              existing={calibration}
              onDone={(result) => {
                setCalibration(result);
                calibrationRef.current = result;
                setPendingCalibration(null);
                void beginPerformance();
              }}
              onCancel={() => setPendingCalibration(null)}
            />
          )}
          {!recording ? (
            pendingCalibration !== "performance" && (
              <button
                type="button"
                className="btn-primary"
                onClick={startPerformance}
              >
                <Mic className="h-4 w-4" /> Start performance
              </button>
            )
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-2 rounded-full bg-red-100 px-3 py-1 text-sm font-semibold text-red-700 dark:bg-red-950 dark:text-red-200">
                <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" />
                Recording…
              </span>
              <button
                type="button"
                className="btn-primary"
                onClick={stopPerformance}
              >
                <Square className="h-4 w-4" /> Stop &amp; score
              </button>
            </div>
          )}

          {recordedUrl && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={downloadRecording}
                >
                  <Download className="h-4 w-4" /> Download recording (.webm)
                </button>
                {isSupabaseConfigured() ? (
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => void shareRecording()}
                    disabled={shareStatus === "uploading" || !recordedBlob}
                  >
                    <Link2 className="h-4 w-4" />{" "}
                    {shareStatus === "uploading"
                      ? "Uploading…"
                      : shareStatus === "copied"
                        ? "Copy share link again"
                        : "Copy share link"}
                  </button>
                ) : (
                  <span className="text-xs leading-relaxed text-ink-500">
                    {RECORDING_SHARE_UNAVAILABLE_MESSAGE}
                  </span>
                )}
              </div>
              {shareStatus === "copied" && shareUrl && (
                <p className="text-sm text-ink-500">
                  {shareMessage}{" "}
                  <a
                    href={shareUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="break-all font-semibold text-brand-600 underline"
                  >
                    {shareUrl}
                  </a>
                </p>
              )}
              {shareStatus === "unavailable" && (
                <p className="text-xs leading-relaxed text-ink-500">
                  {RECORDING_SHARE_UNAVAILABLE_MESSAGE}
                </p>
              )}
              {shareStatus === "failed" && shareMessage && (
                <p className="text-sm text-red-600">{shareMessage}</p>
              )}
            </div>
          )}

          {scorecard && (
            <div className="space-y-3 rounded-2xl border border-ink-200 p-4 dark:border-ink-700">
              <h3 className="text-lg font-extrabold">Your scorecard</h3>
              <p className="text-2xl font-extrabold">
                {scorecard.overall === null
                  ? "Not measured"
                  : `${scorecard.overall} / 100`}
              </p>
              <ul className="space-y-1">
                {(Object.keys(SCORE_CATEGORY_LABELS) as (keyof CategoryScores)[]).map(
                  (key) => {
                    const value = scorecard.categories[key];
                    return (
                      <li
                        key={key}
                        className="flex items-center justify-between rounded-xl border border-ink-100 px-3 py-2 text-sm dark:border-ink-800"
                      >
                        <span>{SCORE_CATEGORY_LABELS[key]}</span>
                        <span className="font-semibold">
                          {value === null ? "Not measured" : `${value} / 100`}
                        </span>
                      </li>
                    );
                  }
                )}
              </ul>
              {scorecard.calibration && (
                <p className="text-xs leading-relaxed text-ink-500">
                  {calibrationCaveat(scorecard.calibration)}
                </p>
              )}
              <p className="text-xs leading-relaxed text-ink-500">
                Scores come only from measurements taken during the pitch
                test and this performance. A category with no data shows
                as not measured and is left out of the overall score.
                {xpAwarded &&
                  ` +${XP_PER_SECTION} coins awarded for completing a performance.`}
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => void copyScorecardSummary()}
                >
                  Copy scorecard summary
                </button>
                {scorecard.overall!==null&&scorecard.overall>=90&&<TrophyCard title="Music Studio Achievement" score={`${scorecard.overall}/100`} />}
                {copyStatus && (
                  <span className="self-center text-sm text-ink-500">
                    {copyStatus}
                  </span>
                )}
              </div>
              <p className="text-xs leading-relaxed text-ink-500">
                To share the recording, use &ldquo;Copy share link&rdquo;
                above — or download the file and copy the summary to
                paste anywhere.
              </p>
            </div>
          )}

          {savedCards.length > 0 && (
            <div>
              <h3 className="text-sm font-semibold">Past scorecards</h3>
              <ul className="mt-2 space-y-1">
                {savedCards.slice(0, 5).map((card) => (
                  <li
                    key={card.id}
                    className="flex items-center justify-between rounded-xl border border-ink-200 px-3 py-2 text-sm dark:border-ink-700"
                  >
                    <span>
                      {card.pieceTitle} — {card.instrument}, {card.part}
                    </span>
                    <span className="font-semibold">
                      {card.overall === null
                        ? "Not measured"
                        : `${card.overall} / 100`}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setStage(3)}
            >
              Back to pitch test
            </button>
          </div>
        </div>
      )}
      </>
      )}

      {/* Practice tools tab: tuner, sight-reading, warmup, tricky loop, accompaniment */}
      {studioTab === "tools" && (
        <div className="mt-6">
          <h3 className="mb-3 text-base font-bold">Practice tools</h3>
          <MusicStudioExtras notes={notes} tempoBpm={tempoBpm} instrument={instrument} part={part} />
        </div>
      )}
      </>
      )}
    </div>
  );
}
