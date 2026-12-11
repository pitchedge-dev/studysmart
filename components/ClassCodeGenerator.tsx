"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getSupabase } from "@/lib/supabase";
import { buildClassJoinUrl } from "@/lib/classCodeQr";
import {
  classCodesListPath,
  mergeClassCodeRows,
  type ClassCodeListRow,
} from "@/lib/classCodes";

/**
 * ClassCodeGenerator — the school's class codes (Wave 8, Dec 6 2026).
 *
 * Mounted in the portal's Schedule & Rosters tab. On mount it loads
 * the whole school's codes from GET /api/classes/list (Wave 19 Job
 * A: teachers see every teacher's codes, with the creator shown —
 * a teacher with no code of their own used to see an empty panel
 * while the admin view listed the school's codes); when the teacher
 * has none of their own, it issues an initial code automatically
 * (POST /api/classes/create { auto: true } → name "CLASS-1") so
 * there is always one code to write on the board. "+ Create New
 * Class Code" opens a name input — the teacher names each code
 * themselves (e.g. ALGEBRA-P2, BIO-HONORS) and the server reports
 * the code actually issued (a collision appends -2, -3, …).
 *
 * All errors are shown inline, honestly — a failed load or create
 * never silently renders an empty list.
 */

// Row shape lives in lib/classCodes.ts (ClassCodeListRow) so the
// just-created merge is pure and tested. studentCount is null
// when the enrolment count could not be read — the panel omits
// the count then instead of showing a wrong 0 (Wave 13 Fix 2).
type ClassCodeRow = ClassCodeListRow;

async function authedFetch(
  path: string,
  init?: RequestInit
): Promise<{ res: Response; body: Record<string, unknown> }> {
  const sb = getSupabase();
  const { data } = (await sb?.auth.getSession()) ?? { data: null };
  const token = data?.session?.access_token ?? "";
  const res = await fetch(path, {
    cache: "no-store",
    ...init,
    headers: {
      ...(init?.headers ?? {}),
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
  return { res, body };
}

export default function ClassCodeGenerator({
  schoolId,
  teacherId,
  schoolName,
}: {
  schoolId: string;
  teacherId: string;
  schoolName: string;
}) {
  const [codes, setCodes] = useState<ClassCodeRow[]>([]);
  const [isAdminView, setIsAdminView] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [newName, setNewName] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createMsg, setCreateMsg] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  /** Wave 34 Job E — the class code whose QR is open, and the
   *  generated QR image (a data URL drawn client-side from the
   *  join link — no third-party QR service is ever called, same
   *  pattern as the Battle Arena lobby QR). */
  const [qrFor, setQrFor] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [qrBusy, setQrBusy] = useState(false);
  const [qrError, setQrError] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  /** The auto-create runs once per mount — the list refresh after
   *  a create must not trigger a second initial code. */
  const autoTried = useRef(false);
  /** Wave 35 Job D — codes created in this panel session, kept
   *  merged into the list until the server list itself contains
   *  them, so a created code (and its QR) is reachable at once
   *  and a stale refresh cannot make it vanish. */
  const justCreated = useRef<ClassCodeRow[]>([]);
  const justCreatedSchool = useRef(schoolId);

  const load = useCallback(async () => {
    if (justCreatedSchool.current !== schoolId) {
      justCreatedSchool.current = schoolId;
      justCreated.current = [];
      autoTried.current = false;
    }
    setError(null);
    // The panel's OWN school scopes the list (Wave 35 Job D): the
    // route used to re-derive the school from the caller's most
    // recent membership, so a multi-school admin's panel listed
    // another school's codes and a code created here never showed.
    const { res, body } = await authedFetch(classCodesListPath(schoolId));
    if (!res.ok || body.ok !== true) {
      setLoading(false);
      setError(
        typeof body.error === "string"
          ? body.error
          : "Couldn't load your class codes."
      );
      return { codes: [] as ClassCodeRow[], ok: false };
    }
    const serverList = (body.codes ?? []) as ClassCodeRow[];
    const list = mergeClassCodeRows(serverList, justCreated.current);
    setCodes(list);
    setIsAdminView(body.isAdmin === true);
    setLoading(false);
    return { codes: list, ok: true };
  }, [schoolId]);

  /** Show a just-created code immediately (before the refresh
   *  lands) and remember it for the merge in load(). */
  function showCreated(body: Record<string, unknown>) {
    const id = typeof body.id === "string" ? body.id : "";
    const code = typeof body.code === "string" ? body.code : "";
    if (!id || !code) return;
    const row: ClassCodeRow = {
      id,
      code,
      name: typeof body.name === "string" && body.name ? body.name : code,
      teacherId,
      teacherName: "You",
      studentCount: 0,
      createdAt: new Date().toISOString(),
    };
    justCreated.current = mergeClassCodeRows(justCreated.current, [row]);
    setCodes((cur) => mergeClassCodeRows(cur, [row]));
  }

  useEffect(() => {
    let live = true;
    (async () => {
      const { codes: list, ok } = await load();
      if (!live || !ok) return;
      // No codes of my own yet → issue the initial one. A
      // school_admin sees everyone's codes, so the check is
      // restricted to codes owned by this teacher.
      const mine = list.filter((c) => c.teacherId === teacherId);
      if (mine.length === 0 && !autoTried.current) {
        autoTried.current = true;
        const { res, body } = await authedFetch("/api/classes/create", {
          method: "POST",
          body: JSON.stringify({ auto: true, schoolId }),
        });
        if (res.ok && body.ok === true) {
          showCreated(body);
          setCreateMsg(
            `Your first class code is ${(body as { code?: string }).code ?? "CLASS-1"} — write it on the board; students join with it.`
          );
          await load();
        } else if (typeof body.error === "string") {
          // Wave 13 Fix 2: a failed auto-create is a CREATE
          // problem, not a load problem — the list above loaded
          // fine, so the error goes next to the create button
          // instead of replacing the whole panel with a red alert
          // (which used to read "You don't belong to a school yet"
          // when the create route's own membership lookup failed).
          setCreateError(body.error);
        }
      }
    })();
    return () => {
      live = false;
    };
  }, [load, teacherId, schoolId]);

  async function createCode() {
    const name = newName.trim();
    if (!name) {
      setCreateError("Give the class code a name — e.g. ALGEBRA-P2.");
      return;
    }
    setCreating(true);
    setCreateError(null);
    setCreateMsg(null);
    const { res, body } = await authedFetch("/api/classes/create", {
      method: "POST",
      body: JSON.stringify({ name, schoolId }),
    });
    setCreating(false);
    if (!res.ok || body.ok !== true) {
      setCreateError(
        typeof body.error === "string" ? body.error : "Couldn't create that class code."
      );
      return;
    }
    showCreated(body);
    setNewName("");
    setShowForm(false);
    setCreateMsg(
      `Class code ${(body as { code?: string }).code ?? ""} is ready — write it on the board.`
    );
    await load();
  }

  async function copyCode(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(code);
      window.setTimeout(() => setCopiedCode((cur) => (cur === code ? null : cur)), 2000);
    } catch {
      setCreateError(`Copy didn't work — the code is ${code}.`);
    }
  }

  /** Build (or toggle off) the QR for one class code. The QR
   *  encodes the join link (/?section=tasks&classCode=…) — a
   *  student scanning it lands on the Hub with the Join Class
   *  dialog pre-filled; they still tap Join themselves, and the
   *  join route still checks their school membership. A failure
   *  just leaves no QR image, with the reason shown inline. */
  async function showQr(code: string) {
    if (qrFor === code) {
      setQrFor(null);
      setQrDataUrl(null);
      setQrError(null);
      return;
    }
    const url = buildClassJoinUrl(window.location.origin, code);
    if (!url) {
      setQrFor(code);
      setQrDataUrl(null);
      setQrError("Couldn't build the join link for this code.");
      return;
    }
    setQrFor(code);
    setQrDataUrl(null);
    setQrError(null);
    setCopiedLink(false);
    setQrBusy(true);
    try {
      const QRCode = (await import("qrcode")).default;
      const dataUrl = await QRCode.toDataURL(url, { width: 220, margin: 1 });
      setQrDataUrl(dataUrl);
    } catch {
      setQrError("Couldn't draw the QR code — copy the join link below instead.");
    } finally {
      setQrBusy(false);
    }
  }

  async function copyJoinLink(code: string) {
    const url = buildClassJoinUrl(window.location.origin, code);
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      setQrError(`Copy didn't work — the join link is ${url}.`);
    }
  }

  if (loading) {
    return (
      <section className="rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800">
        <h2 className="font-bold text-ink-900 dark:text-white">Class codes</h2>
        <p className="mt-2 text-sm text-ink-500 dark:text-ink-400">Loading your class codes…</p>
      </section>
    );
  }

  return (
    <section className="rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800">
      <h2 className="font-bold text-ink-900 dark:text-white">
        Class codes — {schoolName}
      </h2>
      <p className="mt-1 text-sm text-ink-600 dark:text-ink-300">
        Write a code on the board and students join that class with it. Each code is yours to
        name — one per period or section, e.g. ALGEBRA-P2, BIO-HONORS.
        Or project the QR: a student scans it with their phone and lands on StudySMART with
        the Join Class dialog already filled in.
        {isAdminView
          ? " As School Admin you see every teacher's codes for the school."
          : " You see every teacher's codes for the school — the name next to each code is the teacher who made it."}
      </p>
      {error && (
        <p
          role="alert"
          className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-700 dark:bg-red-950 dark:text-red-200"
        >
          {error}
        </p>
      )}
      {codes.length === 0 && !error ? (
        <p className="mt-2 text-sm text-ink-500 dark:text-ink-400">
          No class codes yet. Your first code is created automatically — if it didn&apos;t
          appear, use the button below.
        </p>
      ) : (
        <ul className="mt-3 space-y-2">
          {codes.map((c) => (
            <li
              key={c.id}
              className="flex flex-wrap items-center gap-2 rounded-xl bg-ink-50 px-3 py-2 text-sm dark:bg-ink-900"
            >
              <span className="font-bold text-ink-900 dark:text-white">{c.name}</span>
              <span className="rounded-md bg-white px-2 py-0.5 font-mono font-bold text-indigo-700 dark:bg-ink-800 dark:text-indigo-300">
                {c.code}
              </span>
              {(() => {
                // Wave 19 Job A: the creator is shown on every row,
                // for teachers as well as admins — the list is the
                // whole school's codes now, so a teacher needs to
                // tell whose code is whose.
                const parts = [
                  c.studentCount === null
                    ? null
                    : c.studentCount === 1
                      ? "1 student joined"
                      : `${c.studentCount} students joined`,
                  c.teacherName,
                ].filter((part): part is string => part !== null);
                return parts.length > 0 ? (
                  <span className="text-ink-500 dark:text-ink-400">
                    {parts.join(" · ")}
                  </span>
                ) : null;
              })()}
              <button
                type="button"
                onClick={() => void copyCode(c.code)}
                className="ml-auto rounded-lg border border-ink-300 px-3 py-1 text-xs font-bold dark:border-ink-600"
              >
                {copiedCode === c.code ? "Copied!" : "Copy code"}
              </button>
              <button
                type="button"
                onClick={() => void showQr(c.code)}
                aria-expanded={qrFor === c.code}
                className="rounded-lg border border-ink-300 px-3 py-1 text-xs font-bold dark:border-ink-600"
              >
                {qrFor === c.code ? "Hide QR" : "Show QR"}
              </button>
              {qrFor === c.code && (
                <div className="w-full rounded-xl border border-ink-200 bg-white p-3 dark:border-ink-700 dark:bg-ink-900">
                  {qrBusy && (
                    <p className="text-sm text-ink-500 dark:text-ink-400">Drawing the QR code…</p>
                  )}
                  {qrError && (
                    <p role="alert" className="text-sm font-semibold text-red-700 dark:text-red-200">
                      {qrError}
                    </p>
                  )}
                  {qrDataUrl && (
                    <div className="flex flex-wrap items-start gap-3">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={qrDataUrl} alt={`QR code to join ${c.name}`} width={160} height={160} className="h-40 w-40 rounded-lg bg-white" />
                      <div className="min-w-0 flex-1 text-sm">
                        <p className="font-bold text-ink-900 dark:text-white">
                          Scan to join {c.name}
                        </p>
                        <p className="mt-1 break-all text-xs text-ink-500 dark:text-ink-400">
                          {buildClassJoinUrl(window.location.origin, c.code) ?? ""}
                        </p>
                        <p className="mt-1 text-xs text-ink-500 dark:text-ink-400">
                          Students sign in with their school account first — the code is
                          filled in for them, and they tap Join themselves.
                        </p>
                        <div className="mt-2 flex flex-wrap gap-2">
                          <a
                            href={qrDataUrl}
                            download={`studysmart-class-${c.code}.png`}
                            className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white"
                          >
                            Download PNG
                          </a>
                          <button
                            type="button"
                            onClick={() => void copyJoinLink(c.code)}
                            className="rounded-lg border border-ink-300 px-3 py-1.5 text-xs font-bold dark:border-ink-600"
                          >
                            {copiedLink ? "Link copied!" : "Copy join link"}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {createMsg && <p className="mt-2 text-sm font-semibold text-emerald-700">{createMsg}</p>}
      {showForm ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void createCode();
            }}
            placeholder="Name this class code — e.g. ALGEBRA-P2"
            aria-label="Name this class code"
            className="min-w-0 flex-1 rounded-lg border border-ink-300 px-3 py-2 text-sm dark:border-ink-600 dark:bg-ink-900"
          />
          <button
            type="button"
            disabled={creating || !newName.trim()}
            onClick={() => void createCode()}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
          >
            {creating ? "Creating…" : "Create code"}
          </button>
          <button
            type="button"
            onClick={() => {
              setShowForm(false);
              setCreateError(null);
            }}
            className="rounded-lg border border-ink-300 px-4 py-2 text-sm font-bold dark:border-ink-600"
          >
            Cancel
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => {
            setShowForm(true);
            setCreateMsg(null);
          }}
          className="mt-3 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white"
        >
          + Create New Class Code
        </button>
      )}
      {createError && (
        <p
          role="alert"
          className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-700 dark:bg-red-950 dark:text-red-200"
        >
          {createError}
        </p>
      )}
      <p className="mt-2 text-xs text-ink-500 dark:text-ink-400">
        Codes are join keys, not secrets — anyone who knows a code can join that class.
      </p>
    </section>
  );
}
