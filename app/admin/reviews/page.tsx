"use client";

import { useCallback, useEffect, useState } from "react";
import { BadgeCheck, Eye, EyeOff, Pin, PinOff, Star } from "lucide-react";
import type { AdminReview } from "@/lib/reviews";

/**
 * /admin/reviews — founder "Reviews & Praise" tab (Wave 38 Job B).
 *
 * Same founder passcode gate as /admin/outreach (the cookie minted
 * by /api/outreach/auth). Lists EVERY review — published, safety-
 * blocked, and hidden — with one-click pin/unpin and hide/unhide
 * through /api/reviews/admin. Pinned reviews win the praise wall;
 * hidden and blocked never show publicly. Nothing is deleted:
 * hiding keeps the audit trail.
 *
 * Honest states: unconfigured passcode, missing service key, and
 * migration 0058 not applied each say so by name instead of
 * showing an empty list as if nobody had reviewed.
 */

type Phase =
  | { kind: "loading" }
  | { kind: "unconfigured" }
  | { kind: "locked" }
  | { kind: "error"; message: string }
  | { kind: "needs_migration" }
  | { kind: "ready"; reviews: AdminReview[] };

const STATUS_LABELS: Record<AdminReview["status"], string> = {
  published: "Published",
  blocked: "Blocked by safety filter",
  hidden: "Hidden by you",
};

export default function AdminReviewsPage() {
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  const [passcode, setPasscode] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const authRes = await fetch("/api/outreach/auth");
      const auth = (await authRes.json().catch(() => ({}))) as {
        configured?: boolean;
        authed?: boolean;
      };
      if (!auth.configured) {
        setPhase({ kind: "unconfigured" });
        return;
      }
      if (!auth.authed) {
        setPhase({ kind: "locked" });
        return;
      }
      const res = await fetch("/api/reviews/admin");
      const data = (await res.json().catch(() => ({}))) as {
        reviews?: AdminReview[];
        needsMigration?: boolean;
        error?: string;
      };
      if (data.needsMigration) {
        setPhase({ kind: "needs_migration" });
        return;
      }
      if (!res.ok || !Array.isArray(data.reviews)) {
        setPhase({
          kind: "error",
          message: data.error ?? "Could not load reviews.",
        });
        return;
      }
      setPhase({ kind: "ready", reviews: data.reviews });
    } catch {
      setPhase({ kind: "error", message: "Could not load reviews." });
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
      if (!res.ok) {
        setNotice("That passcode isn't right.");
        return;
      }
      setPasscode("");
      await load();
    } catch {
      setNotice("Could not check the passcode. Try again.");
    }
  }

  async function act(review: AdminReview, action: "pin" | "unpin" | "hide" | "unhide") {
    setBusyId(review.id);
    setNotice(null);
    try {
      const res = await fetch("/api/reviews/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: review.id, action }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setNotice(data.error ?? "Could not update that review.");
        return;
      }
      await load();
    } catch {
      setNotice("Could not update that review. Try again.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <main className="mx-auto max-w-4xl p-4 sm:p-6">
      <nav aria-label="Founder admin" className="flex flex-wrap gap-2 text-sm font-bold">
        <a href="/admin" className="rounded-full border border-ink-200 px-3 py-1.5 dark:border-ink-700">
          Founder admin
        </a>
        <a href="/admin/outreach" className="rounded-full border border-ink-200 px-3 py-1.5 dark:border-ink-700">
          Outreach
        </a>
        <a href="/admin/ai-lab" className="rounded-full border border-ink-200 px-3 py-1.5 dark:border-ink-700">
          AI Lab
        </a>
        <span aria-current="page" className="rounded-full bg-amber-400 px-3 py-1.5 text-ink-900">
          Reviews &amp; Praise
        </span>
      </nav>

      <h1 className="mt-5 text-2xl font-extrabold tracking-tight text-ink-900 dark:text-white">
        Reviews &amp; Praise
      </h1>
      <p className="mt-1 max-w-2xl text-sm leading-relaxed text-ink-500 dark:text-ink-400">
        Every real review, newest first. Pin the ones that should lead the
        “Praise for StudySMART” wall; hide any that shouldn&apos;t show.
        Safety-blocked reviews never show publicly and can only go live if
        the reviewer edits them.
      </p>

      {notice && (
        <p role="alert" className="mt-3 rounded-xl bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700 dark:bg-rose-950/50 dark:text-rose-300">
          {notice}
        </p>
      )}

      {phase.kind === "loading" && <p className="mt-6 text-sm">Loading…</p>}

      {phase.kind === "unconfigured" && (
        <p className="mt-6 rounded-2xl border border-dashed border-ink-300 p-5 text-sm dark:border-ink-600">
          Founder admin isn&apos;t configured yet — set OUTREACH_PASSCODE in
          the environment, then reload.
        </p>
      )}

      {phase.kind === "locked" && (
        <form
          className="mt-6 max-w-sm space-y-3"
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
            value={passcode}
            onChange={(e) => setPasscode(e.target.value)}
            className="input w-full"
            autoComplete="current-password"
          />
          <button type="submit" className="btn-primary" disabled={!passcode}>
            Unlock
          </button>
        </form>
      )}

      {phase.kind === "needs_migration" && (
        <p className="mt-6 rounded-2xl border border-dashed border-ink-300 p-5 text-sm dark:border-ink-600">
          Reviews aren&apos;t set up yet — apply migration
          0058_reviews.sql in the Supabase SQL editor, then reload. Until
          then the praise wall shows its honest not-ready state.
        </p>
      )}

      {phase.kind === "error" && (
        <p className="mt-6 rounded-2xl border border-dashed border-ink-300 p-5 text-sm dark:border-ink-600">
          {phase.message}
        </p>
      )}

      {phase.kind === "ready" && phase.reviews.length === 0 && (
        <p className="mt-6 rounded-2xl border border-dashed border-ink-300 p-5 text-sm dark:border-ink-600">
          No reviews yet. When real students and teachers leave one, it
          appears here for pinning or hiding.
        </p>
      )}

      {phase.kind === "ready" && phase.reviews.length > 0 && (
        <ul className="mt-6 space-y-3">
          {phase.reviews.map((review) => (
            <li
              key={review.id}
              className="rounded-2xl border border-ink-200 bg-white/70 p-4 backdrop-blur dark:border-ink-700 dark:bg-white/5"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-0.5" aria-label={`${review.rating} out of 5 stars`}>
                  {[1, 2, 3, 4, 5].map((value) => (
                    <Star
                      key={value}
                      aria-hidden
                      className={`h-4 w-4 ${
                        value <= review.rating
                          ? "fill-amber-400 text-amber-400"
                          : "text-ink-300 dark:text-ink-600"
                      }`}
                    />
                  ))}
                </span>
                <span className="text-sm font-bold text-ink-900 dark:text-white">
                  {review.displayName}
                </span>
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-300/70 bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-800 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-200">
                  <BadgeCheck className="h-3 w-3" aria-hidden />
                  {review.roleTag}
                </span>
                {review.schoolName && (
                  <span className="text-xs font-semibold text-ink-500 dark:text-ink-400">
                    {review.schoolName}
                  </span>
                )}
                <span
                  className={`ml-auto rounded-full px-2 py-0.5 text-[11px] font-bold ${
                    review.status === "published"
                      ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200"
                      : review.status === "blocked"
                        ? "bg-rose-100 text-rose-800 dark:bg-rose-900/50 dark:text-rose-200"
                        : "bg-ink-100 text-ink-600 dark:bg-ink-800 dark:text-ink-300"
                  }`}
                >
                  {STATUS_LABELS[review.status]}
                  {review.blockReason ? ` (${review.blockReason})` : ""}
                </span>
                {review.pinned && (
                  <span className="rounded-full bg-amber-400 px-2 py-0.5 text-[11px] font-extrabold text-ink-900">
                    Pinned
                  </span>
                )}
              </div>

              <p className="mt-2 text-sm leading-relaxed text-ink-700 dark:text-ink-200">
                {review.comment ? `“${review.comment}”` : <em>No comment — stars only.</em>}
              </p>
              <p className="mt-1 text-xs text-ink-400">
                {new Date(review.createdAt).toLocaleString()}
                {review.milestone ? ` · prompted by ${review.milestone}` : " · manual link"}
              </p>

              <div className="mt-3 flex flex-wrap gap-2">
                {review.pinned ? (
                  <button
                    type="button"
                    disabled={busyId === review.id}
                    onClick={() => void act(review, "unpin")}
                    className="btn-secondary btn-sm disabled:opacity-50"
                  >
                    <PinOff className="h-4 w-4" /> Unpin
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={busyId === review.id || review.status !== "published"}
                    onClick={() => void act(review, "pin")}
                    className="btn-secondary btn-sm disabled:opacity-50"
                    title={
                      review.status !== "published"
                        ? "Only a published review can be pinned"
                        : undefined
                    }
                  >
                    <Pin className="h-4 w-4" /> Pin
                  </button>
                )}
                {review.status === "hidden" ? (
                  <button
                    type="button"
                    disabled={busyId === review.id}
                    onClick={() => void act(review, "unhide")}
                    className="btn-secondary btn-sm disabled:opacity-50"
                  >
                    <Eye className="h-4 w-4" /> Unhide
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={busyId === review.id || review.status === "blocked"}
                    onClick={() => void act(review, "hide")}
                    className="btn-secondary btn-sm disabled:opacity-50"
                    title={
                      review.status === "blocked"
                        ? "Already never public — blocked by the safety filter"
                        : undefined
                    }
                  >
                    <EyeOff className="h-4 w-4" /> Hide
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
