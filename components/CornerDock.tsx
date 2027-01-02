"use client";
import type { ReactNode } from "react";
import { Bot, Calculator, ChevronUp, Clock, PawPrint } from "lucide-react";

/**
 * CornerDock — THE one tidy corner dock (Waves 88/89, Aarav Dec 27).
 * Calculator, AI Tutor and 3D Pet stacked neatly in the bottom-right
 * corner, Back-to-top on top when scrolled. No other floating pills
 * compete with it: calculator opens via the shared "calculator-open"
 * event, AI Tutor / Pet via callbacks so any surface (incl. the
 * Wave 89 side dock) reuses this exact component + events.
 */
export default function CornerDock({
  onAiTutor,
  onPet,
  petAvatar,
  petLabel,
  showBackToTop,
}: {
  onAiTutor: () => void;
  onPet: () => void;
  petAvatar?: ReactNode;
  petLabel?: string;
  showBackToTop?: boolean;
}) {
  const btn =
    "group relative flex h-12 w-12 items-center justify-center rounded-2xl shadow-soft ring-1 ring-ink-900/10 backdrop-blur transition hover:-translate-y-px hover:shadow-lift focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 active:scale-95 md:h-14 md:w-14";
  const tip =
    "pointer-events-none absolute right-full mr-2 hidden whitespace-nowrap rounded-full bg-ink-900 px-2.5 py-1 text-[11px] font-bold text-white opacity-0 transition group-hover:opacity-100 md:block";
  return (
    <div
      aria-label="Quick tools: Focus Timer clock, Calculator, AI Tutor and My Pet"
      className="corner-dock fixed bottom-[5.75rem] right-2.5 z-40 flex flex-col items-end gap-2 md:bottom-5 md:right-5"
    >
      {showBackToTop && (
        <button
          type="button"
          aria-label="Back to top"
          onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
          className={`${btn} bg-white/95 text-ink-700 hover:text-brand-700 dark:bg-ink-800 dark:text-white`}
        >
          <ChevronUp className="h-5 w-5" aria-hidden />
          <span className={tip}>Back to top</span>
        </button>
      )}
      {/* Wave 118: round clock button (Aarav Dec 29) — opens the
          big centered Focus Timer circle. */}
      <button
        type="button"
        aria-label="Open Focus Timer clock"
        title="Focus Timer"
        onClick={() => window.dispatchEvent(new Event("focus-clock-open"))}
        className={`${btn} !rounded-full bg-amber-500 text-white hover:bg-amber-600`}
      >
        <Clock className="h-5 w-5 md:h-6 md:w-6" aria-hidden />
        <span className={tip}>Focus Timer</span>
      </button>
      <button
        type="button"
        aria-label="Open calculator"
        title="Calculator"
        onClick={() => window.dispatchEvent(new Event("calculator-open"))}
        className={`${btn} bg-ink-900 text-white hover:bg-ink-700`}
      >
        <Calculator className="h-5 w-5 md:h-6 md:w-6" aria-hidden />
        <span className={tip}>Calculator</span>
      </button>
      <button
        type="button"
        aria-label="Open AI Tutor"
        title="AI Tutor"
        onClick={onAiTutor}
        className={`${btn} bg-brand-600 text-white hover:bg-brand-700`}
      >
        <Bot className="h-5 w-5 md:h-6 md:w-6" aria-hidden />
        <span className={tip}>AI Tutor</span>
      </button>
      <button
        type="button"
        aria-label={petLabel ? `Open ${petLabel}` : "Open My Pet"}
        title={petLabel ?? "My Pet"}
        onClick={onPet}
        className={`${btn} overflow-hidden bg-white/95 text-brand-700 ring-2 ring-brand-200 dark:bg-ink-800`}
      >
        {petAvatar ?? <PawPrint className="h-5 w-5 md:h-6 md:w-6" aria-hidden />}
        <span className={tip}>{petLabel ?? "My Pet"}</span>
      </button>
    </div>
  );
}
