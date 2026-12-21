/** How much each basis of an office's issue relevance weighs in the combined rank (D-943). */
export const CONFIDENCE_FACTOR = { quoted: 1.0, record_activity: 0.95, default: 0.85 } as const; // D-943
/** Roll calls on measures tied to the issue, in the window, that show the body acts on it (D-943). */
export const RECORD_ACTIVITY_MIN = 5; // D-943: roll calls on measures tied to the issue, in the window
/** The window of the body-level record count, in days (D-943). */
export const RECORD_ACTIVITY_DAYS = 730; // D-943

export type RelevanceBasis = 'quoted' | 'record_activity' | 'default';

/** One power of an office as relevance confidence reads it: office_powers with its quote and its issues (issue_powers). */
export type RelevancePower = {
  relevance: number;
  confidence: 'high' | 'medium' | 'low';
  quote: string | null;
  issueIds: readonly string[];
};

/** How well the office's issue relevance is supported: a grounded statute quote, the body's recorded votes, or the national default map. `recordActivity` is null when the body has no recorded votes. */
export function relevanceBasis(
  powers: readonly RelevancePower[],
  recordActivity: number | null,
): RelevanceBasis {
  const quoted = powers.some(
    (p) =>
      p.issueIds.length > 0 &&
      p.quote !== null &&
      (p.confidence === 'high' || p.confidence === 'medium'),
  );
  if (quoted) {
    return 'quoted';
  }
  if (recordActivity !== null && recordActivity >= RECORD_ACTIVITY_MIN) {
    return 'record_activity';
  }
  return 'default';
}
