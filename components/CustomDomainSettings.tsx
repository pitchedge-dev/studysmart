"use client";

import { useState } from "react";
import { Globe } from "lucide-react";

/**
 * Custom domain support (Dec 1–3 mega-spec, item 17).
 *
 * Honest by design: connecting a custom domain is a deployment
 * setting, not something this app can switch on by itself. This
 * panel records the domain the school wants (saved on this device)
 * and explains exactly where it is activated — the Vercel project
 * settings (Domains) for the StudySMART deployment, plus a DNS
 * record at the school's registrar. It never claims the domain is
 * live or configured when it is only recorded here.
 */

const STORAGE_KEY = "studysmart-custom-domain-v1";

function isPlausibleDomain(value: string): boolean {
  return /^(?!-)[A-Za-z0-9-]{1,63}(?<!-)(\.[A-Za-z0-9-]{1,63})*\.[A-Za-z]{2,}$/.test(value.trim());
}

export default function CustomDomainSettings() {
  const [domain, setDomain] = useState(() => {
    try {
      return localStorage.getItem(STORAGE_KEY) ?? "";
    } catch {
      return "";
    }
  });
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function save() {
    const value = domain.trim().toLowerCase();
    if (!value) {
      setError(null);
      setSaved(null);
      try {
        localStorage.removeItem(STORAGE_KEY);
      } catch {
        // Ignore.
      }
      return;
    }
    if (!isPlausibleDomain(value)) {
      setError("That doesn't look like a domain — try something like study.riverschool.org.");
      setSaved(null);
      return;
    }
    try {
      localStorage.setItem(STORAGE_KEY, value);
    } catch {
      // Ignore storage errors.
    }
    setError(null);
    setSaved(value);
  }

  return (
    <div className="rounded-2xl border border-ink-200 bg-white p-4 shadow-sm">
      <h3 className="flex items-center gap-2 font-bold text-ink-900">
        <Globe className="h-5 w-5 text-brand-600" /> Custom domain
      </h3>
      <p className="mt-2 text-sm leading-relaxed text-ink-600">
        Want StudySMART on your school&apos;s own address (for example <em>study.yourschool.org</em>)? Record the
        domain here, then activate it in the deployment settings — this app cannot switch a domain on by itself:
      </p>
      <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm leading-relaxed text-ink-600">
        <li>In Vercel, open the StudySMART project → Settings → Domains, and add the domain.</li>
        <li>At your domain registrar, add the DNS record Vercel shows you (a CNAME or A record).</li>
        <li>Wait for DNS to propagate — Vercel shows the domain as active once it resolves.</li>
      </ol>
      <div className="mt-3 flex gap-2">
        <input
          value={domain}
          onChange={(e) => setDomain(e.target.value)}
          placeholder="study.yourschool.org"
          className="input min-w-0 flex-1"
          aria-label="Custom domain"
        />
        <button type="button" onClick={save} className="btn-secondary shrink-0">
          Save domain
        </button>
      </div>
      {error && <p className="mt-2 text-sm font-medium text-rose-700">{error}</p>}
      {saved && (
        <p className="mt-2 text-sm font-medium text-emerald-700">
          Saved <strong>{saved}</strong> on this device as the domain to connect. It is recorded, not yet active —
          follow the steps above to activate it in Vercel.
        </p>
      )}
    </div>
  );
}
