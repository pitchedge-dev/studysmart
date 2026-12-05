/**
 * Logic tests for Batch 4 pure modules:
 * lib/calculator.ts, lib/readiness.ts, lib/ageTier.ts,
 * lib/tournament.ts, lib/sightReading.ts.
 * Run: npx tsc lib/batch4.test.ts --outDir /tmp/batch4-test \
 *        --module commonjs --target es2020 --esModuleInterop --skipLibCheck \
 *        && node /tmp/batch4-test/batch4.test.js
 * (No test runner in package.json; plain node:assert, no network, no DB.)
 */
import assert from "node:assert";
import {
  decimalToFraction,
  describeData,
  detectParameters,
  evaluateExpression,
  formatNumber,
  fractionToString,
  lineOfBestFit,
  sampleFunction,
  solveLinearSystem,
  solveQuadratic,
  solveTriangle,
} from "./calculator";
import { computeReadiness, predictedGradeFor, revealNextHint, xpForHintLevel, type HintLadderState } from "./readiness";
import { ageTierById, moderateText, tierForGradeRange, tierGuidance } from "./ageTier";
import { advanceWinner, buildBracket, pendingMatches, seedPairings } from "./tournament";
import { centsOff, convertUnits as convertUnits2, generateSightReading, hzToMidi, scoreSightReading } from "./sightReading";
import { weekendCupWindow, sumCupTotals } from "./weekendCup";
import { noteNameToMidi, midiToNoteName, detectKey, measuresFromNotes, measureDifficulty, hardestIntervals, warmupNotes, accompanimentChords } from "./musicExtras";
import { classifyMastery, buildStudyGroups } from "./studyGroups";
import { findMissingWork, findLowScores, nudgeMessage } from "./teacherAlerts";
import { locksFromSettings, calculatorPermissionFor, isSessionActive, settingsWithDefaults, studentLockStatus, isCalculatorPermission, DEFAULT_STUDY_MODE_SETTINGS } from "./studyMode";

/* ---- calculator: expressions ---- */
assert.deepEqual(evaluateExpression("2 + 3 * 4"), { ok: true, value: 14 });
assert.deepEqual(evaluateExpression("(2 + 3) * 4"), { ok: true, value: 20 });
assert.deepEqual(evaluateExpression("2^3"), { ok: true, value: 8 });
assert.deepEqual(evaluateExpression("sqrt(16) + 1"), { ok: true, value: 5 });
assert.deepEqual(evaluateExpression("5!"), { ok: true, value: 120 });
assert.deepEqual(evaluateExpression("10 % 3"), { ok: true, value: 1 });
assert.deepEqual(evaluateExpression("-5 + 3"), { ok: true, value: -2 });
assert.deepEqual(evaluateExpression("sin(90)", {}, "deg"), { ok: true, value: 1 });
assert.deepEqual(evaluateExpression("log(100)"), { ok: true, value: 2 });
assert.deepEqual(evaluateExpression("ln(e)"), { ok: true, value: 1 });
assert.equal(evaluateExpression("1 / 0").ok, false);
assert.equal(evaluateExpression("2 +").ok, false);
assert.equal(evaluateExpression("foo(2)").ok, false);
const xSquared = evaluateExpression("x^2", { x: 3 });
assert.ok(xSquared.ok && xSquared.value === 9);
assert.equal(formatNumber(0.1 + 0.2), "0.3");
assert.equal(formatNumber(1000000), "1000000");

/* ---- calculator: fractions ---- */
assert.deepEqual(decimalToFraction(0.5), { num: 1, den: 2 });
assert.deepEqual(decimalToFraction(0.75), { num: 3, den: 4 });
assert.equal(fractionToString(decimalToFraction(1 / 3)), "1/3");
assert.equal(fractionToString({ num: 5, den: 1 }), "5");

/* ---- calculator: solvers ---- */
const quad = solveQuadratic(1, -5, 6);
assert.deepEqual(quad.roots.map((r) => Math.round(r)), [3, 2]);
assert.equal(quad.discriminant, 1);
assert.equal(solveQuadratic(1, 0, 1).roots.length, 0);
assert.deepEqual(solveQuadratic(0, 2, -4).roots, [2]);
const sys = solveLinearSystem([[2, 1], [1, -1]], [5, 1]);
assert.ok(sys && Math.abs(sys[0] - 2) < 1e-9 && Math.abs(sys[1] - 1) < 1e-9);
assert.equal(solveLinearSystem([[1, 1], [2, 2]], [1, 2]), null);
const stats = describeData([1, 2, 2, 3, 4]);
assert.ok(stats);
assert.equal(stats.mean, 2.4);
assert.equal(stats.median, 2);
assert.deepEqual(stats.mode, [2]);
assert.equal(describeData([]), null);
const tri = solveTriangle({ a: 3, b: 4, c: 5 });
assert.ok(!("error" in tri));
assert.ok(Math.abs(tri.C - 90) < 1e-6);
assert.ok("error" in solveTriangle({ a: 1, b: 2, c: 10 }));
const fit = lineOfBestFit([{ x: 0, y: 1 }, { x: 1, y: 3 }, { x: 2, y: 5 }]);
assert.ok(fit);
assert.ok(Math.abs(fit.slope - 2) < 1e-9 && Math.abs(fit.intercept - 1) < 1e-9);
assert.ok(fit.rSquared > 0.999);
assert.deepEqual(detectParameters("a*x^2 + b*x + c"), ["a", "b", "c"]);
const sampled = sampleFunction("1/x", -2, 2, 40);
assert.ok(sampled.some((p) => p.y === null), "1/x must break at the discontinuity");
assert.ok(sampled.filter((p) => p.y !== null).length > 30);

/* ---- readiness meter ---- */
const fresh = computeReadiness({
  totalModules: 5, modulesDone: 0, questionsAnswered: 0, questionsCorrect: 0,
  questionsTotal: 20, brainDumps: 0, checkpointsPassed: 0, checkpointsTotal: 4,
});
assert.equal(fresh.score, 0);
assert.equal(fresh.predictedGrade, "F");
assert.equal(predictedGradeFor(95), "A");
assert.equal(predictedGradeFor(85), "B");
assert.equal(predictedGradeFor(72), "C−");
const done = computeReadiness({
  totalModules: 5, modulesDone: 5, questionsAnswered: 20, questionsCorrect: 18,
  questionsTotal: 20, brainDumps: 3, checkpointsPassed: 4, checkpointsTotal: 4,
});
assert.ok(done.score >= 90, `expected >= 90, got ${done.score}`);
assert.ok(done.predictedGrade.startsWith("A"));
const guesser = computeReadiness({
  totalModules: 5, modulesDone: 5, questionsAnswered: 20, questionsCorrect: 5,
  questionsTotal: 20, brainDumps: 0, checkpointsPassed: 0, checkpointsTotal: 0,
});
assert.ok(guesser.score < 70, `guessing must cap the score, got ${guesser.score}`);

/* ---- hint ladder ---- */
let ladder: HintLadderState = { level: 0, exhausted: false };
ladder = revealNextHint(ladder);
assert.equal(ladder.level, 1);
ladder = revealNextHint(ladder);
ladder = revealNextHint(ladder);
assert.equal(ladder.level, 3);
assert.equal(ladder.exhausted, true);
assert.equal(revealNextHint(ladder).level, 3);
assert.equal(xpForHintLevel(0), 10);
assert.equal(xpForHintLevel(3), 4);

/* ---- age tiers + moderation ---- */
assert.equal(ageTierById("high").label, "High School / AP");
assert.equal(ageTierById("nonsense").id, "middle");
assert.equal(tierForGradeRange(9, 12), "high");
assert.equal(tierForGradeRange(0, 2), "early-elementary");
assert.equal(tierForGradeRange(null, null), "middle");
assert.equal(moderateText("Photosynthesis is how plants make food.", "middle").ok, true);
assert.equal(moderateText("This is shit.", "college-adult").ok, false);
assert.equal(moderateText("Let's talk about alcohol.", "middle").ok, false);
assert.equal(moderateText("Let's talk about alcohol.", "college-adult").ok, true);
assert.equal(moderateText("See https://example.com for more.", "middle").ok, false);

/* ---- tutorTone is actually read: tierGuidance carries both the
 *  prompt modifier AND the tier's tutor tone into the system prompt,
 *  and differs per tier (Dec 5 gap closure). ---- */
for (const tier of ["early-elementary", "upper-elementary", "middle", "high", "college-adult"] as const) {
  const guidance = tierGuidance(tier);
  assert.ok(guidance.includes(ageTierById(tier).promptModifier), `${tier} guidance misses promptModifier`);
  assert.ok(guidance.includes(ageTierById(tier).tutorTone), `${tier} guidance misses tutorTone`);
}
assert.ok(!tierGuidance("early-elementary").includes(ageTierById("high").tutorTone));
assert.ok(tierGuidance("nonsense").includes(ageTierById("middle").tutorTone));

/* ---- tournament bracket ---- */
assert.deepEqual(seedPairings(8), [[1, 8], [2, 7], [3, 6], [4, 5]]);
const players = Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, name: `Player ${i + 1}` }));
const bracket = buildBracket(players);
assert.equal(bracket.rounds, 3);
assert.equal(bracket.matches.length, 7);
assert.equal(bracket.matches[0].player1?.seed, 1);
assert.equal(bracket.matches[0].player2?.seed, 8);
const ten = buildBracket(Array.from({ length: 10 }, (_, i) => ({ id: `p${i + 1}`, name: `P${i + 1}` })));
assert.equal(ten.matches.filter((m) => m.round === 1 && m.bye).length, 6);
assert.equal(pendingMatches(ten).length, 2);
const after = advanceWinner(bracket, "r1-m1", "p1");
assert.equal(after.matches.find((m) => m.id === "r1-m1")?.winnerId, "p1");
assert.equal(after.matches.find((m) => m.id === "r2-m1")?.player1?.id, "p1");
assert.throws(() => buildBracket(players.slice(0, 5)), /at least 8/);
assert.throws(() => advanceWinner(after, "r1-m1", "p1"), /already has a winner/);

/* ---- sight-reading ---- */
assert.equal(hzToMidi(440), 69);
assert.equal(hzToMidi(880), 81);
assert.equal(centsOff(440, 69), 0);
assert.ok(Math.abs(centsOff(466.16, 69) - 100) < 2);
const targets = [
  { midi: 60, beat: 0, beats: 1 },
  { midi: 62, beat: 1, beats: 1 },
  { midi: 64, beat: 2, beats: 1 },
];
const played = [
  { midi: 60, startSec: 0, durationSec: 1 },
  { midi: 62, startSec: 1, durationSec: 1 },
  { midi: 65, startSec: 2, durationSec: 1 },
];
const sr = scoreSightReading(targets, played, 60);
assert.equal(sr.correctNotes, 2);
assert.equal(sr.score, 80);
assert.equal(scoreSightReading(targets, [], 60).score, 0);
const ex1 = generateSightReading("piano", "beginner", 42);
const ex2 = generateSightReading("piano", "beginner", 42);
assert.deepEqual(ex1, ex2);
assert.equal(ex1.notes.length, 16);
assert.ok(ex1.notes.every((n) => n.midi >= 60 && n.midi <= 72));

/* ---- unit conversion ---- */
const conv = convertUnits2(1, "km", "m", "length");
assert.ok(!("error" in conv) && Math.abs(conv.result - 1000) < 1e-9);
assert.ok(!("error" in conv) && conv.steps.length === 2);
const temp = convertUnits2(32, "°F", "°C", "temperature");
assert.ok(!("error" in temp) && Math.abs(temp.result - 0) < 1e-9);
const bad = convertUnits2(1, "km", "kg", "length");
assert.ok("error" in bad);
assert.ok("error" in convertUnits2(1, "parsec", "m", "length"));

/* ---- weekend cup window ---- */
// Friday 2026-12-04 12:00 local — cup live, ends Sunday.
const fri = weekendCupWindow(new Date(2026, 11, 4, 12, 0, 0));
assert.equal(fri.active, true);
assert.equal(fri.start.getDay(), 5);
assert.equal(fri.end.getDay(), 0);
// Monday 2026-12-07 — cup over, next starts Friday (4 days).
const mon = weekendCupWindow(new Date(2026, 11, 7, 12, 0, 0));
assert.equal(mon.active, false);
assert.equal(mon.daysUntilNext, 4);
// Sunday 2026-12-06 — still live.
assert.equal(weekendCupWindow(new Date(2026, 11, 6, 23, 0, 0)).active, true);
// Thursday 2026-12-10 — next cup tomorrow.
assert.equal(weekendCupWindow(new Date(2026, 11, 10, 12, 0, 0)).daysUntilNext, 1);
// Totals sum only rows with a school; wins need >=70% accuracy.
const cup = sumCupTotals([
  { school_id: "s1", score: 100, accuracy: 0.8, answered: 10 },
  { school_id: "s1", score: 50, accuracy: 0.5, answered: 10 },
  { school_id: "s2", score: 200, accuracy: 0.9, answered: 10 },
  { school_id: null, score: 999, accuracy: 1, answered: 10 },
]);
assert.deepEqual(cup.totals, { s1: 150, s2: 200 });
assert.deepEqual(cup.wins, { s1: 1, s2: 1 });

/* ---- music extras ---- */
assert.equal(noteNameToMidi("A4"), 69);
assert.equal(noteNameToMidi("C4"), 60);
assert.equal(noteNameToMidi("Bb3"), 58);
assert.equal(noteNameToMidi("nonsense"), null);
assert.equal(midiToNoteName(69), "A4");
assert.equal(midiToNoteName(61), "C#4");
const cMajor = detectKey([
  { note: "C4", durationBeats: 1 }, { note: "E4", durationBeats: 1 },
  { note: "G4", durationBeats: 1 }, { note: "C5", durationBeats: 1 },
  { note: "A4", durationBeats: 1 }, { note: "F4", durationBeats: 1 },
]);
assert.ok(cMajor && cMajor.key === "C" && cMajor.confidence === 1);
assert.equal(detectKey([{ note: "C4", durationBeats: 1 }]), null);
const measures = measuresFromNotes([
  { note: "C4", durationBeats: 1 }, { note: "D4", durationBeats: 1 },
  { note: "E4", durationBeats: 1 }, { note: "F4", durationBeats: 1 },
  { note: "G4", durationBeats: 1 },
]);
assert.equal(measures.length, 2);
assert.equal(measures[0].notes.length, 4);
assert.equal(measures[1].notes.length, 1);
assert.ok(measureDifficulty({ notes: [{ note: "C4", durationBeats: 1 }, { note: "C6", durationBeats: 1 }] }) > measureDifficulty({ notes: [{ note: "C4", durationBeats: 1 }, { note: "D4", durationBeats: 1 }] }));
const leaps = hardestIntervals([
  { note: "C4", durationBeats: 1 }, { note: "G4", durationBeats: 1 },
  { note: "A4", durationBeats: 1 }, { note: "C5", durationBeats: 1 },
]);
assert.equal(leaps[0].semitones, 7);
assert.equal(leaps[0].from, "C4");
const warm = warmupNotes("C");
assert.equal(warm.scale[0], "C4");
assert.equal(warm.scale[7], "C5");
assert.equal(warm.arpeggio[0], "C4");
const chords = accompanimentChords("C", 4);
assert.equal(chords.length, 4);
assert.equal(chords[0].label.startsWith("I"), true);
assert.equal(chords[1].label.startsWith("V"), true);

/* ---- study groups ---- */
assert.equal(classifyMastery({ id: "a", name: "A", accuracy: 0.9, answered: 10, strugglingConcepts: [] }), "mastered");
assert.equal(classifyMastery({ id: "b", name: "B", accuracy: 0.5, answered: 10, strugglingConcepts: [] }), "struggling");
assert.equal(classifyMastery({ id: "c", name: "C", accuracy: 0.9, answered: 10, strugglingConcepts: ["X", "Y"] }), "struggling");
assert.equal(classifyMastery({ id: "d", name: "D", accuracy: null, answered: 2, strugglingConcepts: [] }), "developing");
const groupStudents = [
  { id: "s1", name: "S1", accuracy: 0.95, answered: 20, strugglingConcepts: [] },
  { id: "s2", name: "S2", accuracy: 0.4, answered: 20, strugglingConcepts: ["Quadratics"] },
  { id: "s3", name: "S3", accuracy: 0.7, answered: 20, strugglingConcepts: [] },
  { id: "s4", name: "S4", accuracy: 0.5, answered: 20, strugglingConcepts: ["Quadratics"] },
  { id: "s5", name: "S5", accuracy: 0.85, answered: 20, strugglingConcepts: [] },
  { id: "s6", name: "S6", accuracy: 0.6, answered: 20, strugglingConcepts: ["Photosynthesis"] },
];
const balanced = buildStudyGroups(groupStudents, 3, "balanced");
assert.equal(balanced.length, 2);
assert.equal(balanced.flatMap((g) => g.members).length, 6);
// Balanced: the strongest and weakest students must not be isolated together alone — each group mixes levels.
assert.ok(balanced.every((g) => g.members.some((m) => (m.accuracy ?? 0) >= 0.8) && g.members.some((m) => (m.accuracy ?? 1) < 0.6)));
const shared = buildStudyGroups(groupStudents, 3, "shared-weakness");
assert.ok(shared.some((g) => g.members.some((m) => m.id === "s2") && g.members.some((m) => m.id === "s4")));
assert.equal(buildStudyGroups([], 4).length, 0);

/* ---- teacher alerts ---- */
const alertTasks = [
  { id: "t1", title: "Fractions", due_date: "2026-12-06", class_name: "6A" },
  { id: "t2", title: "Later task", due_date: "2026-12-20", class_name: "6A" },
  { id: "t3", title: "No due date", due_date: null, class_name: "6A" },
];
const alertProgress = [
  { task_id: "t1", user_id: "u1", status: "not_started" as const },
  { task_id: "t1", user_id: "u2", status: "done" as const },
];
const names = new Map([["u1", "Ana"], ["u2", "Ben"], ["u3", "Cid"]]);
const missing = findMissingWork(alertTasks, alertProgress, ["u1", "u2", "u3"], names, new Date("2026-12-06T12:00:00"));
// Due 2026-12-06 23:59 is 12h away from Dec 6 noon — inside the 24h window.
// u1 has a not_started row; u3 has no row at all (never opened it) — both flagged. u2 is done. t2 is too far away, t3 has no due date.
assert.equal(missing.length, 2);
assert.deepEqual(missing.map((m) => m.studentId).sort(), ["u1", "u3"]);
assert.ok(missing.every((m) => m.task.id === "t1"));
const low = findLowScores([
  { user_id: "u1", questions_answered_7d: 10, questions_correct_7d: 5 },
  { user_id: "u2", questions_answered_7d: 10, questions_correct_7d: 9 },
  { user_id: "u3", questions_answered_7d: 3, questions_correct_7d: 0 }, // too few to flag
], names);
assert.equal(low.length, 1);
assert.equal(low[0].studentId, "u1");
assert.equal(low[0].accuracy, 0.5);
assert.ok(nudgeMessage("Fractions", "2026-12-06").includes("Fractions"));

/* ---- study mode ---- */
const baseSession = { id: "s1", school_id: "sch", teacher_id: "t1", assignment_id: null, status: "active" as const, settings: {} };
assert.equal(isSessionActive(baseSession, new Date("2026-12-05T12:00:00")), true);
assert.equal(isSessionActive({ ...baseSession, ends_at: "2026-12-05T11:00:00" }, new Date("2026-12-05T12:00:00")), false);
assert.equal(isSessionActive({ ...baseSession, ends_at: "2026-12-05T13:00:00" }, new Date("2026-12-05T12:00:00")), true);
assert.equal(isSessionActive({ ...baseSession, status: "ended" }), false);
assert.equal(calculatorPermissionFor(DEFAULT_STUDY_MODE_SETTINGS), "none");
assert.equal(calculatorPermissionFor({ ...DEFAULT_STUDY_MODE_SETTINGS, allowScientificCalculatorOnly: true }), "scientific");
const locks = locksFromSettings(DEFAULT_STUDY_MODE_SETTINGS);
assert.equal(locks.blockHints, true);
assert.equal(locks.blockRelevel, true);
assert.equal(settingsWithDefaults({}).blockHints, true);
assert.equal(settingsWithDefaults({ blockHints: false }).blockHints, false);
const modeEvents = [
  { id: "e1", session_id: "s1", student_id: "u1", student_name: "A", kind: "tab-exit" as const, created_at: "2026-12-05T10:00:00" },
  { id: "e2", session_id: "s1", student_id: "u1", student_name: "A", kind: "tab-return" as const, created_at: "2026-12-05T10:01:00" },
  { id: "e3", session_id: "s1", student_id: "u1", student_name: "A", kind: "tab-exit" as const, created_at: "2026-12-05T10:05:00" },
  { id: "e4", session_id: "s1", student_id: "u2", student_name: "B", kind: "fullscreen-exit" as const, created_at: "2026-12-05T10:02:00" },
];
assert.deepEqual(studentLockStatus(modeEvents, "u1"), { status: "left-tab", switches: 2 });
assert.deepEqual(studentLockStatus(modeEvents, "u2"), { status: "left-tab", switches: 0 });
assert.deepEqual(studentLockStatus(modeEvents, "u3"), { status: "locked-in", switches: 0 });
assert.equal(isCalculatorPermission("scientific"), true);
assert.equal(isCalculatorPermission("all"), false);

console.log("Batch 4 logic tests: all passed.");
