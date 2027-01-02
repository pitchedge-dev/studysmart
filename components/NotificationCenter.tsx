"use client";

/**
 * Wave 112 — colorful notification banners + settings panel.
 * Banners slide in top-center, one gradient per category, tap to
 * open the right place. The panel (bell / settings event) holds
 * the master switch, per-category toggles for the important list,
 * and the browser-permission button with honest status copy.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Bell, BellRing, X } from "lucide-react";
import {
  NOTIFICATION_CATEGORIES,
  NOTIFY_EVENT,
  OPEN_NOTIFICATION_SETTINGS_EVENT,
  categoryInfo,
  enableBrowserNotifications,
  INBOX_CHANGED_EVENT,
  loadInbox,
  markInboxRead,
  loadPrefs,
  notificationSupport,
  notificationsMasterOn,
  savePrefs,
  setNotificationsMasterOn,
  type AppNotification,
  type NotificationCategory,
  type NotificationPrefs,
} from "@/lib/notifications";
import { getSupabase } from "@/lib/supabase";

export default function NotificationCenter() {
  const [banners, setBanners] = useState<AppNotification[]>([]);
  const [panelOpen, setPanelOpen] = useState(false);
  const [prefs, setPrefs] = useState<NotificationPrefs>(() => loadPrefs());
  const [masterOn, setMasterOn] = useState(true);
  const [status, setStatus] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [inbox, setInbox] = useState<AppNotification[]>([]);
  const timers = useRef<Map<number, number>>(new Map());

  const dismiss = useCallback((id: number) => {
    setBanners((prev) => prev.filter((b) => b.id !== id));
    const t = timers.current.get(id);
    if (t) window.clearTimeout(t);
    timers.current.delete(id);
  }, []);

  useEffect(() => {
    setMasterOn(notificationsMasterOn());
    const onNotify = (e: Event) => {
      const detail = (e as CustomEvent<AppNotification>).detail;
      if (!detail?.title) return;
      setBanners((prev) => [...prev.slice(-2), detail]);
      const t = window.setTimeout(() => dismiss(detail.id), 7000);
      timers.current.set(detail.id, t);
    };
    const onOpen = () => {
      setPrefs(loadPrefs());
      setMasterOn(notificationsMasterOn());
      setInbox(loadInbox());
      setPanelOpen(true);
    };
    const onInbox = () => setInbox(loadInbox());
    window.addEventListener(INBOX_CHANGED_EVENT, onInbox);
    window.addEventListener(NOTIFY_EVENT, onNotify);
    window.addEventListener(OPEN_NOTIFICATION_SETTINGS_EVENT, onOpen);
    return () => {
      window.removeEventListener(NOTIFY_EVENT, onNotify);
      window.removeEventListener(OPEN_NOTIFICATION_SETTINGS_EVENT, onOpen);
      window.removeEventListener(INBOX_CHANGED_EVENT, onInbox);
    };
  }, [dismiss]);

  const toggleCategory = (id: NotificationCategory) => {
    const next = { ...prefs, [id]: !prefs[id] };
    setPrefs(next);
    savePrefs(next);
  };

  const toggleMaster = () => {
    const next = !masterOn;
    setMasterOn(next);
    setNotificationsMasterOn(next);
  };

  const enable = async () => {
    setBusy(true);
    try {
      let token: string | null = null;
      const sb = getSupabase();
      if (sb) {
        const { data } = await sb.auth.getSession();
        token = data.session?.access_token ?? null;
      }
      const result = await enableBrowserNotifications(token);
      setStatus(result.message);
      if (result.ok) setMasterOn(true);
    } finally {
      setBusy(false);
    }
  };

  const support = panelOpen ? notificationSupport() : null;

  return (
    <>
      {/* Colorful banners */}
      <div
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 top-3 z-[96] flex flex-col items-center gap-2 px-3"
      >
        {banners.map((b) => {
          const info = categoryInfo(b.category);
          return (
            <div
              key={b.id}
              role="status"
              className={`pointer-events-auto flex w-full max-w-md items-start gap-3 rounded-2xl bg-gradient-to-r ${info.gradient} p-3.5 text-white shadow-2xl ring-1 ring-white/25`}
            >
              <span className="text-2xl leading-none" aria-hidden>
                {info.emoji}
              </span>
              <button
                type="button"
                className="min-w-0 flex-1 text-left"
                onClick={() => {
                  dismiss(b.id);
                  if (b.url) window.location.assign(b.url);
                }}
              >
                <span className="block truncate text-sm font-extrabold">
                  {b.title}
                </span>
                <span className="mt-0.5 block text-sm text-white/90">
                  {b.body}
                </span>
              </button>
              <button
                type="button"
                aria-label="Dismiss notification"
                onClick={() => dismiss(b.id)}
                className="shrink-0 rounded-lg p-1.5 text-white/80 transition hover:bg-white/20 hover:text-white"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </div>
          );
        })}
      </div>

      {/* Settings panel */}
      {panelOpen && (
        <div
          className="fixed inset-0 z-[97] flex items-end justify-center bg-ink-950/50 p-0 sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Notifications"
          onClick={() => setPanelOpen(false)}
        >
          <div
            className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-white p-5 shadow-2xl sm:rounded-3xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="flex items-center gap-2 text-lg font-extrabold text-ink-900">
                  <BellRing className="h-5 w-5 text-brand-600" aria-hidden />
                  Notifications
                </h2>
                <p className="mt-1 text-sm text-ink-500">
                  Only the important things. Nothing else ever notifies you.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close notifications"
                onClick={() => setPanelOpen(false)}
                className="rounded-xl p-2 text-ink-500 transition hover:bg-ink-100"
              >
                <X className="h-5 w-5" aria-hidden />
              </button>
            </div>

            {/* Wave 118: the actual notifications — minimal list.
                The badge is exactly the unread count here. */}
            <div className="mt-4">
              <div className="flex items-center justify-between">
                <p className="text-sm font-extrabold text-ink-900">
                  {inbox.some((n) => !n.read) ? `${inbox.filter((n) => !n.read).length} new` : "All caught up"}
                </p>
                {inbox.some((n) => !n.read) && (
                  <button type="button" onClick={() => { markInboxRead(); setInbox(loadInbox()); }} className="text-sm font-bold text-brand-700 hover:underline">
                    Mark all read
                  </button>
                )}
              </div>
              {inbox.length === 0 ? (
                <p className="mt-2 rounded-xl bg-ink-50 p-3 text-sm text-ink-500">
                  No notifications yet. Only important things land here — friend messages, streak reminders, assignments due, guides ready, pet milestones and your weekly report.
                </p>
              ) : (
                <ul className="mt-2 divide-y divide-ink-100 rounded-2xl border border-ink-100">
                  {inbox.slice(0, 20).map((n) => {
                    const info = categoryInfo(n.category);
                    return (
                      <li key={n.id}>
                        <button
                          type="button"
                          onClick={() => { markInboxRead(n.id); setInbox(loadInbox()); setPanelOpen(false); if (n.url) window.location.assign(n.url); }}
                          className={`flex w-full items-start gap-3 p-3 text-left transition hover:bg-ink-50 ${n.read ? "opacity-60" : ""}`}
                        >
                          <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-r ${info.gradient} text-base`} aria-hidden>{info.emoji}</span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-extrabold text-ink-900">{n.title}</span>
                            <span className="block text-sm text-ink-500">{n.body}</span>
                            <span className="mt-0.5 block text-xs text-ink-400">{new Date(n.at).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span>
                          </span>
                          {!n.read && <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full bg-rose-500" aria-label="Unread" />}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            <button
              type="button"
              onClick={enable}
              disabled={busy}
              className="mt-4 flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-brand-600 to-violet-600 px-4 py-3 text-sm font-extrabold text-white shadow transition hover:brightness-110 disabled:opacity-60"
            >
              <Bell className="h-4 w-4" aria-hidden />
              {busy
                ? "Turning on…"
                : support?.permission === "granted"
                  ? "Browser notifications are on — check again"
                  : "Turn on browser notifications"}
            </button>
            {support?.needsHomeScreen && (
              <p className="mt-2 text-sm font-semibold text-amber-700">
                On iPhone/iPad: Share → Add to Home Screen first, then turn
                notifications on from the installed app.
              </p>
            )}
            {status && (
              <p className="mt-2 rounded-xl bg-ink-50 p-3 text-sm text-ink-700">
                {status}
              </p>
            )}

            <label className="mt-5 flex items-center justify-between gap-3 rounded-2xl border border-ink-100 p-3.5">
              <span>
                <span className="block text-sm font-extrabold text-ink-900">
                  All notifications
                </span>
                <span className="block text-sm text-ink-500">
                  Master switch for banners and browser notifications.
                </span>
              </span>
              <input
                type="checkbox"
                checked={masterOn}
                onChange={toggleMaster}
                className="h-6 w-6 shrink-0 accent-brand-600"
              />
            </label>

            <div className="mt-3 divide-y divide-ink-100 rounded-2xl border border-ink-100">
              {NOTIFICATION_CATEGORIES.map((c) => (
                <label
                  key={c.id}
                  className="flex items-center justify-between gap-3 p-3.5"
                >
                  <span className="flex min-w-0 items-start gap-3">
                    <span
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-r ${c.gradient} text-base`}
                      aria-hidden
                    >
                      {c.emoji}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-extrabold text-ink-900">
                        {c.label}
                      </span>
                      <span className="block text-sm text-ink-500">
                        {c.description}
                      </span>
                    </span>
                  </span>
                  <input
                    type="checkbox"
                    checked={prefs[c.id]}
                    onChange={() => toggleCategory(c.id)}
                    disabled={!masterOn}
                    className="h-6 w-6 shrink-0 accent-brand-600 disabled:opacity-40"
                  />
                </label>
              ))}
            </div>
            <p className="mt-3 text-xs text-ink-400">
              Works in Chrome, Edge, Firefox and Safari. Closed-browser push
              activates once the server push keys and database migration are
              in place; banners and open-tab notifications work now.
            </p>
          </div>
        </div>
      )}
    </>
  );
}
