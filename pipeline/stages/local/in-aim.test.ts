import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { harness } from '../../crawlers/discover.fixtures.ts';
import { aimPage, aimRows, IN_AIM, readInAim } from '../../sources/state-local-rosters/in-aim.ts';
import { directoryHolderOf, mergeRosterHolders, placeDirectoryRows } from '../s09-local.ts';
import { StoredDirectoriesSchema } from './state.ts';
import { aimSeats } from './in-aim.ts';

const day = '2026-12-21',
  at = day + 'T16:00:00.000Z',
  now = new Date(at);
const stamp = 'Mon, 21 Dec 2026 06:30:25 GMT';
const { key } = IN_AIM;
const labels =
  'Municipality|Population|County|Class|Website|Phone|Mayor:|Clerk:|Controller:|Town/City Manager:|Clerk/Treasurer:|Council Members:';
const html =
  '<table id="partners"><tr><th>' +
  labels.split('|').join('</th><th>') +
  '</th></tr></table><script>{"url":"/wp-content/uploads/e3_aim_helper/directory.json","fields":[{"data":"Mayor"},{"data":"CityClerk"},{"data":"ClerkTreas"}]}</script>';
const town = {
  Name: 'Example',
  Class: 'Town',
  County: 'Fixture',
  State: 'IN',
  StreetState: 'null',
  MemberDescription: 'Municipal Membership',
  MemberExpiration: '6/30/2027',
  Mayor: 'null',
  CityClerk: 'null',
  ClerkTreas: 'Jamie Sample, IAMC',
  Phone: 'private@example.org',
  Manager: 'Casey Unrelated',
};
const city = {
  ...town,
  Name: 'Sample',
  Class: '2nd',
  CityClerk: 'Alex Example',
  ClerkTreas: 'null',
  Mayor: 'Jordan Fixture',
};
const data = [town, city];
const parse = (rows = data) => aimRows(JSON.stringify(rows), stamp, now);
const county = jurisdiction('census:909080', {
  name: 'Fixture County',
  kind: 'county',
  state: 'IN',
  census_active: true,
});
const countyRef = officeRef('in-fixture', {
  jurisdiction_kind: 'county',
  jurisdiction_key: county.source_key,
  county_geoid: '18001',
  district_key: 'tiger:county:18001',
});
const units = [
  county,
  jurisdiction('census:909081', {
    name: 'Example town',
    kind: 'city',
    state: 'IN',
    census_active: true,
  }),
  jurisdiction('census:909082', {
    name: 'Sample city',
    kind: 'city',
    state: 'IN',
    census_active: true,
  }),
];
const positions = ['town-clerk-treasurer', 'city-clerk', 'city-mayor'].map((template, i) => {
  const unit = units[i === 0 ? 1 : 2];
  if (!unit) throw new Error('Missing fixture unit');
  const o = office('in-test-' + template, {
    jurisdiction_key: unit.source_key,
    district_key: i === 0 ? 'tiger:place:1800001' : 'tiger:place:1800002',
    office_type_id: i === 2 ? 'mayor' : 'city-officer',
    partisan: true,
    title:
      unit.name +
      ' ' +
      (i === 0 ? 'Clerk-Treasurer' : i === 1 ? 'Clerk or Clerk-Treasurer' : 'Mayor'),
  });
  const r = officeRef(o.slug, {
    template_key: template,
    office_type_id: o.office_type_id,
    jurisdiction_key: unit.source_key,
    jurisdiction_kind: 'city',
    county_geoid: '18001',
    district_key: o.district_key,
    partisan: true,
    schedule: i === 0 ? 'in_muni_town' : 'in_muni_municipal',
    track_set: i === 0 ? 'in_muni_town_partisan' : 'in_muni_partisan',
    template_seats: 1,
  });
  return { o, r };
});
const refs = [countyRef, ...positions.map((x) => x.r)];
const records = new Map(positions.map(({ o }) => [o.slug, o]));

function fixture() {
  const rows =
    parse()
      ?.map(directoryHolderOf)
      .filter((r) => r !== null) ?? [];
  const payload = StoredDirectoriesSchema.parse({
    rows,
    outcomes: { [key]: 'ok' },
    attempted_at: { [key]: at },
  });
  return {
    read: { state: 'IN', source: 'directories' as const, read_on: day, read_at: at, payload },
    now,
    units,
    records,
    refs,
    blocked: new Set<string>(),
  };
}

describe('Indiana municipal directory', () => {
  it('uses the published table and its same-host transient data, without contacts', async () => {
    const { ctx } = harness({}, now);
    const urls: string[] = [];
    const answer = await readInAim({
      ...ctx,
      fetcher: {
        ...ctx.fetcher,
        async stream(req, consume) {
          urls.push(req.url);
          expect(req.transientStream).toBe(true);
          expect(req.followRedirect?.('https://other.test/')).toBe(false);
          const bytes = Buffer.from(req.url === IN_AIM.url ? html : JSON.stringify(data));
          await consume(Readable.from([bytes]), {
            status: 200,
            contentType: req.url === IN_AIM.url ? 'text/html' : 'application/json',
            etag: null,
            lastModified: stamp,
            contentRange: null,
            contentLength: bytes.length,
          });
          return {
            kind: 'streamed',
            bytes: bytes.length,
            status: 200,
            finalUrl: req.url,
            aborted: false,
          };
        },
      },
    });
    expect(urls).toEqual([IN_AIM.url, IN_AIM.file]);
    expect(answer.kind).toBe('ok');
    expect(JSON.stringify(answer)).not.toMatch(/@|Unrelated|Membership|2027/);
    for (const old of ['directory.json', 'Clerk/Treasurer:', 'CityClerk'])
      expect(aimPage(html.replace(old, 'changed'))).toBe(false);
  });
  it('rejects stale, malformed, changed and future exports', () => {
    for (const date of [null, '', 'Sat, 19 Dec 2026 06:30:25 GMT', 'Mon, 21 Dec 2026 20:00:00 GMT'])
      expect(aimRows(JSON.stringify(data), date, now)).toBeNull();
    for (const text of ['invalid', '{}', '[{}]']) expect(aimRows(text, stamp, now)).toBeNull();
  });
  it('retains only unambiguous current municipal officer names', () => {
    expect(parse()?.map((r) => r.holder?.full)).toEqual([
      'Jamie Sample',
      'Jordan Fixture',
      'Alex Example',
    ]);
    expect(
      parse([{ ...city, Class: '3rd', CityClerk: 'null', ClerkTreas: 'New Sample' }]),
    ).toHaveLength(2);
    for (const patch of [
      { MemberExpiration: '6/30/2026' },
      { MemberDescription: 'Associate' },
      { Class: '1st' },
      { StreetState: 'OH' },
      { Mayor: 'Jordan Fixture' },
      { CityClerk: 'Jamie Sample' },
      { ClerkTreas: 'Acting Clerk' },
      { ClerkTreas: 'Vacant Seat' },
      { ClerkTreas: 'Jamie Sample, Retired' },
      { ClerkTreas: 'Jamie Sample-Elect' },
      { ClerkTreas: 'private@example.org' },
    ])
      expect(parse([{ ...town, ...patch }])).toEqual([]);
    expect(parse([town, { ...town, ClerkTreas: 'New Example' }])).toEqual([]);
    expect(parse([town, { ...city, CityClerk: 'Jamie Sample' }])).toHaveLength(1);
    const variants = parse([
      { ...town, Name: "O'Neal", County: 'St. Joseph', ClerkTreas: 'Riley Test, JR.' },
      {
        ...city,
        Name: 'Mt. Vernon',
        County: 'Dekalb',
        Mayor: 'Morgan Sample, V',
        CityClerk: 'null',
      },
    ]);
    expect(variants?.map((r) => [r.unit.name, r.holder?.full, r.holder?.suffix])).toEqual([
      ["O'Neal", 'Riley Test, JR.', 'jr'],
      ['Mt. Vernon', 'Morgan Sample, V', 'v'],
    ]);
  });
  it('normalizes St./Mt./case/punctuation unit keys while failing closed on collisions', () => {
    const stCounty = jurisdiction('census:909090', {
      name: 'Saint Joseph County',
      kind: 'county',
      state: 'IN',
      census_active: true,
    });
    const stCountyRef = officeRef('in-st-joseph', {
      jurisdiction_kind: 'county',
      jurisdiction_key: stCounty.source_key,
      county_geoid: '18141',
      district_key: 'tiger:county:18141',
    });
    const stTown = jurisdiction('census:909091', {
      name: 'Saint John town',
      kind: 'city',
      state: 'IN',
      census_active: true,
    });
    const stOffice = office('in-st-john-clerk', {
      jurisdiction_key: stTown.source_key,
      district_key: 'tiger:place:1866888',
      office_type_id: 'city-officer',
      partisan: true,
      title: 'Saint John town Clerk-Treasurer',
    });
    const stRef = officeRef(stOffice.slug, {
      template_key: 'town-clerk-treasurer',
      office_type_id: stOffice.office_type_id,
      jurisdiction_key: stTown.source_key,
      jurisdiction_kind: 'city',
      county_geoid: '18141',
      district_key: stOffice.district_key,
      partisan: true,
      schedule: 'in_muni_town',
      track_set: 'in_muni_town_partisan',
      template_seats: 1,
    });
    const rows =
      parse([{ ...town, Name: 'St. John', County: 'St. Joseph', ClerkTreas: 'Jamie Sample, Jr.' }])
        ?.map(directoryHolderOf)
        .filter((r) => r !== null) ?? [];
    const payload = StoredDirectoriesSchema.parse({
      rows,
      outcomes: { [key]: 'ok' },
      attempted_at: { [key]: at },
    });
    const input = {
      read: { state: 'IN', source: 'directories' as const, read_on: day, read_at: at, payload },
      now,
      units: [stCounty, stTown],
      records: new Map([[stOffice.slug, stOffice]]),
      refs: [stCountyRef, stRef],
      blocked: new Set<string>(),
    };
    expect(aimSeats(input)).toHaveLength(1);
    const collideUnit = { ...stTown, source_key: 'census:909092', name: 'St. John town' };
    const collideRef = {
      ...stRef,
      slug: 'in-st-john-collide',
      jurisdiction_key: collideUnit.source_key,
    };
    expect(
      aimSeats({
        ...input,
        units: [stCounty, stTown, collideUnit],
        refs: [stCountyRef, stRef, collideRef],
      }),
    ).toEqual([]);
  });
  it('supplements exact one-seat roles once without inferring dates or party', () => {
    const input = fixture(),
      holdings = aimSeats(input);
    expect(holdings).toHaveLength(3);
    expect(
      holdings.every(
        (h) =>
          h.since === null &&
          h.termEnd === null &&
          h.proof.checked_at === at &&
          h.proof.confidence === 'medium',
      ),
    ).toBe(true);
    expect(
      placeDirectoryRows({
        rows: input.read.payload.rows,
        units,
        offices: [],
        checkedAt: at,
        today: day,
      }).holdings,
    ).toEqual([]);
    const args = {
      people: [],
      officeholders: [],
      holdings,
      seats: new Map(refs.map((r) => [r.slug, r.seats])),
      derived: [],
      vacancies: [],
    };
    const first = mergeRosterHolders(args);
    expect(first.officeholders).toHaveLength(3);
    expect(
      mergeRosterHolders({ ...args, people: first.people, officeholders: first.officeholders })
        .counts['roster_new'],
    ).toBe(0);
    expect(aimSeats({ ...input, blocked: new Set(holdings.map((h) => h.officeKey)) })).toEqual([]);
  });
  it('fails closed on county, capacity, title, duplicate, timing or stored-proof conflicts', () => {
    const input = fixture();
    if (!positions[0]) throw new Error('Missing fixture position');
    const { o, r } = positions[0];
    for (const patch of [
      { county_geoid: '18005' },
      { seats: 2 },
      { district_key: 'tiger:place:1700001' },
      { template_key: 'city-clerk' },
      { schedule: 'in_county_general' },
    ])
      expect(aimSeats({ ...input, refs: [countyRef, { ...r, ...patch }] })).toEqual([]);
    expect(aimSeats({ ...input, refs: [countyRef, r, r] })).toEqual([]);
    expect(
      aimSeats({ ...input, records: new Map([[o.slug, { ...o, title: 'Example Mayor' }]]) }),
    ).toEqual([]);
    for (const date of ['2026-12-20', '2026-12-29', '2027-01-01'])
      expect(aimSeats({ ...input, now: new Date(date) })).toEqual([]);
    const { read } = input;
    for (const payload of [
      {
        ...read.payload,
        rows: read.payload.rows.map((r) => ({ ...r, quote: r.quote + ' changed' })),
      },
      { ...read.payload, rows: read.payload.rows.map((r) => ({ ...r, term_end: '2027' })) },
      { ...read.payload, rows: [...read.payload.rows, ...read.payload.rows] },
      { ...read.payload, outcomes: { [key]: 'failed' as const } },
    ])
      expect(aimSeats({ ...input, read: { ...read, payload } })).toEqual([]);
  });
});
