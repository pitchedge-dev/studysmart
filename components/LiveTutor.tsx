"use client";

/**
 * Wave 56 — AI Video (the live video tutor inside Homework Help).
 *
 * Aarav (Dec 25): the AI tutor looked cheap and didn't fit the
 * screen. This is now a proper call screen that fills exactly one
 * screen: tutor stage, your homework camera picture-in-picture,
 * a Meet-style control bar, and a transcript with the composer
 * pinned. Switching to AI Text Assistance unmounts this, which
 * releases the camera and mic.
 *
 * Honesty rules kept: the sample sheet is labelled SAMPLE, camera
 * denial says so plainly, connection failures show the route's
 * real error, and the badge shows the real tier/latency.
 */
import { useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  Camera,
  FileImage,
  GraduationCap,
  Loader2,
  Mic,
  Settings2,
  Video,
  VideoOff,
} from "lucide-react";
import { playNaturalVoice, stopNaturalVoice } from "@/lib/naturalVoice";

type Msg = { role: "user" | "assistant"; content: string };
const KEY_STORE = "studysmart-tutor-keys"; // sessionStorage only, never sent anywhere except our tutor route per-call

export default function LiveTutor() {
  const [msgs, setMsgs] = useState<Msg[]>([
    {
      role: "assistant",
      content:
        "Hey! Hold your homework up to the camera, or just tell me where you're stuck. What have you tried so far?",
    },
  ]);
  const [input, setInput] = useState("");
  const [speaking, setSpeaking] = useState(false);
  const [preparingVoice, setPreparingVoice] = useState(false);
  const [spokenCaption, setSpokenCaption] = useState("");
  const [listening, setListening] = useState(false);
  const [heard, setHeard] = useState("");
  const [failedText, setFailedText] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [camOn, setCamOn] = useState(false);
  const [snapshot, setSnapshot] = useState<string | null>(null);
  const [sample, setSample] = useState(false);
  const [camMsg, setCamMsg] = useState("");
  const [attachKind, setAttachKind] = useState<
    "camera" | "sample" | "upload" | null
  >(null);
  const [badge, setBadge] = useState("StudySMART AI · not checked yet");
  const [keysOpen, setKeysOpen] = useState(false);
  const [showTranscript, setShowTranscript] = useState(false);
  const [keys, setKeys] = useState<
    Record<string, { provider: string; key: string }>
  >({});
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const msgsRef = useRef<Msg[]>([]);
  msgsRef.current = msgs;
  const recogRef = useRef<{ stop: () => void } | null>(null);
  const circleRef = useRef<HTMLDivElement>(null);
  const ringRef = useRef<HTMLDivElement>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const levelRef = useRef(0);
  const stateRef = useRef({ listening: false, speaking: false, sending: false });
  stateRef.current = { listening, speaking: speaking || preparingVoice, sending };
  const transcriptRef = useRef<HTMLDivElement>(null);
  const transcriptMobileRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      setKeys(JSON.parse(sessionStorage.getItem(KEY_STORE) ?? "{}"));
    } catch {}
    return () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      recogRef.current?.stop();
      micStreamRef.current?.getTracks().forEach((t) => t.stop());
      stopNaturalVoice();
    };
  }, []);

  useEffect(() => {
    document.body.dataset.callScreen = "1";
    return () => { delete document.body.dataset.callScreen; };
  }, []);

  // Standard voice circle (Gemini/Claude style): scale + shake are
  // driven by real amplitude — mic analyser while listening, TTS
  // analyser while speaking. Idle = gentle breathing, thinking =
  // slow pulse. Applied via refs, no re-render per frame.
  useEffect(() => {
    let raf = 0;
    const buf = new Uint8Array(256);
    const tick = (t: number) => {
      let target = 0;
      const an = analyserRef.current;
      if (an) {
        an.getByteTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; sum += v * v; }
        target = Math.min(1, Math.sqrt(sum / buf.length) * 3.2);
      } else if (stateRef.current.sending) {
        target = 0.18 + 0.12 * Math.sin(t / 280);
      } else if (stateRef.current.listening || stateRef.current.speaking) {
        target = 0.12 + 0.08 * Math.sin(t / 160);
      } else {
        target = 0.05 + 0.035 * Math.sin(t / 900);
      }
      const lvl = levelRef.current + (target - levelRef.current) * (target > levelRef.current ? 0.55 : 0.12);
      levelRef.current = lvl;
      const c = circleRef.current;
      if (c) {
        const jx = Math.sin(t / 47) * lvl * 5;
        const jy = Math.cos(t / 39) * lvl * 5;
        c.style.transform = `translate(${jx.toFixed(1)}px,${jy.toFixed(1)}px) scale(${(1 + lvl * 0.32).toFixed(3)},${(1 + lvl * 0.26).toFixed(3)})`;
      }
      const r = ringRef.current;
      if (r) {
        r.style.transform = `scale(${(1.08 + lvl * 0.55).toFixed(3)})`;
        r.style.opacity = String(0.14 + lvl * 0.5);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  function ensureAnalyser(): AnalyserNode | null {
    try {
      if (!audioCtxRef.current) audioCtxRef.current = new AudioContext();
      void audioCtxRef.current.resume();
      if (!analyserRef.current) {
        analyserRef.current = audioCtxRef.current.createAnalyser();
        analyserRef.current.fftSize = 512;
      }
      return analyserRef.current;
    } catch { return null; }
  }

  useEffect(() => {
    for (const el of [transcriptRef.current, transcriptMobileRef.current]) {
      if (el) el.scrollTop = el.scrollHeight;
    }
  }, [msgs, sending]);

  async function startCam() {
    try {
      const s = await navigator.mediaDevices.getUserMedia({
        video: true,
        audio: false,
      });
      streamRef.current = s;
      if (videoRef.current) videoRef.current.srcObject = s;
      setCamOn(true);
      setSample(false);
      setCamMsg("");
    } catch {
      setCamOn(false);
      setCamMsg(
        "Camera unavailable or permission denied — no page was attached. You can upload a snapshot of your homework, or use the labeled sample sheet to try it out."
      );
    }
  }

  function stopCam() {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCamOn(false);
  }

  function snap() {
    const v = videoRef.current;
    if (!v || !camOn) {
      setCamMsg(
        "Camera isn't on, so there's no page to show yet. Turn the camera on, upload a snapshot, or use the labeled sample sheet."
      );
      return;
    }
    const c = document.createElement("canvas");
    c.width = 640;
    c.height = 480;
    c.getContext("2d")?.drawImage(v, 0, 0, 640, 480);
    setSnapshot(c.toDataURL("image/jpeg", 0.7));
    setAttachKind("camera");
    setSample(false);
    setCamMsg("");
  }

  async function speak(text: string) {
    // Natural neural voice via /api/tts — never robotic
    // speechSynthesis. Wave 116: "Speaking" is only claimed once
    // audio is really playing; before that the honest state is
    // "Preparing voice…", and playback failures are shown, not
    // swallowed. Audio is routed through the analyser (for the
    // voice circle) ONLY when the AudioContext is running —
    // routing through a suspended context silences the element,
    // which is why the tutor used to move its lips in silence.
    setPreparingVoice(true);
    const r = await playNaturalVoice(
      text,
      1,
      (_i, _n, chunk) => setSpokenCaption(chunk),
      (audio) => {
        const ctx = audioCtxRef.current;
        if (ctx && ctx.state === "running") {
          const an = ensureAnalyser();
          if (an) {
            try {
              const src = ctx.createMediaElementSource(audio);
              src.connect(an);
              an.connect(ctx.destination);
            } catch { /* already routed; circle falls back to pulse */ }
          }
        }
      },
      () => { setPreparingVoice(false); setSpeaking(true); },
      (error) => { setPreparingVoice(false); setSpeaking(false); setBadge(error); }
    );
    void r.done.then(() => { setSpeaking(false); setPreparingVoice(false); setSpokenCaption(""); });
    if (!r.ok && r.error) { setPreparingVoice(false); setBadge(r.error); }
  }

  // Browsers only unlock audio inside a user gesture. Prime the
  // AudioContext on Talk/Send taps so the reply can actually be
  // heard when it arrives seconds later.
  function primeAudio() {
    ensureAnalyser();
    void audioCtxRef.current?.resume().catch(() => {});
  }

  function useSample() {
    setSample(true);
    const c = document.createElement("canvas");
    c.width = 640;
    c.height = 480;
    const x = c.getContext("2d");
    if (!x) return;
    x.fillStyle = "#fff";
    x.fillRect(0, 0, 640, 480);
    x.fillStyle = "#111";
    x.font = "bold 28px sans-serif";
    x.fillText("SAMPLE homework sheet", 40, 70);
    x.font = "26px sans-serif";
    x.fillText("Solve for x:  3x + 5 = 20", 40, 150);
    x.fillText("My work: 3x = 15", 40, 220);
    x.fillText("x = ?", 40, 290);
    setSnapshot(c.toDataURL("image/jpeg", 0.8));
    setAttachKind("sample");
    setCamMsg("");
  }

  async function send(text: string) {
    if (!text.trim() || sending) return;
    primeAudio();
    stopNaturalVoice();
    setSpeaking(false); setPreparingVoice(false); setSpokenCaption(""); // barge-in
    const next = [...msgsRef.current, { role: "user" as const, content: text }];
    setMsgs(next);
    setInput("");
    setBadge("Connecting…");
    setSending(true);
    try {
      // Wave 120: hard client timeout — a hung provider used to
      // leave "Thinking…" forever (Aarav: "will not respond").
      const r = await fetch("/api/live-tutor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(35000),
        body: JSON.stringify({
          messages: next.slice(-8),
          image: snapshot ?? undefined,
          keys,
        }),
      });
      const j = await r.json();
      if (!r.ok || !j.text?.trim()) {
        setFailedText(text);
        setMsgs([
          ...next,
          {
            role: "assistant",
            content: j.error ?? "I'm having trouble connecting — try again.",
          },
        ]);
        setBadge(j.notConnected ? "Not connected — add a key" : "Connection issue");
        return;
      }
      setFailedText(null);
      setBadge(`${j.tier} · ${j.latencyMs}ms`);
      setMsgs([...next, { role: "assistant", content: j.text }]);
      speak(j.text);
    } catch {
      setFailedText(text);
      setMsgs([
        ...next,
        { role: "assistant", content: "That took too long or the connection dropped. Tap Retry — or type it and I'll answer right away." },
      ]);
      setBadge("Connection issue");
    } finally {
      setSending(false);
    }
  }

  function listen() {
    primeAudio();
    if (listening) {
      recogRef.current?.stop();
      setListening(false);
      return;
    }
    // Wave 120 mic fix: (1) accept unprefixed SpeechRecognition too;
    // (2) do NOT open a parallel getUserMedia stream for the meter —
    // holding the mic while recognition starts makes it fail/hear
    // nothing on phones; (3) interim results shown live so the
    // student sees it hearing them; (4) real error messages.
    const w = window as unknown as {
      SpeechRecognition?: new () => Recog;
      webkitSpeechRecognition?: new () => Recog;
    };
    type Recog = {
      lang: string; interimResults: boolean; continuous: boolean; maxAlternatives: number;
      onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
      onend: (() => void) | null;
      onerror: ((e: { error?: string }) => void) | null;
      start: () => void; stop: () => void;
    };
    const SR = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!SR) {
      setCamMsg(
        "Voice input isn't supported in this browser (Safari on iPhone blocks it) — type below instead, I'll still talk back out loud."
      );
      return;
    }
    stopNaturalVoice();
    setSpeaking(false); setPreparingVoice(false); setSpokenCaption(""); setHeard(""); setCamMsg("");
    const rec = new SR() as Recog;
    rec.lang = "en-US";
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 1;
    recogRef.current = rec;
    let gotFinal = false;
    rec.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) {
          const text = res[0].transcript.trim();
          if (text) { gotFinal = true; setHeard(text); setListening(false); void send(text); }
        } else interim += res[0].transcript;
      }
      if (interim) setHeard(interim);
    };
    rec.onerror = (e) => {
      setListening(false);
      const code = e.error ?? "";
      setCamMsg(
        code === "not-allowed" || code === "service-not-allowed"
          ? "Microphone permission is blocked — allow the mic for this site in your browser settings, or type below."
          : code === "no-speech"
            ? "I didn't hear anything — tap Talk and speak right away, or type below."
            : code === "audio-capture"
              ? "No microphone found on this device — type below instead."
              : "Voice input stopped (" + (code || "unknown") + ") — tap Talk to try again, or type below."
      );
    };
    rec.onend = () => {
      setListening(false);
      if (!gotFinal) setHeard((h) => h);
    };
    try {
      rec.start();
      setListening(true);
    } catch {
      setListening(false);
      setCamMsg("Voice input couldn't start — tap Talk again, or type below.");
    }
  }

  const status = listening
    ? "Listening…"
    : speaking
      ? "Speaking"
      : preparingVoice
        ? "Preparing voice…"
        : sending
          ? "Thinking…"
          : "Ready when you are";

  const composer = (
    <div className="flex items-center gap-1.5 rounded-full border border-ink-200 bg-white p-1.5 shadow-card focus-within:border-brand-300 focus-within:ring-4 focus-within:ring-brand-500/10 dark:border-ink-600 dark:bg-ink-700">
      <input
        value={input}
        onChange={(e) => setInput(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && void send(input)}
        placeholder="Type your message…"
        aria-label="Type your message"
        className="min-w-0 flex-1 bg-transparent px-3 py-2 text-sm text-ink-900 outline-none placeholder:text-ink-400 dark:text-white"
      />
      <button
        type="button"
        onClick={() => void send(input)}
        disabled={sending || !input.trim()}
        aria-label="Send message"
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-brand-500 via-brand-600 to-accent-500 text-white shadow-glow transition hover:brightness-110 active:scale-95 disabled:opacity-40 disabled:shadow-none"
      >
        {sending ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <ArrowUp className="h-4 w-4" strokeWidth={2.5} />
        )}
      </button>
    </div>
  );

  const renderTranscript = (ref: React.RefObject<HTMLDivElement>) => (
    <div
      ref={ref}
      className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4"
      aria-label="Conversation"
    >
      {msgs.map((m, i) =>
        m.role === "user" ? (
          <div key={i} className="flex justify-end">
            <p className="max-w-[85%] whitespace-pre-wrap rounded-3xl rounded-br-lg bg-ink-100 px-3.5 py-2.5 text-sm leading-relaxed text-ink-900 dark:bg-ink-700 dark:text-white">
              {m.content}
            </p>
          </div>
        ) : (
          <div key={i} className="flex gap-2.5">
            <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-brand-500 via-brand-600 to-accent-500 text-white">
              <GraduationCap className="h-4 w-4" />
            </span>
            <p className="min-w-0 flex-1 whitespace-pre-wrap pt-0.5 text-sm leading-relaxed text-ink-800 dark:text-ink-100">
              {m.content}
            </p>
          </div>
        )
      )}
      {sending && (
        <p className="flex items-center gap-2 pl-9 text-sm font-medium text-ink-400">
          <Loader2 className="h-4 w-4 animate-spin" /> Thinking…
        </p>
      )}
    </div>
  );

  const controlBtn =
    "flex min-w-0 flex-col items-center gap-1 rounded-2xl px-1 py-2 text-[10px] font-bold leading-tight text-ink-600 transition hover:bg-ink-100 hover:text-ink-900 dark:text-ink-300 dark:hover:bg-ink-700 dark:hover:text-white sm:px-3 sm:text-[11px]";
  const controlIcon =
    "flex h-10 w-10 items-center justify-center rounded-full bg-ink-100 text-ink-700 dark:bg-ink-700 dark:text-ink-100 sm:h-11 sm:w-11";

  return (
    <section
      aria-label="AI Video tutor"
      className="flex h-full min-h-0 flex-col gap-3"
    >

      <div className="flex min-h-0 flex-1 gap-4">
        {/* Stage */}
        <div className="relative min-h-[300px] min-w-0 flex-1 overflow-hidden rounded-[1.75rem] bg-[#0b1026] shadow-card sm:min-h-0">
          {/* Ambient backdrop: deep ink, brand glow, fine grid. */}
          <div
            aria-hidden
            className="absolute inset-0"
            style={{
              background:
                "radial-gradient(42rem 26rem at 50% 38%, rgba(99,102,241,.38), transparent 62%), radial-gradient(30rem 20rem at 85% 90%, rgba(20,184,166,.22), transparent 60%), linear-gradient(160deg,#141a3d 0%,#0b1026 55%,#070b1d 100%)",
            }}
          />
          <div
            aria-hidden
            className="absolute inset-0 opacity-[0.13]"
            style={{
              backgroundImage:
                "linear-gradient(rgba(255,255,255,.5) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.5) 1px, transparent 1px)",
              backgroundSize: "44px 44px",
              maskImage:
                "radial-gradient(70% 70% at 50% 45%, black, transparent)",
              WebkitMaskImage:
                "radial-gradient(70% 70% at 50% 45%, black, transparent)",
            }}
          />

          {/* Top bar */}
          <div className="absolute inset-x-0 top-0 z-20 flex items-start justify-between gap-2 p-4">
            <span className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-full bg-white/10 px-3 py-1.5 text-[11px] font-bold text-white ring-1 ring-inset ring-white/15 backdrop-blur sm:text-xs">
              <span
                className={`h-2 w-2 rounded-full ${listening ? "animate-pulse bg-rose-400" : speaking || sending ? "animate-pulse bg-amber-300" : "bg-emerald-400"}`}
              />
              {status}
            </span>
            <div className="flex items-center gap-2">
              <span className="hidden max-w-[46vw] truncate rounded-full bg-white/10 px-3 py-1.5 text-xs font-semibold text-white/85 ring-1 ring-inset ring-white/15 backdrop-blur min-[480px]:inline sm:max-w-none">
                {badge}
              </span>
              <button
                type="button"
                onClick={() => setKeysOpen((v) => !v)}
                aria-expanded={keysOpen}
                aria-label="AI Video connection settings"
                className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white ring-1 ring-inset ring-white/15 backdrop-blur transition hover:bg-white/20"
              >
                <Settings2 className="h-4 w-4" />
              </button>
            </div>
          </div>

          {keysOpen && (
            <div className="absolute right-4 top-16 z-30 w-[min(22rem,calc(100%-2rem))] space-y-3 rounded-3xl border border-white/10 bg-[#111736]/95 p-4 text-white shadow-lift backdrop-blur">
              <p className="text-sm font-extrabold">Connection &amp; failover</p>
              {(["primary", "backup1", "backup2"] as const).map((id) => (
                <div key={id} className="space-y-1.5">
                  <label className="text-xs font-bold text-white/70">
                    {id === "primary"
                      ? "Primary AI"
                      : id === "backup1"
                        ? "Backup #1"
                        : "Backup #2"}
                  </label>
                  <div className="flex gap-2">
                    <select
                      className="rounded-xl bg-white/10 px-2 py-2 text-sm outline-none ring-1 ring-inset ring-white/15"
                      value={keys[id]?.provider ?? "gemini"}
                      onChange={(e) =>
                        setKeys({
                          ...keys,
                          [id]: {
                            provider: e.target.value,
                            key: keys[id]?.key ?? "",
                          },
                        })
                      }
                    >
                      <option value="gemini">Gemini Live</option>
                      <option value="openai">OpenAI Realtime</option>
                    </select>
                    <input
                      type="password"
                      placeholder="API key (session only)"
                      className="min-w-0 flex-1 rounded-xl bg-white/10 px-3 py-2 text-sm outline-none ring-1 ring-inset ring-white/15 placeholder:text-white/40"
                      value={keys[id]?.key ?? ""}
                      onChange={(e) =>
                        setKeys({
                          ...keys,
                          [id]: {
                            provider: keys[id]?.provider ?? "gemini",
                            key: e.target.value,
                          },
                        })
                      }
                    />
                  </div>
                </div>
              ))}
              <button
                type="button"
                className="rounded-full bg-emerald-400 px-4 py-2 text-sm font-extrabold text-emerald-950 transition hover:brightness-110"
                onClick={() => {
                  sessionStorage.setItem(KEY_STORE, JSON.stringify(keys));
                  setKeysOpen(false);
                  setBadge("Keys saved · not checked yet");
                }}
              >
                Save keys for this session
              </button>
              <p className="text-xs leading-relaxed text-white/60">
                Keys stay in this browser session and are never stored on a
                server. If Primary fails, rate-limits (429) or times out,
                the call switches to Backup #1, then #2, mid-conversation.
              </p>
            </div>
          )}

          {/* Voice circle — amplitude-driven, no name, no avatar. */}
          <div className="absolute inset-0 flex flex-col items-center justify-center px-5 pb-36 pt-14 text-center sm:pb-16">
            <div className="relative flex aspect-square w-[min(9rem,38vw)] shrink-0 items-center justify-center sm:w-44">
              <div
                ref={ringRef}
                aria-hidden
                className="absolute inset-0 rounded-full border border-white/50"
                style={{ opacity: 0.18 }}
              />
              <div
                ref={circleRef}
                aria-hidden
                className="absolute inset-4 rounded-full shadow-glow will-change-transform"
                style={{
                  background:
                    "radial-gradient(62% 48% at 32% 24%, rgba(255,255,255,.75), rgba(255,255,255,0) 70%), linear-gradient(140deg,#2dd4bf 0%,#0d9488 45%,#2563eb 100%)",
                }}
              />
            </div>
            <p className="mt-5 w-full max-w-[17rem] text-sm font-medium leading-relaxed text-white/85 sm:mt-6 sm:max-w-sm" aria-live="polite">
              {listening
                ? heard ? `\u201c${heard}\u201d` : "Listening — talk naturally."
                : speaking && spokenCaption
                  ? spokenCaption
                  : preparingVoice
                    ? "Preparing voice…"
                    : sending
                      ? "Thinking…"
                      : "Show your homework, or tap Talk. Guiding questions — never just the answer."}
            </p>
            {failedText && !sending && (
              <button type="button" onClick={() => void send(failedText)} className="mt-3 rounded-full bg-white px-4 py-2 text-xs font-extrabold text-ink-900 shadow hover:bg-white/90">
                Retry my last message
              </button>
            )}
            {snapshot && (
              <p
                className={`mt-3 rounded-full px-3 py-1.5 text-xs font-bold ring-1 ring-inset backdrop-blur ${
                  attachKind === "sample"
                    ? "bg-amber-400/15 text-amber-200 ring-amber-300/30"
                    : "bg-emerald-400/15 text-emerald-200 ring-emerald-300/30"
                }`}
                role="status"
              >
                {attachKind === "sample"
                  ? "SAMPLE sheet attached — not your page"
                  : "Your page is attached and visible in this conversation"}
              </p>
            )}
          </div>

          {/* Conversation overlay (phone/tablet) */}
          {showTranscript && (
            <div className="absolute inset-x-3 bottom-3 top-16 z-30 flex flex-col overflow-hidden rounded-3xl bg-white shadow-lift dark:bg-ink-800 lg:hidden">
              <div className="flex shrink-0 items-center justify-between border-b border-ink-100 px-4 py-2.5 dark:border-ink-700">
                <p className="text-sm font-extrabold tracking-tight">Conversation</p>
                <button type="button" onClick={() => setShowTranscript(false)} className="rounded-full px-3 py-1 text-xs font-bold text-ink-500 hover:bg-ink-100 dark:hover:bg-ink-700">Close</button>
              </div>
              {renderTranscript(transcriptMobileRef)}
            </div>
          )}
          <button
            type="button"
            onClick={() => setShowTranscript((v) => !v)}
            aria-expanded={showTranscript}
            className="absolute bottom-4 left-4 z-20 rounded-full bg-white/10 px-3.5 py-2 text-xs font-bold text-white ring-1 ring-inset ring-white/15 backdrop-blur transition hover:bg-white/20 lg:hidden"
          >
            Conversation
          </button>

          {/* Your homework camera, picture-in-picture */}
          <div className="absolute bottom-3 right-3 z-20 w-20 overflow-hidden rounded-2xl bg-slate-900 ring-1 ring-white/25 shadow-lift sm:bottom-4 sm:right-4 sm:w-44">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className={`aspect-[3/4] w-full object-cover sm:aspect-video ${camOn ? "" : "hidden"}`}
            />
            {!camOn && (
              <div className="flex aspect-[3/4] flex-col items-center justify-center gap-1.5 px-2 text-center sm:aspect-video sm:px-3">
                <VideoOff className="h-5 w-5 text-white/50" />
                <p className="text-[11px] font-semibold leading-snug text-white/70">
                  {sample
                    ? "SAMPLE homework sheet attached"
                    : "Your homework camera is off"}
                </p>
              </div>
            )}
            <p className="bg-black/60 px-2.5 py-1.5 text-[10px] font-bold text-white sm:text-[11px]">Your camera</p>
          </div>

          {camMsg && (
            <p
              role="alert"
              className="absolute bottom-16 left-4 z-20 max-w-[min(24rem,calc(100%-9rem))] rounded-2xl border border-amber-300/30 bg-amber-400/15 px-3.5 py-2.5 text-xs font-semibold leading-relaxed text-amber-100 backdrop-blur sm:max-w-sm sm:text-sm"
            >
              {camMsg}
            </p>
          )}
        </div>

        {/* Transcript rail (desktop) */}
        <aside className="hidden w-[350px] shrink-0 flex-col overflow-hidden rounded-[1.75rem] border border-ink-200/80 bg-white shadow-card dark:border-ink-700 dark:bg-ink-800 lg:flex">
          <div className="shrink-0 border-b border-ink-100 px-4 py-3 dark:border-ink-700">
            <p className="text-sm font-extrabold tracking-tight">
              Conversation
            </p>
            <p className="text-xs font-medium text-ink-400">
              Talk, or type — answers come out loud.
            </p>
          </div>
          {renderTranscript(transcriptRef)}
          <div className="shrink-0 p-3 pt-1">{composer}</div>
        </aside>
      </div>

      {/* Transcript + composer (phone / tablet) */}
      <div className="shrink-0 rounded-[1.75rem] border border-ink-200/80 bg-white p-3 shadow-card dark:border-ink-700 dark:bg-ink-800 lg:hidden">
        <p className="mb-2 line-clamp-2 max-h-[45px] overflow-hidden px-1 text-sm leading-relaxed text-ink-700 dark:text-ink-100" aria-live="polite">
          {sending ? "Thinking…" : msgs[msgs.length - 1]?.content}
        </p>
        {composer}
      </div>

      {/* Control bar */}
      <div className="grid shrink-0 grid-cols-5 items-stretch gap-0.5 rounded-[1.75rem] border border-ink-200/80 bg-white px-1.5 py-1.5 shadow-card dark:border-ink-700 dark:bg-ink-800 sm:gap-2 sm:px-4 sm:py-2">
        <button
          type="button"
          onClick={camOn ? stopCam : startCam}
          aria-pressed={camOn}
          className={controlBtn}
        >
          <span
            className={`${controlIcon} ${camOn ? "!bg-rose-100 !text-rose-600 dark:!bg-rose-950 dark:!text-rose-300" : ""}`}
          >
            {camOn ? <VideoOff className="h-5 w-5" /> : <Video className="h-5 w-5" />}
          </span>
          {camOn ? "Camera off" : "Camera on"}
        </button>
        <button type="button" onClick={snap} className={controlBtn}>
          <span className={controlIcon}>
            <Camera className="h-5 w-5" />
          </span>
          Show page
        </button>
        <button
          type="button"
          onClick={listen}
          aria-pressed={listening}
          className={controlBtn}
        >
          <span
            className={`${controlIcon} ${listening ? "animate-pulse !bg-rose-500 !text-white" : "!bg-emerald-500 !text-white"}`}
          >
            <Mic className="h-5 w-5" />
          </span>
          {listening ? "Listening…" : "Talk"}
        </button>
        <label className={`${controlBtn} cursor-pointer`}>
          <span className={controlIcon}>
            <FileImage className="h-5 w-5" />
          </span>
          Upload
          <input
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) {
                const r = new FileReader();
                r.onload = () => {
                  setSnapshot(String(r.result));
                  setAttachKind("upload");
                  setSample(false);
                  setCamMsg("");
                };
                r.readAsDataURL(f);
              }
              e.target.value = "";
            }}
          />
        </label>
        <button type="button" onClick={useSample} className={controlBtn}>
          <span className={controlIcon}>
            <FileImage className="h-5 w-5" />
          </span>
          Sample
        </button>
      </div>
    </section>
  );
}
