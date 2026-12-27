import { s09Context, scriptFetcher } from '../../__fixtures__/s09/zz-s09.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { writeStageOutput } from '../../testing/filings.ts';
import { BJurisdictionSchema } from '@citizenrun/shared';
import { describe, it, expect } from 'vitest';
import { officeRef } from '../../bundle/testing/rows.ts';
import {
  directoryHolderOf,
  directoryParties,
  placeDirectoryRows,
  mergeRosterHolders,
} from '../../stages/s09-local.ts';
import {
  MULTNOMAH_PCP,
  currentMultnomahLinks,
  multnomahPages,
  multnomahPeriod,
  multnomahReports,
  multnomahRows,
} from './or-multnomah.ts';

const day = '2026-12-21',
  key = MULTNOMAH_PCP.key;
const item = (x: number, y: number, str: string) => ({ x, y, str, width: 10 });
const header = [
  item(42, 500, 'County: MULTNOMAH'),
  item(100, 490, 'Democrat'),
  item(118, 470, '3305'),
];
const row = (name: string, y: number, status = 'Elected', date = '5/19/2026') => [
  item(73, y, 'ignore-private-identifier'),
  item(127, y, name),
  item(429, y, 'ignore-contact-column'),
  item(685, y, status),
  item(685, y - 10, date),
];
const one = row('Quill, Avery', 440);
const two = row('Meadow, Casey', 400, 'Appointed', '8/20/2026');
const total = [item(194, 380, '2'), item(428, 380, '0')];
const pair = [...header, ...one, ...two, ...total];
const parsed = (items: typeof pair) => multnomahPages([items], 'democratic', day);
const approved = (items: typeof pair) => {
  const batch = parsed(items);
  if (!batch) throw Error('invalid fixture');
  return multnomahRows([batch]);
};

const unit = 'party:OR:41051:democratic',
  name = multnomahReports.democratic.unit,
  slug = 'example-office';
const district = 'precinct:OR:41051:3305';
const ref = officeRef(slug, {
  jurisdiction_key: unit,
  jurisdiction_kind: 'party',
  district_key: district,
  office_type_id: 'party-precinct-committee',
  identity: unit + '|precinct-committeeperson|' + district,
  template_key: 'precinct-committeeperson',
  ramp: 'precinct',
  county_geoid: '41051',
  party: 'democratic',
  party_selection: 'primary_ballot',
  partisan: true,
  seats: 2,
  template_seats: 2,
  schedule: 'or_party_primary',
  track_set: 'or_party_precinct_committee',
});
const rows = approved(pair).map((r) => {
  const saved = directoryHolderOf(r);
  if (!saved) throw Error('invalid stored fixture');
  return saved;
});
const args = {
  refs: [ref],
  rows,
  today: day,
  checkedAt: day + 'T11:00:00.000Z',
  outcomes: { [key]: 'ok' },
  offices: [
    { slug, seats: 2, officeTypeId: ref.office_type_id, jurisdictionKey: unit, label: null },
  ],
  records: new Map([
    [
      slug,
      {
        title: name + ' Precinct Committeeperson, Precinct 3305',
        partisan: true,
        placeholder: false,
        district_key: district,
      },
    ],
  ]),
  units: [
    BJurisdictionSchema.parse({
      source_key: unit,
      name,
      kind: 'party',
      state: 'OR',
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
};

describe('Multnomah elected and appointed precinct members', () => {
  it('accepts only the live current listing and both reviewed appointment reports', () => {
    const html =
      '<h3>Precinct Committeeperson List</h3><p>2026-2028 (elected and appointed) - updated as appointments occur</p><ul>' +
      Object.entries(multnomahReports)
        .map(
          ([p, f]) =>
            '<li><a href="' +
            f.url +
            '">Precinct Committeeperson report - ' +
            (p === 'democratic' ? 'Democratic' : 'Republican') +
            ' Party - updated 11-17-2026.pdf</a></li>',
        )
        .join('') +
      '</ul>';
    expect(currentMultnomahLinks(html)).toBe(true);
    for (const other of [
      html + html,
      html.replace('2026-2028', '2024-2026'),
      html.replace('List', 'Filings'),
      html.replace('multco.us', 'other.example'),
      html.replace('11-17-2026', '12-20-2026'),
      html.replace('appointments occur', 'results arrive'),
    ])
      expect(currentMultnomahLinks(other)).toBe(false);
  });
  it('requires a recognized county, party and allocation. Rejects incomplete or ambiguous groups', () => {
    expect(parsed([...header, ...one, ...total, item(100, 300, 'Republican')])).toBeNull();
    expect(parsed(pair.filter((a) => a.x !== 42))).toBeNull();
    expect(parsed([...header, ...one, item(194, 300, '1'), item(428, 300, '2')])).toBeNull();
    for (const other of [
      [],
      row('Quill, Avery J', 400),
      row('Vacant, Seat', 400),
      row('Meadow, Casey, Chair', 400),
      row('Meadow, Casey, Pat', 400),
      row('Meadow, Jr., III', 400),
      row('Meadow, Casey', 400, 'Candidate'),
      row('Meadow, Casey', 400, 'Elected', '5/19/2024'),
      row('Meadow, Casey', 400, 'Appointed', '12/31/2026'),
      row('Meadow, Casey', 400, 'Elected', '6/31/2026'),
      row('Meadow, Casey contact@example.org', 400),
    ])
      expect(approved([...header, ...one, ...other, ...total])).toEqual([]);
    for (const [printed, full, suffix] of [
      ['Meadow, Casey, Jr.', 'Casey Meadow, Jr.', 'jr'],
      ['Meadow, III, Casey', 'Casey Meadow, III', 'iii'],
      ['de las Casas, Elena ', 'Elena de las Casas', null],
    ] as const) {
      const got = approved([...header, ...one, ...row(printed, 400), ...total]);
      expect(got).toHaveLength(2);
      expect(got[1]?.holder).toMatchObject({ full, suffix });
      const saved = got.map((r) => directoryHolderOf(r)).filter((r) => r !== null);
      expect(placeDirectoryRows({ ...args, rows: saved }).holdings).toHaveLength(2);
    }
    expect(multnomahPeriod('2027-04-01')).toBe(true);
    expect(multnomahPeriod('2028-06-20')).toBe(false);
    expect(approved(pair.map((a) => (a.x === 118 ? { ...a, str: '4106' } : a)))).toEqual([]);
  });
  it('retains service facts without contact data or inferring a term date from election or appointment', () => {
    expect(rows).toHaveLength(2);
    expect(JSON.stringify(rows)).not.toContain('ignore-');
    expect(rows[1]).toMatchObject({
      seat: '3305',
      roster_party: 'democratic',
      as_of: '2026-11-17',
      quote: expect.stringContaining('Appointed'),
    });
    const { holdings } = placeDirectoryRows(args);
    expect(holdings).toHaveLength(2);
    const merged = mergeRosterHolders({
      holdings,
      people: [],
      officeholders: [],
      derived: [],
      seats: new Map([[slug, 2]]),
    });
    expect(merged.people.map((p) => p.party)).toEqual(['democratic', 'democratic']);
    for (const h of merged.officeholders)
      expect(h).toMatchObject({ office_key: slug, since: null, term_end: null });
  });
  it('rechecks the precise active key, quota, party, timestamps and member proof at placement', () => {
    expect(placeDirectoryRows({ ...args, today: '2026-12-29' }).holdings).toHaveLength(2);
    for (const bad of [
      { ...args, outcomes: { [key]: 'refused' } },
      { ...args, refs: [ref, ref] },
      { ...args, refs: [{ ...ref, ramp: 'county' as const }] },
      { ...args, refs: [{ ...ref, template_seats: 1 }] },
      { ...args, refs: [{ ...ref, district_key: 'tiger:vtd:41051003305' }] },
      { ...args, rows: rows.concat(rows) },
      { ...args, rows: rows.map((r) => ({ ...r, term_start: day })) },
      { ...args, rows: rows.map((r) => ({ ...r, as_of: day })) },
      { ...args, rows: rows.map((r) => ({ ...r, quote: 'wrong' })) },
      { ...args, rows: rows.map((r) => ({ ...r, roster_party: 'republican' as const })) },
    ])
      expect(placeDirectoryRows(bad).holdings).toEqual([]);
  });

  it('retains prior good rows with original check day up to 60 days on failed, format, or not_found reads', () => {
    const later = '2027-02-19'; // 60 days after 2026-12-21
    for (const outcome of ['failed', 'format', 'not_found'] as const) {
      const { holdings } = placeDirectoryRows({
        ...args,
        today: later,
        checkedAt: later + 'T11:00:00.000Z',
        attemptedAt: { [key]: later + 'T11:00:00.000Z' },
        retainedChecks: { [key]: args.checkedAt },
        outcomes: { [key]: outcome },
      });
      expect(holdings, outcome).toHaveLength(2);
      for (const h of holdings) {
        expect(h.carried, outcome).toBe(true);
        expect(h.proof.checked_at, outcome).toBe(args.checkedAt);
      }
    }
    expect(
      placeDirectoryRows({
        ...args,
        today: '2028-06-20',
        checkedAt: '2028-06-20T11:00:00.000Z',
        attemptedAt: { [key]: '2028-06-20T11:00:00.000Z' },
        retainedChecks: { [key]: args.checkedAt },
        outcomes: { [key]: 'failed' },
      }).holdings,
    ).toEqual([]);
  });
});

it('joins the actual expansion party units before placing a current county directory', async () => {
  const bucket = createMemoryBucket();
  const ctx = s09Context(
    bucket,
    scriptFetcher(bucket, () => undefined),
    {
      now: args.checkedAt,
      runId: 'zz-party-load',
    },
  );
  const party = args.units[0];
  if (!party) throw Error('missing fixture party');
  await writeStageOutput(bucket, 's04-expand', 'OR', {
    jurisdictions: [
      party,
      { ...party, kind: 'county', source_key: 'county:or' },
      { ...party, state: 'WA', source_key: 'other-state' },
    ],
  });
  expect(await directoryParties(ctx, 'OR', [])).toEqual([]);
  const units = await directoryParties(ctx, 'OR', args.refs);
  expect(units).toEqual(args.units);
  expect(placeDirectoryRows({ ...args, units }).holdings).toHaveLength(2);
});
