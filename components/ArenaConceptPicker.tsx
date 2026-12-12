"use client";

import {
  ArrowLeft,
  Castle,
  Flag,
  Gem,
  Play,
  RefreshCw,
  Sparkles,
  Swords,
  Trophy,
  Zap,
} from "lucide-react";
import type { ArenaConcept } from "@/lib/arenaConcepts";

/**
 * The concept picker (Wave 9, item 4): the new front door of the
 * Battle Arena. The AI dreamed up 3–4 DIFFERENT interactive game
 * concepts from the study material — each with a name, a one-line
 * pitch, its mechanic, and how a round plays — and the student picks
 * the one they like most. Only then is the full game built, as that
 * concept, and played in the Realm.
 *
 * Nothing here is hardcoded content: every concept on screen came
 * from the generator for this topic. The icons are decoration only,
 * picked from the mechanic's keywords — they never stand in for the
 * concept itself.
 */
function mechanicIcon(mechanic: string) {
  const m = mechanic.toLowerCase();
  if (m.includes("race") || m.includes("sprint") || m.includes("speed"))
    return Zap;
  if (m.includes("capture") || m.includes("steal") || m.includes("grab"))
    return Gem;
  if (m.includes("tower") || m.includes("defen") || m.includes("guard"))
    return Castle;
  if (m.includes("duel") || m.includes("battle") || m.includes("fight"))
    return Swords;
  if (m.includes("collect") || m.includes("build") || m.includes("craft"))
    return Flag;
  if (m.includes("race") || m.includes("win") || m.includes("champion"))
    return Trophy;
  return Sparkles;
}

export default function ArenaConceptPicker({
  concepts,
  gameLength,
  building,
  regenerating = false,
  onPick,
  onRegenerate,
  onBack,
}: {
  /** The generated concepts to choose from (already validated). */
  concepts: ArenaConcept[];
  /** The question count the full game will be built with. */
  gameLength: number;
  /** A full game is building from the picked concept. */
  building: boolean;
  /** Wave 31 Job F — a "New ideas" refresh is in flight: the old
   *  ideas stay on screen while the fresh set loads, so the button
   *  is disabled (the caller already guards re-entry) and says so
   *  instead of looking idle. A failed refresh leaves the old
   *  ideas up with the error under them, ready to retry. */
  regenerating?: boolean;
  /** The student picked this concept — build the full realm for
   *  it. Wave 43 Job S callback contract: the concept carries its
   *  FULL blueprint (ideaId/theme/mechanic/currency/shop/win);
   *  the caller locks it via lockConceptSelection() and the
   *  launch gate asserts spec.ideaId === blueprint.ideaId. */
  onPick: (concept: ArenaConcept) => void;
  /** "New ideas": regenerate a fresh set. Receives the names of
   *  the set currently DISPLAYED — the button and the cards render
   *  from the same `concepts` prop in the same render, so these
   *  names are the set on screen by construction (Wave 29 Job D:
   *  the Dec 9 re-test's second click returned the same four
   *  names again, because the avoid list came from a state
   *  snapshot that could name the wrong set). */
  onRegenerate: (currentNames: string[]) => void;
  onBack: () => void;
}) {
  return (
    <div className="mt-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs font-bold uppercase tracking-wide text-ink-400">
            Step 2 of 3 — Pick your game mode
          </p>
          <h3 className="mt-1 text-base font-extrabold tracking-tight">
            Pick your game
          </h3>
          <p className="text-sm text-ink-400">
            Four fun game ideas dreamed up from your material — each one
            plays differently. Pick the one you like most and the AI will
            build the full {gameLength}-question realm for it.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => onRegenerate(concepts.map((c) => c.name))}
            disabled={building || regenerating}
            className="btn-secondary"
          >
            <RefreshCw className="h-4 w-4" />{" "}
            {regenerating ? "Getting fresh ideas…" : "New ideas"}
          </button>
          <button type="button" onClick={onBack} className="btn-secondary">
            <ArrowLeft className="h-4 w-4" /> Change topic
          </button>
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        {concepts.map((c, i) => {
          const Icon = mechanicIcon(c.mechanic);
          return (
            <article key={`${c.name}-${i}`} data-idea-id={c.blueprint?.ideaId ?? c.ideaId ?? ""} className="card flex flex-col p-4">
              <div className="flex items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-brand-500 to-brand-600 text-white shadow-glow">
                  <Icon className="h-5 w-5" />
                </span>
                <div className="min-w-0">
                  <h4 className="text-base font-extrabold leading-snug tracking-tight">
                    {c.name}
                  </h4>
                  <span className="chip mt-1.5 inline-block capitalize">
                    {c.mechanic}
                  </span>
                </div>
              </div>
              <p className="mt-3 text-sm font-semibold leading-relaxed text-ink-900">
                {c.pitch}
              </p>
              <p className="mt-1.5 text-sm leading-relaxed text-ink-400">
                {c.howItPlays}
              </p>
              {c.pointsAndPowerUps && (
                <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-900 ring-1 ring-inset ring-amber-100">
                  <span className="font-bold">Points, power-ups &amp; strategy: </span>
                  {c.pointsAndPowerUps}
                </p>
              )}
              {c.blueprint && (
                <p className="mt-2 rounded-xl bg-violet-50 px-3 py-2 text-xs leading-relaxed text-violet-900 ring-1 ring-inset ring-violet-100">
                  <span className="font-bold">Win: </span>
                  {c.blueprint.winCondition}{" "}
                  <span className="font-bold">Currency: </span>
                  {c.blueprint.currencyName}.{" "}
                  <span className="font-bold">Shop: </span>
                  {c.blueprint.upgradeShopItems.map((u) => u.name).join(" · ")}
                </p>
              )}
              {c.realmLook && (
                <p className="mt-2 rounded-xl bg-ink-50 px-3 py-2 text-xs leading-relaxed text-ink-600">
                  <span className="font-bold">The world: </span>
                  {c.realmLook}
                </p>
              )}
              <button
                type="button"
                onClick={() => onPick(c)}
                disabled={building}
                className="btn-primary mt-4 w-full justify-center"
              >
                <Play className="h-4 w-4" />{" "}
                {building ? "Building your realm…" : "Play this one"}
              </button>
            </article>
          );
        })}
      </div>
      <p className="text-xs leading-relaxed text-ink-400">
        Don&apos;t like any of these? Tap &ldquo;New ideas&rdquo; for a
        fresh set — or go back and build a classic game instead.
      </p>
    </div>
  );
}
