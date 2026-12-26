"use client";

/**
 * Wave 56 — Your Path, redesigned.
 *
 * Aarav (Dec 25): "the your path thingy visuals look like made on
 * google slides. Make it look professional." Same real data and
 * function as Wave 54 — subject lanes of concept nodes (mastered /
 * learning / weak, weakest flagged NEXT) from the student's own
 * answer records, tap a node for guide / review / test — in a
 * refined visual system: quiet surface, fine rules, subject icon
 * tiles, thin progress tracks, and a detail rail. No rainbow
 * header, no emoji, no pulsing blobs.
 */
import { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  BookOpen,
  Calculator,
  Check,
  ClipboardCheck,
  FlaskConical,
  Globe2,
  Landmark,
  Languages,
  Loader2,
  Music4,
  RotateCcw,
  Sprout,
  Target,
  TrendingUp,
} from "lucide-react";
import { loadAllErrors } from "@/lib/review";
import type { GuideErrorRecord } from "@/lib/errorTracking";
import {
  buildYourPath,
  isOpenableGuideKey,
  type PathLane,
  type PathNode,
} from "@/lib/yourPath";
import type { SubjectTag } from "@/lib/subjectClassifier";
import {
  PERSONALIZATION_CHANGED_EVENT, orderByPersonalSubjects,
  subjectShortLabel, yourPathEmptyCopy, type Personalization,
} from "@/lib/personalization";
import { loadPersonalizationLocal } from "@/lib/personalizationStore";

const LANE_STYLE: Record<
  SubjectTag,
  { icon: typeof Calculator; tile: string; bar: string }
> = {
  Math: {
    icon: Calculator,
    tile: "bg-violet-50 text-violet-600 ring-violet-100 dark:bg-violet-950/50 dark:text-violet-300 dark:ring-violet-900",
    bar: "bg-violet-500",
  },
  Science: {
    icon: FlaskConical,
    tile: "bg-emerald-50 text-emerald-600 ring-emerald-100 dark:bg-emerald-950/50 dark:text-emerald-300 dark:ring-emerald-900",
    bar: "bg-emerald-500",
  },
  "History & Social Studies": {
    icon: Landmark,
    tile: "bg-amber-50 text-amber-600 ring-amber-100 dark:bg-amber-950/50 dark:text-amber-300 dark:ring-amber-900",
    bar: "bg-amber-500",
  },
  "English & Literature": {
    icon: BookOpen,
    tile: "bg-sky-50 text-sky-600 ring-sky-100 dark:bg-sky-950/50 dark:text-sky-300 dark:ring-sky-900",
    bar: "bg-sky-500",
  },
  "Foreign Languages": {
    icon: Languages,
    tile: "bg-rose-50 text-rose-600 ring-rose-100 dark:bg-rose-950/50 dark:text-rose-300 dark:ring-rose-900",
    bar: "bg-rose-500",
  },
  "Computer Science": {
    icon: Globe2,
    tile: "bg-indigo-50 text-indigo-600 ring-indigo-100 dark:bg-indigo-950/50 dark:text-indigo-300 dark:ring-indigo-900",
    bar: "bg-indigo-500",
  },
  "Music & Arts": {
    icon: Music4,
    tile: "bg-fuchsia-50 text-fuchsia-600 ring-fuchsia-100 dark:bg-fuchsia-950/50 dark:text-fuchsia-300 dark:ring-fuchsia-900",
    bar: "bg-fuchsia-500",
  },
  "Test Prep / SSAT": {
    icon: Target,
    tile: "bg-red-50 text-red-600 ring-red-100 dark:bg-red-950/50 dark:text-red-300 dark:ring-red-900",
    bar: "bg-red-500",
  },
};

function statusLabel(node: PathNode): string {
  if (node.isNext) return "Next up";
  if (node.status === "mastered") return "Mastered";
  if (node.status === "weak") return "Weak spot";
  return "Learning";
}

function NodeButton({
  node,
  selected,
  onTap,
}: {
  node: PathNode;
  selected: boolean;
  onTap: () => void;
}) {
  const look =
    node.status === "mastered"
      ? "border-emerald-500 bg-emerald-500 text-white"
      : node.isNext
        ? "border-amber-400 bg-amber-400 text-amber-950 shadow-[0_0_0_5px_rgba(251,191,36,0.22)]"
        : node.status === "weak"
          ? "border-rose-200 bg-rose-50 text-rose-600 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-300"
          : "border-sky-200 bg-sky-50 text-sky-600 dark:border-sky-800 dark:bg-sky-950/50 dark:text-sky-300";
  return (
    <div className="flex w-[4.75rem] shrink-0 flex-col items-center">
      <button
        type="button"
        onClick={onTap}
        aria-label={`${node.conceptTitle} — ${node.isNext ? "next up, " : ""}${node.status}`}
        aria-pressed={selected}
        title={node.conceptTitle}
        className={`relative z-10 flex h-11 w-11 items-center justify-center rounded-full border-2 transition duration-200 hover:-translate-y-0.5 focus:outline-none focus-visible:ring-4 focus-visible:ring-brand-500/30 ${look} ${
          selected
            ? "ring-4 ring-ink-900/15 dark:ring-white/25"
            : ""
        }`}
      >
        {node.status === "mastered" ? (
          <Check className="h-5 w-5" strokeWidth={3} />
        ) : node.isNext ? (
          <ArrowRight className="h-5 w-5" strokeWidth={2.75} />
        ) : node.status === "weak" ? (
          <RotateCcw className="h-[18px] w-[18px]" />
        ) : (
          <Sprout className="h-[18px] w-[18px]" />
        )}
      </button>
      {node.isNext && (
        <span className="mt-1.5 rounded-full bg-ink-900 px-1.5 py-px text-[9px] font-extrabold tracking-[0.08em] text-white dark:bg-white dark:text-ink-900">
          NEXT
        </span>
      )}
      <span
        className={`line-clamp-2 text-center text-[11px] font-semibold leading-tight ${
          node.isNext ? "mt-1" : "mt-2"
        } ${selected ? "text-ink-900 dark:text-white" : "text-ink-500"}`}
      >
        {node.conceptTitle}
      </span>
    </div>
  );
}

export default function YourPath({
  userId,
  onOpenGuide,
  onReview,
  onMakeGuide,
  onTest,
}: {
  userId: string | null;
  onOpenGuide: (guideId: string) => void;
  onReview: () => void;
  onMakeGuide: (topic: string) => void;
  onTest: (node: PathNode) => void;
}) {
  const [entries, setEntries] = useState<Array<{
    guideKey: string;
    record: GuideErrorRecord;
  }> | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Wave 66: quiz answers — empty state speaks to their goal and
  // their subject lanes lead the map.
  const [personalization, setPersonalization] =
    useState<Personalization | null>(null);
  useEffect(() => {
    setPersonalization(loadPersonalizationLocal());
    const onChange = (e: Event) =>
      setPersonalization((e as CustomEvent<Personalization>).detail ?? null);
    window.addEventListener(PERSONALIZATION_CHANGED_EVENT, onChange);
    return () =>
      window.removeEventListener(PERSONALIZATION_CHANGED_EVENT, onChange);
  }, []);

  useEffect(() => {
    let cancelled = false;
    loadAllErrors(userId)
      .then((e) => {
        if (!cancelled) setEntries(e);
      })
      .catch(() => {
        if (!cancelled) setEntries([]);
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const path = useMemo(() => {
    if (!entries) return null;
    const built = buildYourPath(entries);
    if (!personalization) return built;
    return {
      ...built,
      lanes: orderByPersonalSubjects(
        built.lanes, (l) => l.subject, personalization.subjects),
    };
  }, [entries, personalization]);
  const selected: PathNode | null =
    path?.lanes.flatMap((l) => l.nodes).find((n) => n.id === selectedId) ??
    path?.nextStep ??
    null;
  const overall =
    path && path.totalNodes > 0
      ? Math.round((path.totalMastered / path.totalNodes) * 100)
      : 0;

  return (
    <section
      aria-label="Your Path progress map"
      className="overflow-hidden rounded-[1.75rem] border border-ink-200/80 bg-white shadow-card dark:border-ink-700 dark:bg-ink-800"
    >
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-ink-100 px-5 py-5 dark:border-ink-700 sm:px-7">
        <div>
          <p className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-[0.16em] text-brand-600 dark:text-brand-300">
            <TrendingUp className="h-3.5 w-3.5" /> Progress map
          </p>
          <h2 className="mt-1.5 text-2xl font-extrabold tracking-tight text-ink-900 dark:text-white">
            Your Path
          </h2>
          <p className="mt-1 max-w-lg text-sm leading-relaxed text-ink-500">
            Every concept you have actually answered, by subject. Tap a
            node to open its guide, review it, or test yourself.
          </p>
        </div>
        {path && path.totalNodes > 0 && (
          <div className="flex items-center gap-6">
            <div className="text-right">
              <p className="text-2xl font-extrabold tabular-nums tracking-tight text-ink-900 dark:text-white">
                {overall}
                <span className="text-base font-bold text-ink-400">%</span>
              </p>
              <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-ink-400">
                Mastered
              </p>
            </div>
            <div className="h-10 w-px bg-ink-100 dark:bg-ink-700" aria-hidden />
            <div className="space-y-1 text-sm font-semibold">
              <p className="flex items-center gap-2 text-ink-700 dark:text-ink-200">
                <span className="h-2 w-2 rounded-full bg-emerald-500" />
                {path.totalMastered} mastered
              </p>
              <p className="flex items-center gap-2 text-ink-700 dark:text-ink-200">
                <span className="h-2 w-2 rounded-full bg-rose-400" />
                {path.totalWeak} to fix
              </p>
            </div>
          </div>
        )}
      </div>

      {!path ? (
        <p className="flex items-center gap-2 px-5 py-8 text-sm font-semibold text-ink-500 sm:px-7">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading your path…
        </p>
      ) : path.totalNodes === 0 ? (
        <div className="px-5 py-10 text-center sm:px-7">
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-50 text-brand-600 ring-1 ring-inset ring-brand-100 dark:bg-brand-950/60 dark:text-brand-300 dark:ring-brand-900">
            <TrendingUp className="h-7 w-7" />
          </span>
          <p className="mt-4 text-lg font-extrabold tracking-tight text-ink-900 dark:text-white">
            {yourPathEmptyCopy(personalization).title}
          </p>
          <p className="mx-auto mt-1.5 max-w-md text-sm leading-relaxed text-ink-500">
            {yourPathEmptyCopy(personalization).body}
          </p>
          <button
            type="button"
            onClick={() => onMakeGuide(personalization
              ? `${subjectShortLabel(personalization.subjects[0])}: ` : "")}
            className="btn-primary mt-5"
          >
            {yourPathEmptyCopy(personalization).cta}
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      ) : (
        <div className="grid lg:grid-cols-[minmax(0,1fr)_300px]">
          {/* Lanes */}
          <div className="divide-y divide-ink-100 dark:divide-ink-700">
            {path.lanes.map((lane: PathLane) => {
              const style = LANE_STYLE[lane.subject];
              const Icon = style.icon;
              return (
                <div key={lane.subject} className="px-5 py-5 sm:px-7">
                  <div className="flex flex-wrap items-center gap-3">
                    <span
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ring-1 ring-inset ${style.tile}`}
                    >
                      <Icon className="h-[18px] w-[18px]" />
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-extrabold tracking-tight text-ink-900 dark:text-white">
                        {lane.subject}
                      </p>
                      <p className="text-xs font-semibold text-ink-400">
                        {lane.mastered} of {lane.nodes.length} mastered
                        {lane.weak > 0 ? ` · ${lane.weak} weak` : ""}
                      </p>
                    </div>
                    <span className="ml-auto flex items-center gap-2.5">
                      <span className="hidden h-1.5 w-28 overflow-hidden rounded-full bg-ink-100 dark:bg-ink-700 sm:block">
                        <span
                          className={`block h-full rounded-full transition-[width] duration-500 ${style.bar}`}
                          style={{
                            width: `${Math.round(lane.progress * 100)}%`,
                          }}
                        />
                      </span>
                      <span className="text-xs font-extrabold tabular-nums text-ink-500">
                        {Math.round(lane.progress * 100)}%
                      </span>
                    </span>
                  </div>

                  {/* Node track */}
                  <div className="relative mt-4 overflow-x-auto pb-1">
                    <span
                      aria-hidden
                      className="absolute left-10 right-10 top-[22px] h-px bg-ink-200 dark:bg-ink-600"
                    />
                    <div className="relative flex items-start gap-2 px-1 pt-0.5">
                      {lane.nodes.map((node) => (
                        <NodeButton
                          key={node.id}
                          node={node}
                          selected={selected?.id === node.id}
                          onTap={() => setSelectedId(node.id)}
                        />
                      ))}
                    </div>
                  </div>
                </div>
              );
            })}

            {/* Legend */}
            <div className="flex flex-wrap gap-x-5 gap-y-1.5 px-5 py-4 text-xs font-semibold text-ink-500 sm:px-7">
              <span className="flex items-center gap-1.5">
                <span className="flex h-4 w-4 items-center justify-center rounded-full bg-emerald-500 text-white">
                  <Check className="h-2.5 w-2.5" strokeWidth={3.5} />
                </span>
                Mastered
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-4 w-4 rounded-full bg-amber-400 ring-2 ring-amber-200" />
                Next up
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-4 w-4 rounded-full border-2 border-sky-200 bg-sky-50 dark:border-sky-800 dark:bg-sky-950/50" />
                Learning
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-4 w-4 rounded-full border-2 border-rose-200 bg-rose-50 dark:border-rose-800 dark:bg-rose-950/50" />
                Weak spot
              </span>
            </div>
          </div>

          {/* Detail rail */}
          {selected && (
            <aside className="border-t border-ink-100 bg-ink-50/60 px-5 py-5 dark:border-ink-700 dark:bg-ink-900/40 lg:border-l lg:border-t-0 sm:px-6">
              <p
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-[0.1em] ring-1 ring-inset ${
                  selected.isNext
                    ? "bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:ring-amber-800"
                    : selected.status === "mastered"
                      ? "bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:ring-emerald-800"
                      : selected.status === "weak"
                        ? "bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:ring-rose-800"
                        : "bg-sky-50 text-sky-700 ring-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:ring-sky-800"
                }`}
              >
                {statusLabel(selected)}
              </p>
              <h3 className="mt-3 text-lg font-extrabold leading-snug tracking-tight text-ink-900 dark:text-white">
                {selected.conceptTitle}
              </h3>
              <p className="mt-1 text-sm font-semibold text-ink-500">
                {selected.subject}
                {selected.moduleTitle ? ` · ${selected.moduleTitle}` : ""}
              </p>

              <dl className="mt-5 grid grid-cols-3 gap-3">
                {[
                  { label: "Answers", value: selected.totalAttempts },
                  { label: "Misses", value: selected.misses },
                  {
                    label: "Clean",
                    value: `${Math.round(selected.accuracy * 100)}%`,
                  },
                ].map((s) => (
                  <div
                    key={s.label}
                    className="rounded-2xl border border-ink-100 bg-white px-3 py-2.5 text-center dark:border-ink-700 dark:bg-ink-800"
                  >
                    <dd className="text-lg font-extrabold tabular-nums tracking-tight text-ink-900 dark:text-white">
                      {s.value}
                    </dd>
                    <dt className="text-[10px] font-bold uppercase tracking-[0.12em] text-ink-400">
                      {s.label}
                    </dt>
                  </div>
                ))}
              </dl>

              <div className="mt-5 space-y-2">
                {isOpenableGuideKey(selected.guideKey) ? (
                  <button
                    type="button"
                    onClick={() => onOpenGuide(selected.guideKey)}
                    className="btn-primary w-full"
                  >
                    <BookOpen className="h-4 w-4" /> Open guide
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => onMakeGuide(selected.conceptTitle)}
                    className="btn-primary w-full"
                  >
                    <BookOpen className="h-4 w-4" /> Make a guide
                  </button>
                )}
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={onReview}
                    className="btn-secondary px-3"
                  >
                    <RotateCcw className="h-4 w-4" /> Review it
                  </button>
                  <button
                    type="button"
                    onClick={() => onTest(selected)}
                    className="btn-secondary px-3"
                  >
                    <ClipboardCheck className="h-4 w-4" /> Test me
                  </button>
                </div>
              </div>
            </aside>
          )}
        </div>
      )}
    </section>
  );
}
