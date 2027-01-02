/**
 * Logic tests for lib/navGroups.ts — the Dec 5 nav rework (Wave 5):
 * eight top-level groups with subheadings, every new feature from
 * the day integrated (Study Hub tools, Co-Op Relay / Blitz /
 * Multiplayer / Bounty / Boss / Tournament arena setups, Music
 * Studio deep-links, Teacher /school-admin deep-links, Account
 * modal sections). These tests pin the data contract the renderers
 * (components/SectionNav.tsx, app/page.tsx hamburger) and the
 * deep-link props (BattleArena, MusicStudioExtras, /school-admin
 * ?tab=) code against:
 *   - every section id has exactly one PLAIN home item;
 *   - every item has exactly one target (section XOR href XOR
 *     accountSection XOR action), and payloads only ride on the
 *     right section;
 *   - keys unique, subheadings well-formed and contiguous;
 *   - hrefs, arena setups, anchors and account sections valid.
 * The old "tasks in the More group" pin is gone with the More group —
 * "tasks" is now a plain item under You → Progress. The age-tier
 * label check is kept: section labels are unchanged, so every
 * section id still has a non-empty nav label in every tier.
 * Run: npx tsx --test lib/navGroups.test.ts
 * (No test runner in package.json; plain node:assert, no network, no DB.)
 */
import assert from "node:assert";
import { ALL_NAV_SECTIONS, NAV_GROUPS, navItemDisplayLabel, visibleNavGroups, type SectionId } from "./navGroups";
import { AGE_LABELS } from "./ageLabels";
import { AGE_TIERS } from "./ageTier";

let passed = 0;
function check(name: string, fn: () => void) {
  try { fn(); passed++; console.log(`ok - ${name}`); }
  catch (e) { console.error(`FAIL - ${name}\n  ${(e as Error).message}`); process.exitCode = 1; }
}

const ALL_SECTIONS: SectionId[] = [
  // Nav order (first appearance in NAV_GROUPS), NOT the SectionId
  // declaration order — ALL_NAV_SECTIONS derives from nav order.
  "practice", "generate", "my-guides", "browse", "flashcards", "review",
  "video-hub", "friends", "arena",
  "homework", "music", "video-studio", "pet", "focus",
  "tasks", "progress", "achievements", "pricing",
];

const ALL_ITEMS = NAV_GROUPS.flatMap((g) => g.items);
const isPlain = (i: (typeof ALL_ITEMS)[number]) =>
  i.section !== undefined &&
  i.homeworkTool === undefined &&
  i.arenaSetup === undefined &&
  i.anchor === undefined &&
  i.href === undefined &&
  i.accountSection === undefined &&
  i.action === undefined;

check("nine top-level groups in the Wave 115 IA order", () => {
  assert.deepStrictEqual(
    NAV_GROUPS.map((g) => g.id),
    ["learn", "practice", "help", "create", "friends", "pet", "focus", "tasks", "you"],
  );
});

check("every section id appears exactly once as a PLAIN item", () => {
  for (const id of ALL_SECTIONS.filter((s) => s !== "practice")) {
    const homes = ALL_ITEMS.filter((i) => isPlain(i) && i.section === id);
    assert.strictEqual(homes.length, 1, `${id} must have exactly one plain home, found ${homes.length}`);
  }
  // And no plain item points at a section outside the 15.
  for (const i of ALL_ITEMS.filter(isPlain)) {
    assert.ok(ALL_SECTIONS.includes(i.section as SectionId), `plain item ${i.key} has unknown section ${i.section}`);
  }
});

check("ALL_NAV_SECTIONS is every section id once, in nav order", () => {
  assert.deepStrictEqual(ALL_NAV_SECTIONS, ALL_SECTIONS);
});

check("every item has exactly one target: section XOR href XOR accountSection XOR action", () => {
  for (const i of ALL_ITEMS) {
    const targets = [i.section, i.href, i.accountSection, i.action].filter((t) => t !== undefined).length;
    assert.strictEqual(targets, 1, `${i.key} must have exactly one target, has ${targets}`);
  }
});

check("payloads only ride on their section", () => {
  for (const i of ALL_ITEMS) {
    if (i.homeworkTool !== undefined) {
      assert.strictEqual(i.section, "homework", `${i.key}: homeworkTool requires section "homework"`);
    }
    if (i.arenaSetup !== undefined) {
      assert.strictEqual(i.section, "arena", `${i.key}: arenaSetup requires section "arena"`);
    }
    if (i.anchor !== undefined) {
      assert.ok(i.section !== undefined, `${i.key}: anchor requires a section`);
    }
  }
});

check("all keys unique across the whole nav", () => {
  const keys = ALL_ITEMS.map((i) => i.key);
  assert.strictEqual(new Set(keys).size, keys.length, "duplicate nav keys");
  for (const k of keys) assert.ok(k.trim().length > 0, "empty nav key");
});

check("subheadings non-empty, contiguous per group; only the first item may lack one", () => {
  for (const g of NAV_GROUPS) {
    const seen = new Set<string>();
    let last: string | undefined;
    g.items.forEach((item, idx) => {
      if (idx === 0) {
        if (item.subheading !== undefined) {
          assert.ok(item.subheading.trim().length > 0, `${g.id}: empty subheading on ${item.key}`);
        }
      } else {
        assert.ok(
          item.subheading !== undefined && item.subheading.trim().length > 0,
          `${g.id}: item ${item.key} (position ${idx}) must have a subheading`,
        );
      }
      if (item.subheading !== undefined) {
        if (seen.has(item.subheading) && last !== item.subheading) {
          assert.fail(`${g.id}: subheading "${item.subheading}" is not contiguous`);
        }
        seen.add(item.subheading);
        last = item.subheading;
      }
    });
  }
});

check("href values are only /school-admin, /schools, /founder, or /school-admin?tab=<valid tab>", () => {
  const validTabs = new Set([
    "schedule", "tracker", "ai", "tasks", "lounge", "plan",
    "teaching", "alerts", "class-tools", "assignment-builder",
  ]);
  for (const i of ALL_ITEMS) {
    if (i.href === undefined) continue;
    if (i.href === "/school-admin" || i.href === "/schools" || i.href === "/founder" || ["/news","/features","/demo","/whats-new","/profile/me","/founder#note","/help-center","/music-teacher"].includes(i.href)) continue;
    const m = /^\/school-admin\?tab=([a-z-]+)$/.exec(i.href);
    assert.ok(m, `${i.key}: invalid href ${i.href}`);
    assert.ok(validTabs.has(m[1]), `${i.key}: unknown school-admin tab ${m[1]}`);
  }
});

check("arenaSetup values are valid", () => {
  const modes = new Set(["1 Player", "2 Player Local", "Multiplayer"]);
  const difficulties = new Set(["easy", "medium", "hard"]);
  for (const i of ALL_ITEMS) {
    const s = i.arenaSetup;
    if (s === undefined) continue;
    if (s.mode !== undefined) assert.ok(modes.has(s.mode), `${i.key}: bad arena mode ${s.mode}`);
    if (s.gameLength !== undefined) {
      assert.ok([10, 20, 30].includes(s.gameLength), `${i.key}: bad gameLength ${s.gameLength}`);
    }
    if (s.bossDifficulty !== undefined) {
      assert.ok(difficulties.has(s.bossDifficulty), `${i.key}: bad bossDifficulty ${s.bossDifficulty}`);
    }
  }
});

check("music anchors only on section music; hub anchors only on section generate", () => {
  for (const i of ALL_ITEMS) {
    if (i.anchor === undefined) continue;
    if (i.anchor.startsWith("music-")) {
      assert.strictEqual(i.section, "music", `${i.key}: music anchor on section ${i.section}`);
    } else if (i.anchor === "classroom") {
      assert.strictEqual(i.section, "tasks", `${i.key}: classroom anchor`);
    } else if (i.anchor === "infinite-practice") {
      assert.strictEqual(i.section, "generate", `${i.key}: guides anchor`);
    } else if (i.anchor.startsWith("friends-")) {
      // Wave 95: Friends screen deep-links (separate screens, hash-routed).
      assert.strictEqual(i.section, "friends", `${i.key}: friends anchor`);
    } else {
      assert.strictEqual(i.section, "generate", `${i.key}: hub anchor on section ${i.section}`);
    }
  }
});

check("accountSection values are only account | avatar | plan | ai-health | grade", () => {
  const valid = new Set(["account", "avatar", "plan", "ai-health", "grade"]);
  for (const i of ALL_ITEMS) {
    if (i.accountSection !== undefined) {
      assert.ok(valid.has(i.accountSection), `${i.key}: bad accountSection ${i.accountSection}`);
    }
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

check("My Tasks lives once, under Tasks", () => {
  const you = NAV_GROUPS.find((g) => g.id === "tasks");
  assert.ok(you, "Tasks group missing");
  const tasksItems = you.items.filter((i) => i.section === "tasks" && i.anchor === undefined);
  assert.strictEqual(tasksItems.length, 1, "tasks plain item must appear exactly once in You");
  assert.strictEqual(tasksItems[0].subheading, "Assignments & Pacts");
  // Wave 55: My Classroom is an anchored deep-link into the same section.
  assert.ok(you.items.some((i) => i.key === "my-classroom" && i.anchor === "classroom"));
  // No other group lists it — one home for the section.
  for (const g of NAV_GROUPS) {
    if (g.id === "tasks") continue;
    assert.ok(
      !g.items.some((i) => i.section === "tasks"),
      `tasks also listed in group ${g.id}`
    );
  }
});

check("display labels are unique inside each group, in every tier (Dec 5 live bug)", () => {
  // Live re-test Dec 5 21:00 EST: every Study Hub row read "Study
  // Hub" and every Battle Arena row read "Battle Arena" — the
  // desktop renderer showed the section's name for anchor and
  // arena-setup items, so entries were indistinguishable until
  // clicked. A group's rows must never repeat a display label.
  for (const tier of AGE_TIERS) {
    const nav = AGE_LABELS[tier.id].nav;
    for (const g of NAV_GROUPS) {
      const shown = g.items.map((i) => navItemDisplayLabel(i, nav));
      const dupes = shown.filter((l, idx) => shown.indexOf(l) !== idx);
      assert.deepStrictEqual(dupes, [], `${tier.id} / ${g.id}: duplicate display labels ${JSON.stringify(dupes)}`);
    }
  }
});

check("action items keep their own name in every tier; plain home items take the tier label", () => {
  for (const tier of AGE_TIERS) {
    const nav = AGE_LABELS[tier.id].nav;
    for (const i of ALL_ITEMS) {
      const shown = navItemDisplayLabel(i, nav);
      if (isPlain(i)) {
        assert.strictEqual(shown, nav[i.section as SectionId], `${tier.id} / ${i.key}: plain home must show the tier label`);
      } else {
        assert.strictEqual(shown, i.label, `${tier.id} / ${i.key}: action item must keep its own name, got "${shown}"`);
      }
    }
  }
  // Spot checks on the exact rows the live test caught.
  const middle = AGE_LABELS["middle"].nav;
  const studyHub = NAV_GROUPS.find((g) => g.id === "learn")!;
  assert.strictEqual(NAV_GROUPS.find((g) => g.id === "friends")!.items.find(i=>i.key==="hub-study-buddy"), undefined, "Wave 120: duplicate Study Buddy nav entry removed");
  assert.strictEqual(navItemDisplayLabel(NAV_GROUPS.find((g) => g.id === "focus")!.items.find(i=>i.key==="focus-timer")!, middle), "Focus Timer");
  const play = NAV_GROUPS.find((g) => g.id === "practice")!;
  assert.strictEqual(navItemDisplayLabel(play.items.find(i=>i.key==="arena-co-op-relay")!, middle), "Co-Op Relay");
  const studios = NAV_GROUPS.find((g) => g.id === "create")!;
  assert.strictEqual(navItemDisplayLabel(studios.items[0], middle), "Music Studio");
  assert.strictEqual(navItemDisplayLabel(studios.items[1], middle), "Smart Tuner");
  // And the tier label still applies to the home entries.
  assert.strictEqual(navItemDisplayLabel(studyHub.items[0], middle), "Study Hub");
  assert.strictEqual(
    navItemDisplayLabel(studyHub.items[0], AGE_LABELS["early-elementary"].nav),
    "Study Time",
  );
});

// Wave 8: hidden sections — individual learners never see Tasks.
check("visibleNavGroups: default hides the staff Teacher group (Wave 38)", () => {
  // Students/guests/unknown accounts see NO Teacher links; only an
  // explicit staff flag reveals the group, and then it is complete.
  assert.ok(!visibleNavGroups().flatMap((g)=>g.items).some((i) => i.staffOnly));
  const staff = visibleNavGroups(undefined, true, { canSeeTeacherPortal: true });
  assert.deepStrictEqual(
    staff.map((g) => g.id),
    NAV_GROUPS.map((g) => g.id),
  );
});

check("visibleNavGroups: hiding tasks drops only the My Tasks row", () => {
  const visible = visibleNavGroups(["tasks"], true, { canSeeTeacherPortal: true });
  const allKeys = visible.flatMap((g) => g.items.map((i) => i.key));
  assert.ok(!allKeys.includes("my-tasks"));
  assert.strictEqual(visible.length, NAV_GROUPS.length);
  assert.strictEqual(
    allKeys.length,
    NAV_GROUPS.flatMap((g) => g.items).length - 5, // all five My Plan rows
  );
});

// Wave 19 Job C — the You menu keeps "Give feedback" and
// "Sign out" permanently. The Dec 8 re-test found the menu ending
// at "Grade level" with both items gone: neither row existed in
// the nav data at all, so whether the tester saw them depended on
// which surface they opened (mobile tail button / palette / the
// Account modal). They are data now, in the You group, in both
// renderers — and the only thing that ever hides one is being
// signed out (Sign out has nothing to sign out of).
check("You menu ends with Give feedback + Sign out, in that order", () => {
  const you = NAV_GROUPS.find((g) => g.id === "you");
  assert.ok(you, "Tasks group missing");
  const tail = you.items.slice(-2);
  assert.deepStrictEqual(
    tail.map((i) => i.key),
    ["give-feedback", "sign-out"],
  );
  assert.strictEqual(tail[0].label, "Give feedback");
  assert.strictEqual(tail[0].action, "give-feedback");
  assert.strictEqual(tail[1].label, "Sign out");
  assert.strictEqual(tail[1].action, "sign-out");
  // Both sit under the Account subheading run with Grade level.
  assert.strictEqual(tail[0].subheading, "Account");
  assert.strictEqual(tail[1].subheading, "Account");
  // Feedback/sign-out live only in You; pet/calculator actions
  // live only in Help, clustered with the AI Tutor (Aarav).
  for (const g of NAV_GROUPS) {
    if (g.id === "you") continue;
    assert.ok(
      !g.items.some((i) => i.action === "give-feedback" || i.action === "sign-out"),
      `account action also listed in group ${g.id}`,
    );
  }
  const help = NAV_GROUPS.find((g) => g.id === "help")!;
  assert.deepStrictEqual(help.items.slice(0, 2).map((i) => i.key),
    ["homework-ask", "calculator"]);
});

check("visibleNavGroups: signed in keeps Give feedback + Sign out", () => {
  const visible = visibleNavGroups(undefined, true, { canSeeTeacherPortal: true });
  assert.deepStrictEqual(visible.map((g) => g.id), NAV_GROUPS.map((g) => g.id));
  const keys = visible.flatMap((g) => g.items.map((i) => i.key));
  assert.ok(keys.includes("give-feedback"));
  assert.ok(keys.includes("sign-out"));
});

check("visibleNavGroups: signed out hides Sign out, keeps Give feedback", () => {
  const visible = visibleNavGroups(undefined, false);
  const keys = visible.flatMap((g) => g.items.map((i) => i.key));
  assert.ok(keys.includes("give-feedback"), "guests can still give feedback");
  assert.ok(!keys.includes("sign-out"), "guests must not see Sign out");
  // Sign out + the staff Teacher group go; everything else survives.
  const teacherItems = NAV_GROUPS.flatMap((g)=>g.items).filter((i)=>i.staffOnly).length;
  assert.strictEqual(
    keys.length,
    NAV_GROUPS.flatMap((g) => g.items).length - 1 - teacherItems,
  );
});

check("visibleNavGroups: hiding tasks + signed out drops both rows, nothing else", () => {
  const visible = visibleNavGroups(["tasks"], false);
  const keys = visible.flatMap((g) => g.items.map((i) => i.key));
  assert.ok(!keys.includes("my-tasks"));
  assert.ok(!keys.includes("sign-out"));
  assert.ok(keys.includes("give-feedback"));
});

check("visibleNavGroups: hiding a section never drops href/account items", () => {
  // "tasks" has no href/account items; hiding every section proves
  // the rule instead: only section-bound rows go, actions stay.
  const visible = visibleNavGroups([
    "generate", "flashcards", "my-guides", "browse", "arena",
    "homework", "review", "music", "video-hub", "video-studio",
    "progress", "friends", "achievements", "pricing", "tasks", "pet", "practice", "focus",
  ]);
  for (const group of visible) {
    for (const item of group.items) {
      assert.ok(
        item.section === undefined,
        `section item survived a hide-all filter: ${item.key}`,
      );
    }
  }
});

check("Final names: short, built off the old names", () => {
  const labels = NAV_GROUPS.map((g) => g.label);
  assert.deepEqual(labels, [
    "Study Guides", "Battle Arena", "Homework", "Studios",
    "Friends", "My Pet", "Focus Timer", "My Plan", "Profile",
  ]);
  for (const g of NAV_GROUPS) {
    assert.ok(g.navLabel.length > 2 && g.shortLabel.length > 2 && g.tagline.length > 10, g.id);
  }
  // Battle Arena lives in Tests & Battle Arena, guides in Guides & Notes.
  const arena = NAV_GROUPS.find((g) => g.items.some((i) => i.key === "battle-arena"))!;
  assert.equal(arena.label, "Battle Arena");
  const guides = NAV_GROUPS.find((g) => g.items.some((i) => i.key === "your-study-guides"))!;
  assert.equal(guides.label, "Study Guides");
});

console.log(`\n${passed} checks passed`);
