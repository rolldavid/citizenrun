import { BJurisdictionSchema } from '@citizenrun/shared';
import { describe, it, expect } from 'vitest';
import { officeRef } from '../../bundle/testing/rows.ts';
import {
  directoryHolderOf,
  placeDirectoryRows,
  mergeRosterHolders,
} from '../../stages/s09-local.ts';
import {
  LANE_PCP,
  currentLaneLinks,
  lanePages,
  lanePeriod,
  laneReports,
  laneRows,
} from './or-lane.ts';

const day = '2026-12-21',
  key = LANE_PCP.key;
const item = (x: number, y: number, str: string) => ({ x, y, str, width: 10 });
const header = [
  item(38, 500, 'County: LANE'),
  item(100, 490, 'Democrat'),
  item(53, 470, 'Precinct :'),
  item(124, 470, '703'),
];
const row = (name: string, y: number, status = 'Elected', date = '5/19/2026') => [
  item(73, y, 'ignore-private-identifier'),
  item(133, y, name),
  item(429, y, 'ignore-contact-column'),
  item(595, y, status),
  item(595, y - 10, date),
];
const one = row('Quill, Avery', 440);
const two = row('Meadow, Casey', 400, 'Appointed', '8/20/2026');
const total = [item(199, 380, '2'), item(301, 380, 'Total Vacancies:')];
const pair = [...header, ...one, ...two, ...total];
const parsed = (items: typeof pair) => lanePages([items], 'democratic', day);
const approved = (items: typeof pair) => {
  const batch = parsed(items);
  if (!batch) throw Error('invalid fixture');
  return laneRows([batch]);
};

const unit = 'party:OR:41039:democratic',
  name = laneReports.democratic.unit,
  slug = 'example-office';
const district = 'precinct:OR:41039:703';
const ref = officeRef(slug, {
  jurisdiction_key: unit,
  jurisdiction_kind: 'party',
  district_key: district,
  office_type_id: 'party-precinct-committee',
  identity: unit + '|precinct-committeeperson|' + district,
  template_key: 'precinct-committeeperson',
  ramp: 'precinct',
  county_geoid: '41039',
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
        title: name + ' Precinct Committeeperson, Precinct 703',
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

describe('Lane County redacted month-end office lists', () => {
  it('requires the two official report links and refuses newer or duplicate files until reviewed', () => {
    const html = Object.values(laneReports)
      .map((r) => '<a href="' + r.url + '">' + r.label + '</a>')
      .join('');
    expect(currentLaneLinks(html)).toBe(true);
    for (const other of [
      html + html,
      html.replace('11.30.26', '12.31.26'),
      html.replace('Republican', 'Democratic'),
      html.replace('www.lanecounty.org', 'example.org'),
    ])
      expect(currentLaneLinks(other)).toBe(false);
  });
  it('checks primary capacities separately from listed counts and rejects incomplete groups', () => {
    expect(
      parsed([...header, ...one, item(199, 380, '3'), item(301, 380, 'Total Vacancies:')]),
    ).toBeNull();
    expect(parsed([...pair, item(100, 300, 'Republican')])).toBeNull();
    expect(parsed(pair.filter((a) => a.x !== 38))).toBeNull();
    expect(parsed(pair.map((a) => (a.str === '703' ? { ...a, str: '0703' } : a)))).toBeNull();
    expect(
      approved([...header, ...one, item(199, 380, '1'), item(301, 380, 'Total Vacancies:')]),
    ).toHaveLength(1);
    for (const other of [
      [],
      row('Quill, Avery J', 400),
      row('Vacant, Seat', 400),
      row('Meadow, Casey, Chair', 400),
      row('Meadow, Casey, Pat', 400),
      row('Meadow, Jr., III', 400),
      row('Other, Person', 400, 'Candidate'),
      row('Meadow, Casey', 400, 'Elected', '5/18/2026'),
      row('Meadow, Casey', 400, 'Appointed', '12/1/2026'),
      row('Meadow, Casey', 400, 'Appointed', '6/31/2026'),
      row('Meadow, Casey contact@example.org', 400),
    ])
      expect(approved([...header, ...one, ...other, ...total])).toEqual([]);
    for (const [printed, full, suffix] of [
      ['Meadow, Casey, Jr.', 'Casey Meadow, Jr.', 'jr'],
      ['Meadow, III, Casey', 'Casey Meadow, III', 'iii'],
      ['de los Santos, Maria ', 'Maria de los Santos', null],
    ] as const) {
      const got = approved([...header, ...one, ...row(printed, 400), ...total]);
      expect(got).toHaveLength(2);
      expect(got[1]?.holder).toMatchObject({ full, suffix });
      const saved = got.map((r) => directoryHolderOf(r)).filter((r) => r !== null);
      expect(placeDirectoryRows({ ...args, rows: saved }).holdings).toHaveLength(2);
    }
    const batch = parsed(pair);
    if (!batch) throw Error('invalid fixture');
    expect(lanePeriod('2027-04-01')).toBe(true);
    expect(lanePeriod('2028-06-20')).toBe(false);
    expect(laneRows([batch, batch])).toEqual([]);
  });
  it('keeps group identity across page breaks with a different column layout', () => {
    const second = [
      item(47, 500, 'County: LANE'),
      item(57, 470, 'Precinct :'),
      item(127, 470, '703'),
      item(137, 400, 'Meadow, Casey'),
      item(633, 400, 'Appointed'),
      item(633, 390, '8/20/2026'),
      item(203, 380, '2'),
      item(338, 380, 'Total Vacancies:'),
    ];
    const batch = lanePages([[...header, ...one], second], 'democratic', day);
    if (!batch) throw Error('invalid fixture');
    expect(laneRows([batch])).toHaveLength(2);
  });
  it('retains service facts without contact data or inferring a term date from election or appointment', () => {
    expect(rows).toHaveLength(2);
    expect(JSON.stringify(rows)).not.toContain('ignore-');
    expect(rows[1]).toMatchObject({
      seat: '703',
      roster_party: 'democratic',
      as_of: '2026-11-30',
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
      { ...args, refs: [{ ...ref, county_geoid: '41051' }] },
      {
        ...args,
        rows: rows.map((r) => ({ ...r, quote: r.quote.replace('8/20/2026', '8/20/2024') })),
      },
      { ...args, refs: [{ ...ref, ramp: 'county' as const }] },
      { ...args, refs: [{ ...ref, template_seats: 1 }] },
      { ...args, refs: [{ ...ref, district_key: 'tiger:vtd:4103900703' }] },
      { ...args, rows: rows.concat(rows) },
      { ...args, rows: rows.map((r) => ({ ...r, term_start: day })) },
      { ...args, rows: rows.map((r) => ({ ...r, as_of: day })) },
      { ...args, rows: rows.map((r) => ({ ...r, quote: 'wrong' })) },
      { ...args, rows: rows.map((r) => ({ ...r, roster_party: 'republican' as const })) },
    ])
      expect(placeDirectoryRows(bad).holdings).toEqual([]);
  });
});
