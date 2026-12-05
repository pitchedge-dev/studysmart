"use client";

import { useEffect, useMemo, useState } from "react";
import { Clapperboard, GitBranch, MessageSquareWarning, Swords } from "lucide-react";
import type { GenerateResult } from "@/app/page";
import { weakConcepts, type GuideErrorRecord } from "@/lib/errorTracking";
import {
  dismissMiniVideoAutoOpen,
  emptyMiniVideoAutoOpenState,
  markMiniVideoAutoOpened,
  shouldAutoOpenMiniVideo,
  type MiniVideoAutoOpenState,
} from "@/lib/videoExplainer";
import type { AutopsyAttempt } from "@/lib/autopsy";
import type { AgeTierId } from "@/lib/ageTier";
import AutopsyCard from "@/components/AutopsyCard";
import MindMapView from "@/components/MindMapView";
import MiniExplainer from "@/components/MiniExplainer";
import DebateMode from "@/components/DebateMode";

/**
 * Batch 3 in-guide tools (rendered under the inline guide in the
 * Study Hub — NOT inside GuideView, which Batch 4 owns):
 *
 *  - "Watch Mini Explainer" pill per module → MiniExplainer
 *    popup (scroll position preserved). A concept missed twice
 *    gets an automatic "Still confused?" offer, and a module missed
 *    twice auto-opens its mini-video once (dismissed on close, never
 *    twice per module).
 *  - Drag-and-drop Mind Map view toggle for the guide.
 *  - Wrong Answer Autopsy card from the practice-quiz attempts the
 *    parent measured (with real per-question seconds).
 *  - Battle My Mistakes: a solo AI Boss Battle built only from the
 *    questions this student actually missed (via onBattleMistakes).
 *  - Debate the AI (History & English) for the guide's topic.
 */
export default function GuideBatch3Tools({
  result,
  records,
  quizAttempts,
  educationLevel,
  ageTier,
  onLaunchArena,
  onBattleMistakes,
}: {
  result: GenerateResult;
  records: GuideErrorRecord[];
  quizAttempts: AutopsyAttempt[];
  educationLevel?: string;
  /** Student's age/grade tier — passed to Debate the AI (Dec 5, Wave 1). */
  ageTier?: AgeTierId;
  onLaunchArena: (topic: string, content: string) => void;
  onBattleMistakes: () => void;
}) {
  const [showMindMap, setShowMindMap] = useState(false);
  const [explainerFor, setExplainerFor] = useState<{ topic: string; notes: string; moduleKey?: string; autoOpened?: boolean } | null>(null);
  const [showDebate, setShowDebate] = useState(false);
  const [miniVideoAutoOpen, setMiniVideoAutoOpen] =
    useState<MiniVideoAutoOpenState>(emptyMiniVideoAutoOpenState);

  const weak = useMemo(() => weakConcepts(records), [records]);
  const twiceMissed = useMemo(() => weak.filter((r) => r.misses >= 2), [weak]);
  const modules = result.modules ?? [];
  const topic = result.guideTitle ?? "Study guide";
  const notes = useMemo(() => {
    const parts: string[] = [];
    if (result.studyGuide) parts.push(result.studyGuide);
    for (const m of modules) {
      parts.push(`Module: ${m.title}`);
      for (const c of m.concepts) parts.push(`${c.title}: ${c.formulaOrDefinition}`);
    }
    return parts.join("\n");
  }, [result.studyGuide, modules]);
  const isDebateSubject =
    /history|english|literature|social studies|civics|government/i.test(result.topicType ?? "") ||
    /history|english/i.test(topic);

  /* Misses per module, from the error records. */
  const missesByModule = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of records)
      map.set(r.moduleTitle, Math.max(map.get(r.moduleTitle) ?? 0, r.misses));
    return map;
  }, [records]);

  /* Mini-video auto-open (Dec 5, job 6): a module missed twice opens
     its explainer once, on its own. Closing it dismisses that module
     for good — it never auto-opens twice. */
  useEffect(() => {
    if (explainerFor) return;
    for (const [moduleTitle, misses] of missesByModule) {
      if (!shouldAutoOpenMiniVideo(misses, moduleTitle, miniVideoAutoOpen)) continue;
      const module = modules.find((m) => m.title === moduleTitle);
      if (!module) continue;
      setMiniVideoAutoOpen((s) => markMiniVideoAutoOpened(s, moduleTitle));
      setExplainerFor({
        topic: `${topic} — ${module.title}`,
        notes: [
          module.title,
          module.intro ?? "",
          ...module.concepts.map((c) => `${c.title}: ${c.formulaOrDefinition}. Example: ${c.example}`),
        ]
          .filter(Boolean)
          .join("\n"),
        moduleKey: moduleTitle,
        autoOpened: true,
      });
      break;
    }
  }, [missesByModule, miniVideoAutoOpen, explainerFor, modules, topic]);

  return (
    <div className="space-y-4">
      {/* Still confused? — concepts missed twice get an explainer offer. */}
      {twiceMissed.length > 0 && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950/40">
          <p className="text-sm font-extrabold text-amber-900 dark:text-amber-200">
            Still confused? You missed {twiceMissed.length === 1 ? "this concept" : "these concepts"} twice:
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {twiceMissed.map((r) => (
              <button
                key={r.conceptTitle}
                type="button"
                onClick={() =>
                  setExplainerFor({
                    topic: r.conceptTitle,
                    notes: `${r.conceptTitle}. ${r.lastExplanation ?? ""} ${r.lastQuestion ?? ""}`.trim(),
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-xs font-bold text-amber-800 ring-1 ring-inset ring-amber-300"
              >
                <Clapperboard className="h-3.5 w-3.5" /> {r.conceptTitle} — watch mini explainer
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 30-second explainer pills, one per module. */}
      {modules.length > 0 && (
        <div className="card p-4">
          <p className="text-sm font-extrabold text-ink-900">Watch a mini explainer for any module</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {modules.map((m) => (
              <button
                key={m.moduleNumber}
                type="button"
                onClick={() =>
                  setExplainerFor({
                    topic: `${topic} — ${m.title}`,
                    notes: [
                      m.title,
                      m.intro ?? "",
                      ...m.concepts.map((c) => `${c.title}: ${c.formulaOrDefinition}. Example: ${c.example}`),
                    ]
                      .filter(Boolean)
                      .join("\n"),
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-full border border-ink-200 bg-white px-3 py-1.5 text-xs font-bold text-ink-700 hover:border-brand-300"
              >
                <Clapperboard className="h-3.5 w-3.5 text-brand-600" /> {m.title}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Mind map toggle */}
      <div className="card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="flex items-center gap-2 text-sm font-extrabold text-ink-900">
            <GitBranch className="h-4 w-4 text-brand-600" /> Mind Map view
          </p>
          <button type="button" onClick={() => setShowMindMap((v) => !v)} className="btn-secondary text-xs">
            {showMindMap ? "Hide mind map" : "Show mind map"}
          </button>
        </div>
        {showMindMap && (
          <div className="mt-3">
            <MindMapView
              title={topic}
              modules={modules.map((m) => ({ title: m.title, concepts: m.concepts.map((c) => c.title) }))}
            />
          </div>
        )}
      </div>

      {/* Autopsy + Battle My Mistakes */}
      <AutopsyCard attempts={quizAttempts} />
      {weak.length > 0 && (
        <div className="card flex flex-wrap items-center justify-between gap-3 p-4">
          <div>
            <p className="text-sm font-extrabold text-ink-900">Battle My Mistakes</p>
            <p className="text-xs font-medium text-ink-500">
              {weak.length} weak concept{weak.length === 1 ? "" : "s"} — a solo AI Boss Battle built only from the
              questions you actually missed.
            </p>
          </div>
          <button type="button" onClick={onBattleMistakes} className="btn-primary text-xs">
            <Swords className="h-4 w-4" /> Battle my mistakes
          </button>
        </div>
      )}

      {/* Debate the AI — History & English guides. */}
      {isDebateSubject && (
        <div>
          <button type="button" onClick={() => setShowDebate((v) => !v)} className="btn-secondary text-xs">
            <MessageSquareWarning className="h-4 w-4" /> {showDebate ? "Hide debate" : "Debate the AI (3 min)"}
          </button>
          {showDebate && <div className="mt-3"><DebateMode topic={topic} subject={/english|literature/i.test(topic) ? "English" : "History"} notes={notes} ageTier={ageTier} /></div>}
        </div>
      )}

      {explainerFor && (
        <MiniExplainer
          open
          onClose={() => {
            const autoKey = explainerFor?.autoOpened ? explainerFor.moduleKey : undefined;
            if (autoKey) setMiniVideoAutoOpen((s) => dismissMiniVideoAutoOpen(s, autoKey));
            setExplainerFor(null);
          }}
          topic={explainerFor.topic}
          notes={explainerFor.notes}
          educationLevel={educationLevel}
          onLaunchArena={onLaunchArena}
        />
      )}
    </div>
  );
}
