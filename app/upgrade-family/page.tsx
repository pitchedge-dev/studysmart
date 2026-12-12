import { existsSync } from "fs";
import { join } from "path";
import type { Metadata } from "next";
import UpgradeFamilyClient from "@/components/UpgradeFamilyClient";
import { isCheckoutConfigured } from "@/lib/checkout";

/** Wave 45 — unlisted Family showcase/checkout. Hero video renders
 *  only when public/family-walkthrough.mp4 actually exists on disk
 *  (server fs check); otherwise the section is omitted cleanly. */
export const metadata: Metadata = {
  title: "Upgrade to Family — StudySMART",
  description: "StudySMART Family: 4 accounts, Parent Portal, age-smart safety from K–2 to College.",
  robots: "noindex, nofollow",
};

export const dynamic = "force-dynamic";

export default function UpgradeFamilyPage() {
  const hasWalkthroughVideo = existsSync(
    join(process.cwd(), "public", "family-walkthrough.mp4")
  );
  return (
    <UpgradeFamilyClient
      checkoutConfigured={isCheckoutConfigured()}
      hasWalkthroughVideo={hasWalkthroughVideo}
    />
  );
}
