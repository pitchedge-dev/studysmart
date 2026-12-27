import assert from "node:assert";
import {
  categorize, categorizeDeterministic, decisionFromAi, overrideFor,
  titleTokens, AUTO_FILE_THRESHOLD,
} from "./autoCategorize";

let n = 0;
function check(name: string, fn: () => void) { fn(); n++; console.log("ok", name); }

check("clear biology files itself", () => {
  const d = categorize({ title: "Cell mitosis and DNA replication", type: "guide" });
  assert.strictEqual(d.subject, "Science");
  assert.strictEqual(d.status, "filed");
  assert.ok(d.confidence >= AUTO_FILE_THRESHOLD);
});

check("no signals -> needs sorting, never defaults to Science", () => {
  const d = categorize({ title: "Untitled thing", type: "guide" });
  assert.strictEqual(d.status, "needs-sorting");
  assert.strictEqual(d.subject, null);
});

check("ambiguous close call -> needs sorting with alternative", () => {
  const d = categorize({ title: "Cell equation", type: "guide" });
  assert.strictEqual(d.status, "needs-sorting");
  assert.ok(d.alternative !== null || d.confidence < AUTO_FILE_THRESHOLD);
});

check("course label is a fact and wins over keywords", () => {
  const d = categorize({ title: "Cell mitosis", type: "guide", course: "Algebra 2" });
  // "algebra 2" starts with algebra -> Math course fact
  assert.strictEqual(d.subject, "Math");
  assert.strictEqual(d.source, "course");
  assert.strictEqual(d.status, "filed");
});

check("kind fact: music files to Music & Arts", () => {
  const d = categorize({ title: "Untitled piece", type: "music" });
  assert.strictEqual(d.subject, "Music & Arts");
  assert.strictEqual(d.status, "filed");
});

check("AI low confidence -> needs sorting, suggestion kept", () => {
  const d = decisionFromAi({ title: "X", type: "guide" },
    { subject_tag: "Math", subtopic: "Algebra", confidence: 0.55, alternative: "Science" });
  assert.strictEqual(d.status, "needs-sorting");
  assert.strictEqual(d.subject, "Math");
  assert.strictEqual(d.alternative, "Science");
});

check("AI high confidence files; invalid subject rejected", () => {
  const ok = decisionFromAi({ title: "X", type: "guide" },
    { subject_tag: "Science", subtopic: "Biology", confidence: 0.93 });
  assert.strictEqual(ok.status, "filed");
  const bad = decisionFromAi({ title: "X", type: "guide" },
    { subject_tag: "Astrology", subtopic: "Stars", confidence: 0.99 });
  assert.strictEqual(bad.status, "needs-sorting");
  assert.strictEqual(bad.subject, null);
});

check("override teaches similar items, does not misfire", () => {
  const overrides = [{ tokens: titleTokens("Photosynthesis in plants"), subject: "Science" as const, subtopic: "Biology" }];
  const hit = categorize({ title: "Photosynthesis in plants — review", type: "flashcards" }, overrides);
  assert.strictEqual(hit.source, "override");
  assert.strictEqual(hit.status, "filed");
  const miss = categorize({ title: "Photosynthesis", type: "guide" }, overrides);
  assert.notStrictEqual(miss.source, "override"); // subset required
  assert.strictEqual(overrideFor("Roman empire", overrides), null);
});

check("deterministic never files below threshold", () => {
  for (const title of ["Stuff", "Cell", "Equation", "History of cells", "Music and math", ""]) {
    const d = categorizeDeterministic({ title, type: "guide" });
    if (d.status === "filed") assert.ok(d.confidence >= AUTO_FILE_THRESHOLD, title);
    else assert.ok(d.subject === null || d.confidence < AUTO_FILE_THRESHOLD, title);
  }
});

console.log(`autoCategorize: ${n} checks passed`);
