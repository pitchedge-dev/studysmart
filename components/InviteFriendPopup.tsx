"use client";
/**
 * Wave 93 — Invite a Friend popup (Aarav, Dec 27).
 * Real referrals only (/api/referrals, Wave 62): personal
 * REF link/code, copy, share sheet, QR, WhatsApp/iMessage/
 * email, real progress. Both get 7 days Scholar after the
 * friend's first real action; inviter cap 4 rewarded/30 days.
 *
 * Opens: user tap (Friends Invite button, always allowed) or
 * milestone moments (guide finished / streak / arena win)
 * through popupCoordinator (5-min spacing, signup grace,
 * never suppressed surfaces) + lib/invitePopup pacing
 * (7-day snooze on dismiss, max 2 auto/30 days).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Check, Copy, Gift, Loader2, Mail, MessageCircle, Share2, X,
} from "lucide-react";
import { getSupabase } from "@/lib/supabase";
import {
  claimAutoPopup, notePopupClosed, registerPopupIntent,
} from "@/lib/popupCoordinator";
import {
  decideInviteAuto, inviteProgress, inviteShareLinks, milestoneHeadline,
  parseInviteState, recordInviteAutoShown, snoozeInvite,
  INVITE_MESSAGE, INVITE_MILESTONE_EVENT, INVITE_OPEN_EVENT, INVITE_STATE_KEY,
  type InviteMilestone, type InvitePopupState,
} from "@/lib/invitePopup";

type ReferralData = {
  code: string;
  link: string;
  invites: Array<{ status: string }>;
  rewardedLast30Days: number;
  monthlyCap: number;
};

function loadState(): InvitePopupState {
  try {
    return parseInviteState(window.localStorage.getItem(INVITE_STATE_KEY));
  } catch {
    return parseInviteState(null);
  }
}
function saveState(s: InvitePopupState) {
  try {
    window.localStorage.setItem(INVITE_STATE_KEY, JSON.stringify(s));
  } catch { /* best effort */ }
}

export function InviteFriendPopupView({
  data, headline, copied, qrUrl, onCopy, onShare, onClose,
}: {
  data: ReferralData;
  headline: string;
  copied: boolean;
  qrUrl: string | null;
  onCopy: () => void;
  onShare: () => void;
  onClose: () => void;
}) {
  const progress = inviteProgress(data);
  const links = inviteShareLinks(data.link);
  return (
    <div
      className="fixed inset-0 z-[95] flex items-end justify-center bg-ink-950/50 p-3 backdrop-blur-sm sm:items-center"
      role="dialog" aria-modal="true" aria-label="Invite a friend"
      onClick={onClose}
    >
      <div
        className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-3xl bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="relative overflow-hidden bg-gradient-to-br from-violet-600 via-fuchsia-500 to-amber-400 px-5 pb-5 pt-6 text-white">
          <div aria-hidden className="pointer-events-none absolute -right-10 -top-10 h-36 w-36 rounded-full bg-white/20 blur-2xl" />
          <button
            type="button" onClick={onClose} aria-label="Close invite"
            className="absolute right-3 top-3 rounded-full bg-white/20 p-2 transition hover:bg-white/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
          <span className="inline-flex rounded-2xl bg-white/20 p-2.5">
            <Gift className="h-6 w-6" aria-hidden />
          </span>
          <h2 className="mt-3 text-2xl font-extrabold tracking-tight">{headline}</h2>
          <p className="mt-1 text-sm leading-relaxed text-white/90">
            Invite a friend — when they join and finish their first study
            guide or test, you <strong>both</strong> get{" "}
            <strong>7 days of Scholar free</strong>. No card, ever.
          </p>
        </div>

        <div className="px-5 py-4">
          <div className="flex items-center gap-4">
            {qrUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={qrUrl} alt="QR code for your invite link" className="h-24 w-24 shrink-0 rounded-2xl border border-ink-100" />
            ) : (
              <div className="flex h-24 w-24 shrink-0 items-center justify-center rounded-2xl border border-ink-100 text-ink-300">
                <Loader2 className="h-5 w-5 animate-spin" aria-hidden />
              </div>
            )}
            <div className="min-w-0 text-sm text-ink-600">
              <p className="font-extrabold text-ink-900">Scan or share your link</p>
              <p className="mt-1 leading-relaxed">
                Your code:{" "}
                <strong className="rounded-md bg-violet-50 px-1.5 py-0.5 font-mono text-violet-700">{data.code}</strong>
              </p>
              <p className="mt-1 text-xs leading-relaxed text-ink-400">
                Reward lands after their first real guide or test — not
                just for signing up.
              </p>
            </div>
          </div>

          <div className="mt-4 flex gap-2">
            <code className="min-w-0 flex-1 truncate rounded-xl border border-ink-100 bg-ink-50 px-3 py-2.5 text-sm font-semibold text-ink-800">
              {data.link}
            </code>
            <button
              type="button" onClick={onCopy}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-ink-200 bg-white px-3 py-2.5 text-sm font-bold text-ink-700 transition hover:border-violet-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
            >
              {copied ? <Check className="h-4 w-4 text-emerald-600" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}
              {copied ? "Copied" : "Copy"}
            </button>
          </div>

          <button
            type="button" onClick={onShare}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-violet-600 to-fuchsia-500 px-4 py-3 text-base font-extrabold text-white shadow transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
          >
            <Share2 className="h-5 w-5" aria-hidden /> Share invite
          </button>

          <div className="mt-3 grid grid-cols-3 gap-2">
            <a href={links.whatsapp} target="_blank" rel="noreferrer"
              className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-ink-100 bg-white px-2 py-2 text-sm font-bold text-ink-700 transition hover:border-emerald-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400">
              <MessageCircle className="h-4 w-4 text-emerald-600" aria-hidden /> WhatsApp
            </a>
            <a href={links.imessage}
              className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-ink-100 bg-white px-2 py-2 text-sm font-bold text-ink-700 transition hover:border-sky-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400">
              <MessageCircle className="h-4 w-4 text-sky-600" aria-hidden /> iMessage
            </a>
            <a href={links.email}
              className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-ink-100 bg-white px-2 py-2 text-sm font-bold text-ink-700 transition hover:border-violet-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400">
              <Mail className="h-4 w-4 text-violet-600" aria-hidden /> Email
            </a>
          </div>

          <div className="mt-4 rounded-2xl bg-violet-50 px-4 py-3 text-sm text-ink-700">
            <div className="flex items-center justify-between gap-2">
              <span className="font-extrabold text-ink-900">Your invites</span>
              <span className="text-xs font-bold text-violet-700">
                {progress.remainingThisMonth} of {progress.cap} rewards left this month
              </span>
            </div>
            <div className="mt-2 flex gap-1.5" aria-hidden>
              {Array.from({ length: progress.cap }).map((_, i) => (
                <span key={i} className={`h-2 flex-1 rounded-full ${i < data.rewardedLast30Days ? "bg-gradient-to-r from-violet-600 to-fuchsia-500" : "bg-violet-100"}`} />
              ))}
            </div>
            <p className="mt-2 text-xs leading-relaxed text-ink-500">
              {progress.joined === 0
                ? "No friends joined yet — your first Scholar week is one share away."
                : `${progress.joined} friend${progress.joined === 1 ? "" : "s"} joined · ${progress.rewarded} rewarded. Up to ${progress.cap} rewarded invites per 30 days.`}
            </p>
          </div>

          <button type="button" onClick={onClose}
            className="mt-3 w-full rounded-xl px-4 py-2.5 text-sm font-bold text-ink-500 transition hover:bg-ink-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400">
            Maybe later
          </button>
        </div>
      </div>
    </div>
  );
}

export default function InviteFriendPopup({
  userId, suppressed = false, blocked = false,
}: {
  userId: string | null;
  /** Test/generating surface — milestone invites wait. */
  suppressed?: boolean;
  /** Another modal open — milestone invites wait. */
  blocked?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<ReferralData | null>(null);
  const [headline, setHeadline] = useState(milestoneHeadline(null));
  const [copied, setCopied] = useState(false);
  const [qrUrl, setQrUrl] = useState<string | null>(null);
  const autoRef = useRef(false);
  const pendingRef = useRef<{ kind: InviteMilestone; key: string } | null>(null);
  const suppressedRef = useRef(suppressed);
  suppressedRef.current = suppressed;
  const blockedRef = useRef(blocked);
  blockedRef.current = blocked;
  const userRef = useRef(userId);
  userRef.current = userId;

  const fetchData = useCallback(async (): Promise<ReferralData | null> => {
    try {
      const sb = getSupabase();
      const { data: session } = sb ? await sb.auth.getSession() : { data: null };
      const token = session?.session?.access_token;
      if (!token) return null;
      const res = await fetch("/api/referrals", {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = (await res.json()) as Partial<ReferralData> & { ok?: boolean; available?: boolean };
      if (!json.ok || json.available === false || !json.code || !json.link) return null;
      return {
        code: json.code, link: json.link, invites: json.invites ?? [],
        rewardedLast30Days: json.rewardedLast30Days ?? 0, monthlyCap: json.monthlyCap ?? 4,
      };
    } catch {
      return null;
    }
  }, []);

  const show = useCallback(async (kind: InviteMilestone | null, auto: boolean) => {
    const d = await fetchData();
    if (!d) return false;
    autoRef.current = auto;
    setData(d);
    setHeadline(milestoneHeadline(kind));
    setQrUrl(null);
    setOpen(true);
    try {
      const QRCode = (await import("qrcode")).default;
      setQrUrl(await QRCode.toDataURL(d.link, { width: 220, margin: 1 }));
    } catch { /* QR optional; link still works */ }
    return true;
  }, [fetchData]);

  const close = useCallback(() => {
    setOpen(false);
    if (autoRef.current) saveState(snoozeInvite(loadState(), Date.now()));
    autoRef.current = false;
    notePopupClosed("invite-friend");
  }, []);

  // User-tapped open: always allowed, records coordinator slot.
  useEffect(() => {
    const onOpen = () => {
      if (!userRef.current) return;
      claimAutoPopup("invite-friend", { userInvoked: true });
      void show(null, false);
    };
    window.addEventListener(INVITE_OPEN_EVENT, onOpen);
    return () => window.removeEventListener(INVITE_OPEN_EVENT, onOpen);
  }, [show]);

  // Milestone auto-open: queue + retry until pacing allows.
  useEffect(() => {
    let timer: number | undefined;
    const attempt = () => {
      const pending = pendingRef.current;
      if (!pending) return;
      const decision = decideInviteAuto({
        signedIn: userRef.current !== null,
        suppressed: suppressedRef.current || blockedRef.current,
        milestoneKey: pending.key,
        state: loadState(),
        now: Date.now(),
      });
      if (!decision.show) {
        if (decision.reason === "suppressed") {
          timer = window.setTimeout(attempt, 30_000);
        } else {
          pendingRef.current = null;
        }
        return;
      }
      registerPopupIntent("invite-friend");
      const claim = claimAutoPopup("invite-friend", {
        suppressed: suppressedRef.current || blockedRef.current,
      });
      if (!claim.granted) {
        timer = window.setTimeout(attempt, Math.min(claim.retryAfterMs, 5 * 60 * 1000));
        return;
      }
      pendingRef.current = null;
      // Wave 110: re-check at open time — if the user started
      // navigating/interacting during the delay, defer instead of
      // ambushing them mid-nav (audit: invite blocked navigation).
      const claimedAt = Date.now();
      let interacted = false;
      const onInteract = () => { interacted = true; };
      window.addEventListener("pointerdown", onInteract, { once: true });
      window.setTimeout(() => {
        window.removeEventListener("pointerdown", onInteract);
        if (interacted || suppressedRef.current || blockedRef.current || document.hidden) {
          pendingRef.current = pending;
          timer = window.setTimeout(attempt, 60_000);
          return;
        }
        void claimedAt;
        saveState(recordInviteAutoShown(loadState(), pending.key, Date.now()));
        void show(pending.kind, true);
      }, 2500);
    };
    const onMilestone = (e: Event) => {
      const detail = (e as CustomEvent<{ kind: InviteMilestone; key: string }>).detail;
      if (!detail?.kind || !detail?.key) return;
      pendingRef.current = detail;
      attempt();
    };
    window.addEventListener(INVITE_MILESTONE_EVENT, onMilestone);
    return () => {
      window.removeEventListener(INVITE_MILESTONE_EVENT, onMilestone);
      if (timer) window.clearTimeout(timer);
    };
  }, [show]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, close]);

  if (!open || !data) return null;
  const copy = () => {
    void navigator.clipboard?.writeText(data.link).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }).catch(() => undefined);
  };
  const share = async () => {
    try {
      if (navigator.share) {
        await navigator.share({ title: "StudySMART", text: INVITE_MESSAGE, url: data.link });
        return;
      }
      throw new Error("no share sheet");
    } catch {
      copy();
    }
  };
  return (
    <InviteFriendPopupView
      data={data} headline={headline} copied={copied} qrUrl={qrUrl}
      onCopy={copy} onShare={() => void share()} onClose={close}
    />
  );
}
