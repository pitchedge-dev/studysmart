"use client";
import { useEffect, useState } from "react";
import { Volume2, VolumeX, Play } from "lucide-react";
import { isMuted, setMuted, loadResume, tabTitle, type ResumeItem } from "@/lib/ux51";
import Confetti from "@/components/Confetti";

export function ClassroomMute() {
  const [muted, setM] = useState(false);
  useEffect(() => { setM(isMuted()); const h = (e: any) => setM(!!e.detail); window.addEventListener("studysmart:mute", h); return () => window.removeEventListener("studysmart:mute", h); }, []);
  return <button type="button" aria-label={muted ? "Unmute classroom sounds" : "Classroom mute"} title="Classroom Mute" onClick={() => { setMuted(!muted); setM(!muted); }} className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-ink-200 bg-white/80 p-2 text-ink-600 shadow-sm backdrop-blur-xl transition duration-[180ms] hover:border-brand-300">{muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}</button>;
}
export function ResumeBanner({ onResume }: { onResume?: (r: ResumeItem) => void }) {
  const [r, setR] = useState<ResumeItem | null>(null);
  useEffect(() => { setR(loadResume()); }, []);
  if (!r) return null;
  const pct = r.total > 0 ? Math.min(100, Math.round(((r.index + 1) / r.total) * 100)) : 0;
  return <div className="glass-strip mx-auto mt-3 flex max-w-5xl flex-wrap items-center gap-3 rounded-2xl border border-ink-100 bg-white/80 px-4 py-3 shadow-sm backdrop-blur-xl dark:bg-slate-950/80" role="region" aria-label="Resume where you left off">
    <div className="min-w-0 flex-1"><p className="truncate text-sm font-bold">Resume: {r.title}</p><p className="text-xs text-ink-500 tabular-nums">{r.kind} · {r.index + 1}/{r.total} · {pct}%</p>
    <div className="progress-track mt-1 h-1.5"><div className="progress-fill" style={{ width: `${pct}%` }} /></div></div>
    <button type="button" className="btn-primary" onClick={() => onResume ? onResume(r) : r.href && (window.location.href = r.href)}><Play className="h-4 w-4" /> Resume</button>
  </div>;
}
export default function GlobalUx() {
  const [party, setParty] = useState(0);
  useEffect(() => {
    const onCelebrate = () => setParty((n) => n + 1);
    window.addEventListener("studysmart:celebrate", onCelebrate);
    const zen=(e:KeyboardEvent)=>{const t=e.target as HTMLElement;if(t&&(t.tagName==="INPUT"||t.tagName==="TEXTAREA"||t.isContentEditable))return;if(e.key.toLowerCase()==="z"&&location.pathname.includes("final-test"))document.body.classList.toggle("zen-mode");};
    window.addEventListener("keydown",zen);
    const tick = () => {
      let pomodoro: string | undefined;
      try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i) || ""; if (k.includes("focus") || k.includes("pomodoro")) { const v = JSON.parse(localStorage.getItem(k) || "{}"); if (v.endAt > Date.now()) { const s = Math.ceil((v.endAt - Date.now()) / 1000); pomodoro = `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`; } } } } catch {}
      document.title = tabTitle({ pomodoro, studyMode: !!document.querySelector("[data-study-mode-active]"), callParent: !!document.querySelector("[data-call-parent-ringing]"), arena: !!document.querySelector("[data-arena-active]") });
    };
    tick(); const id = setInterval(tick, 1000);
    return () => { window.removeEventListener("studysmart:celebrate", onCelebrate); clearInterval(id); };
  }, []);
  return party ? <Confetti key={party} durationMs={1500} onDone={() => setParty(0)} /> : null;
}
