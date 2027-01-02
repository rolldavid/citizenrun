import { describe, expect, it } from 'vitest';
import { fixtureFilingRow } from '../../../testing/filings.ts';
import type { ParseContext } from '../../types.ts';
import { nmParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import { nmOfficeText } from './adapter.ts';
import {
  NM_OFFICE_RULES,
  nmContestText,
  nmCountyKey,
  nmDistrictNumber,
  nmDivisionNumber,
  nmJudicialDistrict,
  resolveOffice,
  resolveOfficeWithSeat,
} from './contest-map.ts';

/** A row of the given cells on the 2026 general, its office text as the adapter writes it. */
function row(contest: string, district = '', county = '') {
  return fixtureFilingRow({
    office_text: nmOfficeText(contest, district, county),
    district_text: district === '' ? null : district,
    jurisdiction_text: county === '' ? null : county,
    election_date: '2026-11-03',
  });
}

/** One case per rule: the cells as the list writes them and the slug the rule places. */
const CASES: readonly {
  rule: string;
  contest: string;
  district?: string;
  county?: string;
  slug: string;
}[] = [
  {
    rule: 'us-senate',
    contest: 'United States Senator',
    // The context's two Senate seats, one with a 2026-11-03 election added below.
    slug: 'nm-new-mexico-u-s-senator-class-2',
  },
  {
    rule: 'us-house',
    contest: 'United States Representative',
    district: 'DISTRICT 2',
    slug: 'nm-new-mexico-u-s-representative-congressional-district-2',
  },
  {
    rule: 'statewide-executive',
    contest: 'Lieutenant Governor',
    slug: 'nm-lieutenant-governor-of-new-mexico',
  },
  {
    rule: 'state-senate',
    contest: 'State Senator',
    district: 'DISTRICT 33',
    county: 'Lincoln',
    slug: 'nm-new-mexico-state-senate-district-33',
  },
  {
    rule: 'state-house',
    contest: 'State Representative',
    district: 'DISTRICT 1',
    county: 'San Juan',
    slug: 'nm-new-mexico-state-house-district-1',
  },
  {
    rule: 'public-education-commission',
    contest: 'Public Education Commissioner',
    district: 'DISTRICT 3',
    county: 'Bernalillo',
    slug: 'nm-new-mexico-public-education-commission-district-3',
  },
  {
    rule: 'court-of-appeals',
    contest: 'Judge of the Court of Appeals Position 1',
    slug: 'nm-judge-of-the-new-mexico-court-of-appeals',
  },
  {
    rule: 'district-court',
    contest: 'District Court Judge',
    district: 'ELEVENTH JUDICIAL DISTRICT, DIVISION 06',
    county: 'San Juan',
    slug: 'nm-new-mexico-judge-of-the-eleventh-judicial-district-court',
  },
  {
    rule: 'metropolitan-court',
    contest: 'Judicial RetentionJudge of the Metropolitan Court DIVISION 10',
    district: 'DIVISION 10',
    county: 'Bernalillo',
    slug: 'nm-judge-of-the-bernalillo-county-metropolitan-court',
  },
  {
    rule: 'magistrate',
    contest: 'Magistrate Judge',
    district: 'DIVISION 4',
    county: 'San Juan',
    slug: 'nm-san-juan-county-magistrate-judge-division-4',
  },
  {
    rule: 'probate-judge',
    contest: 'Probate Judge',
    county: 'Quay',
    slug: 'nm-quay-county-probate-judge',
  },
  {
    rule: 'county-row-office',
    contest: 'County Assessor',
    county: 'Los Alamos',
    slug: 'nm-los-alamos-county-assessor',
  },
  {
    rule: 'county-commission-district',
    contest: 'County Commissioner by Commissioner District',
    district: 'DISTRICT 1',
    county: 'Bernalillo',
    slug: 'nm-bernalillo-county-board-of-county-commissioners',
  },
  {
    rule: 'county-commission-at-large',
    contest: 'County Commissioner At Large',
    county: 'Los Alamos',
    slug: 'nm-los-alamos-county-council',
  },
];

/** The fixture context with a 2026-11-03 election for the class 2 Senate seat. */
const withSenateElection: ParseContext = {
  ...nmParseContext,
  elections: [
    ...nmParseContext.elections,
    {
      key: 'nm-new-mexico-u-s-senator-class-2|2026-11-03|general|',
      officeSlug: 'nm-new-mexico-u-s-senator-class-2',
      date: '2026-11-03',
      kind: 'general',
      party: null,
    },
  ],
};

describe('the New Mexico contest map', () => {
  it('has one case per rule', () => {
    expect(CASES.map((c) => c.rule)).toEqual(NM_OFFICE_RULES.map((rule) => rule.id));
  });

  for (const c of CASES) {
    it(`contest map: ${c.rule}`, () => {
      expect(resolveOffice(row(c.contest, c.district, c.county), withSenateElection)).toBe(c.slug);
    });
  }

  it('two offices match gives null', () => {
    // Two Senate seats, neither elected on the row's date.
    expect(resolveOffice(row('United States Senator'), nmParseContext)).toBeNull();
  });

  it('places every statewide executive office and the joint ticket', () => {
    const slug = (contest: string) => resolveOffice(row(contest), nmParseContext);
    expect(slug('Governor')).toBe('nm-governor-of-new-mexico');
    expect(slug('Governor and Lieutenant Governor')).toBe('nm-governor-of-new-mexico');
    expect(slug('Secretary of State')).toBe('nm-new-mexico-secretary-of-state');
    expect(slug('Attorney General')).toBe('nm-new-mexico-attorney-general');
    expect(slug('State Auditor')).toBe('nm-new-mexico-state-auditor');
    expect(slug('State Treasurer')).toBe('nm-new-mexico-state-treasurer');
    expect(slug('Commissioner of Public Lands')).toBe('nm-new-mexico-commissioner-of-public-lands');
  });

  it('places the county row offices, the courts and the commission district spellings', () => {
    const slug = (contest: string, district: string, county: string) =>
      resolveOffice(row(contest, district, county), nmParseContext);
    expect(slug('County Sheriff', '', 'Bernalillo')).toBe('nm-bernalillo-county-sheriff');
    expect(slug('County Clerk', '', 'Catron')).toBe('nm-catron-county-clerk');
    expect(slug('County Treasurer', '', 'Quay')).toBe('nm-quay-county-treasurer');
    expect(slug('District Court Judge', '10TH JUDICIAL DISTRICT', 'Quay')).toBe(
      'nm-new-mexico-judge-of-the-tenth-judicial-district-court',
    );
    expect(
      slug(
        'Judicial RetentionDistrict Court Judge SECOND JUDICIAL DISTRICT, DIVISION 01',
        'SECOND JUDICIAL DISTRICT, DIVISION 01',
        'Bernalillo',
      ),
    ).toBe('nm-bernalillo-county-judge-of-the-second-judicial-district-court');
    expect(
      slug(
        'County Commissioner by Commissioner District',
        'COUNTY COMMISSION DIST 5',
        'Bernalillo',
      ),
    ).toBe('nm-bernalillo-county-board-of-county-commissioners-5');
    expect(slug('County Commissioner District 2', '', 'Bernalillo')).toBe(
      'nm-bernalillo-county-board-of-county-commissioners-2',
    );
    // A county with one magistrate office takes every division.
    expect(slug('Magistrate Judge', 'MAGISTRATE', 'Quay')).toBe('nm-quay-county-magistrate-judge');
    expect(slug('Magistrate Judge', 'DIVISION 2', 'Catron')).toBe(
      'nm-catron-county-magistrate-judge',
    );
  });

  it('a placeholder, a district the context lacks, a missing county and a contest outside the rules give null', () => {
    const slug = (contest: string, district: string, county: string) =>
      resolveOffice(row(contest, district, county), nmParseContext);
    // Catron's commission is the template's placeholder.
    expect(slug('County Commissioner by Commissioner District', 'DISTRICT 1', 'Catron')).toBeNull();
    expect(slug('State Representative', 'DISTRICT 2', 'San Juan')).toBeNull();
    expect(slug('State Representative', '', 'San Juan')).toBeNull();
    expect(slug('County Sheriff', '', '')).toBeNull();
    expect(slug('County Sheriff', '', 'Nowhere')).toBeNull();
    expect(slug('Magistrate Judge', '', 'San Juan')).toBeNull();
    expect(slug('Municipal Judge', 'MUNICIPAL DISTRICT 32', 'Los Alamos')).toBeNull();
    expect(slug('Judicial Retention', '', '')).toBeNull();
  });

  it('reads the contest, district, division, judicial district and county from the cells', () => {
    expect(nmContestText(row('State Representative', 'DISTRICT 4', 'San Juan'))).toBe(
      'state representative',
    );
    expect(nmDistrictNumber('DISTRICT 07')).toBe('7');
    expect(nmDistrictNumber('COUNTY COMMISSION DIST 3')).toBe('3');
    expect(nmDistrictNumber('DIVISION 2')).toBeNull();
    expect(nmDivisionNumber('MAGISTRATE COURT DIVISION 03')).toBe('3');
    expect(nmDivisionNumber('DISTRICT 1')).toBeNull();
    expect(nmJudicialDistrict('THIRTEENTH JUDICIAL DISTRICT, DIVISION 04')).toBe('thirteenth');
    expect(nmJudicialDistrict('10TH JUDICIAL DISTRICT')).toBe('tenth');
    expect(nmJudicialDistrict('14TH JUDICIAL DISTRICT')).toBeNull();
    expect(nmJudicialDistrict('DIVISION 1')).toBeNull();
    expect(nmCountyKey('Los Alamos', nmParseContext)).not.toBeNull();
    expect(nmCountyKey('los alamos', nmParseContext)).toBe(
      nmCountyKey('Los Alamos', nmParseContext),
    );
    expect(nmCountyKey('', nmParseContext)).toBeNull();
  });

  it('places districted county commissioners onto single whole-board county offices with seatLabel while keeping districted counties strict', () => {
    const withSingleBoards: ParseContext = {
      ...nmParseContext,
      jurisdictions: [
        ...nmParseContext.jurisdictions,
        { key: 'census:350017', kind: 'county', name: 'Grant County', parentKey: 'state:NM' },
        { key: 'census:350029', kind: 'county', name: 'Luna County', parentKey: 'state:NM' },
      ],
      offices: [
        ...nmParseContext.offices,
        {
          slug: 'nm-grant-county-board-of-county-commissioners',
          title: 'Grant County Board of County Commissioners',
          jurisdictionKey: 'census:350017',
          districtKey: 'tiger:county:35017',
          officeTypeId: 'county-commission',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nm-luna-county-board-of-county-commissioners',
          title: 'Luna County Board of County Commissioners',
          jurisdictionKey: 'census:350029',
          districtKey: 'tiger:county:35029',
          officeTypeId: 'county-commission',
          seats: 1,
          placeholder: false,
        },
      ],
    };

    expect(
      resolveOfficeWithSeat(
        row('County Commissioner by Commissioner District', 'DISTRICT 1', 'Grant'),
        withSingleBoards,
      ),
    ).toEqual({
      officeSlug: 'nm-grant-county-board-of-county-commissioners',
      seatLabel: 'district-1',
    });
    expect(
      resolveOfficeWithSeat(row('County Commissioner District 3', '', 'Luna'), withSingleBoards),
    ).toEqual({
      officeSlug: 'nm-luna-county-board-of-county-commissioners',
      seatLabel: 'district-3',
    });
    // Districted county (Bernalillo) matches exact district with null seatLabel and refuses unknown districts.
    expect(
      resolveOfficeWithSeat(
        row('County Commissioner District 2', '', 'Bernalillo'),
        withSingleBoards,
      ),
    ).toEqual({
      officeSlug: 'nm-bernalillo-county-board-of-county-commissioners-2',
      seatLabel: null,
    });
    expect(
      resolveOfficeWithSeat(
        row('County Commissioner District 9', '', 'Bernalillo'),
        withSingleBoards,
      ),
    ).toBeNull();
    // Placeholder (Catron) and Los Alamos County Council remain null for districted commissioners.
    expect(
      resolveOfficeWithSeat(row('County Commissioner District 1', '', 'Catron'), withSingleBoards),
    ).toBeNull();
    expect(
      resolveOfficeWithSeat(
        row('County Commissioner District 1', '', 'Los Alamos'),
        withSingleBoards,
      ),
    ).toBeNull();
  });
});
