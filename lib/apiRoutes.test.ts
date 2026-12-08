/**
 * Route-manifest test (Wave 16 Job B, Dec 8 2026):
 *  - every literal "/api/..." URL the client calls via authedFetch
 *    or fetch must have a matching app/api/.../route.ts file.
 *
 * This is the regression test for the Scholar redeem bug: the POST
 * handler lived in app/api/scholar-code/route.ts (serving only
 * /api/scholar-code) while both clients POSTed to
 * /api/scholar-code/redeem, so every redeem hit a Next.js 404 and
 * the clients silently collapsed it into the generic failure
 * message. No test caught it because nothing asserted the URL
 * had a route.
 * Run: npx tsx lib/apiRoutes.test.ts
 * (Plain node:assert, filesystem only, no network.)
 */
import assert from "node:assert";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(__dirname, "..");
const SRC_DIRS = ["app", "components", "lib"];
const CALL_RE = /(?:authedFetch|fetch)\(\s*"(\/api\/[a-z0-9/_-]+)"/g;

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(entry) && !/\.test\.(ts|tsx)$/.test(entry)) out.push(p);
  }
  return out;
}

const urls = new Set<string>();
for (const d of SRC_DIRS) {
  for (const file of walk(join(ROOT, d))) {
    const src = readFileSync(file, "utf8");
    for (const m of src.matchAll(CALL_RE)) urls.add(m[1]);
  }
}

assert.ok(urls.size > 0, "expected to find at least one /api call");

const missing: string[] = [];
for (const url of [...urls].sort()) {
  const routeFile = join(ROOT, "app", url.slice(1), "route.ts");
  if (!existsSync(routeFile)) missing.push(`${url} -> ${routeFile}`);
}

// The Scholar redeem URL is the known regression — pin it explicitly
// so a future move of the handler fails loudly here first.
assert.ok(
  existsSync(join(ROOT, "app/api/scholar-code/redeem/route.ts")),
  "app/api/scholar-code/redeem/route.ts must exist (clients POST there)"
);

assert.deepEqual(
  missing,
  [],
  `client calls /api URLs with no route file:\n${missing.join("\n")}`
);

console.log(`apiRoutes.test: ${urls.size} /api URLs, all have route files — OK`);
