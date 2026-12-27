"use client";

/**
 * Wave 107 — toast host + update-available prompt.
 * Toasts: bottom-center on phone (above bottom nav), bottom-right on
 * desktop, aria-live polite, auto-dismiss, one action button max.
 * Update prompt: when a new service worker takes control (a fresh
 * deploy), offer a one-tap reload instead of silently serving a mix
 * of old page + new assets — the Google/Linear pattern.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, Info, TriangleAlert, X } from "lucide-react";
import { TOAST_EVENT, toast, type ToastDetail } from "@/lib/toast";

const RELOAD_EVENT = "studysmart:reload-for-update";

export default function ToastHost() {
  const [items, setItems] = useState<ToastDetail[]>([]);
  const timers = useRef<Map<number, number>>(new Map());

  const dismiss = useCallback((id: number) => {
    setItems((prev) => prev.filter((t) => t.id !== id));
    const timer = timers.current.get(id);
    if (timer) window.clearTimeout(timer);
    timers.current.delete(id);
  }, []);

  useEffect(() => {
    const onToast = (e: Event) => {
      const detail = (e as CustomEvent<ToastDetail>).detail;
      if (!detail?.message) return;
      setItems((prev) => [...prev.slice(-2), detail]);
      const timer = window.setTimeout(
        () => dismiss(detail.id),
        detail.actionLabel ? 10000 : 4000,
      );
      timers.current.set(detail.id, timer);
    };
    const onReload = () => window.location.reload();
    window.addEventListener(TOAST_EVENT, onToast);
    window.addEventListener(RELOAD_EVENT, onReload);

    let onControllerChange: (() => void) | null = null;
    if ("serviceWorker" in navigator && navigator.serviceWorker.controller) {
      let prompted = false;
      onControllerChange = () => {
        if (prompted) return;
        prompted = true;
        toast("A new version of StudySMART is ready.", "info", {
          label: "Reload",
          event: RELOAD_EVENT,
        });
      };
      navigator.serviceWorker.addEventListener(
        "controllerchange",
        onControllerChange,
      );
    }
    return () => {
      window.removeEventListener(TOAST_EVENT, onToast);
      window.removeEventListener(RELOAD_EVENT, onReload);
      if (onControllerChange && "serviceWorker" in navigator) {
        navigator.serviceWorker.removeEventListener(
          "controllerchange",
          onControllerChange,
        );
      }
    };
  }, [dismiss]);

  if (items.length === 0) return null;
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-24 z-[95] flex flex-col items-center gap-2 px-4 sm:inset-x-auto sm:right-6 sm:bottom-6 sm:items-end sm:px-0"
    >
      {items.map((t) => (
        <div
          key={t.id}
          role="status"
          className="pointer-events-auto flex max-w-sm items-center gap-2.5 rounded-2xl bg-ink-900 py-3 pr-2 pl-4 text-sm font-semibold text-white shadow-2xl ring-1 ring-white/10"
        >
          {t.kind === "error" ? (
            <TriangleAlert className="h-5 w-5 shrink-0 text-amber-300" aria-hidden />
          ) : t.kind === "info" ? (
            <Info className="h-5 w-5 shrink-0 text-sky-300" aria-hidden />
          ) : (
            <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-300" aria-hidden />
          )}
          <span className="min-w-0">{t.message}</span>
          {t.actionLabel && t.actionEvent ? (
            <button
              type="button"
              onClick={() => {
                window.dispatchEvent(new Event(t.actionEvent!));
                dismiss(t.id);
              }}
              className="shrink-0 rounded-xl bg-white/15 px-3 py-1.5 font-bold transition hover:bg-white/25"
            >
              {t.actionLabel}
            </button>
          ) : null}
          <button
            type="button"
            aria-label="Dismiss"
            onClick={() => dismiss(t.id)}
            className="shrink-0 rounded-xl p-1.5 text-white/70 transition hover:bg-white/15 hover:text-white"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
      ))}
    </div>
  );
}
