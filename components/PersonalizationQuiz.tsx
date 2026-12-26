"use client";

import { useEffect, useState } from "react";
import {
  ArrowLeft, ArrowRight, BookOpen, Check, GraduationCap, Sparkles, Target, X,
} from "lucide-react";
import { SUBJECT_TAGS, type SubjectTag } from "@/lib/subjectClassifier";
import type { AgeTierId } from "@/lib/ageTier";
import {
  GRADE_BANDS, PERSONALIZATION_GOALS, subjectShortLabel,
  type Personalization, type PersonalizationGoal,
} from "@/lib/personalization";

/**
 * Wave 66 — onboarding personalization quiz (idea #9). Three
 * questions, one per screen, progress shown, skip always
 * available, plain opacity motion only (same bar as the Wave 55
 * walkthrough — no pop/bounce). Runs after the welcome
 * walkthrough for new accounts, is offered once to current
 * accounts who never did it, and reopens from account quick
 * links ("Personalize") to change answers.
 */

const SUBJECT_GRADIENT: Record<SubjectTag, string> = {
  Math: "from-indigo-500 to-violet-500",
  Science: "from-emerald-500 to-teal-500",
  "History & Social Studies": "from-amber-500 to-orange-500",
  "English & Literature": "from-rose-500 to-pink-500",
  "Foreign Languages": "from-sky-500 to-blue-500",
  "Computer Science": "from-slate-600 to-slate-800",
  "Music & Arts": "from-fuchsia-500 to-purple-500",
  "Test Prep / SSAT": "from-red-500 to-rose-600",
};

export default function PersonalizationQuiz({ open, initial, onDone, onDismiss }: {
  open: boolean;
  initial: Personalization | null;
  onDone: (p: Personalization) => void;
  onDismiss: () => void;
}) {
  const [step, setStep] = useState(0);
  const [gradeBand, setGradeBand] = useState<AgeTierId | "">(initial?.gradeBand ?? "");
  const [subjects, setSubjects] = useState<SubjectTag[]>(initial?.subjects ?? []);
  const [goal, setGoal] = useState<PersonalizationGoal | "">(initial?.goal ?? "");

  useEffect(() => {
    if (open) {
      setStep(0);
      setGradeBand(initial?.gradeBand ?? "");
      setSubjects(initial?.subjects ?? []);
      setGoal(initial?.goal ?? "");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open ]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onDismiss(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onDismiss ]);

  if (!open) return null;

  const canNext =
    step === 0 ? gradeBand !== "" :
    step === 1 ? subjects.length > 0 :
    goal !== "";
  const last = step === 2;

  function toggleSubject(s: SubjectTag) {
    setSubjects((prev) =>
      prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s]);
  }
  function finish() {
    if (!gradeBand || subjects.length === 0 || !goal) return;
    onDone({
      gradeBand, subjects, goal,
      updatedAt: new Date().toISOString(),
    });
  }

  const headings = [
    { icon: GraduationCap, title: "What grade are you in?",
      body: "Guides and explanations will be written at your level." },
    { icon: BookOpen, title: "Which subjects do you study?",
      body: "Pick as many as you like — your home page and Browse will start with these." },
    { icon: Target, title: "What's your goal?",
      body: "We'll put the right tools first for what you're working toward." },
  ];
  const h = headings[step];

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center overflow-y-auto bg-ink-900/50 p-4 backdrop-blur-sm sm:items-center"
      role="dialog" aria-modal="true" aria-label="Personalize StudySMART" onClick={onDismiss}>
      <div className="card my-4 w-full max-w-lg overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div className="h-1.5 w-full bg-gradient-to-r from-brand-500 via-fuchsia-500 to-accent-400" />
        <div className="p-6 sm:p-8">
          <div className="flex items-start justify-between gap-3">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-[0.18em] text-brand-600">
              <Sparkles className="h-3.5 w-3.5" /> Make it yours · {step + 1} of 3
            </span>
            <button type="button" onClick={onDismiss} aria-label="Skip personalization"
              className="-mr-2 -mt-2 rounded-lg p-2 text-ink-400 transition hover:bg-ink-100 hover:text-ink-700">
              <X className="h-5 w-5" />
            </button>
          </div>
          <div className="mt-3 flex gap-1.5" aria-hidden>
            {[0, 1, 2].map((i) => (
              <span key={i} className={`h-1 flex-1 rounded-full ${i <= step ? "bg-brand-500" : "bg-ink-100"}`} />
            ))}
          </div>

          <span className="mt-6 flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-50 text-brand-600 ring-1 ring-inset ring-brand-100">
            <h.icon className="h-6 w-6" aria-hidden />
          </span>
          <h3 className="mt-4 text-2xl font-extrabold tracking-tight text-ink-900">{h.title}</h3>
          <p className="mt-2 text-sm leading-relaxed text-ink-500">{h.body}</p>

          {step === 0 && (
            <div className="mt-5 grid gap-2" role="radiogroup" aria-label="Grade band">
              {GRADE_BANDS.map((g) => (
                <button key={g.id} type="button" role="radio" aria-checked={gradeBand === g.id}
                  onClick={() => setGradeBand(g.id)}
                  className={`flex items-center justify-between rounded-2xl border-2 px-4 py-3 text-left transition ${
                    gradeBand === g.id
                      ? "border-brand-500 bg-brand-50"
                      : "border-ink-100 hover:border-brand-300"}`}>
                  <span>
                    <span className="block text-sm font-extrabold text-ink-900">{g.label}</span>
                    <span className="block text-xs text-ink-500">{g.blurb}</span>
                  </span>
                  {gradeBand === g.id && <Check className="h-5 w-5 text-brand-600" aria-hidden />}
                </button>
              ))}
            </div>
          )}

          {step === 1 && (
            <div className="mt-5 grid grid-cols-2 gap-2" aria-label="Your subjects">
              {SUBJECT_TAGS.map((s) => {
                const picked = subjects.includes(s);
                return (
                  <button key={s} type="button" aria-pressed={picked}
                    onClick={() => toggleSubject(s)}
                    className={`relative rounded-2xl bg-gradient-to-br ${SUBJECT_GRADIENT[s]} p-3.5 text-left text-white shadow-sm transition hover:scale-[1.02] ${
                      picked ? "ring-4 ring-brand-500 ring-offset-2" : "opacity-85"}`}>
                    <span className="block text-sm font-extrabold leading-tight">
                      {subjectShortLabel(s)}
                    </span>
                    <span className="block text-[11px] text-white/85">{s}</span>
                    {picked && (
                      <span className="absolute right-2 top-2 flex h-5 w-5 items-center justify-center rounded-full bg-white text-brand-700">
                        <Check className="h-3.5 w-3.5" aria-hidden />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {step === 2 && (
            <div className="mt-5 grid gap-2" role="radiogroup" aria-label="Your goal">
              {PERSONALIZATION_GOALS.map((g) => (
                <button key={g.id} type="button" role="radio" aria-checked={goal === g.id}
                  onClick={() => setGoal(g.id)}
                  className={`flex items-center justify-between rounded-2xl border-2 px-4 py-3 text-left transition ${
                    goal === g.id
                      ? "border-brand-500 bg-brand-50"
                      : "border-ink-100 hover:border-brand-300"}`}>
                  <span>
                    <span className="block text-sm font-extrabold text-ink-900">{g.label}</span>
                    <span className="block text-xs text-ink-500">{g.blurb}</span>
                  </span>
                  {goal === g.id && <Check className="h-5 w-5 shrink-0 text-brand-600" aria-hidden />}
                </button>
              ))}
            </div>
          )}

          <div className="mt-7 flex flex-wrap items-center gap-2">
            {step > 0 && (
              <button type="button" onClick={() => setStep(step - 1)} className="btn-secondary">
                <ArrowLeft className="h-4 w-4" /> Back
              </button>
            )}
            <button type="button" disabled={!canNext}
              className="btn-primary ml-auto disabled:cursor-not-allowed disabled:opacity-40"
              onClick={() => (last ? finish() : setStep(step + 1))}>
              {last ? "Personalize my StudySMART" : "Next"}
              {!last && <ArrowRight className="h-4 w-4" />}
            </button>
          </div>
          <p className="mt-4 text-center text-xs font-medium text-ink-400">
            <button type="button" onClick={onDismiss} className="font-bold text-ink-500 hover:underline">
              Skip for now
            </button>
            {" "}· Change anytime: account → Personalize.
          </p>
        </div>
      </div>
    </div>
  );
}
