/**
 * Dec 20 regression: guide top-up stalled below the 20-question
 * floor. Reproduced live: a fresh 14-question water-cycle guide,
 * 3/3 /api/more-practice top-up calls returned 502. Root cause:
 * both guide top-up paths (/api/more-practice and the in-route
 * pass in /api/generate) tried only candidates.slice(0, 2) and
 * stopped on the first zero batch — when the primary was
 * quota/timeout-bound and the second candidate unusable, later
 * backups (Groq etc.) were never tried. The final-test top-up
 * had this fixed in Wave 37/38; the guide paths never got it.
 * These pins keep the guide paths on the proven pattern: every
 * candidate tried (rotated), over-ask by 2, rejected stems named,
 * 2 zero batches tolerated, deadline-bounded attempts.
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "..");
const morePractice = readFileSync(
  join(root, "app/api/more-practice/route.ts"),
  "utf8"
);
const generate = readFileSync(
  join(root, "app/api/generate/route.ts"),
  "utf8"
);

for (const [name, src] of [
  ["more-practice", morePractice],
  ["generate", generate],
] as const) {
  assert.ok(
    !src.includes("candidates.slice(0, 2)") &&
      !src.includes("topUpCandidates.slice(0, 2)"),
    `${name}: top-up must not cap candidates at the first two`
  );
  assert.ok(
    src.includes("stillMissing + 2"),
    `${name}: top-up batches over-ask by 2 to absorb filter drops`
  );
  assert.ok(
    src.includes("rejectedStems") && src.includes("avoidQuestions: rejectedStems"),
    `${name}: rejected stems are named so retries are not identical calls`
  );
  assert.ok(
    src.includes("zeroBatchStreak >= 2"),
    `${name}: two consecutive zero batches tolerated before giving up`
  );
  assert.ok(
    src.includes("length + 10"),
    `${name}: round bound leaves room for partial batches to refill`
  );
}

assert.ok(
  morePractice.includes("TOP_UP_DEADLINE_MS = 50000") &&
    morePractice.includes("remainingMs - 2000"),
  "more-practice: attempts are deadline-bounded so partial progress returns"
);

// Dec 23 speed-3 pins: usable core must not block on repair/top-up,
// top-up candidates are hedged, client retries guarantee the floor.
assert.ok(
  generate.includes("const usableCore") &&
    generate.includes("!usableCore &&"),
  "generate: repair/in-route top-up only when core not usable"
);
assert.ok(
  morePractice.includes("HEDGED pairs"),
  "more-practice: top-up candidates hedged in parallel pairs"
);
const topUpClient = readFileSync(
  join(root, "lib/questionTopUpClient.ts"),
  "utf8"
);
assert.ok(
  topUpClient.includes("TOP_UP_CLIENT_MAX_ATTEMPTS = 10") &&
    topUpClient.includes("topUpRetryDelayMs"),
  "client top-up: 10 attempts with backoff"
);
const page = readFileSync(join(root, "app/page.tsx"), "utf8");
assert.ok(
  !page.includes("heldTopUpProgressState(prev"),
  "page: no held top-up blocking first render"
);

console.log("guideQuestionFloor.test.ts: all assertions passed");
