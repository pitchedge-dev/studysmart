/**
 * Canvas renderer for the explainer .webm download (Wave 41
 * Job B). Draws the same Psychology-of-People style the live
 * player shows — dressed set, big expressive character, visual
 * gag, punch-in zoom, bold burned-in captions — from the pure
 * styled frame in lib/videoStyle.ts, so the download and the
 * player can never drift into different styles.
 *
 * Before Wave 41 this drawing lived inside VideoStudio and drew
 * a gradient, a key phrase and step text on an empty backdrop.
 * Extracted here so it can be rendered and inspected locally
 * (frame grabs) without the whole app.
 */
import {
  isPracticeScene,
  visualStepsForScene,
  type ExplainerScene,
} from "./videoExplainer";
import {
  SET_PALETTES,
  SET_PROPS,
  type Expression,
  type SetKind,
  type SetProp,
  type StyledFrame,
} from "./videoStyle";

type Ctx = CanvasRenderingContext2D;

function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/** Wrap text centred at (x, y); returns the number of lines drawn. */
export function wrapText(
  ctx: Ctx,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  maxLines = 4
): number {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = w;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  const shown = lines.slice(0, maxLines);
  if (lines.length > maxLines && shown.length > 0) {
    shown[shown.length - 1] = `${shown[shown.length - 1]}…`;
  }
  shown.forEach((l, i) => ctx.fillText(l, x, y + i * lineHeight));
  return shown.length;
}

// ---------------------------------------------------------------------------
// Dressed-set props. Fixed stage positions (fractions of W/H) so
// every set is dressed the same way in the player (SVG) and here.
// ---------------------------------------------------------------------------

export function drawProp(ctx: Ctx, prop: SetProp, W: number, H: number, elapsedMs: number) {
  const u = W / 1280; // unit scale (design width 1280)
  ctx.save();
  switch (prop) {
    case "board": {
      ctx.fillStyle = "rgba(15,60,50,0.92)";
      roundRect(ctx, W * 0.04, H * 0.1, W * 0.34, H * 0.34, 14 * u);
      ctx.fill();
      ctx.strokeStyle = "#d6a860";
      ctx.lineWidth = 8 * u;
      ctx.stroke();
      ctx.strokeStyle = "rgba(255,255,255,0.55)";
      ctx.lineWidth = 4 * u;
      for (let i = 0; i < 3; i += 1) {
        ctx.beginPath();
        ctx.moveTo(W * 0.07, H * (0.19 + i * 0.08));
        ctx.lineTo(W * (0.3 - i * 0.05), H * (0.19 + i * 0.08));
        ctx.stroke();
      }
      break;
    }
    case "window": {
      ctx.fillStyle = "rgba(186,230,253,0.95)";
      roundRect(ctx, W * 0.86, H * 0.08, W * 0.1, H * 0.26, 10 * u);
      ctx.fill();
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 6 * u;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(W * 0.91, H * 0.08);
      ctx.lineTo(W * 0.91, H * 0.34);
      ctx.moveTo(W * 0.86, H * 0.21);
      ctx.lineTo(W * 0.96, H * 0.21);
      ctx.stroke();
      ctx.fillStyle = "#fde047";
      ctx.beginPath();
      ctx.arc(W * 0.885, H * 0.14, 16 * u, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case "bookshelf": {
      ctx.fillStyle = "#7c4a21";
      roundRect(ctx, W * 0.03, H * 0.42, W * 0.13, H * 0.4, 8 * u);
      ctx.fill();
      const bookColors = ["#ef4444", "#f59e0b", "#22c55e", "#3b82f6", "#a855f7", "#ec4899"];
      for (let shelf = 0; shelf < 3; shelf += 1) {
        for (let b = 0; b < 6; b += 1) {
          ctx.fillStyle = bookColors[(shelf * 6 + b) % bookColors.length];
          const bh = H * (0.075 + ((b * 7 + shelf * 3) % 3) * 0.008);
          ctx.fillRect(
            W * 0.042 + b * W * 0.018,
            H * (0.5 + shelf * 0.125) - bh,
            W * 0.014,
            bh
          );
        }
        ctx.fillStyle = "#5b3413";
        ctx.fillRect(W * 0.03, H * (0.5 + shelf * 0.125), W * 0.13, 6 * u);
      }
      break;
    }
    case "rug": {
      ctx.fillStyle = "rgba(255,255,255,0.16)";
      ctx.beginPath();
      ctx.ellipse(W * 0.5, H * 0.9, W * 0.34, H * 0.07, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,0.12)";
      ctx.beginPath();
      ctx.ellipse(W * 0.5, H * 0.9, W * 0.24, H * 0.045, 0, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case "plant": {
      const px = W * 0.93;
      const py = H * 0.82;
      ctx.fillStyle = "#b45309";
      ctx.beginPath();
      ctx.moveTo(px - 34 * u, py);
      ctx.lineTo(px + 34 * u, py);
      ctx.lineTo(px + 24 * u, py + 58 * u);
      ctx.lineTo(px - 24 * u, py + 58 * u);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = "#16a34a";
      ctx.lineWidth = 7 * u;
      for (let i = -2; i <= 2; i += 1) {
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.quadraticCurveTo(px + i * 26 * u, py - 60 * u, px + i * 40 * u, py - 92 * u);
        ctx.stroke();
        ctx.fillStyle = "#22c55e";
        ctx.beginPath();
        ctx.ellipse(px + i * 40 * u, py - 96 * u, 18 * u, 10 * u, i * 0.5, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case "poster": {
      ctx.fillStyle = "#fef9c3";
      roundRect(ctx, W * 0.66, H * 0.06, W * 0.09, H * 0.17, 6 * u);
      ctx.fill();
      ctx.fillStyle = "#f59e0b";
      ctx.beginPath();
      ctx.arc(W * 0.705, H * 0.13, 22 * u, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#92400e";
      ctx.fillRect(W * 0.678, H * 0.185, W * 0.054, 6 * u);
      ctx.fillRect(W * 0.686, H * 0.205, W * 0.038, 6 * u);
      break;
    }
    case "lamp": {
      const lx = W * 0.07;
      ctx.strokeStyle = "#334155";
      ctx.lineWidth = 7 * u;
      ctx.beginPath();
      ctx.moveTo(lx, H * 0.82);
      ctx.lineTo(lx, H * 0.52);
      ctx.stroke();
      ctx.fillStyle = "#fde68a";
      ctx.beginPath();
      ctx.moveTo(lx - 42 * u, H * 0.52);
      ctx.lineTo(lx + 42 * u, H * 0.52);
      ctx.lineTo(lx + 26 * u, H * 0.4);
      ctx.lineTo(lx - 26 * u, H * 0.4);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case "sun": {
      const sx = W * 0.88;
      const sy = H * 0.16;
      ctx.strokeStyle = "#facc15";
      ctx.lineWidth = 8 * u;
      for (let i = 0; i < 8; i += 1) {
        const a = (i / 8) * Math.PI * 2 + elapsedMs / 4000;
        ctx.beginPath();
        ctx.moveTo(sx + Math.cos(a) * 58 * u, sy + Math.sin(a) * 58 * u);
        ctx.lineTo(sx + Math.cos(a) * 82 * u, sy + Math.sin(a) * 82 * u);
        ctx.stroke();
      }
      ctx.fillStyle = "#fde047";
      ctx.beginPath();
      ctx.arc(sx, sy, 52 * u, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case "clouds": {
      ctx.fillStyle = "rgba(255,255,255,0.9)";
      const drift = ((elapsedMs / 90) % (W * 0.2)) - W * 0.1;
      for (const [cx, cy, s] of [
        [0.18, 0.14, 1],
        [0.55, 0.1, 0.7],
        [0.72, 0.2, 0.85],
      ] as const) {
        const x = W * cx + drift * s;
        const y = H * cy;
        ctx.beginPath();
        ctx.ellipse(x, y, 70 * u * s, 30 * u * s, 0, 0, Math.PI * 2);
        ctx.ellipse(x - 45 * u * s, y + 8 * u, 45 * u * s, 22 * u * s, 0, 0, Math.PI * 2);
        ctx.ellipse(x + 48 * u * s, y + 8 * u, 48 * u * s, 24 * u * s, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case "fence": {
      ctx.fillStyle = "#a16207";
      for (let i = 0; i < 14; i += 1) {
        const x = W * 0.02 + i * W * 0.07;
        ctx.fillRect(x, H * 0.66, W * 0.035, H * 0.16);
        ctx.beginPath();
        ctx.moveTo(x, H * 0.66);
        ctx.lineTo(x + W * 0.0175, H * 0.625);
        ctx.lineTo(x + W * 0.035, H * 0.66);
        ctx.fill();
      }
      ctx.fillRect(0, H * 0.71, W, 10 * u);
      ctx.fillRect(0, H * 0.78, W, 10 * u);
      break;
    }
    case "tree": {
      const tx = W * 0.09;
      ctx.fillStyle = "#854d0e";
      ctx.fillRect(tx - 16 * u, H * 0.52, 32 * u, H * 0.3);
      ctx.fillStyle = "#15803d";
      for (const [dx, dy, r] of [
        [0, -70, 78],
        [-62, -20, 58],
        [62, -20, 58],
        [0, 10, 66],
      ] as const) {
        ctx.beginPath();
        ctx.arc(tx + dx * u, H * 0.52 + dy * u, r * u, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = "#ef4444";
      for (const [dx, dy] of [[-40, -60], [30, -90], [55, -10], [-15, 0]] as const) {
        ctx.beginPath();
        ctx.arc(tx + dx * u, H * 0.52 + dy * u, 10 * u, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case "flowers": {
      const colors = ["#ec4899", "#f59e0b", "#a855f7", "#ef4444", "#ffffff"];
      for (let i = 0; i < 12; i += 1) {
        const x = W * (0.05 + i * 0.08);
        const y = H * (0.86 + (i % 3) * 0.035);
        ctx.strokeStyle = "#16a34a";
        ctx.lineWidth = 4 * u;
        ctx.beginPath();
        ctx.moveTo(x, y + 26 * u);
        ctx.lineTo(x, y);
        ctx.stroke();
        ctx.fillStyle = colors[i % colors.length];
        for (let p = 0; p < 5; p += 1) {
          const a = (p / 5) * Math.PI * 2;
          ctx.beginPath();
          ctx.arc(x + Math.cos(a) * 11 * u, y + Math.sin(a) * 11 * u, 9 * u, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = "#fde047";
        ctx.beginPath();
        ctx.arc(x, y, 7 * u, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case "flask": {
      const fx = W * 0.9;
      const fy = H * 0.62;
      ctx.fillStyle = "rgba(224,242,254,0.9)";
      ctx.beginPath();
      ctx.moveTo(fx - 14 * u, fy - 90 * u);
      ctx.lineTo(fx + 14 * u, fy - 90 * u);
      ctx.lineTo(fx + 14 * u, fy - 40 * u);
      ctx.lineTo(fx + 52 * u, fy + 50 * u);
      ctx.lineTo(fx - 52 * u, fy + 50 * u);
      ctx.lineTo(fx - 14 * u, fy - 40 * u);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = "#22c55e";
      ctx.beginPath();
      ctx.moveTo(fx - 38 * u, fy + 22 * u);
      ctx.lineTo(fx + 38 * u, fy + 22 * u);
      ctx.lineTo(fx + 52 * u, fy + 50 * u);
      ctx.lineTo(fx - 52 * u, fy + 50 * u);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,0.85)";
      for (let i = 0; i < 4; i += 1) {
        const rise = ((elapsedMs / 14 + i * 37) % 60) * u;
        ctx.beginPath();
        ctx.arc(fx + (i - 1.5) * 16 * u, fy + 40 * u - rise, (5 + i) * u, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case "beaker": {
      const bx = W * 0.08;
      const by = H * 0.66;
      ctx.fillStyle = "rgba(224,242,254,0.9)";
      roundRect(ctx, bx - 42 * u, by - 80 * u, 84 * u, 120 * u, 10 * u);
      ctx.fill();
      ctx.fillStyle = "#3b82f6";
      ctx.fillRect(bx - 42 * u, by - 10 * u, 84 * u, 50 * u);
      ctx.strokeStyle = "rgba(255,255,255,0.8)";
      ctx.lineWidth = 4 * u;
      for (let i = 0; i < 3; i += 1) {
        ctx.beginPath();
        ctx.moveTo(bx + 18 * u, by - 55 * u + i * 30 * u);
        ctx.lineTo(bx + 36 * u, by - 55 * u + i * 30 * u);
        ctx.stroke();
      }
      break;
    }
    case "stars": {
      ctx.fillStyle = "rgba(255,255,255,0.9)";
      for (let i = 0; i < 40; i += 1) {
        const x = ((i * 173) % 100) / 100 * W;
        const y = ((i * 97) % 60) / 100 * H;
        const tw = 2 + ((i * 13) % 3) + Math.sin(elapsedMs / 500 + i) * 1.2;
        ctx.beginPath();
        ctx.arc(x, y, Math.max(1, tw * u), 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case "planet": {
      const px = W * 0.88;
      const py = H * 0.2;
      ctx.fillStyle = "#f59e0b";
      ctx.beginPath();
      ctx.arc(px, py, 56 * u, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "rgba(217,119,6,0.7)";
      ctx.beginPath();
      ctx.arc(px - 18 * u, py - 12 * u, 14 * u, 0, Math.PI * 2);
      ctx.arc(px + 22 * u, py + 20 * u, 10 * u, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "rgba(253,224,71,0.9)";
      ctx.lineWidth = 10 * u;
      ctx.beginPath();
      ctx.ellipse(px, py + 8 * u, 92 * u, 24 * u, -0.25, 0, Math.PI * 2);
      ctx.stroke();
      break;
    }
    case "moon": {
      const mx = W * 0.1;
      const my = H * 0.16;
      ctx.fillStyle = "#e2e8f0";
      ctx.beginPath();
      ctx.arc(mx, my, 46 * u, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "rgba(148,163,184,0.8)";
      ctx.beginPath();
      ctx.arc(mx - 14 * u, my - 8 * u, 10 * u, 0, Math.PI * 2);
      ctx.arc(mx + 16 * u, my + 14 * u, 8 * u, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case "rocket": {
      const rx = W * 0.08;
      const ry = H * 0.62 + Math.sin(elapsedMs / 600) * 8 * u;
      ctx.fillStyle = "#f8fafc";
      ctx.beginPath();
      ctx.ellipse(rx, ry, 34 * u, 78 * u, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#ef4444";
      ctx.beginPath();
      ctx.moveTo(rx - 34 * u, ry + 40 * u);
      ctx.lineTo(rx - 64 * u, ry + 92 * u);
      ctx.lineTo(rx - 20 * u, ry + 78 * u);
      ctx.closePath();
      ctx.moveTo(rx + 34 * u, ry + 40 * u);
      ctx.lineTo(rx + 64 * u, ry + 92 * u);
      ctx.lineTo(rx + 20 * u, ry + 78 * u);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = "#38bdf8";
      ctx.beginPath();
      ctx.arc(rx, ry - 26 * u, 17 * u, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#f97316";
      ctx.beginPath();
      ctx.moveTo(rx - 16 * u, ry + 78 * u);
      ctx.lineTo(rx, ry + (118 + Math.sin(elapsedMs / 90) * 10) * u);
      ctx.lineTo(rx + 16 * u, ry + 78 * u);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case "curtain": {
      ctx.fillStyle = "#991b1b";
      for (const side of [0, 1] as const) {
        const x0 = side === 0 ? 0 : W;
        const dir = side === 0 ? 1 : -1;
        ctx.beginPath();
        ctx.moveTo(x0, 0);
        ctx.lineTo(x0 + dir * W * 0.14, 0);
        ctx.quadraticCurveTo(x0 + dir * W * 0.05, H * 0.45, x0 + dir * W * 0.11, H * 0.84);
        ctx.lineTo(x0, H * 0.84);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = "rgba(0,0,0,0.18)";
        for (let i = 1; i < 4; i += 1) {
          ctx.fillRect(x0 + dir * W * 0.03 * i - 4 * u, 0, 8 * u, H * 0.8);
        }
        ctx.fillStyle = "#991b1b";
      }
      ctx.fillRect(0, 0, W, H * 0.06);
      break;
    }
    case "spotlight": {
      const grad = ctx.createLinearGradient(W * 0.5, 0, W * 0.5, H * 0.9);
      grad.addColorStop(0, "rgba(254,249,195,0.4)");
      grad.addColorStop(1, "rgba(254,249,195,0.05)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(W * 0.46, 0);
      ctx.lineTo(W * 0.54, 0);
      ctx.lineTo(W * 0.78, H * 0.92);
      ctx.lineTo(W * 0.22, H * 0.92);
      ctx.closePath();
      ctx.fill();
      break;
    }
  }
  ctx.restore();
}

// ---------------------------------------------------------------------------
// The big expressive character. Same design as the SVG player
// character (components/ExplainerArt.tsx): round head, hair tuft,
// huge eyes/brows/mouth per expression, simple body + arms.
// (cx, groundY) is where the feet stand; `size` is head radius.
// ---------------------------------------------------------------------------

export function drawCharacter(
  ctx: Ctx,
  cx: number,
  groundY: number,
  size: number,
  expression: Expression,
  elapsedMs: number
) {
  const bob = Math.sin(elapsedMs / 420) * size * 0.045;
  const headR = size;
  const headY = groundY - size * 2.55 + bob;
  const bodyTop = headY + headR * 0.82;
  ctx.save();

  // Arms (behind body): raised for wow/proud, pointing for curious.
  ctx.strokeStyle = "#f59e0b";
  ctx.lineWidth = size * 0.34;
  ctx.lineCap = "round";
  const arm = (sx: number, sy: number, ex: number, ey: number) => {
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.quadraticCurveTo((sx + ex) / 2, (sy + ey) / 2 - size * 0.1, ex, ey);
    ctx.stroke();
  };
  const shoulderY = bodyTop + size * 0.35;
  if (expression === "wow" || expression === "proud") {
    arm(cx - size * 0.55, shoulderY, cx - size * 1.35, shoulderY - size * 1.1);
    arm(cx + size * 0.55, shoulderY, cx + size * 1.35, shoulderY - size * 1.1);
  } else if (expression === "curious") {
    arm(cx - size * 0.55, shoulderY, cx - size * 1.15, shoulderY + size * 0.55);
    arm(cx + size * 0.55, shoulderY, cx + size * 1.5, shoulderY - size * 0.25);
  } else if (expression === "thinking") {
    arm(cx - size * 0.55, shoulderY, cx - size * 1.1, shoulderY + size * 0.7);
    arm(cx + size * 0.55, shoulderY, cx + size * 0.72, headY + headR * 0.55);
  } else {
    arm(cx - size * 0.55, shoulderY, cx - size * 1.2, shoulderY + size * 0.45);
    arm(cx + size * 0.55, shoulderY, cx + size * 1.2, shoulderY + size * 0.45);
  }

  // Body + legs/shoes.
  ctx.fillStyle = "#2563eb";
  roundRect(ctx, cx - size * 0.68, bodyTop, size * 1.36, groundY - bodyTop - size * 0.28, size * 0.4);
  ctx.fill();
  ctx.fillStyle = "#1e3a8a";
  ctx.fillRect(cx - size * 0.55, groundY - size * 0.34, size * 0.42, size * 0.3);
  ctx.fillRect(cx + size * 0.13, groundY - size * 0.34, size * 0.42, size * 0.3);
  ctx.fillStyle = "#111827";
  roundRect(ctx, cx - size * 0.68, groundY - size * 0.14, size * 0.62, size * 0.16, size * 0.08);
  ctx.fill();
  roundRect(ctx, cx + size * 0.06, groundY - size * 0.14, size * 0.62, size * 0.16, size * 0.08);
  ctx.fill();
  // Shirt star.
  ctx.fillStyle = "#fde047";
  ctx.beginPath();
  ctx.arc(cx, bodyTop + size * 0.55, size * 0.2, 0, Math.PI * 2);
  ctx.fill();

  // Head.
  ctx.fillStyle = "#ffd9b3";
  ctx.beginPath();
  ctx.arc(cx, headY, headR, 0, Math.PI * 2);
  ctx.fill();
  // Hair tuft.
  ctx.fillStyle = "#7c2d12";
  ctx.beginPath();
  ctx.arc(cx, headY - headR * 0.72, headR * 0.78, Math.PI * 1.02, Math.PI * 1.98);
  ctx.quadraticCurveTo(cx, headY - headR * 0.52, cx - headR * 0.78, headY - headR * 0.72);
  ctx.fill();
  // Cheeks.
  ctx.fillStyle = "rgba(244,114,182,0.55)";
  ctx.beginPath();
  ctx.arc(cx - headR * 0.58, headY + headR * 0.3, headR * 0.17, 0, Math.PI * 2);
  ctx.arc(cx + headR * 0.58, headY + headR * 0.3, headR * 0.17, 0, Math.PI * 2);
  ctx.fill();

  const eyeY = headY - headR * 0.05;
  const eyeDX = headR * 0.36;
  const blink = elapsedMs % 3400 > 3260;
  ctx.fillStyle = "#111827";
  ctx.strokeStyle = "#111827";
  ctx.lineCap = "round";

  const openEye = (x: number, r: number, lookX = 0, lookY = 0) => {
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(x, eyeY, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#111827";
    ctx.beginPath();
    ctx.arc(x + lookX, eyeY + lookY, r * 0.52, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(x + lookX + r * 0.18, eyeY + lookY - r * 0.18, r * 0.16, 0, Math.PI * 2);
    ctx.fill();
  };
  const happyEye = (x: number) => {
    ctx.lineWidth = headR * 0.09;
    ctx.beginPath();
    ctx.arc(x, eyeY + headR * 0.08, headR * 0.2, Math.PI * 1.1, Math.PI * 1.9);
    ctx.stroke();
  };
  const brow = (x: number, yOff: number, angle: number) => {
    ctx.lineWidth = headR * 0.1;
    ctx.beginPath();
    ctx.moveTo(x - headR * 0.24, eyeY - headR * 0.42 + yOff + Math.sin(angle) * headR * 0.12);
    ctx.lineTo(x + headR * 0.24, eyeY - headR * 0.42 + yOff - Math.sin(angle) * headR * 0.12);
    ctx.stroke();
  };

  if (blink && expression !== "proud" && expression !== "aha") {
    ctx.lineWidth = headR * 0.08;
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(cx + s * eyeDX - headR * 0.18, eyeY);
      ctx.lineTo(cx + s * eyeDX + headR * 0.18, eyeY);
      ctx.stroke();
    }
  } else if (expression === "wow") {
    openEye(cx - eyeDX, headR * 0.27);
    openEye(cx + eyeDX, headR * 0.27);
    brow(cx - eyeDX, -headR * 0.14, 0.25);
    brow(cx + eyeDX, -headR * 0.14, -0.25);
  } else if (expression === "aha" || expression === "proud") {
    happyEye(cx - eyeDX);
    happyEye(cx + eyeDX);
    brow(cx - eyeDX, -headR * 0.08, 0.15);
    brow(cx + eyeDX, -headR * 0.08, -0.15);
  } else if (expression === "thinking") {
    openEye(cx - eyeDX, headR * 0.21, headR * 0.07, -headR * 0.05);
    openEye(cx + eyeDX, headR * 0.21, headR * 0.07, -headR * 0.05);
    brow(cx - eyeDX, 0, -0.35);
    brow(cx + eyeDX, -headR * 0.1, 0.1);
  } else if (expression === "curious") {
    openEye(cx - eyeDX, headR * 0.23);
    openEye(cx + eyeDX, headR * 0.23);
    brow(cx - eyeDX, -headR * 0.16, 0.2);
    brow(cx + eyeDX, headR * 0.04, -0.1);
  } else {
    // determined
    openEye(cx - eyeDX, headR * 0.21);
    openEye(cx + eyeDX, headR * 0.21);
    brow(cx - eyeDX, headR * 0.06, -0.55);
    brow(cx + eyeDX, headR * 0.06, 0.55);
  }

  // Mouth.
  const mouthY = headY + headR * 0.42;
  ctx.fillStyle = "#7f1d1d";
  ctx.strokeStyle = "#7f1d1d";
  if (expression === "wow" || expression === "curious") {
    ctx.beginPath();
    ctx.ellipse(cx, mouthY + headR * 0.08, headR * (expression === "wow" ? 0.2 : 0.13), headR * (expression === "wow" ? 0.28 : 0.18), 0, 0, Math.PI * 2);
    ctx.fill();
  } else if (expression === "aha" || expression === "proud") {
    ctx.beginPath();
    ctx.arc(cx, mouthY - headR * 0.05, headR * 0.34, Math.PI * 0.08, Math.PI * 0.92);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#fda4af";
    ctx.beginPath();
    ctx.ellipse(cx, mouthY + headR * 0.2, headR * 0.18, headR * 0.09, 0, 0, Math.PI * 2);
    ctx.fill();
  } else if (expression === "thinking") {
    ctx.lineWidth = headR * 0.09;
    ctx.beginPath();
    ctx.moveTo(cx - headR * 0.16, mouthY + headR * 0.1);
    ctx.quadraticCurveTo(cx, mouthY, cx + headR * 0.2, mouthY + headR * 0.06);
    ctx.stroke();
  } else {
    // determined grin
    ctx.fillStyle = "#ffffff";
    roundRect(ctx, cx - headR * 0.3, mouthY - headR * 0.04, headR * 0.6, headR * 0.26, headR * 0.1);
    ctx.fill();
    ctx.strokeStyle = "#7f1d1d";
    ctx.lineWidth = headR * 0.05;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx, mouthY - headR * 0.04);
    ctx.lineTo(cx, mouthY + headR * 0.22);
    ctx.stroke();
  }
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Gag bursts.
// ---------------------------------------------------------------------------

function drawGag(
  ctx: Ctx,
  frame: StyledFrame,
  W: number,
  H: number,
  elapsedMs: number,
  charX: number,
  charGroundY: number,
  charSize: number
) {
  const u = W / 1280;
  ctx.save();
  if (frame.gag.kind === "starburst") {
    // Rotating rays behind the character for the hook's first
    // moments, settling as the punch-in lands.
    const strength = Math.max(0.25, 1 - elapsedMs / 2200);
    ctx.globalAlpha = 0.5 * strength;
    ctx.fillStyle = "#fde047";
    const cx = charX;
    const cy = charGroundY - charSize * 2.4;
    for (let i = 0; i < 12; i += 1) {
      const a = (i / 12) * Math.PI * 2 + elapsedMs / 2600;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a - 0.09) * charSize * 3.4, cy + Math.sin(a - 0.09) * charSize * 3.4);
      ctx.lineTo(cx + Math.cos(a + 0.09) * charSize * 3.4, cy + Math.sin(a + 0.09) * charSize * 3.4);
      ctx.closePath();
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  } else if (frame.gag.kind === "confetti") {
    const colors = ["#ef4444", "#f59e0b", "#22c55e", "#3b82f6", "#ec4899", "#fde047"];
    for (let i = 0; i < 70; i += 1) {
      const seedX = ((i * 137) % 100) / 100;
      const speed = 0.14 + ((i * 29) % 10) / 60;
      const y = (((elapsedMs / 1000) * speed + ((i * 53) % 100) / 100) % 1.15) * H;
      const x = seedX * W + Math.sin(elapsedMs / 500 + i) * 18 * u;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(elapsedMs / 300 + i);
      ctx.fillStyle = colors[i % colors.length];
      ctx.fillRect(-7 * u, -4 * u, 14 * u, 8 * u);
      ctx.restore();
    }
  } else if (frame.gag.kind === "question-bounce") {
    const bounce = Math.abs(Math.sin(elapsedMs / 380)) * 34 * u;
    ctx.fillStyle = "#fde047";
    ctx.strokeStyle = "rgba(0,0,0,0.35)";
    ctx.lineWidth = 6 * u;
    ctx.font = `900 ${150 * u}px sans-serif`;
    ctx.textAlign = "center";
    const qx = charX - charSize * 1.9;
    const qy = charGroundY - charSize * 3.1 - bounce;
    ctx.strokeText("?", qx, qy);
    ctx.fillText("?", qx, qy);
  }
  ctx.restore();
}

// ---------------------------------------------------------------------------
// One full frame.
// ---------------------------------------------------------------------------

export function drawExplainerFrame(
  ctx: Ctx,
  scene: ExplainerScene,
  frame: StyledFrame,
  sceneLabel: string,
  elapsedMs: number
) {
  const W = ctx.canvas.width;
  const H = ctx.canvas.height;
  const u = W / 1280;
  const palette = SET_PALETTES[frame.set];
  const practice = isPracticeScene(scene);

  ctx.save();
  // Punch-in zoom around the stage centre (caption bar and
  // progress stay put — captions never swim).
  ctx.translate(W / 2, H / 2);
  ctx.scale(frame.zoom, frame.zoom);
  ctx.translate(-W / 2, -H / 2);

  const grad = ctx.createLinearGradient(0, 0, W, H);
  grad.addColorStop(0, palette.from);
  grad.addColorStop(0.55, palette.mid);
  grad.addColorStop(1, palette.to);
  ctx.fillStyle = grad;
  // Overscan so the zoom never reveals an edge.
  ctx.fillRect(-W * 0.15, -H * 0.15, W * 1.3, H * 1.3);
  ctx.fillStyle = palette.floor;
  ctx.fillRect(-W * 0.15, H * 0.84, W * 1.3, H * 0.31);

  for (const prop of SET_PROPS[frame.set]) {
    drawProp(ctx, prop, W, H, elapsedMs);
  }

  // Sweeping accent glow (keeps moving for the whole scene).
  const glowX = frame.accentX * W;
  const glow = ctx.createRadialGradient(glowX, H * 0.45, 0, glowX, H * 0.45, 320 * u);
  glow.addColorStop(0, "rgba(255,255,255,0.14)");
  glow.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  // Floating shapes drift upward all scene long — the frame is
  // never a still slide, even between step reveals.
  ctx.save();
  for (let i = 0; i < 14; i += 1) {
    const fx = (((i * 197) % 100) / 100) * W + Math.sin(elapsedMs / 1400 + i * 1.7) * 16 * u;
    const fy = H - (((elapsedMs / 46 + i * 89) % (H * 1.05)));
    ctx.globalAlpha = 0.16 + (i % 3) * 0.06;
    ctx.fillStyle = ["#ffffff", "#fde047", "#67e8f9", "#f9a8d4"][i % 4];
    ctx.save();
    ctx.translate(fx, fy);
    ctx.rotate(elapsedMs / 1600 + i);
    const s = (7 + (i % 4) * 4) * u;
    if (i % 3 === 0) ctx.fillRect(-s / 2, -s / 2, s, s);
    else if (i % 3 === 1) { ctx.beginPath(); ctx.arc(0, 0, s / 2, 0, Math.PI * 2); ctx.fill(); }
    else { ctx.beginPath(); ctx.moveTo(0, -s / 2); ctx.lineTo(s / 2, s / 2); ctx.lineTo(-s / 2, s / 2); ctx.closePath(); ctx.fill(); }
    ctx.restore();
  }
  ctx.restore();

  // Beat pulse ring behind the character every 2.5s beat.
  ctx.save();
  ctx.globalAlpha = 0.35 * (1 - frame.beatProgress);
  ctx.strokeStyle = "#fde047";
  ctx.lineWidth = 6 * u;
  ctx.beginPath();
  ctx.arc(W * 0.8, H * 0.52, (90 + frame.beatProgress * 130) * u, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // Character: huge on the hook/closing (scroll-stopper face),
  // present but smaller while teaching so steps stay readable.
  const bigFace = frame.role === "hook" || frame.role === "closing" || frame.role === "recap";
  const charSize = (bigFace ? 92 : 68) * u;
  const charX = W * 0.8;
  const charGroundY = H * 0.86;
  const wobble =
    frame.gag.kind === "wobble" ? Math.sin(elapsedMs / 160) * 6 * u : 0;
  const facePunch =
    frame.gag.kind === "zoom-face"
      ? 1 + 0.1 * Math.max(0, Math.sin(Math.min(1, elapsedMs / 900) * Math.PI))
      : 1;
  drawGag(ctx, frame, W, H, elapsedMs, charX, charGroundY, charSize);
  drawCharacter(
    ctx,
    charX + wobble,
    charGroundY,
    charSize * facePunch,
    frame.expression,
    elapsedMs
  );

  // Key phrase — bold, readable sound-off. The hook shouts it.
  const keyText = practice
    ? scene.question ?? scene.onScreenText
    : scene.onScreenText || scene.title;
  const keyX = W * 0.4 + frame.keyPhraseSlideX * u;
  ctx.globalAlpha = frame.keyPhraseAlpha;
  ctx.textAlign = "center";
  ctx.font = `900 ${(frame.role === "hook" ? 66 : 50) * u}px sans-serif`;
  ctx.strokeStyle = "rgba(0,0,0,0.45)";
  ctx.lineWidth = 10 * u;
  ctx.lineJoin = "round";
  const keyDisplay = frame.role === "hook" ? keyText.toUpperCase() : keyText;
  // Stroke pass then fill pass, same wrap.
  const words = keyDisplay.split(/\s+/).filter(Boolean);
  const maxW = W * 0.62;
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxW && line) {
      lines.push(line);
      line = w;
    } else line = test;
  }
  if (line) lines.push(line);
  const lineHeight = (frame.role === "hook" ? 74 : 58) * u;
  const keyY = H * 0.24;
  lines.slice(0, 3).forEach((l, i) => {
    ctx.strokeText(l, keyX, keyY + i * lineHeight);
  });
  ctx.fillStyle = "#ffffff";
  lines.slice(0, 3).forEach((l, i) => {
    ctx.fillText(l, keyX, keyY + i * lineHeight);
  });
  ctx.globalAlpha = 1;

  // Gag burst chip — fixed short copy per role under the key
  // phrase; stage directions never render as text (Wave 42).
  const chipY = keyY + Math.min(3, lines.length) * lineHeight + 16 * u;
  ctx.font = `bold ${24 * u}px sans-serif`;
  const chipText = frame.gag.label;
  const chipW = Math.min(W * 0.6, ctx.measureText(chipText).width + 44 * u);
  const chipLines = Math.max(
    1,
    Math.min(2, Math.ceil(ctx.measureText(chipText).width / (chipW - 28 * u)))
  );
  const chipH = chipLines * 30 * u + 16 * u;
  ctx.fillStyle = "#fbbf24";
  roundRect(ctx, W * 0.4 - chipW / 2, chipY, chipW, chipH, 22 * u);
  ctx.fill();
  ctx.fillStyle = "#451a03";
  ctx.textAlign = "center";
  wrapText(ctx, chipText, W * 0.4, chipY + 32 * u, chipW - 28 * u, 30 * u, 2);

  // Steps / practice options — cards on the left, one idea at a
  // time, paced exactly like the player.
  const cardX = W * 0.06;
  const cardW = W * 0.56;
  let cardY = chipY + chipH + 22 * u;
  ctx.textAlign = "left";
  if (practice) {
    const options = scene.options ?? [];
    ctx.font = `600 ${27 * u}px sans-serif`;
    options.slice(0, 3).forEach((option, i) => {
      ctx.globalAlpha = 1;
      ctx.fillStyle = "rgba(255,255,255,0.92)";
      roundRect(ctx, cardX, cardY, cardW, 56 * u, 16 * u);
      ctx.fill();
      ctx.fillStyle = "#1e1b4b";
      wrapText(ctx, `${String.fromCharCode(65 + i)}.  ${option}`, cardX + 24 * u, cardY + 37 * u, cardW - 44 * u, 32 * u, 1);
      cardY += 68 * u;
    });
    if (options.length === 0) {
      ctx.fillStyle = "rgba(255,255,255,0.92)";
      ctx.font = `600 ${27 * u}px sans-serif`;
      ctx.textAlign = "center";
      wrapText(ctx, "Try it in your head first!", W * 0.34, cardY + 36 * u, cardW, 34 * u, 2);
    }
  } else if (frame.role === "teach" || frame.role === "recap") {
    // Hook/closing carry no step cards — bold phrase, gag and
    // character are the whole frame (scroll-stopper / your turn).
    const steps = visualStepsForScene(scene);
    ctx.font = `600 ${26 * u}px sans-serif`;
    steps.slice(0, frame.visibleSteps).forEach((step, i) => {
      const stepLines = Math.max(
        1,
        Math.min(2, Math.ceil(ctx.measureText(step).width / (cardW - 88 * u)))
      );
      const cardH = Math.max(62, stepLines * 31 + 26) * u;
      ctx.globalAlpha = Math.max(0.15, frame.stepAlphas[i] ?? 0);
      ctx.fillStyle = "rgba(255,255,255,0.94)";
      roundRect(ctx, cardX, cardY, cardW, cardH, 16 * u);
      ctx.fill();
      ctx.fillStyle = "#4f46e5";
      ctx.beginPath();
      ctx.arc(cardX + 34 * u, cardY + 31 * u, 19 * u, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.font = `900 ${24 * u}px sans-serif`;
      ctx.textAlign = "center";
      ctx.fillText(String(i + 1), cardX + 34 * u, cardY + 40 * u);
      ctx.fillStyle = "#1e1b4b";
      ctx.font = `600 ${26 * u}px sans-serif`;
      ctx.textAlign = "left";
      wrapText(ctx, step, cardX + 68 * u, cardY + 40 * u, cardW - 88 * u, 31 * u, 2);
      cardY += cardH + 12 * u;
      // Animated connector: diagram builds downward, dot travels.
      if (i < Math.min(steps.length, frame.visibleSteps) - 1) {
        ctx.globalAlpha = 0.9;
        ctx.strokeStyle = "#fde047";
        ctx.lineWidth = 5 * u;
        ctx.setLineDash([10 * u, 8 * u]);
        ctx.lineDashOffset = -elapsedMs / 28;
        ctx.beginPath();
        ctx.moveTo(cardX + 34 * u, cardY - 12 * u);
        ctx.lineTo(cardX + 34 * u, cardY + 2 * u);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = "#fde047";
        ctx.beginPath();
        ctx.arc(cardX + 34 * u, cardY - 10 * u + ((elapsedMs / 90) % 12) * u, 6 * u, 0, Math.PI * 2);
        ctx.fill();
      }
    });
    ctx.globalAlpha = 1;
  }
  ctx.restore();

  // Scene label (unzoomed, so the punch-in never clips it).
  ctx.globalAlpha = 1;
  ctx.fillStyle = "rgba(255,255,255,0.9)";
  ctx.textAlign = "left";
  ctx.font = `bold ${21 * u}px sans-serif`;
  ctx.fillText(sceneLabel, W * 0.03, H * 0.06);

  // Burned-in caption bar — bold, synced sentence by sentence.
  if (frame.caption) {
    ctx.save();
    ctx.font = `800 ${31 * u}px sans-serif`;
    const capW = W * 0.86;
    // Measure wrapped height first (max 2 lines).
    const capWords = frame.caption.split(/\s+/).filter(Boolean);
    let capLines = 1;
    let cur = "";
    for (const w of capWords) {
      const test = cur ? `${cur} ${w}` : w;
      if (ctx.measureText(test).width > capW - 48 * u && cur) {
        capLines += 1;
        cur = w;
      } else cur = test;
    }
    capLines = Math.min(2, capLines);
    const capH = capLines * 40 * u + 26 * u;
    const capY = H - capH - 26 * u;
    ctx.fillStyle = "rgba(0,0,0,0.78)";
    roundRect(ctx, (W - capW) / 2, capY, capW, capH, 18 * u);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "center";
    wrapText(ctx, frame.caption, W / 2, capY + 44 * u, capW - 48 * u, 40 * u, 2);
    ctx.restore();
  }

  // Progress bar across the scene.
  ctx.fillStyle = "rgba(255,255,255,0.25)";
  ctx.fillRect(0, H - 10 * u, W, 10 * u);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, H - 10 * u, W * frame.progress, 10 * u);
}

export type { SetKind };
