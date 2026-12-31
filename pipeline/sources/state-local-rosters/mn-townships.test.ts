import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { bodyOfficeOf } from '../../stages/local/bodies.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { beckerOfficers, mnTownships, parseTownshipPages, readTownships } from './mn-townships.ts';
import type { PdfItem } from './va.ts';

const [morrison, mower, stevens] = mnTownships;
const today = '2026-12-20',
  checkedAt = today + 'T03:00:00.000Z';
function line(y: number, columns: Record<number, string>): PdfItem[] {
  return Object.entries(columns).map(([x, str]) => ({ x: Number(x), y, width: 10, str }));
}
const people = ['Taylor Sample', 'River Example', 'Terry Fixture', 'Quinn Test', 'Jordan Fiction'];
const roles = ['Chairperson', 'Supervisor', 'Supervisor', 'Clerk', 'Treasurer'];
const terms = ['2024-2027', '2025-2028', '2026-2029', '2026-2028', '2025-2027'];
const city = 'Fixture Township';
function table() {
  return [
    ...line(541, { 423: '2026 ELECTED OFFICERS' }),
    ...line(525, { 425: 'MORRISON COUNTY, MN' }),
    ...line(461, {
      51: 'Township/City/County',
      168: 'Election Month',
      298: 'Title',
      407: 'Name',
      800: 'Term',
    }),
    ...roles.flatMap((role, i) =>
      line(448 - i * 12, {
        36: city,
        165: 'March',
        254: role,
        364: people[i] ?? '',
        478: 'Private contact',
        720: 'Private phone',
        786: terms[i] ?? '',
      }),
    ),
  ];
}
function read(page = table(), s: (typeof mnTownships)[number] = morrison) {
  const result = parseTownshipPages([page], s, today);
  if (result.kind !== 'ok') throw Error(result.kind);
  return result.rows.map(directoryHolderOf).filter((r) => r !== null);
}
function fixtures(fips: string = morrison.fips) {
  const u = jurisdiction('census:990001', {
    state: 'MN',
    kind: 'township',
    name: 'Fixture township',
    census_active: true,
  });
  const records = ['Board of Supervisors', 'Clerk', 'Treasurer'].map((label, i) =>
    office('mn-sample-' + String(i), {
      title: u.name + ' ' + label,
      jurisdiction_key: u.source_key,
      district_key: 'tiger:cousub:' + fips + '00001',
      office_type_id: i ? 'township-officer' : 'township-board',
      seats: i ? 1 : 3,
    }),
  );
  const refs = records.map((r) =>
    officeRef(r.slug, {
      county_geoid: fips,
      jurisdiction_key: u.source_key,
      jurisdiction_kind: 'township',
      office_type_id: r.office_type_id,
      district_key: r.district_key,
      seats: r.seats,
    }),
  );
  return {
    today,
    checkedAt,
    units: [u],
    records: new Map(records.map((r) => [r.slug, r])),
    refs,
    offices: records.map(bodyOfficeOf),
    rows: read(),
  };
}
describe('Minnesota county township registers', () => {
  it('keeps only stated serving officers, without private columns or inferred service dates', () => {
    const f = fixtures();
    expect(f.rows).toHaveLength(5);
    expect(JSON.stringify(f.rows)).not.toContain('Private');
    const { holdings } = placeDirectoryRows(f);
    expect(holdings.map((h) => h.officeKey).sort()).toEqual([
      'mn-sample-0',
      'mn-sample-0',
      'mn-sample-0',
      'mn-sample-1',
      'mn-sample-2',
    ]);
    expect(holdings.every((h) => !h.since && !h.termEnd)).toBe(true);
    expect(holdings.at(-1)?.proof).toMatchObject({
      source_url: morrison.url,
      quote: 'Fixture Township … Treasurer … Jordan Fiction … 2025-2027',
    });
  });
  it('parses each township line independently, normalizes typos, ignores non-board roles, allows dual offices and shared supervisor end years, and enforces seat caps', () => {
    const change = (a: string, b: string) =>
      read(table().map((it) => (it.str === a ? { ...it, str: b } : it)));
    // Bad/vacant name on one supervisor line drops ONLY that line (2 supervisors + Clerk + Treasurer = 4).
    for (const replacement of ['Vacant Seat', 'Private Seat 123', 'Acting Supervisor'])
      expect(change('Terry Fixture', replacement)).toHaveLength(4);
    expect(change('Terry Fixture', 'Terry Fixture, Jr.')).toHaveLength(5);
    expect(change('Terry Fixture', 'Fixture, Terry')).toHaveLength(4);
    // Duplicate person in the same board drops ONLY the duplicate line (2 unique supervisors + Clerk + Treasurer = 4).
    expect(change('Terry Fixture', 'River Example')).toHaveLength(4);
    // Merged Clerk-Treasurer drops ONLY that line (3 supervisors + Treasurer = 4).
    expect(change('Clerk', 'Clerk-Treasurer').map((r) => r.office_title)).toEqual([
      'Chairperson',
      'Supervisor',
      'Supervisor',
      'Treasurer',
    ]);
    // Expired term on one supervisor drops ONLY that line (4 remaining).
    expect(change('2024-2027', '2023-2026')).toHaveLength(4);
    // Two supervisors sharing the same end year are allowed (all 5 kept).
    expect(change('2024-2027', '2025-2028')).toHaveLength(5);
    // One person holding two distinct offices (Chairperson + Clerk) keeps both.
    const dualOffice = change('Quinn Test', 'Taylor Sample');
    expect(dualOffice).toHaveLength(5);
    expect(dualOffice.filter((r) => r.name === 'Taylor Sample').map((r) => r.office_title)).toEqual(
      ['Chairperson', 'Clerk'],
    );
    // Typo ("Chariman") normalizes to Chairperson without creating a new office.
    const typo = change('Chairperson', 'Chariman');
    expect(typo).toHaveLength(5);
    expect(typo[0]?.office_title).toBe('Chairperson');
    // Non-board rows (Road Overseer, Fire Director) are ignored without dropping the township.
    const withNonBoard = read([
      ...table(),
      ...line(380, {
        36: city,
        165: 'March',
        254: 'Road Overseer',
        364: 'Alex Helper',
        786: '2024-2027',
      }),
      ...line(368, {
        36: city,
        165: 'March',
        254: 'Fire Director',
        364: 'Sam Helper',
        786: '2025-2028',
      }),
    ]);
    expect(withNonBoard).toHaveLength(5);
    expect(withNonBoard.some((r) => r.name?.includes('Helper'))).toBe(false);
    // Board-size overflow (6 supervisors > 5-seat cap) drops the over-full board, keeping Clerk & Treasurer.
    const overflow = read([
      ...table(),
      ...line(356, {
        36: city,
        165: 'March',
        254: 'Supervisor',
        364: 'Extra Person',
        786: '2025-2028',
      }),
      ...line(344, {
        36: city,
        165: 'March',
        254: 'Supervisor',
        364: 'Fifth Member',
        786: '2025-2028',
      }),
      ...line(332, {
        36: city,
        165: 'March',
        254: 'Supervisor',
        364: 'Sixth Member',
        786: '2025-2028',
      }),
    ]);
    expect(overflow.map((r) => r.office_title)).toEqual(['Clerk', 'Treasurer']);
    expect(change('2026-2028', 'Appointed')).toHaveLength(4);
    expect(change('March', 'November')).toHaveLength(0);
    expect(
      parseTownshipPages([table().filter((x) => x.str !== 'Name')], morrison, today).kind,
    ).toBe('format');
    expect(parseTownshipPages([table()], morrison, '2026-12-31')).toMatchObject({
      kind: 'ok',
      counts: { holders: 5 },
    });
    expect(parseTownshipPages([table()], morrison, '2027-01-02')).toMatchObject({
      kind: 'ok',
      counts: { holders: 5 },
    });
    // On March 9, 2027, only the 2027 chair and 2027 treasurer expire; 2028/2029 supervisors + 2028 clerk stay.
    const mar9 = parseTownshipPages([table()], morrison, '2027-03-09');
    expect(mar9.kind === 'ok' && mar9.rows.map((r) => r.officeTitle)).toEqual([
      'Supervisor',
      'Supervisor',
      'Clerk',
    ]);
    expect(parseTownshipPages([table()], morrison, '2029-01-01').kind).toBe('format');
  });
  it('tolerates Morrison table column shifts up to 3 points without bleeding into adjacent columns', () => {
    // Live Morrison County PDFs shift the place column from x=36 to x=38 (and nearby columns by 1-3 pt).
    const shifted = table().map((it) => {
      if (it.x === 36) return { ...it, x: 38 };
      if (it.x === 165) return { ...it, x: 167 };
      if (it.x === 254) return { ...it, x: 256 };
      if (it.x === 364) return { ...it, x: 367 };
      if (it.x === 786) return { ...it, x: 784 };
      return it;
    });
    const ok = parseTownshipPages([shifted], morrison, today);
    expect(ok.kind).toBe('ok');
    if (ok.kind === 'ok') {
      expect(ok.rows).toHaveLength(5);
      expect(JSON.stringify(ok.rows)).not.toContain('Private');
    }

    // Shifts beyond 3 points (e.g. x=42) are rejected so neighboring columns never collide.
    const tooFar = table().map((it) => (it.x === 36 ? { ...it, x: 42 } : it));
    expect(parseTownshipPages([tooFar], morrison, today).kind).toBe('format');
  });
  it('requires the same source, scope, title, capacity, dates, checked quote and unique office', () => {
    const f = fixtures();
    const rows = f.rows.filter((r) => r.office_title === 'Clerk');
    for (const override of [
      { refs: f.refs.concat(f.refs) },
      { refs: f.refs.map((r) => ({ ...r, county_geoid: mower.fips })) },
      { refs: f.refs.map((r) => ({ ...r, district_key: 'tiger:cousub:2709900001' })) },
      { refs: f.refs.map((r) => ({ ...r, seats: 2 })) },
      { units: f.units.map((u) => ({ ...u, census_active: false })) },
      { units: f.units.map((u) => ({ ...u, name: 'Other township' })) },
      {
        records: new Map(
          [...f.records].map(([k, r]) => [k, { ...r, title: 'Fixture township Assistant Clerk' }]),
        ),
      },
      { rows: rows.concat(rows) },
      { rows: rows.map((r) => ({ ...r, quote: 'Different' })) },
      { rows: rows.map((r) => ({ ...r, source_url: mower.url })) },
      { rows: rows.map((r) => ({ ...r, term_end: '2027' })) },
      { today: '2026-12-19' },
    ]) {
      expect(placeDirectoryRows({ ...f, rows, ...override }).holdings).toHaveLength(0);
    }
    for (const keptDay of ['2026-12-28', '2027-01-01']) {
      expect(placeDirectoryRows({ ...f, rows, today: keptDay }).holdings).toHaveLength(1);
    }
    const board = f.rows.filter(
      (r) => r.office_title !== 'Clerk' && r.office_title !== 'Treasurer',
    );
    // Partial clear board (2 of 3 supervisors) stays seated; over-capacity (>3) is rejected.
    expect(placeDirectoryRows({ ...f, rows: board.slice(1) }).holdings).toHaveLength(2);
    const jan2Read = parseTownshipPages([table()], morrison, '2027-01-02');
    if (jan2Read.kind !== 'ok') throw Error(jan2Read.kind);
    const jan2Rows = jan2Read.rows.map(directoryHolderOf).filter((r) => r !== null);
    expect(
      placeDirectoryRows({
        ...f,
        rows: jan2Rows,
        today: '2027-01-02',
        checkedAt: '2027-01-02T03:00:00.000Z',
      }).holdings,
    ).toHaveLength(5);
    const mar8Read = parseTownshipPages([table()], morrison, '2027-03-08');
    if (mar8Read.kind !== 'ok') throw Error(mar8Read.kind);
    const mar8Rows = mar8Read.rows.map(directoryHolderOf).filter((r) => r !== null);
    // On March 9, 2027, the 2028 and 2029 supervisors stay seated alongside the 2028 clerk.
    expect(
      placeDirectoryRows({
        ...f,
        rows: mar8Rows,
        today: '2027-03-09',
        checkedAt: '2027-03-09T03:00:00.000Z',
      })
        .holdings.map((h) => h.officeKey)
        .sort(),
    ).toEqual(['mn-sample-0', 'mn-sample-0', 'mn-sample-1']);
    // On March 14, 2028, only the 2029 supervisor remains active; on March 13, 2029 all end.
    expect(
      placeDirectoryRows({
        ...f,
        rows: mar8Rows.map((r) => ({ ...r, read_on: '2028-03-13' })),
        today: '2028-03-14',
        checkedAt: '2028-03-14T03:00:00.000Z',
      }).holdings.map((h) => h.officeKey),
    ).toEqual(['mn-sample-0']);
  });
  it('stops at the Stevens city section and preserves township identity over a page break', () => {
    const head = [
      ...line(962, { 206: '2026' }),
      ...line(948, { 96: 'STEVENS COUNTY TOWNSHIP & CITY OFFICERS' }),
      ...line(921, { 72: 'TOWNSHIP', 196: 'OFFICE', 355: 'TERM' }),
    ];
    const body = roles.map((role, i) =>
      line(894 - i * 14, {
        35: people[i] ?? '',
        167: i ? role : 'Chairman',
        267: 'Private',
        361: terms[i]?.slice(-4) ?? '',
      }),
    );
    const pages = [
      [...head, ...line(908, { 35: 'FIXTURE' }), ...body.slice(0, 2).flat()],
      [
        ...head,
        ...body.slice(2).flat(),
        ...line(303, { 35: 'CITIES' }),
        ...line(289, { 35: 'OTHER' }),
        ...body.flat().map((it) => ({ ...it, y: it.y - 700 })),
      ],
    ];
    const result = parseTownshipPages(pages, stevens, today);
    expect(result.kind === 'ok' && result.rows.length).toBe(5);
    expect(JSON.stringify(result)).not.toMatch(/Private|OTHER/);
    expect(
      parseTownshipPages([pages.flat().filter((i) => i.str !== 'CITIES')], stevens, today).kind,
    ).toBe('format');
  });
  it('keeps election months as evidence only, excluding appointments and labeled seats', () => {
    const page = [
      ...line(550, { 56: 'Mower County Township Officials' }),
      ...line(541, { 56: '(As of 9/29/2026, based on information provided by township clerks)' }),
      ...line(523, { 56: city, 598: 'Last', 629: 'Next Up for' }),
      ...line(514, { 70: 'Title', 150: 'Name', 593: 'Elected', 632: 'Election' }),
      ...line(505, { 56: 'Supervisor A', 125: 'Sam Sample', 594: '3/2026', 634: '3/2029' }),
      ...line(495, { 56: 'Clerk', 125: 'Quinn Test', 594: '3/2026', 634: '3/2028' }),
      ...line(485, { 56: 'Treasurer', 125: 'Terry Fixture', 554: 'Appointed' }),
    ];
    const rows = read(page, mower);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      office_title: 'Clerk',
      term_start: null,
      term_end: null,
      as_of: '2026-09-29',
    });
    expect(
      read(
        page.map((i) => (i.str === '3/2028' ? { ...i, str: '3/2026' } : i)),
        mower,
      ),
    ).toHaveLength(0);
  });
  it('streams only registered URLs and rejects redirects and changed files', async () => {
    const sources = await loadSources();
    for (const s of mnTownships)
      expect(sources.find((e) => e.id === s.key)).toMatchObject({
        state: 'MN',
        url: s.url,
        cadence: 'weekly',
      });
    const bucket = createMemoryBucket(),
      calls: string[] = [];
    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(req, consume) {
        calls.push(req.url);
        expect(req.followRedirect?.('https://example.org/')).toBe(false);
        expect(req.followRedirect?.(req.url + '?elsewhere=1')).toBe(false);
        expect(req.followRedirect?.(mower.url)).toBe(false);
        expect(req.followRedirect?.(req.url)).toBe(true);
        expect(req.followRedirect?.(req.url)).toBe(false);
        const bytes = Buffer.from('%PDF-test');
        await consume(Readable.from([bytes]), {
          status: 200,
          contentType: 'application/pdf',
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
    expect((await readTownships(ctx, morrison, () => Promise.resolve([table()]))).kind).toBe('ok');
    expect((await readTownships(ctx, morrison, () => Promise.resolve([]))).kind).toBe('format');
    expect((await readTownships(ctx, { ...morrison })).kind).toBe('not_found');
    expect(calls).toEqual([morrison.url, morrison.url]);
  });
});

describe('Becker County officials table', () => {
  const source = mnTownships[5];
  const row = (title: string, person: string, years: string, unit = 'Fixture Twp') =>
    '<tr><td>' +
    unit +
    '</td><td>' +
    title +
    '</td><td>' +
    person +
    '</td><td>Private address</td><td>Private phone</td><td>Private email</td><td>' +
    years +
    '</td></tr>';
  const table =
    '<h1>Township &amp; City Information</h1><select><option selected value="00">All Townships &amp; Cities</option></select><select><option selected value="OFF">Officials</option></select><table><tr><th>Entity</th><th>Title</th><th>Name</th><th>Address</th><th>Phone</th><th>Email</th><th>Term</th></tr>' +
    roles.map((r, i) => row(r, people[i] ?? '', terms[i] ?? '')).join('') +
    row('Assessor', 'Not Included', '') +
    row('Deputy-Clerk', 'Not Included', '') +
    row('Clerk', 'Not Included', '2026-2028', 'Fixture City') +
    '</table>';
  function readTable(text = table) {
    const r = beckerOfficers(text, today);
    return r.kind === 'ok' ? r.rows.map(directoryHolderOf).filter((v) => v !== null) : [];
  }
  it('places explicit township service in only the right county, retaining the exact term range', () => {
    const rows = readTable();
    expect(JSON.stringify(rows)).not.toMatch(/Private|Not Included/);
    expect(rows).toHaveLength(5);
    expect(rows[0]).toMatchObject({
      quote: 'Fixture Twp … Chairperson … Taylor Sample … 2024-2027',
      term_start: '2024',
      term_end: '2027',
    });
    const input = { ...fixtures(source.fips), rows };
    const placed = placeDirectoryRows(input).holdings;
    expect(placed).toHaveLength(5);
    expect(placed.every((h) => !h.since && !h.termEnd && h.proof.source_url === source.url)).toBe(
      true,
    );
    expect(placeDirectoryRows({ ...fixtures(), rows }).holdings).toEqual([]);
    expect(
      placeDirectoryRows({ ...input, rows: rows.map((r) => ({ ...r, source_url: mower.url })) })
        .holdings,
    ).toEqual([]);
    const stRows = readTable(table.replaceAll('Fixture Twp', 'St. Fixture Twp'));
    const stBase = fixtures(source.fips);
    const stUnits = stBase.units.map((u) => ({ ...u, name: 'Saint Fixture township' }));
    const stRecords = new Map(
      [...stBase.records].map(([k, r]) => [
        k,
        { ...r, title: r.title.replace('Fixture township', 'Saint Fixture township') },
      ]),
    );
    expect(
      placeDirectoryRows({ ...stBase, rows: stRows, units: stUnits, records: stRecords }).holdings,
    ).toHaveLength(5);
  });
  it('holds stale and nonstandard lines individually without dropping the whole township', () => {
    // Expired term or vacant seat on one board line drops ONLY that line (2 supervisors + Clerk + Treasurer = 4).
    for (const text of [
      table.replace('2024-2027', '2023-2026'),
      table.replace('Taylor Sample', 'Vacant Seat'),
    ]) {
      expect(readTable(text).map((r) => r.office_title)).toEqual([
        'Supervisor',
        'Supervisor',
        'Clerk',
        'Treasurer',
      ]);
    }
    // Two supervisors sharing the same end year (2025-2028) are allowed (all 5 kept).
    expect(readTable(table.replace('2024-2027', '2025-2028'))).toHaveLength(5);
    // Duplicate person in the same board drops only the duplicate line (4 kept).
    expect(readTable(table.replace('Taylor Sample', 'Terry Fixture'))).toHaveLength(4);
    // Merged Clerk/Treasurer drops only that line (3 board + Treasurer = 4).
    expect(
      readTable(table.replace('>Clerk<', '>Clerk/Treasurer<')).map((r) => r.office_title),
    ).toEqual(['Chairperson', 'Supervisor', 'Supervisor', 'Treasurer']);
    // 6 supervisors exceed the 5-seat board cap -> drops only the over-full board, keeping Clerk & Treasurer.
    expect(
      readTable(
        table.replace(
          '</table>',
          row('Supervisor', 'Drew Test', '2025-2028') +
            row('Supervisor', 'Casey Fifth', '2025-2028') +
            row('Supervisor', 'Jordan Sixth', '2025-2028') +
            '</table>',
        ),
      ).map((r) => r.office_title),
    ).toEqual(['Clerk', 'Treasurer']);
    for (const text of [
      table.replace('Term', 'Term Start'),
      table.replace('OFF', 'OTHER'),
      table.replaceAll('Fixture Twp', 'Fixture City'),
    ])
      expect(readTable(text)).toEqual([]);
    expect(beckerOfficers(table, '2027-01-02')).toMatchObject({
      kind: 'ok',
      counts: { holders: 5 },
    });
    const beckerMar9 = beckerOfficers(table, '2027-03-09');
    expect(beckerMar9.kind === 'ok' && beckerMar9.rows.map((r) => r.officeTitle)).toEqual([
      'Supervisor',
      'Supervisor',
      'Clerk',
    ]);
    const beckerMar14 = beckerOfficers(table, '2028-03-14');
    expect(beckerMar14.kind === 'ok' && beckerMar14.rows.map((r) => r.officeTitle)).toEqual([
      'Supervisor',
    ]);
    expect(beckerOfficers(table, '2029-01-01').kind).toBe('format');
  });
  it('streams the approved URL only without keeping the page', async () => {
    const bucket = createMemoryBucket();
    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(req, consume) {
        expect(req.transientStream).toBe(true);
        expect(req.followRedirect?.(source.url)).toBe(false);
        expect(req.url).toBe(source.url);
        const body = Buffer.from(table);
        await consume(Readable.from([body]), {
          contentType: 'text/html',
          contentLength: body.length,
          contentRange: null,
          lastModified: null,
          etag: null,
          status: 200,
        });
        return {
          kind: 'streamed',
          status: 200,
          bytes: body.length,
          aborted: false,
          finalUrl: req.url,
        };
      },
    };
    const r = await readTownships(
      fixtureContext({ bucket, fetcher, now: new Date(checkedAt) }),
      source,
    );
    expect(r.kind).toBe('ok');
    expect(bucket.keys()).toEqual([]);
  });
});
