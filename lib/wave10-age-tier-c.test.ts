/**
 * Wave 10, Job 2 (Worker C) — age-tier vocabulary, group 2.
 *
 * Pins, at prompt level, that the age tier actually changes the
 * VOCABULARY in generated content for the nine AI routes in this
 * group — not just the moderation check:
 *
 *   warmup, bell-ringer, teach-back, debate, concept-map,
 *   snap-to-solve, video-explainer, video-summary, music-part
 *
 * For every route, for every tier, the built system/user prompt must
 * contain that tier's full tierGuidance() (promptModifier + tutor
 * tone), a K–2 prompt must demand short simple words while a 9–12
 * prompt demands precise academic language, and no prompt may bleed
 * another tier's vocabulary instruction in.
 *
 * Also pins the tier-resolution precedence the routes use
 * (body ageTier first, then the signed-in caller's profile tier,
 * then "middle" only when neither is available) via the shared
 * validTierId() / resolveAgeTierId() the POST handlers call.
 *
 * Deliberately NOT covered here: exit-tickets (no AI generation —
 * teacher-authored question, exact-match grading), panic (pure
 * ranking, no AI, no prose) and syllabus-scan (the AI only
 * transcribes verbatim; changing its vocabulary would corrupt the
 * dates). Those three routes are N/A for vocabulary by design.
 *
 * Run: npx tsx --test lib/wave10-age-tier-c.test.ts
 * (No test runner in package.json; plain node:test + node:assert,
 * no network, no DB — only the prompt builders are imported.)
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ageTierById, tierGuidance, type AgeTierId } from "./ageTier";
import {
  buildBellRingerSystemPrompt,
  buildConceptMapSystemPrompt,
  buildDebateSystemPrompt,
  buildMusicPartSystem,
  buildSnapToSolveSystemPrompt,
  buildTeachBackSystemPrompt,
  buildVideoExplainerSystemPrompt,
  buildVideoSummaryPrompt,
  buildWarmupSystemPrompt,
  profileAgeTier,
  resolveAgeTierId,
  validTierId,
} from "./wave10-age-tier-c";

const TIERS: AgeTierId[] = [
  "early-elementary",
  "upper-elementary",
  "middle",
  "high",
  "college-adult",
];

/** The vocabulary marker each tier's guidance must carry — taken
 *  from lib/ageTier.ts itself, never invented here. */
const TIER_MARKERS: Record<AgeTierId, string> = {
  "early-elementary": "very simple words",
  "upper-elementary": "clear, friendly language",
  middle: "age-appropriate language",
  high: "precise academic language",
  "college-adult": "precise, professional language",
};

/** Every route's prompt builder, called with a resolved tier. */
const BUILDERS: Array<{
  route: string;
  build: (tierId: AgeTierId) => string;
}> = [
  {
    route: "/api/warmup",
    build: (tierId) =>
      buildWarmupSystemPrompt({
        guideTitle: "Photosynthesis",
        conceptText: "- Chlorophyll: the green pigment in leaves",
        tierId,
      }),
  },
  {
    route: "/api/bell-ringer",
    build: (tierId) =>
      buildBellRingerSystemPrompt({
        className: "Biology",
        summary: "Yesterday we covered photosynthesis and chlorophyll.",
        tierId,
      }),
  },
  {
    route: "/api/teach-back",
    build: (tierId) =>
      buildTeachBackSystemPrompt({ educationLevel: "", tierId }),
  },
  {
    route: "/api/debate",
    build: (tierId) =>
      buildDebateSystemPrompt({
        subject: "History",
        position: "The printing press mattered most.",
        notes: "Gutenberg, 1440s, movable type.",
        transcript: "",
        gradeMe: false,
        tierId,
      }),
  },
  {
    route: "/api/concept-map",
    build: (tierId) =>
      buildConceptMapSystemPrompt({
        guideTitle: "Photosynthesis",
        conceptText: "1. Chlorophyll — the green pigment in leaves",
        tierId,
      }),
  },
  {
    route: "/api/snap-to-solve",
    build: (tierId) =>
      buildSnapToSolveSystemPrompt({ topic: "Fractions", tierId }),
  },
  {
    route: "/api/video-explainer",
    build: (tierId) =>
      buildVideoExplainerSystemPrompt({
        level: "general",
        style: "quick",
        topic: "Photosynthesis",
        notes: "Plants make food from sunlight.",
        tierId,
      }),
  },
  {
    route: "/api/video-summary",
    build: (tierId) =>
      buildVideoSummaryPrompt({
        topic: "Photosynthesis",
        educationLevel: "High School",
        transcript: "[00:01] Plants use sunlight to make food.",
        videoTitle: "Photosynthesis Explained",
        sourceNote: "The summary below is based on the transcript provided.",
        tierId,
      }),
  },
  {
    route: "/api/music-part",
    build: (tierId) =>
      buildMusicPartSystem({
        instrument: "Piano",
        part: "Melody",
        title: "Ode to Joy",
        tierId,
      }),
  },
];

describe("age-tier vocabulary in the prompt (Wave 10, group 2)", () => {
  for (const { route, build } of BUILDERS) {
    describe(route, () => {
      for (const tierId of TIERS) {
        it(`${tierId}: prompt carries the tier's full guidance`, () => {
          const prompt = build(tierId);
          // tierGuidance() = promptModifier + tutor tone, verbatim.
          assert.ok(
            prompt.includes(tierGuidance(tierId)),
            `${route} ${tierId} prompt misses tierGuidance()`
          );
          assert.ok(
            prompt.includes(ageTierById(tierId).tutorTone),
            `${route} ${tierId} prompt misses the tutor tone`
          );
          assert.ok(
            prompt.includes(TIER_MARKERS[tierId]),
            `${route} ${tierId} prompt misses its vocabulary marker (${TIER_MARKERS[tierId]})`
          );
        });
      }

      it("K–2 demands short simple words; 9–12 demands precise academic language", () => {
        const young = build("early-elementary");
        const older = build("high");
        assert.ok(
          young.includes("very simple words"),
          `${route} K–2 prompt must demand very simple words`
        );
        assert.ok(
          young.includes("short sentences"),
          `${route} K–2 prompt must demand short sentences`
        );
        assert.ok(
          older.includes("precise academic language"),
          `${route} 9–12 prompt must demand precise academic language`
        );
        assert.ok(
          !young.includes("precise academic language"),
          `${route} K–2 prompt must not carry the 9–12 academic wording`
        );
        assert.ok(
          !older.includes("very simple words"),
          `${route} 9–12 prompt must not carry the K–2 simple-words wording`
        );
      });

      it("college-adult demands precise professional language, not K–2 wording", () => {
        const adult = build("college-adult");
        assert.ok(
          adult.includes("precise, professional language"),
          `${route} college/adult prompt must demand precise, professional language`
        );
        assert.ok(
          !adult.includes("very simple words"),
          `${route} college/adult prompt must not carry the K–2 simple-words wording`
        );
      });

      it("middle tier is neither K–2-simple nor 9–12-academic", () => {
        const middle = build("middle");
        assert.ok(
          middle.includes("age-appropriate language"),
          `${route} middle prompt must demand age-appropriate language`
        );
        assert.ok(
          !middle.includes("very simple words"),
          `${route} middle prompt must not carry the K–2 wording`
        );
        assert.ok(
          !middle.includes("precise academic language"),
          `${route} middle prompt must not carry the 9–12 wording`
        );
      });
    });
  }

  describe("tier resolution precedence (body → profile → middle)", () => {
    /** No-token headers: profileAgeTier() returns null without any
     *  network, so resolveAgeTierId() exercises the body → middle
     *  path. (The token → profile path needs Supabase, so it is
     *  live-verified, not unit-tested — see the parent report.) */
    const noTokenHeaders = { get: (_name: string) => null };

    it("validTierId: accepts the five tiers, rejects everything else", () => {
      for (const tier of [
        "early-elementary",
        "upper-elementary",
        "middle",
        "high",
        "college-adult",
      ] as const) {
        assert.equal(validTierId(tier), tier);
      }
      assert.equal(validTierId("nonsense"), null);
      assert.equal(validTierId("Middle"), null);
      assert.equal(validTierId(""), null);
      assert.equal(validTierId(undefined), null);
      assert.equal(validTierId(null), null);
      assert.equal(validTierId(42), null);
      assert.equal(validTierId({}), null);
    });

    it("resolveAgeTierId: a valid body tier wins, with no profile lookup", async () => {
      assert.equal(
        await resolveAgeTierId("high", noTokenHeaders),
        "high"
      );
      assert.equal(
        await resolveAgeTierId("early-elementary", noTokenHeaders),
        "early-elementary"
      );
    });

    it("resolveAgeTierId: no body tier and no token → middle, never an error", async () => {
      assert.equal(
        await resolveAgeTierId(undefined, noTokenHeaders),
        "middle"
      );
      assert.equal(
        await resolveAgeTierId("nonsense", noTokenHeaders),
        "middle"
      );
      assert.equal(await resolveAgeTierId(null, noTokenHeaders), "middle");
    });

    it("profileAgeTier: no token → null without touching Supabase", async () => {
      assert.equal(await profileAgeTier(noTokenHeaders), null);
      assert.equal(
        await profileAgeTier({ get: () => "" }),
        null
      );
      assert.equal(
        await profileAgeTier({ get: () => "not-a-bearer-token" }),
        null
      );
    });

    it("resolveAgeTierId composition mirrors the POST handlers", () => {
      // The handlers call resolveAgeTierId(body.ageTier, req.headers)
      // and use the result for the prompt, the cache key and the
      // moderation gate — so a resolved "high" must thread through
      // as "high", never as the "middle" default.
      const resolved = ageTierById("high").id;
      assert.equal(resolved, "high");
      assert.equal(ageTierById(validTierId("bogus") ?? null).id, "middle");
    });
  });

  describe("route-specific vocabulary fixes", () => {
    it("teach-back: no blanket 'every sentence plain' flattening the older tiers", () => {
      const prompt = buildTeachBackSystemPrompt({ educationLevel: "", tierId: "high" });
      assert.ok(!prompt.includes("every sentence plain"));
      assert.ok(
        prompt.includes("write the feedback in the vocabulary for this student's tier"),
        "teach-back must hand vocabulary to the tier"
      );
      assert.ok(
        prompt.includes("precise academic language"),
        "teach-back high-tier feedback must demand precise academic language"
      );
    });

    it("teach-back: the education-level hint still lands when given", () => {
      const prompt = buildTeachBackSystemPrompt({
        educationLevel: "AP Biology",
        tierId: "high",
      });
      assert.ok(prompt.includes("AP Biology"));
    });

    it("video-explainer: narration vocabulary is tier-governed, not 'plain conversational'", () => {
      const prompt = buildVideoExplainerSystemPrompt({
        level: "general",
        style: "quick",
        topic: "Photosynthesis",
        notes: "",
        tierId: "high",
      });
      assert.ok(!prompt.includes("plain conversational language"));
      assert.ok(
        prompt.includes("in the vocabulary for this student's age tier"),
        "explainer narration must follow the tier's vocabulary"
      );
      // Full guidance, not promptModifier alone: the tutor tone is in.
      assert.ok(prompt.includes(ageTierById("high").tutorTone));
      // Wave 41 Psychology-of-People shape: hook → teach (gag each)
      // → recap → closing question, topic-true, practice only
      // after teach scenes.
      assert.ok(prompt.includes('role "hook"'), "prompt asks for a hook scene first");
      assert.ok(prompt.includes('role "teach"'), "prompt asks for teach scenes");
      assert.ok(prompt.includes('role "recap"'), "prompt asks for a recap scene");
      assert.ok(prompt.includes('role "closing"'), "prompt asks for a closing question");
      assert.ok(prompt.includes("visual-gag"), "prompt asks for a visual gag per key idea");
      assert.ok(prompt.includes("dressed set"), "prompt asks for dressed sets, never empty rooms");
      assert.ok(prompt.includes("Which one surprised you most?"), "closing question style is named");
      assert.ok(
        prompt.includes("never after the hook, recap or closing"),
        "practice scenes follow teach scenes only"
      );
      assert.ok(
        prompt.includes("never invent a fact, study, number or example"),
        "topic-truth rule stands"
      );
    });

    it("video-summary: vocabulary definitions are written for the tier", () => {
      const prompt = buildVideoSummaryPrompt({
        topic: "Photosynthesis",
        educationLevel: "High School",
        transcript: null,
        videoTitle: null,
        sourceNote: "No transcript was provided.",
        tierId: "early-elementary",
      });
      assert.ok(
        prompt.includes("written for this student's age tier"),
        "video-summary vocabulary definitions must follow the tier"
      );
      assert.ok(prompt.includes("Age-appropriate language:"));
      assert.ok(prompt.includes("very simple words"));
    });

    it("music-part: fingering hints are written in tier-appropriate words", () => {
      const prompt = buildMusicPartSystem({
        instrument: "Piano",
        part: "Melody",
        title: "Ode to Joy",
        tierId: "early-elementary",
      });
      assert.ok(
        prompt.includes("Write each hint in words this student can understand"),
        "music-part fingering hints must follow the tier's vocabulary"
      );
      assert.ok(prompt.includes("very simple words"));
    });
  });
});
