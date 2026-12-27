"use client";

import { useEffect, useState } from "react";
import { BadgeCheck, Star } from "lucide-react";
import { getSupabase } from "@/lib/supabase";
import {
  fetchPraise,
  praiseMarqueeMode,
  praiseStateFromFetch,
  type PraiseWallState,
  type PublicReview,
} from "@/lib/reviews";
import LeaveReviewModal from "./LeaveReviewModal";

/**
 * "Praise for StudySMART" (Wave 38 Job B) — the top band of the
 * main footer, mirrored on /schools-partner.
 *
 * Every card and the average badge come from REAL published
 * reviews via /api/reviews (curated in lib/reviews.ts). Until
 * migration 0058 is applied and real users review, this shows an
 * honest empty / not-ready line — never placeholder testimonials,
 * never an invented average.
 *
 * With 3+ featured reviews, desktop is an auto-scrolling marquee
 * (pauses on hover/focus, off for reduced motion — see
 * .praise-marquee in globals.css) and mobile a swipeable snap row.
 * With 1–2 featured reviews the row is static and centered, each
 * review shown exactly once — the marquee loop duplicates its
 * cards, and duplicating a single real review would make it look
 * like many (Wave 43 genuine-review rule). Light + dark via dark:
 * variants.
 */

function GoldStars({ rating }: { rating: number }) {
  return (
    <span
      className="inline-flex items-center gap-0.5"
      aria-label={`${rating} out of 5 stars`}
    >
      {[1, 2, 3, 4, 5].map((value) => (
        <Star
          key={value}
          aria-hidden
          className={`h-4 w-4 ${
            value <= rating
              ? "fill-amber-400 text-amber-400 drop-shadow-[0_0_4px_rgba(251,191,36,0.6)]"
              : "text-ink-300 dark:text-ink-600"
          }`}
        />
      ))}
    </span>
  );
}

function PraiseCard({ review }: { review: PublicReview }) {
  return (
    <figure className="flex w-72 max-w-full shrink-0 snap-start flex-col rounded-2xl border border-amber-200/80 bg-white/60 p-4 shadow-[0_0_18px_rgba(251,191,36,0.18)] backdrop-blur-md transition hover:shadow-[0_0_26px_rgba(251,191,36,0.35)] dark:border-amber-400/25 dark:bg-white/5 sm:w-80">
      <GoldStars rating={review.rating} />
      <blockquote className="mt-2 flex-1 text-sm leading-relaxed text-ink-700 dark:text-ink-100">
        “{review.comment}”
      </blockquote>
      <figcaption className="mt-3">
        <span className="text-sm font-bold text-ink-900 dark:text-white">
          {review.displayName}
        </span>
        <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 rounded-full border border-amber-300/70 bg-amber-50/80 px-2 py-0.5 text-[11px] font-bold text-amber-800 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-200">
            <BadgeCheck className="h-3 w-3" aria-hidden />
            {review.roleTag}
          </span>
          {review.schoolName && (
            <span className="inline-flex items-center rounded-full border border-ink-200 bg-white/70 px-2 py-0.5 text-[11px] font-semibold text-ink-600 dark:border-ink-600 dark:bg-white/5 dark:text-ink-300">
              {review.schoolName}
            </span>
          )}
        </span>
      </figcaption>
    </figure>
  );
}

export default function PraiseForStudySMART({
  className = "",
}: {
  className?: string;
}) {
  const [state, setState] = useState<PraiseWallState>({ kind: "loading" });
  const [reviewOpen, setReviewOpen] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const result = await fetchPraise();
      if (cancelled) return;
      if (result.ok) {
        setState(
          praiseStateFromFetch({
            loading: false,
            featured: result.featured,
            average: result.average,
          })
        );
      } else if ("needsMigration" in result && result.needsMigration) {
        setState(praiseStateFromFetch({ loading: false, needsMigration: true }));
      } else {
        setState(praiseStateFromFetch({ loading: false, error: true }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function openReview() {
    try {
      const session = await getSupabase()?.auth.getSession();
      setUserId(session?.data.session?.user?.id ?? null);
    } catch {
      setUserId(null);
    }
    setReviewOpen(true);
  }

  return (
    <section
      aria-label="Praise for StudySMART"
      className={`rounded-3xl border border-amber-200/60 bg-gradient-to-br from-amber-50/80 via-white/50 to-brand-50/60 p-5 backdrop-blur dark:border-amber-400/20 dark:from-amber-400/10 dark:via-white/5 dark:to-brand-500/10 ${className}`}
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 className="text-xl font-extrabold tracking-tight text-ink-900 dark:text-white">
          Praise for StudySMART
        </h2>
        {state.kind === "ready" && state.average && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300/70 bg-white/70 px-3 py-1 text-sm font-extrabold text-ink-900 shadow-[0_0_14px_rgba(251,191,36,0.35)] backdrop-blur dark:border-amber-400/30 dark:bg-white/10 dark:text-white">
            <Star className="h-4 w-4 fill-amber-400 text-amber-400" aria-hidden />
            {state.average.average.toFixed(1)} / 5{" "}
            <span className="font-semibold text-ink-500 dark:text-ink-300">
              from {state.average.count} verified review
              {state.average.count === 1 ? "" : "s"}
              {state.featured.length < state.average.count
                ? ` · showing ${state.featured.length} with comments`
                : ""}
            </span>
          </span>
        )}
        <button
          type="button"
          onClick={() => void openReview()}
          className="ml-auto inline-flex min-h-11 items-center px-2 text-sm font-semibold text-ink-500 underline decoration-amber-400 decoration-2 underline-offset-4 transition hover:text-ink-800 dark:text-ink-300 dark:hover:text-white"
        >
          Leave a Review
        </button>
      </div>

      {/* overflow-hidden below is load-bearing (Wave 70): three
          w-72 shrink-0 skeletons in a plain flex row are ~900px
          wide; on a phone that expanded the layout viewport to
          933px, flipped every breakpoint to tablet, and pushed
          the fixed bottom nav + calculator off-screen. */}
      {state.kind === "loading" && (
        <div className="mt-4 flex gap-4 overflow-hidden" aria-busy="true" aria-label="Loading reviews">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="h-36 w-72 max-w-full shrink-0 animate-pulse rounded-2xl border border-ink-100 bg-white/50 dark:border-ink-700 dark:bg-white/5"
            />
          ))}
        </div>
      )}

      {(state.kind === "empty" || state.kind === "not_ready") && (
        <p className="mt-3 max-w-2xl text-sm leading-relaxed text-ink-600 dark:text-ink-300">
          {state.kind === "not_ready"
            ? "Reviews aren't set up yet. Once they are, praise from real students, teachers, and school leaders will appear here — verified role tags, no made-up testimonials."
            : "No reviews yet. Praise from real students, teachers, and school leaders will appear here as they leave it — verified role tags, no made-up testimonials. Yours could be first."}
        </p>
      )}

      {state.kind === "error" && (
        <p className="mt-3 text-sm text-ink-500 dark:text-ink-400">
          Reviews couldn&apos;t load just now. Nothing is shown rather than
          anything made up.
        </p>
      )}

      {state.kind === "ready" &&
        praiseMarqueeMode(state.featured.length) === "static" && (
          /* 1–2 real reviews: static centered row, each review
             shown exactly once — never duplicated into a loop. */
          <div className="mt-4 flex flex-wrap justify-center gap-4">
            {state.featured.map((review) => (
              <PraiseCard key={review.id} review={review} />
            ))}
          </div>
        )}

      {state.kind === "ready" &&
        praiseMarqueeMode(state.featured.length) === "marquee" && (
          <div className="praise-marquee -mx-5 mt-4 overflow-x-auto px-5 pb-1 [scrollbar-width:none] md:overflow-hidden [&::-webkit-scrollbar]:hidden">
            <div className="praise-marquee-track flex w-max gap-4 pr-4">
              <div className="flex gap-4">
                {state.featured.map((review) => (
                  <PraiseCard key={review.id} review={review} />
                ))}
              </div>
              {/* Duplicate for the seamless desktop loop (3+ real
                  reviews only); hidden on mobile so the swipe row
                  never repeats a review, and aria-hidden so screen
                  readers hear each review once. The cards contain
                  no focusable elements, so the duplicate can never
                  trap keyboard focus. */}
              <div className="hidden gap-4 md:flex" aria-hidden="true">
                {state.featured.map((review) => (
                  <PraiseCard key={`dup-${review.id}`} review={review} />
                ))}
              </div>
            </div>
          </div>
        )}

      {state.kind === "ready" && state.featured.length === 0 && (
        <p className="mt-3 text-sm text-ink-600 dark:text-ink-300">
          Real reviews are in — the featured praise wall fills as more
          students and teachers share what helped them.
        </p>
      )}

      <LeaveReviewModal
        open={reviewOpen}
        onClose={() => setReviewOpen(false)}
        userId={userId}
      />
    </section>
  );
}
