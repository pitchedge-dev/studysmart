"use client";

import { isTypingTarget, saveResume, chime } from "@/lib/ux51";
import { useEffect, useMemo, useState } from "react";
import { BookOpen, Layers, Loader2, RotateCcw, Zap } from "lucide-react";
import { listMyGuides, type StudyGuideRow } from "@/lib/supabase";
import BlitzMode from "@/components/BlitzMode";
import { InfinitePracticeLaunch } from "@/components/InfinitePractice";
import { recordActivityNow } from "@/lib/activity";
import { recordStudyPactActivity } from "@/lib/studyPactClient";
import {
  SM2_QUALITY,
  sm2Schedule,
  todayDateKey,
  type Sm2Grade,
  type Sm2State,
} from "@/lib/review";

/**
 * Standalone Flashcards section (Dec 1–3 mega-spec, item 9).
 *
 * Decks are built from the student's OWN saved guides — key terms
 * (front: term, back: definition) plus concept cards (front: concept
 * title, back: definition/formula). Nothing is premade: a student
 * with no guides has no cards, and the empty state says so.
 *
 * Spaced repetition is the real SM-2 from lib/review.ts (the same
 * scheduler the Review queue uses): Hard / Good / Instant (+ Again for
 * "didn't know") set the next review date, due cards surface first,
 * and a card rated Again or Hard goes back into the SAME session
 * queue so a missed term is re-tested before the session ends.
 * Progress lives in localStorage (per-card SM-2 state) — no server
 * table needed, and nothing leaves the device.
 */

type Flashcard = {
  id: string;
  front: string;
  back: string;
  guideTitle: string;
  guideId: string;
};

type StoredState = Record<string, Sm2State & { nextReviewAt: string }>;

const STORAGE_KEY = "studysmart-flashcards-v1";

function loadStored(): StoredState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as StoredState;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function saveStored(state: StoredState) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Storage full/blocked: the session still works, it just won't persist.
  }
}

function cardsFromRow(row: StudyGuideRow): Flashcard[] {
  const guide = (row.guide ?? {}) as Record<string, unknown>;
  const title =
    (guide.guideTitle as string | undefined) ||
    (guide.title as string | undefined) ||
    row.topic ||
    "Study guide";
  const out: Flashcard[] = [];
  const seen = new Set<string>();
  const push = (front: string, back: string) => {
    const f = (front ?? "").trim();
    const b = (back ?? "").trim();
    if (!f || !b) return;
    const key = f.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ id: `${row.id}::${key}`, front: f, back: b, guideTitle: title, guideId: row.id });
  };
  const keyTerms = guide.keyTerms as Array<{ term?: string; definition?: string }> | undefined;
  for (const t of keyTerms ?? []) push(t.term ?? "", t.definition ?? "");
  const modules = guide.modules as Array<{
    concepts?: Array<{ title?: string; formulaOrDefinition?: string; explanation?: string }>;
  }> | undefined;
  for (const mod of modules ?? []) {
    for (const c of mod.concepts ?? []) {
      push(c.title ?? "", c.formulaOrDefinition ?? c.explanation ?? "");
    }
  }
  return out;
}

const GRADE_LABELS: Array<{ grade: Sm2Grade; label: string; hint: string }> = [
  { grade: "again", label: "Again", hint: "Didn't know it" },
  { grade: "hard", label: "Hard", hint: "Got it, barely" },
  { grade: "good", label: "Good", hint: "Got it" },
  { grade: "easy", label: "Instant", hint: "Instant recall" },
];

export default function Flashcards({ userId }: { userId: string | null }) {
  const [rows, setRows] = useState<StudyGuideRow[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedGuideId, setSelectedGuideId] = useState<string | "all">("all");
  const [stored, setStored] = useState<StoredState>({});
  const [queue, setQueue] = useState<Flashcard[]>([]);
  const [flipped, setFlipped] = useState(false);
  const [lastGrade, setLastGrade] = useState<string | null>(null);
  const [doneCount, setDoneCount] = useState(0);
  /** 60-Second Blitz (Batch 3, item 2) — rapid round over this deck. */
  const [showBlitz, setShowBlitz] = useState(false);

  useEffect(() => {
    if (!userId) {
      setRows([]);
      return;
    }
    setRows(null);
    listMyGuides(userId)
      .then((r) => {
        setRows(r.filter((row) => row.kind === "guide"));
        setLoadError(null);
      })
      .catch(() => {
        setRows([]);
        setLoadError("Couldn't load your guides — flashcards need your saved guides.");
      });
  }, [userId]);

  useEffect(() => {
    setStored(loadStored());
  }, []);

  const decks = useMemo(() => {
    const all = (rows ?? []).flatMap(cardsFromRow);
    return all;
  }, [rows]);

  const visibleCards = useMemo(() => {
    const cards = selectedGuideId === "all" ? decks : decks.filter((c) => c.guideId === selectedGuideId);
    const today = todayDateKey();
    // Due (or never-seen) cards first, then the rest — the queue is
    // built fresh per deck selection so a new deck starts clean.
    const due = cards.filter((c) => {
      const s = stored[c.id];
      return !s || s.nextReviewAt <= today;
    });
    const notDue = cards.filter((c) => {
      const s = stored[c.id];
      return !!s && s.nextReviewAt > today;
    });
    return { due, notDue, total: cards.length };
  }, [decks, selectedGuideId, stored]);

  const dueCount = visibleCards.due.length;

  function startSession() {
    // Due cards first, then not-due ones (a full review still covers
    // everything in the deck when the student wants it).
    setQueue([...visibleCards.due, ...visibleCards.notDue]);
    setFlipped(false);
    setLastGrade(null);
    setDoneCount(0);
  }

  const current = queue[0] ?? null;
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target) || !current) return;
      if (e.code === "Space") { e.preventDefault(); setFlipped((v) => !v); }
      if (flipped && ["1","2","3","4"].includes(e.key)) grade(GRADE_LABELS[Number(e.key)-1].grade);
    };
    window.addEventListener("keydown", h); return () => window.removeEventListener("keydown", h);
  });
  useEffect(() => { if (current) saveResume({kind:"Flashcards",id:current.id,title:current.front.slice(0,60),index:doneCount,total:doneCount+queue.length}); }, [current?.id]);

  function grade(grade: Sm2Grade) {
    if (!current) return;
    const prev: Sm2State = stored[current.id] ?? { reps: 0, easeFactor: 2.5, intervalDays: 1 };
    const { state, nextReviewAt, nextIntervalDays } = sm2Schedule(prev, SM2_QUALITY[grade]);
    const next = { ...stored, [current.id]: { ...state, nextReviewAt } };
    setStored(next);
    saveStored(next);
    setLastGrade(
      grade === "again"
        ? "Back in the queue — you'll see this one again before the session ends."
        : `Next review in ${nextIntervalDays} day${nextIntervalDays === 1 ? "" : "s"} (${nextReviewAt}).`
    );
    setDoneCount((n) => n + 1);
    // Study Pact: each graded card is one real flashcard review.
    if (userId) recordStudyPactActivity("flashcards");
    setFlipped(false);
    // Missed terms resurface: Again/Hard go to the back of the queue.
    const rest = queue.slice(1);
    if (grade === "again" || grade === "hard") {
      setQueue([...rest, current]);
    } else {
      setQueue(rest);
    }
  }

  if (!userId) {
    return (
      <div className="space-y-4">
        <div className="card p-6 text-center">
          <Layers className="mx-auto h-8 w-8 text-brand-600" />
          <p className="mt-3 text-lg font-bold tracking-tight">Flashcards</p>
          <p className="mt-1 text-sm leading-relaxed text-ink-600">
            Sign in to see flashcards from your saved study guides — every card comes from a guide you generated.
          </p>
          {/* 60-Second Blitz (Dec 5 fix) — the entry point lives here
              too, so the mode is findable before any deck exists. With
              no cards yet BlitzMode says so honestly instead of
              opening an empty round. */}
          <button type="button" onClick={() => setShowBlitz((v) => !v)} className="btn-secondary mt-4">
            <Zap className="h-4 w-4" /> {showBlitz ? "Hide Blitz" : "60-Second Blitz"}
          </button>
        </div>
        {showBlitz && <BlitzMode items={[]} scope="flashcards" />}
      </div>
    );
  }

  if (rows === null) {
    return (
      <div className="card flex items-center justify-center gap-2 p-6 text-sm text-ink-600">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading your decks…
      </div>
    );
  }

  if (decks.length === 0) {
    return (
      <div className="space-y-4">
        <div className="card p-6 text-center">
          <Layers className="mx-auto h-8 w-8 text-brand-600" />
          <p className="mt-3 text-lg font-bold tracking-tight">No flashcards yet</p>
          <p className="mt-1 text-sm leading-relaxed text-ink-600">
            Flashcards come from your study guides — generate a guide first (100+ photos of notes welcome there; every photo is read), and its key terms and concepts become cards here.
          </p>
          {loadError && <p className="mt-2 text-sm text-rose-600">{loadError}</p>}
          {/* 60-Second Blitz (Dec 5 fix) — same entry point as the
              deck view, so the mode is findable with no decks yet. */}
          <button type="button" onClick={() => setShowBlitz((v) => !v)} className="btn-secondary mt-4">
            <Zap className="h-4 w-4" /> {showBlitz ? "Hide Blitz" : "60-Second Blitz"}
          </button>
        </div>
        {showBlitz && <BlitzMode items={[]} scope="flashcards" />}
      </div>
    );
  }

  const guideOptions = (rows ?? []).filter((r) => cardsFromRow(r).length > 0);

  return (
    <div className="space-y-4">
      <div className="card p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="flash-deck" className="text-sm font-bold tracking-tight text-ink-900">
            Deck
          </label>
          <select
            id="flash-deck"
            value={selectedGuideId}
            onChange={(e) => {
              setSelectedGuideId(e.target.value as string | "all");
              setQueue([]);
              setFlipped(false);
              setLastGrade(null);
            }}
            className="input max-w-xs"
          >
            <option value="all">All guides ({decks.length} cards)</option>
            {guideOptions.map((r) => (
              <option key={r.id} value={r.id}>
                {((r.guide as Record<string, unknown>).guideTitle as string | undefined) || r.topic} (
                {cardsFromRow(r).length} cards)
              </option>
            ))}
          </select>
          <span className="text-sm text-ink-600">
            {dueCount} due today · {visibleCards.total} in this deck
          </span>
          <button type="button" onClick={startSession} className="btn-primary ml-auto">
            <BookOpen className="h-4 w-4" /> {queue.length > 0 ? "Restart session" : "Start reviewing"}
          </button>
          <button
            type="button"
            onClick={() => setShowBlitz((v) => !v)}
            className="btn-secondary"
          >
            <Zap className="h-4 w-4" /> {showBlitz ? "Hide Blitz" : "60-Second Blitz"}
          </button>
          {/* Wave 43 Job J — Infinite Practice Endless Mode from this
              deck's real cards, alongside the standard modes. */}
          <InfinitePracticeLaunch
            topic={
              selectedGuideId === "all"
                ? "My flashcards"
                : (decks.find((c) => c.guideId === selectedGuideId)
                    ?.guideTitle ?? "My flashcards")
            }
            sourceKind="flashcards"
            sourceText={() =>
              (selectedGuideId === "all"
                ? decks
                : decks.filter((c) => c.guideId === selectedGuideId)
              )
                .map((c) => `${c.front}: ${c.back}`)
                .join("\n")
            }
            userId={userId}
          />
        </div>
        {loadError && <p className="mt-2 text-sm text-rose-600">{loadError}</p>}
      </div>

      {showBlitz && (
        <BlitzMode
          items={(selectedGuideId === "all" ? decks : decks.filter((c) => c.guideId === selectedGuideId)).map(
            (c) => ({ prompt: c.front, answer: c.back })
          )}
          scope="flashcards"
          onFinish={(r) => {
            // Record each correct Blitz answer through the normal path
            // (+10 coins each — the standard per-correct rate, matching
            // lib/blitz.ts BLITZ_XP_PER_CORRECT).
            for (let i = 0; i < r.correct; i++) {
              recordActivityNow("question", { correct: true, userId });
            }
          }}
        />
      )}

      {queue.length === 0 && doneCount > 0 && (
        <div className="card p-6 text-center">
          <p className="text-lg font-bold tracking-tight">Session complete</p>
          <p className="mt-1 text-sm text-ink-600">
            You reviewed {doneCount} card{doneCount === 1 ? "" : "s"}. Cards you marked Again or Hard will be due again tomorrow.
          </p>
          <button type="button" onClick={startSession} className="btn-secondary mt-4">
            <RotateCcw className="h-4 w-4" /> Review again
          </button>
        </div>
      )}

      {current && (
        <div className="card mx-auto max-w-2xl p-4 sm:p-6">
          <div className="flex items-center justify-between text-xs font-semibold text-ink-400">
            <span>{current.guideTitle}</span>
            <span>
              {doneCount + 1} of {doneCount + queue.length}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setFlipped((f) => !f)}
            className="mt-3 flex min-h-44 w-full cursor-pointer flex-col items-center justify-center rounded-2xl border border-ink-200 bg-white px-6 py-8 text-center shadow-sm transition hover:border-brand-300"
            aria-label={flipped ? "Show question" : "Flip card to see answer"}
          >
            <span className="text-xs font-bold uppercase tracking-wider text-ink-400">
              {flipped ? "Answer — tap to flip back" : "Tap or Space to flip"}
            </span>
            <span className="mt-3 text-xl font-bold leading-snug text-ink-900">{flipped ? current.back : current.front}</span>
          </button>
          {flipped ? (
            <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {GRADE_LABELS.map((g) => (
                <button
                  key={g.grade}
                  type="button"
                  onClick={() => grade(g.grade)}
                  className="rounded-xl border border-ink-200 bg-white px-3 py-2.5 text-sm font-bold text-ink-800 shadow-sm transition hover:border-brand-300 hover:bg-brand-50/50"
                  title={g.hint}
                >
                  {g.label}
                  <span className="block text-xs font-medium text-ink-400">{g.hint}</span>
                </button>
              ))}
            </div>
          ) : (
            <p className="mt-4 text-center text-sm text-ink-500">Think of the answer, then flip the card and grade yourself honestly.</p>
          )}
          {lastGrade && <p className="mt-3 text-center text-sm font-medium text-ink-600">{lastGrade}</p>}
        </div>
      )}

      {queue.length === 0 && doneCount === 0 && (
        <div className="card p-6 text-center">
          <p className="text-sm leading-relaxed text-ink-600">
            {dueCount > 0
              ? `${dueCount} card${dueCount === 1 ? " is" : "s are"} due today. Start a session to review them — cards you miss come back before the session ends.`
              : "Nothing is due today — everything in this deck is scheduled for later. Start a session anyway to review ahead."}
          </p>
          <button type="button" onClick={startSession} className="btn-primary mt-4">
            <BookOpen className="h-4 w-4" /> Start reviewing
          </button>
        </div>
      )}
    </div>
  );
}
