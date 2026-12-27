import { Readable } from 'node:stream';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { bodyOfficeOf } from '../../stages/local/bodies.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import {
  readIllinoisRegister,
  registerPanel,
  parseIllinoisRegister,
  rockIsland,
  registerOfficer,
} from './il-register.ts';
import type { PdfItem } from './va.ts';

const today = '2026-12-21';
const people = [
  'Taylor Sample',
  'River Example',
  'Terry Fixture',
  'Quinn Test',
  'Casey Mock',
  'Rory Tester',
];
const cell = (x: number, y: number, str: string): PdfItem => ({ x, y, str, width: 20 });
const frame = [
  cell(30, 19, 'ROCK ISLAND COUNTY - ELECTED OFFICIALS BY JURISDICTION'),
  cell(591, 19, '8/28/2026'),
];
function panel(village = false) {
  const columns = village ? [198, 262, 325, 389, 453, 517] : [325, 389, 453, 517];
  return [
    cell(55, village ? 423 : 19, village ? 'Example Village' : 'Example Twp'),
    cell(village ? 198 : 325, village ? 435 : 32, 'Trustee'),
    ...columns.flatMap((x, i) => {
      const early = village && i < 3;
      const y = village ? 718 : 314;
      return [
        cell(x + 12, village ? 449 : 45, people[i] ?? ''),
        cell(x + 26, village ? 449 : 45, 'omitted personal address'),
        cell(x + 12, village ? 629 : 226, 'omitted phone'),
        cell(x + 31, y - 28, 'Elected'),
        cell(x + 49, y - 28, 'Term Up:'),
        cell(x + 31, y, early ? '04/04/2023' : '04/01/2025'),
        cell(x + 50, y, early ? '2027' : '2029'),
      ];
    }),
  ];
}
function fixture(village = false) {
  const seats = village ? 6 : 4;
  const u = jurisdiction('census:999999', {
    name: village ? 'Example village' : 'Example township',
    kind: village ? 'city' : 'township',
    state: 'IL',
    census_active: true,
  });
  const record = office('il-example-trustees', {
    title: u.name + ' Board of Trustees',
    jurisdiction_key: u.source_key,
    district_key: village ? 'tiger:place:1700001' : 'tiger:cousub:1716100001',
    office_type_id: village ? 'city-council' : 'township-board',
    seats,
  });
  const ref = officeRef(record.slug, {
    county_geoid: '17161',
    jurisdiction_key: u.source_key,
    jurisdiction_kind: village ? 'city' : 'township',
    district_key: record.district_key,
    office_type_id: record.office_type_id,
    seats,
    template_seats: seats,
    schedule: village ? 'il_consolidated' : 'il_township',
    term_years: 4,
    template_key: village ? 'village-trustees' : 'township-trustees',
  });
  const rows = registerPanel(rockIsland, panel(village), village, today)
    .map(directoryHolderOf)
    .filter((r) => r !== null);
  return {
    rows,
    units: [u],
    refs: [ref],
    records: new Map([[record.slug, record]]),
    offices: [bodyOfficeOf(record)],
    checkedAt: today + 'T04:00:00.000Z',
    today,
    outcomes: { [rockIsland.key]: 'ok' },
  };
}
describe('Illinois elected official registers', () => {
  it('uses both panels, keeps printed dates and never reads neighboring contact fields into evidence', () => {
    const book = { ...rockIsland, pages: 1 };
    const page = [...frame, ...panel(), ...panel(true)];
    const rows = parseIllinoisRegister(book, [page], today);
    expect(rows).toHaveLength(10);
    expect(JSON.stringify(rows)).not.toContain('omitted');
    expect(
      rows?.every((r) => r.asOf === book.asOf && r.readOn === today && r.termStart === null),
    ).toBe(true);
    expect(parseIllinoisRegister(book, [page.slice(1)], today)).toBeNull();
    expect(parseIllinoisRegister({ ...book, date: '8/29/2026' }, [page], today)).toBeNull();
    expect(parseIllinoisRegister(book, [page], '2027-01-01')).toHaveLength(10);
    expect(parseIllinoisRegister(book, [page], '2027-04-30')).toHaveLength(10);
    expect(parseIllinoisRegister(book, [page], '2027-05-01')).toBeNull();
    expect(parseIllinoisRegister(rockIsland, [page], today)).toBeNull();
  });
  it('excludes vacancies, appointments, incomplete groups, mixed terms and changed columns', () => {
    for (const [old, changed] of [
      ['Taylor Sample', 'VACANT'],
      ['River Example', 'Interim Member'],
      ['04/01/2025', '03/17/2026'],
      ['2029', '2027'],
      ['Term Up:', 'Term Starts'],
      ['Trustee', 'Commissioner'],
      ['Example Twp', 'Example Library'],
    ] as const)
      expect(
        registerPanel(
          rockIsland,
          panel().map((i) => (i.str === old ? { ...i, str: changed } : i)),
          false,
          today,
        ),
      ).toHaveLength(0);
    for (const extra of [
      cell(366, 316, '08/01/2026'),
      cell(337, 45, 'Another Fixture'),
      cell(389, 32, 'Ward 2'),
    ])
      expect(registerPanel(rockIsland, [...panel(), extra], false, today)).toHaveLength(0);
    expect(registerPanel(rockIsland, panel().slice(0, -1), false, today)).toHaveLength(0);
    expect(
      registerOfficer(
        rockIsland,
        'Example Twp',
        'Supervisor',
        'Taylor Sample, Jr.',
        '04/01/2025',
        '2029',
        today,
      )?.holder?.suffix,
    ).toBe('jr');
    expect(
      registerOfficer(
        rockIsland,
        'Example Twp',
        'Supervisor',
        'Sample, Taylor',
        '04/01/2025',
        '2029',
        today,
      ),
    ).toBeNull();
    expect(
      registerOfficer(
        rockIsland,
        'Example Twp',
        'Supervisor',
        'Taylor Sample',
        '04/01/2025',
        '2029',
        today,
      )?.officeTitle,
    ).toBe('Supervisor');
    expect(
      registerOfficer(
        rockIsland,
        'Example Twp',
        'Assessor',
        'Taylor Sample',
        '04/01/2025',
        '2029',
        today,
      ),
    ).toBeNull();
    expect(
      registerOfficer(
        rockIsland,
        'Democratic Pct Comm',
        'Example 1',
        'Taylor Sample',
        '03/17/2026',
        '2028',
        today,
      ),
    ).toBeNull();
  });
  it('places only complete four- and six-seat groups, never inferring an exact service date', () => {
    for (const village of [true, false]) {
      const f = fixture(village);
      const placed = placeDirectoryRows(f);
      expect(placed.holdings).toHaveLength(village ? 6 : 4);
      expect(
        placed.holdings.every(
          (h) => !h.since && !h.termEnd && h.proof.source_url === rockIsland.url,
        ),
      ).toBe(true);
      for (const keptDay of ['2026-12-29', '2027-01-01'])
        expect(placeDirectoryRows({ ...f, today: keptDay }).holdings).toHaveLength(village ? 6 : 4);
      for (const change of [
        { rows: f.rows.slice(1) },
        { rows: [...f.rows, ...f.rows] },
        { rows: f.rows.map((r) => ({ ...r, quote: r.quote + '?' })) },
        { rows: f.rows.map((r) => ({ ...r, as_of: today })) },
        { rows: f.rows.map((r) => ({ ...r, name: 'River Example' })) },
        { refs: f.refs.map((r) => ({ ...r, county_geoid: '17167' })) },
        { refs: f.refs.map((r) => ({ ...r, seats: 5 })) },
        { refs: [...f.refs, ...f.refs] },
        { units: f.units.map((u) => ({ ...u, census_active: false })) },
        { records: new Map([...f.records].map(([k, r]) => [k, { ...r, placeholder: true }])) },
        { today: '2027-05-01' },
        { outcomes: { [rockIsland.key]: 'format' } },
        { outcomes: { [rockIsland.key]: 'refused' } },
        { outcomes: { [rockIsland.key]: 'deferred' } },
        { checkedAt: '2026-12-22T04:00:00.000Z' },
      ])
        expect(placeDirectoryRows({ ...f, ...change }).holdings).toHaveLength(0);
    }
  });
  it('withholds changed reports and fetches only the registered source in memory', async () => {
    const bucket = createMemoryBucket();
    const calls: string[] = [];
    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(req, consume) {
        calls.push(req.url);
        expect(req.transientStream).toBe(true);
        expect(req.followRedirect?.('https://example.org/')).toBe(false);
        const bytes = Buffer.from('%PDF-changed');
        const done = await consume(Readable.from([bytes]), {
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
          aborted: done === 'abort',
        };
      },
    };
    const ctx = fixtureContext({ bucket, fetcher, now: new Date(today + 'T09:00:00.000Z') });

    expect((await readIllinoisRegister(ctx, rockIsland)).kind).toBe('format');
    expect(
      (await readIllinoisRegister(ctx, { ...rockIsland, url: 'https://example.org/' })).kind,
    ).toBe('not_found');
    expect(calls).toEqual([rockIsland.url]);

    // Serving a valid 49-page register PDF one byte longer (changed sha256) passes with identical rows.
    const validPages = Array.from({ length: 49 }, (_, idx) =>
      idx === 0 ? [...frame, ...panel(), ...panel(true)] : [...frame],
    );
    const runWith = async (payload: Buffer) => {
      const b = createMemoryBucket();
      const f: Fetcher = {
        ...fakeFetcher(b, {}),
        async stream(req, consume) {
          const done = await consume(Readable.from([payload]), {
            status: 200,
            contentType: 'application/pdf',
            etag: null,
            lastModified: null,
            contentRange: null,
            contentLength: payload.length,
          });
          return {
            kind: 'streamed',
            bytes: payload.length,
            finalUrl: req.url,
            status: 200,
            aborted: done === 'abort',
          };
        },
      };
      const c = fixtureContext({ bucket: b, fetcher: f, now: new Date(today + 'T09:00:00.000Z') });
      return readIllinoisRegister(c, rockIsland, () => Promise.resolve(validPages));
    };
    const base = await runWith(Buffer.from('%PDF-il-reg'));
    const longer = await runWith(Buffer.from('%PDF-il-reg\n'));
    expect(base.kind).toBe('ok');
    expect(longer.kind).toBe('ok');
    if (base.kind === 'ok' && longer.kind === 'ok') {
      expect(longer.rows).toHaveLength(10);
      expect(longer.rows).toEqual(base.rows);
    }
  });
});
