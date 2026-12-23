// The Pennsylvania adapter (`pa-dos`, PIPE-money-state) on the cut, redacted copy of the Department
// of State's yearly exports under __fixtures__/pa: the filers and their seats, the report slots and
// the amendment rule, the sections, the window, the header checks, the join tiers and the receipt
// links. No case fetches: a fake fetcher serves a zip per year built in memory from the saved files
// with a stored-method writer local to this file.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { crc32 } from 'node:zlib';
import { parse as parseCsv } from 'csv-parse/sync';
import { createLogger, looksPersonal } from '@citizenrun/shared';
import { hostAllowed } from '@citizenrun/shared/record';
import { describe, expect, it } from 'vitest';
import { SourceEntrySchema } from '../../lib/data-files.ts';
import type { SourceEntry } from '../../lib/data-files.ts';
import type { FetchResult, Fetcher, StreamMeta, StreamResult } from '../../lib/fetch/types.ts';
import { repoRoot } from '../../lib/paths.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  PA_DATASET_ID,
  PA_EXPENSE_COLUMNS,
  PA_IN_KIND_SECTIONS,
  PA_STATEWIDE_OFFICES,
  PaDosError,
  PaFieldsChanged,
  PaSourceRefused,
  cleanAmount,
  filerYears,
  makePaDosAdapter,
  paDosEntry,
  paDosProfile,
  paZipUrl,
  parsePaDate,
  windowYears,
} from '../../sources/states/pa-dos.ts';
import type { PaAdapterDeps } from '../../sources/states/pa-dos.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { SidecarSchema, readSavedSample } from '../../testing/saved-sample.ts';
import { parseCents } from '../amounts.ts';
import { assertAdapterRegistry } from './adapters.ts';
import { NO_PURPOSE_MAP, buildStateSpendingLines } from './spending.ts';
import type { PurposeMapLookup } from './spending.ts';
import { loadStateReportDates } from './due.ts';
import type { StatePerson } from './inputs.ts';
import { filerNameVariants, proposeLinks, usedLinks } from './join.ts';
import type { UsedLink } from './join.ts';
import { buildStateReceipts, classify, donorIndex, personTotals, spellingKey } from './rows.ts';
import { unclassifiedStateClassifier } from './rows-individuals.ts';
import { totalsCheckFields } from './scope.ts';
import { recordingClassifier } from './__fixtures__/zz-recording-classifier.ts';
import type { StateFiler, StateScopeEntry, StateWindow } from './types.ts';

const testScope: StateScopeEntry = {
  scope: 'PA',
  topic_lines_live: false,
  window_rule: 'two_year_dated',
  topics_matched_on: null,
  official_hosts: ['fixture.example'],
  totals_as_filed: false,
  state_site_url: 'https://fixture.example/search',
};

const FIXTURE_DIR = join(import.meta.dirname, '__fixtures__', 'pa');
const NOW = new Date('2026-12-20T12:00:00.000Z');
const TODAY = '2026-12-20';
const NO_PAIRS: ReadonlySet<string> = new Set();
/** A seat held reads every two-year period since 2018 (D-1024). */
const CYCLES_SINCE_2018 = [2018, 2020, 2022, 2024, 2026];
const LAST_MODIFIED = 'Sun, 20 Dec 2026 10:05:24 GMT';
/** The sections of Schedule I the profile names individuals' and organisations'. */
const INDIVIDUAL = new Set(['IB', 'ID']);
const ORGANISATION = new Set(['IA', 'IC']);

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

/** A saved CSV, read as the adapter reads it (cells trimmed). */
function csvTable(bytes: Buffer): Table {
  const records: string[][] = parseCsv(bytes, { bom: true, relax_quotes: true });
  const [head = [], ...rest] = records;
  const header = head.map((column) => column.trim());
  return {
    header,
    rows: rest.map((cells) =>
      Object.fromEntries(header.map((column, i) => [column, (cells[i] ?? '').trim()])),
    ),
  };
}

function field(value: string): string {
  return /[",\r\n]/u.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

function encodeCsv(table: Table): Buffer {
  const lines = [table.header, ...table.rows.map((row) => table.header.map((c) => row[c] ?? ''))];
  return Buffer.from(`${lines.map((cells) => cells.map(field).join(',')).join('\r\n')}\r\n`);
}

const YEARS = [2023, 2024] as const;
type Year = (typeof YEARS)[number];

const CONTRIB: Readonly<Record<Year, Table>> = {
  2023: csvTable(readFileSync(fixtureFile('contrib_2023.txt'))),
  2024: csvTable(readFileSync(fixtureFile('contrib_2024.txt'))),
};
const FILER: Readonly<Record<Year, Table>> = {
  2023: csvTable(readFileSync(fixtureFile('filer_2023.txt'))),
  2024: csvTable(readFileSync(fixtureFile('filer_2024.txt'))),
};
const EXPENSE: Readonly<Record<Year, Table>> = {
  2023: csvTable(readFileSync(fixtureFile('expense_2023.txt'))),
  2024: csvTable(readFileSync(fixtureFile('expense_2024.txt'))),
};

/** The period the capture cut to: the last complete two-year period before its own. */
function capturePeriod(): { from: string; to: string; cycle: number } {
  const { fetchedAt } = JSON.parse(
    readFileSync(fixtureFile('contrib_2023.txt.meta.json'), 'utf8'),
  ) as { fetchedAt: string };
  const year = Number.parseInt(fetchedAt.slice(0, 4), 10);
  const end = (year % 2 === 0 ? year : year + 1) - 2;
  return { from: `${String(end - 1)}-01-01`, to: `${String(end)}-12-31`, cycle: end };
}

const PERIOD = capturePeriod();

function centsOf(text: string | undefined): number {
  return parseCents(cleanAmount(text ?? ''));
}

/** The report slots of a filer file, as the source's calendar and amendment rule give them. */
function slotOf(row: Row): string {
  const base = `${row['FILERID'] ?? ''}|${row['EYEAR'] ?? ''}|${row['CYCLE'] ?? ''}`;
  return /^[1-7]$/u.test(row['CYCLE'] ?? '')
    ? base
    : `${base}|${String(centsOf(row['BEGINNING']))}`;
}

/** The report ids no later report of the same slot supersedes. */
function latestReports(tables: readonly Table[]): Set<string> {
  const newest = new Map<string, Row>();
  for (const table of tables) {
    for (const row of table.rows) {
      const seen = newest.get(slotOf(row));
      const key = (r: Row): string =>
        `${r['SubmittedDate'] ?? ''}|${(r['CampaignfinanceID'] ?? '').padStart(12, '0')}`;
      if (seen === undefined || key(row) > key(seen)) newest.set(slotOf(row), row);
    }
  }
  return new Set([...newest.values()].map((row) => row['CampaignfinanceID'] ?? ''));
}

const LATEST = latestReports([FILER[2023], FILER[2024]]);
const REPORT_FILER = new Map(
  [...FILER[2023].rows, ...FILER[2024].rows].map((row) => [
    row['CampaignfinanceID'] ?? '',
    row['FILERID'] ?? '',
  ]),
);

const FIXTURE_FILER_IDS = [
  ...new Set(
    [...FILER[2023].rows, ...FILER[2024].rows]
      .filter((row) => row['OFFICE'] === 'STH' || row['OFFICE'] === 'STS')
      .map((row) => row['FILERID'] ?? ''),
  ),
].sort();

function dateOf(row: Row): string | null {
  return parsePaDate(row['CONTDATE1'] ?? '');
}

/** The contributions the adapter keeps: Schedule I and II, the report's latest version, in the period. */
function kept(row: Row): boolean {
  const date = dateOf(row);
  return (
    LATEST.has(row['CampaignFinanceID'] ?? '') &&
    date !== null &&
    date >= PERIOD.from &&
    date <= PERIOD.to &&
    FIXTURE_FILER_IDS.includes(REPORT_FILER.get(row['CampaignFinanceID'] ?? '') ?? '')
  );
}

const ALL_CONTRIB = [...CONTRIB[2023].rows, ...CONTRIB[2024].rows];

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
// A stored-method zip per year, read by readZipSequential as it reads the export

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

/** The member order of each year's export as the capture recorded it. */
const RECORDED_ORDER = JSON.parse(readFileSync(fixtureFile('zip-entries.json'), 'utf8')) as Record<
  string,
  string[]
>;

type YearTables = { contrib?: Table; filer?: Table; expense?: Table };

/** A year's test archive: every member of the recorded order, the two read ones from the tables. */
function testZip(year: Year, opts: YearTables & { reversed?: boolean } = {}): Buffer {
  const order = [...(RECORDED_ORDER[String(year)] ?? [])];
  if (opts.reversed === true) order.reverse();
  return storedZip(
    order.map((name) => {
      if (name.endsWith('/')) return { name, bytes: Buffer.alloc(0) };
      if (name.endsWith(`/contrib_${String(year)}.txt`)) {
        return { name, bytes: encodeCsv(opts.contrib ?? CONTRIB[year]) };
      }
      if (name.endsWith(`/filer_${String(year)}.txt`)) {
        return { name, bytes: encodeCsv(opts.filer ?? FILER[year]) };
      }
      if (name.endsWith(`/expense_${String(year)}.txt`)) {
        return { name, bytes: encodeCsv(opts.expense ?? EXPENSE[year]) };
      }
      return { name, bytes: Buffer.from('FIXTURE_ID\r\n1\r\n', 'utf8') };
    }),
  );
}

// ---------------------------------------------------------------------------------------------
// The fake fetcher and context

type Answer = Buffer | Exclude<StreamResult, { kind: 'streamed' }>;

type FakeFetcher = Fetcher & {
  readonly urls: string[];
  readonly fetchCalls: number;
  readonly downloadCalls: number;
};

const NOT_FOUND: Answer = { kind: 'error', status: 404, reason: 'http_status' };

function fakeFetcher(answers: ReadonlyMap<string, Answer>): FakeFetcher {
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
      const answer = answers.get(req.url) ?? NOT_FOUND;
      if (!Buffer.isBuffer(answer)) {
        return answer;
      }
      const chunks: Buffer[] = [];
      for (let at = 0; at < answer.length; at += 1024) {
        chunks.push(answer.subarray(at, at + 1024));
      }
      const verdict = await consume(Readable.from(chunks), {
        status: 200,
        contentType: 'application/zip',
        etag: null,
        lastModified: LAST_MODIFIED,
        contentRange: null,
        contentLength: answer.length,
      });
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status: 200,
        bytes: answer.length,
        aborted: verdict === 'abort',
      };
    },
  };
}

/** Both years' zips, each from the given tables or the saved ones. */
function zips(
  tables: Partial<Record<Year, YearTables>> = {},
  reversed = false,
): Map<string, Answer> {
  return new Map(
    YEARS.map((year) => [paZipUrl(year), testZip(year, { ...tables[year], reversed })]),
  );
}

function context(fetcher: Fetcher): RunContext {
  const log = createLogger({ service: 'pipeline', level: 'error', sink: () => undefined });
  return fixtureContext({ bucket: createMemoryBucket(), fetcher, now: NOW, log });
}

/** A fixture `pa-dos-cf` register entry; `files` as given. */
function sourceEntry(files: SourceEntry['files']): SourceEntry {
  return SourceEntrySchema.parse({
    id: PA_DATASET_ID,
    kind: 'dataset',
    name: 'Fixture dataset',
    publisher: 'Fixture publisher',
    url: paZipUrl(2026),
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

const FIXTURE_YEARS = (): readonly number[] => YEARS;

function recorded(
  contribColumns: readonly string[] = CONTRIB[2024].header,
  filerColumns: readonly string[] = FILER[2024].header,
): PaAdapterDeps {
  return {
    years: FIXTURE_YEARS,
    sources: () =>
      Promise.resolve([
        sourceEntry([
          { name: 'contrib_2026.txt', columns: [...contribColumns] },
          { name: 'filer_2026.txt', columns: [...filerColumns] },
        ]),
      ]),
  };
}

const RECORDED = recorded();

async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of iterable) out.push(item);
  return out;
}

async function run(
  opts: {
    answers?: Map<string, Answer>;
    filerIds?: readonly string[];
    deps?: PaAdapterDeps;
  } = {},
) {
  const fetcher = fakeFetcher(opts.answers ?? zips());
  const adapter = makePaDosAdapter(opts.deps ?? RECORDED);
  const ctx = context(fetcher);
  const filers = await collect(adapter.filers(ctx));
  const rows = await collect(adapter.contributions(ctx, window(opts.filerIds)));
  return { adapter, fetcher, filers, rows, report: adapter.report() };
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
    officeKey: 'pa-fixture-office',
    district: null,
    raceKey: null,
    electionKey: null,
    electionYear: null,
    ...extra,
  };
}

/** A filer of the fixture whose seat and family name no other fixture filer shares. */
function soleHolder(filers: readonly StateFiler[]): StateFiler {
  const familyOf = (filer: StateFiler): string =>
    filerNameVariants(filer.candidateName, 'last_first')[0]?.last ?? '';
  const found = filers.find(
    (filer) =>
      filer.district !== null &&
      filers.filter(
        (other) =>
          other.officeText === filer.officeText &&
          other.district === filer.district &&
          familyOf(other) === familyOf(filer),
      ).length === 1,
  );
  if (found === undefined) {
    throw new Error('the filers hold no filer with a seat of its own');
  }
  return found;
}

/** A kept contribution of the fixture of the given sections. */
function template(sections: ReadonlySet<string>): Row {
  const row = ALL_CONTRIB.find((r) => kept(r) && sections.has(r['Section'] ?? ''));
  if (row === undefined) throw new Error('no kept contribution of those sections');
  return row;
}

/** The year a fixture report is filed in. */
function yearOfReport(reportId: string): Year {
  return FILER[2023].rows.some((row) => row['CampaignfinanceID'] === reportId) ? 2023 : 2024;
}

/** Both years' tables with the given contributions (each in the zip of its EYEAR) in place of the saved ones. */
function withContrib(rows: readonly Row[], filerRows: Partial<Record<Year, Row[]>> = {}) {
  const tables: Partial<Record<Year, YearTables>> = {};
  for (const year of YEARS) {
    tables[year] = {
      contrib: {
        header: CONTRIB[year].header,
        rows: rows.filter((row) => row['EYEAR'] === String(year)),
      },
      filer: {
        header: FILER[year].header,
        rows: [...FILER[year].rows, ...(filerRows[year] ?? [])],
      },
    };
  }
  return zips(tables);
}

// ---------------------------------------------------------------------------------------------

describe('the pa-dos parsers', () => {
  it('addresses, phones and emails are dropped at parse', async () => {
    const { filers, rows, report } = await run();
    expect(rows.length).toBeGreaterThan(0);
    for (const text of stringsOf([filers, rows, report])) {
      expect(looksPersonal(text), text).toBe(false);
      for (const fixtureValue of ['Testville', '00000', '919-555-0100', '123 Fixture St']) {
        expect(text).not.toContain(fixtureValue);
      }
    }
    expect(stringsOf(rows).some((text) => text.includes('Fixture'))).toBe(false);
  });

  it("an individual's rows leave the adapter only as one total per filer and class, with no name", async () => {
    const individuals = ALL_CONTRIB.filter(
      (row) => kept(row) && INDIVIDUAL.has(row['Section'] ?? ''),
    );
    expect(individuals.length).toBeGreaterThan(0);
    const { rows } = await run();
    const totals = new Map<string, number>();
    for (const row of individuals) {
      const key = `${REPORT_FILER.get(row['CampaignFinanceID'] ?? '') ?? ''}|${row['Section'] ?? ''}`;
      totals.set(key, (totals.get(key) ?? 0) + centsOf(row['CONTAMT1']));
    }
    expect(
      rows
        .filter((row) => INDIVIDUAL.has(row.contributorClass))
        .map((row) => [
          `${row.filerId}|${row.contributorClass}`,
          row.amountCents,
          row.organisationName,
          row.industryKey,
        ]),
    ).toEqual(
      [...totals].sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, c]) => [key, c, null, null]),
    );
  });

  it("every class in the capture's codes file is in the profile, mapped by the filed code only", () => {
    const codes = JSON.parse(readFileSync(fixtureFile('codes.json'), 'utf8')) as Record<
      string,
      Record<string, number>
    >;
    // The sections the House and Senate campaigns' contributions of the period file.
    const filed = Object.keys(codes['contribSectionChamber'] ?? {});
    expect(filed.length).toBeGreaterThan(0);
    for (const code of filed) {
      expect(Object.hasOwn(paDosProfile.classes, code), code).toBe(true);
    }
    expect(paDosProfile.classes['IA']).toBe('organisation');
    expect(paDosProfile.classes['IC']).toBe('organisation');
    expect(paDosProfile.classes['IB']).toBe('individual');
    expect(paDosProfile.classes['ID']).toBe('individual');
    expect(paDosProfile.classes['IIF']).toBe('unclassified');
    expect(paDosProfile.classes['IIG']).toBe('unclassified');
  });

  it("a report's superseded amendment adds no row", async () => {
    const { rows, report } = await run();
    const expected = ALL_CONTRIB.filter(kept).reduce(
      (sum, row) => sum + centsOf(row['CONTAMT1']),
      0,
    );
    expect(rows.reduce((sum, row) => sum + row.amountCents, 0)).toBe(expected);
    // A later report of one filer, year and calendar cycle supersedes the earlier one.
    const original = template(INDIVIDUAL);
    const reportId = original['CampaignFinanceID'] ?? '';
    const year = yearOfReport(reportId);
    const filed = FILER[year].rows.find((row) => row['CampaignfinanceID'] === reportId);
    if (filed === undefined) throw new Error('no filed report');
    const amendment: Row = {
      ...filed,
      CampaignfinanceID: '900000001',
      SubmittedDate: `${String(year + 1)}-12-30`,
      AMMEND: 'Y',
    };
    const out = await run({
      answers: withContrib(
        [
          { ...original, CONTAMT1: '999.00' },
          { ...original, CampaignFinanceID: '900000001', CONTAMT1: '250.00' },
        ],
        { [year]: [amendment] },
      ),
      filerIds: [filed['FILERID'] ?? ''],
    });
    expect(out.rows.map((row) => [row.reportId, row.amountCents])).toEqual([['900000001', 25_000]]);
    expect(out.report.duplicatesRemoved).toBe(1);
    expect(out.report.rowsDropped).toContainEqual({ reason: 'superseded_amendment', count: 1 });
    expect(report.duplicatesRemoved).toBe(0);
  });

  it("a special election's report filed twice for one period adds one row, and two periods both stand", async () => {
    // Two reports of one special election cycle that bring forward the same balance are one period.
    const special = FILER[2023].rows.filter(
      (row) => !/^[1-7]$/u.test(row['CYCLE'] ?? '') && row['FILERID'] === FIXTURE_FILER_IDS[1],
    );
    const pairs = new Map<string, Row[]>();
    for (const row of special) pairs.set(slotOf(row), [...(pairs.get(slotOf(row)) ?? []), row]);
    const twice = [...pairs.values()].find((rows) => rows.length === 2);
    if (twice === undefined) throw new Error('no special report filed twice in the fixture');
    const [first, second] = [...twice].sort((a, b) =>
      (a['SubmittedDate'] ?? '') < (b['SubmittedDate'] ?? '') ? -1 : 1,
    );
    const contribution = (reportId: string, amount: string): Row => ({
      ...template(INDIVIDUAL),
      CampaignFinanceID: reportId,
      FilerID: first?.['FILERID'] ?? '',
      CONTDATE1: `${String(PERIOD.cycle - 1)}0110`,
      CONTAMT1: amount,
    });
    const rows = [
      contribution(first?.['CampaignfinanceID'] ?? '', '100.00'),
      contribution(second?.['CampaignfinanceID'] ?? '', '250.00'),
    ];
    const once = await run({ answers: withContrib(rows), filerIds: [first?.['FILERID'] ?? ''] });
    expect(once.rows.map((row) => row.amountCents)).toEqual([25_000]);
    expect(once.report.duplicatesRemoved).toBe(1);
    // With another balance brought forward the earlier report is another period and stands.
    const otherPeriod: Row = {
      ...(first ?? {}),
      CampaignfinanceID: '900000002',
      BEGINNING: '1.00',
    };
    const both = await run({
      answers: withContrib([...rows, contribution('900000002', '40.00')], { 2023: [otherPeriod] }),
      filerIds: [first?.['FILERID'] ?? ''],
    });
    expect(both.rows.map((row) => row.amountCents)).toEqual([29_000]);
  });

  it('Schedule II in-kind contributions count in receipts as unclassified, and organisation rows guard personal names', async () => {
    const base = template(INDIVIDUAL);
    const orgBase = template(ORGANISATION);
    const inKind = ALL_CONTRIB.find((row) => PA_IN_KIND_SECTIONS.includes(row['Section'] ?? ''));
    if (inKind === undefined) throw new Error('no in-kind row in the fixture');
    const filerId = REPORT_FILER.get(base['CampaignFinanceID'] ?? '') ?? '';
    const rows: Row[] = [
      { ...base, CONTAMT1: '100.00' },
      { ...base, Section: 'IIF', CONTRIBUTOR: 'Fixture In-Kind Donor', CONTAMT1: '200.00' },
      { ...base, Section: 'IIG', CONTRIBUTOR: 'Fixture In-Kind Donor 2', CONTAMT1: '50.00' },
      {
        ...orgBase,
        CampaignFinanceID: base['CampaignFinanceID'] ?? '',
        FilerID: filerId,
        EYEAR: base['EYEAR'] ?? '',
        Section: 'IC',
        CONTRIBUTOR: 'Smith, Jane',
        CONTAMT1: '75.00',
      },
      { ...base, CONTDATE1: `${String(PERIOD.cycle - 3)}0101`, CONTAMT1: '400.00' },
      { ...base, CONTDATE1: '', CONTAMT1: '800.00' },
      { ...base, CONTAMT1: 'n/a' },
    ];
    const classifier = recordingClassifier();
    const { rows: out, report } = await run({
      answers: withContrib(rows),
      filerIds: [filerId],
      deps: { ...RECORDED, classifier },
    });
    expect(out.reduce((sum, row) => sum + row.amountCents, 0)).toBe(42_500);
    expect(
      out
        .filter((row) => PA_IN_KIND_SECTIONS.includes(row.contributorClass))
        .map((row) => [
          row.contributorClass,
          row.amountCents,
          row.organisationName,
          row.industryKey,
        ]),
    ).toEqual([
      ['IIF', 20_000, null, null],
      ['IIG', 5_000, null, null],
    ]);
    expect(out.find((row) => row.contributorClass === 'IC')?.organisationName).toBeNull();
    expect(JSON.stringify(classifier.texts)).not.toContain('Smith, Jane');
    expect(JSON.stringify(out)).not.toContain('Fixture In-Kind Donor');
    expect(report.rowsDropped).toEqual(
      expect.arrayContaining([
        { reason: 'organisation_name_personal', count: 1 },
        { reason: 'row_invalid', count: 2 },
      ]),
    );
    expect(report.rowsDropped.some((entry) => entry.reason === 'in_kind')).toBe(false);
    expect(classify(out, paDosProfile).unknownClasses).toEqual([]);
    expect(inKind['Section']).toMatch(/^II/u);
  });

  it('deduplicates overlapping transactions between special and regular reports while keeping distinct ones', async () => {
    const base = template(INDIVIDUAL);
    const reportId = base['CampaignFinanceID'] ?? '';
    const year = yearOfReport(reportId);
    const regularFiler = FILER[year].rows.find((row) => row['CampaignfinanceID'] === reportId);
    if (regularFiler === undefined) throw new Error('no regular filer row');
    const filerId = regularFiler['FILERID'] ?? '';
    const specialFiler: Row = {
      ...regularFiler,
      CampaignfinanceID: '900000088',
      CYCLE: '8',
      SubmittedDate: `${String(year)}-10-18`,
    };
    const date = `${String(year)}0315`;
    const rows: Row[] = [
      // Overlapping transaction reported in both regular and special reports: counted once.
      {
        ...base,
        CampaignFinanceID: reportId,
        FilerID: filerId,
        CYCLE: regularFiler['CYCLE'] ?? '2',
        Section: 'ID',
        CONTRIBUTOR: 'Dup Person',
        ZIPCODE: '19103',
        CONTDATE1: date,
        CONTAMT1: '100.00',
      },
      {
        ...base,
        CampaignFinanceID: '900000088',
        FilerID: filerId,
        CYCLE: '8',
        Section: 'ID',
        CONTRIBUTOR: 'Dup Person',
        ZIPCODE: '19103',
        CONTDATE1: date,
        CONTAMT1: '100.00',
      },
      // Two identical transactions inside the regular report itself: both stand.
      {
        ...base,
        CampaignFinanceID: reportId,
        FilerID: filerId,
        CYCLE: regularFiler['CYCLE'] ?? '2',
        Section: 'IC',
        CONTRIBUTOR: 'Fixture Regular PAC',
        ZIPCODE: '19103',
        CONTDATE1: date,
        CONTAMT1: '200.00',
      },
      {
        ...base,
        CampaignFinanceID: reportId,
        FilerID: filerId,
        CYCLE: regularFiler['CYCLE'] ?? '2',
        Section: 'IC',
        CONTRIBUTOR: 'Fixture Regular PAC',
        ZIPCODE: '19103',
        CONTDATE1: date,
        CONTAMT1: '200.00',
      },
      // Unique transaction only on the special report: stands.
      {
        ...base,
        CampaignFinanceID: '900000088',
        FilerID: filerId,
        CYCLE: '8',
        Section: 'IC',
        CONTRIBUTOR: 'Fixture Special Only PAC',
        ZIPCODE: '19103',
        CONTDATE1: date,
        CONTAMT1: '50.00',
      },
    ];
    const { rows: out, report } = await run({
      answers: withContrib(rows, { [year]: [specialFiler] }),
      filerIds: [filerId],
    });
    expect(out.reduce((sum, row) => sum + row.amountCents, 0)).toBe(55_000);
    expect(report.duplicatesRemoved).toBe(1);
    expect(report.rowsDropped).toContainEqual({ reason: 'special_regular_duplicate', count: 1 });
  });

  it('accepts only election cycles 1 through 9 from the official codes table', async () => {
    const base = template(ORGANISATION);
    const reportId = base['CampaignFinanceID'] ?? '';
    const year = yearOfReport(reportId);
    const validFiler = FILER[year].rows.find((row) => row['CampaignfinanceID'] === reportId);
    if (validFiler === undefined) throw new Error('no filer row');
    const badCycles: Row[] = ['0', '10', '', 'X'].map((cycle, i) => ({
      ...validFiler,
      CampaignfinanceID: `90000010${String(i)}`,
      FILERID: `999000${String(i)}`,
      CYCLE: cycle,
      OFFICE: 'STH',
      DISTRICT: '99',
    }));
    const badContrib: Row = {
      ...base,
      CampaignFinanceID: '900000100',
      FilerID: '9990000',
      CYCLE: '0',
      CONTAMT1: '500.00',
    };
    const { filers, rows, report } = await run({
      answers: withContrib([base, badContrib], { [year]: badCycles }),
      filerIds: [validFiler['FILERID'] ?? '', '9990000'],
    });
    for (let i = 0; i < badCycles.length; i += 1) {
      expect(filers.map((f) => f.filerId)).not.toContain(`999000${String(i)}`);
    }
    expect(rows.some((r) => r.filerId === '9990000')).toBe(false);
    expect(report.rowsDropped).toContainEqual({ reason: 'cycle_invalid', count: 4 });
  });

  it("a line's second and third dates are separate contributions", async () => {
    const base = template(ORGANISATION);
    const rows: Row[] = [
      {
        ...base,
        CONTDATE1: `${String(PERIOD.cycle)}0105`,
        CONTAMT1: '100.00',
        CONTDATE2: `${String(PERIOD.cycle)}0206`,
        CONTAMT2: '200.00',
        CONTDATE3: `${String(PERIOD.cycle - 3)}0307`,
        CONTAMT3: '400.00',
      },
    ];
    const { rows: out } = await run({
      answers: withContrib(rows),
      filerIds: [REPORT_FILER.get(base['CampaignFinanceID'] ?? '') ?? ''],
    });
    expect(out.map((row) => [row.date, row.amountCents, row.organisationName])).toEqual([
      [`${String(PERIOD.cycle)}-01-05`, 10_000, base['CONTRIBUTOR']],
      [`${String(PERIOD.cycle)}-02-06`, 20_000, base['CONTRIBUTOR']],
    ]);
  });

  it('a row that files no section counts in one total with no name and no category', async () => {
    const base = template(INDIVIDUAL);
    const rows: Row[] = [
      { ...base, Section: '', CONTRIBUTOR: 'Fixture Organisation', CONTAMT1: '100.00' },
      { ...base, Section: '', CONTAMT1: '50.00' },
    ];
    const classifier = recordingClassifier();
    const { rows: out } = await run({
      answers: withContrib(rows),
      filerIds: [REPORT_FILER.get(base['CampaignFinanceID'] ?? '') ?? ''],
      deps: { ...RECORDED, classifier },
    });
    expect(
      out.map((row) => [
        row.contributorClass,
        row.amountCents,
        row.organisationName,
        row.industryKey,
      ]),
    ).toEqual([['', 15_000, null, null]]);
    expect(classifier.texts).toEqual([]);
    const classified = classify(out, paDosProfile);
    expect(classified.contractBreaches).toBe(0);
    expect(classified.rows.map((row) => row.category)).toEqual(['unclassified']);
  });

  it('a section the profile does not hold is yielded with no name and reported by classify', async () => {
    const base = template(ORGANISATION);
    const { rows } = await run({
      answers: withContrib([{ ...base, Section: 'IZ' }]),
      filerIds: [REPORT_FILER.get(base['CampaignFinanceID'] ?? '') ?? ''],
    });
    expect(rows.map((row) => [row.contributorClass, row.organisationName])).toEqual([['IZ', null]]);
    expect(classify(rows, paDosProfile).unknownClasses).toEqual(['IZ']);
  });

  it("an organisation's row keeps its committee's name as filed", async () => {
    const org = template(ORGANISATION);
    const { rows } = await run();
    expect(rows).toContainEqual({
      filerId: REPORT_FILER.get(org['CampaignFinanceID'] ?? ''),
      reportId: org['CampaignFinanceID'],
      date: dateOf(org),
      amountCents: centsOf(org['CONTAMT1']),
      contributorClass: org['Section'],
      organisationName: org['CONTRIBUTOR'],
      industryKey: null,
      contributorsCapped: null,
    });
  });

  it('dates and amounts read as filed', () => {
    expect(parsePaDate('20240105')).toBe('2024-01-05');
    expect(parsePaDate('20240230')).toBeNull();
    expect(parsePaDate('0')).toBeNull();
    expect(parseCents(cleanAmount('$1,250.00'))).toBe(125_000);
  });
});

describe('the pa-dos filers', () => {
  it('the House and Senate office codes map to the chambers', () => {
    expect(paDosProfile.chamberOf('STH')).toBe('house');
    expect(paDosProfile.chamberOf(' sts ')).toBe('senate');
    expect(paDosProfile.chamberOf('USC')).toBeNull();
    expect(paDosProfile.chamberOf(null)).toBeNull();
  });

  it('a filer is named by the name its reports carry most, its seat that of its newest report naming one', async () => {
    const { filers } = await run();
    expect(filers.map((filer) => filer.filerId)).toEqual(FIXTURE_FILER_IDS);
    const all = [...FILER[2023].rows, ...FILER[2024].rows];
    for (const filer of filers) {
      const own = all.filter((row) => row['FILERID'] === filer.filerId);
      const names = new Map<string, number>();
      for (const row of own) {
        names.set(row['FILERNAME'] ?? '', (names.get(row['FILERNAME'] ?? '') ?? 0) + 1);
      }
      const most = Math.max(...names.values());
      expect(names.get(filer.candidateName)).toBe(most);
      const seats = own.filter((row) => row['OFFICE'] === 'STH' || row['OFFICE'] === 'STS');
      const newest = seats.sort((a, b) =>
        `${a['EYEAR'] ?? ''}${a['SubmittedDate'] ?? ''}` <
        `${b['EYEAR'] ?? ''}${b['SubmittedDate'] ?? ''}`
          ? 1
          : -1,
      )[0];
      expect([filer.officeText, filer.district]).toEqual([
        newest?.['OFFICE'],
        newest?.['DISTRICT'],
      ]);
      expect(filer.electionYear).toBeNull();
    }
  });

  it("a filer listed under another office in a later year takes that year's seat; one with no seat is not listed", async () => {
    const filerId = FIXTURE_FILER_IDS[1] ?? '';
    const seat2023: Row = {
      ...(FILER[2023].rows.find((row) => row['FILERID'] === filerId) ?? {}),
      CampaignfinanceID: '900000003',
      OFFICE: 'STS',
      DISTRICT: '9',
    };
    const unseated: Row = {
      ...(FILER[2023].rows[0] ?? {}),
      CampaignfinanceID: '900000004',
      FILERID: '9000004',
      OFFICE: 'USC',
      DISTRICT: '1',
    };
    const later = await run({ answers: withContrib(ALL_CONTRIB, { 2023: [seat2023, unseated] }) });
    const filer = later.filers.find((f) => f.filerId === filerId);
    // The 2024 reports name the filer's seat; the 2023 one is older and does not move it.
    expect(filer?.officeText).not.toBe('STS');
    expect(later.filers.map((f) => f.filerId)).not.toContain('9000004');
    const seat2024: Row = {
      ...seat2023,
      CampaignfinanceID: '900000005',
      EYEAR: '2024',
      SubmittedDate: '2025-12-30',
    };
    const moved = await run({ answers: withContrib(ALL_CONTRIB, { 2024: [seat2024] }) });
    expect(moved.filers.find((f) => f.filerId === filerId)).toMatchObject({
      officeText: 'STS',
      district: '9',
    });
  });

  it('tracks seat changes cleanly across years without letting superseded reports or stale offices clobber the latest seat', async () => {
    const templateFiler = FILER[2023].rows[0];
    if (templateFiler === undefined) throw new Error('no filer row');
    // Filer A: ran for STH in 2023, then moved to federal USC in 2024 -> not listed as a state legislator.
    const a2023: Row = {
      ...templateFiler,
      CampaignfinanceID: '900000201',
      FILERID: '9990201',
      EYEAR: '2023',
      SubmittedDate: '2023-06-01',
      CYCLE: '2',
      FILERNAME: 'Moved Federal Committee',
      OFFICE: 'STH',
      DISTRICT: '10',
    };
    const a2024: Row = {
      ...a2023,
      CampaignfinanceID: '900000202',
      EYEAR: '2024',
      SubmittedDate: '2024-06-01',
      OFFICE: 'USC',
      DISTRICT: '1',
    };
    // Filer B: ran for STH in 2023, filed blank OFFICE in 2024 -> keeps STH seat.
    const b2023: Row = {
      ...a2023,
      CampaignfinanceID: '900000203',
      FILERID: '9990202',
      FILERNAME: 'Blank Office Later Committee',
      OFFICE: 'STH',
      DISTRICT: '12',
    };
    const b2024: Row = {
      ...b2023,
      CampaignfinanceID: '900000204',
      EYEAR: '2024',
      SubmittedDate: '2024-06-01',
      OFFICE: '',
      DISTRICT: '',
    };
    // Filer C: superseded 2024 slot listed STS, amended latest slot lists STH -> takes STH.
    const cOld: Row = {
      ...a2023,
      CampaignfinanceID: '900000205',
      FILERID: '9990203',
      EYEAR: '2024',
      SubmittedDate: '2024-04-01',
      CYCLE: '2',
      FILERNAME: 'Amended Seat Committee',
      OFFICE: 'STS',
      DISTRICT: '4',
    };
    const cNew: Row = {
      ...cOld,
      CampaignfinanceID: '900000206',
      SubmittedDate: '2024-05-01',
      AMMEND: 'Y',
      OFFICE: 'STH',
      DISTRICT: '14',
    };
    const out = await run({
      answers: withContrib(ALL_CONTRIB, { 2023: [a2023, b2023], 2024: [a2024, b2024, cOld, cNew] }),
    });
    expect(out.filers.map((f) => f.filerId)).not.toContain('9990201');
    expect(out.filers.find((f) => f.filerId === '9990202')).toMatchObject({
      officeText: 'STH',
      district: '12',
    });
    expect(out.filers.find((f) => f.filerId === '9990203')).toMatchObject({
      officeText: 'STH',
      district: '14',
    });
  });

  it('lists political committees only and preserves same-office district without carrying districts across offices', async () => {
    const templateFiler = FILER[2023].rows[0];
    if (templateFiler === undefined) throw new Error('no filer row');
    // Candidate personal statement (FILERTYPE=1) and lobbyist (FILERTYPE=3) are excluded.
    const candidateStatement: Row = {
      ...templateFiler,
      CampaignfinanceID: '900000211',
      FILERID: '2024C9991',
      EYEAR: '2024',
      SubmittedDate: '2024-06-01',
      CYCLE: '2',
      FILERTYPE: '1',
      FILERNAME: 'Fixture Candidate Statement',
      OFFICE: 'STH',
      DISTRICT: '25',
    };
    const lobbyistFiling: Row = {
      ...candidateStatement,
      CampaignfinanceID: '900000212',
      FILERID: '9990212',
      FILERTYPE: '3',
      FILERNAME: 'Fixture Lobbyist',
    };
    // Committee D: STH district 25 in 2023, then STH with blank district in 2024 -> keeps district 25.
    const d2023: Row = {
      ...templateFiler,
      CampaignfinanceID: '900000213',
      FILERID: '9990213',
      EYEAR: '2023',
      SubmittedDate: '2023-06-01',
      CYCLE: '2',
      FILERTYPE: '2',
      FILERNAME: 'Same Office Blank District Committee',
      OFFICE: 'STH',
      DISTRICT: '25',
    };
    const d2024: Row = {
      ...d2023,
      CampaignfinanceID: '900000214',
      EYEAR: '2024',
      SubmittedDate: '2024-06-01',
      OFFICE: 'STH',
      DISTRICT: '',
    };
    // Committee E: STH district 25 in 2023, then STS with blank district in 2024 -> does not carry STH district 25.
    const e2023: Row = {
      ...d2023,
      CampaignfinanceID: '900000215',
      FILERID: '9990214',
      FILERNAME: 'Switched Office Blank District Committee',
      OFFICE: 'STH',
      DISTRICT: '25',
    };
    const e2024: Row = {
      ...e2023,
      CampaignfinanceID: '900000216',
      EYEAR: '2024',
      SubmittedDate: '2024-06-01',
      OFFICE: 'STS',
      DISTRICT: '',
    };
    const out = await run({
      answers: withContrib(ALL_CONTRIB, {
        2023: [d2023, e2023],
        2024: [candidateStatement, lobbyistFiling, d2024, e2024],
      }),
    });
    expect(out.filers.map((f) => f.filerId)).not.toContain('2024C9991');
    expect(out.filers.map((f) => f.filerId)).not.toContain('9990212');
    expect(out.filers.find((f) => f.filerId === '9990213')).toMatchObject({
      officeText: 'STH',
      district: '25',
    });
    expect(out.filers.find((f) => f.filerId === '9990214')).toMatchObject({
      officeText: 'STS',
      district: null,
    });
  });

  it("the current year's zip not yet published is skipped; an earlier year's absence fails", async () => {
    const adapter = makePaDosAdapter({ ...RECORDED, years: () => [2023, 2024, 2026] });
    const ctx = context(fakeFetcher(zips()));
    const filers = await collect(adapter.filers(ctx));
    expect(filers.map((filer) => filer.filerId)).toEqual(FIXTURE_FILER_IDS);
    expect(adapter.report().rowsDropped).toContainEqual({ reason: 'year_absent', count: 1 });
    const missing = makePaDosAdapter({ ...RECORDED, years: () => [2022, 2023, 2024] });
    await expect(collect(missing.filers(context(fakeFetcher(zips()))))).rejects.toMatchObject({
      name: 'PaDosError',
      reason: 'year_missing',
    });
  });

  it('the default years run from the first money year to the run year, and a window reads its own, never after the run year', () => {
    expect(filerYears(TODAY)).toEqual([2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026]);
    expect(windowYears(window(), TODAY)).toEqual([PERIOD.cycle - 1, PERIOD.cycle]);
    const current: StateWindow = { ...window(), cycle: 2028, from: '2027-01-01', to: '2028-12-31' };
    expect(windowYears(current, '2027-03-01')).toEqual([2027]);
    expect(windowYears(current, '2028-01-02')).toEqual([2027, 2028]);
    expect(windowYears(current, '2026-12-20')).toEqual([]);
  });

  it("in an odd year the current window asks for no year after the run's, and runs", async () => {
    const fetcher = fakeFetcher(zips());
    const adapter = makePaDosAdapter(RECORDED);
    const log = createLogger({ service: 'pipeline', level: 'error', sink: () => undefined });
    const ctx = fixtureContext({
      bucket: createMemoryBucket(),
      fetcher,
      now: new Date('2025-06-01T12:00:00.000Z'),
      log,
    });
    await collect(adapter.filers(ctx));
    const current: StateWindow = { ...window(), cycle: 2026, from: '2025-01-01', to: '2026-12-31' };
    // The run year's zip is not published yet (404): read as absent, never as a missing year.
    expect(await collect(adapter.contributions(ctx, current))).toEqual([]);
    expect(fetcher.urls).toContain(paZipUrl(2025));
    expect(fetcher.urls).not.toContain(paZipUrl(2026));
    expect(adapter.report().rowsDropped.some((entry) => entry.reason === 'year_absent')).toBe(true);
  });
});

describe('the pa-dos statewide campaigns', () => {
  /** The captured statewide campaign's rows and reports, cut and redacted as the chambers'. */
  const STATEWIDE_CONTRIB: Readonly<Record<Year, Table>> = {
    2023: csvTable(readFileSync(fixtureFile('statewide-contrib_2023.txt'))),
    2024: csvTable(readFileSync(fixtureFile('statewide-contrib_2024.txt'))),
  };
  const STATEWIDE_FILER: Readonly<Record<Year, Table>> = {
    2023: csvTable(readFileSync(fixtureFile('statewide-filer_2023.txt'))),
    2024: csvTable(readFileSync(fixtureFile('statewide-filer_2024.txt'))),
  };
  const statewideIds = [
    ...new Set(
      YEARS.flatMap((year) => STATEWIDE_FILER[year].rows.map((row) => row['FILERID'] ?? '')),
    ),
  ]
    .filter((id) => id !== '')
    .sort();
  /** Both years' zips holding the chambers' saved tables and the statewide campaign's. */
  const both = (): Map<string, Answer> => {
    const tables: Partial<Record<Year, YearTables>> = {};
    for (const year of YEARS) {
      tables[year] = {
        contrib: {
          header: CONTRIB[year].header,
          rows: [...CONTRIB[year].rows, ...STATEWIDE_CONTRIB[year].rows],
        },
        filer: {
          header: FILER[year].header,
          rows: [...FILER[year].rows, ...STATEWIDE_FILER[year].rows],
        },
      };
    }
    return zips(tables);
  };
  const namesOf = (filer: StateFiler): { firstName: string | null; lastName: string | null } => {
    const variant = filerNameVariants(filer.candidateName, 'last_first')[0];
    return { firstName: variant?.first ?? null, lastName: variant?.last ?? null };
  };

  it('a statewide filer is resolved to its office type and a legislative one is not', async () => {
    for (const year of YEARS) {
      expect(STATEWIDE_CONTRIB[year].header).toEqual(CONTRIB[year].header);
      expect(STATEWIDE_FILER[year].header).toEqual(FILER[year].header);
    }
    expect(statewideIds).toHaveLength(1);
    // Every statewide office code the capture counted in the filer files is mapped, and no other.
    const { statewideOfficeReports } = JSON.parse(
      readFileSync(fixtureFile('statewide-codes.json'), 'utf8'),
    ) as { statewideOfficeReports: Record<string, number> };
    expect(Object.keys(statewideOfficeReports).sort()).toEqual(
      Object.keys(PA_STATEWIDE_OFFICES).sort(),
    );
    for (const [code, type] of Object.entries(PA_STATEWIDE_OFFICES)) {
      expect(paDosProfile.statewideOfficeOf?.(code)).toBe(type);
      expect(paDosProfile.statewideOfficeOf?.(` ${code.toLowerCase()} `)).toBe(type);
      expect(paDosProfile.chamberOf(code)).toBeNull();
    }
    // The chambers, a trial court's judges, a city's offices and federal offices name no statewide office.
    for (const code of ['STH', 'STS', 'CPJ', 'MCJ', 'TCJ', 'PH1', 'USC', '']) {
      expect(paDosProfile.statewideOfficeOf?.(code), code).toBeNull();
    }
    expect(paDosProfile.statewideOfficeOf?.(null)).toBeNull();

    const { filers } = await run({ answers: both() });
    expect(filers.map((filer) => filer.filerId)).toEqual(
      [...FIXTURE_FILER_IDS, ...statewideIds].sort(),
    );
    for (const filer of filers) {
      const statewide = statewideIds.includes(filer.filerId);
      const office = paDosProfile.statewideOfficeOf?.(filer.officeText) ?? null;
      const chamber = paDosProfile.chamberOf(filer.officeText);
      expect(office === null, filer.filerId).toBe(!statewide);
      expect(chamber === null, filer.filerId).toBe(statewide);
      expect(filer.electionYear).toBeNull();
    }
    // The statewide filer's seat is that of its newest report naming one, as a legislator's.
    const seated = YEARS.flatMap((year) => STATEWIDE_FILER[year].rows).filter(
      (row) => (paDosProfile.statewideOfficeOf?.(row['OFFICE'] ?? '') ?? null) !== null,
    );
    const newest = seated.sort((a, b) =>
      `${a['EYEAR'] ?? ''}${a['SubmittedDate'] ?? ''}` <
      `${b['EYEAR'] ?? ''}${b['SubmittedDate'] ?? ''}`
        ? 1
        : -1,
    )[0];
    expect(filers.find((filer) => statewideIds.includes(filer.filerId))?.officeText).toBe(
      newest?.['OFFICE'],
    );

    // A filer whose reports name only a trial court's seat is not listed.
    const trial: Row = {
      ...(STATEWIDE_FILER[2024].rows[0] ?? {}),
      CampaignfinanceID: '900000011',
      FILERID: '9000011',
      OFFICE: 'CPJ',
      DISTRICT: '1',
    };
    const withTrial = await run({ answers: withContrib(ALL_CONTRIB, { 2024: [trial] }) });
    expect(withTrial.filers.map((filer) => filer.filerId)).not.toContain('9000011');
  });

  it('a statewide person is linked only through office_full_name or full_name', async () => {
    const { filers } = await run({ answers: both() });
    const statewideFiler = filers.find((filer) => statewideIds.includes(filer.filerId));
    if (statewideFiler === undefined) throw new Error('no statewide filer');
    const office = paDosProfile.statewideOfficeOf?.(statewideFiler.officeText) ?? null;
    expect(office).not.toBeNull();
    // The filer name is a committee's ("<name> for PA"): the person's names are the parse's.
    const names = namesOf(statewideFiler);
    const statewide = person({
      ...names,
      personKey: 'wikidata:Q-fixture-pa-statewide',
      chamber: null,
      officeTypeId: office ?? '',
    });
    const propose = (who: StatePerson) =>
      proposeLinks({
        persons: [who],
        filers,
        profile: paDosProfile,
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
    const other = propose({ ...statewide, officeTypeId: 'governor' });
    expect(new Set(other.proposals.map((p) => p.tier))).toEqual(new Set(['full_name']));

    // The same office and family name with another given name is never proposed.
    const stranger = propose({ ...statewide, firstName: 'Fixture', name: 'Fixture' });
    expect(stranger.proposals.some((p) => p.outcome === 'proposed')).toBe(false);

    // A legislator of the same name is never tried on office_full_name, nor matched by chamber.
    const legislator = propose(person({ ...names, chamber: 'house', district: 1 }));
    expect(legislator.proposals.some((p) => p.tier === 'office_full_name')).toBe(false);
    expect(legislator.proposals.some((p) => p.tier.startsWith('chamber_'))).toBe(false);
  });

  it("the statewide campaign's window yields its rows: organisations named, individuals as totals", async () => {
    const { rows } = await run({ answers: both(), filerIds: statewideIds });
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => statewideIds.includes(row.filerId))).toBe(true);
    const saved = YEARS.flatMap((year) => STATEWIDE_CONTRIB[year].rows);
    const organisations = saved
      .filter((row) => ORGANISATION.has(row['Section'] ?? ''))
      .map((row) => row['CONTRIBUTOR'] ?? '')
      .sort();
    expect(organisations.length).toBeGreaterThan(0);
    expect(
      rows
        .map((row) => row.organisationName)
        .filter((name): name is string => name !== null)
        .sort(),
    ).toEqual(organisations);
    const individuals = saved.filter((row) => INDIVIDUAL.has(row['Section'] ?? ''));
    expect(individuals.length).toBeGreaterThan(0);
    const individualCents = individuals.reduce((sum, row) => sum + centsOf(row['CONTAMT1']), 0);
    expect(
      rows
        .filter((row) => INDIVIDUAL.has(row.contributorClass))
        .reduce((sum, row) => sum + row.amountCents, 0),
    ).toBe(individualCents);
    expect(
      rows
        .filter((row) => INDIVIDUAL.has(row.contributorClass))
        .every((r) => r.organisationName === null),
    ).toBe(true);
  });
});

describe('the pa-dos header checks and the source', () => {
  it('a selected column missing from the header fails with PaFieldsChanged', async () => {
    const drop = (table: Table, column: string): Table => ({
      header: table.header.filter((c) => c !== column),
      rows: table.rows,
    });
    await expect(
      run({ answers: zips({ 2023: { filer: drop(FILER[2023], 'OFFICE') } }) }),
    ).rejects.toMatchObject({
      name: 'PaFieldsChanged',
      datasetId: PA_DATASET_ID,
      column: 'OFFICE',
    });
    await expect(
      run({ answers: zips({ 2024: { contrib: drop(CONTRIB[2024], 'Section') } }) }),
    ).rejects.toThrow(PaFieldsChanged);
  });

  it('handles 2017 to 2022 header differences including casing, missing CampaignFinanceID/SubmittedDate, and headerless files', async () => {
    const legacyFilerHeader = FILER[2023].header.filter(
      (c) => c !== 'CampaignfinanceID' && c !== 'SubmittedDate',
    );
    const legacyContribHeader = CONTRIB[2023].header.filter(
      (c) => c !== 'CampaignFinanceID' && c !== 'SubmittedDate',
    );
    const legacyExpenseHeader = EXPENSE[2023].header.filter(
      (c) => c !== 'CampaignFinanceID' && c !== 'SubmittedDate',
    );
    const baseFiler: Row = {
      ...(FILER[2023].rows[0] ?? {}),
      FILERID: '2020100',
      EYEAR: '2020',
      CYCLE: '2',
      AMMEND: 'N',
      FILERNAME: 'Legacy Candidate Committee',
      OFFICE: 'STH',
      DISTRICT: '21',
      BEGINNING: '0.00',
    };
    const amendedFiler: Row = {
      ...baseFiler,
      AMMEND: 'Y',
      OFFICE: 'STS',
      DISTRICT: '7',
    };
    const legacyContrib: Row = {
      ...(CONTRIB[2023].rows[0] ?? {}),
      FilerID: '2020100',
      EYEAR: '2020',
      CYCLE: '2',
      Section: 'IC',
      CONTRIBUTOR: 'Legacy Committee PAC',
      CONTDATE1: '20200410',
      CONTAMT1: '350.00',
      CONTDATE2: '0',
      CONTAMT2: '0',
      CONTDATE3: '0',
      CONTAMT3: '0',
    };
    const legacyExpense: Row = {
      ...(EXPENSE[2023].rows[0] ?? {}),
      FILERID: '2020100',
      EYEAR: '2020',
      CYCLE: '2',
      EXPNAME: 'Legacy Vendor',
      ZIPCODE: '19103',
      EXPDATE: '20200415',
      EXPAMT: '125.00',
      EXPDESC: 'Printing',
    };
    const encodeNoHeader = (header: readonly string[], rows: readonly Row[]): Buffer =>
      Buffer.from(
        `${rows.map((r) => header.map((c) => field(r[c] ?? '')).join(',')).join('\r\n')}\r\n`,
      );
    // 1. Legacy 2019 zip with uppercase header and no CampaignFinanceID/SubmittedDate.
    const zip2019 = storedZip([
      {
        name: '2019/filer_2019.txt',
        bytes: encodeCsv({
          header: legacyFilerHeader.map((c) => c.toUpperCase()),
          rows: [
            Object.fromEntries(
              legacyFilerHeader.map((c) => [
                c.toUpperCase(),
                c === 'EYEAR' ? '2019' : (baseFiler[c] ?? ''),
              ]),
            ),
          ],
        }),
      },
      {
        name: '2019/contrib_2019.txt',
        bytes: encodeCsv({
          header: legacyContribHeader.map((c) => c.toUpperCase()),
          rows: [],
        }),
      },
      {
        name: '2019/expense_2019.txt',
        bytes: encodeCsv({
          header: legacyExpenseHeader.map((c) => c.toUpperCase()),
          rows: [],
        }),
      },
    ]);
    // 2. Legacy 2020 zip with headerless CSV files (exact 20/24/12 column layout) and AMMEND='Y'.
    const zip2020 = storedZip([
      {
        name: '2020/filer_2020.txt',
        bytes: encodeNoHeader(legacyFilerHeader, [baseFiler, amendedFiler]),
      },
      {
        name: '2020/contrib_2020.txt',
        bytes: encodeNoHeader(legacyContribHeader, [legacyContrib]),
      },
      {
        name: '2020/expense_2020.txt',
        bytes: encodeNoHeader(legacyExpenseHeader, [legacyExpense]),
      },
    ]);
    const answers = new Map<string, Answer>([
      [paZipUrl(2019), zip2019],
      [paZipUrl(2020), zip2020],
    ]);
    const adapter = makePaDosAdapter({
      ...RECORDED,
      years: () => [2019, 2020],
    });
    const ctx = context(fakeFetcher(answers));
    const filers = await collect(adapter.filers(ctx));
    expect(filers).toEqual([
      {
        filerId: '2020100',
        officeText: 'STS',
        district: '7',
        candidateName: 'Legacy Candidate Committee',
        electionYear: null,
      },
    ]);
    const w2020: StateWindow = {
      rule: 'two_year_dated',
      cycle: 2020,
      from: '2019-01-01',
      to: '2020-12-31',
      chamber: null,
      filerIds: ['2020100'],
    };
    const contribRows = await collect(adapter.contributions(ctx, w2020));
    expect(contribRows).toEqual([
      {
        filerId: '2020100',
        reportId: '2020100-2020-2',
        date: '2020-04-10',
        amountCents: 35_000,
        contributorClass: 'IC',
        organisationName: 'Legacy Committee PAC',
        industryKey: null,
        contributorsCapped: null,
      },
    ]);
    const expRows = await collect(adapter.expenditures(ctx, w2020));
    expect(expRows).toHaveLength(1);
    expect(expRows[0]).toMatchObject({
      filerId: '2020100',
      reportId: '2020100-2020-2',
      date: '2020-04-15',
      amountCents: 12_500,
    });
  });

  it("a column read that the register's recorded header lacks fails before any request", async () => {
    const fetcher = fakeFetcher(zips());
    const adapter = makePaDosAdapter(
      recorded(CONTRIB[2024].header.filter((column) => column !== 'CONTDATE1')),
    );
    const ctx = context(fetcher);
    await collect(adapter.filers(ctx));
    await expect(collect(adapter.contributions(ctx, window()))).rejects.toMatchObject({
      column: 'CONTDATE1',
    });
    expect(fetcher.urls).toEqual([paZipUrl(2023), paZipUrl(2024)]);
  });

  it('the members are read in whatever order the zip holds them', async () => {
    const forward = await run();
    const reversed = await run({ answers: zips({}, true) });
    expect(reversed.rows).toEqual(forward.rows);
    expect(reversed.filers).toEqual(forward.filers);
  });

  it('each year is asked once for its filers and once for its contributions', async () => {
    const { fetcher, report } = await run();
    expect(fetcher.urls).toEqual([paZipUrl(2023), paZipUrl(2024), paZipUrl(2023), paZipUrl(2024)]);
    expect(report.requests).toBe(4);
  });

  it('a window whose rule is not two_year_dated is refused', async () => {
    const adapter = makePaDosAdapter(RECORDED);
    const ctx = context(fakeFetcher(zips()));
    await expect(
      collect(adapter.contributions(ctx, { ...window(), rule: 'latest_campaign' })),
    ).rejects.toThrow(PaDosError);
  });

  it('a challenge or a robots refusal throws PaSourceRefused and yields no row', async () => {
    for (const answer of [
      { kind: 'challenge', status: 403 } as const,
      { kind: 'disallowed', reason: 'blocked_host' } as const,
    ]) {
      const adapter = makePaDosAdapter(RECORDED);
      const ctx = context(fakeFetcher(new Map([[paZipUrl(2023), answer]])));
      await expect(collect(adapter.filers(ctx))).rejects.toThrow(PaSourceRefused);
    }
  });

  it('the adapter writes nothing to the bucket and never calls fetch()', async () => {
    const fetcher = fakeFetcher(zips());
    const bucket = createMemoryBucket();
    const adapter = makePaDosAdapter(RECORDED);
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    await collect(adapter.filers(ctx));
    await collect(adapter.contributions(ctx, window()));
    expect(bucket.keys()).toEqual([]);
    expect(fetcher.fetchCalls).toBe(0);
    expect(fetcher.downloadCalls).toBe(0);
    expect(adapter.report().datasets).toEqual({
      [PA_DATASET_ID]: {
        edition: '2026-12-20',
        downloaded_on: TODAY,
        source_url: paZipUrl(2024),
      },
    });
  });

  it('with no summary file the adapter has no summaries and the run stores no_second_source', async () => {
    const { adapter, rows } = await run();
    expect('summaries' in adapter).toBe(false);
    const classified = classify(rows, paDosProfile).rows;
    const totals = personTotals(FIXTURE_FILER_IDS, window(), classified);
    expect(totals.totalCents).toBeGreaterThan(0);
    expect(totalsCheckFields(totals.totalCents, null)).toEqual({
      second_source_cents: null,
      second_source_url: null,
      totals_agreement: 'no_second_source',
    });
  });
});

describe('the pa-dos join and links', () => {
  it("the report link is on a host of the scope's official_hosts", async () => {
    const { rows } = await run();
    const classified = classify(rows, paDosProfile);
    expect(classified.unknownClasses).toEqual([]);
    const named = classified.rows.find((row) => row.organisationName !== null);
    if (named === undefined) throw new Error('no named row');
    const donors = donorIndex({
      state: 'PA',
      reviewedOn: '2026-12-01',
      sha256: 'a'.repeat(64),
      donors: [
        {
          key: 'state:PA:fixture-donor-1',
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
    expect(paDosProfile.reportUrl(named.reportId, named.filerId)).toBeNull();
    const built = buildStateReceipts({
      state: 'PA',
      scopeEntry: testScope,
      profile: paDosProfile,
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
    const { rows } = await run();
    const classified = classify(rows, paDosProfile).rows;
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
    if (pair === undefined)
      throw new Error('the fixture holds no organisation under two spellings');
    const [reviewed, omitted] = [...pair].sort();
    const donors = donorIndex({
      state: 'PA',
      reviewedOn: '2026-12-01',
      sha256: 'a'.repeat(64),
      donors: [
        {
          key: 'state:PA:fixture-donor-1',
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
      state: 'PA',
      scopeEntry: testScope,
      profile: paDosProfile,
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
    const filer = soleHolder(filers);
    const family = filerNameVariants(filer.candidateName, 'last_first')[0]?.last ?? null;
    const chamber = paDosProfile.chamberOf(filer.officeText);
    if (chamber === null) throw new Error('not a chamber');
    const someone = person({
      firstName: 'Fixture',
      lastName: family,
      chamber,
      district: Number(filer.district),
    });
    const { proposals, noFiler } = proposeLinks({
      persons: [someone],
      filers,
      profile: paDosProfile,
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
      state: paDosEntry.state,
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

describe('the pa-dos entry, the saved files and the report dates', () => {
  it('the entry names the adapter, its state and its profile, with no report link', () => {
    expect(paDosEntry.id).toBe('pa-dos');
    expect(paDosEntry.state).toBe('PA');
    expect(paDosEntry.profile).toBe(paDosProfile);
    expect(() => {
      assertAdapterRegistry([paDosEntry]);
    }).not.toThrow();
    expect(paDosProfile.duplicateRule).toBe('superseded_original');
    expect(paDosProfile.termYears).toBeNull();
    expect(paDosProfile.datasets).toEqual([PA_DATASET_ID]);
    expect('summaries' in paDosEntry.create(unclassifiedStateClassifier())).toBe(false);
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
      expect(meta.url.startsWith('https://www.pa.gov/')).toBe(true);
      if (name.endsWith('.txt')) {
        expect(meta.originalSha256).toMatch(/^[0-9a-f]{64}$/);
        expect(meta.transformations?.some((entry) => entry.startsWith('cut to '))).toBe(true);
        expect(meta.transformations?.some((entry) => entry.startsWith('redacted: '))).toBe(true);
      }
    }
  });

  it("the report dates file parses, ascending, from the Department's calendar page", () => {
    const file = loadStateReportDates(repoRoot(), ['PA']).get('PA');
    expect(file?.state).toBe('PA');
    expect(new URL(file?.source_url ?? 'https://invalid.example').host).toBe('www.pa.gov');
    const dates = file?.dates.map((entry) => entry.date) ?? [];
    expect(dates.length).toBeGreaterThan(0);
    expect([...dates].sort()).toEqual(dates);
  });
});

describe('the pa-dos contributor classifier', () => {
  const base = template(INDIVIDUAL);
  const filerId = REPORT_FILER.get(base['CampaignFinanceID'] ?? '') ?? '';

  function individual(n: number, employer: string): Row {
    return {
      ...base,
      Section: 'ID',
      CONTRIBUTOR: `Fixture Person ${String(n)}`,
      ZIPCODE: '00000',
      ENAME: employer,
      OCCUPATION: 'FIXTURE OCCUPATION MARKER 1',
      CONTAMT1: '100.00',
    };
  }

  it('employer and occupation reach the classifier and not the row', async () => {
    const rows = [1, 2, 3, 4, 5, 6, 7].map((n) =>
      individual(n, n <= 6 ? 'FIXTURE EMPLOYER MARKER 1' : 'FIXTURE EMPLOYER 2'),
    );
    const classifier = recordingClassifier({ 'FIXTURE EMPLOYER MARKER 1': 'naics-54' });
    const { rows: out, report } = await run({
      answers: withContrib(rows),
      filerIds: [filerId],
      deps: { ...RECORDED, classifier },
    });
    expect(classifier.texts).toContainEqual({
      kind: 'individual',
      employer: 'FIXTURE EMPLOYER MARKER 1',
      occupation: 'FIXTURE OCCUPATION MARKER 1',
    });
    const text = JSON.stringify(out);
    for (const marker of ['MARKER', 'FIXTURE EMPLOYER', 'Fixture Person']) {
      expect(text).not.toContain(marker);
    }
    expect(out.map((row) => [row.industryKey, row.amountCents, row.contributorsCapped])).toEqual([
      [null, 10_000, 1],
      ['naics-54', 60_000, 5],
    ]);
    expect(report.categoryCents).toEqual({ rule: 60_000, model: 0, none: 10_000 });
  });

  it('without the employer and occupation in the recorded header neither is read', async () => {
    const classifier = recordingClassifier({ 'FIXTURE EMPLOYER MARKER 1': 'naics-54' });
    const { rows } = await run({
      answers: withContrib([individual(1, 'FIXTURE EMPLOYER MARKER 1')]),
      filerIds: [filerId],
      deps: {
        ...recorded(CONTRIB[2024].header.filter((c) => c !== 'ENAME' && c !== 'OCCUPATION')),
        classifier,
      },
    });
    expect(classifier.texts).toEqual([{ kind: 'individual', employer: null, occupation: null }]);
    expect(rows.map((row) => row.industryKey)).toEqual([null]);
  });
});

describe('the pa-dos expenditures', () => {
  const ALL_EXPENSE = [...EXPENSE[2023].rows, ...EXPENSE[2024].rows];

  /** The expense rows the adapter keeps: the report's latest version, a fixture filer, in the period. */
  function keptExpense(row: Row): boolean {
    const date = parsePaDate(row['EXPDATE'] ?? '');
    return (
      LATEST.has(row['CampaignFinanceID'] ?? '') &&
      FIXTURE_FILER_IDS.includes(REPORT_FILER.get(row['CampaignFinanceID'] ?? '') ?? '') &&
      date !== null &&
      date >= PERIOD.from &&
      date <= PERIOD.to
    );
  }

  async function spend(
    opts: {
      answers?: Map<string, Answer>;
      filerIds?: readonly string[];
      contributions?: boolean;
    } = {},
  ) {
    const fetcher = fakeFetcher(opts.answers ?? zips());
    const adapter = makePaDosAdapter(RECORDED);
    const ctx = context(fetcher);
    await collect(adapter.filers(ctx));
    if (opts.contributions !== false) {
      await collect(adapter.contributions(ctx, window(opts.filerIds)));
    }
    const rows = await collect(adapter.expenditures(ctx, window(opts.filerIds)));
    return { adapter, fetcher, rows, report: adapter.report() };
  }

  function lines(rows: Awaited<ReturnType<typeof spend>>['rows'], lookup: PurposeMapLookup) {
    return buildStateSpendingLines({
      scope: 'PA',
      profile: paDosProfile,
      stateSiteUrl: testScope.state_site_url,
      reads: [{ window: window(), rows, totals: [] }],
      purposeMap: lookup,
      now: NOW.toISOString(),
    });
  }

  it('the expense read selects no address, city or state column', () => {
    for (const column of ['ADDRESS1', 'ADDRESS2', 'CITY', 'STATE']) {
      expect(PA_EXPENSE_COLUMNS).not.toContain(column);
    }
    expect(EXPENSE[2024].header).toEqual(expect.arrayContaining([...PA_EXPENSE_COLUMNS]));
  });

  it("the filers' expenditures in the period are read in the contributions pass, each latest report's rows as filed", async () => {
    const expected = ALL_EXPENSE.filter(keptExpense);
    expect(expected.length).toBeGreaterThan(0);
    const { rows, fetcher, report } = await spend();
    expect(fetcher.urls).toEqual([paZipUrl(2023), paZipUrl(2024), paZipUrl(2023), paZipUrl(2024)]);
    expect(report.requests).toBe(4);
    expect(
      rows.map((row) => [row.filerId, row.reportId, row.date, row.amountCents]).sort(),
    ).toEqual(
      expected
        .map((row) => [
          REPORT_FILER.get(row['CampaignFinanceID'] ?? '') ?? '',
          row['CampaignFinanceID'] ?? '',
          parsePaDate(row['EXPDATE'] ?? ''),
          centsOf(row['EXPAMT']),
        ])
        .sort(),
    );
    for (const row of rows) {
      expect(row.purposeCode).toBeNull();
      expect(row.payeeEntityCode).toBeNull();
      expect(row.payeeZip).toBe('00000');
    }
  });

  it('without a contributions pass the expenditures take one more pass a year, reading the same rows', async () => {
    const shared = await spend();
    const alone = await spend({ contributions: false });
    expect(alone.fetcher.urls).toEqual([
      paZipUrl(2023),
      paZipUrl(2024),
      paZipUrl(2023),
      paZipUrl(2024),
    ]);
    expect(alone.rows).toEqual(shared.rows);
  });

  it('a row has no filed code: its purpose comes from the reviewed map, else it is not_categorised', async () => {
    const { rows } = await spend();
    const none = lines(rows, NO_PURPOSE_MAP);
    expect(none.lines.length).toBeGreaterThan(0);
    for (const line of none.lines) {
      expect([line.purpose, line.basis]).toEqual(['not_categorised', 'none']);
    }
    expect(none.report.rows.unknown_code).toBe(0);
    const mapped = lines(rows, (text) => (text === 'Fixture' ? 'travel' : null));
    expect(mapped.lines.map((line) => [line.purpose, line.basis])).toEqual(
      mapped.lines.map(() => ['travel', 'purpose_map']),
    );
  });

  it('no payee is named, no description survives, and with no expenditure total every line reads no_second_source', async () => {
    const { adapter, rows } = await spend();
    expect('expenditureTotals' in adapter).toBe(false);
    const built = lines(rows, NO_PURPOSE_MAP);
    expect(built.payees).toEqual([]);
    for (const line of built.lines) {
      expect(line.totals_agreement).toBe('no_second_source');
      expect(line.second_source_cents).toBeNull();
      expect(line.source_url).toBe(testScope.state_site_url);
    }
    const text = JSON.stringify(built);
    for (const value of ['Fixture', 'Testville', '00000']) {
      expect(text).not.toContain(value);
    }
  });

  it("a superseded report's expense rows add nothing, counted", async () => {
    const original = ALL_EXPENSE.find(keptExpense);
    if (original === undefined) throw new Error('no kept expense row');
    const reportId = original['CampaignFinanceID'] ?? '';
    const year = yearOfReport(reportId);
    const filed = FILER[year].rows.find((row) => row['CampaignfinanceID'] === reportId);
    if (filed === undefined) throw new Error('no filed report');
    const amendment: Row = {
      ...filed,
      CampaignfinanceID: '900000001',
      SubmittedDate: `${String(year + 1)}-12-30`,
      AMMEND: 'Y',
    };
    const tables: Partial<Record<Year, YearTables>> = {
      [year]: {
        filer: { header: FILER[year].header, rows: [...FILER[year].rows, amendment] },
        expense: {
          header: EXPENSE[year].header,
          rows: [
            { ...original, EXPAMT: '999.00' },
            { ...original, CampaignFinanceID: '900000001', EXPAMT: '250.00' },
          ],
        },
      },
    };
    const { rows, report } = await spend({
      answers: zips(tables),
      filerIds: [filed['FILERID'] ?? ''],
    });
    expect(
      rows
        .filter((row) => row.reportId === reportId || row.reportId === '900000001')
        .map((row) => [row.reportId, row.amountCents]),
    ).toEqual([['900000001', 25_000]]);
    expect(report.rowsDropped).toContainEqual({ reason: 'expense_superseded', count: 1 });
  });

  it('deduplicates overlapping expenditures between special and regular reports', async () => {
    const original = ALL_EXPENSE.find(keptExpense);
    if (original === undefined) throw new Error('no kept expense row');
    const reportId = original['CampaignFinanceID'] ?? '';
    const year = yearOfReport(reportId);
    const regularFiler = FILER[year].rows.find((row) => row['CampaignfinanceID'] === reportId);
    if (regularFiler === undefined) throw new Error('no regular filer row');
    const filerId = regularFiler['FILERID'] ?? '';
    const specialFiler: Row = {
      ...regularFiler,
      CampaignfinanceID: '900000089',
      CYCLE: '8',
      SubmittedDate: `${String(year)}-10-18`,
    };
    const tables: Partial<Record<Year, YearTables>> = {
      [year]: {
        filer: { header: FILER[year].header, rows: [...FILER[year].rows, specialFiler] },
        expense: {
          header: EXPENSE[year].header,
          rows: [
            { ...original, EXPAMT: '150.00' },
            { ...original, CampaignFinanceID: '900000089', CYCLE: '8', EXPAMT: '150.00' },
            { ...original, CampaignFinanceID: '900000089', CYCLE: '8', EXPAMT: '75.00' },
          ],
        },
      },
    };
    const { rows, report } = await spend({
      answers: zips(tables),
      filerIds: [filerId],
    });
    const ofFiler = rows.filter((row) => row.reportId === reportId || row.reportId === '900000089');
    expect(ofFiler.map((row) => row.amountCents).sort((a, b) => a - b)).toEqual([7_500, 15_000]);
    expect(report.rowsDropped).toContainEqual({
      reason: 'expense_special_regular_duplicate',
      count: 1,
    });
  });

  it('a row whose date or amount cannot be read is yielded unreadable, and the run counts it so', async () => {
    const original = ALL_EXPENSE.find(keptExpense);
    if (original === undefined) throw new Error('no kept expense row');
    const year = yearOfReport(original['CampaignFinanceID'] ?? '');
    const filerId = REPORT_FILER.get(original['CampaignFinanceID'] ?? '') ?? '';
    const { rows: all } = await spend({
      answers: zips({
        [year]: {
          expense: {
            header: EXPENSE[year].header,
            rows: [{ ...original, EXPDATE: '' }, { ...original, EXPAMT: 'N/A' }, original],
          },
        },
      }),
      filerIds: [filerId],
    });
    const ofReport = all.filter((row) => row.reportId === original['CampaignFinanceID']);
    expect(ofReport.map((row) => [row.date, Number.isNaN(row.amountCents)])).toEqual([
      ['', false],
      [parsePaDate(original['EXPDATE'] ?? ''), true],
      [parsePaDate(original['EXPDATE'] ?? ''), false],
    ]);
    const built = lines(ofReport, NO_PURPOSE_MAP);
    expect(built.report.rows.unreadable).toBe(2);
    expect(built.report.rows.kept).toBe(1);
  });

  it('an expense column missing from the header fails with PaFieldsChanged', async () => {
    const without: Table = {
      header: EXPENSE[2024].header.filter((column) => column !== 'EXPAMT'),
      rows: EXPENSE[2024].rows,
    };
    await expect(spend({ answers: zips({ 2024: { expense: without } }) })).rejects.toMatchObject({
      name: 'PaFieldsChanged',
      column: 'EXPAMT',
    });
  });
});
