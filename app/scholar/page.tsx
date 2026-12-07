"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Check, Copy, GraduationCap, Sparkles } from "lucide-react";
import { authedFetch } from "@/lib/authedFetch";
import { SCHOLAR_PRICE_MONTHLY } from "@/lib/pricing";
import {
  PLAN_MATRIX,
  SCHOLAR_BENEFITS,
} from "@/lib/plans";
import ScholarCheckoutButton from "@/components/ScholarCheckoutButton";

/**
 * /scholar — the Scholar info page (Wave 14 Job 1, Dec 7 2026).
 *
 * The sign-up upsell ("Not part of a school but still want the
 * premium features? Upgrade to Scholar") links here. Everything on
 * this page comes from the plan matrix (lib/plans.ts) — the benefit
 * list is SCHOLAR_BENEFITS and the Free/Scholar comparison is
 * PLAN_MATRIX, so this page can never drift from what the plans
 * actually grant. Scholar is $5.99/month through real Stripe
 * Checkout (ScholarCheckoutButton → POST /api/checkout); while
 * Stripe is not connected the button says so plainly and nothing
 * is charged.
 *
 * Checkout landing (?checkout=success&session_id=…): the session
 * is verified server-side (GET /api/checkout) before any welcome
 * state — the URL params alone never grant Scholar. On a verified
 * paid Scholar checkout the buyer's spare Scholar access code is
 * fetched (GET /api/scholar-code — issued against the
 * Stripe-verified subscription row) and shown on the page, with a
 * copy button. The buyer's own Scholar comes from the
 * subscription itself; the code upgrades ONE more account — share
 * it, or keep it for another account of yours. No email is sent:
 * the sender is not wired, so the code is shown here and stored
 * in the table — never invented, never emailed from nowhere.
 */

export default function ScholarPage() {
  const [notice, setNotice] = useState<{ ok: boolean; message: string } | null>(null);
  const [scholarCode, setScholarCode] = useState<string | null>(null);
  const [codeRedeemed, setCodeRedeemed] = useState(false);
  const [codeBusy, setCodeBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  // Checkout landing (?checkout=success&session_id=… /
  // ?checkout=cancelled). Params are stripped from the URL
  // afterwards so a refresh does not re-verify.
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
      setNotice({
        ok: true,
        message: "Checkout was cancelled — nothing was charged, and you're still on the Free plan.",
      });
      return;
    }
    if (!sessionId) {
      setNotice({
        ok: false,
        message:
          "We couldn't confirm a Scholar payment from that link — nothing has been marked as Scholar. If you completed a payment, try the upgrade again.",
      });
      return;
    }
    let cancelled = false;
    setCodeBusy(true);
    void (async () => {
      try {
        const res = await authedFetch(
          `/api/checkout?session_id=${encodeURIComponent(sessionId)}`
        );
        const data = (await res.json()) as {
          verified?: boolean;
          subscriptionSaved?: boolean;
          plan?: string;
          message?: string;
        };
        if (cancelled) return;
        if (!res.ok || !data.verified || data.plan !== "scholar") {
          setCodeBusy(false);
          setNotice({
            ok: false,
            message:
              typeof data?.message === "string" && data.message
                ? data.message
                : "We couldn't confirm your payment yet — nothing has been marked as Scholar. If you completed a payment, try again in a moment.",
          });
          return;
        }
        setNotice({
          ok: true,
          message:
            data.subscriptionSaved === false
              ? "Welcome to Scholar! Your payment is confirmed with Stripe — your Scholar plan is activating and will show as unlimited shortly."
              : "Welcome to Scholar! Your payment went through — everything is unlimited now.",
        });
        // The buyer's spare Scholar access code — issued against
        // the Stripe-verified subscription row (GET
        // /api/scholar-code). A failure here never takes away the
        // welcome above: the plan itself is already active, and
        // the code can be fetched again from this page's
        // success state on the next visit.
        try {
          const codeRes = await authedFetch("/api/scholar-code");
          const codeData = (await codeRes.json()) as {
            ok?: boolean;
            code?: string;
            redeemed?: boolean;
            message?: string;
          };
          if (cancelled) return;
          if (codeRes.ok && codeData.ok && typeof codeData.code === "string") {
            setScholarCode(codeData.code);
            setCodeRedeemed(codeData.redeemed === true);
          }
        } catch {
          // The plan is active either way — the code fetch is
          // best-effort here; the buyer can re-open this page's
          // checkout state or ask for the code again.
          if (!cancelled) {
            setNotice({
              ok: true,
              message:
                "Welcome to Scholar! Your payment went through — everything is unlimited now. Your Scholar access code couldn't be shown just now; sign in and open this page again to see it.",
            });
          }
        } finally {
          if (!cancelled) setCodeBusy(false);
        }
      } catch {
        if (!cancelled) {
          setCodeBusy(false);
          setNotice({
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

  async function copyCode() {
    if (!scholarCode) return;
    try {
      await navigator.clipboard.writeText(scholarCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard unavailable (permissions / http): the code is
      // still visible on screen to copy by hand.
      setCopied(false);
    }
  }

  const free = PLAN_MATRIX.free;
  const scholar = PLAN_MATRIX.scholar;

  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-10">
      <Link
        href="/"
        className="inline-flex items-center gap-1 text-sm font-semibold text-ink-500 hover:text-brand-600"
      >
        <ArrowLeft className="h-4 w-4" /> Back to StudySMART
      </Link>

      <div className="card mt-4 p-6 text-center shadow-lift sm:p-8">
        <p className="inline-flex items-center gap-1.5 rounded-full bg-brand-100 px-3 py-1 text-xs font-extrabold uppercase tracking-wider text-brand-700">
          <Sparkles className="h-3.5 w-3.5" /> Scholar
        </p>
        <h1 className="mt-3 text-3xl font-extrabold tracking-tight">
          Everything unlimited.
        </h1>
        <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-ink-600">
          Scholar is for learners who are not part of a school but
          still want the premium features — every study guide,
          every homework problem, every Battle Arena game, with no
          weekly or daily caps.
        </p>
        <p className="mt-3 text-3xl font-extrabold tracking-tight">
          ${SCHOLAR_PRICE_MONTHLY}
          <span className="text-base font-semibold text-ink-500">/month</span>
        </p>
        <p className="mt-1 text-xs text-ink-400">
          Billed monthly through Stripe&apos;s secure checkout. Cancel
          anytime from your account.
        </p>
        <div className="mt-5 flex justify-center">
          <ScholarCheckoutButton
            label={`Upgrade to Scholar — $${SCHOLAR_PRICE_MONTHLY}/month`}
            returnTo="/scholar"
          />
        </div>
        {notice && (
          <p
            className={`mx-auto mt-4 max-w-md text-sm font-medium ${
              notice.ok ? "text-emerald-700" : "text-rose-700"
            }`}
          >
            {notice.message}
          </p>
        )}
      </div>

      {/* The buyer's spare Scholar access code, shown only after a
          verified paid checkout. The buyer's own Scholar comes
          from the subscription; this code upgrades ONE more
          account. */}
      {scholarCode && (
        <div className="card mt-4 border-brand-300 bg-brand-50/50 p-6 text-center shadow-lift">
          <h2 className="text-base font-extrabold tracking-tight">
            Your Scholar access code
          </h2>
          <p className="mx-auto mt-1 max-w-md text-sm leading-relaxed text-ink-600">
            {codeRedeemed
              ? "This code has already been used — each code works once. Your own Scholar plan is active from your payment."
              : "Your account already has Scholar from this payment. This code upgrades one more account — share it with a friend, or keep it for another account of yours."}
          </p>
          <div className="mt-3 flex items-center justify-center gap-2">
            <code className="rounded-lg bg-white px-3 py-2 text-base font-extrabold tracking-wider text-ink-900 ring-1 ring-ink-200">
              {scholarCode}
            </code>
            <button
              type="button"
              onClick={() => void copyCode()}
              className="btn-secondary btn-sm"
            >
              <Copy className="h-4 w-4" /> {copied ? "Copied!" : "Copy"}
            </button>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-ink-500">
            Keep it safe — anyone with this code can upgrade one
            account to Scholar. It is not emailed to you.
          </p>
        </div>
      )}
      {codeBusy && !scholarCode && (
        <p className="mt-4 text-center text-sm text-ink-500">
          Getting your Scholar access code…
        </p>
      )}

      <div className="card mt-4 p-6 shadow-lift sm:p-8">
        <h2 className="text-lg font-extrabold tracking-tight">
          Everything Scholar includes
        </h2>
        <ul className="mt-3 space-y-2">
          {SCHOLAR_BENEFITS.map((benefit) => (
            <li key={benefit} className="flex items-start gap-2 text-sm text-ink-700">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
              {benefit}
            </li>
          ))}
        </ul>
      </div>

      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <div className="card p-5">
          <h3 className="text-base font-bold tracking-tight">Free — $0</h3>
          <ul className="mt-3 space-y-1.5 text-sm text-ink-700">
            {free.features.map((f) => (
              <li key={f} className="flex items-start gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> {f}
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs leading-relaxed text-ink-500">
            Free forever — no card needed. No code, no payment.
          </p>
        </div>
        <div className="card border-brand-300 p-5 ring-1 ring-brand-500">
          <h3 className="text-base font-bold tracking-tight">
            Scholar — ${SCHOLAR_PRICE_MONTHLY}/month
          </h3>
          <ul className="mt-3 space-y-1.5 text-sm text-ink-700">
            {scholar.features.map((f) => (
              <li key={f} className="flex items-start gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> {f}
              </li>
            ))}
          </ul>
          <div className="mt-4">
            <ScholarCheckoutButton
              label={`Upgrade to Scholar — $${SCHOLAR_PRICE_MONTHLY}/month`}
              returnTo="/scholar"
            />
          </div>
        </div>
      </div>

      <div className="card mt-4 p-5">
        <h3 className="flex items-center gap-2 text-base font-bold tracking-tight">
          <GraduationCap className="h-5 w-5 text-brand-600" /> Part of a school?
        </h3>
        <p className="mt-1 text-sm leading-relaxed text-ink-600">
          If your school uses StudySMART, you don&apos;t need Scholar —
          enter your school&apos;s code when you sign up and your school
          plan unlocks everything, including teacher and admin tools.
          Already have a Scholar access code? Enter it in your
          account (Your Account → Plan &amp; billing) instead of
          paying.
        </p>
        <p className="mt-2 text-sm">
          <Link href="/schools-partner" className="font-semibold text-brand-600 hover:underline">
            For Schools — plans, pilot info &amp; pricing →
          </Link>
        </p>
      </div>
    </main>
  );
}
