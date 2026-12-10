/**
 * Lab Report & Science Fair Graph Builder maths (Wave 34, Job B) —
 * pure functions, no DOM, no network, unit-testable without a browser.
 *
 * This is the code behind the Lab Graph Builder's canvas plotter in
 * components/HomeworkSubTools.tsx (LabGraphTool). It owns:
 *  - parsing the pasted data table (one "x, y" pair per line) into
 *    points, skipping blank and unreadable lines honestly,
 *  - the data → canvas-pixel mapping (axes, margins, bounds),
 *  - the bar-chart rectangle geometry and the line-of-best-fit
 *    pixel endpoints.
 *
 * The React component only draws with these helpers — it holds no
 * plotting maths of its own. That matters: before this file the
 * component's draw() only ran when the student clicked "Draw graph",
 * so opening the tool showed a blank white canvas next to
 * pre-filled data — it looked like plotting was broken. The
 * component now draws on mount and whenever the data or chart kind
 * changes, using exactly the mapping tested here.
 */

import { lineOfBestFit } from "./calculator";

/** One parsed data point. */
export type LabPoint = { x: number; y: number };

/** Pixel mapping for a Lab Graph canvas of width × height. */
export type LabGraphLayout = {
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  /** Data x → canvas pixel x. */
  toX: (x: number) => number;
  /** Data y → canvas pixel y. */
  toY: (y: number) => number;
  /** Pixel y of the x-axis (y = 0, or the bottom edge when all y > 0). */
  axisY: number;
};

/** Canvas size the Lab Graph Builder draws into. */
export const LAB_GRAPH_WIDTH = 560;
export const LAB_GRAPH_HEIGHT = 360;

/**
 * Parse a pasted data table: one "x, y" pair per line, comma or
 * whitespace separated. Blank lines and unreadable lines are skipped
 * (the component reports how many points actually plotted, so a
 * skipped line is visible, never silently invented).
 */
export function parseDataTable(input: string): LabPoint[] {
  return input
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const [x, y] = l.split(/[,\s]+/).map(Number);
      return { x, y };
    })
    .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
}

/**
 * Data bounds + pixel mapping for the given points on a width ×
 * height canvas. Margins match the component's axes: 40px left,
 * 10px right, 10px top, 30px bottom. The y range always includes 0
 * so the x-axis is visible. Returns null when there is nothing to
 * plot. A zero-width or zero-height data range is guarded (1e-9) so
 * the mapping stays finite instead of dividing by zero.
 */
export function computeLabGraphLayout(
  points: LabPoint[],
  width: number = LAB_GRAPH_WIDTH,
  height: number = LAB_GRAPH_HEIGHT
): LabGraphLayout | null {
  if (points.length === 0) return null;
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const xMin = Math.min(...xs);
  const xMax = Math.max(...xs);
  const yMin = Math.min(0, ...ys);
  const yMax = Math.max(...ys);
  const toX = (x: number) =>
    40 + ((x - xMin) / Math.max(1e-9, xMax - xMin)) * (width - 60);
  const toY = (y: number) =>
    height - 30 - ((y - yMin) / Math.max(1e-9, yMax - yMin)) * (height - 50);
  // The x-axis is where y = 0 actually is — not the bottom edge.
  // When every y is ≥ 0 that is the bottom edge (height − 30), but
  // with negative data y = 0 sits higher, and drawing the axis at
  // the bottom would put negative points on the wrong side of it
  // and give their bars zero height.
  return { xMin, xMax, yMin, yMax, toX, toY, axisY: toY(0) };
}

/**
 * Bar-chart rectangles for the points: one bar per point, centred on
 * its x pixel, standing on the x-axis (axisY). Width is capped at
 * 40px. A negative value hangs below the axis: the rectangle spans
 * exactly between the point's pixel and the axis, so its height is
 * always ≥ 0 and a negative bar is visible instead of zero-height.
 */
export function labGraphBarRects(
  points: LabPoint[],
  layout: LabGraphLayout,
  width: number = LAB_GRAPH_WIDTH
): Array<{ x: number; y: number; w: number; h: number }> {
  const bw = Math.min(40, (width - 60) / points.length / 2);
  return points.map((p) => {
    const top = Math.min(layout.toY(p.y), layout.axisY);
    return {
      x: layout.toX(p.x) - bw / 2,
      y: top,
      w: bw,
      h: Math.abs(layout.axisY - layout.toY(p.y)),
    };
  });
}

/**
 * Pixel endpoints of the least-squares line of best fit, spanning
 * the plotted x range — the red dashed line the component draws.
 * Null when fewer than 2 points or all x are equal (no fit exists).
 */
export function labGraphFitEndpoints(
  points: LabPoint[],
  layout: LabGraphLayout
): { x1: number; y1: number; x2: number; y2: number } | null {
  const fit = lineOfBestFit(points);
  if (!fit) return null;
  return {
    x1: layout.toX(layout.xMin),
    y1: layout.toY(fit.slope * layout.xMin + fit.intercept),
    x2: layout.toX(layout.xMax),
    y2: layout.toY(fit.slope * layout.xMax + fit.intercept),
  };
}
