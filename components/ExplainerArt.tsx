"use client";

/**
 * Dressed-set + big-expressive-character art for the explainer
 * player (Wave 41 Job B, Psychology-of-People style). Pure SVG —
 * no images, no emoji, nothing to download — mirroring the
 * canvas art in lib/videoCanvas.ts so the live player and the
 * .webm download dress the same set with the same character.
 * Which set/expression a scene gets is decided by the pure
 * functions in lib/videoStyle.ts.
 */
import type { ReactNode } from "react";
import { SET_PALETTES, SET_PROPS, type Expression, type SetKind, type SetProp } from "@/lib/videoStyle";

/** One dressed set as a full-bleed SVG backdrop (1280×720 stage). */
export function ExplainerSetArt({ set }: { set: SetKind }) {
  const palette = SET_PALETTES[set];
  return (
    <svg
      aria-hidden
      className="absolute inset-0 h-full w-full"
      viewBox="0 0 1280 720"
      preserveAspectRatio="xMidYMid slice"
    >
      <defs>
        <linearGradient id={`set-bg-${set}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={palette.from} />
          <stop offset="55%" stopColor={palette.mid} />
          <stop offset="100%" stopColor={palette.to} />
        </linearGradient>
      </defs>
      <rect x="-160" y="-100" width="1600" height="920" fill={`url(#set-bg-${set})`} />
      <rect x="-160" y="605" width="1600" height="220" fill={palette.floor} />
      {SET_PROPS[set].map((prop) => (
        <SetPropArt key={prop} prop={prop} />
      ))}
    </svg>
  );
}

function SetPropArt({ prop }: { prop: SetProp }) {
  switch (prop) {
    case "board":
      return (
        <g>
          <rect x="51" y="72" width="435" height="245" rx="14" fill="rgba(15,60,50,0.92)" stroke="#d6a860" strokeWidth="8" />
          {[0, 1, 2].map((i) => (
            <line key={i} x1="90" y1={137 + i * 58} x2={384 - i * 64} y2={137 + i * 58} stroke="rgba(255,255,255,0.55)" strokeWidth="4" strokeLinecap="round" />
          ))}
        </g>
      );
    case "window":
      return (
        <g>
          <rect x="1101" y="58" width="128" height="187" rx="10" fill="rgba(186,230,253,0.95)" stroke="#ffffff" strokeWidth="6" />
          <line x1="1165" y1="58" x2="1165" y2="245" stroke="#ffffff" strokeWidth="6" />
          <line x1="1101" y1="151" x2="1229" y2="151" stroke="#ffffff" strokeWidth="6" />
          <circle cx="1133" cy="101" r="16" fill="#fde047" />
        </g>
      );
    case "bookshelf": {
      const colors = ["#ef4444", "#f59e0b", "#22c55e", "#3b82f6", "#a855f7", "#ec4899"];
      return (
        <g>
          <rect x="38" y="302" width="166" height="288" rx="8" fill="#7c4a21" />
          {[0, 1, 2].map((shelf) => (
            <g key={shelf}>
              {[0, 1, 2, 3, 4, 5].map((b) => {
                const bh = 54 + ((b * 7 + shelf * 3) % 3) * 6;
                return (
                  <rect
                    key={b}
                    x={54 + b * 23}
                    y={360 + shelf * 90 - bh}
                    width="18"
                    height={bh}
                    fill={colors[(shelf * 6 + b) % colors.length]}
                  />
                );
              })}
              <rect x="38" y={360 + shelf * 90} width="166" height="6" fill="#5b3413" />
            </g>
          ))}
        </g>
      );
    }
    case "rug":
      return (
        <g>
          <ellipse cx="640" cy="648" rx="435" ry="50" fill="rgba(255,255,255,0.16)" />
          <ellipse cx="640" cy="648" rx="307" ry="32" fill="rgba(255,255,255,0.12)" />
        </g>
      );
    case "plant":
      return (
        <g>
          <path d="M1156 590 L1224 590 L1214 648 L1166 648 Z" fill="#b45309" />
          {[-2, -1, 0, 1, 2].map((i) => (
            <g key={i}>
              <path d={`M1190 590 Q ${1190 + i * 26} 530 ${1190 + i * 40} 498`} stroke="#16a34a" strokeWidth="7" fill="none" strokeLinecap="round" />
              <ellipse cx={1190 + i * 40} cy="494" rx="18" ry="10" fill="#22c55e" transform={`rotate(${i * 28} ${1190 + i * 40} 494)`} />
            </g>
          ))}
        </g>
      );
    case "poster":
      return (
        <g>
          <rect x="845" y="43" width="115" height="122" rx="6" fill="#fef9c3" />
          <circle cx="902" cy="94" r="22" fill="#f59e0b" />
          <rect x="868" y="133" width="69" height="6" fill="#92400e" />
          <rect x="878" y="148" width="49" height="6" fill="#92400e" />
        </g>
      );
    case "lamp":
      return (
        <g>
          <line x1="90" y1="590" x2="90" y2="374" stroke="#334155" strokeWidth="7" strokeLinecap="round" />
          <path d="M48 374 L132 374 L116 288 L64 288 Z" fill="#fde68a" />
        </g>
      );
    case "sun":
      return (
        <g>
          {Array.from({ length: 8 }).map((_, i) => {
            const a = (i / 8) * Math.PI * 2;
            return (
              <line
                key={i}
                x1={1126 + Math.cos(a) * 58}
                y1={115 + Math.sin(a) * 58}
                x2={1126 + Math.cos(a) * 82}
                y2={115 + Math.sin(a) * 82}
                stroke="#facc15"
                strokeWidth="8"
                strokeLinecap="round"
              />
            );
          })}
          <circle cx="1126" cy="115" r="52" fill="#fde047" />
        </g>
      );
    case "clouds":
      return (
        <g fill="rgba(255,255,255,0.9)">
          {[
            [230, 101, 1],
            [704, 72, 0.7],
            [922, 144, 0.85],
          ].map(([x, y, s], i) => (
            <g key={i}>
              <ellipse cx={x} cy={y} rx={70 * s} ry={30 * s} />
              <ellipse cx={x - 45 * s} cy={y + 8} rx={45 * s} ry={22 * s} />
              <ellipse cx={x + 48 * s} cy={y + 8} rx={48 * s} ry={24 * s} />
            </g>
          ))}
        </g>
      );
    case "fence":
      return (
        <g fill="#a16207">
          {Array.from({ length: 14 }).map((_, i) => {
            const x = 26 + i * 90;
            return (
              <g key={i}>
                <rect x={x} y="475" width="45" height="115" />
                <path d={`M${x} 475 L${x + 22} 450 L${x + 45} 475 Z`} />
              </g>
            );
          })}
          <rect x="0" y="511" width="1280" height="10" />
          <rect x="0" y="562" width="1280" height="10" />
        </g>
      );
    case "tree":
      return (
        <g>
          <rect x="99" y="374" width="32" height="216" fill="#854d0e" />
          <circle cx="115" cy="304" r="78" fill="#15803d" />
          <circle cx="53" cy="354" r="58" fill="#15803d" />
          <circle cx="177" cy="354" r="58" fill="#15803d" />
          <circle cx="115" cy="384" r="66" fill="#15803d" />
          {[
            [75, 314],
            [145, 284],
            [170, 364],
            [100, 374],
          ].map(([x, y], i) => (
            <circle key={i} cx={x} cy={y} r="10" fill="#ef4444" />
          ))}
        </g>
      );
    case "flowers": {
      const colors = ["#ec4899", "#f59e0b", "#a855f7", "#ef4444", "#ffffff"];
      return (
        <g>
          {Array.from({ length: 12 }).map((_, i) => {
            const x = 64 + i * 102;
            const y = 619 + (i % 3) * 25;
            return (
              <g key={i}>
                <line x1={x} y1={y + 26} x2={x} y2={y} stroke="#16a34a" strokeWidth="4" />
                {[0, 1, 2, 3, 4].map((p) => {
                  const a = (p / 5) * Math.PI * 2;
                  return <circle key={p} cx={x + Math.cos(a) * 11} cy={y + Math.sin(a) * 11} r="9" fill={colors[i % colors.length]} />;
                })}
                <circle cx={x} cy={y} r="7" fill="#fde047" />
              </g>
            );
          })}
        </g>
      );
    }
    case "flask":
      return (
        <g>
          <path d="M1138 356 L1166 356 L1166 406 L1204 496 L1100 496 L1138 406 Z" fill="rgba(224,242,254,0.9)" />
          <path d="M1114 468 L1190 468 L1204 496 L1100 496 Z" fill="#22c55e" />
          <circle cx="1130" cy="478" r="6" fill="rgba(255,255,255,0.85)" />
          <circle cx="1160" cy="462" r="8" fill="rgba(255,255,255,0.85)" />
          <circle cx="1180" cy="482" r="5" fill="rgba(255,255,255,0.85)" />
        </g>
      );
    case "beaker":
      return (
        <g>
          <rect x="60" y="395" width="84" height="120" rx="10" fill="rgba(224,242,254,0.9)" />
          <rect x="60" y="465" width="84" height="50" fill="#3b82f6" />
          {[0, 1, 2].map((i) => (
            <line key={i} x1="120" y1={420 + i * 30} x2="138" y2={420 + i * 30} stroke="rgba(255,255,255,0.8)" strokeWidth="4" />
          ))}
        </g>
      );
    case "stars":
      return (
        <g fill="rgba(255,255,255,0.9)">
          {Array.from({ length: 40 }).map((_, i) => (
            <circle key={i} cx={((i * 173) % 100) * 12.8} cy={((i * 97) % 60) * 7.2} r={2 + ((i * 13) % 3)} />
          ))}
        </g>
      );
    case "planet":
      return (
        <g>
          <circle cx="1126" cy="144" r="56" fill="#f59e0b" />
          <circle cx="1108" cy="132" r="14" fill="rgba(217,119,6,0.7)" />
          <circle cx="1148" cy="164" r="10" fill="rgba(217,119,6,0.7)" />
          <ellipse cx="1126" cy="152" rx="92" ry="24" fill="none" stroke="rgba(253,224,71,0.9)" strokeWidth="10" transform="rotate(-14 1126 152)" />
        </g>
      );
    case "moon":
      return (
        <g>
          <circle cx="128" cy="115" r="46" fill="#e2e8f0" />
          <circle cx="114" cy="107" r="10" fill="rgba(148,163,184,0.8)" />
          <circle cx="144" cy="129" r="8" fill="rgba(148,163,184,0.8)" />
        </g>
      );
    case "rocket":
      return (
        <g>
          <ellipse cx="102" cy="446" rx="34" ry="78" fill="#f8fafc" />
          <path d="M68 486 L38 538 L82 524 Z" fill="#ef4444" />
          <path d="M136 486 L166 538 L122 524 Z" fill="#ef4444" />
          <circle cx="102" cy="420" r="17" fill="#38bdf8" />
          <path d="M86 524 L102 566 L118 524 Z" fill="#f97316" />
        </g>
      );
    case "curtain":
      return (
        <g fill="#991b1b">
          <path d="M0 0 L179 0 Q64 324 141 605 L0 605 Z" />
          <path d="M1280 0 L1101 0 Q1216 324 1139 605 L1280 605 Z" />
          <rect x="0" y="0" width="1280" height="43" />
        </g>
      );
    case "spotlight":
      return (
        <path d="M589 0 L691 0 L998 662 L282 662 Z" fill="rgba(254,249,195,0.22)" />
      );
  }
}

/**
 * The big expressive character (same design as the canvas one):
 * round head, hair tuft, huge eyes/brows/mouth per expression.
 * Sized by the parent via className; bobs gently while playing.
 */
export function ExplainerCharacterArt({
  expression,
  className,
  playing,
}: {
  expression: Expression;
  className?: string;
  playing?: boolean;
}) {
  const raised = expression === "wow" || expression === "proud";
  return (
    <svg
      aria-hidden
      viewBox="0 0 300 360"
      className={className}
      style={playing ? { animation: "explainer-bob 1.7s ease-in-out infinite" } : undefined}
    >
      <style>{`@keyframes explainer-bob { 0%,100% { transform: translateY(0); } 50% { transform: translateY(-7px); } }`}</style>
      {/* Arms */}
      <g stroke="#f59e0b" strokeWidth="30" strokeLinecap="round" fill="none">
        {raised ? (
          <>
            <path d="M105 215 Q55 175 32 105" />
            <path d="M195 215 Q245 175 268 105" />
          </>
        ) : expression === "curious" ? (
          <>
            <path d="M105 215 Q60 245 42 285" />
            <path d="M195 215 Q245 205 282 190" />
          </>
        ) : expression === "thinking" ? (
          <>
            <path d="M105 215 Q60 250 45 295" />
            <path d="M195 215 Q225 185 205 150" />
          </>
        ) : (
          <>
            <path d="M105 215 Q58 240 40 272" />
            <path d="M195 215 Q242 240 260 272" />
          </>
        )}
      </g>
      {/* Body */}
      <rect x="92" y="185" width="116" height="128" rx="34" fill="#2563eb" />
      <circle cx="150" cy="232" r="17" fill="#fde047" />
      <rect x="104" y="306" width="36" height="28" fill="#1e3a8a" />
      <rect x="160" y="306" width="36" height="28" fill="#1e3a8a" />
      <rect x="92" y="330" width="54" height="15" rx="7" fill="#111827" />
      <rect x="154" y="330" width="54" height="15" rx="7" fill="#111827" />
      {/* Head */}
      <circle cx="150" cy="108" r="86" fill="#ffd9b3" />
      <path d="M82 76 A72 72 0 0 1 218 76 Q150 108 82 76 Z" fill="#7c2d12" />
      <circle cx="100" cy="134" r="15" fill="rgba(244,114,182,0.55)" />
      <circle cx="200" cy="134" r="15" fill="rgba(244,114,182,0.55)" />
      <FaceArt expression={expression} />
    </svg>
  );
}

function FaceArt({ expression }: { expression: Expression }) {
  const eyeY = 104;
  const leftX = 119;
  const rightX = 181;
  const openEye = (x: number, r: number, lookX = 0, lookY = 0) => (
    <g key={x}>
      <circle cx={x} cy={eyeY} r={r} fill="#ffffff" />
      <circle cx={x + lookX} cy={eyeY + lookY} r={r * 0.52} fill="#111827" />
      <circle cx={x + lookX + r * 0.18} cy={eyeY + lookY - r * 0.18} r={r * 0.16} fill="#ffffff" />
    </g>
  );
  const happyEye = (x: number) => (
    <path
      key={x}
      d={`M${x - 17} ${eyeY + 4} A19 19 0 0 1 ${x + 17} ${eyeY + 4}`}
      stroke="#111827"
      strokeWidth="8"
      strokeLinecap="round"
      fill="none"
    />
  );
  const brow = (x: number, yOff: number, tilt: number) => (
    <line
      key={`b${x}`}
      x1={x - 21}
      y1={eyeY - 38 + yOff + tilt}
      x2={x + 21}
      y2={eyeY - 38 + yOff - tilt}
      stroke="#111827"
      strokeWidth="9"
      strokeLinecap="round"
    />
  );

  let eyes: ReactNode;
  let brows: ReactNode;
  let mouth: ReactNode;
  switch (expression) {
    case "wow":
      eyes = <>{openEye(leftX, 23)}{openEye(rightX, 23)}</>;
      brows = <>{brow(leftX, -12, 6)}{brow(rightX, -12, -6)}</>;
      mouth = <ellipse cx="150" cy="152" rx="17" ry="24" fill="#7f1d1d" />;
      break;
    case "aha":
    case "proud":
      eyes = <>{happyEye(leftX)}{happyEye(rightX)}</>;
      brows = <>{brow(leftX, -7, 4)}{brow(rightX, -7, -4)}</>;
      mouth = (
        <g>
          <path d="M121 140 A30 30 0 0 0 179 140 Z" fill="#7f1d1d" />
          <ellipse cx="150" cy="162" rx="15" ry="8" fill="#fda4af" />
        </g>
      );
      break;
    case "thinking":
      eyes = <>{openEye(leftX, 18, 6, -4)}{openEye(rightX, 18, 6, -4)}</>;
      brows = <>{brow(leftX, 0, -9)}{brow(rightX, -9, 3)}</>;
      mouth = (
        <path d="M136 154 Q150 144 168 150" stroke="#7f1d1d" strokeWidth="8" strokeLinecap="round" fill="none" />
      );
      break;
    case "curious":
      eyes = <>{openEye(leftX, 20)}{openEye(rightX, 20)}</>;
      brows = <>{brow(leftX, -14, 5)}{brow(rightX, 3, -3)}</>;
      mouth = <ellipse cx="150" cy="152" rx="11" ry="15" fill="#7f1d1d" />;
      break;
    default:
      eyes = <>{openEye(leftX, 18)}{openEye(rightX, 18)}</>;
      brows = <>{brow(leftX, 5, -13)}{brow(rightX, 5, 13)}</>;
      mouth = (
        <g>
          <rect x="124" y="140" width="52" height="22" rx="9" fill="#ffffff" stroke="#7f1d1d" strokeWidth="4" />
          <line x1="150" y1="140" x2="150" y2="162" stroke="#7f1d1d" strokeWidth="4" />
        </g>
      );
  }
  return (
    <g>
      {eyes}
      {brows}
      {mouth}
    </g>
  );
}
