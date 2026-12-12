/**
 * Wave 43.3 tranche-3 fixes:
 * 1. Virtual Ensemble creation without a score file works (score
 *    optional) and every action surfaces success/plain error —
 *    the old required-score error rendered off-screen above the
 *    long form, so Create looked like a silent no-op.
 * 2. Silent Mascot Study Room actually mounts: the host searched
 *    pact status "accepted" but Study Pact rows are "active", so
 *    the room never rendered. Entry is always visible under the
 *    Focus Timer, linked from the Study Pact card + palette.
 * 3. Shop items print their effect statement once.
 * 4. Version A/B parses "2 x 5" multiplication.
 * Run: tsx lib/w433-fixes.test.ts
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { blankQuestion, type AssignmentDoc } from "./assignmentBuilder";
import { buildAssignmentVersions, evaluateExpression } from "./assignmentVersions";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
}
const root = join(__dirname, "..");
const read = (rel: string) => readFileSync(join(root, rel), "utf8");

// ---- 1. Ensemble create feedback + optional score ----
check("ensemble: score optional at creation, upload later path kept", () => {
  const src = read("components/VirtualEnsemble.tsx");
  assert.ok(!src.includes('return setError("Upload the one conductor score'));
  assert.ok(src.includes("if (scoreFile) {"), "score validated/uploaded only when present");
  assert.ok(src.includes("Conductor score (optional"));
  assert.ok(src.includes("No conductor score yet — upload it from the ensemble below"));
  assert.ok(src.includes('"Upload score"'), "detail view can add the score later");
});

check("ensemble: feedback renders inside the create form", () => {
  const src = read("components/VirtualEnsemble.tsx");
  const form = src.slice(src.indexOf("{showCreate && ("));
  assert.ok(form.includes('role="alert"'), "error inside form, near Create");
  assert.ok(src.includes("{!showCreate && error && ("), "top copy only when form closed");
});

check("ensemble: no silent returns in create/assign/take/mix paths", () => {
  const src = read("components/VirtualEnsemble.tsx");
  for (const msg of [
    "Sign in first — ensembles are created under your teacher account.",
    "Creating the ensemble failed unexpectedly",
    "the assignment wasn't saved",
    "Assignment wasn't saved:",
    "assigned — that student can now record their take here.",
    "the score wasn't uploaded",
    "No conductor score has been uploaded for this ensemble yet.",
    "your take wasn't submitted",
    "takes can't be loaded for mixing",
    "parts and takes can't be loaded",
  ]) {
    assert.ok(src.includes(msg), `missing feedback: ${msg}`);
  }
});

// ---- 2. Mascot Study Room mounting + entry points ----
check("mascot room: host matches real pact status 'active'", () => {
  const host = read("components/MascotStudyRoomHost.tsx");
  assert.ok(!host.includes('status === "accepted"'), "no stale accepted status");
  assert.ok(host.includes('list.pacts.find((p) => p.status === "active")'));
  const pact = read("lib/studyPact.ts");
  assert.ok(pact.includes('StudyPactStatus = "pending" | "active"'));
});

check("mascot room: entry always visible with honest empty states", () => {
  const host = read("components/MascotStudyRoomHost.tsx");
  assert.ok(host.includes('id="mascot-study-room"'));
  assert.ok(host.includes("Silent Mascot Study Room"));
  assert.ok(host.includes("+25% XP together"));
  assert.ok(host.includes("Start a Study Pact with a friend below"));
  assert.ok(host.includes("no chat"));
});

check("mascot room: linked from Study Pact card and command palette", () => {
  const card = read("components/StudyPact.tsx");
  assert.ok(card.includes('href="#mascot-study-room"'));
  assert.ok(card.includes("Silent Mascot Study Room — study side by side, no chat"));
  const page = read("app/page.tsx");
  assert.ok(page.includes('id: "go-mascot-room"'));
  assert.ok(page.includes('label: "Open Silent Mascot Study Room"'));
  assert.ok(page.includes('goToAnchor("generate", "mascot-study-room")'));
});

// ---- 3. Shop effect printed once ----
check("shop: effect statement rendered once, not description+effect", () => {
  const src = read("components/ArenaLiveRoom.tsx");
  assert.ok(!src.includes("{item.description}"), "duplicate line removed");
  assert.strictEqual(
    src.split('text-brand-700">{item.effectLabel}</span>').length - 1,
    1,
    "one rendered effect line per shop item"
  );
});

// ---- 4. Version A/B x multiplication ----
check("versions: evaluateExpression treats x between operands as ×", () => {
  assert.strictEqual(evaluateExpression("2 x 5"), 10);
  assert.strictEqual(evaluateExpression("2x5"), 10);
  assert.strictEqual(evaluateExpression("3 X 4 + 1"), 13);
  assert.strictEqual(evaluateExpression("2x + 6"), null, "variable x never evaluates");
  assert.strictEqual(evaluateExpression("x + 7"), null);
});

check("versions: 'What is 2 x 5?' gets a validated number swap", () => {
  const q = blankQuestion("multiple-choice");
  q.id = "qx";
  q.prompt = "What is 2 x 5?";
  q.options = ["7", "10", "12", "25"];
  q.correctOption = 1;
  const doc: AssignmentDoc = {
    title: "Times tables",
    subject: "",
    hintOnly: false,
    studyMode: false,
    questions: [q],
  };
  const result = buildAssignmentVersions(doc, { seed: "w433" });
  const swapped = result.versionB.questions[0];
  assert.notStrictEqual(swapped.prompt, q.prompt, "numbers actually swapped");
  assert.ok(/^\d x \d$/.test(swapped.prompt.replace("What is ", "").replace("?", "")));
  const correct = Number(swapped.options[swapped.correctOption ?? 0]);
  const m = swapped.prompt.match(/(\d) x (\d)/);
  assert.ok(m, "x notation preserved");
  assert.strictEqual(correct, Number(m[1]) * Number(m[2]), "answer recomputed");
});

console.log(`\nw433-fixes: ${passed} checks passed`);
