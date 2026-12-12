import type { Metadata } from "next";
import ConnectClient from "@/components/ConnectClient";

/** Wave 45 — /connect?code= family-code deep link (QR target). */
export const metadata: Metadata = {
  title: "Connect your code — StudySMART",
  robots: "noindex, nofollow",
};

export default function ConnectPage() {
  return <ConnectClient />;
}
