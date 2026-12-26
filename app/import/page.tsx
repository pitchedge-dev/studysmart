"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  BookOpen,
  ClipboardPaste,
  Globe,
  GraduationCap,
  Layers,
  Lightbulb,
  Loader2,
  Play,
} from "lucide-react";
import {
  acceptImportMessage,
  BOOKMARKLET_SEND_WINDOW_MS,
  buildImportHandoff,
  capImportText,
  IMPORT_ACK_TYPE,
  IMPORT_READY_TYPE,
  IMPORT_RECEIVE_TIMEOUT_MS,
  importReceiveStatus,
  parseCompactFallbackParams,
  readImportedText,
  saveImportedText,
  writeImportHandoff,
  type CapturedImport,
  type ImportDestination,
  type ImportReceiveStatus,
} from "@/lib/bookmarklet";
import {
  processHomeworkFile,
  type PreparedAttachment,
} from "@/lib/homeworkUploads";
import {
  batchErrorMessage,
  processFilesInBatch,
  type BatchProgress,
} from "@/lib/imageUploadBatch";
import UploadProgressBar from "@/components/UploadProgressBar";
import BookmarkletPanel from "@/components/BookmarkletPanel";
import { ExtractionProgressBar } from "@/components/ImageBatchStatus";
import {
  extractImagesInChunks,
  type ExtractionProgress,
} from "@/lib/extractImagesClient";
import { includedImagesCopy } from "@/lib/imageBatch100";

/**
 * /import — the bookmarklet receiver (Wave 15 Job 4).
 *
 * The "Send to StudySMART" bookmarklet opens this page as
 * /import?source=bookmarklet and passes the captured title, URL, and
 * text either as compact URL params (short selections) or via
 * window.postMessage (long captures). The same title/url/text params
 * prefill without the source marker too (Wave 37 Job C) — only the
 * postMessage wait is bookmarklet-only. This page shows a clean
 * pre-filled "Imported from Web" card and routes the text into the
 * existing generation flows with one click — it never generates
 * anything itself.
 *
 * Honest failure: if no payload arrives within the timeout, the page
 * says so and offers a paste box instead of blanking or silently
 * failing. Oversized text is capped with a note, never a crash.
 */

const DESTINATIONS: Array<{
  id: ImportDestination;
  label: string;
  detail: string;
  icon: typeof BookOpen;
}> = [
  {
    id: "guide",
    label: "Full Study Guide",
    detail: "20+ questions & day-by-day modules",
    icon: BookOpen,
  },
  {
    id: "flashcards",
    label: "Flashcard Deck",
    detail: "Cards from a guide built from this text",
    icon: Layers,
  },
  {
    id: "video",
    label: "Narrated Explainer Video",
    detail: "A narrated video that explains this text",
    icon: Play,
  },
  {
    id: "homework",
    label: "AI Text Assistance (hint-only)",
    detail: "Hints about this text — never the answer",
    icon: Lightbulb,
  },
];

function ImportReceiver() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const [payload, setPayload] = useState<CapturedImport | null>(null);
  const [status, setStatus] = useState<ImportReceiveStatus>("waiting");
  const [text, setText] = useState("");
  const [truncated, setTruncated] = useState(false);
  const [isBookmarklet, setIsBookmarklet] = useState(false);
  // Wave 41 Job A — 100+ photos imported here are read in chunks
  // and their text joins the import text below.
  const [uploadProgress, setUploadProgress] = useState<BatchProgress | null>(null);
  const [extractionProgress, setExtractionProgress] =
    useState<ExtractionProgress | null>(null);
  const [imageNote, setImageNote] = useState<string | null>(null);
  const [imageBusy, setImageBusy] = useState(false);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const receivedRef = useRef(false);
  const mountedAtRef = useRef(Date.now());
  const readyIntervalRef = useRef<number | null>(null);

  function stopReadyResends() {
    if (readyIntervalRef.current !== null) {
      window.clearInterval(readyIntervalRef.current);
      readyIntervalRef.current = null;
    }
  }

  function acceptPayload(next: CapturedImport) {
    if (receivedRef.current) return;
    receivedRef.current = true;
    stopReadyResends();
    const capped = capImportText(next.text);
    setPayload(next);
    setText(capped.text);
    setTruncated(capped.truncated);
    setStatus("received");
    // Wave 20 Job C — persist the text the moment it lands, so it
    // survives navigation away and back: Wave 19 added the
    // persistent record but this page never wrote it, so pasted text
    // lived only in React state and the textbox came back empty.
    try {
      saveImportedText(window.sessionStorage, {
        ...next,
        text: capped.text,
      });
    } catch {
      // Storage unavailable — this import still works for its own
      // destination; only the cross-route persistence is lost.
    }
  }

  // Wave 20 Job C — restore the session's imported text into the
  // paste box (title, URL, and text). The record is the one
  // acceptPayload / the textarea onChange writes, and the one the
  // home page writes when a handoff is consumed — so after route 1
  // (guide) the text is still here for routes 2–4, with no
  // re-paste. Returns true when a record was restored.
  function restoreImportedText(): boolean {
    let record: ReturnType<typeof readImportedText> = null;
    try {
      record = readImportedText(window.sessionStorage);
    } catch {
      return false;
    }
    if (!record || !record.text.trim()) return false;
    acceptPayload({
      title: record.title,
      url: record.url,
      text: record.text,
      source: "selection",
    });
    return true;
  }

  useEffect(() => {
    if (typeof window === "undefined") return;
    const fromBookmarklet = searchParams.get("source") === "bookmarklet";
    setIsBookmarklet(fromBookmarklet);
    // Wave 37 Job C — URL params prefill FIRST, whether or not
    // source=bookmarklet is present. The Dec 11 re-test opened
    // /import?title=…&url=…&text=… and got "Nothing arrived… 0
    // characters": this effect used to return through the
    // direct-open branch before ever parsing the params, and the
    // parser itself required the bookmarklet marker. A fresh
    // title/url/text link also wins over the session's stored
    // import — it is the newer import. window.location.search is
    // the fallback source in case useSearchParams has not caught
    // up at mount; the address bar is authoritative.
    const compact =
      parseCompactFallbackParams(searchParams) ??
      parseCompactFallbackParams(window.location.search);
    if (compact) {
      acceptPayload(compact);
      return;
    }
    if (!fromBookmarklet) {
      // Opened directly with no text in the URL: restore the
      // session's imported text when there is one (Wave 20 Job C —
      // the student came back from a route and the text must still
      // be here); otherwise go straight to the paste box.
      if (restoreImportedText()) return;
      setStatus("timed-out");
      return;
    }
    // Long captures arrive via postMessage from the opener. Tell the
    // opener we are ready, accept only a payload from the window
    // that opened us (or the site origin itself), and ack it back so
    // the bookmarklet stops re-sending.
    const siteOrigin = window.location.origin;
    function onMessage(event: MessageEvent) {
      const { accepted, payload: incoming } = acceptImportMessage(
        { origin: event.origin, source: event.source, data: event.data },
        { siteOrigin, opener: window.opener },
      );
      if (!accepted || !incoming) return;
      try {
        (event.source as Window | null)?.postMessage(
          { type: IMPORT_ACK_TYPE },
          event.origin,
        );
      } catch {
        // The ack is best-effort — the payload already landed.
      }
      acceptPayload(incoming);
    }
    window.addEventListener("message", onMessage);
    // Wave 26 Job D — the opener only listens for a bounded
    // window, and this page used to say "ready" exactly ONCE: on
    // a cold first visit the page can mount AFTER the opener has
    // already given up, so the payload never arrived and the page
    // sat on "Opening your import…" until a reload. Re-send the
    // ready signal every second until the payload lands (or the
    // bookmarklet's own 30s window ends) — a late payload still
    // lands, because the listener stays registered until unmount
    // and acceptPayload works whenever it arrives.
    function sendReady() {
      try {
        window.opener?.postMessage({ type: IMPORT_READY_TYPE }, "*");
      } catch {
        // No opener (opened by hand) — the timeout below covers it.
      }
    }
    sendReady();
    readyIntervalRef.current = window.setInterval(() => {
      if (
        receivedRef.current ||
        Date.now() - mountedAtRef.current > BOOKMARKLET_SEND_WINDOW_MS
      ) {
        stopReadyResends();
        return;
      }
      sendReady();
    }, 1000);
    const timer = window.setTimeout(() => {
      if (!receivedRef.current) {
        // Nothing arrived from the bookmarklet — fall back to the
        // session's stored text (Wave 20 Job C) before offering an
        // empty paste box.
        if (restoreImportedText()) return;
        setStatus(
          importReceiveStatus(Date.now() - mountedAtRef.current, false),
        );
      }
    }, IMPORT_RECEIVE_TIMEOUT_MS);
    return () => {
      window.removeEventListener("message", onMessage);
      window.clearTimeout(timer);
      stopReadyResends();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Pick photos (100+ welcome): compress in a batch, read in
   *  chunks, append the extracted text to the import text. Every
   *  photo is read or plainly named as unread. The import text cap
   *  (100,000 chars) still applies and is stated when it bites. */
  async function onPickImages(files: FileList | null) {
    if (!files || files.length === 0 || imageBusy) return;
    setImageBusy(true);
    setImageNote(null);
    try {
      const incoming = Array.from(files);
      const { values, errors } = await processFilesInBatch<
        File,
        PreparedAttachment
      >(
        incoming,
        async (file) => {
          const result = await processHomeworkFile(file, incoming.length);
          if ("error" in result) return { error: result.error };
          if (result.attachment.kind !== "image" || !result.attachment.dataUrl) {
            return {
              error: `"${file.name}" is not an image — import photos here, or paste text above.`,
            };
          }
          return { value: result.attachment };
        },
        setUploadProgress,
      );
      setUploadProgress(null);
      const staged = values.map((a) => ({
        name: a.name,
        dataUrl: a.dataUrl as string,
      }));
      const notes: string[] = [];
      const stagingNotice = batchErrorMessage(errors);
      if (stagingNotice) notes.push(stagingNotice);
      if (staged.length > 0) {
        const extracted = await extractImagesInChunks(staged, {
          purpose: "notes",
          onProgress: setExtractionProgress,
        });
        setExtractionProgress(null);
        notes.push(includedImagesCopy(extracted.accounting, "Read"));
        if (extracted.text) {
          const combined = [text.trim(), extracted.text]
            .filter(Boolean)
            .join("\n\n--- Read from your photos ---\n");
          const capped = capImportText(combined);
          setText(capped.text);
          setTruncated(capped.truncated);
          if (capped.truncated) {
            notes.push(
              "The import text is capped at 100,000 characters, so the end of the read text was cut — split very large photo sets into two imports to use it all.",
            );
          }
          try {
            saveImportedText(window.sessionStorage, {
              title: payload?.title ?? "",
              url: payload?.url ?? "",
              text: capped.text,
              source: payload?.source ?? "selection",
            });
          } catch {
            // Storage unavailable — the box still works.
          }
        }
      }
      if (notes.length > 0) setImageNote(notes.join(" "));
    } finally {
      setUploadProgress(null);
      setExtractionProgress(null);
      setImageBusy(false);
    }
  }

  function go(destination: ImportDestination) {
    const body = text.trim();
    if (!body) return;
    const handoff = buildImportHandoff(
      {
        title: payload?.title ?? "",
        url: payload?.url ?? "",
        text: body,
        source: payload?.source ?? "selection",
      },
      destination,
    );
    try {
      writeImportHandoff(window.sessionStorage, handoff);
    } catch {
      // Storage unavailable — the home page will open without the text.
    }
    router.push(`/?imported=${destination}`);
  }

  const hasText = text.trim().length > 0;

  return (
    <main className="mx-auto w-full max-w-2xl px-4 py-10">
      <p className="flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-brand-600">
        <Globe className="h-4 w-4" /> Imported from Web
      </p>
      <h1 className="mt-2 text-2xl font-extrabold tracking-tight text-ink-900 sm:text-3xl">
        {payload ? "Ready to study this page" : "Import a webpage"}
      </h1>

      {status === "waiting" && (
        <div className="card mt-6 flex items-center gap-3 p-5">
          <Loader2 className="h-5 w-5 animate-spin text-brand-600" />
          <p className="text-sm font-medium text-ink-600">
            Waiting for the page you bookmarked — this takes a second.
          </p>
        </div>
      )}

      {status === "timed-out" && !payload && (
        <div className="card mt-6 p-5">
          <BookmarkletPanel />
        </div>
      )}

      {status === "timed-out" && !payload && (
        <div className="card mt-6 space-y-3 p-5">
          <p className="flex items-start gap-2 text-sm font-bold text-ink-900">
            <ClipboardPaste className="mt-0.5 h-5 w-5 shrink-0 text-brand-600" />
            Nothing arrived from the bookmarklet.
          </p>
          <p className="text-sm leading-relaxed text-ink-600">
            {isBookmarklet
              ? "The page you bookmarked didn't send its text in time — pop-ups or a slow tab can block it. Paste the text below instead; nothing is lost."
              : "Paste any article text below and turn it into a study guide, flashcards, a video, or homework hints."}
          </p>
        </div>
      )}

      {(status === "received" || status === "timed-out") && (
        <div className="card mt-6 space-y-4 p-5">
          {payload && (
            <div>
              <p className="text-lg font-extrabold tracking-tight text-ink-900">
                {payload.title || "Untitled page"}
              </p>
              {payload.url ? (
                <a
                  href={payload.url}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-1 inline-block max-w-full truncate text-sm font-medium text-brand-600 underline decoration-brand-300 underline-offset-2 hover:text-brand-700"
                >
                  {payload.url}
                </a>
              ) : (
                <p className="mt-1 text-sm font-medium text-ink-400">
                  Pasted text — no source page.
                </p>
              )}
            </div>
          )}

          <div>
            <label
              htmlFor="import-text"
              className="text-xs font-extrabold uppercase tracking-wider text-ink-400"
            >
              {payload ? "Captured text — edit it before you study it" : "Text to study"}
            </label>
            <textarea
              id="import-text"
              value={text}
              onChange={(e) => {
                const next = e.target.value;
                setText(next);
                setTruncated(false);
                // Wave 20 Job C — persist every edit as it is typed,
                // so the text survives navigation to a route and back
                // to /import. Emptying the box clears the record.
                try {
                  saveImportedText(window.sessionStorage, {
                    title: payload?.title ?? "",
                    url: payload?.url ?? "",
                    text: next,
                    source: payload?.source ?? "selection",
                  });
                } catch {
                  // Storage unavailable — the box still works; only
                  // the cross-route persistence is lost.
                }
              }}
              rows={10}
              placeholder="Paste the article text here…"
              className="input mt-1.5 w-full font-normal"
            />
            <p className="mt-1 text-xs font-medium text-ink-400">
              {text.length.toLocaleString()} characters
              {truncated
                ? " — this page was longer than we keep, so the text was capped; the start is intact."
                : ""}
            </p>
            <div className="mt-3">
              <button
                type="button"
                className="btn-secondary"
                disabled={imageBusy}
                onClick={() => imageInputRef.current?.click()}
              >
                {imageBusy ? "Reading your photos…" : "Add photos of notes (100+ OK)"}
              </button>
              <input
                ref={imageInputRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(e) => {
                  void onPickImages(e.target.files);
                  e.target.value = "";
                }}
              />
              <UploadProgressBar progress={uploadProgress} />
              <ExtractionProgressBar progress={extractionProgress} />
              {imageNote && (
                <p className="mt-2 text-xs font-semibold text-ink-600" role="status">
                  {imageNote}
                </p>
              )}
            </div>
          </div>

          <div>
            <p className="text-xs font-extrabold uppercase tracking-wider text-ink-400">
              Turn it into
            </p>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {DESTINATIONS.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => go(d.id)}
                  disabled={!hasText}
                  className="btn-secondary flex items-start gap-3 rounded-2xl p-3 text-left disabled:opacity-50"
                >
                  <d.icon className="mt-0.5 h-5 w-5 shrink-0 text-brand-600" />
                  <span>
                    <span className="block text-sm font-bold text-ink-900">
                      {d.label}
                    </span>
                    <span className="block text-xs font-medium leading-relaxed text-ink-500">
                      {d.detail}
                    </span>
                  </span>
                </button>
              ))}
            </div>
            {!hasText && (
              <p className="mt-2 text-xs font-medium text-ink-400">
                Add or paste some text above to continue.
              </p>
            )}
          </div>

          <p className="flex items-center gap-1.5 text-xs font-medium text-ink-400">
            <GraduationCap className="h-4 w-4" />
            StudySMART generates everything fresh from this text — nothing
            is pre-filled or made up.
          </p>
        </div>
      )}
    </main>
  );
}

export default function ImportPage() {
  return (
    <Suspense
      fallback={
        // Wave 19 Job D — this fallback is the whole page until the
        // client bundle loads and hydrates, so a bare spinner was
        // all a cold first load showed ("Opening your import…" for
        // 30+ seconds, fixed only by a reload once the bundle was
        // cached). The fallback is now the real page shell — the
        // same heading, the paste box (read-only until the page is
        // interactive, so nothing typed can be lost when hydration
        // takes over), and a reload link as the escape hatch — so a
        // slow first load still shows the student what this page is
        // and what to do, instead of a spinner with no way forward.
        <main className="mx-auto w-full max-w-2xl px-4 py-10" data-import-fallback>
          {/* Wave 26 Job D — self-heal for a stuck first load: this
              fallback is static HTML that only disappears when the
              page hydrates. If it is still on screen 12s after
              load, the interactive part never arrived (the Dec 9
              re-test sat on "Opening your import…" for 60s+ until
              a manual reload fixed it) — reload ONCE, guarded by
              a session flag so it can never loop. A reload picks
              up the cached chunks and the page opens; if the
              reload also fails, the manual reload link below is
              still there. */}
          <script
            dangerouslySetInnerHTML={{
              __html: `setTimeout(function(){try{if(!document.querySelector('[data-import-fallback]'))return;if(window.sessionStorage.getItem('studysmart:import-auto-reloaded'))return;window.sessionStorage.setItem('studysmart:import-auto-reloaded','1');window.location.reload();}catch(e){}},12000);`,
            }}
          />
          <p className="flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-brand-600">
            <Globe className="h-4 w-4" /> Imported from Web
          </p>
          <h1 className="mt-2 text-2xl font-extrabold tracking-tight text-ink-900 sm:text-3xl">
            Import a webpage
          </h1>
          <div className="card mt-6 space-y-4 p-5">
            <p className="flex items-center gap-3 text-sm font-medium text-ink-600">
              <Loader2 className="h-5 w-5 shrink-0 animate-spin text-brand-600" />
              Opening your import… the page is still loading its
              interactive parts on this first visit.
            </p>
            <div>
              <label
                htmlFor="import-text-loading"
                className="text-xs font-extrabold uppercase tracking-wider text-ink-400"
              >
                Text to study
              </label>
              <textarea
                id="import-text-loading"
                readOnly
                rows={10}
                placeholder="Paste the article text here…"
                className="input mt-1.5 w-full font-normal"
              />
            </div>
            <p className="text-sm leading-relaxed text-ink-600">
              If this stays here for more than a few seconds,{" "}
              <a href="/import" className="font-bold text-brand-600 underline underline-offset-2">
                reload the page
              </a>{" "}
              — the first load can be slow, and a reload picks up
              where it left off.
            </p>
          </div>
        </main>
      }
    >
      <ImportReceiver />
    </Suspense>
  );
}
