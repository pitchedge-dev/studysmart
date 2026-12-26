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
  const [listening, setListening] = useState(false);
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
  const [keys, setKeys] = useState<
    Record<string, { provider: string; key: string }>
  >({});
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const msgsRef = useRef<Msg[]>([]);
  msgsRef.current = msgs;
  const recogRef = useRef<{ stop: () => void } | null>(null);
  const transcriptRef = useRef<HTMLDivElement>(null);
  const transcriptMobileRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      setKeys(JSON.parse(sessionStorage.getItem(KEY_STORE) ?? "{}"));
    } catch {}
    return () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      recogRef.current?.stop();
      stopNaturalVoice();
    };
  }, []);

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
        "Camera unavailable or permission denied — no page was attached. You can upload a snapshot of your homework, or use the labelled sample sheet to try it out."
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
        "Camera isn't on, so there's no page to show yet. Turn the camera on, upload a snapshot, or use the labelled sample sheet."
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
    // Natural neural voice (Gemini TTS via /api/tts) — never robotic speechSynthesis.
    setSpeaking(true);
    const r = await playNaturalVoice(text);
    if (r.audio) r.audio.onended = () => setSpeaking(false);
    else setSpeaking(false);
    if (!r.ok && r.error) setBadge(r.error);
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
    stopNaturalVoice();
    setSpeaking(false); // barge-in
    const next = [...msgsRef.current, { role: "user" as const, content: text }];
    setMsgs(next);
    setInput("");
    setBadge("Connecting…");
    setSending(true);
    try {
      const r = await fetch("/api/live-tutor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: next,
          image: snapshot ?? undefined,
          keys,
        }),
      });
      const j = await r.json();
      if (!r.ok) {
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
      setBadge(`${j.tier} · ${j.latencyMs}ms`);
      setMsgs([...next, { role: "assistant", content: j.text }]);
      speak(j.text);
    } catch {
      setMsgs([
        ...next,
        { role: "assistant", content: "Connection dropped — say that again?" },
      ]);
      setBadge("Connection issue");
    } finally {
      setSending(false);
    }
  }

  function listen() {
    if (listening) {
      recogRef.current?.stop();
      setListening(false);
      return;
    }
    const SR = (
      window as unknown as {
        webkitSpeechRecognition?: new () => {
          onresult: (e: {
            results: { [i: number]: { [j: number]: { transcript: string } } };
          }) => void;
          onend: () => void;
          onerror: () => void;
          start: () => void;
          stop: () => void;
        };
      }
    ).webkitSpeechRecognition;
    if (!SR) {
      setCamMsg(
        "Voice input isn't supported in this browser — type instead, I'll still talk back."
      );
      return;
    }
    stopNaturalVoice();
    setSpeaking(false); // barge-in
    const rec = new SR();
    recogRef.current = rec;
    setListening(true);
    rec.onresult = (e) => {
      const t = e.results[0][0].transcript;
      setListening(false);
      send(t);
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    rec.start();
  }

  const status = listening
    ? "Listening…"
    : speaking
      ? "Speaking"
      : sending
        ? "Thinking…"
        : "Ready when you are";

  const composer = (
    <div className="flex items-center gap-1.5 rounded-full border border-ink-200 bg-white p-1.5 shadow-card focus-within:border-brand-300 focus-within:ring-4 focus-within:ring-brand-500/10 dark:border-ink-600 dark:bg-ink-700">
      <input
        value={input}
        onChange={(e) => setInput(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && void send(input)}
        placeholder="Type to Ms. Nova…"
        aria-label="Type to Ms. Nova"
        className="min-w-0 flex-1 bg-transparent px-3 py-2 text-sm text-ink-900 outline-none placeholder:text-ink-400 dark:text-white"
      />
      <button
        type="button"
        onClick={() => void send(input)}
        disabled={sending || !input.trim()}
        aria-label="Send to Ms. Nova"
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
      aria-label="Conversation with Ms. Nova"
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
          <Loader2 className="h-4 w-4 animate-spin" /> Ms. Nova is thinking…
        </p>
      )}
    </div>
  );

  const controlBtn =
    "flex flex-col items-center gap-1 rounded-2xl px-3 py-2 text-[11px] font-bold text-ink-600 transition hover:bg-ink-100 hover:text-ink-900 dark:text-ink-300 dark:hover:bg-ink-700 dark:hover:text-white sm:px-4";
  const controlIcon =
    "flex h-11 w-11 items-center justify-center rounded-full bg-ink-100 text-ink-700 dark:bg-ink-700 dark:text-ink-100";

  return (
    <section
      aria-label="AI Video tutor"
      className="flex h-full min-h-0 flex-col gap-3"
    >
      <style>{`@keyframes nova-ring{0%{transform:scale(.92);opacity:.55}100%{transform:scale(1.35);opacity:0}}@keyframes nova-wave{from{transform:scaleY(.25)}to{transform:scaleY(1)}}`}</style>

      <div className="flex min-h-0 flex-1 gap-4">
        {/* Stage */}
        <div className="relative min-w-0 flex-1 overflow-hidden rounded-[1.75rem] bg-[#0b1026] shadow-card">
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
            <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1.5 text-xs font-bold text-white ring-1 ring-inset ring-white/15 backdrop-blur">
              <span
                className={`h-2 w-2 rounded-full ${listening ? "animate-pulse bg-rose-400" : speaking || sending ? "animate-pulse bg-amber-300" : "bg-emerald-400"}`}
              />
              Ms. Nova · {status}
            </span>
            <div className="flex items-center gap-2">
              <span className="hidden rounded-full bg-white/10 px-3 py-1.5 text-xs font-semibold text-white/85 ring-1 ring-inset ring-white/15 backdrop-blur sm:inline">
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

          {/* Tutor presence */}
          <div className="absolute inset-0 flex flex-col items-center justify-center px-6 pb-20 pt-14 text-center sm:pr-60">
            <div className="relative flex aspect-square w-32 shrink-0 items-center justify-center sm:w-40">
              {(speaking || listening) && (
                <>
                  <span
                    aria-hidden
                    className="absolute inset-0 rounded-full border-2 border-brand-300/60"
                    style={{ animation: "nova-ring 1.6s ease-out infinite" }}
                  />
                  <span
                    aria-hidden
                    className="absolute inset-0 rounded-full border-2 border-accent-300/50"
                    style={{
                      animation: "nova-ring 1.6s ease-out .55s infinite",
                    }}
                  />
                </>
              )}
              <span
                aria-hidden
                className="absolute inset-3 rounded-full bg-gradient-to-br from-brand-400 via-brand-600 to-accent-500 opacity-90 shadow-glow"
              />
              <span
                aria-hidden
                className="absolute inset-3 rounded-full"
                style={{
                  background:
                    "radial-gradient(60% 45% at 32% 24%, rgba(255,255,255,.55), transparent 70%)",
                }}
              />
              <GraduationCap
                className="relative h-14 w-14 text-white sm:h-16 sm:w-16"
                strokeWidth={1.6}
              />
            </div>
            <p className="mt-5 text-xl font-extrabold tracking-tight text-white sm:text-2xl">
              Ms. Nova
            </p>
            <p className="mt-1 max-w-sm text-sm font-medium leading-relaxed text-white/70">
              Show your homework, talk naturally. I ask guiding questions —
              never just the answer.
            </p>
            <div
              className="mt-4 flex h-6 items-center gap-1"
              aria-hidden
            >
              {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
                <span
                  key={i}
                  className="w-1 rounded-full bg-emerald-300"
                  style={{
                    height: 20,
                    transformOrigin: "center",
                    animation:
                      speaking || listening
                        ? `nova-wave ${0.32 + i * 0.07}s ease-in-out infinite alternate`
                        : undefined,
                    transform:
                      speaking || listening ? undefined : "scaleY(.22)",
                    opacity: speaking || listening ? 1 : 0.45,
                  }}
                />
              ))}
            </div>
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
                  ? "SAMPLE sheet attached — Ms. Nova sees the sample, not your page"
                  : "Your page is attached — Ms. Nova can see it"}
              </p>
            )}
          </div>

          {/* Your homework camera, picture-in-picture */}
          <div className="absolute bottom-4 right-4 z-20 w-36 overflow-hidden rounded-2xl bg-slate-900 ring-1 ring-white/25 shadow-lift sm:w-52">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className={`aspect-[4/3] w-full object-cover ${camOn ? "" : "hidden"}`}
            />
            {!camOn && (
              <div className="flex aspect-[4/3] flex-col items-center justify-center gap-1.5 px-3 text-center">
                <VideoOff className="h-5 w-5 text-white/50" />
                <p className="text-[11px] font-semibold leading-snug text-white/70">
                  {sample
                    ? "SAMPLE homework sheet attached"
                    : "Your homework camera is off"}
                </p>
              </div>
            )}
            <p className="bg-black/60 px-2.5 py-1.5 text-[11px] font-bold text-white">
              Your homework camera
            </p>
          </div>

          {camMsg && (
            <p
              role="alert"
              className="absolute bottom-4 left-4 z-20 max-w-[min(24rem,calc(100%-11rem))] rounded-2xl border border-amber-300/30 bg-amber-400/15 px-3.5 py-2.5 text-xs font-semibold leading-relaxed text-amber-100 backdrop-blur sm:max-w-sm sm:text-sm"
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
              Talk, or type — Ms. Nova answers out loud.
            </p>
          </div>
          {renderTranscript(transcriptRef)}
          <div className="shrink-0 p-3 pt-1">{composer}</div>
        </aside>
      </div>

      {/* Transcript + composer (phone / tablet) */}
      <div className="flex max-h-44 shrink-0 flex-col overflow-hidden rounded-[1.75rem] border border-ink-200/80 bg-white shadow-card dark:border-ink-700 dark:bg-ink-800 lg:hidden">
        {renderTranscript(transcriptMobileRef)}
        <div className="shrink-0 p-3 pt-1">{composer}</div>
      </div>

      {/* Control bar */}
      <div className="flex shrink-0 flex-wrap items-stretch justify-center gap-1 rounded-[1.75rem] border border-ink-200/80 bg-white px-2 py-2 shadow-card dark:border-ink-700 dark:bg-ink-800 sm:gap-2 sm:px-4">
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
          Show this page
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
          Upload snapshot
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
          Sample sheet
        </button>
      </div>
    </section>
  );
}
