"use client";

import { useRef, useState } from "react";
import { Download, Gift, Share2 } from "lucide-react";
import { buildWrapped, type WrappedInput } from "@/lib/panic";

/**
 * Wrapped — end-of-semester shareable recap (Batch 3, item 26).
 *
 * Hours focused, Battle Arena win rate, top subject, Music Studio
 * high score — computed ONLY from the real local activity data the
 * parent passes in (see lib/panic.ts buildWrapped). Every field is 0
 * or "—" when there is no data; nothing is made up. "Download
 * graphic" draws the same numbers onto a canvas and saves a PNG the
 * student can share.
 */
export default function WrappedRecap({ input }: { input: WrappedInput }) {
  const recap = buildWrapped(input);
  const [note, setNote] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  function downloadGraphic() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const grad = ctx.createLinearGradient(0, 0, 1080, 1080);
    grad.addColorStop(0, "#4f46e5");
    grad.addColorStop(1, "#db2777");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 1080, 1080);
    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "center";
    ctx.font = "bold 72px sans-serif";
    ctx.fillText("My StudySMART Wrapped", 540, 140);
    ctx.font = "40px sans-serif";
    const lines = [
      `⏱ ${recap.hoursFocused} hours focused`,
      `⚔️ Battle Arena: ${recap.arenaGames} games · ${recap.arenaWinRate === null ? "no wins yet" : `${Math.round(recap.arenaWinRate * 100)}% win rate`}`,
      `📚 ${recap.questionsAnswered} questions answered`,
      `🏆 Top subject: ${recap.topSubject ?? "—"}`,
      `🎵 Music Studio high score: ${recap.musicHighScore === null ? "—" : `${recap.musicHighScore}/100`}`,
      `📅 ${recap.daysStudied} days studied`,
    ];
    lines.forEach((l, i) => ctx.fillText(l, 540, 280 + i * 90));
    ctx.font = "28px sans-serif";
    ctx.fillStyle = "rgba(255,255,255,0.8)";
    ctx.fillText("StudySMART — made from my real studying", 540, 980);
    const url = canvas.toDataURL("image/png");
    const a = document.createElement("a");
    a.href = url;
    a.download = "studysmart-wrapped.png";
    a.click();
    setNote("Wrapped graphic downloaded — share it anywhere.");
  }

  async function shareText() {
    const text = [
      "My StudySMART Wrapped:",
      `⏱ ${recap.hoursFocused} hours focused`,
      `⚔️ ${recap.arenaGames} Battle Arena games${recap.arenaWinRate === null ? "" : `, ${Math.round(recap.arenaWinRate * 100)}% win rate`}`,
      `📚 ${recap.questionsAnswered} questions answered`,
      recap.topSubject ? `🏆 Top subject: ${recap.topSubject}` : "",
      recap.musicHighScore !== null ? `🎵 Music Studio high score: ${recap.musicHighScore}/100` : "",
    ]
      .filter(Boolean)
      .join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setNote("Wrapped summary copied — paste it anywhere to share.");
    } catch {
      setNote("Copy didn't work in this browser — the numbers are above.");
    }
  }

  return (
    <div className="card overflow-hidden p-0">
      <div
        className="p-5 text-white sm:p-6"
        style={{ background: "linear-gradient(135deg, #4f46e5 0%, #7c3aed 55%, #db2777 100%)" }}
      >
        <p className="flex items-center gap-2 text-lg font-extrabold tracking-tight">
          <Gift className="h-5 w-5" /> My StudySMART Wrapped
        </p>
        <p className="mt-1 text-sm font-medium text-white/80">
          Your semester, from your real studying — nothing made up.
        </p>
        <div className="mt-4 grid grid-cols-2 gap-3 text-center sm:grid-cols-3">
          <div className="rounded-xl bg-white/15 p-3">
            <p className="text-2xl font-extrabold">{recap.hoursFocused}h</p>
            <p className="text-xs font-semibold text-white/80">Focused</p>
          </div>
          <div className="rounded-xl bg-white/15 p-3">
            <p className="text-2xl font-extrabold">
              {recap.arenaWinRate === null ? "—" : `${Math.round(recap.arenaWinRate * 100)}%`}
            </p>
            <p className="text-xs font-semibold text-white/80">Arena win rate ({recap.arenaGames} games)</p>
          </div>
          <div className="rounded-xl bg-white/15 p-3">
            <p className="text-2xl font-extrabold">{recap.questionsAnswered}</p>
            <p className="text-xs font-semibold text-white/80">Questions answered</p>
          </div>
          <div className="rounded-xl bg-white/15 p-3">
            <p className="text-2xl font-extrabold">{recap.topSubject ?? "—"}</p>
            <p className="text-xs font-semibold text-white/80">Top subject</p>
          </div>
          <div className="rounded-xl bg-white/15 p-3">
            <p className="text-2xl font-extrabold">
              {recap.musicHighScore === null ? "—" : `${recap.musicHighScore}/100`}
            </p>
            <p className="text-xs font-semibold text-white/80">Music Studio high score</p>
          </div>
          <div className="rounded-xl bg-white/15 p-3">
            <p className="text-2xl font-extrabold">{recap.daysStudied}</p>
            <p className="text-xs font-semibold text-white/80">Days studied</p>
          </div>
        </div>
      </div>
      <div className="flex flex-wrap gap-2 p-4">
        <button type="button" onClick={downloadGraphic} className="btn-primary text-xs">
          <Download className="h-4 w-4" /> Download shareable graphic
        </button>
        <button type="button" onClick={shareText} className="btn-secondary text-xs">
          <Share2 className="h-4 w-4" /> Copy summary text
        </button>
        {note && <p className="w-full text-xs font-medium text-ink-500">{note}</p>}
      </div>
      <canvas ref={canvasRef} width={1080} height={1080} className="hidden" aria-hidden />
    </div>
  );
}
