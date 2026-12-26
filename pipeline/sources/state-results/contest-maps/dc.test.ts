import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestOffice, ParseContext } from '../../../filings/types.ts';
import { resolveOffice } from './dc.ts';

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
    source_url: 'https://electionresults.dcboe.org/',
    ...overrides,
  };
}

const OFFICES: readonly ContestOffice[] = [
  {
    slug: 'dc-delegate',
    title: 'Delegate to the House of Representatives',
    jurisdictionKey: 'state:DC',
    districtKey: 'tiger:cd:1198',
    officeTypeId: 'us-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'dc-mayor',
    title: 'Mayor of the District of Columbia',
    jurisdictionKey: 'state:DC',
    districtKey: 'tiger:state:11',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'dc-chair',
    title: 'Chairman of the Council of the District of Columbia',
    jurisdictionKey: 'state:DC',
    districtKey: 'tiger:state:11',
    officeTypeId: 'state-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'dc-al',
    title: 'At-large Member of the Council of the District of Columbia',
    jurisdictionKey: 'state:DC',
    districtKey: 'tiger:state:11',
    officeTypeId: 'state-senate',
    seats: 4,
    placeholder: false,
  },
  {
    slug: 'dc-ward-4',
    title: 'Council member, Ward 4',
    jurisdictionKey: 'state:DC',
    districtKey: 'tiger:sldu:11004',
    officeTypeId: 'state-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'dc-ag',
    title: 'Attorney General for the District of Columbia',
    jurisdictionKey: 'state:DC',
    districtKey: 'tiger:state:11',
    officeTypeId: 'attorney-general',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'dc-sboe-al',
    title: 'State Board of Education, At-large Member',
    jurisdictionKey: 'state:DC',
    districtKey: 'tiger:state:11',
    officeTypeId: 'state-education-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'dc-sboe-w7',
    title: 'State Board of Education, Ward 7',
    jurisdictionKey: 'state:DC',
    districtKey: 'tiger:sldu:11007',
    officeTypeId: 'state-education-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'dc-anc-1a01',
    title: 'Advisory Neighborhood Commissioner, Single Member District 1A01',
    jurisdictionKey: 'census:124214',
    districtKey: 'parent_fallback:census:124214:1a01',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'dc-anc-3g01',
    title: 'Advisory Neighborhood Commissioner, Single Member District 3G01',
    jurisdictionKey: 'census:124214',
    districtKey: 'parent_fallback:census:124214:3g01',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'dc-anc-68f02',
    title: 'Advisory Neighborhood Commissioner, Single Member District 6/8F02',
    jurisdictionKey: 'census:124214',
    districtKey: 'parent_fallback:census:124214:6-8f02',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'dc-anc-2g03',
    title: 'Advisory Neighborhood Commissioner, Single Member District 2G03',
    jurisdictionKey: 'census:124214',
    districtKey: 'parent_fallback:census:124214:2g03',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'dc-anc-5b03',
    title: 'Advisory Neighborhood Commissioner, Single Member District 5B03',
    jurisdictionKey: 'census:124214',
    districtKey: 'parent_fallback:census:124214:5b03',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'dc-anc-5e01',
    title: 'Advisory Neighborhood Commissioner, Single Member District 5E01',
    jurisdictionKey: 'census:124214',
    districtKey: 'parent_fallback:census:124214:5e01',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
];

const PARSE: ParseContext = {
  today: '2026-12-20',
  checkedAt: '2026-12-20T00:00:00Z',
  state: 'DC',
  jurisdictions: [
    { key: 'state:DC', kind: 'state', name: 'District of Columbia', parentKey: null },
    { key: 'census:124214', kind: 'city', name: 'Washington city', parentKey: null },
  ],
  districts: [],
  offices: OFFICES,
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('DC results contest map', () => {
  it('resolves Delegate, Mayor, Council, AG, and State Board of Education variants', () => {
    expect(resolveOffice(row('Delegate to the U.S. House of Representatives (DEM)'), PARSE)).toBe(
      'dc-delegate',
    );
    expect(
      resolveOffice(
        row('Delegate to the House of Representatives from the District of Columbia'),
        PARSE,
      ),
    ).toBe('dc-delegate');
    expect(resolveOffice(row('Mayor'), PARSE)).toBe('dc-mayor');
    expect(resolveOffice(row('Chairman of the Council - Democratic'), PARSE)).toBe('dc-chair');
    expect(resolveOffice(row('At-Large Member of the Council'), PARSE)).toBe('dc-al');
    expect(resolveOffice(row('Councilmember Ward 4'), PARSE)).toBe('dc-ward-4');
    expect(resolveOffice(row('Ward Four Member of the Council'), PARSE)).toBe('dc-ward-4');
    expect(resolveOffice(row('Ward 4 Member of the Council - Special Election'), PARSE)).toBe(
      'dc-ward-4',
    );
    expect(resolveOffice(row('Attorney General for the District of Columbia'), PARSE)).toBe(
      'dc-ag',
    );
    expect(resolveOffice(row('State Board of Education At-Large'), PARSE)).toBe('dc-sboe-al');
    expect(resolveOffice(row('Ward 7 Member of the State Board of Education'), PARSE)).toBe(
      'dc-sboe-w7',
    );
    expect(resolveOffice(row('Ward Seven Member of the State Board of Education'), PARSE)).toBe(
      'dc-sboe-w7',
    );
  });

  it('resolves ANC single member districts including hyphenated DCBOE strings and cross-ward SMDs', () => {
    expect(
      resolveOffice(row('Advisory Neighborhood Commissioner - Single Member District 1A01'), PARSE),
    ).toBe('dc-anc-1a01');
    expect(resolveOffice(row('ANC-1A01'), PARSE)).toBe('dc-anc-1a01');
    expect(resolveOffice(row('ANC-3/4G01'), PARSE)).toBe('dc-anc-3g01');
    expect(resolveOffice(row('ANC-6/8F02'), PARSE)).toBe('dc-anc-68f02');
    expect(resolveOffice(row('ANC-2G03 2G03'), PARSE)).toBe('dc-anc-2g03');
    expect(resolveOffice(row('ANC-5B03 5B03'), PARSE)).toBe('dc-anc-5b03');
    expect(resolveOffice(row('ANC-5E01 5E01'), PARSE)).toBe('dc-anc-5e01');
    expect(resolveOffice(row('ANC 3/4G01'), PARSE)).toBe('dc-anc-3g01');
    expect(
      resolveOffice(row('Advisory Neighborhood Commission', { district_text: '6/8F02' }), PARSE),
    ).toBe('dc-anc-68f02');
  });

  it('rejects shadow delegation, presidential, party committee, ballot initiatives, and invalid wards', () => {
    for (const label of [
      'President and Vice President of the United States',
      'United States Senator',
      'Shadow United States Representative',
      'Initiative Measure No. 83',
      'Democratic State Committee At-Large',
      'Ward 9 Member of the Council',
    ]) {
      expect(resolveOffice(row(label), PARSE), label).toBeNull();
    }
    expect(resolveOffice(row('Mayor'), { ...PARSE, state: 'MD' })).toBeNull();
  });

  it('normalizes spelled-out ward numbers and Delegate from the District of Columbia headings', () => {
    expect(
      resolveOffice(
        row('Delegate to the U.S. House of Representatives from the District of Columbia'),
        PARSE,
      ),
    ).toBe('dc-delegate');
    expect(resolveOffice(row('Ward Four Member of the Council'), PARSE)).toBe('dc-ward-4');
    expect(
      resolveOffice(row('Ward Four Member of the Council of the District of Columbia'), PARSE),
    ).toBe('dc-ward-4');
    expect(resolveOffice(row('Ward Seven Member of the State Board of Education'), PARSE)).toBe(
      'dc-sboe-w7',
    );
    expect(resolveOffice(row('Attorney General for the District of Columbia'), PARSE)).toBe(
      'dc-ag',
    );
  });
});
