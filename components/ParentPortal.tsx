"use client";

/**
 * Wave 45 Part 5 — Parent Portal (/parent-portal).
 * Five large plain-English tabs. Every number comes from
 * GET /api/family/portal (real tables only); empty states say so
 * plainly with — instead of invented figures. Pre-migration the
 * API returns live:false and this page says exactly that.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  ShieldCheck,
  Ticket,
  Trophy,
  Phone,
  Copy,
  Check,
  Clock,
  BookOpen,
  Target,
  Music,
  Flame,
  Star,
  CalendarRange,
} from "lucide-react";
import { authedFetch } from "@/lib/authedFetch";
import { getSupabase } from "@/lib/supabase";
import Confetti from "@/components/Confetti";
import { QuickStart } from "@/components/EmptyState";
import { ParentCallReceiver } from "@/components/FamilyCall";
import ParentWeeklyReport from "@/components/ParentWeeklyReport";
import FamilyEventCreator from "@/components/FamilyEventCreator";
import { AGE_TIERS, type AgeTierId } from "@/lib/ageTier";
import {
  connectLink,
  referralLink,
  type ChildPermissions,
  type FamilyQuest,
  type LeaderboardEntry,
  type ShareCodeRequest,
} from "@/lib/familyPortal";

type Seat = {
  id: string;
  kind: "parent" | "child";
  label: string;
  code: string | null;
  userId: string | null;
  name: string | null;
  linked: boolean;
};

type ChildPayload = {
  seatId: string;
  seatLabel: string;
  permissions: ChildPermissions;
  activity: {
    userId: string;
    name: string;
    focusMinutesWeek: number | null;
    focusRecordedAt: string | null;
    musicScore: number | null;
    musicRecordedAt: string | null;
    guidesThisWeek: number;
    streak: number;
    week: {
      questionsAnswered: number;
      questionsCorrect: number;
      avgScorePercent: number | null;
      guidesGenerated: number;
      sectionsCompleted: number;
      conceptsMastered: number;
      arenaGames: number;
      xp: number;
      activeDays: number;
    };
    feed: Array<{ at: string; text: string }>;
  };
};

type PortalData = {
  ok: boolean;
  live: boolean;
  role: "parent" | "child" | null;
  message?: string;
  family?: { id: string; referralCode: string | null; seats: Seat[] };
  children?: ChildPayload[];
  shareRequests?: ShareCodeRequest[];
  quests?: FamilyQuest[];
  leaderboard?: LeaderboardEntry[];
  statsNote?: string | null;
  emailConfigured?: boolean;
};

const TABS = [
  { id: "activity", label: "Child Activity", icon: Activity },
  { id: "weekly", label: "Weekly Report", icon: CalendarRange },
  { id: "permissions", label: "Permissions", icon: ShieldCheck },
  { id: "codes", label: "Share Codes", icon: Ticket },
  { id: "quests", label: "Family Quests", icon: Trophy },
  { id: "call", label: "Call Parent", icon: Phone },
] as const;
type TabId = (typeof TABS)[number]["id"];

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="btn-secondary btn-sm"
      onClick={() => {
        void navigator.clipboard
          ?.writeText(text)
          .then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 2000);
          })
          .catch(() => undefined);
      }}
    >
      {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
      {copied ? "Copied!" : label}
    </button>
  );
}

function QrImage({ text, label }: { text: string; label: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    import("qrcode")
      .then((m) => m.default.toDataURL(text, { width: 180, margin: 1 }))
      .then((url) => {
        if (!cancelled) setSrc(url);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [text]);
  if (!src) return null;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={label} width={120} height={120} className="rounded-lg bg-white p-1" />;
}

export default function ParentPortal() {
  const [data, setData] = useState<PortalData | null>(null);
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [tab, setTab] = useState<TabId>("activity");
  const [childIdx, setChildIdx] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [confetti, setConfetti] = useState(false);
  const celebratedRef = useRef(false);

  const load = useCallback(async () => {
    try {
      const res = await authedFetch("/api/family/portal");
      const json = (await res.json().catch(() => null)) as PortalData | null;
      if (res.status === 401) setSignedIn(false);
      setData(json ?? { ok: false, live: false, role: null, message: "Could not load the Parent Portal — try again in a moment." });
    } catch {
      setData({ ok: false, live: false, role: null, message: "Could not reach the server — check your connection and reload." });
    }
  }, []);

  useEffect(() => {
    const sb = getSupabase();
    if (!sb) {
      setSignedIn(false);
      setData({ ok: false, live: false, role: null, message: "Accounts are not set up yet." });
      return;
    }
    sb.auth.getSession().then(({ data: s }) => {
      setSignedIn(Boolean(s.session));
      if (s.session) void load();
    });
  }, [load]);

  const children = data?.children ?? [];
  const child = children[Math.min(childIdx, Math.max(0, children.length - 1))];
  const pendingRequests = (data?.shareRequests ?? []).filter((r) => r.status === "pending");
  const anyQuestComplete = (data?.quests ?? []).some((q) => q.complete);

  useEffect(() => {
    if (tab === "quests" && anyQuestComplete && !celebratedRef.current) {
      celebratedRef.current = true;
      setConfetti(true);
    }
  }, [tab, anyQuestComplete]);

  const origin = typeof window !== "undefined" ? window.location.origin : "";

  if (signedIn === false) {
    return (
      <Shell>
        <div className="card p-6 text-center">
          <h1 className="text-2xl font-extrabold">Parent Portal</h1>
          <p className="mx-auto mt-2 max-w-md text-ink-500">
            Sign in with your parent account first — or create one on the home
            page with the “I am a Parent” card and your FAM-PAR code.
          </p>
          <a href="/" className="btn-primary mt-4 inline-flex">Go to StudySMART home</a>
        </div>
      </Shell>
    );
  }
  if (!data) {
    return (
      <Shell>
        <p className="p-6 text-center font-semibold text-ink-500">Loading your Parent Portal…</p>
      </Shell>
    );
  }
  if (!data.live || data.role !== "parent" || !data.family) {
    return (
      <Shell>
        <div className="card p-6 text-center">
          <h1 className="text-2xl font-extrabold">Parent Portal</h1>
          <p className="mx-auto mt-2 max-w-lg text-ink-500">
            {data.message ?? "Family tables are not live yet."}
          </p>
          <a href="/" className="btn-primary mt-4 inline-flex">Back to StudySMART</a>
        </div>
      </Shell>
    );
  }

  return (
    <Shell>
      {confetti && <Confetti onDone={() => setConfetti(false)} />}
      <header className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight">Parent Portal</h1>
          <p className="mt-1 text-ink-500">
            See how your kids are studying, set what they can use, share your
            family codes, and answer their calls.
          </p>
        </div>
        <a href="/" className="btn-secondary">← Back to StudySMART</a>
      </header>

      {/* Incoming calls ring on every tab, not just the Call tab. */}
      <div className="mb-4">
        <ParentCallReceiver enabled />
      </div>

      <section aria-label="Family overview" className="mb-4 grid grid-cols-3 gap-2 text-center">
        {[
          { n: data.family.seats.filter((x) => x.linked).length, label: "family members linked" },
          { n: (data.quests ?? []).filter((q) => q.complete).length, label: "quests done this week" },
          { n: pendingRequests.length, label: "requests waiting for you" },
        ].map((x) => (
          <div key={x.label} className="card px-2 py-3">
            <p className="text-2xl font-extrabold">{x.n}</p>
            <p className="text-xs font-semibold text-ink-500">{x.label}</p>
          </div>
        ))}
      </section>

      <nav aria-label="Parent Portal sections" className="mb-5 grid grid-cols-3 gap-2 sm:grid-cols-6">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            aria-pressed={tab === t.id}
            className={`flex min-h-14 flex-col items-center justify-center gap-1 rounded-2xl border px-2 py-3 text-sm font-extrabold transition ${
              tab === t.id
                ? "border-emerald-300 bg-emerald-50 text-emerald-800 shadow-soft"
                : "border-ink-100 bg-white text-ink-600 hover:border-emerald-200"
            }`}
          >
            <t.icon className="h-5 w-5" />
            {t.label}
            {t.id === "codes" && pendingRequests.length > 0 && (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800">
                {pendingRequests.length} waiting for you
              </span>
            )}
          </button>
        ))}
      </nav>

      {notice && (
        <p role="status" className="mb-4 rounded-2xl border border-emerald-200 bg-emerald-50 p-3 font-semibold text-emerald-900">
          {notice}
        </p>
      )}
      {data.statsNote && tab === "activity" && (
        <p className="mb-4 rounded-2xl border border-amber-200 bg-amber-50 p-3 text-sm font-semibold text-amber-900">
          {data.statsNote}
        </p>
      )}

      {tab === "activity" && (
        <ActivityTab
          children={children}
          child={child}
          childIdx={childIdx}
          setChildIdx={setChildIdx}
        />
      )}
      {tab === "weekly" &&
        (child ? (
          <ParentWeeklyReport
            childId={child.activity.userId}
            childName={child.activity.name}
          />
        ) : (
          <section className="card p-6 text-center">
            <h2 className="text-xl font-extrabold">No child linked yet</h2>
            <p className="mx-auto mt-2 max-w-md text-ink-500">
              Link a child with a FAM-KID code (Share Codes tab) and their
              Sunday weekly report will appear here, built from their real
              activity.
            </p>
          </section>
        ))}
      {tab === "permissions" && (
        <PermissionsTab children={children} onSaved={(m) => { setNotice(m); void load(); }} />
      )}
      {tab === "codes" && (
        <CodesTab
          seats={data.family.seats}
          referralCode={data.family.referralCode}
          requests={data.shareRequests ?? []}
          emailConfigured={Boolean(data.emailConfigured)}
          origin={origin}
          onChanged={(m) => { setNotice(m); void load(); }}
        />
      )}
      {tab === "quests" && (
        <QuestsTab
          quests={data.quests ?? []}
          leaderboard={data.leaderboard ?? []}
          hasChildren={children.length > 0}
          memberNames={data.family.seats.filter((x) => x.linked).map((x) => x.name ?? x.label)}
        />
      )}
      {tab === "call" && (
        <section className="card space-y-3 p-6">
          <h2 className="text-xl font-extrabold">Call Parent</h2>
          <p className="leading-relaxed text-ink-500">
            Your child sees a <strong>Call Parent</strong> button in StudySMART
            (top of the page and on their mascot card). When they tap it, this
            portal rings with a banner at the top of the page. Tap{" "}
            <strong>Answer</strong> to talk by voice, or{" "}
            <strong>Quick Reply: On My Way</strong> to pop a message on their
            screen instead. Only children linked to your family plan can ring
            you — nobody else can.
          </p>
          <p className="text-sm text-ink-400">
            Keep this tab open to receive calls. Your browser will ask for
            microphone permission the first time you answer.
          </p>
        </section>
      )}
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-8">
      {children}
    </main>
  );
}

// ---------------------------------------------------------------------------
// Tab 1 — Child Activity
// ---------------------------------------------------------------------------

function ActivityTab({
  children,
  child,
  childIdx,
  setChildIdx,
}: {
  children: ChildPayload[];
  child: ChildPayload | undefined;
  childIdx: number;
  setChildIdx: (n: number) => void;
}) {
  if (!children.length || !child) {
    return (
      <section className="card p-6 text-center">
        <h2 className="text-xl font-extrabold">No child linked yet</h2>
        <p className="mx-auto mt-2 max-w-md text-ink-500">
          When your child joins with a child code (FAM-KID-… from the Share
          Codes tab), their real study activity shows up here. Nothing is
          shown until then — we never make numbers up.
        </p>
      </section>
    );
  }
  const a = child.activity;
  const cards = [
    {
      icon: Clock,
      label: "Study minutes this week",
      value: a.focusMinutesWeek === null ? "—" : String(Math.round(a.focusMinutesWeek)),
      note:
        a.focusMinutesWeek === null
          ? "No focus-timer time synced yet"
          : "Focus-timer minutes (last 7 days)",
    },
    {
      icon: BookOpen,
      label: "Guides made this week",
      value: String(a.guidesThisWeek),
      note: `${a.week.sectionsCompleted} guide sections finished`,
    },
    {
      icon: Target,
      label: "Average quiz score",
      value: a.week.avgScorePercent === null ? "—" : `${a.week.avgScorePercent}%`,
      note:
        a.week.questionsAnswered === 0
          ? "No questions answered this week yet"
          : `${a.week.questionsCorrect} of ${a.week.questionsAnswered} questions right this week`,
    },
    {
      icon: Music,
      label: "Music Studio score",
      value: a.musicScore === null ? "—" : `${Math.round(a.musicScore)} / 100`,
      note:
        a.musicScore === null
          ? "No Music Studio score synced yet"
          : "Latest synced score",
    },
  ];
  return (
    <section>
      {children.length > 1 && (
        <div className="mb-4 flex flex-wrap gap-2" role="tablist" aria-label="Choose a child">
          {children.map((c, i) => (
            <button
              key={c.activity.userId}
              type="button"
              role="tab"
              aria-selected={i === childIdx}
              onClick={() => setChildIdx(i)}
              className={`min-h-11 rounded-full px-4 py-2 font-extrabold ${
                i === childIdx
                  ? "bg-emerald-600 text-white"
                  : "border border-ink-200 bg-white text-ink-600"
              }`}
            >
              {c.activity.name}
            </button>
          ))}
        </div>
      )}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {cards.map((c) => (
          <div key={c.label} className="card p-4">
            <c.icon className="h-5 w-5 text-emerald-600" />
            <p className="mt-2 text-3xl font-extrabold">{c.value}</p>
            <p className="font-bold">{c.label}</p>
            <p className="mt-0.5 text-xs text-ink-400">{c.note}</p>
          </div>
        ))}
      </div>
      <p className="mt-3 flex items-center gap-1.5 font-semibold text-ink-600">
        <Flame className="h-4 w-4 text-amber-500" />
        {a.streak > 0
          ? `${a.name} has a ${a.streak}-day study streak`
          : `${a.name} has no study streak going yet`}
        <span className="text-ink-400">· {a.week.xp} coins this week · {a.week.activeDays} active day{a.week.activeDays === 1 ? "" : "s"}</span>
      </p>
      <div className="card mt-4 p-5">
        <h3 className="text-lg font-extrabold">Recent activity</h3>
        {a.feed.length === 0 ? (
          <p className="mt-2 text-ink-500">
            Nothing yet — when {a.name} studies, makes a guide, or plays Battle
            Arena, it will appear here.
          </p>
        ) : (
          <ul className="mt-3 space-y-2">
            {a.feed.map((f, i) => (
              <li key={`${f.at}-${i}`} className="flex flex-wrap gap-x-3 border-b border-ink-50 pb-2 last:border-0">
                <span className="text-sm font-semibold text-ink-400">
                  {new Date(f.at).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
                </span>
                <span>
                  <strong>{a.name}</strong> {f.text}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Tab 2 — Permissions
// ---------------------------------------------------------------------------

const PERMISSION_ROWS: Array<{
  key: keyof Omit<ChildPermissions, "lockedAgeTier">;
  label: string;
  plain: string;
}> = [
  { key: "allowBattleArena", label: "Battle Arena", plain: "Turn off to hide Battle Arena from their menu." },
  { key: "allowFriendsAndPacts", label: "Friends & Study Pacts", plain: "Turn off to hide Friends and study pacts." },
  { key: "allowVideoStudio", label: "Video Studio", plain: "Turn off to hide the video tools." },
  { key: "allowMusicStudio", label: "Music Studio", plain: "Turn off to hide Music Studio." },
  { key: "allowNewsTicker", label: "Allow Daily Student News Ticker", plain: "School-safe current events ticker on their dashboard. On by default." },
  { key: "strictHintOnly", label: "Strict hint-only homework help", plain: "The homework helper gives hints only — it never reveals a final answer, even if asked." },
];

function PermissionsTab({
  children,
  onSaved,
}: {
  children: ChildPayload[];
  onSaved: (message: string) => void;
}) {
  const [drafts, setDrafts] = useState<Record<string, ChildPermissions>>({});
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setDrafts(Object.fromEntries(children.map((c) => [c.activity.userId, c.permissions])));
  }, [children]);

  if (!children.length) {
    return (
      <QuickStart title="No child linked yet — quick start" cards={[
        {icon:<Ticket className="h-5 w-5"/>,label:"Share the child code",hint:"Your child redeems it to link this portal.",onAction:()=>window.scrollTo({top:0,behavior:"smooth"})},
        {icon:<ShieldCheck className="h-5 w-5"/>,label:"Set permissions",hint:"Choose exactly what they can use, incl. the news ticker.",onAction:()=>window.scrollTo({top:0,behavior:"smooth"})},
        {icon:<Trophy className="h-5 w-5"/>,label:"See progress & quests",hint:"coins, streaks and family quests appear here.",onAction:()=>window.scrollTo({top:0,behavior:"smooth"})},
      ]} />
    );
  }

  async function save(child: ChildPayload) {
    const userId = child.activity.userId;
    setSaving(userId);
    setError(null);
    try {
      const res = await authedFetch("/api/family/permissions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ childUserId: userId, permissions: drafts[userId] }),
      });
      const data = await res.json().catch(() => null);
      if (data?.ok) onSaved(`Saved ${child.activity.name}'s permissions.`);
      else setError(data?.message ?? "Could not save — try again.");
    } catch {
      setError("Could not reach the server — try again.");
    } finally {
      setSaving(null);
    }
  }

  return (
    <section className="space-y-4">
      {error && <p role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-3 font-semibold text-rose-900">{error}</p>}
      {children.map((child) => {
        const userId = child.activity.userId;
        const draft = drafts[userId] ?? child.permissions;
        const set = (patch: Partial<ChildPermissions>) =>
          setDrafts((d) => ({ ...d, [userId]: { ...draft, ...patch } }));
        return (
          <div key={userId} className="card p-5">
            <h3 className="text-lg font-extrabold">{child.activity.name}</h3>
            <div className="mt-3 space-y-3">
              {PERMISSION_ROWS.map((row) => (
                <label key={row.key} className="flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-xl border border-ink-100 px-3 py-2">
                  <span>
                    <span className="block font-bold">{row.label}</span>
                    <span className="block text-sm text-ink-500">{row.plain}</span>
                  </span>
                  <input
                    type="checkbox"
                    checked={draft[row.key]}
                    onChange={(e) => set({ [row.key]: e.target.checked })}
                    className="h-6 w-6 shrink-0 accent-emerald-600"
                    aria-label={`${row.label} for ${child.activity.name}`}
                  />
                </label>
              ))}
              <div className="rounded-xl border border-ink-100 px-3 py-2">
                <label className="block font-bold" htmlFor={`age-${userId}`}>
                  Lock age level
                </label>
                <p className="text-sm text-ink-500">
                  Pin explanations and content to one grade level, whatever
                  they pick in their account.
                </p>
                <select
                  id={`age-${userId}`}
                  value={draft.lockedAgeTier ?? ""}
                  onChange={(e) =>
                    set({ lockedAgeTier: (e.target.value || null) as AgeTierId | null })
                  }
                  className="input mt-2"
                >
                  <option value="">No lock — they choose</option>
                  {AGE_TIERS.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label} — Grades {t.grades} ({t.ages})
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void save(child)}
              disabled={saving === userId}
              className="btn-primary mt-4"
            >
              {saving === userId ? "Saving…" : `Save ${child.activity.name}'s permissions`}
            </button>
          </div>
        );
      })}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Tab 3 — Share Codes
// ---------------------------------------------------------------------------

function CodesTab({
  seats,
  referralCode,
  requests,
  emailConfigured,
  origin,
  onChanged,
}: {
  seats: Seat[];
  referralCode: string | null;
  requests: ShareCodeRequest[];
  emailConfigured: boolean;
  origin: string;
  onChanged: (message: string) => void;
}) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [invite, setInvite] = useState<{ link: string; message: string } | null>(null);
  const pending = requests.filter((r) => r.status === "pending");
  const decided = requests.filter((r) => r.status !== "pending").slice(0, 5);

  async function decide(request: ShareCodeRequest, action: "approve" | "decline") {
    setBusyId(request.id);
    try {
      const res = await authedFetch("/api/family/share-approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId: request.id, action }),
      });
      const data = await res.json().catch(() => null);
      if (data?.ok) {
        if (data.inviteLink && !data.bound && !data.emailSent) {
          setInvite({ link: data.inviteLink, message: data.message });
        }
        onChanged(data.message ?? "Done.");
      } else {
        onChanged(data?.message ?? "Could not do that — try again.");
      }
    } catch {
      onChanged("Could not reach the server — try again.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="space-y-5">
      {pending.length > 0 && (
        <div className="space-y-3">
          <h3 className="text-lg font-extrabold">Waiting for your approval</h3>
          {pending.map((r) => (
            <div key={r.id} className="card border-amber-200 bg-amber-50/60 p-5">
              <p className="font-bold">
                Share a family code with {r.recipientName} ({r.recipientEmail})?
              </p>
              <p className="mt-1 text-sm text-ink-500">
                Code <strong>{r.code}</strong> — nothing has been sent yet.
                Approving links their account if they already have one
                {emailConfigured
                  ? ", or emails them the invite."
                  : ". Email sending is not set up yet, so you will get a link to copy and send yourself."}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busyId === r.id}
                  onClick={() => void decide(r, "approve")}
                  className="btn-primary"
                >
                  Approve
                </button>
                <button
                  type="button"
                  disabled={busyId === r.id}
                  onClick={() => void decide(r, "decline")}
                  className="btn-secondary"
                >
                  Decline
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      {invite && (
        <div className="card border-emerald-200 bg-emerald-50 p-5">
          <p className="font-bold">{invite.message}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <code className="break-all rounded-lg bg-white px-2 py-1 text-sm">{invite.link}</code>
            <CopyButton text={invite.link} label="Copy invite link" />
          </div>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        {seats.map((seat) => (
          <div key={seat.id} className="card p-5">
            <p className="flex items-center justify-between font-extrabold">
              {seat.label}
              <span
                className={`rounded-full px-2 py-0.5 text-xs font-bold ${
                  seat.linked
                    ? "bg-emerald-100 text-emerald-800"
                    : "bg-ink-100 text-ink-500"
                }`}
              >
                {seat.linked ? `Active — ${seat.name ?? "linked"}` : "Unused"}
              </span>
            </p>
            {seat.code ? (
              <>
                <p className="mt-2 break-all font-mono text-lg font-bold">{seat.code}</p>
                <div className="mt-3 flex flex-wrap items-start gap-3">
                  <div className="flex flex-col gap-2">
                    <CopyButton text={seat.code} label="Copy code" />
                    <CopyButton text={connectLink(origin, seat.code)} label="Copy join link" />
                  </div>
                  <QrImage
                    text={connectLink(origin, seat.code)}
                    label={`QR code to join as ${seat.label}`}
                  />
                </div>
                <p className="mt-2 text-xs text-ink-400">
                  {seat.linked
                    ? "This seat is taken — the code will not work for anyone else."
                    : seat.kind === "parent"
                      ? "Give this to the other parent. They pick “I am a Parent” when they sign up."
                      : "Give this to your child. They enter it when they sign up."}
                </p>
              </>
            ) : (
              <p className="mt-2 text-ink-500">No code on this seat yet.</p>
            )}
          </div>
        ))}
      </div>

      <div className="rounded-3xl border border-amber-300 bg-gradient-to-br from-amber-50 via-yellow-50 to-emerald-50 p-6 shadow-soft">
        <h3 className="text-xl font-extrabold text-amber-900">
          🎁 Give friends 10% off — FRIEND10
        </h3>
        <p className="mt-1 max-w-xl text-amber-900/80">
          Share your family referral code and another family gets 10% off
          their plan. {referralCode ? "" : "Your referral code appears here once your family plan is set up."}
        </p>
        {referralCode && (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <code className="rounded-xl bg-white px-3 py-2 font-mono text-lg font-extrabold text-emerald-800 shadow-soft">
              {referralCode}
            </code>
            <CopyButton text={referralCode} label="Copy code" />
            <CopyButton text={referralLink(origin, referralCode)} label="Copy share link" />
            <QrImage text={referralLink(origin, referralCode)} label="QR code for the FRIEND10 referral" />
          </div>
        )}
      </div>

      {decided.length > 0 && (
        <div className="card p-5">
          <h3 className="font-extrabold">Past requests</h3>
          <ul className="mt-2 space-y-1 text-sm text-ink-500">
            {decided.map((r) => (
              <li key={r.id}>
                {r.recipientName} ({r.recipientEmail}) — {r.status}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Tab 4 — Family Quests + Leaderboard
// ---------------------------------------------------------------------------

function QuestsTab({
  quests,
  leaderboard,
  hasChildren,
  memberNames,
}: {
  quests: FamilyQuest[];
  leaderboard: LeaderboardEntry[];
  hasChildren: boolean;
  memberNames: string[];
}) {
  const medals = ["🥇", "🥈", "🥉"];
  return (
    <section className="space-y-5">
      <FamilyEventCreator memberNames={memberNames} />
      <div>
        <h3 className="text-lg font-extrabold">This week&apos;s family quests</h3>
        <p className="text-sm text-ink-500">
          Progress counts your children&apos;s real studying this week — focus
          minutes, questions, guides and games.
        </p>
        {!hasChildren ? (
          <div className="card mt-3 p-6 text-center text-ink-500">
            Quests start counting once a child is linked to your family plan.
          </div>
        ) : (
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {quests.map((q) => (
              <div
                key={q.id}
                className={`card p-5 ${q.complete ? "border-emerald-300 bg-emerald-50/70" : ""}`}
              >
                <p className="flex items-center justify-between font-extrabold">
                  {q.title}
                  {q.complete && <span aria-label="Quest complete">🎉 Done!</span>}
                </p>
                <p className="mt-0.5 text-sm text-ink-500">{q.plain}</p>
                <div
                  className="mt-3 h-3 overflow-hidden rounded-full bg-ink-100"
                  role="progressbar"
                  aria-valuenow={Math.round(q.progress * 100)}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label={`${q.title} progress`}
                >
                  <div
                    className="h-full rounded-full bg-emerald-500 transition-all"
                    style={{ width: `${Math.round(q.progress * 100)}%` }}
                  />
                </div>
                <p className="mt-1.5 text-sm font-bold text-ink-600">
                  {q.current} / {q.target}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="card p-5">
        <h3 className="text-lg font-extrabold">Family leaderboard</h3>
        {leaderboard.length === 0 ? (
          <p className="mt-2 text-ink-500">
            No children linked yet — the leaderboard fills in with real streaks,
            questions and quest stars once they join.
          </p>
        ) : (
          <ol className="mt-3 space-y-2">
            {leaderboard.map((entry, i) => (
              <li
                key={entry.userId}
                className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-ink-100 px-3 py-2"
              >
                <span className="text-lg">{medals[i] ?? `#${i + 1}`}</span>
                <strong className="min-w-24 flex-1">{entry.name}</strong>
                <span className="flex items-center gap-1 font-semibold text-ink-600">
                  <Flame className="h-4 w-4 text-amber-500" /> {entry.streak}-day streak
                </span>
                <span className="font-semibold text-ink-600">
                  {entry.questionsAnswered} questions this week
                </span>
                <span className="flex items-center gap-1 font-semibold text-ink-600">
                  <Star className="h-4 w-4 text-amber-400" /> {entry.questStars} quest star{entry.questStars === 1 ? "" : "s"}
                </span>
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}

