"use client";

import { useEffect, useState } from "react";
import { getSupabase } from "@/lib/supabase";
import { authedFetch, getAccessToken } from "@/lib/authedFetch";
import {
  FOUNDING_SCHOOLS_LIMIT,
  SCHOOL_PRICE_MONTHLY_USD,
  SCHOOL_PRICE_YEARLY_USD,
} from "@/lib/school";

/**
 * The three ways to start on /schools-partner (Dec 5, full Stripe spec):
 *   1. VIP Pilot Code — reuses /api/school/pilot-redeem (school name +
 *      code + domain). The redeemer must ALREADY be the school's admin
 *      — the route enforces that, and the copy says so plainly. The
 *      route also logs the activation to /api/outreach/pilot-activated
 *      (best-effort, server-side) so outreach follow-ups stop.
 *   2. Buy the School License via Stripe Checkout — school name +
 *      domain(s) collected BEFORE checkout, passed as session metadata;
 *      the webhook auto-registers the school on payment.
 *   3. Purchase Order invoice form — stored server-side for the
 *      founder to follow up. The UI NEVER claims payment was received.
 *
 * A school checkout landing back here (?checkout=success&session_id=…)
 * is verified server-side before any welcome state, the same as the
 * pricing section.
 */

type Notice = { ok: boolean; message: string } | null;

function Field(props: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  type?: string;
  disabled?: boolean;
}) {
  return (
    <label style={{ display: "block", marginBottom: 12 }}>
      <span style={{ display: "block", fontSize: 13, fontWeight: 600, marginBottom: 4 }}>
        {props.label}
      </span>
      <input
        type={props.type ?? "text"}
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        placeholder={props.placeholder}
        disabled={props.disabled}
        style={{
          width: "100%",
          padding: "10px 12px",
          border: "1px solid #ccc",
          borderRadius: 8,
          fontSize: 15,
        }}
      />
    </label>
  );
}

function Section(props: { title: string; id?: string; children: React.ReactNode }) {
  return (
    <section
      id={props.id}
      style={{
        border: "1px solid #ddd",
        borderRadius: 12,
        padding: 20,
        marginBottom: 24,
        scrollMarginTop: 16,
      }}
    >
      <h3 style={{ fontSize: 19, margin: "0 0 8px" }}>{props.title}</h3>
      {props.children}
    </section>
  );
}

export default function SchoolsPartnerForms(props: {
  foundingRemaining: number | null;
}) {
  const [notice, setNotice] = useState<Notice>(null);

  // Checkout landing (?checkout=success&session_id=… /
  // ?checkout=cancelled): verified server-side before any welcome
  // state; params are stripped afterwards so a refresh does not
  // re-verify.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const checkout = params.get("checkout");
    if (checkout !== "success" && checkout !== "cancelled") return;
    const sessionId = params.get("session_id");
    params.delete("checkout");
    params.delete("session_id");
    const rest = params.toString();
    window.history.replaceState(
      null,
      "",
      window.location.pathname + (rest ? `?${rest}` : "")
    );
    if (checkout === "cancelled") {
      setNotice({
        ok: true,
        message: "Checkout was cancelled — nothing was charged.",
      });
      return;
    }
    if (!sessionId) {
      setNotice({
        ok: false,
        message:
          "We couldn't confirm a school payment from that link — nothing has been marked as paid. If you completed a payment, try again in a moment.",
      });
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const res = await authedFetch(
          `/api/checkout?session_id=${encodeURIComponent(sessionId)}`
        );
        const data = (await res.json()) as {
          verified?: boolean;
          plan?: string;
          schoolName?: string;
          message?: string;
        };
        if (cancelled) return;
        if (res.ok && data.verified && data.plan === "school") {
          setNotice({
            ok: true,
            message: `Welcome — ${data.schoolName ?? "your school"}'s School License is active! Every teacher and student at your school now has unlimited access.`,
          });
        } else {
          setNotice({
            ok: false,
            message:
              typeof data?.message === "string" && data.message
                ? data.message
                : "We couldn't confirm your school payment yet — nothing has been marked as paid. If you completed a payment, try again in a moment.",
          });
        }
      } catch {
        if (!cancelled) {
          setNotice({
            ok: false,
            message:
              "We couldn't reach the payment check — nothing has been marked as paid. Try again in a moment.",
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // --- 1. VIP pilot -------------------------------------------------------
  const [pilotSchoolName, setPilotSchoolName] = useState("");
  const [pilotCode, setPilotCode] = useState("");
  const [pilotDomain, setPilotDomain] = useState("");
  const [pilotBusy, setPilotBusy] = useState(false);
  const [pilotNotice, setPilotNotice] = useState<Notice>(null);

  async function submitPilot() {
    setPilotNotice(null);
    setPilotBusy(true);
    try {
      const sb = getSupabase();
      const { data } = sb ? await sb.auth.getSession() : { data: null };
      const userId = data?.session?.user?.id ?? "";
      const token = await getAccessToken();
      if (!userId || !token) {
        setPilotNotice({
          ok: false,
          message:
            "Sign in first — the pilot needs a signed-in account, and only your school's admin can redeem the code (ask them to redeem it, or register the school first).",
        });
        return;
      }
      const res = await fetch("/api/school/pilot-redeem", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          schoolName: pilotSchoolName.trim(),
          code: pilotCode.trim(),
          domain: pilotDomain.trim().toLowerCase(),
          userId,
          accessToken: token,
        }),
      });
      const data2 = (await res.json()) as { ok?: boolean; message?: string };
      setPilotNotice({
        ok: res.ok && data2.ok === true,
        message:
          data2.message ??
          (res.ok
            ? "Pilot activated — 30 days free for up to 5 teachers and their classes."
            : "That code couldn't be redeemed."),
      });
    } catch {
      setPilotNotice({
        ok: false,
        message: "The pilot code couldn't be checked — try again in a moment.",
      });
    } finally {
      setPilotBusy(false);
    }
  }

  // --- 2. School license checkout -----------------------------------------
  const [licenseName, setLicenseName] = useState("");
  const [licenseDomains, setLicenseDomains] = useState("");
  const [licenseInterval, setLicenseInterval] = useState<"monthly" | "yearly">("yearly");
  const [licenseBusy, setLicenseBusy] = useState(false);
  const [licenseNotice, setLicenseNotice] = useState<Notice>(null);

  async function submitLicense() {
    setLicenseNotice(null);
    setLicenseBusy(true);
    try {
      const domains = licenseDomains
        .split(/[,\s]+/)
        .map((d) => d.trim().toLowerCase())
        .filter(Boolean);
      const res = await authedFetch("/api/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          plan: "school",
          interval: licenseInterval,
          schoolName: licenseName.trim(),
          domains,
        }),
      });
      const data = (await res.json()) as {
        url?: string;
        error?: string;
        message?: string;
      };
      if (!res.ok || !data.url) {
        setLicenseNotice({
          ok: false,
          message:
            typeof data?.message === "string" && data.message
              ? data.message
              : "Checkout couldn't start — nothing was charged. Try again in a moment.",
        });
        return;
      }
      window.location.href = data.url;
    } catch {
      setLicenseNotice({
        ok: false,
        message: "Checkout couldn't start — nothing was charged. Try again in a moment.",
      });
    } finally {
      setLicenseBusy(false);
    }
  }

  // --- 3. Purchase order ----------------------------------------------------
  const [poName, setPoName] = useState("");
  const [poDomain, setPoDomain] = useState("");
  const [poEmail, setPoEmail] = useState("");
  const [poBusy, setPoBusy] = useState(false);
  const [poNotice, setPoNotice] = useState<Notice>(null);

  async function submitPo() {
    setPoNotice(null);
    setPoBusy(true);
    try {
      const res = await fetch("/api/school-po-request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          schoolName: poName.trim(),
          domain: poDomain.trim().toLowerCase(),
          contactEmail: poEmail.trim().toLowerCase(),
          plan: "yearly",
        }),
      });
      const data = (await res.json()) as { saved?: boolean; message?: string; error?: string };
      setPoNotice({
        ok: res.ok && data.saved === true,
        message:
          res.ok && data.saved === true
            ? data.message ??
              "Request saved — thank you. The founder will follow up with an invoice for the $2,999/year license. No payment has been made."
            : typeof data?.message === "string" && data.message
              ? data.message
              : "The request couldn't be saved — try again in a moment.",
      });
    } catch {
      setPoNotice({
        ok: false,
        message: "The request couldn't be saved — try again in a moment.",
      });
    } finally {
      setPoBusy(false);
    }
  }

  const licensePrice =
    licenseInterval === "monthly"
      ? `$${SCHOOL_PRICE_MONTHLY_USD}/month`
      : `$${SCHOOL_PRICE_YEARLY_USD.toLocaleString()}/year`;

  return (
    <div>
      {notice ? (
        <p
          style={{
            border: `1px solid ${notice.ok ? "#15803d" : "#b91c1c"}`,
            color: notice.ok ? "#15803d" : "#b91c1c",
            borderRadius: 8,
            padding: 12,
            marginBottom: 24,
          }}
        >
          {notice.message}
        </p>
      ) : null}

      <h2 style={{ fontSize: 22 }}>Three ways to start</h2>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
          gap: 16,
          alignItems: "start",
        }}
      >
      <Section title="1. Start with a VIP Pilot Code — 30 days free" id="vip-pilot">
        <p style={{ marginTop: 0 }}>
          If your school was given a VIP pilot code, enter it here with your
          school&apos;s name and email domain. The pilot is 30 days free for
          up to 5 teachers and their classes, no card required. Only your
          school&apos;s admin can redeem the code — sign in as the admin
          account first.
        </p>
        <Field label="School name" value={pilotSchoolName} onChange={setPilotSchoolName} placeholder="The Rivers School" disabled={pilotBusy} />
        <Field label="VIP pilot code (e.g. MENLO-VIP30)" value={pilotCode} onChange={setPilotCode} placeholder="SCHOOL-VIP30" disabled={pilotBusy} />
        <Field label="Official school email domain (e.g. rivers.org)" value={pilotDomain} onChange={setPilotDomain} placeholder="rivers.org" disabled={pilotBusy} />
        <button
          type="button"
          onClick={submitPilot}
          disabled={pilotBusy || !pilotSchoolName.trim() || !pilotCode.trim() || !pilotDomain.trim()}
          style={{ padding: "10px 18px", borderRadius: 8, border: "none", background: "#111", color: "#fff", fontSize: 15, cursor: "pointer", opacity: pilotBusy || !pilotSchoolName.trim() || !pilotCode.trim() || !pilotDomain.trim() ? 0.5 : 1 }}
        >
          {pilotBusy ? "Activating…" : "Activate my pilot"}
        </button>
        {pilotNotice ? (
          <p style={{ color: pilotNotice.ok ? "#15803d" : "#b91c1c" }}>{pilotNotice.message}</p>
        ) : null}
      </Section>

      <Section title={`2. Buy the Full School License — ${licensePrice}`} id="school-checkout">
        <p style={{ marginTop: 0 }}>
          {props.foundingRemaining === null
            ? `Founding 10 Schools Offer — the first ${FOUNDING_SCHOOLS_LIMIT} schools lock in $${SCHOOL_PRICE_MONTHLY_USD}/mo or $${SCHOOL_PRICE_YEARLY_USD.toLocaleString()}/yr permanently before standard $499/mo pricing.`
            : props.foundingRemaining > 0
              ? `Founding 10 Schools Offer — Lock in $${SCHOOL_PRICE_MONTHLY_USD}/mo or $${SCHOOL_PRICE_YEARLY_USD.toLocaleString()}/yr permanently before standard $499/mo pricing.`
              : "The Founding 10 rate lock is fully claimed — the standard rate is $499/month."}
          {" "}Your school is registered automatically when payment
          completes, and every teacher and student at your school gets
          unlimited access on sign-in. You&apos;ll need to sign in to
          check out — the license needs an account to go on.
        </p>
        <div style={{ display: "flex", gap: 12, marginBottom: 12 }}>
          <button
            type="button"
            onClick={() => setLicenseInterval("monthly")}
            style={{ flex: 1, padding: "10px 12px", borderRadius: 8, border: licenseInterval === "monthly" ? "2px solid #111" : "1px solid #ccc", background: "#fff", cursor: "pointer", fontSize: 15 }}
          >
            Monthly — ${SCHOOL_PRICE_MONTHLY_USD}/mo
          </button>
          <button
            type="button"
            onClick={() => setLicenseInterval("yearly")}
            style={{ flex: 1, padding: "10px 12px", borderRadius: 8, border: licenseInterval === "yearly" ? "2px solid #111" : "1px solid #ccc", background: "#fff", cursor: "pointer", fontSize: 15 }}
          >
            Yearly — ${SCHOOL_PRICE_YEARLY_USD.toLocaleString()}/yr (2 months free)
          </button>
        </div>
        <Field label="School name" value={licenseName} onChange={setLicenseName} placeholder="The Rivers School" disabled={licenseBusy} />
        <Field label="Official school email domain(s) — separate with commas" value={licenseDomains} onChange={setLicenseDomains} placeholder="rivers.org" disabled={licenseBusy} />
        <button
          type="button"
          onClick={submitLicense}
          disabled={licenseBusy || !licenseName.trim() || !licenseDomains.trim()}
          style={{ padding: "10px 18px", borderRadius: 8, border: "none", background: "#111", color: "#fff", fontSize: 15, cursor: "pointer", opacity: licenseBusy || !licenseName.trim() || !licenseDomains.trim() ? 0.5 : 1 }}
        >
          {licenseBusy ? "Starting checkout…" : `Continue to checkout — ${licensePrice}`}
        </button>
        {licenseNotice ? (
          <p style={{ color: licenseNotice.ok ? "#15803d" : "#b91c1c" }}>{licenseNotice.message}</p>
        ) : null}
      </Section>

      <Section title="3. Pay by purchase order — $2,999/year by school check" id="purchase-order">
        <p style={{ marginTop: 0 }}>
          Prefer to pay by school check or purchase order? Send us the
          details and the founder will follow up with an invoice for the
          $2,999/year license. This only saves your request — no payment
          is made here.
        </p>
        <Field label="School name" value={poName} onChange={setPoName} placeholder="The Rivers School" disabled={poBusy} />
        <Field label="School email domain" value={poDomain} onChange={setPoDomain} placeholder="rivers.org" disabled={poBusy} />
        <Field label="Business office contact email" value={poEmail} onChange={setPoEmail} placeholder="business@rivers.org" type="email" disabled={poBusy} />
        <button
          type="button"
          onClick={submitPo}
          disabled={poBusy || !poName.trim() || !poDomain.trim() || !poEmail.trim()}
          style={{ padding: "10px 18px", borderRadius: 8, border: "none", background: "#111", color: "#fff", fontSize: 15, cursor: "pointer", opacity: poBusy || !poName.trim() || !poDomain.trim() || !poEmail.trim() ? 0.5 : 1 }}
        >
          {poBusy ? "Saving…" : "Send my purchase-order request"}
        </button>
        {poNotice ? (
          <p style={{ color: poNotice.ok ? "#15803d" : "#b91c1c" }}>{poNotice.message}</p>
        ) : null}
      </Section>
      </div>

      <p style={{ fontSize: 13, opacity: 0.7 }}>
        Questions? This page is unlisted — share it with your school&apos;s
        decision-makers by direct link only.
      </p>
    </div>
  );
}
