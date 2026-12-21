import { describe, it, expect } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { spokane, type SpokaneReport } from '../../sources/state-local-rosters/wa-spokane.ts';
import { spokaneSeats } from './wa-spokane.ts';
const unit = jurisdiction('party:WA:53063:democratic', {
  kind: 'party',
  name: 'Spokane County Democratic Party',
  state: 'WA',
});
const target = office('wa-spokane-example', {
  title: unit.name + ' Precinct Committee Officer, Precinct 3100',
  office_type_id: 'party-precinct-committee',
  district_key: 'tiger:vtd:53063003100',
  jurisdiction_key: unit.source_key,
  partisan: true,
  party_selection: 'primary_ballot',
});
const ref = officeRef(target.slug, {
  identity: unit.source_key + '|precinct-committee-officer|' + target.district_key,
  template_key: 'precinct-committee-officer',
  ramp: 'precinct',
  district_key: target.district_key,
  office_type_id: target.office_type_id,
  county_geoid: '53063',
  jurisdiction_key: unit.source_key,
  jurisdiction_kind: 'party',
  partisan: true,
  party: 'democratic',
  party_selection: 'primary_ballot',
  template_seats: 1,
  schedule: 'wa_state_primary',
  track_set: 'wa_filing_week',
});
const label = 'Precinct Committee Officer - Democratic';
const report: SpokaneReport = {
  version: 1,
  source_url: spokane.url,
  source_sha256: spokane.original,
  captured_at: '2026-12-19T13:00:00.000Z',
  rows: [['3100', label, 'Alex Example', 'Only Filer']],
};
const input = {
  report,
  units: [unit],
  refs: [ref],
  records: new Map([[target.slug, target]]),
  duplicates: new Set<string>(),
  today: '2026-12-20',
  now: new Date('2026-12-20T20:00:00.000Z'),
};
describe('Spokane election evidence on the active Washington precinct inventory', () => {
  it('binds the expanded projection to the official code and never bridges editions', () => {
    const key = 'precinct:WA:53063:SP00003100';
    const current = {
      ...ref,
      district_key: key,
      identity: unit.source_key + '|precinct-committee-officer|' + key,
    };
    const records = new Map([[target.slug, { ...target, district_key: key }]]);
    const expanded = {
      ...input,
      report: { ...report, version: 2 as const },
      refs: [current],
      records,
    };
    expect(spokaneSeats(expanded)).toMatchObject([{ officeKey: target.slug, seatLabel: '3100' }]);
    for (const district_key of ['precinct:WA:53063:SP00003101', 'precinct:WA:53063:PI00003100']) {
      expect(spokaneSeats({ ...input, refs: [ref, { ...current, district_key }] })).toEqual([]);
    }
    expect(spokaneSeats({ ...expanded, records: input.records })).toEqual([]);
  });
  it('keeps the reported status, date and party for contested and sole-filer wins without inferring individual service dates', () => {
    for (const status of ['Only Filer', 'Elected'] as const) {
      const out = spokaneSeats({
        ...input,
        report: { ...report, rows: [['3100', label, 'Alex Example', status]] },
      });
      expect(out).toMatchObject([
        {
          officeKey: target.slug,
          rosterParty: 'democratic',
          since: null,
          termEnd: null,
          proof: {
            source_url: spokane.url,
            checked_at: report.captured_at,
            quote: expect.stringContaining(status),
          },
        },
      ]);
    }
  });
  it('withholds conflicting identities, precincts, party units, county and non-single-seat references', () => {
    for (const refs of [
      [],
      [ref, ref],
      [{ ...ref, district_key: 'tiger:vtd:53063003101' }],
      [{ ...ref, county_geoid: '53061' }],
      [{ ...ref, party: 'republican' as const }],
      [{ ...ref, seats: 2 }],
      [{ ...ref, identity: 'unverified' }],
    ])
      expect(spokaneSeats({ ...input, refs })).toEqual([]);
    for (const record of [
      { ...target, placeholder: true },
      { ...target, district_key: 'tiger:vtd:53063003101' },
      { ...target, seats: 2 },
      { ...target, title: target.title + ' A' },
    ])
      expect(spokaneSeats({ ...input, records: new Map([[target.slug, record]]) })).toEqual([]);
    expect(spokaneSeats({ ...input, duplicates: new Set([target.slug]) })).toEqual([]);
    expect(spokaneSeats({ ...input, units: [unit, unit] })).toEqual([]);
    expect(
      spokaneSeats({ ...input, units: [{ ...unit, name: 'Another County Democratic Party' }] }),
    ).toEqual([]);
    expect(
      spokaneSeats({
        ...input,
        report: { ...report, rows: [...report.rows, ['3100', label, 'Other Example', 'Elected']] },
      }),
    ).toEqual([]);
    expect(
      spokaneSeats({
        ...input,
        report: { ...report, rows: [...report.rows, ['3101', label, 'Alex Example', 'Elected']] },
      }),
    ).toEqual([]);
    expect(spokaneSeats({ ...input, now: new Date('2027-01-01') })).toEqual([]);
  });
});
