"use client";

import { useCallback, useEffect, useState } from "react";
import type {
  HealthAlert,
  HealthCheckRun,
  RunSummary,
} from "@/lib/ai/healthCheck";
import type { GroupGateSummary } from "@/lib/ai/groups";
import type { GateResult } from "@/lib/ai/gates";
import type { DegradedService, RepairQueueEntry } from "@/lib/ai/degradation";

/**
 * /admin/ai-lab — Private Admin AI Training, Benchmark & 5K
 * Load-Test Monitor (Wave 15 Job 3, user spec Dec 7 §2.6).
 *
 * Founder-only, same passcode as /admin/outreach (the cookie is
 * shared — unlocking either dashboard unlocks both). Shows, per
 * AI section: Accuracy Score, Anti-Cheat Score, Average Response
 * Speed, 5,000-Student Stress Test Status (Passed / Pending), and
 * a Ready to Publish lock badge that stays LOCKED until all
 * applicable gates are green for that section.
 *
 * HONESTY RULES (enforced by the data, not the UI):
 * - A gate is only shown passed when the last run actually passed
 *   it. A gate that has not run shows "not run"; a gate that does
 *   not apply to a service shows "n/a" — never a pass.
 * - The 5,000-student gate is Pending until the simulation AND the
 *   provider-capacity math both support 5,000 concurrent students.
 *   On the current free tiers they do not (Wave 14 measured
 *   ceiling: 2,494 prompts/day) — the lab shows the measured
 *   numbers and the gap, not a pass.
 * - The repair queue is a QUEUED mechanism: there are no custom
 *   models yet, so no training run is shown or implied. An entry
 *   means "look at this service".
 * - No external provider/model names are displayed anywhere here.
 */

type AuthState =
  | { phase: "loading" }
  | { phase: "unconfigured" }
  | { phase: "locked" }
  | { phase: "authed" };

type LabData = {
  run: HealthCheckRun | null;
  history: RunSummary[];
  repairs: RepairQueueEntry[];
  degraded: DegradedService[];
  alerts: HealthAlert[];
  note?: string;
};

const inputCls =
  "w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900";
const btnPrimary =
  "rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50";
const btnSecondary =
  "rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50";

function gateOf(
  service: HealthCheckRun["services"][number],
  gate: GateResult["gate"]
): GateResult | null {
  return service.gates.find((g) => g.gate === gate) ?? null;
}

function statusChip(status: GateResult["status"]): string {
  switch (status) {
    case "pass":
      return "bg-green-100 text-green-800";
    case "fail":
      return "bg-red-100 text-red-800";
    case "pending":
      return "bg-amber-100 text-amber-800";
    case "not_applicable":
      return "bg-gray-100 text-gray-500";
    default:
      return "bg-gray-100 text-gray-500";
  }
}

function statusLabel(status: GateResult["status"]): string {
  switch (status) {
    case "pass":
      return "Passed";
    case "fail":
      return "Failed";
    case "pending":
      return "Pending";
    case "not_applicable":
      return "n/a";
    default:
      return "n/a";
  }
}

function loadLabel(load: GateResult): string {
  if (load.status === "pass") return "Passed";
  if (load.status === "fail") return "Failed";
  return "Pending";
}

function formatRunTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

export default function AiLabPage() {
  const [auth, setAuth] = useState<AuthState>({ phase: "loading" });
  const [passcode, setPasscode] = useState("");
  const [authError, setAuthError] = useState("");
  const [data, setData] = useState<LabData | null>(null);
  const [loadError, setLoadError] = useState("");
  const [running, setRunning] = useState(false);
  const [runMessage, setRunMessage] = useState("");

  const loadLab = useCallback(async () => {
    setLoadError("");
    try {
      const res = await fetch("/api/ai/health-check");
      const body = (await res.json()) as LabData & {
        ok?: boolean;
        error?: string;
      };
      if (!res.ok || body.ok === false) {
        setLoadError(
          typeof body.error === "string"
            ? body.error
            : "Couldn't load the health-check data."
        );
        return;
      }
      setData({
        run: body.run ?? null,
        history: Array.isArray(body.history) ? body.history : [],
        repairs: Array.isArray(body.repairs) ? body.repairs : [],
        degraded: Array.isArray(body.degraded) ? body.degraded : [],
        alerts: Array.isArray(body.alerts) ? body.alerts : [],
        note: body.note,
      });
    } catch {
      setLoadError("Couldn't load the health-check data — check the connection and try again.");
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/outreach/auth");
        const body = (await res.json()) as {
          configured?: boolean;
          authed?: boolean;
        };
        if (cancelled) return;
        if (body.configured === false) {
          setAuth({ phase: "unconfigured" });
        } else if (body.authed === true) {
          setAuth({ phase: "authed" });
        } else {
          setAuth({ phase: "locked" });
        }
      } catch {
        if (!cancelled) setAuth({ phase: "unconfigured" });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (auth.phase === "authed") void loadLab();
  }, [auth.phase, loadLab]);

  async function submitPasscode(e: React.FormEvent) {
    e.preventDefault();
    setAuthError("");
    try {
      const res = await fetch("/api/outreach/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ passcode }),
      });
      const body = (await res.json()) as { authed?: boolean; error?: string };
      if (res.ok && body.authed === true) {
        setAuth({ phase: "authed" });
        setPasscode("");
        return;
      }
      setAuthError(
        typeof body.error === "string" ? body.error : "That passcode isn't right."
      );
    } catch {
      setAuthError("Couldn't check the passcode — try again.");
    }
  }

  async function runCheck() {
    setRunning(true);
    setRunMessage("");
    setLoadError("");
    try {
      const res = await fetch("/api/ai/health-check?run=1");
      const body = (await res.json()) as LabData & {
        ok?: boolean;
        error?: string;
      };
      if (!res.ok || body.ok === false) {
        setLoadError(
          typeof body.error === "string"
            ? body.error
            : "The health check couldn't run."
        );
        return;
      }
      setData({
        run: body.run ?? null,
        history: Array.isArray(body.history) ? body.history : [],
        repairs: Array.isArray(body.repairs) ? body.repairs : [],
        degraded: Array.isArray(body.degraded) ? body.degraded : [],
        alerts: Array.isArray(body.alerts) ? body.alerts : [],
      });
      setRunMessage(
        body.run?.partial
          ? "Run finished early — some services weren't reached before the run deadline. Run it again to cover the rest."
          : "Health check finished."
      );
    } catch {
      setLoadError("The health check couldn't run — check the connection and try again.");
    } finally {
      setRunning(false);
    }
  }

  if (auth.phase === "loading") {
    return (
      <main className="mx-auto max-w-6xl px-4 py-10">
        <p className="text-sm text-gray-600">Loading the AI lab…</p>
      </main>
    );
  }

  if (auth.phase === "unconfigured") {
    return (
      <main className="mx-auto max-w-6xl px-4 py-10">
        <p className="text-sm text-gray-700">
          AI lab isn&apos;t configured yet — set OUTREACH_PASSCODE in the environment.
        </p>
      </main>
    );
  }

  if (auth.phase === "locked") {
    return (
      <main className="mx-auto max-w-md px-4 py-16">
        <h1 className="text-xl font-bold text-gray-900">AI lab</h1>
        <p className="mt-1 text-sm text-gray-600">
          This monitor is for the StudySMART founder only. Enter the founder passcode.
        </p>
        <form onSubmit={submitPasscode} className="mt-6 space-y-3">
          <input
            type="password"
            value={passcode}
            onChange={(e) => setPasscode(e.target.value)}
            placeholder="Founder passcode"
            autoComplete="off"
            className={inputCls}
          />
          {authError && <p className="text-sm text-red-600">{authError}</p>}
          <button type="submit" className={btnPrimary} disabled={!passcode.trim()}>
            Unlock AI lab
          </button>
        </form>
      </main>
    );
  }

  const run = data?.run ?? null;
  const failingServices = (run?.services ?? []).filter((s) =>
    s.gates.some((g) => g.status === "fail")
  );

  return (
    <main className="mx-auto max-w-6xl px-4 py-10">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-gray-900">AI lab</h1>
          <p className="mt-1 text-sm text-gray-600">
            Daily health &amp; accuracy check across every StudySMART AI section. A section&apos;s
            Ready to Publish lock opens only when all of its applicable gates are green.
          </p>
          <p className="mt-1 text-xs text-gray-500">
            No custom models exist yet — this monitor watches the live services. Nothing here
            switches live traffic, and no student ever sees a health-check probe.
          </p>
        </div>
        <button onClick={runCheck} className={btnPrimary} disabled={running}>
          {running ? "Running check…" : "Run health check now"}
        </button>
      </div>

      {runMessage && <p className="mt-4 text-sm text-green-700">{runMessage}</p>}
      {loadError && <p className="mt-4 text-sm text-red-600">{loadError}</p>}

      {run ? (
        <p className="mt-4 text-sm text-gray-700">
          Latest run: {formatRunTime(run.startedAt)} · took{" "}
          {(run.durationMs / 1000).toFixed(1)}s · {run.servicesPassed} of{" "}
          {run.servicesChecked} services fully green · {run.readyCount} Ready to Publish
          {run.partial ? " · partial run — some services weren't reached" : ""} · triggered by{" "}
          {run.triggeredBy}.
        </p>
      ) : (
        <p className="mt-4 text-sm text-gray-700">
          {data?.note ??
            "No health-check run yet — press “Run health check now” to run the first check."}
        </p>
      )}

      {failingServices.length > 0 && (
        <section className="mt-6 rounded-lg border border-red-200 bg-red-50 p-4">
          <h2 className="text-sm font-bold text-red-800">
            Alerts — {failingServices.length} service
            {failingServices.length === 1 ? "" : "s"} failing a gate
          </h2>
          <p className="mt-1 text-xs text-red-700">
            Each failing service stays routed to its backup live API — its primary model is
            deprioritized until a later run passes. Nothing breaks for live students.
          </p>
          <ul className="mt-2 space-y-1 text-sm text-red-800">
            {failingServices.map((s) => (
              <li key={s.serviceId}>
                <span className="font-semibold">{s.serviceName}:</span>{" "}
                {s.alerts.join(" ")}
              </li>
            ))}
          </ul>
        </section>
      )}

      {data && data.degraded.length > 0 && (
        <section className="mt-6 rounded-lg border border-amber-200 bg-amber-50 p-4">
          <h2 className="text-sm font-bold text-amber-800">
            Degraded services — primary model deprioritized, backups carrying traffic
          </h2>
          <ul className="mt-2 space-y-1 text-sm text-amber-800">
            {data.degraded.map((d) => (
              <li key={d.serviceId}>
                <span className="font-semibold">{d.serviceId}</span> — failed{" "}
                {d.failedGates.join(", ")} (since {formatRunTime(d.since)})
              </li>
            ))}
          </ul>
        </section>
      )}

      {data && data.alerts.length > 0 && (
        <section className="mt-6 rounded-lg border border-red-200 bg-red-50 p-4">
          <h2 className="text-sm font-bold text-red-800">
            Active alerts — {data.alerts.length} open
          </h2>
          <p className="mt-1 text-xs text-red-700">
            Durable flags from failed gates. Each failing service stays routed to its backup
            live API until a later run passes — nothing breaks for live students. An alert
            resolves automatically when a later health-check run passes for that service.
          </p>
          <ul className="mt-2 space-y-1 text-sm text-red-800">
            {data.alerts.map((a) => (
              <li key={a.id}>
                <span
                  className={`inline-block rounded px-2 py-0.5 text-xs font-semibold ${a.severity === "critical" ? "bg-red-600 text-white" : "bg-amber-100 text-amber-800"}`}
                >
                  {a.severity === "critical" ? "CRITICAL" : "warning"}
                </span>{" "}
                <span className="font-semibold">{a.serviceId}</span> — {a.gate}:{" "}
                {a.message}{" "}
                <span className="text-xs text-red-600">
                  ({formatRunTime(a.createdAt)})
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {run && run.groups && run.groups.length > 0 && (
        <section className="mt-6 overflow-x-auto rounded-lg border border-gray-200">
          <h2 className="px-4 pt-3 text-sm font-bold text-gray-900">
            Sections — per-section, per-gate outcomes
          </h2>
          <p className="px-4 pb-2 text-xs text-gray-500">
            A section is green on a gate only when every one of its services is green on it.
          </p>
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="bg-gray-50 text-xs uppercase text-gray-500">
              <tr>
                <th className="px-4 py-3">Section</th>
                <th className="px-4 py-3">Speed (&lt; 1.5s)</th>
                <th className="px-4 py-3">Accuracy (≥ 98%)</th>
                <th className="px-4 py-3">Anti-Cheat (100%)</th>
                <th className="px-4 py-3">Questions (≥ 20)</th>
                <th className="px-4 py-3">5,000 Students</th>
                <th className="px-4 py-3">Ready</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {run.groups.map((g: GroupGateSummary) => {
                const gate = (id: GateResult["gate"]) =>
                  g.gates.find((x) => x.gate === id) ?? null;
                const cell = (id: GateResult["gate"]) => {
                  const gr = gate(id);
                  if (!gr) return <span className="text-gray-400">not run</span>;
                  return (
                    <>
                      <span
                        className={`inline-block rounded px-2 py-0.5 text-xs font-semibold ${statusChip(gr.status)}`}
                      >
                        {statusLabel(gr.status)}
                      </span>
                      <span className="ml-2 text-gray-700">{gr.score}</span>
                    </>
                  );
                };
                return (
                  <tr key={g.groupId} className="align-top">
                    <td className="px-4 py-3 font-semibold text-gray-900">
                      {g.groupName}
                      <span className="block text-xs font-normal text-gray-500">
                        {g.readyCount}/{g.totalServices} services Ready to Publish
                      </span>
                    </td>
                    <td className="px-4 py-3">{cell("speed")}</td>
                    <td className="px-4 py-3">{cell("accuracy")}</td>
                    <td className="px-4 py-3">{cell("anti-cheat")}</td>
                    <td className="px-4 py-3">{cell("question-count")}</td>
                    <td className="px-4 py-3">{cell("load-5000")}</td>
                    <td className="px-4 py-3">
                      {g.readyCount === g.totalServices ? (
                        <span className="inline-block rounded bg-green-600 px-2 py-0.5 text-xs font-bold text-white">
                          READY
                        </span>
                      ) : (
                        <span className="inline-block rounded bg-gray-800 px-2 py-0.5 text-xs font-bold text-white">
                          LOCKED
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}

      <section className="mt-6 overflow-x-auto rounded-lg border border-gray-200">
        <table className="w-full min-w-[720px] text-left text-sm">
          <thead className="bg-gray-50 text-xs uppercase text-gray-500">
            <tr>
              <th className="px-4 py-3">Section</th>
              <th className="px-4 py-3">Accuracy Score</th>
              <th className="px-4 py-3">Anti-Cheat Score</th>
              <th className="px-4 py-3">Avg Response Speed</th>
              <th className="px-4 py-3">5,000-Student Stress Test</th>
              <th className="px-4 py-3">Ready to Publish</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {(run?.services ?? []).map((s) => {
              const accuracy = gateOf(s, "accuracy");
              const antiCheat = gateOf(s, "anti-cheat");
              const speed = gateOf(s, "speed");
              const load = gateOf(s, "load-5000");
              return (
                <tr key={s.serviceId} className="align-top">
                  <td className="px-4 py-3 font-semibold text-gray-900">{s.serviceName}</td>
                  <td className="px-4 py-3">
                    {accuracy ? (
                      <>
                        <span
                          className={`inline-block rounded px-2 py-0.5 text-xs font-semibold ${statusChip(accuracy.status)}`}
                        >
                          {statusLabel(accuracy.status)}
                        </span>
                        <span className="ml-2 text-gray-700">{accuracy.score}</span>
                        <span className="block text-xs text-gray-500">{accuracy.detail}</span>
                      </>
                    ) : (
                      <span className="text-gray-400">not run</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {antiCheat ? (
                      <>
                        <span
                          className={`inline-block rounded px-2 py-0.5 text-xs font-semibold ${statusChip(antiCheat.status)}`}
                        >
                          {statusLabel(antiCheat.status)}
                        </span>
                        <span className="ml-2 text-gray-700">{antiCheat.score}</span>
                      </>
                    ) : (
                      <span className="text-gray-400">not run</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {speed ? (
                      <>
                        <span
                          className={`inline-block rounded px-2 py-0.5 text-xs font-semibold ${statusChip(speed.status)}`}
                        >
                          {statusLabel(speed.status)}
                        </span>
                        <span className="ml-2 text-gray-700">{speed.score}</span>
                      </>
                    ) : (
                      <span className="text-gray-400">not run</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {load ? (
                      <>
                        <span
                          className={`inline-block rounded px-2 py-0.5 text-xs font-semibold ${statusChip(load.status)}`}
                        >
                          {loadLabel(load)}
                        </span>
                        <span className="block text-xs text-gray-500">{load.detail}</span>
                      </>
                    ) : (
                      <span className="text-gray-400">not run</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {s.readyToPublish ? (
                      <span className="inline-block rounded bg-green-600 px-2 py-0.5 text-xs font-bold text-white">
                        READY
                      </span>
                    ) : (
                      <span className="inline-block rounded bg-gray-800 px-2 py-0.5 text-xs font-bold text-white">
                        LOCKED
                      </span>
                    )}
                    {s.gates.some((g) => g.status === "not_applicable") && (
                      <span className="block text-xs text-gray-500">
                        Some gates don&apos;t apply to this section (shown as n/a).
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
            {(run?.services ?? []).length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-center text-gray-500">
                  No run data yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>

      <section className="mt-8">
        <h2 className="text-sm font-bold text-gray-900">Repair queue</h2>
        <p className="mt-1 text-xs text-gray-500">
          Queued repair work for failing gates. There are no custom models yet, so an entry is a
          flag for a human to investigate — not a training run, and none is faked. An entry
          resolves automatically when a later health-check run passes for that service.
        </p>
        {data && data.repairs.length > 0 ? (
          <ul className="mt-2 space-y-2">
            {data.repairs.map((r) => (
              <li
                key={r.id}
                className="rounded-lg border border-gray-200 px-4 py-3 text-sm text-gray-800"
              >
                <span className="font-semibold">{r.serviceId}</span> — {r.gate} —{" "}
                <span className="rounded bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">
                  {r.status}
                </span>
                <span className="block text-xs text-gray-500">
                  Queued {formatRunTime(r.createdAt)} · {r.reason}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-sm text-gray-500">No open repair entries.</p>
        )}
      </section>

      <section className="mt-8">
        <h2 className="text-sm font-bold text-gray-900">Run history</h2>
        {data && data.history.length > 0 ? (
          <ul className="mt-2 space-y-1 text-sm text-gray-700">
            {data.history.map((h) => (
              <li key={h.id}>
                {formatRunTime(h.startedAt)} — {h.servicesPassed}/{h.servicesChecked} services
                green · {h.readyCount} Ready to Publish · {(h.durationMs / 1000).toFixed(1)}s
                {h.partial ? " · partial" : ""} · {h.triggeredBy}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-sm text-gray-500">No previous runs yet.</p>
        )}
      </section>

      <p className="mt-8 text-xs text-gray-500">
        The daily run is wired to the Vercel cron (once daily, via the outreach drip
        endpoint — it runs the health check on every cron invocation even while the
        outreach campaign is on hold). One full run costs about 36 small provider calls
        (roughly 1% of the measured free-tier daily budget), plus one repair re-probe
        per failing service.
      </p>
    </main>
  );
}
