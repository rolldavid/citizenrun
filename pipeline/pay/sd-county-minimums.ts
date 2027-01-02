// South Dakota statutory county officer minimum salaries (SDCL §§ 7-7-9.1, 7-7-12, 7-12-15).
// Provides population-bracket statutory salary floors (`pay_min_*`) for County Auditor, Treasurer,
// Register of Deeds, State's Attorney, and Sheriff. Applied strictly as statutory floors (loaded
// last so reported county wage survey salaries always win and are never dropped).
import { FieldMetaRowSchema } from '@citizenrun/shared';
import type { FieldMetaRow } from '@citizenrun/shared';

export const SDCL_7_7_9_1_URL = 'https://sdlegislature.gov/api/Statutes/7-7-9.1.html';
export const SDCL_7_7_12_URL = 'https://sdlegislature.gov/api/Statutes/7-7-12.html';
export const SDCL_7_12_15_URL = 'https://sdlegislature.gov/api/Statutes/7-12-15.html';

export type SdPopulationBracket = readonly [
  popMin: number,
  popMax: number,
  minAnnualDollars: number,
];

/** SDCL § 7-7-9.1 minimum annual salary schedule for County Auditor, Treasurer, and Register of Deeds. */
export const SD_AUDITOR_TREASURER_ROD_BRACKETS: readonly SdPopulationBracket[] = Object.freeze([
  [0, 9_999, 33_825],
  [10_000, 14_999, 34_543],
  [15_000, 24_999, 35_952],
  [25_000, 69_999, 39_479],
  [70_000, Number.MAX_SAFE_INTEGER, 42_561],
]);

/** SDCL § 7-7-12 part-time statutory minimum annual salary schedule for State's Attorney (counties < 50,000). */
export const SD_STATES_ATTORNEY_BRACKETS: readonly SdPopulationBracket[] = Object.freeze([
  [0, 4_999, 34_554],
  [5_000, 9_999, 37_673],
  [10_000, 19_999, 44_492],
  [20_000, 49_999, 47_728],
]);

/** SDCL § 7-12-15 minimum annual salary schedule for County Sheriff. */
export const SD_SHERIFF_BRACKETS: readonly SdPopulationBracket[] = Object.freeze([
  [0, 9_999, 41_256],
  [10_000, 14_999, 44_723],
  [15_000, 24_999, 46_110],
  [25_000, 69_999, 51_657],
  [70_000, Number.MAX_SAFE_INTEGER, 56_163],
]);

export type SdCountyMinimumResult = {
  readonly statute: 'SDCL 7-7-9.1' | 'SDCL 7-7-12' | 'SDCL 7-12-15';
  readonly amount_cents: number;
  readonly period: 'year';
  readonly annual_floor_cents: number;
  readonly meta: FieldMetaRow;
};

type SdRoleSpec = {
  readonly statute: SdCountyMinimumResult['statute'];
  readonly url: string;
  readonly brackets: readonly SdPopulationBracket[];
};

function resolveSdRoleSpec(officeTypeId: string, title: string): SdRoleSpec | null {
  const lower = title.toLowerCase();
  if (officeTypeId === 'sheriff') {
    return { statute: 'SDCL 7-12-15', url: SDCL_7_12_15_URL, brackets: SD_SHERIFF_BRACKETS };
  }
  if (officeTypeId === 'district-attorney' || /\bstate'?s\s+attorney\b/u.test(lower)) {
    return {
      statute: 'SDCL 7-7-12',
      url: SDCL_7_7_12_URL,
      brackets: SD_STATES_ATTORNEY_BRACKETS,
    };
  }
  if (
    officeTypeId === 'county-treasurer' ||
    (officeTypeId === 'county-clerk' && /\bauditor\b/u.test(lower)) ||
    (officeTypeId === 'county-row-other' &&
      /\b(?:auditor|register\s+of\s+deeds|treasurer)\b/u.test(lower))
  ) {
    return {
      statute: 'SDCL 7-7-9.1',
      url: SDCL_7_7_9_1_URL,
      brackets: SD_AUDITOR_TREASURER_ROD_BRACKETS,
    };
  }
  return null;
}

/**
 * Computes the South Dakota statutory minimum annual salary floor (`pay_min_*`) for an eligible
 * county officer based on 2020 Census population, or null when inapplicable.
 */
export function sdCountyMinimumPay(
  office: {
    readonly state?: string;
    readonly jurisdiction_kind: string;
    readonly office_type_id: string;
    readonly title: string;
    readonly population: number | null;
    readonly placeholder: boolean;
  },
  now: Date,
): SdCountyMinimumResult | null {
  if (office.placeholder || office.state !== 'SD' || office.jurisdiction_kind !== 'county') {
    return null;
  }
  if (office.population === null || !Number.isFinite(office.population) || office.population < 0) {
    return null;
  }
  const spec = resolveSdRoleSpec(office.office_type_id, office.title);
  if (spec === null) return null;

  const pop = Math.floor(office.population);
  const bracket = spec.brackets.find(([min, max]) => pop >= min && pop <= max);
  if (bracket === undefined) return null;

  const [, , dollars] = bracket;
  const amountCents = dollars * 100;

  return {
    statute: spec.statute,
    amount_cents: amountCents,
    period: 'year',
    annual_floor_cents: amountCents,
    meta: FieldMetaRowSchema.parse({
      source_url: spec.url,
      quote: `The salary payable may not be less than the following schedule (${spec.statute}): $${dollars.toLocaleString('en-US')}/year statutory minimum.`,
      confidence: 'medium',
      checked_at: now.toISOString(),
      rule_citation: spec.statute,
    }),
  };
}
