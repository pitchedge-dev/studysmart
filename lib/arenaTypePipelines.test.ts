import assert from "node:assert";
import { ARENA_GAME_TYPES } from "./arenaGameTypes";
import {
  ARENA_TYPE_PIPELINES,
  arenaFlow97Back,
  arenaTypeOptionsInstruction,
  arenaTypePipeline,
  threeArenaOptions,
  validateArenaGameCommon,
} from "./arenaTypePipelines";

const q = (n: number, points = 200) => ({
  question: `Question ${n}?`,
  options: [`A${n}`, `B${n}`, `C${n}`, `D${n}`],
  correctAnswer: `A${n}`,
  points,
});
const game = (n: number) => ({ questions: Array.from({ length: n }, (_, i) => q(i + 1)) });

// Every catalogue type has its own pipeline with instruction + options.
for (const t of ARENA_GAME_TYPES) {
  const p = ARENA_TYPE_PIPELINES[t.id];
  assert.ok(p, `pipeline for ${t.id}`);
  assert.ok(p.generationInstruction.length > 40, `${t.id} instruction`);
  assert.ok(p.options.length >= 1, `${t.id} options`);
  for (const o of p.options) assert.ok(o.choices.includes(o.defaultChoice));
}
// Instructions are genuinely different per type (not one reskin).
const instructions = new Set(
  Object.values(ARENA_TYPE_PIPELINES).map((p) => p.generationInstruction)
);
assert.equal(instructions.size, ARENA_GAME_TYPES.length);

// Common validation.
assert.deepEqual(validateArenaGameCommon(game(4)), []);
assert.ok(validateArenaGameCommon({ questions: [] }).length > 0);
assert.ok(
  validateArenaGameCommon({
    questions: [{ question: "x", options: ["a", "a", "b", "c"], correctAnswer: "z" }],
  }).length >= 2
);

// Matching: unique pairs required.
const pairs = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ front: `Term ${i}`, back: `Meaning ${i}` }));
assert.deepEqual(
  arenaTypePipeline("matching").validate({ ...game(4), cards: pairs(8) }),
  []
);
assert.ok(
  arenaTypePipeline("matching").validate({ ...game(4), cards: pairs(5) }).length > 0
);
assert.ok(
  arenaTypePipeline("matching").validate({
    ...game(4),
    cards: [...pairs(7), { front: "Term 0", back: "Other" }],
  }).some((p) => p.includes("repeat"))
);

// Flashcards need cards; blitz needs short questions/options.
assert.ok(arenaTypePipeline("flashcards").validate(game(4)).length > 0);
assert.deepEqual(
  arenaTypePipeline("flashcards").validate({ ...game(4), cards: pairs(6) }),
  []
);
assert.ok(
  arenaTypePipeline("blitz").validate({
    questions: [{ ...q(1), question: "x".repeat(200) }],
  }).length > 0
);
assert.deepEqual(arenaTypePipeline("blitz").validate(game(10)), []);

// Spot the Lie: statements distinct.
assert.ok(
  arenaTypePipeline("spot-the-lie").validate({
    questions: [
      { question: "Which is the lie?", options: ["a", "a", "b", "c"], correctAnswer: "a" },
    ],
  }).length > 0
);

// Boss: phases + points climb.
const bossGame = {
  questions: [
    ...Array.from({ length: 3 }, (_, i) => q(i + 1, 100)),
    ...Array.from({ length: 3 }, (_, i) => q(i + 4, 300)),
    ...Array.from({ length: 3 }, (_, i) => q(i + 7, 500)),
  ],
};
assert.deepEqual(arenaTypePipeline("boss").validate(bossGame), []);
assert.ok(arenaTypePipeline("boss").validate(game(6)).length > 0);

// Pass & Play: even count.
assert.deepEqual(arenaTypePipeline("two-player").validate(game(10)), []);
assert.ok(arenaTypePipeline("two-player").validate(game(9)).length > 0);

// Options instruction only carries known keys/choices.
assert.equal(
  arenaTypeOptionsInstruction("boss", { bossTier: "Final Boss", junk: "x" }),
  "Student's type options — Boss tier: Final Boss. "
);
assert.equal(arenaTypeOptionsInstruction("boss", { bossTier: "Nope" }), "");
assert.equal(arenaTypeOptionsInstruction("boss", null), "");

// Flow back-navigation + exactly three options.
assert.equal(arenaFlow97Back("options"), "home");
assert.equal(arenaFlow97Back("ideas"), "options");
assert.equal(arenaFlow97Back("playing-fullscreen"), "home");
assert.deepEqual(threeArenaOptions([1, 2, 3, 4]), [1, 2, 3]);

console.log("arenaTypePipelines: all assertions passed");
