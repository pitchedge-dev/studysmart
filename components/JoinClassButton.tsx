"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { GraduationCap, Loader2, Plus } from "lucide-react";
import { authedFetch } from "@/lib/authedFetch";
import { normalizeClassCode } from "@/lib/classCodes";

/**
 * Join Class (Wave 8, Dec 6 2026 — Worker C). Rendered inside the
 * My Tasks section, school students only.
 *
 * A big "Join Class" button opens a dialog: the student types the
 * Class Code their teacher gave them (e.g. ALGEBRA-P2) and joins —
 * POST /api/classes/join { code }. On success the panel says
 * "You're in {Class Name}!" and the joined-classes list below
 * refreshes. On failure the server's reason is shown verbatim
 * ("No class uses that code yet — check it with your teacher.",
 * "You're already in that class."). Students can join multiple
 * classes; the list shows every class they are in.
 *
 * Per-class assigned-task counts are deliberately NOT shown:
 * school_tasks carries only a free-text class_name, no
 * class_code_id link to a class_codes row, so matching a task to a
 * joined class by name equality would be a guess, not a real link.
 * A count appears only once tasks carry that link — until then the
 * list shows the class name + code honestly, with no invented
 * number.
 */

export type JoinedClass = {
  id: string;
  code: string;
  name: string;
  schoolName: string | null;
  joinedAt: string | null;
};

export default function JoinClassButton({
  initialCode,
  onInitialCodeConsumed,
}: {
  /**
   * Wave 34 Job E — a class code from a scanned QR (`/?section=
   * tasks&classCode=ALGEBRA-P2`): the dialog opens pre-filled with
   * it. The student still taps Join themselves — a scan never
   * auto-joins, and the join route still checks the school
   * membership. Consumed once per mount; onInitialCodeConsumed
   * fires when it is consumed so the parent can clear the code
   * and never re-open the dialog on a later visit to Tasks.
   */
  initialCode?: string | null;
  onInitialCodeConsumed?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [classes, setClasses] = useState<JoinedClass[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const initialConsumed = useRef(false);

  useEffect(() => {
    if (initialConsumed.current) return;
    const normalized = initialCode ? normalizeClassCode(initialCode) : null;
    if (!normalized) return;
    initialConsumed.current = true;
    setCode(normalized);
    setOpen(true);
    onInitialCodeConsumed?.();
  }, [initialCode, onInitialCodeConsumed]);

  const loadMine = useCallback(async () => {
    setListError(null);
    try {
      const res = await authedFetch("/api/classes/mine");
      const data = (await res.json()) as {
        ok?: boolean;
        classes?: JoinedClass[];
        error?: string;
      };
      if (!res.ok || data.ok !== true || !Array.isArray(data.classes)) {
        setClasses([]);
        setListError(
          typeof data.error === "string" && data.error
            ? data.error
            : "Could not load your classes right now — try reloading the page.",
        );
        return;
      }
      setClasses(data.classes);
    } catch {
      setClasses([]);
      setListError(
        "Could not load your classes right now — try reloading the page.",
      );
    }
  }, []);

  useEffect(() => {
    void loadMine();
  }, [loadMine]);

  async function join() {
    if (busy) return;
    const normalized = normalizeClassCode(code);
    if (!normalized) {
      setNotice(
        "That code doesn't look right — Class Codes are 3–24 letters, numbers and hyphens (e.g. ALGEBRA-P2).",
      );
      return;
    }
    setNotice(null);
    setBusy(true);
    try {
      const res = await authedFetch("/api/classes/join", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: normalized }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        className?: string;
        classCode?: string;
        reason?: string;
        error?: string;
      };
      setBusy(false);
      if (res.ok && data.ok === true) {
        setNotice(
          `You're in ${typeof data.className === "string" && data.className ? data.className : normalized}!`,
        );
        setCode("");
        setOpen(false);
        await loadMine();
        return;
      }
      // Failure: show the server's reason verbatim — it is the
      // honest answer ("No class uses that code yet…",
      // "You're already in that class.").
      setNotice(
        typeof data.reason === "string" && data.reason
          ? data.reason
          : typeof data.error === "string" && data.error
            ? data.error
            : "Could not join that class — try again.",
      );
    } catch {
      setBusy(false);
      setNotice("Could not reach StudySMART to join that class — try again.");
    }
  }

  return (
    <div className="rounded-2xl border border-ink-200 bg-white p-4 shadow-sm dark:border-ink-700 dark:bg-ink-800">
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => {
            setOpen((v) => !v);
            setNotice(null);
          }}
          className="btn-primary px-5 py-3 text-base"
        >
          <Plus className="h-5 w-5" /> Join Class
        </button>
        <p className="text-sm text-ink-500 dark:text-ink-400">
          Enter the Class Code your teacher gave you to join their class.
        </p>
      </div>

      {open && (
        <div
          role="dialog"
          aria-label="Join a class"
          className="mt-4 rounded-xl border border-ink-200 bg-ink-50/60 p-3 dark:border-ink-700 dark:bg-ink-900/40"
        >
          <label
            htmlFor="join-class-code"
            className="text-sm font-bold text-ink-900 dark:text-white"
          >
            Enter your teacher&apos;s Class Code — e.g. ALGEBRA-P2
          </label>
          <div className="mt-2 flex flex-wrap gap-2">
            <input
              id="join-class-code"
              type="text"
              value={code}
              autoCapitalize="characters"
              autoCorrect="off"
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setCode(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void join();
                }
              }}
              placeholder="ALGEBRA-P2"
              className="input min-w-44 flex-1 uppercase"
            />
            <button
              type="button"
              onClick={() => void join()}
              disabled={busy}
              className="btn-primary px-5 py-2.5"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              Join
            </button>
          </div>
        </div>
      )}

      {notice && (
        <p role="status" className="mt-3 text-sm font-semibold text-ink-700 dark:text-ink-200">
          {notice}
        </p>
      )}

      <div className="mt-4">
        <p className="text-[11px] font-extrabold uppercase tracking-wider text-ink-400">
          Your classes
        </p>
        {classes === null && !listError && (
          <p className="mt-2 text-sm text-ink-500">Loading your classes…</p>
        )}
        {listError && (
          <p role="alert" className="mt-2 text-sm font-semibold text-rose-700">
            {listError}
          </p>
        )}
        {classes !== null && classes.length === 0 && !listError && (
          <p className="mt-2 text-sm text-ink-500 dark:text-ink-400">
            You haven&apos;t joined a class yet — enter your teacher&apos;s Class
            Code above.
          </p>
        )}
        {classes !== null && classes.length > 0 && (
          <ul className="mt-2 space-y-2">
            {classes.map((c) => (
              <li
                key={c.id}
                className="flex items-center gap-2.5 rounded-xl border border-ink-100 bg-white px-3 py-2.5 dark:border-ink-700 dark:bg-ink-800"
              >
                <GraduationCap className="h-4 w-4 shrink-0 text-indigo-600" aria-hidden />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-bold text-ink-900 dark:text-white">
                    {c.name}
                  </span>
                  <span className="block text-xs font-medium text-ink-500 dark:text-ink-400">
                    Code: {c.code}
                    {c.schoolName ? ` · ${c.schoolName}` : ""}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
