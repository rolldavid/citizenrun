import { roundHalfAwayFromZero } from '../num/rounding.ts';
import { IMPACT_HIGH_ABOVE, IMPACT_LOW_BELOW } from './impact-constants.ts';

export type ImpactLevel = 'high' | 'medium' | 'low';

/** High above 50, Medium 25 to 50, Low below 25, read from the rounded Impact the user sees; null for null. */
export function impactLevel(impact: number | null): ImpactLevel | null {
  if (impact === null) {
    return null;
  }
  const rounded = roundHalfAwayFromZero(impact);
  if (rounded > IMPACT_HIGH_ABOVE) {
    return 'high';
  }
  if (rounded >= IMPACT_LOW_BELOW) {
    return 'medium';
  }
  return 'low';
}
