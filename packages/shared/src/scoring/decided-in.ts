import { roundHalfAwayFromZero } from '../num/rounding.ts';

/** The whole-point lean at which a partisan office is decided in its primary. */
export const PRIMARY_DECIDES_MIN_POINTS = 15; // L-decided-in

function primaryDecides(partisan: boolean | null, leanPoints: number | null): boolean {
  if (partisan !== true || leanPoints === null) {
    return false;
  }
  // The test reads the whole-point lean the page shows (L-lean-label).
  return Math.abs(roundHalfAwayFromZero(leanPoints)) >= PRIMARY_DECIDES_MIN_POINTS;
}

/** 'primary' for a partisan office whose lean, in whole points, is 15 or more either way, else 'general'; a null partisan flag or lean gives 'general'. */
export function decidedIn(
  partisan: boolean | null,
  leanPoints: number | null,
): 'primary' | 'general' {
  return primaryDecides(partisan, leanPoints) ? 'primary' : 'general';
}

/** The party whose primary decides the office: Democratic for a lean above 0, Republican below; null whenever the general decides it. */
export function dominantParty(
  partisan: boolean | null,
  leanPoints: number | null,
): 'democratic' | 'republican' | null {
  if (leanPoints === null || !primaryDecides(partisan, leanPoints)) {
    return null;
  }
  return leanPoints > 0 ? 'democratic' : 'republican';
}
