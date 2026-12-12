import type { Metadata } from "next";
import UpgradePricingClient from "@/components/UpgradePricingClient";

/** Wave 45 Part 2 — Free / Scholar / Family pricing + redeem box.
 *  Reached from the free-only "Upgrade & Pricing" header nav. */
export const metadata: Metadata = {
  title: "Upgrade & Pricing — StudySMART",
  description: "Compare StudySMART Free, Scholar ($5.99/month) and Family ($9.99/month for 4 accounts).",
};

export default function UpgradePricingPage() {
  return <UpgradePricingClient />;
}
