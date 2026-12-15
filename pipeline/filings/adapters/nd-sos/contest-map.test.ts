import { describe, expect, it } from 'vitest';
import { fixtureFilingRow } from '../../../testing/filings.ts';
import type { ParseContext } from '../../types.ts';
import { ndParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import { ndOfficeText } from './adapter.ts';
import {
  ND_OFFICE_RULES,
  ndContestText,
  ndCountyKey,
  ndDistrictLabel,
  ndJudicialDistrictKey,
  resolveOffice,
} from './contest-map.ts';

/** A row of the given cells on the 2026 general, its office text as the adapter writes it. */
function row(shown: string, district = '', county = 'STATE') {
  return fixtureFilingRow({
    office_text: ndOfficeText(shown, district, county),
    district_text: district === '' ? null : district,
    jurisdiction_text: county === 'STATE' ? null : county,
    election_date: '2026-11-03',
  });
}

/** One case per rule: the cells as the saved list writes them and the slug the rule places. */
const CASES: readonly {
  rule: string;
  shown: string;
  district?: string;
  county?: string;
  slug: string;
}[] = [
  {
    rule: 'us-house',
    shown: 'Representative in Congress',
    slug: 'nd-north-dakota-u-s-representative-congressional-district-at-large',
  },
  {
    rule: 'statewide-executive',
    shown: 'Agriculture Commissioner',
    slug: 'nd-agriculture-commissioner-of-north-dakota',
  },
  {
    rule: 'supreme-court',
    shown: 'Justice of the Supreme Court Unexpired 8-Year Term',
    slug: 'nd-justice-of-the-north-dakota-supreme-court',
  },
  {
    rule: 'state-senate',
    shown: 'State Senator',
    district: 'District 07',
    slug: 'nd-north-dakota-state-senate-district-7',
  },
  {
    rule: 'state-house',
    shown: 'State Representative',
    district: 'District 11',
    slug: 'nd-north-dakota-state-house-district-11',
  },
  {
    rule: 'district-court',
    shown: 'Judge of the District Court No. 10 Unexpired 4-Year Term',
    district: 'East Central',
    slug: 'nd-north-dakota-district-judge-east-central-judicial-district-judgeship-no-10',
  },
  {
    rule: 'county-row-office',
    shown: 'County Sheriff',
    county: 'Burleigh',
    slug: 'nd-burleigh-county-sheriff',
  },
  {
    rule: 'county-commission',
    shown: 'County Commissioner',
    county: 'Burleigh',
    slug: 'nd-burleigh-county-board-of-commissioners',
  },
  {
    rule: 'soil-conservation-district',
    shown: 'Supervisor, Soil Conservation District',
    district: 'Cass County Soil Conservation District',
    county: 'Cass',
    slug: 'nd-cass-county-soil-conservation-district-supervisor',
  },
];

/** The context with one more office of an existing office's type and place. */
function withTwin(slug: string, twin: string): ParseContext {
  const office = ndParseContext.offices.find((o) => o.slug === slug);
  if (office === undefined) {
    throw new Error('no such office in the context');
  }
  const elections = ndParseContext.elections
    .filter((e) => e.officeSlug === slug)
    .map((e) => ({ ...e, key: e.key.replace(slug, twin), officeSlug: twin }));
  return {
    ...ndParseContext,
    offices: [...ndParseContext.offices, { ...office, slug: twin }],
    elections: [...ndParseContext.elections, ...elections],
  };
}

describe('the North Dakota contest map', () => {
  it('has one case per rule', () => {
    expect(CASES.map((c) => c.rule)).toEqual(ND_OFFICE_RULES.map((rule) => rule.id));
  });

  for (const c of CASES) {
    it(`contest map: ${c.rule}`, () => {
      expect(resolveOffice(row(c.shown, c.district, c.county), ndParseContext)).toBe(c.slug);
    });
  }

  it('two offices match gives null', () => {
    const twin = withTwin('nd-burleigh-county-sheriff', 'nd-burleigh-county-sheriff-copy');
    expect(resolveOffice(row('County Sheriff', '', 'Burleigh'), twin)).toBeNull();
    const twinHouse = withTwin(
      'nd-north-dakota-state-house-district-11',
      'nd-north-dakota-state-house-district-11-copy',
    );
    expect(resolveOffice(row('State Representative', 'District 11'), twinHouse)).toBeNull();
  });

  it('places the other statewide offices of the saved list, unexpired seats on their office', () => {
    const cases: readonly [string, string][] = [
      ['Secretary of State', 'nd-secretary-of-state-of-north-dakota'],
      ['Attorney General', 'nd-attorney-general-of-north-dakota'],
      ['Tax Commissioner', 'nd-tax-commissioner-of-north-dakota'],
      ['Public Service Commissioner', 'nd-public-service-commissioner-of-north-dakota'],
      [
        'Public Service Commissioner Unexpired 2-Year Term',
        'nd-public-service-commissioner-of-north-dakota',
      ],
      [
        'Superintendent of Public Instruction Unexpired 2-Year Term',
        'nd-north-dakota-superintendent-of-public-instruction',
      ],
      ['Justice of the Supreme Court', 'nd-justice-of-the-north-dakota-supreme-court'],
    ];
    for (const [shown, slug] of cases) {
      expect(resolveOffice(row(shown), ndParseContext)).toBe(slug);
    }
  });

  it("the House's sub-district labels place on the mapper's keys", () => {
    // The 2026 list holds no District 4 contest; the cell is written as the list writes others.
    expect(resolveOffice(row('State Representative', 'District 04A'), ndParseContext)).toBe(
      'nd-north-dakota-state-house-district-4a',
    );
    expect(resolveOffice(row('State Representative', 'District 4B'), ndParseContext)).toBe(
      'nd-north-dakota-state-house-district-4b',
    );
    // A bare House 4 names no district; a Senate seat is never lettered.
    expect(resolveOffice(row('State Representative', 'District 04'), ndParseContext)).toBeNull();
    expect(resolveOffice(row('State Senator', 'District 04A'), ndParseContext)).toBeNull();
  });

  it('places the county row offices and every commission spelling of the list', () => {
    expect(resolveOffice(row('County Auditor', '', 'Burleigh'), ndParseContext)).toBe(
      'nd-burleigh-county-auditor',
    );
    expect(resolveOffice(row('County Recorder', '', 'Slope'), ndParseContext)).toBe(
      'nd-slope-county-recorder',
    );
    expect(resolveOffice(row('County Treasurer', '', 'Slope'), ndParseContext)).toBe(
      'nd-slope-county-treasurer',
    );
    expect(resolveOffice(row("County State's Attorney", '', 'Cass'), ndParseContext)).toBe(
      'nd-cass-county-state-s-attorney',
    );
    for (const shown of [
      'County Commissioner Unexpired 2-Year Term',
      'County Commissioner By District',
      'County Commissioner At-Large By District',
    ]) {
      expect(resolveOffice(row(shown, 'District 3', 'Burleigh'), ndParseContext)).toBe(
        'nd-burleigh-county-board-of-commissioners',
      );
    }
  });

  it('a placeholder, a county the context lacks and a contest outside the rules give null', () => {
    // Cass and Slope counties' commissions are placeholder offices in the expansion.
    expect(
      resolveOffice(row('County Commissioner Cass', 'District 2', 'Cass'), ndParseContext),
    ).toBeNull();
    expect(resolveOffice(row('County Sheriff', '', 'Divide'), ndParseContext)).toBeNull();
    expect(resolveOffice(row('County Auditor/Treasurer', '', 'Adams'), ndParseContext)).toBeNull();
    expect(
      resolveOffice(row('County Recorder/Clerk of District Court', '', 'Slope'), ndParseContext),
    ).toBeNull();
    expect(
      resolveOffice(row('Director, Garrison Diversion Conservancy', '', 'Cass'), ndParseContext),
    ).toBeNull();
    expect(
      resolveOffice(row('Judge of the District Court No. 3', 'Northwest'), ndParseContext),
    ).toBeNull();
    expect(resolveOffice(row('Governor'), ndParseContext)).toBeNull();
  });

  it('reads the contest, the district label, the judicial district and the county from the cells', () => {
    expect(
      ndContestText(
        row(
          'Supervisor, Soil Conservation District  Unexpired 2-Year Term',
          'Adams County Soil Conservation District',
          'Adams',
        ),
      ),
    ).toBe('supervisor, soil conservation district');
    expect(ndContestText(row('County Commissioner Cass', 'District 2', 'Cass'))).toBe(
      'county commissioner cass',
    );
    expect(ndDistrictLabel('District 07')).toBe('7');
    expect(ndDistrictLabel('District 04A')).toBe('4A');
    expect(ndDistrictLabel('Districts At-Large')).toBeNull();
    expect(ndDistrictLabel(null)).toBeNull();
    expect(ndJudicialDistrictKey('East Central', ndParseContext)).toBe(
      'county_union:ND:court-east-central',
    );
    expect(ndJudicialDistrictKey('Northeast', ndParseContext)).toBeNull();
    expect(ndCountyKey('Burleigh', ndParseContext)).toBe('census:131854');
    expect(ndCountyKey('Divide', ndParseContext)).toBeNull();
    expect(ndCountyKey(null, ndParseContext)).toBeNull();
  });
});
