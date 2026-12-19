"use client";
import { useEffect, useRef, useState } from "react";
import { playNaturalVoice, stopNaturalVoice } from "@/lib/naturalVoice";
type Msg = { role: "user" | "assistant"; content: string };
const KEY_STORE = "studysmart-tutor-keys"; // sessionStorage only, never sent anywhere except our tutor route per-call
export default function LiveTutor() {
  const [msgs, setMsgs] = useState<Msg[]>([{ role: "assistant", content: "Hey! Hold your homework up to the camera, or just tell me where you're stuck. What have you tried so far?" }]);
  const [input, setInput] = useState(""); const [speaking, setSpeaking] = useState(false);
  const [listening, setListening] = useState(false); const [camOn, setCamOn] = useState(false);
  const [snapshot, setSnapshot] = useState<string | null>(null); const [sample, setSample] = useState(false);
  const [camMsg, setCamMsg] = useState(""); const [attachKind, setAttachKind] = useState<"camera" | "sample" | "upload" | null>(null);
  const [badge, setBadge] = useState("StudySMART AI · not checked yet"); const [keysOpen, setKeysOpen] = useState(false);
  const [keys, setKeys] = useState<Record<string, { provider: string; key: string }>>({});
  const videoRef = useRef<HTMLVideoElement>(null); const streamRef = useRef<MediaStream | null>(null);
  const msgsRef = useRef<Msg[]>([]); msgsRef.current = msgs;
  const recogRef = useRef<{ stop: () => void } | null>(null);
  useEffect(() => { try { setKeys(JSON.parse(sessionStorage.getItem(KEY_STORE) ?? "{}")); } catch {} return () => { streamRef.current?.getTracks().forEach(t => t.stop()); stopNaturalVoice(); }; }, []);
  async function startCam() {
    try { const s = await navigator.mediaDevices.getUserMedia({ video: true, audio: false }); streamRef.current = s; if (videoRef.current) videoRef.current.srcObject = s; setCamOn(true); setSample(false); setCamMsg(""); }
    catch { setCamOn(false); setCamMsg("Camera unavailable or permission denied — no page was attached. You can upload a snapshot of your homework, or use the labelled sample sheet to try it out."); }
  }
  function snap() {
    const v = videoRef.current;
    if (!v || !camOn) { setCamMsg("Camera isn't on, so there's no page to show yet. Turn the camera on, upload a snapshot, or use the labelled sample sheet."); return; }
    const c = document.createElement("canvas"); c.width = 640; c.height = 480; c.getContext("2d")?.drawImage(v, 0, 0, 640, 480);
    setSnapshot(c.toDataURL("image/jpeg", 0.7)); setAttachKind("camera"); setSample(false); setCamMsg("");
  }
  async function speak(text: string) {
    // Natural neural voice (Gemini TTS via /api/tts) — never robotic speechSynthesis.
    setSpeaking(true);
    const r = await playNaturalVoice(text);
    if (r.audio) r.audio.onended = () => setSpeaking(false); else setSpeaking(false);
    if (!r.ok && r.error) setBadge(r.error);
  }
  function useSample() {
    setSample(true);
    const c = document.createElement("canvas"); c.width = 640; c.height = 480;
    const x = c.getContext("2d"); if (!x) return;
    x.fillStyle = "#fff"; x.fillRect(0,0,640,480); x.fillStyle = "#111"; x.font = "bold 28px sans-serif";
    x.fillText("SAMPLE homework sheet", 40, 70); x.font = "26px sans-serif";
    x.fillText("Solve for x:  3x + 5 = 20", 40, 150);
    x.fillText("My work: 3x = 15", 40, 220); x.fillText("x = ?", 40, 290);
    setSnapshot(c.toDataURL("image/jpeg", 0.8)); setAttachKind("sample"); setCamMsg("");
  }
  async function send(text: string) {
    if (!text.trim()) return;
    stopNaturalVoice(); setSpeaking(false); // barge-in
    const next = [...msgsRef.current, { role: "user" as const, content: text }]; setMsgs(next); setInput(""); setBadge("Connecting…");
    try {
      const r = await fetch("/api/live-tutor", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ messages: next, image: snapshot ?? undefined, keys }) });
      const j = await r.json();
      if (!r.ok) { setMsgs([...next, { role: "assistant", content: j.error ?? "I'm having trouble connecting — try again." }]); setBadge(j.notConnected ? "Not connected — add a key" : "Connection issue"); return; }
      setBadge(`${j.tier} · ${j.latencyMs}ms`); setMsgs([...next, { role: "assistant", content: j.text }]); speak(j.text);
    } catch { setMsgs([...next, { role: "assistant", content: "Connection dropped — say that again?" }]); }
  }
  function listen() {
    const SR = (window as unknown as { webkitSpeechRecognition?: new () => { onresult: (e: { results: { [i: number]: { [j: number]: { transcript: string } } } }) => void; onend: () => void; start: () => void; stop: () => void } }).webkitSpeechRecognition;
    if (!SR) { setInput(""); alert("Voice input isn't supported in this browser — type instead, I'll still talk back."); return; }
    stopNaturalVoice(); setSpeaking(false); // barge-in
    const rec = new SR(); recogRef.current = rec; setListening(true);
    rec.onresult = e => { const t = e.results[0][0].transcript; setListening(false); send(t); };
    rec.onend = () => setListening(false); rec.start();
  }
  const mouth = speaking ? "animate-[mouth_.18s_ease-in-out_infinite_alternate]" : "";
  return (
    <section className="rounded-3xl border bg-slate-950 text-white p-4 sm:p-6 space-y-4">
      <style>{`@keyframes mouth{from{transform:scaleY(.35)}to{transform:scaleY(1)}}@keyframes breathe{0%,100%{transform:translateY(0) scale(1)}50%{transform:translateY(-4px) scale(1.012)}}@keyframes blink{0%,92%,100%{transform:scaleY(1)}95%{transform:scaleY(.08)}}@keyframes wave{from{transform:scaleY(.3)}to{transform:scaleY(1)}}`}</style>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-2xl font-extrabold">🎥 Live 1-on-1 AI Video Tutor</h2>
        <div className="flex gap-2 items-center"><span className="text-xs bg-emerald-500/20 text-emerald-300 px-2 py-1 rounded-full">{badge}</span>
        <button className="text-xs bg-white/10 px-3 py-1.5 rounded-full" onClick={() => setKeysOpen(!keysOpen)}>API Keys &amp; Failover Settings</button></div>
      </div>
      <p className="text-sm text-slate-300">Show your homework, talk naturally. Your tutor asks guiding questions — never just gives the answer.</p>
      {keysOpen && <div className="bg-white/5 rounded-2xl p-4 space-y-3">
        {(["primary", "backup1", "backup2"] as const).map(id => (
          <div key={id} className="flex flex-wrap gap-2 items-center">
            <span className="w-24 text-sm capitalize">{id === "primary" ? "Primary AI" : id === "backup1" ? "Backup #1" : "Backup #2"}</span>
            <select className="bg-slate-800 rounded-lg px-2 py-2 text-sm" value={keys[id]?.provider ?? "gemini"} onChange={e => setKeys({ ...keys, [id]: { provider: e.target.value, key: keys[id]?.key ?? "" } })}>
              <option value="gemini">Gemini Live</option><option value="openai">OpenAI Realtime</option></select>
            <input type="password" placeholder="API key (session only, never stored on server)" className="flex-1 min-w-52 bg-slate-800 rounded-lg px-3 py-2 text-sm"
              value={keys[id]?.key ?? ""} onChange={e => setKeys({ ...keys, [id]: { provider: keys[id]?.provider ?? "gemini", key: e.target.value } })} />
          </div>))}
        <button className="bg-emerald-500 text-slate-950 font-bold px-4 py-2 rounded-full text-sm" onClick={() => { sessionStorage.setItem(KEY_STORE, JSON.stringify(keys)); setKeysOpen(false); setBadge("Keys saved · not checked yet"); }}>Save keys for this session</button>
        <p className="text-xs text-slate-400">If Primary fails, rate-limits (429) or times out, the call switches to Backup #1, then #2, mid-conversation.</p>
      </div>}
      <div className="relative rounded-3xl overflow-hidden bg-gradient-to-b from-indigo-900 to-slate-900 min-h-[340px] flex items-center justify-center">
        <div className="text-center" style={{ animation: "breathe 4s ease-in-out infinite" }}>
          <div className="relative w-36 h-36 mx-auto rounded-full bg-gradient-to-b from-amber-200 to-amber-400 shadow-2xl">
            <div className="absolute top-12 left-8 w-5 h-6 bg-slate-900 rounded-full" style={{ animation: "blink 4.2s infinite" }} />
            <div className="absolute top-12 right-8 w-5 h-6 bg-slate-900 rounded-full" style={{ animation: "blink 4.2s infinite" }} />
            <div className={`absolute bottom-8 left-1/2 -translate-x-1/2 w-12 h-6 bg-rose-700 rounded-b-full origin-center ${mouth}`} />
            <div className="absolute -top-3 left-1/2 -translate-x-1/2 w-28 h-10 bg-slate-800 rounded-t-full" />
          </div>
          <p className="mt-3 font-bold">Ms. Nova · your tutor</p>
          <div className="flex gap-1 justify-center mt-2 h-6 items-center">{[0,1,2,3,4,5,6].map(i => <span key={i} className="w-1.5 bg-emerald-400 rounded" style={{ height: 18, animation: speaking ? `wave .${3+i}s ease-in-out infinite alternate` : undefined, transform: speaking ? undefined : "scaleY(.3)" }} />)}</div>
        </div>
        <div className="absolute bottom-3 right-3 w-40 sm:w-52 rounded-2xl overflow-hidden border-2 border-white/30 bg-slate-800">
          <video ref={videoRef} autoPlay playsInline muted className={`w-full h-28 object-cover ${camOn ? "" : "hidden"}`} />
          {!camOn && <div className="h-28 flex items-center justify-center text-center text-xs p-2">{sample ? "📄 SAMPLE homework sheet (labelled sample — turn camera on for yours)" : "Your Homework Camera"}</div>}
          <p className="text-[11px] px-2 py-1 bg-black/50">Your Homework Camera</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <button onClick={startCam} className="bg-white/10 px-4 py-2 rounded-full text-sm">📷 Turn on homework camera</button>
        <button onClick={snap} className="bg-white/10 px-4 py-2 rounded-full text-sm">📸 Show this page to tutor</button>
        <button onClick={useSample} className="bg-white/10 px-4 py-2 rounded-full text-sm">Sample Homework Sheet</button>
        <label className="bg-white/10 px-4 py-2 rounded-full text-sm cursor-pointer">Upload Snapshot<input type="file" accept="image/*" className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) { const r = new FileReader(); r.onload = () => { setSnapshot(String(r.result)); setAttachKind("upload"); setSample(false); setCamMsg(""); }; r.readAsDataURL(f); } }} /></label>
        {snapshot && attachKind === "sample" && <span className="text-amber-300 text-sm self-center">✓ SAMPLE sheet attached — tutor sees the sample, not your page</span>}
        {snapshot && attachKind !== "sample" && <span className="text-emerald-300 text-sm self-center">✓ Your page attached — tutor can see it</span>}
      </div>
      {camMsg && <p className="text-sm text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-2xl px-3 py-2">{camMsg}</p>}
      <div className="max-h-44 overflow-y-auto space-y-2 text-sm">{msgs.map((m, i) => <p key={i} className={m.role === "user" ? "text-right" : ""}><span className={`inline-block px-3 py-2 rounded-2xl ${m.role === "user" ? "bg-indigo-600" : "bg-white/10"}`}>{m.content}</span></p>)}</div>
      <div className="flex gap-2">
        <button onClick={listen} className={`px-4 py-3 rounded-full font-bold ${listening ? "bg-red-500" : "bg-emerald-500 text-slate-950"}`}>{listening ? "● Listening…" : "🎤 Talk"}</button>
        <input value={input} onChange={e => setInput(e.target.value)} onKeyDown={e => e.key === "Enter" && send(input)} placeholder="…or type here" className="flex-1 bg-white/10 rounded-full px-4 py-3 text-sm outline-none" />
        <button onClick={() => send(input)} className="bg-indigo-500 px-5 py-3 rounded-full font-bold">Send</button>
      </div>
    </section>
  );
}
