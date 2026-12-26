"use client";

import { useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, BookOpen, Compass, PawPrint, ShieldCheck, Swords, X } from "lucide-react";
import { PRIVACY_REASSURANCE } from "@/lib/privacy";
import type { SectionId } from "@/lib/navGroups";
import { readWelcomeState, writeWelcomeState } from "@/lib/welcomePrompt";

/**
 * New-account walkthrough (Wave 55, Dec 25 order: professional,
 * researched, no cheap animations).
 *
 * Pattern, from how Duolingo/Khan Academy and SaaS onboarding
 * research do it: value first, 3–5 steps maximum, one idea per
 * screen, progress shown, skip always available, teach by doing
 * (each step ends in the real action), and easy to reopen later
 * ("How it works" / Ctrl-K). Motion is a plain opacity change
 * only — no pop, bounce or confetti.
 */

export const WELCOME_STORAGE_KEY = "studysmart-welcome-seen";

/** Legacy helpers kept for compatibility; Wave 60 frequency rules
 *  live in lib/welcomePrompt.ts (per-account, 30-day re-offer,
 *  max 3 auto shows, completed = never again). */
export function markWelcomeSeen() {
  try { window.localStorage.setItem(WELCOME_STORAGE_KEY, "1"); } catch { /* may show again */ }
}
export function hasSeenWelcome(): boolean {
  try { return window.localStorage.getItem(WELCOME_STORAGE_KEY) === "1"; } catch { return false; }
}

type Step = {
  icon: typeof BookOpen;
  title: string;
  body: string;
  actionLabel?: string;
  section?: SectionId;
};
const STEPS: Step[] = [
  {
    icon: BookOpen,
    title: "Make your first guide",
    body: "Type a topic or paste your notes on the home page. StudySMART builds the guide, practice questions and a quiz from it — fresh every time, never premade. Choose Normal or Memorization when you create it.",
    actionLabel: "Try it now",
    section: "generate",
  },
  {
    icon: Swords,
    title: "Practise like a game",
    body: "Battle Arena turns any topic into quiz battles and boss fights. Flashcards and Review bring back exactly what you got wrong, at the right time.",
    actionLabel: "Open Battle Arena",
    section: "arena",
  },
  {
    icon: Compass,
    title: "Everything is two taps away",
    body: "The top menus group every feature — Study Hub, Homework Help, Battle Arena, Studios, Tasks. The home page also has a searchable directory: type “calculator”, “pet” or “timer” and tap.",
  },
  {
    icon: PawPrint,
    title: "Your account, your pet",
    body: "Tap your name (top right) for quick links: your pet, the calculator, talking to the founder, your classroom and your plan. Every account starts Free — a school, family or Scholar code is the only thing that changes that.",
  },
];

export default function WelcomeModal({ open, onClose, onGo, userId }: {
  open: boolean;
  onClose: () => void;
  onGo?: (section: SectionId) => void;
  userId?: string | null;
}) {
  const [step, setStep] = useState(0);
  useEffect(() => { if (open) setStep(0); }, [open ]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open ]);
  if (!open) return null;
  function record(completed: boolean) {
    try {
      const state = readWelcomeState(window.localStorage, userId ?? null);
      writeWelcomeState(window.localStorage, userId ?? null, {
        ...state,
        completed: state.completed || completed,
      });
    } catch { /* best-effort */ }
    markWelcomeSeen();
  }
  function close() { record(false); onClose(); }
  function finish() { record(true); onClose(); }
  const s = STEPS[step];
  const last = step === STEPS.length - 1;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center overflow-y-auto bg-ink-900/50 p-4 backdrop-blur-sm sm:items-center"
      role="dialog" aria-modal="true" aria-label="Welcome to StudySMART" onClick={close}>
      <div className="card my-4 w-full max-w-lg overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div className="h-1.5 w-full bg-gradient-to-r from-brand-500 via-brand-400 to-accent-400" />
        <div className="p-6 sm:p-8">
          <div className="flex items-start justify-between gap-3">
            <span className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-ink-400">
              Step {step + 1} of {STEPS.length}
            </span>
            <button type="button" onClick={close} aria-label="Skip walkthrough"
              className="-mr-2 -mt-2 rounded-lg p-2 text-ink-400 transition hover:bg-ink-100 hover:text-ink-700">
              <X className="h-5 w-5" />
            </button>
          </div>
          <div className="mt-3 flex gap-1.5" aria-hidden>
            {STEPS.map((_, i) => (
              <span key={i} className={`h-1 flex-1 rounded-full ${i <= step ? "bg-brand-500" : "bg-ink-100"}`} />
            ))}
          </div>
          <span className="mt-6 flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-50 text-brand-600 ring-1 ring-inset ring-brand-100">
            <s.icon className="h-6 w-6" aria-hidden />
          </span>
          <h3 className="mt-4 text-2xl font-extrabold tracking-tight text-ink-900">{s.title}</h3>
          <p className="mt-2 text-sm leading-relaxed text-ink-500">{s.body}</p>
          {step === 0 && (
            <p className="mt-4 flex gap-2 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3 text-xs leading-relaxed text-ink-600">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden />
              <span><strong className="text-ink-900">Your data stays yours.</strong> {PRIVACY_REASSURANCE}</span>
            </p>
          )}
          <div className="mt-7 flex flex-wrap items-center gap-2">
            {step > 0 && (
              <button type="button" onClick={() => setStep(step - 1)} className="btn-secondary">
                <ArrowLeft className="h-4 w-4" /> Back
              </button>
            )}
            {s.actionLabel && s.section && onGo && (
              <button type="button" className="btn-secondary"
                onClick={() => { const sec = s.section!; close(); onGo(sec); }}>
                {s.actionLabel}
              </button>
            )}
            <button type="button" className="btn-primary ml-auto"
              onClick={() => (last ? finish() : setStep(step + 1))}>
              {last ? "Start studying" : "Next"} {!last && <ArrowRight className="h-4 w-4" />}
            </button>
          </div>
          <p className="mt-4 text-center text-xs font-medium text-ink-400">
            <button type="button" onClick={close} className="-my-2 px-2 py-2 font-bold text-ink-500 hover:underline">Skip for now</button>
            {" "}· Reopen anytime: menu → How it works, or Ctrl/⌘ K → Show welcome.
          </p>
        </div>
      </div>
    </div>
  );
}
