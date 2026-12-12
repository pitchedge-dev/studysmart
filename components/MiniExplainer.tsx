"use client";

import { useEffect, useState } from "react";
import { Loader2, Swords, X } from "lucide-react";
import ExplainerPlayer from "@/components/ExplainerPlayer";
import {
  capMiniVideoScenes,
  totalVideoSeconds,
  type ExplainerScene,
} from "@/lib/videoExplainer";

/**
 * In-guide popup mini-video (Batch 3, item 10): a 20–45s explainer
 * for one module, in a modal that PRESERVES scroll position — the
 * guide underneath never scrolls away, and closing returns the
 * student to exactly where they were. Triggered by the
 * "Watch 30-Second Explainer" pill, or by the inline
 * "Still confused?" offer after two misses on a concept (the
 * parent decides when to open it — this component only renders
 * the popup). It never opens on its own: Wave 23 Job D removed
 * the automatic open on the 2nd miss, because the full-screen
 * modal fired mid-practice and again on every guide reload,
 * once covering the Check button.
 *
 * LENGTH: the fetched script is capped to 20–45s here (see
 * capMiniVideoScenes) — a "quick" script can come back longer,
 * and the cap drops whole scenes (recap first, then teach+practice
 * pairs) until it fits, keeping the hook → teach → closing shape
 * whenever it can (Wave 41 style, shared with Video Studio via
 * ExplainerPlayer). The heading shows the real length, never
 * "30 seconds" when the video is shorter or longer than that.
 */
export default function MiniExplainer({
  open,
  onClose,
  topic,
  notes,
  educationLevel,
  onLaunchArena,
}: {
  open: boolean;
  onClose: () => void;
  topic: string;
  notes: string;
  educationLevel?: string;
  onLaunchArena?: (topic: string, content: string) => void;
}) {
  const [scenes, setScenes] = useState<ExplainerScene[] | null>(null);
  const [title, setTitle] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [watched, setWatched] = useState(false);

  // Preserve scroll position: lock body scroll while open, restore on close.
  useEffect(() => {
    if (!open) return;
    const y = window.scrollY;
    document.body.style.position = "fixed";
    document.body.style.top = `-${y}px`;
    document.body.style.width = "100%";
    return () => {
      document.body.style.position = "";
      document.body.style.top = "";
      document.body.style.width = "";
      window.scrollTo(0, y);
    };
  }, [open ]);

  useEffect(() => {
    if (!open) return;
    setScenes(null);
    setTitle("");
    setError(null);
    setWatched(false);
    setLoading(true);
    fetch("/api/video-explainer", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ topic, notes, educationLevel, style: "quick" }),
    })
      .then(async (res) => {
        const data = (await res.json()) as { title?: string; scenes?: ExplainerScene[]; error?: string };
        if (!res.ok) throw new Error(data.error ?? "Couldn't make the mini-video.");
        setTitle(data.title ?? topic);
        // Enforce the 20–45s mini-video length: drop whole trailing
        // scenes until the video fits (a "quick" script can come
        // back up to 72s). Nothing is invented to pad a short
        // video — the real length is shown under the heading.
        setScenes(capMiniVideoScenes(data.scenes ?? []).scenes);
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Couldn't make the mini-video."))
      .finally(() => setLoading(false));
  }, [open, topic, notes, educationLevel]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-label="Mini explainer video">
      <div className="w-full max-w-2xl rounded-2xl bg-white p-4 shadow-xl dark:bg-ink-800 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-base font-extrabold tracking-tight text-ink-900">Watch Mini Explainer</p>
            <p className="text-xs font-medium text-ink-400">
              {topic}
              {scenes ? ` · about ${Math.round(totalVideoSeconds(scenes))}s` : ""}
            </p>
          </div>
          <button type="button" onClick={onClose} className="rounded-full p-2 text-ink-500 hover:bg-ink-100" aria-label="Close explainer">
            <X className="h-5 w-5" />
          </button>
        </div>
        {loading && (
          <p className="flex items-center gap-2 py-10 text-sm font-medium text-ink-500">
            <Loader2 className="h-4 w-4 animate-spin" /> Making your mini explainer…
          </p>
        )}
        {error && <p className="py-6 text-sm font-medium text-red-600">{error}</p>}
        {scenes && (
          <>
            <div className="mt-3">
              <ExplainerPlayer title={title} scenes={scenes} onWatchComplete={() => setWatched(true)} />
            </div>
            {watched && <p className="mt-2 text-xs font-bold text-emerald-600">Watched to the end — nice work!</p>}
            {onLaunchArena && (
              <button
                type="button"
                onClick={() => onLaunchArena(topic, notes)}
                className="btn-secondary mt-3 text-xs"
              >
                <Swords className="h-4 w-4" /> Launch Battle Arena from this video
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
