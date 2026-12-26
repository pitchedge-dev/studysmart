"use client";

/**
 * Wave 65 — Teacher demo mode (/demo). One click, no signup: a
 * ~60-second guided tour of a clearly-labelled SAMPLE classroom.
 * Every name/number is illustrative demo data (lib/teacherDemo.ts);
 * nothing here reads or writes real accounts. This is the page the
 * Jan 12 school-outreach emails link to.
 */
import { useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  GraduationCap,
  Play,
  Swords,
  Users,
} from "lucide-react";
import {
  DEMO_ADMIN_ROWS,
  DEMO_ARENA_QUESTION,
  DEMO_CLASS,
  DEMO_LABEL,
  DEMO_PATH_LANES,
  DEMO_STEPS,
  DEMO_STUDENTS,
  clampDemoStep,
  isLastDemoStep,
} from "@/lib/teacherDemo";

function SampleTag() {
  return (
    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-extrabold uppercase tracking-wide text-amber-800">
      Sample data
    </span>
  );
}

export default function TeacherDemo() {
  const [step, setStep] = useState(0);
  const [studentId, setStudentId] = useState(DEMO_STUDENTS[0].id);
  const [topic, setTopic] = useState("Photosynthesis");
  const [assigned, setAssigned] = useState(false);
  const [arenaPick, setArenaPick] = useState<number | null>(null);

  const current = DEMO_STEPS[clampDemoStep(step)];
  const student =
    DEMO_STUDENTS.find((s) => s.id === studentId) ?? DEMO_STUDENTS[0];
  const last = isLastDemoStep(step);

  return (
    <main className="mx-auto max-w-4xl px-4 py-8">
      <div
        role="note"
        className="mb-4 flex flex-wrap items-center gap-2 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 font-bold text-amber-900"
      >
        <Play className="h-5 w-5" />
        {DEMO_LABEL}. Nothing here is a real student or real results —
        it shows the workflow in about 60 seconds, no signup.
      </div>

      <header className="mb-5">
        <p className="eyebrow">StudySMART for teachers</p>
        <h1 className="mt-1 flex items-center gap-2 text-3xl font-extrabold tracking-tight">
          <GraduationCap className="h-8 w-8 text-brand-600" />
          See your classroom in 60 seconds
        </h1>
        <p className="mt-1 text-ink-500">
          {DEMO_CLASS.name} · {DEMO_CLASS.subject} · {DEMO_CLASS.teacher}
        </p>
      </header>

      <ol className="mb-5 flex flex-wrap gap-2" aria-label="Demo progress">
        {DEMO_STEPS.map((s, i) => (
          <li key={s.id}>
            <button
              type="button"
              onClick={() => setStep(i)}
              aria-current={i === step ? "step" : undefined}
              className={`rounded-full px-3 py-1.5 text-xs font-extrabold transition ${
                i === step
                  ? "bg-brand-600 text-white"
                  : i < step
                    ? "bg-emerald-100 text-emerald-800"
                    : "bg-ink-50 text-ink-500 hover:bg-ink-100"
              }`}
            >
              {i < step ? "✓ " : `${i + 1}. `}
              {s.title.split(",")[0]}
            </button>
          </li>
        ))}
      </ol>

      <section className="card p-5 sm:p-6" aria-live="polite">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-xl font-extrabold tracking-tight">
            {current.title}
          </h2>
          <SampleTag />
        </div>
        <p className="mt-1 max-w-2xl text-ink-500">{current.blurb}</p>

        <div className="mt-5">
          {current.id === "roster" && (
            <div className="grid gap-4 sm:grid-cols-[1fr_280px]">
              <ul className="grid gap-2 sm:grid-cols-2">
                {DEMO_STUDENTS.map((s) => (
                  <li key={s.id}>
                    <button
                      type="button"
                      onClick={() => setStudentId(s.id)}
                      aria-pressed={s.id === studentId}
                      className={`w-full rounded-2xl border-2 p-3 text-left transition ${
                        s.id === studentId
                          ? "border-brand-500 bg-brand-50"
                          : "border-ink-100 hover:border-brand-300"
                      }`}
                    >
                      <span className="flex items-center gap-2 font-extrabold">
                        <Users className="h-4 w-4 text-brand-600" />
                        {s.name}
                      </span>
                      <span className="mt-1 block text-sm text-ink-500">
                        {s.guidesDone} guides · {s.accuracyPercent}% correct ·{" "}
                        {s.streakDays}-day streak (sample)
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              <div className="rounded-2xl bg-ink-50 p-4">
                <p className="font-extrabold">{student.name}</p>
                <dl className="mt-2 space-y-1 text-sm text-ink-600">
                  <div>Guides finished: {student.guidesDone} (sample)</div>
                  <div>Accuracy: {student.accuracyPercent}% (sample)</div>
                  <div>Streak: {student.streakDays} days (sample)</div>
                  <div>
                    Needs work:{" "}
                    <span className="font-bold text-amber-700">
                      {student.weakTopic}
                    </span>
                  </div>
                </dl>
                <p className="mt-3 text-xs text-ink-400">
                  In a real class this updates from each student&apos;s actual
                  answers.
                </p>
              </div>
            </div>
          )}

          {current.id === "assign" && (
            <div className="max-w-xl">
              <label className="text-sm font-bold" htmlFor="demo-topic">
                Topic or your own notes
              </label>
              <div className="mt-2 flex flex-wrap gap-2">
                <input
                  id="demo-topic"
                  value={topic}
                  onChange={(e) => {
                    setTopic(e.target.value);
                    setAssigned(false);
                  }}
                  className="min-w-0 flex-1 rounded-xl border border-ink-200 px-3 py-2.5"
                  placeholder="e.g. Photosynthesis"
                />
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => setAssigned(true)}
                  disabled={!topic.trim()}
                >
                  Assign to class
                </button>
              </div>
              {assigned && (
                <div className="mt-4 rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
                  <p className="flex items-center gap-2 font-extrabold text-emerald-900">
                    <Check className="h-5 w-5" /> Assignment preview (demo)
                  </p>
                  <p className="mt-1 text-sm text-emerald-900">
                    “{topic.trim()}” → {DEMO_CLASS.name}. In your real
                    account, StudySMART generates the study guide, a
                    20-question practice test and flashcards from this topic
                    on demand, and every student gets it instantly. No
                    premade guides — it&apos;s built from your topic, fresh.
                  </p>
                </div>
              )}
            </div>
          )}

          {current.id === "progress" && (
            <div className="space-y-4">
              {DEMO_PATH_LANES.map((lane) => {
                const total = lane.mastered + lane.learning + lane.weak;
                return (
                  <div key={lane.subject}>
                    <div className="flex flex-wrap justify-between gap-2 text-sm">
                      <span className="font-extrabold">{lane.subject}</span>
                      <span className="text-ink-500">
                        {lane.mastered}/{total} concepts mastered (sample) ·
                        weakest:{" "}
                        <span className="font-bold text-amber-700">
                          {lane.weakTopic}
                        </span>
                      </span>
                    </div>
                    <div
                      className="mt-1 flex h-3 overflow-hidden rounded-full bg-ink-100"
                      role="img"
                      aria-label={`${lane.subject}: ${lane.mastered} mastered, ${lane.learning} learning, ${lane.weak} weak (sample)`}
                    >
                      <div
                        className="bg-emerald-500"
                        style={{ width: `${(lane.mastered / total) * 100}%` }}
                      />
                      <div
                        className="bg-brand-400"
                        style={{ width: `${(lane.learning / total) * 100}%` }}
                      />
                      <div
                        className="bg-amber-400"
                        style={{ width: `${(lane.weak / total) * 100}%` }}
                      />
                    </div>
                  </div>
                );
              })}
              <p className="text-sm text-ink-500">
                Green = mastered, purple = learning, amber = weak. Real
                lanes are built only from questions your students actually
                answered.
              </p>
            </div>
          )}

          {current.id === "arena" && (
            <div className="max-w-xl">
              <p className="flex items-center gap-2 font-extrabold">
                <Swords className="h-5 w-5 text-brand-600" />
                {DEMO_ARENA_QUESTION.topic}
              </p>
              <p className="mt-2 text-lg font-bold">
                {DEMO_ARENA_QUESTION.question}
              </p>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                {DEMO_ARENA_QUESTION.options.map((opt, i) => {
                  const picked = arenaPick === i;
                  const correct = i === DEMO_ARENA_QUESTION.correctIndex;
                  return (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => setArenaPick(i)}
                      aria-pressed={picked}
                      className={`rounded-2xl border-2 p-3 text-left font-bold transition ${
                        arenaPick === null
                          ? "border-ink-100 hover:border-brand-300"
                          : correct
                            ? "border-emerald-500 bg-emerald-50 text-emerald-900"
                            : picked
                              ? "border-rose-400 bg-rose-50 text-rose-900"
                              : "border-ink-100 text-ink-400"
                      }`}
                    >
                      {opt}
                    </button>
                  );
                })}
              </div>
              {arenaPick !== null && (
                <p className="mt-3 rounded-2xl bg-ink-50 p-3 text-sm text-ink-700">
                  {arenaPick === DEMO_ARENA_QUESTION.correctIndex
                    ? "Correct! +19 coins (sample). "
                    : "Not quite. "}
                  {DEMO_ARENA_QUESTION.explanation} In a real game students
                  earn coins, protect streaks and spend in the shop between
                  questions.
                </p>
              )}
            </div>
          )}

          {current.id === "admin" && (
            <dl className="grid gap-3 sm:grid-cols-2">
              {DEMO_ADMIN_ROWS.map((row) => (
                <div key={row.label} className="rounded-2xl bg-ink-50 p-4">
                  <dt className="text-xs font-extrabold uppercase tracking-wide text-ink-400">
                    {row.label}
                  </dt>
                  <dd className="mt-1 text-2xl font-extrabold">{row.value}</dd>
                </div>
              ))}
            </dl>
          )}

          {current.id === "cta" && (
            <div className="max-w-xl">
              <p className="text-ink-600">
                Create a free teacher account and your first real class code
                is ready in about a minute — students join without email
                addresses. Schools can also start a pilot for the whole
                building.
              </p>
              <div className="mt-4 flex flex-wrap gap-3">
                <Link href="/?join=1" className="btn-primary">
                  Create my free teacher account
                </Link>
                <Link href="/schools" className="btn-secondary">
                  StudySMART for my school
                </Link>
              </div>
              <p className="mt-3 text-xs text-ink-400">
                Everything you just saw was labelled sample data. Your real
                classroom starts empty and fills with your students&apos;
                actual work.
              </p>
            </div>
          )}
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-ink-100 pt-4">
          <button
            type="button"
            className="btn-ghost"
            onClick={() => setStep((s) => clampDemoStep(s - 1))}
            disabled={step === 0}
          >
            <ArrowLeft className="h-4 w-4" /> Back
          </button>
          <span className="text-sm font-bold text-ink-400">
            Step {step + 1} of {DEMO_STEPS.length}
          </span>
          {last ? (
            <Link href="/?join=1" className="btn-primary">
              Start free <ArrowRight className="h-4 w-4" />
            </Link>
          ) : (
            <div className="flex gap-2">
              <button
                type="button"
                className="btn-ghost"
                onClick={() => setStep(DEMO_STEPS.length - 1)}
              >
                Skip tour
              </button>
              <button
                type="button"
                className="btn-primary"
                onClick={() => setStep((s) => clampDemoStep(s + 1))}
              >
                Next <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>
      </section>
    </main>
  );
}
