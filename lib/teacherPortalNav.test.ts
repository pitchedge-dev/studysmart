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

console.log(`\n${passed} teacher-portal-nav checks passed`);
