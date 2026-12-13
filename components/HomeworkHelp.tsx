"use client";

import { useEffect, useRef, useState } from "react";
import {
  Bot,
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
  Send,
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
  /** Graph inserted from the calculator's Graphing tab ("Insert
   *  graph into scratchpad / lab report") — shown below the
   *  calculator so the student can save it into their work. */
  const [insertedGraph, setInsertedGraph] = useState<string | null>(null);
  /** Homework sub-tools (Batch 4, A5/A6/A8/B2) — mnemonics, citation
   *  builder, scratchpad line-checking, essay roaster, and more. */
  const [showTools, setShowTools] = useState(false);
  const [activeTool, setActiveTool] = useState<HomeworkToolId>("mnemonics");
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

  return (
    <div className="animate-fade-up">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold tracking-tight sm:text-2xl">
            Homework Help
          </h2>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-ink-500">
            Paste your homework question — or snap a photo of it — work
            it out on the sketchpad, and the helper will guide you to
            the answer, explaining the idea behind it, one hint at a
            time.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setShowTools((v) => !v)}
            className="btn-secondary"
            aria-expanded={showTools}
          >
            <Wrench className="h-4 w-4" /> {showTools ? "Hide sub-tools" : "Sub-tools — mnemonics, citations, essay, code…"}
          </button>
          <button
            type="button"
            onClick={() => setShowCalculator((v) => !v)}
            className="btn-secondary"
            aria-expanded={showCalculator}
          >
            <CalculatorIcon className="h-4 w-4" /> {showCalculator ? "Hide calculator" : "Graphing & Scientific Calculator"}
          </button>
          <button
            type="button"
            onClick={newProblem}
            className="btn-secondary"
          >
            <RotateCcw className="h-4 w-4" /> New problem
          </button>
        </div>
      </div>

      <div className="mt-4 flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50/70 p-4 text-sm leading-relaxed text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-100">
        <Lightbulb className="mt-0.5 h-5 w-5 shrink-0 text-amber-500" />
        <p>
          <span className="font-bold">
            {strictHintOnly
              ? "Strict hint-only is on (set by your parent) — hints only, never the final answer."
              : "I won't just give you the answer."}
          </span>{" "}
          I&apos;ll ask what you&apos;ve tried, explain the principle the
          problem turns on, and give you one hint at a time — so you
          understand it and can do the next one yourself.
        </p>
      </div>

      {/* Wave 31 Job E — imported-context banner: the helper's
          studyGuide used to be invisible context (sent to /api/chat
          only), so the Dec 10 re-test saw an empty question box with
          no sign the import had arrived — and a hint answer was
          indistinguishable from general knowledge. When the context
          came from /import, SHOW it: the article title + source
          link and the text itself (a snippet, expandable to the
          full text), so the student can see what the helper is
          working from before asking anything. A saved guide's
          context shows no banner (unchanged). */}
      {studyGuide && studyGuide.trim() && importedFrom && (
        <div
          data-imported-context-banner
          className="mt-4 rounded-2xl border border-brand-200 bg-brand-50/70 p-4 text-sm leading-relaxed text-ink-800 dark:border-brand-900/50 dark:bg-brand-950/40 dark:text-ink-100"
        >
          <div className="flex items-start gap-3">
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
              <p className="mt-1 text-ink-600 dark:text-ink-200">
                This text is the helper&apos;s context — ask about it
                and I&apos;ll give hints from it, not just the answer.
              </p>
              <p className="mt-2 max-h-64 overflow-y-auto whitespace-pre-wrap rounded-xl bg-white/70 px-3 py-2 text-ink-700 ring-1 ring-inset ring-brand-100 dark:bg-ink-800 dark:text-ink-100 dark:ring-ink-700">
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
                      <ChevronDown className="h-3.5 w-3.5" /> Show full
                      text ({studyGuide.trim().length.toLocaleString()}{" "}
                      characters)
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        {/* Chat — hint-first helper */}
        <div className="card flex min-h-[480px] flex-col overflow-hidden">
          <div className="flex items-center gap-3 border-b border-ink-100 bg-gradient-to-r from-brand-50 to-white px-4 py-3 dark:border-ink-700 dark:from-ink-800 dark:to-ink-800">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-brand-500 to-brand-700 text-white shadow-glow">
              <Bot className="h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1">
              <h3 className="text-base font-semibold">Homework Helper</h3>
              <p className="truncate text-xs font-medium text-ink-400">
                Hints and explanations — not just answers
              </p>
            </div>
          </div>

          <div className="flex-1 space-y-3 overflow-y-auto px-4 py-4">
            {messages.length === 0 && (
              <div className="rounded-xl bg-brand-50/70 p-4 text-sm leading-relaxed text-ink-600 ring-1 ring-inset ring-brand-100 dark:bg-brand-950/50 dark:text-ink-200">
                Paste your homework question below — or attach a photo
                of it — and tell me what you&apos;ve tried so far, even
                if it&apos;s just your first idea. I&apos;ll start from
                the principle behind it, then give you one hint at a
                time while you work it out on the sketchpad.
              </div>
            )}
            {messages.map((m, i) => (
              <div
                key={i}
                className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm leading-relaxed whitespace-pre-wrap ${
                  m.role === "user"
                    ? "ml-auto bg-gradient-to-b from-brand-500 to-brand-600 text-white shadow-glow"
                    : "bg-ink-100 text-ink-800 dark:bg-ink-700 dark:text-ink-100"
                }`}
              >
                {m.attachments && m.attachments.length > 0 && (
                  <span className="mb-2 flex flex-wrap gap-2">
                    {m.attachments.map((a, j) => (
                      <span
                        key={j}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-white/20 px-2 py-1 text-xs font-medium"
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
                {/* Wave 33 Job E — messages render through MathText:
                    the models answer in raw LaTeX ("$5 \times 5$",
                    "\9 \times 6") and the app has no maths renderer,
                    so a plain {m.content} showed the raw LaTeX. The
                    maths now reads formatted ("5 × 5", "9 × 6"). */}
                <MathText text={m.content} />
                {m.role === "assistant" && m.cached ? (
                  <div className="mt-1 text-[11px] opacity-60">
                    Cached answer — asked before
                  </div>
                ) : null}
              </div>
            ))}
            {loading && (
              <div className="flex items-center gap-2 text-sm font-medium text-ink-400">
                <Loader2 className="h-4 w-4 animate-spin" />{" "}
                {retrying ? "No answer yet — trying again…" : "Thinking…"}
              </div>
            )}
            {error && (
              <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
                {error}
              </div>
            )}
            <div ref={bottomRef} />
          </div>

          <div className="border-t border-ink-100 bg-white p-3 dark:border-ink-700 dark:bg-ink-800">
            {pending.length > 0 && (
              <div className="mb-2 flex flex-wrap gap-2">
                {pending.map((a, i) => (
                  <span
                    key={i}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-ink-100 px-2 py-1 text-xs font-medium text-ink-700 dark:bg-ink-700 dark:text-ink-100"
                  >
                    {a.kind === "image" && a.dataUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={a.dataUrl}
                        alt={a.name}
                        className="h-10 w-10 rounded object-cover"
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
              <div className="mb-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
                {attachError}
              </div>
            )}
            <div className="flex gap-2">
              <div className="relative self-end">
                <button
                  type="button"
                  onClick={() => setAttachMenuOpen((v) => !v)}
                  disabled={loading}
                  aria-label="Attach a photo or file"
                  aria-expanded={attachMenuOpen}
                  className="btn-secondary px-3 py-3"
                >
                  <Paperclip className="h-4 w-4" />
                </button>
                {attachMenuOpen && (
                  <div className="absolute bottom-full left-0 z-10 mb-2 w-64 overflow-hidden rounded-xl border border-ink-100 bg-white shadow-lg dark:border-ink-700 dark:bg-ink-800">
                    <button
                      type="button"
                      onClick={() => imageInputRef.current?.click()}
                      className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm hover:bg-ink-50 dark:hover:bg-ink-700"
                    >
                      <ImagePlus className="h-4 w-4 shrink-0" /> Upload
                      images (100+ OK)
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
                      100+ photos welcome — every one is read and used.
                      Photos are compressed before sending and never stored.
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
                rows={3}
                disabled={hintsBlocked}
                placeholder={hintsBlocked ? "Hints are blocked during Study Mode — work it out on the sketchpad." : "Paste your homework question here… (Enter to send, Shift+Enter for a new line)"}
                className="input min-w-0 flex-1 resize-none"
              />
              <button
                type="button"
                onClick={send}
                disabled={hintsBlocked || loading || (!input.trim() && pending.length === 0)}
                aria-label="Send to the homework helper"
                className="btn-primary self-end px-4 py-3"
              >
                <Send className="h-4 w-4" />
              </button>
            </div>
            {hintsBlocked && (
              <p className="mt-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
                Hints are blocked during Study Mode (your teacher turned them off). Work it out on the sketchpad — the helper unlocks when Study Mode ends.
              </p>
            )}
            {/* Hidden pickers: images, camera (opens the camera on a
                phone, behaves like the image picker on a computer),
                and text/PDF files. */}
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

        {/* Sketchpad — work the problem out right here */}
        <div>
          <Sketchpad storageKey={HOMEWORK_SKETCH_KEY} resetKey={sketchResetKey} />
          <p className="mt-2 flex items-start gap-2 text-xs leading-relaxed text-ink-400">
            <Eraser className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            Your sketch is saved in this browser, so it&apos;s still here if
            you leave and come back. &ldquo;New problem&rdquo; clears it.
          </p>
          <button
            type="button"
            onClick={() => { setActiveTool("scratchpad"); setShowTools(true); }}
            className="btn-secondary btn-sm mt-2"
          >
            <PenLine className="h-4 w-4" /> Check my working, line by line
          </button>
        </div>
      </div>

      {showTools && (
        <div className="card mt-4 p-4 sm:p-5">
          <h3 className="text-base font-bold">Homework Sub-tools</h3>
          <p className="mt-1 text-sm text-ink-500">
            Twelve tools that work from what you supply — memory tricks, citations, line-by-line working checks, essay critique, thesis outlines, code hints, roleplay, lab graphs, source decoding, unit conversion, and the graphing calculator.
          </p>
          <div className="mt-4">
            <HomeworkSubTools studyGuide={studyGuide} initialTool={activeTool} ageTier={ageTier} />
          </div>
        </div>
      )}

      {showCalculator && (
        <div className="card mt-4 p-4 sm:p-5">
          <h3 className="text-base font-bold">Graphing &amp; Scientific Calculator</h3>
          <p className="mt-1 text-sm text-ink-500">
            Graph up to 4 equations, solve quadratics and systems, run stats, or look up a formula — every answer is really computed.
          </p>
          <div className="mt-4">
            <Calculator onInsertGraph={setInsertedGraph} />
          </div>
          {insertedGraph && (
            <div className="mt-4 rounded-2xl border border-ink-200 p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-bold">Graph inserted from the calculator</p>
                <button type="button" onClick={() => setInsertedGraph(null)} className="btn-secondary btn-sm">Remove</button>
              </div>
              <img src={insertedGraph} alt="Graph inserted from the calculator" className="mt-2 w-full rounded-xl border border-ink-200" />
              <p className="mt-2 text-xs text-ink-500">Right-click / long-press the image to save it into your lab report or scratchpad work.</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
