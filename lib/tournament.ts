/**
 * Class Tournament Bracket (Batch 4, B3) — pure logic.
 *
 * Single-elimination bracket for 8–32 players. Seeding is standard:
 * seed 1 meets the lowest seed in round 1, and so on. Byes go to the
 * top seeds when the player count is not a power of two. Advancing a
 * winner is explicit — the bracket never invents a result.
 */

export type BracketPlayer = { id: string; name: string; seed: number };

export type BracketMatch = {
  id: string;
  round: number;
  /** 0-based index within the round. */
  index: number;
  player1: BracketPlayer | null;
  player2: BracketPlayer | null;
  winnerId: string | null;
  /** True when the match is decided by a bye (player 2 absent). */
  bye: boolean;
};

export type Bracket = {
  rounds: number;
  matches: BracketMatch[];
  championId: string | null;
};

function nextPowerOfTwo(n: number): number {
  let p = 1;
  while (p < n) p *= 2;
  return p;
}

/** Seed order for round 1 of a bracket of `size` players:
 *  standard pairing (1 vs size, 2 vs size-1, …). */
export function seedPairings(size: number): Array<[number, number]> {
  const pairs: Array<[number, number]> = [];
  for (let i = 1; i <= size / 2; i++) pairs.push([i, size + 1 - i]);
  return pairs;
}

/** Build a bracket. Players are seeded by their order in the array
 *  (first = seed 1). Throws when fewer than 8 or more than 32. */
export function buildBracket(players: Array<{ id: string; name: string }>): Bracket {
  if (players.length < 8) throw new Error("A tournament needs at least 8 players.");
  if (players.length > 32) throw new Error("A tournament supports at most 32 players.");
  const size = nextPowerOfTwo(players.length);
  const rounds = Math.log2(size);
  const seeded: BracketPlayer[] = players.map((p, i) => ({ ...p, seed: i + 1 }));
  // Byes: the top seeds skip round 1 when the field is not full.
  const byes = size - players.length;
  const byeSeeds = new Set<number>();
  for (let s = 1; s <= byes; s++) byeSeeds.add(s);

  const matches: BracketMatch[] = [];
  const pairings = seedPairings(size);
  pairings.forEach(([s1, s2], i) => {
    const p1 = seeded.find((p) => p.seed === s1) ?? null;
    const p2 = seeded.find((p) => p.seed === s2) ?? null;
    const isBye = (p1 !== null && p2 === null) || (p1 === null && p2 !== null);
    const winner = isBye ? (p1 ?? p2)?.id ?? null : null;
    matches.push({
      id: `r1-m${i + 1}`,
      round: 1,
      index: i,
      player1: p1,
      player2: p2,
      winnerId: winner,
      bye: isBye,
    });
  });
  // Later rounds start empty; winners feed in as they are recorded.
  for (let round = 2; round <= rounds; round++) {
    const count = size / 2 ** round;
    for (let i = 0; i < count; i++) {
      matches.push({
        id: `r${round}-m${i + 1}`,
        round,
        index: i,
        player1: null,
        player2: null,
        winnerId: null,
        bye: false,
      });
    }
  }
  return { rounds, matches, championId: null };
}

/** Record a winner and advance them into the next round (or crown
 *  them champion in the final). Returns a new bracket; the input is
 *  never mutated. Throws on an unknown match, a player not in the
 *  match, or a match whose players are not set yet. */
export function advanceWinner(bracket: Bracket, matchId: string, winnerId: string): Bracket {
  const match = bracket.matches.find((m) => m.id === matchId);
  if (!match) throw new Error(`No match ${matchId} in this bracket.`);
  if (match.winnerId) throw new Error("That match already has a winner.");
  if (match.player1?.id !== winnerId && match.player2?.id !== winnerId) {
    throw new Error("The winner must be one of the match's players.");
  }
  const matches = bracket.matches.map((m) => (m.id === matchId ? { ...m, winnerId } : m));
  let championId: string | null = bracket.championId;
  if (match.round === bracket.rounds) {
    championId = winnerId;
  } else {
    const next = matches.find(
      (m) => m.round === match.round + 1 && m.index === Math.floor(match.index / 2)
    );
    if (next) {
      const slot = match.index % 2 === 0 ? "player1" : "player2";
      const updated = { ...next, [slot]: match.player1?.id === winnerId ? match.player1 : match.player2 };
      matches.splice(matches.indexOf(next), 1, updated);
    }
  }
  return { ...bracket, matches, championId };
}

/** Matches still waiting for a result, in play order. */
export function pendingMatches(bracket: Bracket): BracketMatch[] {
  return bracket.matches.filter(
    (m) => !m.winnerId && m.player1 !== null && m.player2 !== null
  );
}
