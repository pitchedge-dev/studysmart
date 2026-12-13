"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Calculator as CalculatorIcon,
  Download,
  FunctionSquare,
  Grid2x2,
  Grid3X3,
  Sigma,
  Spline,
  Table2,
  Trash2,
} from "lucide-react";
import { recordBinderItem } from "@/lib/binderItems";
import {
  decimalToFraction,
  describeData,
  evaluateExpression,
  findIntersections,
  formatNumber,
  fractionToString,
  lineOfBestFit,
  matrixAdd,
  matrixDeterminant,
  matrixInverse,
  matrixMultiply,
  solveLinearSystem,
  solveQuadratic,
  solveTriangle,
  type AngleMode,
  type Matrix,
} from "@/lib/calculator";
import {
  computeTicks,
  countPlotted,
  createScaler,
  normalizeEquation,
  samplePoints,
  substituteParameters,
  validateGraphExpression,
} from "@/lib/calculator-graph";
import { convertUnits, UNIT_TABLE, type UnitCategory } from "@/lib/sightReading";

export type CalculatorPermission = "full" | "scientific" | "none";

const GRAPH_COLORS = ["#2563eb", "#dc2626", "#059669", "#d97706"];
const GRAPH_X_MIN = -10;
const GRAPH_X_MAX = 10;

type GraphEquation = {
  id: number;
  expr: string;
  color: string;
  params: Record<string, number>;
};

type HistoryEntry = { expr: string; result: string; value: number };

/** Find x-intercepts, y-intercept and local extrema of sampled points. */
function keyPoints(pts: Array<{ x: number; y: number | null }>, expr: string): string[] {
  const out: string[] = [];
  const clean = pts.filter((p) => p.y !== null) as Array<{ x: number; y: number }>;
  if (clean.length === 0) return out;
  for (let i = 1; i < clean.length; i++) {
    const a = clean[i - 1];
    const b = clean[i];
    if (a.y === 0) out.push(`x-intercept at (${formatNumber(a.x)}, 0)`);
    else if (a.y * b.y < 0) {
      const t = Math.abs(a.y) / (Math.abs(a.y) + Math.abs(b.y));
      out.push(`x-intercept near x = ${formatNumber(a.x + (b.x - a.x) * t)}`);
    }
  }
  const nearZero = clean.reduce((best, p) =>
    Math.abs(p.x) < Math.abs(best.x) ? p : best, clean[0]);
  out.push(`y-intercept ≈ (0, ${formatNumber(nearZero.y)})`);
  for (let i = 1; i < clean.length - 1; i++) {
    const prev = clean[i - 1].y;
    const cur = clean[i].y;
    const next = clean[i + 1].y;
    if (cur > prev && cur > next) out.push(`Local maximum near (${formatNumber(clean[i].x)}, ${formatNumber(cur)})`);
    if (cur < prev && cur < next) out.push(`Local minimum near (${formatNumber(clean[i].x)}, ${formatNumber(cur)})`);
  }
  return out.slice(0, 8);
}

function GraphTab({ onInsertGraph }: { onInsertGraph?: (dataUrl: string) => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [equations, setEquations] = useState<GraphEquation[]>([
    { id: 1, expr: "x^2", color: GRAPH_COLORS[0], params: {} },
  ]);
  const [newExpr, setNewExpr] = useState("");
  const [exprError, setExprError] = useState<string | null>(null);
  const [mode, setMode] = useState<AngleMode>("rad");
  const [xRange, setXRange] = useState<[number, number]>([GRAPH_X_MIN, GRAPH_X_MAX]);
  const [yRange, setYRange] = useState<[number, number]>([-10, 10]);
  const [grid, setGrid] = useState(true);
  const [showTable, setShowTable] = useState(false);
  const [fitInput, setFitInput] = useState("");
  const [fitResult, setFitResult] = useState<string | null>(null);
  const [fitError, setFitError] = useState<string | null>(null);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    // Sharp on retina: size the backing store to the laid-out size
    // × devicePixelRatio (the old code always drew at the fixed
    // 720×420 attribute size, so the curve was blurry whenever the
    // panel was wider or narrower than that). Layout math below is
    // in CSS pixels; the context transform maps it to device pixels.
    const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
    const cssW = canvas.clientWidth || canvas.width;
    const cssH = canvas.clientHeight || canvas.height;
    const backingW = Math.max(1, Math.round(cssW * dpr));
    const backingH = Math.max(1, Math.round(cssH * dpr));
    if (canvas.width !== backingW || canvas.height !== backingH) {
      canvas.width = backingW;
      canvas.height = backingH;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const W = cssW;
    const H = cssH;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, W, H);
    const [x0, x1] = xRange;
    const [y0, y1] = yRange;
    // All maths↔pixel mapping lives in lib/calculator-graph.ts.
    const { toX: px, toY: py } = createScaler(
      { xMin: x0, xMax: x1, yMin: y0, yMax: y1 },
      W,
      H
    );
    const xTicks = computeTicks(x0, x1);
    const yTicks = computeTicks(y0, y1);
    if (grid) {
      ctx.strokeStyle = "#e5e7eb";
      ctx.lineWidth = 1;
      for (const x of xTicks) {
        ctx.beginPath(); ctx.moveTo(px(x), 0); ctx.lineTo(px(x), H); ctx.stroke();
      }
      for (const y of yTicks) {
        ctx.beginPath(); ctx.moveTo(0, py(y)); ctx.lineTo(W, py(y)); ctx.stroke();
      }
    }
    // Axes
    ctx.strokeStyle = "#374151";
    ctx.lineWidth = 1.5;
    if (x0 < 0 && x1 > 0) { ctx.beginPath(); ctx.moveTo(px(0), 0); ctx.lineTo(px(0), H); ctx.stroke(); }
    if (y0 < 0 && y1 > 0) { ctx.beginPath(); ctx.moveTo(0, py(0)); ctx.lineTo(W, py(0)); ctx.stroke(); }
    // Equations
    for (const eq of equations) {
      const substituted = substituteParameters(eq.expr, eq.params);
      const pts = samplePoints(substituted, x0, x1, 400, mode);
      ctx.strokeStyle = eq.color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      let penDown = false;
      for (const p of pts) {
        if (p.y === null || p.y < y0 - (y1 - y0) || p.y > y1 + (y1 - y0)) { penDown = false; continue; }
        const X = px(p.x);
        const Y = py(p.y);
        if (!penDown) { ctx.moveTo(X, Y); penDown = true; }
        else ctx.lineTo(X, Y);
      }
      ctx.stroke();
    }
    // Tick labels (0 is skipped — the axes already meet there).
    ctx.fillStyle = "#6b7280";
    ctx.font = "11px sans-serif";
    const xLabelY = y0 < 0 && y1 > 0 ? py(0) + 14 : H - 18;
    const yLabelX = x0 < 0 && x1 > 0 ? px(0) + 4 : 4;
    for (const x of xTicks) {
      if (x === 0) continue;
      ctx.fillText(formatNumber(x), px(x) + 3, Math.min(Math.max(xLabelY, 12), H - 4));
    }
    for (const y of yTicks) {
      if (y === 0) continue;
      ctx.fillText(formatNumber(y), yLabelX, py(y) - 3);
    }
    // Range labels
    ctx.fillText(`x: ${formatNumber(x0)} to ${formatNumber(x1)}`, 8, H - 8);
    ctx.fillText(`y: ${formatNumber(y0)} to ${formatNumber(y1)}`, 8, 14);
  }, [equations, xRange, yRange, grid, mode]);

  useEffect(() => { draw(); }, [draw]);

  // Redraw when the canvas element itself is resized (the floating
  // calculator overlay is draggable/resizable) — otherwise the
  // backing store keeps the old size and the curve stretches.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => { draw(); });
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [draw]);

  // Equations whose function has no plottable point in the current
  // view (e.g. sqrt(x − 100) while looking at −10…10) — said
  // honestly under the canvas instead of a silently empty graph.
  const plotWarnings = useMemo(() => {
    const warns: string[] = [];
    for (const eq of equations) {
      const pts = samplePoints(
        substituteParameters(eq.expr, eq.params),
        xRange[0], xRange[1], 400, mode
      );
      if (countPlotted(pts) === 0) warns.push(eq.expr);
    }
    return warns;
  }, [equations, xRange, mode]);

  function addEquation() {
    const raw = newExpr.trim();
    if (!raw) return;
    // Dec 6 fix — this used to "validate" by replacing x with 1 and
    // then swallowing the error whenever the input contained any
    // letter, so the placeholder's own examples ("y = x^2",
    // "2x+1") were added silently and plotted nothing (0/401
    // sampled points, no error shown). Now the input is normalised
    // ("y =" stripped, 2x → 2*x) and really validated; a bad
    // expression is rejected with the honest message and never added.
    const normalised = normalizeEquation(raw);
    if (!normalised.ok) { setExprError(normalised.error); return; }
    const valid = validateGraphExpression(normalised.expr, mode);
    if (!valid.ok) { setExprError(valid.error); return; }
    if (equations.length >= 4) { setExprError("Up to 4 equations at once."); return; }
    const params: Record<string, number> = {};
    for (const p of normalised.params) params[p] = 1;
    recordBinderItem("graph", `Graph: y = ${normalised.expr}`, normalised.expr); setEquations((prev) => [...prev, { id: Date.now(), expr: normalised.expr, color: GRAPH_COLORS[prev.length % GRAPH_COLORS.length], params }]);
    setNewExpr("");
    setExprError(null);
  }

  function zoom(factor: number) {
    const [x0, x1] = xRange;
    const [y0, y1] = yRange;
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    setXRange([cx - ((cx - x0) * factor), cx + ((x1 - cx) * factor)]);
    setYRange([cy - ((cy - y0) * factor), cy + ((y1 - cy) * factor)]);
  }

  function pan(dx: number, dy: number) {
    const [x0, x1] = xRange;
    const [y0, y1] = yRange;
    const w = x1 - x0;
    const h = y1 - y0;
    setXRange([x0 + dx * w, x1 + dx * w]);
    setYRange([y0 + dy * h, y1 + dy * h]);
  }

  function runRegression() {
    setFitError(null);
    setFitResult(null);
    const pairs = fitInput.split(/[;\n]+/).map((s) => s.trim()).filter(Boolean);
    const pts: Array<{ x: number; y: number }> = [];
    for (const pair of pairs) {
      const parts = pair.split(",").map((s) => Number(s.trim()));
      if (parts.length !== 2 || parts.some((n) => !Number.isFinite(n))) {
        setFitError(`Could not read "${pair}" — use x,y pairs like 0,1; 1,3; 2,5`);
        return;
      }
      pts.push({ x: parts[0], y: parts[1] });
    }
    const fit = lineOfBestFit(pts);
    if (!fit) { setFitError("Need at least 2 points with different x values."); return; }
    setFitResult(`${fit.equation}  (R² = ${fit.rSquared.toFixed(3)})`);
  }

  const firstEq = equations[0];
  const firstPts = firstEq
    ? samplePoints(
        substituteParameters(firstEq.expr, firstEq.params),
        xRange[0], xRange[1], 400, mode
      )
    : [];
  const points = firstEq ? keyPoints(firstPts, firstEq.expr) : [];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <input
          value={newExpr}
          onChange={(e) => setNewExpr(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") addEquation(); }}
          placeholder="y = x^2, 2x+1 or sin(x) — type a function of x"
          aria-label="New equation"
          className="min-w-0 flex-1 rounded-xl border border-ink-200 px-3 py-2 text-sm"
        />
        <button type="button" onClick={addEquation} className="btn-primary btn-sm">Plot</button>
        <button type="button" onClick={() => setMode(mode === "rad" ? "deg" : "rad")} className="btn-secondary btn-sm">
          {mode === "rad" ? "Radians" : "Degrees"}
        </button>
        <label className="flex items-center gap-1.5 text-xs font-medium text-ink-500">
          <input type="checkbox" checked={grid} onChange={(e) => setGrid(e.target.checked)} /> Grid
        </label>
      </div>
      {exprError && <p className="text-sm font-medium text-red-600">{exprError}</p>}
      <div className="flex flex-wrap gap-2">
        {equations.map((eq) => (
          <span key={eq.id} className="inline-flex items-center gap-2 rounded-full border border-ink-200 px-3 py-1 text-sm">
            <span className="h-3 w-3 rounded-full" style={{ background: eq.color }} />
            y = {eq.expr}
            <button type="button" aria-label={`Remove y = ${eq.expr}`} onClick={() => setEquations((prev) => prev.filter((e) => e.id !== eq.id))} className="text-ink-400 hover:text-red-600">
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </span>
        ))}
      </div>
      {equations.flatMap((eq) => Object.keys(eq.params)).length > 0 && (
        <div className="space-y-2 rounded-xl bg-ink-50 p-3 dark:bg-ink-800">
          <p className="text-xs font-bold uppercase tracking-wide text-ink-500">Live sliders</p>
          {equations.map((eq) => Object.keys(eq.params).map((p) => (
            <label key={`${eq.id}-${p}`} className="flex items-center gap-3 text-sm">
              <span className="w-24 font-mono">{p} in y = {eq.expr}</span>
              <input
                type="range" min={-10} max={10} step={0.1} value={eq.params[p]}
                onChange={(e) => setEquations((prev) => prev.map((x) => x.id === eq.id ? { ...x, params: { ...x.params, [p]: Number(e.target.value) } } : x))}
                className="flex-1"
              />
              <span className="w-12 text-right font-mono">{formatNumber(eq.params[p])}</span>
            </label>
          )))}
        </div>
      )}
      <div className="overflow-hidden rounded-xl border border-ink-200">
        <canvas ref={canvasRef} width={720} height={420} className="h-auto w-full" />
      </div>
      {plotWarnings.length > 0 && (
        <p className="rounded-xl bg-amber-50 p-3 text-sm leading-relaxed text-amber-800 ring-1 ring-inset ring-amber-200 dark:bg-amber-950/40 dark:text-amber-200">
          {plotWarnings.map((expr) => `y = ${expr}`).join(", ")}{" "}
          {plotWarnings.length === 1 ? "has" : "have"} no points in this view — the
          function is real, it just doesn&apos;t cross x = {formatNumber(xRange[0])} to{" "}
          {formatNumber(xRange[1])}. Try panning or zooming out.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => zoom(0.5)} className="btn-secondary btn-sm">Zoom in</button>
        <button type="button" onClick={() => zoom(2)} className="btn-secondary btn-sm">Zoom out</button>
        <button type="button" onClick={() => pan(-0.2, 0)} className="btn-secondary btn-sm">← Pan</button>
        <button type="button" onClick={() => pan(0.2, 0)} className="btn-secondary btn-sm">Pan →</button>
        <button type="button" onClick={() => pan(0, 0.2)} className="btn-secondary btn-sm">↑ Pan</button>
        <button type="button" onClick={() => pan(0, -0.2)} className="btn-secondary btn-sm">↓ Pan</button>
        <button type="button" onClick={() => { setXRange([GRAPH_X_MIN, GRAPH_X_MAX]); setYRange([-10, 10]); }} className="btn-secondary btn-sm">Reset view</button>
        <button type="button" onClick={() => setShowTable((v) => !v)} className="btn-secondary btn-sm">
          <Table2 className="h-4 w-4" /> {showTable ? "Hide" : "Show"} data table
        </button>
        {onInsertGraph && (
          <button type="button" onClick={() => { const c = canvasRef.current; if (c) onInsertGraph(c.toDataURL("image/png")); }} className="btn-secondary btn-sm">
            Insert graph into scratchpad / lab report
          </button>
        )}
        <button type="button" onClick={() => { const c = canvasRef.current; if (!c) return; const a = document.createElement("a"); a.href = c.toDataURL("image/png"); a.download = "graph.png"; a.click(); }} className="btn-secondary btn-sm">
          <Download className="h-4 w-4" /> Download PNG
        </button>
      </div>
      {points.length > 0 && (
        <div className="rounded-xl bg-brand-50/70 p-3 text-sm leading-relaxed ring-1 ring-inset ring-brand-100 dark:bg-brand-950/40">
          <p className="font-bold">Key points — y = {firstEq?.expr}</p>
          <ul className="mt-1 list-disc pl-5">
            {points.map((p, i) => <li key={i}>{p}</li>)}
          </ul>
          <p className="mt-1 text-xs text-ink-500">Intercepts and extrema are read off the plotted points, so they are approximate — zoom in for a tighter read.</p>
        </div>
      )}
      {showTable && firstEq && (
        <div className="max-h-64 overflow-auto rounded-xl border border-ink-200">
          <table className="w-full text-sm">
            <thead><tr className="bg-ink-50 text-left dark:bg-ink-800"><th className="px-3 py-2">x</th><th className="px-3 py-2">y = {firstEq.expr}</th></tr></thead>
            <tbody>
              {Array.from({ length: 21 }, (_, i) => {
                const x = xRange[0] + ((xRange[1] - xRange[0]) * i) / 20;
                const r = evaluateExpression(
                  substituteParameters(firstEq.expr, firstEq.params),
                  { x }, mode
                );
                return <tr key={i} className="border-t border-ink-100"><td className="px-3 py-1 font-mono">{formatNumber(x)}</td><td className="px-3 py-1 font-mono">{r.ok ? formatNumber(r.value) : "—"}</td></tr>;
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="rounded-xl border border-ink-200 p-3">
        <p className="text-sm font-bold">Line of best fit (regression)</p>
        <p className="mt-1 text-xs leading-relaxed text-ink-500">Paste x,y points separated by semicolons — e.g. <span className="font-mono">0,1; 1,3; 2,5</span> — and get the least-squares line.</p>
        <div className="mt-2 flex gap-2">
          <input value={fitInput} onChange={(e) => setFitInput(e.target.value)} placeholder="0,1; 1,3; 2,5" className="min-w-0 flex-1 rounded-xl border border-ink-200 px-3 py-2 text-sm" />
          <button type="button" onClick={runRegression} className="btn-primary btn-sm">Fit line</button>
        </div>
        {fitError && <p className="mt-2 text-sm font-medium text-red-600">{fitError}</p>}
        {fitResult && <p className="mt-2 font-mono text-sm font-bold">{fitResult}</p>}
      </div>
    </div>
  );
}

const SCI_BUTTONS = [
  "7", "8", "9", "/", "sqrt(",
  "4", "5", "6", "*", "x^",
  "1", "2", "3", "-", "sin(",
  "0", ".", "%", "+", "cos(",
  "(", ")", "pi", "e", "tan(",
  "log(", "ln(", "!", "abs(", "exp(",
];

function ScientificTab() {
  const [expr, setExpr] = useState("");
  const [mode, setMode] = useState<AngleMode>("rad");
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [showFraction, setShowFraction] = useState(false);

  function evaluate() {
    const r = evaluateExpression(expr, {}, mode);
    if (!r.ok) { setError(r.error); return; }
    setError(null);
    setHistory((prev) => [{ expr, result: formatNumber(r.value), value: r.value }, ...prev].slice(0, 30));
    setExpr(formatNumber(r.value));
  }

  function press(key: string) {
    if (key === "x^") { setExpr((e) => `${e}^`); return; }
    setExpr((e) => e + key);
  }

  const last = history[0];
  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <input
          value={expr}
          onChange={(e) => setExpr(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") evaluate(); }}
          placeholder="Type an expression, e.g. 2^3 + sqrt(16)"
          aria-label="Expression"
          className="min-w-0 flex-1 rounded-xl border border-ink-200 px-3 py-2 font-mono text-sm"
        />
        <button type="button" onClick={() => setMode(mode === "rad" ? "deg" : "rad")} className="btn-secondary btn-sm">{mode === "rad" ? "Radians" : "Degrees"}</button>
        <button type="button" onClick={evaluate} className="btn-primary">=</button>
      </div>
      {error && <p className="text-sm font-medium text-red-600">{error}</p>}
      {last && (
        <div className="rounded-xl bg-brand-50/70 p-3 ring-1 ring-inset ring-brand-100 dark:bg-brand-950/40">
          <p className="font-mono text-lg font-bold">{last.result}</p>
          {showFraction && <p className="font-mono text-sm text-ink-500">= {fractionToString(decimalToFraction(last.value))}</p>}
          <button type="button" onClick={() => setShowFraction((v) => !v)} className="mt-1 text-xs font-bold text-brand-700 underline">
            {showFraction ? "Hide fraction" : "Show as fraction"}
          </button>
        </div>
      )}
      <div className="grid grid-cols-5 gap-2">
        {SCI_BUTTONS.map((b) => (
          <button key={b} type="button" onClick={() => press(b)} className="rounded-xl border border-ink-200 px-2 py-2.5 font-mono text-sm font-semibold hover:bg-ink-50 dark:hover:bg-ink-800">
            {b}
          </button>
        ))}
        <button type="button" onClick={() => setExpr("")} className="rounded-xl border border-red-200 px-2 py-2.5 text-sm font-bold text-red-600">C</button>
        <button type="button" onClick={() => setExpr((e) => e.slice(0, -1))} className="rounded-xl border border-ink-200 px-2 py-2.5 text-sm font-semibold">⌫</button>
        <button type="button" onClick={evaluate} className="col-span-2 rounded-xl bg-brand-600 px-2 py-2.5 text-sm font-bold text-white">=</button>
        <button type="button" onClick={() => setHistory([])} className="rounded-xl border border-ink-200 px-2 py-2.5 text-sm font-semibold">Clear tape</button>
      </div>
      {history.length > 0 && (
        <div className="max-h-56 overflow-auto rounded-xl border border-ink-200">
          <p className="border-b border-ink-100 bg-ink-50 px-3 py-2 text-xs font-bold uppercase tracking-wide text-ink-500 dark:bg-ink-800">History tape</p>
          {history.map((h, i) => (
            <p key={i} className="flex justify-between gap-2 border-b border-ink-50 px-3 py-1.5 font-mono text-sm last:border-0">
              <span className="text-ink-500">{h.expr} =</span><span className="font-bold">{h.result}</span>
            </p>
          ))}
        </div>
      )}
      <div className="rounded-xl border border-ink-200 p-3">
        <p className="text-sm font-bold">Unit converter</p>
        <UnitConverter />
      </div>
    </div>
  );
}

function UnitConverter() {
  const [category, setCategory] = useState<UnitCategory>("length");
  const [value, setValue] = useState("1");
  const [from, setFrom] = useState("km");
  const [to, setTo] = useState("m");
  const units = category === "temperature" ? ["°C", "°F", "K"] : Object.keys(UNIT_TABLE[category]);
  const num = Number(value);
  const result = Number.isFinite(num) ? convertUnits(num, from, to, category) : null;
  return (
    <div className="mt-2 space-y-2">
      <div className="flex flex-wrap gap-2">
        <select value={category} onChange={(e) => { const c = e.target.value as UnitCategory; setCategory(c); const u = c === "temperature" ? ["°C", "°F", "K"] : Object.keys(UNIT_TABLE[c]); setFrom(u[0]); setTo(u[1] ?? u[0]); }} className="rounded-xl border border-ink-200 px-2 py-2 text-sm">
          {(["length", "mass", "volume", "time", "temperature"] as UnitCategory[]).map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <input value={value} onChange={(e) => setValue(e.target.value)} inputMode="decimal" className="w-24 rounded-xl border border-ink-200 px-2 py-2 font-mono text-sm" aria-label="Value to convert" />
        <select value={from} onChange={(e) => setFrom(e.target.value)} className="rounded-xl border border-ink-200 px-2 py-2 text-sm">
          {units.map((u) => <option key={u} value={u}>{u}</option>)}
        </select>
        <span className="self-center text-sm">→</span>
        <select value={to} onChange={(e) => setTo(e.target.value)} className="rounded-xl border border-ink-200 px-2 py-2 text-sm">
          {units.map((u) => <option key={u} value={u}>{u}</option>)}
        </select>
      </div>
      {result && !("error" in result) && (
        <div>
          <p className="font-mono text-sm font-bold">{formatNumber(num)} {from} = {formatNumber(result.result)} {to}</p>
          {result.steps.length > 0 && (
            <ol className="mt-1 list-decimal space-y-1 pl-5 text-xs leading-relaxed text-ink-500">
              {result.steps.map((s, i) => (
                <li key={i}><span className="font-mono">{s.text}</span> — <s>{s.cancels}</s> cancels, leaving {formatNumber(s.value)} {s.unit}</li>
              ))}
            </ol>
          )}
        </div>
      )}
      {result && "error" in result && <p className="text-sm font-medium text-red-600">{result.error}</p>}
    </div>
  );
}

function SolversTab() {
  const [qa, setQa] = useState("1");
  const [qb, setQb] = useState("-5");
  const [qc, setQc] = useState("6");
  const [quadResult, setQuadResult] = useState<ReturnType<typeof solveQuadratic> | null>(null);
  const [sysSize, setSysSize] = useState<2 | 3>(2);
  const [sys, setSys] = useState<string[][]>([["2", "1", "5"], ["1", "-1", "1"], ["1", "0", "0", "0"]]);
  const [sysResult, setSysResult] = useState<number[] | "singular" | null>(null);
  const [statsInput, setStatsInput] = useState("1, 2, 2, 3, 4");
  const [statsResult, setStatsResult] = useState<ReturnType<typeof describeData>>(null);
  const [tri, setTri] = useState({ a: "3", b: "4", c: "5", A: "", B: "", C: "" });
  const [triResult, setTriResult] = useState<ReturnType<typeof solveTriangle> | null>(null);

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-ink-200 p-3">
        <p className="text-sm font-bold">Quadratic solver — ax² + bx + c = 0</p>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
          <label>a <input value={qa} onChange={(e) => setQa(e.target.value)} inputMode="decimal" className="w-20 rounded-xl border border-ink-200 px-2 py-1.5 font-mono" /></label>
          <label>b <input value={qb} onChange={(e) => setQb(e.target.value)} inputMode="decimal" className="w-20 rounded-xl border border-ink-200 px-2 py-1.5 font-mono" /></label>
          <label>c <input value={qc} onChange={(e) => setQc(e.target.value)} inputMode="decimal" className="w-20 rounded-xl border border-ink-200 px-2 py-1.5 font-mono" /></label>
          <button type="button" onClick={() => setQuadResult(solveQuadratic(Number(qa), Number(qb), Number(qc)))} className="btn-primary btn-sm">Solve</button>
        </div>
        {quadResult && (
          <div className="mt-2 text-sm leading-relaxed">
            <p className="font-bold">Roots: {quadResult.roots.length > 0 ? quadResult.roots.map(formatNumber).join(", ") : "none (real)"}</p>
            <ol className="mt-1 list-decimal space-y-1 pl-5 text-ink-600">
              {quadResult.steps.map((s, i) => <li key={i} className="font-mono text-xs">{s}</li>)}
            </ol>
          </div>
        )}
      </div>

      <div className="rounded-xl border border-ink-200 p-3">
        <p className="text-sm font-bold">Systems of equations</p>
        <div className="mt-2 flex gap-2 text-sm">
          <button type="button" onClick={() => setSysSize(2)} className={sysSize === 2 ? "btn-primary btn-sm" : "btn-secondary btn-sm"}>2 equations</button>
          <button type="button" onClick={() => setSysSize(3)} className={sysSize === 3 ? "btn-primary btn-sm" : "btn-secondary btn-sm"}>3 equations</button>
        </div>
        <div className="mt-2 space-y-2">
          {Array.from({ length: sysSize }, (_, r) => (
            <div key={r} className="flex flex-wrap items-center gap-1.5 text-sm">
              {Array.from({ length: sysSize }, (_, c) => (
                <span key={c} className="flex items-center gap-1">
                  <input value={sys[r][c]} onChange={(e) => setSys((prev) => prev.map((row, ri) => ri === r ? row.map((v, ci) => ci === c ? e.target.value : v) : row))} inputMode="decimal" className="w-16 rounded-xl border border-ink-200 px-2 py-1.5 font-mono" aria-label={`Coefficient row ${r + 1} column ${c + 1}`} />
                  <span className="font-mono">{["x", "y", "z"][c]}</span>
                  {c < sysSize - 1 && <span>+</span>}
                </span>
              ))}
              <span>=</span>
              <input value={sys[r][sysSize]} onChange={(e) => setSys((prev) => prev.map((row, ri) => ri === r ? row.map((v, ci) => ci === sysSize ? e.target.value : v) : row))} inputMode="decimal" className="w-16 rounded-xl border border-ink-200 px-2 py-1.5 font-mono" aria-label={`Right-hand side row ${r + 1}`} />
            </div>
          ))}
        </div>
        <button type="button" onClick={() => {
          const m = sys.slice(0, sysSize).map((row) => row.slice(0, sysSize).map(Number));
          const rhs = sys.slice(0, sysSize).map((row) => Number(row[sysSize]));
          if (m.flat().some((n) => !Number.isFinite(n)) || rhs.some((n) => !Number.isFinite(n))) { setSysResult("singular"); return; }
          setSysResult(solveLinearSystem(m, rhs) ?? "singular");
        }} className="btn-primary btn-sm mt-2">Solve system</button>
        {sysResult === "singular" && <p className="mt-2 text-sm font-medium text-red-600">Could not solve — check the numbers, or the system has no unique solution.</p>}
        {Array.isArray(sysResult) && (
          <p className="mt-2 font-mono text-sm font-bold">{["x", "y", "z"].slice(0, sysSize).map((v, i) => `${v} = ${formatNumber(sysResult[i])}`).join(", ")}</p>
        )}
      </div>

      <div className="rounded-xl border border-ink-200 p-3">
        <p className="text-sm font-bold">Statistics — paste numbers, comma-separated</p>
        <div className="mt-2 flex gap-2">
          <input value={statsInput} onChange={(e) => setStatsInput(e.target.value)} placeholder="1, 2, 2, 3, 4" className="min-w-0 flex-1 rounded-xl border border-ink-200 px-3 py-2 font-mono text-sm" />
          <button type="button" onClick={() => {
            const vals = statsInput.split(/[,\s]+/).map(Number).filter((n) => Number.isFinite(n));
            setStatsResult(describeData(vals));
          }} className="btn-primary btn-sm">Describe</button>
        </div>
        {statsResult && (
          <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-3">
            <div><dt className="text-ink-500">Count</dt><dd className="font-bold">{statsResult.count}</dd></div>
            <div><dt className="text-ink-500">Mean</dt><dd className="font-bold">{formatNumber(statsResult.mean)}</dd></div>
            <div><dt className="text-ink-500">Median</dt><dd className="font-bold">{formatNumber(statsResult.median)}</dd></div>
            <div><dt className="text-ink-500">Mode</dt><dd className="font-bold">{statsResult.mode.length > 0 ? statsResult.mode.map(formatNumber).join(", ") : "none"}</dd></div>
            <div><dt className="text-ink-500">Range</dt><dd className="font-bold">{formatNumber(statsResult.range)}</dd></div>
            <div><dt className="text-ink-500">Std. dev.</dt><dd className="font-bold">{formatNumber(statsResult.sd)}</dd></div>
            <div><dt className="text-ink-500">Variance</dt><dd className="font-bold">{formatNumber(statsResult.variance)}</dd></div>
            <div><dt className="text-ink-500">Q1</dt><dd className="font-bold">{formatNumber(statsResult.q1)}</dd></div>
            <div><dt className="text-ink-500">Q3</dt><dd className="font-bold">{formatNumber(statsResult.q3)}</dd></div>
          </dl>
        )}
      </div>

      <div className="rounded-xl border border-ink-200 p-3">
        <p className="text-sm font-bold">Triangle solver — give any 3 values (at least one side)</p>
        <div className="mt-2 flex flex-wrap gap-2 text-sm">
          {(["a", "b", "c", "A", "B", "C"] as const).map((k) => (
            <label key={k} className="flex items-center gap-1">
              {k} <input value={tri[k]} onChange={(e) => setTri((prev) => ({ ...prev, [k]: e.target.value }))} inputMode="decimal" className="w-16 rounded-xl border border-ink-200 px-2 py-1.5 font-mono" placeholder={k >= "A" ? "°" : ""} />
            </label>
          ))}
          <button type="button" onClick={() => {
            const parsed: Record<string, number> = {};
            for (const [k, v] of Object.entries(tri)) {
              const n = Number(v);
              if (v.trim() !== "" && Number.isFinite(n)) parsed[k] = n;
            }
            setTriResult(solveTriangle(parsed as Parameters<typeof solveTriangle>[0]));
          }} className="btn-primary btn-sm">Solve triangle</button>
        </div>
        {triResult && ("error" in triResult
          ? <p className="mt-2 text-sm font-medium text-red-600">{triResult.error}</p>
          : (
            <p className="mt-2 font-mono text-sm font-bold">
              a = {formatNumber(triResult.a)}, b = {formatNumber(triResult.b)}, c = {formatNumber(triResult.c)};{" "}
              A = {formatNumber(triResult.A)}°, B = {formatNumber(triResult.B)}°, C = {formatNumber(triResult.C)}°
            </p>
          ))}
        <p className="mt-1 text-xs text-ink-500">SSA cases (two sides + a non-included angle) can have two answers — the solver shows the acute one.</p>
      </div>
    </div>
  );
}

const FORMULAS: Array<{ group: string; name: string; formula: string; note?: string }> = [
  { group: "Algebra", name: "Quadratic formula", formula: "x = (−b ± √(b² − 4ac)) / 2a" },
  { group: "Algebra", name: "Slope", formula: "m = (y₂ − y₁) / (x₂ − x₁)" },
  { group: "Algebra", name: "Point–slope form", formula: "y − y₁ = m(x − x₁)" },
  { group: "Algebra", name: "Sum of arithmetic series", formula: "Sₙ = n/2 · (a₁ + aₙ)" },
  { group: "Geometry", name: "Circle area", formula: "A = πr²" },
  { group: "Geometry", name: "Circle circumference", formula: "C = 2πr" },
  { group: "Geometry", name: "Pythagoras", formula: "a² + b² = c²" },
  { group: "Geometry", name: "Sphere volume", formula: "V = 4/3 πr³" },
  { group: "Geometry", name: "Triangle area", formula: "A = ½bh" },
  { group: "Trigonometry", name: "sin²θ + cos²θ", formula: "sin²θ + cos²θ = 1" },
  { group: "Trigonometry", name: "Sine rule", formula: "a / sin A = b / sin B = c / sin C" },
  { group: "Trigonometry", name: "Cosine rule", formula: "c² = a² + b² − 2ab cos C" },
  { group: "Physics", name: "Speed", formula: "v = d / t" },
  { group: "Physics", name: "Force", formula: "F = ma" },
  { group: "Physics", name: "Kinetic energy", formula: "KE = ½mv²" },
  { group: "Physics", name: "Gravitational acceleration (Earth)", formula: "g = 9.8 m/s²" },
  { group: "Physics", name: "Ohm's law", formula: "V = IR" },
  { group: "Chemistry", name: "Avogadro's number", formula: "Nₐ = 6.022 × 10²³ mol⁻¹" },
  { group: "Chemistry", name: "Ideal gas constant", formula: "R = 8.314 J/(mol·K)" },
  { group: "Chemistry", name: "Moles", formula: "n = m / M" },
  { group: "Chemistry", name: "Density", formula: "ρ = m / V" },
];

function FormulaTab() {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const filtered = FORMULAS.filter((f) =>
    !q || f.name.toLowerCase().includes(q) || f.group.toLowerCase().includes(q) || f.formula.toLowerCase().includes(q));
  return (
    <div className="space-y-3">
      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search formulas & constants — e.g. circle, energy, Avogadro"
        aria-label="Search formulas"
        className="w-full rounded-xl border border-ink-200 px-3 py-2 text-sm"
      />
      {filtered.length === 0 && <p className="text-sm text-ink-500">No formula matches “{query}”.</p>}
      <ul className="space-y-2">
        {filtered.map((f) => (
          <li key={f.name} className="flex flex-wrap items-baseline justify-between gap-2 rounded-xl border border-ink-100 px-3 py-2 text-sm">
            <span><span className="mr-2 rounded-full bg-ink-100 px-2 py-0.5 text-xs font-bold text-ink-500">{f.group}</span><span className="font-semibold">{f.name}</span></span>
            <span className="font-mono font-bold">{f.formula}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export type CalculatorTab = "graphing" | "scientific" | "solvers" | "formulas" | "matrix" | "intersections";

function MatrixGrid({
  label,
  size,
  values,
  onChange,
}: {
  label: string;
  size: 2 | 3;
  values: string[][];
  onChange: (values: string[][]) => void;
}) {
  return (
    <div>
      <p className="text-sm font-bold">{label}</p>
      <div className="mt-2 inline-grid gap-1.5" style={{ gridTemplateColumns: `repeat(${size}, minmax(0, 1fr))` }}>
        {values.map((row, r) =>
          row.map((v, c) => (
            <input
              key={`${r}-${c}`}
              value={v}
              onChange={(e) =>
                onChange(values.map((row2, r2) => (r2 === r ? row2.map((v2, c2) => (c2 === c ? e.target.value : v2)) : row2)))
              }
              inputMode="decimal"
              aria-label={`${label} row ${r + 1} column ${c + 1}`}
              className="w-16 rounded-xl border border-ink-200 px-2 py-1.5 text-center font-mono text-sm"
            />
          ))
        )}
      </div>
    </div>
  );
}

function renderMatrix(m: Matrix) {
  return (
    <span className="inline-grid gap-x-3 gap-y-1 font-mono text-sm font-bold" style={{ gridTemplateColumns: `repeat(${m[0].length}, auto)` }}>
      {m.map((row, r) => row.map((v, c) => <span key={`${r}-${c}`}>{formatNumber(v)}</span>))}
    </span>
  );
}

const MATRIX_DEFAULTS: Record<2 | 3, { a: string[][]; b: string[][] }> = {
  2: { a: [["1", "2"], ["3", "4"]], b: [["5", "6"], ["7", "8"]] },
  3: {
    a: [["1", "2", "3"], ["0", "1", "4"], ["5", "6", "0"]],
    b: [["1", "0", "0"], ["0", "1", "0"], ["0", "0", "1"]],
  },
};

function MatrixTab() {
  const [size, setSize] = useState<2 | 3>(2);
  const [a, setA] = useState<string[][]>(MATRIX_DEFAULTS[2].a);
  const [b, setB] = useState<string[][]>(MATRIX_DEFAULTS[2].b);
  const [result, setResult] = useState<{ label: string; matrix?: Matrix; scalar?: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  function parse(values: string[][]): Matrix | null {
    const m = values.map((row) => row.map((v) => Number(v)));
    if (m.flat().some((n) => !Number.isFinite(n))) return null;
    return m;
  }

  function run(
    label: string,
    fn: (a: Matrix, b: Matrix) => { ok: true; value: Matrix } | { ok: false; error: string }
  ) {
    setError(null);
    setResult(null);
    const ma = parse(a);
    const mb = parse(b);
    if (ma === null || mb === null) {
      setError("Enter a number in every cell — empty or non-number cells can't be calculated.");
      return;
    }
    const r = fn(ma, mb);
    if (r.ok === false) setError(r.error);
    else setResult({ label, matrix: r.value });
  }

  function runSingle(
    label: string,
    which: "a" | "b",
    fn: (m: Matrix) => { ok: true; value: Matrix | number } | { ok: false; error: string }
  ) {
    setError(null);
    setResult(null);
    const m = parse(which === "a" ? a : b);
    if (m === null) {
      setError("Enter a number in every cell — empty or non-number cells can't be calculated.");
      return;
    }
    const r = fn(m);
    if (r.ok === false) setError(r.error);
    else if (typeof r.value === "number") setResult({ label, scalar: r.value });
    else setResult({ label, matrix: r.value });
  }

  function changeSize(next: 2 | 3) {
    setSize(next);
    setA(MATRIX_DEFAULTS[next].a);
    setB(MATRIX_DEFAULTS[next].b);
    setResult(null);
    setError(null);
  }

  return (
    <div className="space-y-4">
      <div className="flex gap-2 text-sm">
        <button type="button" onClick={() => changeSize(2)} className={size === 2 ? "btn-primary btn-sm" : "btn-secondary btn-sm"}>2×2</button>
        <button type="button" onClick={() => changeSize(3)} className={size === 3 ? "btn-primary btn-sm" : "btn-secondary btn-sm"}>3×3</button>
      </div>
      <div className="flex flex-wrap gap-6">
        <MatrixGrid label="Matrix A" size={size} values={a} onChange={setA} />
        <MatrixGrid label="Matrix B" size={size} values={b} onChange={setB} />
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => run("A + B", matrixAdd)} className="btn-primary btn-sm">A + B</button>
        <button type="button" onClick={() => run("A × B", matrixMultiply)} className="btn-primary btn-sm">A × B</button>
        <button type="button" onClick={() => runSingle("det(A)", "a", matrixDeterminant)} className="btn-secondary btn-sm">det(A)</button>
        <button type="button" onClick={() => runSingle("det(B)", "b", matrixDeterminant)} className="btn-secondary btn-sm">det(B)</button>
        <button type="button" onClick={() => runSingle("A⁻¹", "a", matrixInverse)} className="btn-secondary btn-sm">A⁻¹</button>
        <button type="button" onClick={() => runSingle("B⁻¹", "b", matrixInverse)} className="btn-secondary btn-sm">B⁻¹</button>
      </div>
      {error && <p className="text-sm font-medium text-red-600">{error}</p>}
      {result && (
        <div className="rounded-xl bg-brand-50/70 p-3 ring-1 ring-inset ring-brand-100 dark:bg-brand-950/40">
          <p className="text-sm font-bold">{result.label} =</p>
          <div className="mt-1">
            {result.matrix !== undefined
              ? renderMatrix(result.matrix)
              : <span className="font-mono text-sm font-bold">{formatNumber(result.scalar ?? 0)}</span>}
          </div>
        </div>
      )}
      <p className="text-xs text-ink-500">
        Add and multiply work on two matrices of the same size; determinant and inverse work on one matrix at a time.
        A matrix with determinant 0 has no inverse — the calculator says so instead of making one up.
      </p>
    </div>
  );
}

function IntersectionsTab() {
  const [fExpr, setFExpr] = useState("x^2");
  const [gExpr, setGExpr] = useState("x");
  const [xMin, setXMin] = useState("-10");
  const [xMax, setXMax] = useState("10");
  const [mode, setMode] = useState<AngleMode>("rad");
  const [result, setResult] = useState<ReturnType<typeof findIntersections> | null>(null);

  function find() {
    // Same normalisation as the Graphing tab, so "y = x^2" works
    // here too instead of failing on the "=".
    const f = normalizeEquation(fExpr);
    if (!f.ok) { setResult({ ok: false, error: `First function: ${f.error}` }); return; }
    const g = normalizeEquation(gExpr);
    if (!g.ok) { setResult({ ok: false, error: `Second function: ${g.error}` }); return; }
    setResult(findIntersections(f.expr, g.expr, Number(xMin), Number(xMax), mode));
  }

  return (
    <div className="space-y-3">
      <p className="text-sm leading-relaxed text-ink-500">
        Where do two curves cross? Type both functions of x and the calculator finds their intersection points
        numerically — no guessing, and parallel lines honestly report no intersections.
      </p>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <label className="flex items-center gap-1.5">y = <input value={fExpr} onChange={(e) => setFExpr(e.target.value)} placeholder="x^2" aria-label="First function" className="w-36 rounded-xl border border-ink-200 px-2 py-1.5 font-mono" /></label>
        <label className="flex items-center gap-1.5">y = <input value={gExpr} onChange={(e) => setGExpr(e.target.value)} placeholder="x" aria-label="Second function" className="w-36 rounded-xl border border-ink-200 px-2 py-1.5 font-mono" /></label>
        <button type="button" onClick={() => setMode(mode === "rad" ? "deg" : "rad")} className="btn-secondary btn-sm">{mode === "rad" ? "Radians" : "Degrees"}</button>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <label className="flex items-center gap-1.5">x from <input value={xMin} onChange={(e) => setXMin(e.target.value)} inputMode="decimal" aria-label="Search from x" className="w-20 rounded-xl border border-ink-200 px-2 py-1.5 font-mono" /></label>
        <label className="flex items-center gap-1.5">to <input value={xMax} onChange={(e) => setXMax(e.target.value)} inputMode="decimal" aria-label="Search to x" className="w-20 rounded-xl border border-ink-200 px-2 py-1.5 font-mono" /></label>
        <button type="button" onClick={find} className="btn-primary btn-sm">Find intersections</button>
      </div>
      {result && result.ok === false && <p className="text-sm font-medium text-red-600">{result.error}</p>}
      {result && result.ok && result.identical && (
        <p className="rounded-xl bg-brand-50/70 p-3 text-sm leading-relaxed ring-1 ring-inset ring-brand-100 dark:bg-brand-950/40">
          These are the same curve — they meet at every point, so there is no list of intersections to show.
        </p>
      )}
      {result && result.ok && !result.identical && result.points.length === 0 && (
        <p className="rounded-xl bg-ink-50 p-3 text-sm leading-relaxed dark:bg-ink-800">
          No intersections in x = {formatNumber(Number(xMin))} to {formatNumber(Number(xMax))} — for example,
          parallel lines never meet. Try a wider range, or check the functions.
        </p>
      )}
      {result && result.ok && !result.identical && result.points.length > 0 && (
        <div className="rounded-xl bg-brand-50/70 p-3 ring-1 ring-inset ring-brand-100 dark:bg-brand-950/40">
          <p className="text-sm font-bold">
            {result.points.length} intersection{result.points.length === 1 ? "" : "s"}:
          </p>
          <ul className="mt-1 list-disc space-y-1 pl-5 font-mono text-sm">
            {result.points.map((p, i) => (
              <li key={i}>({formatNumber(p.x)}, {formatNumber(p.y)})</li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-ink-500">Points are found numerically, so the last digits are approximate.</p>
        </div>
      )}
    </div>
  );
}

/**
 * Desmos-style calculator suite (Batch 4, B7 + Dec 5 matrix &
 * intersections). Six internal tabs: Graphing (hand-rolled canvas
 * plotter whose maths lives in lib/calculator-graph.ts — equation
 * normalising, sampling, scaling and ticks), Scientific & Fraction, Solvers, a Formula & Constants
 * cheat sheet, Matrix (2×2 / 3×3 add, multiply, determinant,
 * inverse), and Intersections (where two plotted functions cross).
 * All maths is really computed by lib/calculator.ts — nothing is faked.
 *
 * `permission` comes from the teacher's assignment setting: "full"
 * shows everything, "scientific" hides the grapher, "none" shows an
 * honest "calculator is off for this assignment" message instead.
 */
export default function Calculator({
  permission = "full",
  onInsertGraph,
  defaultTab = "graphing",
}: {
  permission?: CalculatorPermission;
  onInsertGraph?: (dataUrl: string) => void;
  defaultTab?: CalculatorTab;
}) {
  const [tab, setTab] = useState<CalculatorTab>(
    permission === "scientific" && defaultTab === "graphing" ? "scientific" : defaultTab
  );

  if (permission === "none") {
    return (
      <div className="rounded-2xl border border-ink-200 p-5 text-sm leading-relaxed text-ink-500">
        <CalculatorIcon className="mb-2 h-6 w-6 text-ink-400" />
        <p className="font-bold text-ink-800">The calculator is turned off for this assignment.</p>
        <p className="mt-1">Your teacher set this assignment to “No Calculator”. Work it out by hand — you can still use the sketchpad.</p>
      </div>
    );
  }

  const tabs: Array<{ id: CalculatorTab; label: string; icon: typeof FunctionSquare }> = [
    ...(permission === "full" ? [{ id: "graphing" as CalculatorTab, label: "Graphing", icon: Grid3X3 }] : []),
    { id: "scientific", label: "Scientific & Fraction", icon: CalculatorIcon },
    { id: "solvers", label: "Solvers", icon: Sigma },
    { id: "formulas", label: "Formulas & Constants", icon: FunctionSquare },
    { id: "matrix", label: "Matrix", icon: Grid2x2 },
    { id: "intersections", label: "Intersections", icon: Spline },
  ];

  return (
    <div className="animate-fade-up">
      <div className="flex flex-wrap gap-1.5 rounded-2xl bg-ink-100/70 p-1.5">
        {tabs.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-semibold transition-all ${
              tab === id ? "bg-white text-brand-700 shadow-soft" : "text-ink-500 hover:text-ink-800"
            }`}
          >
            <Icon className="h-4 w-4" /> {label}
          </button>
        ))}
      </div>
      <div className="mt-4">
        {tab === "graphing" && permission === "full" && <GraphTab onInsertGraph={onInsertGraph} />}
        {tab === "scientific" && <ScientificTab />}
        {tab === "solvers" && <SolversTab />}
        {tab === "formulas" && <FormulaTab />}
        {tab === "matrix" && <MatrixTab />}
        {tab === "intersections" && <IntersectionsTab />}
      </div>
    </div>
  );
}
