"use client";

import { Bot, Calculator, Egg } from "lucide-react";
import PetPortrait from "@/components/PetPortrait";

/**
 * Side dock (Wave 89, Dec 27 2026) — Calculator, AI Tutor and the
 * 3D Pet, pinned to the screen edge on EVERY screen so they are
 * always one tap away (Aarav, repeatedly: the 3D pet and the
 * calculator/AI assistant must be on the side, findable instantly).
 * Desktop: vertical rail on the right edge with labels.
 * Phone: compact edge tabs above the bottom nav.
 * The pet button shows the real 3D pet portrait and opens its
 * habitat directly; before hatch it shows the egg.
 */
export default function SideDock({
  petSpeciesId,
  petName,
  onTutor,
  onPet,
}: {
  petSpeciesId: string | null;
  petName: string | null;
  onTutor: () => void;
  onPet: () => void;
}) {
  const item =
    "group flex items-center gap-2 rounded-2xl bg-white/95 px-2.5 py-2 text-xs font-extrabold text-ink-900 shadow-lift ring-1 ring-ink-100 backdrop-blur transition hover:ring-brand-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 dark:bg-ink-800/95 dark:text-white dark:ring-ink-700 sm:px-3";
  const label = "hidden lg:inline";
  return (
    <nav
      aria-label="Quick tools: AI Tutor, Calculator, My Pet"
      className="fixed right-2 top-1/2 z-40 flex -translate-y-1/2 flex-col gap-2 sm:right-3"
    >
      <button
        type="button"
        onClick={onTutor}
        aria-label="AI Tutor"
        title="AI Tutor"
        className={item}
      >
        <Bot className="h-5 w-5 shrink-0 text-brand-600" aria-hidden />
        <span className={label}>AI Tutor</span>
      </button>
      <button
        type="button"
        onClick={() => window.dispatchEvent(new Event("calculator-open"))}
        aria-label="Calculator"
        title="Calculator"
        className={item}
      >
        <Calculator className="h-5 w-5 shrink-0 text-brand-600" aria-hidden />
        <span className={label}>Calculator</span>
      </button>
      <button
        type="button"
        onClick={onPet}
        aria-label={petSpeciesId ? "Open your pet's 3D habitat" : "Open your pet"}
        title={petSpeciesId ? "My Pet — 3D habitat" : "My Pet"}
        className={item}
      >
        {petSpeciesId ? (
          <PetPortrait speciesId={petSpeciesId} size={28} label={petName ?? "My pet"} />
        ) : (
          <Egg className="h-5 w-5 shrink-0 text-brand-600" aria-hidden />
        )}
        <span className={label}>{petName ?? "My Pet"}</span>
      </button>
    </nav>
  );
}
