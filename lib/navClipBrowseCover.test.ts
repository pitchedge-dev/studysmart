import assert from "node:assert";
import { readFileSync } from "node:fs";
const nav = readFileSync("components/SectionNav.tsx", "utf8");
// overflow-x:auto forces overflow-y:auto and clips absolute dropdown panels
assert.ok(!nav.includes("overflow-x-auto"), "nav row must not clip panels");
assert.ok(nav.includes("overflow-visible"), "nav overflow visible");
assert.ok(nav.includes("z-[70]"), "panel above header/ticker");
assert.ok(nav.includes("right-0"), "right-edge panels align right");
const browse = readFileSync("components/Browse.tsx", "utf8");
assert.ok(browse.includes("generateItemCover"), "Browse generated cover fallback");
assert.ok(browse.includes("row.cover_image_url"), "Browse stored cover first");
assert.ok(!browse.includes('row.kind !== "game" && coverImageOf'), "games also get covers");
console.log("navClipBrowseCover: all checks pass");
