"use client";

/**
 * Section error boundary (Wave 43 Job T — stability hardening).
 *
 * Crash isolation: if one heavy section (Battle Arena 3D, Browse, Music
 * Studio) throws while rendering, only that section is replaced with a
 * plain retry card — the rest of StudySMART (nav, guide, answers already
 * typed elsewhere) keeps working instead of white-screening the whole app.
 *
 * Wiring contract (app/page.tsx is shared by parallel Wave 43 jobs, so the
 * wrap itself is a one-line integration at merge time):
 *   <SectionErrorBoundary section="Battle Arena"><BattleArena ... /></SectionErrorBoundary>
 *   <SectionErrorBoundary section="Browse"><Browse ... /></SectionErrorBoundary>
 *   <SectionErrorBoundary section="Music Studio"><MusicStudio ... /></SectionErrorBoundary>
 * Give each wrap a `key` that changes per game/guide/session when a retry
 * should rebuild from scratch rather than re-render the same props.
 *
 * Honest behaviour: the error is logged to the console (and to `onError`
 * when the caller supplies one) — no silent swallow, no fake "we've been
 * notified" claim, and Retry really re-mounts the children.
 */

import { Component, Fragment, type ReactNode } from "react";

type Props = {
  /** Student-facing section name, e.g. "Battle Arena". */
  section: string;
  children: ReactNode;
  /** Optional caller hook (analytics/logging). Must not throw. */
  onError?: (error: Error, section: string) => void;
  /** Custom fallback; receives a retry callback that re-mounts children. */
  fallback?: (retry: () => void) => ReactNode;
};

type State = { error: Error | null; retryCount: number };

export default class SectionErrorBoundary extends Component<Props, State> {
  state: State = { error: null, retryCount: 0 };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error(`[SectionErrorBoundary] ${this.props.section} crashed:`, error);
    try {
      this.props.onError?.(error, this.props.section);
    } catch {
      // A logging hook must never take the fallback down with it.
    }
  }

  retry = () => {
    this.setState((s) => ({ error: null, retryCount: s.retryCount + 1 }));
  };

  render() {
    const { error, retryCount } = this.state;
    if (!error) {
      // Keying by retryCount forces a clean re-mount after a crash+retry
      // instead of resurrecting the half-broken subtree.
      return <Fragment key={retryCount}>{this.props.children}</Fragment>;
    }
    if (this.props.fallback) return this.props.fallback(this.retry);
    return (
      <div
        role="alert"
        className="rounded-2xl border border-amber-300 bg-amber-50 p-5 text-center dark:border-amber-700 dark:bg-amber-950/40"
      >
        <p className="text-base font-bold text-amber-900 dark:text-amber-100">
          The {this.props.section} section hit a problem.
        </p>
        <p className="mt-1 text-sm text-amber-800 dark:text-amber-200">
          The rest of StudySMART still works — your other work is untouched.
          Try this section again, or come back to it in a moment.
        </p>
        <button
          type="button"
          onClick={this.retry}
          className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-4 py-2 text-sm font-bold text-white transition hover:bg-amber-700 active:scale-95"
        >
          Try {this.props.section} again
        </button>
      </div>
    );
  }
}
