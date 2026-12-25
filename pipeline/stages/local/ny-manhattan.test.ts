import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import {
  cityEd,
  cityEdName,
  completeCityMap,
  legacyCityVtd,
  NYC_ED,
} from '../../sources/nyc-precincts.ts';
import { MANHATTAN, manhattanPositions } from '../../sources/ny-manhattan.ts';
import { ManhattanReadSchema } from '../../sources/state-local-rosters/ny-manhattan-review.ts';
import { precinctDistrictKey } from '../../sources/precinct-keys.ts';
import { vtdCounty } from '../expand/precincts.ts';
import { mergeRosterHolders } from '../s09-local.ts';
import { manhattanSeats } from './ny-manhattan.ts';

const key = NYC_ED.prefix + '36061:61060';
const unit = jurisdiction('party:NY:36061:democratic', {
  kind: 'party',
  name: 'New York County Democratic Party',
  state: 'NY',
});
const target = office('new-york-committee-example', {
  title: unit.name + ' County Committee Member, Precinct ' + cityEdName('61060'),
  office_type_id: 'party-precinct-committee',
  district_key: key,
  jurisdiction_key: unit.source_key,
  partisan: true,
  seats: 4,
  party_selection: 'primary_ballot',
  placeholder: false,
  field_meta: {
    seats: {
      checked_at: MANHATTAN.checkedAt,
      source_url: MANHATTAN.published,
      confidence: 'medium',
      quote: 'ED … AD … Full Name … Part',
    },
  },
});
const ref = officeRef(target.slug, {
  identity: unit.source_key + '|county-committee-member|' + key,
  template_key: 'county-committee-member',
  ramp: 'precinct',
  district_key: key,
  office_type_id: target.office_type_id,
  county_geoid: '36061',
  jurisdiction_key: unit.source_key,
  jurisdiction_kind: 'party',
  partisan: true,
  party: 'democratic',
  party_selection: 'primary_ballot',
  seats: 4,
  template_seats: 4,
  schedule: 'ny_party_county_committee',
  track_set: 'ny_party_county_committee',
});
const payload = {
  kind: 'ok' as const,
  layout: MANHATTAN.layout,
  members: [
    { code: '61060', full: 'Taylor Example' },
    { code: '61060', full: 'Quinn Sample' },
  ],
  vacancies: 2608,
  withheld: 0,
};
const stored = {
  source: 'ny_manhattan_democrats' as const,
  state: 'NY',
  read_at: '2026-12-21T12:30:00.000Z',
  read_on: '2026-12-21',
  payload,
};
const input = {
  stored,
  refs: [ref],
  records: new Map([[target.slug, target]]),
  duplicates: new Set<string>(),
  units: [unit],
  today: '2026-12-22',
  now: new Date('2026-12-22'),
};

describe('New York City election district identity', () => {
  it('uses the current election district within its assembly district and county, never a 2020 alias', () => {
    expect(precinctDistrictKey(key)).toBe(true);
    expect(vtdCounty(key)).toBe('36061');
    expect(cityEd(key)).toEqual({ county: '36061', code: '61060' });
    for (const bad of ['36061:01000', '36061:00060', '36061:6160', '36061:61060x', '36001:61060']) {
      expect(cityEd(NYC_ED.prefix + bad)).toBeNull();
      expect(vtdCounty(NYC_ED.prefix + bad)).toBeNull();
    }
    expect(cityEd('tiger:vtd:36061061060')).toBeNull();
    expect(legacyCityVtd('tiger:vtd:36061061060')).toBe(true);
    expect(legacyCityVtd('tiger:vtd:36001061060')).toBe(false);
    expect(completeCityMap([])).toBe(false);
  });
  it('preserves the reviewed count including vacancies only within exact eligible districts', () => {
    const counts = new Map<number, number>();
    for (let code = 10000; code < 100000; code++) {
      const positions = manhattanPositions(String(code));
      if (positions) counts.set(positions, (counts.get(positions) ?? 0) + 1);
    }
    expect(Object.fromEntries(counts)).toEqual({ 2: 221, 3: 248, 4: 356 });
    expect(manhattanPositions('61060')).toBe(4);
    expect(manhattanPositions('61063')).toBe(3);
    expect(manhattanPositions('61000')).toBeUndefined();
  });
  it('checks distinct public members without filling a vacancy or inferring service dates', () => {
    expect(ManhattanReadSchema.parse(payload)).toEqual(payload);
    const holdings = manhattanSeats(input);
    expect(holdings).toHaveLength(2);
    expect(holdings[0]).toMatchObject({
      officeKey: target.slug,
      rosterParty: 'democratic',
      seatLabel: null,
      since: null,
      termEnd: null,
      proof: { source_url: MANHATTAN.published, checked_at: stored.read_at, confidence: 'medium' },
    });
    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      derived: [],
      holdings,
      seats: new Map([[target.slug, 4]]),
    });
    expect(merged.officeholders).toHaveLength(2);
    expect(merged.attempts).toHaveLength(2);
  });
  it('withholds stale, altered or invented lists and checks duplicate name readings globally', () => {
    const one = { code: '61060', full: 'Taylor Example' };
    for (const change of [
      { layout: 'a'.repeat(64) },
      { withheld: 1 },
      { members: [one, { ...one, code: '61061' }] },
      { members: [one, { ...one, full: 'Vacant' }] },
      { members: [one, { ...one, full: 'Alex Example', code: '62000' }] },
    ])
      expect(ManhattanReadSchema.safeParse({ ...payload, ...change }).success).toBe(false);
    expect(
      manhattanSeats({
        ...input,
        today: '2027-04-01',
        now: new Date('2027-04-01T12:00:00.000Z'),
        stored: { ...stored, read_on: '2027-04-01', read_at: '2027-04-01T08:00:00.000Z' },
      }),
    ).toHaveLength(2);
    for (const today of ['2026-12-20', '2027-09-17'])
      expect(manhattanSeats({ ...input, today, now: new Date(today) })).toEqual([]);
    // Past day 7 before reviewBy keeps stored seats with their original check timestamp.
    expect(
      manhattanSeats({ ...input, today: '2026-12-28', now: new Date('2026-12-28') }),
    ).toHaveLength(2);
    expect(manhattanSeats({ ...input, stored: { ...stored, state: 'NJ' } })).toEqual([]);
  });
  it('withholds a wrong county, party, map, count, placeholder or ambiguous office', () => {
    expect(manhattanSeats({ ...input, refs: [ref, ref] })).toEqual([]);
    expect(manhattanSeats({ ...input, duplicates: new Set([target.slug]) })).toEqual([]);
    expect(manhattanSeats({ ...input, units: [unit, unit] })).toEqual([]);
    for (const patch of [
      { county_geoid: '36005' },
      { party: 'republican' as const },
      { district_key: 'tiger:vtd:36061061060' },
      { seats: 2 },
    ])
      expect(manhattanSeats({ ...input, refs: [{ ...ref, ...patch }] })).toEqual([]);
    for (const patch of [
      { placeholder: true },
      { district_key: NYC_ED.prefix + '36061:65060' },
      { seats: 3 },
      { field_meta: {} },
    ])
      expect(
        manhattanSeats({ ...input, records: new Map([[target.slug, { ...target, ...patch }]]) }),
      ).toEqual([]);
  });
});
