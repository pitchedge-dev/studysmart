"use client";

import type { ExtractionProgress } from "@/lib/extractImagesClient";
import { stagedImagesSummary } from "@/lib/imageBatch100";

/**
 * Wave 41 Job A — shared 100+ image status UI:
 *  - StagedImagesSummary: "104 photos ready (18.2 MB after
 *    compression) — they will be read in 13 groups of up to 8, and
 *    every photo will be used."
 *  - ExtractionProgressBar: chunk progress while photos are read
 *    ("Reading your photos — group 3 of 13"), mirroring
 *    UploadProgressBar's staging bar.
 */

export function StagedImagesSummary({
  images,
}: {
  images: readonly { dataUrl: string }[];
}) {
  const summary = stagedImagesSummary(images);
  if (!summary) return null;
  return (
    <p className="mt-2 text-xs font-medium text-ink-500" role="status">
      {summary}
    </p>
  );
}

export function ExtractionProgressBar({
  progress,
}: {
  progress: ExtractionProgress | null;
}) {
  if (!progress || progress.totalChunks === 0) return null;
  if (progress.doneChunks >= progress.totalChunks) return null;
  return (
    <div className="mt-2" role="status" aria-live="polite">
      <div className="flex items-center justify-between text-xs font-semibold text-ink-500">
        <span>
          Reading {progress.totalImages} page
          {progress.totalImages === 1 ? "" : "s"} in parallel…{" "}
          {progress.includedSoFar} of {progress.totalImages} read
          {progress.inFlight > 0
            ? ` (${progress.inFlight} group${progress.inFlight === 1 ? "" : "s"} at once)`
            : ""}
        </span>
        <span>{progress.percent}%</span>
      </div>
      <div
        className="mt-1 h-2 overflow-hidden rounded-full bg-ink-100"
        role="progressbar"
        aria-valuenow={progress.percent}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label="Photo reading progress"
      >
        <div
          className="h-full rounded-full bg-brand-600 transition-all"
          style={{ width: `${progress.percent}%` }}
        />
      </div>
    </div>
  );
}
