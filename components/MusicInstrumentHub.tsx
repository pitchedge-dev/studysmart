"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Play, Square, Printer, Sparkles, Wrench, CalendarDays, Music2 } from "lucide-react";
import type { MusicInstrument } from "@/lib/musicStudio";
import { noteNameToFrequency } from "@/lib/musicStudio";
import {
  profileFor, exercisesFor, practicePlan,
  noteToMidi, type SheetExercise,
} from "@/lib/musicInstrumentCoach";
import {
  goalMeta, levelMeta, techniqueDepth, type MusicProfile,
} from "@/lib/musicProfile";

type Tab = "sheet" | "technique" | "plan";
const TABS: { id: Tab; label: string; icon: typeof Music2; cls: string }[] = [
  { id: "sheet", label: "Sheet music & exercises", icon: Music2, cls: "bg-fuchsia-500" },
  { id: "technique", label: "Technique & fixes", icon: Wrench, cls: "bg-sky-500" },
  { id: "plan", label: "Practice plan", icon: CalendarDays, cls: "bg-emerald-500" },
];

/** Staff notation (generated exercises) drawn as SVG. */
function Staff({ exercise, active }: { exercise: SheetExercise; active: number }) {
  const notes = exercise.notes.slice(0, 16);
  const midis = notes.map((n) => noteToMidi(n.note));
  const min = Math.min(...midis), max = Math.max(...midis);
  const y = (m: number) => 78 - ((m - min) / Math.max(1, max - min)) * 56;
  return (
    <svg viewBox="0 0 640 100" className="w-full rounded-xl bg-white" role="img"
      aria-label={`Sheet music: ${exercise.title}`}>
      {[22, 36, 50, 64, 78].map((yy) => (
        <line key={yy} x1={8} x2={632} y1={yy} y2={yy} stroke="#cbd5e1" strokeWidth={1.4} />
      ))}
      <text x={14} y={66} fontSize={40} fill="#7c3aed">𝄞</text>
      {notes.map((n, i) => {
        const x = 70 + i * (550 / Math.max(1, notes.length - 1));
        const yy = y(noteToMidi(n.note));
        return (
          <g key={i}>
            <line x1={x + 8} x2={x + 8} y1={yy} y2={yy - 30} stroke="#334155" strokeWidth={2} />
            <ellipse cx={x} cy={yy} rx={9} ry={6.5} transform={`rotate(-18 ${x} ${yy})`}
              fill={i === active ? "#e879f9" : n.beats < 1 ? "#0ea5e9" : "#1e293b"} />
            <text x={x} y={96} textAnchor="middle" fontSize={10} fontWeight={700} fill="#475569">
              {n.note}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

export default function MusicInstrumentHub({
  instrument, musicProfile, onEditProfile,
}: {
  instrument: MusicInstrument | "";
  /** Wave 59 onboarding musicProfile — drives exercise level, technique
   *  depth and plan defaults. Null until setup is done/skipped. */
  musicProfile: MusicProfile | null;
  onEditProfile: () => void;
}) {
  const [tab, setTab] = useState<Tab>("sheet");
  const [level, setLevel] = useState<1 | 2 | 3>(
    musicProfile ? levelMeta(musicProfile.level).exerciseLevel : 1);
  const [exerciseId, setExerciseId] = useState("scale-major");
  const [activeNote, setActiveNote] = useState(-1);
  const [playing, setPlaying] = useState(false);
  const [minutes, setMinutes] = useState(musicProfile?.minutesPerDay ?? 20);
  const [openFix, setOpenFix] = useState<number | null>(0);
  const timers = useRef<number[]>([]);

  // Wave 59: when the saved musicProfile changes (onboarding / settings),
  // re-tune exercise level + plan minutes to match.
  useEffect(() => {
    if (musicProfile) {
      setLevel(levelMeta(musicProfile.level).exerciseLevel);
      setMinutes(musicProfile.minutesPerDay);
    }
  }, [musicProfile]);

  const profile = instrument ? profileFor(instrument) : null;
  const exercises = useMemo(
    () => (instrument ? exercisesFor(instrument, level) : []), [instrument, level]);
  const exercise = exercises.find((e) => e.id === exerciseId) ?? exercises[0];
  const plan = useMemo(
    () => (instrument ? practicePlan(instrument, minutes, level) : []),
    [instrument, minutes, level]);
  const depth = techniqueDepth(musicProfile?.level ?? "beginner");

  function stop() {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = []; setPlaying(false); setActiveNote(-1);
  }
  function playExercise() {
    if (!exercise) return;
    stop(); setPlaying(true);
    const Ctor = window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    const ctx = new Ctor();
    let delay = 0;
    exercise.notes.forEach((n, i) => {
      const freq = noteNameToFrequency(n.note);
      const dur = n.beats * 0.55;
      timers.current.push(window.setTimeout(() => {
        setActiveNote(i);
        if (freq) {
          const osc = ctx.createOscillator(); const gain = ctx.createGain();
          osc.type = "triangle"; osc.frequency.value = freq;
          gain.gain.setValueAtTime(0.0001, ctx.currentTime);
          gain.gain.exponentialRampToValueAtTime(0.22, ctx.currentTime + 0.03);
          gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
          osc.connect(gain).connect(ctx.destination);
          osc.start(); osc.stop(ctx.currentTime + dur + 0.05);
        }
      }, delay * 1000));
      delay += dur;
    });
    timers.current.push(window.setTimeout(stop, delay * 1000 + 200));
  }
  useEffect(() => stop, []);

  return (
    <section aria-label="Your instrument" className="mt-5 overflow-hidden rounded-3xl border-2 border-fuchsia-200 dark:border-fuchsia-900">
      <div className="bg-gradient-to-r from-fuchsia-500 via-violet-500 to-sky-500 p-4 text-white sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-lg font-extrabold">
              <Sparkles className="h-5 w-5" />
              {musicProfile
                ? `Your ${musicProfile.instrument} studio`
                : "What instrument do you play?"}
            </h3>
            <p className="mt-1 max-w-xl text-sm text-white/90">
              {musicProfile
                ? `${levelMeta(musicProfile.level).label} · ${goalMeta(musicProfile.goal).label} · ${musicProfile.minutesPerDay} min a day. Sheet music, technique and your plan below are tuned to this — saved to your account.`
                : "Set up your instrument, experience and goal once — everything here tunes itself to you."}
            </p>
          </div>
          <button type="button" onClick={onEditProfile}
            className="rounded-full bg-white px-4 py-2 text-sm font-extrabold text-violet-700 shadow transition hover:scale-[1.03]">
            {musicProfile ? "Change instrument / level" : "Set up my studio"}
          </button>
        </div>
      </div>

      {!profile ? (
        <p className="bg-fuchsia-50 p-4 text-sm font-semibold text-fuchsia-900 dark:bg-fuchsia-950 dark:text-fuchsia-100">
          Tap “Set up my studio” to unlock sheet music, technique coaching and a practice plan tuned to your instrument and level.
        </p>
      ) : (
        <div className="bg-gradient-to-b from-fuchsia-50 via-white to-sky-50 p-4 dark:from-ink-900 dark:via-ink-900 dark:to-ink-800 sm:p-5">
          <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
            <span className={`rounded-full bg-gradient-to-r ${profile.gradient} px-3 py-1 text-white`}>
              {profile.emoji} {profile.instrument}
            </span>
            <span className="rounded-full bg-violet-100 px-3 py-1 text-violet-800 dark:bg-violet-950 dark:text-violet-200">Clef: {profile.clef}</span>
            <span className="rounded-full bg-sky-100 px-3 py-1 text-sky-800 dark:bg-sky-950 dark:text-sky-200">Range: {profile.writtenRange}</span>
            <span className="rounded-full bg-amber-100 px-3 py-1 text-amber-800 dark:bg-amber-950 dark:text-amber-200">{profile.transposition}</span>
          </div>
          <p className="mt-3 rounded-2xl bg-white/80 p-3 text-sm dark:bg-ink-800">
            <strong>Set up right:</strong> {profile.posture}
          </p>

          <div className="mt-4 flex flex-wrap gap-2" role="tablist" aria-label="Instrument sections">
            {TABS.map(({ id, label, icon: Icon, cls }) => (
              <button key={id} type="button" role="tab" aria-selected={tab === id}
                onClick={() => setTab(id)}
                className={`flex items-center gap-2 rounded-full px-4 py-2 text-sm font-extrabold text-white shadow ${cls} ${
                  tab === id ? "ring-4 ring-ink-900/20 scale-105" : "opacity-70 hover:opacity-100"}`}>
                <Icon className="h-4 w-4" /> {label}
              </button>
            ))}
          </div>

          {tab === "sheet" && exercise && (
            <div className="mt-4">
              <div className="flex flex-wrap items-center gap-2">
                {([1, 2, 3] as const).map((l) => (
                  <button key={l} type="button" onClick={() => setLevel(l)}
                    className={`rounded-full px-3 py-1 text-xs font-extrabold ${
                      level === l ? "bg-ink-900 text-white dark:bg-white dark:text-ink-900"
                        : "bg-white text-ink-600 dark:bg-ink-800 dark:text-ink-200"}`}>
                    Level {l}
                  </button>
                ))}
                <span className="text-xs text-ink-500">
                  Level {level} range, set from your experience — change it any
                  time. Generated exercises in your instrument&apos;s range; for
                  published pieces, upload sheet music in Learn a Piece.
                </span>
              </div>
              <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {exercises.map((e, i) => (
                  <button key={e.id} type="button" onClick={() => { setExerciseId(e.id); stop(); }}
                    className={`rounded-2xl p-3 text-left text-white shadow bg-gradient-to-br ${
                      ["from-fuchsia-500 to-pink-500","from-violet-500 to-indigo-500","from-sky-500 to-cyan-400",
                       "from-emerald-500 to-teal-400","from-amber-500 to-orange-400","from-rose-500 to-red-400"][i % 6]
                    } ${exercise.id === e.id ? "ring-4 ring-ink-900/25" : "opacity-85 hover:opacity-100"}`}>
                    <span className="block text-sm font-extrabold">{e.title}</span>
                    <span className="block text-xs text-white/90">{e.focus}</span>
                  </button>
                ))}
              </div>
              <div className="mt-3 rounded-2xl border border-ink-100 bg-white p-3 shadow-sm dark:border-ink-700">
                <Staff exercise={exercise} active={activeNote} />
                <p className="mt-2 text-sm"><strong>{exercise.title}.</strong> {exercise.instructions}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" onClick={playing ? stop : playExercise}
                    className="btn-primary">
                    {playing ? <Square className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                    {playing ? "Stop" : "Hear it"}
                  </button>
                  <button type="button" onClick={() => window.print()} className="btn-secondary">
                    <Printer className="h-4 w-4" /> Print sheet
                  </button>
                </div>
              </div>
            </div>
          )}

          {tab === "technique" && (
            <div className="mt-4 space-y-4">
              <p className="text-sm font-semibold text-ink-500">{depth.label}</p>
              <div className="grid gap-2 sm:grid-cols-2">
                {profile.technique.slice(0, depth.cards).map((t, i) => (
                  <article key={t.title} className={`rounded-2xl p-3 text-white shadow bg-gradient-to-br ${
                    ["from-sky-500 to-blue-600","from-violet-500 to-purple-600","from-emerald-500 to-green-600","from-orange-500 to-rose-500"][i % 4]}`}>
                    <h4 className="font-extrabold">{t.title}</h4>
                    <p className="mt-1 text-sm text-white/95">{t.how}</p>
                  </article>
                ))}
              </div>
              <h4 className="font-extrabold">Fix it: common {profile.instrument} problems</h4>
              <div className="space-y-2">
                {profile.fixes.map((f, i) => (
                  <div key={f.problem} className="overflow-hidden rounded-2xl bg-white shadow-sm dark:bg-ink-800">
                    <button type="button" onClick={() => setOpenFix(openFix === i ? null : i)}
                      aria-expanded={openFix === i}
                      className="flex w-full items-center justify-between p-3 text-left font-bold">
                      {f.problem}<span aria-hidden>{openFix === i ? "−" : "+"}</span>
                    </button>
                    {openFix === i && (
                      <div className="space-y-1 px-3 pb-3 text-sm">
                        <p><strong>Why:</strong> {f.cause}</p>
                        <p><strong>Fix:</strong> {f.fix}</p>
                        <p><strong>Drill:</strong> {f.drill}</p>
                      </div>
                    )}
                  </div>
                ))}
              </div>
              {depth.showPartAdvice && (<>
              <h4 className="font-extrabold">Playing your part</h4>
              <div className="grid gap-2 sm:grid-cols-3">
                {profile.partAdvice.map((a) => (
                  <article key={a.part} className="rounded-2xl bg-amber-50 p-3 dark:bg-amber-950">
                    <h5 className="font-extrabold text-amber-800 dark:text-amber-200">{a.part}</h5>
                    <p className="mt-1 text-sm">{a.advice}</p>
                  </article>
                ))}
              </div>
              </>)}
            </div>
          )}

          {tab === "plan" && (
            <div className="mt-4">
              <label className="text-sm font-bold">
                Minutes a day: {minutes}
                <input type="range" min={10} max={60} step={5} value={minutes}
                  onChange={(e) => setMinutes(Number(e.target.value))}
                  className="ml-3 align-middle accent-fuchsia-500" />
              </label>
              <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {plan.map((d, i) => (
                  <article key={d.day} className={`rounded-2xl p-3 text-white shadow bg-gradient-to-br ${
                    ["from-fuchsia-500 to-pink-500","from-violet-500 to-indigo-500","from-sky-500 to-cyan-400",
                     "from-emerald-500 to-teal-400","from-amber-500 to-orange-400","from-rose-500 to-red-400",
                     "from-purple-500 to-fuchsia-500"][i]}`}>
                    <h4 className="font-extrabold">{d.day} · {d.minutes} min</h4>
                    <ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-white/95">
                      {d.blocks.map((b) => <li key={b}>{b}</li>)}
                    </ul>
                  </article>
                ))}
                <article className="rounded-2xl bg-ink-900 p-3 text-white shadow dark:bg-white dark:text-ink-900">
                  <h4 className="font-extrabold">Daily warm-up</h4>
                  <ul className="mt-1 list-disc space-y-1 pl-4 text-xs">
                    {profile.dailyWarmup.map((w) => <li key={w}>{w}</li>)}
                  </ul>
                </article>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
