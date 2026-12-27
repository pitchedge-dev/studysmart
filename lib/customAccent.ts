/** Wave 96 pure custom-accent color math (no imports, testable). */

export function isHexColor(v: unknown): v is string {
  return typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v);
}

export function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
  else if (max === g) h = ((b - r) / d + 2) * 60;
  else h = ((r - g) / d + 4) * 60;
  return { h, s, l };
}

function hslToRgbTriplet(h: number, s: number, l: number): string {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0, g = 0, b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return [r, g, b].map((v) => Math.round((v + m) * 255)).join(" ");
}

/** Brand scale stops: fixed lightness ramp, saturation eased at
 *  the extremes so tints stay readable and 600 keeps white text
 *  contrast for typical picks. */
export const BRAND_STOPS: [number, number, number][] = [
  // [stop, lightness, saturationFactor]
  [50, 0.96, 0.55], [100, 0.92, 0.65], [200, 0.85, 0.75],
  [300, 0.74, 0.85], [400, 0.62, 0.95], [500, 0.53, 1],
  [600, 0.45, 1], [700, 0.38, 0.95], [800, 0.31, 0.9],
  [900, 0.24, 0.85], [950, 0.15, 0.8],
];

export function deriveBrandScale(hex: string): Record<string, string> {
  const { h, s } = hexToHsl(hex);
  const sat = Math.min(0.92, Math.max(0.35, s));
  const out: Record<string, string> = {};
  for (const [stop, l, f] of BRAND_STOPS) {
    out[`--brand-${stop}`] = hslToRgbTriplet(h, sat * f, l);
  }
  return out;
}

