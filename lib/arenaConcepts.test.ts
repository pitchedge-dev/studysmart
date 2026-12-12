/**
 * Tests for the Battle Arena redesign (Wave 9, item 4):
 *  - lib/arenaConcepts.ts — concept generation shape (3–4 concepts,
 *    distinct mechanics), concept selection → realm build mapping,
 *    player-count prompt values, and the old play modes still listed.
 *  - lib/arenaGenerate.ts — the concepts request body (step=concepts)
 *    and the chosen-concept full-game request.
 * Run: npx tsx lib/arenaConcepts.test.ts
 * (Plain node:assert, no network, no DB.)
 */
import assert from "node:assert";
import {
  ARENA_CONCEPT_COUNT,
  ARENA_CONCEPT_MIN_COUNT,
  ARENA_PLAY_MODES,
  conceptGameInstruction,
  isPowerUpTile,
  LEGACY_ARENA_PLAY_MODES,
  modeForPlayerCount,
  PLAYER_COUNT_OPTIONS,
  playerCountLabel,
  playerCountOverrideFor,
  powerUpTileKind,
  realmTileForCorrectCount,
  validateConcepts,
  type ArenaConcept,
} from "./arenaConcepts";
import {
  buildConceptsRequest,
  buildFullGameRequest,
} from "./arenaGenerate";

const goodConcept = (over: Partial<ArenaConcept> = {}): ArenaConcept => ({
  name: "Volcano Sprint",
  pitch: "Outrun the lava by answering fast.",
  mechanic: "race",
  howItPlays:
    "Players race up a volcano; a correct answer moves you a tile, a wrong one lets the lava catch up. First to the summit wins.",
  realmLook: "A volcano board with lava at the bottom and climber tokens.",
  pointsAndPowerUps:
    "Harder questions pay more points (up to 500); every 5th tile grants a power-up like a Double Points Shield or Freeze. Save your Freeze for the final climb, when the lava moves fastest.",
  ...over,
});

// --- Concept generation shape: 3–4 concepts, distinct mechanics. ---

{
  const { concepts, problems } = validateConcepts({
    concepts: [
      goodConcept(),
      goodConcept({
        name: "Gem Grab",
        mechanic: "capture",
        pitch: "Steal gems from the other team.",
      }),
      goodConcept({
        name: "Tower Guard",
        mechanic: "tower defence",
        pitch: "Hold the tower against waves.",
      }),
      goodConcept({
        name: "Duel at Dawn",
        mechanic: "duel",
        pitch: "Head-to-head, one question at a time.",
      }),
    ],
  });
  assert.deepEqual(problems, []);
  assert.ok(concepts && concepts.length === 4);
  assert.equal(concepts[0]?.name, "Volcano Sprint");
}

{
  // Three concepts are accepted (the minimum).
  const { concepts, problems } = validateConcepts({
    concepts: [
      goodConcept(),
      goodConcept({ name: "Gem Grab", mechanic: "capture" }),
      goodConcept({ name: "Tower Guard", mechanic: "tower defence" }),
    ],
  });
  assert.deepEqual(problems, []);
  assert.equal(concepts?.length, 3);
}

{
  // Two concepts are too few; five are too many.
  assert.equal(validateConcepts({ concepts: [goodConcept()] }).concepts, null);
  assert.equal(
    validateConcepts({
      concepts: [
        goodConcept(),
        goodConcept({ name: "B", mechanic: "capture" }),
        goodConcept({ name: "C", mechanic: "duel" }),
        goodConcept({ name: "D", mechanic: "collection" }),
        goodConcept({ name: "E", mechanic: "build" }),
      ],
    }).concepts,
    null
  );
  assert.equal(ARENA_CONCEPT_MIN_COUNT, 3);
  assert.equal(ARENA_CONCEPT_COUNT, 4);
}

{
  // Duplicate mechanics are refused — four "race" concepts are not
  // four concepts.
  const { concepts, problems } = validateConcepts({
    concepts: [
      goodConcept(),
      goodConcept({ name: "Gem Grab" }),
      goodConcept({ name: "Tower Guard" }),
    ],
  });
  assert.equal(concepts, null);
  assert.ok(problems.some((p) => p.includes("mechanic")));
}

{
  // A concept with no pitch / mechanic / how-it-plays is refused.
  const { concepts, problems } = validateConcepts({
    concepts: [
      goodConcept(),
      goodConcept({ name: "Gem Grab", mechanic: "capture" }),
      goodConcept({ name: "Tower Guard", mechanic: "", pitch: "" }),
    ],
  });
  assert.equal(concepts, null);
  assert.ok(problems.length >= 2);
}

{
  // No concepts at all is refused, not shown empty.
  assert.equal(validateConcepts({}).concepts, null);
  assert.equal(validateConcepts(null).concepts, null);
}

// --- Concept selection → realm build mapping. ---

{
  const concept = goodConcept();
  const instruction = conceptGameInstruction(concept);
  // The full-game build keeps the chosen concept's identity…
  assert.ok(instruction.includes("Volcano Sprint"));
  assert.ok(instruction.includes("race"));
  assert.ok(instruction.includes("Outrun the lava"));
  assert.ok(instruction.includes("How it plays"));
  // …and the questions still come from the material, not the concept.
  assert.ok(instruction.includes("supplied material"));
}

{
  // The chosen concept travels in the full-game request body.
  const body = buildFullGameRequest({
    source: "Photosynthesis notes",
    gameLength: 20,
    playerCount: 2,
    chosenConcept: goodConcept(),
  });
  assert.equal(body.step, "full");
  assert.equal(body.questionCount, 20);
  assert.equal(body.playerCount, 2);
  const chosen = body.chosenConcept as ArenaConcept;
  assert.equal(chosen.name, "Volcano Sprint");
  assert.equal(chosen.mechanic, "race");
}

{
  // No concept chosen: the request is exactly the old direct path.
  const body = buildFullGameRequest({
    source: "Photosynthesis notes",
    gameLength: 10,
    playerCount: 1,
  });
  assert.equal(body.chosenConcept, undefined);
}

{
  // The concepts request asks for ideas, not a full game.
  const body = buildConceptsRequest({
    source: "Photosynthesis notes",
    topicType: "biology",
    educationLevel: "Middle School",
  });
  assert.equal(body.step, "concepts");
  assert.equal(body.topicOrNotes, "Photosynthesis notes");
  assert.equal(body.topicType, "biology");
  assert.equal(body.educationLevel, "Middle School");
  // No question count: concepts are ideas, not a game build.
  assert.equal(body.questionCount, undefined);
}

// --- Wave 15, Job 2: every idea says how points, power-ups, and
// strategy work. ---

{
  // A concept with no points/power-ups/strategy description is
  // refused — the picker must show a mechanic the student can
  // understand, not just a name.
  const { concepts, problems } = validateConcepts({
    concepts: [
      goodConcept(),
      goodConcept({ name: "Gem Grab", mechanic: "capture" }),
      goodConcept({
        name: "Tower Guard",
        mechanic: "tower defence",
        pointsAndPowerUps: "",
      }),
    ],
  });
  assert.equal(concepts, null);
  assert.ok(problems.some((p) => p.includes("points, power-ups")));
}

{
  // A description that never mentions points is refused, and a
  // one-word description is too short to pick a game from.
  assert.equal(
    validateConcepts({
      concepts: [
        goodConcept(),
        goodConcept({ name: "Gem Grab", mechanic: "capture" }),
        goodConcept({
          name: "Tower Guard",
          mechanic: "tower defence",
          pointsAndPowerUps: "Grab gems and dodge traps to win.",
        }),
      ],
    }).concepts,
    null
  );
  assert.equal(
    validateConcepts({
      concepts: [
        goodConcept(),
        goodConcept({ name: "Gem Grab", mechanic: "capture" }),
        goodConcept({
          name: "Tower Guard",
          mechanic: "tower defence",
          pointsAndPowerUps: "Points!",
        }),
      ],
    }).concepts,
    null
  );
}

{
  // The 3-step flow's idea set: 3–4 ideas, each with a distinct
  // mechanic AND a points/power-ups/strategy description that
  // actually covers points, a power-up, and a strategy call.
  const { concepts, problems } = validateConcepts({
    concepts: [
      goodConcept({
        name: "Gold Quest",
        mechanic: "heist",
        pitch: "Steal the gold before the vault locks.",
        pointsAndPowerUps:
          "Correct answers earn gold points (100–500 by difficulty); a heist power-up doubles the next vault. Strategy: save the double for the hardest vault questions.",
      }),
      goodConcept({
        name: "Tower Defense",
        mechanic: "tower defence",
        pitch: "Hold the tower against waves of questions.",
        pointsAndPowerUps:
          "Each wave cleared earns points; a shield power-up blocks one wrong answer. Strategy: spend points on tower upgrades between waves, not all at once.",
      }),
      goodConcept({
        name: "Factory Tycoon",
        mechanic: "resource builder",
        pitch: "Build a factory from correct answers.",
        pointsAndPowerUps:
          "Correct answers earn resource points to buy machines; a boost power-up doubles production for a round. Strategy: invest early in machines that pay points every round.",
      }),
      goodConcept({
        name: "Space Race",
        mechanic: "lava climb",
        pitch: "Climb past the lava to reach orbit.",
        pointsAndPowerUps:
          "Climbing earns points per tile, faster answers pay more; a freeze power-up stops the lava for one round. Strategy: freeze when the lava is one tile behind you.",
      }),
    ],
  });
  assert.deepEqual(problems, []);
  assert.ok(concepts && concepts.length === 4);
  for (const c of concepts) {
    assert.ok(c.pointsAndPowerUps.length >= 20);
    assert.match(c.pointsAndPowerUps, /point/i);
    assert.match(c.pointsAndPowerUps, /power-up|shield|freeze|boost|double/i);
    assert.match(c.pointsAndPowerUps, /strateg/i);
  }
}

{
  // The chosen concept's points/power-ups/strategy rides into the
  // full-game build instruction — and the build keeps the real
  // power-up tiles (every 5th question) behind it.
  const instruction = conceptGameInstruction(goodConcept());
  // Wave 43 Job S: the instruction carries the concept's own
  // points/power-ups text but no longer injects generic
  // Freeze/50/50/Double Points Shield labels that contradict
  // the picked idea.
  assert.ok(instruction.includes("Points, power-ups, and strategy"));
  // A concept from before Wave 15 (no such field) still builds —
  // the instruction just omits that line.
  const legacy = conceptGameInstruction({
    ...goodConcept(),
    pointsAndPowerUps: "",
  });
  assert.ok(legacy.includes("Volcano Sprint"));
  assert.ok(!legacy.includes("Points, power-ups, and strategy"));
}

{
  // Game launch uses the FULL chosen count with the picked concept
  // — no cap anywhere in the path: a 100-question game from a
  // picked idea asks for 100 questions.
  const body = buildFullGameRequest({
    source: "Photosynthesis notes",
    gameLength: 100,
    playerCount: 2,
    chosenConcept: goodConcept(),
  });
  assert.equal(body.step, "full");
  assert.equal(body.questionCount, 100);
  assert.equal((body.chosenConcept as ArenaConcept).name, "Volcano Sprint");
}

// --- Player-count prompt values. ---

{
  assert.deepEqual([...PLAYER_COUNT_OPTIONS], [1, 2, 3, 4]);
  assert.equal(modeForPlayerCount(1), "1 Player");
  assert.equal(modeForPlayerCount(2), "2 Player Local");
  assert.equal(modeForPlayerCount(3), "Multiplayer");
  assert.equal(modeForPlayerCount(4), "Multiplayer");
  assert.equal(playerCountLabel(1), "Just me");
  assert.equal(playerCountLabel(2), "2 players");
  assert.equal(playerCountLabel(4), "4 players");
  // Only 3 players needs the override (Multiplayer defaults to 4).
  assert.equal(playerCountOverrideFor(1), null);
  assert.equal(playerCountOverrideFor(2), null);
  assert.equal(playerCountOverrideFor(3), 3);
  assert.equal(playerCountOverrideFor(4), null);
}

// --- Realm board: power-up tiles and token positions. ---

{
  // Every 5th question's tile is a power-up tile; the kind cycles.
  assert.equal(isPowerUpTile(3), false);
  assert.equal(isPowerUpTile(4), true);
  assert.equal(powerUpTileKind(4), "fifty");
  assert.equal(powerUpTileKind(9), "shield");
  assert.equal(powerUpTileKind(14), "freeze");
  assert.equal(powerUpTileKind(19), "fifty");
  assert.equal(powerUpTileKind(24), "shield");
  assert.equal(powerUpTileKind(0), null);
  assert.equal(powerUpTileKind(5), null);
}

{
  // Token position = correct-answer count, clamped to the board.
  assert.equal(realmTileForCorrectCount(0, 20), 0);
  assert.equal(realmTileForCorrectCount(3, 20), 3);
  assert.equal(realmTileForCorrectCount(20, 20), 20);
  assert.equal(realmTileForCorrectCount(25, 20), 20);
  assert.equal(realmTileForCorrectCount(-1, 20), 0);
}

// --- Old modes are still listed alongside the new realm. ---

{
  for (const mode of LEGACY_ARENA_PLAY_MODES) {
    assert.ok(
      (ARENA_PLAY_MODES as readonly string[]).includes(mode),
      `${mode} must still be listed`
    );
  }
  assert.ok((ARENA_PLAY_MODES as readonly string[]).includes("realm"));
  assert.deepEqual([...LEGACY_ARENA_PLAY_MODES], [
    "trivia",
    "blitz",
    "flashcards",
    "matching",
    "spot-the-lie",
  ]);
}

console.log("arenaConcepts: all tests passed");
