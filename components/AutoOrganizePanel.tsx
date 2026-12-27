"use client";

/**
 * Wave 87 — auto-organized library panel.
 * Everything saved is categorized automatically: high-confidence
 * items file themselves onto subject shelves; low-confidence
 * items wait in "Needs sorting" with a suggestion for one-tap
 * confirm. Nothing is ever filed under a guessed subject.
 * Corrections teach: similar items follow your filing forever.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FolderOpen, Inbox, Loader2, Sparkles } from "lucide-react";
import { SUBJECT_TAGS, type SubjectTag } from "@/lib/subjectClassifier";
import {
  loadCategories, organizeItems, pullCategoriesFromDb, recordCorrection,
  type StoredCategory,
} from "@/lib/categoryStore";
import type { StudyGuideRow } from "@/lib/supabase";
import { setGuideSubject } from "@/lib/supabase";
import type { BinderItem } from "@/lib/binderItems";
import { overrideBinderItem } from "@/lib/binderItems";

type Props = {
  guides: StudyGuideRow[];
  binderItems: BinderItem[];
  onGuideFiled: (row: StudyGuideRow, subject: SubjectTag) => void;
  onBinderChanged: () => void;
};

function guideTitle(row: StudyGuideRow): string {
  const g = row.guide as Record<string, unknown> | null;
  return (g?.guideTitle as string) || (g?.title as string) || row.topic || "Study guide";
}

export default function AutoOrganizePanel({ guides, binderItems, onGuideFiled, onBinderChanged }: Props) {
  const [categories, setCategories] = useState<Record<string, StoredCategory>>({});
  const [organizing, setOrganizing] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [report, setReport] = useState<string | null>(null);
  const autoRan = useRef(false);

  const items = useMemo(() => [
    ...guides.map((row) => ({
      itemKey: `guide:${row.id}`,
      title: guideTitle(row),
      text: row.topic,
      type: (row.kind === "game" ? "arena" : "guide") as "arena" | "guide",
      course: row.course ?? null,
    })),
    ...binderItems.map((i) => ({
      itemKey: `binder:${i.id}`,
      title: i.title,
      type: (i.kind === "arena" ? "arena" : i.kind) as never,
      course: null,
    })),
  ], [guides, binderItems]);

  const organize = useCallback(async (announce: boolean) => {
    if (items.length === 0 || organizing) return;
    setOrganizing(true);
    setProgress({ done: 0, total: items.length });
    try {
      await pullCategoriesFromDb();
      const { results, report: r } = await organizeItems(items, (done, total) =>
        setProgress({ done, total }));
      setCategories(results);
      if (announce) {
        setReport(
          `Organized: ${r.filed + r.alreadyFiled} filed on shelves` +
          (r.needsSorting > 0 ? `, ${r.needsSorting} waiting in Needs sorting for your one-tap confirm.` : ". Nothing left unsorted."),
        );
      }
    } finally {
      setOrganizing(false);
      setProgress(null);
    }
  }, [items, organizing]);

  // Auto-organize on first load: new saves file themselves.
  useEffect(() => {
    setCategories(loadCategories());
    if (!autoRan.current && items.length > 0) {
      autoRan.current = true;
      void organize(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items.length]);

  const shelves = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of items) {
      const c = categories[item.itemKey];
      if (c?.status === "filed" && c.subject) {
        counts.set(c.subject, (counts.get(c.subject) ?? 0) + 1);
        counts.set(`type:${c.type}`, (counts.get(`type:${c.type}`) ?? 0) + 1);
      }
    }
    return counts;
  }, [items, categories]);

  const needsSorting = items.filter((i) => categories[i.itemKey]?.status === "needs-sorting");
  const titleFor = (itemKey: string) =>
    items.find((i) => i.itemKey === itemKey)?.title ?? "Saved item";

  async function confirm(itemKey: string, subject: SubjectTag) {
    const item = items.find((i) => i.itemKey === itemKey);
    if (!item) return;
    const subtopic = categories[itemKey]?.subtopic ?? "General";
    const stored = recordCorrection(itemKey, item.title, subject, subtopic,
      (item.type ?? "other") as StoredCategory["type"]);
    setCategories((prev) => ({ ...prev, [itemKey]: stored }));
    if (itemKey.startsWith("guide:")) {
      const row = guides.find((g) => `guide:${g.id}` === itemKey);
      if (row) { await setGuideSubject(row, subject); onGuideFiled(row, subject); }
    } else if (itemKey.startsWith("binder:")) {
      overrideBinderItem(itemKey.slice("binder:".length), subject);
      onBinderChanged();
    }
    // Re-run so similar items follow the correction immediately.
    autoRan.current = false;
    void organize(false);
  }

  if (items.length === 0) return null;

  return (
    <section aria-label="Auto-organized library" className="mt-4 rounded-2xl border border-brand-100 bg-brand-50/50 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 text-sm font-extrabold text-ink-900">
          <Sparkles className="h-4 w-4 text-brand-600" aria-hidden />
          Auto-organized for you
        </h3>
        <button
          type="button"
          onClick={() => void organize(true)}
          disabled={organizing}
          className="inline-flex min-h-10 items-center gap-2 rounded-full bg-brand-600 px-4 py-2 text-sm font-bold text-white shadow-sm transition hover:bg-brand-700 disabled:opacity-60"
        >
          {organizing ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <FolderOpen className="h-4 w-4" aria-hidden />}
          {organizing && progress
            ? `Organizing ${progress.done}/${progress.total}…`
            : "Organize everything"}
        </button>
      </div>
      <p className="mt-1 text-xs leading-relaxed text-ink-500">
        Everything you save is categorized automatically by subject and type.
        Sure things file themselves; anything uncertain waits below for your
        one-tap confirm — nothing is ever filed under a guess.
      </p>
      {report && <p className="mt-2 text-sm font-bold text-brand-700" role="status">{report}</p>}

      <div className="mt-3 flex flex-wrap gap-2" aria-label="Subject shelves">
        {SUBJECT_TAGS.filter((s) => (shelves.get(s) ?? 0) > 0).map((s) => (
          <span key={s} className="rounded-full border border-brand-200 bg-white px-3 py-1.5 text-xs font-bold text-ink-900">
            {s} · {shelves.get(s)}
          </span>
        ))}
        {[...shelves.entries()].filter(([k]) => k.startsWith("type:")).map(([k, v]) => (
          <span key={k} className="rounded-full border border-ink-100 bg-white px-3 py-1.5 text-xs font-medium capitalize text-ink-500">
            {k.slice(5)} · {v}
          </span>
        ))}
      </div>

      {needsSorting.length > 0 && (
        <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50/70 p-3">
          <h4 className="flex items-center gap-2 text-sm font-extrabold text-ink-900">
            <Inbox className="h-4 w-4 text-amber-600" aria-hidden />
            Needs sorting ({needsSorting.length})
          </h4>
          <ul className="mt-2 space-y-2">
            {needsSorting.map((item) => {
              const c = categories[item.itemKey];
              return (
                <li key={item.itemKey} className="flex flex-wrap items-center gap-2 rounded-lg bg-white px-3 py-2 shadow-sm">
                  <span className="min-w-0 flex-1 truncate text-sm font-bold text-ink-900">
                    {titleFor(item.itemKey)}
                  </span>
                  {c?.subject && (
                    <button
                      type="button"
                      onClick={() => void confirm(item.itemKey, c.subject as SubjectTag)}
                      className="min-h-10 rounded-full bg-brand-600 px-3 py-1.5 text-xs font-bold text-white transition hover:bg-brand-700"
                    >
                      File under {c.subject} ✓
                    </button>
                  )}
                  <label className="sr-only" htmlFor={`sort-${item.itemKey}`}>Choose subject</label>
                  <select
                    id={`sort-${item.itemKey}`}
                    className="input min-h-10 w-auto py-1 text-xs"
                    value=""
                    onChange={(e) => { if (e.target.value) void confirm(item.itemKey, e.target.value as SubjectTag); }}
                  >
                    <option value="">{c?.subject ? "Or pick another…" : "Pick a subject…"}</option>
                    {SUBJECT_TAGS.map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
