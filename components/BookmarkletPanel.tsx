"use client";

import { useMemo, useState } from "react";
import { Bookmark, Copy, ExternalLink } from "lucide-react";

/**
 * Highlight Any Webpage — "Send to StudySMART" bookmarklet
 * (Batch 3, item 14).
 *
 * A bookmarklet (a bookmark that runs JavaScript) the student drags
 * to their bookmarks bar. On any webpage, highlighting text and
 * clicking it opens StudySMART with the highlighted text ready to
 * turn into flashcards or a popup explainer video. The bookmarklet
 * code is built from the current origin at runtime — no hardcoded
 * URL. Honest limit, stated in the UI: a full Chrome extension
 * needs Web Store publishing, which only the user can do — this
 * bookmarklet is the working version that needs no publishing.
 */
export default function BookmarkletPanel() {
  const [copied, setCopied] = useState(false);
  const origin = typeof window !== "undefined" ? window.location.origin : "https://studysmart-tau.vercel.app";
  const code = useMemo(
    () =>
      `javascript:(function(){var t=window.getSelection?window.getSelection().toString():'';if(!t){alert('Highlight some text on the page first, then click Send to StudySMART.');return;}var u='${origin}/?send='+encodeURIComponent(t)+'&title='+encodeURIComponent(document.title);window.open(u,'_blank');})();`,
    [origin]
  );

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
        Highlight text on any webpage, click the bookmarklet, and it opens StudySMART with that text ready to become
        flashcards or a 30-second explainer video.
      </p>
      <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm font-medium text-ink-700">
        <li>Drag this link to your bookmarks bar:</li>
      </ol>
      <p className="mt-2">
        <a
          href={code}
          onClick={(e) => e.preventDefault()}
          className="inline-flex items-center gap-2 rounded-full bg-brand-600 px-4 py-2 text-sm font-bold text-white"
          title="Drag me to your bookmarks bar"
        >
          <ExternalLink className="h-4 w-4" /> Send to StudySMART
        </a>
      </p>
      <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm font-medium text-ink-700" start={2}>
        <li>On any webpage, highlight the text you want to study.</li>
        <li>Click the bookmark — StudySMART opens with your highlighted text.</li>
        <li>Turn it into flashcards or a popup explainer video from the generator.</li>
      </ol>
      <button type="button" onClick={copyCode} className="btn-secondary mt-3 text-xs">
        <Copy className="h-4 w-4" /> {copied ? "Copied!" : "Copy bookmarklet code"}
      </button>
      <p className="mt-3 text-xs font-medium text-ink-400">
        A full Chrome extension would need Web Store publishing, which only you can do — this bookmarklet works right
        now with no publishing and no install.
      </p>
    </div>
  );
}
