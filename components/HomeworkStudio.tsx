"use client";

/**
 * Wave 56 — Homework Help shell.
 *
 * Aarav (Dec 25): the AI tutor looked cheap, didn't fit the screen,
 * and the names were confusing. Homework Help is now ONE screen
 * with a big toggle at the top:
 *
 *   [ AI Video ]  [ AI Text Assistance ]
 *
 * AI Video is the live video tutor (talk face-to-face, show your
 * page on camera). AI Text Assistance is the normal hint-first
 * Homework Help chat. The shell is exactly one screen tall — the
 * toggle and the composer are always visible, and only the
 * transcript scrolls inside it.
 */
import { useEffect, useState } from "react";
import { Clapperboard, MessageSquareText, Video } from "lucide-react";
import HomeworkHelp from "./HomeworkHelp";
import LiveTutor from "./LiveTutor";
import VideoStudio from "./VideoStudio";
import type { HomeworkToolId } from "./HomeworkSubTools";
import type { AgeTierId } from "@/lib/ageTier";

export type HomeworkMode = "video" | "text" | "generate";

const MODE_KEY = "studysmart-homework-mode";

const MODES: Array<{
  id: HomeworkMode;
  label: string;
  sub: string;
  icon: typeof Video;
}> = [
  { id: "video", label: "AI Video", sub: "Talk face-to-face", icon: Video },
  { id: "generate", label: "Video Studio", sub: "Generate an explainer video", icon: Clapperboard },
  {
    id: "text",
    label: "AI Text Assistance",
    sub: "Chat, hints & sketchpad",
    icon: MessageSquareText,
  },
];

export default function HomeworkStudio(props: {
  studyGuide?: string;
  importedFrom?: { title: string; url: string } | null;
  requestedTool?: HomeworkToolId | null;
  requestedToolNonce?: number;
  hintsBlocked?: boolean;
  strictHintOnly?: boolean;
  ageTier?: AgeTierId;
}) {
  const [mode, setMode] = useState<HomeworkMode>(props.requestedTool === "video-studio" ? "generate" : "text");

  // Remember the student's choice between visits.
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(MODE_KEY);
      if (saved === "video" || saved === "text" || saved === "generate") setMode(saved);
    } catch {
      // Storage unavailable — the default (text) stands.
    }
  }, []);

  // A nav request for a specific homework sub-tool lives in text
  // mode, so land there when one is requested.
  useEffect(() => {
    if (props.requestedToolNonce && props.requestedToolNonce > 0) {
      setMode(props.requestedTool === "video-studio" ? "generate" : "text");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.requestedToolNonce]);

  function choose(next: HomeworkMode) {
    setMode(next);
    try {
      window.localStorage.setItem(MODE_KEY, next);
    } catch {
      // Non-fatal.
    }
  }

  return (
    <div className="flex h-[calc(100dvh-10.5rem)] min-h-[520px] flex-col sm:h-[calc(100dvh-11rem)] lg:h-[calc(100dvh-11.5rem)]">
      {/* Header: title left, the big toggle centre-stage. */}
      <div className="flex shrink-0 flex-col items-stretch gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="hidden min-w-0 lg:block">
          <h2 className="text-2xl font-extrabold tracking-tight text-ink-900 dark:text-white">
            Homework Help
          </h2>
          <p className="mt-0.5 text-sm font-medium text-ink-500">
            Hints and explanations — never just the answer.
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Homework Help mode"
          className="relative mx-auto grid w-full max-w-2xl grid-cols-3 rounded-[1.4rem] border border-ink-200/80 bg-white/80 p-1.5 shadow-card backdrop-blur dark:border-ink-700 dark:bg-ink-800/80 lg:mx-0"
        >
          {/* Sliding indicator */}
          <span
            aria-hidden
            className="absolute inset-y-1.5 left-1.5 w-[calc(33.333%-0.25rem)] rounded-[1.05rem] bg-gradient-to-br from-brand-500 via-brand-600 to-accent-500 shadow-glow transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
            style={{
              transform: `translateX(${mode === "video" ? 0 : mode === "generate" ? 100 : 200}%)`,
            }}
          />
          {MODES.map((m) => {
            const Icon = m.icon;
            const active = mode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => choose(m.id)}
                className={`relative z-10 flex items-center justify-center gap-2 rounded-[1.05rem] px-2 py-3 text-left transition-colors duration-200 sm:gap-2.5 sm:px-5 ${
                  active
                    ? "text-white"
                    : "text-ink-600 hover:text-ink-900 dark:text-ink-300 dark:hover:text-white"
                }`}
              >
                <Icon className="h-5 w-5 shrink-0 sm:h-6 sm:w-6" strokeWidth={2.2} />
                <span className="min-w-0">
                  <span className="block text-[13px] font-extrabold leading-tight tracking-tight min-[420px]:text-[15px] sm:text-base">
                    {m.label}
                  </span>
                  <span
                    className={`mt-0.5 hidden truncate text-xs font-semibold leading-tight sm:block ${
                      active ? "text-white/85" : "text-ink-400"
                    }`}
                  >
                    {m.sub}
                  </span>
                </span>
              </button>
            );
          })}
        </div>

        <div className="hidden min-w-0 text-right lg:block">
          <p className="text-sm font-bold text-ink-800 dark:text-ink-100">
            {mode === "video" ? "AI Video" : mode === "generate" ? "Video Generation Studio" : "AI Text Assistance"}
          </p>
          <p className="mt-0.5 text-xs font-medium text-ink-400">
            {mode === "video"
              ? "Show your page, talk it through."
              : mode === "generate"
                ? "Turn a topic into a narrated explainer video."
                : "Type or attach a photo of the problem."}
          </p>
        </div>
      </div>

      {/* One screen: only the transcript inside scrolls. Switching
          modes unmounts the other side, so the camera and mic are
          always released when you leave AI Video. */}
      <div className="mt-4 min-h-0 flex-1">
        {mode === "video" ? (
          <LiveTutor />
        ) : mode === "generate" ? (
          <div className="h-full overflow-y-auto overscroll-contain pr-1">
            <VideoStudio ageTier={props.ageTier} />
          </div>
        ) : (
          <HomeworkHelp
            studyGuide={props.studyGuide}
            importedFrom={props.importedFrom}
            requestedTool={props.requestedTool === "video-studio" ? null : props.requestedTool}
            requestedToolNonce={props.requestedToolNonce}
            hintsBlocked={props.hintsBlocked}
            strictHintOnly={props.strictHintOnly}
            ageTier={props.ageTier}
          />
        )}
      </div>
    </div>
  );
}
