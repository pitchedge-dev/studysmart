"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Check, GraduationCap, Users } from "lucide-react";
import {
  PILOT_DAYS,
  PILOT_MAX_TEACHERS,
  SCHOOL_PRICE_MONTHLY_USD,
  SCHOOL_PRICE_YEARLY_USD,
  SCHOOL_STANDARD_NEXT_YEAR_MONTHLY_USD,
} from "@/lib/school";
import { listSchools } from "@/lib/schoolSupabase";
import FoundingSchoolsBanner from "@/components/FoundingSchoolsBanner";
import SchoolInvoiceSplit from "@/components/SchoolInvoiceSplit";
import CustomDomainSettings from "@/components/CustomDomainSettings";

/**
 * For Schools page (Dec 1–3 mega-spec, item 16).
 *
 * Describes the School plan: $299/mo ($2,999/yr), Founding 10 rate
 * lock, and the 30-day VIP pilot. The founding-schools count comes
 * from the real schools table (listSchools) — when it cannot be
 * loaded, the banner is rendered without a count and says so instead
 * of inventing a number. The invoice split comes from lib/school.ts
 * (the Dec 4 spec), never typed into this page.
 */
export default function SchoolsPage() {
  const [foundingCount, setFoundingCount] = useState<number | undefined>(undefined);
  const [countKnown, setCountKnown] = useState(false);

  useEffect(() => {
    listSchools()
      .then((schools) => {
        setFoundingCount(schools.filter((s) => s.foundingLocked).length);
        setCountKnown(true);
      })
      .catch(() => {
        // Count unknown — the banner renders without a number and says so.
        setCountKnown(false);
      });
  }, []);

  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      <Link href="/" className="text-sm font-semibold text-brand-600 hover:underline">
        ← Back to Study Hub
      </Link>
      <h1 className="mt-4 flex items-center gap-2 text-3xl font-bold tracking-tight">
        <GraduationCap className="h-7 w-7 text-brand-600" /> StudySMART for Schools
      </h1>
      <p className="mt-2 text-base leading-relaxed text-ink-600">
        Every student at your school gets unlimited study guides, homework help, Battle Arena, flashcards, and the
        teacher + classroom tools — no per-student fees, no paywalls inside the classroom.
      </p>

      <div className="mt-6">
        <FoundingSchoolsBanner foundingCount={countKnown ? foundingCount : undefined} />
      </div>

      <div className="card mt-6 p-6">
        <h2 className="text-xl font-bold tracking-tight">School Plan pricing</h2>
        <p className="mt-2 text-3xl font-bold tracking-tight">
          ${SCHOOL_PRICE_MONTHLY_USD}/month{" "}
          <span className="text-base font-semibold text-ink-500">or ${SCHOOL_PRICE_YEARLY_USD.toLocaleString()}/year</span>
        </p>
        <p className="mt-1 text-sm leading-relaxed text-ink-600">
          The first 10 schools lock the ${SCHOOL_PRICE_MONTHLY_USD}/month rate permanently. After the Founding 10,
          the standard rate is ${SCHOOL_STANDARD_NEXT_YEAR_MONTHLY_USD}/month from next school year.
        </p>
        <ul className="mt-4 space-y-2 text-sm text-ink-700">
          {[
            "Unlimited guides, homework help, arena games, and flashcards for every student",
            "Teacher + classroom tools: assigned tasks, hint-only mode, progress tracker",
            "School admin portal: seats, domains, VIP pilot codes, teacher approval",
            "Study Squads and the Staff Lounge for teachers",
            "School-branded student view (StudySMART × Your School)",
          ].map((f) => (
            <li key={f} className="flex items-start gap-2">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> {f}
            </li>
          ))}
        </ul>
      </div>

      <div className="mt-6">
        <SchoolInvoiceSplit />
        <p className="mt-2 text-xs leading-relaxed text-ink-400">
          Schools can split the ${SCHOOL_PRICE_MONTHLY_USD}/month between departments — Academics and Performing Arts
          each cover half. The split is shown on the invoice; it does not change the total.
        </p>
      </div>

      <div className="card mt-6 p-6">
        <h2 className="flex items-center gap-2 text-xl font-bold tracking-tight">
          <Users className="h-5 w-5 text-brand-600" /> 30-day VIP pilot
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-ink-600">
          Try the School Plan free for {PILOT_DAYS} days with up to {PILOT_MAX_TEACHERS} teachers and their classes.
          Your school admin generates a VIP pilot code (for example SCHOOL-VIP30) and students enter it in the app to
          unlock everything. The {PILOT_DAYS}-day countdown starts on the day the code is redeemed — never before.
        </p>
        <p className="mt-2 text-sm leading-relaxed text-ink-600">
          To start a pilot, a school admin registers the school (name + email domain) — there is no self-serve
          checkout on this page. If your school is already registered, sign in with your school email and you&apos;ll
          land in the school version automatically.
        </p>
        {/* Wave 39 Job B — explicit join intent: this deliberate
            entry point keeps the register / join /
            request-teacher-access flow reachable, while a bare
            direct visit to /school-admin by a student account
            redirects to the Study Hub. */}
        <div className="mt-4 flex flex-wrap gap-3">
          <Link href="/demo" className="btn-primary inline-flex">
            See the 60-second teacher demo →
          </Link>
          <Link href="/school-admin?join=1" className="btn-secondary inline-flex">
            Go to the school admin portal →
          </Link>
        </div>
      </div>

      <div className="mt-6">
        <CustomDomainSettings />
      </div>
    </main>
  );
}
