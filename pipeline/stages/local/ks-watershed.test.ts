import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import {
  ksWatershed,
  type KsWatershedReport,
} from '../../sources/state-local-rosters/ks-watershed.ts';
import { ksWatershedSeats } from './ks-watershed.ts';

const unit42 = jurisdiction('special:KS:meadow-watershed-42', {
  kind: 'special_district',
  name: 'Meadow Creek Watershed Joint District 42',
  state: 'KS',
  census_active: true,
});

const unit56 = jurisdiction('special:KS:cedar-watershed-56', {
  kind: 'special_district',
  name: 'Cedar Creek Watershed Joint District 56',
  state: 'KS',
  census_active: true,
});

const unit97 = jurisdiction('special:KS:cedar-watershed-97', {
  kind: 'special_district',
  name: 'Cedar Creek Watershed Joint District 97',
  state: 'KS',
  census_active: true,
});

const target42 = {
  ...office('ks-meadow-creek-watershed-joint-district-42-board', {
    title: 'Meadow Creek Watershed Joint District 42 Board',
    office_type_id: 'soil-water-conservation-board',
    district_key: 'county_approx:special:KS:meadow-watershed-42',
    jurisdiction_key: unit42.source_key,
    seats: 1,
    body_size: null,
    term_years: 3,
    partisan: false,
  }),
  seat_count_known: false as const,
};

const target56 = {
  ...office('ks-cedar-creek-watershed-joint-district-56-board', {
    title: 'Cedar Creek Watershed Joint District 56 Board',
    office_type_id: 'soil-water-conservation-board',
    district_key: 'county_approx:special:KS:cedar-watershed-56',
    jurisdiction_key: unit56.source_key,
    seats: 1,
    body_size: null,
    term_years: 3,
    partisan: false,
  }),
  seat_count_known: false as const,
};

const target97 = {
  ...office('ks-cedar-creek-watershed-joint-district-97-board', {
    title: 'Cedar Creek Watershed Joint District 97 Board',
    office_type_id: 'soil-water-conservation-board',
    district_key: 'county_approx:special:KS:cedar-watershed-97',
    jurisdiction_key: unit97.source_key,
    seats: 3,
    body_size: 3,
    term_years: 3,
    partisan: false,
  }),
};

const makeRef = (unitKey: string, target: typeof target42 | typeof target97) =>
  officeRef(target.slug, {
    identity: `${unitKey}|watershed-district-board|${target.district_key}`,
    template_key: 'watershed-district-board',
    district_key: target.district_key,
    office_type_id: 'soil-water-conservation-board',
    jurisdiction_key: unitKey,
    jurisdiction_kind: 'special_district',
    seats: target.seats,
    body_size: target.body_size,
    template_seats: null,
    term_years: 3,
    partisan: false,
    party: null,
    schedule: 'ks_district_conservation_meeting',
    track_set: 'ks_district_meeting',
  });

const ref42 = makeRef(unit42.source_key, target42);
const ref56 = makeRef(unit56.source_key, target56);
const ref97 = makeRef(unit97.source_key, target97);

const report: KsWatershedReport = {
  version: 1,
  source_url: ksWatershed.url,
  source_sha256: 'b'.repeat(64),
  edition_date: '2026-08-26',
  captured_at: '2026-12-27T14:00:00.000Z',
  districts: [
    {
      number: 42,
      name: 'Meadow Creek Watershed Joint District',
      kind: 'watershed',
      board_size: 3,
      members: [
        ['Alex Rivera', 'PRESIDENT'],
        ['Morgan Lee', 'SECRETARY'],
        ['Casey Patel', 'DIRECTOR'],
      ],
    },
    {
      number: 56,
      name: 'Cedar Creek Watershed Joint District',
      kind: 'watershed',
      board_size: 2,
      members: [
        ['Jordan Kim', 'PRESIDENT'],
        ['Taylor Brooks', 'TREASURER'],
      ],
    },
    {
      number: 97,
      name: 'Cedar Creek Watershed Joint District',
      kind: 'watershed',
      board_size: 2,
      members: [
        ['Drew Foster', 'PRESIDENT'],
        ['Quinn Bennett', 'SECRETARY'],
      ],
    },
    {
      number: 1,
      name: 'River Bend Drainage District No. 1',
      kind: 'drainage',
      board_size: 1,
      members: [['Blake Ellis', 'CHAIRMAN']],
    },
  ],
};

describe('Kansas watershed district placement', () => {
  it('places directors onto single canonical watershed office keys without duplicate keys', () => {
    const placed = ksWatershedSeats({
      report,
      units: [unit42, unit56, unit97],
      refs: [ref42, ref56, ref97],
      records: new Map([
        [target42.slug, target42],
        [target56.slug, target56],
        [target97.slug, target97],
      ]),
      duplicates: new Set<string>(),
      today: '2026-12-28',
      now: new Date('2026-12-28T20:00:00.000Z'),
    });

    expect(placed).toHaveLength(7);
    expect(placed.every((h) => h.directory === ksWatershed.key)).toBe(true);
    expect(placed.filter((h) => h.officeKey === target42.slug)).toHaveLength(3);
    expect(placed.filter((h) => h.officeKey === target56.slug)).toHaveLength(2);
    expect(placed.filter((h) => h.officeKey === target97.slug)).toHaveLength(2);
    expect(placed[0]).toMatchObject({
      kind: 'directory',
      directory: 'ks-watershed-boards',
      officeKey: target42.slug,
      name: 'Alex Rivera',
      proof: {
        source_url: ksWatershed.url,
        confidence: 'medium',
        checked_at: report.captured_at,
        quote: 'Meadow Creek Watershed Joint District #42 … Board (3) … Alex Rivera … PRESIDENT',
        rule_citation: 'K.S.A. 24-1207, 24-1210',
      },
    });
  });

  it('withholds inactive, duplicate, over-sized, name-mismatched, or stale reports', () => {
    const base = {
      report,
      units: [unit42, unit97],
      refs: [ref42, ref97],
      records: new Map([
        [target42.slug, target42],
        [target97.slug, target97],
      ]),
      duplicates: new Set<string>(),
      today: '2026-12-28',
      now: new Date('2026-12-28T20:00:00.000Z'),
    };

    expect(
      ksWatershedSeats({ ...base, duplicates: new Set([target42.slug, target97.slug]) }),
    ).toEqual([]);
    expect(
      ksWatershedSeats({
        ...base,
        units: [
          { ...unit42, census_active: false },
          { ...unit97, name: 'Unrelated Basin Watershed 97' },
        ],
      }),
    ).toEqual([]);
    expect(
      ksWatershedSeats({
        ...base,
        records: new Map([
          [target42.slug, { ...target42, seat_count_known: true, seats: 2 }],
          [target97.slug, { ...target97, placeholder: true }],
        ]),
      }),
    ).toEqual([]);
    expect(
      ksWatershedSeats({
        ...base,
        today: '2028-02-01',
        now: new Date('2028-02-01T00:00:00.000Z'),
      }),
    ).toEqual([]);
  });
});
