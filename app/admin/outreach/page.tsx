"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  DRIP_TEMPLATES,
  OUTREACH_STAGES,
  outreachToCsv,
  parseOutreachCsv,
  validateOutreachSchoolInput,
  type DripTemplate,
  type OutreachSchool,
  type OutreachStage,
} from "@/lib/outreach";
import { generateVipCodeBatch } from "@/lib/schoolCodes";

/**
 * /admin/outreach — founder outreach dashboard (Dec 5, gap-closure job 1).
 *
 * Password-gated: the passcode is checked by /api/outreach/auth
 * against the OUTREACH_PASSCODE env var. If that var is unset the page
 * shows one honest line ("Outreach dashboard isn't configured yet")
 * and nothing else — no form, no tracker, no fake data.
 *
 * Tracker rows come from the outreach_schools table (migration 0021)
 * through /api/outreach/schools (service-role key, server-side only —
 * the table has no public RLS policies by design). If the migration
 * isn't applied yet, or the service-role key isn't set, the page says
 * so instead of showing an empty table as if there were no schools.
 *
 * Drip templates are editable here, but the edits live in this page's
 * state only — they are NOT saved server-side (no templates table
 * yet). "Preview due emails" shows what the drip route would send
 * with the repo defaults; "Send due now" uses your edited templates
 * for that one attempt, and today it honestly reports that no mail
 * sender is wired yet (501) instead of pretending to send.
 *
 * VIP codes generated here are values only — a code works only once
 * it is inserted into school_vip_codes for a registered school
 * (create it in /school-admin). The page says so next to the output.
 */

type AuthState =
  | { phase: "loading" }
  | { phase: "unconfigured" }
  | { phase: "locked" }
  | { phase: "authed" };

type Draft = {
  schoolId: string;
  schoolName: string;
  to: string;
  step: number;
  subject: string;
  body: string;
};

async function readJson(res: Response): Promise<Record<string, unknown>> {
  try {
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return {};
  }
}

const inputCls =
  "w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-indigo-500";
const btnPrimary =
  "rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50";
const btnSecondary =
  "rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50";

export default function OutreachDashboardPage() {
  const [auth, setAuth] = useState<AuthState>({ phase: "loading" });
  const [passcode, setPasscode] = useState("");
  const [authError, setAuthError] = useState("");

  const [schools, setSchools] = useState<OutreachSchool[]>([]);
  const [trackerError, setTrackerError] = useState("");
  const [trackerLoading, setTrackerLoading] = useState(false);

  const [newSchool, setNewSchool] = useState({
    name: "",
    contact_email: "",
    domain: "",
    status: "contacted" as OutreachStage,
    notes: "",
  });
  const [formError, setFormError] = useState("");
  const [formBusy, setFormBusy] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState({ name: "", contact_email: "", domain: "", notes: "" });

  const [csvMessage, setCsvMessage] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [templates, setTemplates] = useState<DripTemplate[]>(DRIP_TEMPLATES);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [dripMessage, setDripMessage] = useState("");
  const [dripBusy, setDripBusy] = useState(false);

  const [vipCount, setVipCount] = useState(10);
  const [vipPrefix, setVipPrefix] = useState("SCHOOL");
  const [vipCodes, setVipCodes] = useState<string[]>([]);
  const [vipError, setVipError] = useState("");
  const [copied, setCopied] = useState(false);

  const loadSchools = useCallback(async () => {
    setTrackerLoading(true);
    setTrackerError("");
    try {
      const res = await fetch("/api/outreach/schools");
      const body = await readJson(res);
      if (!res.ok || body.ok !== true) {
        setSchools([]);
        setTrackerError(
          typeof body.error === "string"
            ? body.error
            : "Couldn't load the tracker."
        );
        return;
      }
      setSchools(Array.isArray(body.schools) ? (body.schools as OutreachSchool[]) : []);
    } catch {
      setSchools([]);
      setTrackerError("Couldn't reach the tracker — check your connection and try again.");
    } finally {
      setTrackerLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/outreach/auth");
        const body = await readJson(res);
        if (cancelled) return;
        if (body.configured !== true) {
          setAuth({ phase: "unconfigured" });
          return;
        }
        if (body.authed === true) {
          setAuth({ phase: "authed" });
          return;
        }
        setAuth({ phase: "locked" });
      } catch {
        if (!cancelled) setAuth({ phase: "locked" });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (auth.phase === "authed") void loadSchools();
  }, [auth.phase, loadSchools]);

  async function submitPasscode(e: React.FormEvent) {
    e.preventDefault();
    setAuthError("");
    const res = await fetch("/api/outreach/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode }),
    });
    const body = await readJson(res);
    if (res.ok && body.authed === true) {
      setPasscode("");
      setAuth({ phase: "authed" });
      return;
    }
    setAuthError(
      typeof body.error === "string" ? body.error : "That passcode isn't right."
    );
  }

  async function logout() {
    await fetch("/api/outreach/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "logout" }),
    });
    setAuth({ phase: "locked" });
    setSchools([]);
  }

  async function addSchool(e: React.FormEvent) {
    e.preventDefault();
    setFormError("");
    const validationError = validateOutreachSchoolInput(newSchool);
    if (validationError) {
      setFormError(validationError);
      return;
    }
    setFormBusy(true);
    try {
      const res = await fetch("/api/outreach/schools", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(newSchool),
      });
      const body = await readJson(res);
      if (!res.ok || body.ok !== true) {
        setFormError(typeof body.error === "string" ? body.error : "Couldn't add that school.");
        return;
      }
      setNewSchool({ name: "", contact_email: "", domain: "", status: "contacted", notes: "" });
      await loadSchools();
    } catch {
      setFormError("Couldn't reach the tracker — check your connection and try again.");
    } finally {
      setFormBusy(false);
    }
  }

  async function updateSchool(id: string, updates: Partial<OutreachSchool>) {
    const res = await fetch("/api/outreach/schools", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, ...updates }),
    });
    const body = await readJson(res);
    if (!res.ok || body.ok !== true) {
      setTrackerError(typeof body.error === "string" ? body.error : "Couldn't update that school.");
      return;
    }
    await loadSchools();
  }

  async function deleteSchool(id: string, name: string) {
    if (!window.confirm(`Remove ${name} from the tracker? This can't be undone.`)) return;
    const res = await fetch("/api/outreach/schools", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
    });
    const body = await readJson(res);
    if (!res.ok || body.ok !== true) {
      setTrackerError(typeof body.error === "string" ? body.error : "Couldn't delete that school.");
      return;
    }
    await loadSchools();
  }

  function exportCsv() {
    const blob = new Blob([outreachToCsv(schools)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `studysmart-outreach-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    setCsvMessage(`Exported ${schools.length} school${schools.length === 1 ? "" : "s"} to CSV.`);
  }

  async function importCsv(file: File) {
    setCsvMessage("");
    const text = await file.text();
    const { rows, errors } = parseOutreachCsv(text);
    const messages: string[] = [];
    let added = 0;
    for (const row of rows) {
      const res = await fetch("/api/outreach/schools", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(row),
      });
      const body = await readJson(res);
      if (res.ok && body.ok === true) added++;
      else messages.push(`"${row.name}": ${typeof body.error === "string" ? body.error : "couldn't be added."}`);
    }
    messages.push(...errors);
    setCsvMessage(
      `Imported ${added} of ${rows.length} row${rows.length === 1 ? "" : "s"}` +
        (messages.length > 0 ? ` — ${messages.length} problem${messages.length === 1 ? "" : "s"}: ${messages.join(" ")}` : ".")
    );
    await loadSchools();
  }

  async function previewDrip() {
    setDripBusy(true);
    setDripMessage("");
    try {
      const res = await fetch("/api/outreach/drip");
      const body = await readJson(res);
      if (!res.ok || body.ok !== true) {
        setDrafts([]);
        setDripMessage(typeof body.error === "string" ? body.error : "Couldn't load the due emails.");
        return;
      }
      setDrafts(Array.isArray(body.drafts) ? (body.drafts as Draft[]) : []);
      setDripMessage(
        (body.drafts as Draft[] | undefined)?.length === 0
          ? "Nothing is due right now — every school is either finished with the drip or waiting for its next send date."
          : `Dry-run list only — nothing was sent. Showing the repo's default templates; your edits below are used only when you press "Send due now".`
      );
    } catch {
      setDrafts([]);
      setDripMessage("Couldn't reach the drip route — check your connection and try again.");
    } finally {
      setDripBusy(false);
    }
  }

  async function sendDrip() {
    setDripBusy(true);
    setDripMessage("");
    try {
      const res = await fetch("/api/outreach/drip", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ templates }),
      });
      const body = await readJson(res);
      setDrafts(Array.isArray(body.drafts) ? (body.drafts as Draft[]) : []);
      // Today this is always the honest 501: no mail sender is wired.
      setDripMessage(
        typeof body.error === "string"
          ? body.error
          : "Nothing was sent."
      );
    } catch {
      setDripMessage("Couldn't reach the drip route — check your connection and try again.");
    } finally {
      setDripBusy(false);
    }
  }

  function generateCodes() {
    setVipError("");
    setCopied(false);
    try {
      setVipCodes(generateVipCodeBatch(vipCount, { prefix: vipPrefix }));
    } catch (err) {
      setVipCodes([]);
      setVipError(err instanceof Error ? err.message : "Couldn't generate codes.");
    }
  }

  async function copyCodes() {
    try {
      await navigator.clipboard.writeText(vipCodes.join("\n"));
      setCopied(true);
    } catch {
      setVipError("Copy didn't work in this browser — select the codes and copy them manually.");
    }
  }

  if (auth.phase === "loading") {
    return (
      <main className="mx-auto max-w-5xl px-4 py-10">
        <p className="text-sm text-gray-600">Loading the outreach dashboard…</p>
      </main>
    );
  }

  if (auth.phase === "unconfigured") {
    return (
      <main className="mx-auto max-w-5xl px-4 py-10">
        <p className="text-sm text-gray-700">Outreach dashboard isn&apos;t configured yet.</p>
      </main>
    );
  }

  if (auth.phase === "locked") {
    return (
      <main className="mx-auto max-w-md px-4 py-16">
        <h1 className="text-xl font-bold text-gray-900">Founder outreach</h1>
        <p className="mt-1 text-sm text-gray-600">
          This dashboard is for the StudySMART founder only. Enter the outreach passcode.
        </p>
        <form onSubmit={submitPasscode} className="mt-6 space-y-3">
          <input
            type="password"
            value={passcode}
            onChange={(e) => setPasscode(e.target.value)}
            placeholder="Outreach passcode"
            autoComplete="off"
            className={inputCls}
          />
          {authError && <p className="text-sm text-red-600">{authError}</p>}
          <button type="submit" className={btnPrimary} disabled={!passcode.trim()}>
            Unlock dashboard
          </button>
        </form>
      </main>
    );
  }

  const counts = OUTREACH_STAGES.map((stage) => ({
    stage,
    count: schools.filter((s) => s.status === stage).length,
  }));

  return (
    <main className="mx-auto max-w-5xl px-4 py-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Founder outreach</h1>
          <p className="mt-1 text-sm text-gray-600">
            School pipeline, 3-step email drip, and School Code generator. Rows come from the
            outreach tracker — nothing here is sample data.
          </p>
        </div>
        <button type="button" onClick={logout} className={btnSecondary}>
          Lock dashboard
        </button>
      </div>

      {trackerError && (
        <p className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {trackerError}
        </p>
      )}

      {/* Pipeline summary */}
      <section className="mt-6">
        <h2 className="text-lg font-semibold text-gray-900">Pipeline</h2>
        <div className="mt-2 flex flex-wrap gap-2">
          {counts.map(({ stage, count }) => (
            <span
              key={stage}
              className="rounded-full border border-gray-200 bg-white px-3 py-1 text-sm text-gray-700"
            >
              {stage}: <strong>{count}</strong>
            </span>
          ))}
          <span className="rounded-full border border-gray-200 bg-white px-3 py-1 text-sm text-gray-700">
            total: <strong>{schools.length}</strong>
          </span>
        </div>
      </section>

      {/* Tracker */}
      <section className="mt-8">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold text-gray-900">School tracker</h2>
          <div className="flex gap-2">
            <button type="button" onClick={exportCsv} className={btnSecondary} disabled={schools.length === 0}>
              Export CSV
            </button>
            <button type="button" onClick={() => fileInputRef.current?.click()} className={btnSecondary}>
              Import CSV
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void importCsv(file);
              }}
            />
          </div>
        </div>
        {csvMessage && <p className="mt-2 text-sm text-gray-600">{csvMessage}</p>}

        {trackerLoading ? (
          <p className="mt-3 text-sm text-gray-600">Loading schools…</p>
        ) : schools.length === 0 && !trackerError ? (
          <p className="mt-3 text-sm text-gray-600">
            No schools yet — add your first school below. (If you expected schools here, the
            tracker may not be wired up; any error above says why.)
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto rounded-lg border border-gray-200">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="bg-gray-50 text-xs uppercase text-gray-500">
                <tr>
                  <th className="px-3 py-2">School</th>
                  <th className="px-3 py-2">Contact</th>
                  <th className="px-3 py-2">Domain</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">Drip</th>
                  <th className="px-3 py-2">Notes</th>
                  <th className="px-3 py-2">Actions</th>
                </tr>
              </thead>
              <tbody>
                {schools.map((school) => (
                  <tr key={school.id} className="border-t border-gray-100 align-top">
                    <td className="px-3 py-2 font-medium text-gray-900">
                      {editingId === school.id ? (
                        <input
                          value={editDraft.name}
                          onChange={(e) => setEditDraft({ ...editDraft, name: e.target.value })}
                          className={inputCls}
                        />
                      ) : (
                        school.name
                      )}
                    </td>
                    <td className="px-3 py-2 text-gray-700">
                      {editingId === school.id ? (
                        <input
                          value={editDraft.contact_email}
                          onChange={(e) => setEditDraft({ ...editDraft, contact_email: e.target.value })}
                          className={inputCls}
                        />
                      ) : (
                        school.contact_email
                      )}
                    </td>
                    <td className="px-3 py-2 text-gray-700">
                      {editingId === school.id ? (
                        <input
                          value={editDraft.domain}
                          onChange={(e) => setEditDraft({ ...editDraft, domain: e.target.value })}
                          className={inputCls}
                        />
                      ) : (
                        school.domain || "—"
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <select
                        value={school.status}
                        onChange={(e) => void updateSchool(school.id, { status: e.target.value as OutreachStage })}
                        className="rounded-lg border border-gray-300 bg-white px-2 py-1 text-sm"
                      >
                        {OUTREACH_STAGES.map((stage) => (
                          <option key={stage} value={stage}>
                            {stage}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-3 py-2 text-gray-700">
                      step {school.drip_step} of 3
                      {school.next_send_at ? (
                        <span className="block text-xs text-gray-500">
                          next: {new Date(school.next_send_at).toLocaleDateString()}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 text-gray-700">
                      {editingId === school.id ? (
                        <input
                          value={editDraft.notes}
                          onChange={(e) => setEditDraft({ ...editDraft, notes: e.target.value })}
                          className={inputCls}
                        />
                      ) : (
                        school.notes || "—"
                      )}
                    </td>
                    <td className="px-3 py-2">
                      {editingId === school.id ? (
                        <div className="flex gap-1">
                          <button
                            type="button"
                            className={btnSecondary}
                            onClick={() => {
                              void updateSchool(school.id, {
                                name: editDraft.name.trim() || school.name,
                                contact_email: editDraft.contact_email.trim() || school.contact_email,
                                domain: editDraft.domain.trim(),
                                notes: editDraft.notes,
                              });
                              setEditingId(null);
                            }}
                          >
                            Save
                          </button>
                          <button type="button" className={btnSecondary} onClick={() => setEditingId(null)}>
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <div className="flex gap-1">
                          <button
                            type="button"
                            className={btnSecondary}
                            onClick={() => {
                              setEditingId(school.id);
                              setEditDraft({
                                name: school.name,
                                contact_email: school.contact_email,
                                domain: school.domain,
                                notes: school.notes,
                              });
                            }}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className={btnSecondary}
                            onClick={() => void deleteSchool(school.id, school.name)}
                          >
                            Delete
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Add school */}
        <form onSubmit={addSchool} className="mt-4 rounded-lg border border-gray-200 bg-gray-50 p-4">
          <h3 className="text-sm font-semibold text-gray-900">Add a school</h3>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <input
              value={newSchool.name}
              onChange={(e) => setNewSchool({ ...newSchool, name: e.target.value })}
              placeholder="School name"
              className={inputCls}
            />
            <input
              value={newSchool.contact_email}
              onChange={(e) => setNewSchool({ ...newSchool, contact_email: e.target.value })}
              placeholder="Contact email"
              type="email"
              className={inputCls}
            />
            <input
              value={newSchool.domain}
              onChange={(e) => setNewSchool({ ...newSchool, domain: e.target.value })}
              placeholder="Domain (e.g. rivers.org)"
              className={inputCls}
            />
            <select
              value={newSchool.status}
              onChange={(e) => setNewSchool({ ...newSchool, status: e.target.value as OutreachStage })}
              className={inputCls}
            >
              {OUTREACH_STAGES.map((stage) => (
                <option key={stage} value={stage}>
                  {stage}
                </option>
              ))}
            </select>
            <input
              value={newSchool.notes}
              onChange={(e) => setNewSchool({ ...newSchool, notes: e.target.value })}
              placeholder="Notes (optional)"
              className={`${inputCls} sm:col-span-2`}
            />
          </div>
          {formError && <p className="mt-2 text-sm text-red-600">{formError}</p>}
          <button type="submit" className={`${btnPrimary} mt-3`} disabled={formBusy}>
            {formBusy ? "Adding…" : "Add school"}
          </button>
        </form>
      </section>

      {/* Drip */}
      <section className="mt-8">
        <h2 className="text-lg font-semibold text-gray-900">3-step email drip</h2>
        <p className="mt-1 text-sm text-gray-600">
          {"{{school}} and {{name}} are filled in from the tracker row when an email goes out. "}
          Edits below apply to the next send attempt from this page; the scheduled sender (once
          wired) uses the defaults saved in the code until template storage is added.
        </p>
        <div className="mt-3 space-y-4">
          {templates.map((template, i) => (
            <div key={template.step} className="rounded-lg border border-gray-200 p-4">
              <h3 className="text-sm font-semibold text-gray-900">Step {template.step}</h3>
              <label className="mt-2 block text-xs font-medium text-gray-500">Subject</label>
              <input
                value={template.subject}
                onChange={(e) =>
                  setTemplates(templates.map((t, j) => (j === i ? { ...t, subject: e.target.value } : t)))
                }
                className={`${inputCls} mt-1`}
              />
              <label className="mt-2 block text-xs font-medium text-gray-500">Body</label>
              <textarea
                value={template.body}
                rows={7}
                onChange={(e) =>
                  setTemplates(templates.map((t, j) => (j === i ? { ...t, body: e.target.value } : t)))
                }
                className={`${inputCls} mt-1`}
              />
            </div>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" onClick={previewDrip} className={btnSecondary} disabled={dripBusy}>
            Preview due emails
          </button>
          <button type="button" onClick={sendDrip} className={btnPrimary} disabled={dripBusy}>
            {dripBusy ? "Working…" : "Send due now"}
          </button>
        </div>
        {dripMessage && <p className="mt-2 text-sm text-gray-700">{dripMessage}</p>}
        {drafts.length > 0 && (
          <div className="mt-3 space-y-3">
            {drafts.map((draft) => (
              <article key={draft.schoolId} className="rounded-lg border border-gray-200 p-4">
                <p className="text-sm font-semibold text-gray-900">
                  Step {draft.step} → {draft.schoolName} ({draft.to})
                </p>
                <p className="mt-1 text-sm text-gray-700">
                  <strong>Subject:</strong> {draft.subject}
                </p>
                <pre className="mt-2 whitespace-pre-wrap text-sm text-gray-700">{draft.body}</pre>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* VIP codes */}
      <section className="mt-8">
        <h2 className="text-lg font-semibold text-gray-900">School Code generator</h2>
        <p className="mt-1 text-sm text-gray-600">
          Generates unique codes in the existing SCHOOL-VIP30 format. These codes only work once
          they are saved for a registered school — create them in /school-admin (VIP codes) after
          generating them here.
        </p>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <label className="block">
            <span className="text-xs font-medium text-gray-500">How many</span>
            <input
              type="number"
              min={1}
              max={500}
              value={vipCount}
              onChange={(e) => setVipCount(Math.max(1, Math.min(500, Number(e.target.value) || 1)))}
              className={`${inputCls} mt-1 w-24`}
            />
          </label>
          <label className="block">
            <span className="text-xs font-medium text-gray-500">Prefix</span>
            <input
              value={vipPrefix}
              onChange={(e) => setVipPrefix(e.target.value)}
              placeholder="SCHOOL"
              className={`${inputCls} mt-1 w-40`}
            />
          </label>
          <button type="button" onClick={generateCodes} className={btnPrimary}>
            Generate codes
          </button>
          {vipCodes.length > 0 && (
            <button type="button" onClick={copyCodes} className={btnSecondary}>
              {copied ? "Copied!" : "Copy all"}
            </button>
          )}
        </div>
        {vipError && <p className="mt-2 text-sm text-red-600">{vipError}</p>}
        {vipCodes.length > 0 && (
          <ul className="mt-3 columns-2 gap-4 rounded-lg border border-gray-200 bg-gray-50 p-4 text-sm font-mono text-gray-900 sm:columns-3">
            {vipCodes.map((code) => (
              <li key={code}>{code}</li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
