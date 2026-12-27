"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { forYouScore, formatBrowseCount } from "@/lib/browseFeed";
import { loadPersonalizationLocal } from "@/lib/personalizationStore";
import BrowseLikeButton from "./BrowseLikeButton";

export type ForYouItem = {
  id: string;
  href: string;
  title: string;
  cover: string;
  kind: "guide" | "game";
  subjectLabel: string | null;
  questionCount: number;
  likes: number | null;
  views: number | null;
  publishedMs: number;
};

/**
 * Wave 78 — "For you" shelf: liked/viewed-weighted score boosted by
 * the student's personalization subjects (Wave 66, on-device copy).
 * Horizontal scroll shelf like YouTube; finite, no doomscroll trap.
 */
export default function BrowseForYou({ items }: { items: ForYouItem[] }) {
  const [subjects, setSubjects] = useState<string[]>([]);
  useEffect(() => {
    const p = loadPersonalizationLocal();
    if (p) setSubjects(p.subjects as string[]);
  }, []);
  const ranked = useMemo(() => {
    const now = Date.now();
    const match = (label: string | null) =>
      !!label &&
      subjects.some(
        (s) =>
          label.toLowerCase().includes(s.split(" ")[0].toLowerCase()) ||
          s.toLowerCase().includes(label.split("/")[0].trim().toLowerCase())
      );
    return [...items]
      .map((i) => ({
        i,
        score: forYouScore({
          likes: i.likes,
          views: i.views,
          publishedMs: i.publishedMs,
          subjectMatch: match(i.subjectLabel),
          nowMs: now,
        }),
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 10)
      .map((x) => x.i);
  }, [items, subjects]);

  if (ranked.length === 0) return null;
  return (
    <section aria-label="For you" className="mt-10">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-2xl font-extrabold tracking-tight text-ink-900 dark:text-ink-50">
          {"✨ For you"}
        </h2>
        <span className="text-xs font-medium text-ink-400">
          {subjects.length ? "Your subjects first, then most liked" : "Most liked & viewed"}
        </span>
      </div>
      <ul className="mt-4 flex snap-x gap-4 overflow-x-auto pb-2">
        {ranked.map((i) => (
          <li
            key={i.id}
            className="w-64 shrink-0 snap-start overflow-hidden rounded-3xl border border-ink-100 bg-white shadow-sm dark:border-ink-800 dark:bg-ink-900"
          >
            <Link href={i.href} className="block">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={i.cover} alt={`${i.title} cover`} loading="lazy" className="aspect-[16/9] w-full object-cover" />
              <span className="block p-3.5">
                <span className="line-clamp-2 block font-extrabold leading-snug text-ink-900 dark:text-ink-50">{i.title}</span>
                <span className="mt-1 block text-xs font-medium text-ink-500">
                  {i.kind === "game" ? "⚔️ Game" : "📚 Guide"}
                  {i.subjectLabel ? ` · ${i.subjectLabel}` : ""} · {i.questionCount} questions
                  {i.views !== null ? ` · 👁 ${formatBrowseCount(i.views)}` : ""}
                </span>
              </span>
            </Link>
            <div className="px-3.5 pb-3.5">
              <BrowseLikeButton guideId={i.id} initialLikes={i.likes} />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
