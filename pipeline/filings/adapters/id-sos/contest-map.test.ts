import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { fixtureFilingRow } from '../../../testing/filings.ts';
import type { ParseContext } from '../../types.ts';
import { idParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import { ID_SOS_CONTEST_RULES, contestRuleOf, idOfficeText, resolveOffice } from './contest-map.ts';

/** A row with the given office text, on the given election date and party. */
function row(office: string, date = '2026-05-19', party: string | null = null): AllowedFilingRow {
  return fixtureFilingRow({
    office_text: office,
    district_text: null,
    jurisdiction_text: null,
    party,
    election_date: date,
  });
}

/** One case per rule: the office text as the adapter writes it from the saved list and the slug of the parse-context fixture. */
const CASES: readonly { rule: string; office: string; party?: string; slug: string }[] = [
  { rule: 'us-senate', office: 'United States Senator', slug: 'id-idaho-u-s-senator-class-2' },
  {
    rule: 'us-house',
    office: 'United States Representative, District 2',
    slug: 'id-idaho-u-s-representative-congressional-district-2',
  },
  {
    rule: 'statewide',
    office: 'Superintendent of Public Instruction',
    slug: 'id-idaho-superintendent-of-public-instruction',
  },
  {
    rule: 'state-senate',
    office: 'State Senator, District 16',
    slug: 'id-idaho-state-senate-district-16',
  },
  {
    rule: 'state-house',
    office: 'State Representative, District 1, Seat B',
    slug: 'id-idaho-state-representative-district-1-position-b',
  },
  {
    rule: 'supreme-court',
    office: 'Supreme Court Justice, C',
    slug: 'id-justice-of-the-idaho-supreme-court',
  },
  {
    rule: 'court-of-appeals',
    office: 'Appellate Court Justice, D',
    slug: 'id-judge-of-the-idaho-court-of-appeals',
  },
  {
    rule: 'district-judge',
    office: 'District Judge, District 4, Seat Ada A',
    slug: 'id-idaho-district-judge-fourth-judicial-district',
  },
  {
    rule: 'magistrate-judge',
    office: 'Magistrate Judge, Ada',
    slug: 'id-ada-county-magistrate-judge',
  },
  {
    rule: 'county-office',
    office: 'County Clerk, Ada',
    slug: 'id-ada-county-clerk-of-the-district-court',
  },
  {
    rule: 'precinct-committee',
    office: 'Precinct Committeemen, Ada - 1101',
    party: 'democratic',
    slug: 'id-ada-county-democratic-party-precinct-committeeman',
  },
  {
    rule: 'community-college',
    office: 'Community College, College Of Western Idaho, Seat 2',
    slug: 'id-college-of-western-idaho-board-of-trustees',
  },
  {
    rule: 'highway-district',
    office: 'Highway District Commissioner (County Wide), Ada County Highway District, Seat 4',
    slug: 'id-ada-county-highway-district-board-of-commissioners',
  },
];

describe('the Idaho contest map', () => {
  it('has one case per rule', () => {
    expect(CASES.map((c) => c.rule)).toEqual(ID_SOS_CONTEST_RULES.map((rule) => rule.id));
  });

  for (const c of CASES) {
    it(`contest map: ${c.rule}`, () => {
      expect(contestRuleOf(c.office)).toBe(c.rule);
      expect(resolveOffice(row(c.office, '2026-05-19', c.party ?? null), idParseContext)).toBe(
        c.slug,
      );
    });
  }

  it('two offices match gives null', () => {
    // Both Senate classes qualify and neither has an election on the date.
    expect(resolveOffice(row('United States Senator', '2027-05-18'), idParseContext)).toBeNull();
    // On the 2026 dates the class with the election is the seat.
    expect(resolveOffice(row('United States Senator', '2026-11-03'), idParseContext)).toBe(
      'id-idaho-u-s-senator-class-2',
    );
  });

  it('places each statewide office by the template title', () => {
    for (const [office, slug] of [
      ['Governor', 'id-governor-of-idaho'],
      ['Lieutenant Governor', 'id-lieutenant-governor-of-idaho'],
      ['Secretary of State', 'id-idaho-secretary-of-state'],
      ['State Controller', 'id-idaho-state-controller'],
      ['State Treasurer', 'id-idaho-state-treasurer'],
      ['Attorney General', 'id-attorney-general-of-idaho'],
    ] as const) {
      expect(resolveOffice(row(office), idParseContext)).toBe(slug);
    }
  });

  it('places a House seat by the position the row names, never by the district alone', () => {
    expect(resolveOffice(row('State Representative, District 1, Seat A'), idParseContext)).toBe(
      'id-idaho-state-representative-district-1-position-a',
    );
    expect(contestRuleOf('State Representative, District 1')).toBeNull();
    expect(resolveOffice(row('State Representative, District 1'), idParseContext)).toBeNull();
    // A district the context lacks places nothing.
    expect(
      resolveOffice(row('State Representative, District 35, Seat A'), idParseContext),
    ).toBeNull();
  });

  it('places each county office the list names by the template title', () => {
    for (const [office, slug] of [
      ['County Commissioner, Ada, Seat 2', 'id-ada-county-board-of-county-commissioners'],
      ['County Treasurer, Ada', 'id-ada-county-treasurer'],
      ['County Assessor, Ada', 'id-ada-county-assessor'],
      ['County Coroner, Ada', 'id-ada-county-coroner'],
      ['County Sheriff, Ada', 'id-ada-county-sheriff'],
      ['County Prosecuting Attorney, Ada', 'id-ada-county-prosecuting-attorney'],
      ['County Coroner, Power', 'id-power-county-coroner'],
    ] as const) {
      expect(resolveOffice(row(office), idParseContext)).toBe(slug);
    }
  });

  it('routes county commissioner filings to per-district seats when present', () => {
    const districtContext: ParseContext = {
      ...idParseContext,
      offices: [
        ...idParseContext.offices.filter(
          (o) => o.slug !== 'id-ada-county-board-of-county-commissioners',
        ),
        {
          slug: 'id-ada-county-commissioner-district-1',
          officeTypeId: 'county-commission',
          title: 'Ada County Commissioner, District 1',
          jurisdictionKey: 'census:1',
          districtKey: 'parent_fallback:census:1:district-1',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'id-ada-county-commissioner-district-2',
          officeTypeId: 'county-commission',
          title: 'Ada County Commissioner, District 2',
          jurisdictionKey: 'census:1',
          districtKey: 'parent_fallback:census:1:district-2',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'id-ada-county-commissioner-district-3',
          officeTypeId: 'county-commission',
          title: 'Ada County Commissioner, District 3',
          jurisdictionKey: 'census:1',
          districtKey: 'parent_fallback:census:1:district-3',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'id-owyhee-county-commissioner-district-1',
          officeTypeId: 'county-commission',
          title: 'Owyhee County Commissioner, District 1',
          jurisdictionKey: 'census:2',
          districtKey: 'parent_fallback:census:2:district-1',
          seats: 1,
          placeholder: false,
        },
      ],
    };
    expect(resolveOffice(row('County Commissioner, Ada, Seat 1'), districtContext)).toBe(
      'id-ada-county-commissioner-district-1',
    );
    expect(resolveOffice(row('County Commissioner, Ada, Seat 2'), districtContext)).toBe(
      'id-ada-county-commissioner-district-2',
    );
    expect(resolveOffice(row('County Commissioner, Ada, Seat 3'), districtContext)).toBe(
      'id-ada-county-commissioner-district-3',
    );
    expect(resolveOffice(row('County Commissioner, Owyhee , Seat 1'), districtContext)).toBe(
      'id-owyhee-county-commissioner-district-1',
    );
  });

  it("places a precinct committee seat by the county and the row's party", () => {
    const office = 'Precinct Committeemen, Ada - 1101';
    expect(resolveOffice(row(office, '2026-05-19', 'republican'), idParseContext)).toBe(
      'id-ada-county-republican-party-precinct-committeeman',
    );
    // No party, or a party with no committee office in the county, places nothing.
    expect(resolveOffice(row(office), idParseContext)).toBeNull();
    expect(resolveOffice(row(office, '2026-05-19', 'libertarian'), idParseContext)).toBeNull();
  });

  it("strips a primary pair's party suffix before matching", () => {
    expect(resolveOffice(row('County Clerk, Ada (Republican)'), idParseContext)).toBe(
      'id-ada-county-clerk-of-the-district-court',
    );
    expect(contestRuleOf('State Senator, District 16 (Non-Partisan)')).toBe('state-senate');
  });

  it('a row outside the rules keeps a null hint', () => {
    expect(contestRuleOf('Port, Port Of Lewiston')).toBeNull();
    expect(resolveOffice(row('Port, Port Of Lewiston'), idParseContext)).toBeNull();
  });

  it('writes the office text from the office, district and seat cells', () => {
    expect(idOfficeText('Governor', '', '')).toBe('Governor');
    expect(idOfficeText('State Representative', '07', 'B')).toBe(
      'State Representative, District 7, Seat B',
    );
    expect(idOfficeText('County Commissioner', 'Twin Falls', '2')).toBe(
      'County Commissioner, Twin Falls, Seat 2',
    );
    expect(idOfficeText('Supreme Court Justice', 'C', '')).toBe('Supreme Court Justice, C');
  });

  it('the fixture context holds no officeholder', () => {
    const context: ParseContext = idParseContext;
    expect(context.officeholders).toEqual([]);
  });
});
