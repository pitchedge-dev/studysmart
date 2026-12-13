"use client";
/** Wave 50 Part B — SSO / domain allowlist controls for the Tech
 *  portal (/school-admin/tech). Talks to /api/school/sso:
 *    GET    -> { domains, staff }
 *    POST   { action: "add-domain", domain, roleMapping }
 *    PATCH  { id, verified?, roleMapping? }
 *    DELETE ?id=
 *    POST   { action: "staff-override", userId, role }
 *    POST   { action: "staff-override-revoke", userId }
 *  The server is the authority (school membership + role are
 *  checked there); this panel only renders what GET returns and
 *  shows the server's plain error when a call fails — including
 *  an honest "not available yet" when the endpoint is not live.
 *  Nothing here invents a domain, a staff member, or a verified
 *  state: "verified" is the tech/admin's own confirmation that
 *  the domain really belongs to the school. */
import { useCallback, useEffect, useState } from "react";
import { BadgeCheck, Copy, Loader2, ShieldAlert, Trash2 } from "lucide-react";
import { getSupabase } from "@/lib/supabase";
import type { SchoolRole } from "@/lib/school";

/** Domain auto-mapping values (lib/sso.ts SsoRoleMapping): "auto"
 *  detects the role from the subdomain (students./staff./…), the
 *  rest pin every sign-in from that domain to one role. */
type RoleMapping = "auto" | SchoolRole;

const MAPPING_OPTIONS: { value: RoleMapping; label: string }[] = [
  { value: "auto", label: "Auto (from subdomain)" },
  { value: "student", label: "Student" },
  { value: "teacher", label: "Teacher" },
  { value: "school_admin", label: "School Admin" },
  { value: "tech_department", label: "Tech Department" },
];

/** Staff-override targets (lib/sso.ts SSO_STAFF_OVERRIDE_ROLES);
 *  back-to-student goes through the revoke action, not a select. */
const STAFF_ROLE_OPTIONS = MAPPING_OPTIONS.filter(
  (o): o is { value: Exclude<SchoolRole, "student">; label: string } =>
    o.value !== "auto" && o.value !== "student"
);

function roleLabel(role: string | null | undefined): string {
  return MAPPING_OPTIONS.find((r) => r.value === role)?.label ?? role ?? "—";
}

type SsoDomain = {
  id: string;
  domain: string;
  verified: boolean;
  roleMapping: RoleMapping;
};

type SsoStaff = {
  userId: string;
  name: string | null;
  email: string | null;
  role: string | null;
  status: string | null;
};

/** Parse one domain row tolerantly (camelCase or snake_case from
 *  the server); rows without an id or domain are dropped, never
 *  guessed at. */
function parseDomain(raw: unknown): SsoDomain | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const id = r.id;
  const domain = r.domain;
  if ((typeof id !== "string" && typeof id !== "number") || typeof domain !== "string" || !domain) {
    return null;
  }
  const mapping = r.roleMapping ?? r.role_mapping ?? r.mappedRole ?? r.role;
  return {
    id: String(id),
    domain,
    verified: r.verified === true,
    roleMapping: MAPPING_OPTIONS.some((o) => o.value === mapping)
      ? (mapping as RoleMapping)
      : "auto",
  };
}

function parseStaff(raw: unknown): SsoStaff | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const userId = r.userId ?? r.user_id ?? r.id;
  if (typeof userId !== "string" || !userId) return null;
  const name = r.name ?? r.displayName ?? r.display_name ?? r.username;
  const role = r.overrideRole ?? r.override_role ?? r.role;
  return {
    userId,
    name: typeof name === "string" && name ? name : null,
    email: typeof r.email === "string" && r.email ? r.email : null,
    role: typeof role === "string" && role ? role : null,
    status: typeof r.status === "string" && r.status ? r.status : null,
  };
}

/** Normalise what a tech might paste ("@students.school.org",
 *  "https://school.org/login") to a bare lowercase domain, or
 *  null when it is not a plausible domain/subdomain. */
export function normalizeSsoDomain(input: string): string | null {
  const cleaned = input
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^@/, "")
    .split("/")[0]
    .split("@")
    .pop()!
    .replace(/\.$/, "");
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(cleaned)) {
    return null;
  }
  return cleaned;
}

type FirewallEntry = { domain: string; purpose: string | null };

/** Fallback firewall list when GET hasn't supplied one (endpoint
 *  not live yet): the origin this portal is served from and the
 *  Supabase project host (auth + data), read from live config —
 *  never hardcoded guesses. The server's list (GET
 *  firewallAllowlist, lib/sso.ts) also covers the Google sign-in
 *  hosts and replaces this once loaded. */
function localFirewallAllowlist(): FirewallEntry[] {
  const hosts: string[] = [];
  try {
    if (window.location.hostname) hosts.push(window.location.hostname);
  } catch { /* non-browser render */ }
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (supabaseUrl) {
    try {
      const host = new URL(supabaseUrl).hostname;
      if (host && !hosts.includes(host)) hosts.push(host);
    } catch { /* malformed env value: omit, never invent */ }
  }
  return hosts.map((domain) => ({ domain, purpose: null }));
}

function parseFirewallEntry(raw: unknown): FirewallEntry | null {
  if (typeof raw === "string" && raw) return { domain: raw, purpose: null };
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.domain !== "string" || !r.domain) return null;
  return {
    domain: r.domain,
    purpose: typeof r.purpose === "string" && r.purpose ? r.purpose : null,
  };
}

async function ssoFetch(
  init?: RequestInit & { query?: string }
): Promise<{ ok: boolean; status: number; body: Record<string, unknown> }> {
  const sb = getSupabase();
  const { data } = sb ? await sb.auth.getSession() : { data: null };
  const token = data?.session?.access_token;
  const res = await fetch(`/api/school/sso${init?.query ?? ""}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  let body: Record<string, unknown> = {};
  try {
    body = (await res.json()) as Record<string, unknown>;
  } catch {
    body = {};
  }
  return { ok: res.ok && body.ok !== false, status: res.status, body };
}

function errorMessage(status: number, body: Record<string, unknown>, fallback: string): string {
  const server =
    (typeof body.error === "string" && body.error) ||
    (typeof body.message === "string" && body.message) ||
    null;
  if (server) return server;
  if (status === 404) return "SSO controls aren't available yet — the server endpoint isn't live. Nothing was changed.";
  if (status === 401) return "Your session has expired — sign in again, then retry.";
  if (status === 403) return "Your account doesn't have permission to change SSO settings for this school.";
  return fallback;
}

export default function SsoControls() {
  const [domains, setDomains] = useState<SsoDomain[]>([]);
  const [staff, setStaff] = useState<SsoStaff[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [newDomain, setNewDomain] = useState("");
  const [newRole, setNewRole] = useState<RoleMapping>("auto");
  const [staffRoleChoice, setStaffRoleChoice] = useState<Record<string, Exclude<SchoolRole, "student">>>({});
  const [allowlist, setAllowlist] = useState<FirewallEntry[]>([]);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    try {
      const { ok, status, body } = await ssoFetch();
      if (!ok) {
        setLoadError(errorMessage(status, body, "Couldn't load SSO settings."));
        return;
      }
      setLoadError(null);
      setDomains(
        (Array.isArray(body.domains) ? body.domains : [])
          .map(parseDomain)
          .filter((d): d is SsoDomain => d !== null)
      );
      setStaff(
        (Array.isArray(body.staff) ? body.staff : [])
          .map(parseStaff)
          .filter((s): s is SsoStaff => s !== null)
      );
      const serverAllowlist = (Array.isArray(body.firewallAllowlist)
        ? body.firewallAllowlist
        : []
      )
        .map(parseFirewallEntry)
        .filter((e): e is FirewallEntry => e !== null);
      if (serverAllowlist.length > 0) setAllowlist(serverAllowlist);
    } catch {
      setLoadError("Couldn't reach the server to load SSO settings — check your connection and reload.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setAllowlist(localFirewallAllowlist());
    void load();
  }, [load]);

  /** Run one mutation, then reload from GET so the panel always
   *  shows server truth rather than an optimistic guess. */
  async function mutate(
    key: string,
    init: RequestInit & { query?: string },
    successText: string
  ) {
    setBusy(key);
    setMessage(null);
    try {
      const { ok, status, body } = await ssoFetch(init);
      if (!ok) {
        setMessage({ ok: false, text: errorMessage(status, body, "That change couldn't be saved.") });
        return;
      }
      setMessage({
        ok: true,
        text: typeof body.message === "string" && body.message ? body.message : successText,
      });
      await load();
    } catch {
      setMessage({ ok: false, text: "Couldn't reach the server — nothing was changed. Check your connection and try again." });
    } finally {
      setBusy(null);
    }
  }

  async function addDomain() {
    const domain = normalizeSsoDomain(newDomain);
    if (!domain) {
      setMessage({ ok: false, text: "Enter a domain like school.org or students.school.org — no @, no https://, no path." });
      return;
    }
    await mutate(
      "add-domain",
      {
        method: "POST",
        body: JSON.stringify({ action: "add-domain", domain, roleMapping: newRole }),
      },
      `${domain} added (unverified — it maps nobody until you mark it verified).`
    );
    setNewDomain("");
  }

  async function copyAllowlist() {
    const text = allowlist.map((e) => e.domain).join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setMessage({ ok: false, text: "Copying was blocked by the browser — select the list below and copy it manually." });
    }
  }

  const selectClass =
    "rounded-lg border border-ink-300 px-2 py-1.5 text-sm dark:border-ink-600 dark:bg-ink-800";

  return (
    <section className="rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800">
      <h2 className="font-bold text-ink-900 dark:text-white">SSO &amp; email-domain allowlist</h2>
      <p className="mt-1 text-sm text-ink-600 dark:text-ink-300">
        People who sign in with an email on a <strong>verified</strong> domain (or a subdomain
        of it, e.g. students.school.org) are mapped to the role you pick here — &quot;Auto&quot;
        detects it from the subdomain. An unverified domain maps nobody, so mark a domain
        verified only once you&apos;ve confirmed it really belongs to your school. Individual
        staff overrides below always win over the domain mapping.
      </p>

      {message && (
        <p
          role="status"
          className={`mt-2 rounded-lg px-3 py-2 text-sm font-semibold ${
            message.ok
              ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"
              : "bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-200"
          }`}
        >
          {message.text}
        </p>
      )}

      {loading ? (
        <p className="mt-3 flex items-center gap-2 text-sm">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading SSO settings…
        </p>
      ) : loadError ? (
        <div className="mt-3">
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-700 dark:bg-red-950 dark:text-red-200">
            {loadError}
          </p>
          <button
            type="button"
            onClick={() => { setLoading(true); void load(); }}
            className="mt-2 rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-bold text-white"
          >
            Retry
          </button>
        </div>
      ) : (
        <>
          {/* Domain / subdomain allowlist CRUD */}
          <div className="mt-3 space-y-2">
            {domains.length === 0 && (
              <p className="text-sm text-ink-500 dark:text-ink-400">
                No domains allowed yet — add your school&apos;s email domain below.
              </p>
            )}
            {domains.map((d) => (
              <div
                key={d.id}
                className="flex flex-wrap items-center gap-2 rounded-xl bg-ink-50 px-3 py-2 dark:bg-ink-900"
              >
                <span className="font-mono text-sm font-bold text-ink-900 dark:text-white">{d.domain}</span>
                {d.verified ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-extrabold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
                    <BadgeCheck className="h-3.5 w-3.5" /> Verified
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-extrabold text-amber-900 dark:bg-amber-950 dark:text-amber-200">
                    <ShieldAlert className="h-3.5 w-3.5" /> Not verified
                  </span>
                )}
                <label className="ml-auto flex items-center gap-1 text-xs font-semibold text-ink-600 dark:text-ink-300">
                  Maps to
                  <select
                    aria-label={`Role for ${d.domain}`}
                    value={d.roleMapping}
                    disabled={busy !== null}
                    onChange={(e) =>
                      void mutate(
                        `role-${d.id}`,
                        {
                          method: "PATCH",
                          body: JSON.stringify({ id: d.id, roleMapping: e.target.value }),
                        },
                        `${d.domain} now maps to ${roleLabel(e.target.value)}.`
                      )
                    }
                    className={selectClass}
                  >
                    {MAPPING_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() =>
                    void mutate(
                      `verify-${d.id}`,
                      {
                        method: "PATCH",
                        body: JSON.stringify({ id: d.id, verified: !d.verified }),
                      },
                      d.verified ? `${d.domain} is no longer marked verified.` : `${d.domain} marked verified.`
                    )
                  }
                  className="rounded-lg border border-ink-300 px-2.5 py-1.5 text-xs font-bold disabled:opacity-50 dark:border-ink-600"
                >
                  {busy === `verify-${d.id}` ? "Saving…" : d.verified ? "Unverify" : "Mark verified"}
                </button>
                <button
                  type="button"
                  disabled={busy !== null}
                  aria-label={`Remove ${d.domain}`}
                  onClick={() => {
                    if (!window.confirm(`Remove ${d.domain} from the allowlist? People signing in with that domain will no longer be auto-mapped.`)) return;
                    void mutate(
                      `delete-${d.id}`,
                      { method: "DELETE", query: `?id=${encodeURIComponent(d.id)}` },
                      `${d.domain} removed from the allowlist.`
                    );
                  }}
                  className="rounded-lg border border-red-300 px-2.5 py-1.5 text-xs font-bold text-red-700 disabled:opacity-50 dark:border-red-800 dark:text-red-300"
                >
                  <Trash2 className="inline h-3.5 w-3.5" /> Remove
                </button>
              </div>
            ))}
          </div>

          <div className="mt-3 flex flex-wrap items-end gap-2">
            <div className="min-w-52 flex-1">
              <label htmlFor="sso-new-domain" className="text-sm font-semibold">
                Add a domain or subdomain
              </label>
              <input
                id="sso-new-domain"
                value={newDomain}
                onChange={(e) => setNewDomain(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && newDomain.trim()) void addDomain(); }}
                placeholder="students.school.org"
                autoComplete="off"
                className="mt-1 w-full rounded-lg border border-ink-300 px-2 py-1.5 font-mono text-sm dark:border-ink-600 dark:bg-ink-800"
              />
            </div>
            <label className="flex flex-col gap-1 text-sm font-semibold">
              Maps to
              <select
                aria-label="Role for the new domain"
                value={newRole}
                onChange={(e) => setNewRole(e.target.value as RoleMapping)}
                className={selectClass}
              >
                {MAPPING_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            </label>
            <button
              type="button"
              disabled={busy !== null || !newDomain.trim()}
              onClick={() => void addDomain()}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
            >
              {busy === "add-domain" ? "Adding…" : "Add domain"}
            </button>
          </div>

          {/* Staff override table */}
          <h3 className="mt-5 font-bold text-ink-900 dark:text-white">Staff overrides</h3>
          <p className="mt-1 text-sm text-ink-600 dark:text-ink-300">
            Promote a person above what their email domain maps to, or revoke an override back
            to Student. This changes that one account only.
          </p>
          {staff.length === 0 ? (
            <p className="mt-2 text-sm text-ink-500 dark:text-ink-400">
              No staff accounts to override yet.
            </p>
          ) : (
            <div className="mt-2 overflow-x-auto">
              <table className="w-full min-w-[32rem] text-left text-sm">
                <thead>
                  <tr className="text-xs uppercase tracking-wide text-ink-500 dark:text-ink-400">
                    <th className="py-1 pr-2 font-bold">Person</th>
                    <th className="py-1 pr-2 font-bold">Current role</th>
                    <th className="py-1 pr-2 font-bold">Override to</th>
                    <th className="py-1 font-bold">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {staff.map((s) => {
                    const choice =
                      staffRoleChoice[s.userId] ??
                      (STAFF_ROLE_OPTIONS.some((o) => o.value === s.role)
                        ? (s.role as Exclude<SchoolRole, "student">)
                        : "teacher");
                    return (
                      <tr key={s.userId} className="border-t border-ink-100 dark:border-ink-700">
                        <td className="py-2 pr-2">
                          <span className="font-semibold text-ink-900 dark:text-white">
                            {s.name ?? s.email ?? s.userId}
                          </span>
                          {s.name && s.email && (
                            <span className="block text-xs text-ink-500 dark:text-ink-400">{s.email}</span>
                          )}
                        </td>
                        <td className="py-2 pr-2">
                          {roleLabel(s.role)}
                          {s.status && s.status !== "approved" && (
                            <span className="block text-xs font-semibold text-amber-700 dark:text-amber-300">
                              {s.status}
                            </span>
                          )}
                        </td>
                        <td className="py-2 pr-2">
                          <select
                            aria-label={`Override role for ${s.name ?? s.email ?? s.userId}`}
                            value={choice}
                            disabled={busy !== null}
                            onChange={(e) =>
                              setStaffRoleChoice((prev) => ({
                                ...prev,
                                [s.userId]: e.target.value as Exclude<SchoolRole, "student">,
                              }))
                            }
                            className={selectClass}
                          >
                            {STAFF_ROLE_OPTIONS.map((o) => (
                              <option key={o.value} value={o.value}>{o.label}</option>
                            ))}
                          </select>
                        </td>
                        <td className="py-2">
                          <div className="flex gap-1.5">
                            <button
                              type="button"
                              disabled={busy !== null}
                              onClick={() =>
                                void mutate(
                                  `promote-${s.userId}`,
                                  {
                                    method: "POST",
                                    body: JSON.stringify({
                                      action: "staff-override",
                                      userId: s.userId,
                                      role: choice,
                                    }),
                                  },
                                  `${s.name ?? s.email ?? "That account"} is now ${roleLabel(choice)}.`
                                )
                              }
                              className="rounded-lg bg-indigo-600 px-2.5 py-1.5 text-xs font-bold text-white disabled:opacity-50"
                            >
                              {busy === `promote-${s.userId}` ? "Saving…" : "Promote"}
                            </button>
                            <button
                              type="button"
                              disabled={busy !== null || s.role === "student"}
                              onClick={() => {
                                if (!window.confirm(`Revoke ${s.name ?? s.email ?? "this account"}'s staff override and set them back to Student?`)) return;
                                void mutate(
                                  `revoke-${s.userId}`,
                                  {
                                    method: "POST",
                                    body: JSON.stringify({
                                      action: "staff-override-revoke",
                                      userId: s.userId,
                                    }),
                                  },
                                  `${s.name ?? s.email ?? "That account"} is back to Student.`
                                );
                              }}
                              className="rounded-lg border border-ink-300 px-2.5 py-1.5 text-xs font-bold disabled:opacity-50 dark:border-ink-600"
                            >
                              {busy === `revoke-${s.userId}` ? "Saving…" : "Revoke"}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {/* Firewall allowlist */}
      <h3 className="mt-5 font-bold text-ink-900 dark:text-white">Firewall allowlist</h3>
      <p className="mt-1 text-sm text-ink-600 dark:text-ink-300">
        Give these hostnames to whoever runs your school firewall / web filter so StudySMART
        and Google sign-in load on the school network.
      </p>
      <textarea
        readOnly
        aria-label="Firewall allowlist hostnames"
        value={allowlist.map((e) => e.domain).join("\n")}
        rows={Math.max(2, allowlist.length)}
        onFocus={(e) => e.target.select()}
        className="mt-2 w-full rounded-lg border border-ink-300 px-2 py-1.5 font-mono text-sm dark:border-ink-600 dark:bg-ink-900"
      />
      <button
        type="button"
        disabled={allowlist.length === 0}
        onClick={() => void copyAllowlist()}
        className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
      >
        <Copy className="h-4 w-4" /> {copied ? "Copied!" : "Copy Firewall Allowlist"}
      </button>
      {allowlist.some((e) => e.purpose) && (
        <ul className="mt-2 space-y-0.5 text-xs text-ink-500 dark:text-ink-400">
          {allowlist
            .filter((e) => e.purpose)
            .map((e) => (
              <li key={e.domain}>
                <span className="font-mono font-semibold">{e.domain}</span> — {e.purpose}
              </li>
            ))}
        </ul>
      )}
    </section>
  );
}
