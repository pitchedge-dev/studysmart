"use client";

import { useEffect, useState } from "react";

/**
 * Small topic thumbnail for saved-item rows (guides, arena games,
 * history/binder, Browse): 96x64 rounded, left of the text — never
 * a full-width banner.
 *
 * Wave 58 reset: src is now a /api/cover-image URL that redirects
 * to a real curated image (or 404s), or a user-chosen cover. The
 * designed SVG cover shows instantly and the real image swaps in
 * when it loads; on any error the SVG stays. No generation queue,
 * no 46s retries, no watermark-crop scaling (that cropped content
 * in v4) — pages never hang and never show a broken image.
 */

const loaded = new Set<string>();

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
  // Track WHICH src finished loading, never a bare boolean: if the
  // src prop changes (list reuse/filtering), the previous item's
  // image must not stay swapped in on the new item's card.
  const [readySrc, setReadySrc] = useState<string | null>(loaded.has(src) ? src : null);
  const ready = readySrc === src;

  useEffect(() => {
    if (loaded.has(src)) {
      setReadySrc(src);
      return;
    }
    let cancelled = false;
    const img = new window.Image();
    img.onload = () => {
      loaded.add(src);
      if (!cancelled) setReadySrc(src);
    };
    img.onerror = () => {
      // No relevant image (404) or network error: designed SVG stays.
      if (!cancelled) setReadySrc(null);
    };
    img.src = src;
    return () => {
      cancelled = true;
    };
  }, [src]);

  return (
    <div
      className={`relative block h-16 w-24 shrink-0 overflow-hidden rounded-xl ring-1 ring-black/10 ${className}`}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={ready ? src : fallbackSrc}
        alt={alt}
        loading="lazy"
        onError={() => setReadySrc(null)}
        className="absolute inset-0 h-full w-full object-cover"
      />
    </div>
  );
}
