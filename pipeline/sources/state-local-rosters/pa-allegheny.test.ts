import { BJurisdictionSchema } from '@citizenrun/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { COMMISSION_REF } from '../../__fixtures__/s05/zz-elections.ts';
import * as scope from '../../stages/expand/pa-allegheny.ts';
import {
  directoryHolderOf,
  mergeRosterHolders,
  placeDirectoryRows,
} from '../../stages/s09-local.ts';
import type { OfficeRefRow } from '../../stages/shared/office-ref.ts';
import { ALLEGHENY_COMMITTEE, readAlleghenyPage } from './pa-allegheny.ts';

const day = '2026-12-21',
  checkedAt = day + 'T14:15:00.000Z',
  now = new Date(checkedAt);
const key = ALLEGHENY_COMMITTEE.key,
  changed = '2026-12-20T16:00:17.275Z';
const first = {
  committeeName: 'Pittsburgh Ward 3',
  committeeSlug: 'pittsburgh-ward-3',
  ward: 3,
  district: 4,
  fullName: 'Avery Quill',
  vacant: false,
  office: null,
  seatLabel: null,
};
const second = { ...first, fullName: 'Blake Marrow' };
const vacant = { ...first, fullName: null, vacant: true };
function page(rows: unknown[]) {
  const data = JSON.stringify([1, '6:' + JSON.stringify([{ rows }])]);
  return (
    '<title>Committee Directory | Allegheny County Democratic Committee</title><main><h1>Committee Directory</h1><p>Last changed<!-- --> <time datetime="' +
    changed +
    '">December 20</time></p></main><script>self.__next_f.push(' +
    data +
    ')</script>'
  );
}
const parse = (rows: unknown[]) => readAlleghenyPage(page(rows), day, now);
const pair = parse([first, second]);
if (!pair) throw Error('invalid fixture');
const rows = pair.map((row) => {
  const saved = directoryHolderOf(row);
  if (!saved) throw Error('invalid stored fixture');
  return saved;
});
const { unit, party } = scope.ALLEGHENY_2026;
const district = 'tiger:vtd:42003000042',
  seat = 'PITTSBURGH WARD 03 DISTRICT 04';
const ref: OfficeRefRow = {
  ...COMMISSION_REF,
  slug: 'example-office',
  party: 'democratic',
  party_selection: 'primary_ballot',
  origin: 's04-expand',
  template_key: 'county-committee-member',
  jurisdiction_kind: 'party',
  jurisdiction_key: party,
  district_key: district,
  office_type_id: 'party-precinct-committee',
  county_geoid: '42003',
  seats: 2,
  template_seats: 2,
  identity: party + '|county-committee-member|' + district,
  track_set: 'pa_party_county_committee',
  schedule: 'pa_party_county_committee',
  partisan: true,
  ramp: 'precinct',
};
const args = {
  offices: [
    {
      slug: ref.slug,
      seats: 2,
      officeTypeId: ref.office_type_id,
      jurisdictionKey: party,
      label: null,
    },
  ],
  records: new Map([
    [
      ref.slug,
      {
        title: unit + ' County Committee Member, Precinct ' + seat,
        district_key: district,
        partisan: true,
        placeholder: false,
      },
    ],
  ]),
  units: [
    BJurisdictionSchema.parse({
      source_key: party,
      name: unit,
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
  ],
  refs: [ref],
  rows,
  today: day,
  checkedAt,
  outcomes: { [key]: 'ok' },
};
// Only replace the full-county digest, retaining every office and source guard.
function fixtureMap() {
  vi.spyOn(scope, 'reviewedAlleghenyPairs').mockImplementation(
    (pairs) => pairs.length === 1 && pairs[0]?.[0] === district && pairs[0][1] === seat,
  );
}
afterEach(() => {
  vi.restoreAllMocks();
});

describe('Allegheny public precinct roster', () => {
  it('keeps only complete non-officer pairs and does not create a vacancy', () => {
    expect(pair).toHaveLength(2);
    expect(parse([first, vacant])).toMatchObject([
      {
        seat,
        asOf: '2026-12-20',
        readOn: day,
        party: 'democratic',
        holder: { full: first.fullName },
      },
    ]);
    expect(
      parse([first, vacant, { ...second, ward: null, district: null, office: 'Secretary' }]),
    ).toHaveLength(1);
    expect(
      parse([
        { ...first, fullName: '  Avery  Quill ' },
        { ...second, fullName: 'Maria de los Santos' },
      ])?.map((r) => r.holder?.full),
    ).toEqual(['Avery Quill', 'Maria de los Santos']);
    for (const invalid of [
      [first],
      [first, first],
      [first, second, vacant],
      [vacant, vacant],
      [first, { ...second, vacant: true }],
      [first, { ...second, seatLabel: 'At large' }],
      [first, { ...second, office: 'Treasurer' }],
      [first, { ...second, committeeSlug: 'another' }],
      [first, { ...second, ward: 4 }],
      [first, { ...second, fullName: 'Chair Person' }],
      [first, { ...second, fullName: 'example@example.org' }],
      [first, { ...second, phone: 'omitted' }],
      [first, vacant, { ...first, ward: null, district: null, office: 'Chair' }],
    ])
      expect(parse(invalid)).toBeNull();
  });
  it('rejects stale or future editions, wrong headings, script changes and duplicated data', () => {
    const html = page([first, vacant]);
    for (const change of [
      html.replace(changed, '2026-06-10T00:00:00Z'),
      html.replace(changed, '2026-12-22T00:00:00Z'),
      html.replace('Democratic', 'Republican'),
      html.replace('Last changed', 'Election date'),
      html.replace('self.', 'other.'),
      html.replace('push(', 'push(;'),
      html + html,
    ])
      expect(readAlleghenyPage(change, day, now)).toBeNull();
    expect(
      readAlleghenyPage(html, '2027-04-01', new Date('2027-04-01T12:00:00.000Z')),
    ).toHaveLength(1);
    expect(readAlleghenyPage(html, '2028-04-25', new Date('2028-04-25'))).toBeNull();
  });
  it('refuses a partial county map even when the local label matches', () => {
    expect(placeDirectoryRows(args).holdings).toEqual([]);
  });
  it('proves current membership and party without inventing a slot, election or personal dates', () => {
    fixtureMap();
    const { holdings } = placeDirectoryRows(args);
    expect(holdings).toHaveLength(2);
    const seats = new Map([[ref.slug, 2]]);
    const merged = mergeRosterHolders({
      holdings,
      seats,
      people: [],
      officeholders: [],
      derived: [],
    });
    expect(merged.people.map((p) => p.party)).toEqual(['democratic', 'democratic']);
    expect(merged.officeholders).toHaveLength(2);
    for (const h of merged.officeholders)
      expect(h).toMatchObject({
        office_key: ref.slug,
        since: null,
        term_end: null,
        field_meta: {
          person: {
            source_url: ALLEGHENY_COMMITTEE.url,
            checked_at: checkedAt,
            quote: expect.stringContaining('Last changed … 2026-12-20'),
          },
        },
      });
    expect(
      mergeRosterHolders({
        holdings,
        seats,
        people: merged.people,
        officeholders: merged.officeholders,
        derived: [],
      }).counts.roster_new,
    ).toBe(0);
  });
  it('blocks old or failed reads, wrong offices, duplicates and changed proof', () => {
    fixtureMap();
    expect(placeDirectoryRows({ ...args, today: '2026-12-29' }).holdings).toHaveLength(2);
    for (const bad of [
      { ...args, outcomes: { [key]: 'refused' } },
      { ...args, attemptedAt: { [key]: '2026-12-20T23:40:00.000Z' } },
      { ...args, refs: [{ ...ref, template_seats: null }] },
      { ...args, refs: [{ ...ref, county_geoid: '42101' }] },
      { ...args, refs: [{ ...ref, district_key: 'tiger:vtd:42003000045' }] },
      { ...args, refs: [ref, ref] },
      { ...args, rows: rows.concat(rows) },
      { ...args, rows: rows.map((r) => ({ ...r, quote: 'invalid' })) },
      { ...args, rows: rows.map((r) => ({ ...r, seat: 'PITTSBURGH WARD 03 DISTRICT 05' })) },
      { ...args, rows: rows.map((r) => ({ ...r, term_start: day })) },
      { ...args, rows: rows.map((r) => ({ ...r, roster_party: 'republican' as const })) },
    ])
      expect(placeDirectoryRows(bad).holdings).toEqual([]);
  });

  it('retains prior good rows with original check day up to 60 days on failed, format, or not_found reads', () => {
    fixtureMap();
    const later = '2027-02-19'; // 60 days after 2026-12-21
    for (const outcome of ['failed', 'format', 'not_found'] as const) {
      const { holdings } = placeDirectoryRows({
        ...args,
        today: later,
        checkedAt: later + 'T14:15:00.000Z',
        attemptedAt: { [key]: later + 'T14:15:00.000Z' },
        retainedChecks: { [key]: checkedAt },
        outcomes: { [key]: outcome },
      });
      expect(holdings, outcome).toHaveLength(2);
      for (const h of holdings) {
        expect(h.carried, outcome).toBe(true);
        expect(h.proof.checked_at, outcome).toBe(checkedAt);
      }
    }
    expect(
      placeDirectoryRows({
        ...args,
        today: '2028-04-25',
        checkedAt: '2028-04-25T14:15:00.000Z',
        attemptedAt: { [key]: '2028-04-25T14:15:00.000Z' },
        retainedChecks: { [key]: checkedAt },
        outcomes: { [key]: 'failed' },
      }).holdings,
    ).toEqual([]);
  });
});
