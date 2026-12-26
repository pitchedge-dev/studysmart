"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Copy, Download, Share2, X } from "lucide-react";
import {
  drawShareCard,
  normalizeShareCardData,
  shareCardFilename,
  shareCardText,
  type ShareCardData,
  type ShareCardFormat,
} from "@/lib/shareCard";

/**
 * Wave 63 (#4) — "Share my result" button + preview popup.
 *
 * The card image is drawn on this device from the real result.
 * Nothing leaves the device until the student taps Share,
 * Download, or Copy — and they always see the exact image first.
 * Formats: Square 1080×1080 (posts) and Story 1080×1920.
 */
export default function ShareResultCard({
  data,
  className = "btn-secondary",
  label = "Share my result",
}: {
  data: ShareCardData;
  className?: string;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [format, setFormat] = useState<ShareCardFormat>("square");
  const [note, setNote] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const clean = normalizeShareCardData(data);

  useEffect(() => {
    if (!open || !clean || !canvasRef.current) return;
    drawShareCard(canvasRef.current, clean, format);
  }, [open, format, clean]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  if (!clean) return null;

  function canvasBlob(): Promise<Blob | null> {
    return new Promise((resolve) => {
      canvasRef.current?.toBlob((b) => resolve(b), "image/png");
    });
  }

  async function share() {
    if (!clean) return;
    setNote(null);
    const blob = await canvasBlob();
    const file = blob
      ? new File([blob], shareCardFilename(clean, format), { type: "image/png" })
      : null;
    const nav = navigator as Navigator & {
      canShare?: (d: { files: File[] }) => boolean;
    };
    try {
      if (file && nav.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], text: shareCardText(clean) });
        setNote("Shared — nice one.");
        return;
      }
      if (typeof navigator.share === "function") {
        await navigator.share({ text: shareCardText(clean) });
        setNote("Shared — download the image too if you want the card itself.");
        return;
      }
      setNote("Sharing isn't available in this browser — download the image instead.");
    } catch {
      // User closed the share sheet, or it failed: say nothing
      // scary, the download/copy paths are right there.
    }
  }

  async function download() {
    if (!clean) return;
    const blob = await canvasBlob();
    if (!blob) {
      setNote("Couldn't make the image — try again.");
      return;
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = shareCardFilename(clean, format);
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    setNote("Saved to your downloads.");
  }

  async function copyText() {
    if (!clean) return;
    try {
      await navigator.clipboard.writeText(shareCardText(clean));
      setNote("Copied — paste it anywhere.");
    } catch {
      setNote("Copy didn't work in this browser.");
    }
  }

  return (
    <>
      <button type="button" data-share-btn className={className} onClick={() => { setNote(null); setOpen(true); }}>
        <Share2 className="h-4 w-4" /> {label}
      </button>

      {open && (
        <div
          className="fixed inset-0 z-[90] flex items-end justify-center bg-ink-950/60 p-3 sm:items-center"
          role="dialog"
          aria-modal="true"
          aria-label="Share your result"
          onClick={() => setOpen(false)}
        >
          <div
            className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-3xl bg-white p-5 shadow-2xl dark:bg-ink-900"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-extrabold tracking-tight text-ink-900 dark:text-white">
                  Share your result
                </h3>
                <p className="mt-0.5 text-sm text-ink-500">
                  This is exactly what people will see. Nothing is sent
                  until you tap a button below.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setOpen(false)}
                className="rounded-full p-2 text-ink-500 transition hover:bg-ink-100 dark:hover:bg-ink-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 flex justify-center">
              <canvas
                ref={canvasRef}
                className={`w-auto rounded-2xl shadow-lg ${format === "story" ? "max-h-[52dvh]" : "max-h-[46dvh]"}`}
                aria-label={`Result card preview: ${clean.headline} on ${clean.topic}`}
              />
            </div>

            <div className="mt-4 grid grid-cols-2 gap-2" role="group" aria-label="Card size">
              {(
                [
                  ["square", "Square post"],
                  ["story", "Story"],
                ] as [ShareCardFormat, string][]
              ).map(([f, labelText]) => (
                <button
                  key={f}
                  type="button"
                  aria-pressed={format === f}
                  onClick={() => setFormat(f)}
                  className={`rounded-xl border-2 px-3 py-2 text-sm font-extrabold transition ${
                    format === f
                      ? "border-brand-500 bg-brand-50 text-brand-700 dark:bg-brand-950"
                      : "border-ink-100 text-ink-600 hover:border-brand-300 dark:border-ink-700"
                  }`}
                >
                  {labelText}
                </button>
              ))}
            </div>

            <div className="mt-3 grid grid-cols-3 gap-2">
              <button type="button" className="btn-primary justify-center" onClick={() => void share()}>
                <Share2 className="h-4 w-4" /> Share
              </button>
              <button type="button" className="btn-secondary justify-center" onClick={() => void download()}>
                <Download className="h-4 w-4" /> Save
              </button>
              <button type="button" className="btn-secondary justify-center" onClick={() => void copyText()}>
                <Copy className="h-4 w-4" /> Copy text
              </button>
            </div>

            {note && (
              <p className="mt-3 flex items-center gap-1.5 text-sm font-semibold text-emerald-700 dark:text-emerald-400">
                <Check className="h-4 w-4" /> {note}
              </p>
            )}
          </div>
        </div>
      )}
    </>
  );
}
