"use client";

import { useMemo, useState } from "react";
import {
  encodeAssignmentDescription,
  MAX_ENCODED_ASSIGNMENT_CHARS,
  validateAssignmentDoc,
  type AssignmentDoc,
  type AssignmentQuestion,
} from "@/lib/assignmentBuilder";
import {
  buildAssignmentVersions,
  buildVersionPrintHtml,
  defaultVersionSeed,
  planPeriodVersions,
  type AssignmentVersionsResult,
  type VersionLabel,
} from "@/lib/assignmentVersions";
import { createSchoolTask, type SchedulePeriodRow } from "@/lib/schoolSupabase";

/**
 * Assignment Builder Version A/B panel (Wave 43, Job O).
 *
 * One click builds two equivalent versions from the teacher's current
 * assignment: scrambled question/option order in both, validated
 * numeric swaps in Version B where the answer can be recomputed
 * (scramble-only otherwise — wording never changes). The teacher
 * previews both side by side with their separate answer keys BEFORE
 * assigning, then assigns to selected class periods alternating
 * A/B/A/B… (one ordinary school_tasks row per period — no new
 * tables), or prints either/both versions plus keys as PDFs.
 */
export default function AssignmentVersions({
  doc,
  periods,
  schoolId,
  userId,
  token,
  dueDate,
  hintOnly,
}: {
  doc: AssignmentDoc;
  periods: SchedulePeriodRow[];
  schoolId: string;
  userId: string;
  token: string | null;
  dueDate: string;
  hintOnly: boolean;
}) {
  const [result, setResult] = useState<AssignmentVersionsResult | null>(null);
  const [builtFromSeed, setBuiltFromSeed] = useState<string | null>(null);
  const [reshuffles, setReshuffles] = useState(0);
  const [selectedPeriodIds, setSelectedPeriodIds] = useState<string[]>([]);
  const [showKeys, setShowKeys] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [assignedSeed, setAssignedSeed] = useState<string | null>(null);

  const currentSeed = useMemo(() => defaultVersionSeed(doc), [doc]);
  const stale = result !== null && builtFromSeed !== currentSeed;
  const problems = useMemo(() => validateAssignmentDoc(doc), [doc]);

  const selectedPeriods = periods.filter((p) => selectedPeriodIds.includes(p.id));
  const plan = planPeriodVersions(selectedPeriods);
  const planLabelByPeriod = new Map(plan.map((x) => [x.period.id, x.label]));

  function build(nextReshuffles: number) {
    setError(null);
    setMessage(null);
    if (problems.length > 0) {
      setError(`Finish the assignment first: ${problems.join(" ")}`);
      return;
    }
    const seed =
      nextReshuffles === 0 ? currentSeed : `${currentSeed}-r${nextReshuffles}`;
    setResult(buildAssignmentVersions(doc, { seed }));
    setBuiltFromSeed(currentSeed);
    setAssignedSeed(null);
  }

  function print(versions: VersionLabel[], includeKeys: boolean) {
    if (!result) return;
    const html = buildVersionPrintHtml(result, { versions, includeKeys });
    const win = window.open("", "_blank");
    if (!win) {
      setError("The print window was blocked — allow pop-ups for this site, then try again.");
      return;
    }
    win.document.write(html);
    win.document.close();
    win.focus();
    win.print();
  }

  async function assignToPeriods() {
    if (!result || busy || stale) return;
    if (plan.length === 0) {
      setError("Pick at least one class period — versions alternate A, B, A, B down your picks.");
      return;
    }
    setBusy(true);
    setError(null);
    setMessage(null);
    const done: string[] = [];
    const failed: string[] = [];
    for (const { period, label } of plan) {
      const versionDoc = label === "A" ? result.versionA : result.versionB;
      const encoded = encodeAssignmentDescription(versionDoc);
      const periodLabel = `${period.period} · ${period.class_name}`;
      if (encoded.length > MAX_ENCODED_ASSIGNMENT_CHARS) {
        failed.push(`${periodLabel} (Version ${label}: too large to save — shrink diagram images)`);
        continue;
      }
      const task = await createSchoolTask(
        {
          school_id: schoolId,
          created_by: userId,
          title: versionDoc.title,
          description: encoded,
          class_name: periodLabel,
          due_date: dueDate || null,
          hint_only: hintOnly,
          guide_id: null,
          calculator_permission: "full",
        },
        token
      );
      if (task) done.push(`${periodLabel} → Version ${label}`);
      else failed.push(`${periodLabel} (Version ${label}: save failed)`);
    }
    if (done.length > 0) {
      setAssignedSeed(result.seed);
      setMessage(
        `Assigned: ${done.join("; ")}${dueDate ? `, due ${dueDate}` : ""}.` +
          (failed.length > 0 ? ` Not assigned: ${failed.join("; ")}.` : "")
      );
    } else {
      setError(`Nothing was assigned: ${failed.join("; ")}. Students will not see these versions yet — try again or print the PDFs.`);
    }
    setBusy(false);
  }

  const swappedCount = result?.transforms.filter((t) => t.numericSwapped).length ?? 0;

  return (
    <section className="space-y-3 rounded-2xl border border-indigo-200 bg-indigo-50/60 p-4 dark:border-indigo-900 dark:bg-indigo-950/40">
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="font-bold text-ink-900 dark:text-white">Version A / Version B</h3>
          <p className="text-sm text-ink-600 dark:text-ink-300">
            One click makes two equivalent versions — scrambled question and answer order,
            and in Version B the numbers are swapped (with answers recomputed) wherever
            that can be validated. Questions that can&apos;t be recomputed safely keep
            their exact wording. Preview both, then assign alternating A/B to your class
            periods or print them.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setReshuffles(0);
            build(0);
          }}
          className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white"
        >
          {result ? "Rebuild Version A & B" : "Create Version A & B"}
        </button>
        {result && (
          <button
            type="button"
            onClick={() => {
              const next = reshuffles + 1;
              setReshuffles(next);
              build(next);
            }}
            className="rounded-lg border border-ink-300 bg-white px-3 py-2 text-sm font-bold dark:border-ink-600 dark:bg-ink-800"
          >
            Re-scramble
          </button>
        )}
      </div>

      {error && (
        <p className="rounded-xl bg-red-50 px-3 py-2 text-sm font-semibold text-red-800 dark:bg-red-950 dark:text-red-200">
          {error}
        </p>
      )}
      {message && (
        <p className="rounded-xl bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
          {message}
        </p>
      )}
      {stale && (
        <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-800 dark:bg-amber-950 dark:text-amber-200">
          You edited the assignment after building these versions — rebuild before
          assigning or printing so students get your latest questions.
        </p>
      )}

      {result && (
        <>
          <p className="text-sm text-ink-700 dark:text-ink-200">
            {result.equivalence.ok
              ? `Equivalence check passed: both versions cover the same ${doc.questions.length} questions. `
              : `Equivalence check found problems: ${result.equivalence.problems.join("; ")}. `}
            {swappedCount} of {doc.questions.length} question
            {doc.questions.length === 1 ? "" : "s"} got validated number swaps in
            Version B; the rest are scramble-only.
          </p>

          {/* Side-by-side teacher preview */}
          <div className="grid gap-3 lg:grid-cols-2">
            {(["A", "B"] as const).map((label) => {
              const version = label === "A" ? result.versionA : result.versionB;
              const key = label === "A" ? result.keyA : result.keyB;
              return (
                <div
                  key={label}
                  className="rounded-xl border border-ink-200 bg-white p-3 dark:border-ink-700 dark:bg-ink-800"
                >
                  <h4 className="font-bold text-ink-900 dark:text-white">
                    {version.title}
                  </h4>
                  <ol className="mt-2 space-y-3">
                    {version.questions.map((q, i) => (
                      <PreviewQuestion
                        key={q.id}
                        q={q}
                        position={i + 1}
                        swapped={
                          label === "B" &&
                          (result.transforms.find((t) => t.sourceQuestionId === q.id)
                            ?.numericSwapped ??
                            false)
                        }
                      />
                    ))}
                  </ol>
                  {showKeys && (
                    <div className="mt-3 border-t border-ink-200 pt-2 dark:border-ink-700">
                      <h5 className="text-xs font-bold uppercase tracking-wide text-ink-500 dark:text-ink-400">
                        Answer key — Version {label}
                      </h5>
                      <ol className="mt-1 space-y-1 text-sm text-ink-800 dark:text-ink-100">
                        {key.map((entry) => (
                          <li key={entry.sourceQuestionId}>
                            <strong>{entry.position}.</strong> {entry.answer}
                          </li>
                        ))}
                      </ol>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <details className="text-sm text-ink-700 dark:text-ink-200">
            <summary className="cursor-pointer font-bold">
              What changed in Version B, question by question
            </summary>
            <ul className="mt-1 list-disc space-y-1 pl-5">
              {doc.questions.map((q, i) => {
                const t = result.transforms.find((x) => x.sourceQuestionId === q.id);
                return (
                  <li key={q.id}>
                    Original Q{i + 1}: {t?.note}
                  </li>
                );
              })}
            </ul>
          </details>

          {/* Assign alternating A/B to periods */}
          <div className="rounded-xl border border-ink-200 bg-white p-3 dark:border-ink-700 dark:bg-ink-800">
            <h4 className="font-bold text-ink-900 dark:text-white">
              Assign to class periods (alternating A / B)
            </h4>
            {periods.length === 0 ? (
              <p className="mt-1 text-sm text-ink-600 dark:text-ink-300">
                No class periods are set up for this school yet, so versions can&apos;t be
                assigned per period — print the PDFs instead.
              </p>
            ) : (
              <>
                <div className="mt-2 flex flex-wrap gap-2">
                  {periods.map((p) => {
                    const checked = selectedPeriodIds.includes(p.id);
                    const assignedLabel = planLabelByPeriod.get(p.id);
                    return (
                      <label
                        key={p.id}
                        className={`flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 text-sm font-semibold ${
                          checked
                            ? "border-indigo-500 bg-indigo-50 dark:bg-indigo-950"
                            : "border-ink-300 dark:border-ink-600"
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setSelectedPeriodIds((prev) =>
                              e.target.checked
                                ? [...prev, p.id]
                                : prev.filter((id) => id !== p.id)
                            )
                          }
                        />
                        {p.period} · {p.class_name}
                        {checked && assignedLabel && (
                          <span className="rounded bg-indigo-600 px-1.5 py-0.5 text-xs font-bold text-white">
                            {assignedLabel}
                          </span>
                        )}
                      </label>
                    );
                  })}
                </div>
                <p className="mt-1 text-xs text-ink-500 dark:text-ink-400">
                  Periods get versions in the order listed: first pick A, second B, third
                  A… Each period sees only its own version.
                </p>
              </>
            )}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busy || stale || plan.length === 0 || assignedSeed === result.seed}
                onClick={() => void assignToPeriods()}
                className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
              >
                {busy
                  ? "Assigning…"
                  : assignedSeed === result.seed
                    ? "Assigned ✓ (re-scramble to assign a fresh pair)"
                    : `Assign ${plan.length || ""} period${plan.length === 1 ? "" : "s"} alternating A/B`}
              </button>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={showKeys}
                  onChange={(e) => setShowKeys(e.target.checked)}
                />
                Show answer keys in preview
              </label>
            </div>
          </div>

          {/* Print / PDF */}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={stale}
              onClick={() => print(["A"], false)}
              className="rounded-lg border border-ink-300 bg-white px-3 py-2 text-sm font-bold disabled:opacity-50 dark:border-ink-600 dark:bg-ink-800"
            >
              Print Version A PDF
            </button>
            <button
              type="button"
              disabled={stale}
              onClick={() => print(["B"], false)}
              className="rounded-lg border border-ink-300 bg-white px-3 py-2 text-sm font-bold disabled:opacity-50 dark:border-ink-600 dark:bg-ink-800"
            >
              Print Version B PDF
            </button>
            <button
              type="button"
              disabled={stale}
              onClick={() => print(["A", "B"], true)}
              className="rounded-lg border border-ink-300 bg-white px-3 py-2 text-sm font-bold disabled:opacity-50 dark:border-ink-600 dark:bg-ink-800"
            >
              Print both + answer keys
            </button>
          </div>
          <p className="text-xs text-ink-500 dark:text-ink-400">
            Study Mode is not started for version assignments — assign the regular
            version if you need the lock, or print these for a paper quiz.
          </p>
        </>
      )}
    </section>
  );
}

function PreviewQuestion({
  q,
  position,
  swapped,
}: {
  q: AssignmentQuestion;
  position: number;
  swapped: boolean;
}) {
  return (
    <li className="rounded-lg border border-ink-100 p-2.5 dark:border-ink-700">
      <p className="text-sm font-semibold text-ink-900 dark:text-white">
        {position}. {q.prompt}
        {swapped && (
          <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-bold text-amber-800 dark:bg-amber-950 dark:text-amber-200">
            numbers swapped
          </span>
        )}
      </p>
      {q.type === "multiple-choice" && (
        <ol className="mt-1 space-y-0.5 text-sm text-ink-700 dark:text-ink-200">
          {q.options.map((opt, oi) => (
            <li
              key={oi}
              className={
                q.correctOption === oi
                  ? "font-bold text-emerald-700 dark:text-emerald-300"
                  : undefined
              }
            >
              {"ABCD"[oi]}. {opt}
              {q.correctOption === oi ? " ✓" : ""}
            </li>
          ))}
        </ol>
      )}
      {q.type === "multi-part" && (
        <ol className="mt-1 space-y-0.5 text-sm text-ink-700 dark:text-ink-200">
          {q.parts
            .filter((p) => p.trim())
            .map((p, pi) => (
              <li key={pi}>
                {"abc"[pi]}) {p}
              </li>
            ))}
        </ol>
      )}
      {q.type === "matching" && (
        <ul className="mt-1 space-y-0.5 text-sm text-ink-700 dark:text-ink-200">
          {q.pairs.map((p, pi) => (
            <li key={pi}>
              {p.left} → {p.right}
            </li>
          ))}
        </ul>
      )}
      {q.type === "diagram" && q.imageDataUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={q.imageDataUrl}
          alt={q.imageName ?? `Diagram for question ${position}`}
          className="mt-1 max-h-40 max-w-full rounded-lg border border-ink-200 dark:border-ink-700"
        />
      )}
    </li>
  );
}
