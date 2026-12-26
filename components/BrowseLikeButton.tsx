"use client";
import { useEffect, useState } from "react";
import { formatBrowseCount, toggleLikeState } from "@/lib/browseFeed";
import { getSupabase } from "@/lib/supabase";

/**
 * Wave 78 — heart + real like count on Browse cards (TikTok-style
 * instant feedback, school-safe). Signed-out tap prompts sign-in;
 * counts are real browse_likes rows, starting at honest zero.
 * initialLikes null = counts unavailable (pre-migration): the
 * button still renders but explains instead of faking a number.
 */
export default function BrowseLikeButton({
  guideId,
  initialLikes,
}: {
  guideId: string;
  initialLikes: number | null;
}) {
  const [liked, setLiked] = useState(false);
  const [count, setCount] = useState<number | null>(initialLikes);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Reflect the signed-in user's existing like (own rows via RLS).
  useEffect(() => {
    let alive = true;
    (async () => {
      const sb = getSupabase();
      if (!sb) return;
      const { data } = await sb.auth.getSession();
      const uid = data.session?.user?.id;
      if (!uid || !alive) return;
      const { data: row } = await sb
        .from("browse_likes")
        .select("guide_id")
        .eq("user_id", uid)
        .eq("guide_id", guideId)
        .maybeSingle();
      if (alive && row) setLiked(true);
    })().catch(() => {});
    return () => { alive = false; };
  }, [guideId]);

  async function onTap(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (busy) return;
    setNote(null);
    const sb = getSupabase();
    const session = sb ? (await sb.auth.getSession()).data.session : null;
    if (!session) {
      setNote("Sign in to like");
      return;
    }
    const prev = { liked, count };
    const next = toggleLikeState(liked, count ?? 0);
    setLiked(next.liked);
    setCount(next.count);
    setBusy(true);
    try {
      const res = await fetch("/api/browse/like", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ guideId }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setLiked(prev.liked);
        setCount(prev.count);
        setNote(data?.message ?? "Likes aren't switched on yet");
      } else {
        setLiked(data.liked === true);
        setCount(typeof data.likes === "number" ? data.likes : next.count);
      }
    } catch {
      setLiked(prev.liked);
      setCount(prev.count);
      setNote("Couldn't reach the server — try again");
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="relative inline-flex items-center">
      <button
        type="button"
        onClick={onTap}
        aria-pressed={liked}
        aria-label={liked ? "Unlike" : "Like"}
        className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-extrabold ring-1 ring-inset transition active:scale-95 ${
          liked
            ? "bg-rose-50 text-rose-600 ring-rose-200 dark:bg-rose-950 dark:ring-rose-800"
            : "bg-white text-ink-600 ring-ink-200 hover:text-rose-600 hover:ring-rose-200 dark:bg-ink-900 dark:text-ink-300 dark:ring-ink-700"
        }`}
      >
        <span aria-hidden className={liked ? "scale-110" : ""}>{liked ? "❤️" : "🤍"}</span>
        {count === null ? "Like" : formatBrowseCount(count)}
      </button>
      {note && (
        <span className="absolute -top-8 left-1/2 z-10 -translate-x-1/2 whitespace-nowrap rounded-full bg-ink-900 px-2.5 py-1 text-[11px] font-bold text-white shadow">
          {note}
        </span>
      )}
    </span>
  );
}
