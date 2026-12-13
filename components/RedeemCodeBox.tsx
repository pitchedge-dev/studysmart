"use client";
/** Wave 45 — universal Redeem box (/upgrade-pricing + Profile
 *  Settings). One box for FAM-PAR-/FAM-KID-/SCH-/SCHOLAR-/STU-/
 *  TCH-/ADM-/TECH- and school role codes; POST /api/redeem-code
 *  routes by prefix and returns the portal redirect. Also binds
 *  a pending /connect?code= family code once signed in. */
import { useCallback, useEffect, useState } from "react";
import { KeyRound, Loader2 } from "lucide-react";
import { getSupabase } from "@/lib/supabase";
import { detectCodePrefix } from "@/lib/familyPlan";

export const PENDING_FAMILY_CODE_KEY = "studysmart-pending-family-code-v1";

/** Wave 50 — sessionStorage twin of the pending connect code.
 *  localStorage survives a closed tab, but some browsers clear it
 *  across the OAuth provider redirect / in private windows;
 *  sessionStorage survives the same-tab redirect to Google and
 *  back. Both are written; either one binds after sign-in, and
 *  both are cleared once the code is applied. */
export const PENDING_CONNECT_CODE_KEY = "studysmart-pending-connect-code";

/** Save a /connect?code= code pending in BOTH stores. */
export function savePendingConnectCode(code: string): void {
  try { localStorage.setItem(PENDING_FAMILY_CODE_KEY, code); } catch { /* ignore */ }
  try { sessionStorage.setItem(PENDING_CONNECT_CODE_KEY, code); } catch { /* ignore */ }
}

/** The pending connect code, session copy first (freshest — it
 *  was written for this tab's sign-in), then the local copy. */
export function readPendingConnectCode(): string | null {
  try {
    const session = sessionStorage.getItem(PENDING_CONNECT_CODE_KEY);
    if (session) return session;
  } catch { /* ignore */ }
  try { return localStorage.getItem(PENDING_FAMILY_CODE_KEY); } catch { return null; }
}

export function clearPendingConnectCodeSession(): void {
  try { sessionStorage.removeItem(PENDING_CONNECT_CODE_KEY); } catch { /* ignore */ }
}

export function clearPendingConnectCodes(): void {
  clearPendingConnectCodeSession();
  try { localStorage.removeItem(PENDING_FAMILY_CODE_KEY); } catch { /* ignore */ }
}

async function authHeader(): Promise<Record<string, string>> {
  const sb = getSupabase();
  const { data } = sb ? await sb.auth.getSession() : { data: null };
  const token = data?.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export async function redeemCode(code: string): Promise<{
  ok: boolean; message: string; redirect?: string;
}> {
  try {
    const res = await fetch("/api/redeem-code", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(await authHeader()) },
      body: JSON.stringify({ code }),
    });
    const data = (await res.json()) as { ok?: boolean; message?: string; redirect?: string };
    return {
      ok: data.ok === true,
      message: data.message ?? (data.ok ? "Code applied." : "That code couldn't be applied just now."),
      redirect: data.redirect,
    };
  } catch {
    return { ok: false, message: "Couldn't reach the server — check your connection and try again." };
  }
}

export default function RedeemCodeBox({ compact = false }: { compact?: boolean }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [ok, setOk] = useState(false);

  const submit = useCallback(async (value: string) => {
    const detected = detectCodePrefix(value);
    if (detected.kind === "unknown") {
      setOk(false);
      setMessage("That code doesn't look right — family codes look like FAM-PAR-XXXX, Scholar codes like SCHOLAR-ABCD-1234, school codes like MENLO-TEACHER-4821.");
      return;
    }
    setBusy(true); setMessage(null);
    const result = await redeemCode(detected.code);
    setBusy(false); setOk(result.ok); setMessage(result.message);
    if (result.ok) {
      clearPendingConnectCodes();
      if (result.redirect) window.setTimeout(() => { window.location.href = result.redirect!; }, 900);
    }
  }, []);

  // A /connect?code= code saved before sign-in binds now
  // (sessionStorage copy first, then localStorage — Wave 50).
  useEffect(() => {
    const pending = readPendingConnectCode();
    if (!pending) return;
    void (async () => {
      const header = await authHeader();
      if (!header.Authorization) return; // still signed out: keep pending
      setCode(pending!);
      await submit(pending!);
    })();
  }, [submit]);

  return (
    <div className={compact ? "" : "rounded-3xl border border-ink-200 bg-white p-5 shadow-soft"}>
      <label htmlFor="redeem-code-input" className="flex items-center gap-2 text-sm font-extrabold text-ink-900">
        <KeyRound className="h-4 w-4 text-brand-600" /> Have a code?
      </label>
      <p className="mt-1 text-xs text-ink-500">
        Family, Scholar, or school code — paste it here and we&apos;ll set up the right plan.
      </p>
      <div className="mt-3 flex gap-2">
        <input
          id="redeem-code-input"
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          onKeyDown={(e) => { if (e.key === "Enter" && code.trim()) void submit(code); }}
          placeholder="FAM-KID-XXXX"
          autoComplete="off"
          className="min-w-0 flex-1 rounded-xl border border-ink-200 px-3 py-2 text-sm font-semibold tracking-wide outline-none focus:border-brand-400"
        />
        <button
          type="button"
          disabled={busy || !code.trim()}
          onClick={() => void submit(code)}
          className="btn-primary btn-sm shrink-0 disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Redeem
        </button>
      </div>
      {message && (
        <p role="status" className={`mt-2 text-sm font-semibold ${ok ? "text-emerald-700" : "text-rose-600"}`}>
          {message}
        </p>
      )}
    </div>
  );
}
