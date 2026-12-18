// The effective dates of the salary schedules in Fla. ch. 2026-232 § 8(1)
// and S.C. Act 259 of 2026, Part IA §§ 91A and 91B.
const SCHEDULES = new Map([
  [
    'https://www.flsenate.gov/Session/Bill/2026E/5001E/BillText/er/HTML',
    { from: '2026-07-01', through: '2027-06-30' },
  ],
  [
    'https://www.scstatehouse.gov/sess126_2025-2026/appropriations2026/tap1a',
    { from: '2026-07-01', through: '2027-06-30' },
  ],
]);

/** A daily recheck of a fiscal year's act cannot extend the period it covers. */
export function payInForce(source: string | null | undefined, today: string): boolean {
  const period = source ? SCHEDULES.get(source) : undefined;
  return period === undefined || (period.from <= today && today <= period.through);
}

/**
 * A single office reference serves multiple election years. A fiscal-year rate cannot
 * establish the salary on the July 1 before qualifying (Fla. Stat. §§ 99.092, 105.031)
 * or for a full legislative term (S.C. Code § 7-11-15(B)).
 */
export function payForRules(
  cents: number | null,
  source: string | null | undefined,
): number | null {
  return source && SCHEDULES.has(source) ? null : cents;
}
