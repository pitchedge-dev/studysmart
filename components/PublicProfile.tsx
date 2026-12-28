"use client";

// Wave 90 — elaborate public profile (LinkedIn structure x Duolingo
// stats, school-safe). Pet is the avatar/logo everywhere. All numbers
// are real (study_activity / published guides / follow rows); empty
// states say so. Privacy enforced server-side (migration 0107 RPC);
// pre-migration this degrades to a basic card from safe columns.

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Flame, Zap, Trophy, Swords, BookOpen, Target, GraduationCap,
  CalendarDays, Users, UserPlus, UserCheck, Pencil, Shield, Flag,
  Ban, Lock, Globe, Heart, Sparkles, X, Check,
} from "lucide-react";
import Avatar from "@/components/Avatar";
import { getSupabase } from "@/lib/supabase";
import { ACHIEVEMENTS, progressValue, type AchievementStats } from "@/lib/achievements";
import {
  parsePublicProfile, levelForXp, toggleFollowState, weeklyBars,
  coverGradient, sanitizeProfileText, COVER_STYLES,
  type PublicProfileData, type ProfileVisibility,
} from "@/lib/publicProfile";

const card =
  "rounded-3xl border border-ink-100 bg-white shadow-[0_2px_16px_rgba(15,23,42,0.05)]";
const rise = "animate-[enterUp_.55s_cubic-bezier(.22,1,.36,1)_both]";

function Skeleton() {
  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-8" aria-label="Loading profile">
      <div className={`${card} overflow-hidden`}>
        <div className="h-36 animate-pulse bg-ink-100" />
        <div className="space-y-3 p-6">
          <div className="-mt-16 h-24 w-24 animate-pulse rounded-full bg-ink-100 ring-4 ring-white" />
          <div className="h-6 w-44 animate-pulse rounded bg-ink-100" />
          <div className="h-4 w-64 animate-pulse rounded bg-ink-100" />
          <div className="grid grid-cols-4 gap-3 pt-2">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-16 animate-pulse rounded-2xl bg-ink-100" />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function PublicProfile({ username }: { username: string }) {
  const [profile, setProfile] = useState<PublicProfileData | null>(null);
  const [restricted, setRestricted] = useState(false);
  const [state, setState] = useState<"loading" | "ok" | "missing" | "error">("loading");
  const [viewerId, setViewerId] = useState<string | null>(null);
  const [follow, setFollow] = useState({ following: false, followers: 0 });
  const [editing, setEditing] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [degraded, setDegraded] = useState(false);

  const load = useCallback(async () => {
    const sb = getSupabase();
    if (!sb) { setState("error"); return; }
    const { data: auth } = await sb.auth.getUser().catch(() => ({ data: { user: null } }));
    setViewerId(auth.user?.id ?? null);
    let target = username;
    if (target === "me") {
      if (!auth.user) { setState("missing"); setNotice("Sign in to see your profile."); return; }
      const { data: mine } = await sb.from("profiles").select("username")
        .eq("user_id", auth.user.id).maybeSingle();
      if (!mine?.username) { setState("missing"); return; }
      target = mine.username;
      window.history.replaceState(null, "", `/profile/${target}`);
    }
    const { data, error } = await sb.rpc("public_profile", { p_username: target });
    if (!error && data) {
      const parsed = parsePublicProfile(data);
      if (parsed) {
        setProfile(parsed);
        setRestricted((data as Record<string, unknown>).restricted === true);
        setFollow({ following: parsed.viewerFollows, followers: parsed.followers });
        setState("ok");
        return;
      }
      setState("missing"); return;
    }
    // Pre-migration fallback: safe columns + published guides only.
    const { data: row } = await sb.from("profiles")
      .select("user_id, username, display_name, avatar_choice, created_at")
      .ilike("username", target).maybeSingle();
    if (!row) { setState("missing"); return; }
    const { data: guides } = await sb.from("study_guides")
      .select("id, topic, kind, subject_tag, cover_image_url, published_at")
      .eq("user_id", row.user_id).eq("is_public", true)
      .order("published_at", { ascending: false }).limit(6);
    setDegraded(true);
    setProfile(parsePublicProfile({
      user_id: row.user_id, username: row.username,
      display_name: String(row.display_name ?? row.username).split(" ")[0],
      avatar_choice: row.avatar_choice, joined_at: row.created_at,
      is_self: auth.user?.id === row.user_id,
      featured: (guides ?? []).map((g) => ({
        id: g.id, topic: g.topic, kind: g.kind, subject: g.subject_tag,
        cover: g.cover_image_url, published_at: g.published_at,
      })),
    }));
    setState("ok");
  }, [username]);

  useEffect(() => { void load(); }, [load]);

  const level = useMemo(() => levelForXp(profile?.stats.xp ?? 0), [profile]);
  const bars = useMemo(() => weeklyBars(profile?.weekly ?? []), [profile]);
  const badges = useMemo(() => {
    if (!profile) return [];
    const stats: AchievementStats = {
      focusMinutes: 0, focusSessions: 0, streak: profile.stats.streak,
      xp: profile.stats.xp, guidesCreated: profile.stats.guidesCreated,
      conceptsMastered: profile.stats.conceptsMastered,
      questionsCorrect: profile.stats.questionsCorrect,
      goalDays: profile.stats.goalDays, arenaGames: profile.stats.arenaGames,
      arenaWins: 0,
    };
    return ACHIEVEMENTS
      .map((def) => ({ def, value: progressValue(def, stats) }))
      .filter(({ def, value }) => value >= def.threshold)
      .slice(0, 12);
  }, [profile]);

  if (state === "loading") return <Skeleton />;
  if (state !== "ok" || !profile) {
    return (
      <div className="mx-auto max-w-md px-4 py-20 text-center">
        <p className="text-5xl" aria-hidden>🔎</p>
        <h1 className="mt-4 text-2xl font-extrabold text-ink-900">Profile not found</h1>
        <p className="mt-2 text-sm text-ink-500">
          {notice ?? "That username doesn't exist, or the profile is private."}
        </p>
        <Link href="/" className="btn-primary mt-6 inline-flex px-5 py-2.5">Back to StudySMART</Link>
      </div>
    );
  }

  const p = profile;
  const accuracy = p.stats.questionsAnswered > 0
    ? Math.round((p.stats.questionsCorrect / p.stats.questionsAnswered) * 100) : null;

  async function onFollow() {
    const sb = getSupabase();
    if (!sb || !viewerId) { setNotice("Sign in to follow people."); return; }
    const next = toggleFollowState(follow, p.isSelf);
    setFollow(next);
    const res = next.following
      ? await sb.from("profile_follows").insert({ follower_id: viewerId, following_id: p.userId })
      : await sb.from("profile_follows").delete()
          .eq("follower_id", viewerId).eq("following_id", p.userId);
    if (res.error) {
      setFollow(follow);
      setNotice("Couldn't update that follow — try again.");
    }
  }

  async function onBlock() {
    const sb = getSupabase();
    if (!sb || !viewerId) return;
    await sb.from("profile_blocks").insert({ blocker_id: viewerId, blocked_id: p.userId });
    setMenuOpen(false);
    setNotice(`Blocked @${p.username}. They can no longer see your profile or follow you.`);
    void load();
  }

  async function onReport() {
    const sb = getSupabase();
    if (!sb || !viewerId) { setNotice("Sign in to report a profile."); return; }
    const reason = window.prompt("What's wrong with this profile? A grown-up on the team will look.");
    if (!reason || reason.trim().length < 3) return;
    const { error } = await sb.from("profile_reports")
      .insert({ reporter_id: viewerId, reported_id: p.userId, reason: reason.trim().slice(0, 500) });
    setMenuOpen(false);
    setNotice(error ? "Report didn't send — try again." : "Thanks — report sent. We'll take a look.");
  }

  return (
    <div className="mx-auto w-full max-w-3xl px-4 pb-24 pt-6 sm:pt-10">
      {notice && (
        <div className={`${rise} mb-4 flex items-center justify-between rounded-2xl bg-brand-50 px-4 py-3 text-sm font-semibold text-brand-800`} role="status">
          {notice}
          <button onClick={() => setNotice(null)} aria-label="Dismiss"><X className="h-4 w-4" /></button>
        </div>
      )}

      {/* Header — LinkedIn banner + pet avatar/logo */}
      <section className={`${card} ${rise} overflow-hidden`}>
        <div className="relative h-36 sm:h-44" style={{ background: coverGradient(p.coverStyle) }}>
          <div aria-hidden className="absolute inset-0 opacity-25"
            style={{ background: "radial-gradient(28rem 12rem at 85% -20%,rgba(255,255,255,.55),transparent 60%)" }} />
          {p.visibility !== "public" && (
            <span className="absolute right-4 top-4 inline-flex items-center gap-1.5 rounded-full bg-black/35 px-3 py-1 text-xs font-bold text-white backdrop-blur">
              <Lock className="h-3.5 w-3.5" /> {p.visibility === "friends" ? "Friends only" : "Private"}
            </span>
          )}
        </div>
        <div className="px-5 pb-6 sm:px-8">
          <div className="-mt-14 flex items-end justify-between sm:-mt-16">
            <div className="rounded-full ring-4 ring-white shadow-lg transition-transform duration-300 hover:scale-[1.03]">
              <Avatar displayName={p.displayName} avatarChoice={p.avatarChoice} size={112} />
            </div>
            <div className="flex items-center gap-2 pb-1">
              {p.isSelf ? (
                <button onClick={() => setEditing((e) => !e)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-ink-200 px-4 py-2 text-sm font-bold text-ink-900 transition hover:border-brand-300 hover:shadow-sm">
                  <Pencil className="h-4 w-4" /> Edit profile
                </button>
              ) : (
                <>
                  <button onClick={onFollow} disabled={degraded}
                    className={`inline-flex items-center gap-1.5 rounded-full px-5 py-2 text-sm font-extrabold transition active:scale-95 disabled:opacity-50 ${
                      follow.following
                        ? "border border-ink-200 text-ink-900 hover:border-red-300"
                        : "bg-brand-600 text-white shadow-md hover:bg-brand-700"}`}>
                    {follow.following ? <><UserCheck className="h-4 w-4" /> Following</>
                      : <><UserPlus className="h-4 w-4" /> Follow</>}
                  </button>
                  <div className="relative">
                    <button onClick={() => setMenuOpen((o) => !o)} aria-label="More options"
                      className="rounded-full border border-ink-200 px-3 py-2 text-sm font-bold text-ink-700">•••</button>
                    {menuOpen && (
                      <div className="absolute right-0 z-10 mt-2 w-48 overflow-hidden rounded-2xl border border-ink-100 bg-white shadow-xl">
                        <button onClick={onReport} className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm font-semibold hover:bg-ink-50">
                          <Flag className="h-4 w-4" /> Report profile
                        </button>
                        <button onClick={onBlock} className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm font-semibold text-red-600 hover:bg-red-50">
                          <Ban className="h-4 w-4" /> Block
                        </button>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>

          <h1 className="mt-3 text-3xl font-extrabold tracking-tight text-ink-900">{p.displayName}</h1>
          <p className="text-sm font-semibold text-ink-400">@{p.username}</p>
          {p.headline && <p className="mt-2 text-base font-medium text-ink-700">{p.headline}</p>}
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-ink-500">
            {(p.gradeLabel || p.schoolLabel) && (
              <span className="inline-flex items-center gap-1.5">
                <GraduationCap className="h-4 w-4" />
                {[p.gradeLabel, p.schoolLabel].filter(Boolean).join(" · ")}
              </span>
            )}
            {p.joinedAt && (
              <span className="inline-flex items-center gap-1.5">
                <CalendarDays className="h-4 w-4" />
                Joined {new Date(p.joinedAt).toLocaleDateString(undefined, { month: "long", year: "numeric" })}
              </span>
            )}
            <span className="inline-flex items-center gap-1.5">
              <Users className="h-4 w-4" />
              <strong className="text-ink-900">{follow.followers}</strong> followers ·{" "}
              <strong className="text-ink-900">{p.following}</strong> following
            </span>
          </div>
          {p.bio && <p className="mt-4 max-w-prose leading-relaxed text-ink-700">{p.bio}</p>}
          {degraded && (
            <p className="mt-4 rounded-2xl bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-800">
              Full profiles are switching on — stats and followers appear once the update lands.
            </p>
          )}
          {restricted && (
            <p className="mt-4 flex items-center gap-2 rounded-2xl bg-ink-50 px-4 py-3 text-sm font-semibold text-ink-600">
              <Lock className="h-4 w-4" />
              {p.blocked ? "This profile isn't available."
                : p.visibility === "friends" ? "This profile is for friends only. Send a friend request to see more."
                : "This profile is private."}
            </p>
          )}
        </div>
      </section>

      {editing && p.isSelf && (
        <EditProfile profile={p} onDone={(msg) => { setEditing(false); setNotice(msg); void load(); }} />
      )}

      {!restricted && !degraded && (
        <>
          {/* Overview — Duolingo stat grid */}
          <section className={`${card} ${rise} mt-4 p-5 sm:p-6`} style={{ animationDelay: "60ms" }}>
            <h2 className="text-sm font-extrabold uppercase tracking-[0.14em] text-ink-400">Overview</h2>
            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat icon={<Flame className="h-5 w-5 text-orange-500" />} value={`${p.stats.streak}`}
                label="day streak" />
              <Stat icon={<Zap className="h-5 w-5 text-amber-500" />} value={p.stats.xp.toLocaleString()}
                label={`coins · Level ${level.level}`} />
              <Stat icon={<Target className="h-5 w-5 text-brand-600" />}
                value={accuracy === null ? "—" : `${accuracy}%`} label="accuracy" />
              <Stat icon={<Trophy className="h-5 w-5 text-yellow-500" />} value={`${badges.length}`}
                label="badges earned" />
            </div>
            <div className="mt-4">
              <div className="flex justify-between text-xs font-bold text-ink-500">
                <span>Level {level.level}</span>
                <span>{level.into} / {level.needed} coins to Level {level.level + 1}</span>
              </div>
              <div className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-ink-100">
                <div className="h-full rounded-full bg-gradient-to-r from-teal-500 to-brand-600 transition-[width] duration-700 ease-out"
                  style={{ width: `${Math.round(level.fraction * 100)}%` }} />
              </div>
            </div>
            {/* Weekly activity */}
            <div className="mt-6">
              <p className="text-xs font-extrabold uppercase tracking-[0.14em] text-ink-400">This week</p>
              <div className="mt-3 flex h-24 items-end gap-2">
                {bars.map((b) => (
                  <div key={b.date} className="flex flex-1 flex-col items-center gap-1.5"
                    title={`${b.date}: ${b.xp} coins, ${b.questions} questions`}>
                    <div className={`w-full rounded-t-lg transition-[height] duration-700 ease-out ${
                      b.xp > 0 ? "bg-gradient-to-t from-brand-600 to-teal-400" : "bg-ink-100"}`}
                      style={{ height: `${b.heightPct}%` }} />
                    <span className="text-[11px] font-bold text-ink-400">{b.label}</span>
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* Subjects — LinkedIn skills, earned not claimed */}
          {p.subjects.length > 0 && (
            <section className={`${card} ${rise} mt-4 p-5 sm:p-6`} style={{ animationDelay: "120ms" }}>
              <h2 className="flex items-center gap-2 text-lg font-extrabold text-ink-900">
                <Sparkles className="h-5 w-5 text-brand-600" /> Subjects
              </h2>
              <div className="mt-3 flex flex-wrap gap-2">
                {p.subjects.map((s) => (
                  <span key={s.subject} className="rounded-full bg-brand-50 px-3.5 py-1.5 text-sm font-bold text-brand-800">
                    {s.subject} <span className="text-brand-400">· {s.count}</span>
                  </span>
                ))}
              </div>
              <p className="mt-3 text-xs text-ink-400">From real guides made — not self-claimed.</p>
            </section>
          )}

          {/* Achievements wall */}
          <section className={`${card} ${rise} mt-4 p-5 sm:p-6`} style={{ animationDelay: "180ms" }}>
            <h2 className="flex items-center gap-2 text-lg font-extrabold text-ink-900">
              <Trophy className="h-5 w-5 text-yellow-500" /> Achievements
            </h2>
            {badges.length === 0 ? (
              <p className="mt-3 text-sm text-ink-500">
                No badges yet — answer questions, keep a streak, and they land here.
              </p>
            ) : (
              <div className="mt-4 grid grid-cols-3 gap-3 sm:grid-cols-4">
                {badges.map(({ def }) => (
                  <div key={def.id} title={def.description}
                    className="group rounded-2xl bg-gradient-to-b from-amber-50 to-white p-3 text-center ring-1 ring-amber-100 transition duration-300 hover:-translate-y-0.5 hover:shadow-md">
                    <def.icon className="mx-auto h-7 w-7 text-amber-500 transition-transform duration-300 group-hover:scale-110" />
                    <p className="mt-1.5 text-xs font-extrabold leading-tight text-ink-900">{def.title}</p>
                    <p className="text-[10px] font-bold uppercase tracking-wide text-amber-600">{def.tier}</p>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Featured — published work only */}
          <section className={`${card} ${rise} mt-4 p-5 sm:p-6`} style={{ animationDelay: "240ms" }}>
            <h2 className="flex items-center gap-2 text-lg font-extrabold text-ink-900">
              <BookOpen className="h-5 w-5 text-brand-600" /> Featured
            </h2>
            {p.featured.length === 0 ? (
              <p className="mt-3 text-sm text-ink-500">
                Nothing published yet. Publish a guide or game and it shows up here.
              </p>
            ) : (
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                {p.featured.map((g) => (
                  <Link key={g.id} href="/browse"
                    className="group overflow-hidden rounded-2xl ring-1 ring-ink-100 transition duration-300 hover:-translate-y-0.5 hover:shadow-lg">
                    {g.cover ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={g.cover} alt="" className="h-28 w-full object-cover transition duration-500 group-hover:scale-[1.03]" />
                    ) : (
                      <div className="flex h-28 items-center justify-center bg-gradient-to-br from-teal-500 to-brand-600 text-white">
                        {g.kind === "game" ? <Swords className="h-8 w-8" /> : <BookOpen className="h-8 w-8" />}
                      </div>
                    )}
                    <div className="p-3.5">
                      <p className="font-bold leading-snug text-ink-900">{g.topic}</p>
                      <p className="mt-0.5 text-xs font-semibold text-ink-400">
                        {g.kind === "game" ? "Battle Arena game" : "Study guide"}
                        {g.subject ? ` · ${g.subject}` : ""}
                      </p>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </section>

          {/* Arena + study record */}
          <section className={`${card} ${rise} mt-4 p-5 sm:p-6`} style={{ animationDelay: "300ms" }}>
            <h2 className="flex items-center gap-2 text-lg font-extrabold text-ink-900">
              <Swords className="h-5 w-5 text-red-500" /> Study record
            </h2>
            <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-3">
              <Record label="Arena games" value={p.stats.arenaGames} />
              <Record label="Questions correct" value={p.stats.questionsCorrect} />
              <Record label="Concepts mastered" value={p.stats.conceptsMastered} />
              <Record label="Guides created" value={p.stats.guidesCreated} />
              <Record label="Daily goals met" value={p.questsCompleted} />
              <Record label="Study days" value={p.stats.studyDays} />
            </dl>
          </section>
        </>
      )}

      <p className="mt-6 flex items-center justify-center gap-1.5 text-center text-xs text-ink-400">
        <Shield className="h-3.5 w-3.5" />
        StudySMART profiles never show email, address or phone.
        <Heart className="h-3.5 w-3.5 text-red-400" /> Be kind.
      </p>
    </div>
  );
}

function Stat({ icon, value, label }: { icon: React.ReactNode; value: string; label: string }) {
  return (
    <div className="rounded-2xl bg-ink-50/70 p-3.5 transition duration-300 hover:bg-brand-50">
      {icon}
      <p className="mt-1.5 text-2xl font-extrabold tracking-tight text-ink-900">{value}</p>
      <p className="text-xs font-bold text-ink-500">{label}</p>
    </div>
  );
}

function Record({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <dt className="font-semibold text-ink-500">{label}</dt>
      <dd className="text-xl font-extrabold text-ink-900">{value.toLocaleString()}</dd>
    </div>
  );
}

function EditProfile({ profile, onDone }: { profile: PublicProfileData; onDone: (msg: string) => void }) {
  const [headline, setHeadline] = useState(profile.headline ?? "");
  const [bio, setBio] = useState(profile.bio ?? "");
  const [grade, setGrade] = useState(profile.gradeLabel ?? "");
  const [school, setSchool] = useState(profile.schoolLabel ?? "");
  const [cover, setCover] = useState(profile.coverStyle);
  const [visibility, setVisibility] = useState<ProfileVisibility>(profile.visibility);
  const [showGrade, setShowGrade] = useState(profile.showGrade);
  const [showSchool, setShowSchool] = useState(profile.showSchool);
  const [saving, setSaving] = useState(false);
  const input = "w-full rounded-xl border border-ink-200 px-3.5 py-2.5 text-sm outline-none transition focus:border-brand-400 focus:ring-2 focus:ring-brand-100";

  async function save() {
    const sb = getSupabase();
    if (!sb) return;
    setSaving(true);
    const h = sanitizeProfileText(headline, 120);
    const b = sanitizeProfileText(bio, 500);
    const { data, error } = await sb.rpc("update_my_profile", {
      p_headline: h.text, p_bio: b.text,
      p_grade_label: grade.trim().slice(0, 40),
      p_school_label: school.trim().slice(0, 80),
      p_cover_style: cover, p_visibility: visibility,
      p_show_grade: showGrade, p_show_school: showSchool,
    });
    setSaving(false);
    if (error || data !== true) {
      onDone("Couldn't save yet — full profiles are still switching on.");
      return;
    }
    onDone(h.removed || b.removed
      ? "Saved. We removed contact details (email/phone/links) to keep you safe."
      : "Profile saved.");
  }

  return (
    <section className={`${card} ${rise} mt-4 p-5 sm:p-6`}>
      <h2 className="text-lg font-extrabold text-ink-900">Edit profile</h2>
      <div className="mt-4 space-y-4">
        <label className="block">
          <span className="text-sm font-bold text-ink-700">Headline</span>
          <input className={input} value={headline} maxLength={120}
            onChange={(e) => setHeadline(e.target.value)}
            placeholder="e.g. Biology lover · Arena boss-fighter" />
        </label>
        <label className="block">
          <span className="text-sm font-bold text-ink-700">About</span>
          <textarea className={input} value={bio} maxLength={500} rows={3}
            onChange={(e) => setBio(e.target.value)}
            placeholder="What you're learning, what you're proud of…" />
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block">
            <span className="text-sm font-bold text-ink-700">Grade (optional)</span>
            <input className={input} value={grade} maxLength={40}
              onChange={(e) => setGrade(e.target.value)} placeholder="e.g. 8th grade" />
          </label>
          <label className="block">
            <span className="text-sm font-bold text-ink-700">School (optional)</span>
            <input className={input} value={school} maxLength={80}
              onChange={(e) => setSchool(e.target.value)} placeholder="Only shown if you turn it on below" />
          </label>
        </div>
        <div>
          <span className="text-sm font-bold text-ink-700">Cover</span>
          <div className="mt-2 flex gap-2">
            {Object.entries(COVER_STYLES).map(([name, grad]) => (
              <button key={name} onClick={() => setCover(name)} aria-label={`${name} cover`}
                className={`h-10 flex-1 rounded-xl transition duration-300 hover:scale-[1.03] ${
                  cover === name ? "ring-2 ring-brand-500 ring-offset-2" : ""}`}
                style={{ background: grad }} />
            ))}
          </div>
        </div>
        <fieldset>
          <legend className="flex items-center gap-1.5 text-sm font-bold text-ink-700">
            <Globe className="h-4 w-4" /> Who can see my profile?
          </legend>
          <div className="mt-2 grid grid-cols-3 gap-2">
            {([["public", "Everyone"], ["friends", "Friends"], ["private", "Only me"]] as const).map(([v, label]) => (
              <button key={v} onClick={() => setVisibility(v)}
                className={`rounded-xl px-3 py-2.5 text-sm font-bold transition ${
                  visibility === v ? "bg-brand-600 text-white shadow" : "bg-ink-50 text-ink-700 hover:bg-ink-100"}`}>
                {label}
              </button>
            ))}
          </div>
        </fieldset>
        <div className="space-y-2">
          {([["Show my grade", showGrade, setShowGrade], ["Show my school", showSchool, setShowSchool]] as const).map(
            ([label, val, set]) => (
              <button key={label} onClick={() => set(!val)}
                className="flex w-full items-center justify-between rounded-xl bg-ink-50 px-4 py-3 text-sm font-bold text-ink-800">
                {label}
                <span className={`flex h-6 w-11 items-center rounded-full p-0.5 transition-colors duration-300 ${val ? "bg-brand-600" : "bg-ink-200"}`}>
                  <span className={`h-5 w-5 rounded-full bg-white shadow transition-transform duration-300 ${val ? "translate-x-5" : ""}`} />
                </span>
              </button>
            ))}
        </div>
        <button onClick={save} disabled={saving}
          className="btn-primary inline-flex items-center gap-1.5 px-6 py-2.5 disabled:opacity-50">
          <Check className="h-4 w-4" /> {saving ? "Saving…" : "Save profile"}
        </button>
      </div>
    </section>
  );
}
