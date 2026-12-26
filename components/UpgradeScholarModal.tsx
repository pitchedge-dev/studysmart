"use client";
/** Wave 44 modal, Wave 45 upgrade: side-by-side Scholar $5.99 /
 *  Family $9.99 cards + expandable code drawer (inline redeem via
 *  POST /api/redeem-code, Worker A). Wave 44 triggers/dismissal
 *  unchanged: dispatchUpgradeModal(), session dismissal, never on
 *  test surfaces. */
import { useCallback, useEffect, useState } from "react";
import { ChevronDown, Crown, Heart, KeyRound, Sparkles, X } from "lucide-react";
import {
  SCHOLAR_MONTHLY_USD,
  UPGRADE_DISMISS_KEY,
  UPGRADE_EVENT,
  UPGRADE_MODAL_UNLOCKS,
  shouldShowUpgradeModal,
  triggerHeadline,
  type UpgradeTrigger,
} from "@/lib/scholarUpgrade";
import { FAMILY_MONTHLY_USD } from "@/lib/familyUpgrade";
import { getSupabase } from "@/lib/supabase";
import { claimAutoPopup, notePopupClosed } from "@/lib/popupCoordinator";

export default function UpgradeScholarModal({ isScholarOrSchool }: { isScholarOrSchool: boolean }) {
  const [open, setOpen] = useState(false);
  const [trigger, setTrigger] = useState<UpgradeTrigger | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [code, setCode] = useState("");
  const [redeemBusy, setRedeemBusy] = useState(false);
  const [redeemMsg, setRedeemMsg] = useState<string | null>(null);

  useEffect(() => {
    const onEvent = (e: Event) => {
      const t = (e as CustomEvent<{ trigger: UpgradeTrigger }>).detail?.trigger ?? "upgrade-badge";
      let dismissed = false;
      try { dismissed = sessionStorage.getItem(UPGRADE_DISMISS_KEY) === "1"; } catch {}
      if (!shouldShowUpgradeModal({ pathname: window.location.pathname, dismissedThisSession: dismissed && t !== "upgrade-badge", isScholarOrSchool })) return;
      // Wave 72: badge tap is user-invoked (exempt, records its
      // slot); limit-hit prompts are automatic and must claim a
      // coordinator slot (5-min spacing, signup grace). The
      // inline limit message still shows if denied.
      const claim = claimAutoPopup("upgrade", {
        userInvoked: t === "upgrade-badge",
        suppressed: document.querySelector('[role="dialog"]') !== null,
      });
      if (!claim.granted) return;
      setTrigger(t);
      setOpen(true);
    };
    window.addEventListener(UPGRADE_EVENT, onEvent);
    return () => window.removeEventListener(UPGRADE_EVENT, onEvent);
  }, [isScholarOrSchool]);

  const close = useCallback(() => {
    try { sessionStorage.setItem(UPGRADE_DISMISS_KEY, "1"); } catch {}
    setOpen(false);
    notePopupClosed("upgrade");
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, close]);

  async function redeem() {
    const trimmed = code.trim();
    if (!trimmed) { setRedeemMsg("Type your code first."); return; }
    setRedeemBusy(true); setRedeemMsg(null);
    try {
      const sb = getSupabase();
      const { data } = sb ? await sb.auth.getSession() : { data: null };
      const token = data?.session?.access_token;
      const res = await fetch("/api/redeem-code", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ code: trimmed }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok && body.ok !== false) {
        setRedeemMsg(body.message ?? "Code applied — welcome!");
        const dest = typeof body.redirectTo === "string" ? body.redirectTo
          : typeof body.redirect === "string" ? body.redirect : null;
        if (dest && dest.startsWith("/")) window.location.href = dest;
      } else if (res.status === 404) {
        setRedeemMsg("Code redeeming isn't connected yet — try again soon. Your code hasn't been used.");
      } else {
        setRedeemMsg(body.message ?? body.error ?? (res.status === 401
          ? "Sign in first so the code can go on your account."
          : "That code couldn't be applied — check it and try again."));
      }
    } catch {
      setRedeemMsg("Code redeeming isn't available right now — your code hasn't been used.");
    }
    setRedeemBusy(false);
  }

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[95] flex items-center justify-center overflow-y-auto bg-indigo-950/50 p-4 backdrop-blur-md" role="dialog" aria-modal="true" aria-label="Upgrade your plan" onClick={close}>
      <style>{`@keyframes scholar-spring{0%{transform:scale(.92) translateY(16px);opacity:0}60%{transform:scale(1.02) translateY(-2px);opacity:1}100%{transform:scale(1) translateY(0);opacity:1}}`}</style>
      <div
        className="relative my-auto w-full max-w-2xl rounded-3xl border border-amber-300/60 bg-white/90 p-6 shadow-[0_0_60px_rgba(99,102,241,.45),0_0_24px_rgba(245,197,66,.35)] backdrop-blur-xl"
        style={{ animation: "scholar-spring .45s cubic-bezier(.34,1.56,.64,1) both" }}
        onClick={(e) => e.stopPropagation()}
      >
        <button onClick={close} aria-label="Close" className="absolute right-4 top-4 rounded-full p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><X className="h-5 w-5" /></button>
        <h2 className="pr-8 text-2xl font-extrabold tracking-tight text-slate-900">{triggerHeadline(trigger)}</h2>
        <p className="mt-1 text-sm text-slate-500">Pick the plan that fits — or redeem a code below.</p>

        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <section className="flex flex-col rounded-3xl border border-indigo-200 bg-gradient-to-b from-indigo-50 to-white p-5">
            <span className="inline-flex w-fit items-center gap-1.5 rounded-full bg-gradient-to-r from-amber-400 to-yellow-300 px-3 py-1 text-[11px] font-extrabold tracking-widest text-amber-950">
              <Crown className="h-3.5 w-3.5" /> SCHOLAR
            </span>
            <p className="mt-3 text-3xl font-extrabold text-slate-900">${SCHOLAR_MONTHLY_USD}<span className="text-sm font-bold text-slate-500">/month</span></p>
            <p className="mt-1 text-xs font-semibold text-slate-500">For one student</p>
            <ul className="mt-3 flex-1 space-y-2">
              {UPGRADE_MODAL_UNLOCKS.map((u) => (
                <li key={u.title} className="flex gap-2 text-xs leading-relaxed text-slate-600">
                  <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-indigo-500" />
                  <span><strong className="text-slate-800">{u.title}</strong> — {u.detail}</span>
                </li>
              ))}
            </ul>
            <a href="/upgrade-scholar" className="mt-4 block rounded-2xl bg-gradient-to-r from-indigo-600 to-blue-500 px-5 py-3 text-center text-sm font-extrabold text-white shadow-[0_0_24px_rgba(99,102,241,.5)] transition hover:brightness-110">
              Upgrade to Scholar →
            </a>
          </section>

          <section className="flex flex-col rounded-3xl border border-emerald-200 bg-gradient-to-b from-emerald-50 to-[#fffaf0] p-5">
            <span className="inline-flex w-fit items-center gap-1.5 rounded-full bg-gradient-to-r from-emerald-500 to-teal-400 px-3 py-1 text-[11px] font-extrabold tracking-widest text-white">
              <Heart className="h-3.5 w-3.5" /> FAMILY
            </span>
            <p className="mt-3 text-3xl font-extrabold text-slate-900">${FAMILY_MONTHLY_USD}<span className="text-sm font-bold text-slate-500">/month</span></p>
            <p className="mt-1 text-xs font-semibold text-slate-500">4 accounts — 2 parents + 2 students</p>
            <ul className="mt-3 flex-1 space-y-2 text-xs leading-relaxed text-slate-600">
              <li className="flex gap-2"><Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" /><span><strong className="text-slate-800">Everything in Scholar</strong> for both students — unlimited guides, homework help, arena &amp; music.</span></li>
              <li className="flex gap-2"><Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" /><span><strong className="text-slate-800">Parent Portal</strong> — see activity, set per-child permissions, share seat codes.</span></li>
              <li className="flex gap-2"><Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" /><span><strong className="text-slate-800">Age-smart from K–2 to College</strong> — wording, difficulty and safety adapt per child.</span></li>
              <li className="flex gap-2"><Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" /><span><strong className="text-slate-800">$89.99/year option</strong> — about $7.50/month for the whole family.</span></li>
            </ul>
            <a href="/upgrade-family" className="mt-4 block rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-500 px-5 py-3 text-center text-sm font-extrabold text-white shadow-[0_0_24px_rgba(16,185,129,.45)] transition hover:brightness-110">
              Upgrade to Family →
            </a>
          </section>
        </div>

        <div className="mt-4 rounded-2xl border border-slate-200 bg-slate-50">
          <button
            onClick={() => setDrawerOpen((v) => !v)}
            aria-expanded={drawerOpen}
            className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-bold text-slate-700"
          >
            <span className="inline-flex items-center gap-2"><KeyRound className="h-4 w-4 text-slate-400" /> Have a School, Parent, or Scholar Code?</span>
            <ChevronDown className={`h-4 w-4 text-slate-400 transition ${drawerOpen ? "rotate-180" : ""}`} />
          </button>
          {drawerOpen && (
            <div className="border-t border-slate-200 px-4 py-3">
              <div className="flex gap-2">
                <input
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") void redeem(); }}
                  placeholder="e.g. FAM-KID-XXXX, SCHOLAR-XXXX-XXXX"
                  aria-label="Access code"
                  className="min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2.5 font-mono text-sm uppercase text-slate-800 placeholder:normal-case placeholder:font-sans"
                />
                <button onClick={() => void redeem()} disabled={redeemBusy}
                  className="shrink-0 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-extrabold text-white transition hover:bg-slate-700 disabled:opacity-60">
                  {redeemBusy ? "Checking…" : "Redeem"}
                </button>
              </div>
              {redeemMsg && <p className="mt-2 text-xs leading-relaxed text-slate-600" role="status">{redeemMsg}</p>}
            </div>
          )}
        </div>

        <button onClick={close} className="mt-3 block w-full text-center text-xs font-semibold text-slate-400 hover:text-slate-600">Maybe later</button>
      </div>
    </div>
  );
}
