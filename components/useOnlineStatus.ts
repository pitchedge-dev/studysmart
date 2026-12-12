"use client";

/**
 * Online/offline hook (Wave 43 Job T).
 *
 * One shared source of truth for connectivity UI (offline banner, paused
 * sync, Study Mode Wi-Fi grace in lib/studyModeAutosave.ts) instead of
 * every section wiring its own listeners. Starts optimistic (`true`) so
 * SSR/first paint never flashes an offline warning, then syncs to
 * `navigator.onLine` on mount and follows online/offline events.
 *
 * Honest limit: `navigator.onLine` means "has a network interface", not
 * "the server is reachable" — pair it with real request failures before
 * claiming work is saved or lost.
 */

import { useEffect, useState } from "react";

export function useOnlineStatus(): boolean {
  const [online, setOnline] = useState(true);

  useEffect(() => {
    const sync = () => setOnline(navigator.onLine);
    sync();
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, []);

  return online;
}
