import assert from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// Weekly audit 2026-12-20 fix pins (live-verified defects).
const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

// Upgrade pages: body text in Inter, not Plus Jakarta Sans (word
// spacing collapsed visually in Plus Jakarta body text on
// /upgrade-family + /upgrade-scholar; headings keep Plus Jakarta
// via the global h1/h2/h3 rule).
for (const f of [
  "components/UpgradeFamilyClient.tsx",
  "components/UpgradeFamilySuccessClient.tsx",
  "components/UpgradeScholarClient.tsx",
]) {
  const src = read(f);
  assert(
    src.includes('fontFamily: "Inter, system-ui, sans-serif"'),
    `${f} body font must be Inter`,
  );
  assert(
    !src.includes("'Plus Jakarta Sans', Inter"),
    `${f} must not set Plus Jakarta as the page body font`,
  );
}

// /import mounts the bookmarklet panel (the page told users to drag
// a pill that was not on the page).
const importPage = read("app/import/page.tsx");
assert(
  importPage.includes('import BookmarkletPanel from "@/components/BookmarkletPanel"'),
  "/import must import BookmarkletPanel",
);
assert(importPage.includes("<BookmarkletPanel />"), "/import must render BookmarkletPanel");

// Portal gates offer a sign-in path (were dead ends signed out).
for (const f of ["app/school-admin/page.tsx", "app/school-admin/tech/page.tsx"]) {
  assert(
    read(f).includes("Go to the Study Hub to sign in"),
    `${f} gate must link to the Study Hub to sign in`,
  );
}

// Pricing allowances pluralize ("1 video preview left", not "previews").
const pricing = read("components/UpgradePricingClient.tsx");
assert(
  pricing.includes('unit.replace(/s$/, "")'),
  "pricing cell must singularize the unit when the count is 1",
);

// AI health table scrolls horizontally instead of clipping in the modal.
const health = read("components/AiHealthStatus.tsx");
assert(health.includes('overflowX: "auto"'), "AI health table wrapper must scroll");
assert(health.includes("minWidth: 420"), "AI health table needs a min width");

console.log("weeklyAudit20261220 tests pass");
