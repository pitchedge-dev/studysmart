"use client";

import { useEffect, useRef, useState } from "react";
import { isTypingTarget } from "@/lib/ux51";
import { Calculator as CalculatorIcon, X } from "lucide-react";
import Calculator from "./Calculator";

/**
 * Floating calculator pill (Batch 4, B7.2) — a labelled pill docked
 * bottom-right next to the AI Study Assistant button, opening a
 * draggable, resizable calculator overlay over any guide,
 * flashcards, or scratchpad. It never unmounts the page behind it,
 * so the student's scroll position is untouched; closing it just
 * hides the overlay.
 */
export default function FloatingCalculator({
  permission = "full",
  hidePill = false,
}: {
  /** Wave 89: the side dock owns the Calculator button now; the
   *  floating pill is hidden so buttons never overlap content. */
  hidePill?: boolean;
  /** Study Mode (Batch 4, B6) can block the calculator entirely
   *  ("none") or limit it to scientific-only. "none" hides the pill
   *  completely — there is nothing to open. */
  permission?: "full" | "scientific" | "none";
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ x: 8, y: 96 });
  // Wave 118: 560x560 filled the whole phone screen ("looks funny").
  const [size, setSize] = useState(() => typeof window === "undefined" ? { w: 400, h: 520 } : { w: Math.min(400, window.innerWidth - 16), h: Math.min(540, window.innerHeight - 120) });
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const resizeRef = useRef<{ startX: number; startY: number; origW: number; origH: number } | null>(null);

  useEffect(() => {
    if (permission === "none") return;
    const h = (e: KeyboardEvent) => { if (!isTypingTarget(e.target) && !e.metaKey && !e.ctrlKey && e.key.toLowerCase() === "c") setOpen((v) => !v); };
    const openIt = () => setOpen(true);
    window.addEventListener("keydown", h);
    window.addEventListener("calculator-open", openIt);
    return () => { window.removeEventListener("keydown", h); window.removeEventListener("calculator-open", openIt); };
  }, [permission]);
  if (permission === "none") return null;

  function onDragStart(e: React.PointerEvent) {
    dragRef.current = { startX: e.clientX, startY: e.clientY, origX: pos.x, origY: pos.y };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  }
  function onDragMove(e: React.PointerEvent) {
    if (!dragRef.current) return;
    const dx = dragRef.current.startX - e.clientX;
    const dy = dragRef.current.startY - e.clientY;
    setPos({
      x: Math.max(8, dragRef.current.origX + dx),
      y: Math.max(8, dragRef.current.origY + dy),
    });
  }
  function onResizeStart(e: React.PointerEvent) {
    resizeRef.current = { startX: e.clientX, startY: e.clientY, origW: size.w, origH: size.h };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    e.stopPropagation();
  }
  function onResizeMove(e: React.PointerEvent) {
    if (!resizeRef.current) return;
    setSize({
      w: Math.max(300, Math.min(window.innerWidth - 16, resizeRef.current.origW + (e.clientX - resizeRef.current.startX))),
      h: Math.max(300, Math.min(window.innerHeight - 16, resizeRef.current.origH + (e.clientY - resizeRef.current.startY))),
    });
  }

  return (
    <>
      {/* Dec 5 fix — this used to be a bare 48px circle at bottom-4
          right-4, the exact corner the AI Study Assistant button
          also occupies (bottom-5 right-5, rendered later, same
          z-index), so the calculator trigger sat hidden behind it.
          It is now a labelled pill docked bottom-right immediately
          left of the assistant button (right-92px clears the 56px
          assistant button + 16px gap), so it reads as a bottom-right
          pill next to the assistant, not a mid-edge circle. The
          draggable, resizable overlay behaviour is unchanged. */}
      {!hidePill && (
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={open ? "Close calculator" : "Open calculator"}
        aria-expanded={open}
        className="hidden items-center gap-2 rounded-full bg-ink-900 px-4 text-sm font-bold text-white shadow-lift transition hover:bg-ink-700"
        title="Calculator"
      >
        <CalculatorIcon className="h-5 w-5" />
        <span className="hidden md:inline">Calculator</span> <span className="keycap hidden md:inline">C</span>
      </button>
      )}
      {open && (
        <div
          className="spring-modal frosted fixed z-50 flex flex-col overflow-hidden rounded-2xl border border-ink-200 bg-white shadow-lift dark:border-ink-700 dark:bg-ink-800"
          style={{ right: pos.x, bottom: pos.y, width: size.w, maxWidth: "calc(100vw - 16px)", height: size.h, maxHeight: "calc(100dvh - 16px)" }}
          role="dialog"
          aria-label="Calculator"
        >
          <div
            className="flex cursor-grab items-center justify-between border-b border-ink-100 px-4 py-2.5 active:cursor-grabbing dark:border-ink-700"
            onPointerDown={onDragStart}
            onPointerMove={onDragMove}
            onPointerUp={() => { dragRef.current = null; }}
          >
            <span className="flex items-center gap-2 text-sm font-bold">
              <CalculatorIcon className="h-4 w-4 text-brand-600" /> Calculator
            </span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close calculator"
              className="rounded-full p-1 text-ink-400 hover:bg-ink-100 hover:text-ink-800"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            <Calculator permission={permission} />
          </div>
          <div
            className="absolute bottom-0 right-0 h-5 w-5 cursor-nwse-resize"
            onPointerDown={onResizeStart}
            onPointerMove={onResizeMove}
            onPointerUp={() => { resizeRef.current = null; }}
            aria-hidden="true"
            title="Drag to resize"
          >
            <span className="absolute bottom-1 right-1 block h-3 w-3 rounded-br-md border-b-2 border-r-2 border-ink-300" />
          </div>
        </div>
      )}
    </>
  );
}
