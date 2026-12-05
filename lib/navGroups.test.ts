/**
 * Logic tests for lib/navGroups.ts + the "My Tasks" section wiring
 * (Dec 5 fix, live test 2026-12-05): the student Tasks view existed
 * only at the top of the Hub's generate section — no nav entry, no
 * palette action, no /tasks route — so an assigned task was
 * invisible to students anywhere else. These tests pin the nav half
 * of the fix: "tasks" is a real section id, listed once in the More
 * group, present in ALL_NAV_SECTIONS (so history Back/Forward and
 * the popstate guard accept it), and labelled in every age tier.
 * Run: npx tsc -p /tmp/navgroups-tsconfig.json \
 *        && NODE_PATH="$PWD/node_modules" node /tmp/navgroups-test/navGroups.test.js
 * (The temp tsconfig extends the project tsconfig so the @/ alias in
 *  lib/navGroups.ts resolves; NODE_PATH is needed because the
 *  compiled output lives in /tmp and lib/navGroups.ts imports
 *  lucide-react from the app's node_modules.)
 * (No test runner in package.json; plain node:assert, no network, no DB.)
 */
import assert from "node:assert";
import { ALL_NAV_SECTIONS, NAV_GROUPS, type SectionId } from "./navGroups";
import { AGE_LABELS } from "./ageLabels";
import { AGE_TIERS } from "./ageTier";

let passed = 0;
function check(name: string, fn: () => void) {
  try { fn(); passed++; console.log(`ok - ${name}`); }
  catch (e) { console.error(`FAIL - ${name}\n  ${(e as Error).message}`); process.exitCode = 1; }
}

check("tasks is a section id in ALL_NAV_SECTIONS", () => {
  assert.ok(
    (ALL_NAV_SECTIONS as readonly string[]).includes("tasks"),
    "tasks missing from ALL_NAV_SECTIONS"
  );
});

check("My Tasks lives once, in the More group", () => {
  const more = NAV_GROUPS.find((g) => g.id === "more");
  assert.ok(more, "More group missing");
  const tasksItems = more.items.filter((i) => i.id === "tasks");
  assert.strictEqual(tasksItems.length, 1, "tasks must appear exactly once in More");
  assert.strictEqual(tasksItems[0].label, "My Tasks");
  // No other group lists it — one home for the section.
  for (const g of NAV_GROUPS) {
    if (g.id === "more") continue;
    assert.ok(
      !g.items.some((i) => i.id === "tasks"),
      `tasks also listed in group ${g.id}`
    );
  }
});

check("every section id has a non-empty nav label in every tier", () => {
  const ids = new Set<SectionId>(ALL_NAV_SECTIONS);
  for (const tier of AGE_TIERS) {
    const labels = AGE_LABELS[tier.id];
    for (const id of ids) {
      assert.equal(
        typeof labels.nav[id],
        "string",
        `${tier.id} nav.${id} missing`
      );
      assert.ok(labels.nav[id].trim().length > 0, `${tier.id} nav.${id} empty`);
    }
  }
  assert.strictEqual(AGE_LABELS["middle"].nav.tasks, "My Tasks");
});

console.log(`\n${passed} checks passed`);
