"use client";

import { useEffect, useState } from "react";
import { Megaphone, X } from "lucide-react";
import { pickAnnouncement, type Announcement } from "@/lib/changelog";

/**
 * Wave 61 — announcements bar. Slim banner above the page, set by
 * the founder at /admin/announcements, auto-expires, dismissible
 * per user (dismissals in localStorage; dismissing the top one
 * reveals the next queued). Renders nothing when none are live —
 * including before migration 0088 is applied.
 */

const DISMISSED_KEY = "studysmart-announcements-dismissed";

function readDismissed(): string[] {
  try {
    const raw = window.localStorage.getItem(DISMISSED_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed)
      ? parsed.filter((v): v is string => typeof v === "string")
      : [];
  } catch {
    return [];
  }
}

export default function AnnouncementBar() {
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [dismissed, setDismissed] = useState<string[]>([]);

  useEffect(() => {
    setDismissed(readDismissed());
    let cancelled = false;
    fetch("/api/announcements")
      .then((r) => r.json())
      .then((body: { announcements?: Announcement[] }) => {
        if (!cancelled && Array.isArray(body.announcements)) {
          setAnnouncements(body.announcements);
        }
      })
      .catch(() => {
        /* no bar on failure — never break the page for a banner */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const current = pickAnnouncement(announcements, dismissed, new Date());
  if (!current) return null;

  const dismiss = () => {
    const next = [...dismissed, current.id].slice(-50);
    setDismissed(next);
    try {
      window.localStorage.setItem(DISMISSED_KEY, JSON.stringify(next));
    } catch {
      /* dismissal still applies for this page view */
    }
  };

  return (
    <div
      role="region"
      aria-label="Announcement"
      className="relative z-40 bg-gradient-to-r from-brand-700 via-brand-600 to-teal-600 text-white"
    >
      <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-2 sm:px-6">
        <Megaphone className="h-4 w-4 shrink-0" aria-hidden />
        <p className="min-w-0 flex-1 truncate text-sm font-semibold sm:whitespace-normal">
          {current.message}
          {current.linkUrl && (
            <>
              {" "}
              <a
                href={current.linkUrl}
                className="font-extrabold underline decoration-white/60 underline-offset-2 hover:decoration-white"
              >
                {current.linkLabel || "Learn more"}
              </a>
            </>
          )}
        </p>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Dismiss announcement"
          className="shrink-0 rounded-full p-1 transition hover:bg-white/20"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
