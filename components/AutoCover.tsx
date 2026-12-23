"use client";

import { useState } from "react";

/**
 * Small, subtle topic image for saved-item cards (guides, arena
 * games, history/binder rows). Deliberately short (h-24) so it
 * accents the card without dominating it. If the AI image fails
 * to load, swaps to the deterministic SVG cover — never broken.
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
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={failed ? fallbackSrc : src}
      alt={alt}
      loading="lazy"
      onError={() => setFailed(true)}
      className={`h-24 w-full origin-top scale-[1.12] object-cover opacity-90 ${className}`}
    />
  );
}
