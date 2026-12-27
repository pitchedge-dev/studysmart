"use client";

/**
 * Wave 96 — "Choose your color" popup (Aarav, Dec 27).
 *
 * Curated palettes with LIVE preview (tapping a palette recolors
 * the whole site behind the popup instantly) plus a custom accent
 * picker (any color; lib/style derives the full brand scale).
 *
 * When it shows:
 *  - New accounts: after the guided tour ends, once, through the
 *    popup coordinator (so signup grace + 5-min spacing apply —
 *    it queues for the next slot instead of ambushing).
 *  - Anytime from the Colors button / Cmd-K ("studysmart:open-
 *    color-choice" event), user-invoked.
 * Choice persists on device + profile (best-effort). Dismissing
 * the auto show snoozes it for this device (never nags again;
 * Colors button always reopens).
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Palette, X } from "lucide-react";
import { getSupabase } from "@/lib/supabase";
import {
  STYLES,
  applyCustomAccent,
  applyStyle,
  getCustomAccent,
  getStyle,
  hasChosenColor,
  isHexColor,
  loadCustomAccentFromProfile,
  loadStyleFromProfile,
  markColorChosen,
  type StyleId,
} from "@/lib/style";
import { GUIDED_TOUR_ENDED_EVENT } from "@/lib/guidedTour";
import {
  claimAutoPopup,
  notePopupClosed,
  registerPopupIntent,
} from "@/lib/popupCoordinator";

export const OPEN_COLOR_CHOICE_EVENT = "studysmart:open-color-choice";
const SNOOZE_KEY = "studysmart-color-choice-snoozed";

const CUSTOM_PRESETS = [
  "#e11d48", "#ea580c", "#d97706", "#65a30d", "#059669",
  "#0d9488", "#0284c7", "#4f46e5", "#7c3aed", "#c026d3",
  "#db2777", "#475569",
];

export default function ColorChoicePopup() {
  const [open, setOpen] = useState(false);
  const [style, setStyle] = useState<StyleId>("indigo");
  const [custom, setCustom] = useState<string | null>(null);
  const [customDraft, setCustomDraft] = useState("#7c3aed");
  const userIdRef = useRef<string | null>(null);
  const autoPendingRef = useRef(false);

  const syncFromSite = useCallback(() => {
    setStyle(getStyle());
    const c = getCustomAccent();
    setCustom(c);
    if (c) setCustomDraft(c);
  }, []);

  const openNow = useCallback(
    (userInvoked: boolean) => {
      claimAutoPopup("color-choice", { userInvoked });
      syncFromSite();
      setOpen(true);
    },
    [syncFromSite],
  );

  // Resolve user + pull account-saved color once (cross-device).
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const sb = getSupabase();
      if (!sb) return;
      const { data } = await sb.auth.getSession();
      const uid = data.session?.user?.id ?? null;
      userIdRef.current = uid;
      if (!uid || cancelled) return;
      const [savedStyle, savedCustom] = await Promise.all([
        loadStyleFromProfile(uid),
        loadCustomAccentFromProfile(uid),
      ]);
      if (cancelled) return;
      // Account choice wins over a device that never chose.
      if (!hasChosenColor()) {
        if (savedCustom) applyCustomAccent(savedCustom, null);
        else if (savedStyle) applyStyle(savedStyle, null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // User-invoked open (Colors button / Cmd-K).
  useEffect(() => {
    const onOpen = () => openNow(true);
    window.addEventListener(OPEN_COLOR_CHOICE_EVENT, onOpen);
    window.addEventListener("studysmart:open-style-picker", onOpen);
    return () => {
      window.removeEventListener(OPEN_COLOR_CHOICE_EVENT, onOpen);
      window.removeEventListener("studysmart:open-style-picker", onOpen);
    };
  }, [openNow]);

  // Auto show for new accounts after the tour, once, paced.
  useEffect(() => {
    let timer = 0;
    const attempt = () => {
      if (!autoPendingRef.current) return;
      if (hasChosenColor()) return;
      try {
        if (window.localStorage.getItem(SNOOZE_KEY) === "1") return;
      } catch { /* storage best-effort */ }
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) {
        timer = window.setTimeout(attempt, 15_000);
        return;
      }
      registerPopupIntent("color-choice");
      const claim = claimAutoPopup("color-choice");
      if (claim.granted) {
        autoPendingRef.current = false;
        syncFromSite();
        setOpen(true);
        return;
      }
      timer = window.setTimeout(
        attempt,
        Math.min(Math.max(claim.retryAfterMs, 15_000), 60_000),
      );
    };
    const onTourEnd = () => {
      if (hasChosenColor()) return;
      autoPendingRef.current = true;
      timer = window.setTimeout(attempt, 2_000);
    };
    window.addEventListener(GUIDED_TOUR_ENDED_EVENT, onTourEnd);
    return () => {
      window.removeEventListener(GUIDED_TOUR_ENDED_EVENT, onTourEnd);
      window.clearTimeout(timer);
    };
  }, [syncFromSite]);

  const close = useCallback((snooze: boolean) => {
    if (snooze) {
      try {
        window.localStorage.setItem(SNOOZE_KEY, "1");
      } catch { /* best-effort */ }
    }
    notePopupClosed("color-choice");
    setOpen(false);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close(true);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, close]);

  if (!open) return null;

  const pickPalette = (id: StyleId) => {
    applyStyle(id, userIdRef.current);
    setStyle(id);
    setCustom(null);
  };
  const pickCustom = (hex: string) => {
    if (!isHexColor(hex)) return;
    applyCustomAccent(hex, userIdRef.current);
    setCustom(hex.toLowerCase());
    setCustomDraft(hex.toLowerCase());
  };

  return (
    <div
      className="fixed inset-0 z-[96] flex items-end justify-center bg-ink-900/60 backdrop-blur-sm sm:items-center sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Choose your website color"
      onClick={() => close(true)}
    >
      <div
        className="animate-pop max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-white p-5 shadow-2xl dark:bg-ink-900 sm:rounded-3xl sm:p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-brand-600 text-white shadow-glow">
            <Palette className="h-5 w-5" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-xl font-extrabold tracking-tight text-ink-900 dark:text-white">
              Choose your color
            </h2>
            <p className="text-sm text-ink-500">
              This colors the whole site — tap one and watch it change.
              You can change it anytime with the Colors button.
            </p>
          </div>
          <button
            type="button"
            onClick={() => close(true)}
            aria-label="Close color picker"
            className="flex min-h-11 min-w-11 items-center justify-center rounded-full text-ink-500 hover:bg-ink-100 dark:hover:bg-ink-800"
          >
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2">
          {STYLES.map((s) => {
            const active = custom === null && style === s.id;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => pickPalette(s.id)}
                aria-pressed={active}
                className={`rounded-2xl border-2 p-3 text-left transition ${
                  active
                    ? "border-brand-500 bg-brand-50 shadow-sm dark:bg-brand-500/10"
                    : "border-ink-100 bg-white hover:border-brand-300 dark:border-ink-700 dark:bg-ink-800"
                }`}
              >
                <span className="flex gap-1" aria-hidden>
                  {s.swatches.map((c) => (
                    <span
                      key={c}
                      className="h-5 flex-1 rounded-md ring-1 ring-inset ring-black/10"
                      style={{ backgroundColor: c }}
                    />
                  ))}
                </span>
                <span className="mt-2 flex items-center gap-1.5 text-sm font-extrabold text-ink-900 dark:text-white">
                  {s.name}
                  {active && <Check className="h-4 w-4 text-brand-600" aria-label="Current color" />}
                </span>
                <span className="mt-0.5 block text-xs leading-snug text-ink-500">
                  {s.tagline}
                </span>
              </button>
            );
          })}
        </div>

        <div className="mt-4 rounded-2xl border border-ink-100 p-3 dark:border-ink-700">
          <p className="text-sm font-extrabold text-ink-900 dark:text-white">
            Or your own color
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {CUSTOM_PRESETS.map((hex) => (
              <button
                key={hex}
                type="button"
                onClick={() => pickCustom(hex)}
                aria-label={`Custom color ${hex}`}
                aria-pressed={custom === hex}
                className={`h-10 w-10 rounded-full ring-2 ring-offset-2 transition ${
                  custom === hex ? "ring-brand-500" : "ring-transparent hover:ring-ink-200"
                }`}
                style={{ backgroundColor: hex }}
              />
            ))}
            <label className="flex min-h-11 items-center gap-2 rounded-full border border-ink-200 px-3 text-sm font-bold text-ink-700 dark:border-ink-700 dark:text-ink-200">
              <input
                type="color"
                value={customDraft}
                onChange={(e) => pickCustom(e.target.value)}
                aria-label="Pick any color"
                className="h-8 w-10 cursor-pointer rounded bg-transparent"
              />
              Any color
            </label>
          </div>
          {custom && (
            <p className="mt-2 text-xs font-bold text-brand-700 dark:text-brand-300">
              Custom color {custom} is on — the whole site follows it.
            </p>
          )}
        </div>

        {/* Live preview strip in the active theme */}
        <div className="mt-4 flex items-center gap-2" aria-hidden>
          <span className="btn-primary pointer-events-none px-4 py-2">Preview button</span>
          <span className="rounded-full bg-brand-50 px-3 py-1.5 text-xs font-extrabold text-brand-700 dark:bg-brand-500/10">
            Chip
          </span>
          <span className="gradient-text text-lg font-extrabold">StudySMART</span>
        </div>

        <button
          type="button"
          onClick={() => {
            markColorChosen();
            close(false);
          }}
          className="btn-primary mt-5 w-full py-3 text-base"
        >
          Looks good — keep this color
        </button>
      </div>
    </div>
  );
}
