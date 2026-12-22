// The Massachusetts adapter (`ma-ocpf`, PIPE-money-state) on the cut, redacted copy of the
// office's report data by year under __fixtures__/ma: the filers, the items, the dropped receipts,
// the summaries and the totals check, the header checks, the join tiers and the receipt links. No
// case fetches: a fake fetcher serves each year's zip, built in memory from the saved files with a
// stored-method writer local to this file.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { crc32 } from 'node:zlib';
import { createLogger, looksPersonal } from '@citizenrun/shared';
import { hostAllowed } from '@citizenrun/shared/record';
import { describe, expect, it } from 'vitest';
import { SourceEntrySchema } from '../../lib/data-files.ts';
import type { SourceEntry } from '../../lib/data-files.ts';
import type { FetchResult, Fetcher, StreamMeta, StreamResult } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  MA_DATASET_ID,
  MA_DROPPED_TYPES,
  MA_ITEMS_MEMBER,
  MA_OTHER_RECEIPTS,
  MA_PURPOSE_CLASSES,
  MA_REPORTS_MEMBER,
  MA_SPEND_COLUMNS,
  MA_SPEND_REPORT_TYPES,
  MA_STATEWIDE_OFFICES,
  MaFieldsChanged,
  MaOcpfError,
  MaSourceRefused,
  cleanAmount,
  maDistrict,
  makeMaOcpfAdapter,
  maOcpfCfZipUrl,
  maOcpfEntry,
  maOcpfProfile,
  maReportPage,
  maSeat,
  maWindowYears,
  parseMaDate,
} from '../../sources/states/ma-ocpf.ts';
import type { MaAdapterDeps } from '../../sources/states/ma-ocpf.ts';
import { toGeoid } from '../../sources/openstates-districts/ma.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { SidecarSchema, readSavedSample } from '../../testing/saved-sample.ts';
import { parseCents } from '../amounts.ts';
import type { StatePerson } from './inputs.ts';
import { filerNameVariants, proposeLinks, usedLinks } from './join.ts';
import type { UsedLink } from './join.ts';
import {
  buildStateReceipts,
  classify,
  donorIndex,
  latestSummaries,
  personTotals,
  secondSourceSum,
  spellingKey,
} from './rows.ts';
import { unclassifiedStateClassifier } from './rows-individuals.ts';
import { totalsCheckFields } from './scope.ts';
import { NO_PURPOSE_MAP, buildStateSpendingLines } from './spending.ts';
import { recordingClassifier } from './__fixtures__/zz-recording-classifier.ts';
import type { StateFiler, StateScopeEntry, StateWindow } from './types.ts';

const testScope: StateScopeEntry = {
  scope: 'MA',
  topic_lines_live: false,
  window_rule: 'two_year_dated',
  topics_matched_on: null,
  official_hosts: ['fixture.example', 'www.fixture.example'],
  totals_as_filed: false,
  state_site_url: 'https://www.fixture.example/search',
};

const FIXTURE_DIR = join(import.meta.dirname, '__fixtures__', 'ma');
const NOW = new Date('2026-12-20T12:00:00.000Z');
const TODAY = '2026-12-20';
const NO_PAIRS: ReadonlySet<string> = new Set();
/** A seat held reads every two-year period since 2018 (D-1024). */
const CYCLES_SINCE_2018 = [2018, 2020, 2022, 2024, 2026];
const LAST_MODIFIED = 'Sun, 20 Dec 2026 08:31:27 GMT';

/** `<dir>/<name>`; throws naming the file when it does not exist. */
function fixtureFile(name: string): string {
  const path = join(FIXTURE_DIR, name);
  if (!existsSync(path)) {
    throw new Error(`no fixture named ${name}`);
  }
  return path;
}

type Row = Record<string, string>;
type Table = { header: string[]; rows: Row[] };

function unquote(value: string): string {
  const trimmed = value.trim();
  return trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')
    ? trimmed.slice(1, -1).trim()
    : trimmed;
}

/** A saved tab-separated file; each row's cells as written, quotes and all. */
function tsvTable(bytes: Buffer): Table {
  const lines = bytes
    .toString('utf8')
    .split(/\r?\n/u)
    .filter((line) => line !== '');
  const [head = '', ...rest] = lines;
  const header = head.split('\t').map((column) => unquote(column));
  return {
    header,
    rows: rest.map((line) => {
      const cells = line.split('\t');
      return Object.fromEntries(header.map((column, i) => [column, cells[i] ?? '']));
    }),
  };
}

function encodeTsv(table: Table): Buffer {
  const lines = [table.header, ...table.rows.map((row) => table.header.map((c) => row[c] ?? ''))];
  return Buffer.from(`${lines.map((cells) => cells.join('\t')).join('\r\n')}\r\n`, 'utf8');
}

/** A cell's value without its quotes. */
function v(row: Row | undefined, column: string): string {
  return unquote(row?.[column] ?? '');
}

const YEARS = readdirSync(FIXTURE_DIR)
  .map((name) => /^ocpf-(\d{4})-reports\.txt$/u.exec(name)?.[1])
  .filter((year): year is string => year !== undefined)
  .map(Number)
  .sort((a, b) => a - b);

const REPORTS = new Map<number, Table>(
  YEARS.map((year) => [
    year,
    tsvTable(readFileSync(fixtureFile(`ocpf-${String(year)}-reports.txt`))),
  ]),
);
const ITEMS = new Map<number, Table>(
  YEARS.map((year) => [
    year,
    tsvTable(readFileSync(fixtureFile(`ocpf-${String(year)}-report-items.txt`))),
  ]),
);

function reportsOf(year: number): Table {
  const table = REPORTS.get(year);
  if (table === undefined) throw new Error(`no reports of ${String(year)}`);
  return table;
}

function itemsOf(year: number): Table {
  const table = ITEMS.get(year);
  if (table === undefined) throw new Error(`no items of ${String(year)}`);
  return table;
}

/** Every saved report, by report id. */
const REPORT_BY_ID = new Map<string, Row>(
  [...REPORTS.values()].flatMap((table) => table.rows.map((row) => [v(row, 'Report_ID'), row])),
);

/** Every saved item, with the year of its zip. */
const ALL_ITEMS = [...ITEMS].flatMap(([year, table]) => table.rows.map((row) => ({ year, row })));

/** The period the capture cut to: the last complete two-year period before its own. */
function capturePeriod(): { from: string; to: string; cycle: number } {
  const { fetchedAt } = JSON.parse(
    readFileSync(fixtureFile(`ocpf-${String(YEARS[0] ?? 0)}-reports.txt.meta.json`), 'utf8'),
  ) as { fetchedAt: string };
  const year = Number.parseInt(fetchedAt.slice(0, 4), 10);
  const end = (year % 2 === 0 ? year : year + 1) - 2;
  return { from: `${String(end - 1)}-01-01`, to: `${String(end)}-12-31`, cycle: end };
}

const PERIOD = capturePeriod();

const CONTRIBUTIONS = new Set(['201', '202', '203', '211']);

function filerOfItem(row: Row): string {
  return v(REPORT_BY_ID.get(v(row, 'Report_ID')), 'CPF_ID');
}

function dateOf(row: Row): string | null {
  return parseMaDate(v(row, 'Date'));
}

function inPeriod(row: Row): boolean {
  const date = dateOf(row);
  return date !== null && date >= PERIOD.from && date <= PERIOD.to;
}

function centsOf(row: Row, column = 'Amount'): number {
  return parseCents(cleanAmount(v(row, column)));
}

/** The items the adapter keeps: a contribution, of a report it reads, dated in the period, not on a late report. */
function kept(row: Row): boolean {
  const report = REPORT_BY_ID.get(v(row, 'Report_ID'));
  return (
    report !== undefined &&
    CONTRIBUTIONS.has(v(row, 'Record_Type_ID')) &&
    v(report, 'Report_Type_ID') !== '61' &&
    inPeriod(row)
  );
}

const FIXTURE_FILER_IDS = [...new Set(ALL_ITEMS.map(({ row }) => filerOfItem(row)))]
  .filter((id) => id !== '')
  .sort();

function window(filerIds: readonly string[] = FIXTURE_FILER_IDS): StateWindow {
  return {
    rule: 'two_year_dated',
    cycle: PERIOD.cycle,
    from: PERIOD.from,
    to: PERIOD.to,
    chamber: null,
    filerIds: [...filerIds].sort(),
  };
}

// ---------------------------------------------------------------------------------------------
// Stored-method zips, read by readZipSequential as it reads the office's zips

function storedZip(entries: readonly { name: string; bytes: Buffer }[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const crc = crc32(entry.bytes);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(entry.bytes.length, 18);
    local.writeUInt32LE(entry.bytes.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, entry.bytes);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(entry.bytes.length, 20);
    central.writeUInt32LE(entry.bytes.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += 30 + name.length + entry.bytes.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

/** The member order of each year's zip as the capture recorded it. */
function recordedOrder(year: number): string[] {
  const entries = JSON.parse(readFileSync(fixtureFile('zip-entries.json'), 'utf8')) as Record<
    string,
    string[]
  >;
  return entries[String(year)] ?? [MA_REPORTS_MEMBER, MA_ITEMS_MEMBER, 'readme.txt'];
}

type YearFiles = { reports?: Table; items?: Table; reversed?: boolean };

/** One year's test zip: the two files in the recorded order, and a readme. */
function yearZip(year: number, files: YearFiles = {}): Buffer {
  const bytes = new Map<string, Buffer>([
    [MA_REPORTS_MEMBER, encodeTsv(files.reports ?? reportsOf(year))],
    [MA_ITEMS_MEMBER, encodeTsv(files.items ?? itemsOf(year))],
    ['readme.txt', Buffer.from('FIXTURE README\r\n', 'utf8')],
  ]);
  const order = recordedOrder(year).filter((name) => bytes.has(name));
  if (files.reversed === true) order.reverse();
  return storedZip(order.map((name) => ({ name, bytes: bytes.get(name) ?? Buffer.alloc(0) })));
}

/** Every fixture year's zip, with the given years' files replaced. */
function zips(overrides: Readonly<Record<number, YearFiles>> = {}): Map<number, Buffer> {
  return new Map(YEARS.map((year) => [year, yearZip(year, overrides[year] ?? {})]));
}

// ---------------------------------------------------------------------------------------------
// The fake fetcher and context

type FakeFetcher = Fetcher & {
  readonly urls: string[];
  readonly fetchCalls: number;
  readonly downloadCalls: number;
};

function fakeFetcher(
  answer: ReadonlyMap<number, Buffer> | Exclude<StreamResult, { kind: 'streamed' }>,
): FakeFetcher {
  const urls: string[] = [];
  let fetchCalls = 0;
  let downloadCalls = 0;
  return {
    urls,
    get fetchCalls() {
      return fetchCalls;
    },
    get downloadCalls() {
      return downloadCalls;
    },
    fetch(): Promise<FetchResult> {
      fetchCalls += 1;
      return Promise.reject(new Error('the adapter called fetch()'));
    },
    download(): Promise<FetchResult> {
      downloadCalls += 1;
      return Promise.reject(new Error('the adapter called download()'));
    },
    async stream(req, consume: (body: Readable, meta: StreamMeta) => Promise<'done' | 'abort'>) {
      urls.push(req.url);
      if (!(answer instanceof Map)) {
        return answer as Exclude<StreamResult, { kind: 'streamed' }>;
      }
      const year = [...answer.keys()].find((y) => maOcpfCfZipUrl(y) === req.url);
      const zip = year === undefined ? undefined : answer.get(year);
      if (zip === undefined) {
        return { kind: 'error', status: 404, reason: 'http_status' };
      }
      const chunks: Buffer[] = [];
      for (let at = 0; at < zip.length; at += 1024) {
        chunks.push(zip.subarray(at, at + 1024));
      }
      const verdict = await consume(Readable.from(chunks), {
        status: 200,
        contentType: 'application/octet-stream',
        etag: null,
        lastModified: LAST_MODIFIED,
        contentRange: null,
        contentLength: zip.length,
      });
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status: 200,
        bytes: zip.length,
        aborted: verdict === 'abort',
      };
    },
  };
}

function context(fetcher: Fetcher): RunContext {
  const log = createLogger({ service: 'pipeline', level: 'error', sink: () => undefined });
  return fixtureContext({ bucket: createMemoryBucket(), fetcher, now: NOW, log });
}

/** A fixture `ma-ocpf-cf` register entry; `files` as given. */
function sourceEntry(files: SourceEntry['files']): SourceEntry {
  return SourceEntrySchema.parse({
    id: MA_DATASET_ID,
    kind: 'dataset',
    name: 'Fixture dataset',
    publisher: 'Fixture publisher',
    url: maOcpfCfZipUrl(2026),
    terms_url: null,
    terms_read_on: null,
    basis: 'Fixture',
    licence_spdx: null,
    attribution: null,
    robots_checked_on: null,
    ci_status: 'unknown',
    notes: null,
    ...(files === undefined ? {} : { files }),
  });
}

const ITEM_HEADER = itemsOf(YEARS[0] ?? 0).header.filter((column) => column !== '');
const REPORT_HEADER = reportsOf(YEARS[0] ?? 0).header.filter((column) => column !== '');

function recorded(itemColumns: readonly string[] = ITEM_HEADER): MaAdapterDeps {
  return {
    sources: () =>
      Promise.resolve([
        sourceEntry([
          { name: MA_ITEMS_MEMBER, columns: [...itemColumns] },
          { name: MA_REPORTS_MEMBER, columns: REPORT_HEADER },
        ]),
      ]),
  };
}

const RECORDED = recorded();

/** No rows: what an adapter without summaries reads. */
async function* NO_ROWS(): AsyncGenerator<never> {}

async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of iterable) out.push(item);
  return out;
}

async function run(
  opts: {
    zips?: ReadonlyMap<number, Buffer>;
    filerIds?: readonly string[];
    deps?: MaAdapterDeps;
  } = {},
) {
  const fetcher = fakeFetcher(opts.zips ?? zips());
  const adapter = makeMaOcpfAdapter(opts.deps ?? RECORDED);
  const ctx = context(fetcher);
  const filers = await collect(adapter.filers(ctx));
  const w = window(opts.filerIds);
  const rows = await collect(adapter.contributions(ctx, w));
  const summaries = await collect(adapter.summaries?.(ctx, w) ?? NO_ROWS());
  return { adapter, fetcher, filers, rows, summaries, report: adapter.report() };
}

function stringsOf(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(stringsOf);
  if (typeof value === 'object' && value !== null) return Object.values(value).flatMap(stringsOf);
  return [];
}

function upperTokens(value: string): string[] {
  return value
    .toUpperCase()
    .split(/[^A-Z0-9]+/u)
    .filter((token) => token !== '');
}

const FORM_WORDS = new Set([
  'INC',
  'INCORPORATED',
  'LLC',
  'LLP',
  'CORP',
  'CORPORATION',
  'CO',
  'COMPANY',
  'THE',
  'OF',
  'AND',
  'PAC',
]);

function spellingFamily(name: string): string {
  return upperTokens(name)
    .filter((token) => !FORM_WORDS.has(token))
    .join(' ');
}

function person(
  extra: Partial<StatePerson> & Pick<StatePerson, 'firstName' | 'lastName' | 'chamber'>,
): StatePerson {
  return {
    personKey: 'openstates:fixture-1',
    role: 'officeholder',
    name: `${extra.firstName ?? ''} ${extra.lastName ?? ''}`,
    officeKey: 'ma-fixture-office',
    district: null,
    raceKey: null,
    electionKey: null,
    electionYear: null,
    ...extra,
  };
}

/** The first saved item matching `test`, with its year; throws naming `what` when none does. */
function itemWhere(
  test: (row: Row, year: number) => boolean,
  what: string,
): { year: number; row: Row } {
  const found = ALL_ITEMS.find(({ year, row }) => test(row, year));
  if (found === undefined) throw new Error(`the fixture holds no ${what}`);
  return found;
}

/**
 * The fixture with only the given items: `items` by year, every other year's items emptied, and
 * `reports` added to the year's saved reports.
 */
function only(
  items: Readonly<Record<number, readonly Row[]>>,
  reports: Readonly<Record<number, readonly Row[]>> = {},
): Map<number, Buffer> {
  return zips(
    Object.fromEntries(
      YEARS.map((year) => [
        year,
        {
          reports: {
            header: reportsOf(year).header,
            rows: [...reportsOf(year).rows, ...(reports[year] ?? [])],
          },
          items: { header: itemsOf(year).header, rows: [...(items[year] ?? [])] },
        },
      ]),
    ),
  );
}

/** The fixture with only one year's given items. */
function withItems(year: number, rows: readonly Row[]): Map<number, Buffer> {
  return only({ [year]: rows });
}

/** The fixture with every organisation's item raised to the row floor, so each reviewed one is a receipt. */
function orgsAtFloor(): Map<number, Buffer> {
  return only(
    Object.fromEntries(
      YEARS.map((year) => [
        year,
        itemsOf(year).rows.map((row) =>
          maOcpfProfile.classes[v(row, 'Record_Type_ID')] === 'organisation'
            ? { ...row, Amount: '1000.0000' }
            : row,
        ),
      ]),
    ),
  );
}

/** A copy of a saved item with the given cells. */
function itemLike(template: Row, cells: Readonly<Record<string, string>>): Row {
  return { ...template, ...cells };
}

// ---------------------------------------------------------------------------------------------

describe('the ma-ocpf parsers', () => {
  it('addresses, phones and emails are dropped at parse', async () => {
    const { filers, rows, summaries, report } = await run();
    expect(rows.length).toBeGreaterThan(0);
    for (const text of stringsOf([filers, rows, summaries, report])) {
      expect(looksPersonal(text), text).toBe(false);
      for (const fixtureValue of ['Testville', '00000', '555-0100', 'fixture@example.test']) {
        expect(text).not.toContain(fixtureValue);
      }
    }
    expect(stringsOf(rows).some((text) => text === 'Person' || text === 'Fixture')).toBe(false);
  });

  it("an individual's rows leave the adapter only as one total per filer and class, with no name", async () => {
    const individuals = ALL_ITEMS.filter(
      ({ row }) => v(row, 'Record_Type_ID') === '201' && kept(row),
    );
    expect(individuals.length).toBeGreaterThan(0);
    const { rows } = await run();
    const byFiler = new Map<string, number>();
    for (const { row } of individuals) {
      const filerId = filerOfItem(row);
      byFiler.set(filerId, (byFiler.get(filerId) ?? 0) + centsOf(row));
    }
    const totals = rows.filter((row) => row.contributorClass === '201');
    expect(
      totals.map((row) => [row.filerId, row.amountCents, row.organisationName, row.industryKey]),
    ).toEqual(
      [...byFiler]
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([filerId, cents]) => [filerId, cents, null, null]),
    );
  });

  it("every class in the capture's codes file is in the profile, or dropped by reason", () => {
    const codes = JSON.parse(readFileSync(fixtureFile('codes.json'), 'utf8')) as Record<
      string,
      Record<string, number>
    >;
    // The receipt record types the House and Senate campaigns' reports file.
    const filed = Object.keys(codes['receiptTypes'] ?? {});
    expect(filed.length).toBeGreaterThan(0);
    for (const code of filed) {
      expect(
        Object.hasOwn(maOcpfProfile.classes, code) ||
          Object.hasOwn(MA_OTHER_RECEIPTS, code) ||
          Object.hasOwn(MA_DROPPED_TYPES, code),
        code,
      ).toBe(true);
    }
    for (const code of ['201', '202', '203']) {
      expect(filed).toContain(code);
    }
    expect(maOcpfProfile.classes['201']).toBe('individual');
    expect(maOcpfProfile.classes['202']).toBe('organisation');
    expect(maOcpfProfile.classes['203']).toBe('organisation');
  });

  it("a report's superseded amendment adds no row", async () => {
    // The zips hold each report's latest version only: an item of an amended report that the
    // reports file no longer lists adds no row, and the amendment's own item counts once.
    const amendment = [...REPORT_BY_ID.values()].find(
      (row) => v(row, 'Is_Amendment') === 'True' && v(row, 'Report_Type_ID') === '60',
    );
    if (amendment === undefined) throw new Error('the fixture holds no amended deposit report');
    const original = v(amendment, 'Amendment_To_Report_ID');
    expect(REPORT_BY_ID.has(original)).toBe(false);
    const { year, row: template } = itemWhere(
      (row) => v(row, 'Report_ID') === v(amendment, 'Report_ID') && kept(row),
      "amended report's item",
    );
    const { rows, report } = await run({
      zips: withItems(year, [
        itemLike(template, { Amount: '250.0000' }),
        itemLike(template, { Report_ID: original, Amount: '999.0000' }),
      ]),
      filerIds: [filerOfItem(template)],
    });
    expect(rows.reduce((sum, row) => sum + row.amountCents, 0)).toBe(25_000);
    expect(maOcpfProfile.duplicateRule).toBe('none');
    expect(report.duplicatesRemoved).toBe(0);
  });

  it('the kept rows are every contribution of the period, organisations by name', async () => {
    const { rows } = await run();
    const expected = ALL_ITEMS.filter(({ row }) => kept(row)).reduce(
      (sum, { row }) => sum + centsOf(row),
      0,
    );
    expect(rows.reduce((sum, row) => sum + row.amountCents, 0)).toBe(expected);
    const org = itemWhere(
      (row) => kept(row) && maOcpfProfile.classes[v(row, 'Record_Type_ID')] === 'organisation',
      "organisation's item",
    ).row;
    expect(rows).toContainEqual({
      filerId: filerOfItem(org),
      reportId: v(org, 'Report_ID'),
      date: dateOf(org),
      amountCents: centsOf(org),
      contributorClass: v(org, 'Record_Type_ID'),
      organisationName: v(org, 'Name'),
      industryKey: null,
      contributorsCapped: null,
    });
  });

  it('interest, loans, other receipts, unitemised aggregates and bank credits add no row', async () => {
    const { year, row: template } = itemWhere(
      (row) => kept(row) && v(row, 'Record_Type_ID') === '201',
      "individual's item",
    );
    const cells = (type: string, amount: string) => ({ Record_Type_ID: type, Amount: amount });
    const { rows, report } = await run({
      zips: withItems(year, [
        itemLike(template, cells('201', '100.0000')),
        itemLike(template, cells('205', '1.0000')),
        itemLike(template, cells('206', '2.0000')),
        itemLike(template, cells('204', '4.0000')),
        itemLike(template, cells('220', '8.0000')),
        itemLike(template, cells('801', '32.0000')),
        itemLike(template, cells('301', '64.0000')),
      ]),
      filerIds: [filerOfItem(template)],
    });
    expect(rows.reduce((sum, row) => sum + row.amountCents, 0)).toBe(10_000);
    expect(report.rowsDropped).toEqual(
      expect.arrayContaining([
        { reason: 'interest', count: 1 },
        { reason: 'loan', count: 1 },
        { reason: 'receipt_other', count: 1 },
        { reason: 'unitemised', count: 1 },
        { reason: 'bank_credit', count: 1 },
        { reason: 'not_receipt', count: 1 },
      ]),
    );
  });

  it('counts in-kind contributions (types 401 to 405 and 420) in receipts and guards organisation names', async () => {
    const { year, row: indTemplate } = itemWhere(
      (row) => kept(row) && v(row, 'Record_Type_ID') === '201',
      "individual's item",
    );
    const { row: orgTemplate } = itemWhere(
      (row) =>
        kept(row) &&
        v(row, 'Record_Type_ID') === '202' &&
        filerOfItem(row) === filerOfItem(indTemplate),
      "committee's item",
    );
    const reportId = v(indTemplate, 'Report_ID');
    const classifier = recordingClassifier({ 'FIXTURE EMPLOYER': 'naics-54' });
    const { rows, report } = await run({
      zips: withItems(year, [
        itemLike(indTemplate, {
          Report_ID: reportId,
          Record_Type_ID: '401',
          Amount: '10.0000',
          Employer: 'FIXTURE EMPLOYER',
          Occupation: 'FIXTURE OCC',
        }),
        itemLike(orgTemplate, {
          Report_ID: reportId,
          Record_Type_ID: '402',
          Amount: '20.0000',
          Name: '"Fixture Committee PAC"',
          First_Name: '""',
        }),
        itemLike(orgTemplate, {
          Report_ID: reportId,
          Record_Type_ID: '403',
          Amount: '30.0000',
          Name: '"Fixture Union Local 100"',
          First_Name: '""',
        }),
        itemLike(orgTemplate, {
          Report_ID: reportId,
          Record_Type_ID: '403',
          Amount: '15.0000',
          Name: '"Smith, Jane"',
          First_Name: '""',
        }),
        itemLike(indTemplate, { Report_ID: reportId, Record_Type_ID: '404', Amount: '40.0000' }),
        itemLike(indTemplate, { Report_ID: reportId, Record_Type_ID: '405', Amount: '50.0000' }),
        itemLike(indTemplate, { Report_ID: reportId, Record_Type_ID: '420', Amount: '60.0000' }),
      ]),
      filerIds: [filerOfItem(indTemplate)],
      deps: { ...RECORDED, classifier },
    });
    expect(rows.reduce((sum, row) => sum + row.amountCents, 0)).toBe(22_500);
    expect(
      rows
        .filter((r) => r.organisationName !== null)
        .map((r) => [r.contributorClass, r.organisationName, r.amountCents]),
    ).toEqual([
      ['402', 'Fixture Committee PAC', 2_000],
      ['403', 'Fixture Union Local 100', 3_000],
    ]);
    expect(rows.some((r) => r.contributorClass === '401' && r.industryKey === 'naics-54')).toBe(
      true,
    );
    expect(
      rows
        .filter((r) => ['404', '405', '420'].includes(r.contributorClass))
        .map((r) => [r.contributorClass, r.amountCents, r.organisationName, r.industryKey]),
    ).toEqual([
      ['404', 4_000, null, null],
      ['405', 5_000, null, null],
      ['420', 6_000, null, null],
    ]);
    expect(JSON.stringify(classifier.texts)).not.toContain('Smith, Jane');
    expect(report.rowsDropped).toContainEqual({ reason: 'organisation_name_personal', count: 1 });
    expect(classify(rows, maOcpfProfile).unknownClasses).toEqual([]);
  });

  it('deduplicates an original report superseded by an amendment across yearly zips', async () => {
    const { year, row: template } = itemWhere(
      (row) => kept(row) && v(row, 'Record_Type_ID') === '202',
      "committee's item",
    );
    const report = REPORT_BY_ID.get(v(template, 'Report_ID'));
    if (report === undefined) throw new Error('no report');
    const next = PERIOD.cycle + 1;
    const originalReport = {
      ...report,
      Report_ID: '9100001',
      Is_Amendment: 'False',
      Amendment_To_Report_ID: '0',
      Receipts_Total: '100.0000',
      Receipts_Unitemized_Total: '0.0000',
    };
    const amendedReport = {
      ...report,
      Report_ID: '9100002',
      Report_Year: String(next),
      Is_Amendment: 'True',
      Amendment_To_Report_ID: '9100001',
      Receipts_Total: '250.0000',
      Receipts_Unitemized_Total: '0.0000',
    };
    const {
      rows,
      summaries,
      report: runReport,
    } = await run({
      zips: only(
        {
          [year]: [itemLike(template, { Report_ID: '9100001', Amount: '100.0000' })],
          [next]: [itemLike(template, { Report_ID: '9100002', Amount: '250.0000' })],
        },
        { [year]: [originalReport], [next]: [amendedReport] },
      ),
      filerIds: [filerOfItem(template)],
    });
    expect(rows.map((r) => [r.reportId, r.amountCents])).toEqual([['9100002', 25_000]]);
    expect(summaries.some((s) => s.reportId === '9100001')).toBe(false);
    expect(summaries.some((s) => s.reportId === '9100002')).toBe(true);
    expect(runReport.duplicatesRemoved).toBe(1);
    expect(runReport.rowsDropped).toContainEqual({ reason: 'superseded_amendment', count: 1 });
  });

  it("a late contribution report's items (monetary and in-kind) add no row and do not withhold regular summaries", async () => {
    const { year, row: template } = itemWhere(
      (row) => kept(row) && v(row, 'Record_Type_ID') === '202',
      "committee's item",
    );
    const filerId = filerOfItem(template);
    const report = REPORT_BY_ID.get(v(template, 'Report_ID'));
    if (report === undefined) throw new Error('no report');
    const late = { ...report, Report_ID: '9000001', Report_Type_ID: '61' };
    const { rows, report: runReport } = await run({
      zips: only(
        {
          [year]: [
            itemLike(template, { Amount: '100.0000' }),
            itemLike(template, { Report_ID: '9000001', Record_Type_ID: '202', Amount: '100.0000' }),
            itemLike(template, { Report_ID: '9000001', Record_Type_ID: '402', Amount: '50.0000' }),
          ],
        },
        { [year]: [late] },
      ),
      filerIds: [filerId],
    });
    expect(rows.map((row) => row.amountCents)).toEqual([10_000]);
    expect(runReport.rowsDropped).toContainEqual({ reason: 'late_report_repeat', count: 2 });
  });

  it('an item dated outside the window adds no row; one dated in it on the next year counts', async () => {
    const { year, row: template } = itemWhere(
      (row) => kept(row) && v(row, 'Record_Type_ID') === '202',
      "committee's item",
    );
    const next = PERIOD.cycle + 1;
    const report = REPORT_BY_ID.get(v(template, 'Report_ID'));
    if (report === undefined) throw new Error('no report');
    const nextReport = { ...report, Report_ID: '9000002', Report_Year: String(next) };
    const { rows } = await run({
      zips: only(
        {
          [year]: [
            itemLike(template, { Amount: '100.0000' }),
            itemLike(template, { Amount: '200.0000', Date: `12/31/${String(PERIOD.cycle - 2)}` }),
          ],
          [next]: [
            itemLike(template, {
              Report_ID: '9000002',
              Amount: '400.0000',
              Date: `12/30/${String(PERIOD.cycle)}`,
            }),
            itemLike(template, {
              Report_ID: '9000002',
              Amount: '800.0000',
              Date: `1/2/${String(next)}`,
            }),
          ],
        },
        { [next]: [nextReport] },
      ),
      filerIds: [filerOfItem(template)],
    });
    expect(rows.map((row) => row.amountCents).sort((a, b) => a - b)).toEqual([10_000, 40_000]);
  });

  it("an organisation's row with no name is yielded unnamed and counted", async () => {
    const { year, row: template } = itemWhere(
      (row) => kept(row) && v(row, 'Record_Type_ID') === '202',
      "committee's item",
    );
    const { rows, report } = await run({
      zips: withItems(year, [itemLike(template, { Name: '""' })]),
      filerIds: [filerOfItem(template)],
    });
    expect(rows.map((row) => [row.contributorClass, row.organisationName])).toEqual([
      ['202', null],
    ]);
    expect(report.rowsDropped).toContainEqual({ reason: 'entity_unnamed', count: 1 });
  });

  it('amounts are read with four decimals and never with a fraction of a cent', () => {
    expect(parseCents(cleanAmount('434.5200'))).toBe(43_452);
    expect(parseCents(cleanAmount('-12.5000'))).toBe(-1_250);
    expect(parseCents(cleanAmount('$1,000.00'))).toBe(100_000);
    expect(() => parseCents(cleanAmount('1.2345'))).toThrow();
    expect(parseMaDate('1/3/2023')).toBe('2023-01-03');
    expect(parseMaDate('12/31/2024 12:00:00 AM')).toBe('2024-12-31');
    expect(parseMaDate('2/30/2024')).toBeNull();
  });
});

describe('the ma-ocpf filers', () => {
  it('a House office maps to the house and a Senate office to the senate', () => {
    expect(maOcpfProfile.chamberOf('House')).toBe('house');
    expect(maOcpfProfile.chamberOf(' Senate ')).toBe('senate');
    expect(maOcpfProfile.chamberOf('Statewide')).toBeNull();
    expect(maOcpfProfile.chamberOf(null)).toBeNull();
  });

  it('a House district is listed by its TIGER number and a Senate district as filed', () => {
    const house = [...REPORT_BY_ID.values()].find((row) => v(row, 'OCPF_Office') === 'House');
    const senate = [...REPORT_BY_ID.values()].find((row) => v(row, 'OCPF_Office') === 'Senate');
    if (house === undefined || senate === undefined) throw new Error('no chamber reports');
    const geoid = toGeoid('lower', v(house, 'OCPF_District'));
    expect(geoid).not.toBeNull();
    expect(maDistrict('House', v(house, 'OCPF_District'))).toBe(geoid?.slice(2));
    expect(maDistrict('Senate', v(senate, 'OCPF_District'))).toBe(v(senate, 'OCPF_District'));
    expect(maDistrict('House', 'Fixture District')).toBe('Fixture District');
    expect(maDistrict('House', null)).toBeNull();
  });

  it("a filer is the campaign's committee, named by the candidate, its seat its newest report's", async () => {
    const { filers, fetcher } = await run();
    expect(filers.map((filer) => filer.filerId)).toEqual(FIXTURE_FILER_IDS);
    for (const filer of filers) {
      const own = [...REPORT_BY_ID.values()].filter((row) => v(row, 'CPF_ID') === filer.filerId);
      const last = v(own[0], 'OCPF_Candidate_Last_Name');
      expect(filer.candidateName.startsWith(`${last}, `)).toBe(true);
      expect(own.some((row) => v(row, 'OCPF_Comm_Name') === filer.candidateName)).toBe(false);
      expect(['House', 'Senate']).toContain(filer.officeText);
      expect(filer.electionYear).toBeNull();
    }
    const year = Number.parseInt(TODAY.slice(0, 4), 10);
    expect(fetcher.urls.slice(0, 2)).toEqual([maOcpfCfZipUrl(year - 1), maOcpfCfZipUrl(year)]);
  });

  it('a report of another office lists no filer', async () => {
    const year = Number.parseInt(TODAY.slice(0, 4), 10);
    const template = reportsOf(year).rows[0];
    if (template === undefined) throw new Error('no report this year');
    const reports: Table = {
      header: reportsOf(year).header,
      rows: [
        { ...template, Report_ID: '9000003', CPF_ID: '90001', OCPF_Office: '"Statewide"' },
        { ...template, Report_ID: '9000004', CPF_ID: '90002', OCPF_Office: 'Mayoral' },
        { ...template, Report_ID: '9000005', CPF_ID: '90003' },
      ],
    };
    const empty: YearFiles = {
      reports: { header: reportsOf(year).header, rows: [] },
      items: { header: itemsOf(year).header, rows: [] },
    };
    const fetcher = fakeFetcher(
      new Map([
        [year - 1, yearZip(year - 1, empty)],
        [year, yearZip(year, { reports })],
      ]),
    );
    const adapter = makeMaOcpfAdapter(RECORDED);
    const filers = await collect(adapter.filers(context(fetcher)));
    expect(filers.map((filer) => filer.filerId)).toEqual(['90003']);
  });

  it("the current year's zip not yet published reads as an empty year", async () => {
    const year = Number.parseInt(TODAY.slice(0, 4), 10);
    const only = new Map([[year - 1, yearZip(year - 1)]]);
    const adapter = makeMaOcpfAdapter(RECORDED);
    const filers = await collect(adapter.filers(context(fakeFetcher(only))));
    expect(filers.length).toBeGreaterThan(0);
    // An earlier year that is missing is a failure, not an empty year.
    const missing = new Map([[year, yearZip(year)]]);
    await expect(
      collect(makeMaOcpfAdapter(RECORDED).filers(context(fakeFetcher(missing)))),
    ).rejects.toMatchObject({ name: 'MaFetchFailed' });
  });

  it("the years read: the window's own and the next, never after today", () => {
    expect(maWindowYears(window(), TODAY)).toEqual([
      PERIOD.cycle - 1,
      PERIOD.cycle,
      PERIOD.cycle + 1,
    ]);
    expect(
      maWindowYears({ ...window(), from: '2025-01-01', to: '2026-12-31' }, '2026-03-01'),
    ).toEqual([2025, 2026]);
  });
});

describe('the ma-ocpf statewide campaigns', () => {
  /** The captured statewide campaign's reports and items, by year, cut and redacted as the chambers'. */
  const STATEWIDE_YEARS = readdirSync(FIXTURE_DIR)
    .map((name) => /^statewide-ocpf-(\d{4})-reports\.txt$/u.exec(name)?.[1])
    .filter((year): year is string => year !== undefined)
    .map(Number)
    .sort((a, b) => a - b);
  const statewideReports = (year: number): Table =>
    tsvTable(readFileSync(fixtureFile(`statewide-ocpf-${String(year)}-reports.txt`)));
  const statewideItems = (year: number): Table =>
    tsvTable(readFileSync(fixtureFile(`statewide-ocpf-${String(year)}-report-items.txt`)));
  const statewideIds = [
    ...new Set(
      STATEWIDE_YEARS.flatMap((year) => statewideReports(year).rows.map((row) => v(row, 'CPF_ID'))),
    ),
  ]
    .filter((id) => id !== '')
    .sort();
  /** Every fixture year's zip, the statewide campaign's reports and items added to their years'. */
  const both = (): Map<number, Buffer> =>
    zips(
      Object.fromEntries(
        STATEWIDE_YEARS.map((year) => [
          year,
          {
            reports: {
              header: reportsOf(year).header,
              rows: [...reportsOf(year).rows, ...statewideReports(year).rows],
            },
            items: {
              header: itemsOf(year).header,
              rows: [...itemsOf(year).rows, ...statewideItems(year).rows],
            },
          },
        ]),
      ),
    );
  const namesOf = (filer: StateFiler): { firstName: string | null; lastName: string | null } => {
    const variant = filerNameVariants(filer.candidateName, 'last_first')[0];
    return { firstName: variant?.first ?? null, lastName: variant?.last ?? null };
  };

  it('a statewide filer is resolved to its office type and a legislative one is not', async () => {
    expect(STATEWIDE_YEARS.length).toBeGreaterThan(0);
    for (const year of STATEWIDE_YEARS) {
      expect(statewideReports(year).header).toEqual(reportsOf(year).header);
      expect(statewideItems(year).header).toEqual(itemsOf(year).header);
    }
    expect(statewideIds).toHaveLength(1);
    // Every statewide seat the capture counted in the reports files is mapped, and no other.
    const { statewideSeatReports } = JSON.parse(
      readFileSync(fixtureFile('statewide-codes.json'), 'utf8'),
    ) as { statewideSeatReports: Record<string, number> };
    expect(Object.keys(statewideSeatReports).sort()).toEqual(
      Object.keys(MA_STATEWIDE_OFFICES).sort(),
    );
    for (const [office, type] of Object.entries(MA_STATEWIDE_OFFICES)) {
      expect(maOcpfProfile.statewideOfficeOf?.(office)).toBe(type);
      expect(maOcpfProfile.statewideOfficeOf?.(` ${office} `)).toBe(type);
      expect(maOcpfProfile.chamberOf(office)).toBeNull();
    }
    for (const office of ['House', 'Senate', 'Statewide', 'Treasurer', 'Sheriff', 'Mayoral']) {
      expect(maOcpfProfile.statewideOfficeOf?.(office), office).toBeNull();
    }
    expect(maOcpfProfile.statewideOfficeOf?.(null)).toBeNull();
    // A statewide executive's seat is the office its district names; the Council's keeps its district.
    expect(maSeat('Statewide', 'Attorney General')).toEqual({
      officeText: 'Attorney General',
      district: null,
    });
    expect(maSeat("Governor's Council", 'Fixture District')).toEqual({
      officeText: "Governor's Council",
      district: 'Fixture District',
    });
    expect(maSeat('Statewide', '18th Suffolk')).toBeNull();
    expect(maSeat('Statewide', "Governor's Council")).toBeNull();
    expect(maSeat('Statewide', null)).toBeNull();
    expect(maSeat('Treasurer', 'Fixture County')).toBeNull();

    const { filers } = await run({ zips: both() });
    expect(filers.map((filer) => filer.filerId)).toEqual(
      [...FIXTURE_FILER_IDS, ...statewideIds].sort(
        (a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0),
      ),
    );
    for (const filer of filers) {
      const statewide = statewideIds.includes(filer.filerId);
      const office = maOcpfProfile.statewideOfficeOf?.(filer.officeText) ?? null;
      const chamber = maOcpfProfile.chamberOf(filer.officeText);
      expect(office === null, filer.filerId).toBe(!statewide);
      expect(chamber === null, filer.filerId).toBe(statewide);
      expect(filer.electionYear).toBeNull();
      if (statewide) {
        const own = STATEWIDE_YEARS.flatMap((year) => statewideReports(year).rows);
        expect(filer.officeText).toBe(v(own[0], 'OCPF_District'));
        expect(filer.district).toBeNull();
        expect(filer.candidateName.startsWith(`${v(own[0], 'OCPF_Candidate_Last_Name')}, `)).toBe(
          true,
        );
      }
    }
  });

  it('a statewide person is linked only through office_full_name or full_name', async () => {
    const { filers } = await run({ zips: both() });
    const statewideFiler = filers.find((filer) => statewideIds.includes(filer.filerId));
    if (statewideFiler === undefined) throw new Error('no statewide filer');
    const office = maOcpfProfile.statewideOfficeOf?.(statewideFiler.officeText) ?? null;
    expect(office).not.toBeNull();
    const names = namesOf(statewideFiler);
    const statewide = person({
      ...names,
      personKey: 'wikidata:Q-fixture-ma-statewide',
      chamber: null,
      officeTypeId: office ?? '',
    });
    const propose = (who: StatePerson) =>
      proposeLinks({
        persons: [who],
        filers,
        profile: maOcpfProfile,
        rule: 'two_year_dated',
        pairs: NO_PAIRS,
        today: TODAY,
      });

    const own = propose(statewide);
    expect(own.noFiler).toEqual([]);
    expect(new Set(own.proposals.map((p) => p.tier))).toEqual(new Set(['office_full_name']));
    expect(new Set(own.proposals.map((p) => p.filerId))).toEqual(new Set([statewideFiler.filerId]));
    expect(new Set(own.proposals.map((p) => p.outcome))).toEqual(new Set(['proposed']));
    expect(own.proposals.map((p) => p.cycle)).toEqual(CYCLES_SINCE_2018);

    // Another statewide office of the same name: the office disagrees, so full_name decides.
    const other = propose({ ...statewide, officeTypeId: 'attorney-general' });
    expect(new Set(other.proposals.map((p) => p.tier))).toEqual(new Set(['full_name']));

    // The same office and family name with another given name is never proposed.
    const stranger = propose({ ...statewide, firstName: 'Fixture', name: 'Fixture' });
    expect(stranger.proposals.some((p) => p.outcome === 'proposed')).toBe(false);

    // A legislator of the same name is never tried on office_full_name, nor matched by chamber.
    const legislator = propose(person({ ...names, chamber: 'senate', district: 1 }));
    expect(legislator.proposals.some((p) => p.tier === 'office_full_name')).toBe(false);
    expect(legislator.proposals.some((p) => p.tier.startsWith('chamber_'))).toBe(false);
  });

  it("the statewide campaign's window yields its rows: organisations named, individuals as totals", async () => {
    const { rows } = await run({ zips: both(), filerIds: statewideIds });
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => statewideIds.includes(row.filerId))).toBe(true);
    const saved = STATEWIDE_YEARS.flatMap((year) => statewideItems(year).rows);
    const organisations = saved
      .filter((row) => maOcpfProfile.classes[v(row, 'Record_Type_ID')] === 'organisation')
      .map((row) => v(row, 'Name'))
      .sort();
    expect(organisations.length).toBeGreaterThan(0);
    expect(
      rows
        .map((row) => row.organisationName)
        .filter((name): name is string => name !== null)
        .sort(),
    ).toEqual(organisations);
    const individuals = saved.filter(
      (row) => maOcpfProfile.classes[v(row, 'Record_Type_ID')] === 'individual',
    );
    expect(individuals.length).toBeGreaterThan(0);
    const individualRows = rows.filter(
      (row) => maOcpfProfile.classes[row.contributorClass] === 'individual',
    );
    expect(individualRows.every((row) => row.organisationName === null)).toBe(true);
    expect(individualRows.reduce((sum, row) => sum + row.amountCents, 0)).toBe(
      individuals.reduce((sum, row) => sum + centsOf(row), 0),
    );
  });
});

describe('the ma-ocpf summaries and the totals check', () => {
  /** The fixture filer whose reports file nothing but contributions in the period. */
  function comparableFiler(): string {
    const others = new Set(
      ALL_ITEMS.filter(({ row }) => Object.hasOwn(MA_OTHER_RECEIPTS, v(row, 'Record_Type_ID'))).map(
        ({ row }) => filerOfItem(row),
      ),
    );
    const filerId = FIXTURE_FILER_IDS.find((id) => !others.has(id));
    if (filerId === undefined) throw new Error('every fixture filer files other receipts');
    return filerId;
  }

  /** The fixture's files with each deposit report's totals set to its kept items' sum, plus `bump` on the first. */
  function totalledFiles(filerId: string, bump: number): Record<number, YearFiles> {
    const files: Record<number, YearFiles> = {};
    let first = true;
    for (const year of YEARS) {
      const rows = reportsOf(year).rows.map((report) => {
        if (v(report, 'CPF_ID') !== filerId || v(report, 'Report_Type_ID') !== '60') return report;
        const cents = ALL_ITEMS.filter(
          ({ row }) => v(row, 'Report_ID') === v(report, 'Report_ID') && kept(row),
        ).reduce((sum, { row }) => sum + centsOf(row), 0);
        const total = cents + (first && cents > 0 ? bump : 0);
        if (cents > 0) first = false;
        return {
          ...report,
          Receipts_Total: (total / 100).toFixed(4),
          Receipts_Unitemized_Total: '0.0000',
        };
      });
      files[year] = { reports: { header: reportsOf(year).header, rows } };
    }
    return files;
  }

  /** `totalledFiles` with rows added to one year's reports and items. */
  function totalledWith(
    filerId: string,
    year: number,
    add: { reports?: readonly Row[]; items?: readonly Row[] },
  ): Map<number, Buffer> {
    const files = totalledFiles(filerId, 0);
    const reports = files[year]?.reports ?? reportsOf(year);
    files[year] = {
      reports: { header: reports.header, rows: [...reports.rows, ...(add.reports ?? [])] },
      items: { header: itemsOf(year).header, rows: [...itemsOf(year).rows, ...(add.items ?? [])] },
    };
    return zips(files);
  }

  it('summaries yield the contributions line, not loans', async () => {
    const filerId = comparableFiler();
    const { summaries } = await run({ zips: zips(totalledFiles(filerId, 0)), filerIds: [filerId] });
    const deposits = [...REPORT_BY_ID.values()].filter(
      (row) =>
        v(row, 'CPF_ID') === filerId &&
        v(row, 'Report_Type_ID') === '60' &&
        (parseMaDate(v(row, 'End_Date')) ?? '') >= PERIOD.from &&
        (parseMaDate(v(row, 'End_Date')) ?? '') <= PERIOD.to,
    );
    expect(summaries.map((row) => row.reportId).sort()).toEqual(
      deposits.map((row) => v(row, 'Report_ID')).sort(),
    );
    for (const row of summaries) {
      expect(row.filerId).toBe(filerId);
      expect(row.periodFrom).toBe(row.periodTo);
      expect(row.unitemisedCents).toBe(0);
    }
    // A loan on one of its reports: the report's receipts total counts it, so no summary is offered.
    const { year, row: template } = itemWhere(
      (row) => filerOfItem(row) === filerId && kept(row),
      "comparable filer's item",
    );
    const loan = await run({
      zips: totalledWith(filerId, year, {
        items: [itemLike(template, { Record_Type_ID: '206' })],
      }),
      filerIds: [filerId],
    });
    expect(loan.summaries).toEqual([]);
    expect(loan.rows.some((row) => row.contributorClass === '206')).toBe(false);
  });

  it('a run with summaries stores agrees for matching fixture totals and conflict for a fixture whose summary is 1% higher', async () => {
    const filerId = comparableFiler();
    const check = async (bump: number) => {
      const { rows, summaries } = await run({
        zips: zips(totalledFiles(filerId, bump)),
        filerIds: [filerId],
      });
      const w = window([filerId]);
      const classified = classify(rows, maOcpfProfile).rows;
      const totals = personTotals([filerId], w, classified);
      const second = secondSourceSum([filerId], w, latestSummaries(summaries));
      return {
        total: totals.totalCents ?? 0,
        fields: totalsCheckFields(
          totals.totalCents,
          second === null ? null : { cents: second.cents, url: testScope.state_site_url },
        ),
      };
    };
    const agreeing = await check(0);
    expect(agreeing.total).toBeGreaterThan(0);
    expect(agreeing.fields).toEqual({
      second_source_cents: agreeing.total,
      second_source_url: testScope.state_site_url,
      totals_agreement: 'agrees',
    });
    const onePercent = Math.ceil(agreeing.total / 100);
    expect((await check(onePercent)).fields).toEqual({
      second_source_cents: agreeing.total + onePercent,
      second_source_url: testScope.state_site_url,
      totals_agreement: 'conflict',
    });
  });

  it('a filer whose reports file interest, or whose item lies on a report outside the window, gets no summary', async () => {
    const interest = itemWhere(
      (row) => Object.hasOwn(MA_OTHER_RECEIPTS, v(row, 'Record_Type_ID')),
      'receipt that is not a contribution',
    );
    const withInterest = filerOfItem(interest.row);
    const { summaries } = await run({ filerIds: [withInterest] });
    expect(summaries).toEqual([]);

    const filerId = comparableFiler();
    const { year, row: template } = itemWhere(
      (row) => filerOfItem(row) === filerId && kept(row),
      "comparable filer's item",
    );
    const report = REPORT_BY_ID.get(v(template, 'Report_ID'));
    if (report === undefined) throw new Error('no report');
    const late = { ...report, Report_ID: '9000006', End_Date: `1/2/${String(PERIOD.cycle + 1)}` };
    const outside = await run({
      zips: totalledWith(filerId, year, {
        reports: [late],
        items: [itemLike(template, { Report_ID: '9000006' })],
      }),
      filerIds: [filerId],
    });
    expect(outside.summaries).toEqual([]);
    expect(outside.rows.length).toBeGreaterThan(0);
  });

  it('the summaries a contributions pass read are served without another request', async () => {
    const { fetcher, report } = await run();
    const windowYears = maWindowYears(window(), TODAY).length;
    expect(fetcher.urls).toHaveLength(2 + windowYears);
    expect(report.requests).toBe(2 + windowYears);
  });

  it('withholds summaries on a row_invalid item, an unreadable unitemised figure, or an unlisted 2xx type', async () => {
    const filerId = comparableFiler();
    const { year, row: template } = itemWhere(
      (row) => filerOfItem(row) === filerId && kept(row),
      "comparable filer's item",
    );

    // Baseline comparable filer has summaries.
    const baseline = await run({ zips: zips(totalledFiles(filerId, 0)), filerIds: [filerId] });
    expect(baseline.summaries.length).toBeGreaterThan(0);

    // 1. row_invalid (unreadable amount) withholds summaries.
    const badAmount = await run({
      zips: totalledWith(filerId, year, {
        items: [itemLike(template, { Amount: 'not-a-number' })],
      }),
      filerIds: [filerId],
    });
    expect(badAmount.summaries).toEqual([]);

    // 2. row_invalid (impossible date) withholds summaries.
    const badDate = await run({
      zips: totalledWith(filerId, year, {
        items: [itemLike(template, { Date: '2/30/2024' })],
      }),
      filerIds: [filerId],
    });
    expect(badDate.summaries).toEqual([]);

    // 3. Unlisted 2xx record type withholds summaries and is counted.
    const unlisted2xx = await run({
      zips: totalledWith(filerId, year, {
        items: [itemLike(template, { Record_Type_ID: '208', Amount: '50.0000' })],
      }),
      filerIds: [filerId],
    });
    expect(unlisted2xx.summaries).toEqual([]);
    expect(unlisted2xx.report.rowsDropped).toContainEqual({ reason: 'receipt_unlisted', count: 1 });

    // 4. Unreadable Receipts_Unitemized_Total withholds summaries.
    const files = totalledFiles(filerId, 0);
    const yr = files[year]?.reports ?? reportsOf(year);
    const badUnitemised = yr.rows.map((r) =>
      v(r, 'Report_ID') === v(template, 'Report_ID')
        ? { ...r, Receipts_Unitemized_Total: 'N/A' }
        : r,
    );
    files[year] = { reports: { header: yr.header, rows: badUnitemised } };
    const unreadableUnitemised = await run({ zips: zips(files), filerIds: [filerId] });
    expect(unreadableUnitemised.summaries).toEqual([]);
  });

  it('a type-61 late contribution report does not withhold the filer regular summaries', async () => {
    const filerId = comparableFiler();
    const { year, row: template } = itemWhere(
      (row) => filerOfItem(row) === filerId && kept(row),
      "comparable filer's item",
    );
    const report = REPORT_BY_ID.get(v(template, 'Report_ID'));
    if (report === undefined) throw new Error('no report');
    const lateReport = { ...report, Report_ID: '9100099', Report_Type_ID: '61' };
    const withLate = await run({
      zips: totalledWith(filerId, year, {
        reports: [lateReport],
        items: [itemLike(template, { Report_ID: '9100099', Record_Type_ID: '201' })],
      }),
      filerIds: [filerId],
    });
    expect(withLate.summaries.length).toBeGreaterThan(0);
    expect(withLate.summaries.some((s) => s.reportId === '9100099')).toBe(false);
  });
});

describe('the ma-ocpf header checks and the source', () => {
  it('a selected column missing from the header fails with MaFieldsChanged', async () => {
    const drop = (table: Table, column: string): Table => ({
      header: table.header.filter((c) => c !== column),
      rows: table.rows,
    });
    const year = Number.parseInt(TODAY.slice(0, 4), 10);
    await expect(
      run({ zips: zips({ [year]: { reports: drop(reportsOf(year), 'OCPF_Office') } }) }),
    ).rejects.toMatchObject({
      name: 'MaFieldsChanged',
      datasetId: MA_DATASET_ID,
      column: 'OCPF_Office',
    });
    await expect(
      run({ zips: zips({ [PERIOD.cycle]: { items: drop(itemsOf(PERIOD.cycle), 'Amount') } }) }),
    ).rejects.toThrow(MaFieldsChanged);
    await expect(
      run({
        zips: zips({
          [PERIOD.cycle]: { reports: drop(reportsOf(PERIOD.cycle), 'Receipts_Total') },
        }),
      }),
    ).rejects.toMatchObject({ column: 'Receipts_Total' });
  });

  it("a column read that the register's recorded header lacks fails before any request", async () => {
    const fetcher = fakeFetcher(zips());
    const adapter = makeMaOcpfAdapter(recorded(ITEM_HEADER.filter((column) => column !== 'Date')));
    const ctx = context(fetcher);
    await collect(adapter.filers(ctx));
    const before = fetcher.urls.length;
    await expect(collect(adapter.contributions(ctx, window()))).rejects.toMatchObject({
      column: 'Date',
    });
    expect(fetcher.urls).toHaveLength(before);
  });

  it('a zip whose items come before its reports fails the read', async () => {
    await expect(run({ zips: zips({ [PERIOD.cycle]: { reversed: true } }) })).rejects.toMatchObject(
      { name: 'MaOcpfError', reason: 'member_order' },
    );
  });

  it('a window whose rule is not two_year_dated is refused', async () => {
    const adapter = makeMaOcpfAdapter(RECORDED);
    const ctx = context(fakeFetcher(zips()));
    await expect(
      collect(adapter.contributions(ctx, { ...window(), rule: 'latest_campaign' })),
    ).rejects.toThrow(MaOcpfError);
  });

  it('a challenge or a robots refusal throws MaSourceRefused and yields no row', async () => {
    for (const answer of [
      { kind: 'challenge', status: 403 } as const,
      { kind: 'disallowed', reason: 'blocked_host' } as const,
    ]) {
      const adapter = makeMaOcpfAdapter(RECORDED);
      const ctx = context(fakeFetcher(answer));
      await expect(collect(adapter.filers(ctx))).rejects.toThrow(MaSourceRefused);
    }
  });

  it('the adapter writes nothing to the bucket and never calls fetch()', async () => {
    const fetcher = fakeFetcher(zips());
    const bucket = createMemoryBucket();
    const adapter = makeMaOcpfAdapter(RECORDED);
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    await collect(adapter.filers(ctx));
    await collect(adapter.contributions(ctx, window()));
    await collect(adapter.summaries?.(ctx, window()) ?? NO_ROWS());
    expect(bucket.keys()).toEqual([]);
    expect(fetcher.fetchCalls).toBe(0);
    expect(fetcher.downloadCalls).toBe(0);
    expect(adapter.report().datasets).toEqual({
      [MA_DATASET_ID]: {
        edition: '2026-12-20',
        downloaded_on: TODAY,
        source_url: maOcpfCfZipUrl(2026),
      },
    });
  });
});

describe('the ma-ocpf join and links', () => {
  it("the report link is on a host of the scope's official_hosts", async () => {
    const { rows } = await run({ zips: orgsAtFloor() });
    const classified = classify(rows, maOcpfProfile);
    expect(classified.unknownClasses).toEqual([]);
    const named = classified.rows.find((row) => row.organisationName !== null);
    if (named === undefined) throw new Error('no named row');
    const donors = donorIndex({
      state: 'MA',
      reviewedOn: '2026-12-01',
      sha256: 'a'.repeat(64),
      donors: [
        {
          key: 'state:MA:fixture-donor-1',
          name: 'Fixture Donor 1',
          spellings: [named.organisationName ?? ''],
          decidedOn: '2026-12-01',
        },
      ],
    });
    const links: UsedLink[] = [
      {
        personKey: 'openstates:fixture-1',
        filerId: named.filerId,
        cycle: PERIOD.cycle,
        method: 'state_rule',
        reviewedOn: '2026-12-01',
        committeeName: 'Fixture Campaign',
      },
    ];
    expect(maOcpfProfile.reportUrl(named.reportId, named.filerId)).toBeNull();
    expect(maReportPage(named.reportId)).toMatch(/^https:\/\/www\.ocpf\.us\/Reports\//u);
    const built = buildStateReceipts({
      state: 'MA',
      scopeEntry: testScope,
      profile: maOcpfProfile,
      links,
      windows: [window([named.filerId])],
      rows: classified.rows,
      spending: [],
      donors,
      today: TODAY,
      now: NOW.toISOString(),
    });
    expect(built.receipts.length).toBeGreaterThan(0);
    for (const receipt of built.receipts) {
      expect(receipt.source_url).toBe(testScope.state_site_url);
      expect(hostAllowed(receipt.source_url, testScope.official_hosts)).toBe(true);
    }
  });

  it('an unreviewed spelling is never named', async () => {
    const { rows } = await run({ zips: orgsAtFloor() });
    const classified = classify(rows, maOcpfProfile).rows;
    const named = classified.filter((row) => row.organisationName !== null);
    const families = new Map<string, Set<string>>();
    for (const row of named) {
      const family = spellingFamily(row.organisationName ?? '');
      families.set(
        family,
        (families.get(family) ?? new Set()).add(spellingKey(row.organisationName ?? '')),
      );
    }
    const pair = [...families.values()].find((spellings) => spellings.size >= 2);
    if (pair === undefined) throw new Error('the items hold no organisation under two spellings');
    const [reviewed, omitted] = [...pair].sort();
    const donors = donorIndex({
      state: 'MA',
      reviewedOn: '2026-12-01',
      sha256: 'a'.repeat(64),
      donors: [
        {
          key: 'state:MA:fixture-donor-1',
          name: 'Fixture Donor 1',
          spellings: [reviewed ?? ''],
          decidedOn: '2026-12-01',
        },
      ],
    });
    const filerIds = [...new Set(classified.map((row) => row.filerId))].sort();
    const links: UsedLink[] = filerIds.map((filerId, i) => ({
      personKey: `openstates:fixture-${String(i + 1)}`,
      filerId,
      cycle: PERIOD.cycle,
      method: 'state_rule',
      reviewedOn: '2026-12-01',
      committeeName: 'Fixture Campaign',
    }));
    const built = buildStateReceipts({
      state: 'MA',
      scopeEntry: testScope,
      profile: maOcpfProfile,
      links,
      windows: [window(filerIds)],
      rows: classified,
      spending: [],
      donors,
      today: TODAY,
      now: NOW.toISOString(),
    });
    const entities = new Set(donors.values());
    expect(built.receipts.some((receipt) => receipt.channel === 'state_direct')).toBe(true);
    expect(built.receipts.every((receipt) => entities.has(receipt.entity_key))).toBe(true);
    expect(JSON.stringify(built.receipts).toUpperCase()).not.toContain(omitted);
  });

  it('a filer whose family name matches and whose given name does not is queued, not linked', async () => {
    const { filers } = await run();
    const filer: StateFiler | undefined = filers.find(
      (f) => f.officeText === 'House' && f.district !== null && /^\d+$/u.test(f.district),
    );
    if (filer === undefined) throw new Error('no House filer with a numbered district');
    const family = filerNameVariants(filer.candidateName, 'last_first')[0]?.last ?? null;
    const someone = person({
      firstName: 'Fixture',
      lastName: family,
      chamber: 'house',
      district: Number(filer.district),
    });
    const { proposals, noFiler } = proposeLinks({
      persons: [someone],
      filers,
      profile: maOcpfProfile,
      rule: 'two_year_dated',
      pairs: NO_PAIRS,
      today: TODAY,
    });
    expect(noFiler).toEqual([]);
    expect(proposals).toEqual(
      CYCLES_SINCE_2018.map((cycle) =>
        expect.objectContaining({
          personKey: someone.personKey,
          filerId: filer.filerId,
          cycle,
          tier: 'chamber_district_family',
          outcome: 'given_name_disagrees',
        }),
      ),
    );
    const used = usedLinks({
      state: maOcpfEntry.state,
      rule: 'two_year_dated',
      proposals,
      noFiler,
      entries: [],
      filers: new Map(filers.map((f) => [f.filerId, f])),
    });
    expect(used.links).toEqual([]);
    expect(used.queue.length).toBe(CYCLES_SINCE_2018.length);
  });
});

describe('the ma-ocpf entry and the saved files', () => {
  it('the entry names the adapter, its state and its profile, with no report link', () => {
    expect(maOcpfEntry.id).toBe('ma-ocpf');
    expect(maOcpfEntry.state).toBe('MA');
    expect(maOcpfEntry.profile).toBe(maOcpfProfile);
    expect(maOcpfProfile.termYears).toBeNull();
    expect(maOcpfProfile.nameFormat).toBe('last_first');
    expect(maOcpfProfile.datasets).toEqual([MA_DATASET_ID]);
    expect('summaries' in maOcpfEntry.create(unclassifiedStateClassifier())).toBe(true);
  });

  it('every saved file has a sidecar of the six allowed keys, the tables a cut and redacted original', async () => {
    const names = readdirSync(FIXTURE_DIR).sort();
    const files = names.filter((name) => !name.endsWith('.meta.json'));
    expect(files.filter((name) => name.startsWith('zz-'))).toEqual([]);
    const allowed = new Set([
      'url',
      'fetchedAt',
      'sha256',
      'contentType',
      'originalSha256',
      'transformations',
    ]);
    for (const name of files) {
      const raw = JSON.parse(readFileSync(fixtureFile(`${name}.meta.json`), 'utf8')) as Record<
        string,
        unknown
      >;
      expect(Object.keys(raw).filter((key) => !allowed.has(key))).toEqual([]);
      expect(SidecarSchema.safeParse(raw).success).toBe(true);
      const { meta } = await readSavedSample(fixtureFile(name));
      expect(meta.url).toMatch(/^https:\/\/ocpf2\.blob\.core\.windows\.net\/downloads\/data2\//u);
      if (/^ocpf-\d{4}-report-items\.txt$/u.test(name) && itemsOfName(name).rows.length > 0) {
        expect(meta.originalSha256).toMatch(/^[0-9a-f]{64}$/);
        expect(meta.transformations?.some((entry) => entry.startsWith('cut to '))).toBe(true);
        expect(meta.transformations?.some((entry) => entry.startsWith('redacted: '))).toBe(true);
      }
      if (/^ocpf-\d{4}-reports\.txt$/u.test(name)) {
        expect(meta.transformations?.some((entry) => entry.startsWith('cut to '))).toBe(true);
      }
    }
  });
});

function itemsOfName(name: string): Table {
  return tsvTable(readFileSync(fixtureFile(name)));
}

describe('the ma-ocpf contributor classifier', () => {
  const found = ALL_ITEMS.find(({ row }) => v(row, 'Record_Type_ID') === '201' && kept(row));
  if (found === undefined) throw new Error("the items hold no individual's row");
  const { year, row: template } = found;
  const filerId = filerOfItem(template);

  function individual(n: number, employer: string): Row {
    return {
      ...template,
      Name: `Person ${String(n)}`,
      First_Name: 'Fixture',
      Zip: '00000',
      Employer: employer,
      Occupation: 'FIXTURE OCCUPATION MARKER 1',
      Amount: '100.0000',
    };
  }

  it('employer and occupation reach the classifier and not the row', async () => {
    const classifier = recordingClassifier({ 'FIXTURE EMPLOYER MARKER 1': 'naics-54' });
    const { rows, report } = await run({
      zips: withItems(
        year,
        [1, 2, 3, 4, 5, 6, 7].map((n) =>
          individual(n, n <= 6 ? 'FIXTURE EMPLOYER MARKER 1' : 'FIXTURE EMPLOYER 2'),
        ),
      ),
      filerIds: [filerId],
      deps: { ...RECORDED, classifier },
    });
    expect(classifier.texts).toContainEqual({
      kind: 'individual',
      employer: 'FIXTURE EMPLOYER MARKER 1',
      occupation: 'FIXTURE OCCUPATION MARKER 1',
    });
    const text = JSON.stringify(rows);
    for (const marker of ['MARKER', 'FIXTURE EMPLOYER', 'Person 1']) {
      expect(text).not.toContain(marker);
    }
    expect(rows.map((row) => [row.industryKey, row.amountCents, row.contributorsCapped])).toEqual([
      [null, 10_000, 1],
      ['naics-54', 60_000, 5],
    ]);
    expect(report.categoryCents).toEqual({ rule: 60_000, model: 0, none: 10_000 });
  });

  it('without the employer and occupation in the recorded header neither is read', async () => {
    const classifier = recordingClassifier({ 'FIXTURE EMPLOYER MARKER 1': 'naics-54' });
    const { rows } = await run({
      zips: withItems(year, [individual(1, 'FIXTURE EMPLOYER MARKER 1')]),
      filerIds: [filerId],
      deps: {
        ...recorded(ITEM_HEADER.filter((c) => c !== 'Employer' && c !== 'Occupation')),
        classifier,
      },
    });
    expect(classifier.texts).toEqual([{ kind: 'individual', employer: null, occupation: null }]);
    expect(rows.map((row) => row.industryKey)).toEqual([null]);
  });
});

describe('the ma-ocpf expenditures', () => {
  const SPEND_YEARS = [2023, 2024];
  const SPEND_ITEMS = new Map<number, Table>(
    SPEND_YEARS.map((year) => [
      year,
      tsvTable(readFileSync(fixtureFile(`ocpf-${String(year)}-spend-items.txt`))),
    ]),
  );
  const SPEND_REPORTS = new Map<number, Table>(
    SPEND_YEARS.map((year) => [
      year,
      tsvTable(readFileSync(fixtureFile(`ocpf-${String(year)}-spend-reports.txt`))),
    ]),
  );
  const SPEND_REPORT_BY_ID = new Map<string, Row>(
    [...SPEND_REPORTS.values()].flatMap((table) =>
      table.rows.map((row) => [v(row, 'Report_ID'), row]),
    ),
  );

  type SpendEdit = { items?: (rows: Row[]) => Row[]; reports?: (rows: Row[]) => Row[] };

  /** Each year's zip with the saved expenditure items and their reports beside the saved ones. */
  function spendZips(edit: SpendEdit = {}): Map<number, Buffer> {
    const overrides: Record<number, YearFiles> = {};
    for (const year of SPEND_YEARS) {
      const items = SPEND_ITEMS.get(year)?.rows ?? [];
      const reports = SPEND_REPORTS.get(year)?.rows ?? [];
      overrides[year] = {
        items: {
          header: itemsOf(year).header,
          rows: [...itemsOf(year).rows, ...(edit.items?.(items) ?? items)],
        },
        reports: {
          header: reportsOf(year).header,
          rows: [...reportsOf(year).rows, ...(edit.reports?.(reports) ?? reports)],
        },
      };
    }
    return zips(overrides);
  }

  /** The saved expenditure items the adapter keeps: a type read, on a kept kind of report, dated in the period. */
  function keptSpend(row: Row): boolean {
    const report = SPEND_REPORT_BY_ID.get(v(row, 'Report_ID'));
    return (
      report !== undefined &&
      Object.hasOwn(MA_PURPOSE_CLASSES, v(row, 'Record_Type_ID')) &&
      MA_SPEND_REPORT_TYPES.has(v(report, 'Report_Type_ID')) &&
      inPeriod(row)
    );
  }

  const ALL_SPEND = [...SPEND_ITEMS.values()].flatMap((table) => table.rows);
  const SPEND_FILERS = [
    ...new Set(ALL_SPEND.map((row) => v(SPEND_REPORT_BY_ID.get(v(row, 'Report_ID')), 'CPF_ID'))),
  ].sort();

  async function spend(edit: SpendEdit = {}, contributions = true) {
    const fetcher = fakeFetcher(spendZips(edit));
    const adapter = makeMaOcpfAdapter(RECORDED);
    const ctx = context(fetcher);
    await collect(adapter.filers(ctx));
    const w = window(SPEND_FILERS);
    if (contributions) await collect(adapter.contributions(ctx, w));
    const before = fetcher.urls.length;
    const rows = await collect(adapter.expenditures(ctx, w));
    const totals = await collect(adapter.expenditureTotals(ctx, w));
    return { adapter, fetcher, rows, totals, before, report: adapter.report() };
  }

  function lines(read: Awaited<ReturnType<typeof spend>>) {
    return buildStateSpendingLines({
      scope: 'MA',
      profile: maOcpfProfile,
      stateSiteUrl: testScope.state_site_url,
      reads: [{ window: window(SPEND_FILERS), rows: read.rows, totals: read.totals }],
      purposeMap: NO_PURPOSE_MAP,
      now: NOW.toISOString(),
    });
  }

  it('the expenditure read selects no street address, city or state', () => {
    for (const column of ['Street_Address', 'City', 'State', 'Occupation', 'Employer']) {
      expect(MA_SPEND_COLUMNS).not.toContain(column);
    }
    for (const column of MA_SPEND_COLUMNS) {
      expect(ITEM_HEADER).toContain(column);
    }
  });

  it("the kept reports' expenditures are rows by the office's record type, read in the contributions pass", async () => {
    const expected = ALL_SPEND.filter(keptSpend);
    expect(expected.length).toBeGreaterThan(0);
    const read = await spend();
    expect(read.fetcher.urls.length).toBe(read.before);
    expect(
      read.rows.map((row) => [row.reportId, row.purposeCode, row.date, row.amountCents]),
    ).toEqual(
      expected.map((row) => [
        v(row, 'Report_ID'),
        v(row, 'Record_Type_ID'),
        dateOf(row),
        centsOf(row),
      ]),
    );
    for (const row of read.rows) {
      expect(row.payeeEntityCode).toBeNull();
      expect(row.payeeZip === null || row.payeeZip === '00000').toBe(true);
    }
    const alone = await spend({}, false);
    expect(alone.rows).toEqual(read.rows);
    expect(alone.totals).toEqual(read.totals);
  });

  it('itemisation and restating reports, unsummed types and sub-item parents add no row, each counted', async () => {
    const { report, rows } = await spend();
    const reasons = new Map(report.rowsDropped.map((entry) => [entry.reason, entry.count]));
    expect(reasons.get('expense_report_kind') ?? 0).toBeGreaterThan(0);
    expect(reasons.get('expense_candidate_loan_repayment') ?? 0).toBeGreaterThan(0);
    expect(reasons.get('expense_refunded_card_contribution') ?? 0).toBeGreaterThan(0);
    for (const row of rows) {
      const kind = v(SPEND_REPORT_BY_ID.get(row.reportId), 'Report_Type_ID');
      expect(MA_SPEND_REPORT_TYPES.has(kind), kind).toBe(true);
    }
  });

  it("the office's codes map to purposes by code only, and an unknown code is not_categorised", async () => {
    expect(MA_PURPOSE_CLASSES['303']).toBe('contributions');
    expect(MA_PURPOSE_CLASSES['319']).toBe('administrative');
    expect(MA_PURPOSE_CLASSES['311']).toBe('not_categorised');
    const read = await spend();
    const built = lines(read);
    expect(
      [...new Set(built.lines.map((line) => `${line.purpose}|${line.basis}`))]
        .sort()
        .map((key) => key.split('|')),
    ).toEqual(
      [...new Set(read.rows.map((row) => MA_PURPOSE_CLASSES[row.purposeCode ?? ''] ?? ''))]
        .sort()
        .map((purpose) => [purpose, purpose === 'not_categorised' ? 'none' : 'filed_code']),
    );
    const unknown = lines({
      ...read,
      rows: read.rows.map((row) => ({ ...row, purposeCode: '399' })),
    });
    expect(unknown.report.rows.unknown_code).toBe(read.rows.length);
  });

  it("the kept reports' expenditures totals give agrees, and conflict for a total below the itemised sum", async () => {
    const read = await spend();
    expect(read.totals.length).toBeGreaterThan(0);
    for (const total of read.totals) {
      const report = SPEND_REPORT_BY_ID.get(total.reportId) ?? REPORT_BY_ID.get(total.reportId);
      expect(MA_SPEND_REPORT_TYPES.has(v(report, 'Report_Type_ID'))).toBe(true);
      expect(total.totalCents).toBe(centsOf(report ?? {}, 'Expenditures_Total'));
    }
    const built = lines(read);
    expect(new Set(built.lines.map((line) => line.totals_agreement))).toEqual(new Set(['agrees']));
    expect(built.queue).toEqual([]);
    // One filer's bank report states 1% less than the items it lists.
    const bank = read.rows.find(
      (row) => v(SPEND_REPORT_BY_ID.get(row.reportId), 'Report_Type_ID') === '70',
    );
    if (bank === undefined) throw new Error('no bank report row');
    const itemised = read.rows
      .filter((row) => row.filerId === bank.filerId)
      .reduce((sum, row) => sum + row.amountCents, 0);
    const others = read.totals
      .filter((total) => total.filerId === bank.filerId && total.reportId !== bank.reportId)
      .reduce((sum, total) => sum + total.totalCents, 0);
    const low = Math.floor((itemised * 0.99 - others) / 100);
    const conflicted = await spend({
      reports: (rows) =>
        rows.map((row) =>
          v(row, 'Report_ID') === bank.reportId
            ? { ...row, Expenditures_Total: `${String(low)}.0000` }
            : row,
        ),
    });
    const after = lines(conflicted);
    expect(
      new Set(
        after.lines
          .filter((line) => line.state_filer_id === bank.filerId)
          .map((line) => line.totals_agreement),
      ),
    ).toEqual(new Set(['conflict']));
    expect(after.queue.map((item) => item.filerId)).toEqual([bank.filerId]);
  });

  it('a filer whose report holds an expenditure dated outside the window gets no total, and reads no_second_source', async () => {
    const bank = ALL_SPEND.find(
      (row) =>
        keptSpend(row) && v(SPEND_REPORT_BY_ID.get(v(row, 'Report_ID')), 'Report_Type_ID') === '70',
    );
    if (bank === undefined) throw new Error('no bank report item');
    const filerId = v(SPEND_REPORT_BY_ID.get(v(bank, 'Report_ID')), 'CPF_ID');
    const read = await spend({
      items: (rows) => [...rows, { ...bank, Date: `1/2/${String(PERIOD.cycle + 1)}` }],
    });
    expect(read.totals.filter((total) => total.filerId === filerId)).toEqual([]);
    const built = lines(read);
    for (const line of built.lines.filter((l) => l.state_filer_id === filerId)) {
      expect(line.totals_agreement).toBe('no_second_source');
    }
  });

  it('no payee is named and no purpose text, name or ZIP code survives the build', async () => {
    const built = lines(await spend());
    expect(built.payees).toEqual([]);
    const text = JSON.stringify(built);
    for (const value of ['Fixture', 'Testville', '00000']) {
      expect(text).not.toContain(value);
    }
  });

  it('a row whose date or amount cannot be read is yielded unreadable, and its filer offers no second source', async () => {
    const bank = ALL_SPEND.find((row) => keptSpend(row));
    if (bank === undefined) throw new Error('no kept item');
    const read = await spend({
      items: (rows) => rows.map((row) => (row === bank ? { ...row, Amount: 'N/A' } : row)),
    });
    const broken = read.rows.filter((row) => Number.isNaN(row.amountCents));
    expect(broken).toHaveLength(1);
    const built = lines(read);
    expect(built.report.rows.unreadable).toBe(1);
    for (const line of built.lines.filter((l) => l.state_filer_id === broken[0]?.filerId)) {
      expect(line.totals_agreement).toBe('no_second_source');
    }
  });
});
