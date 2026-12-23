"use client";

import { useEffect, useState } from "react";

/**
 * Small, subtle topic thumbnail for saved-item rows (guides, arena
 * games, history/binder, Browse): 96x64 rounded, left of the text —
 * never a full-width banner. The wrapper clips everything so the
 * watermark-crop scale on the <img> can never spill outside.
 *
 * Pollinations free tier rate-limits anonymous bursts (HTTP 402 JSON,
 * ~1 concurrent request). A page of cards firing at once mostly got
 * 402s, so loads are serialized through one module-level queue and
 * retried with backoff; the deterministic SVG cover shows meanwhile
 * and the AI image swaps in when it actually loads. Never broken,
 * never a placeholder.
 */

let queue: Promise<void> = Promise.resolve();
const loaded = new Set<string>();

function enqueueLoad(src: string): Promise<boolean> {
  if (loaded.has(src)) return Promise.resolve(true);
  const attempt = () =>
    new Promise<boolean>((resolve) => {
      const img = new window.Image();
      img.onload = () => {
        loaded.add(src);
        resolve(true);
      };
      img.onerror = () => resolve(false);
      img.src = src;
    });
  const run = queue.then(async () => {
    const ok = await attempt();
    // Space request starts out: anonymous free tier allows roughly
    // one generation every few seconds.
    await new Promise((r) => setTimeout(r, ok ? 1000 : 3000));
    return ok;
  });
  queue = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

export default function AutoCover({
  src,
  fallbackSrc,
  alt = "",
  className = "",
}: {
  src: string;
  fallbackSrc: string;
  alt?: string;
  className?: string;
}) {
  const isAi = src.startsWith("https://image.pollinations.ai/");
  // Track WHICH src finished loading, never a bare boolean: if the
  // src prop changes (list reuse/filtering), the previous item's
  // image must not stay swapped in on the new item's card.
  const [readySrc, setReadySrc] = useState<string | null>(
    !isAi || loaded.has(src) ? src : null
  );
  const ready = readySrc === src;

  useEffect(() => {
    if (!isAi || loaded.has(src)) {
      setReadySrc(src);
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tryLoad = (attemptNo: number) => {
      void enqueueLoad(src).then((ok) => {
        if (cancelled) return;
        if (ok) setReadySrc(src);
        else if (attemptNo < 5) {
          // 402: free tier is 1 generation / 45s per network. Back
          // off past that window and rejoin the back of the queue;
          // the relevant SVG scene shows meanwhile.
          timer = setTimeout(() => tryLoad(attemptNo + 1), 46000 + attemptNo * 15000);
        }
      });
    };
    tryLoad(0);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [src, isAi]);

  return (
    <div
      className={`relative block h-16 w-24 shrink-0 overflow-hidden rounded-xl ${className}`}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={ready ? src : fallbackSrc}
        alt={alt}
        loading="lazy"
        onError={() => setReadySrc(null)}
        className="absolute inset-0 h-full w-full origin-top scale-[1.12] object-cover opacity-90"
      />
    </div>
  );
}
