import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { resolveOffice } from './nj.ts';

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
    source_url: 'https://nj.gov/state/elections/',
    ...overrides,
  };
}

const JURISDICTIONS: readonly ContestJurisdiction[] = [
  { key: 'state:NJ', kind: 'state', name: 'New Jersey', parentKey: null },
  { key: 'census:340001', kind: 'county', name: 'Essex County', parentKey: null },
  { key: 'census:340002', kind: 'county', name: 'Bergen County', parentKey: null },
  { key: 'census:340100', kind: 'city', name: 'Jersey City city', parentKey: null },
  { key: 'census:340101', kind: 'city', name: 'Newark city', parentKey: null },
  { key: 'census:340200', kind: 'school_district', name: 'Newark Public Schools', parentKey: null },
  {
    key: 'census:340300',
    kind: 'special_district',
    name: 'Cherry Hill Fire District No. 13',
    parentKey: null,
  },
];

const OFFICES: readonly ContestOffice[] = [
  {
    slug: 'nj-us-sen-c1',
    title: 'U.S. Senator, Class 1',
    jurisdictionKey: 'state:NJ',
    districtKey: 'tiger:state:34',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nj-cd-10',
    title: 'U.S. Representative, Congressional District 10',
    jurisdictionKey: 'state:NJ',
    districtKey: 'tiger:cd:3410',
    officeTypeId: 'us-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nj-gov',
    title: 'Governor of New Jersey',
    jurisdictionKey: 'state:NJ',
    districtKey: 'tiger:state:34',
    officeTypeId: 'governor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nj-ltgov',
    title: 'Lieutenant Governor of New Jersey',
    jurisdictionKey: 'state:NJ',
    districtKey: 'tiger:state:34',
    officeTypeId: 'statewide-executive-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nj-sen-28',
    title: 'State Senator, District 28',
    jurisdictionKey: 'state:NJ',
    districtKey: 'tiger:sldu:34028',
    officeTypeId: 'state-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nj-asm-28',
    title: 'Member of the General Assembly, District 28',
    jurisdictionKey: 'state:NJ',
    districtKey: 'tiger:sldl:34028',
    officeTypeId: 'state-house',
    seats: 2,
    placeholder: false,
  },
  {
    slug: 'nj-essex-exec',
    title: 'Essex County Executive',
    jurisdictionKey: 'census:340001',
    districtKey: 'tiger:county:34013',
    officeTypeId: 'county-executive',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nj-essex-comm-2',
    title: 'Essex County Board of County Commissioners, District 2',
    jurisdictionKey: 'census:340001',
    districtKey: 'parent_fallback:census:340001:district-2',
    officeTypeId: 'county-commission',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nj-bergen-comm',
    title: 'Bergen County Board of County Commissioners',
    jurisdictionKey: 'census:340002',
    districtKey: 'tiger:county:34003',
    officeTypeId: 'county-commission',
    seats: 7,
    placeholder: false,
  },
  {
    slug: 'nj-essex-clerk',
    title: 'Essex County Clerk',
    jurisdictionKey: 'census:340001',
    districtKey: 'tiger:county:34013',
    officeTypeId: 'county-clerk',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nj-essex-surrogate',
    title: 'Essex County Surrogate',
    jurisdictionKey: 'census:340001',
    districtKey: 'tiger:county:34013',
    officeTypeId: 'county-row-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nj-essex-reg',
    title: 'Essex County Registrar of Deeds',
    jurisdictionKey: 'census:340001',
    districtKey: 'tiger:county:34013',
    officeTypeId: 'county-row-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nj-newark-mayor',
    title: 'Newark city Mayor',
    jurisdictionKey: 'census:340101',
    districtKey: 'tiger:place:3451000',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nj-newark-council-al',
    title: 'Newark city Council Member at Large',
    jurisdictionKey: 'census:340101',
    districtKey: 'tiger:place:3451000',
    officeTypeId: 'city-council',
    seats: 4,
    placeholder: false,
  },
  {
    slug: 'nj-jc-ward-b',
    title: 'Jersey City city Council Member, Ward B',
    jurisdictionKey: 'census:340100',
    districtKey: 'parent_fallback:census:340100:ward-b',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nj-newark-boe',
    title: 'Newark Public Schools Board of Education',
    jurisdictionKey: 'census:340200',
    districtKey: 'tiger:unsd:3411340',
    officeTypeId: 'school-board',
    seats: 9,
    placeholder: false,
  },
  {
    slug: 'nj-ch-fire',
    title: 'Cherry Hill Fire District No. 13 Board of Fire Commissioners',
    jurisdictionKey: 'census:340300',
    districtKey: 'census:340300',
    officeTypeId: 'fire-district-board',
    seats: 5,
    placeholder: false,
  },
];

const PARSE: ParseContext = {
  state: 'NJ',
  today: '2026-12-01',
  checkedAt: '2026-12-01T00:00:00Z',
  jurisdictions: JURISDICTIONS,
  districts: [],
  offices: OFFICES,
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('NJ results contest map', () => {
  it('resolves federal, Governor/Lt. Governor, and legislative contests', () => {
    expect(resolveOffice(row('United States Senator'), PARSE)).toBe('nj-us-sen-c1');
    expect(resolveOffice(row('House of Representatives, District 10'), PARSE)).toBe('nj-cd-10');
    expect(resolveOffice(row('Governor'), PARSE)).toBe('nj-gov');
    expect(resolveOffice(row('Lieutenant Governor'), PARSE)).toBe('nj-ltgov');
    expect(resolveOffice(row('State Senate, District 28'), PARSE)).toBe('nj-sen-28');
    expect(resolveOffice(row('General Assembly, District 28'), PARSE)).toBe('nj-asm-28');
  });

  it('resolves county commissioners (and former freeholders), row officers, municipal, school, and fire contests', () => {
    expect(resolveOffice(row('Essex County Executive'), PARSE)).toBe('nj-essex-exec');
    expect(
      resolveOffice(
        row('Board of County Commissioners, District 2', { jurisdiction_text: 'Essex County' }),
        PARSE,
      ),
    ).toBe('nj-essex-comm-2');
    expect(
      resolveOffice(
        row('Board of Chosen Freeholders', { jurisdiction_text: 'Bergen County' }),
        PARSE,
      ),
    ).toBe('nj-bergen-comm');
    expect(resolveOffice(row('Essex County Clerk'), PARSE)).toBe('nj-essex-clerk');
    expect(resolveOffice(row('Essex County Surrogate'), PARSE)).toBe('nj-essex-surrogate');
    expect(
      resolveOffice(
        row('Register of Deeds and Mortgages', { jurisdiction_text: 'Essex County' }),
        PARSE,
      ),
    ).toBe('nj-essex-reg');
    expect(resolveOffice(row('Mayor City of Newark'), PARSE)).toBe('nj-newark-mayor');
    expect(resolveOffice(row('Council-Members-at-Large City of Newark'), PARSE)).toBe(
      'nj-newark-council-al',
    );
    expect(resolveOffice(row('Jersey City Council Member, Ward B'), PARSE)).toBe('nj-jc-ward-b');
    expect(resolveOffice(row('Members of the Board of Education City of Newark'), PARSE)).toBe(
      'nj-newark-boe',
    );
    expect(
      resolveOffice(row('Cherry Hill Fire District No. 13 Board of Fire Commissioners'), PARSE),
    ).toBe('nj-ch-fire');
  });

  it('rejects presidential, public questions, party committees, and wrong state', () => {
    expect(resolveOffice(row('President and Vice President'), PARSE)).toBeNull();
    expect(resolveOffice(row('Public Question #1'), PARSE)).toBeNull();
    expect(resolveOffice(row('Democratic County Committee'), PARSE)).toBeNull();
    expect(resolveOffice(row('Governor'), { ...PARSE, state: 'NY' })).toBeNull();
  });

  it('resolves all New Jersey county ballot title patterns for councils, township committees, and mayors', () => {
    const muniParse: ParseContext = {
      ...PARSE,
      jurisdictions: [
        ...JURISDICTIONS,
        { key: 'census:34001', kind: 'county', name: 'Atlantic County', parentKey: null },
        { key: 'census:34005', kind: 'county', name: 'Burlington County', parentKey: null },
        { key: 'census:34009', kind: 'county', name: 'Cape May County', parentKey: null },
        { key: 'census:34011', kind: 'county', name: 'Cumberland County', parentKey: null },
        { key: 'census:34015', kind: 'county', name: 'Gloucester County', parentKey: null },
        { key: 'census:34017', kind: 'county', name: 'Hudson County', parentKey: null },
        { key: 'census:34021', kind: 'county', name: 'Mercer County', parentKey: null },
        { key: 'census:34025', kind: 'county', name: 'Monmouth County', parentKey: null },
        { key: 'census:34027', kind: 'county', name: 'Morris County', parentKey: null },
        { key: 'census:34031', kind: 'county', name: 'Passaic County', parentKey: null },
        { key: 'census:34035', kind: 'county', name: 'Somerset County', parentKey: null },
        {
          key: 'census:170252',
          kind: 'township',
          name: 'Egg Harbor township',
          parentKey: 'census:34001',
        },
        { key: 'census:190892', kind: 'city', name: 'Absecon city', parentKey: 'census:34001' },
        {
          key: 'census:193743',
          kind: 'township',
          name: 'Bordentown township',
          parentKey: 'census:34005',
        },
        { key: 'census:170140', kind: 'city', name: 'Burlington city', parentKey: 'census:34005' },
        {
          key: 'census:109131',
          kind: 'township',
          name: 'Burlington township',
          parentKey: 'census:34005',
        },
        {
          key: 'census:170274',
          kind: 'township',
          name: 'Lower township',
          parentKey: 'census:34009',
        },
        {
          key: 'census:170160',
          kind: 'city',
          name: 'North Wildwood city',
          parentKey: 'census:34009',
        },
        {
          key: 'census:170276',
          kind: 'township',
          name: 'Commercial township',
          parentKey: 'census:34011',
        },
        {
          key: 'census:109142',
          kind: 'township',
          name: 'Bloomfield township',
          parentKey: 'census:340001',
        },
        {
          key: 'census:170284',
          kind: 'township',
          name: 'Maplewood township',
          parentKey: 'census:340001',
        },
        { key: 'census:170171', kind: 'city', name: 'Clayton borough', parentKey: 'census:34015' },
        {
          key: 'census:170296',
          kind: 'township',
          name: 'Washington township',
          parentKey: 'census:34015',
        },
        {
          key: 'census:170327',
          kind: 'township',
          name: 'Washington township',
          parentKey: 'census:34027',
        },
        { key: 'census:170174', kind: 'city', name: 'Woodbury city', parentKey: 'census:34015' },
        { key: 'census:170188', kind: 'city', name: 'Hopewell borough', parentKey: 'census:34021' },
        {
          key: 'census:170306',
          kind: 'township',
          name: 'Hopewell township',
          parentKey: 'census:34021',
        },
        {
          key: 'census:170189',
          kind: 'city',
          name: 'Princeton municipality',
          parentKey: 'census:34021',
        },
        {
          key: 'census:184022',
          kind: 'township',
          name: 'Ewing township',
          parentKey: 'census:34021',
        },
        {
          key: 'census:170199',
          kind: 'city',
          name: 'Allentown borough',
          parentKey: 'census:34025',
        },
        { key: 'census:170200', kind: 'city', name: 'Belmar borough', parentKey: 'census:34025' },
        {
          key: 'census:170314',
          kind: 'township',
          name: 'Colts Neck township',
          parentKey: 'census:34025',
        },
        {
          key: 'census:130899',
          kind: 'township',
          name: 'Aberdeen township',
          parentKey: 'census:34025',
        },
        { key: 'census:170210', kind: 'city', name: 'Boonton town', parentKey: 'census:34027' },
        {
          key: 'census:170320',
          kind: 'township',
          name: 'Boonton township',
          parentKey: 'census:34027',
        },
        { key: 'census:170211', kind: 'city', name: 'Dover town', parentKey: 'census:34027' },
        {
          key: 'census:170325',
          kind: 'township',
          name: 'Montville township',
          parentKey: 'census:34027',
        },
        {
          key: 'census:109165',
          kind: 'township',
          name: 'Wayne township',
          parentKey: 'census:34031',
        },
        {
          key: 'census:170230',
          kind: 'city',
          name: 'Bloomingdale borough',
          parentKey: 'census:34031',
        },
        {
          key: 'census:193741',
          kind: 'city',
          name: 'Peapack and Gladstone borough',
          parentKey: 'census:34035',
        },
        {
          key: 'census:186570',
          kind: 'township',
          name: 'Franklin township',
          parentKey: 'census:34035',
        },
      ],
      offices: [
        ...OFFICES,
        {
          slug: 'nj-egg-harbor-twp-tc',
          title: 'Egg Harbor township Township Committee',
          jurisdictionKey: 'census:170252',
          districtKey: 'census:170252',
          officeTypeId: 'township-board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'nj-absecon-w1',
          title: 'Absecon city Council Member, Ward 1',
          jurisdictionKey: 'census:190892',
          districtKey: 'parent_fallback:census:190892:ward-1',
          officeTypeId: 'city-council',
          seats: 3,
          placeholder: false,
        },
        {
          slug: 'nj-bordentown-twp-tc',
          title: 'Bordentown township Township Committee',
          jurisdictionKey: 'census:193743',
          districtKey: 'census:193743',
          officeTypeId: 'township-board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'nj-burlington-city-w4',
          title: 'Burlington city Council Member, Ward 4',
          jurisdictionKey: 'census:170140',
          districtKey: 'parent_fallback:census:170140:ward-4',
          officeTypeId: 'city-council',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nj-burlington-twp-body',
          title: 'Burlington township Governing Body',
          jurisdictionKey: 'census:109131',
          districtKey: 'census:109131',
          officeTypeId: 'township-board',
          seats: 7,
          placeholder: false,
        },
        {
          slug: 'nj-lower-twp-w1',
          title: 'Lower township Council, Ward 1',
          jurisdictionKey: 'census:170274',
          districtKey: 'parent_fallback:census:170274:ward-1',
          officeTypeId: 'township-board',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nj-nwildwood-al',
          title: 'North Wildwood city Council Member at Large',
          jurisdictionKey: 'census:170160',
          districtKey: 'census:170160',
          officeTypeId: 'city-council',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nj-nwildwood-w1',
          title: 'North Wildwood city Council Member, Ward 1',
          jurisdictionKey: 'census:170160',
          districtKey: 'parent_fallback:census:170160:ward-1',
          officeTypeId: 'city-council',
          seats: 3,
          placeholder: false,
        },
        {
          slug: 'nj-commercial-tc',
          title: 'Commercial township Township Committee',
          jurisdictionKey: 'census:170276',
          districtKey: 'census:170276',
          officeTypeId: 'township-board',
          seats: 3,
          placeholder: false,
        },
        {
          slug: 'nj-bloomfield-w2',
          title: 'Bloomfield township Council, Ward 2',
          jurisdictionKey: 'census:109142',
          districtKey: 'parent_fallback:census:109142:ward-2',
          officeTypeId: 'township-board',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nj-maplewood-tc',
          title: 'Maplewood township Township Committee',
          jurisdictionKey: 'census:170284',
          districtKey: 'census:170284',
          officeTypeId: 'township-board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'nj-clayton-council',
          title: 'Clayton borough Council',
          jurisdictionKey: 'census:170171',
          districtKey: 'census:170171',
          officeTypeId: 'city-council',
          seats: 6,
          placeholder: false,
        },
        {
          slug: 'nj-gloucester-wash-tc',
          title: 'Washington township Council',
          jurisdictionKey: 'census:170296',
          districtKey: 'census:170296',
          officeTypeId: 'township-board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'nj-morris-wash-tc',
          title: 'Washington township Township Committee',
          jurisdictionKey: 'census:170327',
          districtKey: 'census:170327',
          officeTypeId: 'township-board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'nj-woodbury-w2',
          title: 'Woodbury city Council Member, Ward 2',
          jurisdictionKey: 'census:170174',
          districtKey: 'parent_fallback:census:170174:ward-2',
          officeTypeId: 'city-council',
          seats: 3,
          placeholder: false,
        },
        {
          slug: 'nj-hopewell-boro-council',
          title: 'Hopewell borough Council',
          jurisdictionKey: 'census:170188',
          districtKey: 'census:170188',
          officeTypeId: 'city-council',
          seats: 6,
          placeholder: false,
        },
        {
          slug: 'nj-hopewell-twp-tc',
          title: 'Hopewell township Township Committee',
          jurisdictionKey: 'census:170306',
          districtKey: 'census:170306',
          officeTypeId: 'township-board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'nj-princeton-council',
          title: 'Princeton municipality Council',
          jurisdictionKey: 'census:170189',
          districtKey: 'census:170189',
          officeTypeId: 'city-council',
          seats: 6,
          placeholder: false,
        },
        {
          slug: 'nj-ewing-council',
          title: 'Ewing township Council',
          jurisdictionKey: 'census:184022',
          districtKey: 'census:184022',
          officeTypeId: 'township-board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'nj-allentown-council',
          title: 'Allentown borough Council',
          jurisdictionKey: 'census:170199',
          districtKey: 'census:170199',
          officeTypeId: 'city-council',
          seats: 6,
          placeholder: false,
        },
        {
          slug: 'nj-belmar-mayor',
          title: 'Belmar borough Mayor',
          jurisdictionKey: 'census:170200',
          districtKey: 'census:170200',
          officeTypeId: 'mayor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nj-colts-neck-tc',
          title: 'Colts Neck township Township Committee',
          jurisdictionKey: 'census:170314',
          districtKey: 'census:170314',
          officeTypeId: 'township-board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'nj-aberdeen-council',
          title: 'Aberdeen township Council',
          jurisdictionKey: 'census:130899',
          districtKey: 'census:130899',
          officeTypeId: 'township-board',
          seats: 7,
          placeholder: false,
        },
        {
          slug: 'nj-boonton-town-w1',
          title: 'Boonton town Council Member, Ward 1',
          jurisdictionKey: 'census:170210',
          districtKey: 'parent_fallback:census:170210:ward-1',
          officeTypeId: 'city-council',
          seats: 2,
          placeholder: false,
        },
        {
          slug: 'nj-boonton-twp-tc',
          title: 'Boonton township Township Committee',
          jurisdictionKey: 'census:170320',
          districtKey: 'census:170320',
          officeTypeId: 'township-board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'nj-dover-town-w1',
          title: 'Dover town Council Member, Ward 1',
          jurisdictionKey: 'census:170211',
          districtKey: 'parent_fallback:census:170211:ward-1',
          officeTypeId: 'city-council',
          seats: 2,
          placeholder: false,
        },
        {
          slug: 'nj-montville-tc',
          title: 'Montville township Township Committee',
          jurisdictionKey: 'census:170325',
          districtKey: 'census:170325',
          officeTypeId: 'township-board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'nj-wayne-w5',
          title: 'Wayne township Council, Ward 5',
          jurisdictionKey: 'census:109165',
          districtKey: 'parent_fallback:census:109165:ward-5',
          officeTypeId: 'township-board',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nj-bloomingdale-mayor',
          title: 'Bloomingdale borough Mayor',
          jurisdictionKey: 'census:170230',
          districtKey: 'census:170230',
          officeTypeId: 'mayor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nj-peapack-mayor',
          title: 'Peapack and Gladstone borough Mayor',
          jurisdictionKey: 'census:193741',
          districtKey: 'census:193741',
          officeTypeId: 'mayor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nj-franklin-w1',
          title: 'Franklin township Council, Ward 1',
          jurisdictionKey: 'census:186570',
          districtKey: 'parent_fallback:census:186570:ward-1',
          officeTypeId: 'township-board',
          seats: 1,
          placeholder: false,
        },
      ],
    };

    expect(
      resolveOffice(
        row('Township Committee 1YUNEXP - EGG HARBOR TWP', {
          jurisdiction_text: 'Atlantic County',
        }),
        muniParse,
      ),
    ).toBe('nj-egg-harbor-twp-tc');
    expect(
      resolveOffice(
        row('Council Ward 1 - ABSECON', { jurisdiction_text: 'Atlantic County' }),
        muniParse,
      ),
    ).toBe('nj-absecon-w1');
    expect(
      resolveOffice(
        row('Bordentown Township - Township Committee', { jurisdiction_text: 'Burlington County' }),
        muniParse,
      ),
    ).toBe('nj-bordentown-twp-tc');
    expect(
      resolveOffice(
        row('Burlington City Council - Ward 4 Unexpired', {
          jurisdiction_text: 'Burlington County',
        }),
        muniParse,
      ),
    ).toBe('nj-burlington-city-w4');
    expect(
      resolveOffice(
        row('Burlington Township - Township Council 2 Year Unexpired', {
          jurisdiction_text: 'Burlington County',
        }),
        muniParse,
      ),
    ).toBe('nj-burlington-twp-body');
    expect(
      resolveOffice(
        row('Member of Council-Township of Lower-Ward 1', { jurisdiction_text: 'Cape May County' }),
        muniParse,
      ),
    ).toBe('nj-lower-twp-w1');
    expect(
      resolveOffice(
        row('Member of the Council At Large-City of North Wildwood(UN', {
          jurisdiction_text: 'Cape May County',
        }),
        muniParse,
      ),
    ).toBe('nj-nwildwood-al');
    expect(
      resolveOffice(
        row('Member of the Council 1st Ward-City of North Wildwood', {
          jurisdiction_text: 'Cape May County',
        }),
        muniParse,
      ),
    ).toBe('nj-nwildwood-w1');
    expect(
      resolveOffice(
        row('Commercial Township Committee', { jurisdiction_text: 'Cumberland County' }),
        muniParse,
      ),
    ).toBe('nj-commercial-tc');
    expect(
      resolveOffice(
        row('Bloomfield Ward 2 - Township Council', { jurisdiction_text: 'Essex County' }),
        muniParse,
      ),
    ).toBe('nj-bloomfield-w2');
    expect(
      resolveOffice(
        row('Maplewood - Township Committee', { jurisdiction_text: 'Essex County' }),
        muniParse,
      ),
    ).toBe('nj-maplewood-tc');
    expect(
      resolveOffice(
        row('COUNCIL - CLAYTON', { jurisdiction_text: 'Gloucester County' }),
        muniParse,
      ),
    ).toBe('nj-clayton-council');
    expect(
      resolveOffice(
        row('COUNCIL UNEXPIRED - WOODBURY - WARD 2', { jurisdiction_text: 'Gloucester County' }),
        muniParse,
      ),
    ).toBe('nj-woodbury-w2');
    expect(
      resolveOffice(
        row('COUNCIL - WASHINGTON', { jurisdiction_text: 'Gloucester County' }),
        muniParse,
      ),
    ).toBe('nj-gloucester-wash-tc');
    expect(
      resolveOffice(
        row('TOWNSHIP COMMITTEE - WASHINGTON TOWNSHIP', { jurisdiction_text: 'Morris County' }),
        muniParse,
      ),
    ).toBe('nj-morris-wash-tc');
    expect(
      resolveOffice(
        row('Hopewell Boro - Common Council', { jurisdiction_text: 'Mercer County' }),
        muniParse,
      ),
    ).toBe('nj-hopewell-boro-council');
    expect(
      resolveOffice(
        row('Hopewell Twp - Committee', { jurisdiction_text: 'Mercer County' }),
        muniParse,
      ),
    ).toBe('nj-hopewell-twp-tc');
    expect(
      resolveOffice(row('Princeton - Council', { jurisdiction_text: 'Mercer County' }), muniParse),
    ).toBe('nj-princeton-council');
    expect(
      resolveOffice(row('Ewing Twp - Council', { jurisdiction_text: 'Mercer County' }), muniParse),
    ).toBe('nj-ewing-council');
    expect(
      resolveOffice(
        row('Borough Council Allentown Boro', { jurisdiction_text: 'Monmouth County' }),
        muniParse,
      ),
    ).toBe('nj-allentown-council');
    expect(
      resolveOffice(row('Mayor Belmar Boro', { jurisdiction_text: 'Monmouth County' }), muniParse),
    ).toBe('nj-belmar-mayor');
    expect(
      resolveOffice(
        row('Township Committee Colts Neck Twp', { jurisdiction_text: 'Monmouth County' }),
        muniParse,
      ),
    ).toBe('nj-colts-neck-tc');
    expect(
      resolveOffice(
        row('Councilmembers At-Large Aberdeen Twp (1 Year Unexpired', {
          jurisdiction_text: 'Monmouth County',
        }),
        muniParse,
      ),
    ).toBe('nj-aberdeen-council');
    expect(
      resolveOffice(
        row('TOWN COUNCIL WARD 1 - BOONTON-W1', { jurisdiction_text: 'Morris County' }),
        muniParse,
      ),
    ).toBe('nj-boonton-town-w1');
    expect(
      resolveOffice(
        row('TOWNSHIP COMMITTEE - BOONTON TOWNSHIP', { jurisdiction_text: 'Morris County' }),
        muniParse,
      ),
    ).toBe('nj-boonton-twp-tc');
    expect(
      resolveOffice(
        row('TOWN COUNCIL WARD 1 - DOVER TOWN W1', { jurisdiction_text: 'Morris County' }),
        muniParse,
      ),
    ).toBe('nj-dover-town-w1');
    expect(
      resolveOffice(
        row('TOWNSHIP COMMITTEE- MONTVILLE TOWNSHIP', { jurisdiction_text: 'Morris County' }),
        muniParse,
      ),
    ).toBe('nj-montville-tc');
    expect(
      resolveOffice(
        row('5th Ward Council UNEXP TERM WAYNE', { jurisdiction_text: 'Passaic County' }),
        muniParse,
      ),
    ).toBe('nj-wayne-w5');
    expect(
      resolveOffice(row('Mayor BLOOMINGDALE', { jurisdiction_text: 'Passaic County' }), muniParse),
    ).toBe('nj-bloomingdale-mayor');
    expect(
      resolveOffice(
        row('Mayor Peapack-Gladstone', { jurisdiction_text: 'Somerset County' }),
        muniParse,
      ),
    ).toBe('nj-peapack-mayor');
    expect(
      resolveOffice(
        row('Township Council Franklin Ward 1', { jurisdiction_text: 'Somerset County' }),
        muniParse,
      ),
    ).toBe('nj-franklin-w1');
  });
});
