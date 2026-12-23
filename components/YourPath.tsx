"use client";

/**
 * Wave 54 — Your Path (home section).
 * Subject lanes of real concept nodes (mastered / learning / weak,
 * weakest flagged NEXT) from the student's own answer records.
 * Tap a node → guide / review / test actions. Vibrant, one glance:
 * where you are, what's weak, what's next.
 */
import { useEffect, useMemo, useState } from "react";
import {
  BookOpen,
  Check,
  ChevronRight,
  ClipboardCheck,
  Flame,
  Loader2,
  Map as MapIcon,
  RotateCcw,
  Sparkles,
  Sprout,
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

const LANE_STYLE: Record<SubjectTag, { grad: string; chip: string; emoji: string }> = {
  Math: { grad: "from-violet-500 to-fuchsia-500", chip: "bg-violet-100 text-violet-800", emoji: "🧮" },
  Science: { grad: "from-emerald-500 to-teal-500", chip: "bg-emerald-100 text-emerald-800", emoji: "🔬" },
  "History & Social Studies": { grad: "from-amber-500 to-orange-500", chip: "bg-amber-100 text-amber-800", emoji: "🏛️" },
  "English & Literature": { grad: "from-sky-500 to-blue-600", chip: "bg-sky-100 text-sky-800", emoji: "📚" },
  "Foreign Languages": { grad: "from-pink-500 to-rose-500", chip: "bg-pink-100 text-pink-800", emoji: "🌍" },
  "Computer Science": { grad: "from-indigo-500 to-cyan-500", chip: "bg-indigo-100 text-indigo-800", emoji: "💻" },
  "Music & Arts": { grad: "from-purple-500 to-pink-500", chip: "bg-purple-100 text-purple-800", emoji: "🎵" },
  "Test Prep / SSAT": { grad: "from-red-500 to-amber-500", chip: "bg-red-100 text-red-800", emoji: "🎯" },
};

function NodeButton({
  node,
  selected,
  onTap,
}: {
  node: PathNode;
  selected: boolean;
  onTap: () => void;
}) {
  const base =
    "relative flex h-14 w-14 shrink-0 items-center justify-center rounded-full text-lg font-black shadow-md transition hover:scale-110 focus:outline-none focus:ring-4 focus:ring-offset-2";
  const look =
    node.status === "mastered"
      ? "bg-gradient-to-br from-emerald-400 to-green-600 text-white focus:ring-emerald-300"
      : node.isNext
        ? "bg-gradient-to-br from-amber-400 to-orange-500 text-white ring-4 ring-amber-300 animate-pulse focus:ring-amber-300"
        : node.status === "weak"
          ? "bg-gradient-to-br from-rose-400 to-red-500 text-white focus:ring-rose-300"
          : "bg-gradient-to-br from-sky-400 to-blue-500 text-white focus:ring-sky-300";
  return (
    <div className="flex w-20 shrink-0 flex-col items-center gap-1">
      <button
        type="button"
        onClick={onTap}
        aria-label={`${node.conceptTitle} — ${node.isNext ? "next up, " : ""}${node.status}`}
        aria-pressed={selected}
        className={`${base} ${look} ${selected ? "scale-110 ring-4 ring-ink-900/30" : ""}`}
      >
        {node.status === "mastered" ? (
          <Check className="h-6 w-6" strokeWidth={3.5} />
        ) : node.isNext ? (
          <Flame className="h-6 w-6" />
        ) : node.status === "weak" ? (
          <RotateCcw className="h-5 w-5" />
        ) : (
          <Sprout className="h-5 w-5" />
        )}
        {node.isNext && (
          <span className="absolute -top-2 left-1/2 -translate-x-1/2 rounded-full bg-ink-900 px-1.5 py-px text-[9px] font-black tracking-wide text-white">
            NEXT
          </span>
        )}
      </button>
      <span className="line-clamp-2 text-center text-[10px] font-bold leading-tight text-ink-600">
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
  const [entries, setEntries] = useState<
    Array<{ guideKey: string; record: GuideErrorRecord }> | null
  >(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);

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

  const path = useMemo(
    () => (entries ? buildYourPath(entries) : null),
    [entries]
  );
  const selected: PathNode | null =
    path?.lanes.flatMap((l) => l.nodes).find((n) => n.id === selectedId) ??
    path?.nextStep ??
    null;

  return (
    <section
      aria-label="Your Path progress map"
      className="overflow-hidden rounded-3xl border border-ink-100 bg-white/80 shadow-sm"
    >
      <div className="bg-gradient-to-r from-violet-600 via-fuchsia-500 to-amber-400 px-5 py-4 text-white sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-xl font-black tracking-tight">
            <MapIcon className="h-6 w-6" /> Your Path
          </h2>
          {path && path.totalNodes > 0 && (
            <div className="flex gap-2 text-xs font-black">
              <span className="rounded-full bg-white/25 px-2.5 py-1">
                ✅ {path.totalMastered} mastered
              </span>
              <span className="rounded-full bg-white/25 px-2.5 py-1">
                🔥 {path.totalWeak} to fix
              </span>
            </div>
          )}
        </div>
        <p className="mt-1 text-sm font-semibold text-white/90">
          Every subject is a map. Tap a node to open its guide, review it, or
          test yourself.
        </p>
      </div>

      <div className="px-5 py-4 sm:px-6">
        {!path ? (
          <p className="flex items-center gap-2 py-4 text-sm font-semibold text-ink-500">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading your path…
          </p>
        ) : path.totalNodes === 0 ? (
          <div className="py-2 text-center">
            <p className="text-3xl" aria-hidden>🗺️</p>
            <p className="mt-2 font-bold text-ink-800">
              Your map starts with your first answers.
            </p>
            <p className="mx-auto mt-1 max-w-md text-sm font-medium text-ink-500">
              Make a study guide and answer its questions — mastered, weak,
              and next-up concepts will appear here as subject lanes.
            </p>
            <button
              type="button"
              onClick={() => onMakeGuide("")}
              className="btn-primary mt-4"
            >
              <Sparkles className="h-4 w-4" /> Make my first guide
            </button>
          </div>
        ) : (
          <>
            <div className="space-y-5">
              {path.lanes.map((lane: PathLane) => {
                const style = LANE_STYLE[lane.subject];
                return (
                  <div key={lane.subject}>
                    <div className="mb-2 flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded-full px-2.5 py-1 text-xs font-black ${style.chip}`}
                      >
                        {style.emoji} {lane.subject}
                      </span>
                      <span className="text-xs font-bold text-ink-500">
                        {lane.mastered}/{lane.nodes.length} mastered
                        {lane.weak > 0 ? ` · ${lane.weak} weak` : ""}
                      </span>
                      <span className="h-2 min-w-16 flex-1 overflow-hidden rounded-full bg-ink-100">
                        <span
                          className={`block h-full rounded-full bg-gradient-to-r ${style.grad}`}
                          style={{ width: `${Math.round(lane.progress * 100)}%` }}
                        />
                      </span>
                    </div>
                    <div className="flex items-start gap-1 overflow-x-auto pb-1 pt-3">
                      {lane.nodes.map((node, i) => (
                        <div key={node.id} className="flex items-start">
                          {i > 0 && (
                            <span
                              aria-hidden
                              className={`mt-7 h-1.5 w-5 shrink-0 rounded-full bg-gradient-to-r ${style.grad} opacity-50`}
                            />
                          )}
                          <NodeButton
                            node={node}
                            selected={selected?.id === node.id}
                            onTap={() => setSelectedId(node.id)}
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>

            {selected && (
              <div className="mt-5 rounded-2xl bg-gradient-to-r from-violet-50 via-fuchsia-50 to-amber-50 p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[11px] font-black uppercase tracking-[0.14em] text-fuchsia-600">
                      {selected.isNext
                        ? "🔥 Next up"
                        : selected.status === "mastered"
                          ? "✅ Mastered"
                          : selected.status === "weak"
                            ? "💪 Weak spot"
                            : "🌱 Learning"}{" "}
                      · {selected.subject}
                    </p>
                    <p className="mt-0.5 truncate text-base font-black text-ink-900">
                      {selected.conceptTitle}
                    </p>
                    <p className="text-xs font-semibold text-ink-500">
                      {selected.totalAttempts} answers · {selected.misses}{" "}
                      misses · {Math.round(selected.accuracy * 100)}% clean
                    </p>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  {isOpenableGuideKey(selected.guideKey) ? (
                    <button
                      type="button"
                      onClick={() => onOpenGuide(selected.guideKey)}
                      className="btn-primary"
                    >
                      <BookOpen className="h-4 w-4" /> Open guide
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onMakeGuide(selected.conceptTitle)}
                      className="btn-primary"
                    >
                      <BookOpen className="h-4 w-4" /> Make a guide
                    </button>
                  )}
                  <button type="button" onClick={onReview} className="btn-secondary">
                    <RotateCcw className="h-4 w-4" /> Review it
                  </button>
                  <button
                    type="button"
                    onClick={() => onTest(selected)}
                    className="btn-secondary"
                  >
                    <ClipboardCheck className="h-4 w-4" /> Test me
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
