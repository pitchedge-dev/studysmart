"use client";
/** Wave 44 — /upgrade-scholar showcase + checkout + parent link +
 *  confirmation. Honest states: checkout/annual/email only claim
 *  what is actually connected. No testimonials (genuine-only). */
import { useCallback, useEffect, useState } from "react";
import { BookOpen, Calculator, Check, Copy, Crown, Mail, QrCode, ShieldCheck, Sparkles, Swords, Trophy } from "lucide-react";
import {
  REPLACED_ILLUSTRATIVE_MONTHLY,
  SCHOLAR_ANNUAL_USD,
  SCHOLAR_BENTO,
  SCHOLAR_MONTHLY_USD,
  SUBSCRIPTIONS_REPLACED,
  scholarPriceLabel,
  type ScholarInterval,
} from "@/lib/scholarUpgrade";
import { getSupabase } from "@/lib/supabase";

type Confirmation = { scholarCode: string | null; subscriptionSaved: boolean; message?: string };

export default function UpgradeScholarClient({ checkoutConfigured = false }: { checkoutConfigured?: boolean }) {
  const [interval, setInterval] = useState<ScholarInterval>("monthly");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [parentToken, setParentToken] = useState<string | null>(null);
  const [parentName, setParentName] = useState<string | null>(null);
  const [parentUrl, setParentUrl] = useState<string | null>(null);
  const [parentQr, setParentQr] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [codeQr, setCodeQr] = useState<string | null>(null);
  const [cancelled, setCancelled] = useState(false);

  const qrFor = useCallback(async (text: string) => {
    const QRCode = (await import("qrcode")).default;
    return QRCode.toDataURL(text, { width: 220, margin: 1 });
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    // Wave 45 aliases: forStudent/studentName alongside Wave 44
    // parent/name. The signed token is still verified server-side;
    // studentName only pre-fills the banner until that returns.
    const parent = params.get("parent") ?? params.get("forStudent");
    const aliasName = params.get("studentName") ?? params.get("name");
    if (parent && aliasName) setParentName(aliasName.slice(0, 60));
    if (parent) {
      setParentToken(parent);
      fetch(`/api/upgrade-scholar/parent-link?parent=${encodeURIComponent(parent)}`)
        .then((r) => r.json())
        .then((d) => { if (d.ok) setParentName(d.name); else setNotice(d.message); })
        .catch(() => setNotice("This parent link could not be checked — ask your student for a fresh one."));
    }
    if (params.get("checkout") === "cancelled") setCancelled(true);
    const sessionId = params.get("session_id");
    if (params.get("checkout") === "success" && sessionId) {
      fetch(`/api/checkout?session_id=${encodeURIComponent(sessionId)}`)
        .then((r) => r.json())
        .then(async (d) => {
          if (d.verified && d.paid) {
            setConfirmation({ scholarCode: d.scholarCode ?? null, subscriptionSaved: Boolean(d.subscriptionSaved), message: d.message });
            if (d.scholarCode) setCodeQr(await qrFor(d.scholarCode));
          } else {
            setNotice(d.message ?? "That checkout could not be confirmed as paid — nothing has been marked as Scholar.");
          }
        })
        .catch(() => setNotice("Payment confirmation could not be checked — try refreshing in a moment."));
    }
  }, [qrFor]);

  async function authHeader(): Promise<Record<string, string>> {
    const sb = getSupabase();
    const { data } = sb ? await sb.auth.getSession() : { data: null };
    const token = data?.session?.access_token;
    return token ? { Authorization: `Bearer ${token}` } : {};
  }

  async function checkout() {
    setBusy(true); setNotice(null);
    try {
      const res = await fetch("/api/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(await authHeader()) },
        body: JSON.stringify({ plan: "scholar", interval, returnTo: "/upgrade-scholar", ...(parentToken ? { parentToken } : {}) }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.url) { window.location.href = data.url; return; }
      setNotice(data.message ?? (res.status === 401 ? "Sign in first — Scholar needs an account to go on. Or use Ask a Parent below." : "Checkout could not be started. Please try again."));
    } catch { setNotice("Checkout could not be started. Please try again."); }
    setBusy(false);
  }

  async function makeParentLink() {
    setBusy(true); setNotice(null);
    try {
      const res = await fetch("/api/upgrade-scholar/parent-link", { method: "POST", headers: await authHeader() });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.url) {
        setParentUrl(data.url);
        setParentQr(await qrFor(data.url));
      } else setNotice(data.message ?? "Sign in first to create a parent link.");
    } catch { setNotice("Parent link could not be created. Please try again."); }
    setBusy(false);
  }

  const checkoutCard = (
    <div className="rounded-3xl border border-amber-300/50 bg-white/10 p-6 shadow-[0_0_50px_rgba(99,102,241,.45)] backdrop-blur-xl">
      <div className="flex items-center justify-between">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-amber-400 to-yellow-300 px-3 py-1 text-[11px] font-extrabold tracking-widest text-amber-950"><Crown className="h-3.5 w-3.5" /> SCHOLAR PASS</span>
        <div className="flex rounded-full bg-white/10 p-1 text-xs font-bold" role="tablist" aria-label="Billing interval">
          {(["monthly", "annual"] as const).map((i) => (
            <button key={i} role="tab" aria-selected={interval === i} onClick={() => setInterval(i)}
              className={`rounded-full px-3 py-1.5 capitalize transition ${interval === i ? "bg-white text-indigo-900" : "text-indigo-100 hover:text-white"}`}>
              {i}{i === "annual" ? " · Save 30%" : ""}
            </button>
          ))}
        </div>
      </div>
      <p className="mt-4 text-4xl font-extrabold text-white">{scholarPriceLabel(interval)}</p>
      <p className="mt-1 text-sm text-indigo-200">
        {interval === "annual" ? `$${SCHOLAR_ANNUAL_USD} billed once a year — about $${(SCHOLAR_ANNUAL_USD / 12).toFixed(2)}/month.` : "Billed monthly. Cancel anytime from your account."}
      </p>
      <button onClick={checkout} disabled={busy}
        className="mt-5 w-full rounded-2xl bg-gradient-to-r from-amber-400 to-yellow-300 px-5 py-3.5 text-sm font-extrabold text-amber-950 shadow-[0_0_28px_rgba(245,197,66,.55)] transition hover:brightness-105 disabled:opacity-60">
        {busy ? "Starting secure checkout…" : `Upgrade to Scholar — ${scholarPriceLabel(interval)}`}
      </button>
      <p className="mt-2 flex items-center justify-center gap-1 text-[11px] text-indigo-200"><ShieldCheck className="h-3.5 w-3.5" /> {checkoutConfigured
        ? "Secure Stripe Checkout · instant activation"
        : "Checkout isn't connected yet — nothing will be charged until Stripe is connected."}</p>
      {!parentToken && (
        <div className="mt-5 border-t border-white/15 pt-4">
          <button onClick={makeParentLink} disabled={busy}
            className="w-full rounded-2xl border border-white/30 bg-white/5 px-5 py-3 text-sm font-bold text-white transition hover:bg-white/10 disabled:opacity-60">
            Ask a Parent to Pay — Copy / Send Link
          </button>
          {parentUrl && (
            <div className="mt-3 space-y-2">
              <div className="flex gap-2">
                <input readOnly value={parentUrl} className="min-w-0 flex-1 rounded-xl bg-indigo-950/60 px-3 py-2 text-xs text-indigo-100" />
                <button onClick={() => { void navigator.clipboard?.writeText(parentUrl); setNotice("Parent link copied — send it to your parent."); }}
                  className="inline-flex items-center gap-1 rounded-xl bg-white px-3 py-2 text-xs font-bold text-indigo-900"><Copy className="h-3.5 w-3.5" /> Copy Link</button>
              </div>
              <div className="flex items-center gap-3">
                <a className="inline-flex items-center gap-1 rounded-xl border border-white/30 px-3 py-2 text-xs font-bold text-white"
                  href={`mailto:?subject=${encodeURIComponent("StudySMART Scholar Pass")}&body=${encodeURIComponent(`Hi! Could you unlock StudySMART Scholar for me? Safe, anti-cheat homework & study tools: ${parentUrl}`)}`}>
                  <Mail className="h-3.5 w-3.5" /> Send via Email
                </a>
                {parentQr && (
                  <span className="inline-flex items-center gap-2 text-xs text-indigo-200">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={parentQr} alt="QR code for parent checkout link" className="h-16 w-16 rounded-lg bg-white p-1" />
                    <span><QrCode className="mb-0.5 inline h-3.5 w-3.5" /> Share QR Code — parent scans to pay</span>
                  </span>
                )}
              </div>
              <p className="text-[11px] text-indigo-300">Email opens your own mail app — StudySMART doesn't send it for you yet. The link expires in 14 days and only unlocks your account.</p>
            </div>
          )}
        </div>
      )}
      {notice && <p className="mt-4 rounded-xl bg-indigo-950/70 px-3 py-2 text-xs leading-relaxed text-amber-200" role="status">{notice}</p>}
      {cancelled && !confirmation && <p className="mt-3 text-xs text-indigo-200">Checkout cancelled — nothing was charged.</p>}
    </div>
  );

  return (
    <main className="min-h-screen bg-[#070b24] font-sans text-white" style={{ fontFamily: "'Plus Jakarta Sans', Inter, system-ui, sans-serif" }}>
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(60rem_40rem_at_20%_-10%,rgba(59,130,246,.45),transparent),radial-gradient(50rem_36rem_at_90%_10%,rgba(99,102,241,.5),transparent),radial-gradient(40rem_30rem_at_50%_110%,rgba(245,197,66,.18),transparent)]" />
      <div className="relative mx-auto max-w-6xl px-5 py-10">
        {parentName && (
          <div className="mb-6 rounded-2xl border border-amber-300/50 bg-amber-400/10 px-5 py-4 text-center text-sm font-semibold text-amber-100">
            You are unlocking StudySMART Scholar Pass for {parentName} — safe, anti-cheat homework &amp; study tools. It activates on their account instantly after checkout; no code to type.
          </div>
        )}
        {confirmation ? (
          <section className="mx-auto max-w-lg rounded-3xl border border-amber-300/60 bg-white/10 p-8 text-center shadow-[0_0_60px_rgba(245,197,66,.35)] backdrop-blur-xl">
            <Trophy className="mx-auto h-12 w-12 text-amber-300" />
            <h1 className="mt-3 text-3xl font-extrabold">Welcome to Scholar! 🎉</h1>
            <p className="mt-2 text-sm text-indigo-200">{confirmation.message ?? "Scholar is active — everything is unlimited."}</p>
            {confirmation.scholarCode ? (
              <>
                <p className="mt-5 text-xs font-bold uppercase tracking-widest text-indigo-300">Your Scholar receipt code</p>
                <p className="mt-1 font-mono text-2xl font-extrabold tracking-wider text-amber-300">{confirmation.scholarCode}</p>
                {codeQr && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={codeQr} alt="QR code for your Scholar receipt code" className="mx-auto mt-4 h-40 w-40 rounded-2xl bg-white p-2" />
                )}
                <p className="mt-3 text-xs text-indigo-300">Keep it as your receipt — Scholar is already on, nothing to type. Stripe emails your payment receipt.</p>
              </>
            ) : (
              <p className="mt-4 text-xs text-indigo-300">Your receipt code will appear on your account once subscription records finish syncing.</p>
            )}
            <a href="/" className="mt-6 inline-block rounded-2xl bg-gradient-to-r from-indigo-500 to-blue-500 px-6 py-3 text-sm font-extrabold shadow-[0_0_24px_rgba(99,102,241,.6)]">Start studying unlimited →</a>
          </section>
        ) : (
          <>
            <header className="grid items-center gap-10 lg:grid-cols-2">
              <div>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-amber-400 to-yellow-300 px-3 py-1 text-[11px] font-extrabold tracking-widest text-amber-950"><Crown className="h-3.5 w-3.5" /> SCHOLAR PASS</span>
                <h1 className="mt-4 text-4xl font-extrabold leading-tight tracking-tight sm:text-5xl">
                  Every tool. <span className="bg-gradient-to-r from-blue-300 via-indigo-300 to-amber-300 bg-clip-text text-transparent">Zero limits.</span>
                </h1>
                <p className="mt-4 max-w-md text-base leading-relaxed text-indigo-200">
                  Unlimited study guides, anti-cheat homework help, 3D Battle Arena, Music Studio and more — one pass for ${SCHOLAR_MONTHLY_USD}/month.
                </p>
                <div className="relative mt-8 hidden h-44 sm:block" aria-hidden>
                  {[
                    { icon: BookOpen, label: "Study Guide · Test Readiness Meter", cls: "left-0 top-0 -rotate-3" },
                    { icon: Swords, label: "Battle Arena · Crystal Vault Heist", cls: "left-40 top-14 rotate-2" },
                    { icon: Calculator, label: "Graphing Calculator · live sliders", cls: "left-10 top-28 rotate-1" },
                  ].map(({ icon: Icon, label, cls }) => (
                    <div key={label} className={`absolute flex items-center gap-2 rounded-2xl border border-white/20 bg-white/10 px-4 py-3 text-xs font-bold shadow-xl backdrop-blur-xl ${cls}`}>
                      <Icon className="h-4 w-4 text-amber-300" /> {label}
                    </div>
                  ))}
                </div>
              </div>
              {checkoutCard}
            </header>

            <section className="mt-14">
              <h2 className="text-2xl font-extrabold tracking-tight">Free vs. Scholar</h2>
              <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {SCHOLAR_BENTO.map((b, i) => (
                  <article key={b.title} className={`rounded-3xl border border-white/15 bg-white/[.07] p-5 backdrop-blur-xl ${i === 0 ? "sm:col-span-2" : ""}`}>
                    <h3 className="flex items-start gap-2 text-sm font-extrabold"><Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />{b.title}</h3>
                    <p className="mt-3 text-xs text-indigo-300"><span className="font-bold text-indigo-100">Free:</span> {b.free}</p>
                    <p className="mt-1.5 flex gap-1.5 text-sm leading-relaxed text-indigo-50"><Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />{b.scholar}</p>
                  </article>
                ))}
                <article className="rounded-3xl border border-amber-300/40 bg-gradient-to-br from-amber-400/15 to-indigo-500/15 p-5 backdrop-blur-xl">
                  <h3 className="text-sm font-extrabold">Subscriptions Replaced</h3>
                  <ul className="mt-3 space-y-1 text-xs text-indigo-200">
                    {SUBSCRIPTIONS_REPLACED.map((s) => <li key={s} className="line-through decoration-amber-300/70">{s}</li>)}
                  </ul>
                  <p className="mt-3 text-sm leading-relaxed">
                    Separate apps can add up to <strong>${REPLACED_ILLUSTRATIVE_MONTHLY}+/month</strong> (illustrative). Scholar replaces them all for <strong className="text-amber-300">${SCHOLAR_MONTHLY_USD}/month</strong>.
                  </p>
                </article>
              </div>
            </section>
            <footer className="mt-12 text-center text-xs text-indigo-300">
              Built by an 8th-grade student founder · Anti-cheat by design — hints teach, never just answer · Cancel anytime
            </footer>
          </>
        )}
      </div>
    </main>
  );
}
