/**
 * Wave 43.2 layout fix:
 * 1. Realm game full-viewport overlay (portal to body — the
 *    animate-fade-up section ancestor retains a transform, which
 *    traps in-tree fixed descendants under the header/footer).
 * 2. Solo shop label/description/effect consistency for every
 *    realm and for AI-flavoured spec upgrades.
 * Run: tsx lib/w432-layout.test.ts
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { realmFlavorText, soloShopItems } from "./arenaIntegration";
import { REALM_BY_ID, type RealmId } from "./arenaRealms";
import type { BattleArenaGameSpec } from "./arenaGameSpec";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
}
const root = join(__dirname, "..");
const read = (rel: string) => readFileSync(join(root, rel), "utf8");

// ---- 1. Overlay root cause + portal fix (source pins) ----
check("root cause: fade-up retains transform (containing block)", () => {
  const tailwind = read("tailwind.config.js");
  assert.ok(tailwind.includes('"fade-up": "fade-up 0.45s'));
  assert.ok(tailwind.includes("both"), "fill both retains transform");
  const page = read("app/page.tsx");
  assert.ok(
    page.includes('section === "arena"') &&
      page.includes("animate-fade-up"),
    "arena section is inside the transformed ancestor"
  );
});

check("ArenaOverlay portals to body, locks scroll, sits above chrome", () => {
  const overlay = read("components/ArenaOverlay.tsx");
  assert.ok(overlay.includes("createPortal"));
  assert.ok(overlay.includes("document.body"));
  assert.ok(overlay.includes("z-[90]"), "above header z-50/toast z-[75]");
  assert.ok(overlay.includes("fixed inset-0"));
  assert.ok(overlay.includes("overflow-y-auto"), "internal scroll");
  assert.ok(overlay.includes('document.body.style.overflow = "hidden"'));
  assert.ok(
    overlay.includes("document.body.style.overflow = prevOverflow"),
    "scroll restored on leave"
  );
  assert.ok(overlay.includes("100dvh") && overlay.includes("100vw"));
});

check("solo + live in-game + 3D stage + 2D fallback all use overlay", () => {
  const live = read("components/ArenaLiveRoom.tsx");
  assert.ok(live.includes("import ArenaOverlay"));
  assert.ok(
    (live.match(/<ArenaOverlay/g) ?? []).length >= 2,
    "solo realm and live in-game room"
  );
  assert.ok(
    !live.includes("fixed inset-0 z-[70]"),
    "no trapped in-tree fixed stage remains"
  );
  const world = read("components/ArenaWorld3D.tsx");
  assert.ok(world.includes("<ArenaOverlay"));
  assert.ok(!world.includes('"fixed inset-0 z-50'));
  const battle = read("components/BattleArena.tsx");
  assert.ok(battle.includes("<ArenaOverlay"));
  assert.ok(battle.includes("Leave game"), "exit reachable in 2D overlay");
  assert.ok(battle.includes("realmPaused"), "pause reachable in 2D overlay");
});

check("lobby stays in page (overlay only once in game)", () => {
  const live = read("components/ArenaLiveRoom.tsx");
  assert.ok(live.includes('const inGame = snapshot.phase !== "lobby"'));
  assert.ok(live.includes("return inGame ? ("));
});

// ---- 2. Shop label/description/effect consistency ----
const EFFECT_TEXT: Record<string, RegExp> = {
  hint: /removes two wrong answers/i,
  "extra-time": /adds 15 seconds/i,
  "streak-shield": /streak survives/i,
  "second-chance": /doesn't lock/i,
  "bonus-points": /\+50% points/i,
};

for (const realm of Object.keys(REALM_BY_ID) as RealmId[]) {
  check(`shop items consistent: ${realm}`, () => {
    const items = soloShopItems(null, realm);
    assert.strictEqual(items.length, 4);
    const effects = new Set(items.map((i) => i.effect));
    assert.strictEqual(effects.size, 4, "no duplicate effects");
    for (const item of items) {
      assert.strictEqual(
        item.description,
        item.effectLabel,
        `${item.name}: description must state the real effect`
      );
      assert.ok(
        EFFECT_TEXT[item.effect].test(item.description),
        `${item.name}: "${item.description}" must describe ${item.effect}`
      );
      assert.ok(item.cost >= 10);
    }
  });
}

check("Gem Magnet does what it says (+50% points, not hint)", () => {
  const items = soloShopItems(null, "crystal-vault");
  const magnet = items.find((i) => i.name === "Gem Magnet");
  assert.ok(magnet, "Gem Magnet still offered");
  assert.strictEqual(magnet.effect, "bonus-points");
  assert.ok(/\+50% points/.test(magnet.description));
});

check("AI-flavoured spec upgrades cannot mislabel effects", () => {
  const flavor = realmFlavorText("crystal-vault", "Test");
  const spec = {
    customFlavorText: {
      ...flavor,
      shopUpgrades: [
        {
          name: "Gem Magnet",
          description: "+50% gems this question",
          cost: 100,
          effect: "currency_generator",
          magnitude: 2,
        },
        {
          name: "Mystery Box of Wonders",
          description: "Something amazing happens",
          cost: 100,
          effect: "shield",
          magnitude: 1,
        },
        {
          name: "Hourglass of Ages",
          description: "Bend time itself",
          cost: 100,
          effect: "extra_time",
          magnitude: 5,
        },
        {
          name: "Crack Amplifier",
          description: "Bigger vault cracks",
          cost: 100,
          effect: "score_multiplier",
          magnitude: 2,
        },
      ],
    },
  } as unknown as BattleArenaGameSpec;
  const items = soloShopItems(spec, "crystal-vault");
  for (const item of items) {
    assert.strictEqual(item.description, item.effectLabel);
    assert.ok(EFFECT_TEXT[item.effect].test(item.description), item.name);
    assert.ok(
      !/something amazing|bend time/i.test(item.description),
      "vague AI copy never shown as the effect"
    );
  }
  const magnet = items.find((i) => i.name === "Gem Magnet");
  assert.strictEqual(magnet?.effect, "bonus-points");
  // Name that doesn't match its effect is renamed plainly.
  assert.ok(!items.some((i) => i.name === "Mystery Box of Wonders"));
  assert.ok(items.some((i) => i.name === "Streak Shield"));
});

check("bonus-points effect is really applied in solo pick()", () => {
  const live = read("components/ArenaLiveRoom.tsx");
  assert.ok(live.includes('item.effect === "bonus-points"'));
  assert.ok(live.includes("Math.round(gained * 0.5)"));
});

console.log(`\n${passed} checks passed`);
