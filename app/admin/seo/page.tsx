"use client";
import { useCallback, useEffect, useState } from "react";
import { CHANNEL_STATUS, DIRECTORY_KIT, SITE_URL } from "@/lib/seo";

/** /admin/seo — Brand Presence & Indexing Tracker (Wave 49).
 * Founder passcode gate (same /api/outreach/auth cookie). Channel
 * statuses are the real Dec 12 2026 state; directory copy is
 * ready-to-submit, submissions are manual (owner/parent accounts). */
export default function AdminSeoPage() {
  const [phase, setPhase] = useState<"loading" | "locked" | "unconfigured" | "ready">("loading");
  const [passcode, setPasscode] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const load = useCallback(async () => {
    const auth = await fetch("/api/outreach/auth").then((r) => r.json()).catch(() => ({}));
    setPhase(!auth.configured ? "unconfigured" : auth.authed ? "ready" : "locked");
  }, []);
  useEffect(() => { void load(); }, [load]);
  async function unlock() {
    const res = await fetch("/api/outreach/auth", { method: "POST",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ passcode }) });
    if (!res.ok) { setNotice("That passcode isn't right."); return; }
    setPasscode(""); await load();
  }
  if (phase !== "ready") return (
    <main className="mx-auto max-w-xl p-6">
      <h1 className="text-2xl font-bold">Brand Presence &amp; Indexing</h1>
      {phase === "loading" && <p className="mt-4">Checking access…</p>}
      {phase === "unconfigured" && <p className="mt-4">Founder passcode is not configured in this environment.</p>}
      {phase === "locked" && (
        <div className="mt-4 space-y-3">
          <label className="block text-sm">Founder passcode
            <input type="password" value={passcode} onChange={(e) => setPasscode(e.target.value)}
              className="mt-1 w-full rounded border p-2" /></label>
          <button onClick={unlock} className="rounded-full bg-indigo-600 px-5 py-2 font-semibold text-white">Unlock</button>
          {notice && <p className="text-sm text-red-600">{notice}</p>}
        </div>)}
    </main>);
  return (
    <main className="mx-auto max-w-4xl space-y-10 p-6">
      <h1 className="text-3xl font-extrabold">Brand Presence &amp; Indexing Tracker</h1>
      <section>
        <h2 className="text-xl font-bold">Official channels (real status)</h2>
        <ul className="mt-3 space-y-2">
          {CHANNEL_STATUS.map((c) => (
            <li key={c.channel} className="rounded-xl border p-3">
              <strong>{c.channel}</strong> {c.handle} — {c.status}
              {c.url && <> · <a className="underline" href={c.url}>{c.url}</a></>}
            </li>))}
        </ul>
        <p className="mt-2 text-sm">Every live channel must use the same StudySMART logo, name, and backlink to {SITE_URL}.</p>
      </section>
      <section>
        <h2 className="text-xl font-bold">Search engine submission checklist</h2>
        <ol className="mt-3 list-decimal space-y-1 pl-6">
          <li>Google Search Console: add property {SITE_URL} — owner must verify (HTML tag/DNS; needs founder/parent Google account).</li>
          <li>Submit {SITE_URL}/sitemap.xml in Search Console → Sitemaps.</li>
          <li>Bing Webmaster Tools: import from Search Console or verify manually, submit the same sitemap.</li>
          <li>After custom domain lands: repeat verification, set NEXT_PUBLIC_SITE_URL, 301 the vercel.app URL.</li>
          <li>Request indexing for /, /about, and the 4 /features pages.</li>
        </ol>
      </section>
      <section>
        <h2 className="text-xl font-bold">Directory launch kit (ready to submit)</h2>
        {DIRECTORY_KIT.map((d) => (
          <article key={d.name} className="mt-4 rounded-xl border p-4">
            <h3 className="font-bold">{d.name}</h3>
            <p className="mt-1 font-semibold">{d.headline}</p>
            <p className="mt-1 text-sm">{d.body}</p>
            <p className="mt-1 text-xs italic">{d.note}</p>
            <button className="mt-2 rounded-full border px-4 py-1 text-sm"
              onClick={() => navigator.clipboard?.writeText(`${d.headline}\n\n${d.body}`)}>Copy listing</button>
          </article>))}
      </section>
    </main>
  );
}
