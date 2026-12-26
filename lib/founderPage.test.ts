/**
 * Wave 77 — founder page discoverability. Aarav: "I have no clue
 * what you've done about the founders page. It's like nowhere to
 * be found." These checks pin every entry point so it can't get
 * buried again: nav, hub directory, changelog, account quick links
 * data, and the site footer columns.
 * Run: npx tsx lib/founderPage.test.ts
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { NAV_GROUPS } from "./navGroups";
import { HUB_GROUPS, filterHub } from "./hubDirectory";
import { CHANGELOG_ENTRIES } from "./changelog";

const navItems = NAV_GROUPS.flatMap((g) => g.items);
const founderNav = navItems.filter((i) => i.href === "/founder");
assert.ok(founderNav.length >= 2, "nav has About + Talk to the Founder");
assert.ok(
  founderNav.some((i) => i.label === "About the Founder"),
  "nav label is 'About the Founder'",
);

const hubItems = HUB_GROUPS.flatMap((g) => g.items);
assert.ok(
  hubItems.some((i) => i.href === "/founder"),
  "hub directory lists the founder page",
);
assert.ok(
  filterHub("founder").some((g) => g.items.some((i) => i.href === "/founder")),
  "searching 'founder' in the directory finds it",
);
assert.ok(
  filterHub("aarav").some((g) => g.items.some((i) => i.href === "/founder")),
  "searching 'aarav' in the directory finds it",
);

assert.ok(
  CHANGELOG_ENTRIES.some((e) => e.href === "/founder"),
  "What's New links to the founder page",
);

// Footer + homepage strip + account tile live in components; pin the
// hrefs in source so a refactor can't silently drop them.
for (const [file, needle] of [
  ["components/SiteFooter.tsx", '"/founder"'],
  ["components/SiteFooter.tsx", '"/founder#note"'],
  ["components/GrandHero.tsx", 'href="/founder"'],
  ["components/AccountQuickLinks.tsx", '"/founder"'],
  ["app/layout.tsx", "SiteFooter"],
  ["app/founder/page.tsx", 'id="note"'],
  ["app/founder/page.tsx", 'href="/demo"'],
  ["app/founder/page.tsx", 'href="/whats-new"'],
] as const) {
  const src = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
  assert.ok(src.includes(needle), `${file} contains ${needle}`);
}

console.log("founderPage.test.ts PASS");
