"use client";

import { useState } from "react";
import { GitBranch, GripVertical } from "lucide-react";

/**
 * Drag-and-drop Mind Map view toggle (Batch 3, item 13).
 *
 * The guide's modules become branches and its concepts become
 * leaves. A concept chip can be dragged onto another module's branch
 * to regroup it — the new grouping lives in local component state
 * for this session (it does not rewrite the saved guide). No
 * invented concepts: every node is the guide's own module or concept.
 */
export type MindMapModule = {
  title: string;
  concepts: string[];
};

export default function MindMapView({
  title,
  modules,
}: {
  title: string;
  modules: MindMapModule[];
}) {
  const [grouping, setGrouping] = useState<MindMapModule[]>(modules);
  const [dragged, setDragged] = useState<{ fromModule: number; concept: string } | null>(null);
  const [dropTarget, setDropTarget] = useState<number | null>(null);

  function onDrop(toModule: number) {
    if (!dragged || dragged.fromModule === toModule) {
      setDragged(null);
      setDropTarget(null);
      return;
    }
    setGrouping((prev) =>
      prev.map((m, i) => {
        if (i === dragged.fromModule) return { ...m, concepts: m.concepts.filter((c) => c !== dragged.concept) };
        if (i === toModule) return { ...m, concepts: [...m.concepts, dragged.concept] };
        return m;
      })
    );
    setDragged(null);
    setDropTarget(null);
  }

  return (
    <div className="rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800">
      <p className="flex items-center gap-2 text-base font-extrabold tracking-tight text-ink-900">
        <GitBranch className="h-5 w-5 text-brand-600" /> Mind Map — {title}
      </p>
      <p className="mt-1 text-xs font-medium text-ink-400">
        Drag a concept onto another branch to regroup it. Your regrouping is for this view only — it does not change
        the saved guide.
      </p>
      <div className="mt-4 space-y-4">
        {grouping.map((m, mi) => (
          <div
            key={`${m.title}-${mi}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDropTarget(mi);
            }}
            onDragLeave={() => setDropTarget((t) => (t === mi ? null : t))}
            onDrop={(e) => {
              e.preventDefault();
              onDrop(mi);
            }}
            className={`rounded-xl border-2 p-3 transition ${
              dropTarget === mi ? "border-brand-500 bg-brand-50" : "border-ink-200"
            }`}
          >
            <p className="text-sm font-extrabold text-ink-900">
              {mi + 1}. {m.title}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {m.concepts.length === 0 && (
                <span className="text-xs font-medium italic text-ink-400">Drop concepts here</span>
              )}
              {m.concepts.map((c) => (
                <span
                  key={c}
                  draggable
                  onDragStart={() => setDragged({ fromModule: mi, concept: c })}
                  onDragEnd={() => {
                    setDragged(null);
                    setDropTarget(null);
                  }}
                  className={`inline-flex cursor-grab items-center gap-1 rounded-full bg-brand-50 px-3 py-1.5 text-xs font-bold text-brand-800 ring-1 ring-inset ring-brand-100 active:cursor-grabbing ${
                    dragged?.concept === c ? "opacity-40" : ""
                  }`}
                  title="Drag to another branch"
                >
                  <GripVertical className="h-3 w-3" /> {c}
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
