"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, Users } from "lucide-react";
import { getSupabase } from "@/lib/supabase";

/**
 * Group Study shared whiteboard & co-notes (Batch 3, item 22).
 *
 * 2–4 classmates, live cursors and shared strokes. Presence is
 * Supabase Realtime broadcast when the app is signed in and Supabase
 * is configured — the component says what is live and what is not:
 * when Realtime is unavailable it falls back to a LOCAL whiteboard
 * (your own strokes only, clearly labelled) instead of pretending
 * classmates can see it. Co-notes are a shared list in the same
 * channel; locally, they stay on this device.
 */
type Stroke = { points: Array<{ x: number; y: number }>; color: string };
type Cursor = { name: string; x: number; y: number; color: string };

const COLORS = ["#4f46e5", "#db2777", "#059669", "#d97706"];

export default function GroupWhiteboard({
  room,
  displayName,
}: {
  /** Room id — e.g. the class period + topic. */
  room: string;
  displayName: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [drawing, setDrawing] = useState(false);
  const [current, setCurrent] = useState<Array<{ x: number; y: number }>>([]);
  const [cursors, setCursors] = useState<Record<string, Cursor>>({});
  const [live, setLive] = useState(false);
  const [liveNote, setLiveNote] = useState("Connecting…");
  const [notes, setNotes] = useState<string[]>([]);
  const [noteInput, setNoteInput] = useState("");
  const colorRef = useRef(COLORS[Math.floor(Math.random() * COLORS.length)]);
  const strokesRef = useRef<Stroke[]>([]);
  strokesRef.current = strokes;

  // Redraw the canvas from strokes.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const s of strokes) {
      if (s.points.length < 2) continue;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = 3;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(s.points[0].x, s.points[0].y);
      for (const p of s.points.slice(1)) ctx.lineTo(p.x, p.y);
      ctx.stroke();
    }
    if (current.length >= 2) {
      ctx.strokeStyle = colorRef.current;
      ctx.lineWidth = 3;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(current[0].x, current[0].y);
      for (const p of current.slice(1)) ctx.lineTo(p.x, p.y);
      ctx.stroke();
    }
  }, [strokes, current]);

  // Supabase Realtime channel for strokes, cursors and notes.
  useEffect(() => {
    const sb = getSupabase();
    if (!sb) {
      setLive(false);
      setLiveNote("Local only — accounts aren't set up, so classmates on other devices can't see this board yet.");
      return;
    }
    const channel = sb.channel(`whiteboard:${room}`, { config: { broadcast: { self: false } } });
    channel
      .on("broadcast", { event: "stroke" }, (payload) => {
        const s = payload.payload as Stroke | undefined;
        if (s && Array.isArray(s.points)) setStrokes((prev) => [...prev, s]);
      })
      .on("broadcast", { event: "cursor" }, (payload) => {
        const c = payload.payload as (Cursor & { id: string }) | undefined;
        if (c && c.id) setCursors((prev) => ({ ...prev, [c.id]: c }));
      })
      .on("broadcast", { event: "note" }, (payload) => {
        const n = payload.payload as { text?: string } | undefined;
        if (n?.text) setNotes((prev) => [...prev, n.text as string]);
      })
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          setLive(true);
          setLiveNote("Live — classmates in this room see your strokes, cursor and notes.");
        } else {
          setLive(false);
          setLiveNote("Local only — the live channel didn't connect, so this board is yours alone right now.");
        }
      });
    return () => {
      void sb.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room]);

  function pointFromEvent(e: React.PointerEvent<HTMLCanvasElement>): { x: number; y: number } {
    const rect = e.currentTarget.getBoundingClientRect();
    const scaleX = e.currentTarget.width / rect.width;
    const scaleY = e.currentTarget.height / rect.height;
    return { x: (e.clientX - rect.left) * scaleX, y: (e.clientY - rect.top) * scaleY };
  }

  function broadcast(event: string, payload: unknown) {
    const sb = getSupabase();
    if (!sb || !live) return;
    void sb.channel(`whiteboard:${room}`).send({ type: "broadcast", event, payload });
  }

  function onPointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrawing(true);
    setCurrent([pointFromEvent(e)]);
  }

  function onPointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    const p = pointFromEvent(e);
    broadcast("cursor", { id: displayName, name: displayName, x: p.x, y: p.y, color: colorRef.current });
    if (!drawing) return;
    setCurrent((prev) => [...prev, p]);
  }

  function onPointerUp() {
    if (!drawing) return;
    setDrawing(false);
    if (current.length >= 2) {
      const stroke: Stroke = { points: current, color: colorRef.current };
      setStrokes((prev) => [...prev, stroke]);
      broadcast("stroke", stroke);
    }
    setCurrent([]);
  }

  function addNote() {
    const text = noteInput.trim();
    if (!text) return;
    setNotes((prev) => [...prev, `${displayName}: ${text}`]);
    broadcast("note", { text: `${displayName}: ${text}` });
    setNoteInput("");
  }

  function clearBoard() {
    setStrokes([]);
    setCurrent([]);
  }

  return (
    <div className="card p-4 sm:p-5">
      <p className="flex items-center gap-2 text-base font-extrabold tracking-tight text-ink-900">
        <Users className="h-5 w-5 text-brand-600" /> Group Study Whiteboard — {room}
      </p>
      <p className={`mt-1 flex items-center gap-2 text-xs font-bold ${live ? "text-emerald-600" : "text-amber-700"}`}>
        <span className={`h-2 w-2 rounded-full ${live ? "bg-emerald-500" : "bg-amber-500"}`} />
        {live ? "Live" : "Local only"} — {liveNote}
      </p>
      <div className="relative mt-3">
        <canvas
          ref={canvasRef}
          width={800}
          height={320}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerLeave={onPointerUp}
          className="w-full touch-none rounded-xl border border-ink-200 bg-white dark:border-ink-700"
          aria-label="Shared whiteboard — draw with mouse or touch"
        />
        {Object.values(cursors).map((c) => (
          <span
            key={c.name}
            className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full px-2 py-0.5 text-[10px] font-bold text-white"
            style={{ left: `${(c.x / 800) * 100}%`, top: `${(c.y / 320) * 100}%`, background: c.color }}
          >
            {c.name}
          </span>
        ))}
      </div>
      <div className="mt-2 flex gap-2">
        <button type="button" onClick={clearBoard} className="btn-secondary text-xs">
          Clear my view
        </button>
        <span className="self-center text-xs font-medium text-ink-400">
          Drawing as {displayName} · {strokes.length} strokes on the board
        </span>
      </div>
      <div className="mt-4">
        <p className="text-sm font-bold text-ink-900">Co-notes</p>
        <ul className="mt-2 space-y-1">
          {notes.length === 0 && <li className="text-sm font-medium italic text-ink-400">No shared notes yet.</li>}
          {notes.map((n, i) => (
            <li key={i} className="rounded-lg bg-ink-50 px-3 py-2 text-sm font-medium text-ink-700">
              {n}
            </li>
          ))}
        </ul>
        <div className="mt-2 flex gap-2">
          <input
            type="text"
            value={noteInput}
            onChange={(e) => setNoteInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") addNote();
            }}
            placeholder="Add a shared note for the group…"
            className="flex-1 rounded-xl border border-ink-200 px-3 py-2 text-sm font-medium"
          />
          <button type="button" onClick={addNote} className="btn-primary text-xs">
            Add note
          </button>
        </div>
      </div>
    </div>
  );
}
