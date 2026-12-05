/**
 * Logic tests for Batch 3 (Dec 4 engagement & learning tools) pure modules:
 * lib/mascot.ts, lib/blitz.ts, lib/autopsy.ts, lib/labSim.ts,
 * lib/costRouter.ts, lib/syllabus.ts, lib/panic.ts.
 * Run: npx tsc lib/batch3.test.ts --outDir /tmp/batch3-test \
 *        --module commonjs --target es2020 --esModuleInterop --skipLibCheck \
 *        && node /tmp/batch3-test/batch3.test.js
 * (No test runner in package.json; plain node:assert, no network, no DB.)
 */
import assert from "node:assert";
import {
  buyStreakShield,
  canAffordAccessory,
  isMascotSleepy,
  mascotTierForXp,
  STREAK_SHIELD_COST_XP,
  unlockedAccessories,
  xpToNextTier,
} from "./mascot";
import {
  BLITZ_BASE_SECONDS,
  blitzBonusSeconds,
  blitzTotalSeconds,
  isPersonalBest,
  rankLeaderboard,
  scoreBlitz,
} from "./blitz";
import { autopsy } from "./autopsy";
import {
  concentrationFromPh,
  equivalentResistance,
  ohmsLaw,
  phFromConcentration,
  phLabel,
  powerFromVI,
  projectile,
} from "./labSim";
import { logCostRoute, routeCost } from "./costRouter";
import { daysUntil, extractSyllabusDates, mentionsAssessmentWithoutDate } from "./syllabus";
import { buildWrapped, mergeGuides, panicCheckSize, pickPanicFacts, weakestGuides } from "./panic";
import { buildGradebookCsv } from "./gradebook";
import { sceneCaptions, sceneDurationSeconds, totalVideoSeconds } from "./videoExplainer";

// --- mascot ---------------------------------------------------------------
assert.strictEqual(mascotTierForXp(0).tier, "Egg");
assert.strictEqual(mascotTierForXp(99).tier, "Egg");
assert.strictEqual(mascotTierForXp(100).tier, "Rookie");
assert.strictEqual(mascotTierForXp(500).tier, "Scholar");
assert.strictEqual(mascotTierForXp(1500).tier, "Sage");
assert.strictEqual(mascotTierForXp(4000).tier, "Grandmaster");
assert.strictEqual(mascotTierForXp(99999).tier, "Grandmaster");
assert.deepStrictEqual(xpToNextTier(90), { next: { tier: "Rookie", minXp: 100, emoji: "🐣", blurb: "It hatched! A curious Rookie, ready to learn." }, remaining: 10 });
assert.strictEqual(xpToNextTier(5000).next, null);
assert.strictEqual(unlockedAccessories(0).length, 0);
assert.strictEqual(unlockedAccessories(50).length, 1);
assert.strictEqual(canAffordAccessory(149, "glasses"), false);
assert.strictEqual(canAffordAccessory(150, "glasses"), true);
assert.strictEqual(STREAK_SHIELD_COST_XP, 50);
assert.deepStrictEqual(buyStreakShield(40, 0), null);
assert.deepStrictEqual(buyStreakShield(60, 0), { xp: 10, shieldsOwned: 1 });
assert.strictEqual(isMascotSleepy(null, "2026-12-04"), false);
assert.strictEqual(isMascotSleepy("2026-12-04", "2026-12-04"), false);
assert.strictEqual(isMascotSleepy("2026-12-03", "2026-12-04"), false);
assert.strictEqual(isMascotSleepy("2026-12-02", "2026-12-04"), true);

// --- blitz ----------------------------------------------------------------
assert.strictEqual(BLITZ_BASE_SECONDS, 60);
assert.strictEqual(blitzBonusSeconds(0), 0);
assert.strictEqual(blitzBonusSeconds(1), 3);
assert.strictEqual(blitzBonusSeconds(20), 30); // capped
assert.strictEqual(blitzTotalSeconds(2), 66);
const blitz = scoreBlitz([
  { correct: true }, { correct: true }, { correct: true }, { correct: true }, { correct: true },
  { correct: false },
  { correct: true },
]);
assert.strictEqual(blitz.correct, 6);
assert.strictEqual(blitz.answered, 7);
assert.strictEqual(blitz.bestStreak, 5);
assert.strictEqual(blitz.bonusSeconds, 3);
assert.strictEqual(blitz.xp, 60);
assert.ok(Math.abs(blitz.accuracy - 6 / 7) < 1e-9);
assert.deepStrictEqual(scoreBlitz([]), { correct: 0, answered: 0, accuracy: 0, score: 0, xp: 0, bestStreak: 0, bonusSeconds: 0 });
assert.strictEqual(isPersonalBest(0, null), false);
assert.strictEqual(isPersonalBest(100, null), true);
assert.strictEqual(isPersonalBest(100, 100), false);
assert.strictEqual(isPersonalBest(101, 100), true);
assert.deepStrictEqual(
  rankLeaderboard([
    { name: "B", score: 100, correct: 5, accuracy: 0.5 },
    { name: "A", score: 200, correct: 9, accuracy: 0.9 },
    { name: "C", score: 200, correct: 8, accuracy: 0.8 },
  ]).map((e) => e.name),
  ["A", "C", "B"]
);
assert.deepStrictEqual(rankLeaderboard([]), []);

// --- autopsy --------------------------------------------------------------
const rushing = autopsy([
  { question: "Q1", picked: "A", correctAnswer: "B", correct: false, secondsSpent: 4 },
  { question: "Q2", picked: "A", correctAnswer: "B", correct: false, secondsSpent: 6 },
  { question: "Q3", picked: "B", correctAnswer: "B", correct: true, secondsSpent: 20 },
]);
assert.strictEqual(rushing.topTrap, "rushing");
assert.ok(rushing.card?.includes("Rushing"));
const secondGuess = autopsy([
  { question: "Q1", picked: "A", correctAnswer: "B", correct: false, secondsSpent: 25, firstPick: "B" },
  { question: "Q2", picked: "C", correctAnswer: "D", correct: false, secondsSpent: 22, firstPick: "D" },
]);
assert.strictEqual(secondGuess.topTrap, "second-guessing");
const single = autopsy([
  { question: "Q1", picked: "A", correctAnswer: "B", correct: false, secondsSpent: 3 },
]);
assert.strictEqual(single.topTrap, "none");
assert.strictEqual(single.card, null);
const clean = autopsy([
  { question: "Q1", picked: "B", correctAnswer: "B", correct: true, secondsSpent: 12 },
]);
assert.strictEqual(clean.totalWrong, 0);
assert.strictEqual(clean.topTrap, "none");
// No timing measured: rushing / slow checks are skipped, not guessed.
const noTiming = autopsy([
  { question: "Q1", picked: "A", correctAnswer: "B", correct: false },
  { question: "Q2", picked: "A", correctAnswer: "B", correct: false },
]);
assert.strictEqual(noTiming.topTrap, "none");
assert.strictEqual(noTiming.totalWrong, 2);

// --- lab sim --------------------------------------------------------------
assert.ok(Math.abs((phFromConcentration(0.001) ?? -1) - 3) < 1e-9);
assert.strictEqual(phFromConcentration(0), null);
assert.strictEqual(phFromConcentration(-1), null);
assert.ok(Math.abs((concentrationFromPh(3) ?? -1) - 0.001) < 1e-12);
assert.strictEqual(phLabel(3), "Acidic");
assert.strictEqual(phLabel(7), "Neutral");
assert.strictEqual(phLabel(11), "Basic");
assert.deepStrictEqual(ohmsLaw({ current: 2, resistance: 5 }), { voltage: 10, current: 2, resistance: 5 });
assert.deepStrictEqual(ohmsLaw({ voltage: 12, resistance: 4 }), { voltage: 12, current: 3, resistance: 4 });
assert.strictEqual(powerFromVI(12, 2), 24);
assert.strictEqual(equivalentResistance([10, 20], "series"), 30);
assert.ok(Math.abs((equivalentResistance([10, 10], "parallel") ?? -1) - 5) < 1e-9);
assert.strictEqual(equivalentResistance([], "series"), null);
const proj = projectile(10, 45);
assert.ok(proj !== null);
assert.ok(Math.abs(proj!.rangeM - 10.19) < 0.05);
assert.ok(Math.abs(proj!.maxHeightM - 2.55) < 0.05);
assert.strictEqual(proj!.points.length, 21);
assert.strictEqual(projectile(10, 0), null);
assert.strictEqual(projectile(10, 90), null);

// --- cost router ----------------------------------------------------------
assert.strictEqual(routeCost("simple-chat").tier, "light");
assert.strictEqual(routeCost("bell-ringer").tier, "light");
assert.strictEqual(routeCost("vision").tier, "heavy");
assert.strictEqual(routeCost("vision").category, "reasoning");
assert.strictEqual(routeCost("essay-grading").tier, "heavy");
assert.strictEqual(routeCost("music-studio").tier, "heavy");
assert.strictEqual(routeCost("syllabus-scan").tier, "heavy");
assert.strictEqual(routeCost("guide").tier, "standard");
assert.strictEqual(routeCost("practice").category, "practice");
assert.strictEqual(routeCost("debate").category, "chat");
const logged = logCostRoute("vision", "2026-12-04T00:00:00.000Z");
assert.strictEqual(logged.tier, "heavy");
assert.strictEqual(logged.at, "2026-12-04T00:00:00.000Z");

// --- syllabus -------------------------------------------------------------
const from = new Date("2026-11-01T12:00:00Z");
const dates = extractSyllabusDates(
  "Midterm exam: December 15, 2026. Quiz on 12/02/2026. Final project due 2027-01-20. Pop quiz Jan 5.",
  from
);
assert.deepStrictEqual(dates.map((d) => d.date), ["2026-12-02", "2026-12-15", "2027-01-05", "2027-01-20"]);
assert.strictEqual(dates[0].kind, "quiz");
assert.strictEqual(dates[1].kind, "test");
assert.strictEqual(dates[2].yearAssumed, true);
assert.strictEqual(dates[3].kind, "project");
assert.deepStrictEqual(extractSyllabusDates("No dates here, just topics.", from), []);
assert.strictEqual(mentionsAssessmentWithoutDate("The final exam is coming.", []), true);
assert.strictEqual(mentionsAssessmentWithoutDate("Just topics.", []), false);
assert.strictEqual(daysUntil("2026-12-15", new Date("2026-12-01T12:00:00Z")), 14);
assert.strictEqual(daysUntil("2026-11-01", new Date("2026-12-01T12:00:00Z")), -30);

// --- panic / mega-merge / wrapped -----------------------------------------
const facts = Array.from({ length: 10 }, (_, i) => ({ title: `F${i}`, detail: "", weight: 10 - i }));
assert.strictEqual(pickPanicFacts(facts).length, 2);
assert.strictEqual(pickPanicFacts(facts)[0].title, "F0");
assert.strictEqual(pickPanicFacts([]).length, 0);
assert.strictEqual(panicCheckSize(20), 12);
assert.strictEqual(panicCheckSize(3), 3);
assert.deepStrictEqual(
  mergeGuides([
    { title: "A", accuracy: 0.5, questions: ["What is X?", "What is Y?"] },
    { title: "B", accuracy: 0.9, questions: ["What is x?", "What is Z?"] },
  ]),
  ["What is X?", "What is Y?", "What is Z?"]
);
assert.deepStrictEqual(
  weakestGuides([
    { title: "B", accuracy: 0.9, questions: [] },
    { title: "A", accuracy: 0.5, questions: [] },
    { title: "C", accuracy: null, questions: [] },
  ]).map((g) => g.title),
  ["A", "B", "C"]
);
const wrapped = buildWrapped({
  days: [
    { date: "2026-12-01", xp: 100, questionsAnswered: 10, questionsCorrect: 8, guidesGenerated: 1, sectionsCompleted: 2, conceptsMastered: 1, arenaGames: 2, arenaWins: 1, focusSessions: 2 },
    { date: "2026-12-02", xp: 0, questionsAnswered: 0, questionsCorrect: 0, guidesGenerated: 0, sectionsCompleted: 0, conceptsMastered: 0, arenaGames: 0, arenaWins: 0, focusSessions: 0 },
  ],
  subjectMinutes: { Biology: 120, Math: 60 },
  musicHighScore: 87,
});
assert.strictEqual(wrapped.hoursFocused, 0.8);
assert.strictEqual(wrapped.arenaWinRate, 0.5);
assert.strictEqual(wrapped.topSubject, "Biology");
assert.strictEqual(wrapped.musicHighScore, 87);
assert.strictEqual(wrapped.daysStudied, 1);
const emptyWrapped = buildWrapped({ days: [], subjectMinutes: {}, musicHighScore: null });
assert.strictEqual(emptyWrapped.arenaWinRate, null);
assert.strictEqual(emptyWrapped.topSubject, null);
assert.strictEqual(emptyWrapped.hoursFocused, 0);

// --- gradebook ------------------------------------------------------------
const csv = buildGradebookCsv([
  { studentName: "Ada Lovelace", finalTestScore: 92, musicStudioScore: 87, brainDumpScore: 91, tabLockStreak: 4, arenaGamesPlayed: 5, arenaWinRate: 0.8 },
  { studentName: "Alan Turing", finalTestScore: null, musicStudioScore: null, brainDumpScore: null, tabLockStreak: null, arenaGamesPlayed: null, arenaWinRate: null },
  { studentName: 'Grace "Amazing" Hopper', finalTestScore: 100, musicStudioScore: 95, brainDumpScore: 78, tabLockStreak: 12, arenaGamesPlayed: 3, arenaWinRate: 1 },
]);
const csvLines = csv.split("\n");
assert.strictEqual(csvLines.length, 4);
assert.strictEqual(csvLines[0], "Student,Final Test Score (%),Music Studio Score (/100),Brain Dump Grade (/100),Tab-Lock Streak (days),Battle Arena Games Played,Battle Arena Win Rate (%)");
assert.strictEqual(csvLines[1], "Ada Lovelace,92,87,91,4,5,80");
assert.strictEqual(csvLines[2], "Alan Turing,,,,,,");
assert.ok(csvLines[3].startsWith('"Grace ""Amazing"" Hopper",100,95,78,12,3,100'));

// --- video explainer ------------------------------------------------------
assert.strictEqual(sceneDurationSeconds(""), 3);
assert.strictEqual(sceneDurationSeconds("one two three"), 3);
const longNarration = Array(150).fill("word").join(" ");
assert.strictEqual(sceneDurationSeconds(longNarration), 45); // capped at 45s
const scenes = [
  { title: "A", narration: "one two three four five", onScreenText: "A", visual: "circle" },
  { title: "B", narration: longNarration, onScreenText: "B", visual: "square" },
];
assert.strictEqual(totalVideoSeconds(scenes), 3 + 45);
const cues = sceneCaptions(scenes);
assert.deepStrictEqual(cues[0], { start: 0, end: 3, text: "A" });
assert.deepStrictEqual(cues[1], { start: 3, end: 48, text: "B" });

console.log("Batch 3 logic tests: all passed");
