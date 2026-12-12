"use client";
/** Wave 45 — Family post-payment role selector + seat codes.
 *  Verifies the Stripe session server-side (GET /api/checkout)
 *  before showing anything; role claim is server-validated
 *  (POST /api/upgrade-family/claim), then the 4 codes + QR deep
 *  links /connect?code= are shown for sharing. */
import { useCallback, useEffect, useState } from "react";
import { Copy, GraduationCap, Heart, Trophy, Users } from "lucide-react";
import { familyConnectUrl, familySeatCodes, type FamilyGroupRow, type FamilyRole } from "@/lib/familyCodes";
import { getSupabase } from "@/lib/supabase";

type Phase = "checking" | "unpaid" | "choose" | "done";

export default function UpgradeFamilySuccessClient() {
  const [phase, setPhase] = useState<Phase>("checking");
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [group, setGroup] = useState<FamilyGroupRow | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [role, setRole] = useState<FamilyRole | null>(null);
  const [redirectTo, setRedirectTo] = useState<string>("/");
  const [qrs, setQrs] = useState<Record<string, string>>({});

  const makeQrs = useCallback(async (g: FamilyGroupRow) => {
    try {
      const QRCode = (await import("qrcode")).default;
      const entries = await Promise.all(
        familySeatCodes(g).map(async (s) => [
          s.code,
          await QRCode.toDataURL(familyConnectUrl(window.location.origin, s.code), { width: 180, margin: 1 }),
        ] as const)
      );
      setQrs(Object.fromEntries(entries));
    } catch { /* codes still shown as text */ }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const sid = params.get("session_id");
    setSessionId(sid);
    if (!sid) {
      setPhase("unpaid");
      setNotice("No checkout session found — if you just paid, use the link Stripe sent you back with.");
      return;
    }
    fetch(`/api/checkout?session_id=${encodeURIComponent(sid)}`)
      .then((r) => r.json())
      .then((d) => {
        if (d.verified && d.paid && d.plan === "family") {
          if (d.group) { setGroup(d.group as FamilyGroupRow); void makeQrs(d.group as FamilyGroupRow); }
          setNotice(d.groupReady ? null : d.message ?? null);
          setPhase("choose");
        } else {
          setPhase("unpaid");
          setNotice(d.message ?? "That checkout could not be confirmed as paid — no family plan was activated.");
        }
      })
      .catch(() => {
        setPhase("unpaid");
        setNotice("Payment confirmation could not be checked — try refreshing in a moment.");
      });
  }, [makeQrs]);

  async function claim(chosen: FamilyRole) {
    if (!sessionId) return;
    setBusy(true); setNotice(null);
    try {
      const sb = getSupabase();
      const { data } = sb ? await sb.auth.getSession() : { data: null };
      const token = data?.session?.access_token;
      const res = await fetch("/api/upgrade-family/claim", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ session_id: sessionId, role: chosen }),
      });
      const body = await res.json().catch(() => ({}));
      if (body.group) { setGroup(body.group as FamilyGroupRow); void makeQrs(body.group as FamilyGroupRow); }
      if (res.ok && body.ok) {
        setRole(chosen);
        setRedirectTo(typeof body.redirectTo === "string" ? body.redirectTo : "/");
        setNotice(body.message ?? null);
        setPhase("done");
      } else {
        setNotice(body.message ?? (res.status === 401
          ? "Sign in first so your seat can go on your account, then tap your role again."
          : "That seat couldn't be claimed — try again in a moment."));
      }
    } catch { setNotice("That seat couldn't be claimed — try again in a moment."); }
    setBusy(false);
  }

  const codesGrid = group && (
    <section className="mt-8">
      <h2 className="flex items-center justify-center gap-2 text-lg font-extrabold text-[#0b1f3a]">
        <Users className="h-5 w-5 text-emerald-600" /> Your 4 family codes
      </h2>
      <p className="mt-1 text-center text-xs text-slate-500">
        Share each code (or its QR) with that person — scanning opens the join page with the code filled in.
      </p>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        {familySeatCodes(group).map((s) => (
          <article key={s.code} className="rounded-3xl border border-emerald-100 bg-white p-5 text-center shadow-[0_12px_40px_rgba(13,148,136,.12)]">
            <p className="text-[11px] font-extrabold uppercase tracking-widest text-emerald-600">{s.label}</p>
            <p className="mt-1 font-mono text-xl font-extrabold tracking-wider text-[#0b1f3a]">{s.code}</p>
            {qrs[s.code] && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={qrs[s.code]} alt={`QR code to join as ${s.label}`} className="mx-auto mt-3 h-32 w-32 rounded-2xl bg-white p-1 ring-1 ring-slate-100" />
            )}
            <button
              onClick={() => { void navigator.clipboard?.writeText(familyConnectUrl(window.location.origin, s.code)); setNotice(`${s.label} join link copied.`); }}
              className="mt-3 inline-flex items-center gap-1 rounded-xl bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-700 ring-1 ring-emerald-200 hover:bg-emerald-100"
            >
              <Copy className="h-3.5 w-3.5" /> Copy join link
            </button>
          </article>
        ))}
      </div>
      {group.referral_code && (
        <p className="mt-5 rounded-2xl bg-[#fffaf0] px-4 py-3 text-center text-sm text-slate-700 ring-1 ring-amber-100">
          Give another family <strong>10% off</strong> with your referral code{" "}
          <strong className="font-mono">{group.referral_code}</strong> — they enter it at Family checkout.
        </p>
      )}
    </section>
  );

  return (
    <main className="min-h-screen bg-[#fffaf0] font-sans text-[#0b1f3a]" style={{ fontFamily: "'Plus Jakarta Sans', Inter, system-ui, sans-serif" }}>
      <div className="mx-auto max-w-3xl px-5 py-12">
        <section className="rounded-3xl border border-emerald-200 bg-white p-8 text-center shadow-[0_20px_60px_rgba(13,148,136,.18)]">
          <Trophy className="mx-auto h-12 w-12 text-emerald-500" />
          <h1 className="mt-3 text-3xl font-extrabold">
            {phase === "done" ? "Welcome to Family! 🎉" : phase === "choose" ? "Payment confirmed — who are you?" : "Family checkout"}
          </h1>
          {phase === "checking" && <p className="mt-2 text-sm text-slate-500">Confirming your payment with Stripe…</p>}
          {notice && <p className="mx-auto mt-3 max-w-lg rounded-xl bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-800 ring-1 ring-amber-200" role="status">{notice}</p>}

          {phase === "choose" && (
            <div className="mt-6 grid gap-4 sm:grid-cols-2">
              <button onClick={() => void claim("parent")} disabled={busy}
                className="rounded-3xl border-2 border-emerald-200 bg-emerald-50 p-6 text-left transition hover:border-emerald-400 disabled:opacity-60">
                <Heart className="h-8 w-8 text-emerald-600" />
                <span className="mt-2 block text-lg font-extrabold">I am a Parent</span>
                <span className="mt-1 block text-sm leading-relaxed text-slate-600">
                  Claims Parent seat 1 on this account and opens the Parent Portal.
                </span>
              </button>
              <button onClick={() => void claim("student")} disabled={busy}
                className="rounded-3xl border-2 border-teal-200 bg-teal-50 p-6 text-left transition hover:border-teal-400 disabled:opacity-60">
                <GraduationCap className="h-8 w-8 text-teal-600" />
                <span className="mt-2 block text-lg font-extrabold">I am a Student</span>
                <span className="mt-1 block text-sm leading-relaxed text-slate-600">
                  Claims Student seat 1 on this account — everything unlimited.
                </span>
              </button>
            </div>
          )}

          {phase === "done" && (
            <a href={redirectTo} className="mt-6 inline-block rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-500 px-6 py-3 text-sm font-extrabold text-white shadow-[0_10px_30px_rgba(16,185,129,.4)]">
              {role === "parent" ? "Open the Parent Portal →" : "Start studying unlimited →"}
            </a>
          )}
          {phase === "unpaid" && (
            <a href="/upgrade-family" className="mt-6 inline-block rounded-2xl bg-[#0b1f3a] px-6 py-3 text-sm font-extrabold text-white">
              Back to Family plan
            </a>
          )}
        </section>
        {(phase === "choose" || phase === "done") && codesGrid}
      </div>
    </main>
  );
}
