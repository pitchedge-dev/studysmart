/** Wave 85 — two-player pass-and-play on one device (idea 9). */
export function isPassAndPlay(mode: string): boolean {
  return mode === "2 Player Local";
}
/** Shared lives must not end a 2P game early: one player's misses
 * would steal the other player's remaining turns. In pass-and-play
 * both players answer every round; score (then sudden death) decides. */
export function livesApply(mode: string): boolean {
  return !isPassAndPlay(mode);
}
export function nextPlayerIndex(turn: number, playerCount: number): number {
  return playerCount > 0 ? (turn + 1) % playerCount : 0;
}
export function passPrompt(turn: number, playerCount: number): string {
  return `Pass the device to Player ${nextPlayerIndex(turn, playerCount) + 1} →`;
}
/** Turns each player gets; odd counts give Player 1 one extra. */
export function turnsEach(questionCount: number): [number, number] {
  return [Math.ceil(questionCount / 2), Math.floor(questionCount / 2)];
}
