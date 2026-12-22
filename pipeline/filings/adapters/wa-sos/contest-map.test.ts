import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { fixtureFilingRow } from '../../../testing/filings.ts';
import { normaliseOfficeText } from '../../filing-key.ts';
import type { ParseContext } from '../../types.ts';
import { waParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import { WA_CONTEST_RULES, resolveOffice } from './contest-map.ts';

/** A row whose office, district and jurisdiction texts are given; every other field a fixture value. */
function row(
  officeText: string,
  districtText: string | null,
  jurisdictionText: string | null,
): AllowedFilingRow {
  return fixtureFilingRow({
    office_text: officeText,
    district_text: districtText,
    jurisdiction_text: jurisdictionText,
  });
}

/** One case per rule: an s04-expand office's title (with its district label in its own column where the case says so) and the slug it places. */
const CASES: readonly {
  rule: string;
  office: string;
  district: string | null;
  jurisdiction: string | null;
  slug: string;
}[] = [
  {
    rule: 'statewide',
    office: 'Secretary of State',
    district: null,
    jurisdiction: 'Washington',
    slug: 'wa-washington-secretary-of-state',
  },
  {
    rule: 'party-committee',
    office: 'Thurston County Democratic Party Precinct Committee Officer',
    district: null,
    jurisdiction: 'Thurston County Democratic Party',
    slug: 'wa-thurston-county-democratic-party-precinct-committee-officer',
  },
  {
    rule: 'public-utility-district',
    office: 'Mason County Public Utility District 3 Commissioner',
    district: 'District 2',
    jurisdiction: 'Mason County Public Utility District 3',
    slug: 'wa-mason-county-public-utility-district-3-commissioner-district-2',
  },
  {
    rule: 'fire-protection-district',
    office: 'Thurston County Fire Protection District 3 Commissioner',
    district: null,
    jurisdiction: 'Thurston County Fire Protection District 3',
    slug: 'wa-thurston-county-fire-protection-district-3-commissioner',
  },
  {
    rule: 'water-sewer-district',
    office: 'Belfair Water District Commissioner',
    district: null,
    jurisdiction: 'Belfair Water District',
    slug: 'wa-belfair-water-district-commissioner',
  },
  {
    rule: 'port-district',
    office: 'Port of Allyn Commissioner, District 1',
    district: null,
    jurisdiction: 'Port of Allyn',
    slug: 'wa-port-of-allyn-commissioner-district-1',
  },
  {
    rule: 'park-and-recreation-district',
    office: 'Adams County (othello) Park and Recreation District 1 Commissioner',
    district: null,
    jurisdiction: 'Adams County (othello) Park and Recreation District 1',
    slug: 'wa-adams-county-othello-park-and-recreation-district-1-commissioner',
  },
  {
    rule: 'cemetery-district',
    office: 'Mason County Cemetery District 1 Commissioner',
    district: null,
    jurisdiction: 'Mason County Cemetery District 1',
    slug: 'wa-mason-county-cemetery-district-1-commissioner',
  },
  {
    rule: 'school-district',
    office: 'Olympia School District Director',
    district: null,
    jurisdiction: 'Olympia School District',
    slug: 'wa-olympia-school-district-director',
  },
  {
    rule: 'county',
    office: 'Thurston County Commissioner',
    district: 'District 4',
    jurisdiction: 'Thurston County',
    slug: 'wa-thurston-county-commissioner-district-4',
  },
  {
    rule: 'municipality',
    office: 'Bucoda town Mayor',
    district: null,
    jurisdiction: 'Bucoda town',
    slug: 'wa-bucoda-town-mayor',
  },
];

/** The id of the first rule whose expression matches the row's text. */
function firstRule(input: AllowedFilingRow): string | null {
  const district = input.district_text === null ? '' : ` ${input.district_text}`;
  const text = normaliseOfficeText(`${input.office_text}${district}`);
  return WA_CONTEST_RULES.find((contestRule) => contestRule.test.test(text))?.id ?? null;
}

describe('WA contest map', () => {
  it('has one case per rule', () => {
    const extraRules = ['us-senate', 'us-house', 'state-senate', 'state-house'];
    expect([...CASES.map((c) => c.rule), ...extraRules].sort()).toEqual(
      WA_CONTEST_RULES.map((r) => r.id).sort(),
    );
  });

  for (const c of CASES) {
    it(`rule ${c.rule} places its case`, () => {
      const input = row(c.office, c.district, c.jurisdiction);
      expect(firstRule(input)).toBe(c.rule);
      expect(resolveOffice(input, waParseContext)).toBe(c.slug);
    });
  }

  it('reads case and spacing loosely and a district written after a comma', () => {
    expect(
      resolveOffice(
        row('  THURSTON COUNTY   Commissioner, District 2', null, null),
        waParseContext,
      ),
    ).toBe('wa-thurston-county-commissioner-district-2');
    expect(
      resolveOffice(row('Port of Allyn Commissioner', 'District 3', null), waParseContext),
    ).toBe('wa-port-of-allyn-commissioner-district-3');
  });

  it('keeps roles of one jurisdiction apart', () => {
    expect(resolveOffice(row('Bucoda town Council Member', null, null), waParseContext)).toBe(
      'wa-bucoda-town-council-member',
    );
    expect(resolveOffice(row('Mason County Sheriff', null, null), waParseContext)).toBe(
      'wa-mason-county-sheriff',
    );
  });

  it('places federal, legislative, and City/Town of VoteWA contest titles', () => {
    const expanded: ParseContext = {
      ...waParseContext,
      offices: [
        ...waParseContext.offices,
        {
          slug: 'wa-us-senator-class-1',
          jurisdictionKey: 'state:WA',
          districtKey: 'tiger:state:53',
          officeTypeId: 'us-senate',
          title: 'U.S. Senator, Class 1',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'wa-us-senator-class-3',
          jurisdictionKey: 'state:WA',
          districtKey: 'tiger:state:53',
          officeTypeId: 'us-senate',
          title: 'U.S. Senator, Class 3',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'wa-us-house-7',
          jurisdictionKey: 'state:WA',
          districtKey: 'tiger:cd:5307',
          officeTypeId: 'us-house',
          title: 'U.S. Representative, Congressional District 7',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'wa-state-senate-22',
          jurisdictionKey: 'state:WA',
          districtKey: 'tiger:sldu:53022',
          officeTypeId: 'state-senate',
          title: 'State Senator, District 22',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'wa-state-house-22-pos-1',
          jurisdictionKey: 'state:WA',
          districtKey: 'tiger:sldl:53022',
          officeTypeId: 'state-house',
          title: 'State Representative, District 22, Position 1',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'wa-bucoda-council-pos-4',
          jurisdictionKey: 'census:136133',
          districtKey: 'parent_fallback:census:136133:position-4',
          officeTypeId: 'city-council',
          title: 'Bucoda town Council Member, Position 4',
          seats: 1,
          placeholder: false,
        },
      ],
      elections: [],
    };
    expect(
      resolveOffice(
        fixtureFilingRow({
          office_text: 'U.S. Senator',
          district_text: null,
          jurisdiction_text: null,
          election_date: '2024-11-05',
        }),
        expanded,
      ),
    ).toBe('wa-us-senator-class-1');
    expect(
      resolveOffice(row('Congressional District 7 U.S. Representative', null, null), expanded),
    ).toBe('wa-us-house-7');
    expect(resolveOffice(row('Legislative District 22 State Senator', null, null), expanded)).toBe(
      'wa-state-senate-22',
    );
    expect(
      resolveOffice(
        row('Legislative District 22 State Representative Pos. 1', null, null),
        expanded,
      ),
    ).toBe('wa-state-house-22-pos-1');
    expect(resolveOffice(row('TOWN OF BUCODA Mayor', null, null), expanded)).toBe(
      'wa-bucoda-town-mayor',
    );
    expect(resolveOffice(row('TOWN OF BUCODA Council Position No. 4', null, null), expanded)).toBe(
      'wa-bucoda-council-pos-4',
    );
  });

  it('gives null for a text no rule matches', () => {
    const input = row('President and Vice President', null, null);
    expect(firstRule(input)).toBeNull();
    expect(resolveOffice(input, waParseContext)).toBeNull();
  });

  it('gives null when two offices both qualify', () => {
    // Five Thurston County commissioner seats; the text names none of them.
    const input = row('Thurston County Commissioner', null, 'Thurston County');
    expect(firstRule(input)).toBe('county');
    expect(resolveOffice(input, waParseContext)).toBeNull();
  });

  it('gives null when a rule matches but finds no office', () => {
    // A label the jurisdiction's offices do not carry, and a jurisdiction the context lacks.
    expect(
      resolveOffice(row('Thurston County Commissioner', 'District 9', null), waParseContext),
    ).toBeNull();
    expect(resolveOffice(row('Fixture County Sheriff', null, null), waParseContext)).toBeNull();
  });
});
