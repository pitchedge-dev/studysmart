"use client";

import { useState } from "react";

/**
 * Small, subtle topic image for saved-item cards (guides, arena
 * games, history/binder rows). The wrapper clips everything:
 * fixed short height (h-24), max card width, overflow-hidden —
 * the watermark-crop scale on the <img> can never spill outside
 * the card. If the AI image fails, swaps to the SVG cover.
 */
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
  const [failed, setFailed] = useState(false);
  return (
    <div className={`relative block h-24 w-full max-w-full overflow-hidden ${className}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={failed ? fallbackSrc : src}
        alt={alt}
        loading="lazy"
        onError={() => setFailed(true)}
        className="absolute inset-0 h-full w-full origin-top scale-[1.12] object-cover opacity-90"
      />
    </div>
  );
}
