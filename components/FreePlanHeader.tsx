"use client";
/** Wave 45 Part 1–2 header chrome for a genuine Free account:
 *  pill "Free Plan • X/2 Guides Left" (click → upgrade modal) +
 *  free-only "Upgrade & Pricing" nav item (crown → /upgrade-pricing).
 *  Rendered by app/page.tsx only when showUpgradeButton is true
 *  (signed-in Free individual learner — hidden for scholar /
 *  family / school; gating pinned in lib/familyPlan.ts tests).
 *  Guides-left is the live server count from /api/usage, falling
 *  back to the local usage record; if neither is readable the
 *  pill says just "Free Plan" — a count is never invented. */
import { useEffect, useState } from "react";
import { Crown } from "lucide-react";
import { getSupabase } from "@/lib/supabase";
import { dispatchUpgradeModal } from "@/lib/scholarUpgrade";
import { freePlanPillLabel, remainingAllowances } from "@/lib/familyPlan";
import { USAGE_STORAGE_KEY, freshUsage, type UsageRecord } from "@/lib/pricing";
import { PENDING_FAMILY_CODE_KEY, redeemCode } from "@/components/RedeemCodeBox";

function localGuidesLeft(): number | null {
  try {
    const raw = localStorage.getItem(USAGE_STORAGE_KEY);
    if (!raw) return remainingAllowances("free", freshUsage()).guides;
    const record = JSON.parse(raw) as UsageRecord;
    return remainingAllowances("free", record).guides;
  } catch { return null; }
}

export default function FreePlanHeader() {
  const [guidesLeft, setGuidesLeft] = useState<number | null>(null);
  const [paid, setPaid] = useState(false);
  useEffect(() => {
    // Bind a pending /connect?code= code now that this Free
    // account is signed in (same server verification).
    void (async () => {
      let pending: string | null = null;
      try { pending = localStorage.getItem(PENDING_FAMILY_CODE_KEY); } catch { /* ignore */ }
      if (!pending) return;
      const result = await redeemCode(pending);
      if (result.ok) {
        try { localStorage.removeItem(PENDING_FAMILY_CODE_KEY); } catch { /* ignore */ }
        if (result.redirect && result.redirect !== "/") window.location.href = result.redirect;
        else window.location.reload();
      }
    })();
    setGuidesLeft(localGuidesLeft());
    void (async () => {
      try {
        const sb = getSupabase();
        const { data } = sb ? await sb.auth.getSession() : { data: null };
        const token = data?.session?.access_token;
        if (!token) return;
        const res = await fetch("/api/usage", { headers: { Authorization: `Bearer ${token}` } });
        const body = (await res.json()) as { ok?: boolean; plan?: string; remaining?: { guide?: number | null } };
        if (body.ok && body.plan && body.plan !== "free") setPaid(true);
        if (body.ok && body.plan === "free" && typeof body.remaining?.guide === "number") {
          setGuidesLeft(body.remaining.guide);
        }
      } catch { /* local fallback already shown */ }
    })();
  }, []);
  if (paid) return null; // server says scholar/family/school
  return (
    <>
      <button
        type="button"
        onClick={() => dispatchUpgradeModal("upgrade-badge")}
        className="hidden rounded-full bg-amber-100 px-2.5 py-1 text-[11px] font-extrabold text-amber-900 ring-1 ring-inset ring-amber-300 transition hover:bg-amber-200 sm:inline-flex"
        aria-label={`${freePlanPillLabel(guidesLeft)} — see upgrade options`}
      >
        {freePlanPillLabel(guidesLeft)}
      </button>
      <a
        href="/upgrade-pricing"
        className="hidden items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-extrabold text-brand-700 ring-1 ring-inset ring-brand-200 transition hover:bg-brand-50 lg:inline-flex"
      >
        <Crown className="h-3.5 w-3.5 text-amber-500" /> Upgrade &amp; Pricing
      </a>
    </>
  );
}
