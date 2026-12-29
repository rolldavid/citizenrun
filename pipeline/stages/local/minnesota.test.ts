import type { BJurisdiction } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { mnTownships } from '../../sources/state-local-rosters/mn-townships.ts';
import { OfficeRefRowSchema } from '../shared/office-ref.ts';
import type { DirectoryHolder } from './state.ts';
import { townshipSeats } from './minnesota.ts';

const MORRISON = mnTownships[0];

function makeUnit(sourceKey: string, name: string): BJurisdiction {
  return {
    source_key: sourceKey,
    state: 'MN',
    kind: 'township',
    name,
    county: 'Morrison',
    census_active: true,
  } as unknown as BJurisdiction;
}

function makeRef(opts: {
  slug: string;
  unitKey: string;
  districtKey: string;
  officeTypeId: 'township-board' | 'township-officer';
  templateKey: string;
  seats: number;
}) {
  return OfficeRefRowSchema.parse({
    slug: opts.slug,
    identity: `${opts.unitKey}|${opts.templateKey}|${opts.districtKey}`,
    origin: 's04-expand',
    template_key: opts.templateKey,
    office_type_id: opts.officeTypeId,
    jurisdiction_key: opts.unitKey,
    jurisdiction_kind: 'township',
    district_key: opts.districtKey,
    county_geoid: '27097',
    party: null,
    party_selection: null,
    partisan: false,
    schedule: null,
    track_set: null,
    stagger: [],
    stagger_group: null,
    seats: opts.seats,
    body_size: opts.seats,
    term_years: opts.officeTypeId === 'township-board' ? 3 : 2,
    pay_annual_cents: null,
    pay_range: null,
    template_seats: opts.seats,
    population: 500,
  });
}

function makeMorrisonRow(
  town: string,
  officeTitle: string,
  first: string,
  last: string,
  termStart: string,
  termEnd: string,
): DirectoryHolder {
  const name = `${first} ${last}`;
  const years = `${termStart}-${termEnd}`;
  return {
    directory: MORRISON.key,
    state: 'MN',
    unit_kind: 'township',
    unit_name: town,
    county: 'Morrison',
    office_title: officeTitle,
    body_name: null,
    seat: null,
    name,
    first,
    middle: null,
    last,
    suffix: null,
    role: null,
    party: null,
    term_start: termStart,
    term_end: termEnd,
    selection: null,
    as_of: null,
    read_on: '2026-12-26',
    source_url: MORRISON.url,
    quote: `${town} Township … ${officeTitle} … ${name} … ${years}`,
  } as unknown as DirectoryHolder;
}

describe('minnesota townshipSeats', () => {
  const districtKey = 'tiger:cousub:2709700001';
  const unitKey = 'census:168201';
  const unit = makeUnit(unitKey, 'Agram township');

  it('places a 3-seat board without a chair cleanly', () => {
    const rows = [
      makeMorrisonRow('Agram', 'Supervisor', 'Alice', 'Anderson', '2024', '2027'),
      makeMorrisonRow('Agram', 'Supervisor', 'Bob', 'Baker', '2025', '2028'),
      makeMorrisonRow('Agram', 'Supervisor', 'Carol', 'Clark', '2026', '2029'),
    ];
    const ref = makeRef({
      slug: 'mn-agram-board',
      unitKey,
      districtKey,
      officeTypeId: 'township-board',
      templateKey: 'town-supervisors',
      seats: 3,
    });
    const records = new Map([
      [
        ref.slug,
        {
          title: 'Agram township Board of Supervisors',
          placeholder: false,
          district_key: districtKey,
        },
      ],
    ]);

    const placed = townshipSeats({
      rows,
      units: [unit],
      refs: [ref],
      records,
      today: '2026-12-26',
    });

    expect(placed.size).toBe(3);
    for (const row of rows) {
      expect(placed.get(row)).toEqual({ slug: 'mn-agram-board', unit: unitKey });
    }
  });

  it('places a 5-seat board without a chair, keeps partial clear boards, and rejects over-capacity boards', () => {
    const fiveRows = [
      makeMorrisonRow('Agram', 'Supervisor', 'Alice', 'Anderson', '2024', '2027'),
      makeMorrisonRow('Agram', 'Supervisor', 'Bob', 'Baker', '2024', '2027'),
      makeMorrisonRow('Agram', 'Supervisor', 'Carol', 'Clark', '2025', '2028'),
      makeMorrisonRow('Agram', 'Supervisor', 'David', 'Davis', '2026', '2029'),
      makeMorrisonRow('Agram', 'Supervisor', 'Elena', 'Evans', '2026', '2029'),
    ];
    const fiveSeatRef = makeRef({
      slug: 'mn-agram-board-5',
      unitKey,
      districtKey,
      officeTypeId: 'township-board',
      templateKey: 'town-supervisors',
      seats: 5,
    });
    const threeSeatRef = makeRef({
      slug: 'mn-agram-board-3',
      unitKey,
      districtKey,
      officeTypeId: 'township-board',
      templateKey: 'town-supervisors',
      seats: 3,
    });

    const fivePlaced = townshipSeats({
      rows: fiveRows,
      units: [unit],
      refs: [fiveSeatRef],
      records: new Map([
        [
          fiveSeatRef.slug,
          {
            title: 'Agram township Board of Supervisors',
            placeholder: false,
            district_key: districtKey,
          },
        ],
      ]),
      today: '2026-12-26',
    });
    expect(fivePlaced.size).toBe(5);

    // 5 rows must never be placed onto a 3-seat board.
    const mismatchFiveOnThree = townshipSeats({
      rows: fiveRows,
      units: [unit],
      refs: [threeSeatRef],
      records: new Map([
        [
          threeSeatRef.slug,
          {
            title: 'Agram township Board of Supervisors',
            placeholder: false,
            district_key: districtKey,
          },
        ],
      ]),
      today: '2026-12-26',
    });
    expect(mismatchFiveOnThree.size).toBe(0);

    // Partial clear board (3 of 5 seats) stays seated without fabricating the missing seats.
    const partialThreeOnFive = townshipSeats({
      rows: fiveRows.slice(0, 3),
      units: [unit],
      refs: [fiveSeatRef],
      records: new Map([
        [
          fiveSeatRef.slug,
          {
            title: 'Agram township Board of Supervisors',
            placeholder: false,
            district_key: districtKey,
          },
        ],
      ]),
      today: '2026-12-26',
    });
    expect(partialThreeOnFive.size).toBe(3);
  });

  it('still places a 3-seat board with a Chairperson and single-seat Clerk', () => {
    const rows = [
      makeMorrisonRow('Agram', 'Chairperson', 'Alice', 'Anderson', '2024', '2027'),
      makeMorrisonRow('Agram', 'Supervisor', 'Bob', 'Baker', '2025', '2028'),
      makeMorrisonRow('Agram', 'Supervisor', 'Carol', 'Clark', '2026', '2029'),
      makeMorrisonRow('Agram', 'Clerk', 'Diana', 'Diaz', '2026', '2028'),
    ];
    const boardRef = makeRef({
      slug: 'mn-agram-board',
      unitKey,
      districtKey,
      officeTypeId: 'township-board',
      templateKey: 'town-supervisors',
      seats: 3,
    });
    const clerkRef = makeRef({
      slug: 'mn-agram-clerk',
      unitKey,
      districtKey,
      officeTypeId: 'township-officer',
      templateKey: 'town-clerk',
      seats: 1,
    });
    const records = new Map([
      [
        boardRef.slug,
        {
          title: 'Agram township Board of Supervisors',
          placeholder: false,
          district_key: districtKey,
        },
      ],
      [
        clerkRef.slug,
        { title: 'Agram township Clerk', placeholder: false, district_key: districtKey },
      ],
    ]);

    const placed = townshipSeats({
      rows,
      units: [unit],
      refs: [boardRef, clerkRef],
      records,
      today: '2026-12-26',
    });

    expect(placed.size).toBe(4);
    const clerkRow = rows[3];
    expect(clerkRow).toBeDefined();
    if (clerkRow !== undefined) {
      expect(placed.get(clerkRow)).toEqual({ slug: 'mn-agram-clerk', unit: unitKey });
    }
  });
});
