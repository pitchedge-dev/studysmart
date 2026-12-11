"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUp, Bookmark, Copy, ExternalLink, MousePointer2 } from "lucide-react";
import {
  BOOKMARKLET_FALLBACK_ORIGIN,
  buildBookmarkletCode,
  resolveBookmarkletOrigin,
} from "@/lib/bookmarklet";

/**
 * Highlight Any Webpage — "Send to StudySMART" bookmarklet
 * (Wave 15 Job 4 rewrite).
 *
 * The old version only worked when text was highlighted and stuffed
 * the text into a `?send=` query parameter that nothing ever read —
 * so it failed, blanked, and hit URL length limits. The new
 * bookmarklet (lib/bookmarklet.ts) captures the selection, or the
 * article / body text when nothing is highlighted, and sends long
 * captures via window.postMessage to /import instead of a long URL.
 *
 * The code is built from the current origin at runtime — no hardcoded
 * URL. Honest limit, stated in the UI: a full Chrome extension needs
 * Web Store publishing, which only the user can do — this bookmarklet
 * is the working version that needs no publishing.
 */
export default function BookmarkletPanel() {
  const [copied, setCopied] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const guideTimerRef = useRef<number | null>(null);
  // Wave 36 Job C: start from the fallback origin so the first
  // client render matches the server HTML, then swap in THIS
  // site's origin after mount. Reading window.location.origin
  // during render made server (production) and client (preview)
  // disagree, React left the server's production href in place
  // through hydration, and a bookmarklet dragged/copied from
  // preview sent captures to production. The effect re-render
  // patches both the pill href and the copied code to the origin
  // the student is actually on.
  const [origin, setOrigin] = useState(BOOKMARKLET_FALLBACK_ORIGIN);
  useEffect(() => {
    setOrigin(resolveBookmarkletOrigin(window.location.origin));
  }, []);
  const code = useMemo(() => buildBookmarkletCode(origin), [origin]);

  useEffect(() => {
    return () => {
      if (guideTimerRef.current !== null) {
        window.clearTimeout(guideTimerRef.current);
      }
    };
  }, []);

  function openGuide() {
    setShowGuide(true);
    if (guideTimerRef.current !== null) {
      window.clearTimeout(guideTimerRef.current);
    }
    // The guide plays for 10 seconds, then closes itself.
    guideTimerRef.current = window.setTimeout(() => setShowGuide(false), 10000);
  }

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fall back to selecting the code.
    }
  }

  return (
    <div className="card p-4 sm:p-5">
      <p className="flex items-center gap-2 text-base font-extrabold tracking-tight text-ink-900">
        <Bookmark className="h-5 w-5 text-brand-600" /> Send to StudySMART — highlight any webpage
      </p>
      <p className="mt-1 text-sm font-medium text-ink-500">
        Highlight text on any webpage — or click with nothing highlighted
        to grab the whole article — and it opens StudySMART with that text
        ready to become a study guide, flashcards, or a narrated video.
      </p>
      <p className="mt-1 text-xs font-medium text-ink-400">
        It sends captures back to this site ({origin}).
      </p>
      <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm font-medium text-ink-700">
        <li>Drag this pill to your bookmarks bar:</li>
      </ol>
      <p className="mt-2">
        <a
          href={code}
          onClick={(e) => e.preventDefault()}
          className="inline-flex cursor-grab items-center gap-2 rounded-full bg-brand-600 px-4 py-2 text-sm font-bold text-white active:cursor-grabbing"
          title="Drag me to your bookmarks bar"
        >
          <ExternalLink className="h-4 w-4" /> Send to StudySMART
        </a>
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={openGuide} className="btn-secondary btn-sm">
          <MousePointer2 className="h-4 w-4" /> Show me how to drag it
        </button>
        <button type="button" onClick={copyCode} className="btn-secondary btn-sm">
          <Copy className="h-4 w-4" /> {copied ? "Copied!" : "Copy bookmarklet code"}
        </button>
      </div>

      {showGuide && (
        <div className="mt-4 animate-fade-up rounded-2xl border border-brand-200 bg-brand-50/60 p-3">
          {/* Mock browser chrome: the pill below floats up into the
              dashed slot on the mock bookmarks bar, on a loop. */}
          <div className="rounded-xl border border-ink-200 bg-white p-2 shadow-soft">
            <div className="flex items-center gap-1.5 px-1">
              <span className="h-2.5 w-2.5 rounded-full bg-ink-200" />
              <span className="h-2.5 w-2.5 rounded-full bg-ink-200" />
              <span className="h-2.5 w-2.5 rounded-full bg-ink-200" />
              <span className="ml-2 text-[11px] font-bold text-ink-400">Your browser</span>
            </div>
            <div className="mt-2 flex items-center gap-2 rounded-lg bg-ink-100/70 px-2 py-1.5">
              <span className="text-[11px] font-bold text-ink-500">Bookmarks bar</span>
              <span className="rounded-md border border-dashed border-brand-400 bg-brand-50 px-2 py-0.5 text-[11px] font-bold text-brand-700">
                Drop here
              </span>
            </div>
          </div>
          <div className="relative mt-1 flex flex-col items-center">
            <ArrowUp className="h-5 w-5 animate-bounce text-brand-600" aria-hidden />
            <span className="inline-flex animate-bookmarklet-drag items-center gap-2 rounded-full bg-brand-600 px-3 py-1.5 text-xs font-bold text-white">
              <ExternalLink className="h-3.5 w-3.5" /> Send to StudySMART
            </span>
            <p className="mt-1 text-center text-xs font-medium leading-relaxed text-ink-600">
              Press and hold the pill above, drag it up to your bookmarks
              bar, and let go on the bar.
            </p>
          </div>
          {/* 10-second guide clock. */}
          <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-ink-100">
            <div className="h-full animate-bookmarklet-progress rounded-full bg-brand-500" />
          </div>
        </div>
      )}

      <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm font-medium text-ink-700" start={2}>
        <li>On any webpage, highlight the text you want to study — or highlight nothing to send the whole article.</li>
        <li>Click the bookmark — StudySMART opens with your text ready.</li>
        <li>Pick Study Guide, Flashcards, Video, or Homework Help — one click, no pasting.</li>
      </ol>
      <p className="mt-3 text-xs font-medium text-ink-400">
        On a Chromebook where dragging is restricted, use “Copy bookmarklet
        code” instead: make a new bookmark, paste the code as the URL, and
        name it “Send to StudySMART”. A full Chrome extension would need
        Web Store publishing, which only you can do — this bookmarklet
        works right now with no publishing and no install.
      </p>
    </div>
  );
}
