import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadSources } from '../../lib/data-files.ts';
import type { SourceEntry } from '../../lib/data-files.ts';
import { writeStateEditions } from '../../money/lobbying-state/editions.ts';
import { lobbyingYears } from '../../money/lobbying-state/run.ts';
import { streamFetcher, zzMetadata } from '../../money/lobbying-state/testing.ts';
import type { StreamAnswer } from '../../money/lobbying-state/testing.ts';
import { LobbyDatasetError } from '../../money/lobbying-state/types.ts';
import type { LobbyOfficialRecord } from '../../money/lobbying-state/types.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import { readFile } from 'node:fs/promises';
import {
  WA_LOBBY_EMPLOYERS,
  WA_LOBBY_FIELDS_CHANGED,
  WA_LOBBY_L7,
  WA_LOBBY_L7_FIRST_DAY,
  WA_LOBBY_SOURCES,
  createWaPdcLobbyAdapter,
} from './wa-pdc-lobby.ts';

const DIR = join(import.meta.dirname, '__fixtures__', 'wa-pdc-lobby');
const NOW = new Date('2026-12-13T12:00:00.000Z');
const EDITION = 1797217140; // 2026-12-14T02:59:00.000Z
const SOCRATA: Readonly<Record<string, string>> = {
  [WA_LOBBY_EMPLOYERS]: 'biux-xiwe',
  [WA_LOBBY_SOURCES]: '9nnw-c693',
  [WA_LOBBY_L7]: 'ef7g-tyg8',
};

async function saved(name: string): Promise<string> {
  return Buffer.from((await readSavedSample(join(DIR, name))).bytes).toString('utf8');
}

async function madeUp(name: string): Promise<string> {
  return readFile(join(DIR, name), 'utf8');
}

let sourcesCache: Promise<readonly SourceEntry[]> | null = null;
function sources(): Promise<readonly SourceEntry[]> {
  sourcesCache ??= loadSources();
  return sourcesCache;
}

async function fieldsOf(dataset: string): Promise<readonly string[]> {
  const entry = (await sources()).find((source) => source.id === dataset);
  if (entry?.fields === undefined) throw new Error(`${dataset} is not registered with fields`);
  return entry.fields;
}

type Pages = {
  /** Rows of each query by Socrata id, as pages keyed by offset. */
  readonly pages: Readonly<Record<string, Readonly<Record<number, string>>>>;
  /** The employer-name lookup's reply on biux-xiwe. */
  readonly names?: string;
  /** Column lists in place of the registered ones, by Socrata id. */
  readonly fields?: Readonly<Record<string, readonly string[]>>;
  readonly editions?: Readonly<Record<string, number>>;
  readonly refuse?: string;
};

async function harness(spec: Pages) {
  const metadata: Record<string, string> = {};
  for (const [dataset, id] of Object.entries(SOCRATA)) {
    metadata[id] = zzMetadata(
      spec.fields?.[id] ?? (await fieldsOf(dataset)),
      spec.editions?.[id] ?? EDITION,
    );
  }
  const fetcher = streamFetcher((raw): StreamAnswer | undefined => {
    const url = new URL(raw);
    const view = /^\/api\/views\/([a-z0-9-]+)\.json$/.exec(url.pathname)?.[1];
    if (view !== undefined) return { body: metadata[view] ?? '{}' };
    const id = /^\/resource\/([a-z0-9-]+)\.json$/.exec(url.pathname)?.[1] ?? '';
    if (id === spec.refuse) return { kind: 'disallowed', reason: 'blocked_host' };
    if (id === 'biux-xiwe' && (url.searchParams.get('$select') ?? '').startsWith('employer_nid')) {
      return { body: spec.names ?? '[]' };
    }
    const offset = Number(url.searchParams.get('$offset') ?? '0');
    return { body: spec.pages[id]?.[offset] ?? '[]' };
  });
  const bucket = createMemoryBucket();
  const ctx = fixtureContext({ bucket, fetcher, now: NOW });
  return { ctx, fetcher, bucket };
}

async function all<T>(items: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of items) out.push(item);
  return out;
}

const YEARS = [2024, 2025, 2026];

describe('Washington lobbying reader', () => {
  it('employer years parse and page', async () => {
    const { ctx, fetcher } = await harness({
      pages: { 'biux-xiwe': { 0: await saved('employers-2025.json') } },
    });
    const adapter = createWaPdcLobbyAdapter({ sources, pageRows: 20 });
    const rows = await all(adapter.employerYears(ctx, YEARS));
    expect(rows).toHaveLength(20);
    expect(rows[0]).toEqual({
      employerId: '16201',
      employerNameAsFiled: 'BOEING',
      year: 2025,
      compensationCents: 58_556_251,
      expensesCents: 975_653,
      sourceUrl: 'https://my.pdc.wa.gov/lobbyist/public/-/#/public/l3-report/2062187',
    });
    const urls = fetcher.requests.map((req) => req.url);
    expect(urls).toHaveLength(3);
    expect(urls[0]).toBe('https://data.wa.gov/api/views/biux-xiwe.json');
    const first = new URL(urls[1] ?? '');
    expect(first.searchParams.get('$where')).toBe('year in (2024, 2025, 2026)');
    expect(first.searchParams.get('$select')).not.toContain('employer_email');
    expect(new URL(urls[2] ?? '').searchParams.get('$offset')).toBe('20');
    expect(fetcher.requests.every((req) => req.class === 'api')).toBe(true);
    const report = adapter.report();
    expect(report.datasets[WA_LOBBY_EMPLOYERS]).toEqual({
      edition: '2026-12-14T02:59:00.000Z',
      downloaded_on: '2026-12-13',
      source_url: 'https://data.wa.gov/resource/biux-xiwe.json',
    });
    expect(report.requests).toBe(3);
    expect(report.rowsRead).toBe(20);
  });

  it('the cross-check sums the per-source rows by client and year', async () => {
    const { ctx } = await harness({
      pages: { '9nnw-c693': { 0: await saved('sources-16180-2025.json') } },
    });
    const adapter = createWaPdcLobbyAdapter({ sources, pageRows: 20 });
    if (adapter.crossCheck === undefined) throw new Error('Washington has a second source');
    const checks = await all(adapter.crossCheck(ctx, YEARS));
    // The 20 monthly rows of the fixture: compensation plus total expenses, to the cent.
    expect(checks).toEqual([{ employerId: '16180', year: 2025, totalCents: 31_036_143 }]);
  });

  it('a firm row and a type other than Employer never join another client', async () => {
    const page = JSON.stringify([
      {
        type: 'Employer',
        filing_period: '2025-01-01T00:00:00.000',
        employer_id: '900001',
        compensation: '100.00',
        total_expenses: '1.50',
      },
      {
        type: 'Employer',
        filing_period: '2025-02-01T00:00:00.000',
        employer_id: '900001',
        compensation: '100.00',
        total_expenses: '0',
      },
      {
        type: 'Employer',
        filing_period: '2024-02-01T00:00:00.000',
        employer_id: '900001',
        compensation: '7.00',
        total_expenses: '0',
      },
      {
        type: 'Employer',
        filing_period: '2025-02-01T00:00:00.000',
        employer_id: '900002',
        compensation: '5.00',
        total_expenses: '0',
      },
      {
        type: 'Lobbyist',
        filing_period: '2025-02-01T00:00:00.000',
        employer_id: '900001',
        compensation: '9.00',
        total_expenses: '0',
      },
    ]);
    const { ctx } = await harness({ pages: { '9nnw-c693': { 0: page } } });
    const adapter = createWaPdcLobbyAdapter({ sources });
    if (adapter.crossCheck === undefined) throw new Error('Washington has a second source');
    expect(await all(adapter.crossCheck(ctx, YEARS))).toEqual([
      { employerId: '900001', year: 2024, totalCents: 700 },
      { employerId: '900001', year: 2025, totalCents: 20_150 },
      { employerId: '900002', year: 2025, totalCents: 500 },
    ]);
    expect(adapter.report().rowsDropped).toEqual([{ reason: 'cross_check_not_client', count: 1 }]);
  });

  it('an L7 row keeps the employer, role and amount text and drops every filer column', async () => {
    const { ctx, fetcher } = await harness({
      pages: { 'ef7g-tyg8': { 0: await madeUp('zz-l7-1.json') } },
      names: await madeUp('zz-employer-names-1.json'),
    });
    const adapter = createWaPdcLobbyAdapter({ sources });
    const records = await all(adapter.officialRecords(ctx, YEARS));
    expect(records.map((r) => r.recordId)).toEqual(['101', '103', '105']);
    expect(records[0]).toEqual<LobbyOfficialRecord>({
      recordId: '101',
      kind: 'official_employment',
      employerId: '900001',
      employerNameAsFiled: 'Fixture Employer 1 Inc',
      officialNameAsFiled: 'Fixture Member 1',
      roleText: 'State Representative, District 1',
      year: 2025,
      amountText: '$12,000.00',
      benefitKind: 'employment',
      sourceUrl: 'https://my.pdc.wa.gov/lobbyist/public/-/#/public/l7-report/101',
    });
    // A firm's report naming its client: the employer is the client.
    expect(records[2]).toMatchObject({
      employerId: '900003',
      employerNameAsFiled: 'Fixture Employer 3',
      roleText: 'Senator',
    });
    const read = JSON.stringify(records);
    for (const filer of [
      'Fixture Lobbyist',
      '123 Fixture St',
      'Testville',
      '00000',
      'Fixture filer details',
      '800001',
      'Fixture duties',
    ]) {
      expect(read).not.toContain(filer);
    }
    const l7 = new URL(
      fetcher.requests.find((req) => req.url.includes('ef7g-tyg8.json?'))?.url ?? '',
    );
    const select = l7.searchParams.get('$select') ?? '';
    for (const column of [
      'lobbyist_name',
      'lobbyist_address',
      'lobbyist_city',
      'lobbyist_state',
      'lobbyist_postcode',
      'firm_id',
      'user_data',
    ]) {
      expect(select.split(',')).not.toContain(column);
    }
    expect(l7.searchParams.get('$where')).toBe(
      "receipt_date between '2024-01-01T00:00:00' and '2026-12-31T23:59:59'",
    );
    expect(adapter.report().rowsDropped).toEqual([
      { reason: 'no_client', count: 1 },
      { reason: 'superseded', count: 1 },
    ]);
  });

  it("reads the saved L7 reply of two legislators with their employers' names", async () => {
    const { ctx } = await harness({
      pages: { 'ef7g-tyg8': { 0: await saved('l7-legislators.json') } },
      names: await saved('employer-names-l7.json'),
    });
    const records = await all(createWaPdcLobbyAdapter({ sources }).officialRecords(ctx, YEARS));
    expect(records.map((r) => [r.recordId, r.employerId, r.employerNameAsFiled, r.year])).toEqual([
      ['15', '16215', 'BUILDING INDUSTRY ASSN OF WA', 2026],
      ['4', '48830', 'Civil Survival Project', 2024],
    ]);
    expect(records[0]?.roleText).toBe('State Legislator, Representative, District 15');
    expect(records[1]?.amountText).toBe('$170,343.26');
  });

  it('a superseded L7 row is dropped', async () => {
    const { ctx } = await harness({
      pages: { 'ef7g-tyg8': { 0: await madeUp('zz-l7-1.json') } },
      names: await madeUp('zz-employer-names-1.json'),
    });
    const adapter = createWaPdcLobbyAdapter({ sources });
    const records = await all(adapter.officialRecords(ctx, YEARS));
    expect(records.some((r) => r.recordId === '102')).toBe(false);
    expect(records.find((r) => r.recordId === '103')?.amountText).toBe('Paid at an hourly rate');
  });

  it('a changed column list fails with wa_pdc_lobby_fields_changed', async () => {
    const fields = [...(await fieldsOf(WA_LOBBY_EMPLOYERS))];
    fields[2] = 'employer_display_name';
    const { ctx, fetcher } = await harness({
      pages: { 'biux-xiwe': { 0: await saved('employers-2025.json') } },
      fields: { 'biux-xiwe': fields },
    });
    const adapter = createWaPdcLobbyAdapter({ sources });
    const failure = await all(adapter.employerYears(ctx, YEARS)).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(LobbyDatasetError);
    expect((failure as LobbyDatasetError).reason).toBe(WA_LOBBY_FIELDS_CHANGED);
    expect((failure as LobbyDatasetError).dataset).toBe(WA_LOBBY_EMPLOYERS);
    // Only the metadata was asked for: no row is requested from a changed dataset.
    expect(fetcher.requests).toHaveLength(1);
  });

  it('a refused host fails the dataset as refused', async () => {
    const { ctx } = await harness({ pages: {}, refuse: 'biux-xiwe' });
    const failure = await all(createWaPdcLobbyAdapter({ sources }).employerYears(ctx, YEARS)).catch(
      (error: unknown) => error,
    );
    expect((failure as LobbyDatasetError).reason).toBe('refused');
  });

  it('changed compares each dataset edition with the stored editions', async () => {
    const { ctx } = await harness({ pages: {} });
    expect(await createWaPdcLobbyAdapter({ sources }).changed(ctx)).toBe(true);
    const stored = new Date(EDITION * 1000).toISOString();
    await writeStateEditions(ctx, 'WA', {
      [WA_LOBBY_EMPLOYERS]: stored,
      [WA_LOBBY_SOURCES]: stored,
      [WA_LOBBY_L7]: stored,
    });
    expect(await createWaPdcLobbyAdapter({ sources }).changed(ctx)).toBe(false);
    await writeStateEditions(ctx, 'WA', {
      [WA_LOBBY_EMPLOYERS]: stored,
      [WA_LOBBY_SOURCES]: '2026-01-01T00:00:00.000Z',
      [WA_LOBBY_L7]: stored,
    });
    expect(await createWaPdcLobbyAdapter({ sources }).changed(ctx)).toBe(true);
  });
});

describe('Washington lobbying from 2018', () => {
  const FROM_2018 = lobbyingYears('2026-12-14');

  it('employers and sources are asked for every year from 2018, and a 2018 employer year is read', async () => {
    // The saved 2025 employers reply, its first row filed for 2018 and its second for 2017.
    const rows = JSON.parse(await saved('employers-2025.json')) as Record<string, unknown>[];
    const page = JSON.stringify(
      rows.map((row, i) =>
        i === 0 ? { ...row, year: '2018' } : i === 1 ? { ...row, year: '2017' } : row,
      ),
    );
    const { ctx, fetcher } = await harness({
      pages: {
        'biux-xiwe': { 0: page },
        '9nnw-c693': { 0: await saved('sources-16180-2025.json') },
      },
    });
    const adapter = createWaPdcLobbyAdapter({ sources, pageRows: 20 });
    const years = await all(adapter.employerYears(ctx, FROM_2018));
    expect(years.find((row) => row.employerId === '16201')).toMatchObject({
      year: 2018,
      employerNameAsFiled: 'BOEING',
    });
    // The 2017 row is outside the window.
    expect(years.some((row) => row.employerId === '16088')).toBe(false);
    expect(years).toHaveLength(19);
    if (adapter.crossCheck === undefined) throw new Error('Washington has a second source');
    await all(adapter.crossCheck(ctx, FROM_2018));
    const where = fetcher.requests
      .map((req) => new URL(req.url))
      .filter((url) => url.pathname.startsWith('/resource/'))
      .map((url) => url.searchParams.get('$where'));
    expect(where).toContain('year in (2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026)');
    expect(where).toContain(
      "type = 'Employer' and filing_period between '2018-01-01T00:00:00' and '2026-12-31T23:59:59'",
    );
  });

  it('L7 is asked for from its first day, 2023-11-28, and a window before it asks nothing', async () => {
    expect(WA_LOBBY_L7_FIRST_DAY).toBe('2023-11-28');
    const { ctx, fetcher } = await harness({
      pages: { 'ef7g-tyg8': { 0: await madeUp('zz-l7-1.json') } },
      names: await madeUp('zz-employer-names-1.json'),
    });
    await all(createWaPdcLobbyAdapter({ sources }).officialRecords(ctx, FROM_2018));
    const l7 = fetcher.requests
      .map((req) => new URL(req.url))
      .find((url) => url.pathname === '/resource/ef7g-tyg8.json');
    expect(l7?.searchParams.get('$where')).toBe(
      "receipt_date between '2023-11-28T00:00:00' and '2026-12-31T23:59:59'",
    );

    const before = await harness({ pages: {} });
    const records = await all(
      createWaPdcLobbyAdapter({ sources }).officialRecords(before.ctx, [2018, 2019, 2020]),
    );
    expect(records).toEqual([]);
    expect(before.fetcher.requests).toEqual([]);
  });
});
