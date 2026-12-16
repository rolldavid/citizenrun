/** The combined rank (D-943 item 4): easiest, biggest impact on my issues, most pay. Opportunity × pay factor × confidence factor, unrounded; null when Opportunity is null. */
export function overall(
  opportunity: number | null,
  payFactor: number,
  confidenceFactor: number,
): number | null {
  if (opportunity === null) {
    return null;
  }
  return opportunity * payFactor * confidenceFactor;
}

/** overall_base = rank_base × pay factor × confidence factor: an upper bound of overall ÷ 100; null when rank_base is null. */
export function overallBase(
  rankBase: number | null,
  payFactor: number,
  confidenceFactor: number,
): number | null {
  if (rankBase === null) {
    return null;
  }
  return rankBase * payFactor * confidenceFactor;
}
