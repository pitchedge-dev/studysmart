"use client";

import { useEffect, useState } from "react";
import { Accessibility, Check } from "lucide-react";

/**
 * 504/IEP & learning-accommodation presets (Batch 3, item 23).
 *
 * One-click presets per student: extended time (1.5×), chunked
 * assignments, audio read-aloud, simplified instructions. The
 * teacher picks a student and a preset; the preset is stored in
 * localStorage per student (the teacher's device) and the student
 * view reads the same key to show what is active for them. The
 * component never claims a school system applied the accommodation
 * — it is a StudySMART-side preset the teacher and student can see.
 */
export type AccommodationId = "extended-time" | "chunked" | "read-aloud" | "simplified";

export const ACCOMMODATIONS: Array<{ id: AccommodationId; label: string; detail: string }> = [
  { id: "extended-time", label: "Extended time (1.5×)", detail: "Timers, Blitz and tests run at 1.5× the usual time." },
  { id: "chunked", label: "Chunked assignments", detail: "Guides split into smaller modules with a break after each one." },
  { id: "read-aloud", label: "Audio read-aloud", detail: "Guide text and questions are read aloud on tap." },
  { id: "simplified", label: "Simplified instructions", detail: "Shorter sentences, one step at a time, no jargon." },
];

export function accommodationKey(studentName: string): string {
  return `studysmart-accommodations:${studentName.trim().toLowerCase().replace(/\s+/g, "-")}`;
}

export function loadAccommodations(studentName: string): AccommodationId[] {
  try {
    const raw = window.localStorage.getItem(accommodationKey(studentName));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as AccommodationId[];
    return Array.isArray(parsed) ? parsed.filter((id) => ACCOMMODATIONS.some((a) => a.id === id)) : [];
  } catch {
    return [];
  }
}

export default function AccommodationsPanel({
  studentName,
  onStudentChange,
}: {
  studentName: string;
  onStudentChange?: (name: string) => void;
}) {
  const [name, setName] = useState(studentName);
  const [active, setActive] = useState<AccommodationId[]>(() => loadAccommodations(studentName));

  useEffect(() => {
    setName(studentName);
    setActive(loadAccommodations(studentName));
  }, [studentName]);

  function toggle(id: AccommodationId) {
    const next = active.includes(id) ? active.filter((a) => a !== id) : [...active, id];
    setActive(next);
    try {
      window.localStorage.setItem(accommodationKey(name), JSON.stringify(next));
    } catch {
      // Still shows for this session.
    }
  }

  return (
    <div className="card p-4 sm:p-5">
      <p className="flex items-center gap-2 text-base font-extrabold tracking-tight text-ink-900">
        <Accessibility className="h-5 w-5 text-brand-600" /> 504 / IEP Accommodations
      </p>
      <p className="mt-1 text-sm font-medium text-ink-500">
        One-click presets per student. These change how StudySMART presents work for that student — they do not change
        the school's official plan.
      </p>
      <label className="mt-3 block">
        <span className="text-sm font-bold text-ink-900">Student</span>
        <input
          type="text"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            onStudentChange?.(e.target.value);
          }}
          placeholder="Student name"
          className="mt-1 w-full rounded-xl border border-ink-200 px-3 py-2 text-sm font-medium"
        />
      </label>
      <div className="mt-3 space-y-2">
        {ACCOMMODATIONS.map((a) => {
          const on = active.includes(a.id);
          return (
            <button
              key={a.id}
              type="button"
              onClick={() => toggle(a.id)}
              aria-pressed={on}
              className={`flex w-full items-start gap-3 rounded-xl border px-3 py-2.5 text-left transition ${
                on ? "border-brand-500 bg-brand-50" : "border-ink-200 bg-white hover:border-brand-300"
              }`}
            >
              <span
                className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${
                  on ? "bg-brand-600 text-white" : "bg-ink-100 text-ink-400"
                }`}
              >
                {on && <Check className="h-3.5 w-3.5" />}
              </span>
              <span>
                <span className="block text-sm font-bold text-ink-900">{a.label}</span>
                <span className="block text-xs font-medium text-ink-500">{a.detail}</span>
              </span>
            </button>
          );
        })}
      </div>
      <p className="mt-2 text-xs font-medium text-ink-400">
        Active for {name || "—"}: {active.length === 0 ? "none" : active.map((id) => ACCOMMODATIONS.find((a) => a.id === id)?.label).join(", ")}
      </p>
    </div>
  );
}
