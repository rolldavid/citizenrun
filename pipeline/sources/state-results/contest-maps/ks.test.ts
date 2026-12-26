import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { resolveOffice } from './ks.ts';

function row(officeText: string, overrides: Partial<AllowedFilingRow> = {}): AllowedFilingRow {
  return {
    name: 'Fixture Candidate',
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
    source_url: 'https://www.jocoelection.org/',
    ...overrides,
  };
}

const JURISDICTIONS: readonly ContestJurisdiction[] = [
  { key: 'state:KS', kind: 'state', name: 'Kansas', parentKey: null },
  { key: 'census:208110', kind: 'city', name: 'Prairie Village city', parentKey: null },
  { key: 'census:193349', kind: 'city', name: 'Colwich city', parentKey: null },
  { key: 'census:164874', kind: 'city', name: 'Andale city', parentKey: null },
  { key: 'census:164876', kind: 'city', name: 'Garden Plain city', parentKey: null },
  { key: 'census:164878', kind: 'city', name: 'Park City city', parentKey: null },
  { key: 'census:164740', kind: 'city', name: 'Park city', parentKey: null },
  { key: 'census:164870', kind: 'city', name: 'Russell city', parentKey: null },
];

const OFFICES: readonly ContestOffice[] = [
  {
    slug: 'ks-prairie-village-city-mayor',
    title: 'Prairie Village city Mayor',
    jurisdictionKey: 'census:208110',
    districtKey: 'census:208110',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ks-colwich-city-city-council',
    title: 'Colwich city City Council',
    jurisdictionKey: 'census:193349',
    districtKey: 'census:193349',
    officeTypeId: 'city-council',
    seats: 5,
    placeholder: false,
  },
  {
    slug: 'ks-andale-city-city-council',
    title: 'Andale city City Council',
    jurisdictionKey: 'census:164874',
    districtKey: 'census:164874',
    officeTypeId: 'city-council',
    seats: 5,
    placeholder: false,
  },
  {
    slug: 'ks-garden-plain-city-city-council',
    title: 'Garden Plain city City Council',
    jurisdictionKey: 'census:164876',
    districtKey: 'census:164876',
    officeTypeId: 'city-council',
    seats: 5,
    placeholder: false,
  },
  {
    slug: 'ks-park-city-city-mayor',
    title: 'Park City city Mayor',
    jurisdictionKey: 'census:164878',
    districtKey: 'census:164878',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ks-park-city-mayor',
    title: 'Park city Mayor',
    jurisdictionKey: 'census:164740',
    districtKey: 'census:164740',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ks-russell-city-city-council-ward-2',
    title: 'Russell city City Council, Ward 2',
    jurisdictionKey: 'census:164870',
    districtKey: 'parent_fallback:census:164870:ward-2',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
];

const PARSE: ParseContext = {
  state: 'KS',
  today: '2027-01-11',
  checkedAt: '2027-01-11T00:00:00Z',
  jurisdictions: JURISDICTIONS,
  districts: [],
  offices: OFFICES,
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('KS results contest map municipal resolution', () => {
  it('resolves Prairie Village Mayor and Sedgwick even-year city council contests', () => {
    expect(resolveOffice(row('Prairie Village Mayor (Vote for 1)'), PARSE)).toBe(
      'ks-prairie-village-city-mayor',
    );
    expect(resolveOffice(row('Mayor - Prairie Village'), PARSE)).toBe(
      'ks-prairie-village-city-mayor',
    );
    expect(resolveOffice(row('Colwich City Council (Vote for 2)'), PARSE)).toBe(
      'ks-colwich-city-city-council',
    );
    expect(resolveOffice(row('City of Andale - City Council'), PARSE)).toBe(
      'ks-andale-city-city-council',
    );
    expect(resolveOffice(row('Garden Plain City Council'), PARSE)).toBe(
      'ks-garden-plain-city-city-council',
    );
    expect(resolveOffice(row('Russell City Council Ward 2'), PARSE)).toBe(
      'ks-russell-city-city-council-ward-2',
    );
  });

  it('keeps Park City distinct from Park without stripping the literal word City', () => {
    expect(resolveOffice(row('Park City Mayor'), PARSE)).toBe('ks-park-city-city-mayor');
    expect(resolveOffice(row('Park Mayor'), PARSE)).toBe('ks-park-city-mayor');
  });
});
