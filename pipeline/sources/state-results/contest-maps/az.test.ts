import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { resolveOffice } from './az.ts';

function row(officeText: string, overrides: Partial<AllowedFilingRow> = {}): AllowedFilingRow {
  return {
    name: 'Fixture One',
    first_name: null,
    middle_name: null,
    last_name: null,
    suffix: null,
    office_text: officeText,
    district_text: null,
    jurisdiction_text: null,
    party: null,
    filed_on: null,
    status: 'filed',
    election_date: '2024-11-05',
    source_url: 'https://azsos.gov/elections/results-data',
    ...overrides,
  };
}

const JURISDICTIONS: readonly ContestJurisdiction[] = [
  { key: 'state:AZ', kind: 'state', name: 'Arizona', parentKey: null },
  { key: 'census:040001', kind: 'county', name: 'Maricopa County', parentKey: null },
  { key: 'census:040002', kind: 'county', name: 'Pima County', parentKey: null },
  { key: 'census:040100', kind: 'city', name: 'Phoenix city', parentKey: null },
  { key: 'census:040101', kind: 'city', name: 'Tucson city', parentKey: null },
  {
    key: 'census:040200',
    kind: 'school_district',
    name: 'Mesa Unified School District',
    parentKey: null,
  },
  {
    key: 'census:040201',
    kind: 'school_district',
    name: 'Maricopa County Community College District',
    parentKey: null,
  },
  {
    key: 'census:040202',
    kind: 'school_district',
    name: 'Snowflake Unified School District 5',
    parentKey: null,
  },
  {
    key: 'census:040203',
    kind: 'school_district',
    name: 'Agua Fria Union High School District 216',
    parentKey: null,
  },
];

const OFFICES: readonly ContestOffice[] = [
  {
    slug: 'az-us-sen-c1',
    title: 'U.S. Senator, Class 1',
    jurisdictionKey: 'state:AZ',
    districtKey: 'tiger:state:04',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'az-us-sen-c3',
    title: 'U.S. Senator, Class 3',
    jurisdictionKey: 'state:AZ',
    districtKey: 'tiger:state:04',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'az-cd-4',
    title: 'U.S. Representative, Arizona District 4',
    jurisdictionKey: 'state:AZ',
    districtKey: 'tiger:cd:0404',
    officeTypeId: 'us-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'az-gov',
    title: 'Governor of Arizona',
    jurisdictionKey: 'state:AZ',
    districtKey: 'tiger:state:04',
    officeTypeId: 'governor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'az-ltgov',
    title: 'Lieutenant Governor of Arizona',
    jurisdictionKey: 'state:AZ',
    districtKey: 'tiger:state:04',
    officeTypeId: 'statewide-executive-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'az-sos',
    title: 'Arizona Secretary of State',
    jurisdictionKey: 'state:AZ',
    districtKey: 'tiger:state:04',
    officeTypeId: 'secretary-of-state',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'az-ag',
    title: 'Arizona Attorney General',
    jurisdictionKey: 'state:AZ',
    districtKey: 'tiger:state:04',
    officeTypeId: 'attorney-general',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'az-treas',
    title: 'Arizona State Treasurer',
    jurisdictionKey: 'state:AZ',
    districtKey: 'tiger:state:04',
    officeTypeId: 'state-treasurer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'az-mine',
    title: 'Arizona State Mine Inspector',
    jurisdictionKey: 'state:AZ',
    districtKey: 'tiger:state:04',
    officeTypeId: 'statewide-executive-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'az-corp',
    title: 'Arizona Corporation Commissioner',
    jurisdictionKey: 'state:AZ',
    districtKey: 'tiger:state:04',
    officeTypeId: 'utility-commission',
    seats: 5,
    placeholder: false,
  },
  {
    slug: 'az-spi',
    title: 'Superintendent of Public Instruction',
    jurisdictionKey: 'state:AZ',
    districtKey: 'tiger:state:04',
    officeTypeId: 'state-education-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'az-sen-12',
    title: 'Arizona State Senator, District 12',
    jurisdictionKey: 'state:AZ',
    districtKey: 'tiger:sldu:04012',
    officeTypeId: 'state-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'az-rep-12',
    title: 'Arizona State Representative, District 12',
    jurisdictionKey: 'state:AZ',
    districtKey: 'tiger:sldl:04012',
    officeTypeId: 'state-house',
    seats: 2,
    placeholder: false,
  },
  {
    slug: 'az-maricopa-sup-3',
    title: 'Maricopa County Board of Supervisors, District 3',
    jurisdictionKey: 'census:040001',
    districtKey: 'parent_fallback:census:040001:district-3',
    officeTypeId: 'county-commission',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'az-maricopa-sheriff',
    title: 'Maricopa County Sheriff',
    jurisdictionKey: 'census:040001',
    districtKey: 'census:040001',
    officeTypeId: 'sheriff',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'az-maricopa-attorney',
    title: 'Maricopa County Attorney',
    jurisdictionKey: 'census:040001',
    districtKey: 'census:040001',
    officeTypeId: 'district-attorney',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'az-maricopa-recorder',
    title: 'Maricopa County Recorder',
    jurisdictionKey: 'census:040001',
    districtKey: 'census:040001',
    officeTypeId: 'county-row-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'az-maricopa-clerk-sup',
    title: 'Maricopa County Clerk of the Superior Court',
    jurisdictionKey: 'census:040001',
    districtKey: 'census:040001',
    officeTypeId: 'county-row-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'az-maricopa-school-supt',
    title: 'Maricopa County School Superintendent',
    jurisdictionKey: 'census:040001',
    districtKey: 'census:040001',
    officeTypeId: 'school-superintendent',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'az-pima-superior-judge',
    title: 'Judge of the Superior Court, Pima County',
    jurisdictionKey: 'census:040002',
    districtKey: 'census:040002',
    officeTypeId: 'trial-judge',
    seats: 30,
    placeholder: false,
  },
  {
    slug: 'az-phoenix-mayor',
    title: 'Phoenix city Mayor',
    jurisdictionKey: 'census:040100',
    districtKey: 'census:040100',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'az-phoenix-d5',
    title: 'Phoenix city Council, District 5',
    jurisdictionKey: 'census:040100',
    districtKey: 'parent_fallback:census:040100:district-5',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'az-tucson-w3',
    title: 'Tucson city Council, Ward 3',
    jurisdictionKey: 'census:040101',
    districtKey: 'parent_fallback:census:040101:ward-3',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'az-mesa-usd',
    title: 'Mesa Unified School District Governing Board',
    jurisdictionKey: 'census:040200',
    districtKey: 'census:040200',
    officeTypeId: 'school-board',
    seats: 5,
    placeholder: false,
  },
  {
    slug: 'az-mcccd-p2',
    title: 'Maricopa County Community College District Governing Board, Precinct 2',
    jurisdictionKey: 'census:040201',
    districtKey: 'parent_fallback:census:040201:precinct-2',
    officeTypeId: 'community-college-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'az-mcccd-al',
    title: 'Maricopa County Community College District Governing Board, At Large',
    jurisdictionKey: 'census:040201',
    districtKey: 'census:040201',
    officeTypeId: 'community-college-board',
    seats: 2,
    placeholder: false,
  },
];

const PARSE: ParseContext = {
  today: '2026-12-20',
  checkedAt: '2026-12-20T00:00:00Z',
  state: 'AZ',
  jurisdictions: JURISDICTIONS,
  districts: [],
  offices: OFFICES,
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('AZ results contest map', () => {
  it('resolves federal, statewide, and legislative contests with party and ordinal variants', () => {
    expect(resolveOffice(row('U.S. Senator'), PARSE)).toBe('az-us-sen-c1');
    expect(
      resolveOffice(
        row('United States Senator - Democratic', { election_date: '2022-08-02' }),
        PARSE,
      ),
    ).toBe('az-us-sen-c3');
    expect(resolveOffice(row('U.S. Representative in Congress - District 4 (REP)'), PARSE)).toBe(
      'az-cd-4',
    );
    expect(resolveOffice(row('4th Congressional District'), PARSE)).toBe('az-cd-4');
    expect(resolveOffice(row('Governor'), PARSE)).toBe('az-gov');
    expect(resolveOffice(row('Lieutenant Governor'), PARSE)).toBe('az-ltgov');
    expect(resolveOffice(row('Secretary of State - Democratic'), PARSE)).toBe('az-sos');
    expect(resolveOffice(row('Attorney General'), PARSE)).toBe('az-ag');
    expect(resolveOffice(row('State Treasurer'), PARSE)).toBe('az-treas');
    expect(resolveOffice(row('State Mine Inspector'), PARSE)).toBe('az-mine');
    expect(resolveOffice(row('Corporation Commissioner'), PARSE)).toBe('az-corp');
    expect(resolveOffice(row('Superintendent of Public Instruction'), PARSE)).toBe('az-spi');
    expect(resolveOffice(row('State Senator - District 12 (DEM)'), PARSE)).toBe('az-sen-12');
    expect(resolveOffice(row('State Representative, Legislative District 12'), PARSE)).toBe(
      'az-rep-12',
    );
  });

  it('resolves county row officers without confusing Recorder and Clerk of the Superior Court', () => {
    expect(resolveOffice(row('Maricopa County Board of Supervisors, District 3'), PARSE)).toBe(
      'az-maricopa-sup-3',
    );
    expect(resolveOffice(row('Maricopa County Sheriff'), PARSE)).toBe('az-maricopa-sheriff');
    expect(resolveOffice(row('Maricopa County Attorney'), PARSE)).toBe('az-maricopa-attorney');
    expect(resolveOffice(row('Maricopa County Recorder'), PARSE)).toBe('az-maricopa-recorder');
    expect(resolveOffice(row('Maricopa County Clerk of the Superior Court'), PARSE)).toBe(
      'az-maricopa-clerk-sup',
    );
    expect(resolveOffice(row('Maricopa County School Superintendent'), PARSE)).toBe(
      'az-maricopa-school-supt',
    );
    expect(resolveOffice(row('Judge of the Superior Court, Pima County'), PARSE)).toBe(
      'az-pima-superior-judge',
    );
  });

  it('resolves municipal, school district, and community college contests', () => {
    expect(resolveOffice(row('Mayor - City of Phoenix 4YR'), PARSE)).toBe('az-phoenix-mayor');
    expect(
      resolveOffice(
        row('Council Member - City of Phoenix', { district_text: 'District 5' }),
        PARSE,
      ),
    ).toBe('az-phoenix-d5');
    expect(resolveOffice(row('Tucson Council Member Ward 3'), PARSE)).toBe('az-tucson-w3');
    expect(resolveOffice(row('Governing Board - Mesa Unified School District No. 4'), PARSE)).toBe(
      'az-mesa-usd',
    );
    expect(resolveOffice(row('Board Member - Mesa USD #4 (4-Year Term) (Vote for 3)'), PARSE)).toBe(
      'az-mesa-usd',
    );
    expect(resolveOffice(row('Board Member Mesa SD #4 (2 Year Term)'), PARSE)).toBe('az-mesa-usd');
    const parseWithAzBoards: ParseContext = {
      ...PARSE,
      offices: [
        ...PARSE.offices,
        {
          slug: 'az-snowflake-usd',
          title: 'Snowflake Unified School District 5 Governing Board',
          jurisdictionKey: 'census:040202',
          districtKey: 'county_approx:census:040202',
          officeTypeId: 'school-board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'az-aguafria-uhsd',
          title: 'Agua Fria Union High School District 216 Governing Board',
          jurisdictionKey: 'census:040203',
          districtKey: 'county_approx:census:040203',
          officeTypeId: 'school-board',
          seats: 5,
          placeholder: false,
        },
      ],
    };
    expect(resolveOffice(row('Governing Board Snowflake No. 5'), parseWithAzBoards)).toBe(
      'az-snowflake-usd',
    );
    expect(resolveOffice(row('UHSD #216-GBM-4yr'), parseWithAzBoards)).toBe('az-aguafria-uhsd');
    expect(resolveOffice(row('Agua Fria UHSD #216-GBM-4yr'), parseWithAzBoards)).toBe(
      'az-aguafria-uhsd',
    );
    expect(
      resolveOffice(
        row('Maricopa County Community College District Governing Board, Precinct 2'),
        PARSE,
      ),
    ).toBe('az-mcccd-p2');
    expect(
      resolveOffice(
        row('Maricopa County Community College District Governing Board, At-Large'),
        PARSE,
      ),
    ).toBe('az-mcccd-al');

    // Arizona school board district-number variants and special district boards (fire, water, sanitary, hospital, technical).
    const extendedParse: ParseContext = {
      ...PARSE,
      jurisdictions: [
        ...PARSE.jurisdictions,
        { key: 'census:040003', kind: 'county', name: 'Navajo County', parentKey: null },
        {
          key: 'census:040301',
          kind: 'school_district',
          name: 'Kayenta Unified School District No. 27',
          parentKey: 'census:040003',
        },
        {
          key: 'census:040302',
          kind: 'school_district',
          name: 'Cedar Elementary School District No. 10',
          parentKey: 'census:040003',
        },
        {
          key: 'census:040401',
          kind: 'special_district',
          name: 'Pine Ridge Fire District',
          parentKey: 'census:040003',
        },
        {
          key: 'census:040402',
          kind: 'special_district',
          name: 'Canyon Domestic Water Improvement District',
          parentKey: 'census:040003',
        },
        {
          key: 'census:040403',
          kind: 'special_district',
          name: 'Valley Sanitary District',
          parentKey: 'census:040003',
        },
        {
          key: 'census:040404',
          kind: 'special_district',
          name: 'Summit Hospital District',
          parentKey: 'census:040003',
        },
        {
          key: 'census:040405',
          kind: 'school_district',
          name: 'Northern Arizona Career Technical Education District',
          parentKey: 'census:040003',
        },
      ],
      offices: [
        ...PARSE.offices,
        {
          slug: 'az-kayenta-usd-27-board',
          title: 'Kayenta Unified School District No. 27 Governing Board',
          jurisdictionKey: 'census:040301',
          districtKey: 'census:040301',
          officeTypeId: 'school-board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'az-cedar-esd-10-board',
          title: 'Cedar Elementary School District No. 10 Governing Board',
          jurisdictionKey: 'census:040302',
          districtKey: 'census:040302',
          officeTypeId: 'school-board',
          seats: 3,
          placeholder: false,
        },
        {
          slug: 'az-pine-ridge-fd-board',
          title: 'Pine Ridge Fire District Board',
          jurisdictionKey: 'census:040401',
          districtKey: 'census:040401',
          officeTypeId: 'fire-district-board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'az-canyon-dwid-board',
          title: 'Canyon Domestic Water Improvement District Board',
          jurisdictionKey: 'census:040402',
          districtKey: 'census:040402',
          officeTypeId: 'water-district-board',
          seats: 3,
          placeholder: false,
        },
        {
          slug: 'az-valley-sanitary-board',
          title: 'Valley Sanitary District Board',
          jurisdictionKey: 'census:040403',
          districtKey: 'census:040403',
          officeTypeId: 'sanitary-district-board',
          seats: 3,
          placeholder: false,
        },
        {
          slug: 'az-summit-hospital-board',
          title: 'Summit Hospital District Board',
          jurisdictionKey: 'census:040404',
          districtKey: 'census:040404',
          officeTypeId: 'hospital-district-board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'az-northern-az-cted-board',
          title: 'Northern Arizona Career Technical Education District Governing Board',
          jurisdictionKey: 'census:040405',
          districtKey: 'census:040405',
          officeTypeId: 'school-board',
          seats: 5,
          placeholder: false,
        },
      ],
    };

    expect(resolveOffice(row('Board Member - Kayenta USD 27 (4 Year Term)'), extendedParse)).toBe(
      'az-kayenta-usd-27-board',
    );
    expect(resolveOffice(row('Governing Board Member - Cedar SD #10'), extendedParse)).toBe(
      'az-cedar-esd-10-board',
    );
    // Mismatched district number must never resolve to a different district.
    expect(resolveOffice(row('Board Member - Kayenta USD 99'), extendedParse)).toBeNull();
    expect(resolveOffice(row('Board Member - Pine Ridge FD'), extendedParse)).toBe(
      'az-pine-ridge-fd-board',
    );
    expect(
      resolveOffice(row('Canyon Domestic Water Improvement District Board Member'), extendedParse),
    ).toBe('az-canyon-dwid-board');
    expect(resolveOffice(row('Valley Sanitary District Board'), extendedParse)).toBe(
      'az-valley-sanitary-board',
    );
    expect(resolveOffice(row('Summit Health Care District Board Member'), extendedParse)).toBe(
      'az-summit-hospital-board',
    );
    expect(resolveOffice(row('Board Member - Northern Arizona CTED'), extendedParse)).toBe(
      'az-northern-az-cted-board',
    );
  });

  it('rejects retention ballots, propositions, presidential tickets, out-of-range districts, and wrong state', () => {
    for (const label of [
      'President of the United States',
      'Proposition 139',
      'Supreme Court Justice Retention - Shall Fixture One Be Retained?',
      'Precinct Committeeman',
      'U.S. Representative District 10',
      'State Senator District 31',
    ]) {
      expect(resolveOffice(row(label), PARSE), label).toBeNull();
    }
    expect(resolveOffice(row('Governor'), { ...PARSE, state: 'NV' })).toBeNull();
  });

  it('resolves Board Member prefix, USD/SD/FD abbreviations, and fire, water, sanitary, hospital, and technical boards', () => {
    const boardParse: ParseContext = {
      ...PARSE,
      jurisdictions: [
        ...JURISDICTIONS,
        {
          key: 'census:177936',
          kind: 'school_district',
          name: 'Sierra Vista Unified District',
          parentKey: null,
        },
        {
          key: 'census:100306',
          kind: 'school_district',
          name: 'Apache Elementary District (4178)',
          parentKey: null,
        },
        {
          key: 'census:213773',
          kind: 'school_district',
          name: 'Cochise Technology District',
          parentKey: null,
        },
        {
          key: 'census:141324',
          kind: 'special_district',
          name: 'Palominas Fire District',
          parentKey: null,
        },
        {
          key: 'census:141331',
          kind: 'special_district',
          name: 'Naco Sanitary District',
          parentKey: null,
        },
        {
          key: 'census:141328',
          kind: 'special_district',
          name: 'San Pedro Valley Hospital District',
          parentKey: null,
        },
        {
          key: 'census:141348',
          kind: 'special_district',
          name: 'Green Valley Water',
          parentKey: null,
        },
      ],
      offices: [
        ...OFFICES,
        {
          slug: 'az-sierra-vista-usd',
          title: 'Sierra Vista Unified District Governing Board',
          jurisdictionKey: 'census:177936',
          districtKey: 'census:177936',
          officeTypeId: 'school-board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'az-apache-esd',
          title: 'Apache Elementary District (4178) Governing Board',
          jurisdictionKey: 'census:100306',
          districtKey: 'census:100306',
          officeTypeId: 'school-board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'az-cochise-tech',
          title: 'Cochise Technology District Governing Board',
          jurisdictionKey: 'census:213773',
          districtKey: 'census:213773',
          officeTypeId: 'school-board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'az-palominas-fire',
          title: 'Palominas Fire District Board',
          jurisdictionKey: 'census:141324',
          districtKey: 'census:141324',
          officeTypeId: 'fire-district-board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'az-naco-sanitary',
          title: 'Naco Sanitary District Board',
          jurisdictionKey: 'census:141331',
          districtKey: 'census:141331',
          officeTypeId: 'sanitary-district-board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'az-san-pedro-hospital',
          title: 'San Pedro Valley Hospital District Board of Directors',
          jurisdictionKey: 'census:141328',
          districtKey: 'census:141328',
          officeTypeId: 'hospital-district-board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'az-green-valley-water',
          title: 'Green Valley Water Board',
          jurisdictionKey: 'census:141348',
          districtKey: 'census:141348',
          officeTypeId: 'water-district-board',
          seats: 5,
          placeholder: false,
        },
      ],
    };

    expect(resolveOffice(row('Board Member Sierra Vista USD 68'), boardParse)).toBe(
      'az-sierra-vista-usd',
    );
    expect(resolveOffice(row('Board Member - Apache SD #10'), boardParse)).toBe('az-apache-esd');
    expect(resolveOffice(row('Board Member Cochise Technology District'), boardParse)).toBe(
      'az-cochise-tech',
    );
    expect(resolveOffice(row('Board Member Palominas FD'), boardParse)).toBe('az-palominas-fire');
    expect(resolveOffice(row('Palominas Fire District Board Member'), boardParse)).toBe(
      'az-palominas-fire',
    );
    expect(resolveOffice(row('Board Member Naco Sanitary District'), boardParse)).toBe(
      'az-naco-sanitary',
    );
    expect(
      resolveOffice(row('San Pedro Valley Hospital District Board of Directors'), boardParse),
    ).toBe('az-san-pedro-hospital');
    expect(resolveOffice(row('Board Member Green Valley WID'), boardParse)).toBe(
      'az-green-valley-water',
    );
  });
});
