"use client";

import { Sparkles } from "lucide-react";
import {
  FOUNDING_SCHOOLS_LIMIT,
  foundingSlotsRemaining,
  SCHOOL_PRICE_MONTHLY_USD,
  SCHOOL_PRICE_YEARLY_USD,
  SCHOOL_STANDARD_NEXT_YEAR_MONTHLY_USD,
} from "@/lib/school";

/**
 * Founding 10 Schools rate-lock banner.
 *
 * INTEGRATION POINT: Batch 1 owns the For Schools page — drop
 * <FoundingSchoolsBanner foundingCount={n} /> onto it (n = how many
 * schools already hold the lock, from listSchools()). It is also
 * rendered on the VIP redemption screen (components/SchoolPilotRedeem).
 * The count must come from the real schools table, never a hardcoded
 * number — pass foundingCount explicitly; when unknown, omit it and
 * the banner says so instead of inventing a count.
 */
export default function FoundingSchoolsBanner({
  foundingCount,
}: {
  /** Real count of founding-locked schools, or undefined when unknown. */
  foundingCount?: number;
}) {
  const remaining =
    foundingCount === undefined ? null : foundingSlotsRemaining(foundingCount);
  return (
    <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950/40">
      <div className="flex items-start gap-2">
        <Sparkles className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" aria-hidden />
        <div>
          <p className="font-bold text-amber-900 dark:text-amber-100">
            Founding 10 Schools — lock in ${SCHOOL_PRICE_MONTHLY_USD}/mo ($
            {SCHOOL_PRICE_YEARLY_USD.toLocaleString()}/yr) forever
          </p>
          <p className="mt-1 text-sm text-amber-800 dark:text-amber-200">
            The first {FOUNDING_SCHOOLS_LIMIT} schools to join keep the $
            {SCHOOL_PRICE_MONTHLY_USD}/month rate permanently. The standard
            rate rises to ${SCHOOL_STANDARD_NEXT_YEAR_MONTHLY_USD}/month next
            school year.
            {remaining !== null && (
              <>
                {" "}
                {remaining === 0
                  ? "All 10 founding spots are taken."
                  : `${remaining} founding ${remaining === 1 ? "spot" : "spots"} left.`}
              </>
            )}
            {remaining === null &&
              " Founding spots remaining are counted live from registered schools."}
          </p>
        </div>
      </div>
    </div>
  );
}
