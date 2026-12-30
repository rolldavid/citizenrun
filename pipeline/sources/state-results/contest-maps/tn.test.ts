import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { resolveOffice, resolveOfficeWithSeat } from './tn.ts';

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
    source_url: 'https://sos.tn.gov/elections/results',
    ...overrides,
  };
}

const JURISDICTIONS: readonly ContestJurisdiction[] = [
  { key: 'state:TN', kind: 'state', name: 'Tennessee', parentKey: null },
  { key: 'census:470001', kind: 'county', name: 'Shelby County', parentKey: null },
  {
    key: 'census:470002',
    kind: 'county',
    name: 'Nashville-Davidson metropolitan government',
    parentKey: null,
  },
  { key: 'census:470100', kind: 'city', name: 'Germantown city', parentKey: null },
  {
    key: 'census:470200',
    kind: 'school_district',
    name: 'Shelby County School District',
    parentKey: null,
  },
  { key: 'census:470003', kind: 'county', name: 'Anderson County', parentKey: null },
  {
    key: 'census:470201',
    kind: 'school_district',
    name: 'Rutherford County School District',
    parentKey: null,
  },
  {
    key: 'census:470202',
    kind: 'school_district',
    name: 'Etowah City School District',
    parentKey: null,
  },
  {
    key: 'census:470203',
    kind: 'school_district',
    name: 'Bradford Special School District',
    parentKey: null,
  },
  { key: 'census:470101', kind: 'city', name: 'Algood city', parentKey: null },
  { key: 'census:470102', kind: 'city', name: 'Harriman city', parentKey: null },
];

const OFFICES: readonly ContestOffice[] = [
  {
    slug: 'tn-us-sen-c1',
    title: 'U.S. Senator, Class 1',
    jurisdictionKey: 'state:TN',
    districtKey: 'tiger:state:47',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'tn-us-sen-c2',
    title: 'U.S. Senator, Class 2',
    jurisdictionKey: 'state:TN',
    districtKey: 'tiger:state:47',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'tn-cd-9',
    title: 'U.S. Representative, Tennessee District 9',
    jurisdictionKey: 'state:TN',
    districtKey: 'tiger:cd:4709',
    officeTypeId: 'us-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'tn-gov',
    title: 'Governor of Tennessee',
    jurisdictionKey: 'state:TN',
    districtKey: 'tiger:state:47',
    officeTypeId: 'governor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'tn-sen-30',
    title: 'State Senator, District 30',
    jurisdictionKey: 'state:TN',
    districtKey: 'tiger:sldu:47030',
    officeTypeId: 'state-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'tn-rep-83',
    title: 'State Representative, District 83',
    jurisdictionKey: 'state:TN',
    districtKey: 'tiger:sldl:47083',
    officeTypeId: 'state-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'tn-dag-30',
    title: 'District Attorney General, Judicial District 30',
    jurisdictionKey: 'state:TN',
    districtKey: 'county_union:TN:court-judicial-district-30',
    officeTypeId: 'district-attorney',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'tn-shelby-mayor',
    title: 'Shelby County Mayor',
    jurisdictionKey: 'census:470001',
    districtKey: 'census:470001',
    officeTypeId: 'county-executive',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'tn-shelby-comm-8',
    title: 'Shelby County Commission, District 8',
    jurisdictionKey: 'census:470001',
    districtKey: 'parent_fallback:census:470001:district-8',
    officeTypeId: 'county-commission',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'tn-shelby-trustee',
    title: 'Shelby County Trustee',
    jurisdictionKey: 'census:470001',
    districtKey: 'census:470001',
    officeTypeId: 'county-treasurer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'tn-shelby-ccj',
    title: 'Shelby County Circuit Court Judge',
    jurisdictionKey: 'census:470001',
    districtKey: 'census:470001',
    officeTypeId: 'trial-judge',
    seats: 8,
    placeholder: false,
  },
  {
    slug: 'tn-shelby-sb-4',
    title: 'Shelby County Board of Education Member, District 4',
    jurisdictionKey: 'census:470200',
    districtKey: 'parent_fallback:census:470200:district-4',
    officeTypeId: 'school-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'tn-nash-sheriff',
    title: 'Nashville-Davidson metropolitan government Sheriff',
    jurisdictionKey: 'census:470002',
    districtKey: 'census:470002',
    officeTypeId: 'sheriff',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'tn-germ-mayor',
    title: 'Germantown city Mayor',
    jurisdictionKey: 'census:470100',
    districtKey: 'census:470100',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'tn-germ-ald',
    title: 'Germantown city Board of Aldermen',
    jurisdictionKey: 'census:470100',
    districtKey: 'census:470100',
    officeTypeId: 'city-council',
    seats: 5,
    placeholder: false,
  },
  {
    slug: 'tn-anderson-constable',
    title: 'Anderson County Constable',
    jurisdictionKey: 'census:470003',
    districtKey: 'census:470003',
    officeTypeId: 'county-row-other',
    seats: 3,
    placeholder: false,
  },
  {
    slug: 'tn-rutherford-sb',
    title: 'Rutherford County School District Board of Education',
    jurisdictionKey: 'census:470201',
    districtKey: 'census:470201',
    officeTypeId: 'school-board',
    seats: 7,
    placeholder: true,
  },
  {
    slug: 'tn-etowah-sb',
    title: 'Etowah City School District Board of Education',
    jurisdictionKey: 'census:470202',
    districtKey: 'census:470202',
    officeTypeId: 'school-board',
    seats: 5,
    placeholder: false,
  },
  {
    slug: 'tn-bradford-ssd',
    title: 'Bradford Special School District Board of Education',
    jurisdictionKey: 'census:470203',
    districtKey: 'census:470203',
    officeTypeId: 'school-board',
    seats: 5,
    placeholder: false,
  },
  {
    slug: 'tn-algood-council',
    title: 'Algood city Governing Body',
    jurisdictionKey: 'census:470101',
    districtKey: 'census:470101',
    officeTypeId: 'city-council',
    seats: 4,
    placeholder: false,
  },
  {
    slug: 'tn-algood-judge',
    title: 'Algood city City Judge',
    jurisdictionKey: 'census:470101',
    districtKey: 'census:470101',
    officeTypeId: 'trial-judge',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'tn-harriman-council',
    title: 'Harriman city Governing Body',
    jurisdictionKey: 'census:470102',
    districtKey: 'census:470102',
    officeTypeId: 'city-council',
    seats: 6,
    placeholder: false,
  },
];

const PARSE: ParseContext = {
  today: '2026-12-20',
  checkedAt: '2026-12-20T00:00:00Z',
  state: 'TN',
  jurisdictions: JURISDICTIONS,
  districts: [],
  offices: OFFICES,
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('TN results contest map', () => {
  it('resolves federal, gubernatorial, legislative, and District Attorney General contests', () => {
    expect(resolveOffice(row('United States Senate'), PARSE)).toBe('tn-us-sen-c1');
    expect(
      resolveOffice(row('U.S. Senator - Republican', { election_date: '2026-08-06' }), PARSE),
    ).toBe('tn-us-sen-c2');
    expect(
      resolveOffice(
        row('United States House of Representatives District 9', { district_text: 'District 9' }),
        PARSE,
      ),
    ).toBe('tn-cd-9');
    expect(resolveOffice(row('9th Congressional District'), PARSE)).toBe('tn-cd-9');
    expect(resolveOffice(row('Governor'), PARSE)).toBe('tn-gov');
    expect(resolveOffice(row('Tennessee Senate District 30'), PARSE)).toBe('tn-sen-30');
    expect(resolveOffice(row('Tennessee House of Representatives District 83'), PARSE)).toBe(
      'tn-rep-83',
    );
    expect(resolveOffice(row('District Attorney General, 30th Judicial District'), PARSE)).toBe(
      'tn-dag-30',
    );
  });

  it('resolves county, metro, Shelby trial court/school board, and municipal contests', () => {
    expect(resolveOffice(row('Shelby County Mayor'), PARSE)).toBe('tn-shelby-mayor');
    expect(resolveOffice(row('Shelby County Commissioner District 8'), PARSE)).toBe(
      'tn-shelby-comm-8',
    );
    expect(resolveOffice(row('Trustee', { jurisdiction_text: 'Shelby County' }), PARSE)).toBe(
      'tn-shelby-trustee',
    );
    expect(resolveOffice(row('Shelby County Circuit Court Judge'), PARSE)).toBe('tn-shelby-ccj');
    expect(resolveOffice(row('Shelby County Board of Education District 4'), PARSE)).toBe(
      'tn-shelby-sb-4',
    );
    expect(resolveOffice(row('Sheriff', { jurisdiction_text: 'Davidson County' }), PARSE)).toBe(
      'tn-nash-sheriff',
    );
    expect(resolveOffice(row('Mayor, City of Germantown'), PARSE)).toBe('tn-germ-mayor');
    expect(resolveOffice(row('Germantown Alderman Position 2'), PARSE)).toBe('tn-germ-ald');
  });

  it('resolves county school boards, city school boards, special school districts, municipal councils/judges, and constables', () => {
    expect(
      resolveOffice(row('School Board Zone 4', { jurisdiction_text: 'Rutherford County' }), PARSE),
    ).toBe('tn-rutherford-sb');
    expect(resolveOffice(row('Etowah City School Board'), PARSE)).toBe('tn-etowah-sb');
    expect(resolveOffice(row('Bradford Special School Trustee'), PARSE)).toBe('tn-bradford-ssd');
    expect(resolveOffice(row('Council Member City of Algood'), PARSE)).toBe('tn-algood-council');
    expect(resolveOffice(row('City Council (Unexpired Term) (Harriman)'), PARSE)).toBe(
      'tn-harriman-council',
    );
    expect(resolveOffice(row('City Judge', { jurisdiction_text: 'Algood' }), PARSE)).toBe(
      'tn-algood-judge',
    );
    expect(
      resolveOffice(row('Constable District 3', { jurisdiction_text: 'Anderson County' }), PARSE),
    ).toBe('tn-anderson-constable');
  });

  it('rejects retention ballots, amendments, party committees, out-of-range districts, and wrong state', () => {
    for (const label of [
      'President and Vice President of the United States',
      'Constitutional Amendment 1',
      'Supreme Court Retention - Shall Justice Fixture One be retained?',
      'State Executive Committee',
      'United States House of Representatives District 10',
      'Tennessee Senate District 34',
      'Tennessee House of Representatives District 100',
      'District Attorney General, 33rd Judicial District',
    ]) {
      expect(resolveOffice(row(label), PARSE), label).toBeNull();
    }
    expect(resolveOffice(row('Governor'), { ...PARSE, state: 'KY' })).toBeNull();
  });

  it('resolves county commission by district and all six Shelby County town school boards', () => {
    const shelbyParse: ParseContext = {
      ...PARSE,
      jurisdictions: [
        ...JURISDICTIONS,
        {
          key: 'census:470301',
          kind: 'school_district',
          name: 'Arlington Community Schools',
          parentKey: null,
        },
        {
          key: 'census:470302',
          kind: 'school_district',
          name: 'Bartlett City Schools',
          parentKey: null,
        },
        {
          key: 'census:470303',
          kind: 'school_district',
          name: 'Collierville Schools',
          parentKey: null,
        },
        {
          key: 'census:470304',
          kind: 'school_district',
          name: 'Germantown Municipal School District',
          parentKey: null,
        },
        {
          key: 'census:470305',
          kind: 'school_district',
          name: 'Lakeland School System',
          parentKey: null,
        },
        {
          key: 'census:470306',
          kind: 'school_district',
          name: 'Millington Municipal Schools',
          parentKey: null,
        },
      ],
      offices: [
        ...OFFICES,
        {
          slug: 'tn-shelby-comm-1',
          title: 'Shelby County Commission, District 1',
          jurisdictionKey: 'census:470001',
          districtKey: 'parent_fallback:census:470001:district-1',
          officeTypeId: 'county-commission',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'tn-arlington-sb',
          title: 'Arlington Community Schools Board of Education',
          jurisdictionKey: 'census:470301',
          districtKey: 'census:470301',
          officeTypeId: 'school-board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'tn-bartlett-sb',
          title: 'Bartlett City Schools Board of Education',
          jurisdictionKey: 'census:470302',
          districtKey: 'census:470302',
          officeTypeId: 'school-board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'tn-collierville-sb',
          title: 'Collierville Schools Board of Education',
          jurisdictionKey: 'census:470303',
          districtKey: 'census:470303',
          officeTypeId: 'school-board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'tn-germantown-sb',
          title: 'Germantown Municipal School District Board of Education',
          jurisdictionKey: 'census:470304',
          districtKey: 'census:470304',
          officeTypeId: 'school-board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'tn-lakeland-sb',
          title: 'Lakeland School System Board of Education',
          jurisdictionKey: 'census:470305',
          districtKey: 'census:470305',
          officeTypeId: 'school-board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'tn-millington-sb',
          title: 'Millington Municipal Schools Board of Education',
          jurisdictionKey: 'census:470306',
          districtKey: 'census:470306',
          officeTypeId: 'school-board',
          seats: 5,
          placeholder: false,
        },
      ],
    };

    expect(
      resolveOfficeWithSeat(
        row('County Commissioner District 1 (Vote for 1)', { jurisdiction_text: 'Shelby County' }),
        shelbyParse,
      ),
    ).toEqual({ officeSlug: 'tn-shelby-comm-1', seatLabel: null });

    expect(
      resolveOfficeWithSeat(
        row('Arlington Community Schools Board of Education Position 1'),
        shelbyParse,
      ),
    ).toEqual({ officeSlug: 'tn-arlington-sb', seatLabel: 'position-1' });
    expect(
      resolveOfficeWithSeat(
        row('Bartlett City Schools Board of Education Position 2'),
        shelbyParse,
      ),
    ).toEqual({ officeSlug: 'tn-bartlett-sb', seatLabel: 'position-2' });
    expect(
      resolveOfficeWithSeat(row('Collierville Schools Board of Education Position 3'), shelbyParse),
    ).toEqual({ officeSlug: 'tn-collierville-sb', seatLabel: 'position-3' });
    expect(
      resolveOfficeWithSeat(
        row('Germantown Municipal School District Board of Education Position 4'),
        shelbyParse,
      ),
    ).toEqual({ officeSlug: 'tn-germantown-sb', seatLabel: 'position-4' });
    expect(
      resolveOfficeWithSeat(
        row('Lakeland School System Board of Education Position 1'),
        shelbyParse,
      ),
    ).toEqual({ officeSlug: 'tn-lakeland-sb', seatLabel: 'position-1' });
    expect(
      resolveOfficeWithSeat(
        row('Millington Municipal Schools Board of Education Position 5'),
        shelbyParse,
      ),
    ).toEqual({ officeSlug: 'tn-millington-sb', seatLabel: 'position-5' });
  });
});
