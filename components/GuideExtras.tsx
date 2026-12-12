"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Brain,
  Briefcase,
  Check,
  ChevronDown,
  Eye,
  EyeOff,
  GraduationCap,
  Highlighter,
  Lightbulb,
  Loader2,
  Moon,
  Share2,
  Sparkles,
  StickyNote,
  Swords,
  Timer,
  UtensilsCrossed,
} from "lucide-react";
import { computeReadiness, revealNextHint, type HintLadderState } from "@/lib/readiness";
import {
  brainDumpConceptsForGuide,
  latestBrainDumpGrade,
  loadBrainDumpGrades,
} from "@/lib/brainDump";
import {
  BLIND_SPOTS_EVENT,
  CONFIDENCE_PULSE_EVENT,
  confidencePulseCounts,
  loadConfidencePulses,
  loadConfidencePulsesMerged,
  type ConfidencePulse,
} from "@/lib/studySignals";
import { BrainDump } from "./GuideSlots";
import { ageLabelsFor } from "@/lib/ageLabels";
import { withShareWatermark } from "@/lib/shareWatermark";
import {
  loadBrainSaverOptIn,
  saveBrainSaverOptIn,
} from "@/lib/review";
import { daysUntilTest, extractKeyTerms, guideContextText, isNightBeforeMode } from "@/lib/guideExtras";
import type { AgeTierId } from "@/lib/ageTier";
import type { GenerateResult } from "@/app/page";

/** One AI call to /api/guide-extra. Returns the parsed JSON or an error string.
 *  Wave 16 Job C: the fetch is bounded — without a timeout a hung
 *  provider chain left the Hint Ladder on "Writing hints…" with no
 *  error and no retry (Dec 8 re-test). 45s covers the route's 40s
 *  wall clock with margin; a timeout surfaces as a retryable error
 *  instead of a frozen spinner. */
async function callExtra(kind: string, payload: Record<string, unknown>): Promise<Record<string, unknown>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45000);
  try {
    const res = await fetch("/api/guide-extra", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind, ...payload }),
      signal: controller.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(typeof data?.error === "string" ? data.error : "The generator could not respond.");
    return data as Record<string, unknown>;
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new Error("That took too long — try again.");
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function useExtra() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run<T>(kind: string, payload: Record<string, unknown>): Promise<T | null> {
    setLoading(true);
    setError(null);
    try {
      const data = await callExtra(kind, payload);
      return data as unknown as T;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
      return null;
    } finally {
      setLoading(false);
    }
  }
  return { run, loading, error };
}

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function saveJson(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage unavailable — the state just won't persist.
  }
}

function Section({
  title,
  icon,
  children,
  defaultOpen = false,
}: {
  title: string;
  icon: React.ReactNode;
  children: React.ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="card overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm font-bold"
        aria-expanded={open}
      >
        <span className="text-brand-600">{icon}</span>
        <span className="flex-1">{title}</span>
        <ChevronDown className={`h-4 w-4 text-ink-400 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && <div className="border-t border-ink-100 px-4 py-4 text-sm leading-relaxed">{children}</div>}
    </div>
  );
}

/**
 * Guide extras (Batch 4, B1 + A3/A4) — everything that slots into a
 * guide without changing its layout: the live Test Readiness Meter,
 * ELI5 ↔ Honors/AP re-levelling, colour-coded highlighting + sticky
 * notes, key-term blur recall, Spot the Lie, career connector,
 * night-before optimiser, dinner-table quiz, What-If sandbox,
 * compare matrix, prerequisite refresher, hint ladder, and the
 * Brain-Saver drip. Every AI piece is generated from this guide
 * only; every score comes from real measured progress.
 */
export default function GuideExtras({
  result,
  guideKey,
  ageTier,
  answeredTotal,
  correctTotal,
  totalQuestions,
  scoredAnsweredTotal,
  checkpointsPassed,
  checkpointsTotal,
  checkpointsBonus = 0,
  checkpointsBonusMax = 0,
  strugglingConcepts = [],
  studyModeLocks,
  userId = null,
}: {
  result: GenerateResult;
  guideKey?: string | null;
  ageTier?: AgeTierId;
  answeredTotal: number;
  correctTotal: number;
  totalQuestions: number;
  /**
   * Scored questions answered — `answeredTotal` minus the curveball
   * attempts. Wave 21 Job B: the readiness meter's accuracy must
   * divide by this, not by `answeredTotal` — curveballs are never
   * scored, so counting them in the accuracy denominator caps a
   * perfect student below full practice points (see
   * lib/readiness.ts). Optional: GuideExtras defaults it to
   * `answeredTotal` (the old behaviour) when a caller does not pass
   * it.
   */
  scoredAnsweredTotal?: number;
  checkpointsPassed: number;
  checkpointsTotal: number;
  /**
   * Graded Final Test bonus points on top of the readiness
   * meter's "Section checkpoints" part, and how many it can add
   * at most (Wave 32 Job C — lib/guideProgress.ts
   * checkpointTotals' finalTestBonus / finalTestMax). The final
   * test ADDS its points instead of diluting the section ratio.
   * Optional: both default to 0 (no final test taken).
   */
  checkpointsBonus?: number;
  checkpointsBonusMax?: number;
  strugglingConcepts?: string[];
  /** Study Mode (Batch 4, B6): the teacher blocked hints and/or
   *  reading simplifiers — those sections are hidden, with a short
   *  note saying why, instead of silently disappearing. */
  studyModeLocks?: { blockHints?: boolean; blockRelevel?: boolean };
  /** Signed-in account (Wave 19 Job C): the Brain-Saver opt-in
   *  below is stored per account, so one account's opt-in never
   *  shows as checked for the next account. Null = signed-out
   *  guest, which uses the shared guest key. */
  userId?: string | null;
}) {
  const tier: AgeTierId = ageTier ?? "middle";
  // Age-tier UI labels (Dec 5 gap closure): the tier adapts the
  // words on screen, not just AI prompts — K–2 gets simpler words,
  // 9–12 exam terms, 18+ plain academic labels. Label adaptation
  // only here; no other behaviour changes.
  const labels = ageLabelsFor(tier).guide;
  const modules = result.modules ?? [];
  // Concepts for the Brain Dump AI check (Dec 5, Wave 2): title +
  // definition from the guide itself, so the grade is measured
  // against the student's own guide and nothing invented. Shared
  // helper with GuideSlots (Dec 5, Wave 4): falls back to the
  // guide's key-concepts list when its modules carry none.
  const brainDumpConcepts = brainDumpConceptsForGuide(result);
  const quiz = result.quiz ?? [];
  const terms = useMemo(
    () => extractKeyTerms(result.keyTerms, result.studyGuide),
    [result.keyTerms, result.studyGuide]
  );
  const guideText = useMemo(
    () => guideContextText(result.studyGuide, result.keyConcepts),
    [result.studyGuide, result.keyConcepts]
  );
  const storagePrefix = `studysmart-guide-extras:${guideKey ?? "session"}`;

  /* --- Readiness meter inputs: modules done + brain dumps are tracked
       here (honest check-offs, stored per guide). --- */
  const [modulesDone, setModulesDone] = useState<Record<number, boolean>>(() =>
    typeof window === "undefined" ? {} : loadJson(`${storagePrefix}:modules-done`, {})
  );
  const [brainDumps, setBrainDumps] = useState<string[]>(() =>
    typeof window === "undefined" ? [] : loadJson(`${storagePrefix}:brain-dumps`, [])
  );
  useEffect(() => { saveJson(`${storagePrefix}:modules-done`, modulesDone); }, [modulesDone, storagePrefix]);
  useEffect(() => { saveJson(`${storagePrefix}:brain-dumps`, brainDumps); }, [brainDumps, storagePrefix]);

  /* --- Confidence Pulse + Brain Dump grade (Wave 43 Job E): real
       per-section taps and the latest graded dump score feed the
       gauge. Both reload live on their events — a pulse tap at the
       end of a module moves this gauge on the same page, no
       reload. --- */
  const [pulses, setPulses] = useState<ConfidencePulse[]>(() =>
    guideKey ? loadConfidencePulses(userId, guideKey) : []
  );
  const [brainDumpGradeScore, setBrainDumpGradeScore] = useState<number | null>(null);
  useEffect(() => {
    if (!guideKey) return;
    const readPulses = () => setPulses(loadConfidencePulses(userId, guideKey));
    const readGrade = () => {
      const entries = loadBrainDumpGrades(userId).filter(
        (e) => e.guideKey === guideKey
      );
      setBrainDumpGradeScore(latestBrainDumpGrade(entries)?.score ?? null);
    };
    readPulses();
    readGrade();
    void loadConfidencePulsesMerged(userId, guideKey).then(setPulses);
    const onPulse = (e: Event) => {
      const detail = (e as CustomEvent).detail as { guideKey?: string } | undefined;
      if (detail?.guideKey === guideKey) readPulses();
    };
    window.addEventListener(CONFIDENCE_PULSE_EVENT, onPulse);
    window.addEventListener("studysmart:brain-dump-saved", readGrade);
    // Grading a dump saves blind spots (and the grade) — refresh then too.
    window.addEventListener(BLIND_SPOTS_EVENT, readGrade);
    return () => {
      window.removeEventListener(CONFIDENCE_PULSE_EVENT, onPulse);
      window.removeEventListener("studysmart:brain-dump-saved", readGrade);
      window.removeEventListener(BLIND_SPOTS_EVENT, readGrade);
    };
  }, [guideKey, userId]);
  const pulseCounts = confidencePulseCounts(pulses);

  const readiness = computeReadiness({
    totalModules: modules.length,
    modulesDone: Object.values(modulesDone).filter(Boolean).length,
    questionsAnswered: answeredTotal,
    questionsCorrect: correctTotal,
    // Wave 21 Job B: accuracy divides by the SCORED questions
    // answered — `answeredTotal` includes the curveball attempts,
    // which are never scored right or wrong (see the
    // `scoredAnsweredTotal` prop).
    questionsScoredAnswered: scoredAnsweredTotal ?? answeredTotal,
    questionsTotal: totalQuestions,
    brainDumps: brainDumps.length,
    checkpointsPassed,
    checkpointsTotal,
    checkpointsBonus,
    checkpointsBonusMax,
    // Wave 43 Job E: pulses + graded recall (see lib/readiness.ts).
    // Zero pulses = the pre-pulse formula exactly.
    confidencePulses: {
      confused: pulseCounts.confused,
      getting: pulseCounts.getting,
      mastered: pulseCounts.mastered,
      totalSections: modules.length,
    },
    brainDumpGradeScore,
  });

  /* --- Brain Dump: the one shared implementation lives in
       GuideSlots. A dump saved there fires
       "studysmart:brain-dump-saved", so the count below (which feeds
       the readiness meter) reloads instead of going stale. --- */
  useEffect(() => {
    const reload = () => setBrainDumps(loadJson(`${storagePrefix}:brain-dumps`, []));
    window.addEventListener("studysmart:brain-dump-saved", reload);
    return () => window.removeEventListener("studysmart:brain-dump-saved", reload);
  }, [storagePrefix]);

  /* --- ELI5 ↔ Honors/AP slider --- */
  const [level, setLevel] = useState<"eli5" | "standard" | "honors">("standard");
  const [leveledText, setLeveledText] = useState<string | null>(null);
  const relevel = useExtra();

  /* --- Highlighting + sticky notes --- */
  const HIGHLIGHT_COLORS = ["#fde68a", "#bfdbfe", "#bbf7d0", "#fecaca", "#e9d5ff"];
  const [highlights, setHighlights] = useState<Record<string, string>>(() =>
    typeof window === "undefined" ? {} : loadJson(`${storagePrefix}:highlights`, {})
  );
  const [notes, setNotes] = useState<Array<{ id: number; anchor: string; text: string }>>(() =>
    typeof window === "undefined" ? [] : loadJson(`${storagePrefix}:sticky-notes`, [])
  );
  const [noteAnchor, setNoteAnchor] = useState("");
  const [noteText, setNoteText] = useState("");
  useEffect(() => { saveJson(`${storagePrefix}:highlights`, highlights); }, [highlights, storagePrefix]);
  useEffect(() => { saveJson(`${storagePrefix}:sticky-notes`, notes); }, [notes, storagePrefix]);

  /* --- Key-term blur mode --- */
  const [blurMode, setBlurMode] = useState(false);
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});

  /* --- Spot the Lie / Career / Dinner quiz / What-if / Compare / Prerequisite --- */
  const lie = useExtra();
  const [lieStatements, setLieStatements] = useState<Array<{ text: string; isLie: boolean; why: string }> | null>(null);
  const [lieGuess, setLieGuess] = useState<number | null>(null);
  const career = useExtra();
  const [careerExamples, setCareerExamples] = useState<Array<{ concept: string; field: string; example: string }> | null>(null);
  const [careerOn, setCareerOn] = useState(false);
  const dinner = useExtra();
  const [dinnerQuestions, setDinnerQuestions] = useState<Array<{ q: string; a: string }> | null>(null);
  const [dinnerCopied, setDinnerCopied] = useState(false);
  const whatif = useExtra();
  const [variable, setVariable] = useState("");
  const [whatIfResult, setWhatIfResult] = useState<{ scenario: string; chain: string[] } | null>(null);
  const compare = useExtra();
  const [topicA, setTopicA] = useState(result.keyConcepts[0] ?? "");
  const [topicB, setTopicB] = useState(result.keyConcepts[1] ?? "");
  const [compareRows, setCompareRows] = useState<Array<{ aspect: string; a: string; b: string }> | null>(null);
  const prereq = useExtra();
  const [prereqConcept, setPrereqConcept] = useState("");
  const [prereqResult, setPrereqResult] = useState<{ refresher: string; checks: string[] } | null>(null);

  /* --- Hint ladder --- */
  const hints = useExtra();
  const [hintQuestionIdx, setHintQuestionIdx] = useState(0);
  const [hintState, setHintState] = useState<HintLadderState>({ level: 0, exhausted: false });
  const [hintTexts, setHintTexts] = useState<{ hint1: string; hint2: string; hint3: string } | null>(null);

  /* --- Brain-Saver drip opt-in --- */
  // Wave 19 Job C: per-account storage (lib/review.ts) + re-read
  // when the account changes. The old global-key initial-state
  // read showed the previous account's opt-in as checked here,
  // and the save effect would then have written that stale value
  // into the new account's key.
  const [brainSaver, setBrainSaver] = useState<boolean>(() =>
    typeof window === "undefined" ? false : loadBrainSaverOptIn(userId)
  );
  useEffect(() => {
    setBrainSaver(loadBrainSaverOptIn(userId));
  }, [userId]);
  useEffect(() => { saveBrainSaverOptIn(brainSaver, userId); }, [brainSaver, userId]);

  const nightBefore = isNightBeforeMode(result.testDate);
  const daysLeft = daysUntilTest(result.testDate);
  const whatIfSubjects = ["history", "civics", "science", "government", "social studies"];
  const showWhatIf = (result.topicType ?? "").toLowerCase().split(/[^a-z]+/).some((w) => whatIfSubjects.includes(w));

  function blurSummary(text: string): React.ReactNode {
    if (!blurMode || terms.length === 0) return text;
    const pattern = new RegExp(`(${terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi");
    const parts = text.split(pattern);
    return parts.map((part, i) => {
      const isTerm = terms.some((t) => t.toLowerCase() === part.toLowerCase());
      if (!isTerm) return <span key={i}>{part}</span>;
      const isRevealed = revealed[part.toLowerCase()];
      return (
        <button
          key={i}
          type="button"
          onClick={() => setRevealed((prev) => ({ ...prev, [part.toLowerCase()]: true }))}
          className={isRevealed ? "font-semibold text-brand-700 underline decoration-dotted" : "rounded bg-ink-800 px-1 text-transparent select-none"}
          title={isRevealed ? part : "Tap to reveal the hidden term"}
        >
          {part}
        </button>
      );
    });
  }

  return (
    <div className="space-y-4">
      {/* Test Readiness Meter — live, from real measured progress. */}
      <div className="card p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-base font-bold">
            <GraduationCap className="h-5 w-5 text-brand-600" /> {labels.testReadiness}
          </h2>
          <span className="rounded-full bg-brand-50 px-3 py-1 text-sm font-extrabold text-brand-700">
            {readiness.score}% · predicted {readiness.predictedGrade}
          </span>
        </div>
        <div className="mt-3 h-3 overflow-hidden rounded-full bg-ink-100" role="progressbar" aria-valuenow={readiness.score} aria-valuemin={0} aria-valuemax={100} aria-label="Test readiness">
          <div className="h-full rounded-full bg-gradient-to-r from-brand-500 to-emerald-500 transition-all" style={{ width: `${readiness.score}%` }} />
        </div>
        <p className="mt-2 text-sm text-ink-600">{readiness.nextStep}</p>
        <ul className="mt-2 space-y-1 text-xs text-ink-500">
          {readiness.parts.map((p) => (
            <li key={p.label} className="flex justify-between gap-2">
              <span>{p.label}</span>
              {/* Wave 20 Job B: the numbers are readiness POINTS, not
                  counts — "Practice questions 0/35" read as 0 of 35
                  questions in the Dec 8 re-test. The unit rides
                  with the numbers (see lib/readiness.ts) and the
                  line below says so in words. */}
              <span className="font-semibold">{Math.round(p.earned)} / {p.max} {p.unit}</span>
            </li>
          ))}
        </ul>
        <p className="mt-1 text-xs text-ink-400">
          Readiness points out of 100 — not question counts.
        </p>
        {daysLeft !== null && (
          <p className="mt-2 text-xs font-medium text-ink-500">
            {daysLeft > 0 ? `${daysLeft} day${daysLeft === 1 ? "" : "s"} until your test.` : daysLeft === 0 ? "Your test is today." : "Your test date has passed — set a new one to keep the plan honest."}
          </p>
        )}
        {modules.length > 0 && (
          <div className="mt-3 border-t border-ink-100 pt-3">
            <p className="text-xs font-bold uppercase tracking-wide text-ink-500">Mark modules done as you finish them</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {modules.map((m) => (
                <label key={m.moduleNumber} className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold ${modulesDone[m.moduleNumber] ? "border-emerald-300 bg-emerald-50 text-emerald-800" : "border-ink-200 text-ink-600"}`}>
                  <input
                    type="checkbox"
                    checked={!!modulesDone[m.moduleNumber]}
                    onChange={(e) => setModulesDone((prev) => ({ ...prev, [m.moduleNumber]: e.target.checked }))}
                    className="accent-emerald-600"
                  />
                  Module {m.moduleNumber}
                </label>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Smart Night-Before Mode — only when the test is tomorrow and it is after 8pm. */}
      {nightBefore && (
        <div className="card border-amber-300 bg-amber-50/60 p-4 sm:p-5 dark:border-amber-900/50 dark:bg-amber-950/30">
          <h2 className="flex items-center gap-2 text-base font-bold">
            <Moon className="h-5 w-5 text-amber-600" /> Smart Night-Before Mode
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-ink-700">
            Your test is tomorrow and it&apos;s after 8pm — no 3-hour late-night session tonight. Do this instead:
            a 15-minute morning warmup (below), then sleep. Cramming now hurts more than it helps.
          </p>
          <div className="mt-3 rounded-xl bg-white/70 p-3 text-sm leading-relaxed dark:bg-ink-800/60">
            <p className="font-bold">15-minute morning warmup</p>
            <ol className="mt-1 list-decimal space-y-1 pl-5">
              <li>5 min — re-read the summary and the key terms ({terms.slice(0, 5).join(", ") || "from the guide"}).</li>
              <li>5 min — answer 3 practice questions from the guide&apos;s quiz.</li>
              <li>5 min — one 60-second Brain Dump from memory, then check it against the notes.</li>
            </ol>
          </div>
        </div>
      )}

      {/* ELI5 ↔ Honors/AP slider — hidden while Study Mode blocks reading simplifiers. */}
      {studyModeLocks?.blockRelevel ? (
        <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-800">
          Reading-level simplifiers are blocked during Study Mode.
        </p>
      ) : (
      <Section title={labels.readingLevel} icon={<Sparkles className="h-4 w-4" />} defaultOpen={false}>
        <p className="text-ink-600">
          Re-level the guide&apos;s wording without changing the facts. ELI5 uses very simple words; Honors/AP uses precise academic language.
        </p>
        <div className="mt-3 flex items-center gap-3">
          <span className="text-xs font-bold">ELI5</span>
          <input
            type="range" min={0} max={2} step={1} value={level === "eli5" ? 0 : level === "standard" ? 1 : 2}
            onChange={(e) => {
              const v = Number(e.target.value);
              setLevel(v === 0 ? "eli5" : v === 2 ? "honors" : "standard");
              setLeveledText(null);
            }}
            aria-label="Reading level"
            className="flex-1"
          />
          <span className="text-xs font-bold">Honors/AP</span>
          <span className="w-20 rounded-full bg-brand-50 px-2 py-1 text-center text-xs font-bold text-brand-700">
            {level === "eli5" ? "ELI5" : level === "honors" ? "Honors/AP" : "Standard"}
          </span>
        </div>
        <button
          type="button"
          className="btn-primary btn-sm mt-3"
          disabled={relevel.loading || level === "standard"}
          onClick={async () => {
            const data = await relevel.run<{ text: string }>("relevel", { text: result.studyGuide, level, ageTier: tier });
            if (data) setLeveledText(data.text);
          }}
        >
          {relevel.loading ? <><Loader2 className="h-4 w-4 animate-spin" /> Re-levelling…</> : "Re-level this guide"}
        </button>
        {level === "standard" && <p className="mt-2 text-xs text-ink-500">Move the slider off Standard, then re-level.</p>}
        {relevel.error && <p className="mt-2 font-medium text-red-600">{relevel.error}</p>}
        {leveledText && (
          <div className="mt-3 max-h-96 overflow-y-auto whitespace-pre-wrap rounded-xl bg-ink-50 p-3 text-sm leading-relaxed dark:bg-ink-800">
            {leveledText}
          </div>
        )}
      </Section>
      )}

      {/* Highlighting + sticky notes + key-term blur */}
      <Section title={labels.highlight} icon={<Highlighter className="h-4 w-4" />} defaultOpen={false}>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => setBlurMode((v) => !v)} className="btn-secondary btn-sm" aria-pressed={blurMode}>
            {blurMode ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />} {blurMode ? "Show key terms" : "Hide key terms (blur mode)"}
          </button>
          <span className="text-xs text-ink-500">Blur mode hides the key terms — tap a blurred term to reveal it.</span>
        </div>
        {terms.length > 0 ? (
          <div className="mt-3 flex flex-wrap gap-2">
            {terms.map((term) => {
              const color = highlights[term];
              const isRevealed = blurMode ? !!revealed[term.toLowerCase()] : true;
              return (
                <span key={term} className="inline-flex items-center gap-1 rounded-full border border-ink-200 px-2 py-1 text-xs font-semibold" style={color ? { background: color } : undefined}>
                  <button
                    type="button"
                    onClick={() => setRevealed((prev) => ({ ...prev, [term.toLowerCase()]: true }))}
                    className={isRevealed ? "" : "rounded bg-ink-800 px-1 text-transparent select-none"}
                    title={isRevealed ? term : "Tap to reveal"}
                  >
                    {term}
                  </button>
                  <span className="flex gap-0.5" role="group" aria-label={`Highlight colour for ${term}`}>
                    {HIGHLIGHT_COLORS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        aria-label={`Highlight ${term} ${c === color ? "(selected)" : ""}`}
                        onClick={() => setHighlights((prev) => ({ ...prev, [term]: prev[term] === c ? "" : c }))}
                        className={`h-3.5 w-3.5 rounded-full border ${color === c ? "ring-2 ring-ink-600 ring-offset-1" : "border-ink-300"}`}
                        style={{ background: c }}
                      />
                    ))}
                  </span>
                </span>
              );
            })}
          </div>
        ) : (
          <p className="mt-2 text-ink-500">This guide has no key terms listed yet.</p>
        )}
        {result.summary && (
          <div className="mt-3 rounded-xl bg-ink-50 p-3 dark:bg-ink-800">
            <p className="text-xs font-bold uppercase tracking-wide text-ink-500">Summary — with blur mode applied</p>
            <p className="mt-1">{blurSummary(result.summary)}</p>
          </div>
        )}
        <div className="mt-4 border-t border-ink-100 pt-3">
          <p className="flex items-center gap-1.5 font-bold"><StickyNote className="h-4 w-4 text-amber-500" /> Sticky notes</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <select value={noteAnchor} onChange={(e) => setNoteAnchor(e.target.value)} className="rounded-xl border border-ink-200 px-2 py-2 text-sm" aria-label="Attach note to">
              <option value="">Attach to… (whole guide)</option>
              {modules.map((m) => <option key={m.moduleNumber} value={`Module ${m.moduleNumber}: ${m.title}`}>Module {m.moduleNumber}: {m.title}</option>)}
              {terms.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
            <input value={noteText} onChange={(e) => setNoteText(e.target.value)} placeholder="Write a sticky note…" className="min-w-0 flex-1 rounded-xl border border-ink-200 px-3 py-2 text-sm" />
            <button
              type="button"
              className="btn-primary btn-sm"
              disabled={!noteText.trim()}
              onClick={() => {
                setNotes((prev) => [...prev, { id: Date.now(), anchor: noteAnchor || "Whole guide", text: noteText.trim() }]);
                setNoteText("");
              }}
            >
              Add note
            </button>
          </div>
          {notes.length > 0 && (
            <ul className="mt-2 space-y-2">
              {notes.map((n) => (
                <li key={n.id} className="flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2 text-sm dark:bg-amber-950/40">
                  <span className="flex-1"><span className="font-bold">{n.anchor}:</span> {n.text}</span>
                  <button type="button" onClick={() => setNotes((prev) => prev.filter((x) => x.id !== n.id))} className="text-xs font-bold text-ink-400 hover:text-red-600" aria-label="Delete note">✕</button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Section>

      {/* 60-second Brain Dump — the one shared implementation, from
          GuideSlots (its own saves fire "studysmart:brain-dump-saved",
          which reloads the count above for the readiness meter).
          The guide's concepts + age tier are passed so the opt-in
          AI check can grade the dump against this guide. */}
      <Section title={labels.brainDump} icon={<Brain className="h-4 w-4" />} defaultOpen={false}>
        <BrainDump guideKey={guideKey ?? null} concepts={brainDumpConcepts} ageTier={tier} guideTitle={result.guideTitle} />
      </Section>

      {/* Spot the Lie */}
      <Section title={labels.spotTheLie} icon={<Swords className="h-4 w-4" />} defaultOpen={false}>
        <p className="text-ink-600">Five statements from this guide — four are true, one is a lie the guide itself contradicts. Find it.</p>
        <button
          type="button"
          className="btn-primary btn-sm mt-3"
          disabled={lie.loading}
          onClick={async () => {
            setLieGuess(null);
            const data = await lie.run<{ statements: Array<{ text: string; isLie: boolean; why: string }> }>("spot-the-lie", { guideText, ageTier: tier });
            if (data) setLieStatements(data.statements);
          }}
        >
          {lie.loading ? <><Loader2 className="h-4 w-4 animate-spin" /> Writing the five…</> : "Generate Spot the Lie"}
        </button>
        {lie.error && <p className="mt-2 font-medium text-red-600">{lie.error}</p>}
        {lieStatements && (
          <ol className="mt-3 space-y-2">
            {lieStatements.map((s, i) => {
              const guessed = lieGuess === i;
              const showAnswer = lieGuess !== null;
              return (
                <li key={i}>
                  <button
                    type="button"
                    onClick={() => setLieGuess(i)}
                    disabled={showAnswer}
                    className={`w-full rounded-xl border px-3 py-2 text-left ${
                      showAnswer && s.isLie ? "border-red-300 bg-red-50 font-bold" :
                      showAnswer && guessed ? "border-amber-300 bg-amber-50" :
                      "border-ink-200 hover:bg-ink-50"
                    }`}
                  >
                    {i + 1}. {s.text}
                    {showAnswer && s.isLie && <span className="mt-1 block text-xs font-normal text-red-700">← The lie. {s.why}</span>}
                    {showAnswer && guessed && !s.isLie && <span className="mt-1 block text-xs font-normal text-amber-700">Not the lie — this one is true according to the guide.</span>}
                  </button>
                </li>
              );
            })}
          </ol>
        )}
      </Section>

      {/* Career & pop-culture connector */}
      <Section title={labels.career} icon={<Briefcase className="h-4 w-4" />} defaultOpen={false}>
        <p className="text-ink-600">See where this topic shows up in real jobs — video game design, sports analytics, music production, tech startups.</p>
        <button
          type="button"
          className="btn-secondary btn-sm mt-3"
          aria-pressed={careerOn}
          disabled={career.loading}
          onClick={async () => {
            if (careerOn) { setCareerOn(false); return; }
            const data = await career.run<{ examples: Array<{ concept: string; field: string; example: string }> }>("career", { guideText, ageTier: tier });
            if (data) { setCareerExamples(data.examples); setCareerOn(true); }
          }}
        >
          {career.loading ? "Finding examples…" : careerOn ? "Hide examples" : "Show real-world examples"}
        </button>
        {career.error && <p className="mt-2 font-medium text-red-600">{career.error}</p>}
        {careerOn && careerExamples && (
          <ul className="mt-3 space-y-2">
            {careerExamples.map((e, i) => (
              <li key={i} className="rounded-xl bg-ink-50 px-3 py-2 dark:bg-ink-800">
                <span className="font-bold">{e.concept}</span>{" "}
                <span className="rounded-full bg-brand-50 px-2 py-0.5 text-xs font-bold text-brand-700">{e.field}</span>
                <p className="mt-1 text-ink-600">{e.example}</p>
              </li>
            ))}
          </ul>
        )}
      </Section>

      {/* Dinner-table quiz card */}
      <Section title={labels.dinnerQuiz} icon={<UtensilsCrossed className="h-4 w-4" />} defaultOpen={false}>
        <p className="text-ink-600">Five rapid-fire verbal questions with answers — ask them at the dinner table and see who gets them right.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            className="btn-primary btn-sm"
            disabled={dinner.loading}
            onClick={async () => {
              const data = await dinner.run<{ questions: Array<{ q: string; a: string }> }>("dinner-quiz", { guideText, ageTier: tier });
              if (data) setDinnerQuestions(data.questions);
            }}
          >
            {dinner.loading ? <><Loader2 className="h-4 w-4 animate-spin" /> Writing questions…</> : "Make my quiz card"}
          </button>
          {dinnerQuestions && (
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={async () => {
                const text = withShareWatermark(
                  `Dinner-table quiz — ${result.guideTitle ?? "my study guide"}\n\n` +
                    dinnerQuestions.map((q, i) => `${i + 1}. ${q.q}\n   Answer: ${q.a}`).join("\n")
                );
                try {
                  await navigator.clipboard.writeText(text);
                  setDinnerCopied(true);
                  window.setTimeout(() => setDinnerCopied(false), 2000);
                } catch {
                  // Clipboard unavailable — the card is still on screen.
                }
              }}
            >
              <Share2 className="h-4 w-4" /> {dinnerCopied ? "Copied!" : "Copy card to share"}
            </button>
          )}
        </div>
        {dinner.error && <p className="mt-2 font-medium text-red-600">{dinner.error}</p>}
        {dinnerQuestions && (
          <ol className="mt-3 space-y-2">
            {dinnerQuestions.map((q, i) => (
              <li key={i} className="rounded-xl border border-ink-200 px-3 py-2">
                <p className="font-semibold">{i + 1}. {q.q}</p>
                <p className="mt-1 text-ink-600"><span className="font-bold">Answer:</span> {q.a}</p>
              </li>
            ))}
          </ol>
        )}
      </Section>

      {/* What If? Counterfactual Sandbox */}
      {showWhatIf && (
        <Section title={labels.whatIf} icon={<Lightbulb className="h-4 w-4" />} defaultOpen={false}>
          <p className="text-ink-600">Change one variable in this history / civics / science topic and follow the cause-and-effect chain.</p>
          <div className="mt-3 flex gap-2">
            <input
              value={variable}
              onChange={(e) => setVariable(e.target.value)}
              placeholder="Change one variable… e.g. “What if the printing press was never invented?”"
              className="min-w-0 flex-1 rounded-xl border border-ink-200 px-3 py-2 text-sm"
            />
            <button
              type="button"
              className="btn-primary btn-sm"
              disabled={whatif.loading || !variable.trim()}
              onClick={async () => {
                const data = await whatif.run<{ scenario: string; chain: string[] }>("what-if", { guideText, variable, ageTier: tier });
                if (data) setWhatIfResult(data);
              }}
            >
              {whatif.loading ? "Thinking…" : "Run it"}
            </button>
          </div>
          {whatif.error && <p className="mt-2 font-medium text-red-600">{whatif.error}</p>}
          {whatIfResult && (
            <div className="mt-3 rounded-xl bg-ink-50 p-3 dark:bg-ink-800">
              <p className="font-bold">{whatIfResult.scenario}</p>
              <ol className="mt-2 list-decimal space-y-1 pl-5 text-ink-600">
                {whatIfResult.chain.map((step, i) => <li key={i}>{step}</li>)}
              </ol>
            </div>
          )}
        </Section>
      )}

      {/* Compare Two Concepts */}
      <Section title={labels.compare} icon={<Check className="h-4 w-4" />} defaultOpen={false}>
        <p className="text-ink-600">A side-by-side matrix of two concepts from this guide — one click, no typing needed.</p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <select value={topicA} onChange={(e) => setTopicA(e.target.value)} className="rounded-xl border border-ink-200 px-2 py-2 text-sm" aria-label="First concept">
            {result.keyConcepts.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <span>vs</span>
          <select value={topicB} onChange={(e) => setTopicB(e.target.value)} className="rounded-xl border border-ink-200 px-2 py-2 text-sm" aria-label="Second concept">
            {result.keyConcepts.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <button
            type="button"
            className="btn-primary btn-sm"
            disabled={compare.loading || !topicA || !topicB || topicA === topicB}
            onClick={async () => {
              const data = await compare.run<{ rows: Array<{ aspect: string; a: string; b: string }> }>("compare", { guideText, topicA, topicB, ageTier: tier });
              if (data) setCompareRows(data.rows);
            }}
          >
            {compare.loading ? "Comparing…" : "Compare"}
          </button>
        </div>
        {compare.error && <p className="mt-2 font-medium text-red-600">{compare.error}</p>}
        {compareRows && (
          <div className="mt-3 overflow-x-auto rounded-xl border border-ink-200">
            <table className="w-full text-left text-sm">
              <thead><tr className="bg-ink-50 dark:bg-ink-800"><th className="px-3 py-2">Aspect</th><th className="px-3 py-2">{topicA}</th><th className="px-3 py-2">{topicB}</th></tr></thead>
              <tbody>
                {compareRows.map((r, i) => (
                  <tr key={i} className="border-t border-ink-100"><td className="px-3 py-2 font-semibold">{r.aspect}</td><td className="px-3 py-2">{r.a}</td><td className="px-3 py-2">{r.b}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      {/* Prerequisite Refresher */}
      <Section title={labels.prereq} icon={<GraduationCap className="h-4 w-4" />} defaultOpen={false}>
        <p className="text-ink-600">Stuck because a foundational skill is missing? Name the concept and get a 2-minute refresher card.</p>
        <div className="mt-3 flex gap-2">
          <input
            value={prereqConcept}
            onChange={(e) => setPrereqConcept(e.target.value)}
            placeholder="e.g. fractions, the water cycle, past tense verbs…"
            className="min-w-0 flex-1 rounded-xl border border-ink-200 px-3 py-2 text-sm"
          />
          <button
            type="button"
            className="btn-primary btn-sm"
            disabled={prereq.loading || !prereqConcept.trim()}
            onClick={async () => {
              const data = await prereq.run<{ refresher: string; checks: string[] }>("prerequisite", { guideText, concept: prereqConcept, ageTier: tier });
              if (data) setPrereqResult(data);
            }}
          >
            {prereq.loading ? "Building…" : "Get refresher"}
          </button>
        </div>
        {prereq.error && <p className="mt-2 font-medium text-red-600">{prereq.error}</p>}
        {prereqResult && (
          <div className="mt-3 rounded-xl bg-brand-50/70 p-3 ring-1 ring-inset ring-brand-100 dark:bg-brand-950/40">
            <p>{prereqResult.refresher}</p>
            <p className="mt-2 font-bold">Check yourself:</p>
            <ul className="mt-1 list-disc space-y-1 pl-5">
              {prereqResult.checks.map((c, i) => <li key={i}>{c}</li>)}
            </ul>
          </div>
        )}
      </Section>

      {/* 3-Level Hint Ladder — hidden while Study Mode blocks hints. */}
      {studyModeLocks?.blockHints ? (
        <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-800">
          Hints are blocked during Study Mode — the Hint Ladder unlocks when it ends.
        </p>
      ) : (
      quiz.length > 0 && (
        <Section title={labels.hintLadder} icon={<Lightbulb className="h-4 w-4" />} defaultOpen={false}>
          <p className="text-ink-600">Pick a practice question. Hints reveal one rung at a time — nudge, then the rule, then the first step. The full answer is never given.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <select
              value={hintQuestionIdx}
              onChange={(e) => { setHintQuestionIdx(Number(e.target.value)); setHintState({ level: 0, exhausted: false }); setHintTexts(null); }}
              className="min-w-0 flex-1 rounded-xl border border-ink-200 px-2 py-2 text-sm"
              aria-label="Choose a question"
            >
              {quiz.map((q, i) => <option key={i} value={i}>Q{i + 1}: {q.question.slice(0, 80)}{q.question.length > 80 ? "…" : ""}</option>)}
            </select>
            <button
              type="button"
              className="btn-primary btn-sm"
              disabled={hints.loading}
              onClick={async () => {
                const q = quiz[hintQuestionIdx];
                if (!q) return;
                const data = await hints.run<{ hint1: string; hint2: string; hint3: string }>("hints", { question: q.question, correctAnswer: q.correctAnswer, ageTier: tier });
                if (data) { setHintTexts(data); setHintState({ level: 0, exhausted: false }); }
              }}
            >
              {hints.loading ? "Writing hints…" : hintTexts ? "New hints" : "Get hints"}
            </button>
          </div>
          {hints.error && <p className="mt-2 font-medium text-red-600">{hints.error}</p>}
          {hintTexts && (
            <div className="mt-3 space-y-2">
              {([1, 2, 3] as const).map((lvl) => (
                <div key={lvl} className={`rounded-xl border px-3 py-2 ${hintState.level >= lvl ? "border-brand-300 bg-brand-50/50" : "border-ink-200 opacity-60"}`}>
                  <p className="font-bold text-xs uppercase tracking-wide text-ink-500">
                    {lvl === 1 ? "Hint 1 — Nudge" : lvl === 2 ? "Hint 2 — Formula / Rule" : "Hint 3 — First Step"}
                  </p>
                  <p className="mt-1">{hintState.level >= lvl ? hintTexts[`hint${lvl}` as "hint1" | "hint2" | "hint3"] : "Hidden — reveal the previous hint first."}</p>
                </div>
              ))}
              <button
                type="button"
                className="btn-secondary btn-sm"
                disabled={hintState.exhausted}
                onClick={() => setHintState((s) => revealNextHint(s))}
              >
                {hintState.level === 0 ? "Reveal Hint 1" : hintState.exhausted ? "All hints revealed — finish it yourself" : `Reveal Hint ${hintState.level + 1}`}
              </button>
              <p className="text-xs text-ink-500">Solving unaided earns full XP; each hint used lowers it — hints are help, not a shortcut.</p>
            </div>
          )}
        </Section>
      )
      )}

      {/* Break Brain-Saver */}
      <Section title={labels.brainSaver} icon={<Timer className="h-4 w-4" />} defaultOpen={false}>
        <label className="flex cursor-pointer items-start gap-2 text-ink-700">
          <input type="checkbox" checked={brainSaver} onChange={(e) => setBrainSaver(e.target.checked)} className="mt-1 accent-brand-600" />
          <span>
            <span className="font-bold">Opt in to the Brain-Saver drip.</span>{" "}
            Due reviews appear on your Hub each day — 5 minutes of light review on the concepts you actually got wrong. There is no push notification, only the in-app queue.
          </span>
        </label>
        {brainSaver && (
          <div className="mt-3 rounded-xl bg-ink-50 p-3 dark:bg-ink-800">
            {strugglingConcepts.length > 0 ? (
              <>
                <p className="font-bold">Your hardest concepts right now:</p>
                <ul className="mt-1 list-disc space-y-1 pl-5">
                  {strugglingConcepts.slice(0, 5).map((c, i) => <li key={i}>{c}</li>)}
                </ul>
                <p className="mt-2 text-xs text-ink-500">Review one of these during your next break — 5 minutes, from memory, then check the guide.</p>
              </>
            ) : (
              <p className="text-ink-600">Nothing here yet — answer some practice questions first. The concepts you miss will show up here for break-time review.</p>
            )}
          </div>
        )}
      </Section>
    </div>
  );
}
