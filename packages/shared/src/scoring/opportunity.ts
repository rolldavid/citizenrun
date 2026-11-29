/** Ease is a percentage (L-opportunity). */
const PERCENT = 100;

/** Opportunity = Impact × Ease ÷ 100, unrounded; null when either is null. */
export function opportunity(impact: number | null, ease: number | null): number | null {
  if (impact === null || ease === null) {
    return null;
  }
  return (impact * ease) / PERCENT;
}

/** rank_base = scale × pivot × term factor × Ease ÷ 100, unrounded, an upper bound of Opportunity ÷ 100; null when any input is null. */
export function rankBase(
  scale: number | null,
  pivot: number | null,
  termFactor: number | null,
  ease: number | null,
): number | null {
  if (scale === null || pivot === null || termFactor === null || ease === null) {
    return null;
  }
  return (scale * pivot * termFactor * ease) / PERCENT;
}
