"use client";

import { useEffect, useState } from "react";
import { REVEAL_ROLE_INFO } from "@/lib/schoolCode";
import { onboardingLinkForRole } from "@/lib/roleCodes";
import { toast } from "@/lib/toast";

/**
 * Wave 73 — one school code in, five designated codes out.
 * Mounted on /schools-partner (the page outreach emails link to).
 * The school types the ONE code from its email; the server
 * (/api/school/reveal-codes, rate-limited + audit-logged) returns
 * the Administration / Tech / Teacher / Music Teacher / Student codes with who
 * each is for and copy buttons. Revealing starts nothing: the
 * 30-day pilot clock starts at first code activation at sign-up.
 */

type RevealResult = {
  schoolName: string;
  codes: {
    admin: string;
    tech: string;
    teacher: string;
    musicTeacher: string;
    student: string;
  };
  message: string;
  pilot: { paid: boolean; activated: boolean; expired: boolean };
};

export default function SchoolCodeReveal() {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<RevealResult | null>(null);
  const [copied, setCopied] = useState("");

  // Prefill (never auto-submit) when the link carries ?schoolCode=.
  useEffect(() => {
    try {
      const param = new URLSearchParams(window.location.search).get(
        "schoolCode",
      );
      if (param) setCode(param.toUpperCase());
    } catch {
      // Prefill is a convenience only.
    }
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !code.trim()) return;
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const res = await fetch("/api/school/reveal-codes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: code.trim() }),
      });
      const data = (await res.json().catch(() => null)) as
        | (RevealResult & { ok: true })
        | { ok: false; message?: string }
        | null;
      if (!res.ok || !data || data.ok !== true) {
        setError(
          (data && "message" in data && data.message) ||
            "That school code isn't recognised. Check it against the email we sent your school.",
        );
        return;
      }
      setResult(data);
    } catch {
      setError("Couldn't check that code right now — try again in a moment.");
    } finally {
      setBusy(false);
    }
  }

  async function copy(text: string, key: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast("Copied to clipboard");
      setCopied(key);
      window.setTimeout(() => setCopied(""), 2000);
    } catch {
      setCopied("");
    }
  }

  return (
    <section
      id="school-code"
      style={{
        border: "2px solid #4f46e5",
        borderRadius: 12,
        padding: 20,
        marginBottom: 40,
        scrollMarginTop: 16,
        background: "#eef2ff",
      }}
    >
      <h2 style={{ fontSize: 20, margin: "0 0 8px" }}>
        Got your school code? Get your 5 codes here
      </h2>
      <p style={{ margin: "0 0 16px" }}>
        We emailed your school <strong>one school code</strong> — enter it
        below and we&apos;ll show the five codes your school needs:
        Administration, Tech Department, Teacher, Music Teacher, and
        Student. Looking at them starts nothing: your free 30 days only
        start when the first of the five codes is used at sign-up.
      </p>
      <form
        onSubmit={submit}
        style={{ display: "flex", gap: 10, flexWrap: "wrap" }}
      >
        <label style={{ flex: "1 1 280px" }}>
          <span style={{ display: "block", fontSize: 13, fontWeight: 700, marginBottom: 4 }}>
            Your school code
          </span>
          <input
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="SCHOOL-NAME-XXXXXXXX"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            disabled={busy}
            style={{
              width: "100%",
              boxSizing: "border-box",
              padding: "12px 14px",
              borderRadius: 8,
              border: "1px solid #a5b4fc",
              fontSize: 16,
              fontFamily: "ui-monospace, monospace",
              letterSpacing: 0.5,
              background: "#fff",
            }}
          />
        </label>
        <button
          type="submit"
          disabled={busy || !code.trim()}
          style={{
            alignSelf: "flex-end",
            padding: "12px 22px",
            borderRadius: 8,
            border: "none",
            background: busy || !code.trim() ? "#a5b4fc" : "#4f46e5",
            color: "#fff",
            fontSize: 15,
            fontWeight: 700,
            cursor: busy || !code.trim() ? "default" : "pointer",
          }}
        >
          {busy ? "Checking…" : "Show my 5 codes"}
        </button>
      </form>
      {error ? (
        <p role="alert" style={{ margin: "14px 0 0", color: "#b91c1c", fontWeight: 600 }}>
          {error}
        </p>
      ) : null}

      {result ? (
        <div style={{ marginTop: 20 }}>
          <h3 style={{ fontSize: 18, margin: "0 0 4px" }}>
            {result.schoolName} — your 5 codes
          </h3>
          <p style={{ margin: "0 0 16px" }}>{result.message}</p>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
              gap: 12,
            }}
          >
            {REVEAL_ROLE_INFO.filter((info) => result.codes[info.key]).map((info) => {
              const value = result.codes[info.key];
              return (
                <div
                  key={info.key}
                  style={{
                    background: "#fff",
                    border: "1px solid #c7d2fe",
                    borderRadius: 10,
                    padding: 14,
                  }}
                >
                  <p style={{ margin: "0 0 2px", fontWeight: 800, fontSize: 15 }}>
                    {info.label}
                  </p>
                  <p style={{ margin: "0 0 10px", fontSize: 13.5, color: "#444" }}>
                    {info.who}
                  </p>
                  <p
                    style={{
                      margin: "0 0 10px",
                      fontFamily: "ui-monospace, monospace",
                      fontWeight: 700,
                      fontSize: 16,
                      wordBreak: "break-all",
                    }}
                  >
                    {value}
                  </p>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <button
                      type="button"
                      onClick={() => copy(value, info.key)}
                      style={{
                        padding: "8px 14px",
                        borderRadius: 8,
                        border: "1px solid #4f46e5",
                        background: "#fff",
                        color: "#4f46e5",
                        fontWeight: 700,
                        fontSize: 14,
                        cursor: "pointer",
                      }}
                    >
                      {copied === info.key ? "Copied ✓" : "Copy code"}
                    </button>
                    <a
                      href={onboardingLinkForRole(info.role)}
                      style={{
                        padding: "8px 14px",
                        borderRadius: 8,
                        background: "#111",
                        color: "#fff",
                        fontWeight: 600,
                        fontSize: 14,
                        textDecoration: "none",
                      }}
                    >
                      Sign up with it
                    </a>
                  </div>
                </div>
              );
            })}
          </div>
          {!result.codes.musicTeacher ? (
            <p style={{ margin: "14px 0 0", fontSize: 14 }}>
              Your Music Teacher code is being set up — reply to our email
              and we&apos;ll send it over. The other codes work right now.
            </p>
          ) : null}
          <p style={{ margin: "14px 0 0", fontSize: 14 }}>
            Each person uses the code for their own role when they make
            their account. Keep the Administration and Tech codes inside
            the school office — the Student code is the one to share with
            classes.
          </p>
        </div>
      ) : null}
    </section>
  );
}
