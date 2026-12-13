"use client";
import { playNaturalVoice } from "@/lib/naturalVoice";
import { useEffect, useState } from "react";
import { Volume2, CalendarClock, Sparkles } from "lucide-react";
export function ReadAloud({ text }: { text: string }) {
  return <button type="button" aria-label="Read aloud" title="Read aloud" className="btn-ghost" onClick={() => void playNaturalVoice(text.replace(/[$#*_`]/g, ""))}><Volume2 className="h-4 w-4" /></button>;
}
export function NextTestPill() {
  const [label, setLabel] = useState("");
  useEffect(() => { try { const d = localStorage.getItem("studysmart-next-test"); if (d) { const days = Math.ceil((new Date(d).getTime() - Date.now()) / 86400000); setLabel(days >= 0 ? `Next test in ${days}d` : ""); } } catch {} }, []);
  if (!label) return null;
  return <span className="chip tabular-nums"><CalendarClock className="h-3.5 w-3.5" />{label}</span>;
}
export function TryItLive({ onPreset }: { onPreset: (t: string) => void }) {
  const [hint, setHint] = useState(0); const [x, setX] = useState(2);
  const presets = ["Photosynthesis", "Quadratic equations", "The water cycle"];
  return <section className="card bento flat-container p-6" aria-label="Try it live">
    <h3 className="text-lg font-extrabold">Try It Live</h3>
    <p className="text-sm text-ink-500">Pick a preset — your guide is generated on demand, never premade. The mini demos below are clearly-labelled samples.</p>
    <div className="mt-3 flex flex-wrap gap-2">{presets.map(p => <button key={p} className="btn-secondary" onClick={() => onPreset(p)}>{p}</button>)}</div>
    <div className="mt-4 grid gap-4 sm:grid-cols-3">
      <div className="rounded-2xl border border-ink-100 p-4"><p className="font-bold">Hint Ladder <span className="chip">SAMPLE</span></p>
        <p className="mt-1 text-sm">{["What do you notice first?", "Which rule applies?", "Try the first step…"][hint]}</p>
        <button className="btn-secondary mt-2" onClick={() => setHint((hint + 1) % 3)}>Next hint</button></div>
      <div className="rounded-2xl border border-ink-100 p-4"><p className="font-bold">Graph slider <span className="chip">SAMPLE</span></p>
        <p className="tabular-nums text-sm">y = x², x = {x}, y = {x * x}</p>
        <input aria-label="Slider x" type="range" min={-5} max={5} value={x} onChange={e => setX(Number(e.target.value))} className="w-full" /></div>
      <div className="rounded-2xl border border-ink-100 p-4"><p className="font-bold">Music scorecard <span className="chip">SAMPLE</span></p>
        <p className="text-sm">Pitch · Rhythm · Posture · Tone · Fluency → /100 after you play.</p></div>
    </div>
    <a href="#generate" className="btn-primary mt-4"><Sparkles className="h-4 w-4" /> Start Free</a>
  </section>;
}
export function DemoTours() {
  const [tab, setTab] = useState<"teacher" | "parent">("teacher");
  return <section className="card bento flat-container p-6" aria-label="Demo tours">
    <h3 className="text-lg font-extrabold">See it in action <span className="chip">SAMPLE — read-only demo, no real data</span></h3>
    <div className="mt-3 flex gap-2"><button className={tab === "teacher" ? "btn-primary" : "btn-secondary"} onClick={() => setTab("teacher")}>Teacher tour</button><button className={tab === "parent" ? "btn-primary" : "btn-secondary"} onClick={() => setTab("parent")}>Parent tour</button></div>
    {tab === "teacher" ? <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm"><li>Create a class code + QR</li><li>Assign a guide or worksheet</li><li>Activate Study Mode — tabs lock, alerts appear here</li></ol>
      : <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm"><li>See each kid&apos;s study minutes</li><li>Toggle features per child</li><li>Family Quests + Call Parent</li></ol>}
  </section>;
}
export function ActivityHeatmap({ days }: { days: Record<string, { questionsAnswered?: number }> }) {
  const cells = Array.from({ length: 365 }, (_, i) => { const d = new Date(Date.now() - (364 - i) * 86400000).toISOString().slice(0, 10); return days[d]?.questionsAnswered ?? 0; });
  return <div aria-label="365 day activity heatmap"><div className="grid grid-flow-col grid-rows-7 gap-[2px] overflow-x-auto">{cells.map((n, i) => <span key={i} title={`${n} questions`} className="heatmap-cell h-2.5 w-2.5 rounded-[2px]" style={{ background: n === 0 ? "var(--surface-3)" : n < 5 ? "#86efac" : n < 15 ? "#22c55e" : "#15803d" }} />)}</div></div>;
}
export function EmergencySubPlan() {
  const [topic, setTopic] = useState("");
  return <section className="card bento flat-container p-6"><h3 className="font-extrabold">Emergency Sub Plan (45 min)</h3>
    <p className="text-sm text-ink-500">Enter today&apos;s topic — students generate a guide, run Brain Dump, then Arena review. Print this packet for the sub.</p>
    <div className="mt-3 flex flex-wrap gap-2"><input className="input max-w-sm" value={topic} onChange={e => setTopic(e.target.value)} placeholder="Today's topic" aria-label="Sub plan topic" />
    <button className="btn-primary" onClick={() => window.print()}>Print packet</button></div>
    {topic && <ol className="worksheet-print mt-3 list-decimal space-y-1 pl-5 text-sm"><li>0–5 min: join with class code, open StudySMART</li><li>5–20 min: generate guide on “{topic}”, read modules</li><li>20–30 min: 60-Second Brain Dump + flashcards</li><li>30–43 min: Battle Arena review</li><li>43–45 min: exit ticket — one thing learned</li></ol>}
  </section>;
}
