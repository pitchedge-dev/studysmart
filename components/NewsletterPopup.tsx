"use client";

import { useEffect, useRef, useState } from "react";
import { CalendarRange, CheckCircle2, GraduationCap, Mail, Sparkles, Trophy, X } from "lucide-react";
import {
  normalizeNewsletterEmail,
  readNewsletterState,
  shouldShowNewsletterPopup,
  writeNewsletterState,
} from "@/lib/newsletter";
import { getSupabase } from "@/lib/supabase";
import {
  claimAutoPopup,
  notePopupClosed,
  registerPopupIntent,
} from "@/lib/popupCoordinator";

/**
 * Newsletter signup popup (Wave 60, Aarav Dec 26).
 *
 * Audience: EVERYONE — signed-out visitors, brand-new accounts,
 * and current/existing accounts. No new-account-only gate.
 * Frequency rules live in lib/newsletter.ts: first show after
 * 45s engaged (visible-tab time) or a second section view after
 * 20s; dismissed → re-show after 7 days; subscribed → never
 * again. The page passes `blocked` while any other popup/modal
 * is open (one at a time, queued — never stacked) and
 * `suppressed` during test/exam/focus sessions (never interrupt).
 *
 * Sending is off until the founder domain email exists; signup
 * itself is live and stored (migration 0087). If storage isn't
 * set up yet the API says so honestly and this popup shows that
 * plainly — it never crashes and always dismisses.
 */

const BENEFITS = [
  {
    icon: CalendarRange,
    title: "The weekly update",
    body: "How StudySMART is doing and the major stuff that happened that week.",
  },
  {
    icon: Sparkles,
    title: "New features first",
    body: "Every new feature, the moment it goes public — before anyone else hears.",
  },
  {
    icon: Trophy,
    title: "Milestone specials",
    body: "The big moments, when they happen. No spam, ever.",
  },
];

export default function NewsletterPopup({
  userId,
  userEmail,
  sectionId,
  blocked,
  suppressed,
}: {
  userId: string | null;
  userEmail?: string | null;
  sectionId: string;
  blocked: boolean;
  suppressed: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [phase, setPhase] = useState<"form" | "working" | "done" | "error">("form");
  const [error, setError] = useState("");
  const engagedRef = useRef(0);
  const sectionsRef = useRef<Set<string>>(new Set());
  const openRef = useRef(false);
  openRef.current = open;
  const blockedRef = useRef(blocked);
  blockedRef.current = blocked;
  const suppressedRef = useRef(suppressed);
  suppressedRef.current = suppressed;
  const userIdRef = useRef(userId);
  userIdRef.current = userId;

  useEffect(() => {
    if (userEmail && !email) setEmail(userEmail);
    // Prefill once the account email is known; never overwrite typing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userEmail]);

  useEffect(() => {
    sectionsRef.current.add(sectionId);
  }, [sectionId]);

  // Engaged-time ticker + eligibility check, once a second.
  // Counts only while the tab is visible.
  useEffect(() => {
    const tick = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      engagedRef.current += 1;
      if (openRef.current) return;
      let storage: Storage | null = null;
      try {
        storage = window.localStorage;
      } catch {
        storage = null;
      }
      const state = readNewsletterState(storage, userIdRef.current);
      const show = shouldShowNewsletterPopup({
        state,
        now: new Date(),
        engagedSeconds: engagedRef.current,
        distinctSectionsViewed: sectionsRef.current.size,
        // Page-passed blockers + any dialog already in the DOM
        // (pet choice, upgrade, review — component-internal state
        // the page cannot see). One at a time, queued.
        blocked:
          blockedRef.current ||
          document.querySelector('[role="dialog"]') !== null,
        suppressed: suppressedRef.current,
      });
      if (show) {
        // Wave 72: claim a coordinator slot (5-min spacing from
        // any other popup, signup grace). Denied = wait for a
        // later tick; the 7-day dismissal cadence is untouched.
        registerPopupIntent("newsletter");
        if (!claimAutoPopup("newsletter", { suppressed: suppressedRef.current }).granted) return;
        writeNewsletterState(storage, userIdRef.current, {
          ...state,
          showCount: state.showCount + 1,
        });
        setOpen(true);
      }
    }, 1000);
    return () => window.clearInterval(tick);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") dismiss();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  function storage(): Storage | null {
    try {
      return window.localStorage;
    } catch {
      return null;
    }
  }

  function dismiss() {
    const s = storage();
    const state = readNewsletterState(s, userIdRef.current);
    if (!state.subscribed) {
      writeNewsletterState(s, userIdRef.current, {
        ...state,
        dismissedAt: new Date().toISOString(),
      });
    }
    setOpen(false);
    notePopupClosed("newsletter");
  }

  async function join(e: React.FormEvent) {
    e.preventDefault();
    const normalized = normalizeNewsletterEmail(email);
    if (!normalized) {
      setPhase("error");
      setError("That email doesn't look right — check it and try again.");
      return;
    }
    setPhase("working");
    setError("");
    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      try {
        const sb = getSupabase();
        const session = sb ? (await sb.auth.getSession()).data.session : null;
        if (session?.access_token) headers.Authorization = `Bearer ${session.access_token}`;
      } catch {
        // Signed-out signup is first-class; token is optional.
      }
      const res = await fetch("/api/newsletter/subscribe", {
        method: "POST",
        headers,
        body: JSON.stringify({ email: normalized, source: "popup" }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error ?? "Could not save your signup.");
      const s = storage();
      const state = readNewsletterState(s, userIdRef.current);
      writeNewsletterState(s, userIdRef.current, { ...state, subscribed: true, dismissedAt: null });
      // Also mark the guest key so signing out never re-asks.
      const guest = readNewsletterState(s, null);
      writeNewsletterState(s, null, { ...guest, subscribed: true, dismissedAt: null });
      setPhase("done");
    } catch (err) {
      setPhase("error");
      setError(err instanceof Error ? err.message : "Could not save your signup.");
    }
  }

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center overflow-y-auto bg-ink-900/50 p-4 backdrop-blur-sm sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label="Join the StudySMART newsletter"
      onClick={dismiss}
    >
      <div
        className="card my-4 w-full max-w-md overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header band — same brand language as the email template */}
        <div className="relative bg-gradient-to-br from-brand-600 via-brand-500 to-brand-700 px-6 pb-6 pt-6 text-white sm:px-8">
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(24rem_12rem_at_85%_-20%,rgba(245,158,11,0.35),transparent_65%)]"
          />
          <button
            type="button"
            onClick={dismiss}
            aria-label="Not now"
            className="absolute right-4 top-4 rounded-lg p-1.5 text-white/80 transition hover:bg-white/15 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
          <div className="relative flex items-center gap-2.5">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/15 ring-1 ring-inset ring-white/25">
              <GraduationCap className="h-6 w-6" aria-hidden />
            </span>
            <span className="text-xl font-extrabold tracking-tight">
              Study<span className="text-amber-300">SMART</span>
            </span>
            <span className="ml-1 text-[10px] font-extrabold uppercase tracking-[0.18em] text-white/75">
              Newsletter
            </span>
          </div>
          <h3 className="relative mt-4 text-2xl font-extrabold leading-tight tracking-tight">
            {phase === "done" ? "You're in." : "Get the inside story, every week."}
          </h3>
          <p className="relative mt-1.5 text-sm leading-relaxed text-white/85">
            {phase === "done"
              ? "Welcome aboard — the next weekly update has your name on it."
              : "One email a week from the founder. Plus the big moments, as they happen."}
          </p>
        </div>

        <div className="px-6 py-5 sm:px-8">
          {phase === "done" ? (
            <div className="flex flex-col items-center py-2 text-center">
              <CheckCircle2 className="h-10 w-10 text-emerald-500" aria-hidden />
              <p className="mt-3 text-sm leading-relaxed text-ink-500">
                Weekly updates, milestone specials, and new features the moment
                they go public. Unsubscribe any time from the email footer.
              </p>
              <button type="button" onClick={() => { setOpen(false); notePopupClosed("newsletter"); }} className="btn-primary mt-5 px-6 py-2.5">
                Back to studying
              </button>
            </div>
          ) : (
            <>
              <ul className="space-y-3">
                {BENEFITS.map((b) => (
                  <li key={b.title} className="flex gap-3">
                    <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600 ring-1 ring-inset ring-brand-100">
                      <b.icon className="h-5 w-5" aria-hidden />
                    </span>
                    <span>
                      <span className="block text-sm font-extrabold text-ink-900">{b.title}</span>
                      <span className="block text-sm leading-relaxed text-ink-500">{b.body}</span>
                    </span>
                  </li>
                ))}
              </ul>

              <form onSubmit={join} className="mt-5">
                <label className="sr-only" htmlFor="newsletter-email">
                  Email address
                </label>
                <div className="flex items-center gap-2 rounded-full border border-ink-200 bg-white p-1.5 shadow-sm focus-within:ring-2 focus-within:ring-brand-400">
                  <Mail className="ml-2.5 h-4 w-4 shrink-0 text-ink-400" aria-hidden />
                  <input
                    id="newsletter-email"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="min-w-0 flex-1 bg-transparent py-1.5 text-base outline-none placeholder:text-ink-400 sm:text-sm"
                  />
                  <button
                    type="submit"
                    disabled={phase === "working"}
                    className="btn-primary shrink-0 px-5 py-2.5"
                  >
                    {phase === "working" ? "Joining…" : "Join free"}
                  </button>
                </div>
                {phase === "error" && (
                  <p className="mt-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm font-medium text-rose-700">
                    {error}
                  </p>
                )}
              </form>

              <p className="mt-4 text-center text-xs leading-relaxed text-ink-400">
                Free forever. One email a week, plus milestone and new-feature
                specials. Unsubscribe in one tap, any time.
              </p>
              <p className="mt-2 text-center">
                <button
                  type="button"
                  onClick={dismiss}
                  className="text-sm font-bold text-ink-500 hover:underline"
                >
                  Not now
                </button>
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
