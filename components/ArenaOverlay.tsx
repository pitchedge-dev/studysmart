"use client";

/**
 * Wave 43.2 — true full-viewport overlay for realm games.
 *
 * Why a portal: the Arena section on the home page is wrapped in
 * `animate-fade-up`, whose fill-mode "both" RETAINS
 * `transform: translateY(0)` on the section forever. A transformed
 * ancestor becomes the containing block for `fixed` descendants
 * AND creates a stacking context, so an in-tree
 * `fixed inset-0 z-[70]` game stage was pinned to the section's
 * box (not the viewport), painted under the sticky site header,
 * and clipped/overlapped by the Praise footer that follows the
 * section in flow. No z-index inside that subtree can escape it.
 *
 * Rendering through a portal to document.body puts the stage
 * outside every transformed/filtered ancestor: fixed positioning
 * is viewport-relative again and z-[90] sits above all page
 * chrome (header z-50, toasts z-[75], command palette z-[80]).
 * Body scroll is locked while mounted and restored on unmount;
 * the overlay itself scrolls internally when the game content is
 * taller than the viewport (1366x768 Chromebooks, phones).
 */
import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";

export const ARENA_OVERLAY_CLASS =
  "fixed inset-0 z-[90] overflow-y-auto overscroll-contain bg-gradient-to-b from-brand-50 to-white p-3 sm:p-5";

export default function ArenaOverlay({
  children,
  label,
  className,
}: {
  children: ReactNode;
  /** Accessible name for the dialog, e.g. "Crystal Vault Heist game". */
  label: string;
  /** Extra classes appended to the overlay shell (spacing etc.). */
  className?: string;
}) {
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    const prevPaddingRight = document.body.style.paddingRight;
    // Compensate for the disappearing scrollbar so page chrome
    // behind the overlay doesn't shift sideways.
    const scrollbarWidth =
      window.innerWidth - document.documentElement.clientWidth;
    document.body.style.overflow = "hidden";
    if (scrollbarWidth > 0) {
      document.body.style.paddingRight = `${scrollbarWidth}px`;
    }
    return () => {
      document.body.style.overflow = prevOverflow;
      document.body.style.paddingRight = prevPaddingRight;
    };
  }, []);

  if (typeof document === "undefined") return null;
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={label}
      data-arena-overlay="true"
      className={`${ARENA_OVERLAY_CLASS}${className ? ` ${className}` : ""}`}
      style={{ width: "100vw", height: "100dvh" }}
    >
      {children}
    </div>,
    document.body
  );
}
