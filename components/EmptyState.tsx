"use client";

import type { ReactNode } from "react";
import SpotlightCard from "./SpotlightCard";

/**
 * Onboarding empty state (Notion pattern, without premade content):
 * headline saying what will live here + one line about the outcome +
 * one big primary button. Never ships sample content.
 */
export default function EmptyState({
  icon,
  headline,
  outcome,
  buttonLabel,
  onAction,
}: {
  icon: ReactNode;
  headline: string;
  outcome: string;
  buttonLabel: string;
  onAction: () => void;
}) {
  return (
    <div className="rounded-2xl border border-dashed border-brand-300 bg-white/70 p-6 text-center sm:p-8">
      <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-brand-500 to-brand-700 text-white shadow-glow">
        {icon}
      </span>
      <h3 className="mt-4 text-lg font-extrabold tracking-tight text-ink-900">
        {headline}
      </h3>
      <p className="mx-auto mt-1.5 max-w-sm text-sm leading-relaxed text-ink-500">
        {outcome}
      </p>
      <button
        type="button"
        onClick={onAction}
        className="btn-primary mx-auto mt-4 px-5 py-2.5"
      >
        {buttonLabel}
      </button>
    </div>
  );
}

/** 3-card Quick Start dock for brand-new dashboards (student/teacher/parent). */
export function QuickStart({ title, cards }: { title: string; cards: { icon: ReactNode; label: string; hint: string; onAction: () => void }[] }) {
  return (
    <div className="rounded-2xl border border-dashed border-brand-300 bg-white/70 p-5 sm:p-6">
      <h3 className="text-base font-extrabold tracking-tight text-ink-900">{title}</h3>
      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        {cards.slice(0, 3).map((c) => (
          <SpotlightCard key={c.label} className="rounded-2xl"><button type="button" onClick={c.onAction} className="h-full w-full rounded-2xl border border-ink-100 bg-white p-4 text-left shadow-sm transition hover:border-brand-300 hover:shadow">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-brand-500 to-brand-700 text-white">{c.icon}</span>
            <span className="mt-3 block font-extrabold text-ink-900">{c.label}</span>
            <span className="mt-1 block text-sm text-ink-500">{c.hint}</span>
          </button></SpotlightCard>
        ))}
      </div>
    </div>
  );
}
