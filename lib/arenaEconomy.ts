/**
 * Wave 57 — Gimkit-style in-game economy for classic Arena play.
 * Correct answers earn Arena Coins (speed + streak scaled, multiplier
 * upgrades compound); wrong answers cost coins. Between questions the
 * player spends coins in the shop — investing early beats hoarding,
 * exactly the strategy layer that makes Gimkit deep. Pure + tested;
 * the component owns the state, this file owns the rules.
 */
export type ArenaShopItemId = "multiplier" | "insurance" | "time-bank" | "fifty";

export interface ArenaEconomyState {
  coins: number;
  /** 1 = base. Upgrades raise to 2, then 3 (max). */
  multiplierLevel: number;
  /** Streak Insurance armed: next wrong answer keeps the streak. */
  insuranceArmed: boolean;
  /** Banked extra seconds applied to the next question timer. */
  timeBankSeconds: number;
  coinsEarnedTotal: number;
  coinsSpentTotal: number;
}

export const freshEconomy = (): ArenaEconomyState => ({
  coins: 0,
  multiplierLevel: 1,
  insuranceArmed: false,
  timeBankSeconds: 0,
  coinsEarnedTotal: 0,
  coinsSpentTotal: 0,
});

export const MULTIPLIER_MAX = 3;
export const WRONG_ANSWER_COIN_COST = 5;

export function shopItemCost(
  id: ArenaShopItemId,
  state: ArenaEconomyState
): number | null {
  switch (id) {
    case "multiplier":
      if (state.multiplierLevel >= MULTIPLIER_MAX) return null;
      return state.multiplierLevel === 1 ? 60 : 140;
    case "insurance":
      return state.insuranceArmed ? null : 40;
    case "time-bank":
      return 30;
    case "fifty":
      return 35;
  }
}

export const SHOP_ITEMS: Array<{
  id: ArenaShopItemId;
  name: string;
  blurb: string;
}> = [
  {
    id: "multiplier",
    name: "Coin Multiplier",
    blurb: "Every correct answer earns ×2, then ×3 coins. Buy early — it compounds.",
  },
  {
    id: "insurance",
    name: "Streak Insurance",
    blurb: "Your next wrong answer keeps your streak (and costs no coins).",
  },
  {
    id: "time-bank",
    name: "Time Bank +10s",
    blurb: "Adds 10 seconds to the next question's timer.",
  },
  {
    id: "fifty",
    name: "50/50",
    blurb: "Removes two wrong options on the current question.",
  },
];

/** Coins for a correct answer: base 10, +speed (up to +10), +streak
 *  (up to +10), all multiplied by the upgrade level. */
export function coinsForCorrect(args: {
  speedFraction: number; // 0..1 of timer remaining
  streakAfter: number;
  multiplierLevel: number;
}): number {
  const speed = Math.round(10 * Math.min(1, Math.max(0, args.speedFraction)));
  const streak = Math.min(10, Math.max(0, (args.streakAfter - 1) * 2));
  return (10 + speed + streak) * Math.max(1, args.multiplierLevel);
}

export function applyCorrect(
  state: ArenaEconomyState,
  earned: number
): ArenaEconomyState {
  return {
    ...state,
    coins: state.coins + earned,
    coinsEarnedTotal: state.coinsEarnedTotal + earned,
  };
}

/** Wrong answer: costs coins (floor 0) unless insurance is armed, which
 *  is consumed and protects both coins and streak. Returns whether the
 *  streak survives. */
export function applyWrong(state: ArenaEconomyState): {
  state: ArenaEconomyState;
  streakProtected: boolean;
  coinsLost: number;
} {
  if (state.insuranceArmed) {
    return {
      state: { ...state, insuranceArmed: false },
      streakProtected: true,
      coinsLost: 0,
    };
  }
  const lost = Math.min(state.coins, WRONG_ANSWER_COIN_COST);
  return {
    state: { ...state, coins: state.coins - lost },
    streakProtected: false,
    coinsLost: lost,
  };
}

export function buyShopItem(
  state: ArenaEconomyState,
  id: ArenaShopItemId
): { ok: true; state: ArenaEconomyState } | { ok: false; error: string } {
  const cost = shopItemCost(id, state);
  if (cost === null) {
    return {
      ok: false,
      error:
        id === "multiplier"
          ? "Multiplier is already maxed at ×3."
          : "Streak Insurance is already armed.",
    };
  }
  if (state.coins < cost) {
    return { ok: false, error: `Needs ${cost} coins — you have ${state.coins}.` };
  }
  const spent: ArenaEconomyState = {
    ...state,
    coins: state.coins - cost,
    coinsSpentTotal: state.coinsSpentTotal + cost,
  };
  switch (id) {
    case "multiplier":
      spent.multiplierLevel = state.multiplierLevel + 1;
      break;
    case "insurance":
      spent.insuranceArmed = true;
      break;
    case "time-bank":
      spent.timeBankSeconds = state.timeBankSeconds + 10;
      break;
    case "fifty":
      break; // effect applied by the component to the current question
  }
  return { ok: true, state: spent };
}

/** Consume banked seconds when a new question timer starts. */
export function consumeTimeBank(state: ArenaEconomyState): {
  state: ArenaEconomyState;
  seconds: number;
} {
  return {
    state: { ...state, timeBankSeconds: 0 },
    seconds: state.timeBankSeconds,
  };
}
