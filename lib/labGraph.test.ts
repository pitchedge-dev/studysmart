/**
 * Tests for the Lab Graph Builder maths in lib/labGraph.ts (Wave 34,
 * Job B): the data-table parser, the data → canvas-pixel mapping,
 * bar geometry and line-of-best-fit endpoints that
 * components/HomeworkSubTools.tsx (LabGraphTool) draws with.
 *  - The tool's own default data parses to 5 real points and maps
 *    onto the 560×360 canvas inside its bounds — the exact mapping
 *    the canvas loop uses, so a plotted point lands where the data
 *    says it should.
 *  - The best-fit line for that data slopes up (pixel y falls as x
 *    grows) and its endpoints stay inside the canvas.
 *  - Bars stand on the x-axis with heights proportional to y.
 *  - Empty / single-point / all-same-x input never crashes the
 *    mapping (finite pixels, or null layout when nothing plots).
 * Run: npx tsx lib/labGraph.test.ts
 * (No test runner in package.json; plain node:assert, no network, no DB.)
 */
import assert from "node:assert";
import {
  computeLabGraphLayout,
  LAB_GRAPH_HEIGHT,
  LAB_GRAPH_WIDTH,
  labGraphBarRects,
  labGraphFitEndpoints,
  parseDataTable,
} from "./labGraph";

/** The Lab Graph Builder's own pre-filled default data. */
const DEFAULT_DATA = "0, 0\n1, 2.1\n2, 3.9\n3, 6.2\n4, 8.1";

function approx(a: number, b: number, tol = 1e-9): boolean {
  return Math.abs(a - b) <= tol;
}

// --- parsing: the default data becomes 5 real points ------------------
{
  const pts = parseDataTable(DEFAULT_DATA);
  assert.deepEqual(pts, [
    { x: 0, y: 0 },
    { x: 1, y: 2.1 },
    { x: 2, y: 3.9 },
    { x: 3, y: 6.2 },
    { x: 4, y: 8.1 },
  ]);
  // Space-separated pairs and blank lines work the same way.
  assert.deepEqual(parseDataTable("1 2\n\n3 4\n"), [
    { x: 1, y: 2 },
    { x: 3, y: 4 },
  ]);
  // Unreadable lines are skipped, never invented as (0, 0) or NaN.
  assert.deepEqual(parseDataTable("1, 2\nfoo, bar\n3, 4"), [
    { x: 1, y: 2 },
    { x: 3, y: 4 },
  ]);
  assert.deepEqual(parseDataTable("1\n2, 3"), [{ x: 2, y: 3 }]);
  assert.deepEqual(parseDataTable(""), []);
  assert.deepEqual(parseDataTable("   \n\n  "), []);
}

// --- layout: the default data maps inside the 560×360 canvas ---------
{
  const pts = parseDataTable(DEFAULT_DATA);
  const layout = computeLabGraphLayout(pts);
  assert.ok(layout !== null);
  if (layout) {
    assert.equal(LAB_GRAPH_WIDTH, 560);
    assert.equal(LAB_GRAPH_HEIGHT, 360);
    assert.equal(layout.xMin, 0);
    assert.equal(layout.xMax, 4);
    assert.equal(layout.yMin, 0);
    assert.equal(layout.yMax, 8.1);
    // Left/right margins: x = 0 lands at px 40, x = 4 at px 540
    // (40px left margin + 500px plot width, 10px right margin).
    assert.ok(approx(layout.toX(0), 40));
    assert.ok(approx(layout.toX(4), 540));
    // Bottom/top margins: y = 0 lands on the axis (px 330), the
    // max y lands 20px from the top (axis at 330, plot height 310).
    assert.ok(approx(layout.toY(0), 330));
    assert.equal(layout.axisY, 330);
    assert.ok(approx(layout.toY(8.1), 20));
    // A real plotted point lands inside the canvas, between the
    // axes: (2, 3.9) → (290, ~180.7).
    const px = layout.toX(2);
    const py = layout.toY(3.9);
    assert.ok(approx(px, 290));
    assert.ok(py > 20 && py < 330, `point (2, 3.9) pixel y should be inside the plot area, got ${py}`);
    // Every parsed point maps inside the canvas.
    for (const p of pts) {
      const x = layout.toX(p.x);
      const y = layout.toY(p.y);
      assert.ok(x >= 0 && x <= 560, `toX(${p.x}) = ${x} outside canvas`);
      assert.ok(y >= 0 && y <= 360, `toY(${p.y}) = ${y} outside canvas`);
    }
  }
}

// --- best-fit line: rises with the data, endpoints inside canvas -----
{
  const pts = parseDataTable(DEFAULT_DATA);
  const layout = computeLabGraphLayout(pts);
  assert.ok(layout !== null);
  if (layout) {
    const fit = labGraphFitEndpoints(pts, layout);
    assert.ok(fit !== null);
    if (fit) {
      // Spans the plotted x range.
      assert.ok(approx(fit.x1, 40));
      assert.ok(approx(fit.x2, 540));
      // Data rises with x, so the line's pixel y falls left→right.
      assert.ok(fit.y2 < fit.y1, `fit line should rise: y1=${fit.y1} y2=${fit.y2}`);
      for (const v of [fit.x1, fit.y1, fit.x2, fit.y2]) {
        assert.ok(Number.isFinite(v));
      }
      assert.ok(fit.y1 >= 0 && fit.y1 <= 360);
      assert.ok(fit.y2 >= 0 && fit.y2 <= 360);
    }
  }
  // Perfectly linear data: the fit passes through the points.
  const linear = parseDataTable("0, 0\n1, 2\n2, 4\n3, 6");
  const linLayout = computeLabGraphLayout(linear);
  assert.ok(linLayout !== null);
  if (linLayout) {
    const fit = labGraphFitEndpoints(linear, linLayout);
    assert.ok(fit !== null);
    if (fit) {
      // Fit endpoints sit on the plotted points' pixels.
      assert.ok(approx(fit.y1, linLayout.toY(0)));
      assert.ok(approx(fit.y2, linLayout.toY(6)));
    }
  }
}

// --- bars: stand on the axis, heights proportional to y ---------------
{
  const pts = parseDataTable(DEFAULT_DATA);
  const layout = computeLabGraphLayout(pts);
  assert.ok(layout !== null);
  if (layout) {
    const bars = labGraphBarRects(pts, layout);
    assert.equal(bars.length, 5);
    // Equal widths, centred on each point's x pixel, in x order.
    const w = bars[0].w;
    assert.ok(w > 0 && w <= 40);
    assert.ok(bars.every((b) => approx(b.w, w)));
    for (let i = 0; i < bars.length; i++) {
      assert.ok(approx(bars[i].x + bars[i].w / 2, layout.toX(pts[i].x)));
      // Each bar spans exactly between its point's pixel and the
      // axis: base on the axis, top at the point's pixel y.
      assert.ok(approx(bars[i].y, layout.toY(pts[i].y)));
      assert.ok(approx(bars[i].y + bars[i].h, layout.axisY));
    }
    // Heights grow with y: the tallest bar is the last point's.
    assert.ok(bars[4].h > bars[3].h && bars[3].h > bars[2].h);
    // The y = 0 point has a zero-height bar, not a phantom bar.
    assert.ok(approx(bars[0].h, 0));
  }
}

// --- degenerate input never crashes the mapping ------------------------
{
  // Nothing to plot → null layout, no fit, no bars.
  assert.equal(computeLabGraphLayout([]), null);
  assert.equal(computeLabGraphLayout(parseDataTable("nope\nalsono")), null);
  // One point: a finite mapping, but no line of best fit.
  const one = parseDataTable("2, 3");
  const oneLayout = computeLabGraphLayout(one);
  assert.ok(oneLayout !== null);
  if (oneLayout) {
    assert.ok(Number.isFinite(oneLayout.toX(2)));
    assert.ok(Number.isFinite(oneLayout.toY(3)));
    assert.equal(labGraphFitEndpoints(one, oneLayout), null);
    assert.equal(labGraphBarRects(one, oneLayout).length, 1);
  }
  // All x equal: no fit (denominator 0), but pixels stay finite.
  const sameX = parseDataTable("1, 2\n1, 5\n1, 3");
  const sameLayout = computeLabGraphLayout(sameX);
  assert.ok(sameLayout !== null);
  if (sameLayout) {
    assert.ok(Number.isFinite(sameLayout.toX(1)));
    assert.equal(labGraphFitEndpoints(sameX, sameLayout), null);
  }
  // Negative y: the range includes 0, the axis sits at y = 0
  // (not the bottom edge), and the negative bar hangs below it.
  const neg = parseDataTable("0, -2\n1, 3");
  const negLayout = computeLabGraphLayout(neg);
  assert.ok(negLayout !== null);
  if (negLayout) {
    assert.equal(negLayout.yMin, -2);
    assert.ok(negLayout.toY(-2) > negLayout.axisY, "negative point plots below the axis");
    assert.ok(approx(negLayout.axisY, negLayout.toY(0)), "axis is where y = 0 is");
    assert.ok(negLayout.axisY > 20 && negLayout.axisY < 330, "axis sits inside the plot area");
    const bars = labGraphBarRects(neg, negLayout);
    // Negative bar hangs below the axis (visible, not zero-height);
    // positive bar stands on it.
    assert.ok(bars[0].h > 0, "negative bar has real height");
    assert.ok(approx(bars[0].y, negLayout.axisY));
    assert.ok(bars[1].h > 0);
    assert.ok(approx(bars[1].y + bars[1].h, negLayout.axisY));
  }
}

console.log("labGraph.test.ts: all Lab Graph Builder tests passed");
