"use client";

import { useMemo, useState } from "react";
import { FileText, KeyRound, Printer, Share } from "lucide-react";
import { buildWorksheet, WORKSHEET_LENGTHS, type WorksheetLength } from "@/lib/worksheet";
import { guideQuestionTotal } from "@/lib/questionCount";
import type { GenerateResult } from "@/app/page";

/**
 * Printable worksheet section (Dec 1–3 mega-spec, item 1).
 *
 * Builds a worksheet from the guide's OWN questions (practice +
 * quiz + curveball, de-duplicated — see lib/worksheet.ts), with a
 * length choice, lined answer space under every question, and an
 * answer-key toggle. Export opens a clean print view of just the
 * worksheet: Print / Save as PDF produces the PDF, and that PDF opens
 * in Notability — the button labels say so honestly instead of
 * claiming a native Notability integration that does not exist.
 */
export default function WorksheetSection({ result }: { result: GenerateResult }) {
  const [length, setLength] = useState<WorksheetLength>("medium");
  const [showAnswerKey, setShowAnswerKey] = useState(false);

  const worksheet = useMemo(
    () => buildWorksheet(result.guideTitle ?? result.studyGuide.slice(0, 60) ?? "Study guide", result, length),
    [result, length]
  );

  if (worksheet.questions.length === 0) return null;

  // Wave 20 Job B: the worksheet is a length-capped SELECTION of
  // the guide's questions (Medium = 20), not the guide total — the
  // Dec 8 re-test read "20 questions from this guide" next to a
  // header saying 25 and they looked like they should agree. Say
  // how many are on the worksheet AND how many the guide holds.
  const guideTotal = guideQuestionTotal(result);

  // Print just the worksheet (not the whole app): open a clean
  // standalone document in a new window and print that. Pop-up
  // blockers may stop the window — the on-screen worksheet is still
  // there to copy from if that happens.
  function printWorksheet() {
    const esc = (s: string) =>
      s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const rows = worksheet.questions
      .map((q) => {
        const lines = Array.from({ length: q.answerLines })
          .map(() => '<div class="line">&nbsp;</div>')
          .join("");
        const key =
          showAnswerKey && q.answer
            ? `<p class="key"><strong>Answer:</strong> ${esc(q.answer)}${q.explanation ? ` — ${esc(q.explanation)}` : ""}${q.keyNote === "repaired" ? ` <em>(corrected to match the working)</em>` : q.keyNote === "mismatch" ? ` <em>(double-check: the working and this key disagree)</em>` : ""}</p>`
            : "";
        return `<div class="q"><p><strong>${q.number}.</strong> ${esc(q.prompt)}</p><p class="src">${esc(q.source)}</p>${lines}${key}</div>`;
      })
      .join("");
    // The key as its own section at the end of the printout, so the
    // printed worksheet matches the on-screen one: per-question
    // answers inline AND a single key list for marking.
    const keySection =
      showAnswerKey && worksheet.questions.some((q) => q.answer)
        ? `<h2>Answer key</h2>` +
          worksheet.questions
            .map((q) =>
              q.answer
                ? `<p><strong>${q.number}.</strong> ${esc(q.answer)}${q.explanation ? ` — ${esc(q.explanation)}` : ""}${q.keyNote === "repaired" ? ` <em>(corrected to match the working)</em>` : q.keyNote === "mismatch" ? ` <em>(double-check: the working and this key disagree)</em>` : ""}</p>`
                : `<p><strong>${q.number}.</strong> (no answer in this guide)</p>`
            )
            .join("")
        : "";
    const doc = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(worksheet.title)}</title><style>body{font-family:system-ui,sans-serif;max-width:700px;margin:32px auto;padding:0 24px;color:#111}h1{font-size:20px}h2{font-size:17px;margin-top:32px}.meta{color:#666;font-size:14px}.q{margin:20px 0;page-break-inside:avoid}.src{color:#888;font-size:12px}.line{border-bottom:1px solid #ccc;height:24px}.key{color:#047857;font-size:14px}</style></head><body><h1>${esc(worksheet.title)}</h1><p class="meta">Name: ______________________ &nbsp; Date: ______________</p>${rows}${keySection}</body></html>`;
    const win = window.open("", "_blank");
    if (!win) return;
    win.document.write(doc);
    win.document.close();
    win.focus();
    win.print();
  }

  return (
    <section className="card p-4 sm:p-5" id="worksheet" aria-label="Printable worksheet">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="flex items-center gap-2 text-base font-bold tracking-tight text-ink-900">
          <FileText className="h-5 w-5 text-brand-600" /> Printable worksheet
        </h3>
        <span className="text-xs font-medium text-ink-400">
          {worksheet.questions.length} questions on this worksheet
          {worksheet.truncated
            ? ` (only ${worksheet.available} available — the guide has fewer questions than this length)`
            : worksheet.questions.length < guideTotal
              ? ` · ${guideTotal} questions in this guide`
              : ""}
        </span>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2 print:hidden">
        <label htmlFor="worksheet-length" className="text-sm font-semibold text-ink-700">
          Length
        </label>
        <select
          id="worksheet-length"
          value={length}
          onChange={(e) => setLength(e.target.value as WorksheetLength)}
          className="input max-w-xs"
        >
          {(Object.keys(WORKSHEET_LENGTHS) as WorksheetLength[]).map((key) => (
            <option key={key} value={key}>
              {WORKSHEET_LENGTHS[key].label}
            </option>
          ))}
        </select>
        <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-semibold text-ink-700">
          <input
            type="checkbox"
            checked={showAnswerKey}
            onChange={(e) => setShowAnswerKey(e.target.checked)}
            className="h-4 w-4 accent-indigo-600"
          />
          Show answer key
        </label>
        <button
          type="button"
          onClick={printWorksheet}
          className="btn-primary ml-auto"
          title="Opens a clean print view of just this worksheet — choose 'Save as PDF' in the print dialog for a PDF you can open in Notability."
        >
          <Printer className="h-4 w-4" /> Print / Save as PDF
        </button>
      </div>
      <p className="mt-2 text-xs leading-relaxed text-ink-400 print:hidden">
        <Share className="mr-1 inline h-3.5 w-3.5" />
        For Notability: print → Save as PDF, then open the PDF in Notability. There is no direct Notability upload from the browser.
      </p>

      <div className="worksheet-print mt-4 space-y-5 border-t border-ink-100 pt-4">
        <div className="flex items-baseline justify-between gap-2">
          <p className="text-base font-bold text-ink-900">{worksheet.title}</p>
          <p className="text-sm text-ink-500">
            Name: <span className="inline-block w-32 border-b border-ink-300">&nbsp;</span> Date:{" "}
            <span className="inline-block w-24 border-b border-ink-300">&nbsp;</span>
          </p>
        </div>
        {worksheet.questions.map((q) => (
          <div key={q.number} className="break-inside-avoid">
            <p className="text-sm font-semibold leading-relaxed text-ink-900">
              {q.number}. {q.prompt}
            </p>
            <p className="text-xs text-ink-400">{q.source}</p>
            <div aria-hidden className="mt-1 space-y-4">
              {Array.from({ length: q.answerLines }).map((_, i) => (
                <div key={i} className="border-b border-ink-200">&nbsp;</div>
              ))}
            </div>
            {showAnswerKey && q.answer && (
              <p className="mt-1 text-sm text-emerald-700">
                <span className="font-bold">Answer:</span> {q.answer}
                {q.explanation ? ` — ${q.explanation}` : ""}
                {q.keyNote === "repaired" && (
                  <span className="ml-1 italic">(corrected to match the working)</span>
                )}
                {q.keyNote === "mismatch" && (
                  <span className="ml-1 font-semibold text-amber-700">
                    (double-check: the working and this key disagree)
                  </span>
                )}
              </p>
            )}
          </div>
        ))}
        {showAnswerKey && (
          <p className="text-xs text-ink-400">Answer key shown — uncheck &quot;Show answer key&quot; before handing this out.</p>
        )}
      </div>

      {/* Answer key, below the worksheet (Wave 14 Job 4): a big
          button that shows the key for THIS worksheet — the same
          questions listed above, in the same order and numbers, with
          their real answers from the guide. Nothing is invented: a
          question with no answer in the guide says so instead of
          getting a made-up one. The toggle above and this button
          share one state, so either control shows the same key. */}
      <div className="mt-5 border-t border-ink-100 pt-4 print:hidden">
        <button
          type="button"
          onClick={() => setShowAnswerKey((v) => !v)}
          aria-expanded={showAnswerKey}
          className="btn-primary w-full justify-center sm:w-auto"
        >
          <KeyRound className="h-4 w-4" />
          {showAnswerKey ? "Hide answer key" : "Show answer key"}
        </button>
        {showAnswerKey && (
          <div id="worksheet-answer-key" className="mt-4 rounded-xl bg-emerald-50/70 p-4 ring-1 ring-inset ring-emerald-100">
            <p className="text-base font-bold text-emerald-900">
              Answer key — {worksheet.title}
            </p>
            <p className="mt-0.5 text-xs text-emerald-700">
              Answers to the {worksheet.questions.length} questions on this worksheet, in order.
            </p>
            <ol className="mt-3 space-y-2">
              {worksheet.questions.map((q) => (
                <li key={q.number} className="text-sm leading-relaxed text-emerald-900">
                  <span className="font-bold">{q.number}.</span>{" "}
                  {q.answer ? (
                    <>
                      {q.answer}
                      {q.explanation ? ` — ${q.explanation}` : ""}
                      {q.keyNote === "repaired" && (
                        <span className="italic"> (corrected to match the working)</span>
                      )}
                      {q.keyNote === "mismatch" && (
                        <span className="font-semibold text-amber-700">
                          {" "}
                          (double-check: the working and this key disagree)
                        </span>
                      )}
                    </>
                  ) : (
                    <span className="italic text-emerald-700">No answer in this guide.</span>
                  )}
                </li>
              ))}
            </ol>
          </div>
        )}
      </div>
    </section>
  );
}
