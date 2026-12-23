import assert from "node:assert";
import { buildSubjectPaths, fullReviewNodes, lessonXp, nodeState, petMoodFor, subjectOfConcept } from "./reviewPath";
import type { DueConcept } from "./review";

let n = 0;
function check(name: string, fn: () => void) { fn(); n++; console.log("ok", name); }
function due(concept: string, module: string, misses: number): DueConcept {
  return { guideKey: "g1", dueDate: null, overdueDays: 0, record: { conceptTitle: concept, moduleTitle: module, misses, correctStreak: 0, totalAttempts: misses, lastQuestion: "" } as DueConcept["record"] };
}

check("subject classification", () => {
  assert.strictEqual(subjectOfConcept(due("Quadratic equations", "Algebra", 3)), "Math");
  assert.strictEqual(subjectOfConcept(due("Cell mitosis DNA", "Biology", 2)), "Science");
});
check("paths group + chunk nodes of 3, weakest first", () => {
  const paths = buildSubjectPaths([due("Quadratic equations", "Algebra", 1), due("Geometry triangle angles", "Geometry", 5), due("Slope linear function", "Algebra", 3), due("Fraction percent ratio", "Arithmetic", 2)]);
  const math = paths.find((p) => p.subject === "Math")!;
  assert.strictEqual(math.dueCount, 4);
  assert.strictEqual(math.nodes.length, 2);
  assert.strictEqual(math.nodes[0].concepts[0].record.misses, 5);
  assert.strictEqual(paths.length, 8);
});
check("full review five stages", () => {
  const nodes = fullReviewNodes("Science", "Photosynthesis");
  assert.strictEqual(nodes.length, 5);
  assert.strictEqual(nodes[4].label, "Final boss");
});
check("node unlocking", () => {
  const nodes = fullReviewNodes("Math", "Fractions");
  assert.strictEqual(nodeState(nodes, 0, []), "current");
  assert.strictEqual(nodeState(nodes, 1, []), "locked");
  assert.strictEqual(nodeState(nodes, 1, [nodes[0].id]), "current");
  assert.strictEqual(nodeState(nodes, 0, [nodes[0].id]), "done");
});
check("xp + mood", () => {
  assert.strictEqual(lessonXp(5, 5), 70);
  assert.strictEqual(lessonXp(0, 5), 0);
  assert.match(petMoodFor(9, 10).label, /proud/);
  assert.match(petMoodFor(1, 10).label, /believes/);
});
console.log(`${n} reviewPath checks passed`);
