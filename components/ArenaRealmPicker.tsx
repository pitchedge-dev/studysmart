"use client";

/**
 * Wave 43 Job D2 — Realm Ideas picker. Shown in the creation flow
 * AFTER the player-count step and the question-count step (10–100):
 * four realm cards, each with its real mechanic explained in plain
 * words. Pure presentation — selection state lives in the caller.
 *
 * F2 formatting: card copy renders through MathText, the same
 * renderer fast game cards must use, so any maths/accents in realm
 * copy can never show raw (x^2, \frac{1}{2}).
 */
import { Factory, Flame, Gem, Rocket } from "lucide-react";
import {
  REALM_CATALOG,
  REALM_PACING,
  bandForPlayerCount,
  type RealmCatalogEntry,
  type RealmId,
} from "@/lib/arenaRealms";
import MathText from "./MathText";

const ICONS = { gem: Gem, flame: Flame, factory: Factory, rocket: Rocket };

export function RealmIcon({
  icon,
  className,
}: {
  icon: RealmCatalogEntry["icon"];
  className?: string;
}) {
  const Icon = ICONS[icon];
  return <Icon className={className} aria-hidden="true" />;
}

export default function ArenaRealmPicker({
  value,
  onSelect,
  playerCount,
  questionCount,
}: {
  value: RealmId | null;
  onSelect: (realm: RealmId) => void;
  /** When known, shows the pacing for this room size (F3). */
  playerCount?: number;
  questionCount?: number;
}) {
  const pacing =
    typeof playerCount === "number" && playerCount > 0
      ? REALM_PACING[bandForPlayerCount(playerCount)]
      : null;
  return (
    <div>
      <div
        role="radiogroup"
        aria-label="Choose your realm"
        className="grid gap-3 sm:grid-cols-2"
      >
        {REALM_CATALOG.map((realm) => {
          const selected = value === realm.id;
          return (
            <button
              key={realm.id}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onSelect(realm.id)}
              className="rounded-2xl p-4 text-left transition-transform duration-200 hover:-translate-y-0.5 focus:outline-none focus-visible:ring-4"
              style={{
                background: `linear-gradient(150deg, ${realm.theme.background}, ${realm.theme.primary}55)`,
                color: realm.theme.text,
                boxShadow: selected
                  ? `0 0 0 3px ${realm.theme.secondary}, 0 10px 24px rgba(0,0,0,0.35)`
                  : "0 4px 14px rgba(0,0,0,0.25)",
              }}
            >
              <span className="flex items-center gap-2.5">
                <span
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                  style={{ background: realm.theme.primary }}
                >
                  <RealmIcon icon={realm.icon} className="h-5 w-5 text-white" />
                </span>
                <span>
                  <span className="block text-base font-extrabold leading-tight">
                    <MathText text={realm.name} />
                  </span>
                  <span className="block text-xs font-semibold opacity-80">
                    <MathText text={realm.tagline} />
                  </span>
                </span>
              </span>
              <span className="mt-2.5 block text-sm leading-relaxed opacity-95">
                <MathText text={realm.howItPlays} />
              </span>
              {selected && (
                <span
                  className="mt-2.5 inline-block rounded-full px-2.5 py-0.5 text-xs font-extrabold"
                  style={{ background: realm.theme.secondary, color: "#111827" }}
                >
                  Selected
                </span>
              )}
            </button>
          );
        })}
      </div>
      {pacing && (
        <p className="mt-3 text-center text-xs font-semibold text-ink-500">
          {pacing.label} pacing ({pacing.players}):{" "}
          {pacing.secondsPerQuestion} seconds per question
          {typeof questionCount === "number"
            ? ` · ${questionCount} questions`
            : ""}
        </p>
      )}
    </div>
  );
}
