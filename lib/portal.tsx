"use client";

import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * Portal — renders children into document.body instead of in place.
 *
 * Required for `position: fixed` dialogs: a `fixed` element is
 * positioned relative to its nearest ancestor with a non-`none`
 * transform / filter / perspective / backdrop-filter. This app's
 * sections use `animate-fade-up` (tailwind.config.js: `fade-up ...
 * both`, final keyframe `transform: translateY(0)`), and fill mode
 * `both` keeps that transform applied forever — so a `fixed inset-0`
 * dialog rendered inside such a section is positioned relative to
 * the section box, not the viewport: it renders below the fold at
 * scroll 0 and clips at other scroll positions. Portaling to
 * document.body escapes every such ancestor.
 *
 * SSR-safe: returns null until the client mount effect runs, so
 * `document` is never touched during prerendering.
 */
export function Portal({ children }: { children: ReactNode }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);
  if (!mounted || typeof document === "undefined") return null;
  return createPortal(children, document.body);
}
