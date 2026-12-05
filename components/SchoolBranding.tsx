"use client";

import { GraduationCap, ShieldCheck } from "lucide-react";
import { isPilotActive, pilotDaysRemaining, type RegisteredSchool } from "@/lib/school";

/**
 * School-branded header for the Custom School Student Version:
 * "StudySMART × [School Name]" + a "School Plan Active" badge.
 * Shown only when the signed-in user matched a registered school
 * domain — never for standard Free/Scholar users.
 *
 * INTEGRATION POINT (Batch 1 owns app/page.tsx — do not edit it here):
 * render <SchoolBranding school={school} /> at the top of the Study Hub
 * when detectSchoolAccess(email, schools).matched is true.
 */
export default function SchoolBranding({ school }: { school: RegisteredSchool }) {
  const pilot = school.pilotActive && school.pilotRedeemedAt
    ? pilotDaysRemaining(school.pilotRedeemedAt)
    : null;
  const pilotOn = school.pilotRedeemedAt ? isPilotActive(school.pilotRedeemedAt) : false;

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-ink-200 bg-white px-4 py-3 shadow-sm dark:border-ink-700 dark:bg-ink-800">
      <GraduationCap className="h-5 w-5 text-indigo-600" aria-hidden />
      <span className="text-base font-bold text-ink-900 dark:text-white">
        StudySMART × {school.name}
      </span>
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-1 text-[11px] font-bold text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200">
        <ShieldCheck className="h-3.5 w-3.5" aria-hidden />
        School Plan Active
      </span>
      {school.foundingLocked && (
        <span className="inline-flex items-center rounded-full bg-amber-100 px-2.5 py-1 text-[11px] font-bold text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">
          Founding School — $299/mo locked
        </span>
      )}
      {pilot !== null && pilotOn && (
        <span className="text-xs font-semibold text-ink-600 dark:text-ink-300">
          Pilot: {pilot} {pilot === 1 ? "day" : "days"} left
        </span>
      )}
      <span className="text-xs text-ink-500 dark:text-ink-400">
        Unlimited access · No paywalls · Synced with your school
      </span>
    </div>
  );
}
