import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { resolveOffice } from './me.ts';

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
    source_url: 'https://www.maine.gov/sos/',
    ...overrides,
  };
}

const JURISDICTIONS: readonly ContestJurisdiction[] = [
  { key: 'state:ME', kind: 'state', name: 'Maine', parentKey: null },
  { key: 'census:230001', kind: 'county', name: 'Cumberland County', parentKey: null },
  { key: 'census:230002', kind: 'county', name: 'Aroostook County', parentKey: null },
  { key: 'census:230100', kind: 'township', name: 'Gorham town', parentKey: null },
];

const OFFICES: readonly ContestOffice[] = [
  {
    slug: 'me-us-sen-c1',
    title: 'U.S. Senator, Class 1',
    jurisdictionKey: 'state:ME',
    districtKey: 'tiger:state:23',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'me-us-sen-c2',
    title: 'U.S. Senator, Class 2',
    jurisdictionKey: 'state:ME',
    districtKey: 'tiger:state:23',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'me-cd-1',
    title: 'U.S. Representative, Maine District 1',
    jurisdictionKey: 'state:ME',
    districtKey: 'tiger:cd:2301',
    officeTypeId: 'us-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'me-gov',
    title: 'Governor of Maine',
    jurisdictionKey: 'state:ME',
    districtKey: 'tiger:state:23',
    officeTypeId: 'governor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'me-sen-27',
    title: 'State Senator, District 27',
    jurisdictionKey: 'state:ME',
    districtKey: 'tiger:sldu:23027',
    officeTypeId: 'state-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'me-rep-115',
    title: 'State Representative, District 115',
    jurisdictionKey: 'state:ME',
    districtKey: 'tiger:sldl:23115',
    officeTypeId: 'state-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'me-da-2',
    title: 'District Attorney, Prosecutorial District 2',
    jurisdictionKey: 'census:230001',
    districtKey: 'census:230001',
    officeTypeId: 'district-attorney',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'me-cumb-comm-4',
    title: 'Cumberland County Commissioner, District 4',
    jurisdictionKey: 'census:230001',
    districtKey: 'parent_fallback:census:230001:district-4',
    officeTypeId: 'county-commission',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'me-cumb-sheriff',
    title: 'Cumberland County Sheriff',
    jurisdictionKey: 'census:230001',
    districtKey: 'census:230001',
    officeTypeId: 'sheriff',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'me-cumb-treas',
    title: 'Cumberland County Treasurer',
    jurisdictionKey: 'census:230001',
    districtKey: 'census:230001',
    officeTypeId: 'county-treasurer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'me-cumb-probate-judge',
    title: 'Cumberland County Judge of Probate',
    jurisdictionKey: 'census:230001',
    districtKey: 'census:230001',
    officeTypeId: 'trial-judge',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'me-cumb-reg-probate',
    title: 'Cumberland County Register of Probate',
    jurisdictionKey: 'census:230001',
    districtKey: 'census:230001',
    officeTypeId: 'county-row-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'me-cumb-reg-deeds',
    title: 'Cumberland County Register of Deeds',
    jurisdictionKey: 'census:230001',
    districtKey: 'census:230001',
    officeTypeId: 'county-row-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'me-aroostook-deeds-n',
    title: 'Aroostook County Register of Deeds, Northern District',
    jurisdictionKey: 'census:230002',
    districtKey: 'parent_fallback:census:230002:northern-district',
    officeTypeId: 'county-row-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'me-aroostook-fin-3',
    title: 'Aroostook County Finance Committee, Subdivision 3',
    jurisdictionKey: 'census:230002',
    districtKey: 'parent_fallback:census:230002:subdivision-3',
    officeTypeId: 'county-row-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'me-gorham-select',
    title: 'Gorham town Select Board',
    jurisdictionKey: 'census:230100',
    districtKey: 'census:230100',
    officeTypeId: 'township-board',
    seats: 3,
    placeholder: false,
  },
];

const PARSE: ParseContext = {
  today: '2026-12-20',
  checkedAt: '2026-12-20T00:00:00Z',
  state: 'ME',
  jurisdictions: JURISDICTIONS,
  districts: [],
  offices: OFFICES,
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('ME results contest map', () => {
  it('resolves federal, statewide, legislative, and prosecutorial district attorney contests', () => {
    expect(resolveOffice(row('United States Senator'), PARSE)).toBe('me-us-sen-c1');
    expect(
      resolveOffice(row('U.S. Senator - Republican', { election_date: '2026-06-09' }), PARSE),
    ).toBe('me-us-sen-c2');
    expect(resolveOffice(row('Representative to Congress District 1'), PARSE)).toBe('me-cd-1');
    expect(resolveOffice(row('1st Congressional District'), PARSE)).toBe('me-cd-1');
    expect(resolveOffice(row('Governor'), PARSE)).toBe('me-gov');
    expect(resolveOffice(row('State Senator District 27 (DEM)'), PARSE)).toBe('me-sen-27');
    expect(resolveOffice(row('Representative to the Legislature District 115'), PARSE)).toBe(
      'me-rep-115',
    );
    expect(resolveOffice(row('District Attorney, Prosecutorial District 2'), PARSE)).toBe(
      'me-da-2',
    );
  });

  it('resolves county officers, probate, Aroostook register of deeds, and town select board', () => {
    expect(
      resolveOffice(row('Cumberland County Commisioner', { district_text: 'District 4' }), PARSE),
    ).toBe('me-cumb-comm-4');
    expect(resolveOffice(row('Cumberland County Commissioner District 4'), PARSE)).toBe(
      'me-cumb-comm-4',
    );
    expect(resolveOffice(row('Cumberland County Sheriff'), PARSE)).toBe('me-cumb-sheriff');
    expect(resolveOffice(row('County Treasurer', { jurisdiction_text: 'Cumberland' }), PARSE)).toBe(
      'me-cumb-treas',
    );
    expect(resolveOffice(row('Cumberland County Judge of Probate'), PARSE)).toBe(
      'me-cumb-probate-judge',
    );
    expect(resolveOffice(row('Cumberland County Register of Probate'), PARSE)).toBe(
      'me-cumb-reg-probate',
    );
    expect(resolveOffice(row('Cumberland County Register of Deeds'), PARSE)).toBe(
      'me-cumb-reg-deeds',
    );
    expect(resolveOffice(row('Aroostook County Register of Deeds Northern District'), PARSE)).toBe(
      'me-aroostook-deeds-n',
    );
    expect(
      resolveOffice(
        row('Register of Deeds', {
          jurisdiction_text: 'Aroostook County',
          district_text: 'North',
        }),
        PARSE,
      ),
    ).toBe('me-aroostook-deeds-n');
    expect(resolveOffice(row('Aroostook County Finance Committee Subdivision 3'), PARSE)).toBe(
      'me-aroostook-fin-3',
    );
    expect(resolveOffice(row('Town of Gorham Select Board'), PARSE)).toBe('me-gorham-select');
  });

  it('rejects ballot questions, presidential tickets, out-of-range districts, and wrong state', () => {
    for (const label of [
      'President of the United States',
      'Question 1: Citizen Initiative',
      'Representative to Congress District 3',
      'State Senator District 36',
      'Representative to the Legislature District 152',
      'District Attorney, Prosecutorial District 9',
    ]) {
      expect(resolveOffice(row(label), PARSE), label).toBeNull();
    }
    expect(resolveOffice(row('Governor'), { ...PARSE, state: 'NH' })).toBeNull();
  });
});
