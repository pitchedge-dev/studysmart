/**
 * Logic tests for components/TeacherPortalNav.tsx (Wave 6, Dec 5).
 * Run: npx tsx --test lib/teacherPortalNav.test.ts
 * (Plain node:assert, no network, no DB — only the nav's pure helpers.)
 */
import assert from "node:assert";
import {
  NAV_TABS,
  periodDisplayLabel,
  resolveTeacherPortalTab,
  teacherPortalNavLayoutMode,
  teacherPortalNavSingleRowWorstCasePx,
  teacherPortalNavTwoRowFirstRowAt1024Px,
  teacherPortalNavTwoRowFirstRowPx,
  teacherPortalNavTwoRowSecondRowPx,
  TEACHER_PORTAL_NAV_SINGLE_ROW_MIN_WIDTH,
  TEACHER_PORTAL_NAV_WIDTH_BUDGET,
  teacherPortalTabHref,
  unreadSilentHelpCount,
} from "../components/TeacherPortalNav";

let passed = 0;
function check(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`ok - ${name}`);
  } catch (e) {
    console.error(`FAIL - ${name}\n  ${(e as Error).message}`);
    process.exitCode = 1;
  }
}

check("tab hrefs are deep-linkable ?tab= links inside /school-admin", () => {
  assert.strictEqual(teacherPortalTabHref("tracker"), "/school-admin?tab=tracker");
  assert.strictEqual(
    teacherPortalTabHref("assignment-builder"),
    "/school-admin?tab=assignment-builder"
  );
  for (const tab of NAV_TABS) {
    assert.ok(
      teacherPortalTabHref(tab.section).startsWith("/school-admin?tab="),
      `${tab.id} href`
    );
    for (const item of tab.items ?? []) {
      assert.ok(
        teacherPortalTabHref(item.section).startsWith("/school-admin?tab="),
        `${tab.id} / ${item.label} href`
      );
    }
  }
});

check("exactly 5 core tabs, in order, settings admin-only", () => {
  assert.deepStrictEqual(
    NAV_TABS.map((t) => t.id),
    ["classroom", "create", "schedule", "lounge", "settings"]
  );
  assert.strictEqual(NAV_TABS.length, 5);
  assert.strictEqual(NAV_TABS.find((t) => t.id === "settings")?.adminOnly, true);
  assert.strictEqual(
    NAV_TABS.filter((t) => t.adminOnly).length,
    1,
    "only School Settings is admin-only"
  );
});

check("no tab links /schools-partner or /admin/outreach", () => {
  const haystack = JSON.stringify(NAV_TABS);
  assert.ok(!haystack.includes("schools-partner"), "must not link /schools-partner");
  assert.ok(!haystack.includes("admin/outreach"), "must not link /admin/outreach");
  assert.ok(!haystack.includes("schools"), "must not link any /schools route");
});

check("every dropdown item targets a real portal section", () => {
  const valid = new Set([
    "schedule",
    "tracker",
    "ai",
    "tasks",
    "lounge",
    "plan",
    "teaching",
    "alerts",
    "class-tools",
    "assignment-builder",
  ]);
  for (const tab of NAV_TABS) {
    assert.ok(valid.has(tab.section), `${tab.id} section ${tab.section} is real`);
    for (const item of tab.items ?? []) {
      assert.ok(valid.has(item.section), `${tab.id} / ${item.label} → ${item.section} is real`);
    }
  }
});

check("Create & Assign dropdown covers the four named builders", () => {
  const create = NAV_TABS.find((t) => t.id === "create");
  assert.ok(create?.items);
  const labels = create.items.map((i) => i.label);
  assert.ok(labels.includes("Assignment Builder"));
  assert.ok(labels.includes("1-Click Study Kit Creator"));
  assert.ok(labels.includes("Bell-Ringer Warmups"));
  assert.ok(labels.includes("Exit Tickets"));
  assert.ok(labels.some((l) => l.startsWith("AI Remediation")));
  assert.ok(labels.includes("Retake Tickets"));
});

check("Classroom dropdown covers live activity, Silent Help, threads, groups", () => {
  const classroom = NAV_TABS.find((t) => t.id === "classroom");
  assert.ok(classroom?.items);
  const byLabel = new Map(classroom.items.map((i) => [i.label, i.section]));
  assert.strictEqual(byLabel.get("Live student activity"), "tracker");
  assert.strictEqual(byLabel.get("Silent Help alerts"), "alerts");
  assert.strictEqual(byLabel.get("1-on-1 question threads"), "tasks");
  assert.strictEqual(byLabel.get("Auto-balanced study groups"), "class-tools");
});

check("resolveTeacherPortalTab accepts real sections, rejects everything else", () => {
  assert.strictEqual(resolveTeacherPortalTab("tracker"), "tracker");
  assert.strictEqual(resolveTeacherPortalTab("class-tools"), "class-tools");
  assert.strictEqual(resolveTeacherPortalTab(null), null);
  assert.strictEqual(resolveTeacherPortalTab(""), null);
  // Tab ids are NOT section ids — an invalid value is ignored.
  assert.strictEqual(resolveTeacherPortalTab("classroom"), null);
  assert.strictEqual(resolveTeacherPortalTab("create"), null);
  assert.strictEqual(resolveTeacherPortalTab("settings"), null);
  assert.strictEqual(resolveTeacherPortalTab("bogus"), null);
  assert.strictEqual(resolveTeacherPortalTab("TRACKER"), null);
});

check("periodDisplayLabel prefers class name, falls back honestly", () => {
  assert.strictEqual(
    periodDisplayLabel({ period: "1", class_name: "Algebra II" }),
    "Algebra II · Period 1"
  );
  assert.strictEqual(periodDisplayLabel({ period: "", class_name: "Biology" }), "Biology");
  assert.strictEqual(periodDisplayLabel({ period: "3", class_name: "" }), "Period 3");
  assert.strictEqual(periodDisplayLabel({ period: null, class_name: null }), "Unnamed period");
  assert.strictEqual(periodDisplayLabel({}), "Unnamed period");
});

check("unreadSilentHelpCount counts only unresolved alerts", () => {
  assert.strictEqual(
    unreadSilentHelpCount([
      { resolved: false },
      { resolved: true },
      {},
      { resolved: null },
    ]),
    3
  );
  assert.strictEqual(unreadSilentHelpCount([{ resolved: true }]), 0);
  assert.strictEqual(unreadSilentHelpCount([]), 0);
});

// --- Wave 7 layout fix: width budget (Dec 6) ---
// These pin the layout math in the file header — they are estimates
// of the per-group widths, not DOM measurements. If a label grows
// past the budget, the worst-case check below fails first.

check("layout mode splits at 1900px: two rows at 1366, one row at 1920", () => {
  assert.strictEqual(TEACHER_PORTAL_NAV_SINGLE_ROW_MIN_WIDTH, 1900);
  assert.strictEqual(teacherPortalNavLayoutMode(1366), "two-row");
  assert.strictEqual(teacherPortalNavLayoutMode(1024), "two-row");
  assert.strictEqual(teacherPortalNavLayoutMode(1899), "two-row");
  assert.strictEqual(teacherPortalNavLayoutMode(1900), "single-row");
  assert.strictEqual(teacherPortalNavLayoutMode(1920), "single-row");
});

check("single-row worst case fits a 1920px viewport with slack", () => {
  const b = TEACHER_PORTAL_NAV_WIDTH_BUDGET;
  // Worst case = Silent Help badge present + Study Mode active.
  const worst = teacherPortalNavSingleRowWorstCasePx();
  assert.strictEqual(worst, 1875);
  const available = 1920 - b.containerPadding;
  assert.ok(worst <= available, `worst ${worst} > available ${available}`);
  // 20px floor, not 50px: the pills take 192px so short school
  // names render in full (Dec 6 fix — 144px/160px caps truncated
  // "StudySMART × Test School" and "No periods yet"). The hard
  // guard above (worst <= available) still fails first on growth.
  assert.ok(available - worst >= 20, `only ${available - worst}px slack at 1920`);
  // The no-icon tabs must be narrower than the with-icon tabs.
  assert.ok(b.tabsNoIcons < b.tabsWithIcons);
  // Single-row pills are no longer compressed below two-row
  // (Dec 6 fix — see above).
  assert.ok(b.schoolPillSingleRow <= b.schoolPillTwoRow);
  assert.ok(b.rightGroupSingleRow < b.rightGroupTwoRow);
});

check("two-row mode fits a 1366px laptop viewport on both rows", () => {
  const b = TEACHER_PORTAL_NAV_WIDTH_BUDGET;
  const available = 1366 - b.containerPadding;
  const row1 = teacherPortalNavTwoRowFirstRowPx();
  const row2 = teacherPortalNavTwoRowSecondRowPx();
  assert.strictEqual(row1, 1132);
  assert.strictEqual(row2, 883);
  assert.ok(row1 <= available, `row 1 ${row1} > available ${available}`);
  assert.ok(row2 <= available, `row 2 ${row2} > available ${available}`);
  assert.ok(available - row1 >= 100, `only ${available - row1}px slack, row 1`);
  assert.ok(available - row2 >= 100, `only ${available - row2}px slack, row 2`);
});

check("two-row mode also fits a 1024px viewport (badge hidden below xl)", () => {
  const b = TEACHER_PORTAL_NAV_WIDTH_BUDGET;
  const available = 1024 - b.containerPadding;
  const row1 = teacherPortalNavTwoRowFirstRowAt1024Px();
  assert.strictEqual(row1, 888);
  assert.ok(row1 <= available, `row 1 ${row1} > available ${available}`);
  assert.ok(teacherPortalNavTwoRowSecondRowPx() <= available, "row 2 fits at 1024");
});

console.log(`\n${passed} teacher-portal-nav checks passed`);
