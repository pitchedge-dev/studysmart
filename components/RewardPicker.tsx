"use client";

import { useMemo, useState } from "react";
import {
  Check,
  Copy,
  Gamepad2,
  Gift,
  Package,
  Sparkles,
  UtensilsCrossed,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import {
  REWARD_CATEGORY_META,
  availableCategories,
  rewardsInCategory,
  type ClaimResult,
  type RewardCategory,
  type RewardClaimRow,
  type RewardRow,
} from "@/lib/rewards";
import { Portal } from "@/lib/portal";

/**
 * Achievement rewards picker — "Choose your reward".
 *
 * One reward per earned achievement, chosen by the student: food,
 * experience, video games, or whatever else a business donated.
 * Categories shown are exactly the ones with a real reward available
 * (see availableCategories); nothing is faked. The code is revealed
 * only after a successful claim, and the claim is one-shot and final
 * — the picker asks for confirmation first, because the student
 * cannot change it later.
 *
 * No codes live in this component (or anywhere in the client): the
 * claim goes through claim_reward() on the server, and the revealed
 * code comes back in that one response.
 */

const CATEGORY_ICON: Record<RewardCategory, LucideIcon> = {
  food: UtensilsCrossed,
  experience: Sparkles,
  games: Gamepad2,
  other: Package,
};

function formatClaimedAt(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  } catch {
    return iso;
  }
}

function CopyCodeButton({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(code);
        } catch {
          // Clipboard unavailable — the code is still visible to copy by hand.
        }
        setCopied(true);
        window.setTimeout(() => setCopied(false), 2000);
      }}
      className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-ink-900 px-3 py-1.5 text-xs font-extrabold text-white transition hover:bg-ink-700"
    >
      {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
      {copied ? "Copied!" : "Copy code"}
    </button>
  );
}

/** A reward the student already claimed — shown again so they can
 *  find the code later. Only ever rendered for the claimer's own rows. */
export function ClaimedRewardBox({ claim }: { claim: RewardClaimRow }) {
  const Icon = CATEGORY_ICON[claim.category];
  return (
    <div className="mt-3 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4">
      <p className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-emerald-700">
        <Gift className="h-3.5 w-3.5" /> Your reward · {claim.brand}
      </p>
      <p className="mt-1 text-sm font-extrabold text-ink-900">{claim.title}</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <code className="rounded-lg bg-white px-3 py-1.5 font-mono text-sm font-bold tracking-wide text-ink-900 ring-1 ring-emerald-200">
          {claim.code}
        </code>
        <CopyCodeButton code={claim.code} />
      </div>
      {claim.terms ? (
        <p className="mt-2 text-xs leading-relaxed text-ink-500">
          How to use it: {claim.terms}
        </p>
      ) : null}
      <p className="mt-1 flex items-center gap-1 text-xs font-medium text-ink-400">
        <Icon className="h-3.5 w-3.5" /> Claimed{" "}
        {claim.claimedAt ? formatClaimedAt(claim.claimedAt) : ""}
      </p>
    </div>
  );
}

export function RewardPickerModal({
  achievementTitle,
  achievementId,
  earnedAt,
  rewards,
  onClaim,
  onClose,
}: {
  achievementTitle: string;
  achievementId: string;
  earnedAt: string;
  rewards: RewardRow[];
  onClaim: (args: {
    rewardId: string;
    achievementId: string;
    earnedAt: string;
  }) => Promise<ClaimResult>;
  onClose: () => void;
}) {
  const categories = useMemo(() => availableCategories(rewards), [rewards]);
  const [category, setCategory] = useState<RewardCategory | null>(
    categories[0] ?? null
  );
  const [pending, setPending] = useState<RewardRow | null>(null);
  const [claiming, setClaiming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<Extract<
    ClaimResult,
    { ok: true }
  > | null>(null);

  const shown =
    category === null ? [] : rewardsInCategory(rewards, category);

  async function confirmClaim() {
    if (!pending || claiming) return;
    setClaiming(true);
    setError(null);
    const result = await onClaim({
      rewardId: pending.id,
      achievementId,
      earnedAt,
    });
    setClaiming(false);
    if (result.ok) {
      setRevealed(result);
      setPending(null);
    } else {
      setError(result.message);
    }
  }

  // Portaled to document.body — same reason as Certificate: the
  // Achievements section's `animate-fade-up` (fill `both`) keeps a
  // transform on the section, which would make this `fixed` dialog
  // position relative to the section instead of the viewport.
  // Centering uses `m-auto` inside a `min-h-full` flex wrapper so
  // a tall picker can never clip its top (`items-center` on a
  // scrolling container clips the top when content overflows).
  // Mobile stays a bottom sheet (`mt-auto`), desktop centers
  // (`sm:m-auto`) — the previous `items-end sm:items-center`.
  return (
    <Portal>
    <div
      className="fixed inset-0 z-[60] overflow-y-auto bg-ink-900/60 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={`Choose your reward for ${achievementTitle}`}
    >
      <div className="flex min-h-full">
      <div className="mt-auto w-full max-w-lg rounded-3xl bg-white p-5 shadow-lift sm:m-auto sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-lg font-extrabold tracking-tight text-ink-900">
              <Gift className="h-5 w-5 text-amber-500" /> Choose your reward
            </h3>
            <p className="mt-1 text-sm leading-relaxed text-ink-500">
              For earning <span className="font-bold text-ink-900">{achievementTitle}</span> —
              pick one. This is final: one reward per achievement, and you
              can&apos;t change it later.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close reward picker"
            className="shrink-0 rounded-full p-2 text-ink-400 transition hover:bg-ink-100 hover:text-ink-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {revealed ? (
          <div className="mt-5">
            <p className="text-sm font-extrabold text-emerald-700">
              It&apos;s yours — enjoy it!
            </p>
            <ClaimedRewardBox
              claim={{
                id: "",
                achievementId,
                rewardId: "",
                brand: revealed.brand,
                category: revealed.category,
                title: revealed.title,
                terms: revealed.terms,
                code: revealed.code,
                claimedAt: new Date().toISOString(),
              }}
            />
            <button
              type="button"
              onClick={onClose}
              className="mt-4 w-full rounded-full bg-gradient-to-b from-brand-500 to-brand-600 px-4 py-2.5 text-sm font-extrabold text-white shadow-glow transition hover:from-brand-600 hover:to-brand-700"
            >
              Done
            </button>
          </div>
        ) : categories.length === 0 ? (
          <div className="mt-5 rounded-2xl border border-dashed border-brand-300 bg-white/70 p-5 text-sm leading-relaxed text-ink-500">
            <p className="font-bold text-ink-900">No rewards yet — check back soon.</p>
            <p className="mt-1">
              No business has donated a reward yet. As soon as one does,
              it will show up here for your earned achievements.
            </p>
          </div>
        ) : (
          <div className="mt-5">
            <div
              className="flex flex-wrap gap-2"
              role="group"
              aria-label="Reward categories"
            >
              {categories.map((c) => {
                const Icon = CATEGORY_ICON[c];
                const active = category === c;
                return (
                  <button
                    key={c}
                    type="button"
                    onClick={() => {
                      setCategory(c);
                      setPending(null);
                      setError(null);
                    }}
                    aria-pressed={active}
                    className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold transition ${
                      active
                        ? "bg-gradient-to-b from-brand-500 to-brand-600 text-white shadow-glow"
                        : "bg-ink-100 text-ink-700 hover:bg-ink-200"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {REWARD_CATEGORY_META[c].label} ·{" "}
                    {REWARD_CATEGORY_META[c].hint}
                  </button>
                );
              })}
            </div>

            <ul className="mt-4 space-y-3">
              {shown.map((reward) => {
                const isPending = pending?.id === reward.id;
                return (
                  <li
                    key={reward.id}
                    className="rounded-2xl border border-ink-100 bg-ink-50/50 p-4"
                  >
                    <p className="text-xs font-extrabold uppercase tracking-wide text-ink-400">
                      {reward.brand}
                    </p>
                    <p className="mt-0.5 text-base font-extrabold tracking-tight text-ink-900">
                      {reward.title}
                    </p>
                    {reward.terms ? (
                      <p className="mt-1 text-xs leading-relaxed text-ink-500">
                        How to use it: {reward.terms}
                      </p>
                    ) : null}
                    <p className="mt-1 text-xs font-medium text-ink-400">
                      {reward.quantityTotal - reward.quantityClaimed} left
                    </p>
                    {isPending ? (
                      <div className="mt-3 rounded-xl bg-amber-50 p-3 ring-1 ring-amber-200">
                        <p className="text-sm font-bold text-ink-900">
                          Claim this reward?
                        </p>
                        <p className="mt-0.5 text-xs leading-relaxed text-ink-500">
                          This uses your one reward for{" "}
                          {achievementTitle} — you can&apos;t pick a
                          different one afterwards.
                        </p>
                        <div className="mt-3 flex gap-2">
                          <button
                            type="button"
                            disabled={claiming}
                            onClick={confirmClaim}
                            className="rounded-full bg-gradient-to-b from-emerald-500 to-emerald-600 px-4 py-2 text-sm font-extrabold text-white shadow-sm transition hover:from-emerald-600 hover:to-emerald-700 disabled:opacity-60"
                          >
                            {claiming ? "Claiming…" : "Yes, claim it"}
                          </button>
                          <button
                            type="button"
                            disabled={claiming}
                            onClick={() => setPending(null)}
                            className="rounded-full bg-ink-100 px-4 py-2 text-sm font-extrabold text-ink-700 transition hover:bg-ink-200 disabled:opacity-60"
                          >
                            Keep looking
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setPending(reward);
                          setError(null);
                        }}
                        className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-gradient-to-b from-amber-400 to-amber-500 px-4 py-2 text-sm font-extrabold text-white shadow-sm transition hover:from-amber-500 hover:to-amber-600"
                      >
                        <Gift className="h-4 w-4" /> Claim this reward
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>

            {error ? (
              <p className="mt-3 rounded-xl bg-red-50 p-3 text-sm font-medium text-red-700 ring-1 ring-red-200">
                {error}
              </p>
            ) : null}
          </div>
        )}
      </div>
      </div>
    </div>
    </Portal>
  );
}
