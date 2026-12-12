/**
 * Tests for the unlisted /schools-partner page (Dec 5, full Stripe
 * spec): the page must carry the noindex/nofollow robots meta, the
 * demo VIDEO_URL must be EMPTY (the video does not exist yet — never
 * invent a URL or fake a player), and the page must NOT be linked
 * from the main nav or footer (direct link / QR only).
 *
 * These are source-level assertions (no browser in this harness):
 * they read the page source and the nav/footer sources and check the
 * exact strings. A live browser re-test still needs to open the
 * page and confirm it renders and the three forms submit.
 * Run: npx tsc lib/schoolsPartner.test.ts --outDir /tmp/schoolsPartner-test \
 *        --module commonjs --target es2020 --esModuleInterop --skipLibCheck \
 *        && node /tmp/schoolsPartner-test/schoolsPartner.test.js
 * (Plain node:assert, no network, no DB.)
 */
import assert from "node:assert";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd(); // run from the worktree root (see header)
const pagePath = join(ROOT, "app", "schools-partner", "page.tsx");
const formsPath = join(ROOT, "components", "SchoolsPartnerForms.tsx");

assert.ok(existsSync(pagePath), "/schools-partner page must exist");
assert.ok(existsSync(formsPath), "SchoolsPartnerForms must exist");

const pageSource = readFileSync(pagePath, "utf8");
const formsSource = readFileSync(formsPath, "utf8");

// Noindex + nofollow: the page is unlisted.
assert.match(
  pageSource,
  /robots:\s*"noindex,\s*nofollow"/,
  "page metadata must carry robots noindex, nofollow"
);

// The demo video exists (recorded Dec 12 2026, dd481e5): VIDEO_URL
// points at the real hosted file, with chapters + pilot/founding
// buttons; the honest placeholder remains only as the empty branch.
assert.match(
  pageSource,
  /const VIDEO_URL = "\/walkthrough\.mp4"/,
  "VIDEO_URL must point at the real recorded walkthrough"
);
assert.match(
  pageSource,
  /being recorded and will\s+appear here soon/,
  "placeholder line must say plainly the video is coming"
);
assert.ok(
  !/youtube\.com|youtu\.be|vimeo\.com|https?:\/\/\S*\.mp4/.test(pageSource),
  "no invented video URL anywhere in the page"
);

// The header comment documents WHY the copy is honest, so the
// "never claim" checks run on the rendered JSX only (after the
// component definition), not on the comment block.
const renderedJsx = pageSource.slice(
  pageSource.indexOf("export default async function")
);
assert.match(renderedJsx, /tab exits logged/);
assert.ok(!/locks the tab/i.test(renderedJsx), "must not claim the tab is locked");
assert.match(renderedJsx, /import your master schedule/);
assert.ok(!/auto-synced/i.test(renderedJsx), "must not claim auto-synced schedules");
assert.match(renderedJsx, /run locally in the\s+browser/);
assert.match(renderedJsx, /designed to be COPPA\/FERPA-friendly/);
assert.ok(!/COPPA certified|FERPA certified/i.test(renderedJsx));

// The three ways to start are all present in the forms component.
assert.match(formsSource, /Activate my pilot/);
assert.match(formsSource, /Continue to checkout/);
assert.match(formsSource, /Send my purchase-order request/);
// The PO form never claims payment was received.
assert.match(formsSource, /No payment has been made/);
assert.match(formsSource, /only saves your request/);
// The pilot form says plainly only the school's admin can redeem.
assert.match(formsSource, /only your school's admin can redeem/i);
// The license form collects name + domains before checkout.
assert.match(formsSource, /schoolName/);
assert.match(formsSource, /domains/);
assert.match(formsSource, /plan: "school"/);

// NOT linked from the main nav or footer: no nav/footer file may
// contain a link to /schools-partner. (The page is reachable by
// direct link / QR only.)
const navFooterFiles = [
  join(ROOT, "app", "page.tsx"),
  join(ROOT, "app", "layout.tsx"),
];
for (const file of navFooterFiles) {
  if (!existsSync(file)) continue;
  const source = readFileSync(file, "utf8");
  assert.ok(
    !source.includes("/schools-partner"),
    `${file} must not link to /schools-partner`
  );
}

console.log("schoolsPartner.test.ts: all assertions passed");
