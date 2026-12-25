import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { harness } from '../../crawlers/discover.fixtures.ts';
import {
  aimPage,
  aimPeriod,
  aimRows,
  buildLtapCouncilIndex,
  IN_AIM,
  IN_COUNTIES,
  IN_LTAP,
  inCountyName,
  isLtapCouncilTitle,
  parseLtapResponse,
  readInAim,
  splitCouncilmembers,
} from '../../sources/state-local-rosters/in-aim.ts';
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
    expect(aimSeats({ ...input, now: new Date('2026-12-20') })).toEqual([]);
    // Past day 7 stays preserved within the active period (including past Jan 1 for 4-year municipal terms).
    expect(aimSeats({ ...input, now: new Date('2026-12-29') }).length).toBeGreaterThan(0);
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

  it('matches four-year template terms, skips only duplicated rows, and runs through 2027 while holding 2026-voting municipalities', () => {
    const input = fixture();
    const fourYearRefs = input.refs.map((r) =>
      r.jurisdiction_kind === 'city' ? { ...r, term_years: 4 } : r,
    );
    const fourYearRecords = new Map(
      [...input.records].map(([slug, o]) => [slug, { ...o, term_years: 4 }]),
    );
    expect(aimSeats({ ...input, refs: fourYearRefs, records: fourYearRecords })).toHaveLength(3);

    const mismatchedRecords = new Map(
      [...fourYearRecords].map(([slug, o]) => [
        slug,
        slug === 'in-test-city-mayor' ? { ...o, term_years: 2 } : o,
      ]),
    );
    expect(aimSeats({ ...input, refs: fourYearRefs, records: mismatchedRecords })).toHaveLength(2);

    // Duplicating only one officer row skips that row without wiping the remaining valid officers.
    const firstRow = input.read.payload.rows[0];
    if (firstRow === undefined) throw new Error('Expected row');
    const dupOne = [firstRow, ...input.read.payload.rows];
    const partial = aimSeats({
      ...input,
      refs: fourYearRefs,
      records: fourYearRecords,
      read: { ...input.read, payload: { ...input.read.payload, rows: dupOne } },
    });
    expect(partial.map((h) => h.officeKey)).toEqual(['in-test-city-mayor', 'in-test-city-clerk']);

    // Period runs through 2027-12-31 and stops on 2028-01-01.
    expect(aimPeriod('2027-01-15')).toBe(true);
    expect(aimPeriod('2027-12-31')).toBe(true);
    expect(aimPeriod('2028-01-01')).toBe(false);

    const day2027 = '2027-01-15';
    const at2027 = day2027 + 'T16:00:00.000Z';
    const now2027 = new Date(at2027);
    const stamp2027 = 'Fri, 15 Jan 2027 06:30:25 GMT';
    const rows2027 = aimRows(
      JSON.stringify([
        town,
        city,
        { ...town, Name: 'Huntertown', ClerkTreas: 'Taylor Ballot' },
        {
          ...city,
          Name: 'Attica',
          Mayor: 'Chris Fountain',
          CityClerk: 'null',
          Class: '3rd',
          ClerkTreas: 'Pat Fountain',
        },
        {
          ...city,
          Name: 'Covington',
          Mayor: 'Drew Fountain',
          CityClerk: 'null',
          Class: '3rd',
          ClerkTreas: 'Sam Fountain',
        },
        { ...town, Name: 'Nonmember', MemberExpiration: '6/30/2013', ClerkTreas: 'Old Official' },
      ]),
      stamp2027,
      now2027,
    );
    // 2026-voting Huntertown, Attica, Covington and 2013 non-member are excluded; 2027-voting places stay live.
    expect(rows2027?.map((r) => [r.unit.name, r.officeTitle])).toEqual([
      ['Example', 'Clerk/Treasurer'],
      ['Sample', 'Mayor'],
      ['Sample', 'Clerk'],
    ]);
    const heldRows = rows2027?.map(directoryHolderOf).filter((r) => r !== null) ?? [];
    const payload2027 = StoredDirectoriesSchema.parse({
      rows: heldRows,
      outcomes: { [key]: 'ok' },
      attempted_at: { [key]: at2027 },
    });
    expect(
      aimSeats({
        ...input,
        refs: fourYearRefs,
        records: fourYearRecords,
        now: now2027,
        read: {
          state: 'IN',
          source: 'directories',
          read_on: day2027,
          read_at: at2027,
          payload: payload2027,
        },
      }),
    ).toHaveLength(3);
  });

  it('cross-checks AIM Councilmembers with Purdue LTAP, drops contacts, holds 2026 towns, and places councils', async () => {
    expect(splitCouncilmembers('Alice Smith, Bob Jones, Jr., Carol Lee, III')).toEqual([
      'Alice Smith',
      'Bob Jones, Jr.',
      'Carol Lee, III',
    ]);
    expect(isLtapCouncilTitle('Town Coincil Member')).toBe(true);
    expect(isLtapCouncilTitle('City Councel President')).toBe(true);
    expect(isLtapCouncilTitle('Clerk-Treasurer')).toBe(false);
    expect(isLtapCouncilTitle('Street Superintendent')).toBe(false);

    const ltapTownJson = JSON.stringify({
      recordsTotal: 4,
      recordsFiltered: 4,
      data: [
        {
          fullName: 'Robin Carter',
          title: 'Town Coincil Member',
          agencyName: 'Town of Example',
          countyName: 'Fixture County',
          email: 'robin@example.org',
          phone: '555-0101',
          address: '100 Main St',
        },
        {
          firstName: 'Dana',
          lastName: 'Miller',
          title: 'Town Board Member',
          agencyName: 'Example',
          countyName: 'Fixture',
          email: 'dana@example.org',
        },
        {
          fullName: 'Chris Held',
          title: 'Town Council',
          agencyName: 'Town of Avon',
          countyName: 'Fixture County',
        },
        {
          fullName: 'Only Staff',
          title: 'Clerk-Treasurer',
          agencyName: 'Town of Example',
          countyName: 'Fixture County',
        },
      ],
    });
    const ltapCityJson = JSON.stringify({
      recordsTotal: 2,
      recordsFiltered: 2,
      data: [
        {
          fullName: 'Morgan Reid, Jr.',
          title: 'Common Council Member',
          agencyName: 'City of Sample',
          countyName: 'Fixture County',
          phone: '555-0199',
        },
        {
          fullName: 'Casey Stone',
          title: 'City Council',
          agencyName: 'City of Sample',
          countyName: 'Fixture County',
        },
      ],
    });

    const parsedTowns = parseLtapResponse(ltapTownJson, 'town');
    const parsedCities = parseLtapResponse(ltapCityJson, 'city');
    expect(parsedTowns?.entries).toHaveLength(3);
    expect(parsedCities?.entries).toHaveLength(2);
    expect(JSON.stringify(parsedTowns)).not.toMatch(/@|555-|Main St/);
    expect(JSON.stringify(parsedCities)).not.toMatch(/555-/);

    const aimWithCouncils = [
      {
        ...town,
        Councilmembers: 'Robin Carter, Dana Miller, Unconfirmed Person',
      },
      {
        ...city,
        Councilmembers: 'Morgan Reid, Jr., Casey Stone, Single List Only',
      },
      {
        ...town,
        Name: 'Avon',
        ClerkTreas: 'null',
        Councilmembers: 'Chris Held',
      },
    ];
    const index = buildLtapCouncilIndex([
      ...(parsedTowns?.entries ?? []),
      ...(parsedCities?.entries ?? []),
    ]);
    const rows = aimRows(JSON.stringify(aimWithCouncils), stamp, now, index);
    const councilRows = rows?.filter((r) => r.officeTitle === 'Councilmember') ?? [];
    // Only AIM+LTAP agreed names in 2027-voting municipalities survive; 2026-voting Avon and single-list names are held.
    expect(councilRows.map((r) => [r.unit.name, r.bodyName, r.holder?.full])).toEqual([
      ['Example', 'Town Council', 'Robin Carter'],
      ['Example', 'Town Council', 'Dana Miller'],
      ['Sample', 'Common Council', 'Morgan Reid, Jr.'],
      ['Sample', 'Common Council', 'Casey Stone'],
    ]);

    // End-to-end readInAim fetches AIM + LTAP when Councilmembers are present and leaks zero contact info.
    const { ctx } = harness({}, now);
    const seenRequests: { url: string; method: string | undefined }[] = [];
    const readRes = await readInAim({
      ...ctx,
      fetcher: {
        ...ctx.fetcher,
        async stream(req, consume) {
          seenRequests.push({ url: req.url, method: req.method });
          let bodyText = '';
          if (req.url === IN_AIM.url) bodyText = html;
          else if (req.url === IN_AIM.file) bodyText = JSON.stringify(aimWithCouncils);
          else if (req.url === IN_LTAP.url) {
            const parsedReq = JSON.parse(Buffer.from(req.body ?? []).toString('utf8')) as {
              agencyTypeId: number;
            };
            bodyText = parsedReq.agencyTypeId === 1 ? ltapTownJson : ltapCityJson;
          }
          const bytes = Buffer.from(bodyText);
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
    expect(readRes.kind).toBe('ok');
    expect(seenRequests).toEqual([
      { url: IN_AIM.url, method: undefined },
      { url: IN_AIM.file, method: undefined },
      { url: IN_LTAP.url, method: 'POST' },
      { url: IN_LTAP.url, method: 'POST' },
    ]);
    expect(JSON.stringify(readRes)).not.toMatch(/@|555-|Main St/);
    if (readRes.kind !== 'ok') throw new Error('Expected ok read');

    // Stage placement onto placeholder town-council and city-common-council offices.
    const townUnit = units[1];
    const cityUnit = units[2];
    if (townUnit === undefined || cityUnit === undefined) throw new Error('Expected units');
    const townCouncilOffice = office('in-test-town-council', {
      jurisdiction_key: townUnit.source_key,
      district_key: 'tiger:place:1800001',
      office_type_id: 'city-council',
      partisan: true,
      placeholder: true,
      seats: 1,
      term_years: 4,
      title: 'Example town Council',
    });
    const townCouncilRef = officeRef(townCouncilOffice.slug, {
      template_key: 'town-council',
      office_type_id: 'city-council',
      jurisdiction_key: townUnit.source_key,
      jurisdiction_kind: 'city',
      county_geoid: '18001',
      district_key: townCouncilOffice.district_key,
      partisan: true,
      schedule: 'in_muni_town',
      track_set: 'in_muni_town_partisan',
      seats: 1,
      template_seats: null,
      term_years: 4,
    });
    const cityCouncilOffice = office('in-test-city-common-council', {
      jurisdiction_key: cityUnit.source_key,
      district_key: 'tiger:place:1800002',
      office_type_id: 'city-council',
      partisan: true,
      placeholder: true,
      seats: 1,
      term_years: null,
      title: 'Sample city Common Council',
    });
    const cityCouncilRef = officeRef(cityCouncilOffice.slug, {
      template_key: 'city-common-council',
      office_type_id: 'city-council',
      jurisdiction_key: cityUnit.source_key,
      jurisdiction_kind: 'city',
      county_geoid: '18001',
      district_key: cityCouncilOffice.district_key,
      partisan: true,
      schedule: 'in_muni_municipal',
      track_set: 'in_muni_partisan',
      seats: 1,
      template_seats: null,
      term_years: null,
    });

    const storedRows = readRes.rows.map(directoryHolderOf).filter((r) => r !== null);
    const payload = StoredDirectoriesSchema.parse({
      rows: storedRows,
      outcomes: { [key]: 'ok' },
      attempted_at: { [key]: at },
    });
    const allRefs = [...refs, townCouncilRef, cityCouncilRef];
    const allRecords = new Map([
      ...records,
      [townCouncilOffice.slug, townCouncilOffice],
      [cityCouncilOffice.slug, cityCouncilOffice],
    ]);
    const holdings = aimSeats({
      read: { state: 'IN', source: 'directories', read_on: day, read_at: at, payload },
      now,
      units,
      records: allRecords,
      refs: allRefs,
      blocked: new Set(),
    });
    expect(holdings).toHaveLength(7);
    expect(
      holdings.filter((h) => h.officeKey === townCouncilOffice.slug).map((h) => h.name),
    ).toEqual(['Robin Carter', 'Dana Miller']);
    expect(
      holdings.filter((h) => h.officeKey === cityCouncilOffice.slug).map((h) => h.name),
    ).toEqual(['Morgan Reid, Jr.', 'Casey Stone']);

    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings,
      seats: new Map(allRefs.map((r) => [r.slug, r.seats])),
      placeholderBodies: new Set([townCouncilOffice.slug, cityCouncilOffice.slug]),
      derived: [],
      vacancies: [],
    });
    expect(merged.officeholders).toHaveLength(7);
    expect(merged.counts['roster_over_seats']).toBe(0);

    // Unsized councils (`placeholder: false`, `seat_count_known: false`, `seats: 1`) keep their members too.
    const unsizedTownCouncil = office('in-test-town-council', {
      jurisdiction_key: townUnit.source_key,
      district_key: 'tiger:place:1800001',
      office_type_id: 'city-council',
      partisan: true,
      placeholder: false,
      seat_count_known: false,
      seats: 1,
      term_years: 4,
      title: 'Example town Council',
    });
    const unsizedRecords = new Map([
      ...records,
      [unsizedTownCouncil.slug, unsizedTownCouncil],
      [cityCouncilOffice.slug, cityCouncilOffice],
    ]);
    const unsizedHoldings = aimSeats({
      read: { state: 'IN', source: 'directories', read_on: day, read_at: at, payload },
      now,
      units,
      records: unsizedRecords,
      refs: allRefs,
      blocked: new Set(),
    });
    expect(
      unsizedHoldings.filter((h) => h.officeKey === unsizedTownCouncil.slug).map((h) => h.name),
    ).toEqual(['Robin Carter', 'Dana Miller']);
  });

  it('maps numeric Indiana LTAP county IDs (1..92) to county names and fails instead of silently dropping councils', async () => {
    expect(IN_COUNTIES).toHaveLength(92);
    expect(inCountyName(1)).toBe('Adams');
    expect(inCountyName(49)).toBe('Marion');
    expect(inCountyName(71)).toBe('St. Joseph');
    expect(inCountyName(72)).toBe('Scott');
    expect(inCountyName(92)).toBe('Whitley');
    expect(inCountyName('49')).toBe('Marion');
    expect(inCountyName('71')).toBe('St. Joseph');
    expect(inCountyName(0)).toBeNull();
    expect(inCountyName(93)).toBeNull();

    const numericLtapJson = JSON.stringify({
      recordsTotal: 2,
      recordsFiltered: 2,
      data: [
        {
          fullName: 'Robin Carter',
          title: 'Town Council Member',
          agencyName: 'Town of Example',
          county: 49,
        },
        {
          fullName: 'Morgan Reid',
          title: 'Common Council Member',
          agencyName: 'City of Sample',
          county: '71',
        },
      ],
    });
    const parsedNumeric = parseLtapResponse(numericLtapJson, 'town');
    expect(parsedNumeric?.entries).toEqual([
      { place: 'Example', county: 'Marion', kind: 'town', surname: 'carter' },
      { place: 'Sample', county: 'St. Joseph', kind: 'town', surname: 'reid' },
    ]);

    // When AIM includes Councilmembers and LTAP is refused or returns an invalid payload,
    // readInAim reports the failure rather than silently publishing an empty council list.
    const { ctx } = harness({}, now);
    const aimWithCouncil = [{ ...town, County: 'Marion', Councilmembers: 'Robin Carter' }];
    const refusedRead = await readInAim({
      ...ctx,
      fetcher: {
        ...ctx.fetcher,
        async stream(req, consume) {
          if (req.url === IN_LTAP.url) {
            return { kind: 'challenge', status: 403 };
          }
          const bytes = Buffer.from(req.url === IN_AIM.url ? html : JSON.stringify(aimWithCouncil));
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
    expect(refusedRead.kind).toBe('refused');

    const badLtapRead = await readInAim({
      ...ctx,
      fetcher: {
        ...ctx.fetcher,
        async stream(req, consume) {
          const bodyText =
            req.url === IN_AIM.url
              ? html
              : req.url === IN_AIM.file
                ? JSON.stringify(aimWithCouncil)
                : '{"unexpected":true}';
          const bytes = Buffer.from(bodyText);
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
    expect(badLtapRead.kind).toBe('format');
  });
});
