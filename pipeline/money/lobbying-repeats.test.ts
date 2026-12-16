import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { loadSources } from '../lib/data-files.ts';
import type { SourceEntry } from '../lib/data-files.ts';
import type { FetchRequest, Fetcher, StreamResult } from '../lib/fetch/types.ts';
import { fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  CO_LOBBY_FIELDS_CHANGED,
  CO_LOBBY_INCOME,
  FL_LOBBY_COMPENSATION,
  FL_LOBBY_FIELDS_CHANGED,
  LOBBYING_REPEAT_ADAPTERS,
  MN_LOBBY_FIELDS_CHANGED,
  MN_LOBBY_PRINCIPALS,
  SOURCE_IDS,
  createCoLobbyAdapter,
  createFlLobbyAdapter,
  createMnLobbyAdapter,
  filedCents,
  flCompensationCents,
  flCompensationFiles,
  nameEmployerId,
} from './lobbying-repeats.ts';
import { writeStateEditions } from './lobbying-state/editions.ts';
import { buildStateLobbyingRows } from './lobbying-state/run.ts';
import { StateLobbyingRowSchema, personalFields } from './lobbying-state/rows.ts';
import { fixturePeople, fixtureReview, zzMetadata } from './lobbying-state/testing.ts';
import { LobbyDatasetError } from './lobbying-state/types.ts';
import type { LobbyEmployerYear, StateLobbyingAdapter } from './lobbying-state/types.ts';

// Every name, address and figure below is made up: Fixture Employer, Fixture Lobbyist and
// Fixture Firm are not real filers.

const NOW = new Date('2026-12-15T12:00:00.000Z');
const YEARS = [2024, 2025, 2026];

let sourcesCache: Promise<readonly SourceEntry[]> | null = null;
function sources(): Promise<readonly SourceEntry[]> {
  sourcesCache ??= loadSources();
  return sourcesCache;
}

async function entry(id: string): Promise<SourceEntry & { fields: readonly string[] }> {
  const found = (await sources()).find((source) => source.id === id);
  if (found?.fields === undefined) throw new Error(`${id} is not registered with fields`);
  return found as SourceEntry & { fields: readonly string[] };
}

/** `sources` with one entry's fields replaced. */
async function withFields(
  id: string,
  change: (fields: readonly string[]) => string[],
): Promise<() => Promise<readonly SourceEntry[]>> {
  const changed = (await sources()).map((source) =>
    source.id === id ? { ...source, fields: change(source.fields ?? []) } : source,
  );
  return () => Promise.resolve(changed);
}

type Reply = {
  readonly body: string;
  readonly status?: number;
  readonly contentType?: string;
  readonly etag?: string | null;
  readonly lastModified?: string | null;
};
type ReplyOrRefusal = Reply | { readonly refuse: 'challenge' | 'disallowed' };
type FakeFetcher = Fetcher & { readonly requests: FetchRequest[] };

/** Answers each request from `answer`; a request it does not know fails as a network error. */
function fakeFetcher(answer: (url: string) => ReplyOrRefusal | undefined): FakeFetcher {
  const requests: FetchRequest[] = [];
  return {
    requests,
    fetch: () => Promise.reject(new Error('the readers never use fetch')),
    download: () => Promise.reject(new Error('the readers never download')),
    async stream(req, consume): Promise<StreamResult> {
      requests.push(req);
      const found = answer(req.url);
      if (found === undefined) return { kind: 'error', status: null, reason: 'network' };
      if ('refuse' in found) {
        return found.refuse === 'challenge'
          ? { kind: 'challenge', status: 403 }
          : { kind: 'disallowed', reason: 'blocked_host' };
      }
      const bytes = Buffer.from(found.body, 'utf8');
      const status = found.status ?? 200;
      const done = await consume(Readable.from([bytes]), {
        status,
        contentType: found.contentType ?? 'application/json',
        etag: found.etag ?? null,
        lastModified: found.lastModified ?? null,
        contentRange: null,
        contentLength: bytes.byteLength,
      });
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status,
        bytes: bytes.byteLength,
        aborted: done === 'abort',
      };
    },
  };
}

function contextOf(fetcher: Fetcher, bucket = createMemoryBucket()) {
  return fixtureContext({ bucket, fetcher, now: NOW });
}

async function all<T>(items: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of items) out.push(item);
  return out;
}

async function failureOf(run: Promise<unknown>): Promise<LobbyDatasetError> {
  const failure = await run.then(
    () => null,
    (error: unknown) => error,
  );
  if (!(failure instanceof LobbyDatasetError)) throw new Error('expected a dataset failure');
  return failure;
}

/** The rows the run builds from an adapter's employer years under a reviewed fixture table. */
function buildRows(
  adapter: StateLobbyingAdapter,
  state: string,
  employerYears: readonly LobbyEmployerYear[],
  employers: { key: string; display_name: string; spellings: string[] }[],
) {
  return buildStateLobbyingRows({
    state,
    review: fixtureReview({
      state,
      employers: employers.map((e) => ({ ...e, kind: 'organisation' as const, entity: null })),
      officials: [],
      not_organisation: [],
    }),
    people: fixturePeople(),
    keyDatasets: adapter.keyDatasets,
    employerYears,
    officials: [],
    crossChecks: null,
    checkedAt: NOW.toISOString(),
  });
}

describe('the repeat adapters', () => {
  it('register Colorado, Minnesota and Florida in rank order with their datasets', async () => {
    expect(LOBBYING_REPEAT_ADAPTERS.map((e) => [e.id, e.state])).toEqual([
      ['co-lobby', 'CO'],
      ['mn-lobby', 'MN'],
      ['fl-lobby', 'FL'],
    ]);
    const registered = new Map((await sources()).map((source) => [source.id, source]));
    for (const id of SOURCE_IDS) {
      const source = registered.get(id);
      expect(source?.cadence).toBe('daily');
      expect(source?.schedule).toEqual({
        workflow: 'pipeline-money.yml',
        job: 'lobbying',
        cron: '47 10 * * *',
      });
      expect(source?.terms_url).toMatch(/^https:\/\//);
      expect(source?.fields?.length).toBeGreaterThan(0);
    }
    for (const e of LOBBYING_REPEAT_ADAPTERS) {
      const adapter = e.create();
      expect([adapter.id, adapter.state]).toEqual([e.id, e.state]);
      expect('crossCheck' in adapter).toBe(false);
    }
  });

  it('amounts read as filed: four decimals, commas and a dollar sign; ranges and words do not', () => {
    expect(filedCents('42000.0000')).toBe(4_200_000);
    expect(filedCents('.0000')).toBe(0);
    expect(filedCents('$53,000.00')).toBe(5_300_000);
    expect(filedCents('1415.5')).toBe(141_550);
    expect(filedCents('-262.49')).toBe(-26_249);
    expect(filedCents('10.0050')).toBeNull();
    expect(filedCents('$1.00-$9,999.00')).toBeNull();
    expect(filedCents('about 100')).toBeNull();
    expect(filedCents('')).toBeNull();
    expect(flCompensationCents('$0.00')).toBe(0);
    expect(flCompensationCents('$125,000.00')).toBe(12_500_000);
    expect(flCompensationCents('$10,000.00-$19,999.00')).toBeNull();
  });

  it('a name without an id gets one id for every spelling that normalises alike', () => {
    const id = nameEmployerId('Fixture Employer 1, Inc.');
    expect(id).toMatch(/^[0-9a-f]{16}$/);
    expect(nameEmployerId('FIXTURE EMPLOYER 1 INC')).toBe(id);
    expect(nameEmployerId('Fixture Employer 2')).not.toBe(id);
    expect(nameEmployerId('Fixture Local 1')).not.toBe(nameEmployerId('Fixture Local 2'));
    expect(nameEmployerId(' . ')).toBeNull();
  });
});

// ---- Colorado ---------------------------------------------------------------------------------

const CO_META = 'https://data.colorado.gov/api/views/dxfk-9ifj.json';
const CO_RESOURCE = 'https://data.colorado.gov/resource/dxfk-9ifj.json';
const CO_UPDATED = 1_797_340_802; // 2026-12-15T13:20:02Z

/** The grouped replies, in the order the query asks for them (client, then year). */
const CO_GROUPS = [
  { clientname: 'Fixture Employer 1', income_year: '2025', income_total: '12000.00' },
  { clientname: 'Fixture Employer 1', income_year: '2026', income_total: '3500.50' },
  { clientname: 'FIXTURE EMPLOYER 1', income_year: '2026', income_total: '499.50' },
  { clientname: 'Fixture Employer 2', income_year: '2025', income_total: '-250.00' },
  { clientname: 'Fixture Employer 3', income_year: '2026', income_total: 'n/a' },
  { clientname: '', income_year: '2026', income_total: '10.00' },
  { clientname: 'Fixture Employer 4', income_year: '2019', income_total: '10.00' },
];

async function coFetcher(opts: { fields?: readonly string[]; updated?: number } = {}) {
  const fields = opts.fields ?? (await entry(CO_LOBBY_INCOME)).fields;
  return fakeFetcher((url) => {
    if (url === CO_META) return { body: zzMetadata(fields, opts.updated ?? CO_UPDATED) };
    if (url.startsWith(`${CO_RESOURCE}?`)) {
      const params = new URL(url).searchParams;
      const offset = Number(params.get('$offset'));
      const limit = Number(params.get('$limit'));
      return { body: JSON.stringify(CO_GROUPS.slice(offset, offset + limit)) };
    }
    return undefined;
  });
}

describe('Colorado lobbying reader', () => {
  it('employer years parse from the grouped income and page', async () => {
    const fetcher = await coFetcher();
    const adapter = createCoLobbyAdapter({ sources, pageRows: 3 });
    const rows = await all(adapter.employerYears(contextOf(fetcher), YEARS));
    const one = nameEmployerId('Fixture Employer 1');
    expect(rows).toEqual([
      {
        employerId: one,
        employerNameAsFiled: 'Fixture Employer 1',
        year: 2025,
        compensationCents: 1_200_000,
        expensesCents: null,
        sourceUrl: CO_RESOURCE,
      },
      {
        employerId: one,
        employerNameAsFiled: 'Fixture Employer 1',
        year: 2026,
        compensationCents: 350_050,
        expensesCents: null,
        sourceUrl: CO_RESOURCE,
      },
      {
        // A spelling that differs only in case shares the id.
        employerId: one,
        employerNameAsFiled: 'FIXTURE EMPLOYER 1',
        year: 2026,
        compensationCents: 49_950,
        expensesCents: null,
        sourceUrl: CO_RESOURCE,
      },
    ]);
    // The metadata, then three pages of three, three and one rows.
    expect(fetcher.requests.map((req) => new URL(req.url).searchParams.get('$offset'))).toEqual([
      null,
      '0',
      '3',
      '6',
    ]);
    expect(fetcher.requests.every((req) => req.class === 'api' && req.state === 'CO')).toBe(true);
    const report = adapter.report();
    expect(report.datasets[CO_LOBBY_INCOME]).toEqual({
      edition: '2026-12-15T13:20:02.000Z',
      downloaded_on: '2026-12-15',
      source_url: CO_RESOURCE,
    });
    expect(report.rowsRead).toBe(7);
    expect(report.requests).toBe(4);
    expect(report.rowsDropped).toEqual([
      { reason: 'negative_amount', count: 1 },
      { reason: 'row_unreadable', count: 2 },
      { reason: 'unparsable_amount', count: 1 },
    ]);
  });

  it('asks only for the client, the year and the summed income, never a lobbyist column', async () => {
    const fetcher = await coFetcher();
    await all(createCoLobbyAdapter({ sources }).employerYears(contextOf(fetcher), YEARS));
    const query = new URL(fetcher.requests[1]?.url ?? '').searchParams;
    expect(query.get('$select')).toBe(
      'clientname,date_extract_y(dateincomereceived) as income_year,sum(incomeamount) as income_total',
    );
    expect(query.get('$group')).toBe('clientname,income_year');
    expect(query.get('$where')).toBe(
      "dateincomereceived between '2024-01-01T00:00:00' and '2026-12-31T23:59:59'",
    );
    for (const req of fetcher.requests) {
      expect(decodeURIComponent(req.url)).not.toMatch(/lobbyist|clientzip|firm/i);
    }
  });

  it('official records: the state names none, and none is asked for', async () => {
    const fetcher = await coFetcher();
    expect(
      await all(createCoLobbyAdapter({ sources }).officialRecords(contextOf(fetcher), YEARS)),
    ).toEqual([]);
    expect(fetcher.requests).toHaveLength(0);
  });

  it('a changed column list fails with co_lobby_fields_changed', async () => {
    const registered = (await entry(CO_LOBBY_INCOME)).fields;
    const fetcher = await coFetcher({
      fields: registered.map((name) => (name === 'clientname' ? 'client_name' : name)),
    });
    const failure = await failureOf(
      all(createCoLobbyAdapter({ sources }).employerYears(contextOf(fetcher), YEARS)),
    );
    expect([failure.dataset, failure.reason]).toEqual([CO_LOBBY_INCOME, CO_LOBBY_FIELDS_CHANGED]);
    // Only the metadata was asked for.
    expect(fetcher.requests).toHaveLength(1);
    // A registered list that has lost a column read fails the same way.
    const lost = await withFields(CO_LOBBY_INCOME, (fields) =>
      fields.filter((name) => name !== 'incomeamount'),
    );
    const second = await failureOf(
      all(
        createCoLobbyAdapter({ sources: lost }).employerYears(
          contextOf(await coFetcher({ fields: registered.filter((n) => n !== 'incomeamount') })),
          YEARS,
        ),
      ),
    );
    expect(second.reason).toBe(CO_LOBBY_FIELDS_CHANGED);
  });

  it('a refused host fails the dataset as refused', async () => {
    const fetcher = fakeFetcher(() => ({ refuse: 'challenge' }));
    const failure = await failureOf(
      all(createCoLobbyAdapter({ sources }).employerYears(contextOf(fetcher), YEARS)),
    );
    expect(failure.reason).toBe('refused');
  });

  it('changed compares rowsUpdatedAt with the stored edition', async () => {
    const bucket = createMemoryBucket();
    const fetcher = await coFetcher();
    const ctx = contextOf(fetcher, bucket);
    expect(await createCoLobbyAdapter({ sources }).changed(ctx)).toBe(true);
    await writeStateEditions(ctx, 'CO', { [CO_LOBBY_INCOME]: '2026-12-15T13:20:02.000Z' });
    expect(await createCoLobbyAdapter({ sources }).changed(ctx)).toBe(false);
    const later = contextOf(await coFetcher({ updated: CO_UPDATED + 86_400 }), bucket);
    expect(await createCoLobbyAdapter({ sources }).changed(later)).toBe(true);
  });

  it('two spellings of one reviewed client sum into one employer year through the run', async () => {
    const adapter = createCoLobbyAdapter({ sources });
    const years = await all(adapter.employerYears(contextOf(await coFetcher()), YEARS));
    const built = buildRows(adapter, 'CO', years, [
      {
        key: 'lobby-employer:CO:fixture-employer-1',
        display_name: 'Fixture Employer One',
        spellings: ['Fixture Employer 1'],
      },
    ]);
    const id = nameEmployerId('Fixture Employer 1') ?? '';
    expect(built.rows.map((r) => [r.source_key, r.compensation_cents, r.expenses_cents])).toEqual([
      [`lobby:CO:${CO_LOBBY_INCOME}:${id}-2025`, 1_200_000, null],
      [`lobby:CO:${CO_LOBBY_INCOME}:${id}-2026`, 400_000, null],
    ]);
    expect(built.rows[1]?.employer_names_as_filed).toEqual(['Fixture Employer 1']);
    for (const row of built.rows) {
      expect(StateLobbyingRowSchema.safeParse(row).success).toBe(true);
      expect(personalFields(row)).toEqual([]);
      expect([row.kind, row.cross_check, row.employer_display_name]).toEqual([
        'employer_year',
        'single_source',
        'Fixture Employer One',
      ]);
    }
  });
});

// ---- Minnesota --------------------------------------------------------------------------------

const MN_URL =
  'https://cfb.mn.gov/reports-and-data/self-help/data-downloads/lobbying/?download=-728390027';

function mnCsv(header: readonly string[], rows: readonly (readonly string[])[]): string {
  const cell = (value: string): string =>
    /[",\s]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
  return [header, ...rows].map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
}

const MN_ROWS = [
  // Principal, Entity ID, Report Year, PUC, Legislative, Administrative, MGU, General, Total spent
  [
    'Fixture Employer 11',
    '9001',
    '2023',
    '.0000',
    '.0000',
    '.0000',
    '.0000',
    '5000.0000',
    '5000.0000',
  ],
  [
    'Fixture Employer 11',
    '9001',
    '2025',
    '.0000',
    '1000.0000',
    '.0000',
    '.0000',
    '41000.0000',
    '42000.0000',
  ],
  [
    'Fixture Employer 11, Inc.',
    '9001',
    '2024',
    '.0000',
    '.0000',
    '.0000',
    '.0000',
    '38500.0000',
    '38500.0000',
  ],
  [
    'Fixture Employer 12',
    '9002',
    '2025',
    '25121.0000',
    '.0000',
    '.0000',
    '.0000',
    '.0000',
    '25121.0000',
  ],
  ['Fixture Employer 13', '9003', '2025', '.0000', '.0000', '.0000', '.0000', '.0000', '.0000'],
  ['Fixture Employer 14', 'x9004', '2025', '.0000', '.0000', '.0000', '.0000', '.0000', '1.0000'],
  ['Fixture Employer 15', '9005', '2025', '.0000', '.0000', '.0000', '.0000', '.0000', '12.3456'],
];

async function mnFetcher(opts: { header?: readonly string[]; contentType?: string } = {}) {
  const header = opts.header ?? (await entry(MN_LOBBY_PRINCIPALS)).fields;
  const body = mnCsv(header, MN_ROWS);
  return fakeFetcher((url) =>
    url === MN_URL
      ? { body, contentType: opts.contentType ?? 'application/octet-stream' }
      : undefined,
  );
}

describe('Minnesota lobbying reader', () => {
  it('employer years parse from the principals file by Board id', async () => {
    const fetcher = await mnFetcher();
    const adapter = createMnLobbyAdapter({ sources });
    const rows = await all(adapter.employerYears(contextOf(fetcher), YEARS));
    expect(rows.map((r) => [r.employerId, r.employerNameAsFiled, r.year, r.expensesCents])).toEqual(
      [
        ['9001', 'Fixture Employer 11, Inc.', 2024, 3_850_000],
        ['9001', 'Fixture Employer 11', 2025, 4_200_000],
        ['9002', 'Fixture Employer 12', 2025, 2_512_100],
        ['9003', 'Fixture Employer 13', 2025, 0],
        ['9005', 'Fixture Employer 15', 2025, null],
      ],
    );
    expect(rows.every((r) => r.compensationCents === null && r.sourceUrl === MN_URL)).toBe(true);
    expect(fetcher.requests).toEqual([
      { url: MN_URL, class: 'dataset', state: 'MN', maxBytes: 50_000_000 },
    ]);
    const report = adapter.report();
    expect(report.datasets[MN_LOBBY_PRINCIPALS]?.edition).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(report.rowsRead).toBe(7);
    expect(report.rowsDropped).toEqual([
      { reason: 'row_unreadable', count: 1 },
      { reason: 'unparsable_amount', count: 1 },
    ]);
  });

  it('official records: the state names none, and none is asked for', async () => {
    const fetcher = await mnFetcher();
    expect(
      await all(createMnLobbyAdapter({ sources }).officialRecords(contextOf(fetcher), YEARS)),
    ).toEqual([]);
    expect(fetcher.requests).toHaveLength(0);
  });

  it('a changed header fails with mn_lobby_fields_changed; a page in its place fails', async () => {
    const registered = (await entry(MN_LOBBY_PRINCIPALS)).fields;
    const renamed = await mnFetcher({
      header: registered.map((name) => (name === 'Total spent' ? 'Total' : name)),
    });
    const failure = await failureOf(
      all(createMnLobbyAdapter({ sources }).employerYears(contextOf(renamed), YEARS)),
    );
    expect([failure.dataset, failure.reason]).toEqual([
      MN_LOBBY_PRINCIPALS,
      MN_LOBBY_FIELDS_CHANGED,
    ]);
    const page = await mnFetcher({ contentType: 'text/html; charset=UTF-8' });
    const pageFailure = await failureOf(
      all(createMnLobbyAdapter({ sources }).employerYears(contextOf(page), YEARS)),
    );
    expect(pageFailure.reason).toBe('layout_changed');
  });

  it('changed compares the body hash with the stored edition', async () => {
    const bucket = createMemoryBucket();
    const ctx = contextOf(await mnFetcher(), bucket);
    const adapter = createMnLobbyAdapter({ sources });
    // No stored edition: changed, and nothing is asked.
    expect(await createMnLobbyAdapter({ sources }).changed(ctx)).toBe(true);
    await all(adapter.employerYears(ctx, YEARS));
    const edition = adapter.report().datasets[MN_LOBBY_PRINCIPALS]?.edition ?? '';
    await writeStateEditions(ctx, 'MN', { [MN_LOBBY_PRINCIPALS]: edition });
    expect(await createMnLobbyAdapter({ sources }).changed(ctx)).toBe(false);
    await writeStateEditions(ctx, 'MN', { [MN_LOBBY_PRINCIPALS]: `sha256:${'0'.repeat(64)}` });
    expect(await createMnLobbyAdapter({ sources }).changed(ctx)).toBe(true);
  });

  it('a principal year builds an expenses row through the run', async () => {
    const adapter = createMnLobbyAdapter({ sources });
    const years = await all(adapter.employerYears(contextOf(await mnFetcher()), YEARS));
    const built = buildRows(adapter, 'MN', years, [
      {
        key: 'lobby-employer:MN:fixture-employer-11',
        display_name: 'Fixture Employer Eleven',
        spellings: ['Fixture Employer 11', 'Fixture Employer 11, Inc.'],
      },
    ]);
    expect(built.rows.map((r) => [r.source_key, r.compensation_cents, r.expenses_cents])).toEqual([
      [`lobby:MN:${MN_LOBBY_PRINCIPALS}:9001-2024`, null, 3_850_000],
      [`lobby:MN:${MN_LOBBY_PRINCIPALS}:9001-2025`, null, 4_200_000],
    ]);
    for (const row of built.rows) {
      expect(StateLobbyingRowSchema.safeParse(row).success).toBe(true);
      expect(row.cross_check).toBe('single_source');
    }
  });
});

// ---- Florida ----------------------------------------------------------------------------------

const FL_PAGE = 'https://www.floridalobbyist.gov/CompensationReportSearch/DownloadCompReport';
const FL_FILE = (name: string): string => `https://www.floridalobbyist.gov/reports/${name}.txt`;

const FL_PAGE_HTML = [
  '<html><body><h2>Legislative Branch Lobbying</h2>',
  '<a href="/reports/2025_Quarter1_Legislative.txt">Delimited Compensation Report</a>',
  '<a href=../reports/2025_Quarter2_Executive.txt target="_blank">Delimited Compensation Report</a>',
  '<a href="../reports/2023_Quarter4_Legislative.txt">Delimited Compensation Report</a>',
  '<a href="https://example.org/reports/2025_Quarter3_Legislative.txt">elsewhere</a>',
  '<a href="/reports/LRCR_User_Guide.pdf">Guide</a>',
  '</body></html>',
].join('\n');

/** A file line of the given type, padded or cut to `width` fields. */
function flLine(values: Readonly<Record<number, string>>, width: number): string {
  return Array.from({ length: width }, (_, i) => values[i] ?? '').join('\t');
}

function flFirm(quarter: string, year: string): string {
  return flLine(
    {
      0: quarter,
      1: year,
      2: 'FIRM',
      3: 'Fixture Firm 1',
      4: 'Fixture Certifier 1',
      6: '123 Fixture St',
      8: 'Testville',
      10: 'FX-POSTAL',
      13: '(000) 000-0000',
      15: '$1.00-$49,999.00',
    },
    17,
  );
}

function flLobbyist(quarter: string, year: string): string {
  return flLine(
    { 0: quarter, 1: year, 2: 'LOBBYIST', 3: 'Fixture Firm 1', 16: 'Fixture Lobbyist, One' },
    17,
  );
}

function flPrincipal(
  quarter: string,
  year: string,
  name: string,
  compensation: string,
  prime = false,
): string {
  return flLine(
    {
      0: quarter,
      1: year,
      2: 'PRINCIPAL',
      3: 'Fixture Firm 1',
      17: name,
      18: '456 Fixture Ave',
      20: 'Testville',
      22: 'FX-POSTAL',
      25: '(000) 000-0001',
      26: compensation,
      ...(prime ? { 27: 'Fixture Prime Firm', 28: '789 Fixture Rd', 35: '(000) 000-0002' } : {}),
    },
    prime ? 37 : 28,
  );
}

async function flFile(lines: readonly string[], header?: readonly string[]): Promise<string> {
  const fields = header ?? (await entry(FL_LOBBY_COMPENSATION)).fields;
  return [fields.join('\t'), ...lines].join('\r\n') + '\r\n';
}

async function flFetcher(opts: { header?: readonly string[]; lastModified?: string } = {}) {
  const q1 = await flFile(
    [
      flFirm('January - March', '2025'),
      flLobbyist('January - March', '2025'),
      flPrincipal('January - March', '2025', 'Fixture Employer 21', '$53,000.00'),
      flPrincipal('January - March', '2025', 'Fixture Employer 22', '$10,000.00-$19,999.00'),
      flPrincipal('January - March', '2025', 'Fixture Employer 23', '$0.00', true),
      flPrincipal('January - March', '2024', 'Fixture Employer 24', '$0.00'),
    ],
    opts.header,
  );
  const q2 = await flFile(
    [
      flFirm('April - June', '2025'),
      flPrincipal('April - June', '2025', 'FIXTURE EMPLOYER 21', '$0.00'),
      flPrincipal('April - June', '2025', 'Fixture Employer 21', '$60,000.00'),
      flPrincipal('April - June', '2025', 'Fixture Employer 22', '$75,000.00'),
    ],
    opts.header,
  );
  const validators = (tag: string) => ({
    etag: `"${tag}"`,
    lastModified: opts.lastModified ?? 'Tue, 25 Aug 2026 10:00:05 GMT',
  });
  return fakeFetcher((url) => {
    if (url === FL_PAGE) return { body: FL_PAGE_HTML, contentType: 'text/html; charset=utf-8' };
    if (url === FL_FILE('2025_Quarter1_Legislative')) {
      return { body: q1, contentType: 'text/plain', ...validators('q1') };
    }
    if (url === FL_FILE('2025_Quarter2_Executive')) {
      return { body: q2, contentType: 'text/plain', ...validators('q2') };
    }
    if (url === FL_FILE('2023_Quarter4_Legislative')) {
      return { body: 'not read', contentType: 'text/plain', ...validators('old') };
    }
    return undefined;
  });
}

describe('Florida lobbying reader', () => {
  it('the download page lists each compensation file once, on its own host', () => {
    expect(flCompensationFiles(FL_PAGE_HTML, FL_PAGE)).toEqual([
      { url: FL_FILE('2023_Quarter4_Legislative'), year: 2023 },
      { url: FL_FILE('2025_Quarter1_Legislative'), year: 2025 },
      { url: FL_FILE('2025_Quarter2_Executive'), year: 2025 },
    ]);
  });

  it('employer years parse from the principal lines of every quarter and branch', async () => {
    const fetcher = await flFetcher();
    const adapter = createFlLobbyAdapter({ sources });
    const rows = await all(adapter.employerYears(contextOf(fetcher), YEARS));
    expect(rows.map((r) => [r.employerNameAsFiled, r.year, r.compensationCents])).toEqual(
      [
        // Three lines in two quarters, two spellings, every line an amount: summed.
        ['Fixture Employer 21', 2025, 11_300_000],
        // A range in one quarter: the year's compensation is not known.
        ['Fixture Employer 22', 2025, null],
        ['Fixture Employer 23', 2025, 0],
      ].sort((a, b) => {
        const ida = nameEmployerId(String(a[0])) ?? '';
        const idb = nameEmployerId(String(b[0])) ?? '';
        return ida < idb ? -1 : ida > idb ? 1 : 0;
      }),
    );
    expect(rows.every((r) => r.expensesCents === null && r.sourceUrl === FL_PAGE)).toBe(true);
    expect(rows.find((r) => r.employerNameAsFiled === 'Fixture Employer 21')?.employerId).toBe(
      nameEmployerId('FIXTURE EMPLOYER 21'),
    );
    // The page, the file outside the window (headers only), then the two files of 2025.
    expect(fetcher.requests.map((req) => req.url)).toEqual([
      FL_PAGE,
      FL_FILE('2023_Quarter4_Legislative'),
      FL_FILE('2025_Quarter1_Legislative'),
      FL_FILE('2025_Quarter2_Executive'),
    ]);
    expect(fetcher.requests.every((req) => req.class === 'dataset' && req.state === 'FL')).toBe(
      true,
    );
    const report = adapter.report();
    expect(report.datasets[FL_LOBBY_COMPENSATION]?.edition).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(report.rowsDropped).toEqual([
      { reason: 'compensation_range', count: 1 },
      { reason: 'row_unreadable', count: 1 },
    ]);
  });

  it('no lobbyist, firm or address value appears in the read', async () => {
    const adapter = createFlLobbyAdapter({ sources });
    const ctx = contextOf(await flFetcher());
    const read = JSON.stringify([
      await all(adapter.employerYears(ctx, YEARS)),
      await all(adapter.officialRecords(ctx, YEARS)),
      adapter.report(),
    ]);
    for (const value of [
      'Fixture Firm',
      'Fixture Prime',
      'Fixture Lobbyist',
      'Fixture Certifier',
      'Fixture St',
      'Fixture Ave',
      'Fixture Rd',
      'Testville',
      'FX-POSTAL',
      '(000)',
    ]) {
      expect(read).not.toContain(value);
    }
  });

  it('official records: the state names none, and none is asked for', async () => {
    const fetcher = await flFetcher();
    expect(
      await all(createFlLobbyAdapter({ sources }).officialRecords(contextOf(fetcher), YEARS)),
    ).toEqual([]);
    expect(fetcher.requests).toHaveLength(0);
  });

  it('a changed header fails with fl_lobby_fields_changed; a page without files fails', async () => {
    const registered = (await entry(FL_LOBBY_COMPENSATION)).fields;
    const fetcher = await flFetcher({
      header: registered.map((name) => (name === 'PRINCIPAL_NAME' ? 'PRINCIPAL' : name)),
    });
    const failure = await failureOf(
      all(createFlLobbyAdapter({ sources }).employerYears(contextOf(fetcher), YEARS)),
    );
    expect([failure.dataset, failure.reason]).toEqual([
      FL_LOBBY_COMPENSATION,
      FL_LOBBY_FIELDS_CHANGED,
    ]);
    const empty = fakeFetcher((url) =>
      url === FL_PAGE ? { body: '<html></html>', contentType: 'text/html' } : undefined,
    );
    const pageFailure = await failureOf(
      all(createFlLobbyAdapter({ sources }).employerYears(contextOf(empty), YEARS)),
    );
    expect(pageFailure.reason).toBe('layout_changed');
  });

  it("changed compares every listed file's validators with the stored edition", async () => {
    const bucket = createMemoryBucket();
    const ctx = contextOf(await flFetcher(), bucket);
    expect(await createFlLobbyAdapter({ sources }).changed(ctx)).toBe(true);
    const adapter = createFlLobbyAdapter({ sources });
    await all(adapter.employerYears(ctx, YEARS));
    const edition = adapter.report().datasets[FL_LOBBY_COMPENSATION]?.edition ?? '';
    await writeStateEditions(ctx, 'FL', { [FL_LOBBY_COMPENSATION]: edition });
    const same = await flFetcher();
    expect(await createFlLobbyAdapter({ sources }).changed(contextOf(same, bucket))).toBe(false);
    // Headers only: the page and one request per listed file.
    expect(same.requests).toHaveLength(4);
    const newer = await flFetcher({ lastModified: 'Sat, 05 Dec 2026 11:00:11 GMT' });
    expect(await createFlLobbyAdapter({ sources }).changed(contextOf(newer, bucket))).toBe(true);
  });

  it('principal years build compensation rows through the run', async () => {
    const adapter = createFlLobbyAdapter({ sources });
    const years = await all(adapter.employerYears(contextOf(await flFetcher()), YEARS));
    const built = buildRows(adapter, 'FL', years, [
      {
        key: 'lobby-employer:FL:fixture-employer-21',
        display_name: 'Fixture Employer Twenty-One',
        spellings: ['Fixture Employer 21'],
      },
      {
        key: 'lobby-employer:FL:fixture-employer-22',
        display_name: 'Fixture Employer Twenty-Two',
        spellings: ['Fixture Employer 22'],
      },
    ]);
    const id21 = nameEmployerId('Fixture Employer 21') ?? '';
    const id22 = nameEmployerId('Fixture Employer 22') ?? '';
    expect(
      built.rows
        .map((r) => [r.source_key, r.compensation_cents])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    ).toEqual(
      [
        [`lobby:FL:${FL_LOBBY_COMPENSATION}:${id21}-2025`, 11_300_000],
        [`lobby:FL:${FL_LOBBY_COMPENSATION}:${id22}-2025`, null],
      ].sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    );
    for (const row of built.rows) {
      expect(StateLobbyingRowSchema.safeParse(row).success).toBe(true);
      expect(personalFields(row)).toEqual([]);
    }
    // The unreviewed principal is dropped and counted.
    expect(built.dropped.get('unreviewed_employer')).toBe(1);
  });
});
