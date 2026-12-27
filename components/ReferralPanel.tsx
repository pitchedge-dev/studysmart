"use client";
/**
 * Wave 62 — invite-a-friend panel (account area + after wins).
 * Both sides get 1 week of Scholar free once the friend does
 * their first real study action. Hides itself entirely when the
 * referrals backend is not live yet (pre-migration 0089) or the
 * viewer is signed out — never a dead button.
 */
import { useCallback, useEffect, useState } from "react";
import { Check, Copy, Gift, Loader2, Share2 } from "lucide-react";
import { getSupabase } from "@/lib/supabase";
import { referralStatusLabel } from "@/lib/referrals";
import { toast } from "@/lib/toast";

type Invite = {
  status: string;
  name: string;
  joinedAt: string;
  rewardedAt: string | null;
  inviterRewarded: boolean;
};

type ReferralData = {
  code: string;
  link: string;
  invites: Invite[];
  rewardedLast30Days: number;
  monthlyCap: number;
};

async function authHeader(): Promise<Record<string, string>> {
  const sb = getSupabase();
  const { data } = sb ? await sb.auth.getSession() : { data: null };
  const token = data?.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export function ReferralPanelView({
  data, compact = false, copied = false, onShare, onCopy,
}: {
  data: ReferralData;
  compact?: boolean;
  copied?: boolean;
  onShare: () => void;
  onCopy: () => void;
}) {
  return (
    <section
      id="account-invite"
      aria-label="Invite a friend"
      className="overflow-hidden rounded-2xl border border-violet-200 bg-gradient-to-br from-violet-50 via-white to-amber-50 shadow-sm"
    >
      <div className="p-4 sm:p-5">
        <h3 className="flex items-center gap-2 text-base font-extrabold tracking-tight text-ink-900">
          <span className="rounded-xl bg-gradient-to-br from-violet-600 to-fuchsia-500 p-2 text-white">
            <Gift className="h-4 w-4" aria-hidden />
          </span>
          Invite a friend — you both get a week of Scholar free
        </h3>
        <p className="mt-1.5 text-sm leading-relaxed text-ink-600">
          Send your link. When your friend joins and finishes their first
          study guide or test, you <strong>both</strong> get 7 days of
          Scholar — no card, ever. Up to {data.monthlyCap} rewarded
          invites a month ({data.rewardedLast30Days} used).
        </p>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <code className="min-w-0 flex-1 truncate rounded-xl border border-ink-100 bg-white px-3 py-2.5 text-sm font-semibold text-ink-800">
            {data.link}
          </code>
          <button
            type="button"
            onClick={onShare}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 to-fuchsia-500 px-4 py-2.5 text-sm font-extrabold text-white shadow transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
          >
            {copied ? <Check className="h-4 w-4" aria-hidden /> : <Share2 className="h-4 w-4" aria-hidden />}
            {copied ? "Link copied" : "Share invite"}
          </button>
          <button
            type="button"
            aria-label="Copy invite link"
            onClick={onCopy}
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-ink-200 bg-white px-3 py-2.5 text-sm font-bold text-ink-700 transition hover:border-violet-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
          >
            <Copy className="h-4 w-4" aria-hidden /> Copy
          </button>
        </div>
        <p className="mt-2 text-xs text-ink-400">
          Your code: <strong className="text-ink-600">{data.code}</strong>
        </p>
        {!compact && data.invites.length > 0 && (
          <ul className="mt-3 space-y-1.5 border-t border-violet-100 pt-3">
            {data.invites.map((invite, i) => (
              <li key={`${invite.joinedAt}-${i}`} className="flex items-start gap-2 text-sm text-ink-700">
                <span aria-hidden>{invite.status === "rewarded" ? "🎉" : "👋"}</span>
                <span>
                  {referralStatusLabel({
                    status: invite.status,
                    joinedAt: invite.joinedAt,
                    rewardedAt: invite.rewardedAt,
                    inviteeFirstName: invite.name,
                  })}
                </span>
              </li>
            ))}
          </ul>
        )}
        {!compact && data.invites.length === 0 && (
          <p className="mt-3 border-t border-violet-100 pt-3 text-sm text-ink-500">
            No invites yet — your first friend is one share away.
          </p>
        )}
      </div>
    </section>
  );
}

export default function ReferralPanel({ compact = false }: { compact?: boolean }) {
  const [data, setData] = useState<ReferralData | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "hidden">("loading");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const headers = await authHeader();
        if (!headers.Authorization) {
          if (!cancelled) setState("hidden");
          return;
        }
        const res = await fetch("/api/referrals", { headers });
        const json = (await res.json()) as Partial<ReferralData> & {
          ok?: boolean;
          available?: boolean;
        };
        if (cancelled) return;
        if (!json.ok || json.available === false || !json.code || !json.link) {
          setState("hidden");
          return;
        }
        setData({
          code: json.code,
          link: json.link,
          invites: json.invites ?? [],
          rewardedLast30Days: json.rewardedLast30Days ?? 0,
          monthlyCap: json.monthlyCap ?? 4,
        });
        setState("ready");
      } catch {
        if (!cancelled) setState("hidden");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const share = useCallback(async () => {
    if (!data) return;
    const text =
      "Study with me on StudySMART — join with my link and we both get a week of Scholar free after your first study guide or test.";
    try {
      if (navigator.share) {
        await navigator.share({ title: "StudySMART", text, url: data.link });
        return;
      }
      throw new Error("no share sheet");
    } catch {
      try {
        await navigator.clipboard.writeText(data.link);
        toast("Invite link copied");
        setCopied(true);
        window.setTimeout(() => setCopied(false), 2000);
      } catch {
        /* clipboard unavailable — the link is visible to copy by hand */
      }
    }
  }, [data]);

  if (state === "hidden") return null;
  if (state === "loading") {
    return compact ? null : (
      <div className="flex items-center gap-2 rounded-2xl border border-ink-100 bg-white p-4 text-sm text-ink-500">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading your invite link…
      </div>
    );
  }
  if (!data) return null;
  return (
    <ReferralPanelView
      data={data}
      compact={compact}
      copied={copied}
      onShare={() => void share()}
      onCopy={() => {
        void navigator.clipboard?.writeText(data.link).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 2000);
        }).catch(() => undefined);
      }}
    />
  );
}
