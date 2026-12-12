/**
 * Wave 10, Job 2 (Worker E) — age-tier vocabulary, client threading.
 *
 * Pins that the tier actually travels from the client into every
 * remaining AI call, instead of the route silently serving "middle":
 *
 *  1. pickClientAgeTier() precedence (pure): an explicit prop tier
 *     wins; otherwise the signed-in profile tier; an unknown id is
 *     never a tier and never masks a good one; nothing defaults to
 *     "middle" here — the route owns its default.
 *  2. Threading, by reading the caller sources (same convention as
 *     lib/wave10-age-tier-b.test.ts): every call site below sends
 *     `ageTier` in the request body — or, for /api/videos, in the
 *     query string — and every route that resolves the tier from
 *     the signed-in profile is called through authedFetch, so the
 *     Bearer token is there for the server-side fallback.
 *  3. The deliberately-unchanged case: app/guide/[id]/page.tsx
 *     gains NO second enrichment call — GuideView already enriches
 *     on open for the owner (components/GuideView.tsx
 *     runEnrichment), so a second call from the page would double
 *     -post /api/enrich and race its merge. The tier for that call
 *     is a one-line fix in GuideView, not in this job's files (see
 *     the Worker E report).
 *
 * Run: npx tsx --test lib/wave10-age-tier-client.test.ts
 * (Plain node:assert, no network, no DB. Run from the worktree root.)
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  isAgeTierId,
  pickClientAgeTier,
} from "./clientAgeTier";

const ROOT = process.cwd(); // run from the worktree root (see header)
const read = (rel: string): string =>
  readFileSync(join(ROOT, rel), "utf8");

/* ---- 1. pickClientAgeTier() precedence (pure) ---- */

assert.strictEqual(
  pickClientAgeTier("high", "early-elementary"),
  "high",
  "explicit prop tier wins over the profile tier"
);
assert.strictEqual(
  pickClientAgeTier(undefined, "early-elementary"),
  "early-elementary",
  "no prop: the profile tier is used"
);
assert.strictEqual(
  pickClientAgeTier(null, "college-adult"),
  "college-adult",
  "null prop: the profile tier is used"
);
assert.strictEqual(
  pickClientAgeTier("bogus", "high"),
  "high",
  "an unknown prop tier must not mask a good profile tier"
);
assert.strictEqual(
  pickClientAgeTier("middle", "bogus"),
  "middle",
  "a valid prop tier wins even when the profile tier is unknown"
);
assert.strictEqual(
  pickClientAgeTier("bogus", "also-bogus"),
  undefined,
  "unknown tiers on both sides resolve to undefined, never to a guess"
);
assert.strictEqual(
  pickClientAgeTier(undefined, undefined),
  undefined,
  "no tier anywhere resolves to undefined (the route owns its default)"
);
assert.strictEqual(
  pickClientAgeTier("", ""),
  undefined,
  "empty strings are not tiers"
);

assert.strictEqual(isAgeTierId("early-elementary"), true);
assert.strictEqual(isAgeTierId("upper-elementary"), true);
assert.strictEqual(isAgeTierId("middle"), true);
assert.strictEqual(isAgeTierId("high"), true);
assert.strictEqual(isAgeTierId("college-adult"), true);
assert.strictEqual(isAgeTierId("Middle"), false, "ids are exact, not case-folded");
assert.strictEqual(isAgeTierId(""), false);
assert.strictEqual(isAgeTierId(undefined), false);

/* ---- 2. Threading: each call site sends ageTier ---- */

function mustContain(rel: string, snippet: string, msg: string) {
  assert.ok(read(rel).includes(snippet), `${rel}: ${msg}`);
}

// ExamWarmup → /api/warmup (body + authedFetch for the profile fallback).
mustContain(
  "components/ExamWarmup.tsx",
  'const res = await authedFetch("/api/warmup",',
  "warmup must go through authedFetch so the route can read the profile tier"
);
mustContain(
  "components/ExamWarmup.tsx",
  "body: JSON.stringify({ guideTitle: result.guideTitle, concepts, ageTier })",
  "warmup body must carry ageTier"
);

// SnapToSolve → /api/snap-to-solve (body + authedFetch).
mustContain(
  "components/SnapToSolve.tsx",
  'const res = await authedFetch("/api/snap-to-solve",',
  "snap-to-solve must go through authedFetch"
);
mustContain(
  "components/SnapToSolve.tsx",
  "payload = { extractedText: extracted.text, topic, ageTier }",
  "snap-to-solve body must carry ageTier"
);
mustContain(
  "components/SnapToSolve.tsx",
  "payload = { image: photos[0].dataUrl, topic, ageTier }",
  "snap-to-solve single-photo body must carry ageTier"
);

// VideoResearchHub → /api/video-summary (body + authedFetch) and its
// Watch Next /api/videos lookup (authedFetch for the profile fallback).
mustContain(
  "components/VideoResearchHub.tsx",
  'const res = await authedFetch("/api/video-summary",',
  "video-summary must go through authedFetch"
);
mustContain(
  "components/VideoResearchHub.tsx",
  "fileName: file?.name,\n          ageTier,",
  "video-summary body must carry ageTier"
);
mustContain(
  "components/VideoResearchHub.tsx",
  "authedFetch(`/api/videos?${params.toString()}`",
  "the hub's Watch Next lookup must go through authedFetch"
);

// MusicStudio → /api/music-part (body + authedFetch).
mustContain(
  "components/MusicStudio.tsx",
  'const res = await authedFetch("/api/music-part",',
  "music-part must go through authedFetch"
);
mustContain(
  "components/MusicStudio.tsx",
  "attachments: batch,\n            ageTier,",
  "music-part body must carry ageTier"
);

// PersonalizedPractice → /api/personalized-practice. This route has
// NO profile fallback, so the tier is resolved client-side first.
mustContain(
  "components/PersonalizedPractice.tsx",
  "const tier = await resolveClientAgeTier(ageTier);",
  "personalized practice must resolve the tier before calling"
);
mustContain(
  "components/PersonalizedPractice.tsx",
  'const res = await authedFetch("/api/personalized-practice",',
  "personalized practice must go through authedFetch"
);
mustContain(
  "components/PersonalizedPractice.tsx",
  "educationLevel,\n          ageTier: tier,",
  "personalized-practice body must carry the resolved ageTier"
);

// ReviewQueue → /api/personalized-practice (same body-only route).
mustContain(
  "components/ReviewQueue.tsx",
  "const tier = await resolveClientAgeTier(ageTier);",
  "review queue must resolve the tier before calling"
);
mustContain(
  "components/ReviewQueue.tsx",
  'const res = await authedFetch("/api/personalized-practice",',
  "review queue must go through authedFetch"
);
mustContain(
  "components/ReviewQueue.tsx",
  'educationLevel: educationLevel ?? "",\n          ageTier: tier,',
  "review-queue body must carry the resolved ageTier"
);

// TargetedPractice → /api/more-practice, single mode (body-only route).
mustContain(
  "components/TargetedPractice.tsx",
  "const tier = await resolveClientAgeTier(ageTier);",
  "targeted practice must resolve the tier before calling"
);
mustContain(
  "components/TargetedPractice.tsx",
  'const res = await authedFetch("/api/more-practice",',
  "more-practice (single) must go through authedFetch"
);
mustContain(
  "components/TargetedPractice.tsx",
  "existingQuestions: allQuestions,\n          ageTier: tier,",
  "more-practice (single) body must carry the resolved ageTier"
);

// questionTopUpClient → /api/more-practice, top-up mode (body-only).
mustContain(
  "lib/questionTopUpClient.ts",
  "const tier = await resolveClientAgeTier(args.ageTier);",
  "top-up must resolve the tier once, before the loop"
);
mustContain(
  "lib/questionTopUpClient.ts",
  'const res = await authedFetch("/api/more-practice",',
  "more-practice (top-up) must go through authedFetch"
);
mustContain(
  "lib/questionTopUpClient.ts",
  "body: JSON.stringify({ topUp: true, guide, ageTier: tier })",
  "more-practice (top-up) body must carry the resolved ageTier"
);

// TeacherTools bell-ringer → /api/bell-ringer: the CLASS's tier from
// the picker (options from AGE_TIERS, never hardcoded strings).
mustContain(
  "components/TeacherTools.tsx",
  "body: JSON.stringify({ lessonSummary: lesson.trim(), className: className.trim() || undefined, ageTier: classTier })",
  "bell-ringer body must carry the picked class tier"
);
mustContain(
  "components/TeacherTools.tsx",
  "{AGE_TIERS.map((t) => (",
  "the class-tier picker options must come from AGE_TIERS"
);
mustContain(
  "components/TeacherTools.tsx",
  "export function BellRingerTool({\n  defaultAgeTier,",
  "the bell-ringer must accept the teacher tier as a starting value"
);

// BattleArena → /api/generate-game, all five builder calls.
const arena = read("components/BattleArena.tsx");
const arenaTierSends = arena.split("ageTier: arenaAgeTier,").length - 1;
assert.strictEqual(
  arenaTierSends,
  5,
  `BattleArena must pass ageTier into all five generate-game builder calls (templates, concepts, 3x full game), found ${arenaTierSends}`
);
mustContain(
  "components/BattleArena.tsx",
  "const arenaAgeTier = ageTier ?? profileAgeTier ?? undefined;",
  "the arena tier is the threaded prop first, else the profile tier"
);

// AssignmentBuilder → /api/chat drafting + /api/generate-game top-up.
mustContain(
  "components/AssignmentBuilder.tsx",
  "ageTier: teacherAgeTier ?? undefined,",
  "assignment builder bodies must carry the teacher tier"
);
mustContain(
  "components/AssignmentBuilder.tsx",
  "ageTier={teacherAgeTier ?? undefined}",
  "the launched game view must pass the teacher tier to BattleArena"
);

// HomeworkSubTools scratchpad → /api/check-lines (prop already
// threaded from HomeworkHelp; the body was the missing line).
mustContain(
  "components/HomeworkSubTools.tsx",
  "body: JSON.stringify({ problem: problem.trim() || undefined, lines: ls, ageTier })",
  "check-lines body must carry ageTier"
);
mustContain(
  "components/HomeworkSubTools.tsx",
  '{tool === "scratchpad" && <ScratchpadTool ageTier={ageTier} />}',
  "the scratchpad must receive the panel's ageTier"
);

// ShowYourReasoning → /api/check-reasoning (body + authedFetch).
mustContain(
  "components/ShowYourReasoning.tsx",
  'const res = await authedFetch("/api/check-reasoning",',
  "check-reasoning must go through authedFetch"
);
mustContain(
  "components/ShowYourReasoning.tsx",
  "explanation: example.explanation,\n          ageTier,",
  "check-reasoning body must carry ageTier"
);

// GuideVideos → /api/videos (query param, matching what the route
// reads) + authedFetch, refetching when the tier settles.
mustContain(
  "components/GuideVideos.tsx",
  'if (ageTier) params.set("ageTier", ageTier);',
  "videos query must carry ageTier when the prop is present"
);
mustContain(
  "components/GuideVideos.tsx",
  "authedFetch(`/api/videos?${params.toString()}`",
  "videos must go through authedFetch so the profile fallback can fire"
);
mustContain(
  "components/GuideVideos.tsx",
  "}, [topic, guideKey, ageTier]);",
  "the videos effect must refetch when the tier settles"
);

// GuideSlots → the BrainDump mount at the bottom of the slots, and
// the grade call itself through authedFetch.
mustContain(
  "components/GuideSlots.tsx",
  "<BrainDump guideKey={guideKey} concepts={brainDumpConcepts} ageTier={ageTier} guideTitle={result.guideTitle} />",
  "the GuideSlots BrainDump must receive the tier"
);
mustContain(
  "components/GuideSlots.tsx",
  'const res = await authedFetch("/api/brain-dump-grade",',
  "brain-dump-grade must go through authedFetch"
);
assert.ok(
  !read("components/GuideSlots.tsx").includes("no ageTier here"),
  "GuideSlots must not still carry the stale 'no ageTier here' comment"
);
