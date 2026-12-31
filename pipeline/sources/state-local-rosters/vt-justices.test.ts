import { VT_TOWN_CANDIDATES } from '../nh-vt-town-candidates.ts';
import { NE_UNION_SCHOOL_BOARDS_VT } from './ne-union-school-boards.ts';
import { OPEN_DATA_WORKS_OFFICIALS } from './open-data-works.ts';
import { VT_DEMOCRATIC_STATE_COMMITTEE } from './state-party-batch19.ts';
import { VT_NOV_2026_WINNERS_ID } from './vt-nov-2026-winners.ts';
import { VT_SCHOOL_BOARDS_ID } from './vt-school-boards.ts';
import { VT_CLERKS_TREASURERS } from './vt-clerks.ts';
import { VT_SAS_STATES_ATTORNEYS } from './vt-sas-states-attorneys.ts';
import { vtBooks } from './vt-towns.ts';
import { VT_TOWN_MEETINGS } from './vt-town-meetings-2026.ts';
import { VT_MUNICIPAL_WEBSITES } from './vt-websites.ts';
import { Readable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { LOCAL_ROSTERS, directoryHolderOf, ROSTER_REFRESH_DAYS } from '../../stages/s09-local.ts';
import { directorySchedule } from '../../stages/local/directory-access.ts';
import { vtJusticeHoldings } from '../../stages/local/vt-justices.ts';
import type { RosterRead, StoredDirectories } from '../../stages/local/state.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  justiceClass,
  justiceGroups,
  justiceUnits,
  readVtJustices,
  VT_JP,
  VT_JP_URL,
} from './vt-justices.ts';

const day = '2026-12-20',
  at = day + 'T09:00:00.000Z';
const cell = (x: number, y: number, str: string) => ({ x, y, str, width: 20 });
const header = [
  cell(22, 579, 'Last Updated:'),
  cell(60, 579, '12/4/2025'),
  cell(261, 558, '2025 - 2026 VERMONT JUSTICES OF THE PEACE'),
  cell(593, 578, 'Orange highlight = Information valid as of 2024'),
  cell(24, 542, 'COUNTY'),
  cell(60, 542, 'TOWN'),
  cell(125, 542, 'NAME'),
];
const page = (county = 'Addison', name = 'Shoreham') => [
  ...header,
  cell(23, 533, county),
  cell(60, 533, name),
  cell(125, 533, 'Avery Sample'),
  cell(245, 533, 'omit@example.org'),
];
const next = (name = 'Robin Example') => [...header, cell(125, 533, name)];
function fixture() {
  const unit = jurisdiction('census:5000165050', {
    name: 'Shoreham town',
    kind: 'township',
    state: 'VT',
    population: 1260,
    census_active: true,
  });
  const shape = {
    jurisdiction_key: unit.source_key,
    district_key: 'tiger:cousub:5000165050',
    office_type_id: 'trial-judge',
    seats: 7,
    body_size: 7,
    partisan: true,
    term_years: 2,
  };
  const o = office('vt-justice', { ...shape, title: 'Justice of the peace, Shoreham town' });
  const ref = officeRef(o.slug, {
    ...shape,
    template_key: 'justices-of-the-peace-town-1000',
    jurisdiction_kind: 'township',
    county_geoid: '50001',
    schedule: 'vt_court_jp',
    track_set: 'vt_court_jp',
    population: 1260,
    template_seats: 7,
  });
  const rows = (justiceGroups([page(), next()], day)?.rows ?? [])
    .map(directoryHolderOf)
    .filter((r) => r !== null);
  const read: RosterRead<StoredDirectories> = {
    state: 'VT',
    source: 'directories',
    read_at: at,
    read_on: day,
    payload: { rows, outcomes: { [VT_JP]: 'ok' } },
  };
  return {
    read,
    units: [unit] as const,
    refs: [ref] as const,
    records: new Map([[o.slug, o]]),
    today: day,
    blocked: new Set<string>(),
    o,
  };
}
describe('Vermont justice register', () => {
  it('requires the Census seat bands and distinguishes municipal geography', () => {
    expect(
      [999, 1000, 1999, 2000, 2999, 3000, 4999, 5000].map((n) => justiceClass(n)?.seats),
    ).toEqual([undefined, 7, 7, 10, 10, 12, 12, 15]);
    expect(new Set(justiceUnits.map((u) => u.district)).size).toBe(136);
    expect(new Set(justiceUnits.map((u) => u.label)).size).toBe(136);
    expect(justiceUnits.find((u) => u.label === 'Newport City')).toMatchObject({
      seats: 12,
      district: 'tiger:place:5048850',
      countyCode: '50019',
      kind: 'city',
    });
    expect(
      justiceUnits.find((u) => u.label === 'Addison' || u.label === 'Essex Junction City'),
    ).toBeUndefined();
  });
  it('reads continued names only, retaining the source date and ignoring contacts', () => {
    const r = justiceGroups([page(), next()], day);
    expect(r?.rows.map((row) => row.holder?.full)).toEqual(['Avery Sample', 'Robin Example']);
    expect(JSON.stringify(r)).not.toContain('@');
    expect(r?.rows[0]).toMatchObject({ asOf: '2025-12-04', readOn: day, sourceUrl: VT_JP_URL });
    expect(justiceGroups([page(), page()], day)).toBeNull();
    expect(justiceGroups([page(), next().slice(1)], day)).toBeNull();
    expect(justiceGroups([next()], day)).toBeNull();
    for (const pages of [
      [page('Orange'), next()],
      [page('Addison', 'Addison'), next()],
      [page()],
      [page(), next(), next('Casey Person')],
      [page(), next('Vacant Seat')],
      [page(), next('Avery Sample')],
      [page(), next('Interim Clerk')],
      [page(), next('Example, Robin')],
      [page(), next('Robin Example, Esq.')],
    ])
      expect(justiceGroups(pages, day)?.rows).toEqual([]);
    const suffixed = justiceGroups([page(), next('Robin Example, Jr.')], day);
    expect(suffixed?.rows.map((row) => [row.holder?.full, row.holder?.suffix])).toEqual([
      ['Avery Sample', null],
      ['Robin Example, Jr.', 'jr'],
    ]);
    const f = fixture();
    const rows = (suffixed?.rows ?? []).map(directoryHolderOf).filter((row) => row !== null);
    expect(
      vtJusticeHoldings({ ...f, read: { ...f.read, payload: { ...f.read.payload, rows } } }),
    ).toHaveLength(2);
  });
  it('accepts a full printed group below capacity without inferring vacancies or service dates', () => {
    const f = fixture();
    const r = vtJusticeHoldings(f);
    expect(r).toHaveLength(2);
    expect(r[0]).toMatchObject({
      since: null,
      termEnd: null,
      seatLabel: null,
      proof: { checked_at: at, quote: expect.stringContaining('12/4/2025') },
    });
    const [ref] = f.refs,
      [unit] = f.units;
    expect(vtJusticeHoldings({ ...f, blocked: new Set([ref.slug]) })).toEqual([]);
    expect(vtJusticeHoldings({ ...f, units: [unit, unit] })).toEqual([]);
    expect(
      vtJusticeHoldings({
        ...f,
        units: [{ ...unit, population: 2000 }],
        refs: [{ ...ref, population: 2000 }],
      }),
    ).toEqual([]);
    for (const change of [
      { seats: 8 },
      { template_seats: 5 },
      { district_key: 'other' },
      { county_geoid: '50003' },
      { template_key: 'justices-of-the-peace-city-1000' },
    ])
      expect(vtJusticeHoldings({ ...f, refs: [{ ...ref, ...change }] })).toEqual([]);
    for (const change of [{ body_size: 2 }, { title: 'Other' }, { placeholder: true }])
      expect(
        vtJusticeHoldings({ ...f, records: new Map([[ref.slug, { ...f.o, ...change }]]) }),
      ).toEqual([]);
  });
  it('revalidates the entire cached group and original check, and stops before Feb 1', () => {
    const f = fixture(),
      { read } = f,
      { rows } = read.payload;
    for (const change of [
      { as_of: day },
      { quote: 'other' },
      { source_url: 'https://example.org' },
      { term_start: day },
      { name: 'Another Example' },
    ]) {
      const altered = rows.map((r, i) => (i === 0 ? { ...r, ...change } : r));
      expect(
        vtJusticeHoldings({ ...f, read: { ...read, payload: { ...read.payload, rows: altered } } }),
      ).toEqual([]);
    }
    for (const change of [
      { rows: rows.slice(1) },
      { outcomes: { [VT_JP]: 'format' } },
      { outcomes: { [VT_JP]: 'fetch_error' } },
    ]) {
      expect(
        vtJusticeHoldings({ ...f, read: { ...read, payload: { ...read.payload, ...change } } }),
      ).toEqual([]);
    }
    const later = {
      ...read,
      read_at: '2026-12-28T09:00:00Z',
      read_on: '2026-12-28',
      payload: { ...read.payload, attempted_at: { [VT_JP]: at } },
    };
    expect(vtJusticeHoldings({ ...f, today: later.read_on, read: later })).toMatchObject([
      { proof: { checked_at: at } },
      { proof: { checked_at: at } },
    ]);
    expect(vtJusticeHoldings({ ...f, today: '2027-02-01', read: later })).toEqual([]);
    expect(justiceGroups([page(), next()], '2027-01-31')?.rows).toHaveLength(2);
    expect(justiceGroups([page(), next()], '2027-02-01')?.rows).toHaveLength(2);
    expect(justiceGroups([page(), next()], '2028-02-01')?.rows).toHaveLength(0);
  });
  it('uses one weekly transient request and flags any replacement for review', async () => {
    const bucket = createMemoryBucket();
    const warn = vi.fn();
    let attempts = 0;
    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(req, consume) {
        attempts++;
        expect(req).toMatchObject({
          state: 'VT',
          url: VT_JP_URL,
          class: 'adapter',
          maxBytes: 1_000_000,
          transientStream: true,
        });
        expect(req.followRedirect?.('https://other.example/')).toBe(false);
        const bytes = Buffer.from('%PDF-replacement');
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
    const ctx = fixtureContext({ bucket, fetcher, now: new Date(at) });
    expect((await loadSources()).find((s) => s.id === VT_JP)).toMatchObject({
      state: 'VT',
      url: VT_JP_URL,
      cadence: 'weekly',
    });
    const reads = await LOCAL_ROSTERS.directories(
      { ...ctx, log: { ...ctx.log, warn } },
      'VT',
      new Set([
        ...vtBooks.map((b) => b.key),
        VT_CLERKS_TREASURERS.key,
        VT_MUNICIPAL_WEBSITES.key,
        VT_SAS_STATES_ATTORNEYS.key,
        VT_DEMOCRATIC_STATE_COMMITTEE.key,
        VT_NOV_2026_WINNERS_ID,
        VT_SCHOOL_BOARDS_ID,
        NE_UNION_SCHOOL_BOARDS_VT.key,
        VT_TOWN_MEETINGS.key,
        VT_TOWN_CANDIDATES.key,
        'vt-town-reports',
        OPEN_DATA_WORKS_OFFICIALS.key,
        'civicpatch-verified-vt',
      ]),
    );
    expect(reads).toEqual([{ kind: 'format', directory: VT_JP, url: VT_JP_URL }]);
    expect(warn).toHaveBeenCalledWith(
      'local.vt_justices_release_changed',
      expect.objectContaining({ directory: VT_JP }),
    );
    expect((await readVtJustices({ ...ctx, today: '2027-02-01' })).kind).toBe('format');
    expect((await readVtJustices({ ...ctx, today: '2026-12-19' })).kind).toBe('not_found');
    expect(bucket.keys()).toEqual([]);
    expect(attempts).toBe(2);
    const { read } = fixture();
    expect(directorySchedule(read, new Date('2026-12-20'), ROSTER_REFRESH_DAYS).due).toBe(false);
    expect(directorySchedule(read, new Date('2026-12-21'), ROSTER_REFRESH_DAYS).due).toBe(true);
  });

  it('accepts a valid 43-page justice PDF served one byte longer when form and counts pass', async () => {
    // 248 unique towns, 1898 total printed names: Shoreham (2 valid names) + 247 other towns totaling 1896 names
    // (167 towns with 8 names + 80 towns with 7 names = 1336 + 560 = 1896), all positioned within y ∈ (33, 542).
    const fullPages: ReturnType<typeof page>[] = Array.from({ length: 43 }, () => [...header]);
    fullPages[0]?.push(
      cell(23, 533, 'Addison'),
      cell(60, 533, 'Shoreham'),
      cell(125, 533, 'Avery Sample'),
      cell(125, 520, 'Robin Example'),
    );
    for (let t = 0; t < 247; t++) {
      const targetPage = fullPages[1 + (t % 42)];
      const namesForTown = t < 167 ? 8 : 7;
      const startY = 530 - Math.floor(t / 42) * 80;
      for (let k = 0; k < namesForTown; k++) {
        const y = startY - k * 8;
        if (k === 0) {
          targetPage?.push(cell(23, y, 'Orange'), cell(60, y, `SampleTown${String(t)}`));
        }
        targetPage?.push(cell(125, y, `Alex Person${String(k)}`));
      }
    }
    const run = async (payload: Buffer) => {
      const bucket = createMemoryBucket();
      const fetcher: Fetcher = {
        ...fakeFetcher(bucket, {}),
        async stream(req, consume) {
          await consume(Readable.from([payload]), {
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
            aborted: false,
          };
        },
      };
      const ctx = fixtureContext({ bucket, fetcher, now: new Date(at) });
      return readVtJustices(ctx, () => Promise.resolve(fullPages));
    };
    const base = await run(Buffer.from('%PDF-vt-jp'));
    const longer = await run(Buffer.from('%PDF-vt-jp\n'));
    expect(base.kind).toBe('ok');
    expect(longer.kind).toBe('ok');
    if (base.kind === 'ok' && longer.kind === 'ok') {
      expect(longer.rows).toHaveLength(2);
      expect(longer.rows).toEqual(base.rows);
    }
  });
});
