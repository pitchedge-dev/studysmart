"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { authedFetch } from "@/lib/authedFetch";
import { SCHOLAR_PRICE_MONTHLY } from "@/lib/pricing";

/**
 * Shared Scholar upgrade button (Dec 5, plans job; full Stripe spec
 * Dec 5 10:50). One tap → POST /api/checkout { plan: "scholar" } →
 * redirect to the Stripe Checkout session URL. While Stripe is not
 * connected the route answers 503 and the button says so plainly
 * instead of pretending anything happened. Used wherever an upgrade
 * CTA belongs — Profile settings (Your Account modal), Free-limit
 * banners, the pricing page — so every upgrade path is the same real
 * checkout, never a dead button.
 */
export default function ScholarCheckoutButton({
  label,
  className,
  returnTo,
}: {
  label?: string;
  className?: string;
  /** Same-site path to land back on after checkout (default "/"). */
  returnTo?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  async function start() {
    if (busy) return;
    setNotice(null);
    setBusy(true);
    try {
      const res = await authedFetch("/api/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan: "scholar", ...(returnTo ? { returnTo } : {}) }),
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
      setBusy(false);
      if (data.error === "checkout_not_connected") {
        setNotice(
          typeof data.message === "string" && data.message
            ? data.message
            : "Checkout isn't connected yet — nothing has been charged."
        );
      } else if (data.error === "sign_in_required") {
        setNotice("Sign in first to upgrade to Scholar.");
      } else {
        setNotice(
          typeof data.message === "string" && data.message
            ? data.message
            : "Checkout could not be started — nothing was charged. Please try again."
        );
      }
    } catch {
      setBusy(false);
      setNotice("Checkout could not be reached — nothing was charged. Please try again.");
    }
  }

  return (
    <span className="inline-flex flex-col items-start gap-1">
      <button
        type="button"
        onClick={() => void start()}
        disabled={busy}
        className={className ?? "btn-primary btn-sm"}
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
        {label ?? `Upgrade to Scholar — $${SCHOLAR_PRICE_MONTHLY}/month`}
      </button>
      {notice && <span className="text-xs font-medium text-rose-700">{notice}</span>}
    </span>
  );
}
