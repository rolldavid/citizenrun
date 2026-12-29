export const SMALL_GROUP_MIN = 5; // L-money-small-group: five contributions, or five people
/** Small-donor money: donors who gave this much or less in total (D-1117). */
export const SMALL_DONOR_LIMIT_CENTS = 20_000;
/** From this amount a platform's line names its number of gifts and their average (INV-75, D-1120). */
export const PLATFORM_GIFTS_MIN_CENTS = 10_000_000;
export const LAWFUL_MAXIMUM_PEOPLE = 4; // L-money-small-group
/**
 * What four people may have given a state's candidate. No table of state limits is kept, and some
 * states have none, so the federal limit of a primary and a general election stands for them.
 */
export const STATE_FEW_GIVERS_CENTS = LAWFUL_MAXIMUM_PEOPLE * 350_000 * 2;
/**
 * Other income (interest, a refund of a deposit) up to this counts as none beside a few people's money
 * (D-1146). In the FEC's 2024 file the many small sums lie below it: 327 of 2,218 campaigns had some
 * other income up to $500, and above that the amounts spread evenly.
 */
export const OTHER_INCOME_MARGIN_CENTS = 50_000;
/** Small-donor money above zero and up to this may come from fewer than five people (INV-75). */
export const SMALL_DONOR_FEW_PEOPLE_CENTS = LAWFUL_MAXIMUM_PEOPLE * SMALL_DONOR_LIMIT_CENTS;
/** Individual limit per election, by two-year period (L-money-small-group). */
export const INDIVIDUAL_LIMIT_CENTS_BY_CYCLE: Readonly<Record<number, number>> = {
  2018: 270_000, // $2,700 per election, 2017-18 (fec.gov archived contribution limits, read 2026-12-14)
  2020: 280_000, // $2,800 per election, 2019-20 (fec.gov archived contribution limits, read 2026-12-14)
  2022: 290_000, // $2,900 per election, 2021-22 (fec.gov https://www.fec.gov/updates/contribution-limits-2021-2022/, read 2026-12-10)
  2024: 330_000, // $3,300 per election, 2023-24 (fec.gov 2023-2024 contribution limits, read 2026-12-04)
  2026: 350_000, // $3,500 per election, 2025-26 (fec.gov 2025-2026 contribution limits, read 2026-11-15)
};
/**
 * Safe upper individual contribution limit per election used strictly for small-group privacy
 * suppression before the FEC prints a new cycle's official indexed limit. Never displayed on a
 * page as a legal limit. Covers gifts from the day after the prior general election onward.
 */
export const INDIVIDUAL_LIMIT_SAFE_UPPER_CENTS_BY_CYCLE: Readonly<Record<number, number>> = {
  2028: 400_000, // $4,000 safe upper ceiling until fec.gov publishes the 2027-2028 limit
};
/** Official individual limit when published, else the cycle's safe upper privacy bound. */
export function individualSmallGroupLimitCents(cycle: number): number | undefined {
  return (
    INDIVIDUAL_LIMIT_CENTS_BY_CYCLE[cycle] ?? INDIVIDUAL_LIMIT_SAFE_UPPER_CENTS_BY_CYCLE[cycle]
  );
}
export const MULTICANDIDATE_LIMIT_CENTS = 500_000; // L-money-limit: $5,000 per election
export const MEDIAN_MIN_CAMPAIGNS = 10; // L-money-median
export const ROW_FLOOR_CENTS = 100_000; // L-money-row-order: rows from $1,000
// L-money-lines
/** The Form 3L reporting threshold by calendar year, equal to data/funding/form3l-thresholds.yaml. */
export const FORM3L_THRESHOLD_CENTS_BY_YEAR: Readonly<Record<number, number>> = {
  2017: 1_790_000,
  2018: 1_820_000,
  2019: 1_870_000,
  2020: 1_900_000,
  2021: 1_930_000,
  2022: 2_020_000,
  2023: 2_180_000,
  2024: 2_270_000,
  2025: 2_330_000,
  2026: 2_400_000,
};
