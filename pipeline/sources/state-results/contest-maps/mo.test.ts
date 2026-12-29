import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { resolveOffice } from './mo.ts';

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
    source_url: 'https://enr.sos.mo.gov/',
    ...overrides,
  };
}

const JURISDICTIONS: readonly ContestJurisdiction[] = [
  { key: 'state:MO', kind: 'state', name: 'Missouri', parentKey: null },
  { key: 'census:290001', kind: 'county', name: 'Boone County', parentKey: null },
  { key: 'census:290002', kind: 'county', name: 'Jackson County', parentKey: null },
  { key: 'census:290100', kind: 'city', name: 'St. Louis city', parentKey: null },
];

const OFFICES: readonly ContestOffice[] = [
  {
    slug: 'mo-us-sen-c1',
    title: 'U.S. Senator, Class 1',
    jurisdictionKey: 'state:MO',
    districtKey: 'tiger:state:29',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mo-us-sen-c3',
    title: 'U.S. Senator, Class 3',
    jurisdictionKey: 'state:MO',
    districtKey: 'tiger:state:29',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mo-cd-5',
    title: 'U.S. Representative, Missouri District 5',
    jurisdictionKey: 'state:MO',
    districtKey: 'tiger:cd:2905',
    officeTypeId: 'us-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mo-gov',
    title: 'Governor of Missouri',
    jurisdictionKey: 'state:MO',
    districtKey: 'tiger:state:29',
    officeTypeId: 'governor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mo-ltgov',
    title: 'Lieutenant Governor of Missouri',
    jurisdictionKey: 'state:MO',
    districtKey: 'tiger:state:29',
    officeTypeId: 'statewide-executive-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mo-sos',
    title: 'Missouri Secretary of State',
    jurisdictionKey: 'state:MO',
    districtKey: 'tiger:state:29',
    officeTypeId: 'secretary-of-state',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mo-aud',
    title: 'Missouri State Auditor',
    jurisdictionKey: 'state:MO',
    districtKey: 'tiger:state:29',
    officeTypeId: 'statewide-executive-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mo-treas',
    title: 'Missouri State Treasurer',
    jurisdictionKey: 'state:MO',
    districtKey: 'tiger:state:29',
    officeTypeId: 'state-treasurer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mo-ag',
    title: 'Missouri Attorney General',
    jurisdictionKey: 'state:MO',
    districtKey: 'tiger:state:29',
    officeTypeId: 'attorney-general',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mo-sen-19',
    title: 'Missouri State Senator, District 19',
    jurisdictionKey: 'state:MO',
    districtKey: 'tiger:sldu:29019',
    officeTypeId: 'state-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mo-rep-120',
    title: 'Missouri State Representative, District 120',
    jurisdictionKey: 'state:MO',
    districtKey: 'tiger:sldl:29120',
    officeTypeId: 'state-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mo-cir-13-div2',
    title: 'Circuit Judge, Circuit 13, Division 2',
    jurisdictionKey: 'state:MO',
    districtKey: 'county_union:MO:court-circuit-13',
    officeTypeId: 'trial-judge',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mo-cir-14',
    title: 'Circuit Judge, Circuit 14',
    jurisdictionKey: 'state:MO',
    districtKey: 'county_union:MO:court-circuit-14',
    officeTypeId: 'trial-judge',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mo-acj-stl',
    title: 'Associate Circuit Judge, City of St. Louis',
    jurisdictionKey: 'state:MO',
    districtKey: 'census:290100',
    officeTypeId: 'trial-judge',
    seats: 4,
    placeholder: false,
  },
  {
    slug: 'mo-boone-pres',
    title: 'Boone County Presiding Commissioner',
    jurisdictionKey: 'census:290001',
    districtKey: 'census:290001',
    officeTypeId: 'county-commission',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mo-boone-d2',
    title: 'Boone County Commissioner, District 2',
    jurisdictionKey: 'census:290001',
    districtKey: 'parent_fallback:census:290001:district-2',
    officeTypeId: 'county-commission',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mo-boone-coll',
    title: 'Boone County Collector of Revenue',
    jurisdictionKey: 'census:290001',
    districtKey: 'census:290001',
    officeTypeId: 'county-treasurer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mo-boone-sheriff',
    title: 'Boone County Sheriff',
    jurisdictionKey: 'census:290001',
    districtKey: 'census:290001',
    officeTypeId: 'sheriff',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mo-boone-circuit-clerk',
    title: 'Boone County Circuit Clerk',
    jurisdictionKey: 'census:290001',
    districtKey: 'census:290001',
    officeTypeId: 'county-row-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mo-jack-exec',
    title: 'Jackson County County Executive',
    jurisdictionKey: 'census:290002',
    districtKey: 'census:290002',
    officeTypeId: 'county-executive',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mo-jack-leg-al2',
    title: 'Jackson County Legislator, At-Large District 2',
    jurisdictionKey: 'census:290002',
    districtKey: 'parent_fallback:census:290002:at-large-district-2',
    officeTypeId: 'county-commission',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mo-stl-mayor',
    title: 'St. Louis Mayor',
    jurisdictionKey: 'census:290100',
    districtKey: 'census:290100',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mo-stl-ward-7',
    title: 'St. Louis Alderperson, Ward 7',
    jurisdictionKey: 'census:290100',
    districtKey: 'parent_fallback:census:290100:ward-7',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
];

const PARSE: ParseContext = {
  today: '2026-12-20',
  checkedAt: '2026-12-20T00:00:00Z',
  state: 'MO',
  jurisdictions: JURISDICTIONS,
  districts: [],
  offices: OFFICES,
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('MO results contest map', () => {
  it('resolves federal, statewide, legislative, and judicial contests', () => {
    expect(resolveOffice(row('U.S. Senator'), PARSE)).toBe('mo-us-sen-c1');
    expect(
      resolveOffice(
        row('United States Senator - Republican', { election_date: '2022-08-02' }),
        PARSE,
      ),
    ).toBe('mo-us-sen-c3');
    expect(resolveOffice(row('U.S. Representative - District 5 (DEM)'), PARSE)).toBe('mo-cd-5');
    expect(resolveOffice(row('Governor'), PARSE)).toBe('mo-gov');
    expect(resolveOffice(row('Lieutenant Governor'), PARSE)).toBe('mo-ltgov');
    expect(resolveOffice(row('Secretary of State'), PARSE)).toBe('mo-sos');
    expect(resolveOffice(row('State Auditor'), PARSE)).toBe('mo-aud');
    expect(resolveOffice(row('State Treasurer'), PARSE)).toBe('mo-treas');
    expect(resolveOffice(row('Attorney General'), PARSE)).toBe('mo-ag');
    expect(resolveOffice(row('State Senator - District 19'), PARSE)).toBe('mo-sen-19');
    expect(resolveOffice(row('State Representative - District 120 (REP)'), PARSE)).toBe(
      'mo-rep-120',
    );
    expect(resolveOffice(row('Circuit Judge - Circuit 13 Division 2'), PARSE)).toBe(
      'mo-cir-13-div2',
    );
    expect(resolveOffice(row('Circuit Judge - Circuit 14'), PARSE)).toBe('mo-cir-14');
    expect(resolveOffice(row('Associate Circuit Judge, City of St. Louis'), PARSE)).toBe(
      'mo-acj-stl',
    );
  });

  it('resolves county row officers, Jackson County charter seats, and St. Louis City offices', () => {
    expect(resolveOffice(row('Boone County Presiding Commissioner'), PARSE)).toBe('mo-boone-pres');
    expect(resolveOffice(row('Boone County Commissioner District 2'), PARSE)).toBe('mo-boone-d2');
    expect(resolveOffice(row('Boone County Collector of Revenue'), PARSE)).toBe('mo-boone-coll');
    expect(resolveOffice(row('Sheriff', { jurisdiction_text: 'Boone County' }), PARSE)).toBe(
      'mo-boone-sheriff',
    );
    expect(resolveOffice(row('Boone County Circuit Clerk'), PARSE)).toBe('mo-boone-circuit-clerk');
    expect(resolveOffice(row('Jackson County Executive'), PARSE)).toBe('mo-jack-exec');
    expect(resolveOffice(row('Jackson County Legislator At-Large District 2'), PARSE)).toBe(
      'mo-jack-leg-al2',
    );
    expect(resolveOffice(row('St. Louis Mayor'), PARSE)).toBe('mo-stl-mayor');
    expect(resolveOffice(row('St. Louis Alderperson Ward 7'), PARSE)).toBe('mo-stl-ward-7');
  });

  it('rejects retention ballots, amendments, party committee seats, out-of-range districts, and wrong state', () => {
    for (const label of [
      'U.S. President and Vice President',
      'Constitutional Amendment 3',
      'Missouri Supreme Court Judge Retention - Shall Judge Fixture One be retained?',
      'Republican Committeeman',
      'U.S. Representative - District 9',
      'State Senator - District 35',
      'State Representative - District 164',
    ]) {
      expect(resolveOffice(row(label), PARSE), label).toBeNull();
    }
    expect(resolveOffice(row('Governor'), { ...PARSE, state: 'KS' })).toBeNull();
  });

  it('resolves Clay, Jefferson, St. Charles, St. Louis County, and Jackson Assessor charter offices and Roman numeral associate circuit judges', () => {
    const charterJurisdictions: readonly ContestJurisdiction[] = [
      ...JURISDICTIONS,
      { key: 'census:290047', kind: 'county', name: 'Clay County', parentKey: null },
      { key: 'census:290099', kind: 'county', name: 'Jefferson County', parentKey: null },
      { key: 'census:290183', kind: 'county', name: 'St. Charles County', parentKey: null },
      { key: 'census:290189', kind: 'county', name: 'St. Louis County', parentKey: null },
    ];
    const charterOffices: readonly ContestOffice[] = [
      ...OFFICES,
      {
        slug: 'mo-clay-east-seat-2',
        title: 'Clay County Eastern District Commissioner, Seat 2',
        jurisdictionKey: 'census:290047',
        districtKey: 'parent_fallback:census:290047:eastern-district',
        officeTypeId: 'county-commission',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'mo-clay-west-al',
        title: 'Clay County Western District Commissioner, At Large',
        jurisdictionKey: 'census:290047',
        districtKey: 'parent_fallback:census:290047:western-district',
        officeTypeId: 'county-commission',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'mo-clay-auditor',
        title: 'Clay County Auditor',
        jurisdictionKey: 'census:290047',
        districtKey: 'census:290047',
        officeTypeId: 'county-clerk',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'mo-jefferson-council-3',
        title: 'Jefferson County Council Member, District 3',
        jurisdictionKey: 'census:290099',
        districtKey: 'parent_fallback:census:290099:district-3',
        officeTypeId: 'county-commission',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'mo-jefferson-collector',
        title: 'Jefferson County Collector of Revenue',
        jurisdictionKey: 'census:290099',
        districtKey: 'census:290099',
        officeTypeId: 'county-treasurer',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'mo-st-charles-dir-elections',
        title: 'St. Charles County Director of Elections',
        jurisdictionKey: 'census:290183',
        districtKey: 'census:290183',
        officeTypeId: 'county-clerk',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'mo-st-louis-county-exec',
        title: 'St. Louis County Executive',
        jurisdictionKey: 'census:290189',
        districtKey: 'census:290189',
        officeTypeId: 'county-executive',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'mo-st-louis-county-council-5',
        title: 'St. Louis County Council Member, District 5',
        jurisdictionKey: 'census:290189',
        districtKey: 'parent_fallback:census:290189:district-5',
        officeTypeId: 'county-commission',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'mo-jackson-assessor',
        title: 'Jackson County Assessor',
        jurisdictionKey: 'census:290002',
        districtKey: 'census:290002',
        officeTypeId: 'county-assessor',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'mo-boone-acj-div4',
        title: 'Associate Circuit Judge, Boone County, Division 4',
        jurisdictionKey: 'state:MO',
        districtKey: 'census:290001',
        officeTypeId: 'trial-judge',
        seats: 1,
        placeholder: false,
      },
    ];
    const charterParse: ParseContext = {
      ...PARSE,
      jurisdictions: charterJurisdictions,
      offices: charterOffices,
    };

    expect(
      resolveOffice(
        row('Eastern Commissioner - Seat 2', { jurisdiction_text: 'Clay County' }),
        charterParse,
      ),
    ).toBe('mo-clay-east-seat-2');
    expect(
      resolveOffice(
        row('Western District Commissioner At-Large', { jurisdiction_text: 'Clay County' }),
        charterParse,
      ),
    ).toBe('mo-clay-west-al');
    expect(
      resolveOffice(row('For County Auditor', { jurisdiction_text: 'Clay County' }), charterParse),
    ).toBe('mo-clay-auditor');
    expect(
      resolveOffice(
        row('County Council District 3', { jurisdiction_text: 'Jefferson County' }),
        charterParse,
      ),
    ).toBe('mo-jefferson-council-3');
    expect(
      resolveOffice(row('Collector', { jurisdiction_text: 'Jefferson County' }), charterParse),
    ).toBe('mo-jefferson-collector');
    expect(
      resolveOffice(
        row('Director of Elections', { jurisdiction_text: 'St. Charles County' }),
        charterParse,
      ),
    ).toBe('mo-st-charles-dir-elections');
    expect(
      resolveOffice(
        row('County Executive', { jurisdiction_text: 'St. Louis County' }),
        charterParse,
      ),
    ).toBe('mo-st-louis-county-exec');
    expect(
      resolveOffice(
        row('County Council District 5', { jurisdiction_text: 'St. Louis County' }),
        charterParse,
      ),
    ).toBe('mo-st-louis-county-council-5');
    expect(
      resolveOffice(row('County Assessor', { jurisdiction_text: 'Jackson County' }), charterParse),
    ).toBe('mo-jackson-assessor');
    expect(
      resolveOffice(
        row('Clerk of the Circuit Court', { jurisdiction_text: 'Boone County' }),
        charterParse,
      ),
    ).toBe('mo-boone-circuit-clerk');
    expect(
      resolveOffice(
        row('Associate Circuit Judge, Division IV', { jurisdiction_text: 'Boone County' }),
        charterParse,
      ),
    ).toBe('mo-boone-acj-div4');
  });
});
