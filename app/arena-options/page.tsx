import type { Metadata } from "next";
import { ARENA_GAME_TYPES, arenaGameTypeGroups } from "@/lib/arenaGameTypes";
import { arenaTypePipeline } from "@/lib/arenaTypePipelines";

// Wave 115 — unlisted descriptive page (Aarav): reached only from
// the "More about your options" button under the game-type
// dropdown in Battle Arena. Not in nav, footer, or sitemap.
export const metadata: Metadata = {
  title: "Battle Arena options — StudySMART",
  robots: { index: false, follow: false },
};

export default function ArenaOptionsPage() {
  const types = ARENA_GAME_TYPES.filter((t) => t.id !== "infinite");
  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-10 sm:px-6">
      <a href="/?section=arena" className="text-sm font-extrabold text-brand-700 hover:underline">← Back to Battle Arena</a>
      <h1 className="mt-4 text-3xl font-extrabold tracking-tight text-ink-900 sm:text-4xl">Your Battle Arena options, explained</h1>
      <p className="mt-3 text-base leading-relaxed text-ink-500">
        Every game is built fresh from your topic or notes — nothing pre-made. Pick a game
        type in the dropdown, add your topic, choose how many questions (any number up to
        100), and you get three game ideas of that type to choose from. The one you pick is
        built in full and opens full screen. Coins you earn bank into your one coin balance
        for your pet&apos;s shop.
      </p>
      <section aria-label="How generation works" className="mt-8 rounded-3xl border border-ink-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="text-lg font-extrabold tracking-tight text-ink-900">How it works</h2>
        <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm leading-relaxed text-ink-600">
          <li><strong>Join first:</strong> if someone is already hosting, enter their battle code or scan their QR at the top of Battle Arena — you join the same live game on your own screen.</li>
          <li><strong>Or generate:</strong> choose a game type below, type a topic or paste your notes, and set the question count and the type&apos;s own options.</li>
          <li><strong>Pick one of three:</strong> the AI builds three different game ideas of exactly that type from your material.</li>
          <li><strong>Play full screen:</strong> speed points, streaks, coins and power-ups, with every question you asked for.</li>
        </ol>
      </section>
      {arenaGameTypeGroups().map((g) => {
        const inGroup = types.filter((t) => t.group === g.group);
        if (!inGroup.length) return null;
        return (
          <section key={g.group} aria-label={g.group} className="mt-10">
            <h2 className="text-xs font-black uppercase tracking-[0.16em] text-brand-600">{g.group}</h2>
            <div className="mt-3 space-y-3">
              {inGroup.map((t) => (
                <article key={t.id} className="rounded-3xl border border-ink-100 bg-white p-5 shadow-sm">
                  <h3 className="text-base font-extrabold tracking-tight text-ink-900">{t.name}</h3>
                  <p className="mt-1 text-sm leading-relaxed text-ink-500">{t.desc}</p>
                  <p className="mt-2 text-sm font-bold text-ink-700">Players: {t.playerMode}</p>
                  {arenaTypePipeline(t.id).options.length > 0 && (
                    <ul className="mt-2 space-y-1 text-sm text-ink-600">
                      {arenaTypePipeline(t.id).options.map((o) => (
                        <li key={o.key}><strong>{o.label}</strong> {o.choices.join(" · ")}</li>
                      ))}
                    </ul>
                  )}
                </article>
              ))}
            </div>
          </section>
        );
      })}
      <a href="/?section=arena" className="btn-primary mt-10 inline-flex">Generate a Battle Arena →</a>
    </main>
  );
}
