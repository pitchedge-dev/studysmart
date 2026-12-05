"use client";

import { useMemo, useState } from "react";
import { FlaskConical } from "lucide-react";
import {
  concentrationFromPh,
  equivalentResistance,
  ohmsLaw,
  phFromConcentration,
  phLabel,
  powerFromVI,
  projectile,
} from "@/lib/labSim";

/**
 * Lab & Science Experiment Simulator (Batch 3, item 21).
 *
 * Interactive pH, circuit resistance and projectile angles — every
 * number is computed live from the student's inputs with the real
 * formula (see lib/labSim.ts). No fake data, no canned results: move
 * a slider and the answer changes because the maths changed.
 */
type Tab = "ph" | "circuit" | "projectile";

export default function LabSimulator() {
  const [tab, setTab] = useState<Tab>("ph");

  // pH
  const [hPlus, setHPlus] = useState(0.001);
  const ph = useMemo(() => phFromConcentration(hPlus), [hPlus]);

  // Circuit
  const [voltage, setVoltage] = useState(12);
  const [resistance, setResistance] = useState(6);
  const [extraResistors, setExtraResistors] = useState("10, 20");
  const [circuitMode, setCircuitMode] = useState<"series" | "parallel">("series");
  const ohms = useMemo(() => ohmsLaw({ voltage, resistance }), [voltage, resistance]);
  const eqR = useMemo(() => {
    const list = extraResistors.split(",").map((s) => Number(s.trim())).filter((n) => Number.isFinite(n) && n > 0);
    return equivalentResistance(list, circuitMode);
  }, [extraResistors, circuitMode]);

  // Projectile
  const [speed, setSpeed] = useState(20);
  const [angle, setAngle] = useState(45);
  const proj = useMemo(() => projectile(speed, angle), [speed, angle]);
  const maxX = proj ? Math.max(1, proj.rangeM) : 1;
  const maxY = proj ? Math.max(1, proj.maxHeightM) : 1;

  return (
    <div className="card p-4 sm:p-5">
      <p className="flex items-center gap-2 text-base font-extrabold tracking-tight text-ink-900">
        <FlaskConical className="h-5 w-5 text-brand-600" /> Lab Simulator — real physics &amp; chemistry
      </p>
      <div className="mt-3 flex flex-wrap gap-2" role="tablist" aria-label="Experiments">
        {(
          [
            ["ph", "pH Scale"],
            ["circuit", "Circuit Resistance"],
            ["projectile", "Projectile Motion"],
          ] as Array<[Tab, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`rounded-full px-3 py-1.5 text-xs font-bold ring-1 ring-inset ${
              tab === id ? "bg-brand-600 text-white ring-brand-600" : "bg-white text-ink-700 ring-ink-200"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "ph" && (
        <div className="mt-4 space-y-3">
          <label className="block text-sm font-bold text-ink-900">
            Hydrogen-ion concentration [H⁺]: {hPlus.toExponential(1)} mol/L
            <input
              type="range"
              min={-7}
              max={0}
              step={0.1}
              value={Math.log10(hPlus)}
              onChange={(e) => setHPlus(Math.pow(10, Number(e.target.value)))}
              className="mt-1 w-full"
              aria-label="Hydrogen ion concentration"
            />
          </label>
          <div className="rounded-xl bg-brand-50 p-4">
            <p className="text-2xl font-extrabold text-ink-900">
              pH {ph === null ? "—" : ph.toFixed(2)} · {ph === null ? "" : phLabel(ph)}
            </p>
            <p className="mt-1 text-sm font-medium text-ink-600">
              pH = −log₁₀[H⁺]. At 25 °C, below 7 is acidic, 7 is neutral, above 7 is basic.
            </p>
          </div>
          <label className="block text-sm font-bold text-ink-900">
            Or type a pH to see its [H⁺]:
            <input
              type="number"
              min={0}
              max={14}
              step={0.1}
              defaultValue={3}
              onChange={(e) => {
                const c = concentrationFromPh(Number(e.target.value));
                if (c !== null) setHPlus(c);
              }}
              className="mt-1 w-full rounded-xl border border-ink-200 px-3 py-2 text-sm font-medium"
            />
          </label>
        </div>
      )}

      {tab === "circuit" && (
        <div className="mt-4 space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm font-bold text-ink-900">
              Voltage: {voltage} V
              <input type="range" min={1} max={24} step={1} value={voltage} onChange={(e) => setVoltage(Number(e.target.value))} className="mt-1 w-full" aria-label="Voltage" />
            </label>
            <label className="block text-sm font-bold text-ink-900">
              Resistance: {resistance} Ω
              <input type="range" min={1} max={100} step={1} value={resistance} onChange={(e) => setResistance(Number(e.target.value))} className="mt-1 w-full" aria-label="Resistance" />
            </label>
          </div>
          <div className="rounded-xl bg-brand-50 p-4">
            <p className="text-lg font-extrabold text-ink-900">
              Current I = V ÷ R = {ohms.current === null ? "—" : ohms.current.toFixed(2)} A · Power P = V × I ={" "}
              {ohms.current === null ? "—" : powerFromVI(voltage, ohms.current).toFixed(1)} W
            </p>
          </div>
          <label className="block text-sm font-bold text-ink-900">
            Resistors (Ω, comma-separated):
            <input
              type="text"
              value={extraResistors}
              onChange={(e) => setExtraResistors(e.target.value)}
              className="mt-1 w-full rounded-xl border border-ink-200 px-3 py-2 text-sm font-medium"
            />
          </label>
          <div className="flex gap-2">
            {(["series", "parallel"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setCircuitMode(m)}
                className={`rounded-full px-3 py-1.5 text-xs font-bold capitalize ${circuitMode === m ? "bg-brand-600 text-white" : "bg-ink-100 text-ink-700"}`}
              >
                {m}
              </button>
            ))}
          </div>
          <p className="text-sm font-bold text-ink-900">
            Equivalent resistance ({circuitMode}): {eqR === null ? "—" : `${eqR.toFixed(2)} Ω`}
          </p>
        </div>
      )}

      {tab === "projectile" && (
        <div className="mt-4 space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm font-bold text-ink-900">
              Launch speed: {speed} m/s
              <input type="range" min={5} max={50} step={1} value={speed} onChange={(e) => setSpeed(Number(e.target.value))} className="mt-1 w-full" aria-label="Launch speed" />
            </label>
            <label className="block text-sm font-bold text-ink-900">
              Launch angle: {angle}°
              <input type="range" min={5} max={85} step={1} value={angle} onChange={(e) => setAngle(Number(e.target.value))} className="mt-1 w-full" aria-label="Launch angle" />
            </label>
          </div>
          {proj && (
            <>
              <svg viewBox="0 0 400 200" className="w-full rounded-xl bg-ink-50" role="img" aria-label={`Projectile arc: range ${proj.rangeM.toFixed(1)} metres, max height ${proj.maxHeightM.toFixed(1)} metres`}>
                <line x1={10} y1={190} x2={390} y2={190} stroke="#94a3b8" strokeWidth={2} />
                <polyline
                  points={proj.points.map((p) => `${10 + (p.x / maxX) * 370},${190 - (p.y / maxY) * 170}`).join(" ")}
                  fill="none"
                  stroke="#4f46e5"
                  strokeWidth={3}
                />
                <circle cx={10} cy={190} r={5} fill="#db2777" />
              </svg>
              <div className="rounded-xl bg-brand-50 p-4 text-sm font-bold text-ink-900">
                Range: {proj.rangeM.toFixed(1)} m · Max height: {proj.maxHeightM.toFixed(1)} m · Flight time:{" "}
                {proj.flightTimeS.toFixed(2)} s
                <span className="block font-medium text-ink-600">
                  Try 45° for the longest range on flat ground — the maths says so, not the app.
                </span>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
