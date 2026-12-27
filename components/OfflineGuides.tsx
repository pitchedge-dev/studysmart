"use client";

/**
 * Wave 84 — offline saved guides UI.
 *  - OfflineHost: registers the service worker (production only, so
 *    dev/HMR is never served stale) and shows an honest offline banner.
 *  - OfflineLibrary: lists guides cached on this device, reads them
 *    (guide + flashcards + quiz) with no network, shows storage size,
 *    and can clear the cache. Real cached data only; empty = empty.
 */

import { useCallback, useEffect, useState } from "react";
import ReactMarkdown from "react-markdown";
import { BookOpen, Check, Download, Trash2, WifiOff, X } from "lucide-react";
import { useOnlineStatus } from "@/components/useOnlineStatus";
import {
  clearOfflineGuides,
  extractFlashcards,
  extractQuiz,
  formatOfflineBytes,
  guideMarkdown,
  listOfflineGuides,
  offlineManifest,
  removeOfflineGuide,
  type OfflineGuideEntry,
} from "@/lib/offlineGuides";

export function OfflineHost() {
  const online = useOnlineStatus();
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js").catch(() => {
      /* Offline is an enhancement; failure must never break the app. */
    });
  }, []);
  if (online) return null;
  return (
    <div
      role="status"
      className="fixed inset-x-0 top-0 z-[90] flex items-center justify-center gap-2 bg-ink-900 px-4 py-2 text-center text-sm font-bold text-white"
    >
      <WifiOff className="h-4 w-4 shrink-0" aria-hidden />
      You&apos;re offline — saved guides still work.{" "}
      <a href="/offline" className="underline underline-offset-2">
        Open offline library
      </a>
    </div>
  );
}

function OfflineReader({
  entry,
  onClose,
}: {
  entry: OfflineGuideEntry;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<"guide" | "cards" | "quiz">("guide");
  const [cardIndex, setCardIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [revealed, setRevealed] = useState<Record<number, boolean>>({});
  const cards = extractFlashcards(entry.guide);
  const quiz = extractQuiz(entry);
  const markdown = guideMarkdown(entry.guide);
  const card = cards[cardIndex];

  return (
    <div className="card p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-lg font-extrabold text-ink-900">{entry.title}</h3>
          <p className="text-xs font-medium text-ink-400">
            Saved on this device · {formatOfflineBytes(entry.bytes)}
            {entry.subject ? ` · ${entry.subject}` : ""}
          </p>
        </div>
        <button type="button" onClick={onClose} className="btn-secondary px-3 py-2 text-sm">
          <X className="h-4 w-4" /> Close
        </button>
      </div>
      <div className="mt-4 flex flex-wrap gap-2" role="tablist" aria-label="Offline guide sections">
        {(
          [
            ["guide", "Guide"],
            ["cards", `Flashcards (${cards.length})`],
            ["quiz", `Quiz (${quiz.length})`],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={tab === id ? "btn-primary px-3 py-2 text-sm" : "btn-secondary px-3 py-2 text-sm"}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "guide" &&
        (markdown ? (
          <div className="prose prose-sm mt-4 max-w-none text-ink-800">
            <ReactMarkdown>{markdown}</ReactMarkdown>
          </div>
        ) : (
          <p className="mt-4 text-sm text-ink-500">
            This saved copy has no guide text — open it online once to refresh it.
          </p>
        ))}

      {tab === "cards" &&
        (card ? (
          <div className="mt-4">
            <button
              type="button"
              onClick={() => setFlipped((f) => !f)}
              className="flex min-h-40 w-full items-center justify-center rounded-2xl border border-ink-100 bg-brand-50/60 p-6 text-center text-lg font-bold text-ink-900"
            >
              {flipped ? card.definition : card.term}
            </button>
            <div className="mt-3 flex items-center justify-between">
              <button
                type="button"
                className="btn-secondary px-3 py-2 text-sm"
                disabled={cardIndex === 0}
                onClick={() => { setCardIndex((i) => Math.max(0, i - 1)); setFlipped(false); }}
              >
                Back
              </button>
              <span className="text-xs font-bold text-ink-400">
                {cardIndex + 1} / {cards.length} · tap card to flip
              </span>
              <button
                type="button"
                className="btn-secondary px-3 py-2 text-sm"
                disabled={cardIndex >= cards.length - 1}
                onClick={() => { setCardIndex((i) => Math.min(cards.length - 1, i + 1)); setFlipped(false); }}
              >
                Next
              </button>
            </div>
          </div>
        ) : (
          <p className="mt-4 text-sm text-ink-500">No key terms in this guide, so no flashcards.</p>
        ))}

      {tab === "quiz" &&
        (quiz.length > 0 ? (
          <ol className="mt-4 space-y-4">
            {quiz.map((q, i) => (
              <li key={i} className="rounded-2xl border border-ink-100 p-4">
                <p className="font-bold text-ink-900">{i + 1}. {q.question}</p>
                {revealed[i] ? (
                  <p className="mt-2 text-sm text-ink-700">
                    <span className="font-extrabold text-emerald-700">{q.correctAnswer}</span>
                    {q.explanation ? ` — ${q.explanation}` : ""}
                  </p>
                ) : (
                  <button
                    type="button"
                    className="btn-secondary mt-2 px-3 py-2 text-sm"
                    onClick={() => setRevealed((r) => ({ ...r, [i]: true }))}
                  >
                    Show answer
                  </button>
                )}
              </li>
            ))}
          </ol>
        ) : (
          <p className="mt-4 text-sm text-ink-500">No quiz questions in this saved copy.</p>
        ))}
    </div>
  );
}

export function OfflineLibrary({ compact = false }: { compact?: boolean }) {
  const online = useOnlineStatus();
  const [entries, setEntries] = useState<OfflineGuideEntry[] | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setEntries(await listOfflineGuides());
      setError(null);
    } catch {
      setEntries([]);
      setError("Offline storage is not available in this browser.");
    }
  }, []);

  useEffect(() => {
    void refresh();
    const onChange = () => void refresh();
    window.addEventListener("studysmart-offline-changed", onChange);
    return () => window.removeEventListener("studysmart-offline-changed", onChange);
  }, [refresh]);

  const manifest = offlineManifest(entries ?? []);
  const open = entries?.find((e) => e.id === openId) ?? null;

  return (
    <section aria-label="Offline library" className={compact ? "" : "mx-auto max-w-4xl px-4 py-8 sm:px-6"}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-extrabold text-ink-900">
            <Download className="h-5 w-5 text-brand-600" aria-hidden /> Offline library
          </h2>
          <p className="mt-1 text-sm text-ink-500">
            {entries === null
              ? "Checking this device…"
              : manifest.count === 0
                ? "Nothing saved on this device yet. Tap “Save offline” on a saved guide, or just open one — recent guides are kept here automatically."
                : `${manifest.count} guide${manifest.count === 1 ? "" : "s"} on this device · ${formatOfflineBytes(manifest.totalBytes)} · ${manifest.explicitCount} saved by you, ${manifest.recentCount} recent`}
            {!online && manifest.count > 0 ? " · You're offline — these still open." : ""}
          </p>
        </div>
        {manifest.count > 0 &&
          (confirmClear ? (
            <span className="flex gap-2">
              <button
                type="button"
                className="btn-primary px-3 py-2 text-sm"
                onClick={async () => {
                  await clearOfflineGuides().catch(() => undefined);
                  setConfirmClear(false);
                  setOpenId(null);
                  await refresh();
                }}
              >
                Yes, clear all
              </button>
              <button type="button" className="btn-secondary px-3 py-2 text-sm" onClick={() => setConfirmClear(false)}>
                Keep
              </button>
            </span>
          ) : (
            <button type="button" className="btn-secondary px-3 py-2 text-sm" onClick={() => setConfirmClear(true)}>
              <Trash2 className="h-4 w-4" /> Clear offline cache
            </button>
          ))}
      </div>

      {error && <p className="mt-3 text-sm font-bold text-red-600">{error}</p>}

      {open ? (
        <div className="mt-4">
          <OfflineReader entry={open} onClose={() => setOpenId(null)} />
        </div>
      ) : (
        entries !== null &&
        entries.length > 0 && (
          <ul className="mt-4 grid gap-3 sm:grid-cols-2">
            {entries.map((entry) => (
              <li key={entry.id} className="card flex flex-col gap-2 p-4">
                <p className="font-extrabold text-ink-900">{entry.title}</p>
                <p className="text-xs font-medium text-ink-400">
                  {entry.source === "explicit" ? "Saved offline by you" : "Recently opened"} ·{" "}
                  {formatOfflineBytes(entry.bytes)}
                  {entry.subject ? ` · ${entry.subject}` : ""}
                </p>
                <div className="mt-auto flex gap-2">
                  <button type="button" className="btn-primary px-3 py-2 text-sm" onClick={() => setOpenId(entry.id)}>
                    <BookOpen className="h-4 w-4" /> Read offline
                  </button>
                  <button
                    type="button"
                    className="btn-secondary px-3 py-2 text-sm"
                    aria-label={`Remove ${entry.title} from offline library`}
                    onClick={async () => {
                      await removeOfflineGuide(entry.id).catch(() => undefined);
                      await refresh();
                    }}
                  >
                    <Trash2 className="h-4 w-4" /> Remove
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )
      )}
      {manifest.count > 0 && !open && (
        <p className="mt-3 flex items-center gap-1.5 text-xs font-medium text-ink-400">
          <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden />
          Guide text, flashcards and quiz work with no connection. AI features need internet.
        </p>
      )}
    </section>
  );
}
