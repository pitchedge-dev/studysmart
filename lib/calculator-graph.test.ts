/**
 * Tests for the graphing maths in lib/calculator-graph.ts (Wave 11,
 * Job 2): the Graphing tab's equation normaliser, validator, sampler,
 * scaler and tick computation.
 *  - y = x^2 passes through (2, 4) and (-2, 4); y = sin(x) passes
 *    through (0, 0) and (π/2, 1) — real plotted points, not canned
 *    answers.
 *  - "y = x^2" and "2x+1" (the placeholder's own examples, which
 *    used to be accepted silently and plot nothing) normalise to
 *    plottable expressions.
 *  - An invalid expression is rejected with an honest message, never
 *    silently ignored and never a fake curve.
 *  - Axis/tick math: ticks are evenly spaced 1/2/5 × 10^n steps and
 *    include 0 when the range spans it; the scaler maps the view
 *    corners to the canvas corners.
 * Run: npx tsx lib/calculator-graph.test.ts
 * (No test runner in package.json; plain node:assert, no network, no DB.)
 */
import assert from "node:assert";
import {
  computeTicks,
  countPlotted,
  createScaler,
  insertImplicitMultiplication,
  normalizeEquation,
  samplePoints,
  validateGraphExpression,
} from "./calculator-graph";

function approx(a: number, b: number, tol = 1e-9): boolean {
  return Math.abs(a - b) <= tol;
}

/** y value of the sampled point nearest x (null if none plotted). */
function yAt(
  expr: string,
  x: number,
  xMin = -10,
  xMax = 10,
  steps = 400
): number | null {
  const pts = samplePoints(expr, xMin, xMax, steps, "rad");
  let best: { x: number; y: number | null } | null = null;
  for (const p of pts) {
    if (best === null || Math.abs(p.x - x) < Math.abs(best.x - x)) best = p;
  }
  return best?.y ?? null;
}

// --- y = x^2 passes through (2, 4) and (-2, 4) -----------------------
{
  const y2 = yAt("x^2", 2);
  assert.ok(y2 !== null && approx(y2, 4, 0.05), `x^2 at x=2 should be ~4, got ${y2}`);
  const yNeg2 = yAt("x^2", -2);
  assert.ok(yNeg2 !== null && approx(yNeg2, 4, 0.05), `x^2 at x=-2 should be ~4, got ${yNeg2}`);
  const y0 = yAt("x^2", 0);
  assert.ok(y0 !== null && approx(y0, 0, 0.05), `x^2 at x=0 should be ~0, got ${y0}`);
}

// --- y = sin(x) passes through (0, 0) and (π/2, 1) -------------------
{
  const y0 = yAt("sin(x)", 0);
  assert.ok(y0 !== null && approx(y0, 0, 0.02), `sin(x) at x=0 should be ~0, got ${y0}`);
  const yPi2 = yAt("sin(x)", Math.PI / 2);
  assert.ok(yPi2 !== null && approx(yPi2, 1, 0.02), `sin(x) at x=π/2 should be ~1, got ${yPi2}`);
  const yPi = yAt("sin(x)", Math.PI);
  assert.ok(yPi !== null && approx(yPi, 0, 0.02), `sin(x) at x=π should be ~0, got ${yPi}`);
}

// --- the placeholder's own examples now normalise and plot -----------
{
  // "y = x^2" used to be accepted silently and plot 0/401 points.
  const yEq = normalizeEquation("y = x^2");
  assert.equal(yEq.ok, true);
  if (yEq.ok) {
    assert.equal(yEq.expr, "x^2");
    assert.deepEqual(yEq.params, []);
    assert.equal(validateGraphExpression(yEq.expr).ok, true);
    const pts = samplePoints(yEq.expr, -10, 10, 400, "rad");
    assert.equal(countPlotted(pts), 401);
    assert.ok(approx(yAt(yEq.expr, 2) ?? NaN, 4, 0.05));
  }
  // "y = sin(x)" likewise.
  const ySin = normalizeEquation("y = sin(x)");
  assert.equal(ySin.ok, true);
  if (ySin.ok) {
    assert.equal(ySin.expr, "sin(x)");
    const pts = samplePoints(ySin.expr, -10, 10, 400, "rad");
    assert.equal(countPlotted(pts), 401);
  }
  // "2x+1" (implicit multiplication) used to pass validation and
  // then sample 0/401 points — a silently empty graph.
  const twoX = normalizeEquation("2x+1");
  assert.equal(twoX.ok, true);
  if (twoX.ok) {
    assert.equal(twoX.expr, "2*x+1");
    const pts = samplePoints(twoX.expr, -10, 10, 400, "rad");
    assert.equal(countPlotted(pts), 401);
    assert.ok(approx(yAt(twoX.expr, 2) ?? NaN, 5, 0.05));
  }
  // "f(x) = x^2" and spaced/capitalised "Y = X^2" also work.
  const fEq = normalizeEquation("f(x) = x^2");
  assert.equal(fEq.ok, true);
  if (fEq.ok) assert.equal(fEq.expr, "x^2");
  const capY = normalizeEquation("Y = X^2");
  assert.equal(capY.ok, true);
  if (capY.ok) assert.equal(capY.expr, "X^2");
}

// --- implicit multiplication ------------------------------------------
{
  assert.equal(insertImplicitMultiplication("2x+1"), "2*x+1");
  assert.equal(insertImplicitMultiplication("3sin(x)"), "3*sin(x)");
  assert.equal(insertImplicitMultiplication("x(x+1)"), "x*(x+1)");
  assert.equal(insertImplicitMultiplication("(x+1)(x-1)"), "(x+1)*(x-1)");
  assert.equal(insertImplicitMultiplication("2pi"), "2*pi");
  assert.equal(insertImplicitMultiplication("2*x+1"), "2*x+1");
  assert.equal(insertImplicitMultiplication("x^2"), "x^2");
  assert.equal(insertImplicitMultiplication("sin(x)cos(x)"), "sin(x)*cos(x)");
  assert.equal(insertImplicitMultiplication("a*x"), "a*x");
  assert.equal(insertImplicitMultiplication("ax"), "a*x");
  // Function names are never split: tan, sqrt, atan, asin, log…
  assert.equal(insertImplicitMultiplication("tan(x)"), "tan(x)");
  assert.equal(insertImplicitMultiplication("sqrt(x)"), "sqrt(x)");
  assert.equal(insertImplicitMultiplication("atan(x)"), "atan(x)");
  assert.equal(insertImplicitMultiplication("asin(x)"), "asin(x)");
  assert.equal(insertImplicitMultiplication("tanh(x)"), "tanh(x)");
  assert.equal(insertImplicitMultiplication("log(x)"), "log(x)");
  assert.equal(insertImplicitMultiplication("2tan(x)"), "2*tan(x)");
  assert.equal(insertImplicitMultiplication("x*sqrt(x)"), "x*sqrt(x)");
  // "pi" is the constant, never p times i.
  assert.equal(insertImplicitMultiplication("pi"), "pi");
  assert.equal(insertImplicitMultiplication("2pi"), "2*pi");
  assert.equal(insertImplicitMultiplication("x*pi"), "x*pi");
  // A parameter times a group or a function: a(x+1), a sin(x).
  assert.equal(insertImplicitMultiplication("a(x+1)"), "a*(x+1)");
  assert.equal(insertImplicitMultiplication("a sin(x)"), "a *sin(x)");
  // Scientific-notation-like 1e5 is left alone (it errors honestly
  // downstream) instead of silently becoming 1*e*5.
  assert.equal(insertImplicitMultiplication("1e5"), "1e5");
  assert.equal(insertImplicitMultiplication("2e"), "2*e");
  // A longer unknown word is NOT split into parameters: foo(x) stays
  // foo(x) so validation can report Unknown name "foo".
  assert.equal(insertImplicitMultiplication("foo(x)"), "foo(x)");
}

// --- invalid expressions are rejected honestly, never ignored ---------
{
  // Unknown function name.
  const foo = normalizeEquation("foo(x)");
  assert.equal(foo.ok, true); // normalises fine — validation rejects it
  if (foo.ok) {
    const v = validateGraphExpression(foo.expr);
    assert.equal(v.ok, false);
    if (!v.ok) assert.match(v.error, /Unknown name "foo"/);
  }
  // Missing operand.
  const dangling = validateGraphExpression("x^");
  assert.equal(dangling.ok, false);
  if (!dangling.ok) assert.match(dangling.error, /Missing operand/);
  // Mismatched brackets.
  const brackets = validateGraphExpression("sin(x");
  assert.equal(brackets.ok, false);
  if (!brackets.ok) assert.match(brackets.error, /Mismatched parentheses/);
  // Two-sided equation that is not "y = ...".
  const twoSided = normalizeEquation("x = 2");
  assert.equal(twoSided.ok, false);
  if (!twoSided.ok) assert.match(twoSided.error, /right-hand side/);
  // Empty input.
  const empty = normalizeEquation("   ");
  assert.equal(empty.ok, false);
  // And a rejected expression really plots nothing — the component
  // must not add it (0 plottable points is the old silent failure).
  const badPts = samplePoints("foo(x)", -10, 10, 400, "rad");
  assert.equal(countPlotted(badPts), 0);
}

// --- parameters still work (live sliders) ------------------------------
{
  const p = normalizeEquation("a*x");
  assert.equal(p.ok, true);
  if (p.ok) assert.deepEqual(p.params, ["a"]);
  assert.equal(validateGraphExpression("a*x").ok, true);
  const p2 = normalizeEquation("y = a*x + b");
  assert.equal(p2.ok, true);
  if (p2.ok) {
    assert.equal(p2.expr, "a*x + b");
    assert.deepEqual(p2.params, ["a", "b"]);
  }
}

// --- domain-only failures are real functions, not syntax errors -------
{
  // 1/x is undefined at 0 but plots everywhere else.
  assert.equal(validateGraphExpression("1/x").ok, true);
  const pts = samplePoints("1/x", -10, 10, 400, "rad");
  assert.equal(countPlotted(pts), 400);
  assert.ok(approx(yAt("1/x", 2) ?? NaN, 0.5, 0.05));
  // sqrt(x − 100) is only defined far right — valid syntax, and it
  // validates because the probes reach x = 150.
  assert.equal(validateGraphExpression("sqrt(x-100)").ok, true);
}

// --- axis / tick math ---------------------------------------------------
{
  const ticks = computeTicks(-10, 10);
  // Step 2 across [-10, 10]: -10, -8, …, 8, 10.
  assert.deepEqual(ticks, [-10, -8, -6, -4, -2, 0, 2, 4, 6, 8, 10]);
  // Ticks are evenly spaced, inside the range, and include 0.
  const ticks2 = computeTicks(-3, 7);
  assert.ok(ticks2.includes(0));
  assert.ok(ticks2.every((t) => t >= -3 && t <= 7));
  const step2 = ticks2[1] - ticks2[0];
  assert.ok(ticks2.every((t, i) => i === 0 || approx(t - ticks2[i - 1], step2, 1e-9)));
  // The step is always 1, 2, 5 or 10 × a power of ten.
  for (const [lo, hi] of [[-10, 10], [0, 3], [-0.4, 0.4], [0, 1000]] as const) {
    const ts = computeTicks(lo, hi);
    assert.ok(ts.length >= 2);
    const s = ts[1] - ts[0];
    const mantissa = s / Math.pow(10, Math.floor(Math.log10(s)));
    assert.ok([1, 2, 5, 10].some((m) => approx(mantissa, m, 1e-9)), `step ${s} for [${lo}, ${hi}]`);
  }
  // Degenerate range → no ticks, never a crash.
  assert.deepEqual(computeTicks(5, 5), []);
}

// --- scaler: view corners map to canvas corners ------------------------
{
  const s = createScaler({ xMin: -10, xMax: 10, yMin: -10, yMax: 10 }, 720, 420);
  assert.equal(s.toX(-10), 0);
  assert.equal(s.toX(10), 720);
  assert.equal(s.toX(0), 360);
  assert.equal(s.toY(10), 0);
  assert.equal(s.toY(-10), 420);
  assert.equal(s.toY(0), 210);
  // (2, 4) on a 720×420 canvas over [-10,10]² lands at (432, 126).
  assert.ok(approx(s.toX(2), 432));
  assert.ok(approx(s.toY(4), 126));
  // Round trip.
  assert.ok(approx(s.fromX(s.toX(3.5)), 3.5));
  assert.ok(approx(s.fromY(s.toY(-2.5)), -2.5));
  // Panned/zoomed view still maps its own corners to the corners.
  const s2 = createScaler({ xMin: 0, xMax: 5, yMin: 0, yMax: 2 }, 500, 200);
  assert.equal(s2.toX(0), 0);
  assert.equal(s2.toX(5), 500);
  assert.equal(s2.toY(2), 0);
  assert.equal(s2.toY(0), 200);
}

// --- GraphTab render pipeline: sampled points land on the canvas --
// The canvas loop in components/Calculator.tsx (GraphTab) does
// exactly this: samplePoints → createScaler → toX/toY per point,
// skipping nulls (gaps) and points far outside the y range. These
// checks prove that pipeline puts a real curve inside the canvas
// instead of drawing nothing or drawing off-screen.
{
  const view = { xMin: -10, xMax: 10, yMin: -10, yMax: 10 };
  const s = createScaler(view, 720, 420);
  // y = x^2: every sampled point whose y is inside the visible
  // y range maps inside the 720×420 canvas.
  const parabola = samplePoints("x^2", -10, 10, 400, "rad");
  assert.equal(countPlotted(parabola), 401);
  let minPxY = Infinity;
  let maxPxY = -Infinity;
  for (const p of parabola) {
    if (p.y === null || p.y < -10 || p.y > 10) continue;
    const px = s.toX(p.x);
    const py = s.toY(p.y);
    assert.ok(px >= 0 && px <= 720, `x^2 pixel x ${px} outside canvas`);
    assert.ok(py >= 0 && py <= 420, `x^2 pixel y ${py} outside canvas`);
    minPxY = Math.min(minPxY, py);
    maxPxY = Math.max(maxPxY, py);
  }
  // The parabola opens upward in maths, so on screen its vertex
  // (pixel y = 210, the middle) sits below its visible ends
  // (pixel y ≈ 0, the top): the curve visibly rises toward both
  // edges of the view.
  assert.ok(minPxY < 5, `parabola top pixel should be near 0, got ${minPxY}`);
  assert.ok(approx(maxPxY, 210, 1), `parabola vertex pixel should be ~210, got ${maxPxY}`);
  // The vertex pixel is the point nearest x = 0: (360, 210).
  const vertex = parabola.reduce((best, p) =>
    Math.abs(p.x) < Math.abs(best.x) ? p : best
  );
  assert.ok(vertex.y !== null);
  if (vertex.y !== null) {
    assert.ok(approx(s.toX(vertex.x), 360, 1));
    assert.ok(approx(s.toY(vertex.y), 210, 1));
  }
  // y = 1/x: the sampler leaves a null at the discontinuity, so
  // the canvas loop lifts the pen there instead of drawing a
  // vertical line across the gap — 400 of 401 points plotted.
  const hyperbola = samplePoints("1/x", -10, 10, 400, "rad");
  assert.equal(countPlotted(hyperbola), 400);
  assert.ok(hyperbola.some((p) => p.y === null));
  // Points on either side of the gap still land inside the canvas.
  for (const p of hyperbola) {
    if (p.y === null || p.y < -10 || p.y > 10) continue;
    const py = s.toY(p.y);
    assert.ok(py >= 0 && py <= 420);
  }
}

console.log("calculator-graph.test.ts: all graphing tests passed");
