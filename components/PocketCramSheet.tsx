"use client";

import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, Download, Pin, Printer, Save, StickyNote } from "lucide-react";
import {
  compilePocketCramSheet,
  loadPinnedTitles,
  loadPocketCramSheetFromGuide,
  pocketCramSheetPrintHtml,
  pocketCramSheetToText,
  savePocketCramSheetToGuide,
  type PocketCramConcept,
} from "@/lib/pocketCramSheet";

/**
 * Brain Dump Pocket Cram Sheet (Wave 43 Job M) — the exported
 * "Build My Pocket Cram Sheet" button + sheet panel.
 *
 * The sheet compiles ONLY the yellow blind spots (the Brain Dump
 * grade's missingPoints) plus the student's top 3 pinned formulas
 * (GuideSlots "Pin to top" titles resolved against the guide's own
 * concepts — see the audit note in lib/pocketCramSheet.ts). Fewer
 * pinned than 3 shows as-is; nothing is ever invented to fill it.
 * No blind spots = the honest "nothing missed" card.
 *
 * Export follows the WorksheetSection pattern: print opens a clean
 * standalone document (Print / Save as PDF — that PDF opens in
 * Notability; there is no direct Notability upload from the browser
 * and the label says so), download saves the sheet as a text file,
 * and "Save to guide" writes it to the guide's existing per-guide
 * localStorage slot. Print CSS is scoped to .pocket-cram-sheet
 * (Job E owns the global print CSS).
 *
 * Hook-in: one tiny insertion in the Brain Dump results screen in
 * components/GuideSlots.tsx, passing the grade's missing/covered
 * points and the guide's concepts. GuideExtras (Job E-adjacent) is
 * untouched; its Brain Dump mount renders the same component, so
 * the button appears there too with no GuideExtras edit.
 */
export function PocketCramSheetButton({
  guideKey,
  guideTitle,
  missingPoints,
  keyPointsCovered,
  concepts,
  pinnedTitles,
}: {
  guideKey: string | null;
  guideTitle?: string;
  /** The Brain Dump grade's missingPoints — the yellow blind spots. */
  missingPoints: string[];
  /** The grade's keyPointsCovered, only to exclude contradictions. */
  keyPointsCovered?: string[];
  /** The guide's own concepts (title + formulaOrDefinition). */
  concepts?: PocketCramConcept[];
  /** Pinned concept titles in pin order. When omitted, read from
   *  the guide's real pin store (studysmart-pins:<guideKey>) at
   *  build time, so pins made after grading still count. */
  pinnedTitles?: string[];
}) {
  const [open, setOpen] = useState(false);
  const [pins, setPins] = useState<string[]>(pinnedTitles ?? []);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const [printBlocked, setPrintBlocked] = useState(false);

  // A sheet saved to this guide earlier: show when, so "Save to
  // guide" never looks like it silently did nothing.
  useEffect(() => {
    const saved = loadPocketCramSheetFromGuide(guideKey);
    if (saved) setSavedAt(saved.savedAt);
  }, [guideKey]);

  const sheet = useMemo(
    () =>
      compilePocketCramSheet({
        guideTitle,
        missingPoints,
        keyPointsCovered,
        concepts,
        pinnedTitles: pins,
      }),
    [guideTitle, missingPoints, keyPointsCovered, concepts, pins]
  );

  function build() {
    if (!pinnedTitles) setPins(loadPinnedTitles(guideKey));
    setPrintBlocked(false);
    setOpen(true);
  }

  function printSheet() {
    const win = window.open("", "_blank");
    if (!win) {
      setPrintBlocked(true);
      return;
    }
    setPrintBlocked(false);
    win.document.write(pocketCramSheetPrintHtml(sheet));
    win.document.close();
    win.focus();
    win.print();
  }

  function downloadSheet() {
    const blob = new Blob([pocketCramSheetToText(sheet)], {
      type: "text/markdown;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "pocket-cram-sheet.md";
    link.click();
    URL.revokeObjectURL(url);
  }

  function saveToGuide() {
    const saved = savePocketCramSheetToGuide(guideKey, sheet);
    if (saved) {
      setSavedAt(saved.savedAt);
      setSaveFailed(false);
    } else {
      setSaveFailed(true);
    }
  }

  if (!open) {
    return (
      <button type="button" onClick={build} className="btn-secondary btn-sm">
        <StickyNote className="h-4 w-4" /> Build My Pocket Cram Sheet
      </button>
    );
  }

  return (
    <div className="pocket-cram-sheet rounded-2xl border border-amber-200 bg-amber-50/60 p-4 dark:border-amber-900 dark:bg-amber-950/30">
      {/* Scoped print rules only (Job E owns global print CSS):
          large type already on screen; in print, never split a
          blind spot or formula across a page break. */}
      <style>{`@media print{.pocket-cram-sheet li,.pocket-cram-sheet .pocket-cram-empty{break-inside:avoid;page-break-inside:avoid}}`}</style>
      <h4 className="text-lg font-extrabold tracking-tight text-ink-900">
        Pocket Cram Sheet
      </h4>
      <p className="mt-0.5 text-sm text-ink-500">
        Only what your Brain Dump missed, plus your pinned formulas — half a
        page, big type.
      </p>

      <h5 className="mt-4 text-sm font-extrabold uppercase tracking-wide text-amber-700">
        Blind spots
      </h5>
      {sheet.nothingMissed ? (
        <p className="pocket-cram-empty mt-2 flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-lg font-semibold leading-relaxed text-emerald-900">
          <CheckCircle2 className="mt-1 h-5 w-5 shrink-0" />
          Nothing missed — your Brain Dump covered every key point the check
          looked for. No blind spots to cram.
        </p>
      ) : (
        <ul className="mt-2 space-y-2">
          {sheet.blindSpots.map((spot, i) => (
            <li
              key={i}
              className="rounded-xl border border-yellow-300 bg-yellow-100 px-3 py-2.5 text-lg font-semibold leading-relaxed text-ink-900"
            >
              {spot.text}
              {spot.detail && (
                <span className="mt-1 block text-base font-medium text-ink-700">
                  {spot.detail}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      <h5 className="mt-4 flex items-center gap-1.5 text-sm font-extrabold uppercase tracking-wide text-brand-700">
        <Pin className="h-4 w-4" /> My pinned formulas
      </h5>
      {sheet.pinnedFormulas.length === 0 ? (
        <p className="pocket-cram-empty mt-2 rounded-xl border border-ink-200 bg-white px-3 py-2.5 text-base font-medium leading-relaxed text-ink-600">
          No pinned formulas yet — pin a concept to the top of the guide and
          your top 3 will show up here.
        </p>
      ) : (
        <ul className="mt-2 space-y-2">
          {sheet.pinnedFormulas.map((pinned, i) => (
            <li
              key={i}
              className="rounded-xl border border-brand-200 bg-brand-50 px-3 py-2.5 text-lg font-semibold leading-relaxed text-ink-900"
            >
              {pinned.title}
              {pinned.formula && (
                <span className="mt-1 block text-base font-medium text-ink-700">
                  {pinned.formula}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2 print:hidden">
        <button
          type="button"
          onClick={printSheet}
          className="btn-primary btn-sm"
          title="Opens a clean print view of just this sheet — choose 'Save as PDF' in the print dialog for a PDF you can open in Notability."
        >
          <Printer className="h-4 w-4" /> Print / Save as PDF
        </button>
        <button type="button" onClick={downloadSheet} className="btn-secondary btn-sm">
          <Download className="h-4 w-4" /> Download
        </button>
        <button type="button" onClick={saveToGuide} className="btn-secondary btn-sm">
          <Save className="h-4 w-4" /> Save to guide
        </button>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="text-sm font-semibold text-ink-500 hover:underline"
        >
          Hide sheet
        </button>
      </div>
      <p className="mt-2 text-xs leading-relaxed text-ink-400 print:hidden">
        For Notability: print → Save as PDF, then open the PDF in Notability.
        There is no direct Notability upload from the browser.
      </p>
      {printBlocked && (
        <p className="mt-1 text-sm font-medium text-rose-700">
          Your browser blocked the print window — allow pop-ups for this site,
          or use Download instead.
        </p>
      )}
      {saveFailed ? (
        <p className="mt-1 text-sm font-medium text-rose-700">
          Couldn&apos;t save to this guide on this device — storage is full or
          blocked. Download the sheet instead.
        </p>
      ) : (
        savedAt && (
          <p className="mt-1 text-xs font-semibold text-ink-500">
            Saved to this guide on this device (
            {new Date(savedAt).toLocaleString()}).
          </p>
        )
      )}
    </div>
  );
}
