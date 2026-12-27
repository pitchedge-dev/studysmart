"use client";
import { useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";

/**
 * Wave 92 — phone/computer organization primitives.
 * Same features both form factors, organized differently:
 * phone collapses secondary blocks behind a tap header so the
 * primary action stays near the top; desktop shows everything.
 */
export function CollapsibleBlock({
  title,
  hint,
  defaultOpen = false,
  children,
}: {
  title: string;
  hint?: string;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section aria-label={title}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex min-h-12 w-full items-center justify-between gap-3 rounded-2xl border border-ink-100 bg-white px-4 py-3 text-left shadow-sm md:hidden"
      >
        <span className="min-w-0">
          <span className="block truncate text-sm font-extrabold tracking-tight text-ink-900">
            {title}
          </span>
          {hint && (
            <span className="block truncate text-xs text-ink-500">{hint}</span>
          )}
        </span>
        <ChevronDown
          className={`h-5 w-5 shrink-0 text-ink-400 transition-transform ${open ? "rotate-180" : ""}`}
          aria-hidden
        />
      </button>
      <div className={`collapsible-body ${open ? "mt-3 md:mt-0" : "hidden md:block"}`}>{children}</div>
    </section>
  );
}

/** Tab strip: scrollable chips on phone, wrapped row on desktop. */
export function SectionTabs<T extends string>({
  tabs,
  value,
  onChange,
  label,
}: {
  tabs: readonly { id: T; label: string }[];
  value: T;
  onChange: (id: T) => void;
  label: string;
}) {
  return (
    <div role="tablist" aria-label={label} className="chip-rail">
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={value === t.id}
          onClick={() => onChange(t.id)}
          className={`min-h-11 rounded-full px-4 py-2 text-sm font-bold transition ${
            value === t.id
              ? "bg-brand-600 text-white shadow-glow"
              : "border border-ink-200 bg-white text-ink-600 hover:border-brand-300 hover:text-brand-700"
          }`}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}
