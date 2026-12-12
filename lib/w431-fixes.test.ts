/**
 * Wave 43.1 preview-tranche-1 defect fixes:
 * 1. Browse Back navigation (params -> Browse section restoration)
 * 2. Teacher-verified toggle / Most Popular (meta payload + grants)
 * 3. Module 1 preview meta copy (sanitize + ready gate + topic-only)
 * Run: tsx lib/w431-fixes.test.ts
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  browseCriteriaUrl,
  hasBrowseUrlParams,
  parseBrowseCriteriaUrl,
} from "./browseCriteriaUrl";
import { DEFAULT_BROWSE_CRITERIA } from "./browseSearch";
import {
  creatorMetaFromMemberships,
  favoriteCountsFromRows,
  normalizeBrowseMetaPayload,
} from "./browseMeta";
import {
  containsMetaCopy,
  isMetaConceptTitle,
  isTopicOnlyInput,
  moduleOnePreviewReady,
  qualityIssues,
  sanitizeGuide,
} from "./guideQuality";
import {
  buildRealmSpec,
  creationRoute,
  soloShopCurrencyName,
  soloShopItems,
} from "./arenaIntegration";
import { arenaDisplayName, arenaPreloadSteps } from "./arenaPreload";
import { royaleDisplayCode } from "./arenaRoyale";
import { REALM_BY_ID } from "./arenaRealms";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
}
const root = join(__dirname, "..");
const read = (rel: string) => readFileSync(join(root, rel), "utf8");

// ---- 1. Browse Back / direct-link section restoration ----
check("browse params in URL mean Browse section", () => {
  assert.strictEqual(
    hasBrowseUrlParams("?q=Cellular&subject=science&minQuestions=20"),
    true
  );
  assert.strictEqual(hasBrowseUrlParams("?section=browse"), true);
  assert.strictEqual(hasBrowseUrlParams("?vault=school"), true);
  assert.strictEqual(hasBrowseUrlParams("?verifiedOnly=1"), true);
});
check("plain / and junk params stay Study Hub", () => {
  assert.strictEqual(hasBrowseUrlParams(""), false);
  assert.strictEqual(hasBrowseUrlParams("?section=generate"), false);
  assert.strictEqual(hasBrowseUrlParams("?subject=nope&minQuestions=17"), false);
  assert.strictEqual(hasBrowseUrlParams("?join=ABC123"), false);
});
check("active criteria URL carries section=browse marker, clear removes it", () => {
  const criteria = {
    ...DEFAULT_BROWSE_CRITERIA,
    query: "Cellular",
    subject: "science" as const,
    minQuestions: 20 as const,
  };
  const url = browseCriteriaUrl(criteria, false, "/");
  assert.ok(url.includes("section=browse"), url);
  assert.ok(url.includes("q=Cellular"), url);
  const parsed = parseBrowseCriteriaUrl(url.slice(url.indexOf("?")));
  assert.strictEqual(parsed.criteria.query, "Cellular");
  assert.strictEqual(parsed.criteria.minQuestions, 20);
  assert.strictEqual(
    browseCriteriaUrl(DEFAULT_BROWSE_CRITERIA, false, "/", url.slice(1)),
    "/"
  );
});
check("home mount + popstate restore Browse from params (source pin)", () => {
  const page = read("app/page.tsx");
  assert.ok(page.includes("hasBrowseUrlParams(window.location.search)"));
  const browse = read("components/Browse.tsx");
  // URL sync must not null the {section} history tag.
  assert.ok(browse.includes("replaceState(window.history.state"));
  assert.ok(!browse.includes("replaceState(null, \"\", next)"));
});

// ---- 2. Verified toggle / popularity data ----
check("verified filtering from real role fixtures", () => {
  const authors = new Set(["teacher-1", "student-1", "pending-1", "none-1"]);
  const creators = creatorMetaFromMemberships(
    [
      { user_id: "teacher-1", role: "teacher", status: "approved" },
      { user_id: "student-1", role: "student", status: "approved" },
      { user_id: "pending-1", role: "teacher", status: "pending" },
    ],
    authors
  );
  assert.deepStrictEqual(creators["teacher-1"], {
    schoolVerified: true,
    teacher: true,
  });
  assert.deepStrictEqual(creators["student-1"], {
    schoolVerified: true,
    teacher: false,
  });
  assert.deepStrictEqual(creators["pending-1"], {
    schoolVerified: false,
    teacher: false,
  });
  assert.deepStrictEqual(creators["none-1"], {
    schoolVerified: false,
    teacher: false,
  });
});
check("popularity counts only public guides", () => {
  const counts = favoriteCountsFromRows(
    [{ guide_id: "a" }, { guide_id: "a" }, { guide_id: "b" }, { guide_id: "private" }],
    new Set(["a", "b"])
  );
  assert.deepStrictEqual(counts, { a: 2, b: 1 });
});
check("RPC payload normalization rejects malformed, keeps real", () => {
  const ok = normalizeBrowseMetaPayload(
    {
      favoriteCounts: { a: 3, unrequested: 9 },
      creators: { t1: { schoolVerified: true, teacher: true } },
    },
    new Set(["a"])
  );
  assert.deepStrictEqual(ok, {
    favoriteCounts: { a: 3 },
    creators: { t1: { schoolVerified: true, teacher: true } },
  });
  assert.strictEqual(
    normalizeBrowseMetaPayload({ favoriteCounts: { a: -1 }, creators: {} }, new Set(["a"])),
    null
  );
  assert.strictEqual(normalizeBrowseMetaPayload(null, new Set(["a"])), null);
  // Teacher without verification is never reported.
  const odd = normalizeBrowseMetaPayload(
    { favoriteCounts: {}, creators: { x: { schoolVerified: false, teacher: true } } },
    new Set()
  );
  assert.strictEqual(odd?.creators.x.teacher, false);
});
check("migration 0074 grants + RPC; route tries RPC first (source pin)", () => {
  const sql = read("supabase/migrations/0074_browse_meta.sql");
  for (const t of ["study_guides", "favorites", "school_memberships"]) {
    assert.ok(sql.includes(`grant select on public.${t} to service_role`), t);
  }
  assert.ok(sql.includes("create or replace function public.browse_meta"));
  assert.ok(sql.includes("security definer"));
  assert.ok(sql.includes("is_public = true"));
  const route = read("app/api/browse/meta/route.ts");
  assert.ok(route.indexOf('rpc("browse_meta"') < route.indexOf("getSupabaseServiceRole()"));
  const browse = read("components/Browse.tsx");
  assert.ok(browse.includes("Retry"), "unavailable state offers retry");
});

// ---- 3. Module 1 meta copy ----
const META_GUIDE = {
  guideTitle: "Cellular Respiration Study Guide",
  summary: "The supplied material gives the topic name only.",
  studyGuide: "Topic scope. Required input: the actual material is needed before a guide can be built.",
  modules: [
    {
      title: "Topic scope",
      intro: "The supplied material gives the topic name only.",
      concepts: [
        {
          title: "Topic scope",
          formulaOrDefinition:
            "The supplied material gives the topic name only.",
          explanation: "More material is needed before this can be taught.",
        },
        {
          title: "Required input",
          formulaOrDefinition:
            "The actual material is needed before generating content.",
          explanation: "Required input has not been provided.",
        },
      ],
      practice: [],
    },
  ],
};

check("meta phrases detected", () => {
  assert.ok(containsMetaCopy("The supplied material gives the topic name only."));
  assert.ok(containsMetaCopy("Required input: notes"));
  assert.ok(containsMetaCopy("The actual material is needed before we start."));
  assert.ok(isMetaConceptTitle("Topic scope"));
  assert.ok(isMetaConceptTitle("Required input"));
  assert.ok(!isMetaConceptTitle("Required nutrients"));
  assert.ok(!containsMetaCopy("Mitochondria produce ATP from glucose."));
});
check("sanitize strips meta concepts; preview not ready", () => {
  const clean = sanitizeGuide(JSON.parse(JSON.stringify(META_GUIDE)) as never) as typeof META_GUIDE;
  assert.strictEqual(clean.modules[0].concepts.length, 0);
  assert.ok(!JSON.stringify(clean).toLowerCase().includes("required input"));
  assert.strictEqual(moduleOnePreviewReady(clean), false);
  assert.strictEqual(moduleOnePreviewReady(META_GUIDE), false);
});
check("real Module 1 content is preview-ready", () => {
  const guide = {
    modules: [
      {
        title: "How cells release energy",
        concepts: [
          {
            title: "Glycolysis",
            formulaOrDefinition:
              "Glycolysis splits one glucose molecule into two pyruvate molecules in the cytoplasm, netting 2 ATP.",
            explanation:
              "It is the first stage of cellular respiration and does not need oxygen.",
          },
        ],
      },
    ],
  };
  assert.strictEqual(moduleOnePreviewReady(guide), true);
  assert.strictEqual(moduleOnePreviewReady(null), false);
  assert.strictEqual(moduleOnePreviewReady({ modules: [] }), false);
});
check("qualityIssues flags meta copy for repair", () => {
  const issues = qualityIssues(META_GUIDE as never, { includeQuiz: false });
  assert.ok(issues.some((i) => i.includes("meta copy")), issues.join("; "));
});
check("topic-only detection", () => {
  assert.strictEqual(isTopicOnlyInput("Cellular respiration", false), true);
  assert.strictEqual(isTopicOnlyInput("Cellular respiration", true), false);
  assert.strictEqual(
    isTopicOnlyInput("word ".repeat(80), false),
    false
  );
  assert.strictEqual(isTopicOnlyInput("", false), false);
});
check("server partial gate + topic-only prompt (source pin)", () => {
  const route = read("app/api/generate/route.ts");
  assert.ok(route.includes("moduleOnePreviewReady(core)"));
  assert.ok(route.includes("TOPIC-ONLY REQUEST"));
  assert.ok(route.includes("Topic requested:"));
  const page = read("app/page.tsx");
  assert.ok(page.includes("moduleOnePreviewReady(partialGuide)"));
});

// ---- 4. Arena tranche 2 ----
check("realm pick always builds realm directly, never concepts", () => {
  assert.strictEqual(
    creationRoute({ realm: "crystal-vault", brainstorm: false }, "concepts"),
    "realm"
  );
  assert.strictEqual(
    creationRoute({ realm: "crystal-vault", brainstorm: false }, "full"),
    "realm"
  );
  assert.strictEqual(
    creationRoute({ realm: null, brainstorm: true }, "concepts"),
    "concepts"
  );
  const battle = read("components/BattleArena.tsx");
  assert.ok(battle.includes('creationRoute(choice, pending.kind) === "concepts"'));
  assert.ok(!battle.includes('choice.brainstorm || pending.kind === "concepts"'));
});
check("direct realm spec: idea lock, exact count, realm title, blueprint flavour", () => {
  const questions = Array.from({ length: 10 }, (_, i) => ({
    question: `Cellular respiration question ${i + 1}?`,
    options: ["ATP", "DNA", "RNA", "Lipid"],
    correctAnswer: "ATP",
    explanation: "ATP is the energy currency.",
  }));
  const built = buildRealmSpec({
    realm: "crystal-vault",
    title: "Cellular Respiration",
    questions,
    requestedCount: 10,
  });
  assert.ok(built.ok, built.ok ? "" : built.error);
  if (built.ok) {
    assert.strictEqual(built.spec.ideaId, "realm-crystal-vault");
    assert.strictEqual(built.spec.questionsArray.length, 10);
    assert.ok(built.spec.title.startsWith("Crystal Vault Heist:"), built.spec.title);
    assert.strictEqual(built.spec.customFlavorText.shopUpgrades.length, 4);
    assert.ok(built.spec.customFlavorText.currencyName.length > 0);
  }
  const short = buildRealmSpec({
    realm: "crystal-vault",
    title: "Cellular Respiration",
    questions: questions.slice(0, 9),
    requestedCount: 10,
  });
  assert.strictEqual(short.ok, false);
});
check("solo shop items themed with real effects", () => {
  const items = soloShopItems(null, "crystal-vault");
  assert.strictEqual(items.length, 4);
  // Wave 43.2: effects derive from each upgrade's declared spec
  // effect (Gem Magnet = bonus-points), never by index.
  assert.deepStrictEqual(
    items.map((i) => i.effect),
    ["bonus-points", "streak-shield", "hint", "second-chance"]
  );
  assert.ok(items.every((i) => i.description === i.effectLabel));
  assert.ok(items.every((i) => i.cost >= 10 && i.effectLabel.length > 0));
  assert.strictEqual(soloShopCurrencyName(null, "crystal-vault"), "Vault Gems");
});
check("preload loading copy never leaks codenames", () => {
  const steps = arenaPreloadSteps("cyber_vault", "mystery_chest_heist");
  const labels = steps.map((s) => s.label).join(" ");
  assert.ok(!labels.includes("mystery_chest_heist"), labels);
  assert.ok(!labels.includes("cyber_vault"), labels);
  assert.ok(labels.includes("Crystal Vault"), labels);
  assert.strictEqual(arenaDisplayName("magma-climb"), "climb race");
});
check("royale display code always ARENA-XXXXXX", () => {
  assert.strictEqual(royaleDisplayCode("ABC234"), "ARENA-ABC234");
  assert.strictEqual(royaleDisplayCode("arena-abc234"), "ARENA-ABC234");
  assert.strictEqual(royaleDisplayCode(""), "ARENA-??????");
  const royale = read("components/ArenaRoyale.tsx");
  assert.ok(royale.includes("royaleDisplayCode(state.joinCode)"));
});
check("magma realm named per spec", () => {
  assert.strictEqual(REALM_BY_ID["magma-climb"].name, "Magma Climb / Space Race");
});
check("solo realm full-screen + streak + shop; live in-game overlay (source pin)", () => {
  const live = read("components/ArenaLiveRoom.tsx");
  // Wave 43.2: full-screen stage portals to body (ArenaOverlay);
  // the in-tree fixed stage was trapped by the transformed
  // animate-fade-up section ancestor.
  assert.ok(live.includes("<ArenaOverlay"));
  assert.ok(live.includes("Streak {displayStreak}"));
  assert.ok(live.includes("Power-up shop") || live.includes("power-up shop"));
  assert.ok(live.includes("Solo game — no join code needed"));
  assert.ok(live.includes("meSpectating"), "solo royale spectator advance");
  const stage = read("components/ArenaRealmStage.tsx");
  assert.ok(stage.includes("2D realm stage"));
});
check("question count asked once; royale room does not overwrite form (source pin)", () => {
  const live = read("components/ArenaLiveRoom.tsx");
  assert.ok(live.includes("question count is asked ONCE"));
  const battle = read("components/BattleArena.tsx");
  const royaleFn = battle.slice(battle.indexOf("function createRoyaleRoom"));
  assert.ok(!royaleFn.slice(0, 900).includes("setGameLength"));
});

console.log(`\n${passed} passed`);
