/**
 * Tests for the Battle Arena 3D world themes (Wave 17, Job 4):
 *  - lib/arenaWorldThemes.ts — concept → themed world mapping
 *    (each idea type gets its themed world; unknown ideas get the
 *    default adventure world, never a blank scene), the themes are
 *    distinct worlds, and the WebGL fallback path (unavailable →
 *    2D fallback, labelled; loading state while the probe runs).
 * Run: npx tsx lib/arenaWorldThemes.test.ts
 * (Plain node:assert, no network, no DB.)
 */
import assert from "node:assert";
import {
  ARENA_WORLD_THEME_IDS,
  ARENA_WORLD_THEMES,
  arenaWorldThemeIdFor,
  classifyArenaConcept,
  DEFAULT_ARENA_WORLD_THEME_ID,
  detectWebGLSupport,
  resolveArenaWorldMode,
} from "./arenaWorldThemes";
import type { ArenaConcept } from "./arenaConcepts";

const concept = (over: Partial<ArenaConcept> = {}): ArenaConcept => ({
  name: "Untitled Game",
  pitch: "A fun game about the topic.",
  mechanic: "race",
  howItPlays: "Answer questions to move forward. First to the finish wins.",
  realmLook: "A game board.",
  pointsAndPowerUps: "Correct answers earn points; power-ups help you win.",
  ...over,
});

// --- Every example idea type from the Wave 17 spec gets its world. ---

assert.strictEqual(
  arenaWorldThemeIdFor(
    concept({
      name: "Gold Quest",
      mechanic: "collection",
      pitch: "Collect gold coins by answering questions.",
      realmLook: "A treasure canyon full of gold.",
    })
  ),
  "gold",
  "Gold Quest → gold world"
);

assert.strictEqual(
  arenaWorldThemeIdFor(
    concept({
      name: "The Great Heist",
      mechanic: "capture",
      pitch: "Steal the treasure and escape with the gold.",
      realmLook: "A vault full of gold bars.",
    })
  ),
  "gold",
  "a heist → gold world"
);

assert.strictEqual(
  arenaWorldThemeIdFor(
    concept({
      name: "Tower Defense",
      mechanic: "tower defence",
      pitch: "Build towers to stop the enemy waves.",
      realmLook: "A fortified ridge with stone towers.",
    })
  ),
  "tower",
  "Tower Defense → tower world"
);

assert.strictEqual(
  arenaWorldThemeIdFor(
    concept({
      name: "Boss Raid",
      mechanic: "duel",
      pitch: "Team up to defeat the boss at the end of the trail.",
      realmLook: "A dark arena with a giant boss crystal.",
    })
  ),
  "tower",
  "Boss Raid → tower world"
);

assert.strictEqual(
  arenaWorldThemeIdFor(
    concept({
      name: "Factory Tycoon",
      mechanic: "collection",
      pitch: "Build a factory empire from raw resources.",
      realmLook: "A workshop floor with machines and crates.",
    })
  ),
  "factory",
  "Factory Tycoon → factory world"
);

assert.strictEqual(
  arenaWorldThemeIdFor(
    concept({
      name: "Resource Builder",
      mechanic: "collection",
      pitch: "Gather resources and build your base.",
      realmLook: "A building yard.",
    })
  ),
  "factory",
  "Resource Builder → factory world"
);

assert.strictEqual(
  arenaWorldThemeIdFor(
    concept({
      name: "Space Race",
      mechanic: "race",
      pitch: "Race your rocket to orbit.",
      realmLook: "A starlit launch runway.",
    })
  ),
  "space",
  "Space Race → space world (space wins over race)"
);

assert.strictEqual(
  arenaWorldThemeIdFor(
    concept({
      name: "Lava Climb",
      mechanic: "race",
      pitch: "Climb the volcano before the lava catches you.",
      realmLook: "A volcano slope with glowing lava pools.",
    })
  ),
  "lava",
  "Lava Climb → lava world (lava wins over race)"
);

assert.strictEqual(
  arenaWorldThemeIdFor(
    concept({
      name: "Bastille Breakout",
      mechanic: "escape",
      pitch: "Escape the prison before the guards catch you.",
      realmLook: "A stone prison yard at dusk.",
    })
  ),
  "prison",
  "Bastille Breakout → prison world"
);

// --- Keyword hits in any field count (mechanic / pitch / look). ---

assert.strictEqual(
  arenaWorldThemeIdFor(
    concept({
      name: "Quiz Sprint",
      mechanic: "race",
      pitch: "Answer fast to win.",
      realmLook: "A rocket launch pad under the stars.",
    })
  ),
  "space",
  "a space realmLook classifies the concept even when the name does not"
);

assert.strictEqual(
  arenaWorldThemeIdFor(
    concept({
      name: "Quiz Sprint",
      mechanic: "race",
      pitch: "Outrun the volcano eruption.",
      realmLook: "A game board.",
    })
  ),
  "lava",
  "a lava pitch classifies the concept even when the name does not"
);

// --- Unknown ideas and no concept get the default theme, never blank. ---

assert.strictEqual(
  arenaWorldThemeIdFor(
    concept({
      name: "Mystery Mix-Up",
      mechanic: "puzzle",
      pitch: "A puzzling mix of surprises.",
      realmLook: "A colourful board.",
    })
  ),
  DEFAULT_ARENA_WORLD_THEME_ID,
  "an unknown idea gets the default theme"
);

assert.strictEqual(
  arenaWorldThemeIdFor(null),
  DEFAULT_ARENA_WORLD_THEME_ID,
  "no concept (plain game opened in the Realm) gets the default theme"
);

assert.strictEqual(
  arenaWorldThemeIdFor(undefined),
  DEFAULT_ARENA_WORLD_THEME_ID,
  "an undefined concept gets the default theme"
);

const defaultTheme = classifyArenaConcept(null);
assert.ok(defaultTheme.label.length > 0, "the default theme has a label");
assert.ok(
  defaultTheme.description.length > 0,
  "the default theme has a description"
);
assert.ok(defaultTheme.props.length > 0, "the default theme has props");

// --- Every theme is a distinct world (palette + props differ). ---

const seenSkies = new Set<string>();
const seenGrounds = new Set<string>();
for (const id of ARENA_WORLD_THEME_IDS) {
  const theme = ARENA_WORLD_THEMES[id];
  assert.strictEqual(theme.id, id, `theme ${id} carries its own id`);
  assert.ok(theme.label.length > 0, `theme ${id} has a label`);
  assert.ok(theme.description.length > 0, `theme ${id} has a description`);
  for (const colour of [
    theme.sky,
    theme.fog,
    theme.ground,
    theme.path,
    theme.accent,
  ]) {
    assert.match(colour, /^#[0-9a-f]{6}$/i, `theme ${id} colour ${colour} is hex`);
  }
  assert.ok(theme.props.length > 0, `theme ${id} has props`);
  seenSkies.add(theme.sky);
  seenGrounds.add(theme.ground);
}
assert.strictEqual(
  seenSkies.size,
  ARENA_WORLD_THEME_IDS.length,
  "every theme has a distinct sky colour"
);
assert.strictEqual(
  seenGrounds.size,
  ARENA_WORLD_THEME_IDS.length,
  "every theme has a distinct ground colour"
);
assert.ok(
  ARENA_WORLD_THEME_IDS.length >= 7,
  "at least the seven built themes exist (gold, tower, factory, space, lava, prison, adventure)"
);

// --- Fallback path: WebGL unavailable → 2D fallback, labelled. ---

assert.strictEqual(
  resolveArenaWorldMode(null),
  "loading",
  "no probe result yet → loading"
);
assert.strictEqual(
  resolveArenaWorldMode(undefined),
  "loading",
  "an undefined probe result → loading"
);
assert.strictEqual(
  resolveArenaWorldMode(true),
  "3d",
  "WebGL available → 3D world"
);
assert.strictEqual(
  resolveArenaWorldMode(false),
  "2d-fallback",
  "WebGL unavailable → 2D fallback"
);

// In node there is no document, so the real probe is honestly false.
assert.strictEqual(
  detectWebGLSupport(),
  false,
  "detectWebGLSupport is false with no browser document (node)"
);

console.log("arenaWorldThemes.test.ts: all assertions passed");
