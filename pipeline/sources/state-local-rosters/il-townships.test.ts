import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { bodyOfficeOf } from '../../stages/local/bodies.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import {
  illinoisTownships,
  illinoisTownOfficer,
  parseAdamsTownships,
  readIllinoisTownships,
} from './il-townships.ts';
import { sangamonTownEntries, sangamonTownLinks } from './il-sangamon-townships.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';

const today = '2026-12-21';
const people = ['Taylor Sample', 'River Example', 'Terry Fixture', 'Quinn Test'];
function html(title: string, names: string[]) {
  return (
    '<h1>' +
    title +
    '</h1><table><tr><th>Township</th><th>Name</th><th>Address</th><th>Phone</th><th>Term Ends</th></tr>' +
    names
      .map(
        (n) =>
          '<tr><td>FIXTURE</td><td>' +
          n +
          '</td><td>private address</td><td>private phone</td><td>2029</td></tr>',
      )
      .join('') +
    '</table>'
  );
}
function rows(title = 'Trustees', names = people) {
  return (parseAdamsTownships(html(title, names), title, today)?.rows ?? [])
    .map(directoryHolderOf)
    .filter((r) => r !== null);
}
function fixture(fips = '17001') {
  const u = jurisdiction('census:999999', {
    name: 'Fixture township',
    kind: 'township',
    state: 'IL',
    census_active: true,
  });
  const records = [
    'Board of Trustees',
    'Supervisor',
    'Clerk',
    'Highway Commissioner',
    'Assessor',
  ].map((label, i) =>
    office('il-fixture-' + String(i), {
      title: u.name + ' ' + label,
      jurisdiction_key: u.source_key,
      district_key: 'tiger:cousub:' + fips + '00001',
      office_type_id: i < 2 ? 'township-board' : i === 4 ? 'county-assessor' : 'township-officer',
      seats: i === 0 ? 4 : 1,
    }),
  );
  const refs = records.map((r, i) =>
    officeRef(r.slug, {
      county_geoid: fips,
      jurisdiction_key: u.source_key,
      jurisdiction_kind: 'township',
      office_type_id: r.office_type_id,
      district_key: r.district_key,
      seats: r.seats,
      template_seats: r.seats,
      schedule: 'il_township',
      term_years: 4,
      template_key:
        [
          'township-trustees',
          'township-supervisor',
          'township-clerk',
          'highway-commissioner',
          'township-assessor',
        ][i] ?? null,
    }),
  );
  return {
    rows: rows(),
    units: [u],
    records: new Map(records.map((r) => [r.slug, r])),
    refs,
    offices: records.map(bodyOfficeOf),
    today,
    checkedAt: today + 'T03:00:00.000Z',
  };
}
describe('Illinois township registers', () => {
  it('maps the four trustees together and the single officers separately, keeping only public facts and stated years', () => {
    const f = fixture();
    f.rows.push(
      ...rows('Supervisors', ['Rory Tester']),
      ...rows('Clerks', ['Alex Fixture']),
      ...rows('Highway Commissioners', ['Sam Sample']),
      ...rows('Assessors', ['Casey Placeholder']),
    );
    expect(JSON.stringify(f.rows)).not.toContain('private');
    const placed = placeDirectoryRows(f);
    expect(placed.holdings.map((h) => h.officeKey).sort()).toEqual([
      'il-fixture-0',
      'il-fixture-0',
      'il-fixture-0',
      'il-fixture-0',
      'il-fixture-1',
      'il-fixture-2',
      'il-fixture-3',
      'il-fixture-4',
    ]);
    expect(
      placed.holdings.every((h) => !h.since && !h.termEnd && h.proof.quote?.endsWith('2029')),
    ).toBe(true);
  });
  it('rejects amended table shapes, incomplete groups, dated-out entries and unlisted headings', () => {
    const page = html('Trustees', people);
    for (const changed of [
      page.replace('Name', 'Address'),
      page.replace('2029', '2025'),
      page.replace('Taylor Sample', 'Vacant Seat'),
      page.replace('Taylor Sample', 'Acting Officer'),
      page.replace('Trustees', 'Clerks'),
    ]) {
      expect(parseAdamsTownships(changed, 'Trustees', today)?.rows ?? []).toHaveLength(0);
    }
    expect(rows('Trustees', people.slice(1))).toHaveLength(0);
    expect(rows('Trustees', ['Taylor Sample, Jr.', ...people.slice(1)])).toHaveLength(4);
    expect(rows('Trustees', ['Sample, Taylor', ...people.slice(1)])).toHaveLength(0);
    expect(rows('Assessors', ['Casey Placeholder'])).toHaveLength(1);
    expect(rows('Collectors', ['Rory Tester'])).toHaveLength(0);
    expect(parseAdamsTownships(page, 'Trustees', '2029-01-01')).toBeNull();
  });
  it('holds ambiguous townships, duplicate names, split seats and stale or inconsistent proofs without fallback', () => {
    const f = fixture();
    for (const change of [
      { rows: rows('Trustees', ['River Example', ...people.slice(1)]) },
      { rows: [...f.rows, ...rows('Supervisors', ['Taylor Sample'])] },
      { rows: f.rows.slice(1) },
      { outcomes: { 'il-17001-townships': 'refused' } },
      { checkedAt: '2026-12-22T03:00:00.000Z' },
      { rows: f.rows.map((r) => ({ ...r, seat: '1' })) },
      { rows: f.rows.map((r) => ({ ...r, quote: r.quote + ' extra' })) },
      { rows: f.rows.map((r) => ({ ...r, source_url: 'https://example.invalid/' })) },
      { today: '2026-12-20' },
      { refs: f.refs.concat(f.refs) },
      { refs: f.refs.map((r) => ({ ...r, stagger_group: 'A' })) },
      { refs: f.refs.map((r) => ({ ...r, seats: 1 })) },
      { refs: f.refs.map((r) => ({ ...r, county_geoid: '17167' })) },
      { records: new Map([...f.records].map(([k, r]) => [k, { ...r, placeholder: true }])) },
      { units: f.units.map((u) => ({ ...u, census_active: false })) },
    ])
      expect(placeDirectoryRows({ ...f, ...change }).holdings).toHaveLength(0);
    expect(placeDirectoryRows({ ...f, today: '2026-12-29' }).holdings).toHaveLength(4);
    expect(placeDirectoryRows(fixture('17167')).holdings).toHaveLength(0);
  });
});

it('keeps both Wade townships separate and never treats a Jasper election year as a term start', () => {
  const sources = [illinoisTownships[2], illinoisTownships[3]];
  const stored = sources.flatMap((s, i) => {
    const row = illinoisTownOfficer(
      s,
      'Wade',
      'Clerk',
      i === 0 ? 'Terry Fixture' : 'Alex Example',
      today,
    );
    const holder = row && directoryHolderOf(row);
    if (!holder) throw Error('missing fixture');
    expect(holder.term_start).toBeNull();
    return [holder];
  });
  for (const [i, s] of sources.entries()) {
    const f = fixture(s.fips);
    const units = f.units.map((u) => ({ ...u, name: 'Wade township' }));
    const records = new Map(
      [...f.records].map(([k, r]) => [
        k,
        { ...r, title: r.title.replace('Fixture township', 'Wade township') },
      ]),
    );
    const placed = placeDirectoryRows({ ...f, rows: stored, units, records });
    expect(placed.holdings.map((h) => h.proof.source_url)).toEqual([s.url]);
    const changed = stored.map((r) => ({ ...r, directory: s.key }));
    expect(placeDirectoryRows({ ...f, rows: changed, units, records }).holdings).toHaveLength(0);
    expect(
      placeDirectoryRows({ ...f, rows: stored.filter((_, j) => i !== j), units, records }).holdings,
    ).toHaveLength(0);
  }
  const stRow = illinoisTownOfficer(
    illinoisTownships[2],
    'St. Rose',
    'Clerk',
    'Terry Fixture',
    today,
  );
  const stHolder = stRow && directoryHolderOf(stRow);
  if (!stHolder) throw Error('missing st rose fixture');
  const stF = fixture(illinoisTownships[2].fips);
  const stUnits = stF.units.map((u) => ({ ...u, name: 'Saint Rose township' }));
  const stRecords = new Map(
    [...stF.records].map(([k, r]) => [
      k,
      { ...r, title: r.title.replace('Fixture township', 'Saint Rose township') },
    ]),
  );
  expect(
    placeDirectoryRows({ ...stF, rows: [stHolder], units: stUnits, records: stRecords }).holdings,
  ).toHaveLength(1);
  const steRow = illinoisTownOfficer(
    illinoisTownships[3],
    'Ste. Marie',
    'Clerk',
    'Alex Example',
    today,
  );
  const steHolder = steRow && directoryHolderOf(steRow);
  if (!steHolder) throw Error('missing ste marie fixture');
  const steF = fixture(illinoisTownships[3].fips);
  const steUnits = steF.units.map((u) => ({ ...u, name: 'Sainte Marie township' }));
  const steRecords = new Map(
    [...steF.records].map(([k, r]) => [
      k,
      { ...r, title: r.title.replace('Fixture township', 'Sainte Marie township') },
    ]),
  );
  expect(
    placeDirectoryRows({ ...steF, rows: [steHolder], units: steUnits, records: steRecords })
      .holdings,
  ).toHaveLength(1);
});

const sangamon = illinoisTownships[1];
function clerkTable() {
  const line = (y: number, columns: Record<number, string>) =>
    Object.entries(columns).map(([x, str]) => ({ str, x: Number(x), y, width: 10 }));
  return [
    ...line(580, { 300: 'Fixture Township Officials' }),
    ...line(552, { 611: 'Term', 650: 'Term' }),
    ...line(540, {
      49: 'Office',
      102: 'First Name',
      160: 'Last Name',
      244: 'Address',
      610: 'Begins',
      651: 'Ends',
      706: 'Party',
    }),
    ...[...people, 'Sam Sample'].flatMap((person, i) =>
      line(510 - 22 * i, {
        22: i === 4 ? 'Clerk' : 'Trustee',
        99: person.split(' ')[0] ?? '',
        157: person.split(' ')[1] ?? '',
        214: 'private',
        375: 'private',
        611: '2025',
        651: '2029',
        709: 'private',
      }),
    ),
  ];
}
describe('Sangamon clerk township registers', () => {
  it('binds names and years only to the township attested by both the index and report', () => {
    const data = sangamonTownEntries([clerkTable()], 'Fixture') ?? [];
    expect(data).toHaveLength(5);
    const placements = data.flatMap(({ role, first, last }) => {
      const row = illinoisTownOfficer(sangamon, 'Fixture', role, first + ' ' + last, today);
      const stored = row && directoryHolderOf(row);
      return stored ? [stored] : [];
    });
    expect(JSON.stringify(placements)).not.toContain('private');
    const placed = placeDirectoryRows({ ...fixture('17167'), rows: placements });
    expect(placed.holdings).toHaveLength(5);
    expect(
      placed.holdings.every((h) => !h.since && !h.termEnd && h.proof.source_url === sangamon.url),
    ).toBe(true);
    expect(placeDirectoryRows({ ...fixture(), rows: placements }).holdings).toHaveLength(0);
    expect(
      placeDirectoryRows({
        ...fixture('17167'),
        rows: placements.map((r) => ({ ...r, term_start: null })),
      }).holdings,
    ).toHaveLength(0);
    const middleRow = illinoisTownOfficer(
      sangamon,
      'Fixture',
      'Clerk',
      'Sam A. Sample, Jr.',
      today,
    );
    expect(middleRow?.holder).toMatchObject({
      first: 'Sam',
      middle: 'A.',
      last: 'Sample',
      suffix: 'jr',
    });
  });
  it('drops only bad single trustee lines, accepts shifted year cells and 2025* appointments, handles Mdl columns, and rejects over-seat boards', () => {
    const page = clerkTable();
    expect(sangamonTownEntries([page], 'Other')).toBeNull();
    expect(sangamonTownEntries([page, page], 'Fixture')).toBeNull();
    expect(sangamonTownEntries([page.filter((c) => c.str !== 'Last Name')], 'Fixture')).toBeNull();

    // More than 4 trustees (overflow) still drops the entire trustee group, keeping Clerk.
    expect(
      sangamonTownEntries(
        [page.concat({ str: 'Trustee', x: 22, y: 310, width: 10 })],
        'Fixture',
      )?.map((r) => r.role),
    ).toEqual(['Clerk']);

    // A bad/missing/stale single trustee line drops ONLY that line (keeping the other 3 trustees + Clerk).
    for (const next of [
      page.filter((c) => c.y !== 510),
      page.concat({ str: 'Appointed 2026', x: 751, y: 510, width: 10 }),
      page.map((c) => (c.str === '2025' && c.y === 510 ? { ...c, str: '2024' } : c)),
      page.map((c) => (c.str === '2029' && c.y === 510 ? { ...c, x: 679 } : c)),
      page.map((c) => (c.str === 'Taylor' ? { ...c, x: 233 } : c)),
    ]) {
      expect(sangamonTownEntries([next], 'Fixture')?.map((r) => r.role)).toEqual([
        'Clerk',
        'Trustee',
        'Trustee',
        'Trustee',
      ]);
    }

    // Verify 3 surviving Sangamon trustees place cleanly via placeDirectoryRows (not dropped as a group).
    const threeTrustees = sangamonTownEntries([page.filter((c) => c.y !== 510)], 'Fixture') ?? [];
    const placedThree = placeDirectoryRows({
      ...fixture('17167'),
      rows: threeTrustees
        .map(({ role, first, last, appointed }) =>
          illinoisTownOfficer(
            sangamon,
            'Fixture',
            role,
            first + ' ' + last,
            today,
            appointed ? 'appointed' : 'elected',
          ),
        )
        .map((r) => (r ? directoryHolderOf(r) : null))
        .filter((r) => r !== null),
    });
    expect(placedThree.holdings).toHaveLength(4);

    // Shifted year cells (> 5pt off column header, still nearest to Begins/Ends) are accepted.
    const shiftedYears = page.map((c) => {
      if (c.str === '2025') return { ...c, x: 622 };
      if (c.str === '2029') return { ...c, x: 664 };
      return c;
    });
    expect(sangamonTownEntries([shiftedYears], 'Fixture')).toHaveLength(5);

    // Trailing `*` (`2025*` with `Appointed 2026` note) is recognized as appointed without dropping the board.
    const withAppointed = page
      .map((c) => (c.str === '2025' && c.y === 510 ? { ...c, str: '2025*' } : c))
      .concat({ str: 'Appointed 2026', x: 751, y: 510, width: 10 });
    const parsedAppointed = sangamonTownEntries([withAppointed], 'Fixture') ?? [];
    expect(parsedAppointed).toHaveLength(5);
    expect(parsedAppointed.find((e) => e.first === 'Taylor')?.appointed).toBe(true);
    expect(parsedAppointed.filter((e) => !e.appointed)).toHaveLength(4);
    const apptRow = illinoisTownOfficer(
      sangamon,
      'Fixture',
      'Trustee',
      'Taylor Sample',
      today,
      'appointed',
    );
    expect(apptRow?.selection).toBe('appointed');

    // Middle-initial `Mdl` column between First Name and Last Name is tolerated cleanly.
    const withMdl = page
      .concat({ str: 'Mdl', x: 132, y: 540, width: 10 })
      .concat({ str: 'M.', x: 130, y: 510, width: 10 });
    expect(sangamonTownEntries([withMdl], 'Fixture')).toHaveLength(5);
  });
  it('stops on refusal, a changed directory or an unreviewed file host', async () => {
    const bucket = createMemoryBucket();
    let calls = 0;
    const fetcher = {
      ...fakeFetcher(bucket, {}),
      stream: () => {
        calls++;
        return Promise.resolve({ kind: 'challenge' as const, status: 403 });
      },
    };
    const ctx = fixtureContext({ bucket, fetcher, now: new Date(today + 'T12:00:00.000Z') });
    expect(
      (await readIllinoisTownships(ctx, { ...sangamon, url: 'https://example.invalid/' })).kind,
    ).toBe('not_found');
    expect(await readIllinoisTownships(ctx, sangamon)).toEqual({
      kind: 'refused',
      directory: sangamon.key,
      url: sangamon.url,
      status: 403,
    });
    expect(calls).toBe(1);
    expect(bucket.keys()).toEqual([]);
    expect(
      sangamonTownLinks(
        '<h1>Township Officials</h1><a href="https://example.invalid/file.pdf">Fixture Township Officials</a>',
      ),
    ).toBeNull();
  });
});
