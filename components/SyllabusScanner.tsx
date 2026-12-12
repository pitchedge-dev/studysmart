"use client";

import { useRef, useState } from "react";
import { CalendarDays, Camera, Loader2 } from "lucide-react";
import { daysUntil, type SyllabusDate } from "@/lib/syllabus";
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
import { ExtractionProgressBar } from "./ImageBatchStatus";
import {
  extractImagesInChunks,
  type ExtractionProgress,
} from "@/lib/extractImagesClient";
import { includedImagesCopy } from "@/lib/imageBatch100";

/**
 * Syllabus Scanner (Batch 3, item 3).
 *
 * Upload a photo/screenshot of the syllabus (or paste its text) and
 * the scanner extracts quiz / test / project dates — only dates that
 * are actually written there, never guessed. Each date gets a
 * days-until countdown, and one click builds the day-by-day
 * countdown modules for it (via onPlanFromDate — the parent sets
 * that date as the guide's test date). When no date can be read, the
 * UI says so honestly instead of inventing one.
 */
export default function SyllabusScanner({
  onPlanFromDate,
}: {
  /** Called with the chosen test date (YYYY-MM-DD) when the student picks one. */
  onPlanFromDate?: (dateIso: string) => void;
}) {
  const [text, setText] = useState("");
  const [dates, setDates] = useState<SyllabusDate[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadProgress, setUploadProgress] = useState<BatchProgress | null>(null);
  const [extractionProgress, setExtractionProgress] =
    useState<ExtractionProgress | null>(null);
  const [imageNote, setImageNote] = useState<string | null>(null);

  async function scan(payload: { text?: string; image?: string }) {
    setLoading(true);
    setError(null);
    setNote(null);
    setDates(null);
    try {
      const res = await fetch("/api/syllabus-scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        dates?: Array<SyllabusDate & { daysUntil?: number }>;
        unreadable?: boolean;
        note?: string;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error ?? "Couldn't scan that syllabus.");
      setDates(data.dates ?? []);
      setNote(data.note ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't scan that syllabus.");
    } finally {
      setLoading(false);
    }
  }

  /** Photos of the syllabus — one page or 100+. One photo keeps the
   *  direct vision scan; many are read in chunks first and the
   *  combined transcription is scanned for dates, so every page
   *  contributes and unread pages are named. */
  async function handlePhotos(files: FileList | null) {
    if (!files || files.length === 0 || loading) return;
    setError(null);
    setImageNote(null);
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
          return { error: `"${file.name}" is not an image — photograph the syllabus instead.` };
        }
        return { value: result.attachment };
      },
      setUploadProgress,
    );
    setUploadProgress(null);
    const notice = batchErrorMessage(errors);
    if (notice) setError(notice);
    const staged = values.map((a) => ({
      name: a.name,
      dataUrl: a.dataUrl as string,
    }));
    if (staged.length === 0) return;
    if (staged.length === 1) {
      void scan({ image: staged[0].dataUrl });
      return;
    }
    setLoading(true);
    try {
      const extracted = await extractImagesInChunks(staged, {
        purpose: "syllabus",
        onProgress: setExtractionProgress,
      });
      setExtractionProgress(null);
      setImageNote(includedImagesCopy(extracted.accounting, "Read"));
      if (extracted.accounting.included === 0) {
        setError(includedImagesCopy(extracted.accounting, "Read"));
        setLoading(false);
        return;
      }
      setLoading(false);
      void scan({ text: extracted.text });
    } finally {
      setExtractionProgress(null);
    }
  }

  return (
    <div className="card p-4 sm:p-5">
      <p className="flex items-center gap-2 text-base font-extrabold tracking-tight text-ink-900">
        <CalendarDays className="h-5 w-5 text-brand-600" /> Syllabus Scanner
      </p>
      <p className="mt-1 text-sm font-medium text-ink-500">
        Upload photos of your syllabus (every page is read) or paste its text — every quiz, test and project date comes out with a
        countdown. Dates are only ever read from your syllabus, never guessed.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={() => fileInputRef.current?.click()} className="btn-secondary text-xs">
          <Camera className="h-4 w-4" /> Upload syllabus photos (100+ OK)
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={(e) => {
            void handlePhotos(e.target.files);
            e.target.value = "";
          }}
        />
      </div>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={3}
        placeholder="Or paste your syllabus text here…"
        className="mt-3 w-full rounded-xl border border-ink-200 px-3 py-2 text-sm font-medium"
      />
      <button
        type="button"
        onClick={() => void scan({ text })}
        disabled={loading || !text.trim()}
        className="btn-primary mt-2 text-xs"
      >
        {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarDays className="h-4 w-4" />}
        Scan for dates
      </button>
      <UploadProgressBar progress={uploadProgress} />
      <ExtractionProgressBar progress={extractionProgress} />
      {imageNote && (
        <p className="mt-2 text-xs font-semibold text-ink-600" role="status">{imageNote}</p>
      )}
      {loading && <p className="mt-2 text-sm font-medium text-ink-500">Reading your syllabus…</p>}
      {error && <p className="mt-2 text-sm font-medium text-red-600">{error}</p>}
      {note && <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-sm font-medium text-amber-800">{note}</p>}
      {dates && dates.length > 0 && (
        <ul className="mt-3 space-y-2">
          {dates.map((d) => {
            const left = daysUntil(d.date);
            return (
              <li key={d.date} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-ink-200 px-3 py-2">
                <span className="text-sm font-bold text-ink-900">
                  {d.kind === "assessment" ? "Assessment" : d.kind[0].toUpperCase() + d.kind.slice(1)} —{" "}
                  {new Date(`${d.date}T12:00:00`).toLocaleDateString(undefined, {
                    weekday: "short",
                    month: "short",
                    day: "numeric",
                    year: "numeric",
                  })}
                  <span className="ml-2 text-xs font-semibold text-ink-400">
                    {left < 0 ? `${-left} days ago` : left === 0 ? "Today!" : `in ${left} days`}
                    {d.yearAssumed ? " · year not written — next occurrence used" : ""}
                  </span>
                </span>
                {onPlanFromDate && left >= 0 && (
                  <button type="button" onClick={() => onPlanFromDate(d.date)} className="btn-primary text-xs">
                    Build countdown plan
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
