import type { TFunction } from '../i18n/format/t-function.ts';
import { roundHalfAwayFromZero } from '../num/rounding.ts';

/** "D+12", "R+7" or "Even" from lean points, read at the whole point the page shows; approximate when the basis is not 'precinct' (D-323); null for null points. */
export function leanLabel(
  points: number | null,
  basis: 'precinct' | 'county' | 'precinct_2020_county_swing' | null,
  t: TFunction,
): { text: string; approximate: boolean } | null {
  if (points === null) {
    return null;
  }
  const r = roundHalfAwayFromZero(points);
  let text: string;
  if (r > 0) {
    text = t('common:lean.dem', { points: r });
  } else if (r < 0) {
    text = t('common:lean.rep', { points: -r });
  } else {
    text = t('common:lean.even');
  }
  return { text, approximate: basis !== 'precinct' };
}
