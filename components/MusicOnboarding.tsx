"use client";
import { useState } from "react";
import { ArrowLeft, ArrowRight, Check, Sparkles, X } from "lucide-react";
import type { MusicInstrument } from "@/lib/musicStudio";
import { INSTRUMENT_PROFILES } from "@/lib/musicInstrumentCoach";
import {
  EXPERIENCE_LEVELS, MUSIC_GOALS,
  type ExperienceLevel, type MusicGoal, type MusicProfile,
} from "@/lib/musicProfile";

/** Wave 59 — first-open Music Studio onboarding (and the "change"
 *  settings flow). Three quick steps: instrument → experience →
 *  goal. The answer is saved to the account and drives exercises,
 *  technique depth, practice plan and the AI teacher. */
export default function MusicOnboarding({
  initial, onDone, onSkip,
}: {
  initial: MusicProfile | null;
  onDone: (p: MusicProfile) => void;
  onSkip: () => void;
}) {
  const [step, setStep] = useState(0);
  const [instrument, setInstrument] = useState<MusicInstrument | "">(
    initial?.instrument ?? "");
  const [level, setLevel] = useState<ExperienceLevel | "">(
    initial?.level ?? "");
  const [goal, setGoal] = useState<MusicGoal>(initial?.goal ?? "just-for-fun");
  const [minutes, setMinutes] = useState(initial?.minutesPerDay ?? 20);

  const canNext = step === 0 ? !!instrument : step === 1 ? !!level : true;
  function finish() {
    if (!instrument || !level) return;
    onDone({
      instrument, level, goal, minutesPerDay: minutes,
      updatedAt: new Date().toISOString(),
    });
  }

  return (
    <section aria-label="Set up your music studio"
      className="overflow-hidden rounded-3xl border border-violet-200 bg-white shadow-xl dark:border-violet-900 dark:bg-ink-900">
      <div className="bg-gradient-to-r from-violet-600 via-fuchsia-500 to-sky-500 p-5 text-white sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-xl font-extrabold sm:text-2xl">
              <Sparkles className="h-6 w-6" /> Set up your Music Studio
            </h3>
            <p className="mt-1 max-w-xl text-sm text-white/90">
              Three quick questions. Your answers save to your account and
              tune everything here — sheet music, technique coaching,
              practice plans and your AI teacher — to your instrument and
              your level.
            </p>
          </div>
          <button type="button" onClick={onSkip} aria-label="Skip setup for now"
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full bg-white/20 p-2 transition hover:bg-white/35">
            <X className="h-4 w-4" />
          </button>
        </div>
        <ol className="mt-4 flex gap-2" aria-label="Setup progress">
          {["Instrument", "Experience", "Goal"].map((label, i) => (
            <li key={label}
              className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-extrabold ${
                i === step ? "bg-white text-violet-700"
                  : i < step ? "bg-emerald-400 text-emerald-950"
                  : "bg-white/25 text-white"}`}>
              {i < step && <Check className="h-3.5 w-3.5" />}
              {i + 1}. {label}
            </li>
          ))}
        </ol>
      </div>

      <div className="p-5 sm:p-6">
        {step === 0 && (
          <>
            <h4 className="text-lg font-extrabold">What instrument do you play?</h4>
            <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-5">
              {INSTRUMENT_PROFILES.map((p) => (
                <button key={p.instrument} type="button"
                  onClick={() => setInstrument(p.instrument)}
                  aria-pressed={instrument === p.instrument}
                  className={`rounded-2xl bg-gradient-to-br ${p.gradient} p-3 text-left text-white shadow transition hover:scale-[1.03] ${
                    instrument === p.instrument
                      ? "ring-4 ring-violet-500 ring-offset-2 dark:ring-offset-ink-900"
                      : "opacity-90"}`}>
                  <span className="text-2xl" aria-hidden>{p.emoji}</span>
                  <span className="mt-1 block text-xs font-extrabold leading-tight sm:text-sm">
                    {p.instrument}
                  </span>
                  <span className="block text-[11px] text-white/85">{p.family}</span>
                </button>
              ))}
            </div>
          </>
        )}

        {step === 1 && (
          <>
            <h4 className="text-lg font-extrabold">
              How much experience do you have{instrument ? ` on ${instrument}` : ""}?
            </h4>
            <p className="mt-1 text-sm text-ink-500">
              This sets how deep everything goes — exercise range, technique
              detail, and how your AI teacher explains things.
            </p>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {EXPERIENCE_LEVELS.map((l) => (
                <button key={l.id} type="button" onClick={() => setLevel(l.id)}
                  aria-pressed={level === l.id}
                  className={`rounded-2xl border-2 p-4 text-left transition ${
                    level === l.id
                      ? "border-violet-500 bg-violet-50 dark:bg-violet-950"
                      : "border-ink-100 hover:border-violet-300 dark:border-ink-700"}`}>
                  <span className="font-extrabold">{l.label}</span>
                  <span className="mt-0.5 block text-sm text-ink-500">{l.blurb}</span>
                </button>
              ))}
            </div>
          </>
        )}

        {step === 2 && (
          <>
            <h4 className="text-lg font-extrabold">What are you working towards?</h4>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {MUSIC_GOALS.map((g) => (
                <button key={g.id} type="button" onClick={() => setGoal(g.id)}
                  aria-pressed={goal === g.id}
                  className={`rounded-2xl border-2 p-4 text-left transition ${
                    goal === g.id
                      ? "border-fuchsia-500 bg-fuchsia-50 dark:bg-fuchsia-950"
                      : "border-ink-100 hover:border-fuchsia-300 dark:border-ink-700"}`}>
                  <span className="font-extrabold">{g.label}</span>
                  <span className="mt-0.5 block text-sm text-ink-500">{g.blurb}</span>
                </button>
              ))}
            </div>
            <label className="mt-5 block text-sm font-bold">
              Minutes you can practise a day: {minutes}
              <input type="range" min={5} max={60} step={5} value={minutes}
                onChange={(e) => setMinutes(Number(e.target.value))}
                className="ml-3 align-middle accent-fuchsia-500" />
            </label>
          </>
        )}

        <div className="mt-6 flex flex-wrap items-center justify-between gap-2">
          {step > 0 ? (
            <button type="button" className="btn-secondary"
              onClick={() => setStep(step - 1)}>
              <ArrowLeft className="h-4 w-4" /> Back
            </button>
          ) : (
            <button type="button" onClick={onSkip}
              className="text-sm font-semibold text-ink-500 underline-offset-2 hover:underline">
              Skip for now
            </button>
          )}
          {step < 2 ? (
            <button type="button" className="btn-primary" disabled={!canNext}
              onClick={() => setStep(step + 1)}>
              Next <ArrowRight className="h-4 w-4" />
            </button>
          ) : (
            <button type="button" className="btn-primary" onClick={finish}>
              <Check className="h-4 w-4" /> Save to my account
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
