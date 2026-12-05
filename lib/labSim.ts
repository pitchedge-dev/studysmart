/**
 * Lab & Science Experiment Simulator (Batch 3, item 21) — pure logic.
 *
 * Real computed physics / chemistry only — no fake data, no canned
 * "results". Every number below is calculated from the inputs with
 * the standard formula, and the inputs are the student's own.
 */

const G = 9.81; // m/s²

/** pH from hydrogen-ion concentration [H+] in mol/L. */
export function phFromConcentration(hPlus: number): number | null {
  if (!Number.isFinite(hPlus) || hPlus <= 0) return null;
  return -Math.log10(hPlus);
}

/** [H+] from a pH value. */
export function concentrationFromPh(ph: number): number | null {
  if (!Number.isFinite(ph)) return null;
  return Math.pow(10, -ph);
}

/** Acid / base / neutral label for a pH value (at 25 °C). */
export function phLabel(ph: number): "Acidic" | "Neutral" | "Basic" {
  if (ph < 7) return "Acidic";
  if (ph > 7) return "Basic";
  return "Neutral";
}

/** Ohm's law: V = I × R. Pass any two, get the third. */
export function ohmsLaw(args: { voltage?: number; current?: number; resistance?: number }): {
  voltage: number | null;
  current: number | null;
  resistance: number | null;
} {
  let { voltage, current, resistance } = args;
  if (voltage == null && current != null && resistance != null) voltage = current * resistance;
  if (current == null && voltage != null && resistance != null && resistance !== 0)
    current = voltage / resistance;
  if (resistance == null && voltage != null && current != null && current !== 0)
    resistance = voltage / current;
  return {
    voltage: voltage ?? null,
    current: current ?? null,
    resistance: resistance ?? null,
  };
}

/** Electrical power P = V × I (watts). */
export function powerFromVI(voltage: number, current: number): number {
  return voltage * current;
}

/** Equivalent resistance of resistors in series / parallel (ohms). */
export function equivalentResistance(resistors: number[], mode: "series" | "parallel"): number | null {
  const list = resistors.filter((r) => Number.isFinite(r) && r > 0);
  if (list.length === 0) return null;
  if (mode === "series") return list.reduce((a, b) => a + b, 0);
  const inv = list.reduce((a, b) => a + 1 / b, 0);
  return inv === 0 ? null : 1 / inv;
}

export type ProjectileResult = {
  rangeM: number;
  maxHeightM: number;
  flightTimeS: number;
  /** (x, y) points in metres, sampled along the flight — for drawing. */
  points: Array<{ x: number; y: number }>;
};

/** Projectile motion from launch speed (m/s) and angle (degrees). */
export function projectile(speedMs: number, angleDeg: number): ProjectileResult | null {
  if (!Number.isFinite(speedMs) || speedMs <= 0) return null;
  if (!Number.isFinite(angleDeg) || angleDeg <= 0 || angleDeg >= 90) return null;
  const angle = (angleDeg * Math.PI) / 180;
  const vx = speedMs * Math.cos(angle);
  const vy = speedMs * Math.sin(angle);
  const flightTimeS = (2 * vy) / G;
  const rangeM = vx * flightTimeS;
  const maxHeightM = (vy * vy) / (2 * G);
  const points: Array<{ x: number; y: number }> = [];
  for (let i = 0; i <= 20; i++) {
    const t = (flightTimeS * i) / 20;
    points.push({ x: vx * t, y: vy * t - 0.5 * G * t * t });
  }
  return { rangeM, maxHeightM, flightTimeS, points };
}

/** Best launch angle for maximum range on flat ground: 45°. */
export const OPTIMAL_PROJECTILE_ANGLE_DEG = 45;
