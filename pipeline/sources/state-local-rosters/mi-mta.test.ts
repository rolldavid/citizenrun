import { Readable } from 'node:stream';
import { expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { bodyOfficeOf } from '../../stages/local/bodies.ts';
import {
  directoryHolderOf,
  mergeRosterHolders,
  placeDirectoryRows,
} from '../../stages/s09-local.ts';
import { mtaSeats, retainMta, mtaRotation, mtaTargets } from '../../stages/local/mi-mta.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  MTA,
  mtaDays,
  mtaDay,
  mtaGroup,
  mtaProfile,
  mtaRoles,
  mtaRows,
  readMta,
  readMtaGroups,
} from './mi-mta.ts';

const today = '2026-12-20',
  checkedAt = today + 'T20:00:00.000Z',
  directory = 'mi-mta-3';
const township = { town: 'Sample township', county: 'Fixture County', fips: '00500' };
const daily = 'Information on elected officials is updated on a daily basis.';
function profile(n = 2) {
  const names = [
    'Avery Test',
    'Charlie Example',
    'Morgan Sample',
    'Lee Test',
    'Kai Example',
    'Robin Fixture',
    'Skyler Sample',
  ];
  const cards = names
    .slice(0, n + 3)
    .map(
      (name, i) =>
        '<div class="official-div"><p><b>' +
        name +
        '<br>' +
        (mtaRoles[i] ?? 'Trustee') +
        '</b><br>private@example.org</p></div>',
    )
    .join('');
  return (
    '<div class="main-holder"><h2>Sample Township, Fixture County, Michigan</h2><div class="grid">' +
    cards +
    '</div></div><p>' +
    daily +
    '</p>'
  );
}
function model(seats = 2) {
  const rows = (mtaRows(profile(seats), township, today) ?? [])
    .map(directoryHolderOf)
    .filter((r) => r !== null);
  const town = jurisdiction('census:990001', {
    state: 'MI',
    kind: 'township',
    name: township.town,
    census_active: true,
  });
  const county = jurisdiction('census:990002', {
    state: 'MI',
    kind: 'county',
    name: township.county,
    census_active: true,
  });
  const refs = [
    officeRef('fixture-county', {
      jurisdiction_kind: 'county',
      jurisdiction_key: county.source_key,
      county_geoid: '26001',
      district_key: 'tiger:county:26001',
    }),
  ];
  const records = new Map<string, ReturnType<typeof office>>();
  for (const role of mtaRoles) {
    const multiple = role === 'Trustee';
    const o = office('mi-fixture-' + role.toLowerCase(), {
      title: town.name + ' ' + role,
      jurisdiction_key: town.source_key,
      office_type_id: multiple || role === 'Supervisor' ? 'township-board' : 'township-officer',
      district_key: 'tiger:cousub:26001' + township.fips,
      seats: multiple ? seats : 1,
    });
    refs.push(
      officeRef(o.slug, {
        template_key: multiple
          ? seats === 4
            ? 'mi-muni-charter-township-trustees'
            : 'mi-muni-township-trustees'
          : 'mi-muni-township-' + role.toLowerCase(),
        jurisdiction_kind: 'township',
        jurisdiction_key: town.source_key,
        office_type_id: o.office_type_id,
        district_key: o.district_key,
        county_geoid: '26001',
        seats: o.seats,
        body_size: multiple ? seats + 3 : null,
      }),
    );
    records.set(o.slug, o);
  }
  return {
    rows,
    units: [town, county],
    records,
    refs,
    offices: [...records.values()].map(bodyOfficeOf),
    today,
    checkedAt,
  };
}
it('binds the current elected officials grid and discards sibling contacts and unreviewed titles', () => {
  const html = profile();
  const rows = mtaRows(html, township, today);
  expect(rows).toHaveLength(5);
  expect(rows?.[0]).toMatchObject({
    directory,
    quote: 'Sample Township, Fixture County, Michigan … Avery Test … Supervisor',
    termStart: null,
    termEnd: null,
    asOf: null,
  });
  expect(JSON.stringify(rows)).not.toContain('@');
  for (const input of [
    html.replace(daily, ''),
    html.replace('Fixture County', 'Other County'),
    html.replace('Sample Township', 'Sample City'),
    html.replace('Lee Test', 'Avery Test'),
    html.replace('Lee Test', 'Vacant Position'),
    html.replace('Avery Test', 'Acting Supervisor'),
    html.replace('Clerk', 'Deputy Clerk'),
    html.replace('Charlie Example', 'private@example.org'),
    html + html,
    profile(1),
    profile(3),
  ])
    expect(mtaRows(input, township, today)).toBeNull();
  expect(
    mtaRows(html.replace('Trustee', 'Trustee and Deputy Supervisor'), township, today),
  ).toHaveLength(3);
  expect(mtaRows(html.replace('Avery Test', 'Avery Test, Jr.'), township, today)).toHaveLength(5);
  expect(mtaRows(html.replace('Avery Test', 'Avery Test, III'), township, today)).toHaveLength(5);
  expect(mtaRows(html.replace('Avery Test', 'Test, Avery'), township, today)).toBeNull();
  expect(mtaRows(html.replace('Avery Test', 'Avery Test, Chair'), township, today)).toBeNull();
  expect(mtaRows(html, township, '2028-11-07')).toBeNull();
});
it('keeps the printed duties in evidence but places only the matching primary office', () => {
  const f = model();
  const titles = [
    'Supervisor / Assessor',
    'Clerk / Office Manager',
    'Treasurer, Planning Commission',
    'Trustee / Pl. Comm. Mbr.',
    'Trustee & Deputy Clerk',
  ];
  let i = 0;
  const html = profile().replace(
    /(Supervisor|Clerk|Treasurer|Trustee)<\/b>/g,
    () => String(titles[i++]) + '</b>',
  );
  const rows = (mtaRows(html, township, today) ?? [])
    .map(directoryHolderOf)
    .filter((r) => r !== null);
  expect(rows.map((r) => r.office_title)).toEqual(titles);
  const placed = placeDirectoryRows({ ...f, rows });
  expect(placed.holdings.map((h) => h.officeKey).sort()).toEqual([
    'mi-fixture-clerk',
    'mi-fixture-supervisor',
    'mi-fixture-treasurer',
    'mi-fixture-trustee',
    'mi-fixture-trustee',
  ]);
  expect(placed.holdings.map((h) => h.proof.quote?.split(' … ').at(-1)).sort()).toEqual(
    [...titles].sort(),
  );
  expect(placed.holdings.every((h) => !h.since && !h.termEnd && !h.seatLabel)).toBe(true);
  expect(
    placeDirectoryRows({
      ...f,
      rows: rows.map((r) => ({ ...r, office_title: r.office_title?.split(' ')[0] ?? null })),
    }).holdings,
  ).toHaveLength(0);
  expect(placeDirectoryRows({ ...f, rows: rows.slice(0, 4) }).holdings).toHaveLength(0);
});
it('holds unreviewed, reversed, temporary or ambiguous offices and respects board size', () => {
  for (const bad of [
    'Trustee / Former',
    'Trustee / Deputy Clerk (vacant)',
    'Trustee / Treasurer',
    'Trustee & Deputy Clerk, acting',
    'Trustee / Unknown',
    'Trustee / Pl. Comm. Mbr. (elect)',
  ]) {
    expect(mtaRows(profile().replace('Trustee', bad), township, today)).toHaveLength(3);
  }
  for (const bad of [
    'Assessor / Supervisor',
    'Deputy Supervisor',
    'Trustee / Fire Chief',
    'Supervisor / Assessor (acting)',
  ]) {
    expect(mtaRows(profile().replace('Supervisor', bad), township, today)).toBeNull();
  }
  const dual = profile()
    .replace('Supervisor', 'Supervisor / Zoning Admin.')
    .replace('Treasurer', 'Treasurer / Fire Chief');
  expect(mtaRows(dual, township, today)).toHaveLength(5);
  expect(mtaRows(dual.replace('Clerk', 'Clerk / Assessor'), township, today)).toHaveLength(5);
  expect(mtaRows(dual.replace('Avery Test', 'Vacant Position'), township, today)).toBeNull();
  const from = (label: string) => mtaRows(profile(4).replace('Trustee', label), township, today);
  expect(from('Deputy Clerk / Trustee')).toBeNull();
  for (const label of [
    'Trustee / Pl. Comm. Bd. Rep.',
    'Trustee / Pl. Comm. Mbr. (Board Rep.)',
    'Trustee / Zoning Admin',
    'Trustee / Deputy Supervisor',
    'Trustee / Zoning Admin.',
    'Trustee / Planning Commission',
    'Trustee / Deputy Treasurer',
    'Trustee / Fire Chief',
    'Trustee / Assessor',
    'Trustee & Planning Commission',
    'Trustee & Deputy Treasurer',
    'Trustee / Deputy Clerk',
  ]) {
    const rows = (from(label) ?? []).map(directoryHolderOf).filter((r) => r !== null);
    expect(placeDirectoryRows({ ...model(4), rows }).holdings).toHaveLength(7);
    expect(placeDirectoryRows({ ...model(2), rows }).holdings).toHaveLength(3);
  }
});

it('needs an active unambiguous township and independently consistent county, FIPS and role capacities', () => {
  const f = model();
  expect(mtaTargets(f)).toMatchObject([township]);
  expect(placeDirectoryRows(f).holdings).toHaveLength(5);
  expect(placeDirectoryRows(model(4)).holdings).toHaveLength(7);
  expect(placeDirectoryRows({ ...f, rows: model(4).rows }).holdings).toHaveLength(3);
  const duplicate = jurisdiction('census:990003', {
    state: 'MI',
    kind: 'township',
    name: 'Another township',
    census_active: true,
  });
  for (const change of [
    { refs: f.refs.slice(1) },
    { refs: f.refs.map((r) => ({ ...r, county_geoid: '26003' })) },
    {
      units: [...f.units, duplicate],
      refs: [
        ...f.refs,
        ...f.refs.slice(1).map((r) => ({ ...r, jurisdiction_key: duplicate.source_key })),
      ],
    },
    { units: f.units.map((u) => ({ ...u, census_active: false })) },
    { rows: [...f.rows, ...f.rows] },
    { rows: f.rows.map((r) => ({ ...r, quote: r.quote + 'x' })) },
    { rows: f.rows.map((r) => ({ ...r, source_url: mtaProfile('00507') })) },
    { rows: f.rows.map((r) => ({ ...r, unit_name: 'Other township' })) },
    { rows: f.rows.map((r) => ({ ...r, term_end: '2028-01-02' })) },
    { rows: f.rows.map((r) => ({ ...r, seat: '1' })) },
    { today: '2026-12-28' },
    { checkedAt: '2026-12-21T02:00:00Z' },
    { outcomes: { [directory]: 'refused' } },
  ])
    expect(placeDirectoryRows({ ...f, ...change }).holdings).toHaveLength(0);
});
it('keeps a verified local register ahead of the association and never double-counts on replay', () => {
  const f = model();
  const row = f.rows[0];
  if (!row) throw Error();
  const direct = new Map([[row, { unit: 'census:990001', slug: 'mi-fixture-trustee' }]]);
  expect(mtaSeats(f, direct).size).toBe(3);
  const holdings = placeDirectoryRows(f).holdings;
  const input = {
    holdings,
    people: [],
    officeholders: [],
    seats: new Map([['mi-fixture-trustee', 2]]),
    derived: [],
  };
  const once = mergeRosterHolders(input);
  expect(once.officeholders).toHaveLength(5);
  const twice = mergeRosterHolders({
    ...input,
    people: once.people,
    officeholders: once.officeholders,
  });
  expect(twice.officeholders).toEqual(once.officeholders);
  expect(twice.counts['roster_high']).toBe(0);
});
it('rotates seven disjoint groups on the weekly schedule and stops the whole host on refusal', async () => {
  const sources = await loadSources();
  for (const key of mtaDays)
    expect(sources.find((s) => s.id === key)).toMatchObject({
      state: 'MI',
      url: MTA,
      cadence: 'weekly',
    });
  const days = Array.from({ length: 7 }, (_, i) =>
    new Date(Date.parse(today) + 86400000 * i).toISOString().slice(0, 10),
  );
  expect(new Set(days.map(mtaDay)).size).toBe(7);
  expect(mtaDay(today)).toBe(mtaGroup(township.fips));
  expect(mtaGroup('500')).toBeUndefined();
  expect(mtaRotation(today).missing).toBe(true);
  expect(mtaRotation(today, { [directory]: 'ok' }).missing).toBe(true);
  expect(mtaRotation(today, Object.fromEntries(mtaDays.map((k) => [k, 'ok']))).missing).toBe(false);
  expect(mtaRotation('2028-11-07').skip).toHaveLength(7);
  for (const status of ['refused', 'ok_partly_refused', 'terms_refused'])
    expect(mtaRotation(today, { [directory]: status }).skip).toHaveLength(7);
  for (const status of ['deferred', 'fetch_error', 'format', 'failed']) {
    expect(
      mtaRotation(today, { [directory]: status }, { [directory]: checkedAt }).skip,
    ).toHaveLength(7);
    expect(mtaRotation(today, { [directory]: status }, {}, checkedAt).missing).toBe(false);
    expect(
      mtaRotation('2026-12-21', { [directory]: status }, { [directory]: checkedAt }).missing,
    ).toBe(true);
  }
  expect(mtaRotation(today, { 'mi-mta-2': 'refused' }).skip).toHaveLength(7);
  expect(retainMta('2026-12-27', { directory, read_on: today })).toBe(true);
  expect(retainMta('2026-12-28', { directory, read_on: today })).toBe(false);
});
function runProfile() {
  const bucket = createMemoryBucket(),
    calls: string[] = [];
  const fetcher: Fetcher = {
    ...fakeFetcher(bucket, {}),
    async stream(req, consume) {
      calls.push(req.url);
      expect(req.transientStream).toBe(true);
      expect(req.followRedirect?.(MTA)).toBe(false);
      if (req.url === mtaProfile('00507') || req.url === mtaProfile('00508'))
        return { kind: 'challenge', status: 403 };
      const bytes = Buffer.from(profile());
      await consume(Readable.from([bytes]), {
        status: 200,
        contentType: 'text/html',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: bytes.length,
      });
      return {
        kind: 'streamed',
        bytes: bytes.length,
        finalUrl: req.url,
        status: 200,
        aborted: false,
      };
    },
  };
  const ctx = fixtureContext({ bucket, fetcher, now: new Date(checkedAt) });
  return { ctx, calls };
}
it('uses only public profile URLs, excludes unselected groups and stops on a challenge', async () => {
  const { ctx, calls } = runProfile();
  const first = [township, { ...township, fips: '00501' }];
  expect((await readMta(ctx, first)).kind).toBe('ok');
  expect(calls).toEqual([mtaProfile('00500')]);
  expect(
    (await readMta(ctx, [...first, { ...township, fips: '00507' }, { ...township, fips: '00514' }]))
      .kind,
  ).toBe('refused');
  expect(calls.at(-1)).toBe(mtaProfile('00507'));
});

it('sweeps the six missing groups once without renewing a fresh receipt or changing source identity', async () => {
  const { ctx, calls } = runProfile();
  const all = Array.from({ length: 7 }, (_, i) => ({ ...township, fips: '0050' + String(i) }));
  const reads = await readMtaGroups(ctx, all, new Set([directory]));
  expect(calls).toEqual(all.slice(1).map((t) => mtaProfile(t.fips)));
  expect(reads.map((r) => r.directory)).toEqual(all.slice(1).map((t) => mtaGroup(t.fips)));
  for (const read of reads) {
    if (read.kind !== 'ok') throw new Error('missing group');
    expect(read.rows).toHaveLength(5);
    for (const row of read.rows)
      expect(row).toMatchObject({ directory: read.directory, readOn: today });
  }
  expect(await readMtaGroups(ctx, all, new Set(mtaDays))).toEqual([]);
  expect(calls).toHaveLength(6);
  const f = model();
  const next = '2026-12-21';
  const rows = (mtaRows(profile(), township, next) ?? [])
    .map(directoryHolderOf)
    .filter((r) => r !== null);
  expect(rows[0]).toMatchObject({ directory, read_on: next });
  expect(mtaSeats({ ...f, rows, today: next }, null).size).toBe(5);
  expect(mtaSeats({ ...f, rows, today: '2026-12-29' }, null).size).toBe(0);
  expect(
    mtaSeats({ ...f, rows: rows.map((r) => ({ ...r, directory: 'mi-mta-4' })), today: next }, null)
      .size,
  ).toBe(0);
});
it('preserves finished groups and stops all remaining work on a refusal or a deadline', async () => {
  const { ctx, calls } = runProfile();
  const first = { ...township, fips: '00501' };
  const sequential = await readMtaGroups(
    ctx,
    [township, { ...township, fips: '00508' }, { ...township, fips: '00502' }],
    new Set(),
  );
  expect(sequential.map((r) => r.kind)).toEqual(['ok', 'refused']);
  expect(calls).toEqual([mtaProfile('00500'), mtaProfile('00508')]);
  calls.length = 0;
  const timed = await readMtaGroups(ctx, [township, first], new Set(), () =>
    calls.length ? 76 * 60000 : 0,
  );
  expect(timed.map((r) => r.kind)).toEqual(['ok']);
  expect(calls).toEqual([mtaProfile('00500')]);
});
