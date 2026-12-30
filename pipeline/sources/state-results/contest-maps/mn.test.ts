import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { resolveOffice, resolveOfficeWithSeat } from './mn.ts';
import { resolveResultContest } from '../contest.ts';
import { resolveContestMagnitude, tallyToResult } from '../aggregate.ts';
import { repeatedResults } from '../index.ts';
import { deriveHolders } from '../../../stages/derive/holders.ts';
import { office as fixtureOffice } from '../../../bundle/testing/rows.ts';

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
    source_url: 'https://electionresults.sos.mn.gov/',
    ...overrides,
  };
}

const JURISDICTIONS: readonly ContestJurisdiction[] = [
  { key: 'state:MN', kind: 'state', name: 'Minnesota', parentKey: null },
  { key: 'census:270001', kind: 'county', name: 'Hennepin County', parentKey: null },
  { key: 'census:270002', kind: 'county', name: 'Olmsted County', parentKey: null },
  { key: 'census:270003', kind: 'county', name: 'St Louis County', parentKey: null },
  { key: 'census:270100', kind: 'city', name: 'Minneapolis city', parentKey: null },
  {
    key: 'census:270200',
    kind: 'school_district',
    name: 'Minneapolis Public School District',
    parentKey: null,
  },
  {
    key: 'census:270201',
    kind: 'school_district',
    name: 'Aitkin Independent School District No. 1',
    parentKey: null,
  },
  {
    key: 'census:270202',
    kind: 'school_district',
    name: 'South St. Paul Special School District No. 6',
    parentKey: null,
  },
  { key: 'census:270300', kind: 'township', name: 'Acoma township', parentKey: null },
  {
    key: 'census:270400',
    kind: 'special_district',
    name: 'Hennepin Soil and Water Conservation District',
    parentKey: null,
  },
];

const OFFICES: readonly ContestOffice[] = [
  {
    slug: 'mn-us-sen-c1',
    title: 'U.S. Senator, Class 1',
    jurisdictionKey: 'state:MN',
    districtKey: 'tiger:state:27',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mn-us-sen-c2',
    title: 'U.S. Senator, Class 2',
    jurisdictionKey: 'state:MN',
    districtKey: 'tiger:state:27',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mn-cd-5',
    title: 'U.S. Representative, Minnesota District 5',
    jurisdictionKey: 'state:MN',
    districtKey: 'tiger:cd:2705',
    officeTypeId: 'us-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mn-gov',
    title: 'Governor of Minnesota',
    jurisdictionKey: 'state:MN',
    districtKey: 'tiger:state:27',
    officeTypeId: 'governor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mn-sos',
    title: 'Minnesota Secretary of State',
    jurisdictionKey: 'state:MN',
    districtKey: 'tiger:state:27',
    officeTypeId: 'secretary-of-state',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mn-ag',
    title: 'Minnesota Attorney General',
    jurisdictionKey: 'state:MN',
    districtKey: 'tiger:state:27',
    officeTypeId: 'attorney-general',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mn-auditor',
    title: 'Minnesota State Auditor',
    jurisdictionKey: 'state:MN',
    districtKey: 'tiger:state:27',
    officeTypeId: 'statewide-executive-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mn-sen-62',
    title: 'State Senator, District 62',
    jurisdictionKey: 'state:MN',
    districtKey: 'tiger:sldu:27062',
    officeTypeId: 'state-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mn-rep-62b',
    title: 'State Representative, District 62B',
    jurisdictionKey: 'state:MN',
    districtKey: 'tiger:sldl:2762B',
    officeTypeId: 'state-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mn-sc-chief',
    title: 'Chief Justice of the Minnesota Supreme Court',
    jurisdictionKey: 'state:MN',
    districtKey: 'tiger:state:27',
    officeTypeId: 'state-appellate-judge',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mn-sc-assoc',
    title: 'Associate Justice of the Minnesota Supreme Court',
    jurisdictionKey: 'state:MN',
    districtKey: 'tiger:state:27',
    officeTypeId: 'state-appellate-judge',
    seats: 6,
    placeholder: false,
  },
  {
    slug: 'mn-coa',
    title: 'Judge of the Minnesota Court of Appeals',
    jurisdictionKey: 'state:MN',
    districtKey: 'tiger:state:27',
    officeTypeId: 'state-appellate-judge',
    seats: 19,
    placeholder: false,
  },
  {
    slug: 'mn-dc-4',
    title: 'Judge of the District Court, Fourth Judicial District',
    jurisdictionKey: 'state:MN',
    districtKey: 'county_union:MN:court-judicial-district-4',
    officeTypeId: 'trial-judge',
    seats: 60,
    placeholder: false,
  },
  {
    slug: 'mn-henn-comm-3',
    title: 'Hennepin County Commissioner, District 3',
    jurisdictionKey: 'census:270001',
    districtKey: 'parent_fallback:census:270001:district-3',
    officeTypeId: 'county-commission',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mn-henn-sheriff',
    title: 'Hennepin County Sheriff',
    jurisdictionKey: 'census:270001',
    districtKey: 'census:270001',
    officeTypeId: 'sheriff',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mn-henn-atty',
    title: 'Hennepin County Attorney',
    jurisdictionKey: 'census:270001',
    districtKey: 'census:270001',
    officeTypeId: 'district-attorney',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mn-olm-rec',
    title: 'Olmsted County Recorder',
    jurisdictionKey: 'census:270002',
    districtKey: 'census:270002',
    officeTypeId: 'county-row-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mn-mpls-mayor',
    title: 'Minneapolis city Mayor',
    jurisdictionKey: 'census:270100',
    districtKey: 'census:270100',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mn-mpls-w9',
    title: 'Minneapolis city Council Member, Ward 9',
    jurisdictionKey: 'census:270100',
    districtKey: 'parent_fallback:census:270100:ward-9',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mn-mpls-sb-d4',
    title: 'Minneapolis Public School District School Board, District 4',
    jurisdictionKey: 'census:270200',
    districtKey: 'parent_fallback:census:270200:district-4',
    officeTypeId: 'school-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mn-mpls-sb-al',
    title: 'Minneapolis Public School District School Board, At Large',
    jurisdictionKey: 'census:270200',
    districtKey: 'census:270200',
    officeTypeId: 'school-board',
    seats: 3,
    placeholder: false,
  },
  {
    slug: 'mn-isd1-sb',
    title: 'Aitkin Independent School District No. 1 School Board',
    jurisdictionKey: 'census:270201',
    districtKey: 'census:270201',
    officeTypeId: 'school-board',
    seats: 7,
    placeholder: false,
  },
  {
    slug: 'mn-ssd6-sb',
    title: 'South St. Paul Special School District No. 6 School Board',
    jurisdictionKey: 'census:270202',
    districtKey: 'census:270202',
    officeTypeId: 'school-board',
    seats: 7,
    placeholder: false,
  },
  {
    slug: 'mn-henn-aud',
    title: 'Hennepin County Auditor',
    jurisdictionKey: 'census:270001',
    districtKey: 'census:270001',
    officeTypeId: 'county-clerk',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mn-henn-swcd-1',
    title: 'Hennepin Soil and Water Conservation District Supervisor, District 1',
    jurisdictionKey: 'census:270400',
    districtKey: 'parent_fallback:census:270400:district-1',
    officeTypeId: 'soil-water-conservation-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mn-acoma-sup',
    title: 'Acoma township Board of Supervisors',
    jurisdictionKey: 'census:270300',
    districtKey: 'census:270300',
    officeTypeId: 'township-board',
    seats: 3,
    placeholder: false,
  },
  {
    slug: 'mn-acoma-clerk',
    title: 'Acoma township Clerk',
    jurisdictionKey: 'census:270300',
    districtKey: 'census:270300',
    officeTypeId: 'township-officer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mn-stlouis-sheriff',
    title: 'St Louis County Sheriff',
    jurisdictionKey: 'census:270003',
    districtKey: 'census:270003',
    officeTypeId: 'sheriff',
    seats: 1,
    placeholder: false,
  },
];

const PARSE: ParseContext = {
  today: '2026-12-20',
  checkedAt: '2026-12-20T00:00:00Z',
  state: 'MN',
  jurisdictions: JURISDICTIONS,
  districts: [],
  offices: OFFICES,
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('MN results contest map', () => {
  it('resolves federal, statewide, and legislative (including A/B House subdistricts)', () => {
    expect(resolveOffice(row('U.S. Senator'), PARSE)).toBe('mn-us-sen-c1');
    expect(resolveOffice(row('U.S. Senator - DFL', { election_date: '2026-08-11' }), PARSE)).toBe(
      'mn-us-sen-c2',
    );
    expect(resolveOffice(row('U.S. Representative District 5 (DFL)'), PARSE)).toBe('mn-cd-5');
    expect(resolveOffice(row('Governor & Lieutenant Governor'), PARSE)).toBe('mn-gov');
    expect(resolveOffice(row('Governor & Lt Governor'), PARSE)).toBe('mn-gov');
    expect(resolveOffice(row('Secretary of State'), PARSE)).toBe('mn-sos');
    expect(resolveOffice(row('Attorney General'), PARSE)).toBe('mn-ag');
    expect(resolveOffice(row('State Auditor'), PARSE)).toBe('mn-auditor');
    expect(resolveOffice(row('State Senator District 62'), PARSE)).toBe('mn-sen-62');
    expect(resolveOffice(row('State Representative District 62B'), PARSE)).toBe('mn-rep-62b');
    expect(
      resolveOffice(
        row('Special Election for State Representative', { district_text: '62B' }),
        PARSE,
      ),
    ).toBe('mn-rep-62b');
  });

  it('resolves judicial, county, municipal, and school board contests', () => {
    expect(resolveOffice(row('Chief Justice - Supreme Court'), PARSE)).toBe('mn-sc-chief');
    expect(resolveOffice(row('Associate Justice - Supreme Court 6'), PARSE)).toBe('mn-sc-assoc');
    expect(resolveOffice(row('Judge - Court of Appeals 12'), PARSE)).toBe('mn-coa');
    expect(resolveOffice(row('Judge - 4th District Court 17'), PARSE)).toBe('mn-dc-4');
    expect(resolveOffice(row('Judge of the District Court, Fourth Judicial District'), PARSE)).toBe(
      'mn-dc-4',
    );
    expect(
      resolveOffice(
        row('Special Election for County Commissioner District 3', {
          jurisdiction_text: 'Hennepin',
        }),
        PARSE,
      ),
    ).toBe('mn-henn-comm-3');
    expect(resolveOffice(row('Hennepin County Sheriff'), PARSE)).toBe('mn-henn-sheriff');
    expect(
      resolveOffice(row('County Attorney', { jurisdiction_text: 'Hennepin County' }), PARSE),
    ).toBe('mn-henn-atty');
    expect(resolveOffice(row('Olmsted County Recorder'), PARSE)).toBe('mn-olm-rec');
    expect(resolveOffice(row('Mayor', { jurisdiction_text: 'Minneapolis' }), PARSE)).toBe(
      'mn-mpls-mayor',
    );
    expect(resolveOffice(row('Council Member Ward 9 (Minneapolis)'), PARSE)).toBe('mn-mpls-w9');
    expect(resolveOffice(row('Minneapolis School Board District 4'), PARSE)).toBe('mn-mpls-sb-d4');
    expect(resolveOffice(row('Minneapolis School Board At-Large'), PARSE)).toBe('mn-mpls-sb-al');
    expect(resolveOffice(row('School Board Member (ISD #1) (Elect 4)'), PARSE)).toBe('mn-isd1-sb');
    expect(resolveOffice(row('School Board Member (SSD #6) (Elect 3)'), PARSE)).toBe('mn-ssd6-sb');
    expect(resolveOffice(row('Mayor (Minneapolis)'), PARSE)).toBe('mn-mpls-mayor');
    expect(resolveOffice(row('Council Member Ward 9 (Minneapolis) (Elect 1)'), PARSE)).toBe(
      'mn-mpls-w9',
    );
    expect(
      resolveOffice(
        row('County Auditor/Treasurer', { jurisdiction_text: 'Hennepin County' }),
        PARSE,
      ),
    ).toBe('mn-henn-aud');
    expect(
      resolveOffice(
        row('Soil and Water Supervisor District 1', { jurisdiction_text: 'Hennepin County' }),
        PARSE,
      ),
    ).toBe('mn-henn-swcd-1');
    expect(resolveOffice(row('Town Supervisor Seat A (Acoma Township)'), PARSE)).toBe(
      'mn-acoma-sup',
    );
    expect(resolveOffice(row('Town Clerk (Acoma Township)'), PARSE)).toBe('mn-acoma-clerk');
    expect(
      resolveOffice(row('County Sheriff', { jurisdiction_text: 'St. Louis County' }), PARSE),
    ).toBe('mn-stlouis-sheriff');
  });

  it('rejects ballot questions, presidential tickets, out-of-range districts, and wrong state', () => {
    for (const label of [
      'U.S. President & Vice President',
      'Constitutional Amendment 1',
      'School District Question 1',
      'U.S. Representative District 9',
      'State Senator District 68',
      'State Representative District 68A',
      'Judge - 11th District Court 1',
    ]) {
      expect(resolveOffice(row(label), PARSE), label).toBeNull();
    }
    expect(resolveOffice(row('Governor'), { ...PARSE, state: 'WI' })).toBeNull();
  });

  it('resolves ISD and SSD school board contests against Census/NCES unit names without embedded numbers', () => {
    const censusParse: ParseContext = {
      ...PARSE,
      jurisdictions: [
        {
          key: 'census:2702760',
          kind: 'school_district',
          name: 'Aitkin Public School District',
          parentKey: null,
        },
        {
          key: 'census:2721240',
          kind: 'school_district',
          name: 'Minneapolis Public School District',
          parentKey: null,
        },
        {
          key: 'census:2733270',
          kind: 'school_district',
          name: 'South St. Paul Public School District',
          parentKey: null,
        },
        {
          key: 'census:2700001',
          kind: 'school_district',
          name: 'Mountain Iron-Buhl School District',
          parentKey: null,
        },
      ],
      offices: [
        {
          slug: 'mn-aitkin-public-school-district-school-board',
          title: 'Aitkin Public School District School Board',
          jurisdictionKey: 'census:2702760',
          districtKey: 'census:2702760',
          officeTypeId: 'school-board',
          seats: 7,
          placeholder: false,
        },
        {
          slug: 'mn-minneapolis-public-school-district-school-board-at-large',
          title: 'Minneapolis Public School District School Board, At Large',
          jurisdictionKey: 'census:2721240',
          districtKey: 'census:2721240',
          officeTypeId: 'school-board',
          seats: 3,
          placeholder: false,
        },
        {
          slug: 'mn-south-st-paul-public-school-district-school-board',
          title: 'South St. Paul Public School District School Board',
          jurisdictionKey: 'census:2733270',
          districtKey: 'census:2733270',
          officeTypeId: 'school-board',
          seats: 7,
          placeholder: false,
        },
        {
          slug: 'mn-mountain-iron-buhl-school-district-school-board',
          title: 'Mountain Iron-Buhl School District School Board',
          jurisdictionKey: 'census:2700001',
          districtKey: 'census:2700001',
          officeTypeId: 'school-board',
          seats: 7,
          placeholder: false,
        },
      ],
    };

    expect(resolveOffice(row('School Board Member (ISD #1) (Elect 4)'), censusParse)).toBe(
      'mn-aitkin-public-school-district-school-board',
    );
    expect(resolveOffice(row('School Board Member At Large (SSD #1) (Elect 1)'), censusParse)).toBe(
      'mn-minneapolis-public-school-district-school-board-at-large',
    );
    expect(resolveOffice(row('School Board Member (SSD #6) (Elect 3)'), censusParse)).toBe(
      'mn-south-st-paul-public-school-district-school-board',
    );
    expect(resolveOffice(row('School Board Member (ISD #712) (Elect 3)'), censusParse)).toBe(
      'mn-mountain-iron-buhl-school-district-school-board',
    );
  });

  it('never reads 4-digit school district codes or 5-digit place codes in district_text as seat/ward numbers', () => {
    const codeParse: ParseContext = {
      ...PARSE,
      jurisdictions: [
        {
          key: 'census:2702760',
          kind: 'school_district',
          name: 'Aitkin Public School District',
          parentKey: null,
        },
        {
          key: 'census:2723640',
          kind: 'school_district',
          name: 'Nashwauk-Keewatin School District',
          parentKey: null,
        },
        {
          key: 'census:2721240',
          kind: 'school_district',
          name: 'Minneapolis Public School District',
          parentKey: null,
        },
        {
          key: 'census:138623',
          kind: 'city',
          name: 'Ada city',
          parentKey: null,
        },
        {
          key: 'census:167605',
          kind: 'city',
          name: 'St. Paul city',
          parentKey: null,
        },
      ],
      offices: [
        {
          slug: 'mn-aitkin-isd1-school-board',
          title: 'Aitkin Public School District School Board',
          jurisdictionKey: 'census:2702760',
          districtKey: 'census:2702760',
          officeTypeId: 'school-board',
          seats: 7,
          placeholder: false,
        },
        {
          slug: 'mn-nashwauk-keewatin-isd319-school-board',
          title: 'Nashwauk-Keewatin School District School Board',
          jurisdictionKey: 'census:2723640',
          districtKey: 'census:2723640',
          officeTypeId: 'school-board',
          seats: 6,
          placeholder: false,
        },
        {
          slug: 'mn-mpls-ssd1-sb-d3',
          title: 'Minneapolis Public School District School Board, District 3',
          jurisdictionKey: 'census:2721240',
          districtKey: 'parent_fallback:census:2721240:district-3',
          officeTypeId: 'school-board',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'mn-ada-city-council',
          title: 'Ada city Council',
          jurisdictionKey: 'census:138623',
          districtKey: 'census:138623',
          officeTypeId: 'city-council',
          seats: 4,
          placeholder: false,
        },
        {
          slug: 'mn-st-paul-ward-4',
          title: 'St. Paul city Council Member, Ward 4',
          jurisdictionKey: 'census:167605',
          districtKey: 'parent_fallback:census:167605:ward-4',
          officeTypeId: 'city-council',
          seats: 1,
          placeholder: false,
        },
      ],
    };

    // 4-digit school codes < 1000 (`0001`, `0319`) must not be read as District 1 or District 319.
    expect(
      resolveOffice(
        row('School Board Member (ISD #1) (Elect 4)', { district_text: '0001' }),
        codeParse,
      ),
    ).toBe('mn-aitkin-isd1-school-board');
    expect(
      resolveOffice(
        row('School Board Member (ISD #319) (Elect 3)', { district_text: '0319' }),
        codeParse,
      ),
    ).toBe('mn-nashwauk-keewatin-isd319-school-board');
    // Real subdistrict number in the title still resolves even if district_text carries the 4-digit code.
    expect(
      resolveOffice(
        row('School Board Member District 3 (SSD #1)', { district_text: '0001' }),
        codeParse,
      ),
    ).toBe('mn-mpls-ssd1-sb-d3');
    // 5-digit place/MCD codes < 1000 (`00172`) must not be read as Ward 172.
    expect(
      resolveOffice(row('Council Member (Ada) (Elect 4)', { district_text: '00172' }), codeParse),
    ).toBe('mn-ada-city-council');
    expect(
      resolveOffice(
        row('Council Member Ward 4 (City of St. Paul)', { district_text: '58000' }),
        codeParse,
      ),
    ).toBe('mn-st-paul-ward-4');
  });

  it('refuses to place void 2022, 2024, and 2026 township clerk/treasurer elections while keeping valid ones', () => {
    const twpParse: ParseContext = {
      ...PARSE,
      jurisdictions: [
        { key: 'census:128857', kind: 'township', name: 'Amo township', parentKey: null },
        { key: 'census:190574', kind: 'township', name: 'Brunswick township', parentKey: null },
        { key: 'census:190613', kind: 'township', name: 'Clearwater township', parentKey: null },
        { key: 'census:208549', kind: 'township', name: 'Danielson township', parentKey: null },
        { key: 'census:190567', kind: 'township', name: 'Dale township', parentKey: null },
        { key: 'census:107053', kind: 'township', name: 'Washington township', parentKey: null },
        { key: 'census:168046', kind: 'township', name: 'Tegner township', parentKey: null },
        { key: 'census:168275', kind: 'township', name: 'Windemere township', parentKey: null },
        { key: 'census:167969', kind: 'township', name: 'Badoura township', parentKey: null },
      ],
      offices: [
        {
          slug: 'mn-amo-township-clerk',
          title: 'Amo township Clerk',
          jurisdictionKey: 'census:128857',
          districtKey: 'census:128857',
          officeTypeId: 'township-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'mn-brunswick-township-treasurer',
          title: 'Brunswick township Treasurer',
          jurisdictionKey: 'census:190574',
          districtKey: 'census:190574',
          officeTypeId: 'township-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'mn-clearwater-township-clerk',
          title: 'Clearwater township Clerk',
          jurisdictionKey: 'census:190613',
          districtKey: 'census:190613',
          officeTypeId: 'township-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'mn-danielson-township-clerk',
          title: 'Danielson township Clerk',
          jurisdictionKey: 'census:208549',
          districtKey: 'census:208549',
          officeTypeId: 'township-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'mn-dale-township-treasurer',
          title: 'Dale township Treasurer',
          jurisdictionKey: 'census:190567',
          districtKey: 'census:190567',
          officeTypeId: 'township-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'mn-washington-township-clerk',
          title: 'Washington township Clerk',
          jurisdictionKey: 'census:107053',
          districtKey: 'census:107053',
          officeTypeId: 'township-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'mn-washington-township-treasurer',
          title: 'Washington township Treasurer',
          jurisdictionKey: 'census:107053',
          districtKey: 'census:107053',
          officeTypeId: 'township-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'mn-tegner-township-clerk',
          title: 'Tegner township Clerk',
          jurisdictionKey: 'census:168046',
          districtKey: 'census:168046',
          officeTypeId: 'township-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'mn-tegner-township-treasurer',
          title: 'Tegner township Treasurer',
          jurisdictionKey: 'census:168046',
          districtKey: 'census:168046',
          officeTypeId: 'township-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'mn-windemere-township-clerk',
          title: 'Windemere township Clerk',
          jurisdictionKey: 'census:168275',
          districtKey: 'census:168275',
          officeTypeId: 'township-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'mn-windemere-township-treasurer',
          title: 'Windemere township Treasurer',
          jurisdictionKey: 'census:168275',
          districtKey: 'census:168275',
          officeTypeId: 'township-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'mn-badoura-township-clerk',
          title: 'Badoura township Clerk',
          jurisdictionKey: 'census:167969',
          districtKey: 'census:167969',
          officeTypeId: 'township-officer',
          seats: 1,
          placeholder: false,
        },
      ],
    };

    // Void in 2026 (Minn. Stat. 367.34 / 367.36)
    expect(
      resolveOffice(row('Town Clerk (Amo Township)', { election_date: '2026-11-03' }), twpParse),
    ).toBeNull();
    expect(
      resolveOffice(
        row('Town Treasurer (Brunswick Township)', { election_date: '2026-11-03' }),
        twpParse,
      ),
    ).toBeNull();
    expect(
      resolveOffice(
        row('Town Clerk (Clearwater Township)', { election_date: '2026-11-03' }),
        twpParse,
      ),
    ).toBeNull();
    expect(
      resolveOffice(
        row('Town Treasurer (Washington Township)', { election_date: '2026-11-03' }),
        twpParse,
      ),
    ).toBeNull();

    // Valid in 2026 (Danielson nonresident fallback; Dale abandoned Option D; Washington clerk unaffected by Option D)
    expect(
      resolveOffice(
        row('Town Clerk (Danielson Township)', { election_date: '2026-11-03' }),
        twpParse,
      ),
    ).toBe('mn-danielson-township-clerk');
    expect(
      resolveOffice(
        row('Town Treasurer (Dale Township)', { election_date: '2026-11-03' }),
        twpParse,
      ),
    ).toBe('mn-dale-township-treasurer');
    expect(
      resolveOffice(
        row('Special Election for Town Clerk (Washington Township)', {
          election_date: '2026-11-03',
        }),
        twpParse,
      ),
    ).toBe('mn-washington-township-clerk');

    // Void in 2024 & 2022; unaffected clerk under Option D still resolves
    expect(
      resolveOffice(
        row('Special Election for Town Treasurer (Tegner Township)', {
          election_date: '2024-11-05',
        }),
        twpParse,
      ),
    ).toBeNull();
    expect(
      resolveOffice(row('Town Clerk (Tegner Township)', { election_date: '2024-11-05' }), twpParse),
    ).toBe('mn-tegner-township-clerk');
    expect(
      resolveOffice(
        row('Special Election for Town Treasurer (Windemere Township)', {
          election_date: '2024-11-05',
        }),
        twpParse,
      ),
    ).toBeNull();
    expect(
      resolveOffice(
        row('Town Clerk (Windemere Township)', { election_date: '2024-11-05' }),
        twpParse,
      ),
    ).toBe('mn-windemere-township-clerk');
    expect(
      resolveOffice(
        row('Town Clerk (Badoura Township)', { election_date: '2022-11-08' }),
        twpParse,
      ),
    ).toBeNull();
    // Prior valid year (2022) for Amo Clerk still resolves
    expect(
      resolveOffice(row('Town Clerk (Amo Township)', { election_date: '2022-11-08' }), twpParse),
    ).toBe('mn-amo-township-clerk');
  });

  it('disambiguates namesake cities by county, normalizes Saint/St., and places Town Supervisor At Large', () => {
    const parseLocal: ParseContext = {
      ...PARSE,
      state: 'MN',
      today: '2026-12-28',
      jurisdictions: [
        { key: 'census:270073', kind: 'county', name: 'Stearns County', parentKey: null },
        { key: 'census:270027', kind: 'county', name: 'Hennepin County', parentKey: null },
        { key: 'census:56698', kind: 'city', name: 'St. Anthony city', parentKey: 'census:270073' },
        { key: 'census:56680', kind: 'city', name: 'St. Anthony city', parentKey: 'census:270027' },
        { key: 'census:56788', kind: 'city', name: 'Saint Charles city', parentKey: null },
        { key: 'census:270300', kind: 'township', name: 'Acoma township', parentKey: null },
      ],
      offices: [
        {
          slug: 'mn-st-anthony-stearns-mayor',
          title: 'St. Anthony city Mayor',
          jurisdictionKey: 'census:56698',
          districtKey: 'tiger:place:2756698',
          officeTypeId: 'mayor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'mn-st-anthony-hennepin-mayor',
          title: 'St. Anthony city Mayor',
          jurisdictionKey: 'census:56680',
          districtKey: 'tiger:place:2756680',
          officeTypeId: 'mayor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'mn-st-charles-city-mayor',
          title: 'Saint Charles city Mayor',
          jurisdictionKey: 'census:56788',
          districtKey: 'tiger:place:2756788',
          officeTypeId: 'mayor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'mn-acoma-township-board-of-supervisors',
          title: 'Acoma township Board of Supervisors',
          jurisdictionKey: 'census:270300',
          districtKey: 'tiger:cousub:2708500154',
          officeTypeId: 'township-board',
          seats: 3,
          placeholder: false,
        },
      ],
      elections: [],
    };

    expect(
      resolveOffice(
        row('Mayor (St. Anthony)', {
          election_date: '2026-11-03',
          jurisdiction_text: 'Stearns County',
        }),
        parseLocal,
      ),
    ).toBe('mn-st-anthony-stearns-mayor');
    expect(
      resolveOffice(
        row('Mayor (St. Anthony)', {
          election_date: '2026-11-03',
          jurisdiction_text: null,
        }),
        parseLocal,
      ),
    ).toBeNull();
    expect(
      resolveOffice(row('Mayor (St. Charles)', { election_date: '2026-11-03' }), parseLocal),
    ).toBe('mn-st-charles-city-mayor');
    expect(
      resolveOffice(
        row('Town Supervisor At Large (Acoma Township) (Elect 2)', {
          election_date: '2026-11-03',
        }),
        parseLocal,
      ),
    ).toBe('mn-acoma-township-board-of-supervisors');
  });

  it('disambiguates duplicate MN township names by county, maps combined Town Clerk - Treasurer, and strips term-length notes', () => {
    const parseTwps: ParseContext = {
      state: 'MN',
      today: '2026-12-29',
      checkedAt: '2026-12-29T00:00:00.000Z',
      districts: [],
      tracks: [],
      officeholders: [],
      jurisdictions: [
        { key: 'census:270023', kind: 'county', name: 'Fillmore County', parentKey: 'state:MN' },
        { key: 'census:270068', kind: 'county', name: 'Roseau County', parentKey: 'state:MN' },
        {
          key: 'census:167901',
          kind: 'township',
          name: 'Beaver township',
          parentKey: 'census:270023',
        },
        {
          key: 'census:168371',
          kind: 'township',
          name: 'Beaver township',
          parentKey: 'census:270068',
        },
      ],
      offices: [
        {
          slug: 'mn-beaver-fillmore-board-of-supervisors',
          title: 'Beaver township Board of Supervisors',
          jurisdictionKey: 'census:167901',
          districtKey: 'census:167901',
          officeTypeId: 'township-board',
          seats: 3,
          placeholder: false,
        },
        {
          slug: 'mn-beaver-roseau-board-of-supervisors',
          title: 'Beaver township Board of Supervisors',
          jurisdictionKey: 'census:168371',
          districtKey: 'census:168371',
          officeTypeId: 'township-board',
          seats: 3,
          placeholder: false,
        },
        {
          slug: 'mn-beaver-fillmore-clerk',
          title: 'Beaver township Clerk',
          jurisdictionKey: 'census:167901',
          districtKey: 'census:167901',
          officeTypeId: 'township-officer',
          seats: 1,
          placeholder: false,
        },
      ],
      elections: [],
    };

    // Disambiguated by trailing county from mn.ts parser
    expect(
      resolveOffice(
        row('Town Supervisor Seat A (Beaver Township) (6 Year Term)', {
          election_date: '2022-11-08',
          jurisdiction_text: 'Beaver Township, Fillmore County',
        }),
        parseTwps,
      ),
    ).toBe('mn-beaver-fillmore-board-of-supervisors');
    expect(
      resolveOffice(
        row('Town Supervisor Seat A (Beaver Township)', {
          election_date: '2024-11-05',
          jurisdiction_text: 'Beaver Township, Roseau County',
        }),
        parseTwps,
      ),
    ).toBe('mn-beaver-roseau-board-of-supervisors');
    // Ambiguous without county stays unplaced
    expect(
      resolveOffice(
        row('Town Supervisor Seat A (Beaver Township)', {
          election_date: '2024-11-05',
          jurisdiction_text: 'Beaver Township',
        }),
        parseTwps,
      ),
    ).toBeNull();
    // Combined Town Clerk - Treasurer resolves onto the township clerk office
    expect(
      resolveOffice(
        row('Town Clerk - Treasurer (Beaver Township)', {
          election_date: '2024-11-05',
          jurisdiction_text: 'Beaver Township, Fillmore County',
        }),
        parseTwps,
      ),
    ).toBe('mn-beaver-fillmore-clerk');
  });

  it('places council ward/seat/position contests and school subdistrict/seat/position contests onto sole multi-seat boards with distinct seat keys and resolves Clerk - Treasurer', () => {
    const boardParse: ParseContext = {
      ...PARSE,
      jurisdictions: [
        { key: 'census:270901', kind: 'city', name: 'Springfield city', parentKey: null },
        {
          key: 'census:270902',
          kind: 'school_district',
          name: 'Springfield Public School District',
          parentKey: null,
        },
        { key: 'census:270903', kind: 'township', name: 'Oakwood township', parentKey: null },
        { key: 'census:270904', kind: 'township', name: 'Birchwood township', parentKey: null },
      ],
      offices: [
        {
          slug: 'mn-springfield-city-council',
          title: 'Springfield city City Council',
          jurisdictionKey: 'census:270901',
          districtKey: 'census:270901',
          officeTypeId: 'city-council',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'mn-springfield-school-board',
          title: 'Springfield Public School District School Board',
          jurisdictionKey: 'census:270902',
          districtKey: 'census:270902',
          officeTypeId: 'school-board',
          seats: 6,
          placeholder: false,
        },
        {
          slug: 'mn-oakwood-township-clerk-treasurer',
          title: 'Oakwood township Clerk-Treasurer',
          jurisdictionKey: 'census:270903',
          districtKey: 'census:270903',
          officeTypeId: 'township-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'mn-birchwood-township-clerk',
          title: 'Birchwood township Clerk',
          jurisdictionKey: 'census:270904',
          districtKey: 'census:270904',
          officeTypeId: 'township-officer',
          seats: 1,
          placeholder: false,
        },
      ],
      elections: [],
    };

    // Three seat-labelled contests on one whole-unit council board get distinct seat labels.
    expect(
      resolveOfficeWithSeat(
        row('Council Member Ward 1 (Springfield)', { election_date: '2026-11-03' }),
        boardParse,
      ),
    ).toEqual({ officeSlug: 'mn-springfield-city-council', seatLabel: 'ward-1' });
    expect(
      resolveOfficeWithSeat(
        row('Council Member Seat 2 (Springfield)', { election_date: '2026-11-03' }),
        boardParse,
      ),
    ).toEqual({ officeSlug: 'mn-springfield-city-council', seatLabel: 'seat-2' });
    expect(
      resolveOfficeWithSeat(
        row('Council Member Position 3 (Springfield)', { election_date: '2026-11-03' }),
        boardParse,
      ),
    ).toEqual({ officeSlug: 'mn-springfield-city-council', seatLabel: 'position-3' });

    // School board subdistrict, position, seat, and at-large all place onto the sole board.
    expect(
      resolveOfficeWithSeat(
        row('School Board Member Subdistrict 1 (Springfield)', { election_date: '2026-11-03' }),
        boardParse,
      ),
    ).toEqual({ officeSlug: 'mn-springfield-school-board', seatLabel: 'district-1' });
    expect(
      resolveOfficeWithSeat(
        row('School Board Member Position 2 (Springfield)', { election_date: '2026-11-03' }),
        boardParse,
      ),
    ).toEqual({ officeSlug: 'mn-springfield-school-board', seatLabel: 'position-2' });
    expect(
      resolveOfficeWithSeat(
        row('School Board Member Seat 3 (Springfield)', { election_date: '2026-11-03' }),
        boardParse,
      ),
    ).toEqual({ officeSlug: 'mn-springfield-school-board', seatLabel: 'seat-3' });
    expect(
      resolveOfficeWithSeat(
        row('School Board Member At Large (Springfield)', { election_date: '2026-11-03' }),
        boardParse,
      ),
    ).toEqual({ officeSlug: 'mn-springfield-school-board', seatLabel: 'at-large' });

    // Clerk - Treasurer resolves cleanly to both joint Clerk-Treasurer and Clerk township offices.
    expect(
      resolveOffice(
        row('Town Clerk - Treasurer (Oakwood Township)', { election_date: '2026-11-03' }),
        boardParse,
      ),
    ).toBe('mn-oakwood-township-clerk-treasurer');
    expect(
      resolveOffice(
        row('Town Clerk - Treasurer (Birchwood Township)', { election_date: '2026-11-03' }),
        boardParse,
      ),
    ).toBe('mn-birchwood-township-clerk');

    // End-to-end: 3 council contests on one board resolve to 3 distinct 5-part result keys,
    // pass repeatedResults without collision, and seat all 3 distinct winners in deriveHolders.
    const date = '2026-11-03';
    const tallies = [
      {
        contestName: 'Council Member Ward 1 (Springfield)',
        districtText: null,
        jurisdictionText: null,
        partyText: null,
        electionLabel: 'General Election',
        magnitude: 1,
        writeInTotal: 0,
        candidates: [
          { name: 'Jordan Wardone', partyText: null, votes: 420, writeIn: false },
          { name: 'Alex Runnerup', partyText: null, votes: 310, writeIn: false },
        ],
      },
      {
        contestName: 'Council Member Seat 2 (Springfield)',
        districtText: null,
        jurisdictionText: null,
        partyText: null,
        electionLabel: 'General Election',
        magnitude: 1,
        writeInTotal: 0,
        candidates: [
          { name: 'Morgan Seattwo', partyText: null, votes: 510, writeIn: false },
          { name: 'Casey Runnerup', partyText: null, votes: 290, writeIn: false },
        ],
      },
      {
        contestName: 'Council Member Position 3 (Springfield)',
        districtText: null,
        jurisdictionText: null,
        partyText: null,
        electionLabel: 'General Election',
        magnitude: 1,
        writeInTotal: 0,
        candidates: [
          { name: 'Taylor Posthree', partyText: null, votes: 480, writeIn: false },
          { name: 'Quinn Runnerup', partyText: null, votes: 260, writeIn: false },
        ],
      },
    ];
    const resolved = tallies.map((tally) => {
      const contest = resolveResultContest(
        'MN',
        tally,
        date,
        'https://example.test/mn.txt',
        boardParse,
      );
      if (contest === null) throw new Error(`unmapped contest: ${tally.contestName}`);
      return { tally, contest };
    });
    const isRepeated = repeatedResults(date, resolved);
    expect(resolved.map((r) => isRepeated(r.contest))).toEqual([false, false, false]);

    const resultRows = resolved.map(({ tally, contest }) => {
      const mag = resolveContestMagnitude({
        tally,
        seatsUpNext: 3,
        officeSeats: 5,
        seatKey: contest.seatKey,
      });
      expect(mag).toBe(1);
      const built = tallyToResult({
        tally,
        officeSlug: contest.officeSlug,
        officeTypeId: 'city-council',
        electionDate: date,
        kind: contest.kind,
        party: contest.party,
        seatKey: contest.seatKey,
        magnitude: mag,
        officeSeats: 5,
        electionKey: null,
        turnoutClass: 'midterm_general',
        certified: true,
        sourceUrl: 'https://example.test/mn.txt',
        checkedAt: '2026-12-01T00:00:00.000Z',
      });
      if ('skipped' in built) throw new Error(`unexpected skip: ${built.skipped}`);
      return built;
    });
    expect(resultRows.map((r) => r.source_key)).toEqual([
      'mn-springfield-city-council|2026-11-03|general||ward-1',
      'mn-springfield-city-council|2026-11-03|general||seat-2',
      'mn-springfield-city-council|2026-11-03|general||position-3',
    ]);

    const derived = deriveHolders({
      today: '2027-01-15',
      offices: [fixtureOffice('mn-springfield-city-council', { seats: 5, term_years: 4 })],
      results: resultRows,
      resultsCheckedAt: '2026-12-01T00:00:00.000Z',
      datasetOf: () => 'mn-sos-results',
      holders: [],
      people: new Map(),
      termStarts: new Map([
        [
          'mn-springfield-city-council',
          { month: 1, day: null, nth_weekday: { n: 1, weekday: 'mon' }, year_offset: 1 },
        ],
      ]),
    });
    expect(derived.people.map((p) => p.name).sort()).toEqual([
      'Jordan Wardone',
      'Morgan Seattwo',
      'Taylor Posthree',
    ]);
  });
});
