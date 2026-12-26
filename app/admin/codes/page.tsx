"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ADMIN_CODE_KINDS,
  ADMIN_CODE_KIND_LABELS,
  adminCodeQrFilename,
  adminCodeQrPayload,
  filterAdminCodes,
  revokeConfirmMessage,
  type AdminCodeKind,
  type AdminCodeRow,
} from "@/lib/adminCodes";

/**
 * /admin/codes — Founder Master Code & QR Manager (Wave 38 Job D;
 * checklist §1). Founder-passcode gated (same cookie as
 * /admin/outreach and /admin/ai-lab). Lists every real code from
 * the four code tables via /api/admin/codes, with search, copy,
 * QR PNG download, revoke, and manual creation.
 *
 * QR honesty (lib/adminCodes.ts): classroom QRs open the real
 * Join Class flow; Scholar/VIP/role QRs encode the code text to
 * type in — no scan-to-auto-link handler exists for those yet,
 * and this page says so instead of implying one.
 */

type AuthState = "loading" | "unconfigured" | "locked" | "authed";
type School = { id: string; name: string; domain: string };
type PilotSet = { setId: string; schoolName: string; status: string;
  schoolCode?: string;
  daysRemaining: number | null; expiresAt: string | null;
  codes: { type: string; code: string; linked: number;
           max: number | null; status: string }[] };

const inputCls =
  "w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900";
const btnPrimary =
  "rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50";
const btnSmall =
  "rounded-md border border-gray-300 px-2 py-1 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50";

export default function AdminCodesPage() {
  const [auth, setAuth] = useState<AuthState>("loading");
  const [passcode, setPasscode] = useState("");
  const [authError, setAuthError] = useState("");
  const [rows, setRows] = useState<AdminCodeRow[]>([]);
  const [pilotSets, setPilotSets] = useState<PilotSet[]>([]);
  const [schools, setSchools] = useState<School[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [loadError, setLoadError] = useState("");
  const [query, setQuery] = useState("");
  const [kindFilter, setKindFilter] = useState<AdminCodeKind | "all">("all");
  const [notice, setNotice] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [sandboxSchool, setSandboxSchool] = useState("");
  const [sandboxResult, setSandboxResult] = useState("");

  // Create form
  const [createKind, setCreateKind] = useState<AdminCodeKind>("scholar");
  const [createSchoolId, setCreateSchoolId] = useState("");
  const [createRole, setCreateRole] = useState("student");
  const [className, setClassName] = useState("");
  const [teacherId, setTeacherId] = useState("");
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    setLoadError("");
    try {
      const res = await fetch("/api/admin/codes");
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.ok) {
        setLoadError(
          body?.error ?? "Codes couldn't be loaded. Try again in a moment."
        );
        return;
      }
      setRows(body.rows ?? []);
      setPilotSets(body.pilotSets ?? []);
      setSchools(body.schools ?? []);
      setWarnings(body.warnings ?? []);
    } catch {
      setLoadError("Codes couldn't be loaded. Check your connection.");
    }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/outreach/auth");
        const body = await res.json().catch(() => null);
        if (!body?.configured) {
          setAuth("unconfigured");
        } else if (body.authed) {
          setAuth("authed");
          void load();
        } else {
          setAuth("locked");
        }
      } catch {
        setAuth("locked");
      }
    })();
  }, [load]);

  async function unlock() {
    setAuthError("");
    try {
      const res = await fetch("/api/outreach/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ passcode }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.ok) {
        setAuthError(body?.error ?? "That passcode isn't right.");
        return;
      }
      setPasscode("");
      setAuth("authed");
      void load();
    } catch {
      setAuthError("Couldn't check the passcode. Try again.");
    }
  }

  async function pilotAction(action: string, setId?: string) {
    setBusyId(setId ?? action);
    try {
      const res = await fetch("/api/admin/codes", { method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, setId }) });
      const body = await res.json().catch(() => null);
      setNotice(body?.ok
        ? action === "generate-outreach"
          ? `Pilot sets ready for ${body.schools} outreach schools (${body.created} new).`
          : `Done: ${action}.`
        : body?.error ?? "That didn't work.");
      if (body?.ok) void load();
    } catch { setNotice("That didn't work — check your connection."); }
    setBusyId(null);
  }

  async function sandbox(action: string) {
    setBusyId(action); setSandboxResult("");
    try {
      const res = await fetch("/api/admin/health-actions", { method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, schoolName: sandboxSchool.trim() || undefined }) });
      const body = await res.json().catch(() => null);
      setSandboxResult(body?.report
        ? `${body.report.subject}\n\n${body.report.body}`
        : JSON.stringify(body, null, 2));
      if (body?.ok) void load();
    } catch { setSandboxResult("Sandbox request failed — check your connection."); }
    setBusyId(null);
  }

  const visible = useMemo(
    () => filterAdminCodes(rows, query, kindFilter),
    [rows, query, kindFilter]
  );

  async function copyCode(row: AdminCodeRow) {
    try {
      await navigator.clipboard.writeText(row.code);
      setNotice(`Copied ${row.code}`);
    } catch {
      setNotice(`Copy failed — the code is ${row.code}`);
    }
  }

  async function downloadQr(row: AdminCodeRow) {
    setBusyId(row.id);
    try {
      const QRCode = (await import("qrcode")).default;
      const payload = adminCodeQrPayload(window.location.origin, row);
      const dataUrl = await QRCode.toDataURL(payload, {
        width: 512,
        margin: 2,
      });
      const a = document.createElement("a");
      a.href = dataUrl;
      a.download = adminCodeQrFilename(row);
      a.click();
      setNotice(`QR PNG downloaded for ${row.code}`);
    } catch {
      setNotice(`QR couldn't be made for ${row.code} — try again.`);
    } finally {
      setBusyId(null);
    }
  }

  async function revoke(row: AdminCodeRow) {
    if (!window.confirm(revokeConfirmMessage(row))) return;
    setBusyId(row.id);
    try {
      const res = await fetch("/api/admin/codes", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: row.kind, id: row.id }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.ok) {
        setNotice(body?.error ?? "Revoke failed — the code is unchanged.");
        return;
      }
      setNotice(`Revoked ${row.code}`);
      void load();
    } catch {
      setNotice("Revoke failed — check your connection. The code is unchanged.");
    } finally {
      setBusyId(null);
    }
  }

  async function create() {
    setCreating(true);
    setNotice("");
    try {
      const res = await fetch("/api/admin/codes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: createKind,
          schoolId: createSchoolId || undefined,
          role: createKind === "role" ? createRole : undefined,
          name: createKind === "classroom" ? className : undefined,
          teacherId: createKind === "classroom" ? teacherId : undefined,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.ok) {
        setNotice(body?.error ?? "The code couldn't be created.");
        return;
      }
      setNotice(`Created ${body.code} — it's in the list below.`);
      setClassName("");
      void load();
    } catch {
      setNotice("The code couldn't be created — check your connection.");
    } finally {
      setCreating(false);
    }
  }

  if (auth === "loading") {
    return <main className="mx-auto max-w-3xl p-6 text-sm">Loading…</main>;
  }
  if (auth === "unconfigured") {
    return (
      <main className="mx-auto max-w-3xl p-6">
        <h1 className="text-xl font-bold">Founder Code &amp; QR Manager</h1>
        <p className="mt-3 text-sm text-gray-700">
          This dashboard isn&apos;t configured yet — set OUTREACH_PASSCODE in
          the environment first.
        </p>
      </main>
    );
  }
  if (auth === "locked") {
    return (
      <main className="mx-auto max-w-md p-6">
        <h1 className="text-xl font-bold">Founder Code &amp; QR Manager</h1>
        <p className="mt-2 text-sm text-gray-700">
          This manager is for the StudySMART founder only. Enter the founder
          passcode.
        </p>
        <input
          type="password"
          value={passcode}
          onChange={(e) => setPasscode(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void unlock();
          }}
          className={`${inputCls} mt-4`}
          placeholder="Founder passcode"
          aria-label="Founder passcode"
        />
        {authError && (
          <p className="mt-2 text-sm text-red-700">{authError}</p>
        )}
        <button
          type="button"
          onClick={() => void unlock()}
          className={`${btnPrimary} mt-4`}
        >
          Unlock
        </button>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-5xl p-6">
      <h1 className="text-2xl font-bold">Founder Code &amp; QR Manager</h1>
      <p className="mt-2 text-sm text-gray-700">
        Every Scholar, VIP pilot, school role, and classroom code in the
        database. Classroom QRs open the Join Class flow when scanned;
        Scholar, VIP, and role QRs contain the code text to type into the
        matching entry box (scan-to-auto-link doesn&apos;t exist for those
        yet).
      </p>
      <p className="mt-2 text-sm">
        <a href="/admin/outreach" className="text-indigo-700 underline">
          Outreach
        </a>{" "}
        ·{" "}
        <a href="/admin/ai-lab" className="text-indigo-700 underline">
          AI Lab
        </a>
      </p>

      {warnings.length > 0 && (
        <div className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-semibold">
            Some code tables couldn&apos;t be read — those codes are missing
            from this list, not gone:
          </p>
          <ul className="mt-1 list-disc pl-5">
            {warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </div>
      )}
      {loadError && (
        <p className="mt-4 rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800">
          {loadError}
        </p>
      )}
      {notice && (
        <p className="mt-4 rounded-lg border border-gray-300 bg-gray-50 p-3 text-sm text-gray-800">
          {notice}
        </p>
      )}

      <section className="mt-6 rounded-xl border border-indigo-200 p-4">
        <h2 className="text-base font-bold">Master pilot code sets (30-day)</h2>
        <p className="mt-1 text-sm text-gray-600">
          Every school&apos;s 4 codes (STU/TCH/ADM/TECH). The 30 days start
          when the first code is activated and end together. Teachers cap
          at 5 during pilot; paid schools have no limit.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button className={btnPrimary} disabled={busyId !== null}
            onClick={() => pilotAction("generate-outreach")}>
            Generate sets for all outreach schools
          </button>
          <button className={btnSmall} disabled={busyId !== null}
            onClick={() => pilotAction("expire-sweep")}>
            Run expiry sweep
          </button>
        </div>
        {pilotSets.length === 0 ? (
          <p className="mt-3 text-sm text-gray-500">
            No pilot sets yet — generate them above (needs migration 0078 live).
          </p>
        ) : (
          <div className="mt-4 space-y-3">
            {pilotSets.map((set) => (
              <div key={set.setId} className="rounded-lg border border-gray-200 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="text-sm">{set.schoolName}</strong>
                  <span className="text-xs font-semibold uppercase">{set.status}</span>
                  <span className="text-xs text-gray-500">
                    {set.status === "paid" ? "Paid — no expiry"
                      : set.daysRemaining === null ? "Not activated yet (30 days on first use)"
                      : `${set.daysRemaining} days remaining`}
                  </span>
                  <span className="ml-auto flex gap-1">
                    <button className={btnSmall} disabled={busyId !== null}
                      onClick={() => pilotAction("extend", set.setId)}>Extend +30d</button>
                    <button className={btnSmall} disabled={busyId !== null}
                      onClick={() => pilotAction("renew", set.setId)}>Renew</button>
                    <button className={btnSmall} disabled={busyId !== null}
                      onClick={() => pilotAction("revoke-set", set.setId)}>Revoke</button>
                  </span>
                </div>
                <p className="mt-2 text-sm">
                  <span className="font-semibold">School code (the one code emailed): </span>
                  <code className="font-bold text-indigo-700">
                    {set.schoolCode || "not generated yet"}
                  </code>
                </p>
                <ul className="mt-2 grid gap-1 text-sm sm:grid-cols-2">
                  {set.codes.map((c) => (
                    <li key={c.code} className="flex justify-between gap-2">
                      <code>{c.code}</code>
                      <span className="text-xs text-gray-500">
                        {c.linked} linked{c.max ? ` / ${c.max}` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="mt-6 rounded-xl border border-amber-300 p-4">
        <h2 className="text-base font-bold">Test Sandbox — time-travel (test schools only)</h2>
        <p className="mt-1 text-sm text-gray-600">
          Simulate Day 25 (Pilot Impact Report preview from real usage) or
          Day 30 expiration (all 4 codes expire, lock screen triggers) on a
          TEST school set. Real schools are refused. Reset restores the set.
        </p>
        <input className={inputCls + " mt-3"} placeholder="Test school name (blank = the only test set)"
          value={sandboxSchool} onChange={(e) => setSandboxSchool(e.target.value)} />
        <div className="mt-3 flex flex-wrap gap-2">
          <button className={btnSmall} disabled={busyId !== null}
            onClick={() => sandbox("sandbox-day25")}>Simulate Day 25 (Pilot Impact Report)</button>
          <button className={btnSmall} disabled={busyId !== null}
            onClick={() => sandbox("sandbox-day30")}>Simulate Day 30 Expiration</button>
          <button className={btnSmall} disabled={busyId !== null}
            onClick={() => sandbox("sandbox-reset")}>Reset test set</button>
        </div>
        {sandboxResult && (
          <pre className="mt-3 max-h-96 overflow-auto whitespace-pre-wrap rounded-lg bg-gray-50 p-3 text-xs">{sandboxResult}</pre>
        )}
      </section>

      <section className="mt-6 rounded-xl border border-gray-200 p-4">
        <h2 className="text-base font-bold">Create a code</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="text-sm">
            Type
            <select
              value={createKind}
              onChange={(e) =>
                setCreateKind(e.target.value as AdminCodeKind)
              }
              className={inputCls}
            >
              {ADMIN_CODE_KINDS.map((k) => (
                <option key={k} value={k}>
                  {ADMIN_CODE_KIND_LABELS[k]}
                </option>
              ))}
            </select>
          </label>
          {createKind !== "scholar" && (
            <label className="text-sm">
              School
              <select
                value={createSchoolId}
                onChange={(e) => setCreateSchoolId(e.target.value)}
                className={inputCls}
              >
                <option value="">Choose a school…</option>
                {schools.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.domain})
                  </option>
                ))}
              </select>
            </label>
          )}
          {createKind === "role" && (
            <label className="text-sm">
              Role
              <select
                value={createRole}
                onChange={(e) => setCreateRole(e.target.value)}
                className={inputCls}
              >
                <option value="student">Student</option>
                <option value="teacher">Teacher</option>
                <option value="administration">Administration</option>
                <option value="principal">Principal</option>
                <option value="tech_department">Tech Department</option>
              </select>
            </label>
          )}
          {createKind === "classroom" && (
            <>
              <label className="text-sm">
                Class name
                <input
                  value={className}
                  onChange={(e) => setClassName(e.target.value)}
                  className={inputCls}
                  placeholder="Algebra P2"
                />
              </label>
              <label className="text-sm">
                Teacher account id (UUID)
                <input
                  value={teacherId}
                  onChange={(e) => setTeacherId(e.target.value)}
                  className={inputCls}
                  placeholder="The teacher account this class belongs to"
                />
              </label>
            </>
          )}
        </div>
        {createKind === "role" && (
          <p className="mt-2 text-xs text-gray-600">
            One live shared code per school and role — creating over an
            existing one is refused; revoke the old code first.
          </p>
        )}
        <button
          type="button"
          onClick={() => void create()}
          disabled={creating}
          className={`${btnPrimary} mt-3`}
        >
          {creating ? "Creating…" : "Create code"}
        </button>
      </section>

      <div className="mt-6 flex flex-wrap gap-3">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="min-w-56 flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm"
          placeholder="Search code, school, label, status…"
          aria-label="Search codes"
        />
        <select
          value={kindFilter}
          onChange={(e) =>
            setKindFilter(e.target.value as AdminCodeKind | "all")
          }
          className="rounded-lg border border-gray-300 px-3 py-2 text-sm"
          aria-label="Filter by type"
        >
          <option value="all">All types</option>
          {ADMIN_CODE_KINDS.map((k) => (
            <option key={k} value={k}>
              {ADMIN_CODE_KIND_LABELS[k]}
            </option>
          ))}
        </select>
        <button type="button" onClick={() => void load()} className={btnSmall}>
          Refresh
        </button>
      </div>

      <p className="mt-3 text-sm text-gray-600">
        Showing {visible.length} of {rows.length} codes.
      </p>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-gray-200 text-gray-600">
              <th className="py-2 pr-3">Code</th>
              <th className="py-2 pr-3">Type</th>
              <th className="py-2 pr-3">Label</th>
              <th className="py-2 pr-3">School</th>
              <th className="py-2 pr-3">Status</th>
              <th className="py-2">Actions</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((row) => (
              <tr key={`${row.kind}-${row.id}`} className="border-b border-gray-100">
                <td className="py-2 pr-3 font-mono text-xs">{row.code}</td>
                <td className="py-2 pr-3">
                  {ADMIN_CODE_KIND_LABELS[row.kind]}
                </td>
                <td className="py-2 pr-3">{row.label}</td>
                <td className="py-2 pr-3">{row.schoolName ?? "—"}</td>
                <td className="py-2 pr-3">{row.status}</td>
                <td className="py-2">
                  <div className="flex flex-wrap gap-1">
                    <button
                      type="button"
                      className={btnSmall}
                      onClick={() => void copyCode(row)}
                    >
                      Copy
                    </button>
                    <button
                      type="button"
                      className={btnSmall}
                      disabled={busyId === row.id}
                      onClick={() => void downloadQr(row)}
                    >
                      QR PNG
                    </button>
                    {row.revocable ? (
                      <button
                        type="button"
                        className={`${btnSmall} text-red-700`}
                        disabled={busyId === row.id}
                        onClick={() => void revoke(row)}
                      >
                        Revoke
                      </button>
                    ) : (
                      <span className="px-1 text-xs text-gray-500">
                        redeemed — kept
                      </span>
                    )}
                  </div>
                </td>
              </tr>
            ))}
            {visible.length === 0 && (
              <tr>
                <td colSpan={6} className="py-4 text-gray-600">
                  No codes match. Create one above, or clear the search.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </main>
  );
}
