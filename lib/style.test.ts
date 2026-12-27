/** Wave 96 custom accent derivation. Run: npx tsx lib/style.test.ts */
import assert from "node:assert";
import { deriveBrandScale, hexToHsl, isHexColor, BRAND_STOPS } from "./customAccent";

assert.equal(isHexColor("#7c3aed"), true);
assert.equal(isHexColor("7c3aed"), false);
assert.equal(isHexColor("#fff"), false);
assert.equal(isHexColor(null), false);

const purple = hexToHsl("#7c3aed");
assert.ok(purple.h > 250 && purple.h < 275, `hue ${purple.h}`);
assert.ok(purple.s > 0.7);

for (const hex of ["#e11d48", "#059669", "#0284c7", "#d97706", "#475569", "#000000", "#ffffff"]) {
  const scale = deriveBrandScale(hex);
  assert.equal(Object.keys(scale).length, BRAND_STOPS.length, hex);
  for (const [stop] of BRAND_STOPS) {
    const triplet = scale[`--brand-${stop}`];
    const parts = triplet.split(" ").map(Number);
    assert.equal(parts.length, 3, `${hex} ${stop}`);
    for (const v of parts) assert.ok(v >= 0 && v <= 255, `${hex} ${stop} ${v}`);
  }
  // Lightness ramp: 50 is lightest, 950 darkest (channel sum).
  const sum = (t: string) => t.split(" ").map(Number).reduce((a, b) => a + b, 0);
  assert.ok(sum(scale["--brand-50"]) > sum(scale["--brand-500"]), hex);
  assert.ok(sum(scale["--brand-500"]) > sum(scale["--brand-950"]), hex);
}

// Pure red stays red-dominant at 600.
const red = deriveBrandScale("#ff0000")["--brand-600"].split(" ").map(Number);
assert.ok(red[0] > red[1] && red[0] > red[2]);

console.log("style.test.ts PASS");
