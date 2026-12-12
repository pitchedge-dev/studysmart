"use client";

/**
 * Virtual Ensemble (Wave 43 Job L) — teacher uploads ONE conductor
 * score, assigns parts to students from the real roster, students
 * record takes against a shared count-in/tempo, teacher mixes the
 * submitted takes with Web Audio.
 *
 * Deliberately separate from MusicStudio.tsx (Job G owns its
 * calibration work there). The /100 contract: a take recorded here
 * is "not measured" unless the caller passes `measuredScore` from
 * Music Studio's Perform & score flow — this component never
 * invents a score, and a part with no submission shows "no take
 * yet", never a synthesised stand-in.
 *
 * Data: direct Supabase calls under the caller's session; migration
 * 0069 RLS (teacher + assigned members) is the gate for rows and
 * for the private ensemble-files bucket. Roster comes from
 * /api/ensemble/roster (class enrolments need the service role).
 * Alignment is count-in + tempo only — see ALIGNMENT_MESSAGE.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getSupabase } from "@/lib/supabase";
import { authedFetch } from "@/lib/authedFetch";
import {
  AI_PARTS_MESSAGE,
  ALIGNMENT_MESSAGE,
  ENSEMBLE_BUCKET,
  ENSEMBLE_CAPS_MESSAGE,
  MAX_PARTS,
  SCORE_NOT_MEASURED_MESSAGE,
  buildEnsembleInsert,
  canManageEnsemble,
  canSubmitTake,
  clampPan,
  clampTrimMs,
  clampVolume,
  countInClickTimesSec,
  countInDurationSec,
  defaultTrackMix,
  effectiveGain,
  ensembleFriendlyError,
  ensembleScorePath,
  ensembleTakePath,
  formatClock,
  mixDurationSec,
  planTransport,
  rosterSourceLabel,
  validateAssignments,
  validateCountInBeats,
  validateScoreFile,
  validateTakeSubmission,
  validateTempo,
  type EnsemblePartDraft,
  type RosterCandidate,
  type TrackMixState,
} from "@/lib/virtualEnsemble";

interface EnsembleRow {
  id: string;
  teacher_id: string;
  title: string;
  tempo_bpm: number;
  count_in_beats: number;
  score_path: string | null;
  score_mime_type: string | null;
  created_at: string;
}
interface PartRow {
  id: string;
  ensemble_id: string;
  name: string;
  instrument: string;
  source: "teacher" | "ai-suggested";
  student_id: string | null;
  sort_order: number;
}
interface TakeRow {
  id: string;
  part_id: string;
  ensemble_id: string;
  student_id: string;
  storage_path: string;
  mime_type: string;
  size_bytes: number;
  duration_sec: number;
  score_overall: number | null;
  score_source: "music-studio-scorecard" | "not-measured";
  submitted_at: string;
}

/** Wave 43.4: NEVER show raw DB text (the preview showed the raw
 *  RLS sentence). All ensemble errors map to plain copy in
 *  lib/virtualEnsemble.ts. */
function friendlyError(message: string): string {
  return ensembleFriendlyError(message);
}

let draftSeq = 0;
const newDraft = (over: Partial<EnsemblePartDraft> = {}): EnsemblePartDraft => ({
  key: `draft-${++draftSeq}`,
  name: "",
  instrument: "",
  source: "teacher",
  studentId: null,
  ...over,
});

export default function VirtualEnsemble({
  userId,
  measuredScore = null,
}: {
  userId: string | null;
  /** From Music Studio Perform & score only; null = not measured. */
  measuredScore?: number | null;
}) {
  const [ensembles, setEnsembles] = useState<EnsembleRow[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [parts, setParts] = useState<PartRow[]>([]);
  const [takes, setTakes] = useState<TakeRow[]>([]);
  const [roster, setRoster] = useState<RosterCandidate[]>([]);
  const [rosterNote, setRosterNote] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Create form
  const [showCreate, setShowCreate] = useState(false);
  const [title, setTitle] = useState("");
  const [tempo, setTempo] = useState(100);
  const [countIn, setCountIn] = useState(4);
  const [scoreFile, setScoreFile] = useState<File | null>(null);
  const [drafts, setDrafts] = useState<EnsemblePartDraft[]>([newDraft()]);

  const selected = ensembles.find((e) => e.id === selectedId) ?? null;
  const isTeacher = selected
    ? canManageEnsemble(
        { teacherId: selected.teacher_id, memberIds: new Set() },
        userId
      )
    : false;
  const takeByPart = useMemo(
    () => new Map(takes.map((t) => [t.part_id, t])),
    [takes]
  );
  const nameById = useMemo(
    () => new Map(roster.map((r) => [r.userId, r.displayName])),
    [roster]
  );

  const loadEnsembles = useCallback(async () => {
    const sb = getSupabase();
    if (!sb || !userId) {
      setLoading(false);
      return;
    }
    const { data, error: err } = await sb
      .from("ensembles")
      .select("*")
      .order("created_at", { ascending: false });
    setLoading(false);
    if (err) {
      setError(friendlyError(err.message));
      return;
    }
    setEnsembles((data as EnsembleRow[]) ?? []);
  }, [userId]);

  const loadDetail = useCallback(async (ensembleId: string) => {
    const sb = getSupabase();
    if (!sb) {
      setError("StudySMART isn't connected right now, so parts and takes can't be loaded.");
      return;
    }
    const [p, t] = await Promise.all([
      sb
        .from("ensemble_parts")
        .select("*")
        .eq("ensemble_id", ensembleId)
        .order("sort_order", { ascending: true }),
      sb.from("ensemble_takes").select("*").eq("ensemble_id", ensembleId),
    ]);
    if (p.error) setError(friendlyError(p.error.message));
    else setParts((p.data as PartRow[]) ?? []);
    if (t.error) setError(friendlyError(t.error.message));
    else setTakes((t.data as TakeRow[]) ?? []);
  }, []);

  useEffect(() => {
    void loadEnsembles();
  }, [loadEnsembles]);

  useEffect(() => {
    if (selectedId) void loadDetail(selectedId);
    else {
      setParts([]);
      setTakes([]);
    }
  }, [selectedId, loadDetail]);

  useEffect(() => {
    if (!userId) return;
    void (async () => {
      try {
        const res = await authedFetch("/api/ensemble/roster");
        const body = await res.json();
        if (!res.ok || !body.ok) {
          setRosterNote(
            body?.error ?? "Your roster couldn't be loaded right now."
          );
          return;
        }
        setRoster(body.candidates ?? []);
        if ((body.unavailableSources ?? []).length > 0) {
          setRosterNote(
            `Couldn't load: ${body.unavailableSources.join(", ")}. Students from those lists can't be assigned until that is fixed.`
          );
        }
      } catch {
        setRosterNote("Your roster couldn't be loaded right now.");
      }
    })();
  }, [userId]);

  // ---- AI part suggestions (inference, teacher confirms) -------------------
  async function suggestParts() {
    setError(null);
    if (!scoreFile) {
      setError("Choose the conductor score photo first, or name the parts yourself.");
      return;
    }
    if (!scoreFile.type.startsWith("image/")) {
      setError(
        "AI part suggestions work from a photo of the score. For a PDF score, name the parts yourself from the conductor score."
      );
      return;
    }
    setBusy(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("read failed"));
        reader.readAsDataURL(scoreFile);
      });
      const res = await authedFetch("/api/ensemble/parts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title || "Untitled piece",
          attachments: [{ kind: "image", name: scoreFile.name, dataUrl }],
        }),
      });
      const body = await res.json();
      if (!res.ok || !Array.isArray(body.parts)) {
        setError(body?.error ?? "The AI could not read parts from that score.");
        return;
      }
      setDrafts(
        body.parts.map((p: { name: string; instrument: string }) =>
          newDraft({ name: p.name, instrument: p.instrument, source: "ai-suggested" })
        )
      );
      setNotice("AI-suggested parts added below — check and edit them before creating.");
    } catch {
      setError("The AI could not read parts from that score. Name the parts yourself.");
    } finally {
      setBusy(false);
    }
  }

  // ---- Create ensemble ------------------------------------------------------
  async function createEnsemble() {
    setError(null);
    setNotice(null);
    const sb = getSupabase();
    if (!sb || !userId)
      return setError("Sign in first — ensembles are created under your teacher account.");
    if (!title.trim()) return setError("Give the ensemble piece a title.");
    const tempoErr = validateTempo(tempo);
    if (tempoErr) return setError(tempoErr);
    const countErr = validateCountInBeats(countIn);
    if (countErr) return setError(countErr);
    // Wave 43.3: the conductor score is OPTIONAL at creation —
    // parts can be named manually and the score uploaded later
    // (score_path is nullable in 0069; the detail view already
    // has Upload/Replace score). Requiring it here dead-ended
    // creation, and the error rendered above the long form,
    // off-screen, so the click looked like a silent no-op.
    if (scoreFile) {
      const scoreErr = validateScoreFile({
        sizeBytes: scoreFile.size,
        mimeType: scoreFile.type,
      });
      if (scoreErr) return setError(scoreErr);
    }
    const { error: assignErr, unassignedKeys } = validateAssignments({
      parts: drafts,
      eligibleStudentIds: new Set(roster.map((r) => r.userId)),
      teacherId: userId,
    });
    if (assignErr) return setError(assignErr);

    setBusy(true);
    try {
      // Wave 43.4: client-generated id + insert WITHOUT returning.
      // The old .select("*").single() (INSERT ... RETURNING) failed
      // the SELECT policy, whose membership subquery cannot see the
      // row being inserted in the same statement — Postgres then
      // reported an RLS violation even though teacher_id =
      // auth.uid() passed the INSERT check. Migration 0075 also
      // adds direct-column SELECT shortcuts; this works either way.
      const ensembleId = crypto.randomUUID();
      const { error: createErr } = await sb.from("ensembles").insert(
        buildEnsembleInsert({
          id: ensembleId,
          teacherId: userId,
          title,
          tempoBpm: tempo,
          countInBeats: countIn,
        })
      );
      if (createErr) {
        setError(friendlyError(createErr.message));
        return;
      }
      const ensemble: EnsembleRow = {
        id: ensembleId,
        teacher_id: userId,
        title: title.trim(),
        tempo_bpm: tempo,
        count_in_beats: countIn,
        score_path: null,
        score_mime_type: null,
        created_at: new Date().toISOString(),
      };
      if (scoreFile) {
        const scorePath = ensembleScorePath(ensemble.id, scoreFile.type);
        const { error: uploadErr } = await sb.storage
          .from(ENSEMBLE_BUCKET)
          .upload(scorePath, scoreFile, { contentType: scoreFile.type, upsert: true });
        if (uploadErr) {
          setError(
            `Ensemble created, but the score upload failed: ${friendlyError(uploadErr.message)} You can upload it from the ensemble below.`
          );
        } else {
          const { error: scoreSaveErr } = await sb
            .from("ensembles")
            .update({ score_path: scorePath, score_mime_type: scoreFile.type })
            .eq("id", ensemble.id);
          if (scoreSaveErr) {
            setError(
              `Ensemble created and score uploaded, but saving it failed: ${friendlyError(scoreSaveErr.message)}`
            );
          }
        }
      }
      const { error: partsErr } = await sb.from("ensemble_parts").insert(
        drafts.map((d, i) => ({
          ensemble_id: ensemble.id,
          name: d.name.trim(),
          instrument: d.instrument.trim(),
          source: d.source,
          student_id: d.studentId,
          sort_order: i,
        }))
      );
      if (partsErr) {
        setError(`Ensemble created, but saving parts failed: ${friendlyError(partsErr.message)}`);
      } else {
        setNotice(
          (unassignedKeys.length > 0
            ? `Ensemble created. ${unassignedKeys.length} part(s) still need a student assigned.`
            : "Ensemble created — every part is assigned.") +
            (scoreFile
              ? ""
              : " No conductor score yet — upload it from the ensemble below whenever you're ready.")
        );
        setShowCreate(false);
        setDrafts([newDraft()]);
        setScoreFile(null);
        setTitle("");
      }
      await loadEnsembles();
      setSelectedId(ensemble.id);
    } catch {
      setError("Creating the ensemble failed unexpectedly — nothing was saved. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function assignPart(part: PartRow, studentId: string | null) {
    const sb = getSupabase();
    if (!sb) {
      setError("StudySMART isn't connected right now, so the assignment wasn't saved.");
      return;
    }
    if (studentId && !roster.some((r) => r.userId === studentId)) {
      setError("That student is not in your class roster, school, or friends list.");
      return;
    }
    // Reassigning a part with a take: the old student's take goes
    // with them (row + file, teacher delete policy in 0069) — the
    // new student starts clean and their first submit is not blocked
    // by the one-take-per-part row belonging to someone else.
    const existing = takeByPart.get(part.id);
    if (existing && existing.student_id !== studentId) {
      const { error: takeDeleteErr } = await sb
        .from("ensemble_takes")
        .delete()
        .eq("id", existing.id);
      if (takeDeleteErr) {
        setError(
          `Reassigning failed — the previous take couldn't be removed: ${friendlyError(takeDeleteErr.message)}`
        );
        return;
      }
      await sb.storage.from(ENSEMBLE_BUCKET).remove([existing.storage_path]);
    }
    const { error: err } = await sb
      .from("ensemble_parts")
      .update({ student_id: studentId })
      .eq("id", part.id);
    if (err) setError(`Assignment wasn't saved: ${friendlyError(err.message)}`);
    else {
      setError(null);
      setNotice(
        studentId
          ? `${part.name} assigned — that student can now record their take here.`
          : `${part.name} is now unassigned.`
      );
      if (selectedId) await loadDetail(selectedId);
    }
  }

  /** Replace the conductor score on an existing ensemble
   *  (integration follow-up): same validation + storage path as
   *  creation, upserted, then the row points at it. Teacher-only
   *  in the UI; 0069 RLS is the real gate. */
  async function replaceScore(file: File | null) {
    const sb = getSupabase();
    if (!file) return;
    if (!sb || !selected) {
      setError("StudySMART isn't connected right now, so the score wasn't uploaded.");
      return;
    }
    const scoreErr = validateScoreFile({
      sizeBytes: file.size,
      mimeType: file.type,
    });
    if (scoreErr) return setError(scoreErr);
    setBusy(true);
    setError(null);
    try {
      const scorePath = ensembleScorePath(selected.id, file.type);
      const { error: uploadErr } = await sb.storage
        .from(ENSEMBLE_BUCKET)
        .upload(scorePath, file, { contentType: file.type, upsert: true });
      if (uploadErr) {
        setError(`Score re-upload failed: ${friendlyError(uploadErr.message)}`);
        return;
      }
      const { error: updateErr } = await sb
        .from("ensembles")
        .update({ score_path: scorePath, score_mime_type: file.type })
        .eq("id", selected.id);
      if (updateErr) {
        setError(`Score uploaded, but saving it failed: ${friendlyError(updateErr.message)}`);
        return;
      }
      setNotice("Conductor score replaced.");
      await loadEnsembles();
    } finally {
      setBusy(false);
    }
  }

  async function openScore() {
    const sb = getSupabase();
    if (!selected?.score_path) {
      setError("No conductor score has been uploaded for this ensemble yet.");
      return;
    }
    if (!sb) {
      setError("StudySMART isn't connected right now, so the score can't be opened.");
      return;
    }
    const { data, error: err } = await sb.storage
      .from(ENSEMBLE_BUCKET)
      .createSignedUrl(selected.score_path, 3600);
    if (err || !data?.signedUrl) {
      setError(friendlyError(err?.message ?? "Could not open the score."));
      return;
    }
    window.open(data.signedUrl, "_blank", "noopener");
  }

  if (!userId) {
    return (
      <section className="rounded-2xl border p-4">
        <h3 className="text-lg font-extrabold">Virtual Ensemble</h3>
        <p className="mt-1 text-sm">
          Sign in to create an ensemble or record your assigned part.
        </p>
      </section>
    );
  }

  return (
    <section className="rounded-2xl border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-lg font-extrabold">Virtual Ensemble</h3>
        <button
          type="button"
          className="rounded-full border px-3 py-1 text-sm font-semibold"
          onClick={() => setShowCreate((v) => !v)}
        >
          {showCreate ? "Close" : "New ensemble (teacher)"}
        </button>
      </div>
      <p className="mt-1 text-sm">
        One conductor score, parts assigned to real students, takes recorded
        to a shared count-in, then mixed together. {ENSEMBLE_CAPS_MESSAGE}
      </p>
      {/* Wave 43.3: while the create form is open, feedback renders
          inside it (above Create) — at the top of the section it sat
          off-screen above the long form and clicks looked silent. */}
      {!showCreate && error && (
        <p role="alert" className="mt-2 rounded-lg bg-red-50 p-2 text-sm text-red-800">
          {error}
        </p>
      )}
      {!showCreate && notice && (
        <p className="mt-2 rounded-lg bg-green-50 p-2 text-sm text-green-800">{notice}</p>
      )}
      {rosterNote && <p className="mt-2 text-sm">{rosterNote}</p>}

      {showCreate && (
        <div className="mt-4 space-y-3 rounded-xl border p-3">
          <label className="block text-sm font-semibold">
            Piece title
            <input
              className="mt-1 w-full rounded-lg border p-2"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="As printed on the conductor score"
            />
          </label>
          <div className="flex flex-wrap gap-3">
            <label className="text-sm font-semibold">
              Tempo (BPM)
              <input
                type="number"
                className="ml-2 w-24 rounded-lg border p-2"
                value={tempo}
                min={30}
                max={240}
                onChange={(e) => setTempo(Number(e.target.value))}
              />
            </label>
            <label className="text-sm font-semibold">
              Count-in beats
              <input
                type="number"
                className="ml-2 w-24 rounded-lg border p-2"
                value={countIn}
                min={0}
                max={16}
                onChange={(e) => setCountIn(Number(e.target.value))}
              />
            </label>
            <label className="text-sm font-semibold">
              Conductor score (optional — PDF/photo, up to 10 MB)
              <input
                type="file"
                accept="application/pdf,image/png,image/jpeg,image/webp"
                className="ml-2"
                onChange={(e) => setScoreFile(e.target.files?.[0] ?? null)}
              />
            </label>
          </div>
          <div>
            <button
              type="button"
              disabled={busy}
              className="rounded-full border px-3 py-1 text-sm font-semibold disabled:opacity-50"
              onClick={() => void suggestParts()}
            >
              Suggest parts from score photo (AI)
            </button>
            <p className="mt-1 text-xs">{AI_PARTS_MESSAGE}</p>
          </div>
          <div className="space-y-2">
            {drafts.map((d) => (
              <div key={d.key} className="flex flex-wrap items-center gap-2">
                <input
                  aria-label="Part name"
                  className="w-44 rounded-lg border p-2 text-sm"
                  value={d.name}
                  placeholder="Part name (e.g. Violin 1)"
                  onChange={(e) =>
                    setDrafts((ds) =>
                      ds.map((x) => (x.key === d.key ? { ...x, name: e.target.value } : x))
                    )
                  }
                />
                <input
                  aria-label="Instrument"
                  className="w-36 rounded-lg border p-2 text-sm"
                  value={d.instrument}
                  placeholder="Instrument"
                  onChange={(e) =>
                    setDrafts((ds) =>
                      ds.map((x) =>
                        x.key === d.key ? { ...x, instrument: e.target.value } : x
                      )
                    )
                  }
                />
                {d.source === "ai-suggested" && (
                  <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">
                    AI-suggested — check it
                  </span>
                )}
                <select
                  aria-label={`Assign ${d.name || "part"} to a student`}
                  className="rounded-lg border p-2 text-sm"
                  value={d.studentId ?? ""}
                  onChange={(e) =>
                    setDrafts((ds) =>
                      ds.map((x) =>
                        x.key === d.key
                          ? { ...x, studentId: e.target.value || null }
                          : x
                      )
                    )
                  }
                >
                  <option value="">Unassigned</option>
                  {roster.map((r) => (
                    <option key={r.userId} value={r.userId}>
                      {r.displayName} (@{r.username}) — {rosterSourceLabel(r)}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="text-sm font-semibold"
                  onClick={() =>
                    setDrafts((ds) => ds.filter((x) => x.key !== d.key))
                  }
                >
                  Remove
                </button>
              </div>
            ))}
            <button
              type="button"
              disabled={drafts.length >= MAX_PARTS}
              className="rounded-full border px-3 py-1 text-sm font-semibold disabled:opacity-50"
              onClick={() => setDrafts((ds) => [...ds, newDraft()])}
            >
              Add part ({drafts.length}/{MAX_PARTS})
            </button>
            {roster.length === 0 && (
              <p className="text-sm">
                No students found in your class roster, school, or friends yet —
                parts can be created unassigned and assigned once students join
                your class or school.
              </p>
            )}
          </div>
          {error && (
            <p role="alert" className="rounded-lg bg-red-50 p-2 text-sm font-semibold text-red-800">
              {error}
            </p>
          )}
          {notice && (
            <p className="rounded-lg bg-green-50 p-2 text-sm text-green-800">{notice}</p>
          )}
          <button
            type="button"
            disabled={busy}
            className="rounded-full bg-black px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
            onClick={() => void createEnsemble()}
          >
            {busy ? "Creating…" : "Create ensemble"}
          </button>
          <p className="text-xs">
            The conductor score is optional — name the parts yourself now
            and upload the score later from the ensemble.
          </p>
        </div>
      )}

      <div className="mt-4">
        {loading ? (
          <p className="text-sm">Loading ensembles…</p>
        ) : ensembles.length === 0 ? (
          <p className="text-sm">
            No ensembles yet. Teachers: create one above. Students: your
            assigned ensembles appear here once your teacher assigns your part.
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {ensembles.map((e) => (
              <button
                key={e.id}
                type="button"
                aria-pressed={e.id === selectedId}
                className={`rounded-full border px-3 py-1 text-sm font-semibold ${
                  e.id === selectedId ? "bg-black text-white" : ""
                }`}
                onClick={() => setSelectedId(e.id === selectedId ? null : e.id)}
              >
                {e.title} · {e.tempo_bpm} BPM
                {e.teacher_id === userId ? " · you teach" : " · your part"}
              </button>
            ))}
          </div>
        )}
      </div>

      {selected && (
        <div className="mt-4 space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <strong>{selected.title}</strong>
            <span>
              {selected.tempo_bpm} BPM · {selected.count_in_beats}-beat count-in
            </span>
            {selected.score_path ? (
              <button
                type="button"
                className="rounded-full border px-3 py-1 font-semibold"
                onClick={() => void openScore()}
              >
                Open conductor score
              </button>
            ) : (
              <span>No score uploaded yet.</span>
            )}
            {isTeacher && (
              <label className="rounded-full border px-3 py-1 font-semibold">
                {selected.score_path ? "Replace score" : "Upload score"}
                <input
                  type="file"
                  accept="application/pdf,image/*"
                  className="sr-only"
                  disabled={busy}
                  aria-label="Replace conductor score"
                  onChange={(e) => {
                    void replaceScore(e.target.files?.[0] ?? null);
                    e.target.value = "";
                  }}
                />
              </label>
            )}
          </div>
          <p className="text-xs">{ALIGNMENT_MESSAGE}</p>

          <ul className="space-y-2">
            {parts.map((part) => {
              const take = takeByPart.get(part.id);
              const mine = canSubmitTake({ partStudentId: part.student_id }, userId);
              return (
                <li key={part.id} className="rounded-xl border p-3">
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <strong>{part.name}</strong>
                    {part.instrument && <span>{part.instrument}</span>}
                    {part.source === "ai-suggested" && (
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">
                        AI-suggested part name
                      </span>
                    )}
                    <span>
                      {part.student_id
                        ? part.student_id === userId
                          ? "Assigned to you"
                          : `Assigned to ${nameById.get(part.student_id) ?? "a student in this ensemble"}`
                        : "Unassigned"}
                    </span>
                    <span>
                      {take
                        ? `Take submitted ${new Date(take.submitted_at).toLocaleString()} · ${formatClock(Number(take.duration_sec))} · ${
                            take.score_overall !== null
                              ? `${Math.round(Number(take.score_overall))} / 100 (Music Studio)`
                              : "score not measured"
                          }`
                        : "No take yet"}
                    </span>
                  </div>
                  {isTeacher && (
                    <label className="mt-2 block text-sm">
                      Assign to{" "}
                      <select
                        aria-label={`Assign ${part.name}`}
                        className="rounded-lg border p-1"
                        value={part.student_id ?? ""}
                        onChange={(e) =>
                          void assignPart(part, e.target.value || null)
                        }
                      >
                        <option value="">Unassigned</option>
                        {roster.map((r) => (
                          <option key={r.userId} value={r.userId}>
                            {r.displayName} (@{r.username}) — {rosterSourceLabel(r)}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {mine && (
                    <TakeRecorder
                      ensemble={selected}
                      part={part}
                      userId={userId}
                      measuredScore={measuredScore}
                      existingTake={take ?? null}
                      onSubmitted={() => void loadDetail(selected.id)}
                    />
                  )}
                </li>
              );
            })}
          </ul>

          <EnsembleMixer
            key={selected.id}
            parts={parts}
            takes={takes}
            nameById={nameById}
          />
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Student recorder: count-in clicks, capture starts at musical zero.
// ---------------------------------------------------------------------------

function TakeRecorder({
  ensemble,
  part,
  userId,
  measuredScore,
  existingTake,
  onSubmitted,
}: {
  ensemble: EnsembleRow;
  part: PartRow;
  userId: string;
  measuredScore: number | null;
  existingTake: TakeRow | null;
  onSubmitted: () => void;
}) {
  const [phase, setPhase] = useState<"idle" | "counting" | "recording" | "review" | "uploading">("idle");
  const [beat, setBeat] = useState(0);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [durationSec, setDurationSec] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  const reviewUrl = useMemo(
    () => (blob ? URL.createObjectURL(blob) : null),
    [blob]
  );
  useEffect(
    () => () => {
      if (reviewUrl) URL.revokeObjectURL(reviewUrl);
    },
    [reviewUrl]
  );
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef(0);
  const timersRef = useRef<number[]>([]);

  useEffect(() => () => timersRef.current.forEach((t) => window.clearTimeout(t)), []);

  async function start() {
    setMessage(null);
    setBlob(null);
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      setMessage("Microphone access was denied — allow the microphone to record your take.");
      return;
    }
    const ctx = new AudioContext();
    const clicks = countInClickTimesSec(ensemble.tempo_bpm, ensemble.count_in_beats);
    setPhase("counting");
    clicks.forEach((at, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = i === 0 ? 1568 : 1046;
      gain.gain.setValueAtTime(0.25, ctx.currentTime + at);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + at + 0.12);
      osc.connect(gain).connect(ctx.destination);
      osc.start(ctx.currentTime + at);
      osc.stop(ctx.currentTime + at + 0.15);
      timersRef.current.push(window.setTimeout(() => setBeat(i + 1), at * 1000));
    });
    const countInMs = countInDurationSec(ensemble.tempo_bpm, ensemble.count_in_beats) * 1000;
    timersRef.current.push(
      window.setTimeout(() => {
        const recorder = new MediaRecorder(stream);
        chunksRef.current = [];
        recorder.ondataavailable = (e) => {
          if (e.data.size > 0) chunksRef.current.push(e.data);
        };
        recorder.onstop = () => {
          stream.getTracks().forEach((t) => t.stop());
          void ctx.close();
          setDurationSec((Date.now() - startedAtRef.current) / 1000);
          setBlob(
            new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" })
          );
          setPhase("review");
        };
        startedAtRef.current = Date.now();
        recorder.start(250);
        recorderRef.current = recorder;
        setPhase("recording");
      }, countInMs)
    );
  }

  function stop() {
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      recorderRef.current.stop();
    }
    recorderRef.current = null;
  }

  async function submit() {
    if (!blob) {
      setMessage("Record your take first, then submit it.");
      return;
    }
    const sb = getSupabase();
    if (!sb) {
      setMessage("StudySMART isn't connected right now, so your take wasn't submitted.");
      return;
    }
    const submission = {
      blobSizeBytes: blob.size,
      mimeType: blob.type || "audio/webm",
      durationSec,
      scoreOverall: measuredScore,
      scoreSource: (measuredScore !== null
        ? "music-studio-scorecard"
        : "not-measured") as "music-studio-scorecard" | "not-measured",
    };
    const invalid = validateTakeSubmission(submission);
    if (invalid) {
      setMessage(invalid);
      return;
    }
    setPhase("uploading");
    const path = ensembleTakePath({
      ensembleId: ensemble.id,
      partId: part.id,
      studentId: userId,
      mimeType: submission.mimeType,
      submittedAtIso: new Date().toISOString(),
    });
    const { error: uploadErr } = await sb.storage
      .from(ENSEMBLE_BUCKET)
      .upload(path, blob, { contentType: submission.mimeType, upsert: false });
    if (uploadErr) {
      setPhase("review");
      setMessage(`Upload failed: ${friendlyError(uploadErr.message)}`);
      return;
    }
    const { error: rowErr } = await sb.from("ensemble_takes").upsert(
      {
        part_id: part.id,
        ensemble_id: ensemble.id,
        student_id: userId,
        storage_path: path,
        mime_type: submission.mimeType.split(";")[0],
        size_bytes: submission.blobSizeBytes,
        duration_sec: Math.round(durationSec * 10) / 10,
        score_overall: submission.scoreOverall,
        score_source: submission.scoreSource,
        submitted_at: new Date().toISOString(),
      },
      { onConflict: "part_id" }
    );
    if (rowErr) {
      setPhase("review");
      setMessage(`Saving your take failed: ${friendlyError(rowErr.message)}`);
      return;
    }
    // One current take per part: remove the replaced file (best effort;
    // the row already points at the new take).
    if (existingTake && existingTake.storage_path !== path) {
      await sb.storage.from(ENSEMBLE_BUCKET).remove([existingTake.storage_path]);
    }
    setPhase("idle");
    setBlob(null);
    setMessage("Take submitted. Your teacher can now hear it in the mix.");
    onSubmitted();
  }

  return (
    <div className="mt-2 space-y-1 text-sm">
      <p className="text-xs">
        {measuredScore !== null
          ? `Your Music Studio score of ${Math.round(measuredScore)} / 100 will be attached to this take.`
          : SCORE_NOT_MEASURED_MESSAGE}
      </p>
      {phase === "idle" && (
        <button
          type="button"
          className="rounded-full border px-3 py-1 font-semibold"
          onClick={() => void start()}
        >
          {existingTake ? "Record a replacement take" : "Record my take"} (
          {ensemble.count_in_beats}-beat count-in at {ensemble.tempo_bpm} BPM)
        </button>
      )}
      {phase === "counting" && (
        <p aria-live="polite">
          Count-in… beat {beat} of {ensemble.count_in_beats} — start playing
          on the next downbeat.
        </p>
      )}
      {phase === "recording" && (
        <button
          type="button"
          className="rounded-full bg-red-600 px-3 py-1 font-bold text-white"
          onClick={stop}
        >
          Stop recording
        </button>
      )}
      {phase === "review" && blob && (
        <div className="flex flex-wrap items-center gap-2">
          <audio controls src={reviewUrl ?? undefined} />
          <span>{formatClock(durationSec)}</span>
          <button
            type="button"
            className="rounded-full bg-black px-3 py-1 font-bold text-white"
            onClick={() => void submit()}
          >
            Submit take
          </button>
          <button
            type="button"
            className="rounded-full border px-3 py-1 font-semibold"
            onClick={() => {
              setBlob(null);
              setPhase("idle");
            }}
          >
            Discard
          </button>
        </div>
      )}
      {phase === "uploading" && <p>Uploading your take…</p>}
      {message && <p aria-live="polite">{message}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Mixer: decode submitted takes, one gain+panner per part, transport
// planned by lib/virtualEnsemble.planTransport (trim + seek aware).
// ---------------------------------------------------------------------------

function EnsembleMixer({
  parts,
  takes,
  nameById,
}: {
  parts: PartRow[];
  takes: TakeRow[];
  nameById: Map<string, string>;
}) {
  const submitted = useMemo(
    () =>
      parts
        .map((part) => ({ part, take: takes.find((t) => t.part_id === part.id) }))
        .filter((x): x is { part: PartRow; take: TakeRow } => !!x.take),
    [parts, takes]
  );
  const [mix, setMix] = useState<Record<string, TrackMixState>>({});
  const [loaded, setLoaded] = useState<Record<string, number>>({}); // partId -> duration
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadingAudio, setLoadingAudio] = useState(false);

  const ctxRef = useRef<AudioContext | null>(null);
  const buffersRef = useRef(new Map<string, AudioBuffer>());
  const nodesRef = useRef(
    new Map<string, { gain: GainNode; panner: StereoPannerNode }>()
  );
  const sourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const startedAtRef = useRef(0);
  const startPositionRef = useRef(0);
  const rafRef = useRef(0);

  const duration = mixDurationSec(
    submitted.map(({ part, take }) => ({
      durationSec: loaded[part.id] ?? Number(take.duration_sec),
      trimMs: (mix[part.id] ?? defaultTrackMix(part.id)).trimMs,
    }))
  );

  const stopSources = useCallback(() => {
    sourcesRef.current.forEach((s) => {
      try {
        s.stop();
      } catch {
        /* already stopped */
      }
      s.disconnect();
    });
    sourcesRef.current = [];
    cancelAnimationFrame(rafRef.current);
  }, []);

  useEffect(() => stopSources, [stopSources]);

  function ensureCtx(): AudioContext {
    if (!ctxRef.current) ctxRef.current = new AudioContext();
    return ctxRef.current;
  }

  async function loadAudio() {
    const sb = getSupabase();
    if (!sb) {
      setLoadError("StudySMART isn't connected right now, so takes can't be loaded for mixing.");
      return;
    }
    setLoadingAudio(true);
    setLoadError(null);
    try {
      const ctx = ensureCtx();
      for (const { part, take } of submitted) {
        if (buffersRef.current.has(part.id)) continue;
        const { data, error: err } = await sb.storage
          .from(ENSEMBLE_BUCKET)
          .createSignedUrl(take.storage_path, 3600);
        if (err || !data?.signedUrl) {
          throw new Error(friendlyError(err?.message ?? "Could not load a take."));
        }
        const res = await fetch(data.signedUrl);
        if (!res.ok) throw new Error("Could not download a take for mixing.");
        const buffer = await ctx.decodeAudioData(await res.arrayBuffer());
        buffersRef.current.set(part.id, buffer);
        setLoaded((prev) => ({ ...prev, [part.id]: buffer.duration }));
      }
    } catch (e) {
      setLoadError(
        e instanceof Error
          ? friendlyError(e.message)
          : "Could not load the takes."
      );
    } finally {
      setLoadingAudio(false);
    }
  }

  function applyMix(next: Record<string, TrackMixState>) {
    const all = submitted.map(
      ({ part }) => next[part.id] ?? defaultTrackMix(part.id)
    );
    for (const track of all) {
      const node = nodesRef.current.get(track.partId);
      if (!node || !ctxRef.current) continue;
      node.gain.gain.setTargetAtTime(
        effectiveGain(track, all),
        ctxRef.current.currentTime,
        0.02
      );
      node.panner.pan.setTargetAtTime(
        clampPan(track.pan),
        ctxRef.current.currentTime,
        0.02
      );
    }
  }

  function updateTrack(partId: string, patch: Partial<TrackMixState>) {
    setMix((prev) => {
      const current = prev[partId] ?? defaultTrackMix(partId);
      const next = {
        ...prev,
        [partId]: {
          ...current,
          ...patch,
          volume: clampVolume(patch.volume ?? current.volume),
          pan: clampPan(patch.pan ?? current.pan),
          trimMs: clampTrimMs(patch.trimMs ?? current.trimMs),
        },
      };
      applyMix(next);
      return next;
    });
  }

  function startTransport(fromSec: number) {
    const ctx = ensureCtx();
    void ctx.resume();
    stopSources();
    const plan = planTransport({
      tracks: submitted.map(({ part, take }) => ({
        partId: part.id,
        durationSec: buffersRef.current.get(part.id)?.duration ?? Number(take.duration_sec),
        trimMs: (mix[part.id] ?? defaultTrackMix(part.id)).trimMs,
      })),
      positionSec: fromSec,
    });
    const when = ctx.currentTime + 0.06;
    for (const item of plan) {
      if (!item.plays) continue;
      const buffer = buffersRef.current.get(item.partId);
      if (!buffer) continue;
      let node = nodesRef.current.get(item.partId);
      if (!node) {
        const gain = ctx.createGain();
        const panner = ctx.createStereoPanner();
        gain.connect(panner).connect(ctx.destination);
        node = { gain, panner };
        nodesRef.current.set(item.partId, node);
      }
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(node.gain);
      source.start(when + item.delaySec, item.offsetSec);
      sourcesRef.current.push(source);
    }
    applyMix(mix);
    startedAtRef.current = when;
    startPositionRef.current = fromSec;
    setPlaying(true);
    const tick = () => {
      const pos =
        startPositionRef.current + (ctx.currentTime - startedAtRef.current);
      if (pos >= duration) {
        stopSources();
        setPlaying(false);
        setPosition(0);
        return;
      }
      setPosition(Math.max(0, pos));
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  }

  function pause() {
    if (!ctxRef.current) return;
    const pos =
      startPositionRef.current +
      (ctxRef.current.currentTime - startedAtRef.current);
    stopSources();
    setPlaying(false);
    setPosition(Math.min(Math.max(0, pos), duration));
  }

  function seek(toSec: number) {
    setPosition(toSec);
    if (playing) startTransport(toSec);
  }

  if (submitted.length === 0) {
    return (
      <div className="rounded-xl border p-3 text-sm">
        <strong>Ensemble mix</strong>
        <p className="mt-1">
          No takes submitted yet — the mix appears here once students submit.
          Nothing is synthesised in place of a missing take.
        </p>
      </div>
    );
  }

  const allLoaded = submitted.every(({ part }) => buffersRef.current.has(part.id));

  return (
    <div className="rounded-xl border p-3">
      <strong className="text-sm">Ensemble mix</strong>
      <p className="mt-1 text-xs">
        {submitted.length} of {parts.length} parts have a take. Missing parts
        are silent — no stand-in audio.
      </p>
      {loadError && (
        <p role="alert" className="mt-1 text-sm text-red-800">
          {loadError}
        </p>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {!allLoaded ? (
          <button
            type="button"
            disabled={loadingAudio}
            className="rounded-full border px-3 py-1 text-sm font-semibold disabled:opacity-50"
            onClick={() => void loadAudio()}
          >
            {loadingAudio ? "Loading takes…" : "Load takes for mixing"}
          </button>
        ) : playing ? (
          <button
            type="button"
            className="rounded-full bg-black px-4 py-1 text-sm font-bold text-white"
            onClick={pause}
          >
            Pause
          </button>
        ) : (
          <button
            type="button"
            className="rounded-full bg-black px-4 py-1 text-sm font-bold text-white"
            onClick={() => startTransport(position)}
          >
            Play mix
          </button>
        )}
        <span className="text-sm">
          {formatClock(position)} / {formatClock(duration)}
        </span>
        <input
          aria-label="Seek"
          type="range"
          min={0}
          max={Math.max(duration, 0.1)}
          step={0.1}
          value={Math.min(position, duration)}
          disabled={!allLoaded}
          className="min-w-40 flex-1"
          onChange={(e) => seek(Number(e.target.value))}
        />
      </div>
      <ul className="mt-3 space-y-3">
        {submitted.map(({ part, take }) => {
          const track = mix[part.id] ?? defaultTrackMix(part.id);
          return (
            <li key={part.id} className="rounded-lg border p-2 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <strong>{part.name}</strong>
                <span>
                  {take.student_id
                    ? (nameById.get(take.student_id) ?? "Student take")
                    : "Student take"}
                  {" · "}
                  {take.score_overall !== null
                    ? `${Math.round(Number(take.score_overall))} / 100`
                    : "not measured"}
                </span>
                <button
                  type="button"
                  aria-pressed={track.muted}
                  className={`rounded-full border px-2 py-0.5 font-semibold ${track.muted ? "bg-red-600 text-white" : ""}`}
                  onClick={() => updateTrack(part.id, { muted: !track.muted })}
                >
                  Mute
                </button>
                <button
                  type="button"
                  aria-pressed={track.solo}
                  className={`rounded-full border px-2 py-0.5 font-semibold ${track.solo ? "bg-amber-400" : ""}`}
                  onClick={() => updateTrack(part.id, { solo: !track.solo })}
                >
                  Solo
                </button>
              </div>
              <div className="mt-1 flex flex-wrap gap-4">
                <label>
                  Volume {track.volume}
                  <input
                    aria-label={`${part.name} volume`}
                    type="range"
                    min={0}
                    max={100}
                    value={track.volume}
                    onChange={(e) =>
                      updateTrack(part.id, { volume: Number(e.target.value) })
                    }
                  />
                </label>
                <label>
                  Pan {track.pan === 0 ? "centre" : track.pan < 0 ? `L${Math.round(-track.pan * 100)}` : `R${Math.round(track.pan * 100)}`}
                  <input
                    aria-label={`${part.name} pan`}
                    type="range"
                    min={-100}
                    max={100}
                    value={Math.round(track.pan * 100)}
                    onChange={(e) =>
                      updateTrack(part.id, { pan: Number(e.target.value) / 100 })
                    }
                  />
                </label>
                <label>
                  Trim {track.trimMs} ms
                  <input
                    aria-label={`${part.name} trim milliseconds`}
                    type="range"
                    min={-2000}
                    max={2000}
                    step={10}
                    value={track.trimMs}
                    onChange={(e) =>
                      updateTrack(part.id, { trimMs: Number(e.target.value) })
                    }
                    onMouseUp={() => playing && startTransport(position)}
                    onTouchEnd={() => playing && startTransport(position)}
                  />
                </label>
              </div>
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-xs">
        Trim shifts one take earlier/later by hand — that is the only
        alignment adjustment; there is no automatic beat-tracking.
      </p>
    </div>
  );
}
