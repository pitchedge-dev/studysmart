/**
 * Tests for the service registry (lib/ai/services.ts) and per-tier
 * health tracking (lib/ai/health.ts).
 * Run: npx tsc lib/ai/services.test.ts lib/ai/health.test.ts --outDir
 *        .test-out --module commonjs --target es2020 --esModuleInterop
 *        --skipLibCheck && node .test-out/lib/ai/services.test.js &&
 *        node .test-out/lib/ai/health.test.js; rm -rf .test-out
 * (Plain node:assert, no network, no DB.)
 */
import assert from "node:assert";
import {
  AI_SERVICES,
  ROUTE_SERVICE_MAP,
  getService,
  isKnownService,
  serviceForRoute,
} from "./services";

function main() {
  // Every section has its own service — one per section, no duplicates.
  assert.ok(AI_SERVICES.length >= 20, `only ${AI_SERVICES.length} services`);
  const ids = AI_SERVICES.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length, "service ids must be unique");
  const names = AI_SERVICES.map((s) => s.name);
  assert.equal(new Set(names).size, names.length, "service names must be unique");

  // Every service is fully specified: a real category, a weight, a
  // concurrency cap of at least 1, and a cache flag.
  for (const s of AI_SERVICES) {
    assert.ok(
      ["guides", "chat", "games", "practice", "videos", "reasoning"].includes(
        s.category
      ),
      `${s.id} has no valid category`
    );
    assert.ok(["light", "standard", "heavy"].includes(s.weight));
    assert.ok(s.concurrency >= 1, `${s.id} has no concurrency cap`);
    assert.equal(typeof s.cacheable, "boolean");
    assert.ok(s.description.length > 0, `${s.id} has no description`);
  }

  // The named services from the brief all exist.
  for (const id of [
    "guide-generation",
    "tutor-chat",
    "builder-bot",
    "feedback",
    "teach-back",
    "homework-tools",
    "arena-generation",
    "music",
    "video-explainer",
    "video-summary",
    "teacher-material",
    "syllabus-scan",
    "snap-to-solve",
    "warmup",
    "debate",
    "concept-map",
    "check-lines",
    "check-reasoning",
    "exit-tickets",
    "panic-mode",
    "personalized-practice",
    "transcribe",
    "guide-extras",
    "default",
  ]) {
    assert.ok(isKnownService(id), `missing service ${id}`);
  }

  // Unknown ids fall back to the default service — never crash.
  assert.equal(getService("no-such-service").id, "default");

  // The nine high-traffic routes are mapped to their own services.
  for (const [route, service] of [
    ["/api/generate", "guide-generation"],
    ["/api/chat", "tutor-chat"],
    ["/api/generate-game", "arena-generation"],
    ["/api/builder-bot", "builder-bot"],
    ["/api/video-explainer", "video-explainer"],
    ["/api/music-part", "music"],
    ["/api/guide-extra", "guide-extras"],
    ["/api/teach-back", "teach-back"],
    ["/api/feedback/triage", "feedback"],
  ] as const) {
    assert.equal(ROUTE_SERVICE_MAP[route], service, `${route} mis-mapped`);
    assert.equal(serviceForRoute(route), service);
  }
  assert.equal(serviceForRoute("/api/unknown-route"), "default");

  // The 15 follow-up routes (Dec 5) each resolve to their own
  // service. /api/videos shares the video-summary service but runs
  // its Easy tier (verification lookups) — the tier is chosen in
  // the route itself, not by the map.
  for (const [route, service] of [
    ["/api/builder-bot", "builder-bot"],
    ["/api/teach-back", "teach-back"],
    ["/api/music-part", "music"],
    ["/api/bell-ringer", "warmup"],
    ["/api/check-lines", "check-lines"],
    ["/api/check-reasoning", "check-reasoning"],
    ["/api/concept-map", "concept-map"],
    ["/api/debate", "debate"],
    ["/api/enrich", "guide-generation"],
    ["/api/personalized-practice", "personalized-practice"],
    ["/api/school/ai-material", "teacher-material"],
    ["/api/snap-to-solve", "snap-to-solve"],
    ["/api/video-summary", "video-summary"],
    ["/api/videos", "video-summary"],
    ["/api/warmup", "warmup"],
  ] as const) {
    assert.equal(ROUTE_SERVICE_MAP[route], service, `${route} mis-mapped`);
    assert.equal(serviceForRoute(route), service);
  }

  console.log("services.test.ts: all assertions passed");
}

main();
