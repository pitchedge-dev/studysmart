"use client";

import { useEffect, useRef, useState } from "react";
import { Lock, Maximize, ShieldAlert } from "lucide-react";
import {
  listActiveStudyModeSessions,
  logStudyModeEvent,
  type StudyModeSession,
} from "@/lib/schoolSupabase";
import {
  calculatorPermissionFor,
  isSessionActive,
  locksFromSettings,
  settingsWithDefaults,
  type StudyModeLocks,
} from "@/lib/studyMode";

/**
 * Activate Study Mode — student side (Batch 4, B6).
 *
 * While a teacher's session is active for the student's school this
 * shows the "Study Mode Active (Locked by Teacher)" badge, a tab-exit
 * warning banner, and a full-screen button. Tab exits, tab returns
 * and fullscreen exits are logged with timestamps for the teacher.
 *
 * HONEST SCOPING: this is browser-limited (Fullscreen API +
 * visibilitychange). The student can always close the tab or switch
 * apps — that is logged, not blocked. Full-screen can only start
 * from the student's own click; the page cannot force it.
 */

export type ActiveStudyMode = {
  session: StudyModeSession;
  locks: StudyModeLocks;
  calculatorPermission: "full" | "scientific" | "none";
};

export default function StudyModeStudent({
  schoolId,
  userId,
  studentName,
  onSessionChange,
}: {
  schoolId: string;
  userId: string;
  studentName: string;
  onSessionChange: (active: ActiveStudyMode | null) => void;
}) {
  const [session, setSession] = useState<StudyModeSession | null>(null);
  const [lastExitAt, setLastExitAt] = useState<string | null>(null);
  const [fullscreenOn, setFullscreenOn] = useState(false);
  const [fullscreenError, setFullscreenError] = useState<string | null>(null);
  const sessionRef = useRef<StudyModeSession | null>(null);
  const onSessionChangeRef = useRef(onSessionChange);
  onSessionChangeRef.current = onSessionChange;

  // Poll for an active session; report it to the parent so the page
  // can enforce the locks (calculator, hints, copy/paste…).
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const list = await listActiveStudyModeSessions(schoolId);
      if (cancelled) return;
      const found =
        list
          .map((s) => ({
            ...s,
            settings: s.settings ?? {},
          }))
          .find((s) =>
            isSessionActive({
              id: s.id,
              school_id: s.school_id,
              teacher_id: s.teacher_id,
              assignment_id: s.assignment_id,
              status: s.status,
              settings: s.settings,
              ends_at: s.ends_at,
            })
          ) ?? null;
      const prev = sessionRef.current;
      if (found?.id !== prev?.id) {
        sessionRef.current = found;
        setSession(found);
        if (found) {
          const settings = settingsWithDefaults(found.settings as never);
          onSessionChangeRef.current({
            session: found,
            locks: locksFromSettings(settings),
            calculatorPermission: calculatorPermissionFor(settings),
          });
        } else {
          onSessionChangeRef.current(null);
        }
      }
    };
    void load();
    const id = window.setInterval(load, 15000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [schoolId]);

  // Tab-exit / return + fullscreen-exit detection, only while a
  // session is active.
  useEffect(() => {
    if (!session) return;
    const onVisibility = () => {
      if (document.hidden) {
        setLastExitAt(new Date().toLocaleTimeString());
        void logStudyModeEvent({
          session_id: session.id,
          student_id: userId,
          student_name: studentName,
          kind: "tab-exit",
        });
      } else {
        void logStudyModeEvent({
          session_id: session.id,
          student_id: userId,
          student_name: studentName,
          kind: "tab-return",
        });
      }
    };
    const onFullscreen = () => {
      const on = document.fullscreenElement !== null;
      setFullscreenOn(on);
      if (!on) {
        void logStudyModeEvent({
          session_id: session.id,
          student_id: userId,
          student_name: studentName,
          kind: "fullscreen-exit",
        });
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    document.addEventListener("fullscreenchange", onFullscreen);
    setFullscreenOn(document.fullscreenElement !== null);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      document.removeEventListener("fullscreenchange", onFullscreen);
    };
  }, [session, userId, studentName]);

  if (!session) return null;

  async function enterFullscreen() {
    setFullscreenError(null);
    try {
      await document.documentElement.requestFullscreen();
    } catch {
      setFullscreenError("Full-screen was refused by the browser — the lock still applies without it; tab exits are still logged.");
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border-2 border-rose-300 bg-rose-50 p-4 dark:border-rose-800 dark:bg-rose-950/40">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-600 px-3 py-1.5 text-sm font-bold text-white">
          <Lock className="h-4 w-4" /> Study Mode Active (Locked by Teacher)
        </span>
        <span className="text-sm text-rose-900 dark:text-rose-100">
          {session.ends_at
            ? `Ends ${new Date(session.ends_at).toLocaleTimeString()} — you unlock instantly then, or when your teacher ends it.`
            : "Ends when your teacher ends it — you unlock instantly."}
        </span>
        {!fullscreenOn && (
          <button type="button" onClick={enterFullscreen} className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-bold text-white">
            <Maximize className="h-3.5 w-3.5" /> Enter full-screen
          </button>
        )}
      </div>
      {fullscreenError && <p className="text-sm font-medium text-amber-700">{fullscreenError}</p>}
      {lastExitAt && (
        <div className="flex items-start gap-2 rounded-2xl border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-700 dark:bg-amber-950/40">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
          <p>
            <strong>Tab-exit warning:</strong> you left this tab at {lastExitAt} — your teacher was notified with the timestamp. Stay on this tab until Study Mode ends.
          </p>
          <button type="button" onClick={() => setLastExitAt(null)} className="ml-auto shrink-0 rounded-lg border border-amber-300 px-2 py-1 text-xs font-bold">
            Dismiss
          </button>
        </div>
      )}
      <p className="text-xs text-ink-400">
        Browser-limited lock: full-screen and tab detection only — it cannot stop you closing the tab or switching apps, and it logs that instead of blocking it.
      </p>
    </div>
  );
}
