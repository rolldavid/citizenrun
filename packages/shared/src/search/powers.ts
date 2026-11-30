export const POWER_MIN_SCORE = 0.3; // D-292
export const POWER_WITHIN_BEST = 0.25; // D-292
export const POWER_FIRST_SCORE = 0.45; // D-292
// L-search-power-sql: float8 scores are compared with a tolerance, so that 0.55 - 0.25, which is
// 0.30000000000000004 in binary floating point, still keeps a score of exactly 0.30.
export const SCORE_EPSILON = 1e-9;

export type PowerScore = { powerId: string; score: number };

/** Powers kept for stage two: score >= 0.30 and within 0.25 of the best (D-292); best first, ties by power id; [] for no input. */
export function keptPowers(scores: readonly PowerScore[]): PowerScore[] {
  if (scores.length === 0) {
    return [];
  }
  const best = Math.max(...scores.map((row) => row.score));
  return scores
    .filter(
      (row) =>
        row.score >= POWER_MIN_SCORE - SCORE_EPSILON &&
        best - row.score <= POWER_WITHIN_BEST + SCORE_EPSILON,
    )
    .map((row) => ({ powerId: row.powerId, score: row.score }))
    .sort((a, b) => {
      if (a.score !== b.score) {
        return b.score - a.score;
      }
      if (a.powerId === b.powerId) {
        return 0;
      }
      return a.powerId < b.powerId ? -1 : 1;
    });
}
