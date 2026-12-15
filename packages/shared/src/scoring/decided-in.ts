import { roundHalfAwayFromZero } from '../num/rounding.ts';

/** The whole-point lean at which a partisan office is decided in its primary. */
export const PRIMARY_DECIDES_MIN_POINTS = 15; // L-decided-in

function leanDecides(partisan: boolean | null, leanPoints: number | null): boolean {
  if (partisan !== true || leanPoints === null) {
    return false;
  }
  // The test reads the whole-point lean the page shows (L-lean-label).
  return Math.abs(roundHalfAwayFromZero(leanPoints)) >= PRIMARY_DECIDES_MIN_POINTS;
}

/**
 * 'primary' when `primaryElects` (the office's next electing contest set holds a primary whose
 * `elects_outright` is true, D-1016 A3), or for a partisan office whose lean, in whole points, is
 * 15 or more either way; else 'general'. A null partisan flag or lean with no electing primary
 * gives 'general'.
 */
export function decidedIn(
  partisan: boolean | null,
  leanPoints: number | null,
  primaryElects: boolean,
): 'primary' | 'general' {
  return primaryElects || leanDecides(partisan, leanPoints) ? 'primary' : 'general';
}

/**
 * The party whose primary decides the office: Democratic for a lean above 0, Republican below;
 * null whenever the general decides it, and null when a primary that elects outright decides it,
 * which is scored on its primary with no party (D-1016 A3).
 */
export function dominantParty(
  partisan: boolean | null,
  leanPoints: number | null,
  primaryElects: boolean,
): 'democratic' | 'republican' | null {
  if (primaryElects || leanPoints === null || !leanDecides(partisan, leanPoints)) {
    return null;
  }
  return leanPoints > 0 ? 'democratic' : 'republican';
}
