"use client";

import { useEffect, useRef, useState } from "react";
import {
  BookOpen,
  Brain,
  CheckCircle2,
  Loader2,
  Mic,
  Pin,
  Sparkles,
  Volume2,
  VolumeX,
  XCircle,
} from "lucide-react";
import type { GenerateResult } from "@/app/page";
import type { AgeTierId } from "@/lib/ageTier";
import { authedFetch } from "@/lib/authedFetch";
import { getSupabase } from "@/lib/supabase";
import { recordStudentMetric } from "@/lib/schoolSupabase";
import {
  brainDumpConceptsForGuide,
  latestBrainDumpGrade,
  loadBrainDumpGrades,
  saveBrainDumpGrade,
  type BrainDumpGradeEntry,
} from "@/lib/brainDump";
import {
  naturalVoiceSettings,
  pickBestVoice,
  SPEECH_PAUSE_BETWEEN_SENTENCES_MS,
  splitNarrationForSpeech,
} from "@/lib/explainerVoice";
import { playNaturalVoice, stopNaturalVoice } from "@/lib/naturalVoice";
import { humanizeNarration } from "@/lib/videoExplainer";
import { announceReviewMilestone } from "@/lib/reviews";
import {
  blindSpotsFromGrade,
  loadBlindSpots,
  loadBlindSpotsMerged,
  saveBlindSpots,
  type BlindSpot,
} from "@/lib/studySignals";
import { PocketCramSheetButton } from "./PocketCramSheet";

/**
 * In-guide slots, part 1 (Dec 1–3 mega-spec, item 19) — the top bar
 * and the notes-section tools, rendered at the top of GuideView.
 *
 * Reading Themes: Dark / Sepia / OpenDyslexic — applied to the guide
 * container (#guide-root) via a data-reading-theme attribute (CSS in
 * app/globals.css). OpenDyslexic uses a dyslexia-friendly system font
 * stack — the licensed OpenDyslexic font is not bundled, and the label
 * says so.
 *
 * Pin-to-Top bar: pin any concept to a bar that stays at the top of
 * the guide (saved per guide in localStorage).
 *
 * Audio "Commute Cram" player: reads the guide summary + key terms
 * aloud with the browser's built-in speech (Web Speech API) — not an
 * AI voice, and labelled as such. Needs no key and no network.
 *
 * 30-Second Confidence Pulse Check: a 1–5 confidence rating for the
 * guide, stored per guide in localStorage.
 *
 * 60-Second Brain Dump: a 60-second timer + free-write box — dump
 * everything you remember, then check it against the guide.
 *
 * THE one Brain Dump (Dec 5, job 5 — merged): GuideSlots and
 * GuideExtras used to carry two separate copies. There is now one
 * implementation, exported below as BrainDump, and it writes every
 * saved dump to the same localStorage key GuideExtras' readiness
 * meter reads (`studysmart-guide-extras:<guideKey>:brain-dumps`) —
 * so a dump written here lifts the Test Readiness score, and a dump
 * written in GuideExtras shows up here too. GuideExtras still has
 * its own copy inline (that file is outside this job's file list);
 * swapping it to <BrainDump> is a ~10-line change for the parent.
 */

export type ReadingTheme = "default" | "dark" | "sepia" | "dyslexic";

const THEME_LABELS: Array<{ id: ReadingTheme; label: string }> = [
  { id: "default", label: "Default" },
  { id: "dark", label: "Dark" },
  { id: "sepia", label: "Sepia" },
  { id: "dyslexic", label: "OpenDyslexic" },
];

/**
 * The ONE 60-Second Brain Dump (Dec 5, job 5 — merged from the two
 * copies that lived in GuideSlots and GuideExtras).
 *
 * A 60-second timer + free-write box: dump everything remembered
 * about the guide from memory, no peeking. When the timer ends (or
 * the student taps Save), the dump is stored in the readiness
 * meter's key (`studysmart-guide-extras:<guideKey>:brain-dumps`,
 * capped at 3 counting toward readiness — see lib/readiness.ts),
 * so it feeds the Test Readiness score wherever the meter renders.
 * A `studysmart:brain-dump-saved` window event is fired so a
 * mounted meter can refresh live.
 *
 * OPT-IN AI GRADE (Dec 5, Wave 2, Worker A): once a dump is saved
 * AND the parent passes the guide's `concepts` (title + definition
 * from result.modules), an opt-in "Check my dump (AI)" button
 * appears — clearly labelled as an AI check, never automatic.
 * It sends the LATEST saved dump to POST /api/brain-dump-grade,
 * which grades it ONLY against those supplied concepts (never
 * invented facts): 90–100 nearly every key concept covered in
 * plain words with nothing wrong; 70–89 core ideas right with a
 * small gap; 40–69 partly right with real gaps; 0–39 mostly wrong
 * or empty. On a real grade the score is saved locally
 * (lib/brainDump.ts, latest per guide) and synced to Supabase via
 * recordStudentMetric("brain_dump_accuracy", …) when signed in,
 * so the teacher tracker shows a real number instead of
 * "not measured". Signed out, only the local save happens.
 * Re-grading replaces the stored grade for that guide.
 *
 * HONESTY: on ANY failure — no concepts, empty/short dump,
 * provider failure, moderation hold, or a malformed grade — the
 * UI shows "not measured" and NO score is written anywhere.
 * Where a mount cannot supply concepts, the button simply does
 * not appear there (never a fake grade).
 */
export type BrainDumpGradeResult = {
  score: number;
  keyPointsCovered: string[];
  missingPoints: string[];
  misconceptions: string[];
  feedback: string;
};

export type BrainDumpConcept = {
  title: string;
  definition?: string;
};

export function BrainDump({
  guideKey,
  concepts,
  ageTier,
  guideTitle,
  standalone = false,
}: {
  guideKey: string | null;
  /** Key concepts of this guide (title + definition, from
   *  result.modules). Without these the AI check button is hidden. */
  concepts?: BrainDumpConcept[];
  /** Student's age/grade tier — the grading API adapts tone. */
  ageTier?: AgeTierId;
  guideTitle?: string;
  /** Wave 112: mounted on the standalone Brain Dump screen (typed
   *  topic, no guide) instead of inside a guide. The host screen
   *  supplies the heading/card, and the copy stops referring to
   *  "the guide above" / readiness — there is no guide, so there
   *  is no AI check here either (it grades against a guide's key
   *  concepts; concepts are never invented to fill the gap). */
  standalone?: boolean;
}) {
  const storageKey = `studysmart-guide-extras:${guideKey ?? "session"}:brain-dumps`;
  const [dumps, setDumps] = useState<string[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      const parsed = JSON.parse(window.localStorage.getItem(storageKey) ?? "[]");
      return Array.isArray(parsed) ? (parsed as string[]) : [];
    } catch {
      return [];
    }
  });
  const [dumpText, setDumpText] = useState("");
  const dumpTextRef = useRef("");
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const [running, setRunning] = useState(false);
  const [dumpDone, setDumpDone] = useState(false);
  const [savedThisRun, setSavedThisRun] = useState(false);

  // --- Opt-in AI grade (Dec 5, Wave 2) ---------------------------------
  /** Signed-in identity for the teacher tracker (null signed out —
   *  the grade is still saved on this device either way). */
  const [userId, setUserId] = useState<string | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [sessionReady, setSessionReady] = useState(false);
  const [grading, setGrading] = useState(false);
  const [gradeResult, setGradeResult] = useState<BrainDumpGradeResult | null>(null);
  /** Failure reason — the UI always pairs this with "not measured"
   *  and writes no score anywhere. */
  const [gradeError, setGradeError] = useState<string | null>(null);
  const [storedGrade, setStoredGrade] = useState<BrainDumpGradeEntry | null>(null);
  /** Wave 43 Job E — the yellow blind spots from the latest graded
   *  dump, persisted per (account, guide) so the Graded Final Test
   *  can weight its toughest questions toward them. */
  const [storedBlindSpots, setStoredBlindSpots] = useState<BlindSpot[]>([]);

  useEffect(() => {
    (async () => {
      const sb = getSupabase();
      if (sb) {
        const { data } = await sb.auth.getSession();
        const user = data.session?.user ?? null;
        if (user) {
          setUserId(user.id);
          setAccessToken(data.session?.access_token ?? null);
        }
      }
      setSessionReady(true);
    })();
  }, []);

  // The last graded score for this guide (if any), so a returning
  // student still sees their last real check.
  useEffect(() => {
    if (!sessionReady) return;
    const key = guideKey ?? "session";
    const entries = loadBrainDumpGrades(userId).filter((e) => e.guideKey === key);
    setStoredGrade(latestBrainDumpGrade(entries));
    setStoredBlindSpots(loadBlindSpots(userId, key));
    void loadBlindSpotsMerged(userId, key).then(setStoredBlindSpots);
  }, [sessionReady, userId, guideKey]);

  // A dump saved by the OTHER BrainDump mount (same key, same
  // "studysmart:brain-dump-saved" event) refreshes this mount's
  // list too, so the AI check always grades the latest dump.
  useEffect(() => {
    const reload = () => {
      try {
        const parsed = JSON.parse(window.localStorage.getItem(storageKey) ?? "[]");
        if (Array.isArray(parsed)) setDumps(parsed as string[]);
      } catch {
        // Keep the current list — the dump just won't refresh here.
      }
    };
    window.addEventListener("studysmart:brain-dump-saved", reload);
    return () => window.removeEventListener("studysmart:brain-dump-saved", reload);
  }, [storageKey]);

  // Wave 112: the key can change under a live mount — on the
  // standalone screen every keystroke in the topic box re-slugs it,
  // and in a guide the student can open a different guide. The
  // saved-dump list (and any grade on screen) must follow the key,
  // or the student sees the previous topic's/guide's dumps and a
  // save would append to a list that was never theirs. Text being
  // written is deliberately kept: editing the topic mid-dump must
  // not eat the dump.
  useEffect(() => {
    try {
      const parsed = JSON.parse(window.localStorage.getItem(storageKey) ?? "[]");
      setDumps(
        Array.isArray(parsed)
          ? parsed.filter((d): d is string => typeof d === "string")
          : []
      );
    } catch {
      setDumps([]);
    }
    setGradeResult(null);
    setGradeError(null);
  }, [storageKey]);

  /** The latest saved dump, read from storage at click time. */
  function latestSavedDump(): string | null {
    try {
      const parsed = JSON.parse(window.localStorage.getItem(storageKey) ?? "[]");
      if (Array.isArray(parsed) && parsed.length > 0) {
        const last = parsed[parsed.length - 1];
        return typeof last === "string" ? last : null;
      }
    } catch {
      // Fall through to the in-memory list.
    }
    return dumps.length > 0 ? dumps[dumps.length - 1] : null;
  }

  const usableConcepts = (concepts ?? [])
    .filter((c) => c.title.trim().length > 0)
    .slice(0, 12);
  const canGrade = dumps.length > 0 && usableConcepts.length > 0;

  async function gradeDump() {
    if (grading) return;
    const dumpText = latestSavedDump();
    if (!dumpText || dumpText.trim().length < 10 || usableConcepts.length === 0) {
      setGradeError("Write and save a brain dump first — at least a sentence or two.");
      return;
    }
    setGradeError(null);
    setGradeResult(null);
    setGrading(true);
    try {
      const res = await authedFetch("/api/brain-dump-grade", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          guideTitle: guideTitle ?? "",
          concepts: usableConcepts,
          dumpText,
          ageTier,
        }),
      });
      const data = await res.json();
      if (!res.ok)
        throw new Error(data.error || "Could not grade your brain dump.");
      const r = data.result as BrainDumpGradeResult;
      // Never trust a malformed grade: a score outside 0–100 (or
      // not an integer) is treated as a failure, not a number.
      if (
        typeof r?.score !== "number" ||
        !Number.isInteger(r.score) ||
        r.score < 0 ||
        r.score > 100
      ) {
        throw new Error("The grade came back in a bad shape — nothing was recorded.");
      }
      setGradeResult(r);
      // Persist the graded score (Dec 5, Wave 2): locally so it
      // survives refresh, and best-effort to Supabase so the
      // teacher tracker can show a real Brain Dump % instead of
      // "not measured". Signed out, only the local save happens.
      // Re-grading replaces the stored grade for this guide.
      const entry: BrainDumpGradeEntry = {
        guideKey: guideKey ?? "session",
        ...(guideTitle ? { guideTitle } : {}),
        score: r.score,
        recordedAt: new Date().toISOString(),
      };
      saveBrainDumpGrade(userId, entry);
      setStoredGrade(entry);
      // Wave 43 Job E — persist the yellow blind spots (missing
      // points + misconceptions) from THIS grade, replacing any
      // older set. A grade with no misses clears them honestly.
      // The final test weights its toughest questions toward these.
      const spots = blindSpotsFromGrade(r, entry.recordedAt);
      saveBlindSpots(userId, guideKey ?? "session", spots);
      setStoredBlindSpots(spots);
      if (userId) {
        void recordStudentMetric(userId, "brain_dump_accuracy", r.score, accessToken);
      }
    } catch (e) {
      setGradeError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setGrading(false);
    }
  }

  // One-second countdown while running; at 0 the run ends and what
  // was written is saved automatically (if anything was written).
  useEffect(() => {
    if (!running) return;
    if (secondsLeft === null || secondsLeft <= 0) {
      setRunning(false);
      setDumpDone(true);
      return;
    }
    const id = window.setTimeout(
      () => setSecondsLeft((s) => (s === null ? null : s - 1)),
      1000
    );
    return () => window.clearTimeout(id);
  }, [running, secondsLeft]);

  /** Append one dump to this guide's stored list and return the new
   *  list. The write is synchronous — NOT inside a setDumps updater,
   *  which React runs later — so the "studysmart:brain-dump-saved"
   *  event dispatched right after it is read by the other BrainDump
   *  mount (and the readiness meter) from storage that already has
   *  the new dump. The old updater form wrote after the event fired,
   *  so the sibling mount re-read the stale list and its grade
   *  button / readiness count stayed behind until a remount. */
  function appendDumpToStorage(text: string): string[] {
    let prev: string[] = [];
    try {
      const parsed = JSON.parse(window.localStorage.getItem(storageKey) ?? "[]");
      if (Array.isArray(parsed))
        prev = parsed.filter((d): d is string => typeof d === "string");
    } catch {
      // Unreadable storage — start fresh; the setItem below will
      // most likely fail too, and the dump just won't persist.
    }
    const next = [...prev, text];
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // Storage unavailable — the dump just won't persist.
    }
    return next;
  }

  function announceDumpSaved(count: number) {
    try {
      window.dispatchEvent(
        new CustomEvent("studysmart:brain-dump-saved", {
          detail: { guideKey, count },
        })
      );
    } catch {
      // Event dispatch never blocks the dump.
    }
  }

  /** Save one dump's text (already known non-empty by the caller):
   *  to storage, to this mount's list, and announced to the other
   *  mount. Returns the new list. */
  function saveDumpText(text: string): string[] {
    const next = appendDumpToStorage(text.trim());
    setDumps(next);
    announceDumpSaved(next.length);
    // Wave 38 Job B — a saved 60-Second Brain Dump is a review
    // milestone. The host asks once per account, ever, after a
    // delay; announcing here (dump finished + saved) can never
    // interrupt the dump itself.
    announceReviewMilestone("brain-dump");
    return next;
  }

  useEffect(() => {
    if (!dumpDone || savedThisRun) return;
    const text = dumpTextRef.current.trim();
    if (!text) return;
    setSavedThisRun(true);
    saveDumpText(text);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dumpDone, savedThisRun, storageKey]);

  function startDump() {
    setDumpText("");
    dumpTextRef.current = "";
    setDumpDone(false);
    setSavedThisRun(false);
    setSecondsLeft(60);
    setRunning(true);
  }

  function saveNow() {
    const text = dumpText.trim();
    if (!text) return;
    setSavedThisRun(true);
    setDumpDone(true);
    setRunning(false);
    setSecondsLeft(0);
    saveDumpText(text);
  }

  const wordCount = dumpText.trim().split(/\s+/).filter(Boolean).length;

  return (
    <div className={standalone ? "" : "card p-4 sm:p-5"}>
      {!standalone && (
        <h3 className="flex items-center gap-2 text-sm font-bold tracking-tight text-ink-900">
          <Brain className="h-4 w-4 text-brand-600" /> 60-second brain dump
        </h3>
      )}
      <p className="mt-1 text-xs leading-relaxed text-ink-400">
        {standalone ? (
          <>
            {guideTitle
              ? `Everything you remember about ${guideTitle}, from memory, in 60 seconds. Then check your notes — the gaps are what to study next. `
              : "Everything you remember about your topic, from memory, in 60 seconds. Then check your notes — the gaps are what to study next. "}
            {dumps.length} dump{dumps.length === 1 ? "" : "s"} saved
            {guideTitle ? " for this topic" : ""} on this device.
          </>
        ) : (
          <>
            Before you look at the guide again: write down everything you remember about this topic in 60 seconds. Then
            compare what you wrote with the guide — the gaps are what to study next. {dumps.length} dump
            {dumps.length === 1 ? "" : "s"} saved so far (each one lifts your readiness).
          </>
        )}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={startDump}
          className="btn-primary px-3 py-1.5 text-sm"
          disabled={running}
        >
          {secondsLeft === null ? "Start the 60-second dump" : dumpDone ? "Dump again" : `${secondsLeft}s left — keep writing`}
        </button>
        {running && <span className="text-sm font-bold">{secondsLeft}s</span>}
        {dumpDone && (
          <span className="text-sm font-semibold text-ink-700">
            Time! You wrote {wordCount} word{wordCount === 1 ? "" : "s"}
            {savedThisRun
              ? " — saved."
              : standalone
                ? " — now check them against your notes."
                : " — now check them against the guide above."}
          </span>
        )}
      </div>
      {secondsLeft !== null && (
        <textarea
          value={dumpText}
          onChange={(e) => {
            setDumpText(e.target.value);
            dumpTextRef.current = e.target.value;
          }}
          rows={4}
          className="input mt-3 w-full"
          placeholder="Everything you remember, no peeking…"
          aria-label="Brain dump — everything you remember about this topic"
        />
      )}
      {secondsLeft !== null && !savedThisRun && (
        <button
          type="button"
          className="btn-secondary btn-sm mt-2"
          disabled={!dumpText.trim()}
          onClick={saveNow}
        >
          Save this dump
        </button>
      )}
      {dumps.length > 0 && (
        <ul className="mt-2 space-y-1 text-xs text-ink-500">
          {dumps.slice(-3).map((d, i) => (
            <li key={i} className="rounded-lg bg-ink-50 px-2 py-1 dark:bg-ink-800">
              &ldquo;{d.slice(0, 120)}{d.length > 120 ? "…" : ""}&rdquo;
            </li>
          ))}
        </ul>
      )}

      {/* Opt-in AI check (Dec 5, Wave 2): only when a dump is saved
          AND the guide's concepts are available — otherwise the
          button simply does not appear. Never automatic. */}
      {canGrade && (
        <div className="mt-3">
          <button
            type="button"
            onClick={gradeDump}
            disabled={grading}
            className="btn-secondary btn-sm"
          >
            {grading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" /> Checking your dump…
              </>
            ) : (
              <>
                <Sparkles className="h-4 w-4" /> Check my dump (AI)
              </>
            )}
          </button>
          <p className="mt-1 text-xs text-ink-400">
            An AI check against this guide&apos;s key concepts — it scores how much of the guide your dump actually
            covered.
          </p>
          {storedGrade && !gradeResult && !gradeError && (
            <p className="mt-1 text-xs font-semibold text-ink-600">
              Last AI check for this guide: {storedGrade.score}/100
            </p>
          )}
          {!gradeResult && storedBlindSpots.length > 0 && (
            <div className="mt-2">
              <p className="text-xs font-extrabold uppercase tracking-wide text-amber-600">
                Your yellow blind spots from the last check
              </p>
              <ul className="mt-1 space-y-1">
                {storedBlindSpots.map((spot, i) => (
                  <li key={i} className="text-sm leading-relaxed text-ink-600">
                    •{" "}
                    <mark className="rounded bg-yellow-200 px-1 text-ink-900 dark:bg-yellow-500/40">
                      {spot.concept}
                    </mark>
                  </li>
                ))}
              </ul>
              <p className="mt-1 text-xs text-ink-400">
                Your Graded Final Test aims its toughest questions at these.
              </p>
            </div>
          )}
        </div>
      )}

      {/* No concepts at all for this guide: the button stays hidden
          (never a fake grade) — but say why in plain words instead of
          silently showing nothing. */}
      {dumps.length > 0 && usableConcepts.length === 0 && (
        <p className="mt-3 text-sm font-medium text-ink-600">
          {standalone ? (
            <>
              Your dump is saved on this device. There&apos;s no AI check
              here — it grades against a study guide&apos;s key concepts,
              so open the Brain Dump inside a guide for that. Compare this
              dump against your notes to find the gaps.
            </>
          ) : (
            <>
              Your dump is saved. This guide has no key concepts listed, so the AI check isn&apos;t available for it —
              compare your dump against the guide above instead.
            </>
          )}
        </p>
      )}

      {gradeError && (
        <p className="mt-3 text-sm font-medium text-ink-600">
          Brain dump accuracy: not measured — {gradeError}
        </p>
      )}

      {gradeResult && (
        <div className="mt-3 space-y-3">
          <div className="flex items-center gap-3">
            <span
              className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl text-base font-extrabold text-white ${
                gradeResult.score >= 90
                  ? "bg-emerald-500"
                  : gradeResult.score >= 70
                    ? "bg-emerald-500"
                    : gradeResult.score >= 40
                      ? "bg-amber-500"
                      : "bg-rose-500"
              }`}
            >
              {gradeResult.score}
            </span>
            <p className="text-sm leading-relaxed text-ink-600">
              {gradeResult.feedback}
            </p>
          </div>

          {gradeResult.keyPointsCovered.length > 0 && (
            <div>
              <p className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-emerald-600">
                <CheckCircle2 className="h-3.5 w-3.5" /> You covered
              </p>
              <ul className="mt-1 space-y-1">
                {gradeResult.keyPointsCovered.map((p, i) => (
                  <li key={i} className="text-sm leading-relaxed text-ink-600">
                    • {p}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {gradeResult.missingPoints.length > 0 && (
            <div>
              <p className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-amber-600">
                <BookOpen className="h-3.5 w-3.5" /> Missing — go back and learn these
              </p>
              <ul className="mt-1 space-y-1">
                {gradeResult.missingPoints.map((p, i) => (
                  <li key={i} className="text-sm leading-relaxed text-ink-600">
                    •{" "}
                    <mark className="rounded bg-yellow-200 px-1 text-ink-900 dark:bg-yellow-500/40">
                      {p}
                    </mark>
                  </li>
                ))}
              </ul>
              <p className="mt-1 text-xs text-ink-400">
                These yellow blind spots are saved — your Graded Final
                Test will aim its toughest questions at them.
              </p>
            </div>
          )}

          {gradeResult.misconceptions.length > 0 && (
            <div>
              <p className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-rose-600">
                <XCircle className="h-3.5 w-3.5" /> Not quite right
              </p>
              <ul className="mt-1 space-y-1">
                {gradeResult.misconceptions.map((p, i) => (
                  <li key={i} className="text-sm leading-relaxed text-ink-600">
                    • {p}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Pocket Cram Sheet (Wave 43 Job M): compiles ONLY the
              yellow blind spots above + the top 3 pinned formulas.
              Tiny isolated insertion — the button/sheet live in
              components/PocketCramSheet.tsx. */}
          <PocketCramSheetButton
            guideKey={guideKey}
            guideTitle={guideTitle}
            missingPoints={gradeResult.missingPoints}
            keyPointsCovered={gradeResult.keyPointsCovered}
            concepts={usableConcepts}
          />
        </div>
      )}
    </div>
  );
}

export default function GuideSlots({
  result,
  guideKey,
  ageTier,
  studyModeLocks,
}: {
  result: GenerateResult;
  guideKey: string | null;
  /** Student's age/grade tier — passed to the Brain Dump AI
   *  check below so the grade is worded for them. Optional:
   *  when absent, the check's authedFetch lets the route read
   *  the signed-in profile tier instead. */
  ageTier?: AgeTierId;
  /** Study Mode (Batch 4, B6): the teacher blocked pinned formulas /
   *  notes — the pin picker and pinned bar are hidden, with a note
   *  saying why. Reading themes stay available. */
  studyModeLocks?: { blockPinned?: boolean };
}) {
  const [theme, setTheme] = useState<ReadingTheme>("default");
  const [pinned, setPinned] = useState<string[]>([]);
  const [pinPick, setPinPick] = useState("");
  const [speaking, setSpeaking] = useState(false);
  // Commute Cram speech session (Wave 17 Job 2): the token is what
  // stops the sentence chain when the student pauses mid-read.
  const cramSessionRef = useRef(0);
  const cramGapRef = useRef<number | null>(null);
  const [speechSupported, setSpeechSupported] = useState(true);
  const [confidence, setConfidence] = useState<number | null>(null);

  const concepts = (result.modules ?? []).flatMap((m) =>
    (m.concepts ?? []).map((c) => ({ title: c.title, module: m.title }))
  );

  // Concepts for the Brain Dump AI check (Dec 5, Wave 2): title +
  // definition from the guide itself, so the grade is measured
  // against the student's own guide and nothing invented. Falls back
  // to the guide's key-concepts list when its modules carry none
  // (Dec 5, Wave 4: a stored guide with no module concepts still
  // renders its "Key concepts" chips, and the check must not
  // silently vanish on it).
  const brainDumpConcepts: BrainDumpConcept[] = brainDumpConceptsForGuide(result);

  // Load per-guide state (pinned concepts, confidence) once.
  useEffect(() => {
    if (!guideKey) return;
    try {
      const rawPins = localStorage.getItem(`studysmart-pins:${guideKey}`);
      if (rawPins) setPinned(JSON.parse(rawPins) as string[]);
      const rawConf = localStorage.getItem(`studysmart-confidence:${guideKey}`);
      if (rawConf) setConfidence(Number(rawConf));
    } catch {
      // Ignore storage errors.
    }
  }, [guideKey]);

  // Reading theme → the guide container (#guide-root in GuideView).
  useEffect(() => {
    const root = document.getElementById("guide-root");
    if (!root) return;
    if (theme === "default") root.removeAttribute("data-reading-theme");
    else root.setAttribute("data-reading-theme", theme);
  }, [theme]);

  useEffect(() => {
    setSpeechSupported(true);
    return () => {
      cramSessionRef.current += 1;
      if (cramGapRef.current !== null) {
        window.clearTimeout(cramGapRef.current);
        cramGapRef.current = null;
      }
      try {
        stopNaturalVoice();
      } catch {
        // Ignore.
      }
    };
  }, []);

  function togglePin(title: string) {
    const next = pinned.includes(title) ? pinned.filter((t) => t !== title) : [...pinned, title];
    setPinned(next);
    if (guideKey) {
      try {
        localStorage.setItem(`studysmart-pins:${guideKey}`, JSON.stringify(next));
      } catch {
        // Ignore.
      }
    }
  }

  function saveConfidence(value: number) {
    setConfidence(value);
    if (guideKey) {
      try {
        localStorage.setItem(`studysmart-confidence:${guideKey}`, String(value));
      } catch {
        // Ignore.
      }
    }
  }

  async function toggleCram() {
    if (speaking) { stopNaturalVoice(); setSpeaking(false); return; }
    setSpeaking(true);
    const r = await playNaturalVoice(cramText().slice(0, 4000));
    if (!r.ok) setSpeaking(false);
    else if (r.audio) r.audio.onended = () => setSpeaking(false);
  }

  function cramText(): string {
    const parts: string[] = [];
    if (result.summary) parts.push(result.summary);
    for (const t of result.keyTerms ?? []) parts.push(`${t.term}: ${t.definition}`);
    for (const m of result.modules ?? []) {
      for (const c of m.concepts ?? []) {
        parts.push(`${c.title}. ${c.formulaOrDefinition ?? ""}`);
      }
    }
    return parts.filter(Boolean).join(" ");
  }

  return (
    <div className="space-y-4">
      {/* Top bar: reading themes + pin-to-top */}
      <div className="card p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-bold tracking-tight text-ink-900">Reading theme</span>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Reading theme">
            {THEME_LABELS.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTheme(t.id)}
                aria-pressed={theme === t.id}
                className={`rounded-full border px-3 py-1.5 text-sm font-semibold transition ${
                  theme === t.id ? "border-brand-500 bg-brand-50 text-brand-700" : "border-ink-200 bg-white text-ink-700"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <span className="text-xs text-ink-400">
            OpenDyslexic uses a dyslexia-friendly system font stack — the licensed font isn&apos;t bundled.
          </span>
        </div>

        {studyModeLocks?.blockPinned ? (
          <p className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-800">
            Pinned formulas and notes are blocked during Study Mode.
          </p>
        ) : (
        <>
        {concepts.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-ink-100 pt-3">
            <Pin className="h-4 w-4 text-brand-600" />
            <span className="text-sm font-bold tracking-tight text-ink-900">Pin to top</span>
            <select
              value={pinPick}
              onChange={(e) => {
                setPinPick(e.target.value);
                if (e.target.value) togglePin(e.target.value);
              }}
              className="input max-w-xs"
              aria-label="Pin a concept to the top"
            >
              <option value="">Pin a concept…</option>
              {concepts.map((c) => (
                <option key={`${c.module}:${c.title}`} value={c.title}>
                  {c.title} ({c.module})
                </option>
              ))}
            </select>
            {pinned.length > 0 && (
              <button type="button" onClick={() => {
                setPinned([]);
                if (guideKey) {
                  try {
                    localStorage.removeItem(`studysmart-pins:${guideKey}`);
                  } catch {
                    // Ignore.
                  }
                }
              }} className="text-xs font-semibold text-ink-500 hover:underline">
                Clear pins
              </button>
            )}
          </div>
        )}
        {pinned.length > 0 && (
          <div className="mt-3 space-y-2 rounded-xl bg-brand-50/60 p-3">
            <p className="text-xs font-bold uppercase tracking-wider text-brand-700">Pinned to the top</p>
            {pinned.map((title) => {
              const concept = concepts.find((c) => c.title === title);
              return (
                <div key={title} className="flex items-start justify-between gap-2 text-sm">
                  <span>
                    <strong>{title}</strong>
                    {concept ? ` — ${concept.module}` : ""}
                  </span>
                  <button type="button" onClick={() => togglePin(title)} className="shrink-0 text-xs font-semibold text-ink-500 hover:underline">
                    Unpin
                  </button>
                </div>
              );
            })}
          </div>
        )}
        </>
        )}
      </div>

      {/* Commute Cram + Confidence Pulse Check */}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="card p-4 sm:p-5">
          <h3 className="flex items-center gap-2 text-sm font-bold tracking-tight text-ink-900">
            <Volume2 className="h-4 w-4 text-brand-600" /> Commute Cram — listen to this guide
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-ink-400">
            Reads the summary and key terms aloud using your browser&apos;s built-in speech — not an AI voice, and it
            works offline once the page is loaded.
          </p>
          {speechSupported ? (
            <button type="button" onClick={toggleCram} className="btn-secondary mt-3 px-3 py-1.5 text-sm">
              {speaking ? (
                <>
                  <VolumeX className="h-4 w-4" /> Stop listening
                </>
              ) : (
                <>
                  <Mic className="h-4 w-4" /> Play the guide
                </>
              )}
            </button>
          ) : (
            <p className="mt-2 text-sm font-medium text-rose-700">
              Your browser doesn&apos;t support built-in speech — try Chrome or Safari.
            </p>
          )}
        </div>

        <div className="card p-4 sm:p-5">
          <h3 className="text-sm font-bold tracking-tight text-ink-900">30-second confidence check</h3>
          <p className="mt-1 text-xs leading-relaxed text-ink-400">
            How confident do you feel about this guide right now? 1 = lost, 5 = could teach it.
          </p>
          <div className="mt-3 flex gap-1.5" role="group" aria-label="Confidence from 1 to 5">
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => saveConfidence(n)}
                aria-pressed={confidence === n}
                className={`flex h-10 w-10 items-center justify-center rounded-xl border text-sm font-bold transition ${
                  confidence === n ? "border-brand-500 bg-brand-50 text-brand-700" : "border-ink-200 bg-white text-ink-700"
                }`}
              >
                {n}
              </button>
            ))}
          </div>
          {confidence !== null && (
            <p className="mt-2 text-sm font-medium text-ink-600">
              {confidence <= 2
                ? "Start with the cheat sheet and the first module — small steps."
                : confidence === 3
                  ? "Halfway there — work the practice questions next."
                  : "Strong — try the curveball questions and the final test."}
            </p>
          )}
        </div>
      </div>

      {/* 60-Second Brain Dump — the one shared implementation (see
          BrainDump above): saves feed the readiness meter. The
          guide's concepts are passed so the opt-in AI check can
          grade the dump against this guide, and the student's
          ageTier so the grade is worded for them (when no owner
          threaded the prop, the check's authedFetch lets the
          route read the signed-in profile tier instead). */}
      <BrainDump guideKey={guideKey} concepts={brainDumpConcepts} ageTier={ageTier} guideTitle={result.guideTitle} />
    </div>
  );
}
