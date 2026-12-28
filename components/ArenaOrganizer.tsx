"use client";

/**
 * Wave 57 — one-page Battle Arena organizer (Gimkit/Blooket/Kahoot
 * research, hidden_files/arena-research-2026-12-26.md). Replaces the
 * endless scroll: a popping hero with Generate above the fold, then
 * four tabs. Game Modes are grouped by level/type with what each mode
 * actually does between questions (the depth), not just names.
 */
import {
  Coins,
  Crown,
  Flame,
  Gamepad2,
  Heart,
  Layers,
  Play,
  Sparkles,
  Swords,
  Timer,
  Trophy,
  Users,
  Zap,
} from "lucide-react";
import {
  ARENA_GAME_TYPES,
  arenaGameType,
  arenaGameTypeGroups,
  type ArenaGameTypeId,
} from "@/lib/arenaGameTypes";

export type ArenaTab = "generate" | "modes" | "join" | "boards";
export type ArenaModePick =
  | "trivia"
  | "flashcards"
  | "matching"
  | "blitz"
  | "spot-the-lie"
  | "realm"
  | "boss"
  | "royale"
  | "infinite"
  | "two-player"
  | "multiplayer"
  | "bounty"
  | "relay"
  | "tournament";

const TABS: Array<{ id: ArenaTab; label: string }> = [
  { id: "generate", label: "⚡ Generate" },
  { id: "modes", label: "🎮 Game Modes" },
  { id: "join", label: "👥 Join & Friends" },
  { id: "boards", label: "🏆 My Games & Boards" },
];

type ModeCard = {
  id: ArenaModePick;
  name: string;
  how: string;
  depth: string;
  gradient: string;
  icon: React.ReactNode;
};
const GROUPS: Array<{ level: string; title: string; cards: ModeCard[] }> = [
  {
    level: "Level 1",
    title: "Start here — learn the material",
    cards: [
      { id: "trivia", name: "Trivia Battle", how: "Answer questions, earn points for speed + streaks, earn Arena Coins and spend them in the shop.", depth: "Coin economy: multipliers, streak insurance, time bank, 50/50", gradient: "from-indigo-500 to-violet-600", icon: <Gamepad2 className="h-5 w-5" /> },
      { id: "flashcards", name: "Flashcards", how: "Flip cards built from your material and mark what you know.", depth: "Known/unknown tracking feeds your review queue", gradient: "from-sky-500 to-cyan-600", icon: <Layers className="h-5 w-5" /> },
      { id: "matching", name: "Matching", how: "Pair every term with its meaning against the clock.", depth: "Mistakes cost points — clean runs score highest", gradient: "from-teal-500 to-emerald-600", icon: <Sparkles className="h-5 w-5" /> },
    ],
  },
  {
    level: "Level 2",
    title: "Speed & streaks — pressure on",
    cards: [
      { id: "blitz", name: "60-Second Blitz", how: "Rapid-fire: as many correct answers as you can in 60 seconds.", depth: "Streak flames + combo bonuses reward hot runs", gradient: "from-amber-500 to-orange-600", icon: <Zap className="h-5 w-5" /> },
      { id: "spot-the-lie", name: "Spot the Lie", how: "Five statements from your material — one is a lie. Find it.", depth: "The lie is built from a real misconception, not random", gradient: "from-fuchsia-500 to-pink-600", icon: <Flame className="h-5 w-5" /> },
    ],
  },
  {
    level: "Level 3",
    title: "Worlds & bosses — full games",
    cards: [
      { id: "realm", name: "Realm Worlds", how: "Pick a realm and play your questions inside its world — shops, power-up tiles, win conditions.", depth: "Each realm has its own currency, upgrades and sabotage", gradient: "from-violet-600 to-purple-800", icon: <Crown className="h-5 w-5" /> },
      { id: "boss", name: "Boss Battle", how: "Fight a boss with real HP. Correct answers damage it; misses let it hit you.", depth: "Boss / Elite / Final Boss tiers, streak-scaled damage", gradient: "from-rose-500 to-red-700", icon: <Swords className="h-5 w-5" /> },
      { id: "royale", name: "Endless Royale", how: "3 hearts each, wrong answers cost a heart, last one standing wins.", depth: "Elimination, spectating and cheering; solo vs AI or live room", gradient: "from-red-500 to-amber-600", icon: <Heart className="h-5 w-5" /> },
    ],
  },
  {
    level: "Multiplayer",
    title: "Friends & class — play together",
    cards: [
      { id: "two-player", name: "2 Players — Pass & Play", how: "Two players, ONE device: Player 1 answers, pass it to Player 2, alternate every question. Highest score wins.", depth: "Freeze power-ups, final-round wager, sudden-death tiebreak", gradient: "from-blue-500 to-indigo-600", icon: <Users className="h-5 w-5" /> },
      { id: "multiplayer", name: "Live Room", how: "Host a room, share the battle code or QR — everyone joins and plays the same game live.", depth: "Same questions, same answer choices, same order on every screen", gradient: "from-cyan-500 to-blue-700", icon: <Users className="h-5 w-5" /> },
      { id: "bounty", name: "Bounty Hunter", how: "The top scorer holds a bounty — beat them next round to steal it.", depth: "Double bonus points for taking the bounty down", gradient: "from-yellow-500 to-amber-700", icon: <Coins className="h-5 w-5" /> },
      { id: "relay", name: "Co-Op Relay", how: "One team, one shared score — pass the device to whoever's turn it is.", depth: "Team streaks; nobody can carry alone", gradient: "from-green-500 to-teal-700", icon: <Users className="h-5 w-5" /> },
      { id: "tournament", name: "Class Tournament", how: "Bracket play for the whole class, plus the Weekend Cup.", depth: "Seeds, rounds and a champion — boards in My Games", gradient: "from-amber-400 to-yellow-600", icon: <Trophy className="h-5 w-5" /> },
    ],
  },
];

export default function ArenaOrganizer({
  tab,
  onTab,
  topic,
  onTopic,
  questionCount,
  canGenerate,
  onGenerate,
  onPickMode,
  gameType,
  onGameType,
  onJoin,
}: {
  tab: ArenaTab;
  onTab: (t: ArenaTab) => void;
  topic: string;
  onTopic: (v: string) => void;
  questionCount: number;
  canGenerate: boolean;
  onGenerate: () => void;
  onPickMode: (m: ArenaModePick) => void;
  gameType: ArenaGameTypeId;
  onGameType: (t: ArenaGameTypeId) => void;
  /** Wave 97: Join is the first, prominent thing on the Arena. */
  onJoin: () => void;
}) {
  const chosenType = arenaGameType(gameType);
  return (
    <div className="mt-4 space-y-4">
      {/* Tabs — one page, no endless scroll. */}
      <div role="tablist" aria-label="Battle Arena sections" className="chip-rail mt-4">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            type="button"
            onClick={() => onTab(t.id)}
            className={`shrink-0 rounded-full px-4 py-2 text-sm font-extrabold transition ${
              tab === t.id
                ? "bg-gradient-to-b from-brand-500 to-brand-600 text-white shadow-glow"
                : "bg-ink-100 text-ink-700 hover:bg-ink-200"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "generate" && (<>
      {/* Wave 97 (Aarav Dec 27): JOIN first and prominent, then
          scroll to Generate with every game type as a card. */}
      <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-cyan-600 via-blue-600 to-indigo-700 p-5 text-white shadow-glow sm:p-6">
        <div aria-hidden className="pointer-events-none absolute right-3 top-3 select-none text-5xl opacity-25 sm:text-6xl">👥</div>
        <p className="text-xs font-black uppercase tracking-[0.2em] text-white/80">Live rooms · battle codes · QR join</p>
        <h3 className="mt-1 text-2xl font-black tracking-tight sm:text-3xl">Join Battle Arena</h3>
        <p className="mt-1 max-w-xl pr-14 text-sm text-white/85">
          Someone already hosting? Enter their battle code or scan their QR
          and you are in the same game, live, on your own screen.
        </p>
        <button
          type="button"
          onClick={onJoin}
          className="mt-4 inline-flex items-center justify-center gap-2 rounded-2xl bg-white px-6 py-3 text-base font-black text-blue-700 shadow-lg transition hover:bg-blue-50"
        >
          <Users className="h-5 w-5" /> Join a game →
        </button>
      </div>
      {/* Generate: type cards are primary; dropdown is the quick picker. */}
      <div className="arena-hero relative overflow-hidden rounded-3xl bg-gradient-to-br from-indigo-600 via-violet-600 to-fuchsia-600 p-5 text-white shadow-glow sm:p-6">
        <div aria-hidden className="pointer-events-none absolute right-3 top-3 select-none text-5xl opacity-25 sm:text-6xl">⚔</div>
        <p className="text-xs font-black uppercase tracking-[0.2em] text-white/80">
          Battle Arena · {questionCount} questions · coins, shops, bosses &amp; live rooms
        </p>
        <h3 className="mt-1 text-2xl font-black tracking-tight sm:text-3xl">
          Generate a Battle Arena
        </h3>
        <p className="mt-1 max-w-xl pr-14 text-sm text-white/85">
          Type any topic or paste your notes. You get a full game — speed
          points, streak flames, an Arena Coin shop, power-ups — built only
          from your material.
        </p>
        {/* Wave 86 (Aarav): ONE dropdown holds every game type.
            Pick a type + topic -> generated game ideas -> pick one
            -> the full game, full screen. */}
        <label className="mt-4 block text-left">
          <span className="text-sm font-black">What type of game do you want to be generated?</span>
          <select
            value={gameType}
            onChange={(e) => onGameType(e.target.value as ArenaGameTypeId)}
            aria-label="What type of game do you want to be generated?"
            className="mt-1.5 w-full rounded-2xl border-0 bg-white/95 px-4 py-3 text-base font-bold text-ink-900 focus:outline-none focus:ring-4 focus:ring-white/40"
          >
            {arenaGameTypeGroups().map((g) => ({ ...g, types: g.types.filter((x) => x.id !== "infinite") })).filter((g) => g.types.length).map((g) => (
              <optgroup key={g.group} label={g.group}>
                {g.types.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </optgroup>
            ))}
          </select>
          <span className="mt-1.5 block text-sm text-white/85">{chosenType.desc}</span>
        </label>
        <a href="/arena-options" className="mt-3 inline-flex min-h-11 items-center gap-1.5 rounded-full bg-white/15 px-4 py-2 text-sm font-extrabold text-white ring-1 ring-inset ring-white/40 transition hover:bg-white/25">
          More about your options →
        </a>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <input
            value={topic}
            onChange={(e) => onTopic(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && canGenerate) onGenerate();
            }}
            placeholder="e.g. Photosynthesis, fractions, the French Revolution…"
            aria-label="Battle Arena topic"
            className="min-w-0 flex-1 rounded-2xl border-0 bg-white/95 px-4 py-3 text-base font-semibold text-ink-900 placeholder:font-normal placeholder:text-ink-400 focus:outline-none focus:ring-4 focus:ring-white/40"
          />
          <button
            type="button"
            onClick={onGenerate}
            disabled={!canGenerate}
            className="inline-flex items-center justify-center gap-2 rounded-2xl bg-amber-400 px-6 py-3 text-base font-black text-amber-950 shadow-lg transition hover:bg-amber-300 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Play className="h-5 w-5" /> Generate game ideas
          </button>
        </div>
        {!canGenerate && (
          <p className="mt-2 text-xs font-semibold text-white/75">
            Type a topic above (or add files/notes in the Generate tab), then generate ideas for your {chosenType.name} game.
          </p>
        )}
      </div>

      <section aria-label="Generate a Battle Arena — pick a game type">
        <h4 className="text-base font-extrabold tracking-tight">Pick a game type</h4>
        <p className="text-sm text-ink-500">Tap one and you go to its generation screen — your topic, level and options, then three game options to choose from.</p>
        <div className="mt-2 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {ARENA_GAME_TYPES.filter((t) => t.id !== "infinite").map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => onPickMode(t.id as ArenaModePick)}
              aria-label={`Generate this one: ${t.name}`}
              className={`group rounded-2xl border bg-white p-3.5 text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-md ${gameType === t.id ? "border-brand-400 ring-2 ring-brand-200" : "border-ink-100"}`}
            >
              <span className="text-[11px] font-black uppercase tracking-widest text-brand-600">{t.group}</span>
              <span className="mt-1 block text-sm font-extrabold tracking-tight">{t.name}</span>
              <span className="mt-0.5 block text-xs leading-relaxed text-ink-500">{t.desc}</span>
              <span className="mt-2 block text-xs font-black text-brand-600 group-hover:underline">
                Generate this one →
              </span>
            </button>
          ))}
        </div>
      </section>

      </>)}
      {tab === "modes" && (
        <div className="mt-3 space-y-5">
          {GROUPS.map((g) => (
            <section key={g.level} aria-label={`${g.level}: ${g.title}`}>
              <p className="text-xs font-black uppercase tracking-widest text-brand-600">{g.level}</p>
              <h4 className="text-base font-extrabold tracking-tight">{g.title}</h4>
              <div className="mt-2 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {g.cards.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => onPickMode(c.id)}
                    className="group rounded-2xl border border-ink-100 bg-white p-3.5 text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-md"
                  >
                    <span className={`inline-flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br ${c.gradient} text-white shadow-glow`}>
                      {c.icon}
                    </span>
                    <span className="mt-2 block text-sm font-extrabold tracking-tight">{c.name}</span>
                    <span className="mt-0.5 block text-xs leading-relaxed text-ink-500">{c.how}</span>
                    <span className="mt-2 block rounded-lg bg-ink-50 px-2 py-1 text-[11px] font-bold text-ink-600">
                      Depth: {c.depth}
                    </span>
                    <span className="mt-2 block text-xs font-black text-brand-600 group-hover:underline">
                      Play this →
                    </span>
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
