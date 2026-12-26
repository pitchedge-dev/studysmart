"use client";

/**
 * Spotlight welcome tour (3 steps, once per account).
 * Wave 72: the tour is onboarding, not a popup — it is exempt
 * from the 5-minute signup grace, but it claims a coordinator
 * slot so nothing else auto-pops during or right after it, and
 * it waits (retrying) if another popup got there first. Never
 * on test surfaces.
 */
import { useEffect, useState } from "react";
import { TOUR_STEPS, tourKey, type TourRole } from "@/lib/og";
import { getSupabase, getMyProfile } from "@/lib/supabase";
import {
  claimAutoPopup,
  notePopupClosed,
  registerPopupIntent,
} from "@/lib/popupCoordinator";

export default function SpotlightTour() {
  const [role, setRole] = useState<TourRole | null>(null);
  const [step, setStep] = useState(0);
  const [uid, setUid] = useState("");

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    const attempt = async (triesLeft: number) => {
      if (cancelled) return;
      const sb = getSupabase();
      if (!sb) return;
      const { data } = await sb.auth.getSession();
      const u = data.session?.user;
      if (!u) return;
      if (localStorage.getItem(tourKey(u.id))) return;
      const path = window.location.pathname;
      if (path.includes("final-test")) return;
      registerPopupIntent("spotlight-tour");
      const claim = claimAutoPopup("spotlight-tour", {
        exemptFromSignupGrace: true,
        suppressed: document.querySelector('[role="dialog"]') !== null,
      });
      if (!claim.granted) {
        // Another popup is open or spacing has not elapsed:
        // queue behind it instead of stacking or vanishing.
        if (triesLeft > 0) {
          timer = window.setTimeout(
            () => void attempt(triesLeft - 1),
            Math.min(Math.max(claim.retryAfterMs, 5_000), 60_000),
          );
        }
        return;
      }
      const prof = (await getMyProfile(u.id)) as
        | { role?: string; account_type?: string }
        | null;
      if (cancelled) return;
      const r = String(
        prof?.role || prof?.account_type || u.user_metadata?.role || "student",
      ).toLowerCase();
      setUid(u.id);
      setRole(
        r.includes("teach") ? "teacher" : r.includes("parent") ? "parent" : "student",
      );
    };
    timer = window.setTimeout(() => void attempt(20), 3000);
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, []);

  if (!role) return null;
  const steps = TOUR_STEPS[role];
  const s = steps[step];
  const done = () => {
    localStorage.setItem(tourKey(uid), "1");
    setRole(null);
    notePopupClosed("spotlight-tour");
  };
  return (
    <div
      className="fixed inset-0 z-[90] flex items-end justify-center bg-slate-950/50 p-4 sm:items-center"
      role="dialog"
      aria-label="Welcome tour"
    >
      <div className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl dark:bg-slate-900">
        <p className="text-xs font-bold uppercase tracking-wider text-brand-600">
          Welcome • Step {step + 1} of 3
        </p>
        <h2 className="mt-2 text-2xl font-extrabold">{s.title}</h2>
        <p className="mt-2 text-sm text-ink-600">{s.body}</p>
        <div className="mt-3 flex gap-1">
          {steps.map((_, i) => (
            <span
              key={i}
              className={`h-1.5 flex-1 rounded-full ${i <= step ? "bg-brand-600" : "bg-ink-200"}`}
            />
          ))}
        </div>
        <div className="mt-5 flex justify-between gap-2">
          <button className="btn-secondary" onClick={done}>
            Got It
          </button>
          {step < 2 ? (
            <button className="btn-primary" onClick={() => setStep(step + 1)}>
              Next
            </button>
          ) : (
            <button className="btn-primary" onClick={done}>
              Got It — Start
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
