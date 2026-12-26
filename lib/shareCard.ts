/**
 * Wave 63 — shareable result cards (#4).
 *
 * Pure data rules + a canvas renderer. The card is generated
 * entirely on the student's device from their REAL result (score,
 * topic, streak) — nothing is uploaded, and nothing is shared
 * until the student taps Share / Download / Copy themselves.
 * Preview always comes first (components/ShareResultCard.tsx).
 */

export type ShareCardKind = "test" | "arena";
export type ShareCardFormat = "square" | "story";

export interface ShareCardData {
  kind: ShareCardKind;
  /** e.g. "94%" or "1,240 pts" — the real headline result. */
  headline: string;
  /** The real topic / game title. */
  topic: string;
  /** e.g. "18 of 20 correct" — optional real detail line. */
  detail?: string;
  /** Real best streak, when the surface knows it. */
  streak?: number;
  /** Letter grade for final tests, when known. */
  grade?: string;
}

export const SHARE_CARD_SIZES: Record<ShareCardFormat, { width: number; height: number }> = {
  square: { width: 1080, height: 1080 },
  story: { width: 1080, height: 1920 },
};

export const SITE_URL = "https://studysmart-tau.vercel.app";
export const SITE_LABEL = "studysmart-tau.vercel.app";

const MAX_TOPIC = 90;
const MAX_HEADLINE = 24;
const MAX_DETAIL = 80;

/** Clamp + clean card data. Returns null when there is no real
 *  result to share (never invent a score). */
export function normalizeShareCardData(data: ShareCardData): ShareCardData | null {
  const headline = (data.headline ?? "").trim().slice(0, MAX_HEADLINE);
  const topic = (data.topic ?? "").trim().replace(/\s+/g, " ").slice(0, MAX_TOPIC);
  if (!headline || !topic) return null;
  const detail = data.detail?.trim().replace(/\s+/g, " ").slice(0, MAX_DETAIL);
  const streak =
    typeof data.streak === "number" && Number.isFinite(data.streak) && data.streak > 1
      ? Math.floor(data.streak)
      : undefined;
  const grade = data.grade?.trim().slice(0, 3) || undefined;
  return { kind: data.kind, headline, topic, detail: detail || undefined, streak, grade };
}

export function shareCardEyebrow(kind: ShareCardKind): string {
  return kind === "arena" ? "BATTLE ARENA RESULT" : "FINAL TEST RESULT";
}

export function shareCardHeadlineLine(data: ShareCardData): string {
  return data.kind === "arena"
    ? `I scored ${data.headline} in Battle Arena`
    : `I scored ${data.headline}${data.grade ? ` (${data.grade})` : ""} on my final test`;
}

/** Text that rides along with the image / copied link. */
export function shareCardText(data: ShareCardData): string {
  const bits = [`${shareCardHeadlineLine(data)} — ${data.topic}.`];
  if (data.detail) bits.push(`${data.detail}.`);
  if (data.streak) bits.push(`Best streak: ${data.streak} in a row.`);
  bits.push(`Made with StudySMART: ${SITE_URL}`);
  return bits.join(" ");
}

export function shareCardFilename(data: ShareCardData, format: ShareCardFormat): string {
  const slug = data.topic
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "result";
  return `studysmart-${data.kind}-${slug}-${format}.png`;
}

/** Split text into lines that fit maxWidth at the current font. */
export function wrapLines(
  measure: (s: string) => number,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (measure(next) <= maxWidth || !line) {
      line = next;
    } else {
      lines.push(line);
      line = word;
      if (lines.length === maxLines - 1) break;
    }
  }
  if (line && lines.length < maxLines) {
    // Anything left over after the line cap gets an ellipsis.
    const used = lines.join(" ").split(/\s+/).filter(Boolean).length + line.split(/\s+/).length;
    lines.push(used < words.length ? `${line}…` : line);
  }
  return lines.slice(0, maxLines);
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number, y: number, w: number, h: number, r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/**
 * Draw the card onto a canvas sized for the format. Brand look:
 * deep indigo → violet gradient, amber accent, white type, logo
 * mark + wordmark top-left, site URL in the footer. No external
 * images or fonts, so it renders identically offline.
 */
export function drawShareCard(
  canvas: HTMLCanvasElement,
  rawData: ShareCardData,
  format: ShareCardFormat,
): boolean {
  const data = normalizeShareCardData(rawData);
  if (!data) return false;
  const { width: W, height: H } = SHARE_CARD_SIZES[format];
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return false;

  const story = format === "story";
  const pad = 84;
  const centerX = W / 2;

  // Background gradient + soft decorative rings (no cheap shapes:
  // two large translucent circles, clipped by the edges).
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, "#312e81");
  bg.addColorStop(0.55, "#5b21b6");
  bg.addColorStop(1, "#7c2d12");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  ctx.save();
  ctx.globalAlpha = 0.16;
  ctx.fillStyle = "#f59e0b";
  ctx.beginPath(); ctx.arc(W - 60, story ? 420 : 120, 340, 0, Math.PI * 2); ctx.fill();
  ctx.globalAlpha = 0.12;
  ctx.fillStyle = "#38bdf8";
  ctx.beginPath(); ctx.arc(40, H - (story ? 520 : 140), 300, 0, Math.PI * 2); ctx.fill();
  ctx.restore();

  // Header: logo mark + wordmark.
  const headY = story ? 240 : 96;
  ctx.save();
  const logoGrad = ctx.createLinearGradient(pad, headY, pad + 92, headY + 92);
  logoGrad.addColorStop(0, "#6366f1");
  logoGrad.addColorStop(1, "#f59e0b");
  ctx.fillStyle = logoGrad;
  roundRect(ctx, pad, headY, 92, 92, 24);
  ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.font = "800 56px system-ui, -apple-system, 'Segoe UI', sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("S", pad + 46, headY + 50);
  ctx.textAlign = "left";
  ctx.font = "800 52px system-ui, -apple-system, 'Segoe UI', sans-serif";
  ctx.fillText("Study", pad + 116, headY + 48);
  const studyW = ctx.measureText("Study").width;
  ctx.fillStyle = "#fbbf24";
  ctx.fillText("SMART", pad + 116 + studyW, headY + 48);
  ctx.restore();

  // Eyebrow.
  let y = headY + (story ? 330 : 196);
  ctx.save();
  ctx.textAlign = "center";
  ctx.fillStyle = "#fcd34d";
  ctx.font = "800 34px system-ui, -apple-system, 'Segoe UI', sans-serif";
  ctx.fillText(shareCardEyebrow(data.kind), centerX, y);
  ctx.restore();

  // Headline score.
  y += story ? 210 : 148;
  ctx.save();
  ctx.textAlign = "center";
  ctx.fillStyle = "#ffffff";
  ctx.font = `900 ${story ? 190 : 168}px system-ui, -apple-system, 'Segoe UI', sans-serif`;
  // Shrink to fit very long headlines (e.g. big point totals).
  const headlineW = ctx.measureText(data.headline).width;
  if (headlineW > W - pad * 2) {
    const size = Math.floor((story ? 190 : 168) * ((W - pad * 2) / headlineW));
    ctx.font = `900 ${size}px system-ui, -apple-system, 'Segoe UI', sans-serif`;
  }
  ctx.fillText(data.headline, centerX, y);
  ctx.restore();

  // Grade chip (final tests).
  if (data.grade) {
    y += story ? 96 : 82;
    ctx.save();
    ctx.font = "800 40px system-ui, -apple-system, 'Segoe UI', sans-serif";
    const label = `Grade ${data.grade}`;
    const w = ctx.measureText(label).width + 64;
    ctx.fillStyle = "rgba(255,255,255,0.16)";
    roundRect(ctx, centerX - w / 2, y - 44, w, 72, 36);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "center";
    ctx.fillText(label, centerX, y + 14);
    ctx.restore();
    y += 40;
  }

  // Topic, wrapped.
  y += story ? 150 : 102;
  ctx.save();
  ctx.textAlign = "center";
  ctx.fillStyle = "#ffffff";
  ctx.font = `800 ${story ? 62 : 56}px system-ui, -apple-system, 'Segoe UI', sans-serif`;
  const topicLines = wrapLines((s) => ctx.measureText(s).width, data.topic, W - pad * 2, story ? 3 : 2);
  for (const line of topicLines) {
    ctx.fillText(line, centerX, y);
    y += story ? 76 : 68;
  }
  ctx.restore();

  // Detail + streak line.
  const subBits = [data.detail, data.streak ? `🔥 ${data.streak} in a row` : undefined]
    .filter(Boolean)
    .join("  ·  ");
  if (subBits) {
    y += 26;
    ctx.save();
    ctx.textAlign = "center";
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    ctx.font = "600 42px system-ui, -apple-system, 'Segoe UI', sans-serif";
    const lines = wrapLines((s) => ctx.measureText(s).width, subBits, W - pad * 2, story ? 2 : 1);
    for (const line of lines) {
      ctx.fillText(line, centerX, y);
      y += 56;
    }
    ctx.restore();
  }

  // Footer: divider + URL + tagline.
  const footY = H - (story ? 300 : 150);
  ctx.save();
  ctx.strokeStyle = "rgba(255,255,255,0.28)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(pad, footY - 64);
  ctx.lineTo(W - pad, footY - 64);
  ctx.stroke();
  ctx.textAlign = "center";
  ctx.fillStyle = "#ffffff";
  ctx.font = "800 44px system-ui, -apple-system, 'Segoe UI', sans-serif";
  ctx.fillText(SITE_LABEL, centerX, footY + 8);
  ctx.fillStyle = "rgba(255,255,255,0.75)";
  ctx.font = "600 34px system-ui, -apple-system, 'Segoe UI', sans-serif";
  ctx.fillText("Your notes in. A full study kit out.", centerX, footY + 64);
  ctx.restore();

  return true;
}
