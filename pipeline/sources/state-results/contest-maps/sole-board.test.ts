import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestOffice, ParseContext } from '../../../filings/types.ts';
import { resolveOfficeWithSeat as resolveArWithSeat } from './ar.ts';
import { resolveOfficeWithSeat as resolveFlWithSeat } from './fl.ts';
import { resolveOfficeWithSeat as resolveIaWithSeat } from './ia.ts';
import { resolveOfficeWithSeat as resolveOhWithSeat } from './oh.ts';
import { resolveOfficeWithSeat as resolvePaWithSeat } from './pa.ts';
import { formatSeatLabel, resolveBoardSeat, soleBoardRefusesSeat } from './sole-board.ts';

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
    election_date: '2024-11-05',
    source_url: 'https://elections.example.gov/results',
    ...overrides,
  };
}

describe('shared sole-board seat-label helper', () => {
  const wholeBoard: ContestOffice = {
    slug: 'ar-maple-city-council',
    title: 'Maple city City Council',
    jurisdictionKey: 'census:050100',
    districtKey: 'census:050100',
    officeTypeId: 'city-council',
    seats: 6,
    placeholder: false,
  };
  const atLargeBoard: ContestOffice = {
    slug: 'ar-maple-city-council-at-large',
    title: 'Maple city City Council, At-Large',
    jurisdictionKey: 'census:050100',
    districtKey: 'parent_fallback:census:050100:at-large',
    officeTypeId: 'city-council',
    seats: 2,
    placeholder: false,
  };
  const wardOneSeat: ContestOffice = {
    slug: 'ar-maple-city-council-ward-1',
    title: 'Maple city City Council, Ward 1',
    jurisdictionKey: 'census:050100',
    districtKey: 'parent_fallback:census:050100:ward-1',
    officeTypeId: 'city-council',
    seats: 2,
    placeholder: false,
  };
  const pickFirst = (candidates: readonly ContestOffice[]): string | null =>
    candidates.length === 1 ? (candidates[0]?.slug ?? null) : null;

  it('formats canonical seat labels cleanly', () => {
    expect(formatSeatLabel({ kind: 'at-large' })).toBe('at-large');
    expect(
      formatSeatLabel({ kind: 'ward', value: '01', subKind: 'position', subValue: '02' }),
    ).toBe('ward-1-position-2');
    expect(formatSeatLabel({ kind: 'district', value: 4 })).toBe('district-4');
    expect(formatSeatLabel({ kind: 'seat', value: 3 })).toBe('seat-3');
  });

  it('places a seat-labeled contest onto a sole multi-seat whole board with its seat label', () => {
    expect(
      resolveBoardSeat({
        offices: [wholeBoard],
        matched: [],
        seat: { kind: 'ward', value: 1, subKind: 'position', subValue: 2 },
        pickOne: pickFirst,
      }),
    ).toEqual({ officeSlug: 'ar-maple-city-council', seatLabel: 'ward-1-position-2' });
  });

  it('strictly refuses mismatched boards (at-large beside wards, ward onto at-large, wrong ward)', () => {
    // At-large beside wards: two offices exist, so unlabeled fallback is refused.
    expect(
      resolveBoardSeat({
        offices: [wardOneSeat, atLargeBoard],
        matched: [],
        seat: { kind: 'ward', value: 2 },
        pickOne: pickFirst,
      }),
    ).toBeNull();
    // Ward contest onto a sole explicit At-Large board is refused.
    expect(soleBoardRefusesSeat(atLargeBoard, { kind: 'ward', value: 1 })).toBe(true);
    expect(
      resolveBoardSeat({
        offices: [atLargeBoard],
        matched: [],
        seat: { kind: 'ward', value: 1 },
        pickOne: pickFirst,
      }),
    ).toBeNull();
    // Different ward or at-large contest onto a sole Ward 1 board is refused.
    expect(soleBoardRefusesSeat(wardOneSeat, { kind: 'ward', value: 2 })).toBe(true);
    expect(soleBoardRefusesSeat(wardOneSeat, { kind: 'at-large' })).toBe(true);
    expect(
      resolveBoardSeat({
        offices: [wardOneSeat],
        matched: [],
        seat: { kind: 'ward', value: 2 },
        pickOne: pickFirst,
      }),
    ).toBeNull();
    // Single-seat board (seats === 1) never accepts an unmatched seat fallback.
    expect(
      resolveBoardSeat({
        offices: [{ ...wholeBoard, seats: 1 }],
        matched: [],
        seat: { kind: 'ward', value: 1 },
        pickOne: pickFirst,
      }),
    ).toBeNull();
  });

  it('places Arkansas ward/position council contests onto a sole multi-seat council board and refuses mixed boards', () => {
    const arSoleParse: ParseContext = {
      state: 'AR',
      today: '2026-12-20',
      checkedAt: '2026-12-20T00:00:00Z',
      jurisdictions: [
        { key: 'state:AR', kind: 'state', name: 'Arkansas', parentKey: null },
        { key: 'census:050100', kind: 'city', name: 'Maple city', parentKey: null },
        { key: 'census:050200', kind: 'city', name: 'Cedar city', parentKey: null },
      ],
      districts: [],
      offices: [
        wholeBoard,
        {
          slug: 'ar-cedar-ward-1',
          title: 'Cedar city City Council, Ward 1',
          jurisdictionKey: 'census:050200',
          districtKey: 'parent_fallback:census:050200:ward-1',
          officeTypeId: 'city-council',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ar-cedar-at-large',
          title: 'Cedar city City Council, At-Large',
          jurisdictionKey: 'census:050200',
          districtKey: 'parent_fallback:census:050200:at-large',
          officeTypeId: 'city-council',
          seats: 2,
          placeholder: false,
        },
      ],
      elections: [],
      tracks: [],
      officeholders: [],
    };

    expect(resolveArWithSeat(row('Maple City Council Ward 1 Position 2'), arSoleParse)).toEqual({
      officeSlug: 'ar-maple-city-council',
      seatLabel: 'ward-1-position-2',
    });
    expect(resolveArWithSeat(row('Council Member Position 3 Maple'), arSoleParse)).toEqual({
      officeSlug: 'ar-maple-city-council',
      seatLabel: 'position-3',
    });
    // Cedar has both Ward 1 and At-Large offices: requesting Ward 2 stays strictly refused.
    expect(resolveArWithSeat(row('Cedar City Council Ward 2'), arSoleParse)).toBeNull();
    // Exact single-seat match keeps seatLabel: null.
    expect(resolveArWithSeat(row('Cedar City Council Ward 1'), arSoleParse)).toEqual({
      officeSlug: 'ar-cedar-ward-1',
      seatLabel: null,
    });
  });

  it('wires sole-board seat-label fallback across multi-state contest maps (PA, OH, FL, IA)', () => {
    const paParse: ParseContext = {
      state: 'PA',
      today: '2026-12-20',
      checkedAt: '2026-12-20T00:00:00Z',
      jurisdictions: [{ key: 'census:420100', kind: 'city', name: 'Birch city', parentKey: null }],
      districts: [],
      offices: [
        {
          slug: 'pa-birch-council',
          title: 'Birch city City Council',
          jurisdictionKey: 'census:420100',
          districtKey: 'census:420100',
          officeTypeId: 'city-council',
          seats: 5,
          placeholder: false,
        },
      ],
      elections: [],
      tracks: [],
      officeholders: [],
    };
    expect(resolvePaWithSeat(row('Birch City Council District 3'), paParse)).toEqual({
      officeSlug: 'pa-birch-council',
      seatLabel: 'district-3',
    });

    const ohParse: ParseContext = {
      ...paParse,
      state: 'OH',
      jurisdictions: [{ key: 'census:390100', kind: 'city', name: 'Elm city', parentKey: null }],
      offices: [
        {
          slug: 'oh-elm-council',
          title: 'Elm city City Council',
          jurisdictionKey: 'census:390100',
          districtKey: 'census:390100',
          officeTypeId: 'city-council',
          seats: 7,
          placeholder: false,
        },
      ],
    };
    expect(resolveOhWithSeat(row('Elm City Council Ward 2'), ohParse)).toEqual({
      officeSlug: 'oh-elm-council',
      seatLabel: 'ward-2',
    });

    const flParse: ParseContext = {
      ...paParse,
      state: 'FL',
      jurisdictions: [
        { key: 'census:120100', kind: 'county', name: 'Pine County', parentKey: null },
      ],
      offices: [
        {
          slug: 'fl-pine-commission',
          title: 'Pine County Board of County Commissioners',
          jurisdictionKey: 'census:120100',
          districtKey: 'census:120100',
          officeTypeId: 'county-commission',
          seats: 5,
          placeholder: false,
        },
      ],
    };
    expect(resolveFlWithSeat(row('Pine County Commissioner District 4'), flParse)).toEqual({
      officeSlug: 'fl-pine-commission',
      seatLabel: 'district-4',
    });

    const iaParse: ParseContext = {
      ...paParse,
      state: 'IA',
      jurisdictions: [
        {
          key: 'census:190100',
          kind: 'school_district',
          name: 'Oak Valley Community School District',
          parentKey: null,
        },
      ],
      offices: [
        {
          slug: 'ia-oak-valley-sb',
          title: 'Oak Valley Community School District Board of Directors',
          jurisdictionKey: 'census:190100',
          districtKey: 'census:190100',
          officeTypeId: 'school-board',
          seats: 5,
          placeholder: false,
        },
      ],
    };
    expect(
      resolveIaWithSeat(
        row('Oak Valley Community School District Board of Directors District 2'),
        iaParse,
      ),
    ).toEqual({
      officeSlug: 'ia-oak-valley-sb',
      seatLabel: 'district-2',
    });
  });
});
