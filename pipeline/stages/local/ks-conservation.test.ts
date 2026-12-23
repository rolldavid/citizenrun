import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import {
  ksConservation,
  type KsConservationReport,
} from '../../sources/state-local-rosters/ks-conservation.ts';
import { ksConservationSeats } from './ks-conservation.ts';

const unit = jurisdiction('special:KS:meadow-conservation', {
  kind: 'special_district',
  name: 'Meadow County Conservation District',
  state: 'KS',
  census_active: true,
});

const target = office('ks-meadow-conservation-supervisor', {
  title: 'Meadow County Conservation District Supervisor',
  office_type_id: 'soil-water-conservation-board',
  district_key: 'county_approx:special:KS:meadow-conservation',
  jurisdiction_key: unit.source_key,
  seats: 5,
  body_size: 5,
  term_years: 3,
  partisan: null,
});

const ref = officeRef(target.slug, {
  identity: `${unit.source_key}|conservation-district-supervisors|${target.district_key}`,
  template_key: 'conservation-district-supervisors',
  district_key: target.district_key,
  office_type_id: 'soil-water-conservation-board',
  jurisdiction_key: unit.source_key,
  jurisdiction_kind: 'special_district',
  seats: 5,
  body_size: 5,
  template_seats: 5,
  term_years: 3,
  partisan: null,
  party: null,
  schedule: 'ks_district_conservation_meeting',
  track_set: 'ks_district_meeting',
});

const report: KsConservationReport = {
  version: 1,
  source_url: ksConservation.url,
  source_sha256: 'a'.repeat(64),
  captured_at: '2026-12-20T14:00:00.000Z',
  rows: [
    ['Meadow County Conservation District', 'Alex Rivera', 'CHAIRPERSON'],
    ['Meadow County Conservation District', 'Morgan Lee', 'VICE CHAIRPERSON'],
    ['Meadow County Conservation District', 'Casey Patel', 'TREASURER'],
    ['Meadow County Conservation District', 'Jordan Kim', 'SECRETARY'],
    ['Meadow County Conservation District', 'Taylor Brooks', 'BOARD MEMBER'],
  ],
};

const input = {
  report,
  units: [unit],
  refs: [ref],
  records: new Map([[target.slug, target]]),
  duplicates: new Set<string>(),
  today: '2026-12-22',
  now: new Date('2026-12-22T20:00:00.000Z'),
};

describe('Kansas conservation district placement', () => {
  it('places all five supervisors onto the verified special-district supervisor office', () => {
    const placed = ksConservationSeats(input);
    expect(placed).toHaveLength(5);
    expect(placed[0]).toMatchObject({
      kind: 'directory',
      officeKey: target.slug,
      name: 'Alex Rivera',
      first: 'Alex',
      last: 'Rivera',
      seatLabel: null,
      since: null,
      termEnd: null,
      proof: {
        source_url: ksConservation.url,
        confidence: 'medium',
        checked_at: report.captured_at,
        quote:
          'Meadow County Conservation District … Board Of Supervisors … Alex Rivera … CHAIRPERSON',
        rule_citation: 'K.S.A. 2-1907',
      },
    });
  });

  it('matches shortened census names when unique and withholds inactive, mismatched, or duplicate targets', () => {
    const shortUnit = { ...unit, name: 'Meadow Conservation District' };
    const shortTarget = { ...target, title: 'Meadow Conservation District Supervisor' };
    expect(
      ksConservationSeats({
        ...input,
        units: [shortUnit],
        records: new Map([[shortTarget.slug, shortTarget]]),
      }),
    ).toHaveLength(5);

    expect(ksConservationSeats({ ...input, units: [{ ...unit, census_active: false }] })).toEqual(
      [],
    );
    expect(ksConservationSeats({ ...input, duplicates: new Set([target.slug]) })).toEqual([]);
    expect(ksConservationSeats({ ...input, refs: [{ ...ref, seats: 7 }] })).toEqual([]);
    expect(
      ksConservationSeats({
        ...input,
        records: new Map([[target.slug, { ...target, placeholder: true }]]),
      }),
    ).toEqual([]);
    expect(
      ksConservationSeats({
        ...input,
        records: new Map([[target.slug, { ...target, title: 'Wrong Title' }]]),
      }),
    ).toEqual([]);
    expect(
      ksConservationSeats({
        ...input,
        now: new Date('2028-01-01T00:00:00.000Z'),
        today: '2028-01-01',
      }),
    ).toEqual([]);
  });
});
