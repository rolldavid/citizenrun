import { BJurisdictionSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { COMMISSION_REF } from '../../__fixtures__/s05/zz-elections.ts';
import {
  directoryHolderOf,
  mergeRosterHolders,
  placeDirectoryRows,
} from '../../stages/s09-local.ts';
import type { OfficeRefRow } from '../../stages/shared/office-ref.ts';
import {
  PHILADELPHIA_COMMITTEE,
  currentPhiladelphiaLinks,
  philadelphiaFiles,
  philadelphiaMember,
} from './pa-committee.ts';

const day = '2026-12-20',
  checkedAt = day + 'T21:00:00.000Z',
  key = PHILADELPHIA_COMMITTEE.key;
const current =
  '<main><h3>Committee People</h3><p></p><h4>Current:</h4><ul>' +
  Object.values(philadelphiaFiles)
    .map((file) => '<li><a href="' + file.url + '">' + file.link + '</a></li>')
    .join('') +
  '</ul><h4>Committeepeople elected in a previous election</h4></main>';

function make(name: string, party: keyof typeof philadelphiaFiles = 'democratic') {
  const file = philadelphiaFiles[party];
  const member = philadelphiaMember(
    party,
    '02-15 ' + file.code,
    file.link.toUpperCase(),
    name,
    day,
  );
  const saved = member && directoryHolderOf(member);
  if (!saved) throw new Error('invalid sample');
  return saved;
}
const sample = make('Avery Quill');
const parties = ['democratic', 'republican'] as const;
const units = parties.map((p) =>
  BJurisdictionSchema.parse({
    source_key: 'party:PA:42101:' + p,
    name: philadelphiaFiles[p].unit,
    state: 'PA',
    kind: 'party',
    census_id: null,
    parent_key: null,
    population: null,
    website: null,
    timezone: null,
    budget_cents: null,
    budget_year: null,
    census_active: null,
    label_lng: null,
    label_lat: null,
    field_meta: {},
  }),
);
const refs: OfficeRefRow[] = parties.map((p) => ({
  ...COMMISSION_REF,
  slug: p + '-example',
  party: p,
  party_selection: 'primary_ballot',
  template_key: 'county-committee-member',
  jurisdiction_kind: 'party',
  jurisdiction_key: 'party:PA:42101:' + p,
  county_geoid: '42101',
  district_key: 'tiger:vtd:42101000228',
  office_type_id: 'party-precinct-committee',
  seats: 2,
  template_seats: 2,
  track_set: 'pa_party_county_committee',
  schedule: 'pa_party_county_committee',
  ramp: 'precinct',
}));
const offices = refs.map((ref) => ({
  slug: ref.slug,
  seats: ref.seats,
  officeTypeId: ref.office_type_id,
  jurisdictionKey: ref.jurisdiction_key,
  label: null,
}));
const records = new Map(
  refs.map((r, i) => [
    r.slug,
    {
      title:
        (units[i]?.name ?? '') +
        ' Ward Executive Committee Member, Precinct PHILADELPHIA WARD 02 PRECINCT 15',
      district_key: r.district_key,
      partisan: true,
      placeholder: false,
    },
  ]),
);
const args = {
  offices,
  records,
  refs,
  units,
  rows: [sample],
  today: day,
  checkedAt,
  outcomes: { [key]: 'ok' },
};

describe('Philadelphia current committee membership', () => {
  it('requires the reviewed spreadsheets under Current, never a results page or another edition', () => {
    expect(currentPhiladelphiaLinks(current)).toBe(true);
    for (const text of [
      current.replace('Current:', 'Elected in 2026'),
      current.replace('Committee People', 'Results'),
      current.replace('Democratic', 'Republican'),
      current.replace('COMMITTEEPEOPLE', 'WINNERS'),
      current.replace('vote.phila.gov', 'other.example'),
      current.replace('2026', '2022'),
      current + current,
    ])
      expect(currentPhiladelphiaLinks(text)).toBe(false);
  });
  it('refuses unrecognized names, contact data, vacancy descriptions and inconsistent parties', () => {
    for (const bad of [
      'Avery Quill 55',
      'Avery Quill abc@example.org',
      'Seat Vacant',
      'Candidate Quill',
    ])
      expect(philadelphiaMember('democratic', '02-15 DEM', 'DEMOCRATIC', bad, day)).toBeNull();
    expect(
      philadelphiaMember('republican', '02-15 DEM', 'REPUBLICAN', 'Avery Quill', day),
    ).toBeNull();
    expect(
      philadelphiaMember('democratic', '02-15 DEM', 'REPUBLICAN', 'Avery Quill', day),
    ).toBeNull();
  });
  it('keeps a pair and a single in their own offices without inventing terms or a vacancy', () => {
    const rows = [sample, make('Blake Marrow'), make('Casey Meadow', 'republican')];
    const { holdings } = placeDirectoryRows({ ...args, rows });
    expect(holdings).toHaveLength(3);
    const merged = mergeRosterHolders({
      holdings,
      officeholders: [],
      people: [],
      derived: [],
      seats: new Map(offices.map((o) => [o.slug, o.seats])),
    });
    expect(merged.people.map((p) => p.party).sort()).toEqual([
      'democratic',
      'democratic',
      'republican',
    ]);
    expect(merged.officeholders).toHaveLength(3);
    for (const h of merged.officeholders)
      expect(h).toMatchObject({
        since: null,
        term_end: null,
        field_meta: {
          person: {
            source_url: PHILADELPHIA_COMMITTEE.url,
            checked_at: checkedAt,
            quote: expect.stringContaining('Current:'),
          },
        },
      });
    expect(merged.listed).toHaveLength(0);
  });
  it('quarantines the whole affected group for collisions, duplicate rows or overcapacity', () => {
    for (const rows of [
      [sample, sample],
      [sample, make('Avery J Quill')],
      [sample, make('Blake Marrow'), make('Casey Meadow')],
      [sample, { ...sample, quote: 'invalid' }],
    ]) {
      const { holdings } = placeDirectoryRows({
        ...args,
        rows: [...rows, make('Dana River', 'republican')],
      });
      expect(holdings.map((h) => h.officeKey)).toEqual(['republican-example']);
    }
  });
  it('withholds stale, carried, tampered, cross-party or wrong-office rows', () => {
    for (const row of [
      { ...sample, read_on: '2026-12-18' },
      { ...sample, as_of: day },
      { ...sample, term_end: '2028-01-01' },
      { ...sample, seat: '02-28 DEM' },
      { ...sample, roster_party: 'republican' as const },
      { ...sample, quote: 'other' },
      { ...sample, body_page: philadelphiaFiles.republican.url },
      { ...sample, source_url: philadelphiaFiles.democratic.url },
    ]) {
      expect(placeDirectoryRows({ ...args, rows: [row] }).holdings).toHaveLength(0);
    }
    expect(placeDirectoryRows({ ...args, today: '2026-12-28' }).holdings).toHaveLength(1);
    for (const change of [
      { today: '2026-12-19' },
      { outcomes: { [key]: 'refused' } },
      { outcomes: {} },
      { refs: [] },
      { refs: [...refs, ...refs] },
      { units: [] },
      { refs: refs.map((r) => ({ ...r, seats: 1 })) },
      { refs: refs.map((r) => ({ ...r, office_type_id: 'party-committee' })) },
      { records: new Map([...records].map(([k, v]) => [k, { ...v, placeholder: true }])) },
      {
        records: new Map(
          [...records].map(([k, v]) => [k, { ...v, district_key: 'tiger:vtd:42101000215' }]),
        ),
      },
    ]) {
      expect(placeDirectoryRows({ ...args, ...change }).holdings).toHaveLength(0);
    }
  });

  it('retains prior good rows with original check day up to 60 days on failed, format, or not_found reads', () => {
    const later = '2027-02-18'; // 60 days after 2026-12-20
    for (const outcome of ['failed', 'format', 'not_found'] as const) {
      const { holdings } = placeDirectoryRows({
        ...args,
        today: later,
        checkedAt: later + 'T21:00:00.000Z',
        attemptedAt: { [key]: later + 'T21:00:00.000Z' },
        retainedChecks: { [key]: checkedAt },
        outcomes: { [key]: outcome },
      });
      expect(holdings, outcome).toHaveLength(1);
      expect(holdings[0]?.carried, outcome).toBe(true);
      expect(holdings[0]?.proof.checked_at, outcome).toBe(checkedAt);
    }
    expect(
      placeDirectoryRows({
        ...args,
        today: '2030-05-21',
        checkedAt: '2030-05-21T21:00:00.000Z',
        attemptedAt: { [key]: '2030-05-21T21:00:00.000Z' },
        retainedChecks: { [key]: checkedAt },
        outcomes: { [key]: 'failed' },
      }).holdings,
    ).toEqual([]);
  });
});
