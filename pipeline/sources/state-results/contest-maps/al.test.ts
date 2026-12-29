import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ContestOffice, ParseContext } from '../../../filings/types.ts';
import { SOURCE as alSource } from '../al.ts';
import { resolveResultContest } from '../contest.ts';
import type { InventoryResolveContext } from '../contest.ts';
import { resolveOffice } from './al.ts';

const DIR = join(import.meta.dirname, '../../__fixtures__/state-results-3/al');
const URL_OF = 'https://www.sos.alabama.gov/sites/default/files/election-2024/2024-General.zip';
const EMPTY_INVENTORY: InventoryResolveContext = { rules: [], units: [], offices: [] };

const OFFICES: readonly ContestOffice[] = [
  {
    slug: 'al-us-senator-class-2',
    title: 'U.S. Senator, Class 2',
    jurisdictionKey: 'state:AL',
    districtKey: 'tiger:state:01',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'al-us-senator-class-3',
    title: 'U.S. Senator, Class 3',
    jurisdictionKey: 'state:AL',
    districtKey: 'tiger:state:01',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'al-us-house-6',
    title: 'U.S. Representative, Congressional District 6',
    jurisdictionKey: 'state:AL',
    districtKey: 'tiger:cd:0106',
    officeTypeId: 'us-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'al-us-house-7',
    title: 'U.S. Representative, Congressional District 7',
    jurisdictionKey: 'state:AL',
    districtKey: 'tiger:cd:0107',
    officeTypeId: 'us-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'al-psc-president',
    title: 'President, Public Service Commission',
    jurisdictionKey: 'state:AL',
    districtKey: 'tiger:state:01',
    officeTypeId: 'utility-commission',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'al-chief-justice',
    title: 'Chief Justice of the Supreme Court of Alabama',
    jurisdictionKey: 'state:AL',
    districtKey: 'tiger:state:01',
    officeTypeId: 'state-appellate-judge',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'al-associate-justice',
    title: 'Associate Justice of the Supreme Court of Alabama',
    jurisdictionKey: 'state:AL',
    districtKey: 'tiger:state:01',
    officeTypeId: 'state-appellate-judge',
    seats: 8,
    placeholder: false,
  },
];

const PARSE: ParseContext = {
  state: 'AL',
  today: '2026-12-21',
  checkedAt: '2026-12-21T00:00:00Z',
  jurisdictions: [],
  districts: [],
  offices: [...OFFICES],
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('Alabama results contest map', () => {
  it('places measured 2024 general and 2020 primary runoff federal and statewide contests', async () => {
    const general = await alSource.parse(
      new Uint8Array(readFileSync(join(DIR, '2024-General-Precinct-Level-Results.zip'))),
      '2024-11-05',
    );
    const find = (list: typeof general, name: string, party: string | null = null) => {
      const tally = list.find((t) => t.contestName === name && t.partyText === party);
      if (tally === undefined) throw new Error(`missing tally ${name} ${party ?? ''}`);
      return tally;
    };

    expect(
      resolveResultContest(
        'AL',
        find(general, 'UNITED STATES REPRESENTATIVE, 6TH CONGRESSIONAL DISTRICT'),
        '2024-11-05',
        URL_OF,
        PARSE,
        alSource,
        EMPTY_INVENTORY,
      ),
    ).toEqual({ officeSlug: 'al-us-house-6', kind: 'general', party: null, electionKey: null });
    expect(
      resolveResultContest(
        'AL',
        find(general, 'UNITED STATES REPRESENTATIVE, 7TH CONGRESSIONAL DISTRICT'),
        '2024-11-05',
        URL_OF,
        PARSE,
        alSource,
        EMPTY_INVENTORY,
      ),
    ).toEqual({ officeSlug: 'al-us-house-7', kind: 'general', party: null, electionKey: null });
    expect(
      resolveResultContest(
        'AL',
        find(general, 'PRESIDENT, PUBLIC SERVICE COMMISSION'),
        '2024-11-05',
        URL_OF,
        PARSE,
        alSource,
        EMPTY_INVENTORY,
      ),
    ).toEqual({ officeSlug: 'al-psc-president', kind: 'general', party: null, electionKey: null });
    expect(
      resolveResultContest(
        'AL',
        find(general, 'CHIEF JUSTICE OF THE SUPREME COURT'),
        '2024-11-05',
        URL_OF,
        PARSE,
        alSource,
        EMPTY_INVENTORY,
      ),
    ).toEqual({ officeSlug: 'al-chief-justice', kind: 'general', party: null, electionKey: null });
    // Multi-seat Associate Justice places are never collapsed onto the multi-seat template office.
    expect(
      resolveResultContest(
        'AL',
        find(general, 'ASSOCIATE JUSTICE OF THE SUPREME COURT, PLACE 1'),
        '2024-11-05',
        URL_OF,
        PARSE,
        alSource,
        EMPTY_INVENTORY,
      ),
    ).toBeNull();

    const runoff = await alSource.parse(
      new Uint8Array(readFileSync(join(DIR, '2020-Primary-Runoff-Precinct-Results.zip'))),
      '2020-07-14',
    );
    expect(
      resolveResultContest(
        'AL',
        find(runoff, 'UNITED STATES SENATOR', 'REP'),
        '2020-07-14',
        URL_OF,
        PARSE,
        alSource,
        EMPTY_INVENTORY,
      ),
    ).toEqual({
      officeSlug: 'al-us-senator-class-2',
      kind: 'primary_runoff',
      party: 'republican',
      electionKey: null,
    });
    // Pre-2024 congressional districts (before the court-ordered remedial map) are refused.
    expect(
      resolveResultContest(
        'AL',
        find(runoff, 'UNITED STATES REPRESENTATIVE, 1ST CONGRESSIONAL DISTRICT', 'DEM'),
        '2020-07-14',
        URL_OF,
        PARSE,
        alSource,
        EMPTY_INVENTORY,
      ),
    ).toBeNull();
  });

  it('rejects pre-2024 U.S. House dates and invalid ordinals', () => {
    const baseRow = {
      name: 'Fixture',
      first_name: null,
      middle_name: null,
      last_name: null,
      suffix: null,
      office_text: 'UNITED STATES REPRESENTATIVE, 6TH CONGRESSIONAL DISTRICT',
      district_text: null,
      jurisdiction_text: null,
      party: null,
      filed_on: null,
      status: 'filed' as const,
      election_date: '2022-11-08',
      source_url: URL_OF,
    };
    expect(resolveOffice(baseRow, PARSE)).toBeNull();
    expect(
      resolveOffice(
        {
          ...baseRow,
          election_date: '2024-11-05',
          office_text: 'UNITED STATES REPRESENTATIVE, 6ND CONGRESSIONAL DISTRICT',
        },
        PARSE,
      ),
    ).toBeNull();
  });

  it('places State Board of Education, single-judge courts, statewide executives, and legislative contests from 2024/2026', async () => {
    const general = await alSource.parse(
      new Uint8Array(readFileSync(join(DIR, '2024-General-Precinct-Level-Results.zip'))),
      '2024-11-05',
    );
    const expanded: ParseContext = {
      ...PARSE,
      offices: [
        ...OFFICES,
        {
          slug: 'al-sboe-5',
          title: 'State Board of Education Member, District 5',
          jurisdictionKey: 'state:AL',
          districtKey: 'parent_fallback:state:AL:district-5',
          officeTypeId: 'state-education-board',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'al-circuit-2',
          title: 'Circuit Judge, 2nd Judicial Circuit',
          jurisdictionKey: 'state:AL',
          districtKey: 'state:AL',
          officeTypeId: 'trial-judge',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'al-autauga-district-judge',
          title: 'Autauga County District Judge',
          jurisdictionKey: 'census:100001',
          districtKey: 'tiger:county:01001',
          officeTypeId: 'trial-judge',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'al-governor',
          title: 'Governor of Alabama',
          jurisdictionKey: 'state:AL',
          districtKey: 'tiger:state:01',
          officeTypeId: 'governor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'al-house-71',
          title: 'State Representative, District 71',
          jurisdictionKey: 'state:AL',
          districtKey: 'tiger:sldl:01071',
          officeTypeId: 'state-house',
          seats: 1,
          placeholder: false,
        },
      ],
    };
    const find = (name: string) => {
      const tally = general.find((t) => t.contestName === name);
      if (tally === undefined) throw new Error(`missing tally ${name}`);
      return tally;
    };
    expect(
      resolveResultContest(
        'AL',
        find('STATE BOARD OF EDUCATION MEMBER DISTRICT 5'),
        '2024-11-05',
        URL_OF,
        expanded,
        alSource,
        EMPTY_INVENTORY,
      ),
    ).toEqual({ officeSlug: 'al-sboe-5', kind: 'general', party: null, electionKey: null });
    expect(
      resolveResultContest(
        'AL',
        find('CIRCUIT COURT JUDGE, 2ND JUDICIAL CIRCUIT'),
        '2024-11-05',
        URL_OF,
        expanded,
        alSource,
        EMPTY_INVENTORY,
      ),
    ).toEqual({ officeSlug: 'al-circuit-2', kind: 'general', party: null, electionKey: null });
    expect(
      resolveResultContest(
        'AL',
        find('DISTRICT COURT JUDGE, AUTAUGA COUNTY'),
        '2024-11-05',
        URL_OF,
        expanded,
        alSource,
        EMPTY_INVENTORY,
      ),
    ).toEqual({
      officeSlug: 'al-autauga-district-judge',
      kind: 'general',
      party: null,
      electionKey: null,
    });
    // Multi-place circuit courts stay unplaced.
    expect(
      resolveResultContest(
        'AL',
        find('CIRCUIT COURT JUDGE, 19TH JUDICIAL CIRCUIT, PLACE 1'),
        '2024-11-05',
        URL_OF,
        expanded,
        alSource,
        EMPTY_INVENTORY,
      ),
    ).toBeNull();
    expect(
      resolveOffice(
        {
          name: 'Fixture',
          first_name: null,
          middle_name: null,
          last_name: null,
          suffix: null,
          office_text: 'GOVERNOR',
          district_text: null,
          jurisdiction_text: null,
          party: null,
          filed_on: null,
          status: 'filed',
          election_date: '2026-11-03',
          source_url: URL_OF,
        },
        expanded,
      ),
    ).toBe('al-governor');
    expect(
      resolveOffice(
        {
          name: 'Fixture',
          first_name: null,
          middle_name: null,
          last_name: null,
          suffix: null,
          office_text: 'STATE REPRESENTATIVE, DISTRICT 71',
          district_text: null,
          jurisdiction_text: null,
          party: null,
          filed_on: null,
          status: 'filed',
          election_date: '2026-11-03',
          source_url: URL_OF,
        },
        expanded,
      ),
    ).toBe('al-house-71');

    // Trailing party suffixes in primary exports and `SUPERINTENDENT, <COUNTY> COUNTY BOARD OF EDUCATION`.
    const withSupt: ParseContext = {
      ...expanded,
      offices: [
        ...expanded.offices,
        {
          slug: 'al-bibb-supt',
          title: 'Bibb County Superintendent of Education',
          jurisdictionKey: 'census:010007',
          districtKey: 'tiger:unsd:0100360',
          officeTypeId: 'school-superintendent',
          seats: 1,
          placeholder: false,
        },
      ],
    };
    const mk = (office_text: string, jurisdiction_text: string | null = null) =>
      resolveOffice(
        {
          name: 'Fixture',
          first_name: null,
          middle_name: null,
          last_name: null,
          suffix: null,
          office_text,
          district_text: null,
          jurisdiction_text,
          party: 'republican',
          filed_on: null,
          status: 'filed',
          election_date: '2026-05-19',
          source_url: URL_OF,
        },
        withSupt,
      );
    expect(mk('UNITED STATES REPRESENTATIVE, 6TH CONGRESSIONAL DISTRICT (REP)')).toBe(
      'al-us-house-6',
    );
    expect(mk('STATE BOARD OF EDUCATION MEMBER DISTRICT 5 (REP)')).toBe('al-sboe-5');
    expect(mk('GOVERNOR (REP)')).toBe('al-governor');
    expect(mk('SUPERINTENDENT, BIBB COUNTY BOARD OF EDUCATION', 'Bibb')).toBe('al-bibb-supt');

    // `FOR ` prefixes, `PLACE NO. 1` on single-judge courts, and county row fallback offices.
    const withCountyRows: ParseContext = {
      ...withSupt,
      offices: [
        ...withSupt.offices,
        {
          slug: 'al-circuit-19',
          title: 'Circuit Judge, 19th Judicial Circuit',
          jurisdictionKey: 'state:AL',
          districtKey: 'state:AL',
          officeTypeId: 'trial-judge',
          seats: 3,
          placeholder: false,
        },
        {
          slug: 'al-st-clair-sheriff',
          title: 'St. Clair County Sheriff',
          jurisdictionKey: 'census:010115',
          districtKey: 'tiger:county:01115',
          officeTypeId: 'sheriff',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'al-autauga-circuit-clerk',
          title: 'Autauga County Circuit Clerk',
          jurisdictionKey: 'census:100001',
          districtKey: 'tiger:county:01001',
          officeTypeId: 'county-row-other',
          seats: 1,
          placeholder: false,
        },
      ],
    };
    const mkRow = (office_text: string, jurisdiction_text: string | null = null) =>
      resolveOffice(
        {
          name: 'Synthetic Candidate',
          first_name: null,
          middle_name: null,
          last_name: null,
          suffix: null,
          office_text,
          district_text: null,
          jurisdiction_text,
          party: 'republican',
          filed_on: null,
          status: 'filed',
          election_date: '2024-11-05',
          source_url: URL_OF,
        },
        withCountyRows,
      );
    expect(mkRow('FOR MEMBER, STATE BOARD OF EDUCATION, DISTRICT NO. 5')).toBe('al-sboe-5');
    expect(mkRow('CIRCUIT COURT JUDGE, 2ND JUDICIAL CIRCUIT, PLACE NO. 1')).toBe('al-circuit-2');
    // Multi-judge 19th Judicial Circuit must never collapse Place 1 onto the 3-seat office.
    expect(mkRow('CIRCUIT COURT JUDGE, 19TH JUDICIAL CIRCUIT, PLACE 1')).toBeNull();
    expect(mkRow('DISTRICT JUDGE, AUTAUGA COUNTY, PLACE 1', 'Autauga')).toBe(
      'al-autauga-district-judge',
    );
    expect(mkRow('SHERIFF, ST CLAIR COUNTY', 'St. Clair')).toBe('al-st-clair-sheriff');
    expect(mkRow('AUTAUGA COUNTY CIRCUIT CLERK', 'Autauga')).toBe('al-autauga-circuit-clerk');
    // Wrong reporting county must stay null.
    expect(mkRow('AUTAUGA COUNTY CIRCUIT CLERK', 'Baldwin')).toBeNull();

    // Per-place circuit and county district judge offices place each individual place cleanly
    // while multi-seat blocks still stay unplaced.
    const withJudgePlaces: ParseContext = {
      ...withCountyRows,
      offices: [
        ...withCountyRows.offices,
        {
          slug: 'al-circuit-13-place-5',
          title: 'Circuit Judge, 13th Judicial Circuit, Place 5',
          jurisdictionKey: 'state:AL',
          districtKey: 'county_union:AL:court-circuit-13:place-5',
          officeTypeId: 'trial-judge',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'al-jefferson-dj-bessemer-p2',
          title: 'Jefferson County District Judge, Bessemer Division, Place 2',
          jurisdictionKey: 'census:160527',
          districtKey: 'parent_fallback:census:160527:place-2',
          officeTypeId: 'trial-judge',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'al-madison-dj-p3',
          title: 'Madison County District Judge, Place 3',
          jurisdictionKey: 'census:160531',
          districtKey: 'parent_fallback:census:160531:place-3',
          officeTypeId: 'trial-judge',
          seats: 1,
          placeholder: false,
        },
      ],
    };
    const mkPlace = (office_text: string, jurisdiction_text: string | null = null) =>
      resolveOffice(
        {
          name: 'Synthetic Judge',
          first_name: null,
          middle_name: null,
          last_name: null,
          suffix: null,
          office_text,
          district_text: null,
          jurisdiction_text,
          party: 'republican',
          filed_on: null,
          status: 'filed',
          election_date: '2026-11-03',
          source_url: URL_OF,
        },
        withJudgePlaces,
      );
    expect(mkPlace('CIRCUIT COURT JUDGE, 13TH JUDICIAL CIRCUIT, PLACE NO. 5')).toBe(
      'al-circuit-13-place-5',
    );
    expect(
      mkPlace('DISTRICT COURT JUDGE, JEFFERSON COUNTY, BESSEMER DIVISION, PLACE 2', 'Jefferson'),
    ).toBe('al-jefferson-dj-bessemer-p2');
    expect(mkPlace('DISTRICT COURT JUDGE, MADISON COUNTY, PLACE 3', 'Madison')).toBe(
      'al-madison-dj-p3',
    );
    // Multi-seat 19th Judicial Circuit block still never collapses Place 1.
    expect(mkPlace('CIRCUIT COURT JUDGE, 19TH JUDICIAL CIRCUIT, PLACE 1')).toBeNull();
  });

  it('resolves Alabama precinct/district/beat constables across all title forms without county-row collisions', () => {
    const withConstables: ParseContext = {
      state: 'AL',
      today: '2026-12-27',
      checkedAt: '2026-12-27T00:00:00Z',
      jurisdictions: [],
      districts: [],
      offices: [
        {
          slug: 'al-barbour-coroner',
          title: 'Barbour County Coroner',
          jurisdictionKey: 'census:189541',
          districtKey: 'tiger:county:01005',
          officeTypeId: 'county-row-other',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'al-barbour-constable-precinct-8a',
          title: 'Barbour County Constable, Precinct 8A',
          jurisdictionKey: 'census:189541',
          districtKey: 'parent_fallback:census:189541:precinct-8a',
          officeTypeId: 'county-row-other',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'al-choctaw-constable-precinct-butler-dist-1',
          title: 'Choctaw County Constable, Precinct Butler, Dist. 1',
          jurisdictionKey: 'census:189542',
          districtKey: 'parent_fallback:census:189542:precinct-butler-dist-1',
          officeTypeId: 'county-row-other',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'al-jefferson-constable-district-15',
          title: 'Jefferson County Constable, District 15',
          jurisdictionKey: 'census:160527',
          districtKey: 'parent_fallback:census:160527:district-15',
          officeTypeId: 'county-row-other',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'al-mobile-constable-precinct-1',
          title: 'Mobile County Constable, Precinct 1',
          jurisdictionKey: 'census:160533',
          districtKey: 'parent_fallback:census:160533:precinct-1',
          officeTypeId: 'county-row-other',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'al-wilcox-constable-precinct-3-box-6',
          title: 'Wilcox County Constable, Precinct 3, Box 6',
          jurisdictionKey: 'census:189543',
          districtKey: 'parent_fallback:census:189543:precinct-3-box-6',
          officeTypeId: 'county-row-other',
          seats: 1,
          placeholder: false,
        },
      ],
      elections: [],
      tracks: [],
      officeholders: [],
    };
    const mk = (office_text: string, jurisdiction_text: string) =>
      resolveOffice(
        {
          name: 'Fixture',
          first_name: null,
          middle_name: null,
          last_name: null,
          suffix: null,
          office_text,
          district_text: null,
          jurisdiction_text,
          party: null,
          filed_on: null,
          status: 'filed',
          election_date: '2024-11-05',
          source_url: URL_OF,
        },
        withConstables,
      );
    expect(mk('BARBOUR COUNTY CONSTABLE, PRECINCT 8A', 'Barbour')).toBe(
      'al-barbour-constable-precinct-8a',
    );
    expect(mk('CHOCTAW COUNTY CONSTABLE, PRECINCT BUTLER, DIST. 1', 'Choctaw')).toBe(
      'al-choctaw-constable-precinct-butler-dist-1',
    );
    expect(mk('CONSTABLE DISTRICT NO. 15', 'Jefferson')).toBe('al-jefferson-constable-district-15');
    expect(mk('CONSTABLE, MOBILE COUNTY, PRECINCT NO. 1', 'Mobile')).toBe(
      'al-mobile-constable-precinct-1',
    );
    expect(mk('CONSTABLE, WILCOX COUNTY, PRECINCT 3, BOX 6', 'Wilcox')).toBe(
      'al-wilcox-constable-precinct-3-box-6',
    );
    // County mismatch is refused.
    expect(mk('BARBOUR COUNTY CONSTABLE, PRECINCT 8A', 'Mobile')).toBeNull();
  });
});
