"use client";
import { useEffect } from "react";
import { localDayIso, viewDedupeKey } from "@/lib/browseFeed";
import { getSupabase } from "@/lib/supabase";

/**
 * Wave 78 — counts one view per viewer per day when a public
 * guide/game page opens. Signed-in: viewerKey = account id.
 * Signed-out: random on-device id. DB unique constraint dedupes
 * server-side too. Silent on failure — never blocks reading.
 */
export default function BrowseViewTracker({ guideId }: { guideId: string }) {
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const day = localDayIso(new Date());
      const key = viewDedupeKey(guideId, day);
      try {
        if (localStorage.getItem(key)) return;
      } catch { /* private mode: server dedupe still applies */ }
      let viewerKey: string | null = null;
      const sb = getSupabase();
      if (sb) {
        const { data } = await sb.auth.getSession().catch(() => ({ data: null }));
        viewerKey = data?.session?.user?.id ?? null;
      }
      if (!viewerKey) {
        try {
          viewerKey = localStorage.getItem("studysmart-anon-viewer");
          if (!viewerKey) {
            viewerKey = `anon-${Math.random().toString(36).slice(2, 12)}${Date.now().toString(36)}`;
            localStorage.setItem("studysmart-anon-viewer", viewerKey);
          }
        } catch {
          viewerKey = `anon-${Math.random().toString(36).slice(2, 14)}`;
        }
      }
      if (cancelled) return;
      const res = await fetch("/api/browse/view", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ guideId, viewerKey }),
      }).catch(() => null);
      if (res?.ok) {
        try { localStorage.setItem(key, "1"); } catch { /* ignore */ }
      }
    })().catch(() => {});
    return () => { cancelled = true; };
  }, [guideId]);
  return null;
}
