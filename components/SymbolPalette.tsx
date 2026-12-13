"use client";

import type { RefObject } from "react";
import {
  insertTextAtCursor,
  paletteForSubject,
  type AssignmentSubject,
} from "@/lib/symbolPalettes";

/**
 * Subject-adaptive Special Symbol & Character Palette (Assignment
 * Builder, Dec 5) — the RSM-style docked keyboard. The buttons shown
 * are exactly the set for the assignment's subject; clicking one
 * inserts it at the cursor of the field the teacher / student last
 * typed in (tracked by the parent via `targetRef`). The same
 * component is used on the teacher canvas and under student answer
 * boxes, so both sides always get the same symbols.
 */
export default function SymbolPalette({
  subject,
  targetRef,
  label,
}: {
  subject: AssignmentSubject | "";
  /** The input/textarea the palette inserts into (last-focused field). */
  targetRef: RefObject<HTMLInputElement | HTMLTextAreaElement | null>;
  label?: string;
}) {
  const symbols = paletteForSubject(subject);
  if (!subject) {
    return (
      <div className="rounded-xl border border-dashed border-ink-300 p-2 text-xs text-ink-500 dark:border-ink-600 dark:text-ink-400">
        Choose a subject above to see its symbol palette here.
      </div>
    );
  }
  return (
    <div
      className="rounded-xl border border-ink-200 bg-ink-50 p-2 dark:border-ink-700 dark:bg-ink-900"
      aria-label={`Symbol palette for ${subject}`}
    >
      <p className="px-1 pb-1 text-[11px] font-bold uppercase tracking-wide text-ink-500 dark:text-ink-400">
        {label ?? `Symbols — ${subject}`} · tap to insert at your cursor
      </p>
      <div className="flex flex-wrap gap-1">
        {symbols.map((s) => (
          <button
            key={s.label + s.insert}
            type="button"
            title={s.title ?? s.label}
            aria-label={`Insert ${s.title ?? s.label}`}
            onClick={() => insertTextAtCursor(targetRef.current, s.insert)}
            className="symbol-key min-w-8 rounded-lg border border-ink-200 bg-white px-2 py-1 text-sm font-semibold text-ink-800 hover:border-indigo-400 hover:bg-indigo-50 active:bg-indigo-100 dark:border-ink-600 dark:bg-ink-800 dark:text-ink-100 dark:hover:bg-indigo-950"
          >
            {s.label}<span className="symbol-tip">{s.title ?? s.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
