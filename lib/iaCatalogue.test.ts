/** Wave 76 IA: catalogue ↔ nav completeness.
 * Run: npx sucrase-node lib/iaCatalogue.test.ts */
import assert from "node:assert";
import { NAV_GROUPS, visibleNavGroups } from "./navGroups";
import { HUB_GROUPS } from "./hubDirectory";

// Same seven top sections, same order, in nav and directory.
assert.deepStrictEqual(HUB_GROUPS.map((g) => g.id), NAV_GROUPS.map((g) => g.id));
assert.deepStrictEqual(HUB_GROUPS.map((g) => g.label), NAV_GROUPS.map((g) => g.label));

// Every catalogue feature appears exactly once, with a description.
const labels = HUB_GROUPS.flatMap((g) => g.items.map((i) => i.label));
assert.strictEqual(new Set(labels).size, labels.length, "duplicate catalogue feature");
for (const g of HUB_GROUPS) for (const i of g.items) {
  assert.ok(i.desc.trim().length >= 15, `${i.label}: one-line description too short`);
  assert.ok(i.section || i.href, `${i.label}: needs a destination`);
}

// Every plain section home in nav is discoverable in the catalogue
// (by section), and every catalogue section exists in nav.
const navSections = new Set(NAV_GROUPS.flatMap((g) => g.items.map((i) => i.section).filter(Boolean)));
const catSections = new Set(HUB_GROUPS.flatMap((g) => g.items.map((i) => i.section).filter(Boolean)));
for (const s of navSections) assert.ok(catSections.has(s), `section ${s} missing from catalogue`);
for (const s of catSections) assert.ok(navSections.has(s), `catalogue section ${s} not in nav`);

// Pet clustered with AI Tutor + Calculator at top of Help.
const help = NAV_GROUPS.find((g) => g.id === "help")!;
assert.deepStrictEqual(help.items.slice(0, 3).map((i) => i.key), ["homework-ask", "calculator", "my-pet"]);
const helpCat = HUB_GROUPS.find((g) => g.id === "help")!;
assert.deepStrictEqual(helpCat.items.slice(0, 3).map((i) => i.label), ["AI Tutor", "Calculator", "My Pet"]);

// Friends + Tasks are top-level, not buried in another menu.
assert.ok(NAV_GROUPS.some((g) => g.id === "friends"));
assert.ok(NAV_GROUPS.some((g) => g.id === "tasks"));

// Account-type awareness: staff items hidden by default; hiding
// tasks (individual learners) still leaves Tasks group with the
// public school links, and never removes Friends.
const pub = visibleNavGroups(["tasks"], false);
assert.ok(!pub.flatMap((g) => g.items).some((i) => i.staffOnly));
assert.ok(pub.some((g) => g.id === "tasks" && g.items.some((i) => i.href === "/schools")));
assert.ok(pub.some((g) => g.id === "friends"));
const staff = visibleNavGroups(undefined, true, { canSeeTeacherPortal: true });
assert.ok(staff.flatMap((g) => g.items).some((i) => i.key === "teacher-dashboard"));

console.log("iaCatalogue PASS", labels.length, "features in", HUB_GROUPS.length, "sections");
