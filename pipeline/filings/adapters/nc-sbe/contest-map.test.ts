import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { normaliseOfficeText } from '../../filing-key.ts';
import type { ParseContext } from '../../types.ts';
import { ncParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import { NC_CONTEST_RULES, ncDistrictText, resolveOffice } from './contest-map.ts';
import { NC_LIST_PAGE } from './fetch.ts';

/** A row of the contest as the file writes it; only the contest, county and date steer the map. */
function row(contest: string, county: string | null, electionDate: string): AllowedFilingRow {
  return {
    name: 'Fixture Person',
    first_name: 'Fixture',
    middle_name: null,
    last_name: 'Person',
    suffix: null,
    office_text: contest,
    district_text: ncDistrictText(contest),
    jurisdiction_text: county,
    party: null,
    filed_on: null,
    status: 'filed',
    election_date: electionDate,
    source_url: NC_LIST_PAGE,
  };
}

function ruleOf(contest: string): string | null {
  const text = normaliseOfficeText(contest);
  return NC_CONTEST_RULES.find((rule) => rule.test.test(text))?.id ?? null;
}

// Contest names and counties from the State Board's 2026 file; slugs from ncParseContext.
const CASES: readonly {
  rule: string;
  contest: string;
  county: string;
  date: string;
  slug: string;
}[] = [
  {
    rule: 'us-senate',
    contest: 'US SENATE',
    county: 'DURHAM',
    date: '2026-11-03',
    slug: 'nc-north-carolina-u-s-senator-class-2',
  },
  {
    rule: 'us-house',
    contest: 'US HOUSE OF REPRESENTATIVES DISTRICT 04',
    county: 'DURHAM',
    date: '2026-03-03',
    slug: 'nc-north-carolina-u-s-representative-congressional-district-4',
  },
  {
    rule: 'state-senate',
    contest: 'NC STATE SENATE DISTRICT 23',
    county: 'ORANGE',
    date: '2026-11-03',
    slug: 'nc-north-carolina-state-senate-district-23',
  },
  {
    rule: 'state-house',
    contest: 'NC HOUSE OF REPRESENTATIVES DISTRICT 030',
    county: 'DURHAM',
    date: '2026-11-03',
    slug: 'nc-north-carolina-state-house-district-30',
  },
  {
    rule: 'county-row-office',
    contest: 'DURHAM COUNTY SHERIFF',
    county: 'DURHAM',
    date: '2026-03-03',
    slug: 'nc-durham-county-sheriff',
  },
  {
    rule: 'county-row-office',
    contest: 'DURHAM COUNTY CLERK OF SUPERIOR COURT',
    county: 'DURHAM',
    date: '2026-11-03',
    slug: 'nc-durham-county-clerk-of-superior-court',
  },
  {
    rule: 'county-row-office',
    contest: 'ORANGE COUNTY REGISTER OF DEEDS',
    county: 'ORANGE',
    date: '2026-11-03',
    slug: 'nc-orange-county-register-of-deeds',
  },
  {
    // The 2026 file holds no Durham commissioners' contest; this is the file's form for the body
    // (`<COUNTY> COUNTY BOARD OF COMMISSIONERS`) with the one county whose board the outputs hold.
    rule: 'county-commission',
    contest: 'DURHAM COUNTY BOARD OF COMMISSIONERS',
    county: 'DURHAM',
    date: '2026-11-03',
    slug: 'nc-durham-county-board-of-commissioners',
  },
  {
    rule: 'school-board',
    contest: 'ORANGE COUNTY SCHOOLS BOARD OF EDUCATION',
    county: 'ORANGE',
    date: '2026-03-03',
    slug: 'nc-orange-county-schools',
  },
  {
    // The county's one school system, whose name the contest does not spell out.
    rule: 'school-board',
    contest: 'DURHAM COUNTY BOARD OF EDUCATION DISTRICT 01',
    county: 'DURHAM',
    date: '2026-03-03',
    slug: 'nc-durham-public-schools',
  },
  {
    rule: 'municipal',
    contest: 'CITY OF RALEIGH MAYOR',
    county: 'DURHAM',
    date: '2026-11-03',
    slug: 'nc-raleigh-city-mayor-of-raleigh',
  },
  {
    rule: 'municipal',
    contest: 'CITY OF RALEIGH CITY COUNCIL AT-LARGE',
    county: 'DURHAM',
    date: '2026-11-03',
    slug: 'nc-raleigh-city-council-at-large',
  },
  {
    rule: 'municipal',
    contest: 'CITY OF RALEIGH CITY COUNCIL DISTRICT E',
    county: 'DURHAM',
    date: '2026-11-03',
    slug: 'nc-raleigh-city-council-district-e',
  },
  {
    rule: 'municipal',
    contest: 'TOWN OF DOBSON COMMISSIONER',
    county: 'SURRY',
    date: '2026-11-03',
    slug: 'nc-dobson-town',
  },
  {
    rule: 'soil-water',
    contest: 'ANSON - BROWN CREEK SOIL AND WATER CONSERVATION DISTRICT',
    county: 'ANSON',
    date: '2026-11-03',
    slug: 'nc-brown-creek-soil-and-water-conservation-district-board-of-supervisors',
  },
  {
    rule: 'soil-water',
    contest: 'ALBEMARLE-CAMDEN SOIL AND WATER CONSERVATION DISTRICT',
    county: 'CAMDEN',
    date: '2026-11-03',
    slug: 'nc-camden-soil-and-water-conservation-district-board-of-supervisors',
  },
  {
    rule: 'sanitary-district',
    contest: 'HAYWOOD - JUNALUSKA SANITARY DISTRICT',
    county: 'HAYWOOD',
    date: '2026-11-03',
    slug: 'nc-junaluska-sanitary-district',
  },
];

describe('the North Carolina contest map', () => {
  it('has a case for every rule', () => {
    const covered = new Set(CASES.map((c) => c.rule));
    expect(NC_CONTEST_RULES.map((rule) => rule.id).filter((id) => !covered.has(id))).toEqual([]);
  });

  it.each(CASES)('$rule places $contest', (c) => {
    expect(ruleOf(c.contest)).toBe(c.rule);
    expect(resolveOffice(row(c.contest, c.county, c.date), ncParseContext)).toBe(c.slug);
  });

  it('gives null for a contest no rule places', () => {
    const judge = 'NC DISTRICT COURT JUDGE DISTRICT 16 SEAT 02';
    expect(ruleOf(judge)).toBeNull();
    expect(resolveOffice(row(judge, 'DURHAM', '2026-11-03'), ncParseContext)).toBeNull();
    // A rule that matches but finds no office: Orange County's commissioners are not in the outputs.
    const orange = 'ORANGE COUNTY BOARD OF COMMISSIONERS DISTRICT 01';
    expect(ruleOf(orange)).toBe('county-commission');
    expect(resolveOffice(row(orange, 'ORANGE', '2026-11-03'), ncParseContext)).toBeNull();
  });

  it('gives null on a tie', () => {
    // Both Senate seats qualify, and neither has an election on this date.
    expect(resolveOffice(row('US SENATE', 'DURHAM', '2027-01-05'), ncParseContext)).toBeNull();
    // Two offices with one title in one county, on a date neither has an election.
    const sheriff = ncParseContext.offices.find((o) => o.slug === 'nc-durham-county-sheriff');
    if (sheriff === undefined) {
      expect.fail('the context holds the Durham County sheriff');
    }
    const doubled: ParseContext = {
      ...ncParseContext,
      offices: [...ncParseContext.offices, { ...sheriff, slug: 'fixture-second-sheriff' }],
    };
    expect(resolveOffice(row('DURHAM COUNTY SHERIFF', 'DURHAM', '2027-01-05'), doubled)).toBeNull();
    // On a date the real office has an election, that office is the one that qualifies.
    expect(resolveOffice(row('DURHAM COUNTY SHERIFF', 'DURHAM', '2026-11-03'), doubled)).toBe(
      'nc-durham-county-sheriff',
    );
  });

  it('picks the seat by its election date when a body has several', () => {
    expect(resolveOffice(row('US SENATE', 'DURHAM', '2028-11-07'), ncParseContext)).toBe(
      'nc-north-carolina-u-s-senator-class-3',
    );
  });

  it('reads the district, ward or seat label as the file writes it', () => {
    expect(ncDistrictText('US HOUSE OF REPRESENTATIVES DISTRICT 04')).toBe('DISTRICT 04');
    expect(ncDistrictText('CITY OF ARCHDALE CITY COUNCIL WARD 04')).toBe('WARD 04');
    expect(ncDistrictText('ROWAN-SALISBURY BOARD OF EDUCATION SEAT 04 (WEST)')).toBe('SEAT 04');
    expect(ncDistrictText('DURHAM COUNTY BOARD OF EDUCATION DISTRICT 01')).toBe('DISTRICT 01');
    expect(ncDistrictText('US SENATE')).toBeNull();
    expect(ncDistrictText('DURHAM COUNTY SHERIFF')).toBeNull();
    expect(ncDistrictText('CITY OF RALEIGH CITY COUNCIL AT-LARGE')).toBeNull();
  });
});
