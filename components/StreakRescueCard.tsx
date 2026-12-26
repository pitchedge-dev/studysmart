"use client";
/**
 * Wave 62 — streak rescue / comeback card. Real activity data
 * only (lib/activity days, streak, last guide); eligibility and
 * caps in lib/streakNudge.ts. Rescue max 1/day, comeback once
 * per absence, never during a test (caller passes inTest),
 * applies to current accounts exactly like new ones.
 */
import { useEffect, useMemo, useState } from "react";
import { Flame, Sparkles, X } from "lucide-react";
import { useActivity } from "@/lib/activity";
import {
  decideNudge,
  EMPTY_NUDGE_STATE,
  markNudgeShown,
  nudgeCopy,
  type NudgeState,
} from "@/lib/streakNudge";

function storageKey(userId: string | null): string {
  return `studysmart-nudge:v1:${userId ?? "guest"}`;
}

function loadState(userId: string | null): NudgeState {
  try {
    const raw = window.localStorage.getItem(storageKey(userId));
    if (!raw) return EMPTY_NUDGE_STATE;
    const parsed = JSON.parse(raw) as Partial<NudgeState>;
    return {
      lastRescueDate: parsed.lastRescueDate ?? null,
      comebackShownForLastStudy: parsed.comebackShownForLastStudy ?? null,
    };
  } catch {
    return EMPTY_NUDGE_STATE;
  }
}


export function StreakRescueCardView({
  decision, lastGuideTitle, onResume, onDismiss,
}: {
  decision: NonNullable<ReturnType<typeof decideNudge>>;
  lastGuideTitle: string | null;
  onResume: () => void;
  onDismiss: () => void;
}) {
  const copy = nudgeCopy(decision, lastGuideTitle);
  const rescue = decision.kind === "rescue";
  return (
    <section
      aria-label={rescue ? "Streak rescue" : "Welcome back"}
      className={`relative overflow-hidden rounded-3xl border p-5 shadow-sm sm:p-6 ${
        rescue
          ? "border-amber-200 bg-gradient-to-br from-amber-50 via-white to-rose-50"
          : "border-violet-200 bg-gradient-to-br from-violet-50 via-white to-sky-50"
      }`}
    >
      <button
        type="button"
        aria-label="Dismiss"
        onClick={onDismiss}
        className="absolute right-3 top-3 rounded-full p-1.5 text-ink-400 transition hover:bg-white hover:text-ink-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
      >
        <X className="h-4 w-4" aria-hidden />
      </button>
      <div className="flex items-start gap-4">
        <span
          className={`rounded-2xl p-3 text-white shadow ${
            rescue
              ? "bg-gradient-to-br from-amber-500 to-rose-500"
              : "bg-gradient-to-br from-violet-600 to-sky-500"
          }`}
        >
          {rescue ? (
            <Flame className="h-6 w-6" aria-hidden />
          ) : (
            <Sparkles className="h-6 w-6" aria-hidden />
          )}
        </span>
        <div className="min-w-0">
          <h3 className="text-lg font-extrabold tracking-tight text-ink-900">
            {copy.title}
          </h3>
          <p className="mt-1 max-w-xl text-sm leading-relaxed text-ink-600">
            {copy.body}
          </p>
          <button
            type="button"
            onClick={onResume}
            className={`mt-3 rounded-xl px-4 py-2.5 text-sm font-extrabold text-white shadow transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 ${
              rescue
                ? "bg-gradient-to-r from-amber-500 to-rose-500"
                : "bg-gradient-to-r from-violet-600 to-sky-500"
            }`}
          >
            {copy.action}
          </button>
        </div>
      </div>
    </section>
  );
}

export default function StreakRescueCard({
  userId,
  inTest,
  onResume,
}: {
  userId: string | null;
  inTest: boolean;
  onResume: () => void;
}) {
  const activity = useActivity(userId);
  const [dismissed, setDismissed] = useState(false);
  const [state, setState] = useState<NudgeState>(EMPTY_NUDGE_STATE);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    setState(loadState(userId));
    setHydrated(true);
  }, [userId]);

  const decision = useMemo(() => {
    if (!hydrated || !activity.ready) return null;
    return decideNudge({
      days: activity.state.days,
      streak: activity.streak,
      state,
      inTest,
    });
  }, [hydrated, activity.ready, activity.state.days, activity.streak, state, inTest]);

  // Showing it counts against the cap — record once, on mount of
  // a real decision, so a reload cannot re-show it past the cap.
  useEffect(() => {
    if (!decision) return;
    const next = markNudgeShown(state, decision);
    if (JSON.stringify(next) !== JSON.stringify(state)) {
      setState(next);
      try {
        window.localStorage.setItem(storageKey(userId), JSON.stringify(next));
      } catch {
        /* storage unavailable — cap holds for this session via state */
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [decision?.kind, decision?.lastStudyDate]);

  if (!decision || dismissed) return null;
  return (
    <StreakRescueCardView
      decision={decision}
      lastGuideTitle={activity.state.lastGuide?.title ?? null}
      onResume={onResume}
      onDismiss={() => setDismissed(true)}
    />
  );
}
