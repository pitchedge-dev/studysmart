"use client";
/** Wave 45 — /upgrade-family showcase + checkout. Emerald teal /
 *  soft cream / deep navy, rounded-3xl, parent-friendly. Hero
 *  video only when the file actually exists (server fs check);
 *  zero testimonials; checkout claims conditional on Stripe
 *  actually being configured. */
import { useEffect, useState } from "react";
import { Check, Heart, ShieldCheck, Sparkles, Users } from "lucide-react";
import {
  FAMILY_AGE_STAGES,
  FAMILY_ANNUAL_USD,
  FAMILY_MONTHLY_USD,
  familyPriceLabel,
  type FamilyInterval,
} from "@/lib/familyUpgrade";
import { getSupabase } from "@/lib/supabase";

export default function UpgradeFamilyClient({
  checkoutConfigured = false,
  hasWalkthroughVideo = false,
}: {
  checkoutConfigured?: boolean;
  hasWalkthroughVideo?: boolean;
}) {
  const [interval, setInterval] = useState<FamilyInterval>("monthly");
  const [stageId, setStageId] = useState(FAMILY_AGE_STAGES[2].id);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [cancelled, setCancelled] = useState(false);
  const stage = FAMILY_AGE_STAGES.find((s) => s.id === stageId) ?? FAMILY_AGE_STAGES[2];

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("checkout") === "cancelled") setCancelled(true);
  }, []);

  async function checkout() {
    setBusy(true); setNotice(null);
    try {
      const sb = getSupabase();
      const { data } = sb ? await sb.auth.getSession() : { data: null };
      const token = data?.session?.access_token;
      const res = await fetch("/api/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ plan: "family", interval }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok && body.url) { window.location.href = body.url; return; }
      setNotice(body.message ?? (res.status === 401
        ? "Sign in first — Family needs an account to go on. Then you'll get 4 seat codes to share."
        : "Checkout could not be started. Please try again."));
    } catch { setNotice("Checkout could not be started. Please try again."); }
    setBusy(false);
  }

  return (
    <main className="min-h-screen bg-[#fffaf0] font-sans text-[#0b1f3a]" style={{ fontFamily: "'Plus Jakarta Sans', Inter, system-ui, sans-serif" }}>
      <div className="mx-auto max-w-6xl px-5 py-10">
        <header className="grid items-center gap-10 lg:grid-cols-2">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-emerald-500 to-teal-400 px-3 py-1 text-[11px] font-extrabold tracking-widest text-white">
              <Heart className="h-3.5 w-3.5" /> FAMILY PLAN
            </span>
            <h1 className="mt-4 text-4xl font-extrabold leading-tight tracking-tight sm:text-5xl">
              One plan for the <span className="bg-gradient-to-r from-emerald-600 to-teal-500 bg-clip-text text-transparent">whole family.</span>
            </h1>
            <p className="mt-4 max-w-md text-base leading-relaxed text-slate-600">
              Everything in Scholar for two students, a Parent Portal for two parents, and age-smart
              safety from kindergarten to college — anti-cheat by design, so homework help teaches
              instead of answering.
            </p>
            <ul className="mt-6 space-y-2.5 text-sm text-slate-700">
              {[
                "Unlimited study guides, homework help, Battle Arena & Music Studio for both students",
                "Parent Portal: activity, per-child permissions, share codes & family quests",
                "Age tiers K–2 → College adapt wording, difficulty and safety per child",
              ].map((line) => (
                <li key={line} className="flex gap-2">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> {line}
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-3xl border border-emerald-200 bg-white p-6 shadow-[0_20px_60px_rgba(13,148,136,.18)]">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-[11px] font-extrabold tracking-widest text-emerald-700 ring-1 ring-emerald-200">
                <Users className="h-3.5 w-3.5" /> 4 ACCOUNTS
              </span>
              <div className="flex rounded-full bg-slate-100 p-1 text-xs font-bold" role="tablist" aria-label="Billing interval">
                {(["monthly", "annual"] as const).map((i) => (
                  <button key={i} role="tab" aria-selected={interval === i} onClick={() => setInterval(i)}
                    className={`rounded-full px-3 py-1.5 capitalize transition ${interval === i ? "bg-[#0b1f3a] text-white" : "text-slate-500 hover:text-slate-800"}`}>
                    {i}{i === "annual" ? " · Save 25%" : ""}
                  </button>
                ))}
              </div>
            </div>
            <p className="mt-4 text-4xl font-extrabold">{familyPriceLabel(interval)}</p>
            <p className="mt-1 text-sm text-slate-500">
              {interval === "annual"
                ? `$${FAMILY_ANNUAL_USD} billed once a year — about $${(FAMILY_ANNUAL_USD / 12).toFixed(2)}/month for 4 accounts.`
                : `$${FAMILY_MONTHLY_USD} billed monthly for 4 accounts. Cancel anytime from your account.`}
            </p>
            <p className="mt-3 text-xs leading-relaxed text-slate-500">
              After checkout you choose Parent or Student, then get 2 parent codes + 2 student
              codes with QR links to share with your family.
            </p>
            <button onClick={checkout} disabled={busy}
              className="mt-5 w-full rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-500 px-5 py-3.5 text-sm font-extrabold text-white shadow-[0_10px_30px_rgba(16,185,129,.4)] transition hover:brightness-105 disabled:opacity-60">
              {busy ? "Starting secure checkout…" : `Upgrade to Family — ${familyPriceLabel(interval)}`}
            </button>
            <p className="mt-2 flex items-center justify-center gap-1 text-center text-[11px] text-slate-500">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0" /> {checkoutConfigured
                ? "Secure Stripe Checkout · instant activation"
                : "Checkout isn't connected yet — nothing will be charged until Stripe is connected."}
            </p>
            {notice && <p className="mt-4 rounded-xl bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-800 ring-1 ring-amber-200" role="status">{notice}</p>}
            {cancelled && <p className="mt-3 text-xs text-slate-500">Checkout cancelled — nothing was charged.</p>}
          </div>
        </header>

        {hasWalkthroughVideo && (
          <section className="mt-12 overflow-hidden rounded-3xl border border-emerald-200 bg-[#0b1f3a] shadow-[0_20px_60px_rgba(11,31,58,.25)]">
            {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
            <video className="aspect-video w-full" controls preload="metadata" src="/family-walkthrough.mp4" />
          </section>
        )}

        <section className="mt-14">
          <h2 className="text-2xl font-extrabold tracking-tight">How it adapts as they grow</h2>
          <p className="mt-1 text-sm text-slate-500">Tap a stage to preview what changes for that age.</p>
          <div className="mt-5 flex flex-wrap gap-2" role="tablist" aria-label="Age stages">
            {FAMILY_AGE_STAGES.map((s) => (
              <button key={s.id} role="tab" aria-selected={stageId === s.id} onClick={() => setStageId(s.id)}
                className={`rounded-full px-4 py-2 text-sm font-extrabold transition ${stageId === s.id
                  ? "bg-gradient-to-r from-emerald-600 to-teal-500 text-white shadow-[0_8px_24px_rgba(16,185,129,.4)]"
                  : "bg-white text-slate-600 ring-1 ring-slate-200 hover:ring-emerald-300"}`}>
                {s.grades}
              </button>
            ))}
          </div>
          <article className="mt-4 rounded-3xl border border-emerald-100 bg-white p-6 shadow-[0_12px_40px_rgba(13,148,136,.12)]">
            <p className="text-[11px] font-extrabold uppercase tracking-widest text-emerald-600">{stage.grades} · {stage.label}</p>
            <h3 className="mt-1 flex items-center gap-2 text-xl font-extrabold">
              <Sparkles className="h-5 w-5 text-teal-500" /> {stage.headline}
            </h3>
            <p className="mt-3 max-w-3xl text-sm leading-relaxed text-slate-600">{stage.body}</p>
            <p className="mt-3 max-w-3xl rounded-2xl bg-[#fffaf0] px-4 py-3 text-sm leading-relaxed text-slate-700 ring-1 ring-amber-100">
              <strong>For parents:</strong> {stage.parentNote}
            </p>
          </article>
        </section>

        <footer className="mt-12 text-center text-xs text-slate-500">
          Built by an 8th-grade student founder · Anti-cheat by design — hints teach, never just answer · Cancel anytime
        </footer>
      </div>
    </main>
  );
}
