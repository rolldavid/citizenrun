import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestOffice, ParseContext } from '../../../filings/types.ts';
import { classifyViContest, resolveViOffice } from './vi.ts';

function row(officeText: string, districtText: string | null = null): AllowedFilingRow {
  return {
    name: 'Fixture One',
    first_name: null,
    middle_name: null,
    last_name: null,
    suffix: null,
    office_text: officeText,
    district_text: districtText,
    jurisdiction_text: null,
    party: null,
    filed_on: null,
    status: 'filed',
    election_date: '2026-11-03',
    source_url: 'https://electionarchive.vivote.gov/',
  };
}

const OFFICES: readonly ContestOffice[] = [
  {
    slug: 'vi-delegate',
    title: 'Delegate to the House of Representatives',
    jurisdictionKey: 'state:VI',
    districtKey: 'tiger:cd:7898',
    officeTypeId: 'us-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'vi-gov',
    title: 'Governor of the U.S. Virgin Islands',
    jurisdictionKey: 'state:VI',
    districtKey: 'tiger:state:78',
    officeTypeId: 'governor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'vi-leg-stx',
    title: 'Legislature of the Virgin Islands, St. Croix District',
    jurisdictionKey: 'state:VI',
    districtKey: 'vi:st-croix',
    officeTypeId: 'state-senate',
    seats: 7,
    placeholder: false,
  },
  {
    slug: 'vi-leg-stt',
    title: 'Legislature of the Virgin Islands, St. Thomas-St. John District',
    jurisdictionKey: 'state:VI',
    districtKey: 'vi:stt-stj',
    officeTypeId: 'state-senate',
    seats: 7,
    placeholder: false,
  },
  {
    slug: 'vi-leg-al',
    title: 'Legislature of the Virgin Islands, At-Large',
    jurisdictionKey: 'state:VI',
    districtKey: 'tiger:state:78',
    officeTypeId: 'state-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'vi-boe-stx',
    title: 'Board of Elections, St. Croix',
    jurisdictionKey: 'state:VI',
    districtKey: 'vi:st-croix',
    officeTypeId: 'special-district-other',
    seats: 3,
    placeholder: false,
  },
  {
    slug: 'vi-boe-stj',
    title: 'Board of Elections, St. John',
    jurisdictionKey: 'state:VI',
    districtKey: 'vi:st-john',
    officeTypeId: 'special-district-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'vi-boe-stt',
    title: 'Board of Elections, St. Thomas',
    jurisdictionKey: 'state:VI',
    districtKey: 'vi:st-thomas',
    officeTypeId: 'special-district-other',
    seats: 2,
    placeholder: false,
  },
  {
    slug: 'vi-conv-stx',
    title: 'Sixth Constitutional Convention Delegate, St. Croix',
    jurisdictionKey: 'state:VI',
    districtKey: 'vi:st-croix',
    officeTypeId: 'charter-commission',
    seats: 7,
    placeholder: false,
  },
];

const PARSE: ParseContext = {
  today: '2026-12-24',
  checkedAt: '2026-12-24T00:00:00Z',
  state: 'VI',
  jurisdictions: [{ key: 'state:VI', kind: 'state', name: 'U.S. Virgin Islands', parentKey: null }],
  districts: [],
  offices: OFFICES,
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('U.S. Virgin Islands contest map', () => {
  it('classifies Delegate, Governor, Legislature, Board of Education, Board of Elections, and Convention seats', () => {
    expect(classifyViContest('Delegate to the House of Representatives')).toEqual({
      officeKey: 'vi-delegate',
      district: 'territory',
      seats: 1,
    });
    expect(classifyViContest('Legislature', 'St. Croix')).toEqual({
      officeKey: 'vi-legislature',
      district: 'st-croix',
      seats: 7,
    });
    expect(classifyViContest('Board of Elections', 'St. Croix')).toEqual({
      officeKey: 'vi-board-of-elections',
      district: 'st-croix',
      seats: 3,
    });
    expect(classifyViContest('Board of Elections', 'St. John')).toEqual({
      officeKey: 'vi-board-of-elections',
      district: 'st-john',
      seats: 1,
    });
    expect(classifyViContest('Board of Elections', 'St. Thomas')).toEqual({
      officeKey: 'vi-board-of-elections',
      district: 'st-thomas',
      seats: 2,
    });
    expect(classifyViContest('Sixth Constitutional Convention', 'St. Thomas/St. John')).toEqual({
      officeKey: 'vi-constitutional-convention',
      district: 'st-thomas-st-john',
      seats: 7,
    });
  });

  it('resolves VI offices and gates Constitutional Convention seats on conventionActive', () => {
    expect(resolveViOffice(row('Delegate to Congress'), PARSE)).toBe('vi-delegate');
    expect(resolveViOffice(row('Senator', 'St. Croix'), PARSE)).toBe('vi-leg-stx');
    expect(resolveViOffice(row('Senator', 'At-Large'), PARSE)).toBe('vi-leg-al');
    expect(resolveViOffice(row('Board of Elections', 'St. John'), PARSE)).toBe('vi-boe-stj');

    // Constitutional convention withheld by default until confirmed still sitting
    expect(resolveViOffice(row('Sixth Constitutional Convention', 'St. Croix'), PARSE)).toBeNull();
    expect(
      resolveViOffice(row('Sixth Constitutional Convention', 'St. Croix'), PARSE, {
        conventionActive: true,
      }),
    ).toBe('vi-conv-stx');
  });
});
