"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowRight, Sparkles, X } from "lucide-react";
import {
  shouldShowWhatsNewCard,
  unseenEntries,
  type ChangelogEntry,
} from "@/lib/changelog";
import { getSupabase } from "@/lib/supabase";
import { claimAutoPopup, notePopupClosed, registerPopupIntent } from "@/lib/popupCoordinator";

/**
 * Wave 61 — returning-user "New since you were here" card.
 *
 * Small dismissible card (never a blocking modal) for signed-in
 * current accounts with unseen changelog entries. Brand-new
 * accounts don't get old news (entries from before the account
 * existed are excluded in lib/changelog.ts). Never during tests
 * (mounted only on the home/generate section, plus the pathname
 * guard) and never stacked on another open popup — it waits and
 * re-checks. Seen ids persist per account (profiles.whatsnew_
 * seen_ids, migration 0088, best-effort) + localStorage fallback.
 */

const seenKey = (userId: string) => `studysmart-whatsnew-seen:${userId}`;

function readLocalSeen(userId: string): string[] {
  try {
    const raw = window.localStorage.getItem(seenKey(userId));
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed)
      ? parsed.filter((v): v is string => typeof v === "string")
      : [];
  } catch {
    return [];
  }
}

function writeLocalSeen(userId: string, ids: string[]) {
  try {
    window.localStorage.setItem(seenKey(userId), JSON.stringify(ids));
  } catch {
    /* in-memory state still applies for this view */
  }
}

async function readAccountSeen(userId: string): Promise<string[]> {
  try {
    const sb = getSupabase();
    if (!sb) return [];
    const { data, error } = await sb
      .from("profiles")
      .select("whatsnew_seen_ids")
      .eq("user_id", userId)
      .maybeSingle();
    if (error || !data) return [];
    const value = (data as { whatsnew_seen_ids?: unknown })
      .whatsnew_seen_ids;
    return Array.isArray(value)
      ? value.filter((v): v is string => typeof v === "string")
      : [];
  } catch {
    return [];
  }
}

async function writeAccountSeen(userId: string, ids: string[]) {
  try {
    const sb = getSupabase();
    if (!sb) return;
    await sb
      .from("profiles")
      .update({ whatsnew_seen_ids: ids })
      .eq("user_id", userId);
  } catch {
    /* localStorage already saved; account sync is best-effort */
  }
}

export default function WhatsNewCard({
  userId,
  accountCreatedAt,
}: {
  userId: string | null;
  accountCreatedAt: string | null;
}) {
  const [unseen, setUnseen] = useState<ChangelogEntry[]>([]);
  const [visible, setVisible] = useState(false);
  const seenRef = useRef<string[]>([]);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    let timer = 0;
    void (async () => {
      const [local, account] = await Promise.all([
        Promise.resolve(readLocalSeen(userId)),
        readAccountSeen(userId),
      ]);
      if (cancelled) return;
      const seen = [...new Set([...local, ...account])];
      seenRef.current = seen;
      const fresh = unseenEntries({
        seenIds: seen,
        accountCreatedAt,
        limit: 3,
      });
      if (fresh.length === 0) return;
      setUnseen(fresh);
      // One popup at a time: wait for any open modal to close.
      const tryShow = (attempt: number) => {
        if (cancelled) return;
        const anotherOpen = document.querySelector(
          '[role="dialog"][aria-modal="true"]',
        );
        if (
          shouldShowWhatsNewCard({
            signedIn: true,
            unseenCount: fresh.length,
            pathname: window.location.pathname,
            anotherPopupOpen: anotherOpen !== null,
          })
        ) {
          registerPopupIntent("whats-new");
          if (claimAutoPopup("whats-new").granted) setVisible(true);
          else if (attempt < 40) timer = window.setTimeout(() => tryShow(attempt + 1), 15000);
        } else if (attempt < 10) {
          timer = window.setTimeout(() => tryShow(attempt + 1), 3000);
        }
      };
      timer = window.setTimeout(() => tryShow(0), 2500);
    })();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [userId, accountCreatedAt]);

  if (!visible || unseen.length === 0 || !userId) return null;

  const markSeen = () => {
    const next = [
      ...new Set([...seenRef.current, ...unseen.map((e) => e.id)]),
    ].slice(-100);
    seenRef.current = next;
    writeLocalSeen(userId, next);
    void writeAccountSeen(userId, next);
    notePopupClosed("whats-new");
    setVisible(false);
  };

  return (
    <section
      aria-label="New since you were here"
      className="mx-auto mt-8 max-w-3xl overflow-hidden rounded-3xl border border-brand-100 bg-white shadow-lift dark:border-ink-700 dark:bg-ink-900"
    >
      <div className="flex items-start gap-3 bg-gradient-to-r from-brand-600 to-teal-600 px-5 py-4 text-white">
        <Sparkles className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-extrabold sm:text-lg">
            New since you were here
          </h2>
          <p className="text-sm text-white/85">
            {unseen.length === 1
              ? "One new thing landed while you were away."
              : `${unseen.length} new things landed while you were away.`}
          </p>
        </div>
        <button
          type="button"
          onClick={markSeen}
          aria-label="Dismiss what's new"
          className="shrink-0 rounded-full p-1.5 transition hover:bg-white/20"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <ul className="divide-y divide-ink-100 dark:divide-ink-800">
        {unseen.map((entry) => (
          <li key={entry.id} className="px-5 py-4">
            <p className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-brand-600">
              {entry.tag}
            </p>
            <h3 className="mt-1 font-extrabold text-ink-900 dark:text-white">
              {entry.title}
            </h3>
            <p className="mt-1 line-clamp-2 text-sm leading-relaxed text-ink-500">
              {entry.body}
            </p>
            <a
              href={entry.href}
              onClick={markSeen}
              className="mt-2 inline-flex items-center gap-1 text-sm font-extrabold text-brand-600 hover:text-brand-700"
            >
              {entry.linkLabel} <ArrowRight className="h-3.5 w-3.5" />
            </a>
          </li>
        ))}
      </ul>
      <div className="flex items-center justify-between px-5 py-3">
        <a
          href="/whats-new"
          onClick={markSeen}
          className="text-sm font-extrabold text-brand-600 hover:text-brand-700"
        >
          See everything that&apos;s new
        </a>
        <button
          type="button"
          onClick={markSeen}
          className="text-sm font-semibold text-ink-400 hover:text-ink-600"
        >
          Got it
        </button>
      </div>
    </section>
  );
}
