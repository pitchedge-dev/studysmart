"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  Calculator as CalculatorIcon,
  Camera,
  ChevronDown,
  ChevronUp,
  Eraser,
  FileUp,
  Globe,
  ImagePlus,
  Lightbulb,
  Loader2,
  Paperclip,
  PenLine,
  RotateCcw,
  Sparkles,
  Wrench,
  X,
} from "lucide-react";
import Sketchpad from "./Sketchpad";
import Calculator from "./Calculator";
import MathText from "./MathText";
import HomeworkSubTools, { type HomeworkToolId } from "./HomeworkSubTools";
import { recordBinderItem } from "@/lib/binderItems";
import { HOMEWORK_CHAT_KEY, HOMEWORK_SKETCH_KEY, dedupeTutorReply } from "@/lib/homeworkTutor";
import { snippetImportText } from "@/lib/bookmarklet";
import type { AgeTierId } from "@/lib/ageTier";
import { clientRetryDelayMs } from "@/lib/chatFallback";
import { authedFetch } from "@/lib/authedFetch";
import {
  processHomeworkFile,
  type PreparedAttachment,
} from "@/lib/homeworkUploads";
import {
  batchErrorMessage,
  chunkByCharBudget,
  processFilesInBatch,
  type BatchProgress,
} from "@/lib/imageUploadBatch";
import UploadProgressBar from "./UploadProgressBar";
import {
  ExtractionProgressBar,
  StagedImagesSummary,
} from "./ImageBatchStatus";
import {
  extractImagesInChunks,
  type ExtractionProgress,
} from "@/lib/extractImagesClient";
import {
  includedImagesCopy,
  needsChunkedExtraction,
  splitExtractedTextAttachments,
} from "@/lib/imageBatch100";

/** A message's attachments, for display only: name + kind, and the
 *  image thumbnail while this session lasts. The image data and the
 *  extracted file text are NEVER saved to localStorage (they travel
 *  with the chat request only — see the privacy promise) and are
 *  stripped before persisting. */
type DisplayAttachment = {
  name: string;
  kind: "image" | "text" | "pdf";
  /** Image thumbnail (resized data URL), in-memory only. */
  thumb?: string;
};

type Message = {
  role: "user" | "assistant";
  content: string;
  attachments?: DisplayAttachment[];
  /** The route served this reply from the tutor cache (P2 fix,
   *  Dec 5 — the marker the live re-test looked for and found
   *  missing). */
  cached?: boolean;
};

const MAX_STORED_MESSAGES = 50;

/** Load the saved conversation, or [] when there is none / it is corrupt. */
function loadMessages(): Message[] {
  try {
    const raw = window.localStorage.getItem(HOMEWORK_CHAT_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (m): m is Message =>
        typeof m === "object" &&
        m !== null &&
        (m as Record<string, unknown>).role !== undefined &&
        ((m as Record<string, unknown>).role === "user" ||
          (m as Record<string, unknown>).role === "assistant") &&
        typeof (m as Record<string, unknown>).content === "string"
    );
  } catch {
    return [];
  }
}

/**
 * Homework Help — a hint-first AI helper next to an online sketchpad,
 * so the student can do everything in one place.
 *
 * The AI NEVER just gives the answer: every request goes to /api/chat
 * with homeworkMode: true (see lib/homeworkTutor.ts), which asks what
 * the student tried, explains the underlying principle first, then
 * gives one small hint at a time. There is no way to turn that off
 * from this screen.
 *
 * Attachments: the student can upload an image, take a photo, or
 * attach a text file / PDF (see lib/homeworkUploads.ts). Images are
 * resized in the browser and go to vision-capable models only; text
 * files and PDFs are read in the browser and go as text. Attachments
 * travel with the request only — image data and extracted file text
 * are never saved to localStorage or to any server.
 */
export default function HomeworkHelp({
  studyGuide,
  importedFrom,
  requestedTool,
  requestedToolNonce,
  hintsBlocked = false,
  strictHintOnly = false,
  ageTier,
}: {
  /** The student's current guide text, when one exists — the helper
   *  uses it as context. Homework works without it too. */
  studyGuide?: string;
  /** Wave 31 Job E — the /import card this studyGuide came from
   *  (title + source URL), when it came from an import. Present
   *  only for the import route — a saved guide's context shows no
   *  banner. */
  importedFrom?: { title: string; url: string } | null;
  /** When the nav (or another button) asks for a specific sub-tool,
   *  open the sub-tools panel on it. The nonce changes on every
   *  request so the same tool can be re-requested twice in a row. */
  requestedTool?: HomeworkToolId | null;
  requestedToolNonce?: number;
  /** Study Mode (Batch 4, B6): the teacher blocked all hints — the
   *  chat input is disabled and the notice below explains why. The
   *  sketchpad still works (working it out yourself is the point). */
  hintsBlocked?: boolean;
  /** Wave 45 Part 5 — parent set strict hint-only in the Parent
   *  Portal: banner says so and every request carries the flag. */
  strictHintOnly?: boolean;
  /** Age & grade tier (Batch 4, B8) — shapes the tutor's wording
   *  and the strictness of its content checks. */
  ageTier?: AgeTierId;
}) {
  const [messages, setMessages] = useState<Message[]>(() => loadMessages());
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  /** True while the one automatic retry (see sendMessage) is running. */
  const [retrying, setRetrying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Attachments staged for the next message (not yet sent). */
  const [pending, setPending] = useState<PreparedAttachment[]>([]);
  /** Plain error for a file that could not be attached. */
  const [attachError, setAttachError] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState<BatchProgress | null>(null);
  // Wave 41 Job A — 100+ photos: chunked-read progress + accounting.
  const [extractionProgress, setExtractionProgress] =
    useState<ExtractionProgress | null>(null);
  const [imageIncludedNote, setImageIncludedNote] = useState<string | null>(null);
  // Extraction cache: the auto-retry re-sends the same attachments —
  // it must not re-read 100 photos (provider quota) to do so.
  const extractionCacheRef = useRef<{
    key: string;
    effective: PreparedAttachment[];
    note: string;
  } | null>(null);
  /** The attach menu (upload image / take photo / upload file). */
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  /** Bumping this remounts the sketchpad blank for a new problem. */
  const [sketchResetKey, setSketchResetKey] = useState(0);
  /** Graphing & Scientific Calculator sub-tool (Batch 4, B7.1) —
   *  a full-screen split-view workspace under the helper. */
  const [showCalculator, setShowCalculator] = useState(false);
  /** Wave 56 — sketchpad is a drawer over the chat, so the chat
   *  and composer always fit the screen. */
  const [showSketch, setShowSketch] = useState(false);
  /** Graph inserted from the calculator's Graphing tab ("Insert
   *  graph into scratchpad / lab report") — shown below the
   *  calculator so the student can save it into their work. */
  const [insertedGraph, setInsertedGraph] = useState<string | null>(null);
  /** Homework sub-tools (Batch 4, A5/A6/A8/B2) — mnemonics, citation
   *  builder, scratchpad line-checking, essay roaster, and more. */
  // Wave 116: a ?tool= deep link arrives as props on first mount;
// initialise from it so the panel actually opens (the nonce
// effect below only fires for later in-app nav requests).
  const [showTools, setShowTools] = useState(Boolean(requestedTool));
  const [activeTool, setActiveTool] = useState<HomeworkToolId>(requestedTool ?? "research");
  /** Wave 31 Job E — the imported-context banner below starts
   *  collapsed (a snippet); this expands it to the full text. */
  const [showFullImport, setShowFullImport] = useState(false);
  /** A nav request for a specific sub-tool (Dec 3 restructure):
   *  open the panel on that tool. The nonce makes re-requests work. */
  useEffect(() => {
    if (requestedTool && requestedToolNonce !== undefined && requestedToolNonce > 0) {
      setShowTools(true);
      setActiveTool(requestedTool);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestedToolNonce]);
  const bottomRef = useRef<HTMLDivElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    try {
      // Persist the conversation — WITHOUT attachment data: image
      // thumbnails and extracted file text travel with the request
      // only and are never stored in this browser or on a server.
      window.localStorage.setItem(
        HOMEWORK_CHAT_KEY,
        JSON.stringify(
          messages
            .slice(-MAX_STORED_MESSAGES)
            .map((m) => ({ role: m.role, content: m.content }))
        )
      );
    } catch {
      // Storage unavailable — the conversation just won't persist.
    }
  }, [messages]);

  /** One POST to /api/chat. Throws with the route's honest error
   *  message when the tutor could not respond. The route's
   *  `retryable` / `retryAfterMs` ride on the thrown error so the
   *  caller can decide whether an auto-retry could help (see
   *  clientRetryDelayMs in lib/chatFallback.ts). */
  async function postChatOnce(
    msgs: Message[],
    attachments: PreparedAttachment[]
  ): Promise<{ reply: string; cached: boolean }> {
    const res = await authedFetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: msgs.map((m) => ({ role: m.role, content: m.content })),
        studyGuide,
        homeworkMode: true,
        ...(strictHintOnly ? { strictHintOnly: true } : {}),
        ageTier,
        // Attachments ride only on this request — the server sends
        // images to vision-capable models only, and answers plainly
        // when none can see them. Nothing is stored server-side.
        ...(attachments.length > 0 ? { attachments } : {}),
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      const err = new Error(
        (typeof data?.error === "string" && data.error) ||
          "The helper could not respond."
      ) as Error & { retryable?: boolean; retryAfterMs?: number };
      if (typeof data?.retryable === "boolean") err.retryable = data.retryable;
      if (typeof data?.retryAfterMs === "number")
        err.retryAfterMs = data.retryAfterMs;
      throw err;
    }
    return { reply: data.reply as string, cached: data.cached === true };
  }

  /** Chunked send (Wave 38; extraction Wave 41 Job A): a large
   *  photo set is read in chunks first and the combined extracted
   *  text goes to the tutor in ONE message, so 100+ photos all
   *  contribute to one coherent answer. Smaller sends keep the
   *  direct path; text/PDF attachments still chunk by body budget.
   *  No image dropped: failures are named in the accounting note. */
  async function postChat(
    msgs: Message[],
    attachments: PreparedAttachment[]
  ): Promise<{ reply: string; cached: boolean }> {
    const imageAttachments = attachments.filter(
      (a) => a.kind === "image" && a.dataUrl,
    );
    let effective = attachments;
    if (
      needsChunkedExtraction(
        imageAttachments.map((a) => ({ dataUrl: a.dataUrl as string })),
      )
    ) {
      const cacheKey = imageAttachments
        .map((a) => `${a.name}:${(a.dataUrl as string).length}`)
        .join("|");
      if (extractionCacheRef.current?.key === cacheKey) {
        setImageIncludedNote(extractionCacheRef.current.note);
        effective = [
          ...attachments.filter((a) => a.kind !== "image"),
          ...extractionCacheRef.current.effective,
        ];
      } else {
        const extracted = await extractImagesInChunks(
          imageAttachments.map((a) => ({
            name: a.name,
            dataUrl: a.dataUrl as string,
          })),
          { purpose: "homework", onProgress: setExtractionProgress },
        );
        setExtractionProgress(null);
        setImageIncludedNote(
          includedImagesCopy(extracted.accounting, "Read"),
        );
        if (extracted.accounting.included === 0) {
          throw new Error(includedImagesCopy(extracted.accounting, "Read"));
        }
        const textAttachments = splitExtractedTextAttachments(
          extracted.text,
          `Read from your ${extracted.accounting.included} photos`,
        );
        extractionCacheRef.current = {
          key: cacheKey,
          effective: textAttachments,
          note: includedImagesCopy(extracted.accounting, "Read"),
        };
        effective = [
          ...attachments.filter((a) => a.kind !== "image"),
          ...textAttachments,
        ];
      }
    } else if (imageAttachments.length > 0) {
      setImageIncludedNote(
        includedImagesCopy(
          {
            picked: imageAttachments.length,
            included: imageAttachments.length,
            errors: [],
          },
          "Read",
        ),
      );
    }
    const batches = chunkByCharBudget(effective, (a) =>
      (a.dataUrl?.length ?? 0) + (a.text?.length ?? 0),
    );
    if (batches.length <= 1) return postChatOnce(msgs, effective);
    const replies: string[] = [];
    let cached = false;
    for (let i = 0; i < batches.length; i++) {
      const partMsgs = msgs.map((m, idx) =>
        idx === msgs.length - 1 && m.role === "user"
          ? {
              ...m,
              content: `${m.content}\n\n[Attachments part ${i + 1} of ${batches.length} — read these ${batches[i].length} file(s); the other parts are sent separately.]`,
            }
          : m,
      );
      // eslint-disable-next-line no-await-in-loop
      const part = await postChatOnce(partMsgs, batches[i]);
      replies.push(part.reply);
      cached = cached || part.cached;
    }
    return { reply: replies.join("\n\n"), cached };
  }

  async function onPickFiles(files: FileList | null) {
    if (!files) return;
    // Wave 38 Job C — no count cap: process the whole batch with
    // progress; every file is staged or plainly errored.
    setAttachError(null);
    const incoming = Array.from(files);
    const batchCount =
      pending.filter((a) => a.kind === "image").length +
      incoming.filter((f) => f.type.startsWith("image/")).length;
    const { values, errors } = await processFilesInBatch<File, PreparedAttachment>(
      incoming,
      async (file) => {
        const result = await processHomeworkFile(file, batchCount);
        return "error" in result
          ? { error: result.error }
          : { value: result.attachment };
      },
      setUploadProgress,
    );
    setUploadProgress(null);
    if (values.length > 0) setPending((prev) => [...prev, ...values]);
    const notice = batchErrorMessage(errors);
    if (notice) setAttachError(notice);
    setAttachMenuOpen(false);
  }

  function removePending(index: number) {
    setPending((prev) => prev.filter((_, i) => i !== index));
    setAttachError(null);
  }

  async function sendMessage(text: string, attachments: PreparedAttachment[]) {
    setError(null);
    const displayAttachments: DisplayAttachment[] =
      attachments.length > 0
        ? attachments.map((a) => ({
            name: a.name,
            kind: a.kind,
            ...(a.kind === "image" && a.dataUrl ? { thumb: a.dataUrl } : {}),
          }))
        : [];
    const next: Message[] = [
      ...messages,
      {
        role: "user",
        content: text,
        ...(displayAttachments.length > 0
          ? { attachments: displayAttachments }
          : {}),
      },
    ];
    recordBinderItem("homework", text.slice(0,80), text);
    setMessages(next);
    setPending([]);
    setLoading(true);
    // One honest retry — but only when the server says a quick
    // retry could help. Retrying 2s after a failure is useless
    // when the route already burned its whole budget on timeouts
    // (nothing will have changed) or when Pollinations asked for
    // 45s (its 1-reply-per-45s window); both used to waste another
    // full chain before the student saw the error. When the
    // failures were fast (rate limits / overloads), a quick retry
    // can catch the flap clearing. Exactly one retry, then the
    // same honest error as before — never a fake reply, never an
    // endless loop.
    let reply: string | null = null;
    let replyCached = false;
    let lastError: unknown = null;
    for (let attempt = 0; attempt < 2 && reply === null; attempt++) {
      if (attempt > 0) {
        const delayMs = clientRetryDelayMs(
          lastError instanceof Error
            ? (lastError as Error & {
                retryable?: boolean;
                retryAfterMs?: number;
              })
            : {}
        );
        if (delayMs === null) break;
        setRetrying(true);
        await new Promise((r) => setTimeout(r, delayMs));
      }
      try {
        // The retry re-sends the SAME message with the SAME
        // attachments — a failed first attempt must not lose the
        // photo or file the question was about.
        const result = await postChat(next, attachments);
        reply = result.reply;
        replyCached = result.cached;
      } catch (e) {
        lastError = e;
      }
    }
    setRetrying(false);
    if (reply !== null) {
      // Wave 33 Job E — collapse a repeated sentence before the
      // reply is shown or stored: weak models ask the same
      // question twice in one reply in different words (Dec 10:
      // "figuring out (7 times 8)" then "working out (7 times
      // 8)"), and showing the repeat reads as garbled. Only
      // near-duplicate sentences are dropped — the wording, hints
      // and answers are never rewritten (see dedupeTutorReply).
      const cleanReply = dedupeTutorReply(reply);
      setMessages([
        ...next,
        { role: "assistant", content: cleanReply, cached: replyCached || undefined },
      ]);
    } else {
      setError(lastError instanceof Error ? lastError.message : "Something went wrong.");
    }
    setLoading(false);
    setTimeout(
      () => bottomRef.current?.scrollIntoView({ behavior: "smooth" }),
      50
    );
  }

  async function send() {
    const text = input.trim();
    // A message can be text, attachments, or both — but not neither.
    if ((!text && pending.length === 0) || loading) return;
    const attachments = pending;
    setInput("");
    await sendMessage(text, attachments);
  }

  /** Start a fresh problem: clears the chat and the sketchpad. */
  function newProblem() {
    setMessages([]);
    setError(null);
    setPending([]);
    setAttachError(null);
    setAttachMenuOpen(false);
    try {
      window.localStorage.removeItem(HOMEWORK_CHAT_KEY);
      window.localStorage.removeItem(HOMEWORK_SKETCH_KEY);
    } catch {
      // Storage unavailable — the in-memory state is already cleared.
    }
    setSketchResetKey((k) => k + 1);
  }

  // Wave 31 Job E — the imported-context banner's collapsed
  // preview, computed once per render (the toggle below reuses
  // it instead of re-snipping).
  const importPreview =
    studyGuide && studyGuide.trim()
      ? snippetImportText(studyGuide)
      : null;

  const starters = [
    "I don't know where to start",
    "Check my first step",
    "Give me one hint",
  ];

  return (
    <div className="relative flex h-full min-h-0 flex-col overflow-hidden rounded-[1.75rem] border border-ink-200/80 bg-white shadow-card dark:border-ink-700 dark:bg-ink-800">
      {/* Toolbar — one slim row, never a stack of banners. */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-ink-100 px-4 py-2.5 dark:border-ink-700 sm:px-5">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-brand-50 px-3 py-1.5 text-xs font-bold text-brand-700 ring-1 ring-inset ring-brand-100 dark:bg-brand-950/60 dark:text-brand-200 dark:ring-brand-900">
          <Lightbulb className="h-3.5 w-3.5" />
          {strictHintOnly
            ? "Strict hint-only (set by your parent)"
            : "Hint-first — I won't just give you the answer"}
        </span>
        <span className="flex-1" />
        <button
          type="button"
          onClick={() => setShowSketch((v) => !v)}
          aria-expanded={showSketch}
          className="btn-secondary px-3 py-2 text-xs"
        >
          <PenLine className="h-4 w-4" />
          <span className="hidden sm:inline">Sketchpad</span>
        </button>
        <button
          type="button"
          onClick={() => setShowTools((v) => !v)}
          aria-expanded={showTools}
          className="btn-secondary px-3 py-2 text-xs"
        >
          <Wrench className="h-4 w-4" />
          <span className="hidden sm:inline">Tools</span>
        </button>
        <button
          type="button"
          onClick={() => setShowCalculator((v) => !v)}
          aria-expanded={showCalculator}
          className="btn-secondary px-3 py-2 text-xs"
        >
          <CalculatorIcon className="h-4 w-4" />
          <span className="hidden sm:inline">Calculator</span>
        </button>
        <button type="button" onClick={newProblem} className="btn-secondary px-3 py-2 text-xs">
          <RotateCcw className="h-4 w-4" />
          <span className="hidden sm:inline">New problem</span>
        </button>
      </div>

      {/* Imported context (Wave 31 Job E) — shown, compact, and
          expandable, so the student can see what the helper is
          working from. A saved guide's context shows no banner. */}
      {studyGuide && studyGuide.trim() && importedFrom && (
        <div
          data-imported-context-banner
          className="shrink-0 border-b border-brand-100 bg-brand-50/70 px-4 py-3 text-sm leading-relaxed text-ink-800 dark:border-brand-900/50 dark:bg-brand-950/40 dark:text-ink-100 sm:px-5"
        >
          <div className="mx-auto flex max-w-3xl items-start gap-3">
            <Globe className="mt-0.5 h-5 w-5 shrink-0 text-brand-600" />
            <div className="min-w-0 flex-1">
              <p className="font-bold">
                Imported from Web
                {importedFrom.title ? ` — ${importedFrom.title}` : ""}
              </p>
              {importedFrom.url ? (
                <a
                  href={importedFrom.url}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-0.5 inline-block max-w-full truncate font-medium text-brand-600 underline decoration-brand-300 underline-offset-2 hover:text-brand-700"
                >
                  {importedFrom.url}
                </a>
              ) : (
                <p className="mt-0.5 font-medium text-ink-400">
                  Pasted text — no source page.
                </p>
              )}
              <p
                className={`mt-2 whitespace-pre-wrap rounded-xl bg-white/70 px-3 py-2 text-ink-700 ring-1 ring-inset ring-brand-100 dark:bg-ink-800 dark:text-ink-100 dark:ring-ink-700 ${
                  showFullImport ? "max-h-40 overflow-y-auto" : "line-clamp-2"
                }`}
              >
                {showFullImport || !importPreview?.truncated
                  ? studyGuide.trim()
                  : importPreview.snippet}
              </p>
              {importPreview?.truncated && (
                <button
                  type="button"
                  onClick={() => setShowFullImport((v) => !v)}
                  className="mt-2 inline-flex items-center gap-1 text-xs font-bold text-brand-600 hover:text-brand-700"
                >
                  {showFullImport ? (
                    <>
                      <ChevronUp className="h-3.5 w-3.5" /> Show less
                    </>
                  ) : (
                    <>
                      <ChevronDown className="h-3.5 w-3.5" /> Show full text (
                      {studyGuide.trim().length.toLocaleString()} characters)
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Transcript — the only part that scrolls. */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-6">
        <div className="mx-auto max-w-3xl">
          {messages.length === 0 && (
            <div className="flex flex-col items-center pt-6 text-center sm:pt-14">
              <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-brand-500 via-brand-600 to-accent-500 text-white shadow-glow">
                <Sparkles className="h-7 w-7" />
              </span>
              <h3 className="mt-5 text-2xl font-extrabold tracking-tight text-ink-900 dark:text-white sm:text-3xl">
                What are you working on?
              </h3>
              <p className="mt-2 max-w-md text-sm leading-relaxed text-ink-500">
                Paste your homework question below — or attach a photo of
                it — and tell me what you&apos;ve tried so far, even if
                it&apos;s just your first idea. I&apos;ll explain the idea
                behind it, then give you one hint at a time.
              </p>
              <div className="mt-6 flex flex-wrap justify-center gap-2">
                {starters.map((s) => (
                  <button
                    key={s}
                    type="button"
                    disabled={hintsBlocked || loading}
                    onClick={() => void sendMessage(s, [])}
                    className="rounded-full border border-ink-200 bg-white px-4 py-2 text-sm font-semibold text-ink-700 shadow-sm transition hover:border-brand-300 hover:text-brand-700 disabled:opacity-50 dark:border-ink-600 dark:bg-ink-700 dark:text-ink-100"
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-6">
            {messages.map((m, i) =>
              m.role === "user" ? (
                <div key={i} className="flex justify-end">
                  <div className="max-w-[85%] whitespace-pre-wrap rounded-3xl rounded-br-lg bg-ink-100 px-4 py-3 text-[15px] leading-relaxed text-ink-900 dark:bg-ink-700 dark:text-white sm:max-w-[75%]">
                    {m.attachments && m.attachments.length > 0 && (
                      <span className="mb-2 flex flex-wrap gap-2">
                        {m.attachments.map((a, j) => (
                          <span
                            key={j}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-white/70 px-2 py-1 text-xs font-medium dark:bg-ink-800"
                          >
                            {a.kind === "image" && a.thumb ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={a.thumb}
                                alt={a.name}
                                className="h-8 w-8 rounded object-cover"
                              />
                            ) : (
                              <Paperclip className="h-3.5 w-3.5" />
                            )}
                            <span className="max-w-[140px] truncate">{a.name}</span>
                          </span>
                        ))}
                      </span>
                    )}
                    <MathText text={m.content} />
                  </div>
                </div>
              ) : (
                <div key={i} className="flex gap-3">
                  <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-brand-500 via-brand-600 to-accent-500 text-white shadow-glow">
                    <Sparkles className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1 whitespace-pre-wrap pt-1 text-[15px] leading-relaxed text-ink-800 dark:text-ink-100">
                    <MathText text={m.content} />
                    {m.cached ? (
                      <div className="mt-1 text-[11px] font-medium text-ink-400">
                        Cached answer — asked before
                      </div>
                    ) : null}
                  </div>
                </div>
              )
            )}
            {loading && (
              <div className="flex items-center gap-3" role="status">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-brand-500 via-brand-600 to-accent-500 text-white">
                  <Sparkles className="h-4 w-4" />
                </span>
                <span className="flex items-center gap-2 text-sm font-medium text-ink-400">
                  <span className="flex gap-1" aria-hidden>
                    {[0, 1, 2].map((d) => (
                      <span
                        key={d}
                        className="h-1.5 w-1.5 animate-pulse rounded-full bg-brand-400"
                        style={{ animationDelay: `${d * 180}ms` }}
                      />
                    ))}
                  </span>
                  {retrying ? "No answer yet — trying again…" : "Thinking…"}
                </span>
              </div>
            )}
            {error && (
              <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
                {error}
              </div>
            )}
            <div ref={bottomRef} />
          </div>
        </div>
      </div>

      {/* Composer — pinned, always on screen. */}
      <div className="shrink-0 px-4 pb-4 pt-1 sm:px-6">
        <div className="mx-auto max-w-3xl">
          {pending.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-2">
              {pending.map((a, i) => (
                <span
                  key={i}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-ink-100 px-2 py-1 text-xs font-medium text-ink-700 dark:bg-ink-700 dark:text-ink-100"
                >
                  {a.kind === "image" && a.dataUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={a.dataUrl}
                      alt={a.name}
                      className="h-10 w-10 rounded-lg object-cover"
                    />
                  ) : (
                    <Paperclip className="h-3.5 w-3.5" />
                  )}
                  <span className="max-w-[140px] truncate">{a.name}</span>
                  <button
                    type="button"
                    onClick={() => removePending(i)}
                    aria-label={`Remove ${a.name}`}
                    className="rounded p-0.5 hover:bg-ink-200 dark:hover:bg-ink-600"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </span>
              ))}
            </div>
          )}
          <UploadProgressBar progress={uploadProgress} />
          <ExtractionProgressBar progress={extractionProgress} />
          <StagedImagesSummary
            images={pending
              .filter((a) => a.kind === "image" && a.dataUrl)
              .map((a) => ({ dataUrl: a.dataUrl as string }))}
          />
          {imageIncludedNote && (
            <p className="mt-1 text-xs font-semibold text-ink-600" role="status">
              {imageIncludedNote}
            </p>
          )}
          {attachError && (
            <div className="mb-2 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:bg-rose-950/40 dark:text-rose-200">
              {attachError}
            </div>
          )}
          <div className="flex items-end gap-1.5 rounded-[1.75rem] border border-ink-200 bg-white p-1.5 shadow-lift transition focus-within:border-brand-300 focus-within:ring-4 focus-within:ring-brand-500/10 dark:border-ink-600 dark:bg-ink-700">
            <div className="relative shrink-0">
              <button
                type="button"
                onClick={() => setAttachMenuOpen((v) => !v)}
                disabled={loading}
                aria-label="Attach a photo or file"
                aria-expanded={attachMenuOpen}
                className="flex h-10 w-10 items-center justify-center rounded-full text-ink-500 transition hover:bg-ink-100 hover:text-ink-800 disabled:opacity-50 dark:hover:bg-ink-600 dark:hover:text-white"
              >
                <Paperclip className="h-5 w-5" />
              </button>
              {attachMenuOpen && (
                <div className="absolute bottom-full left-0 z-30 mb-2 w-64 overflow-hidden rounded-2xl border border-ink-100 bg-white shadow-lift dark:border-ink-600 dark:bg-ink-800">
                  <button
                    type="button"
                    onClick={() => imageInputRef.current?.click()}
                    className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm hover:bg-ink-50 dark:hover:bg-ink-700"
                  >
                    <ImagePlus className="h-4 w-4 shrink-0" /> Upload images
                    (100+ OK)
                  </button>
                  <button
                    type="button"
                    onClick={() => cameraInputRef.current?.click()}
                    className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm hover:bg-ink-50 dark:hover:bg-ink-700"
                  >
                    <Camera className="h-4 w-4 shrink-0" /> Take a photo
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm hover:bg-ink-50 dark:hover:bg-ink-700"
                  >
                    <FileUp className="h-4 w-4 shrink-0" /> Upload a file
                    (.txt, .md, .pdf)
                  </button>
                  <p className="border-t border-ink-100 px-3 py-2 text-xs text-ink-400 dark:border-ink-700">
                    100+ photos welcome — every one is read and used. Photos
                    are compressed before sending and never stored.
                  </p>
                </div>
              )}
            </div>
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void send();
                }
              }}
              rows={1}
              disabled={hintsBlocked}
              placeholder={
                hintsBlocked
                  ? "Hints are blocked during Study Mode — use the sketchpad."
                  : "Ask about your homework…"
              }
              aria-label="Ask about your homework"
              className="max-h-32 min-w-0 flex-1 resize-none bg-transparent px-2 py-2.5 text-[15px] leading-relaxed text-ink-900 outline-none placeholder:text-ink-400 dark:text-white"
            />
            <button
              type="button"
              onClick={send}
              disabled={
                hintsBlocked ||
                loading ||
                (!input.trim() && pending.length === 0)
              }
              aria-label="Send to AI Text Assistance"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-brand-500 via-brand-600 to-accent-500 text-white shadow-glow transition hover:brightness-110 active:scale-95 disabled:opacity-40 disabled:shadow-none"
            >
              {loading ? (
                <Loader2 className="h-5 w-5 animate-spin" />
              ) : (
                <ArrowUp className="h-5 w-5" strokeWidth={2.5} />
              )}
            </button>
          </div>
          <p className="mt-2 text-center text-xs font-medium text-ink-400">
            {hintsBlocked
              ? "Hints are blocked during Study Mode (your teacher turned them off). Work it out on the sketchpad — help unlocks when Study Mode ends."
              : "Attachments are never stored · Enter to send"}
          </p>
          <input
            ref={imageInputRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            aria-hidden="true"
            tabIndex={-1}
            onChange={(e) => {
              void onPickFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            aria-hidden="true"
            tabIndex={-1}
            onChange={(e) => {
              void onPickFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <input
            ref={fileInputRef}
            type="file"
            accept=".txt,.md,.pdf"
            multiple
            className="hidden"
            aria-hidden="true"
            tabIndex={-1}
            onChange={(e) => {
              void onPickFiles(e.target.files);
              e.target.value = "";
            }}
          />
        </div>
      </div>

      {/* Drawers — sketchpad / tools / calculator slide over the
          chat instead of pushing it off the screen. */}
      {showSketch && (
        <div className="absolute inset-y-0 right-0 z-40 flex w-full flex-col overflow-y-auto border-l border-ink-100 bg-white p-4 shadow-lift dark:border-ink-700 dark:bg-ink-800 sm:w-[430px] sm:p-5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h3 className="text-base font-extrabold tracking-tight">Sketchpad</h3>
            <button
              type="button"
              onClick={() => setShowSketch(false)}
              aria-label="Close sketchpad"
              className="btn-secondary px-2.5 py-2"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <Sketchpad storageKey={HOMEWORK_SKETCH_KEY} resetKey={sketchResetKey} />
          <p className="mt-3 flex items-start gap-2 text-xs leading-relaxed text-ink-400">
            <Eraser className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            Your sketch is saved in this browser, so it&apos;s still here if
            you leave and come back. &ldquo;New problem&rdquo; clears it.
          </p>
          <button
            type="button"
            onClick={() => {
              setActiveTool("scratchpad");
              setShowSketch(false);
              setShowTools(true);
            }}
            className="btn-secondary mt-3 px-3 py-2 text-xs self-start"
          >
            <PenLine className="h-4 w-4" /> Check my working, line by line
          </button>
        </div>
      )}

      {showTools && (
        <div className="absolute inset-y-0 right-0 z-40 flex w-full flex-col overflow-y-auto border-l border-ink-100 bg-white p-4 shadow-lift dark:border-ink-700 dark:bg-ink-800 sm:w-[580px] sm:p-5">
          <div className="mb-1 flex items-center justify-between gap-2">
            <h3 className="text-base font-extrabold tracking-tight">
              Homework Tools
            </h3>
            <button
              type="button"
              onClick={() => setShowTools(false)}
              aria-label="Close homework tools"
              className="btn-secondary px-2.5 py-2"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <p className="text-sm text-ink-500">
            Thirteen tools that work from what you supply — research help, memory tricks,
            citations, line-by-line working checks, essay critique, thesis
            outlines, code hints, roleplay, lab graphs, source decoding,
            unit conversion, and the graphing calculator.
          </p>
          <div className="mt-4">
            <HomeworkSubTools
              studyGuide={studyGuide}
              initialTool={activeTool}
              ageTier={ageTier}
            />
          </div>
        </div>
      )}

      {showCalculator && (
        <div className="absolute inset-y-0 right-0 z-40 flex w-full flex-col overflow-y-auto border-l border-ink-100 bg-white p-4 shadow-lift dark:border-ink-700 dark:bg-ink-800 sm:w-[640px] sm:p-5">
          <div className="mb-1 flex items-center justify-between gap-2">
            <h3 className="text-base font-extrabold tracking-tight">
              Graphing &amp; Scientific Calculator
            </h3>
            <button
              type="button"
              onClick={() => setShowCalculator(false)}
              aria-label="Close calculator"
              className="btn-secondary px-2.5 py-2"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <p className="text-sm text-ink-500">
            Graph up to 4 equations, solve quadratics and systems, run
            stats, or look up a formula — every answer is really computed.
          </p>
          <div className="mt-4">
            <Calculator onInsertGraph={setInsertedGraph} />
          </div>
          {insertedGraph && (
            <div className="mt-4 rounded-2xl border border-ink-200 p-4 dark:border-ink-600">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-bold">
                  Graph inserted from the calculator
                </p>
                <button
                  type="button"
                  onClick={() => setInsertedGraph(null)}
                  className="btn-secondary px-3 py-2 text-xs"
                >
                  Remove
                </button>
              </div>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={insertedGraph}
                alt="Graph inserted from the calculator"
                className="mt-2 w-full rounded-xl border border-ink-200 dark:border-ink-600"
              />
              <p className="mt-2 text-xs text-ink-500">
                Right-click / long-press the image to save it into your lab
                report or scratchpad work.
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
