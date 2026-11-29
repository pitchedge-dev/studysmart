"use client";

import { useEffect, useRef, useState } from "react";
import { ReactSketchCanvas, ReactSketchCanvasRef } from "react-sketch-canvas";
import { Eraser, Pen, Trash2, Undo2 } from "lucide-react";
import {
  clearSketch,
  loadSketch,
  saveSketch,
  shouldPersistSketch,
} from "@/lib/homeworkTutor";

const COLORS = ["#1e293b", "#dc2626", "#2563eb", "#16a34a", "#d97706"];

/** Pen sizes, in stroke width. */
const STROKE_WIDTHS = [
  { label: "Thin", width: 2 },
  { label: "Medium", width: 4 },
  { label: "Thick", width: 8 },
];

/**
 * Online sketchpad — pen (colours + sizes), eraser, undo, clear.
 * Works with mouse, stylus and touch (the canvas has `touch-none`
 * so a finger draws instead of scrolling the page).
 *
 * When `storageKey` is given, the drawing is saved to localStorage
 * on every stroke and restored when the sketchpad opens again — the
 * student's working survives leaving and coming back. Without it
 * (the guide Workspace) nothing is persisted. `resetKey` remounts
 * the canvas blank, e.g. for a new homework problem.
 */
export default function Sketchpad({
  storageKey,
  resetKey,
}: {
  storageKey?: string;
  resetKey?: number;
}) {
  const canvasRef = useRef<ReactSketchCanvasRef>(null);
  const [color, setColor] = useState(COLORS[0]);
  const [strokeWidth, setStrokeWidth] = useState(STROKE_WIDTHS[1].width);
  const [eraseMode, setEraseMode] = useState(false);
  const saveTimerRef = useRef<number | null>(null);
  /** Latest paths seen, so a fast reload can flush the pending save. */
  const latestPathsRef = useRef<unknown>(null);
  /** True once a non-empty drawing has been seen (a real stroke, or a
   *  restore). The canvas fires onChange with its initial empty paths
   *  on mount — saving that [] would wipe a stored sketch. */
  const seenContentRef = useRef(false);
  /** True once the mount-time restore has run. A ref, not state: the
   *  old code kept this in state and deferred the restore 50ms in a
   *  timeout, then marked itself restored in the same effect — the
   *  state change re-ran the effect, its cleanup cleared the timeout,
   *  and loadPaths never fired, so the saved sketch was never
   *  restored. */
  const restoreDoneRef = useRef(false);

  // Restore a saved drawing once, when the sketchpad opens. The
  // canvas ref is ready by effect time (its imperative handle is set
  // in the layout phase), so loadPaths runs synchronously — no
  // timeout, no cleanup that can cancel it.
  useEffect(() => {
    if (!storageKey || restoreDoneRef.current) return;
    restoreDoneRef.current = true;
    const saved = loadSketch(window.localStorage, storageKey);
    if (saved.length > 0) {
      seenContentRef.current = true;
      canvasRef.current?.loadPaths(saved);
    }
  }, [storageKey]);

  // react-sketch-canvas exposes erasing ONLY through the ref method
  // eraseMode(erase) — there is no eraseMode prop. The old code only
  // toggled the button state, so the Eraser button highlighted while
  // the canvas kept drawing dark strokes. Sync the canvas whenever
  // the mode changes or the canvas remounts (resetKey).
  useEffect(() => {
    canvasRef.current?.eraseMode(eraseMode);
  }, [eraseMode, resetKey]);

  // A new problem (or any resetKey bump) clears the canvas and its
  // saved drawing. The key also remounts the canvas blank.
  useEffect(() => {
    if (resetKey === undefined || resetKey === 0) return;
    canvasRef.current?.clearCanvas();
    if (storageKey) clearSketch(window.localStorage, storageKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey]);

  // Write the drawing to storage, unless it is the mount-time empty
  // paths list arriving before any content was seen — saving that []
  // would wipe a stored sketch (see shouldPersistSketch).
  function persistPaths(paths: unknown) {
    if (!storageKey) return;
    if (!shouldPersistSketch(paths, seenContentRef.current)) return;
    saveSketch(window.localStorage, storageKey, paths);
  }

  // Save the drawing a beat after each stroke (debounced, so a
  // fast scribble does not hammer localStorage on every point).
  function handleChange(paths: unknown) {
    if (!storageKey) return;
    latestPathsRef.current = paths;
    if (Array.isArray(paths) && paths.length > 0) {
      seenContentRef.current = true;
    }
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      persistPaths(paths);
    }, 400);
  }

  // Flush a pending debounced save when the student leaves or
  // reloads — otherwise a stroke drawn <400ms before leaving never
  // reaches storage, and the "saved in this browser" claim is false.
  useEffect(() => {
    if (!storageKey) return;
    function flush() {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
        persistPaths(latestPathsRef.current);
      }
    }
    window.addEventListener("pagehide", flush);
    window.addEventListener("beforeunload", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("beforeunload", flush);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);

  function handleClear() {
    canvasRef.current?.clearCanvas();
    if (storageKey) clearSketch(window.localStorage, storageKey);
  }

  return (
    <div className="card overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 border-b border-ink-100 bg-ink-50/50 px-3 py-2.5">
        <span className="mr-1 text-sm font-extrabold tracking-tight text-ink-900">Workspace</span>
        <button
          type="button"
          onClick={() => setEraseMode(false)}
          className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium ${
            !eraseMode
              ? "bg-gradient-to-b from-brand-500 to-brand-600 text-white shadow-sm"
              : "bg-ink-100 text-ink-700 hover:bg-ink-200"
          }`}
        >
          <Pen className="h-3.5 w-3.5" /> Pen
        </button>
        <button
          type="button"
          onClick={() => setEraseMode(true)}
          className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium ${
            eraseMode
              ? "bg-gradient-to-b from-brand-500 to-brand-600 text-white shadow-sm"
              : "bg-ink-100 text-ink-700 hover:bg-ink-200"
          }`}
        >
          <Eraser className="h-3.5 w-3.5" /> Eraser
        </button>
        <div className="flex items-center gap-1.5 ml-1">
          {COLORS.map((c) => (
            <button
              key={c}
              type="button"
              aria-label={`Pen color ${c}`}
              onClick={() => {
                setColor(c);
                setEraseMode(false);
              }}
              className={`h-6 w-6 rounded-full border-2 ${
                color === c && !eraseMode
                  ? "border-ink-900"
                  : "border-transparent"
              }`}
              style={{ backgroundColor: c }}
            />
          ))}
        </div>
        <div
          className="flex items-center gap-1 rounded-md bg-ink-100 p-0.5"
          role="group"
          aria-label="Pen size"
        >
          {STROKE_WIDTHS.map((s) => (
            <button
              key={s.label}
              type="button"
              aria-label={`Pen size ${s.label}`}
              aria-pressed={strokeWidth === s.width && !eraseMode}
              onClick={() => {
                setStrokeWidth(s.width);
                setEraseMode(false);
              }}
              className={`rounded px-2 py-1 text-xs font-medium ${
                strokeWidth === s.width && !eraseMode
                  ? "bg-white text-ink-900 shadow-sm"
                  : "text-ink-600 hover:text-ink-900"
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            onClick={() => canvasRef.current?.undo()}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold bg-ink-100 text-ink-700 transition hover:bg-ink-200"
          >
            <Undo2 className="h-3.5 w-3.5" /> Undo
          </button>
          <button
            type="button"
            onClick={handleClear}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold bg-rose-50 text-rose-600 transition hover:bg-rose-100"
          >
            <Trash2 className="h-3.5 w-3.5" /> Clear
          </button>
        </div>
      </div>
      <ReactSketchCanvas
        key={resetKey ?? 0}
        ref={canvasRef}
        strokeWidth={strokeWidth}
        strokeColor={color}
        eraserWidth={24}
        canvasColor="#ffffff"
        style={{ width: "100%", height: 420 }}
        className="touch-none"
        onChange={handleChange}
      />
      <p className="border-t border-ink-100 bg-ink-50/50 px-3 py-2.5 text-xs font-medium text-ink-400">
        Sketch, annotate, and take handwritten notes — works with mouse, stylus,
        and touchscreens.
      </p>
    </div>
  );
}
