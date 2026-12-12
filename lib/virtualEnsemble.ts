/**
 * Virtual Ensemble (Wave 43 Job L) — pure logic.
 *
 * A teacher uploads ONE conductor score, names the parts (by hand, or
 * from AI suggestions they confirm), assigns each part to a student
 * from the real roster, students record a take against a shared
 * count-in/tempo, and the teacher mixes the submitted takes in the
 * browser with Web Audio (per-part volume / pan / mute / solo,
 * play / pause / seek).
 *
 * HONESTY RULES (same as Music Studio):
 * - Part suggestions from /api/ensemble/parts are AI INFERENCE from
 *   the score image/text the teacher supplied. They are labelled as
 *   such, are editable, and nothing is assigned until the teacher
 *   confirms. Manual part names are the teacher's own.
 * - Alignment is count-in + shared tempo ONLY. Every student records
 *   after the same count-in at the ensemble tempo; the mixer starts
 *   every take at the same musical zero (plus a teacher-set manual
 *   trim per part). There is NO beat-tracking / onset alignment, and
 *   the UI says so. If a student starts late, their take is late —
 *   the trim slider is the honest fix.
 * - A take's /100 score only ever comes from the existing Music
 *   Studio Perform & score flow (the contract below). The ensemble
 *   recorder itself measures nothing, so a take recorded here with
 *   no Music Studio score attached is "not measured" (null), never
 *   an invented number. No synthesised stand-in is ever labelled a
 *   student take: a part with no submission shows "no take yet".
 * - Takes live in a PRIVATE Supabase Storage bucket (migration
 *   0069), readable only by the ensemble's teacher + assigned
 *   members via RLS + short-lived signed URLs. This deliberately
 *   does NOT reuse Music Studio's public "recordings" bucket, where
 *   anyone with the link can listen.
 *
 * Pure functions only — no network, no browser APIs — so the tests
 * pin the mix math, assignment rules, permission scoping, and caps
 * without a browser or a database.
 */

// ---------------------------------------------------------------------------
// Caps — sized for the Supabase FREE tier, stated plainly in the UI.
//
// Free tier (supabase.com/pricing + storage file-limits docs,
// checked Dec 2026): 1 GB total file storage per project, 50 MB max
// single upload, ~5 GB egress/month. The existing public
// "recordings" bucket shares that same 1 GB.
//
// A MediaRecorder audio/webm (Opus) take at the default ~64-128 kbps
// is roughly 0.5-1 MB per minute, so an 8 MB take cap covers about
// 8-16 minutes of audio — far beyond a school piece — while the
// 10-minute duration cap is the binding limit for normal takes.
// Worst case per ensemble: 40 parts x 8 MB + one 10 MB score =
// 330 MB, a third of the whole project's free storage, which is why
// there is exactly ONE current take per part (re-submitting replaces
// it) and why the caps are not larger. A typical 30-part, 4-minute
// ensemble is ~60-120 MB. These are the largest caps that stay
// feasible on free tier; raising them needs a paid storage plan.
// ---------------------------------------------------------------------------

export const ENSEMBLE_BUCKET = "ensemble-files";
export const MAX_TAKE_BYTES = 8 * 1024 * 1024; // 8 MB
export const MAX_SCORE_BYTES = 10 * 1024 * 1024; // 10 MB (bucket limit)
export const MAX_TAKE_SECONDS = 600; // 10 minutes
export const MAX_PARTS = 40;
export const MIN_TEMPO_BPM = 30;
export const MAX_TEMPO_BPM = 240;
export const MIN_COUNT_IN_BEATS = 0;
export const MAX_COUNT_IN_BEATS = 16;
/** Manual per-part trim the teacher may apply in the mixer, ms. */
export const MAX_TRIM_MS = 5000;

export const ENSEMBLE_CAPS_MESSAGE =
  "Free-tier storage limits: each take can be up to 8 MB and 10 minutes, " +
  "the conductor score up to 10 MB, and an ensemble up to 40 parts. " +
  "Re-submitting a take replaces your previous one.";

export const ALIGNMENT_MESSAGE =
  "Takes are aligned by the shared count-in and tempo only — every " +
  "student records after the same count-in, and the mixer starts every " +
  "take at the same point. StudySMART does not beat-track or auto-align " +
  "recordings; use a part's trim slider if someone started a little late.";

export const AI_PARTS_MESSAGE =
  "Suggested parts are AI inference from the score you uploaded — " +
  "check them against the conductor score and edit before assigning. " +
  "Nothing is assigned until you confirm.";

export const SCORE_NOT_MEASURED_MESSAGE =
  "Score: not measured. A /100 only comes from Music Studio's " +
  "Perform & score measurements — this recorder does not invent one.";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type PartSource = "teacher" | "ai-suggested";

export interface EnsemblePartDraft {
  /** Client-side key before the row exists. */
  key: string;
  name: string;
  instrument: string;
  source: PartSource;
  /** Assigned student user id, or null = unassigned. */
  studentId: string | null;
}

export interface RosterCandidate {
  userId: string;
  displayName: string;
  username: string;
  /** Where this person came from — real data only, never invented. */
  sources: Array<"class" | "school" | "friend">;
}

/**
 * The take-submission contract with the existing recording flow.
 * Music Studio's Perform & score stage produces a MediaRecorder blob
 * plus a measured scorecard (`overall`, 0-100, or null when nothing
 * was measured — see lib/musicStudio.ts). Whoever wires the two
 * together passes exactly this shape; `scoreOverall` may be non-null
 * ONLY when `scoreSource` is "music-studio-scorecard".
 */
export interface EnsembleTakeSubmission {
  blobSizeBytes: number;
  mimeType: string;
  durationSec: number;
  scoreOverall: number | null;
  scoreSource: "music-studio-scorecard" | "not-measured";
}

export const TAKE_MIME_TYPES = [
  "audio/webm",
  "audio/ogg",
  "audio/mp4",
  "audio/mpeg",
  "audio/wav",
  "audio/x-wav",
] as const;

export const SCORE_MIME_TYPES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
] as const;

// ---------------------------------------------------------------------------
// Validation — every rule returns a plain-English error or null.
// ---------------------------------------------------------------------------

export function validateTempo(bpm: unknown): string | null {
  if (typeof bpm !== "number" || !Number.isFinite(bpm)) {
    return "Set the ensemble tempo in beats per minute.";
  }
  if (bpm < MIN_TEMPO_BPM || bpm > MAX_TEMPO_BPM) {
    return `Tempo must be between ${MIN_TEMPO_BPM} and ${MAX_TEMPO_BPM} BPM.`;
  }
  return null;
}

export function validateCountInBeats(beats: unknown): string | null {
  if (typeof beats !== "number" || !Number.isInteger(beats)) {
    return "Set how many count-in beats students hear before recording.";
  }
  if (beats < MIN_COUNT_IN_BEATS || beats > MAX_COUNT_IN_BEATS) {
    return `Count-in must be between ${MIN_COUNT_IN_BEATS} and ${MAX_COUNT_IN_BEATS} beats.`;
  }
  return null;
}

export function validateScoreFile(file: {
  sizeBytes: number;
  mimeType: string;
}): string | null {
  if (!(SCORE_MIME_TYPES as readonly string[]).includes(file.mimeType)) {
    return "The conductor score must be a PDF, PNG, JPEG, or WebP file.";
  }
  if (file.sizeBytes <= 0) return "That score file is empty.";
  if (file.sizeBytes > MAX_SCORE_BYTES) {
    return "The conductor score can be up to 10 MB on the free storage tier. Export a smaller PDF or photo and try again.";
  }
  return null;
}

export function validateTakeSubmission(
  take: EnsembleTakeSubmission
): string | null {
  const baseMime = take.mimeType.split(";")[0].trim().toLowerCase();
  if (!(TAKE_MIME_TYPES as readonly string[]).includes(baseMime)) {
    return "Takes must be audio recordings (WebM, Ogg, MP4, MP3, or WAV).";
  }
  if (take.blobSizeBytes <= 0) return "That recording is empty.";
  if (take.blobSizeBytes > MAX_TAKE_BYTES) {
    return "That take is over the 8 MB free-tier limit. Record a shorter take or lower your recorder quality.";
  }
  if (!Number.isFinite(take.durationSec) || take.durationSec <= 0) {
    return "That recording has no measurable length.";
  }
  if (take.durationSec > MAX_TAKE_SECONDS) {
    return "Takes can be up to 10 minutes on the free storage tier.";
  }
  if (take.scoreOverall !== null) {
    if (take.scoreSource !== "music-studio-scorecard") {
      return "A /100 score can only come from Music Studio's Perform & score measurements.";
    }
    if (
      !Number.isFinite(take.scoreOverall) ||
      take.scoreOverall < 0 ||
      take.scoreOverall > 100
    ) {
      return "The attached score must be between 0 and 100.";
    }
  } else if (take.scoreSource !== "not-measured") {
    return "A take with no measured score must say so plainly.";
  }
  return null;
}

// ---------------------------------------------------------------------------
// Assignment logic
// ---------------------------------------------------------------------------

/**
 * Validate a full part/assignment draft against the real roster.
 * Rules: 1..40 parts; every part named; an assigned student must be
 * in the eligible roster (class enrolment / same school / accepted
 * friend — resolved server-side, see /api/ensemble/roster); the
 * teacher cannot assign a part to themselves (parts are for
 * students); one student MAY hold several parts (a small ensemble
 * doubling is real), but each part has at most one student by
 * construction. Unassigned parts are allowed — the teacher can
 * assign later — and are reported, not blocked.
 */
export function validateAssignments(args: {
  parts: EnsemblePartDraft[];
  eligibleStudentIds: ReadonlySet<string>;
  teacherId: string;
}): { error: string | null; unassignedKeys: string[] } {
  const { parts, eligibleStudentIds, teacherId } = args;
  if (parts.length === 0) {
    return { error: "Add at least one part from the conductor score.", unassignedKeys: [] };
  }
  if (parts.length > MAX_PARTS) {
    return {
      error: `An ensemble can have up to ${MAX_PARTS} parts on the free storage tier.`,
      unassignedKeys: [],
    };
  }
  const seenNames = new Set<string>();
  const unassignedKeys: string[] = [];
  for (const part of parts) {
    const name = part.name.trim();
    if (name.length === 0) {
      return { error: "Every part needs a name, exactly as it appears in the score.", unassignedKeys: [] };
    }
    if (name.length > 120) {
      return { error: `Part name "${name.slice(0, 40)}…" is too long (120 characters max).`, unassignedKeys: [] };
    }
    const nameKey = name.toLowerCase();
    if (seenNames.has(nameKey)) {
      return {
        error: `Two parts are both named "${name}". Number them (for example "${name} 1" and "${name} 2") so students can tell them apart.`,
        unassignedKeys: [],
      };
    }
    seenNames.add(nameKey);
    if (part.studentId === null) {
      unassignedKeys.push(part.key);
      continue;
    }
    if (part.studentId === teacherId) {
      return {
        error: `"${name}" is assigned to you. Parts are assigned to students — pick a student from the roster.`,
        unassignedKeys: [],
      };
    }
    if (!eligibleStudentIds.has(part.studentId)) {
      return {
        error: `The student assigned to "${name}" is not in your class roster, school, or friends list, so they cannot be assigned.`,
        unassignedKeys: [],
      };
    }
  }
  return { error: null, unassignedKeys };
}

/** Merge roster sources into one deduped, name-sorted candidate list. */
export function mergeRosterCandidates(
  groups: Array<{
    source: RosterCandidate["sources"][number];
    people: Array<{ userId: string; displayName: string; username: string }>;
  }>,
  excludeUserId: string
): RosterCandidate[] {
  const byId = new Map<string, RosterCandidate>();
  for (const group of groups) {
    for (const person of group.people) {
      if (person.userId === excludeUserId) continue;
      const existing = byId.get(person.userId);
      if (existing) {
        if (!existing.sources.includes(group.source)) {
          existing.sources.push(group.source);
        }
      } else {
        byId.set(person.userId, {
          userId: person.userId,
          displayName: person.displayName,
          username: person.username,
          sources: [group.source],
        });
      }
    }
  }
  const sourceRank = (c: RosterCandidate) =>
    c.sources.includes("class") ? 0 : c.sources.includes("school") ? 1 : 2;
  return [...byId.values()].sort(
    (a, b) =>
      sourceRank(a) - sourceRank(b) ||
      a.displayName.localeCompare(b.displayName)
  );
}

export function rosterSourceLabel(candidate: RosterCandidate): string {
  const labels: string[] = [];
  if (candidate.sources.includes("class")) labels.push("your class");
  if (candidate.sources.includes("school")) labels.push("your school");
  if (candidate.sources.includes("friend")) labels.push("friend");
  return labels.join(" · ");
}

// ---------------------------------------------------------------------------
// Permission scoping — mirrors migration 0069 RLS exactly. The pure
// functions let the UI hide what RLS would refuse, and the tests pin
// the two to the same rule: teacher + assigned members only.
// ---------------------------------------------------------------------------

export interface EnsembleScope {
  teacherId: string;
  /** Student ids assigned to at least one part. */
  memberIds: ReadonlySet<string>;
}

export function canViewEnsemble(
  scope: EnsembleScope,
  userId: string | null
): boolean {
  if (!userId) return false;
  return userId === scope.teacherId || scope.memberIds.has(userId);
}

export function canManageEnsemble(
  scope: EnsembleScope,
  userId: string | null
): boolean {
  return !!userId && userId === scope.teacherId;
}

/** A student may submit/replace a take only for a part assigned to them. */
export function canSubmitTake(
  args: { partStudentId: string | null },
  userId: string | null
): boolean {
  return !!userId && args.partStudentId === userId;
}

/** Score + takes are visible to the same teacher+members scope. */
export function canReadEnsembleFiles(
  scope: EnsembleScope,
  userId: string | null
): boolean {
  return canViewEnsemble(scope, userId);
}

// ---------------------------------------------------------------------------
// Storage paths — first folder is the ensemble id, which is what the
// storage RLS policies in migration 0069 check membership against.
// Nothing user-typed reaches the path.
// ---------------------------------------------------------------------------

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}

function extForMime(mimeType: string): string {
  const base = mimeType.split(";")[0].trim().toLowerCase();
  switch (base) {
    case "audio/webm":
      return "webm";
    case "audio/ogg":
      return "ogg";
    case "audio/mp4":
      return "m4a";
    case "audio/mpeg":
      return "mp3";
    case "audio/wav":
    case "audio/x-wav":
      return "wav";
    case "application/pdf":
      return "pdf";
    case "image/png":
      return "png";
    case "image/jpeg":
      return "jpg";
    case "image/webp":
      return "webp";
    default:
      return "bin";
  }
}

export function ensembleScorePath(ensembleId: string, mimeType: string): string {
  if (!isUuid(ensembleId)) throw new Error("Invalid ensemble id.");
  return `${ensembleId}/score.${extForMime(mimeType)}`;
}

export function ensembleTakePath(args: {
  ensembleId: string;
  partId: string;
  studentId: string;
  mimeType: string;
  submittedAtIso: string;
}): string {
  for (const id of [args.ensembleId, args.partId, args.studentId]) {
    if (!isUuid(id)) throw new Error("Invalid id in take path.");
  }
  const stamp =
    args.submittedAtIso.replace(/[^0-9]/g, "").slice(0, 14) ||
    String(Date.now());
  return `${args.ensembleId}/takes/${args.partId}/${args.studentId}-${stamp}.${extForMime(args.mimeType)}`;
}

/** Ensemble id encoded in a storage path, or null if malformed. */
export function ensembleIdFromStoragePath(path: string): string | null {
  const first = path.split("/")[0] ?? "";
  return isUuid(first) ? first.toLowerCase() : null;
}

// ---------------------------------------------------------------------------
// Count-in + tempo math
// ---------------------------------------------------------------------------

export function secondsPerBeat(bpm: number): number {
  return 60 / bpm;
}

/** When each count-in click sounds, seconds from "record" press. */
export function countInClickTimesSec(bpm: number, beats: number): number[] {
  const spb = secondsPerBeat(bpm);
  return Array.from({ length: beats }, (_, i) => i * spb);
}

/** Seconds from pressing record until musical zero (count-in length). */
export function countInDurationSec(bpm: number, beats: number): number {
  return beats * secondsPerBeat(bpm);
}

// ---------------------------------------------------------------------------
// Mix math — pure, so the Web Audio graph in the component is a thin
// shell over tested numbers.
// ---------------------------------------------------------------------------

export interface TrackMixState {
  partId: string;
  /** 0..100 slider. */
  volume: number;
  /** -1 (full left) .. 1 (full right). */
  pan: number;
  muted: boolean;
  solo: boolean;
  /** Manual alignment trim, ms. Positive = start this take later. */
  trimMs: number;
}

export function defaultTrackMix(partId: string): TrackMixState {
  return { partId, volume: 80, pan: 0, muted: false, solo: false, trimMs: 0 };
}

export function clampVolume(volume: number): number {
  if (!Number.isFinite(volume)) return 0;
  return Math.min(100, Math.max(0, volume));
}

export function clampPan(pan: number): number {
  if (!Number.isFinite(pan)) return 0;
  return Math.min(1, Math.max(-1, pan));
}

export function clampTrimMs(trimMs: number): number {
  if (!Number.isFinite(trimMs)) return 0;
  return Math.min(MAX_TRIM_MS, Math.max(-MAX_TRIM_MS, Math.round(trimMs)));
}

/**
 * Slider 0..100 -> linear gain. Square-law taper so the slider feels
 * even (perceived loudness is roughly logarithmic); 100 = unity,
 * 50 = 0.25, 0 = silence. Never above unity — the mixer cannot clip
 * a single track past its recorded level.
 */
export function volumeToGain(volume: number): number {
  const v = clampVolume(volume) / 100;
  return v * v;
}

/**
 * Equal-power pan law: left/right gains for a pan in -1..1, matching
 * what StereoPannerNode does internally. Exposed for tests/metering;
 * centre is -3 dB per side so total power stays constant.
 */
export function panGains(pan: number): { left: number; right: number } {
  const angle = ((clampPan(pan) + 1) * Math.PI) / 4; // 0..pi/2
  return { left: Math.cos(angle), right: Math.sin(angle) };
}

/**
 * Is this track audible? Solo wins over everything: if any track is
 * soloed, only soloed (and unmuted) tracks play. Otherwise muted
 * tracks are silent.
 */
export function isTrackAudible(
  track: TrackMixState,
  allTracks: TrackMixState[]
): boolean {
  if (track.muted) return false;
  const anySolo = allTracks.some((t) => t.solo && !t.muted);
  if (anySolo) return track.solo;
  return true;
}

/** Effective gain for a track given the whole mixer's solo state. */
export function effectiveGain(
  track: TrackMixState,
  allTracks: TrackMixState[]
): number {
  return isTrackAudible(track, allTracks) ? volumeToGain(track.volume) : 0;
}

export interface ScheduledTrack {
  partId: string;
  /** Seconds after the transport start time to start the source. */
  delaySec: number;
  /** Offset into the take's audio to start from, seconds. */
  offsetSec: number;
  /** False when the seek position is past this take's end. */
  plays: boolean;
}

/**
 * Plan one transport start (play, or seek-while-playing) for every
 * track. `positionSec` is musical time (0 = the downbeat after the
 * count-in, which is where every take's audio begins because the
 * recorder only starts capturing at musical zero). A positive trim
 * delays that take; a negative trim starts it early, i.e. skips
 * into its audio. Tracks shorter than the position simply don't
 * play — no looping, no stand-in audio.
 */
export function planTransport(args: {
  tracks: Array<{ partId: string; durationSec: number; trimMs: number }>;
  positionSec: number;
}): ScheduledTrack[] {
  const position = Math.max(0, args.positionSec);
  return args.tracks.map((track) => {
    const trimSec = clampTrimMs(track.trimMs) / 1000;
    // Musical time at which this take's audio sample 0 sounds.
    const takeStartAt = trimSec;
    const intoTake = position - takeStartAt;
    if (intoTake < 0) {
      return {
        partId: track.partId,
        delaySec: -intoTake,
        offsetSec: 0,
        plays: track.durationSec > 0,
      };
    }
    if (intoTake >= track.durationSec) {
      return { partId: track.partId, delaySec: 0, offsetSec: intoTake, plays: false };
    }
    return { partId: track.partId, delaySec: 0, offsetSec: intoTake, plays: true };
  });
}

/** Mix length = longest take (plus its trim), 0 when no takes. */
export function mixDurationSec(
  tracks: Array<{ durationSec: number; trimMs: number }>
): number {
  let max = 0;
  for (const t of tracks) {
    const end = t.durationSec + clampTrimMs(t.trimMs) / 1000;
    if (end > max) max = end;
  }
  return max;
}

export function formatClock(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, "0")}`;
}

// ---------------------------------------------------------------------------
// AI part suggestions — parse the model's strict-JSON reply. Anything
// unparseable is an error, never a fabricated part list.
// ---------------------------------------------------------------------------

export interface SuggestedPart {
  name: string;
  instrument: string;
}

export function parseSuggestedPartsJson(text: string): {
  parts: SuggestedPart[];
  error: string | null;
} {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) {
    return { parts: [], error: "The AI reply did not contain a part list." };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch {
    return { parts: [], error: "The AI reply was not readable JSON." };
  }
  const rawParts = (parsed as { parts?: unknown })?.parts;
  if (!Array.isArray(rawParts)) {
    return { parts: [], error: "The AI reply had no parts array." };
  }
  const parts: SuggestedPart[] = [];
  const seen = new Set<string>();
  for (const raw of rawParts.slice(0, MAX_PARTS)) {
    if (!raw || typeof raw !== "object") continue;
    const name =
      typeof (raw as { name?: unknown }).name === "string"
        ? ((raw as { name: string }).name.trim().slice(0, 120))
        : "";
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    const instrument =
      typeof (raw as { instrument?: unknown }).instrument === "string"
        ? (raw as { instrument: string }).instrument.trim().slice(0, 80)
        : "";
    parts.push({ name, instrument });
  }
  if (parts.length === 0) {
    return {
      parts: [],
      error: "The AI could not read any parts from that score. Name the parts yourself from the conductor score instead.",
    };
  }
  return { parts, error: null };
}

// ---------------------------------------------------------------------------
// Wave 43.4 — create payload + plain-English DB errors.
//
// ROOT CAUSE of the preview create failure ("new row violates
// row-level security policy for table ensembles", shown raw):
// the client inserted with .select("*").single() (INSERT ...
// RETURNING) while the ensembles SELECT policy was ONLY
// is_ensemble_member(id) — a SECURITY DEFINER subquery back into
// ensembles. A policy subquery runs on the statement snapshot, so
// it cannot see the row being inserted in that same statement;
// membership read as false, RETURNING failed the SELECT policy,
// and Postgres reported the whole insert as an RLS violation —
// even though teacher_id = auth.uid() satisfied the INSERT check.
// Fix is belt-and-suspenders: migration 0075 adds direct-column
// shortcuts to the SELECT policies (teacher_id/student_id =
// auth.uid(), evaluated on the new row itself), AND the client
// generates the id and inserts WITHOUT returning, so creation
// works even before 0075 is applied live.
// ---------------------------------------------------------------------------

export interface EnsembleInsert {
  id: string;
  teacher_id: string;
  title: string;
  tempo_bpm: number;
  count_in_beats: number;
}

/** Exact ensembles INSERT payload. teacher_id MUST be the caller's
 *  auth uid (0069 INSERT policy: teacher_id = auth.uid()); the id
 *  is client-generated so no RETURNING is needed (see above). */
export function buildEnsembleInsert(args: {
  id: string;
  teacherId: string;
  title: string;
  tempoBpm: number;
  countInBeats: number;
}): EnsembleInsert {
  if (!isUuid(args.id)) throw new Error("Invalid ensemble id.");
  if (!isUuid(args.teacherId)) throw new Error("Invalid teacher id.");
  return {
    id: args.id,
    teacher_id: args.teacherId,
    title: args.title.trim(),
    tempo_bpm: args.tempoBpm,
    count_in_beats: args.countInBeats,
  };
}

export const ENSEMBLE_SETUP_MESSAGE =
  "Virtual Ensemble isn't set up yet — its database tables and private file storage must be applied in Supabase first.";

/** Map ANY Supabase/Postgres/storage error to plain copy. Raw DB
 *  text (RLS policy names, table names, SQL) must never reach the
 *  screen — the preview showed the raw RLS sentence to the user. */
export function ensembleFriendlyError(message: string): string {
  const m = (message ?? "").toLowerCase();
  if (
    /relation .* does not exist|bucket not found|schema cache|could not find the table/.test(m)
  ) {
    return ENSEMBLE_SETUP_MESSAGE;
  }
  if (/row-level security|permission denied|42501|not authorized|unauthorized/.test(m)) {
    return "You don't have permission to do that here. Ensembles belong to the teacher who created them, and only assigned students can submit takes — sign in with that account and try again.";
  }
  if (/jwt|not authenticated|auth session missing|invalid claim/.test(m)) {
    return "Your sign-in has expired. Sign in again, then retry.";
  }
  if (/duplicate key|unique constraint|already exists/.test(m)) {
    return "That already exists — part names must be different within one ensemble, and each part has one current take.";
  }
  if (/foreign key/.test(m)) {
    return "That student or ensemble no longer exists, so this couldn't be saved. Reload and try again.";
  }
  if (/check constraint|violates check|value too long|invalid input/.test(m)) {
    return "Some of those values aren't allowed (check the title, tempo, count-in, and file type/size), so nothing was saved.";
  }
  if (/payload too large|file size|exceeded.*size|mime type|invalid mime/.test(m)) {
    return "That file is too large or the wrong type — scores up to 10 MB (PDF/photo), takes up to 8 MB (audio).";
  }
  if (/could not (download|load) a take/.test(m)) {
    return "A take couldn't be loaded for mixing. Reload and try again.";
  }
  if (/fetch|network|failed to load|timeout|timed out/.test(m)) {
    return "The connection dropped, so this didn't save. Check your internet and try again.";
  }
  return "Something went wrong and this didn't save. Try again in a moment.";
}
