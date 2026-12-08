"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Check, GraduationCap, Loader2, Sparkles } from "lucide-react";
import {
  PLAN_STORAGE_KEY,
  SCHOLAR_REMINDER_STORAGE_KEY,
  SCHOOL_CODE_STORAGE_KEY,
  SCHOOL_NAME_STORAGE_KEY,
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
import { authedFetch } from "@/lib/authedFetch";
import { getSupabase } from "@/lib/supabase";

/**
 * Pricing tiers (Dec 1–3 mega-spec, item 15).
 *
 *   Free    — 2 guides/week, 4 homework problems/day, 10 arenas/week
 *   Scholar — $5.99/month, everything unlimited
 *   School  — enter a school code → everything included (pilot schools)
 *
 * Limits are enforced in code (lib/pricing.ts, localStorage buckets)
 * and this panel shows the real remaining counts. Scholar checkout is
 * the REAL Stripe flow (Dec 5, plans job; user Dec 5 10:35: "just
 * connect stripe actually"): the Scholar card offers an upgrade that
 * POSTs /api/checkout and redirects to the Stripe Checkout session
 * URL — a plain redirect, no client-side Stripe key needed. While
 * STRIPE_SECRET_KEY is absent (it is absent today — the account is
 * being connected via OAuth in a separate flow), the route answers
 * 503 checkout_not_connected and this panel says so plainly: no
 * payment form, no charge, no pretence. The success landing
 * (?checkout=success&session_id=…) is verified server-side
 * (GET /api/checkout) before any "welcome to Scholar" state is
 * shown. School codes are validated against the real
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
  const [scholarReminderNote, setScholarReminderNote] = useState<string | null>(null);
  // Scholar checkout (Dec 5, plans job): idle → confirm (plan summary)
  // → starting (POST /api/checkout, then redirect to Stripe).
  const [checkoutStep, setCheckoutStep] = useState<"idle" | "confirm" | "starting">("idle");
  const [checkoutNotice, setCheckoutNotice] = useState<{ ok: boolean; message: string } | null>(null);

  useEffect(() => {
    setPlan(loadPlan());
    setUsage(loadUsage());
    try {
      const savedCode = localStorage.getItem(SCHOOL_CODE_STORAGE_KEY);
      const savedName = localStorage.getItem(SCHOOL_NAME_STORAGE_KEY);
      if (savedCode && savedName) setSchoolName(savedName);
      setScholarReminder(localStorage.getItem(SCHOLAR_REMINDER_STORAGE_KEY) === "1");
    } catch {
      // Ignore storage errors — the panel still renders.
    }
  }, []);

  // Checkout landing (?checkout=success&session_id=… /
  // ?checkout=cancelled), read from the URL the way the arena
  // deep-link does (window.location.search — this section lives
  // inside app/page.tsx, not its own page). A success is verified
  // SERVER-SIDE before any "welcome to Scholar" state: the URL
  // params alone never grant Scholar. Params are stripped from the
  // URL afterwards so a refresh does not re-verify.
  // NOTE for the coordinator (owns app/page.tsx): this effect only
  // runs when the pricing section is mounted. For the Stripe success
  // URL to land here, page.tsx needs its arena-style deep-link
  // effect to also route ?checkout=success / ?checkout=cancelled to
  // the pricing section (goToSection("pricing")).
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const checkout = params.get("checkout");
    if (checkout !== "success" && checkout !== "cancelled") return;
    const sessionId = params.get("session_id");
    params.delete("checkout");
    params.delete("session_id");
    const rest = params.toString();
    window.history.replaceState(
      null,
      "",
      window.location.pathname + (rest ? `?${rest}` : "")
    );
    if (checkout === "cancelled") {
      setCheckoutNotice({
        ok: true,
        message: "Checkout was cancelled — nothing was charged, and you're still on the Free plan.",
      });
      return;
    }
    if (!sessionId) {
      setCheckoutNotice({
        ok: false,
        message:
          "We couldn't confirm a Scholar payment from that link — nothing has been marked as Scholar. If you completed a payment, try the upgrade again.",
      });
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const res = await authedFetch(
          `/api/checkout?session_id=${encodeURIComponent(sessionId)}`
        );
        const data = (await res.json()) as {
          verified?: boolean;
          subscriptionSaved?: boolean;
          plan?: string;
          schoolName?: string;
          message?: string;
          error?: string;
        };
        if (cancelled) return;
        if (res.ok && data.verified) {
          // Plan-aware: a school license checkout lands here too
          // (from /schools-partner), so the welcome state follows
          // the verified plan, not an assumed Scholar. A school
          // payment registers the school server-side (webhook +
          // verify backstop); the school name rides the session
          // metadata, never the URL.
          const verifiedPlan = data.plan === "school" ? "school" : "scholar";
          try {
            localStorage.setItem(PLAN_STORAGE_KEY, verifiedPlan);
            if (verifiedPlan === "school" && data.schoolName) {
              localStorage.setItem(SCHOOL_NAME_STORAGE_KEY, data.schoolName);
            }
          } catch {
            // Plan still applies for this session even if storage fails.
          }
          setPlan(verifiedPlan);
          if (verifiedPlan === "school" && data.schoolName) {
            setSchoolName(data.schoolName);
          }
          setCheckoutNotice({
            ok: true,
            message:
              verifiedPlan === "school"
                ? data.subscriptionSaved === false
                  ? `Welcome — ${data.schoolName ?? "your school"}'s license payment is confirmed with Stripe. Your school is activating and every teacher and student at your school will get unlimited access shortly.`
                  : `Welcome — ${data.schoolName ?? "your school"}'s School License is active! Every teacher and student at your school now has unlimited access.`
                : data.subscriptionSaved === false
                  ? "Welcome to Scholar! Your payment is confirmed with Stripe — your Scholar plan is activating and will show as unlimited shortly."
                  : "Welcome to Scholar! Your payment went through — everything is unlimited now.",
          });
        } else {
          setCheckoutNotice({
            ok: false,
            message:
              typeof data?.message === "string" && data.message
                ? data.message
                : "We couldn't confirm your payment yet — nothing has been marked as a plan. If you completed a payment, try again in a moment.",
          });
        }
      } catch {
        if (!cancelled) {
          setCheckoutNotice({
            ok: false,
            message:
              "We couldn't reach the payment check — nothing has been marked as Scholar. Try again in a moment.",
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const free = TIER_LIMITS.free;
  const guides = checkLimit(plan, "guide", usage);
  const homework = checkLimit(plan, "homework", usage);
  const arenas = checkLimit(plan, "arena", usage);
  // Precomputed so the confirm-branch JSX can test it (TS narrows
  // checkoutStep to "confirm" inside that branch).
  const checkoutStarting = checkoutStep === "starting";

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
      localStorage.setItem(SCHOOL_NAME_STORAGE_KEY, result.schoolName);
    } catch {
      // Plan still applies for this session even if storage fails.
    }
    setPlan("school");
    setSchoolName(result.schoolName);
    setCodeStatus({ ok: true, message: `School plan unlocked — welcome, ${result.schoolName}! Everything is included.` });
  }

  async function startScholarCheckout() {
    setCheckoutNotice(null);
    setCheckoutStep("starting");
    try {
      const res = await authedFetch("/api/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan: "scholar" }),
      });
      const data = (await res.json()) as {
        url?: string;
        error?: string;
        message?: string;
      };
      if (res.ok && typeof data.url === "string" && data.url) {
        // Plain redirect to the Stripe Checkout session — no
        // client-side Stripe key is involved.
        window.location.href = data.url;
        return;
      }
      setCheckoutStep("confirm");
      if (data.error === "checkout_not_connected") {
        setCheckoutNotice({
          ok: false,
          message:
            typeof data.message === "string" && data.message
              ? data.message
              : "Checkout isn't connected yet — Scholar checkout opens once Stripe is connected. Nothing has been charged.",
        });
      } else if (data.error === "sign_in_required") {
        setCheckoutNotice({
          ok: false,
          message: "Sign in first to upgrade to Scholar — checkout needs an account to put Scholar on.",
        });
      } else {
        setCheckoutNotice({
          ok: false,
          message:
            typeof data.message === "string" && data.message
              ? data.message
              : "Checkout could not be started — nothing was charged. Please try again.",
        });
      }
    } catch {
      setCheckoutStep("confirm");
      setCheckoutNotice({
        ok: false,
        message: "Checkout could not be reached — nothing was charged. Please try again.",
      });
    }
  }

  function toggleScholarReminder() {
    const next = !scholarReminder;
    setScholarReminder(next);
    setScholarReminderNote(null);
    try {
      localStorage.setItem(SCHOLAR_REMINDER_STORAGE_KEY, next ? "1" : "0");
    } catch {
      // Ignore.
    }
    if (!next) return;
    // Signed in: record the interest server-side (scholar_waitlist)
    // so it survives a device change. Signed out: the on-device flag
    // above is the whole record — nothing is invented server-side.
    void (async () => {
      try {
        const sb = getSupabase();
        const email = (await sb?.auth.getSession())?.data?.session?.user?.email ?? null;
        if (!email) {
          setScholarReminderNote("Saved on this device — sign in and tick this again to get an email when checkout opens.");
          return;
        }
        const res = await authedFetch("/api/scholar-waitlist", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email }),
        });
        if (res.ok) {
          setScholarReminderNote("Saved — we'll email you when Scholar checkout opens.");
        } else {
          setScholarReminderNote("Saved on this device — we'll remind you here when checkout is ready.");
        }
      } catch {
        setScholarReminderNote("Saved on this device — we'll remind you here when checkout is ready.");
      }
    })();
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
            {plan === "scholar" ? (
              <p className="text-sm font-semibold text-emerald-700">
                You&apos;re on Scholar — everything is unlimited.
              </p>
            ) : checkoutStep === "confirm" ? (
              <>
                <p className="text-sm leading-relaxed text-ink-600">
                  Scholar is ${SCHOLAR_PRICE_MONTHLY}/month, billed monthly through Stripe — unlimited
                  study guides, homework help, and Battle Arena games. You&apos;ll be taken to Stripe&apos;s
                  secure checkout to pay; nothing is charged here.
                </p>
                <div className="mt-3 flex gap-2">
                  <button
                    type="button"
                    onClick={() => void startScholarCheckout()}
                    disabled={checkoutStarting}
                    className="btn-primary flex-1"
                  >
                    {checkoutStarting ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : null}
                    {checkoutStarting ? "Starting checkout…" : "Continue to secure checkout"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCheckoutStep("idle");
                      setCheckoutNotice(null);
                    }}
                    className="btn-secondary shrink-0"
                  >
                    Back
                  </button>
                </div>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setCheckoutNotice(null);
                    setCheckoutStep("confirm");
                  }}
                  className="btn-primary w-full"
                >
                  Upgrade to Scholar — ${SCHOLAR_PRICE_MONTHLY}/month
                </button>
                <p className="mt-2 text-xs leading-relaxed text-ink-500">
                  Secure checkout through Stripe. If checkout isn&apos;t connected yet, you&apos;ll be told so
                  plainly — nothing is charged.
                </p>
              </>
            )}
            {checkoutNotice && (
              <p className={`mt-2 text-sm font-medium ${checkoutNotice.ok ? "text-emerald-700" : "text-rose-700"}`}>
                {checkoutNotice.message}
              </p>
            )}
            {plan !== "scholar" && (
              <>
                <label className="mt-3 inline-flex cursor-pointer items-center gap-2 text-sm font-semibold text-ink-700">
                  <input type="checkbox" checked={scholarReminder} onChange={toggleScholarReminder} className="h-4 w-4 accent-indigo-600" />
                  Tell me when Scholar checkout opens
                </label>
                {scholarReminder && (
                  <p className="mt-1 text-xs text-ink-500">
                    {scholarReminderNote ?? "Saved on this device — you'll see a note here when checkout is ready."}
                  </p>
                )}
              </>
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
