"use client";
/** Wave 121 — make a family quest/event; everyone on the plan joins. */
import { useEffect, useState } from "react";
import { authedFetch } from "@/lib/authedFetch";
import { seasonalQuest, validateFamilyEvent } from "@/lib/familyQuests";
import type { QuestMetric } from "@/lib/familyPortal";

type Ev = { id: string; title: string; kind: string; starts_on: string; ends_on: string; target: number | null; participant_user_ids: string[] };

const METRICS: Array<{ id: QuestMetric; label: string }> = [
  { id: "focusMinutes", label: "Focus minutes" },
  { id: "questionsAnswered", label: "Questions answered" },
  { id: "guidesGenerated", label: "Study guides made" },
  { id: "sectionsCompleted", label: "Guide sections finished" },
  { id: "arenaGames", label: "Battle Arena games" },
];

export default function FamilyEventCreator({ memberNames }: { memberNames: string[] }) {
  const today = new Date().toISOString().slice(0, 10);
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<"quest" | "event">("quest");
  const [metric, setMetric] = useState<QuestMetric>("focusMinutes");
  const [target, setTarget] = useState(100);
  const [startsOn, setStartsOn] = useState(today);
  const [endsOn, setEndsOn] = useState(today);
  const [events, setEvents] = useState<Ev[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const seasonal = seasonalQuest(new Date());

  const load = async () => {
    try {
      const res = await authedFetch("/api/family/events");
      const j = await res.json();
      if (j.live) setEvents(j.events ?? []);
      else if (j.message) setNote(j.message);
    } catch { /* honest empty state below */ }
  };
  useEffect(() => { void load(); }, []);

  const create = async () => {
    const input = { title, kind, metric, target, startsOn, endsOn };
    const invalid = validateFamilyEvent(input);
    if (invalid) { setNote(invalid); return; }
    setBusy(true);
    try {
      const res = await authedFetch("/api/family/events", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      const j = await res.json();
      setNote(j.ok && j.live
        ? `Created — all ${j.participantCount} family member${j.participantCount === 1 ? "" : "s"} are in.`
        : j.message ?? "Could not create that right now.");
      if (j.live) { setTitle(""); void load(); }
    } catch { setNote("Could not create that right now — check your connection."); }
    setBusy(false);
  };

  const inputCls = "w-full rounded-xl border border-ink-200 px-3 py-2 text-sm dark:border-ink-700 dark:bg-ink-900";
  return (
    <div className="space-y-4">
      <div className="card border-sky-200 bg-sky-50/70 p-5">
        <p className="text-xs font-extrabold uppercase tracking-wide text-sky-700">{seasonal.season} seasonal quest · ends {seasonal.endsOn}</p>
        <h3 className="mt-1 text-lg font-extrabold">{seasonal.title}</h3>
        <p className="text-sm text-ink-600">{seasonal.plain}. Everyone on your family plan counts toward it together.</p>
      </div>

      <div className="card p-5">
        <h3 className="text-lg font-extrabold">Make a family quest or event</h3>
        <p className="text-sm text-ink-500">
          Everyone on your family plan joins automatically
          {memberNames.length ? <>: <strong>{memberNames.join(", ")}</strong></> : ""}.
        </p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="text-sm font-bold">Name
            <input className={inputCls} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Read together every night" />
          </label>
          <label className="text-sm font-bold">Type
            <select className={inputCls} value={kind} onChange={(e) => setKind(e.target.value as "quest" | "event")}>
              <option value="quest">Quest (counts studying)</option>
              <option value="event">Event (just a date)</option>
            </select>
          </label>
          {kind === "quest" && (<>
            <label className="text-sm font-bold">Counts
              <select className={inputCls} value={metric} onChange={(e) => setMetric(e.target.value as QuestMetric)}>
                {METRICS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
              </select>
            </label>
            <label className="text-sm font-bold">Family target
              <input className={inputCls} type="number" min={1} value={target} onChange={(e) => setTarget(Number(e.target.value))} />
            </label>
          </>)}
          <label className="text-sm font-bold">Starts
            <input className={inputCls} type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
          </label>
          <label className="text-sm font-bold">Ends
            <input className={inputCls} type="date" value={endsOn} onChange={(e) => setEndsOn(e.target.value)} />
          </label>
        </div>
        <button type="button" disabled={busy} onClick={() => void create()} className="btn-primary mt-4">
          {busy ? "Creating…" : `Create — everyone joins`}
        </button>
        {note && <p role="status" className="mt-3 text-sm font-semibold text-ink-600">{note}</p>}
      </div>

      {events.length > 0 && (
        <div className="card p-5">
          <h3 className="text-lg font-extrabold">Your family quests &amp; events</h3>
          <ul className="mt-2 space-y-2">
            {events.map((e) => (
              <li key={e.id} className="flex flex-wrap gap-x-3 rounded-xl border border-ink-100 px-3 py-2 text-sm dark:border-ink-700">
                <strong>{e.title}</strong>
                <span className="capitalize text-ink-500">{e.kind}{e.target ? ` · target ${e.target}` : ""}</span>
                <span className="text-ink-500">{e.starts_on} → {e.ends_on}</span>
                <span className="text-ink-500">{e.participant_user_ids?.length ?? 0} joined</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
