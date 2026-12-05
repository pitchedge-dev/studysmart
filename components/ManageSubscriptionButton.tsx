"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { authedFetch } from "@/lib/authedFetch";

/**
 * "Manage Subscription" button (Dec 5, plans job; full Stripe spec
 * Dec 5 10:50). One tap → POST /api/checkout/portal → redirect to
 * the Stripe Customer Billing Portal, where the subscriber can
 * change or cancel their plan. When there is no subscription to
 * manage, or the portal isn't configured in Stripe yet, the button
 * shows ONE honest line instead of opening a broken page.
 */
export default function ManageSubscriptionButton({
  className,
}: {
  className?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  async function open() {
    if (busy) return;
    setNotice(null);
    setBusy(true);
    try {
      const res = await authedFetch("/api/checkout/portal", { method: "POST" });
      const data = (await res.json()) as {
        url?: string;
        error?: string;
        message?: string;
      };
      if (res.ok && typeof data.url === "string" && data.url) {
        window.location.href = data.url;
        return;
      }
      setBusy(false);
      setNotice(
        typeof data.message === "string" && data.message
          ? data.message
          : "The billing portal isn't available right now."
      );
    } catch {
      setBusy(false);
      setNotice("The billing portal could not be reached — please try again.");
    }
  }

  return (
    <span className="inline-flex flex-col items-start gap-1">
      <button
        type="button"
        onClick={() => void open()}
        disabled={busy}
        className={className ?? "btn-secondary btn-sm"}
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
        Manage Subscription
      </button>
      {notice && <span className="text-xs font-medium text-ink-600">{notice}</span>}
    </span>
  );
}
