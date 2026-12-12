"use client";
/** Wave 44 — Upgrade to Scholar popup: frosted glass, indigo/gold
 *  glow, spring entrance. Triggered by dispatchUpgradeModal()
 *  (limit hits + Upgrade badges); session dismissal respected;
 *  never on test surfaces. */
import { useCallback, useEffect, useState } from "react";
import { BookOpen, Calculator, Crown, Sparkles, Swords, X } from "lucide-react";
import {
  SCHOLAR_MONTHLY_USD,
  UPGRADE_DISMISS_KEY,
  UPGRADE_EVENT,
  UPGRADE_MODAL_UNLOCKS,
  shouldShowUpgradeModal,
  triggerHeadline,
  type UpgradeTrigger,
} from "@/lib/scholarUpgrade";

const ICONS = { BookOpen, Calculator, Swords, Sparkles } as const;

export default function UpgradeScholarModal({ isScholarOrSchool }: { isScholarOrSchool: boolean }) {
  const [open, setOpen] = useState(false);
  const [trigger, setTrigger] = useState<UpgradeTrigger | null>(null);

  useEffect(() => {
    const onEvent = (e: Event) => {
      const t = (e as CustomEvent<{ trigger: UpgradeTrigger }>).detail?.trigger ?? "upgrade-badge";
      let dismissed = false;
      try { dismissed = sessionStorage.getItem(UPGRADE_DISMISS_KEY) === "1"; } catch {}
      if (!shouldShowUpgradeModal({ pathname: window.location.pathname, dismissedThisSession: dismissed && t !== "upgrade-badge", isScholarOrSchool })) return;
      setTrigger(t);
      setOpen(true);
    };
    window.addEventListener(UPGRADE_EVENT, onEvent);
    return () => window.removeEventListener(UPGRADE_EVENT, onEvent);
  }, [isScholarOrSchool]);

  const close = useCallback(() => {
    try { sessionStorage.setItem(UPGRADE_DISMISS_KEY, "1"); } catch {}
    setOpen(false);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, close]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[95] flex items-center justify-center bg-indigo-950/50 p-4 backdrop-blur-md" role="dialog" aria-modal="true" aria-label="Upgrade to Scholar" onClick={close}>
      <style>{`@keyframes scholar-spring{0%{transform:scale(.92) translateY(16px);opacity:0}60%{transform:scale(1.02) translateY(-2px);opacity:1}100%{transform:scale(1) translateY(0);opacity:1}}`}</style>
      <div
        className="relative w-full max-w-md rounded-3xl border border-amber-300/60 bg-white/90 p-6 shadow-[0_0_60px_rgba(99,102,241,.45),0_0_24px_rgba(245,197,66,.35)] backdrop-blur-xl"
        style={{ animation: "scholar-spring .45s cubic-bezier(.34,1.56,.64,1) both" }}
        onClick={(e) => e.stopPropagation()}
      >
        <button onClick={close} aria-label="Close" className="absolute right-4 top-4 rounded-full p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><X className="h-5 w-5" /></button>
        <div className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-amber-400 to-yellow-300 px-3 py-1 text-[11px] font-extrabold tracking-widest text-amber-950">
          <Crown className="h-3.5 w-3.5" /> SCHOLAR PASS
        </div>
        <h2 className="mt-3 text-2xl font-extrabold tracking-tight text-slate-900">{triggerHeadline(trigger)}</h2>
        <div className="mt-3 flex items-center gap-2 text-sm font-semibold">
          <span className="rounded-full bg-slate-100 px-3 py-1 text-slate-600">Free Plan</span>
          <span aria-hidden>→</span>
          <span className="rounded-full bg-indigo-600 px-3 py-1 text-white shadow-[0_0_16px_rgba(99,102,241,.6)]">Scholar Plan · ${SCHOLAR_MONTHLY_USD}/mo</span>
        </div>
        <ul className="mt-5 space-y-3">
          {UPGRADE_MODAL_UNLOCKS.map((u) => {
            const Icon = ICONS[u.icon];
            return (
              <li key={u.title} className="flex gap-3">
                <span className="mt-0.5 rounded-xl bg-indigo-50 p-2 text-indigo-600 ring-1 ring-indigo-100"><Icon className="h-5 w-5" /></span>
                <span>
                  <span className="block text-sm font-bold text-slate-900">{u.title}</span>
                  <span className="block text-xs text-slate-500">{u.detail}</span>
                </span>
              </li>
            );
          })}
        </ul>
        <a href="/upgrade-scholar" className="mt-6 block rounded-2xl bg-gradient-to-r from-indigo-600 to-blue-500 px-5 py-3.5 text-center text-sm font-extrabold text-white shadow-[0_0_28px_rgba(99,102,241,.65)] transition hover:brightness-110">
          Explore Full Scholar Benefits &amp; Upgrade →
        </a>
        <button onClick={close} className="mt-3 block w-full text-center text-xs font-semibold text-slate-400 hover:text-slate-600">Maybe later</button>
      </div>
    </div>
  );
}
