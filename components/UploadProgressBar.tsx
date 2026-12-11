"use client";

import type { BatchProgress } from "@/lib/imageUploadBatch";

/** Batch upload progress (Wave 38 Job C): shown while picked
 *  files are read/compressed, however many there are. */
export default function UploadProgressBar({
  progress,
}: {
  progress: BatchProgress | null;
}) {
  if (!progress || progress.total === 0) return null;
  if (progress.done >= progress.total) return null;
  return (
    <div className="mt-2" role="status" aria-live="polite">
      <div className="flex items-center justify-between text-xs font-semibold text-ink-500">
        <span>
          Reading file {Math.min(progress.done + 1, progress.total)} of{" "}
          {progress.total}
          {progress.currentName ? ` — ${progress.currentName}` : ""}
        </span>
        <span>{progress.percent}%</span>
      </div>
      <div
        className="mt-1 h-2 overflow-hidden rounded-full bg-ink-100"
        role="progressbar"
        aria-valuenow={progress.percent}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label="Upload progress"
      >
        <div
          className="h-full rounded-full bg-brand-600 transition-all"
          style={{ width: `${progress.percent}%` }}
        />
      </div>
    </div>
  );
}
