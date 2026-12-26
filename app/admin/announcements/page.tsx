"use client";

import { useCallback, useEffect, useState } from "react";
import { Eye, EyeOff, Megaphone, Trash2 } from "lucide-react";
import {
  isAnnouncementLive,
  type Announcement,
} from "@/lib/changelog";

/**
 * /admin/announcements — founder control for the announcements
 * bar (Wave 61). Same passcode gate as the other /admin tabs.
 * Set message + optional link + expiry; highest priority live
 * announcement shows, users can dismiss, expired ones vanish.
 */

type Phase =
  | { kind: "loading" }
  | { kind: "unconfigured" }
  | { kind: "locked" }
  | { kind: "error"; message: string }
  | { kind: "ready"; announcements: Announcement[] };

const inputCls =
  "w-full rounded-xl border border-ink-200 bg-white px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-brand-400 dark:border-ink-700 dark:bg-ink-900";

export default function AdminAnnouncementsPage() {
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  const [passcode, setPasscode] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [linkUrl, setLinkUrl] = useState("");
  const [linkLabel, setLinkLabel] = useState("");
  const [priority, setPriority] = useState(0);
  const [endsAt, setEndsAt] = useState("");

  const load = useCallback(async () => {
    try {
      const authRes = await fetch("/api/outreach/auth");
      const auth = (await authRes.json().catch(() => ({}))) as {
        configured?: boolean;
        authed?: boolean;
      };
      if (!auth.configured) return setPhase({ kind: "unconfigured" });
      if (!auth.authed) return setPhase({ kind: "locked" });
      const res = await fetch("/api/admin/announcements");
      const data = (await res.json().catch(() => ({}))) as {
        announcements?: Announcement[];
        error?: string;
      };
      if (!res.ok || !Array.isArray(data.announcements)) {
        return setPhase({
          kind: "error",
          message: data.error ?? "Could not load announcements.",
        });
      }
      setPhase({ kind: "ready", announcements: data.announcements });
    } catch {
      setPhase({ kind: "error", message: "Could not load announcements." });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function unlock() {
    setNotice(null);
    try {
      const res = await fetch("/api/outreach/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ passcode }),
      });
      if (!res.ok) return setNotice("That passcode isn't right.");
      setPasscode("");
      await load();
    } catch {
      setNotice("Could not check the passcode. Try again.");
    }
  }

  async function create() {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/admin/announcements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message,
          linkUrl: linkUrl || null,
          linkLabel: linkLabel || null,
          priority,
          endsAt: endsAt ? new Date(endsAt).toISOString() : null,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
      };
      if (!res.ok) {
        setNotice(data.error ?? "Could not create that announcement.");
        return;
      }
      setMessage("");
      setLinkUrl("");
      setLinkLabel("");
      setEndsAt("");
      setNotice("Announcement is live (users who dismissed it won't see it again).");
      await load();
    } catch {
      setNotice("Could not create that announcement.");
    } finally {
      setBusy(false);
    }
  }

  async function toggle(a: Announcement) {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/admin/announcements", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: a.id, isActive: !a.isActive }),
      });
      if (!res.ok) setNotice("Could not update that announcement.");
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function remove(a: Announcement) {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch(
        `/api/admin/announcements?id=${encodeURIComponent(a.id)}`,
        { method: "DELETE" },
      );
      if (!res.ok) setNotice("Could not delete that announcement.");
      await load();
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto max-w-4xl p-4 sm:p-6">
      <nav aria-label="Founder admin" className="flex flex-wrap gap-2 text-sm font-bold">
        <a href="/admin" className="rounded-full border border-ink-200 px-3 py-1.5 dark:border-ink-700">
          Founder admin
        </a>
        <a href="/whats-new" className="rounded-full border border-ink-200 px-3 py-1.5 dark:border-ink-700">
          What&apos;s New page
        </a>
      </nav>
      <h1 className="mt-6 flex items-center gap-2 text-3xl font-extrabold">
        <Megaphone className="h-7 w-7 text-brand-600" aria-hidden />
        Announcements bar
      </h1>
      <p className="mt-2 max-w-2xl text-ink-500">
        One slim banner at the top of the site. Highest priority live
        announcement wins, users can dismiss it, and it disappears on
        its own when it expires. For bigger news, add a changelog entry
        in <code>lib/changelog.ts</code> — it shows on /whats-new and in
        the returning-user card.
      </p>

      {notice && (
        <p role="status" className="mt-4 rounded-2xl bg-brand-50 px-4 py-3 text-sm font-semibold text-brand-800 dark:bg-ink-800 dark:text-brand-100">
          {notice}
        </p>
      )}

      {phase.kind === "loading" && <p className="mt-8 text-ink-500">Loading…</p>}
      {phase.kind === "unconfigured" && (
        <p className="mt-8 rounded-2xl bg-amber-50 px-4 py-3 font-semibold text-amber-900">
          Founder passcode isn&apos;t configured (OUTREACH_PASSCODE env var).
        </p>
      )}
      {phase.kind === "error" && (
        <p className="mt-8 rounded-2xl bg-amber-50 px-4 py-3 font-semibold text-amber-900">
          {phase.message}
        </p>
      )}
      {phase.kind === "locked" && (
        <form
          className="mt-8 max-w-sm space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void unlock();
          }}
        >
          <label className="block text-sm font-bold" htmlFor="founder-passcode">
            Founder passcode
          </label>
          <input
            id="founder-passcode"
            type="password"
            autoComplete="current-password"
            className={inputCls}
            value={passcode}
            onChange={(e) => setPasscode(e.target.value)}
          />
          <button type="submit" className="btn-primary" disabled={!passcode}>
            Unlock
          </button>
        </form>
      )}

      {phase.kind === "ready" && (
        <>
          <form
            className="mt-8 space-y-3 rounded-3xl border border-ink-100 bg-white p-5 dark:border-ink-800 dark:bg-ink-900"
            onSubmit={(e) => {
              e.preventDefault();
              void create();
            }}
          >
            <h2 className="font-extrabold">New announcement</h2>
            <div>
              <label className="block text-sm font-bold" htmlFor="ann-message">
                Message (max 180 characters)
              </label>
              <input
                id="ann-message"
                className={inputCls}
                value={message}
                maxLength={180}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="New: Battle Arena coins and a shop are live!"
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-sm font-bold" htmlFor="ann-link">
                  Link (optional, /path or https://…)
                </label>
                <input
                  id="ann-link"
                  className={inputCls}
                  value={linkUrl}
                  onChange={(e) => setLinkUrl(e.target.value)}
                  placeholder="/whats-new"
                />
              </div>
              <div>
                <label className="block text-sm font-bold" htmlFor="ann-label">
                  Link label
                </label>
                <input
                  id="ann-label"
                  className={inputCls}
                  value={linkLabel}
                  onChange={(e) => setLinkLabel(e.target.value)}
                  placeholder="See what's new"
                />
              </div>
              <div>
                <label className="block text-sm font-bold" htmlFor="ann-priority">
                  Priority (higher shows first)
                </label>
                <input
                  id="ann-priority"
                  type="number"
                  className={inputCls}
                  value={priority}
                  onChange={(e) => setPriority(Number(e.target.value))}
                />
              </div>
              <div>
                <label className="block text-sm font-bold" htmlFor="ann-ends">
                  Expires (optional)
                </label>
                <input
                  id="ann-ends"
                  type="datetime-local"
                  className={inputCls}
                  value={endsAt}
                  onChange={(e) => setEndsAt(e.target.value)}
                />
              </div>
            </div>
            {message.trim() && (
              <div aria-label="Preview" className="rounded-xl bg-gradient-to-r from-brand-700 via-brand-600 to-teal-600 px-4 py-2 text-sm font-semibold text-white">
                {message}
                {linkUrl && (
                  <>
                    {" "}
                    <span className="font-extrabold underline underline-offset-2">
                      {linkLabel || "Learn more"}
                    </span>
                  </>
                )}
              </div>
            )}
            <button type="submit" className="btn-primary" disabled={busy || !message.trim()}>
              Publish announcement
            </button>
          </form>

          <h2 className="mt-10 font-extrabold">
            All announcements ({phase.announcements.length})
          </h2>
          {phase.announcements.length === 0 ? (
            <p className="mt-3 text-ink-500">
              None yet — the bar renders nothing until you publish one.
            </p>
          ) : (
            <ul className="mt-4 space-y-3">
              {phase.announcements.map((a) => {
                const live = isAnnouncementLive(a, new Date());
                return (
                  <li
                    key={a.id}
                    className="flex flex-wrap items-center gap-3 rounded-2xl border border-ink-100 bg-white p-4 dark:border-ink-800 dark:bg-ink-900"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="font-bold">{a.message}</p>
                      <p className="text-sm text-ink-500">
                        {live ? "Live now" : a.isActive ? "Scheduled or expired" : "Paused"}
                        {" · priority "}
                        {a.priority}
                        {a.endsAt &&
                          ` · expires ${new Date(a.endsAt).toLocaleString()}`}
                        {a.linkUrl && ` · links to ${a.linkUrl}`}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void toggle(a)}
                      className="inline-flex items-center gap-1 rounded-full border border-ink-200 px-3 py-1.5 text-sm font-bold dark:border-ink-700"
                    >
                      {a.isActive ? (
                        <><EyeOff className="h-4 w-4" /> Pause</>
                      ) : (
                        <><Eye className="h-4 w-4" /> Resume</>
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void remove(a)}
                      className="inline-flex items-center gap-1 rounded-full border border-rose-200 px-3 py-1.5 text-sm font-bold text-rose-600"
                    >
                      <Trash2 className="h-4 w-4" /> Delete
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </main>
  );
}
