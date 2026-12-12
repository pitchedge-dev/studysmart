import type { Metadata } from "next";
import { PILOT_ENDED_HEADLINE } from "@/lib/masterAccessCodes";

export const metadata: Metadata = {
  title: "Your 30-Day School Pilot Has Ended — StudySMART",
  robots: "noindex, nofollow",
};

/** Day-30 pilot-ended screen (Wave 47). Shown when a pilot code is
 *  redeemed/read at/after expires_at. Checkout + PO are the real
 *  forms on /schools-partner; paying lifts the limit permanently. */
export default function PilotEndedPage() {
  return (
    <main style={{ maxWidth: 720, margin: "0 auto", padding: "64px 20px",
      fontFamily: "system-ui, sans-serif", lineHeight: 1.6, textAlign: "center" }}>
      <p style={{ fontSize: 13, opacity: 0.7 }}>StudySMART for Schools</p>
      <h1 style={{ fontSize: 30, lineHeight: 1.25 }}>{PILOT_ENDED_HEADLINE}</h1>
      <p style={{ fontSize: 17 }}>
        Your school&apos;s 30 days are complete. Continue with unlimited
        school-wide access at the Founding School rate — every teacher
        and student keeps their account, codes, and work.
      </p>
      <div style={{ display: "flex", gap: 12, justifyContent: "center",
        flexWrap: "wrap", marginTop: 28 }}>
        <a href="/schools-partner#school-checkout" style={{
          background: "#4f46e5", color: "#fff", padding: "14px 24px",
          borderRadius: 10, fontWeight: 700, textDecoration: "none" }}>
          Continue — $299/mo or $2,999/yr
        </a>
        <a href="/schools-partner#purchase-order" style={{
          border: "2px solid #4f46e5", color: "#4f46e5",
          padding: "12px 22px", borderRadius: 10, fontWeight: 700,
          textDecoration: "none" }}>
          Pay by Purchase Order
        </a>
      </div>
      <p style={{ fontSize: 14, opacity: 0.75, marginTop: 24 }}>
        Already paid? Sign in again — paid schools have no 30-day limit.
      </p>
    </main>
  );
}
