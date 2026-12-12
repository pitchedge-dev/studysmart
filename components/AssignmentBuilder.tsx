"use client";

import { useEffect, useRef, useState } from "react";
import { GripVertical, Plus, Trash2, Wand2, X } from "lucide-react";
import {
  adjustQuestionCount,
  assignmentToGameData,
  blankQuestion,
  encodeAssignmentDescription,
  MAX_ASSIGNMENT_QUESTIONS,
  MAX_DIAGRAM_BYTES,
  MAX_ENCODED_ASSIGNMENT_CHARS,
  validateAssignmentDoc,
  QUESTION_BLOCK_TYPES,
  type ArenaGameQuestion,
  type AssignmentDoc,
  type AssignmentQuestion,
  type QuestionBlockType,
} from "@/lib/assignmentBuilder";
import { ASSIGNMENT_SUBJECTS, type AssignmentSubject } from "@/lib/symbolPalettes";
import {
  createSchoolTask,
  createStudyModeSession,
  listSchedulePeriods,
  type SchedulePeriodRow,
} from "@/lib/schoolSupabase";
import { DEFAULT_STUDY_MODE_SETTINGS } from "@/lib/studyMode";
import { authedFetch } from "@/lib/authedFetch";
import { getMyProfile } from "@/lib/supabase";
import type { AgeTierId } from "@/lib/ageTier";
import type { RegisteredSchool } from "@/lib/school";
import SymbolPalette from "@/components/SymbolPalette";
import BattleArena, { type GameData } from "@/components/BattleArena";
import AssignmentVersions from "@/components/AssignmentVersions";

/** Local-only backup when the school_tasks save fails outright. */
const LOCAL_ASSIGNMENTS_KEY = "studysmart-assignments-local";

const QUICK_COUNTS = [5, 10, 15, 20];

/** Pull the first {...} JSON object out of a model reply, or null. */
function extractJsonObject(text: string): Record<string, unknown> | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const parsed: unknown = JSON.parse(text.slice(start, end + 1));
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function isGameQuestion(v: unknown): v is ArenaGameQuestion {
  if (typeof v !== "object" || v === null) return false;
  const q = v as Record<string, unknown>;
  return (
    typeof q.question === "string" &&
    q.question.trim().length > 0 &&
    Array.isArray(q.options) &&
    q.options.length === 4 &&
    q.options.every((o) => typeof o === "string" && o.trim().length > 0) &&
    typeof q.correctAnswer === "string" &&
    (q.options as string[]).includes(q.correctAnswer)
  );
}

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * Assignment Builder — a new tab inside /school-admin (Dec 5).
 *
 * Teachers build a real assignment in 3 steps (title → subject →
 * question count), drag blocks onto a canvas, type directly into
 * question cards with a subject-adaptive symbol palette docked above,
 * get AI help drafting one card at a time, then publish: assign to a
 * class period, export a printable / Notability PDF, or launch the
 * assignment as a Battle Arena game. Nothing here is placeholder
 * content — empty fields stay empty until the teacher (or the AI
 * draft, which the teacher can edit) fills them.
 */
export default function AssignmentBuilder({
  school,
  userId,
  token,
}: {
  school: RegisteredSchool;
  userId: string;
  token: string | null;
  email: string | null;
}) {
  const [title, setTitle] = useState("");
  const [subject, setSubject] = useState<AssignmentSubject | "">("");
  const [countInput, setCountInput] = useState("10");
  const [questions, setQuestions] = useState<AssignmentQuestion[]>(() =>
    adjustQuestionCount([], 10)
  );
  const [hintOnly, setHintOnly] = useState(false);
  const [studyModeOn, setStudyModeOn] = useState(false);
  const [periods, setPeriods] = useState<SchedulePeriodRow[]>([]);
  const [periodId, setPeriodId] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [aiBusy, setAiBusy] = useState<Record<string, boolean>>({});
  const [aiError, setAiError] = useState<Record<string, string>>({});

  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const dragPayload = useRef<{ kind: "block"; type: QuestionBlockType } | { kind: "card"; id: string } | null>(null);

  const [showVersions, setShowVersions] = useState(false);
  const [launching, setLaunching] = useState(false);
  const [launchError, setLaunchError] = useState<string | null>(null);
  const [launchNote, setLaunchNote] = useState<string | null>(null);
  const [launchedGame, setLaunchedGame] = useState<{ game: GameData; key: number } | null>(null);
  /** The teacher's own profile tier (Wave 10): threaded into the
   *  /api/chat drafting calls and the /api/generate-game top-up
   *  below, so the drafted questions are worded for the teacher's
   *  level instead of Middle. (The game itself is for the class —
   *  the teacher's tier is only the drafting level; the class
   *  grade picker lives on the bell-ringer, not here.) Loaded once
   *  per teacher; null while unknown. */
  const [teacherAgeTier, setTeacherAgeTier] = useState<AgeTierId | null>(null);
  useEffect(() => {
    if (!userId) {
      setTeacherAgeTier(null);
      return;
    }
    let cancelled = false;
    void getMyProfile(userId)
      .then((profile) => {
        if (!cancelled) setTeacherAgeTier(profile?.age_tier ?? null);
      })
      .catch(() => {
        if (!cancelled) setTeacherAgeTier(null);
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  /** The field the palette inserts into (last-focused text field). */
  const activeFieldRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    void listSchedulePeriods(school.id).then((rows) => {
      if (!cancelled) setPeriods(rows);
    });
    return () => {
      cancelled = true;
    };
  }, [school.id]);

  function currentDoc(): AssignmentDoc {
    return { title: title.trim(), subject, questions, hintOnly, studyMode: studyModeOn };
  }

  function changeCount(raw: string) {
    setCountInput(raw);
    const n = parseInt(raw, 10);
    if (Number.isFinite(n)) {
      setQuestions((prev) => adjustQuestionCount(prev, n));
    }
  }

  function updateQuestion(id: string, patch: Partial<AssignmentQuestion>) {
    setQuestions((prev) => prev.map((q) => (q.id === id ? { ...q, ...patch } : q)));
  }

  function changeQuestionType(id: string, type: QuestionBlockType) {
    setQuestions((prev) =>
      prev.map((q) => {
        if (q.id !== id) return q;
        const fresh = blankQuestion(type);
        // Keep the id and any prompt already typed; reset the
        // type-specific fields so stale options/parts don't linger.
        return { ...fresh, id: q.id, prompt: q.prompt };
      })
    );
  }

  function addBlock(type: QuestionBlockType, atIndex?: number) {
    setQuestions((prev) => {
      const next = [...prev];
      const card = blankQuestion(type);
      if (atIndex === undefined || atIndex >= next.length) next.push(card);
      else next.splice(atIndex, 0, card);
      setCountInput(String(next.length));
      return next;
    });
  }

  function removeQuestion(id: string) {
    setQuestions((prev) => {
      const next = prev.filter((q) => q.id !== id);
      setCountInput(String(next.length));
      return next;
    });
  }

  function moveQuestion(id: string, dir: -1 | 1) {
    setQuestions((prev) => {
      const i = prev.findIndex((q) => q.id === id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= prev.length) return prev;
      const next = [...prev];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  }

  function reorderCard(draggedId: string, toIndex: number) {
    setQuestions((prev) => {
      const from = prev.findIndex((q) => q.id === draggedId);
      if (from < 0) return prev;
      const next = [...prev];
      const [card] = next.splice(from, 1);
      const clamped = Math.max(0, Math.min(next.length, toIndex > from ? toIndex - 1 : toIndex));
      next.splice(clamped, 0, card);
      return next;
    });
  }

  function trackFocus(el: HTMLInputElement | HTMLTextAreaElement) {
    activeFieldRef.current = el;
  }

  // ------------------------------------------------------------------
  // Diagram image upload (≤50 MB, same guard as Homework Help).
  // ------------------------------------------------------------------
  function onDiagramFile(q: AssignmentQuestion, file: File | undefined) {
    if (!file) return;
    if (file.size > MAX_DIAGRAM_BYTES) {
      setAiError((prev) => ({
        ...prev,
        [q.id]: `“${file.name}” is over 50 MB — use a smaller image.`,
      }));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      updateQuestion(q.id, {
        imageDataUrl: typeof reader.result === "string" ? reader.result : null,
        imageName: file.name,
      });
    };
    reader.onerror = () => {
      setAiError((prev) => ({ ...prev, [q.id]: "That image could not be read — try another file." }));
    };
    reader.readAsDataURL(file);
  }

  // ------------------------------------------------------------------
  // AI Auto-Fill / Generate Similar — one card at a time, via the
  // existing /api/chat provider chain. The reply must be JSON; if it
  // is not usable, the card shows an honest error and keeps whatever
  // the teacher already typed. Never a canned fake question.
  // ------------------------------------------------------------------
  async function aiDraft(q: AssignmentQuestion, mode: "fill" | "similar") {
    if (aiBusy[q.id]) return;
    setAiBusy((prev) => ({ ...prev, [q.id]: true }));
    setAiError((prev) => ({ ...prev, [q.id]: "" }));
    try {
      const typeLine =
        q.type === "multiple-choice"
          ? `Return exactly: {"prompt": "...", "options": ["...", "...", "...", "..."], "correctOption": 0, "answerKey": "one-sentence explanation of the correct answer"} — correctOption is the index (0-3) of the right option.`
          : q.type === "free-response" || q.type === "diagram"
            ? `Return exactly: {"prompt": "...", "answerKey": "..."} — answerKey is the expected answer.`
            : q.type === "fill-blank"
              ? `Return exactly: {"prompt": "a sentence with ____ where the answer goes", "answerKey": "the missing word or phrase"}.`
              : q.type === "multi-part"
                ? `Return exactly: {"prompt": "...", "parts": ["a) ...", "b) ...", "c) ..."]} — three sub-questions labelled a, b, c.`
                : `Return exactly: {"prompt": "...", "pairs": [{"left": "...", "right": "..."}, {"left": "...", "right": "..."}, {"left": "...", "right": "..."}]} — at least 3 matching pairs.`;
      const idea =
        mode === "similar" && q.prompt.trim()
          ? `Write a NEW question similar in topic and difficulty to this one, but with different numbers, wording, or examples: "${q.prompt.trim()}".`
          : q.prompt.trim()
            ? `Draft a question on this idea: "${q.prompt.trim()}".`
            : `Draft one fresh question at a normal class level.`;
      const res = await authedFetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          // ageTier (Wave 10): the teacher's profile tier — the
          // route words the drafted question for it instead of
          // Middle. (authedFetch already lets the route fall back
          // to the profile; the body makes it explicit.)
          ageTier: teacherAgeTier ?? undefined,
          messages: [
            {
              role: "user",
              content: `You are helping a teacher write one assignment question. Reply with JSON only — no other text, no markdown fences.\nSubject: ${subject || "general"}. Assignment: "${title.trim() || "Untitled assignment"}".\nQuestion type: ${QUESTION_BLOCK_TYPES.find((b) => b.type === q.type)?.label ?? q.type}.\n${idea}\n${typeLine}`,
            },
          ],
        }),
      });
      const data = (await res.json()) as { reply?: string; error?: string };
      if (!res.ok || typeof data.reply !== "string") {
        throw new Error(data.error || "The AI did not answer.");
      }
      const parsed = extractJsonObject(data.reply);
      if (!parsed || typeof parsed.prompt !== "string" || !parsed.prompt.trim()) {
        throw new Error("The AI's draft was not usable — try again or type the question yourself.");
      }
      const patch: Partial<AssignmentQuestion> = { prompt: parsed.prompt.trim() };
      if (q.type === "multiple-choice") {
        if (
          !Array.isArray(parsed.options) ||
          parsed.options.length !== 4 ||
          !parsed.options.every((o) => typeof o === "string" && o.trim()) ||
          typeof parsed.correctOption !== "number" ||
          parsed.correctOption < 0 ||
          parsed.correctOption > 3
        ) {
          throw new Error("The AI's draft was missing options or a correct answer — try again.");
        }
        patch.options = (parsed.options as string[]).map((o) => o.trim());
        patch.correctOption = parsed.correctOption;
        if (typeof parsed.answerKey === "string") patch.answerKey = parsed.answerKey;
      } else if (q.type === "multi-part") {
        if (!Array.isArray(parsed.parts) || parsed.parts.length === 0) {
          throw new Error("The AI's draft was missing the sub-parts — try again.");
        }
        patch.parts = (parsed.parts as unknown[])
          .filter((p): p is string => typeof p === "string")
          .slice(0, 3);
      } else if (q.type === "matching") {
        if (!Array.isArray(parsed.pairs) || parsed.pairs.length < 2) {
          throw new Error("The AI's draft was missing matching pairs — try again.");
        }
        patch.pairs = (parsed.pairs as unknown[])
          .filter((p): p is Record<string, unknown> => typeof p === "object" && p !== null)
          .map((p) => ({
            left: typeof p.left === "string" ? p.left : "",
            right: typeof p.right === "string" ? p.right : "",
          }))
          .filter((p) => p.left.trim() && p.right.trim());
      } else if (typeof parsed.answerKey === "string") {
        patch.answerKey = parsed.answerKey;
      }
      updateQuestion(q.id, patch);
    } catch (e) {
      setAiError((prev) => ({
        ...prev,
        [q.id]: e instanceof Error ? e.message : "The AI draft failed — try again.",
      }));
    } finally {
      setAiBusy((prev) => ({ ...prev, [q.id]: false }));
    }
  }

  // ------------------------------------------------------------------
  // Publish: Assign to Class Period.
  // ------------------------------------------------------------------
  async function assign() {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    setError(null);
    const doc = currentDoc();
    const problems = validateAssignmentDoc(doc);
    if (problems.length > 0) {
      setError(problems.join(" "));
      setBusy(false);
      return;
    }
    const encoded = encodeAssignmentDescription(doc);
    if (encoded.length > MAX_ENCODED_ASSIGNMENT_CHARS) {
      setError(
        "This assignment is too large to save — usually a very large diagram image. Use a smaller image, then try again."
      );
      setBusy(false);
      return;
    }
    const period = periods.find((p) => p.id === periodId);
    const periodLabel = period ? `${period.period} · ${period.class_name}` : "the whole school";
    const task = await createSchoolTask(
      {
        school_id: school.id,
        created_by: userId,
        title: doc.title,
        description: encoded,
        class_name: period ? `${period.period} · ${period.class_name}` : "",
        due_date: dueDate || null,
        hint_only: hintOnly,
        guide_id: null,
        calculator_permission: "full",
      },
      token
    );
    if (!task) {
      // Honest fallback: keep the teacher's work on this device and
      // say plainly that students will NOT see it yet.
      try {
        const raw = window.localStorage.getItem(LOCAL_ASSIGNMENTS_KEY);
        const arr: unknown[] = raw ? (JSON.parse(raw) as unknown[]) : [];
        arr.push({ doc, savedAt: new Date().toISOString(), schoolId: school.id });
        window.localStorage.setItem(LOCAL_ASSIGNMENTS_KEY, JSON.stringify(arr));
        setMessage(
          `“${doc.title}” is saved on this device only — the school task could not be saved, so students won't see it yet. Try assigning again, or export the printable PDF.`
        );
      } catch {
        setError("Could not save the assignment — the school task save failed and this device's storage is unavailable.");
      }
      setBusy(false);
      return;
    }
    if (studyModeOn) {
      const endsAt = new Date(Date.now() + 45 * 60 * 1000).toISOString();
      const session = await createStudyModeSession(
        {
          school_id: school.id,
          teacher_id: userId,
          assignment_id: task.id,
          settings: { ...DEFAULT_STUDY_MODE_SETTINGS },
          ends_at: endsAt,
        },
        token
      );
      if (session) {
        setMessage(
          `Assigned “${doc.title}” to ${periodLabel}${dueDate ? `, due ${dueDate}` : ""} — Study Mode is live for 45 minutes. Students see the lock badge now.`
        );
      } else {
        setMessage(
          `Assigned “${doc.title}” to ${periodLabel}${dueDate ? `, due ${dueDate}` : ""} — but Study Mode could not be started (the study-mode tables may not be set up yet). The assignment itself is assigned.`
        );
      }
    } else {
      setMessage(
        `Assigned “${doc.title}” to ${periodLabel}${dueDate ? `, due ${dueDate}` : ""}${hintOnly ? " (Hint-Only — the tutor gives hints, never the answer)." : "."}`
      );
    }
    setBusy(false);
  }

  // ------------------------------------------------------------------
  // Publish: Export as Printable / Notability PDF (window.print(),
  // same pattern as the existing WorksheetSection — the printed PDF
  // is what opens in Notability; there is no native integration).
  // ------------------------------------------------------------------
  function exportPrint() {
    const doc = currentDoc();
    const problems = validateAssignmentDoc(doc);
    if (problems.length > 0) {
      setError(problems.join(" "));
      return;
    }
    const lines = (n: number) =>
      Array.from({ length: n }, () => '<div class="line">&nbsp;</div>').join("");
    const body = doc.questions
      .map((q, i) => {
        const n = i + 1;
        let extra = "";
        if (q.type === "multiple-choice") {
          extra = `<ol class="opts">${q.options
            .map((o) => `<li>${esc(o)}</li>`)
            .join("")}</ol>${lines(2)}`;
        } else if (q.type === "multi-part") {
          extra = q.parts
            .filter((p) => p.trim())
            .map((p, pi) => `<p><strong>${"abc"[pi]})</strong> ${esc(p)}</p>${lines(2)}`)
            .join("");
        } else if (q.type === "matching") {
          extra = `<table>${q.pairs
            .filter((p) => p.left.trim() && p.right.trim())
            .map(
              (p, pi) =>
                `<tr><td>${pi + 1}. ${esc(p.left)}</td><td>____ ${esc(p.right)}</td></tr>`
            )
            .join("")}</table><p class="note">Write the matching letter next to each number.</p>`;
        } else if (q.type === "diagram" && q.imageDataUrl) {
          extra = `<img src="${q.imageDataUrl}" alt="Diagram for question ${n}" style="max-width:100%;max-height:300px" />${lines(4)}`;
        } else {
          extra = lines(4);
        }
        return `<div class="q"><p><strong>${n}.</strong> ${esc(q.prompt)}</p>${extra}</div>`;
      })
      .join("");
    const key = doc.questions
      .map((q, i) => {
        const n = i + 1;
        let a = q.answerKey.trim();
        if (q.type === "multiple-choice" && q.correctOption !== null) {
          a = `${"ABCD"[q.correctOption]} — ${esc(q.options[q.correctOption] ?? "")}${a ? ` (${esc(a)})` : ""}`;
        } else if (q.type === "multi-part") {
          a = q.parts.map((p, pi) => `${"abc"[pi]}) ${esc(p)}`).join("; ") || a;
        } else if (q.type === "matching") {
          a = q.pairs.map((p) => `${esc(p.left)} = ${esc(p.right)}`).join("; ");
        }
        return `<p><strong>${n}.</strong> ${a ? esc(a) : "—"}</p>`;
      })
      .join("");
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(doc.title)}</title><style>body{font-family:system-ui,sans-serif;max-width:700px;margin:32px auto;padding:0 24px;color:#111}h1{font-size:20px}.meta{color:#666;font-size:14px}.q{margin:20px 0;page-break-inside:avoid}.line{border-bottom:1px solid #ccc;height:24px}.opts{list-style-type:lower-alpha}.note{color:#666;font-size:13px}table{border-collapse:collapse}td{padding:4px 16px 4px 0}.key{page-break-before:always}</style></head><body><h1>${esc(doc.title)}</h1><p class="meta">${esc(doc.subject || "Assignment")} · Name: ______________________ &nbsp; Date: ______________</p>${body}<div class="key"><h2>Answer Key — ${esc(doc.title)}</h2><p class="meta">For the teacher — do not hand out with the worksheet.</p>${key}</div></body></html>`;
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

  // ------------------------------------------------------------------
  // Publish: Launch as Battle Arena Game. The assignment's own
  // Multiple Choice questions play as-is; only when there are fewer
  // than 10 does the game call /api/generate-game for the missing
  // ones (the API is never asked to re-write questions that already
  // exist). The game opens right here in the portal via BattleArena's
  // initialGame channel — no page reload, no new route.
  // ------------------------------------------------------------------
  async function launchArena() {
    if (launching) return;
    setLaunching(true);
    setLaunchError(null);
    setLaunchNote(null);
    const doc = currentDoc();
    if (!doc.title.trim()) {
      setLaunchError("Give the assignment a title first — the game needs a name.");
      setLaunching(false);
      return;
    }
    const { game, converted } = assignmentToGameData(doc);
    const need = Math.max(0, 10 - converted);
    let questions = [...game.questions];
    let toppedUp = 0;
    let note: string | null = null;
    if (need > 0) {
      try {
        const res = await authedFetch("/api/generate-game", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            // ageTier (Wave 10): the teacher's profile tier — the
            // route words the top-up questions for it instead of
            // Middle when no education level was sent.
            ageTier: teacherAgeTier ?? undefined,
            topicOrNotes: `${doc.title} (${doc.subject || "general"}). Write ${need} NEW multiple-choice questions for a class game on this topic. Do NOT repeat or rephrase these questions: ${questions.map((q) => q.question).join(" | ") || "none yet"}.`,
            step: "full",
            questionCount: need,
          }),
        });
        const data = (await res.json()) as { questions?: unknown[]; error?: string };
        if (!res.ok) throw new Error(data.error || "Game generation failed.");
        const extra = (data.questions ?? []).filter(isGameQuestion).filter(
          (q) =>
            !questions.some(
              (e) => e.question.trim().toLowerCase() === q.question.trim().toLowerCase()
            )
        );
        questions = [...questions, ...extra];
        toppedUp = extra.length;
      } catch (e) {
        if (converted === 0) {
          setLaunchError(
            `Could not generate the game — ${e instanceof Error ? e.message : "the game API did not answer."} Add at least one finished multiple-choice question and try again.`
          );
          setLaunching(false);
          return;
        }
        note = "The extra questions could not be generated, so the game plays with your questions only.";
      }
    }
    if (questions.length === 0) {
      setLaunchError("Add at least one finished multiple-choice question (4 options + a correct answer) to launch a game.");
      setLaunching(false);
      return;
    }
    setLaunchedGame({
      game: { ...game, questions },
      key: Date.now(),
    });
    if (note) {
      setLaunchNote(note);
    } else if (toppedUp > 0) {
      setLaunchNote(`Game built from your ${converted} question(s) plus ${toppedUp} generated to reach 10.`);
    } else {
      setLaunchNote(`Game built from your ${converted} question(s).`);
    }
    setLaunching(false);
  }

  // ------------------------------------------------------------------
  // Launched game view.
  // ------------------------------------------------------------------
  if (launchedGame) {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setLaunchedGame(null)}
            className="rounded-lg border border-ink-300 px-3 py-1.5 text-sm font-bold dark:border-ink-600"
          >
            ← Back to Assignment Builder
          </button>
          {launchNote && <p className="text-sm text-ink-600 dark:text-ink-300">{launchNote}</p>}
        </div>
        <BattleArena
          guideTopic={title.trim() || "Assignment Game"}
          ageTier={teacherAgeTier ?? undefined}
          initialGame={launchedGame.game}
          initialGameKey={launchedGame.key}
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <header>
        <h2 className="text-xl font-bold text-ink-900 dark:text-white">Assignment Builder</h2>
        <p className="text-sm text-ink-600 dark:text-ink-300">
          Build a worksheet, homework set, or quiz for your class — no formatting fights. The
          questions below are yours: nothing is pre-filled, and nothing ships as content until
          you write it (or ask the AI to draft one card).
        </p>
      </header>

      {/* 3-step setup header */}
      <div className="grid gap-3 rounded-2xl border border-ink-200 bg-white p-4 sm:grid-cols-3 dark:border-ink-700 dark:bg-ink-800">
        <label className="block">
          <span className="text-xs font-bold uppercase tracking-wide text-ink-500 dark:text-ink-400">
            Step 1 — Assignment Title
          </span>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onFocus={(e) => trackFocus(e.target)}
            placeholder="e.g. Unit 4 Quadratics Homework"
            className="mt-1 w-full rounded-lg border border-ink-300 px-3 py-2 text-sm dark:border-ink-600 dark:bg-ink-900"
          />
        </label>
        <label className="block">
          <span className="text-xs font-bold uppercase tracking-wide text-ink-500 dark:text-ink-400">
            Step 2 — Choose Subject
          </span>
          <select
            value={subject}
            onChange={(e) => setSubject(e.target.value as AssignmentSubject | "")}
            className="mt-1 w-full rounded-lg border border-ink-300 px-3 py-2 text-sm dark:border-ink-600 dark:bg-ink-900"
          >
            <option value="">Pick a subject…</option>
            {ASSIGNMENT_SUBJECTS.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <div>
          <span className="text-xs font-bold uppercase tracking-wide text-ink-500 dark:text-ink-400">
            Step 3 — Number of Questions
          </span>
          <div className="mt-1 flex flex-wrap items-center gap-1">
            {QUICK_COUNTS.map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => changeCount(String(n))}
                aria-pressed={questions.length === n}
                className={`rounded-full px-2.5 py-1 text-xs font-bold ${
                  questions.length === n
                    ? "bg-indigo-600 text-white"
                    : "border border-ink-300 dark:border-ink-600"
                }`}
              >
                {n}
              </button>
            ))}
            <input
              type="number"
              min={1}
              max={MAX_ASSIGNMENT_QUESTIONS}
              value={countInput}
              onChange={(e) => changeCount(e.target.value)}
              onBlur={() => setCountInput(String(questions.length))}
              aria-label="Custom number of questions"
              className="w-20 rounded-lg border border-ink-300 px-2 py-1 text-sm dark:border-ink-600 dark:bg-ink-900"
            />
          </div>
          <p className="mt-1 text-xs text-ink-500 dark:text-ink-400">
            {questions.length} question card{questions.length === 1 ? "" : "s"} ready to edit.
          </p>
        </div>
      </div>

      {/* Publish row */}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800">
        <label className="flex items-center gap-2 text-sm">
          Assign to
          <select
            value={periodId}
            onChange={(e) => setPeriodId(e.target.value)}
            className="rounded-lg border border-ink-300 px-2 py-1.5 text-sm dark:border-ink-600 dark:bg-ink-900"
          >
            <option value="">Whole school (no period)</option>
            {periods.map((p) => (
              <option key={p.id} value={p.id}>
                {p.period} · {p.class_name}
                {p.days ? ` (${p.days})` : ""}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 text-sm">
          Due
          <input
            type="date"
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
            className="rounded-lg border border-ink-300 px-2 py-1.5 text-sm dark:border-ink-600 dark:bg-ink-900"
          />
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={hintOnly}
            onChange={(e) => setHintOnly(e.target.checked)}
          />
          Hint-Only
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={studyModeOn}
            onChange={(e) => setStudyModeOn(e.target.checked)}
          />
          Activate Study Mode
        </label>
        <span className="flex-1" />
        <button
          type="button"
          onClick={() => void assign()}
          disabled={busy}
          className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
        >
          {busy ? "Assigning…" : "Assign to Class Period"}
        </button>
        <button
          type="button"
          onClick={exportPrint}
          className="rounded-lg border border-ink-300 px-4 py-2 text-sm font-bold dark:border-ink-600"
        >
          Export as Printable / Notability PDF
        </button>
        <button
          type="button"
          onClick={() => setShowVersions((v) => !v)}
          aria-expanded={showVersions}
          className="rounded-lg border border-indigo-300 px-4 py-2 text-sm font-bold text-indigo-700 dark:border-indigo-700 dark:text-indigo-300"
        >
          Version A / B
        </button>
        <button
          type="button"
          onClick={() => void launchArena()}
          disabled={launching}
          className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
        >
          {launching ? "Building game…" : "Launch as Battle Arena Game"}
        </button>
      </div>

      {showVersions && (
        <AssignmentVersions
          doc={currentDoc()}
          periods={periods}
          schoolId={school.id}
          userId={userId}
          token={token}
          dueDate={dueDate}
          hintOnly={hintOnly}
        />
      )}

      {message && (
        <p className="rounded-xl bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
          {message}
        </p>
      )}
      {error && (
        <p className="rounded-xl bg-red-50 px-3 py-2 text-sm font-semibold text-red-800 dark:bg-red-950 dark:text-red-200">
          {error}
        </p>
      )}
      {launchError && (
        <p className="rounded-xl bg-red-50 px-3 py-2 text-sm font-semibold text-red-800 dark:bg-red-950 dark:text-red-200">
          {launchError}
        </p>
      )}

      {/* Symbol palette — docked above the typing area */}
      <SymbolPalette subject={subject} targetRef={activeFieldRef} />

      <div className="grid gap-4 lg:grid-cols-[220px_1fr]">
        {/* Question blocks sidebar */}
        <aside className="space-y-2 rounded-2xl border border-ink-200 bg-white p-3 dark:border-ink-700 dark:bg-ink-800">
          <h3 className="text-sm font-bold text-ink-900 dark:text-white">Question Blocks</h3>
          <p className="text-xs text-ink-500 dark:text-ink-400">
            Drag a block onto the canvas, or tap + to add it at the end.
          </p>
          {QUESTION_BLOCK_TYPES.map((b) => (
            <div
              key={b.type}
              draggable
              onDragStart={(e) => {
                dragPayload.current = { kind: "block", type: b.type };
                e.dataTransfer.setData("text/plain", b.type);
                e.dataTransfer.effectAllowed = "copy";
              }}
              onDragEnd={() => {
                dragPayload.current = null;
              }}
              className="flex cursor-grab items-start gap-2 rounded-xl border border-ink-200 p-2 active:cursor-grabbing dark:border-ink-700"
            >
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold text-ink-900 dark:text-white">{b.label}</p>
                <p className="text-xs text-ink-500 dark:text-ink-400">{b.hint}</p>
              </div>
              <button
                type="button"
                aria-label={`Add ${b.label}`}
                onClick={() => addBlock(b.type)}
                className="rounded-full bg-indigo-600 p-1 text-white"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden />
              </button>
            </div>
          ))}
        </aside>

        {/* Question canvas */}
        <div
          className="space-y-3"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const payload = dragPayload.current;
            dragPayload.current = null;
            setDropIndex(null);
            if (!payload) return;
            if (payload.kind === "block") addBlock(payload.type, dropIndex ?? undefined);
            else reorderCard(payload.id, dropIndex ?? questions.length);
          }}
        >
          {questions.length === 0 && (
            <p className="rounded-2xl border border-dashed border-ink-300 p-6 text-center text-sm text-ink-500 dark:border-ink-600 dark:text-ink-400">
              No questions yet — pick a question count above, or drag a block in from the left.
            </p>
          )}
          {questions.map((q, i) => (
            <div key={q.id}>
              {dropIndex === i && (
                <div className="my-1 h-1 rounded bg-indigo-500" aria-hidden />
              )}
              <article
                className="rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800"
                onDragOver={(e) => {
                  e.preventDefault();
                  setDropIndex(i);
                }}
              >
                <div className="flex items-center gap-2">
                  <span
                    draggable
                    onDragStart={(e) => {
                      dragPayload.current = { kind: "card", id: q.id };
                      e.dataTransfer.setData("text/plain", q.id);
                      e.dataTransfer.effectAllowed = "move";
                    }}
                    onDragEnd={() => {
                      dragPayload.current = null;
                      setDropIndex(null);
                    }}
                    title="Drag to reorder"
                    className="cursor-grab text-ink-400 active:cursor-grabbing"
                  >
                    <GripVertical className="h-5 w-5" aria-hidden />
                  </span>
                  <h3 className="font-bold text-ink-900 dark:text-white">Question {i + 1}</h3>
                  <select
                    value={q.type}
                    onChange={(e) => changeQuestionType(q.id, e.target.value as QuestionBlockType)}
                    aria-label={`Question ${i + 1} type`}
                    className="rounded-lg border border-ink-300 px-2 py-1 text-xs font-bold dark:border-ink-600 dark:bg-ink-900"
                  >
                    {QUESTION_BLOCK_TYPES.map((b) => (
                      <option key={b.type} value={b.type}>
                        {b.label}
                      </option>
                    ))}
                  </select>
                  <span className="flex-1" />
                  <button
                    type="button"
                    aria-label={`Move question ${i + 1} up`}
                    disabled={i === 0}
                    onClick={() => moveQuestion(q.id, -1)}
                    className="rounded-lg border border-ink-300 px-2 py-1 text-xs font-bold disabled:opacity-40 dark:border-ink-600"
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    aria-label={`Move question ${i + 1} down`}
                    disabled={i === questions.length - 1}
                    onClick={() => moveQuestion(q.id, 1)}
                    className="rounded-lg border border-ink-300 px-2 py-1 text-xs font-bold disabled:opacity-40 dark:border-ink-600"
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete question ${i + 1}`}
                    onClick={() => removeQuestion(q.id)}
                    className="rounded-lg border border-red-200 p-1.5 text-red-600 dark:border-red-900"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden />
                  </button>
                </div>

                <textarea
                  value={q.prompt}
                  onChange={(e) => updateQuestion(q.id, { prompt: e.target.value })}
                  onFocus={(e) => trackFocus(e.target)}
                  rows={2}
                  placeholder="Click to type the question…"
                  aria-label={`Question ${i + 1} text`}
                  className="mt-2 w-full rounded-lg border border-ink-300 px-3 py-2 text-sm dark:border-ink-600 dark:bg-ink-900"
                />

                {q.type === "multiple-choice" && (
                  <div className="mt-2 space-y-1.5">
                    {q.options.map((opt, oi) => (
                      <label key={oi} className="flex items-center gap-2">
                        <input
                          type="radio"
                          name={`correct-${q.id}`}
                          checked={q.correctOption === oi}
                          onChange={() => updateQuestion(q.id, { correctOption: oi })}
                          aria-label={`Option ${"ABCD"[oi]} is the correct answer`}
                        />
                        <span className="w-4 text-xs font-bold text-ink-500">{"ABCD"[oi]}</span>
                        <input
                          value={opt}
                          onChange={(e) => {
                            const next = [...q.options];
                            next[oi] = e.target.value;
                            updateQuestion(q.id, { options: next });
                          }}
                          onFocus={(e) => trackFocus(e.target)}
                          placeholder={`Option ${"ABCD"[oi]}`}
                          aria-label={`Question ${i + 1} option ${"ABCD"[oi]}`}
                          className="min-w-0 flex-1 rounded-lg border border-ink-300 px-2 py-1.5 text-sm dark:border-ink-600 dark:bg-ink-900"
                        />
                      </label>
                    ))}
                    <label className="block pt-1 text-xs font-bold text-ink-500 dark:text-ink-400">
                      Answer key / explanation (optional)
                      <input
                        value={q.answerKey}
                        onChange={(e) => updateQuestion(q.id, { answerKey: e.target.value })}
                        onFocus={(e) => trackFocus(e.target)}
                        placeholder="Why this answer is right…"
                        className="mt-1 w-full rounded-lg border border-ink-300 px-2 py-1.5 text-sm font-normal dark:border-ink-600 dark:bg-ink-900"
                      />
                    </label>
                  </div>
                )}

                {(q.type === "free-response" || q.type === "fill-blank") && (
                  <label className="mt-2 block text-xs font-bold text-ink-500 dark:text-ink-400">
                    {q.type === "fill-blank"
                      ? "Expected answer (the missing word or phrase)"
                      : "Expected answer (answer key)"}
                    <input
                      value={q.answerKey}
                      onChange={(e) => updateQuestion(q.id, { answerKey: e.target.value })}
                      onFocus={(e) => trackFocus(e.target)}
                      placeholder={q.type === "fill-blank" ? "e.g. photosynthesis" : "What a good answer says…"}
                      className="mt-1 w-full rounded-lg border border-ink-300 px-2 py-1.5 text-sm font-normal dark:border-ink-600 dark:bg-ink-900"
                    />
                  </label>
                )}

                {q.type === "multi-part" && (
                  <div className="mt-2 space-y-1.5">
                    {q.parts.map((part, pi) => (
                      <label key={pi} className="flex items-start gap-2">
                        <span className="pt-1.5 w-4 text-xs font-bold text-ink-500">{"abc"[pi]})</span>
                        <textarea
                          value={part}
                          onChange={(e) => {
                            const next = [...q.parts];
                            next[pi] = e.target.value;
                            updateQuestion(q.id, { parts: next });
                          }}
                          onFocus={(e) => trackFocus(e.target)}
                          rows={1}
                          placeholder={`Part ${"abc"[pi]}…`}
                          aria-label={`Question ${i + 1} part ${"abc"[pi]}`}
                          className="min-w-0 flex-1 rounded-lg border border-ink-300 px-2 py-1.5 text-sm dark:border-ink-600 dark:bg-ink-900"
                        />
                      </label>
                    ))}
                  </div>
                )}

                {q.type === "matching" && (
                  <div className="mt-2 space-y-1.5">
                    {q.pairs.map((pair, pi) => (
                      <div key={pi} className="flex items-center gap-2">
                        <input
                          value={pair.left}
                          onChange={(e) => {
                            const next = [...q.pairs];
                            next[pi] = { ...next[pi], left: e.target.value };
                            updateQuestion(q.id, { pairs: next });
                          }}
                          onFocus={(e) => trackFocus(e.target)}
                          placeholder="Term"
                          aria-label={`Question ${i + 1} matching term ${pi + 1}`}
                          className="min-w-0 flex-1 rounded-lg border border-ink-300 px-2 py-1.5 text-sm dark:border-ink-600 dark:bg-ink-900"
                        />
                        <span className="text-ink-400">→</span>
                        <input
                          value={pair.right}
                          onChange={(e) => {
                            const next = [...q.pairs];
                            next[pi] = { ...next[pi], right: e.target.value };
                            updateQuestion(q.id, { pairs: next });
                          }}
                          onFocus={(e) => trackFocus(e.target)}
                          placeholder="Match"
                          aria-label={`Question ${i + 1} matching answer ${pi + 1}`}
                          className="min-w-0 flex-1 rounded-lg border border-ink-300 px-2 py-1.5 text-sm dark:border-ink-600 dark:bg-ink-900"
                        />
                        <button
                          type="button"
                          aria-label={`Remove matching pair ${pi + 1}`}
                          onClick={() =>
                            updateQuestion(q.id, { pairs: q.pairs.filter((_, x) => x !== pi) })
                          }
                          className="rounded-lg p-1 text-ink-400"
                        >
                          <X className="h-4 w-4" aria-hidden />
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() =>
                        updateQuestion(q.id, { pairs: [...q.pairs, { left: "", right: "" }] })
                      }
                      className="rounded-lg border border-ink-300 px-2 py-1 text-xs font-bold dark:border-ink-600"
                    >
                      + Add pair
                    </button>
                  </div>
                )}

                {q.type === "diagram" && (
                  <div className="mt-2 space-y-2">
                    {q.imageDataUrl ? (
                      <div>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={q.imageDataUrl}
                          alt={q.imageName ?? `Diagram for question ${i + 1}`}
                          className="max-h-64 max-w-full rounded-lg border border-ink-200 dark:border-ink-700"
                        />
                        <p className="mt-1 text-xs text-ink-500 dark:text-ink-400">
                          {q.imageName ?? "Diagram image"}
                          <button
                            type="button"
                            onClick={() => updateQuestion(q.id, { imageDataUrl: null, imageName: null })}
                            className="ml-2 font-bold text-red-600"
                          >
                            Remove
                          </button>
                        </p>
                      </div>
                    ) : (
                      <label className="block rounded-xl border border-dashed border-ink-300 p-3 text-sm text-ink-600 dark:border-ink-600 dark:text-ink-300">
                        Upload a diagram or image (up to 50 MB)
                        <input
                          type="file"
                          accept="image/*"
                          className="mt-1 block w-full text-sm"
                          onChange={(e) => onDiagramFile(q, e.target.files?.[0])}
                        />
                      </label>
                    )}
                    <label className="block text-xs font-bold text-ink-500 dark:text-ink-400">
                      Expected answer (answer key)
                      <input
                        value={q.answerKey}
                        onChange={(e) => updateQuestion(q.id, { answerKey: e.target.value })}
                        onFocus={(e) => trackFocus(e.target)}
                        placeholder="What the diagram shows / the answer…"
                        className="mt-1 w-full rounded-lg border border-ink-300 px-2 py-1.5 text-sm font-normal dark:border-ink-600 dark:bg-ink-900"
                      />
                    </label>
                  </div>
                )}

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={!!aiBusy[q.id]}
                    onClick={() => void aiDraft(q, "fill")}
                    className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50"
                  >
                    <Wand2 className="h-3.5 w-3.5" aria-hidden />
                    {aiBusy[q.id] ? "Drafting…" : "AI Auto-Fill Question"}
                  </button>
                  <button
                    type="button"
                    disabled={!!aiBusy[q.id]}
                    onClick={() => void aiDraft(q, "similar")}
                    className="rounded-lg border border-ink-300 px-3 py-1.5 text-xs font-bold disabled:opacity-50 dark:border-ink-600"
                  >
                    Generate Similar
                  </button>
                  {aiError[q.id] && (
                    <p className="text-xs font-semibold text-red-600">{aiError[q.id]}</p>
                  )}
                </div>
              </article>
            </div>
          ))}
          {dropIndex === questions.length && questions.length > 0 && (
            <div className="my-1 h-1 rounded bg-indigo-500" aria-hidden />
          )}
        </div>
      </div>
    </div>
  );
}
