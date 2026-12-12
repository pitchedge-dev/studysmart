"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, HelpCircle, TrendingUp } from "lucide-react";
import {
  CONFIDENCE_PULSE_EVENT,
  loadConfidencePulses,
  loadConfidencePulsesMerged,
  saveConfidencePulse,
  type ConfidenceLevel,
} from "@/lib/studySignals";

/**
 * End-of-section Confidence Pulse (Wave 43 Job E): Still confused /
 * Getting it / Mastered, one tap at the end of each module.
 *
 * The tap persists per (account, guide, section) — localStorage
 * first, best-effort Supabase sync when signed in
 * (lib/studySignals.ts) — and fires CONFIDENCE_PULSE_EVENT so the
 * Test Readiness gauge (components/GuideExtras.tsx) and the
 * countdown plan (components/StudyPlan.tsx) on the same page update
 * live, no reload. Still-confused sections lead tomorrow's plan.
 */

const OPTIONS: Array<{
  level: ConfidenceLevel;
  label: string;
  icon: typeof HelpCircle;
  activeClass: string;
}> = [
  {
    level: "confused",
    label: "Still confused",
    icon: HelpCircle,
    activeClass: "border-amber-400 bg-amber-50 text-amber-800",
  },
  {
    level: "getting",
    label: "Getting it",
    icon: TrendingUp,
    activeClass: "border-sky-400 bg-sky-50 text-sky-800",
  },
  {
    level: "mastered",
    label: "Mastered",
    icon: CheckCircle2,
    activeClass: "border-emerald-400 bg-emerald-50 text-emerald-800",
  },
];

export default function ConfidencePulse({
  guideKey,
  userId = null,
  sectionKey,
  sectionTitle,
}: {
  guideKey: string | null;
  userId?: string | null;
  sectionKey: string;
  sectionTitle: string;
}) {
  const [level, setLevel] = useState<ConfidenceLevel | null>(null);

  // Restore this section's last tap (local first, then the server
  // merge for a second device), and stay in sync if another mount
  // of the same section changes it.
  useEffect(() => {
    if (!guideKey) return;
    const read = () => {
      const pulse = loadConfidencePulses(userId, guideKey).find(
        (p) => p.sectionKey === sectionKey
      );
      setLevel(pulse?.level ?? null);
    };
    read();
    let cancelled = false;
    void loadConfidencePulsesMerged(userId, guideKey).then(() => {
      if (!cancelled) read();
    });
    const onPulse = (e: Event) => {
      const detail = (e as CustomEvent).detail as
        | { guideKey?: string; sectionKey?: string }
        | undefined;
      if (detail?.guideKey === guideKey && detail?.sectionKey === sectionKey) {
        read();
      }
    };
    window.addEventListener(CONFIDENCE_PULSE_EVENT, onPulse);
    return () => {
      cancelled = true;
      window.removeEventListener(CONFIDENCE_PULSE_EVENT, onPulse);
    };
  }, [guideKey, userId, sectionKey]);

  if (!guideKey) return null;

  function tap(next: ConfidenceLevel) {
    if (!guideKey) return;
    setLevel(next);
    saveConfidencePulse(userId, guideKey, {
      sectionKey,
      sectionTitle,
      level: next,
      recordedAt: new Date().toISOString(),
    });
  }

  return (
    <div className="mt-4 rounded-2xl border border-ink-100 bg-ink-50/60 p-3 sm:p-4">
      <p className="text-sm font-bold text-ink-900">
        How well do you know this section?
      </p>
      <p className="mt-0.5 text-xs leading-relaxed text-ink-400">
        One honest tap — it moves your readiness gauge right away, and
        anything still confusing leads tomorrow&apos;s study plan.
      </p>
      <div
        className="mt-2 flex flex-wrap gap-2"
        role="group"
        aria-label={`Confidence for ${sectionTitle}`}
      >
        {OPTIONS.map(({ level: optionLevel, label, icon: Icon, activeClass }) => (
          <button
            key={optionLevel}
            type="button"
            onClick={() => tap(optionLevel)}
            aria-pressed={level === optionLevel}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-semibold transition ${
              level === optionLevel
                ? activeClass
                : "border-ink-200 bg-white text-ink-600 hover:border-ink-300"
            }`}
          >
            <Icon className="h-4 w-4" /> {label}
          </button>
        ))}
      </div>
      {level === "confused" && (
        <p className="mt-2 text-xs font-medium text-amber-700">
          Noted — this section goes first in tomorrow&apos;s countdown plan.
        </p>
      )}
    </div>
  );
}
