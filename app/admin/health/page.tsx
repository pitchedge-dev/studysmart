"use client";

import { useCallback, useEffect, useState } from "react";
import {
  HEALTH_CHECKS,
  formatLatency,
  overallStatus,
  validateDiagnosticReport,
  type DiagnosticReport,
  type HealthAction,
  type HealthStatus,
} from "@/lib/healthSuite";

/**
 * /admin/health — "Run Full System Diagnostic" (Wave 48 Part A).
 *
 * Same founder passcode gate as /admin/marketing (the cookie minted
 * by /api/outreach/auth; validated server-side by /api/admin/health
 * on every request). Locked/unconfigured states mirror the
 * marketing page.
 *
 * The big Run button POSTs { action: "diagnostic" } and renders the
 * 8 real checks: PASS green, FAIL red, NOT-CONNECTED amber, each
 * with its measured latency, honest detail and sub-checks, plus the
 * total suite time. The Stress & Crawler, Outreach sample email
 * and Code sandbox sections POST their actions to the same route
 * (implemented by Part B) and render whatever JSON comes back
 * generically — including an honest not-implemented error.
 */

type Watchdog = {
  aiFallbackChainDepth: number | null;
  aiFallbackDetail: string;
  autosaveDebounceMs: number | null;
  autosaveWifiGraceMs: number;
  autosaveProbe: {
    pendingAfterSchedule: boolean;
    flushedToStorage: boolean;
    restoredAnswers: Record<string, string> | null;
  };
};

type Phase =
  | { kind: "loading" }
  | { kind: "unconfigured" }
  | { kind: "locked" }
  | { kind: "error"; message: string }
  | { kind: "ready"; watchdog: Watchdog | null };

const STATUS_STYLES: Record<HealthStatus, string> = {
  PASS: "bg-emerald-100 text-emerald-800 dark:bg-emerald-400/15 dark:text-emerald-200",
  FAIL: "bg-rose-100 text-rose-800 dark:bg-rose-400/15 dark:text-rose-200",
  "NOT-CONNECTED":
    "bg-amber-100 text-amber-900 dark:bg-amber-400/15 dark:text-amber-100",
};

const CARD_STYLES: Record<HealthStatus, string> = {
  PASS: "border-emerald-300 dark:border-emerald-400/40",
  FAIL: "border-rose-300 dark:border-rose-400/40",
  "NOT-CONNECTED": "border-amber-300 dark:border-amber-400/40",
};

type ActionResult = {
  action: HealthAction;
  ok: boolean;
  /** The exact JSON the route returned — rendered generically. */
  payload: unknown;
};

const PART_B_SECTIONS: Array<{
  title: string;
  blurb: string;
  buttons: Array<{ action: HealthAction; label: string }>;
}> = [
  {
    title: "Stress & Crawler",
    blurb:
      "Load/stress probe and a site crawler pass, run server-side by Part B on this same route.",
    buttons: [
      { action: "stress", label: "Run stress test" },
      { action: "crawler", label: "Run crawler" },
    ],
  },
  {
    title: "Outreach sample email",
    blurb:
      "Render/send the outreach sample email through Part B's action — the exact result JSON shows below.",
    buttons: [{ action: "sample-email", label: "Send sample email" }],
  },
  {
    title: "Code sandbox",
    blurb:
      "Sandbox pilot codes at day 25 and day 30 of the 30-day clock, plus reset — implemented by Part B.",
    buttons: [
      { action: "sandbox-day25", label: "Sandbox: day 25" },
      { action: "sandbox-day30", label: "Sandbox: day 30" },
      { action: "sandbox-reset", label: "Sandbox: reset" },
    ],
  },
];

export default function AdminHealthPage() {
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  const [passcode, setPasscode] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [report, setReport] = useState<DiagnosticReport | null>(null);
  const [busyAction, setBusyAction] = useState<HealthAction | null>(null);
  const [actionResults, setActionResults] = useState<
    Partial<Record<HealthAction, ActionResult>>
  >({});

  const load = useCallback(async () => {
    try {
      const authRes = await fetch("/api/outreach/auth");
      const auth = (await authRes.json().catch(() => ({}))) as {
        configured?: boolean;
        authed?: boolean;
      };
      if (!auth.configured) {
        setPhase({ kind: "unconfigured" });
        return;
      }
      if (!auth.authed) {
        setPhase({ kind: "locked" });
        return;
      }
      const res = await fetch("/api/admin/health");
      const data = (await res.json().catch(() => ({}))) as {
        watchdog?: Watchdog;
        error?: string;
      };
      if (!res.ok) {
        setPhase({
          kind: "error",
          message: data.error ?? "Could not load the health panel.",
        });
        return;
      }
      setPhase({ kind: "ready", watchdog: data.watchdog ?? null });
    } catch {
      setPhase({ kind: "error", message: "Could not load the health panel." });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function unlock() {
    setNotice(null);
    try {
      const res = await fetch("/api/outreach/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ passcode }),
      });
      if (!res.ok) {
        setNotice("That passcode isn't right.");
        return;
      }
      setPasscode("");
      await load();
    } catch {
      setNotice("Could not check the passcode. Try again.");
    }
  }

  async function runDiagnostic() {
    setRunning(true);
    setNotice(null);
    try {
      const res = await fetch("/api/admin/health", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "diagnostic" }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        report?: unknown;
        error?: string;
      };
      const validated = validateDiagnosticReport(data.report);
      if (!res.ok || !validated) {
        setNotice(
          data.error ??
            "The diagnostic didn't return a valid report — nothing is shown rather than a made-up result."
        );
        return;
      }
      setReport(validated);
    } catch {
      setNotice("The diagnostic request failed. Try again.");
    } finally {
      setRunning(false);
    }
  }

  async function runPartBAction(action: HealthAction) {
    setBusyAction(action);
    try {
      const res = await fetch("/api/admin/health-actions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const payload = (await res.json().catch(() => ({
        ok: false,
        error: "The route returned non-JSON.",
      }))) as { ok?: boolean };
      setActionResults((prev) => ({
        ...prev,
        [action]: { action, ok: res.ok && payload.ok === true, payload },
      }));
    } catch {
      setActionResults((prev) => ({
        ...prev,
        [action]: {
          action,
          ok: false,
          payload: { ok: false, error: "The request failed. Try again." },
        },
      }));
    } finally {
      setBusyAction(null);
    }
  }

  const ready = phase.kind === "ready" ? phase : null;
  const overall = report ? overallStatus(report.checks) : null;

  return (
    <main className="mx-auto max-w-4xl p-4 sm:p-6">
      <nav
        aria-label="Founder admin"
        className="flex flex-wrap gap-2 text-sm font-bold"
      >
        <a
          href="/admin"
          className="rounded-full border border-ink-200 px-3 py-1.5 dark:border-ink-700"
        >
          Founder admin
        </a>
        <a
          href="/admin/outreach"
          className="rounded-full border border-ink-200 px-3 py-1.5 dark:border-ink-700"
        >
          Outreach
        </a>
        <a
          href="/admin/ai-lab"
          className="rounded-full border border-ink-200 px-3 py-1.5 dark:border-ink-700"
        >
          AI Lab
        </a>
        <a
          href="/admin/marketing"
          className="rounded-full border border-ink-200 px-3 py-1.5 dark:border-ink-700"
        >
          Marketing
        </a>
        <span
          aria-current="page"
          className="rounded-full bg-amber-400 px-3 py-1.5 text-ink-900"
        >
          Health
        </span>
      </nav>

      <h1 className="mt-5 text-2xl font-extrabold tracking-tight text-ink-900 dark:text-white">
        System health
      </h1>
      <p className="mt-1 max-w-2xl text-sm leading-relaxed text-ink-500 dark:text-ink-400">
        One button, 8 real checks: auth &amp; default-to-free, guide engine,
        Arena, calculator, Music &amp; Video, Stripe, access codes, and
        Realtime. Each card says what actually ran, how long it took, and
        whether it passed, failed, or is honestly not connected in this
        environment.
      </p>

      {notice && (
        <p
          role="alert"
          className="mt-3 rounded-xl bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700 dark:bg-rose-950/50 dark:text-rose-300"
        >
          {notice}
        </p>
      )}

      {phase.kind === "loading" && <p className="mt-6 text-sm">Loading…</p>}

      {phase.kind === "unconfigured" && (
        <p className="mt-6 rounded-2xl border border-dashed border-ink-300 p-5 text-sm dark:border-ink-600">
          Founder admin isn&apos;t configured yet — set OUTREACH_PASSCODE in
          the environment, then reload.
        </p>
      )}

      {phase.kind === "locked" && (
        <form
          className="mt-6 max-w-sm space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void unlock();
          }}
        >
          <label className="block text-sm font-bold" htmlFor="founder-passcode">
            Founder passcode
          </label>
          <input
            id="founder-passcode"
            type="password"
            value={passcode}
            onChange={(e) => setPasscode(e.target.value)}
            className="input w-full"
            autoComplete="current-password"
          />
          <button type="submit" className="btn-primary" disabled={!passcode}>
            Unlock
          </button>
        </form>
      )}

      {phase.kind === "error" && (
        <p className="mt-6 rounded-2xl border border-dashed border-ink-300 p-5 text-sm dark:border-ink-600">
          {phase.message}
        </p>
      )}

      {ready && (
        <>
          {ready.watchdog && (
            <section
              aria-label="Watchdog status"
              className="mt-6 rounded-2xl border border-ink-200 bg-white/70 p-4 backdrop-blur dark:border-ink-700 dark:bg-white/5"
            >
              <h2 className="text-sm font-extrabold uppercase tracking-wide text-ink-500 dark:text-ink-400">
                Watchdog
              </h2>
              <ul className="mt-2 space-y-1 text-sm leading-relaxed text-ink-700 dark:text-ink-200">
                <li>
                  AI fallback chain depth:{" "}
                  <strong>
                    {ready.watchdog.aiFallbackChainDepth ?? "unknown"}
                  </strong>{" "}
                  — {ready.watchdog.aiFallbackDetail}
                </li>
                <li>
                  Study Mode autosave debounce:{" "}
                  <strong>
                    {ready.watchdog.autosaveDebounceMs === null
                      ? "unknown"
                      : `${ready.watchdog.autosaveDebounceMs} ms`}
                  </strong>{" "}
                  (measured through the real store with injected timers;
                  Wi-Fi grace {ready.watchdog.autosaveWifiGraceMs} ms;
                  probe pending-after-schedule{" "}
                  {String(ready.watchdog.autosaveProbe.pendingAfterSchedule)},
                  flush wrote{" "}
                  {String(ready.watchdog.autosaveProbe.flushedToStorage)},
                  restore read back{" "}
                  {ready.watchdog.autosaveProbe.restoredAnswers
                    ? JSON.stringify(ready.watchdog.autosaveProbe.restoredAnswers)
                    : "nothing"}
                  )
                </li>
              </ul>
            </section>
          )}

          <div className="mt-6">
            <button
              type="button"
              onClick={() => void runDiagnostic()}
              disabled={running}
              className="w-full rounded-2xl bg-amber-400 px-6 py-4 text-lg font-extrabold text-ink-900 shadow-sm transition hover:bg-amber-300 disabled:opacity-60 sm:w-auto"
            >
              {running ? "Running diagnostic…" : "Run Full System Diagnostic"}
            </button>
            <p className="mt-2 text-sm text-ink-500 dark:text-ink-400">
              8 checks in parallel, each with its own timeout — the whole
              suite is budgeted under 15 seconds.
            </p>
          </div>

          {report && overall && (
            <section aria-label="Diagnostic results" className="mt-6">
              <p className="text-sm font-semibold text-ink-700 dark:text-ink-200">
                Overall{" "}
                <span
                  className={`rounded-full px-2.5 py-0.5 text-xs font-extrabold ${STATUS_STYLES[overall]}`}
                >
                  {overall}
                </span>{" "}
                · {report.summary.pass} pass · {report.summary.fail} fail ·{" "}
                {report.summary.notConnected} not connected · total{" "}
                {formatLatency(report.totalMs)} · ran{" "}
                {new Date(report.ranAt).toLocaleString()}
              </p>
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                {report.checks.map((check) => (
                  <article
                    key={check.id}
                    className={`rounded-2xl border bg-white/70 p-4 backdrop-blur dark:bg-white/5 ${CARD_STYLES[check.status]}`}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-extrabold text-ink-900 dark:text-white">
                        {check.title}
                      </h3>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-extrabold ${STATUS_STYLES[check.status]}`}
                      >
                        {check.status}
                      </span>
                      <span className="text-xs font-bold text-ink-500 dark:text-ink-400">
                        {formatLatency(check.latencyMs)}
                      </span>
                    </div>
                    <p className="mt-2 text-sm leading-relaxed text-ink-700 dark:text-ink-200">
                      {check.detail}
                    </p>
                    {check.subchecks.length > 0 && (
                      <ul className="mt-3 space-y-1.5 text-xs leading-relaxed">
                        {check.subchecks.map((sub) => (
                          <li key={sub.name} className="flex gap-2">
                            <span
                              aria-hidden="true"
                              className={
                                sub.ok === true
                                  ? "font-extrabold text-emerald-600 dark:text-emerald-300"
                                  : sub.ok === false
                                    ? "font-extrabold text-rose-600 dark:text-rose-300"
                                    : "font-extrabold text-amber-600 dark:text-amber-300"
                              }
                            >
                              {sub.ok === true
                                ? "✓"
                                : sub.ok === false
                                  ? "✗"
                                  : "–"}
                            </span>
                            <span className="text-ink-600 dark:text-ink-300">
                              <strong className="text-ink-800 dark:text-ink-100">
                                {sub.name}
                              </strong>{" "}
                              — {sub.detail}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </article>
                ))}
              </div>
            </section>
          )}

          {!report && (
            <section aria-label="Checks that will run" className="mt-6">
              <h2 className="text-lg font-extrabold text-ink-900 dark:text-white">
                The 8 checks
              </h2>
              <ul className="mt-3 grid gap-3 sm:grid-cols-2">
                {HEALTH_CHECKS.map((check) => (
                  <li
                    key={check.id}
                    className="rounded-2xl border border-ink-200 bg-white/70 p-4 backdrop-blur dark:border-ink-700 dark:bg-white/5"
                  >
                    <p className="font-extrabold text-ink-900 dark:text-white">
                      {check.title}
                    </p>
                    <p className="mt-1 text-sm leading-relaxed text-ink-500 dark:text-ink-400">
                      {check.description}
                    </p>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {PART_B_SECTIONS.map((section) => (
            <section
              key={section.title}
              aria-label={section.title}
              className="mt-8"
            >
              <h2 className="text-lg font-extrabold text-ink-900 dark:text-white">
                {section.title}
              </h2>
              <p className="mt-1 text-sm text-ink-500 dark:text-ink-400">
                {section.blurb}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {section.buttons.map(({ action, label }) => (
                  <button
                    key={action}
                    type="button"
                    className="btn-secondary disabled:opacity-50"
                    disabled={busyAction === action}
                    onClick={() => void runPartBAction(action)}
                  >
                    {busyAction === action ? "Running…" : label}
                  </button>
                ))}
              </div>
              {section.buttons.map(({ action }) => {
                const result = actionResults[action];
                if (!result) return null;
                const payload = result.payload as { error?: unknown };
                return (
                  <div key={action} className="mt-3">
                    {!result.ok && typeof payload.error === "string" && (
                      <p
                        role="alert"
                        className="rounded-xl bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900 dark:bg-amber-400/10 dark:text-amber-100"
                      >
                        {action}: {payload.error}
                      </p>
                    )}
                    <pre className="mt-2 max-h-96 overflow-auto rounded-2xl border border-ink-200 bg-ink-50 p-4 text-xs leading-relaxed text-ink-800 dark:border-ink-700 dark:bg-white/5 dark:text-ink-100">
                      {JSON.stringify(result.payload, null, 2)}
                    </pre>
                  </div>
                );
              })}
            </section>
          ))}
        </>
      )}
    </main>
  );
}
