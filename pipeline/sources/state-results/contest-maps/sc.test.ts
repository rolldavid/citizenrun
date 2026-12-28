import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { resolveOffice } from './sc.ts';

function row(officeText: string, overrides: Partial<AllowedFilingRow> = {}): AllowedFilingRow {
  return {
    name: 'Alex Brooks',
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
    election_date: '2026-11-03',
    source_url: 'https://www.enr-scvotes.org/',
    ...overrides,
  };
}

const JURISDICTIONS: readonly ContestJurisdiction[] = [
  { key: 'state:SC', kind: 'state', name: 'South Carolina', parentKey: null },
  { key: 'census:45001', kind: 'county', name: 'Anderson County', parentKey: null },
  { key: 'census:45002', kind: 'county', name: 'Dorchester County', parentKey: null },
  { key: 'census:45003', kind: 'county', name: 'Richland County', parentKey: null },
  { key: 'census:45004', kind: 'county', name: 'Spartanburg County', parentKey: null },
  { key: 'census:45005', kind: 'county', name: 'Greenwood County', parentKey: null },
  { key: 'census:45006', kind: 'county', name: 'Charleston County', parentKey: null },
  { key: 'census:45007', kind: 'county', name: 'Edgefield County', parentKey: null },
  { key: 'census:45008', kind: 'county', name: 'Oconee County', parentKey: null },
  {
    key: 'census:182724',
    kind: 'school_district',
    name: 'Barnwell County School District',
    parentKey: null,
  },
  {
    key: 'census:45101',
    kind: 'school_district',
    name: 'Dorchester County School District 2',
    parentKey: null,
  },
  {
    key: 'census:45102',
    kind: 'school_district',
    name: 'Dorchester School District 4',
    parentKey: null,
  },
  {
    key: 'census:45103',
    kind: 'school_district',
    name: 'Richland County School District 1',
    parentKey: null,
  },
  {
    key: 'census:45104',
    kind: 'school_district',
    name: 'Spartanburg County School District 5',
    parentKey: null,
  },
  {
    key: 'census:45105',
    kind: 'school_district',
    name: 'Greenwood County School District 50',
    parentKey: null,
  },
  {
    key: 'census:45106',
    kind: 'school_district',
    name: 'Greenwood County School District 52',
    parentKey: null,
  },
  {
    key: 'census:45107',
    kind: 'school_district',
    name: 'Anderson School District 5',
    parentKey: null,
  },
  {
    key: 'census:45108',
    kind: 'school_district',
    name: 'Greenville County School District',
    parentKey: null,
  },
  {
    key: 'census:45109',
    kind: 'school_district',
    name: 'Charleston County School District',
    parentKey: null,
  },
  {
    key: 'census:45201',
    kind: 'special_district',
    name: 'Edgefield County Soil and Water Conservation District',
    parentKey: null,
  },
  {
    key: 'census:994509',
    kind: 'special_district',
    name: 'Beaverdam Creek Watershed Conservation District (Edgefield)',
    parentKey: null,
  },
  {
    key: 'census:994524',
    kind: 'special_district',
    name: 'Beaverdam Creek Watershed Conservation District (Oconee)',
    parentKey: null,
  },
  {
    key: 'census:134518',
    kind: 'special_district',
    name: 'Woodruff-Roebuck Water District',
    parentKey: null,
  },
  {
    key: 'census:244260',
    kind: 'school_district',
    name: 'Marion School District 10',
    parentKey: null,
  },
  {
    key: 'census:213274',
    kind: 'school_district',
    name: 'Lexington School District 5',
    parentKey: null,
  },
  {
    key: 'census:118599',
    kind: 'school_district',
    name: 'York School District 2',
    parentKey: null,
  },
  {
    key: 'census:156608',
    kind: 'special_district',
    name: 'Dunklin Fire District Board of Fire Control',
    parentKey: null,
  },
];

const OFFICES: readonly ContestOffice[] = [
  {
    slug: 'sc-dor2-seat-2',
    title: 'Dorchester County School District 2 Board of Trustees, Seat 2',
    jurisdictionKey: 'census:45101',
    districtKey: 'parent_fallback:census:45101:seat-2',
    officeTypeId: 'school-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'sc-dor4-seat-4',
    title: 'Dorchester School District 4 Board of Trustees, Seat 4',
    jurisdictionKey: 'census:45102',
    districtKey: 'parent_fallback:census:45102:seat-4',
    officeTypeId: 'school-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'sc-rich1-d1',
    title: 'Richland County School District 1 Board of Commissioners, District 1',
    jurisdictionKey: 'census:45103',
    districtKey: 'parent_fallback:census:45103:district-1',
    officeTypeId: 'school-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'sc-spart5-area-2',
    title: 'Spartanburg County School District 5 Board of Trustees, Area 2',
    jurisdictionKey: 'census:45104',
    districtKey: 'parent_fallback:census:45104:area-2',
    officeTypeId: 'school-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'sc-gw50-d5',
    title: 'Greenwood County School District 50 Board of Trustees, District 5',
    jurisdictionKey: 'census:45105',
    districtKey: 'parent_fallback:census:45105:district-5',
    officeTypeId: 'school-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'sc-gw52-al',
    title: 'Greenwood County School District 52 Board of Trustees',
    jurisdictionKey: 'census:45106',
    districtKey: 'county_approx:census:45106',
    officeTypeId: 'school-board',
    seats: 5,
    placeholder: false,
  },
  {
    slug: 'sc-anderson-boe-d1',
    title: 'Anderson County Board of Education, District 1',
    jurisdictionKey: 'census:45001',
    districtKey: 'parent_fallback:census:45001:district-1',
    officeTypeId: 'school-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'sc-anderson5-area-2',
    title: 'Anderson School District 5 Board of Trustees, Area 2',
    jurisdictionKey: 'census:45107',
    districtKey: 'parent_fallback:census:45107:area-2',
    officeTypeId: 'school-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'sc-greenville-area-20',
    title: 'Greenville County School District Board of Trustees, Area 20',
    jurisdictionKey: 'census:45108',
    districtKey: 'parent_fallback:census:45108:area-20',
    officeTypeId: 'school-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'sc-barnwell-d2',
    title: 'Barnwell County School District Board of Trustees, District 2',
    jurisdictionKey: 'census:182724',
    districtKey: 'parent_fallback:census:182724:district-2',
    officeTypeId: 'school-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'sc-charleston-d1',
    title: 'Charleston County School District Board of Trustees, District 1',
    jurisdictionKey: 'census:45109',
    districtKey: 'parent_fallback:census:45109:district-1',
    officeTypeId: 'school-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'sc-edgefield-swcd',
    title: 'Edgefield County Soil and Water Conservation District Commissioners',
    jurisdictionKey: 'census:45201',
    districtKey: 'county_approx:census:45201',
    officeTypeId: 'soil-water-conservation-board',
    seats: 3,
    placeholder: false,
  },
  {
    slug: 'sc-beaverdam-edgefield-ws',
    title: 'Beaverdam Creek Watershed Conservation District (Edgefield) Board of Directors',
    jurisdictionKey: 'census:994509',
    districtKey: 'county_approx:census:994509',
    officeTypeId: 'water-district-board',
    seats: 5,
    placeholder: false,
  },
  {
    slug: 'sc-beaverdam-oconee-ws',
    title: 'Beaverdam Creek Watershed Conservation District (Oconee) Board of Directors',
    jurisdictionKey: 'census:994524',
    districtKey: 'county_approx:census:994524',
    officeTypeId: 'water-district-board',
    seats: 5,
    placeholder: false,
  },
  {
    slug: 'sc-woodruff-roebuck-area-b',
    title: 'Woodruff-Roebuck Water District Board, Area B',
    jurisdictionKey: 'census:134518',
    districtKey: 'parent_fallback:census:134518:area-b',
    officeTypeId: 'water-district-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'sc-marion-d4',
    title: 'Marion School District 10 Board of Education, District 4',
    jurisdictionKey: 'census:244260',
    districtKey: 'parent_fallback:census:244260:district-4',
    officeTypeId: 'school-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'sc-lex5-al',
    title: 'Lexington School District 5 Board of Trustees',
    jurisdictionKey: 'census:213274',
    districtKey: 'county_approx:census:213274',
    officeTypeId: 'school-board',
    seats: 7,
    placeholder: false,
  },
  {
    slug: 'sc-york2-seat-1',
    title: 'York School District 2 Board of Trustees, Seat 1',
    jurisdictionKey: 'census:118599',
    districtKey: 'parent_fallback:census:118599:seat-1',
    officeTypeId: 'school-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'sc-dunklin-fire-board',
    title: 'Dunklin Fire District Board of Fire Control',
    jurisdictionKey: 'census:156608',
    districtKey: 'county_approx:census:156608',
    officeTypeId: 'fire-district-board',
    seats: 5,
    placeholder: false,
  },
];

const PARSE: ParseContext = {
  state: 'SC',
  today: '2026-12-28',
  checkedAt: '2026-12-28T00:00:00.000Z',
  jurisdictions: JURISDICTIONS,
  districts: [],
  offices: OFFICES,
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('SC results contest map', () => {
  it('resolves two-digit SC school board codes and multi-district county school seats', () => {
    expect(
      resolveOffice(row('School Board, District 22', { jurisdiction_text: 'Dorchester' }), PARSE),
    ).toBe('sc-dor2-seat-2');
    expect(
      resolveOffice(row('School Board, District 44', { jurisdiction_text: 'Dorchester' }), PARSE),
    ).toBe('sc-dor4-seat-4');
    expect(
      resolveOffice(row('School Board, District 11', { jurisdiction_text: 'Richland' }), PARSE),
    ).toBe('sc-rich1-d1');
    expect(
      resolveOffice(
        row('School Trustee, District 52', { jurisdiction_text: 'Spartanburg' }),
        PARSE,
      ),
    ).toBe('sc-spart5-area-2');
    expect(
      resolveOffice(row('School Trustee, District 52', { jurisdiction_text: 'Greenwood' }), PARSE),
    ).toBe('sc-gw52-al');
    expect(
      resolveOffice(row('District 5 (Unexpired Term)', { jurisdiction_text: 'Greenwood' }), PARSE),
    ).toBe('sc-gw50-d5');
    expect(
      resolveOffice(
        row('Board of Education, District 1', { jurisdiction_text: 'Anderson' }),
        PARSE,
      ),
    ).toBeNull();
    expect(
      resolveOffice(row('School Board, District 4', { jurisdiction_text: 'Marion' }), PARSE),
    ).toBe('sc-marion-d4');
    expect(
      resolveOffice(row('School Trustee, District 5', { jurisdiction_text: 'Lexington' }), PARSE),
    ).toBe('sc-lex5-al');
    expect(
      resolveOffice(
        row('Clover School District Trustees Seat 1', { jurisdiction_text: 'York' }),
        PARSE,
      ),
    ).toBe('sc-york2-seat-1');
    expect(
      resolveOffice(
        row('Fire District Commissioner, Dunklin Fire District', {
          jurisdiction_text: 'Greenville',
        }),
        PARSE,
      ),
    ).toBe('sc-dunklin-fire-board');
    expect(
      resolveOffice(
        row('School Trustee District, District 5 Area 2', { jurisdiction_text: 'Anderson' }),
        PARSE,
      ),
    ).toBe('sc-anderson5-area-2');
    expect(
      resolveOffice(
        row('School Board, 20 Greenville County', { jurisdiction_text: 'Greenville' }),
        PARSE,
      ),
    ).toBe('sc-greenville-area-20');
    expect(
      resolveOffice(row('School Trustee, District 2', { jurisdiction_text: 'Barnwell' }), PARSE),
    ).toBe('sc-barnwell-d2');
  });

  it('rejects abolished Charleston constituent school boards and pre-consolidation Barnwell seats', () => {
    expect(
      resolveOffice(
        row('Constituent School Board Cooper River Area 1 District 4', {
          jurisdiction_text: 'Charleston',
        }),
        PARSE,
      ),
    ).toBeNull();
    expect(
      resolveOffice(
        row('School Board of Trustees District 1', { jurisdiction_text: 'Charleston' }),
        PARSE,
      ),
    ).toBe('sc-charleston-d1');
    expect(
      resolveOffice(row('School Trustee, District 6', { jurisdiction_text: 'Barnwell' }), PARSE),
    ).toBeNull();
  });

  it('places SC watershed conservation districts separately from county soil boards and disambiguates by county', () => {
    expect(
      resolveOffice(
        row('Watershed Conservation District, Beaverdam Creek', {
          jurisdiction_text: 'Edgefield',
        }),
        PARSE,
      ),
    ).toBe('sc-beaverdam-edgefield-ws');
    expect(
      resolveOffice(
        row('Watershed Conservation District, Beaverdam Creek', { jurisdiction_text: 'Oconee' }),
        PARSE,
      ),
    ).toBe('sc-beaverdam-oconee-ws');
    expect(
      resolveOffice(
        row('Soil and Water Conservation District Commissioner', {
          jurisdiction_text: 'Edgefield',
        }),
        PARSE,
      ),
    ).toBe('sc-edgefield-swcd');
    expect(
      resolveOffice(
        row('Commissioner of Public Works, Woodruff Roebuck Water District Area B', {
          jurisdiction_text: 'Spartanburg',
        }),
        PARSE,
      ),
    ).toBe('sc-woodruff-roebuck-area-b');
  });
});
