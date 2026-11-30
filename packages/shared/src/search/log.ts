import { roundHalfAwayFromZero } from '../num/rounding.ts';

export const SEARCH_LOG_QUERY_CHARS = 80; // L-search-log-rules
export const SEARCH_LOG_TOP_POWERS = 5; // L-search-log-rules
export const SEARCH_LOG_OFFICE_IDS = 50; // every office shown, up to the largest page (D-478)
// L-search-log-rules: the logged power scores keep 4 decimals.
const SEARCH_LOG_SCORE_DIGITS = 4;

// L-search-log-rules: a ZIP code; a leading house number; a number followed within three words
// by a street suffix.
const ZIP_CODE = /\b\d{5}(-\d{4})?\b/;
const HOUSE_NUMBER = /^\s*\d+[a-z]?\s+\S+/;
const STREET =
  /\b\d+\s+(\w+\s+){0,3}(st|street|ave|avenue|rd|road|blvd|boulevard|dr|drive|ln|lane|ct|court|way|pl|place|hwy|highway|pkwy|parkway|cir|circle|ter|terrace)\b/;

/** True when the raw query looks like a street address or a ZIP code (L-search-log-rules). */
export function looksLikeAddress(raw: string): boolean {
  const s = raw.toLowerCase();
  return ZIP_CODE.test(s) || HOUSE_NUMBER.test(s) || STREET.test(s);
}

/** The row to insert, or null when the search must not be logged (no query, no office, an `@`, or an address). */
export function searchLogRow(
  raw: string,
  normalized: string | null,
  kept: readonly { powerId: string; score: number }[],
  officeIds: readonly string[],
): {
  query: string;
  result_count: number;
  power_scores: { power_id: string; score: number }[];
  result_office_ids: string[];
} | null {
  if (normalized === null || officeIds.length === 0 || raw.includes('@') || looksLikeAddress(raw)) {
    return null;
  }
  return {
    query: Array.from(normalized).slice(0, SEARCH_LOG_QUERY_CHARS).join('').trimEnd(),
    result_count: officeIds.length,
    power_scores: kept.slice(0, SEARCH_LOG_TOP_POWERS).map((row) => ({
      power_id: row.powerId,
      score: roundHalfAwayFromZero(row.score, SEARCH_LOG_SCORE_DIGITS),
    })),
    result_office_ids: officeIds.slice(0, SEARCH_LOG_OFFICE_IDS),
  };
}
