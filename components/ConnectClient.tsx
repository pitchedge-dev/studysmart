"use client";
/** Wave 45 — /connect?code= deep link (family QR codes).
 *  Signed in → redeem immediately and land in the right portal.
 *  Signed out → the code is saved pending on this device (and
 *  carried in the sign-up URL), the account starts Free, and the
 *  code binds through the same server verification the moment
 *  the account is signed in (RedeemCodeBox pending binder). */
import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { getSupabase } from "@/lib/supabase";
import { detectCodePrefix } from "@/lib/familyPlan";
import { clearPendingConnectCodes, redeemCode, savePendingConnectCode } from "@/components/RedeemCodeBox";

export default function ConnectClient() {
  const [state, setState] = useState<"working" | "signup" | "error">("working");
  const [message, setMessage] = useState("Checking your code…");
  const [code, setCode] = useState("");

  useEffect(() => {
    void (async () => {
      const raw = new URLSearchParams(window.location.search).get("code") ?? "";
      const detected = detectCodePrefix(raw);
      if (detected.kind === "unknown") {
        setState("error");
        setMessage("That link doesn't carry a code we recognise. Check the code and enter it on the pricing page instead.");
        return;
      }
      setCode(detected.code);
      const sb = getSupabase();
      const { data } = sb ? await sb.auth.getSession() : { data: null };
      if (!data?.session) {
        // Wave 50: both stores — sessionStorage survives the
        // same-tab OAuth redirect, localStorage a closed tab.
        savePendingConnectCode(detected.code);
        setState("signup");
        setMessage("Create your free account (or sign in) and this code will be applied automatically.");
        return;
      }
      const result = await redeemCode(detected.code);
      if (result.ok) {
        setMessage(result.message);
        if (result.redirect) window.setTimeout(() => { window.location.href = result.redirect!; }, 900);
      } else {
        setState("error");
        setMessage(result.message);
      }
    })();
  }, []);

  return (
    <main className="mx-auto flex w-full max-w-md flex-col items-center px-4 py-16 text-center">
      <h1 className="text-2xl font-extrabold text-ink-900">Connect your StudySMART code</h1>
      {code && <p className="mt-2 rounded-full bg-ink-100 px-3 py-1 text-sm font-extrabold tracking-wide text-ink-700">{code}</p>}
      <p role="status" className="mt-4 flex items-center gap-2 text-sm font-semibold text-ink-600">
        {state === "working" && <Loader2 className="h-4 w-4 animate-spin" />}
        {message}
      </p>
      {state === "signup" && (
        <>
          <a href={`/?code=${encodeURIComponent(code)}`} className="btn-primary mt-6">
            Create free account / sign in
          </a>
          <button type="button" className="btn-secondary btn-sm mt-3"
            onClick={() => { clearPendingConnectCodes(); setCode(""); setState("error"); setMessage("Saved code removed — you can create a Free account with no code applied."); }}>
            Remove saved code
          </button>
        </>
      )}
      {state === "error" && (
        <a href="/upgrade-pricing" className="btn-primary mt-6">Enter a code manually</a>
      )}
    </main>
  );
}
