"use client";
import { useEffect, useRef, useState } from "react";
import { duelDamage, type MemorizeDeck } from "@/lib/memorize";
const DECK_KEY = "studysmart-memorize-deck";
export type MemorizePreset = { title: string; source: string; nonce: number };
export default function MemorizeTool({ onSendToArena, preset }: { onSendToArena?: () => void; preset?: MemorizePreset | null }) {
  const [title, setTitle] = useState(""); const [source, setSource] = useState("");
  const [deck, setDeck] = useState<MemorizeDeck | null>(null); const [err, setErr] = useState("");
  const [stage, setStage] = useState(1); const [answers, setAnswers] = useState<Record<number, string>>({});
  const [trapPick, setTrapPick] = useState<Record<number, boolean>>({}); const [blank, setBlank] = useState("");
  const [checked, setChecked] = useState<Record<number, boolean>>({});
  const [grade, setGrade] = useState<{ recalled: string[]; gaps: string[]; score: number } | null>(null);
  const [building, setBuilding] = useState(false);
  async function build(titleArg = title, sourceArg = source) {
    setErr(""); setBuilding(true);
    try {
      const r = await fetch("/api/memorize", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: titleArg, source: sourceArg }) });
      const j = await r.json(); if (!r.ok) { setErr(j.error); return; }
      setDeck(j); setStage(1); setGrade(null); setAnswers({}); setChecked({}); setTrapPick({}); setBlank("");
      localStorage.setItem(DECK_KEY, JSON.stringify(j));
    } catch { setErr("Couldn't build your Memorize guide — check your connection and try again."); }
    finally { setBuilding(false); }
  }
  // Merged into Make a Study Guide (Dec 23): the form's Memorize toggle
  // hands its notes here and the deck builds immediately.
  const presetNonce = preset?.nonce;
  useEffect(() => {
    if (!preset || presetNonce === undefined) return;
    setTitle(preset.title); setSource(preset.source); setDeck(null);
    void build(preset.title, preset.source);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presetNonce]);
  async function gradeBlank() {
    const r = await fetch("/api/memorize", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "grade", deck, submission: blank }) });
    setGrade(await r.json());
  }
  return (
    <section className="rounded-3xl border p-4 sm:p-6 space-y-4 bg-white/60 dark:bg-slate-900/60">
      <h2 className="text-2xl font-extrabold">🧠 Memorize — Hardcore Recall</h2>
      <p className="text-sm opacity-80">Not passive flashcards. Heavy cloze (60–80% stripped, no word bank), mutation traps, then cold blank-page reconstruction. Built only from your notes.</p>
      {!deck && <>
      <input value={title} onChange={e => setTitle(e.target.value)} placeholder="Title (e.g. Photosynthesis final)" className="w-full border rounded-xl px-3 py-2" />
      <textarea value={source} onChange={e => setSource(e.target.value)} rows={6} placeholder="Paste your notes, terms, formulas…" className="w-full border rounded-xl px-3 py-2" />
      {err && <p className="text-red-600 text-sm">{err}</p>}
      <button onClick={() => void build()} disabled={building} className="bg-indigo-600 text-white font-bold px-5 py-2.5 rounded-full disabled:opacity-60">{building ? "Building…" : "Build my Memorize guide"}</button>
      </>}
      {deck && <div className="flex flex-wrap items-center gap-3 text-sm"><span className="font-bold">{deck.title}</span>
        <span className="opacity-70">🔒 Your notes are hidden while you recall.</span>
        <button onClick={() => { setDeck(null); setGrade(null); setAnswers({}); setChecked({}); setTrapPick({}); setBlank(""); setStage(1); }} className="px-3 py-1.5 rounded-full bg-slate-200 font-bold">Edit notes (exits stages)</button></div>}
      {deck && <>
        <div className="flex flex-wrap gap-2">{[1, 2, 3].map(s => <button key={s} onClick={() => setStage(s)} className={`px-4 py-2 rounded-full text-sm font-bold ${stage === s ? "bg-indigo-600 text-white" : "bg-slate-200"}`}>Stage {s}{s === 1 ? " · Heavy Cloze" : s === 2 ? " · Mutation Traps" : " · Blank Page"}</button>)}
          <button onClick={() => { localStorage.setItem(DECK_KEY, JSON.stringify(deck)); onSendToArena?.(); }} className="px-4 py-2 rounded-full text-sm font-bold bg-rose-600 text-white">⚔️ Send to Battle Arena</button></div>
        {stage === 1 && <div className="space-y-3">{deck.cloze.map((c, i) => (
          <div key={i} className="border rounded-2xl p-3"><p>{c.prompt}</p>
            <input className="mt-2 w-full border rounded-lg px-3 py-2" placeholder="Type the missing terms from memory (comma separated)"
              value={answers[i] ?? ""} onChange={e => setAnswers({ ...answers, [i]: e.target.value })} />
            <button onClick={() => setChecked({ ...checked, [i]: true })} className="mt-2 px-3 py-1.5 rounded-full bg-indigo-600 text-white text-sm font-bold">Check recall</button>
            {checked[i] && <p className="text-sm mt-1">{c.answers.filter(a => (answers[i] ?? "").toLowerCase().includes(a.toLowerCase())).length}/{c.answers.length} recalled{c.answers.every(a => (answers[i] ?? "").toLowerCase().includes(a.toLowerCase())) ? " ✓" : ` — still missing: ${c.answers.filter(a => !(answers[i] ?? "").toLowerCase().includes(a.toLowerCase())).join(", ")}`}</p>}
          </div>))}</div>}
        {stage === 2 && <div className="space-y-3">{deck.traps.map((t, i) => (
          <div key={i} className="border rounded-2xl p-3"><p>{t.statement}</p>
            <div className="flex gap-2 mt-2">{[true, false].map(v => <button key={String(v)} onClick={() => setTrapPick({ ...trapPick, [i]: v })} className="px-3 py-1.5 rounded-full bg-slate-200 text-sm font-bold">{v ? "True" : "Trap / Lie"}</button>)}</div>
            {trapPick[i] !== undefined && <p className="text-sm mt-1">{trapPick[i] === t.isTrue ? "✓ Caught it. " : "✗ It got you. "}{t.correction}</p>}
          </div>))}</div>}
        {stage === 3 && <div className="space-y-3"><p className="font-bold">Notes hidden. Write the entire concept from memory — everything you can recall.</p>
          <textarea value={blank} onChange={e => setBlank(e.target.value)} rows={8} className="w-full border rounded-xl px-3 py-2" placeholder="Cold blank page…" />
          <button onClick={gradeBlank} className="bg-emerald-600 text-white font-bold px-5 py-2.5 rounded-full">Grade my reconstruction</button>
          {grade && <div className="text-sm space-y-1"><p className="font-extrabold text-lg">{grade.score}% recalled</p>
            <p>✅ Recalled: {grade.recalled.join(", ") || "none yet"}</p><p>🕳️ Forgotten gaps: {grade.gaps.join(", ") || "none — total recall!"}</p></div>}
        </div>}
      </>}
    </section>
  );
}
export function MemorizeDuel({ onAnswer }: { onAnswer?: (correct: boolean) => void } = {}) {
  const [deck, setDeck] = useState<MemorizeDeck | null>(null); const [idx, setIdx] = useState(0);
  const [boss, setBoss] = useState(100); const [hp, setHp] = useState(100); const [streak, setStreak] = useState(0);
  const [typed, setTyped] = useState(""); const [log, setLog] = useState(""); const [left, setLeft] = useState(12);
  const [running, setRunning] = useState(false);
  const stateRef = useRef({ boss: 100, hp: 100, streak: 0, idx: 0, left: 12 });
  useEffect(() => { try { setDeck(JSON.parse(localStorage.getItem(DECK_KEY) ?? "null")); } catch {} }, []);
  const item = deck?.cloze[idx % Math.max(deck.cloze.length, 1)];
  function hit(correct: boolean) {
    const st = stateRef.current;
    if (st.boss <= 0 || st.hp <= 0) return;
    const d = duelDamage(correct, st.left * 1000, st.streak);
    onAnswer?.(correct); // Wave 110: duel answers earn coins/daily-goal like Arena
    if (correct) { st.boss = Math.max(0, st.boss - d.damage); st.streak += 1; setLog(`💥 ${d.crit ? "CRITICAL " : ""}${d.damage} damage! Streak x${st.streak}`); }
    else { st.hp = Math.max(0, st.hp - d.counter); st.streak = 0; setLog(`🐲 Boss counterattacks for ${d.counter}!`); }
    st.idx += 1; st.left = 12;
    setBoss(st.boss); setHp(st.hp); setStreak(st.streak); setIdx(st.idx); setLeft(12); setTyped("");
    if (st.boss <= 0 || st.hp <= 0) setRunning(false);
  }
  const rootRef = useRef<HTMLElement>(null);
  useEffect(() => {
    // Pause the duel whenever the student navigates away: tab hidden,
    // window blurred, or the duel scrolled/navigated off-screen. The
    // interval cleanup below also stops it on unmount (section switch).
    const pause = () => setRunning(false);
    const onVis = () => { if (document.hidden) pause(); };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("blur", pause);
    const io = rootRef.current && typeof IntersectionObserver !== "undefined"
      ? new IntersectionObserver(es => { if (!es[0]?.isIntersecting) pause(); }, { threshold: 0.05 }) : null;
    if (io && rootRef.current) io.observe(rootRef.current);
    return () => { document.removeEventListener("visibilitychange", onVis); window.removeEventListener("blur", pause); io?.disconnect(); };
  }, [deck]);
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => {
      const st = stateRef.current;
      if (st.left <= 1) { hit(false); } else { st.left -= 1; setLeft(st.left); }
    }, 1000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running]);
  function strike() { if (item) hit(item.answers.some(a => typed.toLowerCase().includes(a.toLowerCase()))); }
  if (!deck) return <section className="rounded-3xl border p-6"><h2 className="text-2xl font-extrabold">⚔️ Memorize Recall Duel</h2><p className="text-sm mt-2">In Make a Study Guide, flip the toggle to Memorize, generate, hit “Send to Battle Arena”, then come back to duel the Boss with it.</p></section>;
  return (
    <section ref={rootRef} className="rounded-3xl border p-4 sm:p-6 space-y-4 bg-slate-950 text-white">
      <h2 className="text-2xl font-extrabold">⚔️ Memorize Recall Duel — {deck.title}</h2>
      <div className="grid grid-cols-2 gap-3 text-sm"><div>🐲 Boss HP<div className="h-3 bg-white/10 rounded"><div className="h-3 bg-rose-500 rounded" style={{ width: `${boss}%` }} /></div>{boss}/100</div>
      <div>❤️ Your HP<div className="h-3 bg-white/10 rounded"><div className="h-3 bg-emerald-500 rounded" style={{ width: `${hp}%` }} /></div>{hp}/100 · streak x{streak}</div></div>
      {boss <= 0 ? <p className="text-xl font-extrabold">🏆 Boss defeated by pure recall!</p> : hp <= 0 ? <p className="text-xl font-extrabold">💀 The Boss wins this time — run Stage 1 again and rematch.</p> : <>
        <p className="text-lg">{item?.prompt}</p><p className="text-amber-300 font-bold">⏱ {left}s</p>
        <div className="flex gap-2"><input value={typed} onChange={e => setTyped(e.target.value)} onFocus={() => setRunning(true)}
          onKeyDown={e => e.key === "Enter" && strike()}
          placeholder="Type the exact recalled term, Enter to strike" className="flex-1 bg-white/10 rounded-full px-4 py-3 outline-none" />
        <button className="bg-rose-600 px-5 rounded-full font-bold" onClick={strike}>Strike</button></div>
        {!running
          ? <button onClick={() => setRunning(true)} className="bg-indigo-600 px-4 py-2 rounded-full font-bold text-sm">▶ Start / resume duel timer</button>
          : <button onClick={() => setRunning(false)} className="bg-slate-700 px-4 py-2 rounded-full font-bold text-sm">⏸ Pause duel</button>}
      </>}
      {log && <p>{log}</p>}
    </section>
  );
}
