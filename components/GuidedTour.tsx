"use client";

/**
 * Wave 69 — guided spotlight tour. Dims the site, cuts a
 * spotlight around the REAL element, arrow + short tooltip:
 * "this is here, use this" — like other sites do, not a video
 * and not a card describing features sight-unseen.
 *
 * Auto-starts once for brand-new accounts after they land on
 * home (waiting behind signup/onboarding/any open dialog);
 * replayable anytime via GUIDED_TOUR_OPEN_EVENT ("How it
 * works", Ctrl-K, account quick link). Current accounts are
 * never force-toured. Missing elements skip their stop.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, X } from "lucide-react";
import { getSupabase } from "@/lib/supabase";
import { readWelcomeState } from "@/lib/welcomePrompt";
import { tourKey } from "@/lib/og";
import { claimAutoPopup, notePopupClosed } from "@/lib/popupCoordinator";
import {
  GUIDED_TOUR_ENDED_EVENT,
  GUIDED_TOUR_NAVIGATE_EVENT,
  GUIDED_TOUR_OPEN_EVENT,
  GUIDED_TOUR_STARTED_EVENT,
  TOUR_STOPS,
  availableStops,
  hasDoneTour,
  markTourDone,
  shouldAutoStartTour,
  tooltipPosition,
  type Rect,
  type TourStop,
} from "@/lib/guidedTour";

const PAD = 8;

function isVisible(el: Element | null): el is HTMLElement {
  if (!el) return false;
  const r = (el as HTMLElement).getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

function findTarget(selector: string): HTMLElement | null {
  const el = document.querySelector(selector);
  return isVisible(el) ? el : null;
}

export default function GuidedTour() {
  const [stops, setStops] = useState<TourStop[]>([]);
  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState<Rect | null>(null);
  const [uid, setUid] = useState<string | null>(null);
  const active = stops.length > 0;
  const nextBtnRef = useRef<HTMLButtonElement | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const [tipSize, setTipSize] = useState({ width: 340, height: 210 });
  const reducedMotion = useRef(false);

  const end = useCallback(
    (completed: boolean) => {
      // Wave 96: tour records its slot so the next auto popup
      // waits the full 5-minute spacing after the tour.
      notePopupClosed("spotlight-tour");
      markTourDone(window.localStorage, uid);
      delete document.documentElement.dataset.tourActive;
      window.dispatchEvent(
        new CustomEvent(GUIDED_TOUR_ENDED_EVENT, { detail: { completed } }),
      );
      setStops([]);
      setIndex(0);
      setRect(null);
    },
    [uid],
  );

  const start = useCallback((): boolean => {
    const avail = TOUR_STOPS; // Wave 117: tour navigates to each page, targets may not exist yet
    document.documentElement.dataset.tourActive = "1";
    window.dispatchEvent(new CustomEvent(GUIDED_TOUR_STARTED_EVENT));
    setIndex(0);
    setStops(avail);
    return true;
  }, []);

  // Replay entry points. Off-home replay routes home first.
  useEffect(() => {
    reducedMotion.current = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    const onOpen = () => {
      if (document.documentElement.dataset.tourActive) return;
      claimAutoPopup("spotlight-tour", { userInvoked: true });
      if (!start()) window.location.href = "/?tour=1";
    };
    window.addEventListener(GUIDED_TOUR_OPEN_EVENT, onOpen);
    return () => window.removeEventListener(GUIDED_TOUR_OPEN_EVENT, onOpen);
  }, [start]);

  // ?tour=1 landing (replay from another page/section).
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("tour") !== "1") return;
    // Strip + start inside the timeout: StrictMode double-invokes
    // effects in dev, and stripping first would eat the param
    // before the surviving mount could act on it.
    const t = window.setTimeout(() => {
      params.delete("tour");
      const qs = params.toString();
      window.history.replaceState(null, "", qs ? `/?${qs}` : "/");
      void start();
    }, 900);
    return () => window.clearTimeout(t);
  }, [start]);

  // Auto-start: brand-new accounts, once, after landing home,
  // waiting behind signup / wizard / any dialog. Polls briefly
  // because the wizard + free-welcome sequence takes a while;
  // stands down quietly if the moment never comes this visit.
  useEffect(() => {
    let cancelled = false;
    let tries = 0;
    const attempt = async () => {
      if (cancelled || document.documentElement.dataset.tourActive) return;
      if (window.location.pathname !== "/") return;
      const sb = getSupabase();
      if (!sb) return;
      const { data } = await sb.auth.getSession();
      const user = data.session?.user;
      if (!user) return;
      setUid(user.id);
      const storage = window.localStorage;
      const walked =
        readWelcomeState(storage, user.id).completed ||
        storage.getItem(tourKey(user.id)) === "1";
      const dialogOpen =
        document.querySelector('[role="dialog"], [aria-modal="true"]') !== null;
      const go = shouldAutoStartTour({
        userId: user.id,
        accountCreatedAt: user.created_at ?? null,
        now: new Date(),
        done: hasDoneTour(storage, user.id),
        alreadyWalkedThrough: walked,
        onHome: true,
        dialogOpen,
        targetsPresent: findTarget(TOUR_STOPS[0].selector) !== null,
      });
      if (go) {
        // Wave 96: claim (grace-exempt onboarding, spacing-bound).
        // Denied = another popup owns the slot; keep polling.
        const claim = claimAutoPopup("spotlight-tour", {
          exemptFromSignupGrace: true,
        });
        if (claim.granted) {
          start();
          return;
        }
        if (tries++ < 60 && !cancelled) {
          window.setTimeout(() => void attempt(), 5000);
        }
        return;
      }
      // Only keep waiting if this account could still qualify
      // (new + not done) and something is merely in the way.
      const couldQualify = shouldAutoStartTour({
        userId: user.id,
        accountCreatedAt: user.created_at ?? null,
        now: new Date(),
        done: hasDoneTour(storage, user.id),
        alreadyWalkedThrough: walked,
        onHome: true,
        dialogOpen: false,
        targetsPresent: true,
      });
      if (couldQualify && tries++ < 60 && !cancelled) {
        window.setTimeout(() => void attempt(), 5000);
      }
    };
    const t = window.setTimeout(() => void attempt(), 2500);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [start]);

  // Measure + scroll to the current stop; skip if it vanished.
  useEffect(() => {
    if (!active) return;
    const stop = stops[index];
    if (!stop) return;
    if (stop.section) window.dispatchEvent(new CustomEvent(GUIDED_TOUR_NAVIGATE_EVENT,{detail:{section:stop.section}}));
    const el = findTarget(stop.selector);
    if (!el) {
      const t = window.setTimeout(() => {
        if (!findTarget(stop.selector)) {
          if (index < stops.length - 1) setIndex(index + 1); else end(false);
        } else setRect((r) => (r ? { ...r } : r));
      }, 700);
      return () => window.clearTimeout(t);
    }
    el.scrollIntoView({
      block: "center",
      behavior: reducedMotion.current ? "auto" : "smooth",
    });
    const measure = () => {
      const r = el.getBoundingClientRect();
      setRect({ top: r.top, left: r.left, width: r.width, height: r.height });
      if (tooltipRef.current) {
        const tr = tooltipRef.current.getBoundingClientRect();
        if (tr.width > 0) setTipSize({ width: tr.width, height: tr.height });
      }
    };
    const t1 = window.setTimeout(measure, reducedMotion.current ? 60 : 480);
    const t2 = window.setTimeout(measure, 900);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, { passive: true });
    nextBtnRef.current?.focus({ preventScroll: true });
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure);
    };
  }, [active, stops, index, end]);

  // Keyboard: Esc skips, arrows move.
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") end(false);
      else if (e.key === "ArrowRight") {
        if (index < stops.length - 1) setIndex(index + 1);
        else end(true);
      } else if (e.key === "ArrowLeft" && index > 0) setIndex(index - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, index, stops.length, end]);

  if (!active) return null;
  const stop = stops[index];
  const last = index === stops.length - 1;
  // visualViewport, not innerWidth: pages with horizontal
  // overflow (phone fit, Wave 70) report a wider layout
  // viewport than what is actually visible.
  const vw =
    typeof window !== "undefined"
      ? (window.visualViewport?.width ?? window.innerWidth)
      : 1024;
  const vh =
    typeof window !== "undefined"
      ? (window.visualViewport?.height ?? window.innerHeight)
      : 768;
  const tipWidth = Math.min(340, vw - 24);
  const pos = rect
    ? tooltipPosition({
        rect,
        viewportWidth: vw,
        viewportHeight: vh,
        tooltipWidth: tipWidth,
        tooltipHeight: tipSize.height,
      })
    : { top: vh / 2 - 105, left: Math.max(12, vw / 2 - tipWidth / 2), side: "below" as const, arrowLeft: tipWidth / 2 };
  const transition = reducedMotion.current
    ? "none"
    : "top .35s ease, left .35s ease, width .35s ease, height .35s ease";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Guided tour: ${stop.title}`}
      className="fixed inset-0 z-[95]"
    >
      {/* Spotlight cutout: transparent hole, everything else dim.
          Clicks on the dim area do nothing (tour owns the screen);
          Skip is always visible in the tooltip. */}
      {rect && (
        <div
          aria-hidden
          className="pointer-events-none fixed rounded-2xl ring-2 ring-brand-400"
          style={{
            top: rect.top - PAD,
            left: rect.left - PAD,
            width: rect.width + PAD * 2,
            height: rect.height + PAD * 2,
            boxShadow: "0 0 0 9999px rgba(2, 6, 23, 0.62)",
            transition,
          }}
        />
      )}
      {!rect && <div aria-hidden className="fixed inset-0 bg-slate-950/60" />}

      <div
        ref={tooltipRef}
        className="fixed max-h-[calc(100dvh-24px)] overflow-y-auto rounded-3xl bg-white p-5 shadow-2xl dark:bg-slate-900"
        style={{ top: pos.top, left: pos.left, width: tipWidth, transition }}
      >
        {/* Arrow pointing at the spotlighted element */}
        {rect && (
          <span
            aria-hidden
            className="absolute h-3.5 w-3.5 rotate-45 bg-white dark:bg-slate-900"
            style={
              pos.side === "below"
                ? { top: -7, left: pos.arrowLeft - 7 }
                : { bottom: -7, left: pos.arrowLeft - 7 }
            }
          />
        )}
        <div aria-live="polite">
          <p className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-brand-600">
            Tour · Step {index + 1} of {stops.length}
          </p>
          <h2 className="mt-1.5 text-lg font-extrabold tracking-tight text-ink-900">
            {stop.title}
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-ink-500">{stop.body}</p>
        </div>
        <div className="mt-4 flex items-center gap-1.5" aria-hidden>
          {stops.map((s, i) => (
            <span
              key={s.id}
              className={`h-1.5 rounded-full transition-all ${
                i === index ? "w-5 bg-brand-600" : i < index ? "w-1.5 bg-brand-300" : "w-1.5 bg-ink-200"
              }`}
            />
          ))}
        </div>
        <div className="mt-4 flex items-center gap-2">
          <button
            type="button"
            onClick={() => end(false)}
            className="inline-flex items-center gap-1 rounded-full px-2 py-2 text-sm font-bold text-ink-400 transition hover:text-ink-700"
          >
            <X className="h-4 w-4" /> Skip tour
          </button>
          {index > 0 && (
            <button
              type="button"
              onClick={() => setIndex(index - 1)}
              className="btn-secondary ml-auto"
            >
              <ArrowLeft className="h-4 w-4" /> Back
            </button>
          )}
          <button
            type="button"
            ref={nextBtnRef}
            onClick={() => (last ? end(true) : setIndex(index + 1))}
            className={`btn-primary ${index === 0 ? "ml-auto" : ""}`}
          >
            {last ? "Start studying" : "Next"}
            {!last && <ArrowRight className="h-4 w-4" />}
          </button>
        </div>
      </div>
    </div>
  );
}
