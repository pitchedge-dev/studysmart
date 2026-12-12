import type { Metadata } from "next";
import UpgradeScholarClient from "@/components/UpgradeScholarClient";
import { isCheckoutConfigured } from "@/lib/checkout";

/** Wave 44 — unlisted Scholar showcase/checkout. Separate from
 *  /schools-partner; reached via Upgrade popups, parent links, QR. */
export const metadata: Metadata = {
  title: "Upgrade to Scholar — StudySMART",
  description: "Unlimited study guides, homework help, Battle Arena and Music Studio with StudySMART Scholar Pass.",
  robots: "noindex, nofollow",
};

/** Env-dependent checkout claim must be read per-request. */
export const dynamic = "force-dynamic";

export default function UpgradeScholarPage() {
  return <UpgradeScholarClient checkoutConfigured={isCheckoutConfigured()} />;
}
