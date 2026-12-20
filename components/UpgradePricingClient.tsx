"use client";
/** Wave 45 Part 2 — /upgrade-pricing: hero, live remaining
 *  allowances (real /api/usage counts, local-record fallback
 *  labelled as such), 3-column Free/Scholar/Family comparison
 *  (11 rows, lib/familyPlan.ts), universal Redeem box, educator
 *  banner. No fake reviews, no invented counts. */
import { useEffect, useState } from "react";
import { Crown, GraduationCap, Users } from "lucide-react";
import { getSupabase } from "@/lib/supabase";
import {
  COMPARISON_ROWS, FAMILY_PRICE_MONTHLY_USD, FAMILY_PRICE_YEARLY_USD,
  remainingAllowances,
} from "@/lib/familyPlan";
import { SCHOLAR_PRICE_MONTHLY, USAGE_STORAGE_KEY, freshUsage, type PlanId, type UsageRecord } from "@/lib/pricing";
import RedeemCodeBox from "@/components/RedeemCodeBox";

type Remaining = { guide: number | null; homework: number | null; arena: number | null; video: number | null; music: number | null };

export default function UpgradePricingClient() {
  const [plan, setPlan] = useState<PlanId | null>(null);
  const [remaining, setRemaining] = useState<Remaining | null>(null);
  const [source, setSource] = useState<"server" | "local" | null>(null);

  useEffect(() => {
    // Local fallback first (labelled), then live server counts.
    try {
      const raw = localStorage.getItem(USAGE_STORAGE_KEY);
      const record = raw ? (JSON.parse(raw) as UsageRecord) : freshUsage();
      const r = remainingAllowances("free", record);
      setRemaining({ guide: r.guides, homework: r.homework, arena: r.arena, video: r.videoPreviews, music: r.musicPreviews });
      setSource("local");
    } catch { /* card stays in loading state */ }
    void (async () => {
      try {
        const sb = getSupabase();
        const { data } = sb ? await sb.auth.getSession() : { data: null };
        const token = data?.session?.access_token;
        if (!token) return;
        const res = await fetch("/api/usage", { headers: { Authorization: `Bearer ${token}` } });
        const body = (await res.json()) as { ok?: boolean; plan?: PlanId; remaining?: Remaining };
        if (body.ok && body.plan && body.remaining) {
          setPlan(body.plan); setRemaining(body.remaining); setSource("server");
        }
      } catch { /* local fallback stands */ }
    })();
  }, []);

  const cell = (v: number | null | undefined, unit: string) =>
    v === null || v === undefined
      ? "Unlimited"
      : `${v} ${v === 1 ? unit.replace(/s$/, "") : unit} left`;

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-10">
      <div className="text-center">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-3 py-1 text-[11px] font-extrabold tracking-widest text-amber-900">
          <Crown className="h-3.5 w-3.5" /> UPGRADE &amp; PRICING
        </span>
        <h1 className="mt-4 text-4xl font-extrabold tracking-tight text-ink-900">
          Unlock Your Full Brainpower — Zero Limits, Zero Cheating Shortcuts
        </h1>
        <p className="mx-auto mt-3 max-w-2xl text-sm text-ink-500">
          Free forever with weekly allowances, Scholar for one learner at
          ${SCHOLAR_PRICE_MONTHLY}/month, or Family for 2 parents + 2 children at
          ${FAMILY_PRICE_MONTHLY_USD}/month (${FAMILY_PRICE_YEARLY_USD}/year).
        </p>
      </div>

      <section aria-label="Your remaining allowances" className="mt-8 rounded-3xl border border-ink-200 bg-white p-5 shadow-soft">
        <h2 className="text-sm font-extrabold text-ink-900">
          {plan && plan !== "free"
            ? `You're on the ${plan[0].toUpperCase()}${plan.slice(1)} plan — everything is unlimited.`
            : "Your Free plan allowances"}
        </h2>
        {remaining ? (
          <ul className="mt-3 grid grid-cols-2 gap-3 text-sm font-semibold text-ink-700 sm:grid-cols-5">
            <li>{cell(remaining.guide, "guides")}<span className="block text-xs font-normal text-ink-400">this week</span></li>
            <li>{cell(remaining.homework, "homework problems")}<span className="block text-xs font-normal text-ink-400">today</span></li>
            <li>{cell(remaining.arena, "arena games")}<span className="block text-xs font-normal text-ink-400">this week</span></li>
            <li>{cell(remaining.video, "video previews")}<span className="block text-xs font-normal text-ink-400">Free plan</span></li>
            <li>{cell(remaining.music, "music previews")}<span className="block text-xs font-normal text-ink-400">Free plan</span></li>
          </ul>
        ) : (
          <p className="mt-2 text-sm text-ink-500">Sign in to see your live allowances.</p>
        )}
        <p className="mt-3 text-xs text-ink-400">
          {source === "server"
            ? "Live counts from your account. Weekly allowances reset every Monday."
            : "Counts from this device — sign in for live account counts. Weekly allowances reset every Monday."}
        </p>
      </section>

      <section aria-label="Plan comparison" className="mt-8 overflow-x-auto rounded-3xl border border-ink-200 bg-white shadow-soft">
        <table className="w-full min-w-[560px] text-left text-sm">
          <thead>
            <tr className="border-b border-ink-100">
              <th className="p-4 font-extrabold text-ink-900">Feature</th>
              <th className="p-4 font-extrabold text-ink-900">Free<br /><span className="text-xs font-semibold text-ink-400">$0 forever</span></th>
              <th className="p-4 font-extrabold text-brand-700">Scholar<br /><span className="text-xs font-semibold text-ink-400">${SCHOLAR_PRICE_MONTHLY}/month</span></th>
              <th className="p-4 font-extrabold text-emerald-700">Family<br /><span className="text-xs font-semibold text-ink-400">${FAMILY_PRICE_MONTHLY_USD}/month · ${FAMILY_PRICE_YEARLY_USD}/year</span></th>
            </tr>
          </thead>
          <tbody>
            {COMPARISON_ROWS.map((row) => (
              <tr key={row.feature} className="border-b border-ink-50 last:border-0">
                <th className="p-4 font-bold text-ink-800">{row.feature}</th>
                <td className="p-4 text-ink-600">{row.free}</td>
                <td className="p-4 font-semibold text-ink-800">{row.scholar}</td>
                <td className="p-4 font-semibold text-ink-800">{row.family}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <div className="mt-8 grid gap-4 sm:grid-cols-2">
        <a href="/upgrade-scholar" className="rounded-3xl bg-gradient-to-r from-indigo-600 to-blue-500 p-5 text-white shadow-soft transition hover:brightness-110">
          <span className="flex items-center gap-2 text-base font-extrabold"><Crown className="h-5 w-5" /> Upgrade to Scholar</span>
          <span className="mt-1 block text-sm text-white/85">Everything unlimited for one learner — ${SCHOLAR_PRICE_MONTHLY}/month.</span>
        </a>
        <a href="/upgrade-family" className="rounded-3xl bg-gradient-to-r from-emerald-600 to-teal-500 p-5 text-white shadow-soft transition hover:brightness-110">
          <span className="flex items-center gap-2 text-base font-extrabold"><Users className="h-5 w-5" /> Upgrade to Family</span>
          <span className="mt-1 block text-sm text-white/85">4 accounts, parent portal &amp; permissions — ${FAMILY_PRICE_MONTHLY_USD}/month.</span>
        </a>
      </div>

      <div className="mt-8"><RedeemCodeBox /></div>

      <a href="/schools-partner" className="mt-8 flex items-center gap-3 rounded-3xl border border-brand-200 bg-brand-50 p-5 transition hover:bg-brand-100">
        <GraduationCap className="h-8 w-8 shrink-0 text-brand-700" />
        <span>
          <span className="block text-sm font-extrabold text-ink-900">Are you an educator or school?</span>
          <span className="block text-sm text-ink-600">See the School plan for classrooms, teachers and admins →</span>
        </span>
      </a>
    </main>
  );
}
