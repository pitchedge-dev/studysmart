/**
 * Logic tests for lib/virtualEnsemble.ts (Wave 43 Job L): mix math
 * (gain taper, equal-power pan, mute/solo, trim/seek scheduling),
 * assignment rules against a real-roster set, permission scoping
 * (teacher + assigned members only, mirroring migration 0069 RLS),
 * free-tier caps, the Music Studio score contract, storage paths,
 * count-in timing, and the AI part-suggestion parser.
 *
 * Run: npx tsx lib/virtualEnsemble.test.ts
 * (Plain node:assert, no network, no DB, no browser.)
 */
import assert from "node:assert";
import {
  AI_PARTS_MESSAGE,
  ALIGNMENT_MESSAGE,
  canManageEnsemble,
  canReadEnsembleFiles,
  canSubmitTake,
  canViewEnsemble,
  clampPan,
  clampTrimMs,
  clampVolume,
  countInClickTimesSec,
  countInDurationSec,
  defaultTrackMix,
  effectiveGain,
  ENSEMBLE_BUCKET,
  ENSEMBLE_CAPS_MESSAGE,
  ensembleIdFromStoragePath,
  ensembleScorePath,
  ensembleTakePath,
  formatClock,
  isTrackAudible,
  MAX_PARTS,
  MAX_SCORE_BYTES,
  MAX_TAKE_BYTES,
  mergeRosterCandidates,
  mixDurationSec,
  panGains,
  parseSuggestedPartsJson,
  planTransport,
  rosterSourceLabel,
  validateAssignments,
  validateCountInBeats,
  validateScoreFile,
  validateTakeSubmission,
  validateTempo,
  volumeToGain,
  type EnsemblePartDraft,
  type TrackMixState,
} from "./virtualEnsemble";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
}
const near = (a: number, b: number, eps = 1e-9) =>
  assert.ok(Math.abs(a - b) < eps, `${a} !~= ${b}`);

const TEACHER = "11111111-1111-4111-8111-111111111111";
const ALICE = "22222222-2222-4222-8222-222222222222";
const BEN = "33333333-3333-4333-8333-333333333333";
const OUTSIDER = "44444444-4444-4444-8444-444444444444";
const ENSEMBLE = "55555555-5555-4555-8555-555555555555";
const PART = "66666666-6666-4666-8666-666666666666";

// --- caps + honest copy -----------------------------------------------------
check("bucket is private ensemble-files, not public recordings", () => {
  assert.equal(ENSEMBLE_BUCKET, "ensemble-files");
});
check("caps message states free-tier limits plainly", () => {
  assert.match(ENSEMBLE_CAPS_MESSAGE, /8 MB/);
  assert.match(ENSEMBLE_CAPS_MESSAGE, /10 MB/);
  assert.match(ENSEMBLE_CAPS_MESSAGE, /40 parts/);
});
check("alignment copy admits no beat-tracking", () => {
  assert.match(ALIGNMENT_MESSAGE, /count-in and tempo only/);
  assert.match(ALIGNMENT_MESSAGE, /does not beat-track/);
});
check("AI parts copy labels inference + teacher confirm", () => {
  assert.match(AI_PARTS_MESSAGE, /AI inference/);
  assert.match(AI_PARTS_MESSAGE, /Nothing is assigned until you confirm/);
});

// --- tempo / count-in -------------------------------------------------------
check("tempo validation", () => {
  assert.equal(validateTempo(120), null);
  assert.ok(validateTempo(10));
  assert.ok(validateTempo(300));
  assert.ok(validateTempo("fast"));
});
check("count-in validation + timing", () => {
  assert.equal(validateCountInBeats(4), null);
  assert.ok(validateCountInBeats(2.5));
  assert.ok(validateCountInBeats(99));
  assert.deepEqual(countInClickTimesSec(120, 4), [0, 0.5, 1, 1.5]);
  near(countInDurationSec(60, 4), 4);
  near(countInDurationSec(120, 0), 0);
});

// --- score file + take contract ---------------------------------------------
check("score file caps", () => {
  assert.equal(validateScoreFile({ sizeBytes: 1000, mimeType: "application/pdf" }), null);
  assert.ok(validateScoreFile({ sizeBytes: MAX_SCORE_BYTES + 1, mimeType: "application/pdf" }));
  assert.ok(validateScoreFile({ sizeBytes: 1000, mimeType: "audio/webm" }));
  assert.ok(validateScoreFile({ sizeBytes: 0, mimeType: "image/png" }));
});
check("take: measured Music Studio score accepted", () => {
  assert.equal(
    validateTakeSubmission({
      blobSizeBytes: 2_000_000,
      mimeType: "audio/webm;codecs=opus",
      durationSec: 180,
      scoreOverall: 87,
      scoreSource: "music-studio-scorecard",
    }),
    null
  );
});
check("take: not-measured null score accepted", () => {
  assert.equal(
    validateTakeSubmission({
      blobSizeBytes: 2_000_000,
      mimeType: "audio/webm",
      durationSec: 180,
      scoreOverall: null,
      scoreSource: "not-measured",
    }),
    null
  );
});
check("take: invented score without Music Studio source refused", () => {
  assert.ok(
    validateTakeSubmission({
      blobSizeBytes: 1000,
      mimeType: "audio/webm",
      durationSec: 60,
      scoreOverall: 95,
      scoreSource: "not-measured",
    })
  );
  assert.ok(
    validateTakeSubmission({
      blobSizeBytes: 1000,
      mimeType: "audio/webm",
      durationSec: 60,
      scoreOverall: null,
      scoreSource: "music-studio-scorecard",
    })
  );
  assert.ok(
    validateTakeSubmission({
      blobSizeBytes: 1000,
      mimeType: "audio/webm",
      durationSec: 60,
      scoreOverall: 101,
      scoreSource: "music-studio-scorecard",
    })
  );
});
check("take: size/duration/mime caps", () => {
  const base = {
    blobSizeBytes: 1000,
    mimeType: "audio/webm",
    durationSec: 60,
    scoreOverall: null,
    scoreSource: "not-measured" as const,
  };
  assert.ok(validateTakeSubmission({ ...base, blobSizeBytes: MAX_TAKE_BYTES + 1 }));
  assert.ok(validateTakeSubmission({ ...base, durationSec: 601 }));
  assert.ok(validateTakeSubmission({ ...base, mimeType: "video/mp4" }));
  assert.ok(validateTakeSubmission({ ...base, blobSizeBytes: 0 }));
});

// --- assignments -------------------------------------------------------------
const roster = new Set([ALICE, BEN]);
const draft = (over: Partial<EnsemblePartDraft>): EnsemblePartDraft => ({
  key: "k1",
  name: "Violin 1",
  instrument: "Violin",
  source: "teacher",
  studentId: ALICE,
  ...over,
});
check("valid assignment, one student doubling allowed", () => {
  const r = validateAssignments({
    parts: [draft({}), draft({ key: "k2", name: "Violin 2", studentId: ALICE })],
    eligibleStudentIds: roster,
    teacherId: TEACHER,
  });
  assert.equal(r.error, null);
  assert.deepEqual(r.unassignedKeys, []);
});
check("unassigned parts reported, not blocked", () => {
  const r = validateAssignments({
    parts: [draft({ studentId: null })],
    eligibleStudentIds: roster,
    teacherId: TEACHER,
  });
  assert.equal(r.error, null);
  assert.deepEqual(r.unassignedKeys, ["k1"]);
});
check("outsider / teacher-self / duplicate / empty refused", () => {
  const v = (parts: EnsemblePartDraft[]) =>
    validateAssignments({ parts, eligibleStudentIds: roster, teacherId: TEACHER }).error;
  assert.ok(v([draft({ studentId: OUTSIDER })]));
  assert.ok(v([draft({ studentId: TEACHER })]));
  assert.ok(v([draft({}), draft({ key: "k2", name: "violin 1", studentId: BEN })]));
  assert.ok(v([draft({ name: "  " })]));
  assert.ok(v([]));
  assert.ok(
    v(Array.from({ length: MAX_PARTS + 1 }, (_, i) =>
      draft({ key: `k${i}`, name: `Part ${i}` })
    ))
  );
});

// --- roster merge -------------------------------------------------------------
check("roster merge dedupes, labels sources, excludes teacher, sorts class first", () => {
  const merged = mergeRosterCandidates(
    [
      { source: "friend", people: [{ userId: BEN, displayName: "Ben", username: "ben" }] },
      {
        source: "class",
        people: [
          { userId: ALICE, displayName: "Alice", username: "alice" },
          { userId: TEACHER, displayName: "Teach", username: "teach" },
        ],
      },
      { source: "school", people: [{ userId: BEN, displayName: "Ben", username: "ben" }] },
    ],
    TEACHER
  );
  assert.equal(merged.length, 2);
  assert.equal(merged[0].userId, ALICE);
  assert.deepEqual(merged[1].sources.sort(), ["friend", "school"]);
  assert.equal(rosterSourceLabel(merged[1]), "your school · friend");
  assert.equal(rosterSourceLabel(merged[0]), "your class");
});

// --- permission scoping -------------------------------------------------------
check("view/manage/submit scoping = teacher + assigned members only", () => {
  const scope = { teacherId: TEACHER, memberIds: new Set([ALICE, BEN]) };
  assert.equal(canViewEnsemble(scope, TEACHER), true);
  assert.equal(canViewEnsemble(scope, ALICE), true);
  assert.equal(canViewEnsemble(scope, OUTSIDER), false);
  assert.equal(canViewEnsemble(scope, null), false);
  assert.equal(canReadEnsembleFiles(scope, OUTSIDER), false);
  assert.equal(canManageEnsemble(scope, TEACHER), true);
  assert.equal(canManageEnsemble(scope, ALICE), false);
  assert.equal(canSubmitTake({ partStudentId: ALICE }, ALICE), true);
  assert.equal(canSubmitTake({ partStudentId: ALICE }, BEN), false);
  assert.equal(canSubmitTake({ partStudentId: ALICE }, TEACHER), false);
  assert.equal(canSubmitTake({ partStudentId: null }, ALICE), false);
});

// --- storage paths -------------------------------------------------------------
check("storage paths carry ensemble id first, no user text", () => {
  assert.equal(ensembleScorePath(ENSEMBLE, "application/pdf"), `${ENSEMBLE}/score.pdf`);
  const p = ensembleTakePath({
    ensembleId: ENSEMBLE,
    partId: PART,
    studentId: ALICE,
    mimeType: "audio/webm;codecs=opus",
    submittedAtIso: "2026-12-12T10:00:00.000Z",
  });
  assert.equal(p, `${ENSEMBLE}/takes/${PART}/${ALICE}-20261212100000.webm`);
  assert.equal(ensembleIdFromStoragePath(p), ENSEMBLE);
  assert.equal(ensembleIdFromStoragePath("recordings/whatever.webm"), null);
  assert.throws(() => ensembleScorePath("../etc", "application/pdf"));
});

// --- mix math -------------------------------------------------------------------
check("volume taper: square law, unity max", () => {
  near(volumeToGain(0), 0);
  near(volumeToGain(50), 0.25);
  near(volumeToGain(100), 1);
  near(volumeToGain(150), 1);
  near(volumeToGain(-5), 0);
  assert.equal(clampVolume(NaN), 0);
});
check("equal-power pan", () => {
  const c = panGains(0);
  near(c.left, Math.SQRT1_2);
  near(c.right, Math.SQRT1_2);
  near(c.left ** 2 + c.right ** 2, 1);
  const l = panGains(-1);
  near(l.left, 1);
  near(l.right, 0);
  const r = panGains(1);
  near(r.left, 0);
  near(r.right, 1);
  assert.equal(clampPan(9), 1);
});
check("mute/solo audibility + effective gain", () => {
  const a: TrackMixState = { ...defaultTrackMix("a"), volume: 100 };
  const b: TrackMixState = { ...defaultTrackMix("b"), volume: 100 };
  assert.equal(isTrackAudible(a, [a, b]), true);
  const bSolo = { ...b, solo: true };
  assert.equal(isTrackAudible(a, [a, bSolo]), false);
  assert.equal(isTrackAudible(bSolo, [a, bSolo]), true);
  near(effectiveGain(a, [a, bSolo]), 0);
  const aMutedSolo = { ...a, muted: true, solo: true };
  // A muted solo does not silence everyone else.
  assert.equal(isTrackAudible(b, [aMutedSolo, b]), true);
  assert.equal(isTrackAudible(aMutedSolo, [aMutedSolo, b]), false);
});
check("trim clamp", () => {
  assert.equal(clampTrimMs(99999), 5000);
  assert.equal(clampTrimMs(-99999), -5000);
  assert.equal(clampTrimMs(123.6), 124);
});
check("transport plan: aligned start, trim delay, negative trim, seek, ended track", () => {
  const tracks = [
    { partId: "a", durationSec: 100, trimMs: 0 },
    { partId: "b", durationSec: 100, trimMs: 500 },
    { partId: "c", durationSec: 100, trimMs: -250 },
    { partId: "d", durationSec: 10, trimMs: 0 },
  ];
  const at0 = planTransport({ tracks, positionSec: 0 });
  assert.deepEqual(at0[0], { partId: "a", delaySec: 0, offsetSec: 0, plays: true });
  near(at0[1].delaySec, 0.5);
  near(at0[1].offsetSec, 0);
  near(at0[2].offsetSec, 0.25); // started early = skip into audio
  const at30 = planTransport({ tracks, positionSec: 30 });
  near(at30[0].offsetSec, 30);
  near(at30[1].offsetSec, 29.5);
  near(at30[2].offsetSec, 30.25);
  assert.equal(at30[3].plays, false); // 10s take is over, no stand-in
  const beforeTrim = planTransport({ tracks, positionSec: 0.25 });
  near(beforeTrim[1].delaySec, 0.25);
});
check("mix duration + clock", () => {
  near(mixDurationSec([{ durationSec: 100, trimMs: 500 }, { durationSec: 90, trimMs: 0 }]), 100.5);
  near(mixDurationSec([]), 0);
  assert.equal(formatClock(65), "1:05");
  assert.equal(formatClock(0), "0:00");
});

// --- AI suggestion parser -------------------------------------------------------
check("parse suggested parts: strict, deduped, capped", () => {
  const ok = parseSuggestedPartsJson(
    'Here: {"parts":[{"name":"Violin 1","instrument":"Violin"},{"name":"violin 1","instrument":"Violin"},{"name":"Cello","instrument":"Cello"}]} done'
  );
  assert.equal(ok.error, null);
  assert.deepEqual(ok.parts.map((p) => p.name), ["Violin 1", "Cello"]);
  assert.ok(parseSuggestedPartsJson("no json here").error);
  assert.ok(parseSuggestedPartsJson('{"parts":[]}').error);
  assert.ok(parseSuggestedPartsJson('{"notes":[]}').error);
});

console.log(`\n${passed} checks passed`);
