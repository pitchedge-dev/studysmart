"use client";
/**
 * Wave 62 — referral landing + reward completion.
 * ?ref=REF-XXXXXX is captured to localStorage on landing (so it
 * survives signup), claimed once signed in, and completed after
 * the invited account's first real study action (the server
 * verifies the proof — this component only asks). Renders only a
 * small banner when a reward actually lands.
 */
import { useEffect, useRef, useState } from "react";
import { Gift, X } from "lucide-react";
import { getSupabase } from "@/lib/supabase";
import { normalizeReferralCode } from "@/lib/referrals";
import { useActivity } from "@/lib/activity";

const PENDING_REF_KEY = "studysmart-pending-referral-v1";
const DONE_REF_KEY = "studysmart-referral-done-v1";

async function postReferral(body: Record<string, unknown>) {
  const sb = getSupabase();
  const { data } = sb ? await sb.auth.getSession() : { data: null };
  const token = data?.session?.access_token;
  if (!token) return null;
  try {
    const res = await fetch("/api/referrals", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    });
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export default function ReferralClaim({ userId }: { userId: string | null }) {
  const activity = useActivity(userId);
  const [rewarded, setRewarded] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const busyRef = useRef(false);

  // Capture ?ref= on landing, strip it so reloads don't re-claim.
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const code = normalizeReferralCode(params.get("ref"));
      if (code) {
        window.localStorage.setItem(PENDING_REF_KEY, code);
        params.delete("ref");
        const rest = params.toString();
        window.history.replaceState(
          null,
          "",
          window.location.pathname + (rest ? `?${rest}` : "")
        );
      }
    } catch {
      /* storage unavailable — invite simply doesn't bind */
    }
  }, []);

  const hasRealAction =
    activity.ready &&
    Object.values(activity.state.days).some(
      (d) => d.guidesGenerated > 0 || d.questionsAnswered > 0
    );

  useEffect(() => {
    if (!userId || busyRef.current) return;
    let pending: string | null = null;
    let done = false;
    try {
      pending = window.localStorage.getItem(PENDING_REF_KEY);
      done = window.localStorage.getItem(`${DONE_REF_KEY}:${userId}`) === "1";
    } catch {
      return;
    }
    if (done) return;
    if (!pending && !hasRealAction) return;
    busyRef.current = true;
    void (async () => {
      try {
        if (pending) {
          const claim = await postReferral({ action: "claim", code: pending });
          if (claim && claim.available !== false) {
            // Recorded (or definitively rejected: self/already) —
            // either way the pending code has done its job.
            try {
              window.localStorage.removeItem(PENDING_REF_KEY);
            } catch { /* ignore */ }
            if (claim.ok !== true) {
              try {
                window.localStorage.setItem(`${DONE_REF_KEY}:${userId}`, "1");
              } catch { /* ignore */ }
              return;
            }
          } else {
            return; // backend not live yet — retry next visit
          }
        }
        if (hasRealAction) {
          const complete = await postReferral({ action: "complete" });
          if (complete?.ok === true) {
            try {
              window.localStorage.setItem(`${DONE_REF_KEY}:${userId}`, "1");
            } catch { /* ignore */ }
            if (complete.invitee_rewarded === true) setRewarded(true);
          } else if (
            complete &&
            complete.available !== false &&
            complete.reason === "not-referred"
          ) {
            try {
              window.localStorage.setItem(`${DONE_REF_KEY}:${userId}`, "1");
            } catch { /* ignore */ }
          }
          // no-real-action: leave pending; a later action retries.
        }
      } finally {
        busyRef.current = false;
      }
    })();
  }, [userId, hasRealAction]);

  if (!rewarded || dismissed) return null;
  return (
    <div
      role="status"
      className="fixed bottom-24 left-1/2 z-50 md:bottom-4 flex w-[min(92vw,28rem)] -translate-x-1/2 items-start gap-3 rounded-2xl border border-violet-200 bg-white p-4 shadow-xl"
    >
      <span className="rounded-xl bg-gradient-to-br from-violet-600 to-fuchsia-500 p-2 text-white">
        <Gift className="h-5 w-5" aria-hidden />
      </span>
      <p className="min-w-0 flex-1 text-sm leading-relaxed text-ink-700">
        <strong className="text-ink-900">Your Scholar week is on.</strong>{" "}
        You and the friend who invited you both got 7 days of Scholar free.
      </p>
      <button
        type="button"
        aria-label="Dismiss"
        onClick={() => setDismissed(true)}
        className="rounded-full p-1 text-ink-400 transition hover:text-ink-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
      >
        <X className="h-4 w-4" aria-hidden />
      </button>
    </div>
  );
}
