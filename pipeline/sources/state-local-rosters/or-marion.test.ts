import { BJurisdictionSchema } from '@citizenrun/shared';
import { describe, it, expect } from 'vitest';
import { officeRef } from '../../bundle/testing/rows.ts';
import {
  directoryHolderOf,
  placeDirectoryRows,
  mergeRosterHolders,
} from '../../stages/s09-local.ts';
import { MARION, marionCodes, marionCount, marionCode } from '../or-precincts.ts';
import {
  MARION_PCP,
  marionPage,
  marionRows,
  marionReports,
  currentMarionLinks,
  marionPeriod,
} from './or-marion.ts';
const day = '2026-12-21',
  key = MARION_PCP.key;
const item = (x: number, y: number, str: string) => ({ x, y, str, width: 10 });
const header = [
  "Marion County Clerk's Office",
  'Elections Division',
  'Democratic Party PCP List',
  '9/8/2026',
  'First Name',
  'Last Name',
  'Precinct',
  'Party',
].map((s, i) => item(i, 727, s));
const one = [
  item(20, 713, 'Jamie'),
  item(78, 713, 'Example'),
  item(181, 713, '311 DEM'),
  item(248, 713, 'ignore-contacts'),
];
const two = [item(20, 699, 'Alex'), item(78, 699, 'Sample'), item(181, 699, '311 DEM')];
const pair = [...header, ...one, ...two];
const demo = marionPage(pair, 'democratic') ?? [];
const approved = (d: typeof demo) => marionRows({ democratic: d, republican: [] }, day);
const unit = 'party:OR:41047:democratic',
  name = marionReports.democratic.unit,
  slug = 'example-office';
const district = 'precinct:OR:41047:311';
const ref = officeRef(slug, {
  jurisdiction_key: unit,
  jurisdiction_kind: 'party',
  district_key: district,
  office_type_id: 'party-precinct-committee',
  identity: unit + '|precinct-committeeperson|' + district,
  template_key: 'precinct-committeeperson',
  ramp: 'precinct',
  county_geoid: '41047',
  party: 'democratic',
  party_selection: 'primary_ballot',
  partisan: true,
  seats: 2,
  template_seats: 2,
  schedule: 'or_party_primary',
  track_set: 'or_party_precinct_committee',
});
const rows = approved(demo).map((r) => {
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
        title: name + ' Precinct Committeeperson, Precinct 311',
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

describe('Marion County PCPs', () => {
  it('separates map identity and verified seat evidence', () => {
    expect(marionCodes).toHaveLength(118);
    expect(marionCodes.filter((c) => marionCount(c) !== null)).toHaveLength(87);
    expect(marionCodes.reduce((n, c) => n + (marionCount(c) ?? 0), 0)).toBe(772);
    expect(marionCode(MARION.prefix + '716')).toBe('716');
    expect(marionCode(MARION.prefix + '694')).toBeNull();
    expect(marionCode('precinct:OR:41039:311')).toBeNull();
    for (const code of ['716', '694', '313', '322', '0311']) expect(marionCount(code)).toBeNull();
  });
  it('requires the operative calculation and the same records in the membership section', () => {
    const html =
      '<h4>PCP Calculation Report:</h4><p><a href="' +
      new URL(MARION.allocation).pathname +
      '">Precinct Committee Person Calculation Report</a></p><h4>PCP Member Listings by Party:</h4>' +
      Object.values(marionReports)
        .map((f) => '<p><a href="' + new URL(f.url).pathname + '">' + f.link + '</a></p>')
        .join('') +
      '<h4>PCP Candidacy Filing Forms:</h4>';
    expect(currentMarionLinks(html)).toBe(true);
    for (const bad of [
      html + html,
      html.replace('Member Listings', 'Candidate Listings'),
      html.replace('09-18', '09-19'),
      html.replace('202026', '202028'),
    ])
      expect(currentMarionLinks(bad)).toBe(false);
  });
  it('excludes ambiguous identities, clashing lines, expired proof, disputed fields and excess seats', () => {
    expect(marionPage(pair, 'republican')).toBeNull();
    expect(marionPage([...pair, item(181, 713, '311 DEM')], 'democratic')).toBeNull();
    expect(marionPage([...header, ...one, item(181, 690, '311 REP')], 'democratic')).toBeNull();
    expect(marionPage(pair.slice(1), 'democratic')).toBeNull();
    expect(marionPeriod('2027-04-01')).toBe(true);
    expect(marionPeriod('2028-06-20')).toBe(false);
    expect(approved([...demo, ...demo])).toEqual([]);
    expect(approved([...demo, { code: '311', first: 'Lynn', last: 'Meadow', tag: 'DEM' }])).toEqual(
      [],
    );
    expect(
      approved([...demo.slice(0, 1), { code: '311', first: 'Vacant', last: 'Seat', tag: 'DEM' }]),
    ).toEqual([]);
    expect(approved([...demo, ...demo.map((d) => ({ ...d, code: '310' }))])).toEqual([]);
    expect(approved(demo.map((d) => ({ ...d, code: '716' })))).toEqual([]);
    const r = { first: 'Gale', last: 'Hill', tag: 'Rep', code: '311' };
    expect(marionRows({ democratic: [], republican: [r] }, day)[0]?.asOf).toBe('2026-09-18');
    expect(approved([r])).toEqual([]);
    const padded = marionPage(
      [
        ...header,
        item(20, 713, '  Jamie  '),
        item(78, 713, ' de los Santos '),
        item(181, 713, '311 DEM'),
      ],
      'democratic',
    );
    expect(approved(padded ?? [])).toMatchObject([
      { holder: { full: 'Jamie de los Santos' }, seat: '311' },
    ]);
  });
  it('retains service facts without contact data or inferring a term date from election or appointment', () => {
    expect(rows).toHaveLength(2);
    expect(JSON.stringify(rows)).not.toContain('ignore-');
    expect(rows[1]).toMatchObject({
      seat: '311',
      roster_party: 'democratic',
      as_of: '2026-09-08',
      quote: expect.stringContaining('9/8/2026'),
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
        rows: rows.map((r) => ({ ...r, quote: r.quote.replace('9/8/2026', '9/18/2026') })),
      },
      { ...args, refs: [{ ...ref, ramp: 'county' as const }] },
      { ...args, refs: [{ ...ref, template_seats: 1 }] },
      { ...args, refs: [{ ...ref, district_key: 'tiger:vtd:4104700311' }] },
      { ...args, rows: rows.concat(rows) },
      { ...args, rows: rows.map((r) => ({ ...r, term_start: day })) },
      { ...args, rows: rows.map((r) => ({ ...r, as_of: day })) },
      { ...args, rows: rows.map((r) => ({ ...r, quote: 'wrong' })) },
      { ...args, rows: rows.map((r) => ({ ...r, roster_party: 'republican' as const })) },
    ])
      expect(placeDirectoryRows(bad).holdings).toEqual([]);
  });
});
