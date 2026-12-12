"use client";

import { useEffect, useRef, useState } from "react";
import { Camera, Loader2, TriangleAlert } from "lucide-react";
import { getSupabase } from "@/lib/supabase";
import { authedFetch } from "@/lib/authedFetch";
import type { AgeTierId } from "@/lib/ageTier";
import { syncMyMetricsToSupabase } from "@/lib/schoolSupabase";
import {
  processHomeworkFile,
  type PreparedAttachment,
} from "@/lib/homeworkUploads";
import {
  batchErrorMessage,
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
import { includedImagesCopy } from "@/lib/imageBatch100";
import {
  loadSnapMistakes,
  recordSnapMistakes,
  type SnapMistake,
} from "@/lib/autopsy";

/**
 * Snap-to-Solve mistake tracker (Dec 1–3 mega-spec, item 19):
 * photograph graded work → the AI reads the teacher's marks and
 * reports which questions look wrong, the likely misconception, and
 * 3 new problems per mistake.
 *
 * Labelled AI-assisted best-effort everywhere it appears: the
 * detection reads handwriting and marks from a photo and WILL
 * misread messy photos. Low-confidence results say "check this
 * yourself". Nothing here claims perfect detection.
 *
 * Persistence (Dec 5): mistakes found here are saved — locally and,
 * best-effort when signed in, in the snap_mistakes table (migration
 * 0025) — so Wrong Answer Autopsy can see them across sessions.
 */

type Mistake = {
  questionRef: string;
  whatWentWrong: string;
  misconception: string;
  confidence: "low" | "medium" | "high";
  newProblems: Array<{ question: string; correctAnswer: string; explanation: string }>;
};

export default function SnapToSolve({
  topic,
  ageTier,
}: {
  topic?: string;
  /** Student's age/grade tier — the misconception notes and new
   *  problems are worded for it. Optional: when absent,
   *  authedFetch below lets the route read the signed-in profile
   *  tier instead. */
  ageTier?: AgeTierId;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  // Wave 41 Job A — many pages of graded work (100+): staged
  // compressed, read in chunks, analysed from the transcription.
  const [photos, setPhotos] = useState<Array<{ name: string; dataUrl: string }>>([]);
  const [uploadProgress, setUploadProgress] = useState<BatchProgress | null>(null);
  const [extractionProgress, setExtractionProgress] =
    useState<ExtractionProgress | null>(null);
  const [imageNote, setImageNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mistakes, setMistakes] = useState<Mistake[] | null>(null);
  const [unreadableNote, setUnreadableNote] = useState<string | null>(null);
  /** Mistakes found in earlier photos, persisted across sessions. */
  const [savedMistakes, setSavedMistakes] = useState<SnapMistake[]>([]);
  const [userId, setUserId] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const sb = getSupabase();
      if (!sb) {
        setSavedMistakes(await loadSnapMistakes(null));
        return;
      }
      const { data } = await sb.auth.getSession();
      const user = data.session?.user ?? null;
      if (user) {
        setUserId(user.id);
        // Best-effort: sync this device's measured scores (Music /100,
        // Pomodoro minutes) so the teacher tracker can read them.
        void syncMyMetricsToSupabase(user.id, data.session?.access_token ?? null);
      }
      setSavedMistakes(await loadSnapMistakes(user?.id ?? null));
    })();
  }, []);

  async function onPickFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    setError(null);
    const incoming = Array.from(files);
    const batchCount = photos.length + incoming.length;
    const { values, errors } = await processFilesInBatch<
      File,
      PreparedAttachment
    >(
      incoming,
      async (file) => {
        const result = await processHomeworkFile(file, batchCount);
        if ("error" in result) return { error: result.error };
        if (result.attachment.kind !== "image" || !result.attachment.dataUrl) {
          return { error: `"${file.name}" is not an image — photograph the graded work instead.` };
        }
        return { value: result.attachment };
      },
      setUploadProgress,
    );
    setUploadProgress(null);
    if (values.length > 0) {
      setPhotos((prev) => [
        ...prev,
        ...values.map((a) => ({ name: a.name, dataUrl: a.dataUrl as string })),
      ]);
      setMistakes(null);
      setUnreadableNote(null);
    }
    const notice = batchErrorMessage(errors);
    if (notice) setError(notice);
  }

  async function analyze() {
    if (photos.length === 0 || busy) return;
    setBusy(true);
    setError(null);
    setImageNote(null);
    try {
      // One photo: direct vision read, as before. Many photos:
      // read in chunks first (questions + work + teacher marks
      // transcribed), then analyse the combined transcription —
      // every page contributes, failures named.
      let payload: Record<string, unknown>;
      if (photos.length === 1) {
        payload = { image: photos[0].dataUrl, topic, ageTier };
      } else {
        const extracted = await extractImagesInChunks(photos, {
          purpose: "snap",
          onProgress: setExtractionProgress,
        });
        setExtractionProgress(null);
        setImageNote(includedImagesCopy(extracted.accounting, "Read"));
        if (extracted.accounting.included === 0) {
          setError(includedImagesCopy(extracted.accounting, "Read"));
          return;
        }
        payload = { extractedText: extracted.text, topic, ageTier };
      }
      const res = await authedFetch("/api/snap-to-solve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { mistakes?: Mistake[]; unreadableNote?: string; error?: string };
      if (!res.ok) throw new Error(data.error ?? "Couldn't read that photo.");
      setMistakes(data.mistakes ?? []);
      setUnreadableNote(data.unreadableNote ?? null);
      if ((data.mistakes ?? []).length > 0) {
        setSavedMistakes(await recordSnapMistakes(data.mistakes ?? [], userId, topic));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't read that photo.");
    } finally {
      setExtractionProgress(null);
      setBusy(false);
    }
  }

  return (
    <section className="card p-4 sm:p-5" aria-label="Snap to solve — check graded work">
      <h3 className="flex items-center gap-2 text-base font-bold tracking-tight text-ink-900">
        <Camera className="h-5 w-5 text-brand-600" /> Snap-to-Solve — photograph your graded work
      </h3>
      <p className="mt-1 text-sm leading-relaxed text-ink-600">
        Snap photos of work your teacher already marked — a whole test, 100+ pages if you have them; every page is read. The AI reads the marks and tells you which questions look
        wrong, what the misconception probably is, and gives you 3 new problems per mistake.{" "}
        <strong>AI-assisted best-effort:</strong> it reads handwriting from a photo and can misread messy work —
        low-confidence results say so, and you should always check them yourself.
      </p>
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          void onPickFiles(e.target.files);
          e.target.value = "";
        }}
      />
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => fileRef.current?.click()} className="btn-secondary px-3 py-1.5 text-sm">
          <Camera className="h-4 w-4" /> Take / choose photos (100+ OK)
        </button>
        {photos.length > 0 && (
          <button type="button" onClick={() => void analyze()} disabled={busy} className="btn-primary px-3 py-1.5 text-sm">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <TriangleAlert className="h-4 w-4" />}
            {busy ? "Reading your photos…" : "Find my mistakes"}
          </button>
        )}
      </div>
      <UploadProgressBar progress={uploadProgress} />
      <ExtractionProgressBar progress={extractionProgress} />
      <StagedImagesSummary images={photos} />
      {photos.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {photos.slice(0, 12).map((p, i) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={`${p.name}-${i}`} src={p.dataUrl} alt={p.name} className="h-16 w-16 rounded-xl border border-ink-200 object-cover" />
          ))}
          {photos.length > 12 && (
            <span className="self-center text-xs font-semibold text-ink-500">
              +{photos.length - 12} more
            </span>
          )}
          <button
            type="button"
            className="self-center text-xs font-bold text-brand-700 underline-offset-2 hover:underline"
            onClick={() => setPhotos([])}
          >
            remove all
          </button>
        </div>
      )}
      {imageNote && (
        <p className="mt-2 text-xs font-semibold text-ink-600" role="status">{imageNote}</p>
      )}
      {error && <p className="mt-2 text-sm font-medium text-rose-700">{error}</p>}
      {unreadableNote && <p className="mt-2 text-sm text-ink-600">{unreadableNote}</p>}
      {mistakes !== null && mistakes.length === 0 && (
        <p className="mt-3 rounded-xl bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">
          Nothing in the photo looks marked wrong — nice work. If your teacher did mark something, try a clearer photo.
        </p>
      )}
      {mistakes !== null && mistakes.length > 0 && (
        <div className="mt-4 space-y-4">
          {mistakes.map((m, i) => (
            <div key={i} className="rounded-xl border border-ink-100 bg-white p-4">
              <p className="text-sm font-bold text-ink-900">
                {m.questionRef}{" "}
                <span className={`ml-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${m.confidence === "low" ? "bg-amber-100 text-amber-800" : m.confidence === "medium" ? "bg-sky-100 text-sky-800" : "bg-emerald-100 text-emerald-800"}`}>
                  {m.confidence} confidence{m.confidence === "low" ? " — check this yourself" : ""}
                </span>
              </p>
              <p className="mt-1 text-sm leading-relaxed text-ink-700">
                <strong>What went wrong:</strong> {m.whatWentWrong}
              </p>
              <p className="mt-1 text-sm leading-relaxed text-ink-700">
                <strong>Likely misconception:</strong> {m.misconception}
              </p>
              <p className="mt-2 text-sm font-bold text-ink-900">3 new problems on this skill:</p>
              <ol className="mt-1 list-decimal space-y-2 pl-5 text-sm text-ink-700">
                {m.newProblems.map((p, j) => (
                  <li key={j}>
                    {p.question}
                    <details className="mt-0.5">
                      <summary className="cursor-pointer font-semibold text-brand-700">Answer + how to solve it</summary>
                      <p className="mt-1">
                        <strong>{p.correctAnswer}</strong> — {p.explanation}
                      </p>
                    </details>
                  </li>
                ))}
              </ol>
            </div>
          ))}
        </div>
      )}
      {mistakes === null && savedMistakes.length > 0 && (
        <div className="mt-4">
          <p className="text-sm font-bold text-ink-900">Mistakes saved from earlier photos</p>
          <p className="mt-1 text-xs text-ink-500">
            Wrong Answer Autopsy uses these across sessions — they are the AI&apos;s best-effort
            reading, so check them yourself.
          </p>
          <ul className="mt-2 space-y-1 text-sm text-ink-700">
            {savedMistakes.slice(0, 5).map((m, i) => (
              <li key={i} className="rounded-xl bg-ink-50 px-3 py-2 dark:bg-ink-900">
                <span className="font-bold">{m.questionRef}</span> — {m.whatWentWrong}
                {m.topic ? <span className="text-ink-400"> · {m.topic}</span> : null}
              </li>
            ))}
          </ul>
          {savedMistakes.length > 5 && (
            <p className="mt-1 text-xs text-ink-400">+ {savedMistakes.length - 5} more saved.</p>
          )}
        </div>
      )}
    </section>
  );
}
