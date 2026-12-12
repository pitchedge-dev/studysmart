"use client";

import { useEffect, useRef, useState } from "react";
import { Lock, Maximize, ShieldAlert } from "lucide-react";
import {
  listActiveStudyModeSessions,
  logStudyModeEvent,
  type StudyModeSession,
} from "@/lib/schoolSupabase";
import {
  INITIAL_STUDY_MODE_PRESENCE,
  calculatorPermissionFor,
  escGraceSecondsLeft,
  isSessionActive,
  locksFromSettings,
  settingsWithDefaults,
  transitionStudyModePresence,
  type StudyModeLocks,
  type StudyModePresenceEvent,
  type StudyModePresenceState,
} from "@/lib/studyMode";
import {
  classifyStudyModeExit,
  createConnectivityGrace,
} from "@/lib/studyModeAutosave";

/**
 * Activate Study Mode — student side (Batch 4, B6).
 *
 * While a teacher's session is active for the student's school this
 * shows the "Study Mode Active (Locked by Teacher)" badge, a tab-exit
 * warning banner, and a full-screen button. Tab exits, tab returns
 * and fullscreen exits are logged with timestamps for the teacher.
 *
 * Wave 43 Job H — Esc is not a tab switch: pressing Esc drops
 * fullscreen while the tab stays visible, so it gets a 3-second
 * grace warning with a Re-Enter Full Screen button; re-entering in
 * time logs nothing. A true tab switch (visibility hidden, or
 * window blur to another app) flags the teacher immediately. The
 * decision logic is the pure machine in lib/studyMode.ts
 * (transitionStudyModePresence); this component only feeds it DOM
 * events and performs its effects.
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
  const [presence, setPresence] = useState<StudyModePresenceState>(
    INITIAL_STUDY_MODE_PRESENCE,
  );
  const [graceSeconds, setGraceSeconds] = useState<number | null>(null);
  // Wi-Fi grace (Wave 43 Job T): offline is connectivity, never a
  // tab-exit — 5s grace, then a plain still-offline note. Nothing
  // is logged to the teacher for a connection drop.
  const [connectivity, setConnectivity] = useState<
    "online" | "grace" | "disconnected"
  >("online");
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

  // Presence detection, only while a session is active. Every DOM
  // signal goes through the pure machine (lib/studyMode.ts): Esc
  // (fullscreen exit while visible + focused) starts the 3s grace
  // and logs nothing unless it expires; visibility-hidden and
  // window blur flag the teacher immediately.
  useEffect(() => {
    if (!session) return;
    let state: StudyModePresenceState = {
      ...INITIAL_STUDY_MODE_PRESENCE,
      fullscreen: document.fullscreenElement !== null,
    };
    setPresence(state);
    setFullscreenOn(state.fullscreen);
    let graceTimer: number | null = null;
    let graceTicker: number | null = null;
    // Blur churn around a fullscreen transition (some browsers
    // blur/focus while entering) is not an exit; a real app switch
    // in that beat still fires visibilitychange.
    let lastFullscreenChangeAt = 0;

    const stopGraceTimers = () => {
      if (graceTimer !== null) window.clearTimeout(graceTimer);
      if (graceTicker !== null) window.clearInterval(graceTicker);
      graceTimer = null;
      graceTicker = null;
      setGraceSeconds(null);
    };

    const dispatch = (event: StudyModePresenceEvent) => {
      const transition = transitionStudyModePresence(state, event);
      state = transition.state;
      setPresence(state);
      setFullscreenOn(state.fullscreen);
      for (const effect of transition.effects) {
        if (effect.type === "start-grace") {
          stopGraceTimers();
          setGraceSeconds(escGraceSecondsLeft(state, Date.now()));
          graceTicker = window.setInterval(() => {
            setGraceSeconds(escGraceSecondsLeft(state, Date.now()));
          }, 100);
          graceTimer = window.setTimeout(() => {
            dispatch({ type: "grace-tick", at: Date.now() });
          }, Math.max(0, effect.deadline - Date.now()));
        } else if (effect.type === "cancel-grace") {
          stopGraceTimers();
        } else if (effect.type === "log") {
          if (effect.kind !== "tab-return") {
            stopGraceTimers();
            setLastExitAt(new Date(effect.at).toLocaleTimeString());
          }
          void logStudyModeEvent({
            session_id: session.id,
            student_id: userId,
            student_name: studentName,
            kind: effect.kind,
          });
        }
      }
    };

    const onVisibility = () => {
      dispatch({
        type: document.hidden ? "visibility-hidden" : "visibility-visible",
        at: Date.now(),
      });
    };
    const onFullscreen = () => {
      lastFullscreenChangeAt = Date.now();
      if (document.fullscreenElement !== null) {
        dispatch({ type: "fullscreen-enter", at: Date.now() });
      } else {
        dispatch({
          type: "fullscreen-exit",
          at: Date.now(),
          visible: !document.hidden,
          focused: document.hasFocus(),
        });
      }
    };
    const onBlur = () => {
      // Focus moving into an embedded iframe blurs the window but
      // the student never left the tab.
      const active = document.activeElement;
      const intoIframe = active instanceof HTMLIFrameElement;
      dispatch({
        type: "window-blur",
        at: Date.now(),
        duringFullscreenTransition:
          intoIframe || Date.now() - lastFullscreenChangeAt < 600,
      });
    };
    const onFocus = () => dispatch({ type: "window-focus", at: Date.now() });

    document.addEventListener("visibilitychange", onVisibility);
    document.addEventListener("fullscreenchange", onFullscreen);
    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      document.removeEventListener("fullscreenchange", onFullscreen);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
      stopGraceTimers();
    };
  }, [session, userId, studentName]);

  // Connectivity listener, only while a session is active. The
  // classification is explicit: offline/online classify as
  // "connectivity" (grace), visibility-hidden as tab-exit (handled
  // by the presence machine above, unchanged).
  useEffect(() => {
    if (!session) return;
    const grace = createConnectivityGrace();
    let ticker: number | null = null;
    const stopTicker = () => {
      if (ticker !== null) window.clearInterval(ticker);
      ticker = null;
    };
    const onOffline = () => {
      if (classifyStudyModeExit("offline").kind !== "connectivity") return;
      grace.onOffline(Date.now());
      setConnectivity("grace");
      stopTicker();
      ticker = window.setInterval(() => {
        if (grace.tick(Date.now()) === "disconnect-confirmed") {
          setConnectivity("disconnected");
          stopTicker();
        }
      }, 500);
    };
    const onOnline = () => {
      if (classifyStudyModeExit("online").kind !== "connectivity") return;
      grace.onOnline(Date.now());
      stopTicker();
      setConnectivity("online");
    };
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    if (!navigator.onLine) onOffline();
    return () => {
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
      stopTicker();
      setConnectivity("online");
    };
  }, [session]);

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
      {presence.phase === "esc-grace" && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 rounded-2xl border-2 border-amber-400 bg-amber-50 p-4 dark:border-amber-600 dark:bg-amber-950/40"
        >
          <ShieldAlert className="h-5 w-5 shrink-0 text-amber-700" />
          <p className="text-sm font-semibold text-amber-900 dark:text-amber-100">
            You pressed Esc and left full-screen. Re-enter within{" "}
            {graceSeconds ?? 3} second{graceSeconds === 1 ? "" : "s"} and
            nothing is reported — after that your teacher is alerted.
          </p>
          <button
            type="button"
            onClick={enterFullscreen}
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-4 py-2 text-sm font-extrabold text-white"
          >
            <Maximize className="h-4 w-4" /> Re-Enter Full Screen
          </button>
        </div>
      )}
      {connectivity !== "online" && (
        <div
          role="status"
          className="rounded-2xl border border-sky-300 bg-sky-50 p-3 text-sm dark:border-sky-700 dark:bg-sky-950/40"
        >
          {connectivity === "grace"
            ? "Connection lost — you have a 5-second grace window. This is not counted as leaving the tab, and your answers are saved on this device."
            : "Still offline — this is not counted as leaving the tab. Your answers keep saving on this device and Study Mode continues when you reconnect."}
        </div>
      )}
      {lastExitAt && presence.phase !== "esc-grace" && (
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
