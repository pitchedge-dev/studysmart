"use client";
import { useEffect, useState } from "react";
import { COINS_CHANGED_EVENT, loadLocalWallet, loadWallet } from "./coinWallet";
import { unifiedSpendableCoins, type CoinWalletState } from "./petStore";
import { loadShop } from "./shopStore";

/**
 * Wave 118 — the one coin balance every display reads.
 * Spendable = Arena wallet + study coins earned − all spends
 * (shop + legacy mascot shop). Re-reads on every wallet write
 * (COINS_CHANGED_EVENT) and when study coins change, so header,
 * pet card, habitat and shop can never disagree (200 vs 650 bug).
 */
export function useCoinBalance(userId: string | null | undefined, studyCoinsEarned: number): number {
  const [wallet, setWallet] = useState<CoinWalletState | null>(null);
  const [legacySpent, setLegacySpent] = useState(0);
  useEffect(() => {
    if (!userId) { setWallet(null); setLegacySpent(0); return; }
    let cancelled = false;
    const readLocal = () => {
      if (cancelled) return;
      setWallet(loadLocalWallet(userId));
      setLegacySpent(loadShop(userId).spentXp);
    };
    readLocal();
    loadWallet(userId).then(({ state }) => { if (!cancelled) { setWallet(state); setLegacySpent(loadShop(userId).spentXp); } }).catch(() => {});
    window.addEventListener(COINS_CHANGED_EVENT, readLocal);
    return () => { cancelled = true; window.removeEventListener(COINS_CHANGED_EVENT, readLocal); };
  }, [userId]);
  if (!userId || !wallet) return Math.max(0, Math.floor(studyCoinsEarned || 0));
  return unifiedSpendableCoins(wallet, studyCoinsEarned, legacySpent);
}
