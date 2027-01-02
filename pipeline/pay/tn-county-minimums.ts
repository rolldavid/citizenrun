// Tennessee statutory county officer minimum salaries (T.C.A. § 8-24-102).
// Computes the lowest lawful annual base salary across all 17 population classes for each
// Tennessee fiscal year (July 1 to June 30) using the raises certified by the University of
// Tennessee County Technical Assistance Service (CTAS).
//
// Emits statutory floors (`pay_min_*`) only — counties may pay more, and real reported or
// register pay always takes precedence over a statutory floor.
import { FieldMetaRowSchema } from '@citizenrun/shared';
import type { FieldMetaRow } from '@citizenrun/shared';

export const TN_COUNTY_MINIMUMS_CITATION = 'T.C.A. § 8-24-102';
export const TN_CTAS_SALARIES_FY26_URL =
  'https://county.ctas.tennessee.edu/api/public/salaries/2026';
export const TN_CTAS_SALARIES_FY27_URL =
  'https://county.ctas.tennessee.edu/api/public/salaries/2027';

export type TnCountyOfficerRole =
  'countyMayor' | 'highway' | 'sheriff' | 'feeOfficial' | 'assessor';

export type TnSalaryClassRow = readonly [
  popMin: number,
  popMax: number,
  countyMayorDollars: number,
  highwayDollars: number,
  sheriffDollars: number,
  feeOfficialDollars: number,
  assessorDollars: number,
];

/** FY2026 (July 2025 – June 2026) T.C.A. § 8-24-102 minimum salary schedule across all 17 classes. */
export const TN_FY26_SALARY_CLASSES: readonly TnSalaryClassRow[] = Object.freeze([
  [920_000, 999_999_999, 206_281, 196_458, 196_458, 178_598, 178_598],
  [500_000, 919_999, 196_179, 186_837, 186_837, 169_852, 169_852],
  [400_000, 499_999, 188_092, 179_135, 179_135, 162_850, 162_850],
  [275_000, 399_999, 183_042, 174_326, 174_326, 158_478, 158_478],
  [250_000, 274_999, 171_925, 163_738, 163_738, 148_853, 148_853],
  [225_000, 249_999, 165_861, 157_963, 157_963, 143_603, 143_603],
  [200_000, 224_999, 159_798, 152_189, 152_189, 138_354, 138_354],
  [175_000, 199_999, 153_737, 146_416, 146_416, 133_105, 133_105],
  [150_000, 174_999, 147_675, 140_643, 140_643, 127_857, 127_857],
  [125_000, 149_999, 141_609, 134_866, 134_866, 122_605, 122_605],
  [100_000, 124_999, 135_547, 129_092, 129_092, 117_356, 117_356],
  [65_000, 99_999, 132_515, 126_205, 126_205, 114_732, 114_732],
  [50_000, 64_999, 127_464, 121_394, 121_394, 110_358, 110_358],
  [35_000, 49_999, 117_357, 111_769, 111_769, 101_608, 101_608],
  [23_000, 34_999, 113_316, 107_920, 107_920, 98_109, 98_109],
  [12_000, 22_999, 108_697, 103_521, 103_521, 94_110, 94_110],
  [0, 11_999, 102_345, 97_471, 97_471, 88_610, 88_610],
]);

/** FY2027 (July 2026 – June 2027) T.C.A. § 8-24-102 minimum salary schedule across all 17 classes. */
export const TN_FY27_SALARY_CLASSES: readonly TnSalaryClassRow[] = Object.freeze([
  [920_000, 999_999_999, 211_706, 201_625, 201_625, 183_295, 183_295],
  [500_000, 919_999, 201_339, 191_751, 191_751, 174_319, 174_319],
  [400_000, 499_999, 193_038, 183_846, 183_846, 167_133, 167_133],
  [275_000, 399_999, 187_857, 178_911, 178_911, 162_646, 162_646],
  [250_000, 274_999, 176_447, 168_045, 168_045, 152_768, 152_768],
  [225_000, 249_999, 170_224, 162_118, 162_118, 147_380, 147_380],
  [200_000, 224_999, 164_002, 156_192, 156_192, 141_993, 141_993],
  [175_000, 199_999, 157_780, 150_267, 150_267, 136_606, 136_606],
  [150_000, 174_999, 151_559, 144_342, 144_342, 131_220, 131_220],
  [125_000, 149_999, 145_334, 138_413, 138_413, 125_830, 125_830],
  [100_000, 124_999, 139_110, 132_486, 132_486, 120_442, 120_442],
  [65_000, 99_999, 136_000, 129_524, 129_524, 117_749, 117_749],
  [50_000, 64_999, 130_815, 124_586, 124_586, 113_260, 113_260],
  [35_000, 49_999, 120_443, 114_708, 114_708, 104_280, 104_280],
  [23_000, 34_999, 116_296, 110_758, 110_758, 100_689, 100_689],
  [12_000, 22_999, 111_677, 106_359, 106_359, 96_690, 96_690],
  [0, 11_999, 105_324, 100_309, 100_309, 91_190, 91_190],
]);

/** Tennessee fiscal year (July 1 – June 30) for an ISO date string `YYYY-MM-DD`. */
export function tnFiscalYearOn(today: string): number {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  return month >= 7 ? year + 1 : year;
}

/** Maps a Tennessee county office type and title to its T.C.A. § 8-24-102 salary schedule role. */
export function classifyTnCountyOfficerRole(
  officeTypeId: string,
  title: string,
): TnCountyOfficerRole | null {
  const lower = title.toLowerCase();
  if (officeTypeId === 'county-executive' || /\bcounty\s+(?:mayor|executive)\b/u.test(lower)) {
    return 'countyMayor';
  }
  if (officeTypeId === 'sheriff') return 'sheriff';
  if (officeTypeId === 'county-assessor' || /\bassessor\s+of\s+property\b/u.test(lower)) {
    return 'assessor';
  }
  if (officeTypeId === 'county-clerk' || officeTypeId === 'county-treasurer') {
    return 'feeOfficial';
  }
  if (officeTypeId === 'county-row-other') {
    if (/\b(?:highway|road)\s+(?:superintendent|supervisor|chief|commissioner)\b/u.test(lower)) {
      return 'highway';
    }
    if (
      /\b(?:circuit\s+court\s+clerk|criminal\s+court\s+clerk|chancery\s+court\s+clerk|juvenile\s+court\s+clerk|register\s+of\s+deeds|trustee|county\s+clerk)\b/u.test(
        lower,
      )
    ) {
      return 'feeOfficial';
    }
  }
  return null;
}

export type TnCountyMinimumResult = {
  readonly fiscalYear: number;
  readonly role: TnCountyOfficerRole;
  readonly amount_cents: number;
  readonly period: 'year';
  readonly annual_floor_cents: number;
  readonly meta: FieldMetaRow;
};

/**
 * Computes the T.C.A. § 8-24-102 statutory annual minimum salary floor for a Tennessee county
 * office with a known population, or null when inapplicable or outside covered fiscal years.
 */
export function tnCountyMinimumPay(
  office: {
    readonly state?: string;
    readonly jurisdiction_kind: string;
    readonly office_type_id: string;
    readonly title: string;
    readonly population: number | null;
    readonly placeholder: boolean;
  },
  now: Date,
): TnCountyMinimumResult | null {
  if (office.placeholder || office.state !== 'TN' || office.jurisdiction_kind !== 'county') {
    return null;
  }
  if (office.population === null || !Number.isFinite(office.population) || office.population < 0) {
    return null;
  }
  const role = classifyTnCountyOfficerRole(office.office_type_id, office.title);
  if (role === null) return null;

  const today = now.toISOString().slice(0, 10);
  const fy = tnFiscalYearOn(today);
  const table = fy === 2026 ? TN_FY26_SALARY_CLASSES : fy === 2027 ? TN_FY27_SALARY_CLASSES : null;
  if (table === null) return null;

  const pop = Math.floor(office.population);
  const bracket = table.find(([min, max]) => pop >= min && pop <= max);
  if (bracket === undefined) return null;

  const [
    popMin,
    popMax,
    mayorDollars,
    highwayDollars,
    sheriffDollars,
    feeDollars,
    assessorDollars,
  ] = bracket;
  const dollars =
    role === 'countyMayor'
      ? mayorDollars
      : role === 'highway'
        ? highwayDollars
        : role === 'sheriff'
          ? sheriffDollars
          : role === 'assessor'
            ? assessorDollars
            : feeDollars;
  const amountCents = dollars * 100;
  const sourceUrl = fy === 2026 ? TN_CTAS_SALARIES_FY26_URL : TN_CTAS_SALARIES_FY27_URL;
  const rangeLabel =
    popMax >= 999_999_999
      ? `${popMin.toLocaleString('en-US')}+`
      : `${popMin.toLocaleString('en-US')} to ${popMax.toLocaleString('en-US')}`;

  return {
    fiscalYear: fy,
    role,
    amount_cents: amountCents,
    period: 'year',
    annual_floor_cents: amountCents,
    meta: FieldMetaRowSchema.parse({
      source_url: sourceUrl,
      quote: `CTAS FY${String(fy)} county officer minimum salary schedule (${TN_COUNTY_MINIMUMS_CITATION}), population class ${rangeLabel}: $${dollars.toLocaleString('en-US')}/year statutory minimum; counties may pay more.`,
      confidence: 'medium',
      checked_at: now.toISOString(),
      rule_citation: `${TN_COUNTY_MINIMUMS_CITATION} (FY${String(fy)})`,
    }),
  };
}
