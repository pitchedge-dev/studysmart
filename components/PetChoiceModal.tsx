"use client";

import { useEffect, useState } from "react";
import { Egg, Sparkles } from "lucide-react";
import PetPortrait from "@/components/PetPortrait";
import { PET_SPECIES } from "@/lib/petSpecies";
import { claimAutoPopup, notePopupClosed, registerPopupIntent } from "@/lib/popupCoordinator";

/**
 * Hatch-moment pet chooser (Dec 23 2026; Wave 89 art): the 1-day
 * streak hatches the egg, the user CHOOSES which pet it becomes,
 * and that pet is their logo everywhere (header, profile, Arena,
 * Friends, chats) from then on. Each option is a snapshot of the
 * actual 3D habitat model — what you pick is exactly the pet that
 * will live in the habitat. The choice is permanent — the copy
 * says so plainly before confirming, and accessories are how the
 * look evolves.
 */
export default function PetChoiceModal({
  eggName,
  onChoose,
  onLater,
}: {
  eggName?: string | null;
  onChoose: (speciesId: string, petName: string) => void;
  onLater: () => void;
}) {
  // Wave 96: hatch moment goes through popup pacing (grace +
  // spacing) instead of ambushing right after another popup.
  const [granted, setGranted] = useState(false);
  useEffect(() => {
    let cancelled = false;
    let timer = 0;
    const attempt = () => {
      if (cancelled) return;
      registerPopupIntent("pet-choice");
      const claim = claimAutoPopup("pet-choice", {
        suppressed: document.querySelector('[role="dialog"][aria-modal="true"]') !== null &&
          !document.querySelector('[aria-label="Your egg hatched — choose your pet"]'),
      });
      if (claim.granted) { setGranted(true); return; }
      timer = window.setTimeout(attempt, Math.min(Math.max(claim.retryAfterMs, 10_000), 60_000));
    };
    attempt();
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, []);
  const [selected, setSelected] = useState<string | null>(null);
  const [name, setName] = useState("");
  const chosen = PET_SPECIES.find((s) => s.id === selected) ?? null;
  if (!granted) return null;

  return (
    <div
      className="fixed inset-0 z-[90] flex items-end justify-center bg-ink-900/60 p-0 backdrop-blur-sm sm:items-center sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Your egg hatched — choose your pet"
    >
      <div className="max-h-[92dvh] w-full max-w-2xl overflow-y-auto rounded-t-3xl bg-white p-5 shadow-2xl dark:bg-ink-900 sm:rounded-3xl sm:p-7">
        <p className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-widest text-brand-600">
          <Egg className="h-4 w-4" /> 1-day streak — it hatched!
        </p>
        <h2 className="mt-1 text-2xl font-extrabold tracking-tight text-ink-900 dark:text-white">
          {eggName ? `${eggName} hatched. ` : ""}Choose your pet
        </h2>
        <p className="mt-1 text-sm font-medium text-ink-500">
          This pet becomes <strong>your logo everywhere</strong> — header,
          profile, Battle Arena, Friends — and lives in your 3D habitat.
          What you see is the real pet. Choose carefully: it stays yours
          for good. Accessories and evolution change the look, not the pet.
        </p>

        <div className="mt-4 grid grid-cols-3 gap-2 sm:grid-cols-4">
          {PET_SPECIES.map((s) => {
            const active = selected === s.id;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => setSelected(s.id)}
                aria-pressed={active}
                className={`flex flex-col items-center gap-1 rounded-2xl border-2 p-3 text-center transition ${
                  active
                    ? "border-brand-500 bg-brand-50 shadow-sm dark:bg-brand-500/10"
                    : "border-ink-100 hover:border-brand-200 dark:border-ink-700"
                }`}
              >
                <PetPortrait speciesId={s.id} size={76} label={s.label} />
                <span className="text-xs font-extrabold text-ink-900 dark:text-white">
                  {s.label}
                </span>
              </button>
            );
          })}
        </div>

        {chosen && (
          <p className="mt-3 rounded-xl bg-brand-50 px-3 py-2 text-sm font-semibold text-brand-700 dark:bg-brand-500/10">
            {chosen.label} — {chosen.trait}
          </p>
        )}

        <label className="mt-4 block text-xs font-bold text-ink-900 dark:text-white">
          Name your pet (optional)
          <input
            type="text"
            value={name}
            maxLength={30}
            onChange={(e) => setName(e.target.value)}
            placeholder={chosen ? `e.g. ${chosen.label} buddy` : "Your pet"}
            aria-label="Name your pet"
            className="mt-1 w-full rounded-full border border-ink-200 px-4 py-2 text-sm font-medium text-ink-900 dark:border-ink-700 dark:bg-ink-800 dark:text-white"
          />
        </label>

        <div className="mt-5 flex flex-col gap-2 sm:flex-row">
          <button
            type="button"
            disabled={!chosen}
            onClick={() => { if (chosen) { notePopupClosed("pet-choice"); onChoose(chosen.id, name); } }}
            className="btn-primary flex-1 disabled:opacity-40"
          >
            <Sparkles className="h-4 w-4" />
            {chosen ? `Make the ${chosen.label} my pet & logo` : "Pick a pet first"}
          </button>
          <button type="button" onClick={() => { notePopupClosed("pet-choice"); onLater(); }} className="btn-secondary">
            Choose later
          </button>
        </div>
      </div>
    </div>
  );
}
