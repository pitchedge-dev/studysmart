/**
 * Regression test for the Wave 22 re-test's inline-guide failure
 * (Dec 9): the home inline guide rendered its practice sections
 * many times in the DOM and its short-answer textboxes would not
 * accept typed input.
 *
 * Root cause: TargetedPractice and CurveballSection are direct
 * siblings under #guide-root and both used the bare
 * `key={progressGuideKey ?? "local"}`. React keys must be unique
 * among siblings — with the duplicate, the reconciler mis-matched
 * the two fibers on every parent re-render (progress save,
 * enrichment/top-up merge, banner appearing), remounting
 * TargetedPractice and wiping its local `drafts` (typed short
 * answers vanished) and mis-placing nodes.
 *
 * The guard: no keyed practice surface in app/page.tsx may use
 * the bare progressGuideKey expression — each one carries its own
 * namespace (targeted-practice:, curveball:, checkpoint-…:,
 * final-review:). A static check is the right level here: the
 * defect is in the JSX key expressions, and the tsx lib-test loop
 * runs this file on every wave.
 *
 * Run: npx tsx lib/inlineGuideKeys.test.ts
 * (Plain node:assert, no network, no DB.)
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const pagePath = fileURLToPath(new URL("../app/page.tsx", import.meta.url));
const page = readFileSync(pagePath, "utf8");

// The bare key must not appear as a JSX prop anywhere: every
// practice surface keys itself with its own namespace. (Checked
// line by line, so a code comment naming the old key does not
// trip the guard — only a real `key=` prop counts.)
const bareKeyLines = page
  .split("\n")
  .filter((line) => line.trim().startsWith('key={progressGuideKey ?? "local"}'));
assert.strictEqual(
  bareKeyLines.length,
  0,
  "no practice surface may use the bare key={progressGuideKey ?? \"local\"} — " +
    "TargetedPractice and CurveballSection are siblings under #guide-root and a shared key mis-reconciles them"
);

// Each namespaced key must appear exactly once in the inline
// guide, so a surface can neither share a key nor render twice
// under two different keys.
for (const key of [
  'targeted-practice:${progressGuideKey ?? "local"}',
  'curveball:${progressGuideKey ?? "local"}',
  'final-review:${progressGuideKey ?? "local"}',
]) {
  const occurrences = page.split(`key={\`${key}\`}`).length - 1;
  assert.strictEqual(
    occurrences,
    1,
    `expected exactly one keyed surface with key={\`${key}\`}, found ${occurrences}`
  );
}

// Module checkpoints carry one namespaced key per module.
assert.ok(
  page.includes(
    'key={`checkpoint-${checkpointKeyForModule(mod.moduleNumber)}:${progressGuideKey ?? "local"}`}'
  ),
  "module checkpoints must use the namespaced checkpoint-<module> key"
);
