"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Check, GraduationCap, Loader2, Sparkles } from "lucide-react";
import {
  PLAN_STORAGE_KEY,
  SCHOOL_CODE_STORAGE_KEY,
  SCHOLAR_PRICE_MONTHLY,
  SCHOOL_FOUNDING_MONTHLY,
  SCHOOL_FOUNDING_YEARLY,
  TIER_LIMITS,
  USAGE_STORAGE_KEY,
  checkLimit,
  freshUsage,
  planLabel,
  rollUsage,
  type PlanId,
  type UsageRecord,
} from "@/lib/pricing";
import { validateSchoolCode } from "@/lib/schoolCodes";

/**
 * Pricing tiers (Dec 1–3 mega-spec, item 15).
 *
 *   Free    — 2 guides/week, 4 homework problems/day, 10 arenas/week
 *   Scholar — $5.99/month, everything unlimited
 *   School  — enter a school code → everything included (pilot schools)
 *
 * Limits are enforced in code (lib/pricing.ts, localStorage buckets)
 * and this panel shows the real remaining counts. Scholar gating is
 * HONEST: there is no payment flow in the app, so the Scholar card
 * says plainly that checkout is not wired up yet and offers a local
 * "tell me when it's ready" flag — it never pretends a payment went
 * through. School codes are validated against the real
 * school_vip_codes table (lib/schoolCodes.ts); a wrong code never
 * unlocks anything.
 */

function loadPlan(): PlanId {
  try {
    const raw = localStorage.getItem(PLAN_STORAGE_KEY);
    if (raw === "scholar" || raw === "school") return raw;
    return "free";
  } catch {
    return "free";
  }
}

function loadUsage(): UsageRecord {
  try {
    const raw = localStorage.getItem(USAGE_STORAGE_KEY);
    if (!raw) return freshUsage();
    const parsed = JSON.parse(raw) as UsageRecord;
    return rollUsage(parsed);
  } catch {
    return freshUsage();
  }
}

export default function PricingTiers() {
  const [plan, setPlan] = useState<PlanId>("free");
  const [usage, setUsage] = useState<UsageRecord>(() => freshUsage());
  const [schoolName, setSchoolName] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [codeStatus, setCodeStatus] = useState<{ ok: boolean; message: string } | null>(null);
  const [codeBusy, setCodeBusy] = useState(false);
  const [scholarReminder, setScholarReminder] = useState(false);

  useEffect(() => {
    setPlan(loadPlan());
    setUsage(loadUsage());
    try {
      const savedCode = localStorage.getItem(SCHOOL_CODE_STORAGE_KEY);
      const savedName = localStorage.getItem("studysmart-school-name-v1");
      if (savedCode && savedName) setSchoolName(savedName);
      setScholarReminder(localStorage.getItem("studysmart-scholar-reminder-v1") === "1");
    } catch {
      // Ignore storage errors — the panel still renders.
    }
  }, []);

  const free = TIER_LIMITS.free;
  const guides = checkLimit(plan, "guide", usage);
  const homework = checkLimit(plan, "homework", usage);
  const arenas = checkLimit(plan, "arena", usage);

  async function submitCode() {
    setCodeStatus(null);
    setCodeBusy(true);
    const result = await validateSchoolCode(code);
    setCodeBusy(false);
    if (!result.ok) {
      setCodeStatus({ ok: false, message: result.reason });
      return;
    }
    try {
      localStorage.setItem(PLAN_STORAGE_KEY, "school");
      localStorage.setItem(SCHOOL_CODE_STORAGE_KEY, result.code);
      localStorage.setItem("studysmart-school-name-v1", result.schoolName);
    } catch {
      // Plan still applies for this session even if storage fails.
    }
    setPlan("school");
    setSchoolName(result.schoolName);
    setCodeStatus({ ok: true, message: `School plan unlocked — welcome, ${result.schoolName}! Everything is included.` });
  }

  function toggleScholarReminder() {
    const next = !scholarReminder;
    setScholarReminder(next);
    try {
      localStorage.setItem("studysmart-scholar-reminder-v1", next ? "1" : "0");
    } catch {
      // Ignore.
    }
  }

  const tierCard = (id: PlanId, title: string, price: string, features: string[], cta: React.ReactNode) => (
    <div
      className={`rounded-2xl border p-5 shadow-sm ${
        plan === id ? "border-brand-500 bg-brand-50/40 ring-1 ring-brand-500" : "border-ink-200 bg-white"
      }`}
    >
      <div className="flex items-center justify-between">
        <h3 className="text-base font-bold tracking-tight text-ink-900">{title}</h3>
        {plan === id && (
          <span className="rounded-full bg-brand-600 px-2.5 py-1 text-[11px] font-bold text-white">Your plan</span>
        )}
      </div>
      <p className="mt-1 text-2xl font-bold tracking-tight text-ink-900">{price}</p>
      <ul className="mt-3 space-y-1.5 text-sm text-ink-700">
        {features.map((f) => (
          <li key={f} className="flex items-start gap-2">
            <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> {f}
          </li>
        ))}
      </ul>
      <div className="mt-4">{cta}</div>
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="card p-4 sm:p-5">
        <p className="text-sm leading-relaxed text-ink-600">
          You&apos;re on <strong>{planLabel(plan)}</strong>
          {schoolName ? ` — ${schoolName}` : ""}.{" "}
          {plan === "free" && (
            <>
              This week you have {guides.remaining ?? 0} of {free.guidesPerWeek} free guides left, {arenas.remaining ?? 0} of{" "}
              {free.arenasPerWeek} arena games left, and {homework.remaining ?? 0} of {free.homeworkPerDay} homework
              problems left today. Limits reset weekly (guides, arenas) and daily (homework).
            </>
          )}
          {plan !== "free" && "Everything is unlimited on your plan."}
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        {tierCard(
          "free",
          "Free",
          "$0",
          ["2 study guides per week", "4 homework problems per day", "10 Battle Arena games per week", "Flashcards + review queue"],
          <p className="text-sm font-semibold text-ink-500">Free forever — no card needed.</p>
        )}
        {tierCard(
          "scholar",
          "Scholar",
          `$${SCHOLAR_PRICE_MONTHLY}/month`,
          ["Unlimited study guides", "Unlimited homework help", "Unlimited Battle Arena games", "Everything in Free"],
          <>
            <p className="text-sm leading-relaxed text-ink-600">
              Checkout isn&apos;t wired up in the app yet — there&apos;s no payment form here, and this button won&apos;t
              charge you anything.
            </p>
            <label className="mt-2 inline-flex cursor-pointer items-center gap-2 text-sm font-semibold text-ink-700">
              <input type="checkbox" checked={scholarReminder} onChange={toggleScholarReminder} className="h-4 w-4 accent-indigo-600" />
              Tell me in the app when Scholar checkout opens
            </label>
            {scholarReminder && (
              <p className="mt-1 text-xs text-ink-500">Saved on this device — you&apos;ll see a note here when checkout is ready.</p>
            )}
          </>
        )}
        {tierCard(
          "school",
          "School",
          `$${SCHOOL_FOUNDING_MONTHLY}/mo`,
          ["Everything in Scholar", "Teacher + classroom tools", "School admin portal", "Founding 10 schools lock $299/mo ($2,999/yr)"],
          <>
            <p className="text-sm leading-relaxed text-ink-600">
              <Sparkles className="mr-1 inline h-4 w-4 text-brand-600" />
              Have a school pilot code? Enter it to unlock everything.
            </p>
            <div className="mt-2 flex gap-2">
              <input
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="e.g. RIVERS-VIP30"
                className="input min-w-0 flex-1"
                aria-label="School pilot code"
              />
              <button type="button" onClick={() => void submitCode()} disabled={codeBusy || !code.trim()} className="btn-primary shrink-0">
                {codeBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <GraduationCap className="h-4 w-4" />}
                {codeBusy ? "Checking…" : "Unlock"}
              </button>
            </div>
            {codeStatus && (
              <p className={`mt-2 text-sm font-medium ${codeStatus.ok ? "text-emerald-700" : "text-rose-700"}`}>{codeStatus.message}</p>
            )}
            <p className="mt-2 text-sm">
              <Link href="/schools" className="font-semibold text-brand-600 hover:underline">
                For Schools — plans, pilot info &amp; pricing →
              </Link>
            </p>
          </>
        )}
      </div>
    </div>
  );
}
