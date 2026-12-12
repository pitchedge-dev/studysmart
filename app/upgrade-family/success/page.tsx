import type { Metadata } from "next";
import UpgradeFamilySuccessClient from "@/components/UpgradeFamilySuccessClient";

/** Wave 45 — Family post-payment role selector. Unlisted; the
 *  Stripe session is verified server-side before any seat binds. */
export const metadata: Metadata = {
  title: "Welcome to Family — StudySMART",
  robots: "noindex, nofollow",
};

export default function UpgradeFamilySuccessPage() {
  return <UpgradeFamilySuccessClient />;
}
