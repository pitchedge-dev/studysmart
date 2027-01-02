/**
 * Wave 112 — notifications, important only.
 *
 * Aarav (Dec 28): "connect our website with notifications properly,
 * choose what is important notifications, design colorful
 * notification banners, make sure they work, connect them with all
 * web browsers."
 *
 * The important list (nothing else ever notifies):
 *  - friend-message   a friend sent you a message
 *  - friend-request   someone wants to be your friend
 *  - streak-at-risk   your streak ends tonight and you haven't studied
 *  - assignment-due   a teacher assignment is due soon
 *  - guide-ready      your study guide finished generating
 *  - pet-milestone    your pet grew / reached a milestone
 *  - weekly-report    your weekly progress report is ready
 *
 * Delivery, honestly layered:
 *  1. In-app colorful banner (always, when the app is open).
 *  2. Browser notification via the service worker (when permission
 *     is granted and the tab is in the background / another app is
 *     in front) — Chrome, Edge, Firefox, Safari 16+ (iPhone/iPad:
 *     after Add to Home Screen, per Apple's rule).
 *  3. Web Push to a closed browser: subscription is collected and
 *     stored via /api/push/subscribe once migration 0112 is applied
 *     and VAPID keys are set in the server env; until then the UI
 *     says so plainly instead of pretending.
 */

export type NotificationCategory =
  | "friend-message"
  | "friend-request"
  | "streak-at-risk"
  | "assignment-due"
  | "guide-ready"
  | "pet-milestone"
  | "weekly-report";

export interface NotificationCategoryInfo {
  id: NotificationCategory;
  label: string;
  description: string;
  /** Banner gradient classes (colorful, one hue per category). */
  gradient: string;
  emoji: string;
}

export const NOTIFICATION_CATEGORIES: NotificationCategoryInfo[] = [
  {
    id: "friend-message",
    label: "Friend messages",
    description: "When a friend sends you a message.",
    gradient: "from-sky-500 to-blue-600",
    emoji: "💬",
  },
  {
    id: "friend-request",
    label: "Friend requests",
    description: "When someone wants to be your friend.",
    gradient: "from-violet-500 to-purple-600",
    emoji: "👋",
  },
  {
    id: "streak-at-risk",
    label: "Streak reminders",
    description: "Only if your streak would end tonight.",
    gradient: "from-amber-500 to-orange-600",
    emoji: "🔥",
  },
  {
    id: "assignment-due",
    label: "Assignments due",
    description: "When a teacher assignment is due soon.",
    gradient: "from-rose-500 to-red-600",
    emoji: "📌",
  },
  {
    id: "guide-ready",
    label: "Guide ready",
    description: "When your study guide finishes generating.",
    gradient: "from-emerald-500 to-teal-600",
    emoji: "📚",
  },
  {
    id: "pet-milestone",
    label: "Pet milestones",
    description: "When your pet grows or reaches a milestone.",
    gradient: "from-fuchsia-500 to-pink-600",
    emoji: "🐾",
  },
  {
    id: "weekly-report",
    label: "Weekly report",
    description: "Your weekly progress report, once a week.",
    gradient: "from-indigo-500 to-indigo-700",
    emoji: "📈",
  },
];

export function categoryInfo(id: NotificationCategory): NotificationCategoryInfo {
  return (
    NOTIFICATION_CATEGORIES.find((c) => c.id === id) ??
    NOTIFICATION_CATEGORIES[0]
  );
}

export type NotificationPrefs = Record<NotificationCategory, boolean>;

export const DEFAULT_PREFS: NotificationPrefs = {
  "friend-message": true,
  "friend-request": true,
  "streak-at-risk": true,
  "assignment-due": true,
  "guide-ready": true,
  "pet-milestone": true,
  "weekly-report": true,
};

const PREFS_KEY = "studysmart-notification-prefs";
const MASTER_KEY = "studysmart-notifications-on";

export function loadPrefs(): NotificationPrefs {
  if (typeof window === "undefined") return { ...DEFAULT_PREFS };
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed = JSON.parse(raw) as Partial<NotificationPrefs>;
    return { ...DEFAULT_PREFS, ...parsed };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function savePrefs(prefs: NotificationPrefs): void {
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    /* private mode — prefs just won't persist */
  }
}

export function notificationsMasterOn(): boolean {
  if (typeof window === "undefined") return true;
  try {
    return window.localStorage.getItem(MASTER_KEY) !== "off";
  } catch {
    return true;
  }
}

export function setNotificationsMasterOn(on: boolean): void {
  try {
    window.localStorage.setItem(MASTER_KEY, on ? "on" : "off");
  } catch {
    /* ignore */
  }
}

export interface AppNotification {
  id: number;
  /** Wave 118 inbox: read state; stable key for upserts (e.g. unread chats). */
  read?: boolean;
  key?: string;
  category: NotificationCategory;
  title: string;
  body: string;
  /** In-app path to open when tapped, e.g. "/#friends/messages". */
  url?: string;
  at: number;
}

export const NOTIFY_EVENT = "studysmart:notify";
export const OPEN_NOTIFICATION_SETTINGS_EVENT =
  "studysmart:open-notification-settings";

let nextId = 1;

/** Pure gate: should this category notify right now? (tested) */
export function shouldNotify(
  category: NotificationCategory,
  prefs: NotificationPrefs,
  masterOn: boolean,
): boolean {
  return masterOn && prefs[category] === true;
}

/**
 * Fire an important notification: colorful in-app banner, plus a
 * real browser notification when permission is granted and the
 * page is not in front. Respects master switch + category prefs.
 */
export function notify(
  category: NotificationCategory,
  title: string,
  body: string,
  url?: string,
): boolean {
  if (typeof window === "undefined") return false;
  if (!shouldNotify(category, loadPrefs(), notificationsMasterOn())) {
    return false;
  }
  const detail: AppNotification = {
    id: Date.now() * 1000 + (nextId++ % 1000),
    category,
    title: title.slice(0, 90),
    body: body.slice(0, 180),
    url,
    at: Date.now(),
    read: false,
  };
  appendToInbox(detail);
  window.dispatchEvent(
    new CustomEvent<AppNotification>(NOTIFY_EVENT, { detail }),
  );
  void showBrowserNotification(detail);
  return true;
}

async function showBrowserNotification(n: AppNotification): Promise<void> {
  try {
    if (!("Notification" in window)) return;
    if (Notification.permission !== "granted") return;
    // In front already: the banner is enough, don't double-notify.
    if (document.visibilityState === "visible" && document.hasFocus()) return;
    const info = categoryInfo(n.category);
    const options: NotificationOptions = {
      body: n.body,
      icon: "/api/og?title=StudySMART",
      badge: "/api/og?title=StudySMART",
      tag: `studysmart-${n.category}`,
      data: { url: n.url ?? "/" },
    };
    if ("serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.ready;
      await reg.showNotification(`${info.emoji} ${n.title}`, options);
    } else {
      new Notification(`${info.emoji} ${n.title}`, options);
    }
  } catch {
    /* banner already shown; browser layer is best-effort */
  }
}

/** Browser support summary for the settings panel (honest copy). */
export function notificationSupport(): {
  supported: boolean;
  permission: NotificationPermission | "unsupported";
  pushSupported: boolean;
  needsHomeScreen: boolean;
} {
  if (typeof window === "undefined") {
    return {
      supported: false,
      permission: "unsupported",
      pushSupported: false,
      needsHomeScreen: false,
    };
  }
  const supported = "Notification" in window && "serviceWorker" in navigator;
  const pushSupported = supported && "PushManager" in window;
  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const standalone =
    window.matchMedia?.("(display-mode: standalone)").matches ||
    (navigator as { standalone?: boolean }).standalone === true;
  return {
    supported,
    permission: supported ? Notification.permission : "unsupported",
    pushSupported,
    needsHomeScreen: isIos && !standalone,
  };
}

function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/**
 * Ask permission and, when the server has VAPID configured, create
 * a Web Push subscription and store it. Returns a plain status the
 * UI can show verbatim — never claims push works when it doesn't.
 */
export async function enableBrowserNotifications(
  accessToken?: string | null,
): Promise<{ ok: boolean; message: string }> {
  const support = notificationSupport();
  if (support.needsHomeScreen) {
    return {
      ok: false,
      message:
        "On iPhone/iPad, tap Share → Add to Home Screen first, then turn notifications on from the installed app (Apple's rule).",
    };
  }
  if (!support.supported) {
    return {
      ok: false,
      message:
        "This browser doesn't support notifications. In-app banners will still show while StudySMART is open.",
    };
  }
  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    return {
      ok: false,
      message:
        "Notifications are blocked in this browser. You can allow them in the browser's site settings; in-app banners still work.",
    };
  }
  setNotificationsMasterOn(true);
  // Web Push (closed-browser delivery) needs server VAPID keys.
  try {
    const keyRes = await fetch("/api/push/vapid-public-key");
    const keyJson = (await keyRes.json().catch(() => null)) as {
      publicKey?: string | null;
    } | null;
    if (!keyJson?.publicKey || !support.pushSupported) {
      return {
        ok: true,
        message:
          "Browser notifications are on. Closed-browser push switches on once the server push keys are set; until then you get banners + notifications while StudySMART is open in any tab.",
      };
    }
    const reg = await navigator.serviceWorker.ready;
    const sub =
      (await reg.pushManager.getSubscription()) ??
      (await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(keyJson.publicKey)
          .buffer as ArrayBuffer,
      }));
    const res = await fetch("/api/push/subscribe", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: JSON.stringify({ subscription: sub.toJSON() }),
    });
    if (!res.ok) {
      return {
        ok: true,
        message:
          "Browser notifications are on. Push subscription couldn't be saved yet (database migration pending), so closed-browser push isn't active yet.",
      };
    }
    return {
      ok: true,
      message: "Notifications are fully on, including when StudySMART is closed.",
    };
  } catch {
    return {
      ok: true,
      message:
        "Browser notifications are on. Closed-browser push isn't active yet.",
    };
  }
}


/* ------------------------------------------------------------------ */
/* Wave 118 — real notification inbox.                                 */
/* Before: the bell badge counted unread chats + review-due cards,    */
/* but tapping the bell showed only settings — "it just makes up a    */
/* random number and it's not actually showing notifications". Now:   */
/* every notification that fires is stored here (newest first, cap    */
/* 50), the badge is exactly the unread count in this list, and the   */
/* bell opens the list. Only the 7 important categories above ever    */
/* enter it — review-due cards are not notifications.                 */
/* ------------------------------------------------------------------ */

const INBOX_KEY = "studysmart-notification-inbox:v1";
export const INBOX_CHANGED_EVENT = "studysmart:inbox-changed";
const INBOX_CAP = 50;

export function loadInbox(): AppNotification[] {
  if (typeof window === "undefined") return [];
  try {
    const parsed = JSON.parse(window.localStorage.getItem(INBOX_KEY) ?? "[]") as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (n): n is AppNotification =>
        !!n && typeof n === "object" && typeof (n as AppNotification).title === "string"
    ).slice(0, INBOX_CAP);
  } catch { return []; }
}

function saveInbox(list: AppNotification[]): void {
  try {
    window.localStorage.setItem(INBOX_KEY, JSON.stringify(list.slice(0, INBOX_CAP)));
    window.dispatchEvent(new Event(INBOX_CHANGED_EVENT));
  } catch { /* private mode */ }
}

export function appendToInbox(n: AppNotification): void {
  saveInbox([n, ...loadInbox().filter((x) => x.id !== n.id)]);
}

/** Upsert one standing notification (e.g. "3 unread messages"):
 *  updates in place instead of stacking duplicates; count 0 removes
 *  it. Unread again only when the count grows. */
export function syncStandingNotification(
  key: string, category: NotificationCategory, title: string, body: string, url: string, active: boolean
): void {
  const list = loadInbox();
  const existing = list.find((n) => n.key === key);
  if (!active) {
    if (existing) saveInbox(list.filter((n) => n.key !== key));
    return;
  }
  if (existing && existing.title === title && existing.body === body) return;
  const grew = !existing || existing.body !== body;
  const item: AppNotification = {
    id: existing?.id ?? Date.now() * 1000 + 7,
    key, category, title, body, url, at: Date.now(),
    read: grew ? false : existing?.read ?? false,
  };
  saveInbox([item, ...list.filter((n) => n.key !== key)]);
}

export function unreadInboxCount(list: AppNotification[] = loadInbox()): number {
  return list.filter((n) => !n.read).length;
}

export function markInboxRead(id?: number): void {
  saveInbox(loadInbox().map((n) => (id === undefined || n.id === id ? { ...n, read: true } : n)));
}
