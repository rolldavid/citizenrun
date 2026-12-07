import { describe, expect, it } from 'vitest';
import {
  EDR_COLUMNS,
  EDR_FY2026_ROWS,
  EDR_FY2026_SOURCE,
} from '../__fixtures__/fl-county-pay/edr-fy2026.ts';
import type { EdrRow } from '../__fixtures__/fl-county-pay/edr-fy2026.ts';
import type { OfficeRef } from '../types.ts';
import {
  FL_CHAPTER_145_URL,
  FL_EDR_2026_URL,
  FL_FISCAL_YEARS,
  FL_OFFICER_BY_TYPE,
  FL_1001_47_URL,
  flCountyPay,
  flFormulaSalary,
} from './fl-county-pay.ts';
import type { FlOfficer } from './fl-county-pay.ts';

const FY_2026 = FL_FISCAL_YEARS.find((fiscal) => fiscal.startYear === 2026);
if (FY_2026 === undefined) {
  throw new Error('fiscal year 2026-27 is missing');
}
const FISCAL = FY_2026;

/** The office type of each officer, the reverse of FL_OFFICER_BY_TYPE. */
const TYPE_OF = new Map<FlOfficer, string>(
  [...FL_OFFICER_BY_TYPE].map(([type, officer]) => [officer, type]),
);

function geoidOf(county: string): string {
  for (const [geoid, entry] of FISCAL.counties) {
    if (entry.county === county) return geoid;
  }
  throw new Error(`no county ${county}`);
}

function rowOf(county: string): EdrRow {
  const row = EDR_FY2026_ROWS.find((entry) => entry.county === county);
  if (row === undefined) throw new Error(`no row ${county}`);
  return row;
}

function edrDollars(row: EdrRow, officer: FlOfficer): number {
  const value = row.dollars[EDR_COLUMNS.indexOf(officer)];
  if (value === undefined) throw new Error(`no column ${officer}`);
  return value;
}

function office(
  officer: FlOfficer,
  county: string | null,
  over: Partial<OfficeRef> = {},
): OfficeRef {
  const type = TYPE_OF.get(officer) ?? '';
  const school = officer === 'school_superintendent' || officer === 'school_board_member';
  return {
    state: 'FL',
    templateKey: type,
    officeTypeId: type,
    jurisdictionKind: school ? 'school_district' : 'county',
    countyGeoid: county === null ? null : geoidOf(county),
    partisan: true,
    schedule: 'fl_general',
    trackSet: 'fl_partisan',
    staggerGroup: null,
    termYears: 4,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...over,
  };
}

const PRICED: readonly FlOfficer[] = [
  'county_commissioner',
  'clerk_of_circuit_court',
  'sheriff',
  'supervisor_of_elections',
  'property_appraiser',
  'tax_collector',
  'school_superintendent',
];

describe('flFormulaSalary against the EDR table', () => {
  it('the table has every county once, the population table the same counties', () => {
    expect(EDR_FY2026_ROWS).toHaveLength(67);
    expect(new Set(EDR_FY2026_ROWS.map((row) => row.county)).size).toBe(67);
    expect([...FISCAL.counties.values()].map((entry) => entry.county).sort()).toEqual(
      EDR_FY2026_ROWS.map((row) => row.county).sort(),
    );
    expect(EDR_FY2026_ROWS.filter((row) => row.charter)).toHaveLength(20);
    // The fixture and the module read the same edition.
    expect(EDR_FY2026_SOURCE.url).toBe(FL_EDR_2026_URL);
  });

  it('agrees with every officer of every county of the saved edition', () => {
    const differences: string[] = [];
    for (const row of EDR_FY2026_ROWS) {
      const entry = FISCAL.counties.get(geoidOf(row.county));
      expect(entry?.charter).toBe(row.charter);
      for (const officer of EDR_COLUMNS) {
        const computed = flFormulaSalary(officer, entry?.population ?? -1, FISCAL);
        const published = edrDollars(row, officer);
        if (computed !== published) {
          differences.push(
            `${row.county} ${officer}: ${String(computed)} against ${String(published)}`,
          );
        }
      }
    }
    expect(differences).toEqual([]);
  });

  it('the report’s worked example: Alachua’s clerk, appraiser and supervisor', () => {
    // [$30,175 + [(298,485 - 200,000) x 0.01575] ] x 1.292 x 1.0036 x 4.3798 = $180,175
    expect(flFormulaSalary('clerk_of_circuit_court', 298_485, FISCAL)).toBe(180_175);
  });

  it('rounds to the nearest dollar once, after every factor', () => {
    // Group I of the commissioners, population 0: 4,500 x 1.292 x 4.3798 x 1.0036 = 25,555.83...
    expect(flFormulaSalary('county_commissioner', 0, FISCAL)).toBe(25_556);
    // One dollar of base at factors of 1: no rounding drift.
    expect(
      flFormulaSalary('county_commissioner', 10_000, {
        annualFactor: '1',
        cumulativeAnnualFactor: '1',
      }),
    ).toBe(Math.round(6_000 * 1.292));
  });

  it('a negative or fractional population has no salary', () => {
    expect(flFormulaSalary('sheriff', -1, FISCAL)).toBeNull();
    expect(flFormulaSalary('sheriff', 1.5, FISCAL)).toBeNull();
  });
});

describe('flCountyPay', () => {
  // Five counties that are not charter counties, each in a different population group of both
  // schedules: Lafayette (I, I), Baker (II, I), Monroe (III, II), Highlands (IV, III), Pasco (VI, V).
  const FIVE = ['Lafayette', 'Baker', 'Monroe', 'Highlands', 'Pasco'];

  it('equals the EDR figure for five counties of different groups and every priced officer', () => {
    for (const county of FIVE) {
      const row = rowOf(county);
      expect(row.charter).toBe(false);
      for (const officer of PRICED) {
        const pay = flCountyPay({ office: office(officer, county), year: 2026 });
        expect(pay?.value, `${county} ${officer}`).toEqual({
          amountCents: edrDollars(row, officer) * 100,
          period: 'year',
        });
      }
    }
  });

  it('cites each officer’s own section and the adjustment of s. 145.19(2)', () => {
    const sections: Readonly<Record<string, string>> = {
      county_commissioner: '145.031(1)',
      clerk_of_circuit_court: '145.051(1)',
      sheriff: '145.071(1)',
      supervisor_of_elections: '145.09(1)',
      property_appraiser: '145.10(1)',
      tax_collector: '145.11(1)',
      school_superintendent: '1001.47(1)-(2)',
    };
    for (const officer of PRICED) {
      const citation = flCountyPay({ office: office(officer, 'Monroe'), year: 2026 })?.citation;
      expect(citation?.citation).toBe(`Fla. Stat. § ${sections[officer] ?? ''}; § 145.19(2)`);
      expect(citation?.quote.length).toBeLessThanOrEqual(2000);
      expect(citation?.quote.startsWith('(1) Each ')).toBe(true);
    }
    const sheriff = flCountyPay({ office: office('sheriff', 'Monroe'), year: 2026 })?.citation;
    expect(sheriff).toMatchObject({
      sourceUrl: FL_CHAPTER_145_URL,
      validFrom: '2026-10-01',
      validTo: '2027-09-30',
    });
    expect(sheriff?.quote).toContain('| I | -0- | 49,999 | $33,350 | $0.07875');
    const superintendent = flCountyPay({
      office: office('school_superintendent', 'Monroe'),
      year: 2026,
    })?.citation;
    expect(superintendent).toMatchObject({
      sourceUrl: FL_1001_47_URL,
      validFrom: '2026-07-01',
      validTo: '2027-06-30',
    });
  });

  it('a county with no population in the table, or no county, returns null', () => {
    expect(flCountyPay({ office: office('sheriff', null), year: 2026 })).toBeNull();
    expect(
      flCountyPay({ office: office('sheriff', null, { countyGeoid: '12999' }), year: 2026 }),
    ).toBeNull();
    // The office's decennial population is not the chapter's population (s. 145.021(1)).
    expect(
      flCountyPay({ office: office('sheriff', 'Monroe', { population: 1 }), year: 2026 })?.value
        .amountCents,
    ).toBe(edrDollars(rowOf('Monroe'), 'sheriff') * 100);
  });

  it('a fiscal year whose factors are not certified here returns null', () => {
    expect(flCountyPay({ office: office('sheriff', 'Monroe'), year: 2025 })).toBeNull();
    expect(flCountyPay({ office: office('sheriff', 'Monroe'), year: 2027 })).toBeNull();
  });

  it('a school board member returns null: the formula is the most the member is paid', () => {
    for (const county of FIVE) {
      expect(flCountyPay({ office: office('school_board_member', county), year: 2026 })).toBeNull();
    }
  });

  it('a charter county’s chapter 145 officers return null; its superintendent is priced', () => {
    for (const officer of PRICED.filter((entry) => entry !== 'school_superintendent')) {
      expect(flCountyPay({ office: office(officer, 'Alachua'), year: 2026 })).toBeNull();
      expect(flCountyPay({ office: office(officer, 'Duval'), year: 2026 })).toBeNull();
    }
    expect(
      flCountyPay({ office: office('school_superintendent', 'Clay'), year: 2026 })?.value,
    ).toEqual({
      amountCents: edrDollars(rowOf('Clay'), 'school_superintendent') * 100,
      period: 'year',
    });
  });

  it('another state, an unpriced office type or a county office of a city returns null', () => {
    expect(
      flCountyPay({ office: office('sheriff', 'Monroe', { state: 'GA' }), year: 2026 }),
    ).toBeNull();
    expect(
      flCountyPay({
        office: office('sheriff', 'Monroe', { officeTypeId: 'mayor', templateKey: 'mayor' }),
        year: 2026,
      }),
    ).toBeNull();
    expect(
      flCountyPay({
        office: office('sheriff', 'Monroe', { jurisdictionKind: 'city' }),
        year: 2026,
      }),
    ).toBeNull();
  });
});
