// The Utah adapter (`ut-ltgov`, PIPE-money-state) on the cut, redacted copies of the Lieutenant
// Governor's folder list and report-year file under __fixtures__/ut: a House candidate, a Senate
// candidate, a State Board of Education candidate and a name whose folders give two offices. The
// filers by candidate, office and district, the dropped and kept receipts, the superseded
// transactions, the header and list checks, the requests, the join tiers (statewide included) and
// the links. No case fetches: a fake fetcher streams the saved files, and a header only for every
// other report year.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { parse as parseCsv } from 'csv-parse/sync';
import { createLogger, looksPersonal } from '@citizenrun/shared';
import { hostAllowed } from '@citizenrun/shared/record';
import { describe, expect, it } from 'vitest';
import { SourceEntrySchema } from '../../lib/data-files.ts';
import type { SourceEntry } from '../../lib/data-files.ts';
import type { FetchRequest, FetchResult, Fetcher, StreamResult } from '../../lib/fetch/types.ts';
import { repoRoot } from '../../lib/paths.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  UT_CONTRIBUTION_COLUMNS,
  UT_CONTRIBUTION_TYPE,
  UT_DATASET_ID,
  UT_NOT_RECEIPT_TYPES,
  UT_OFFICES,
  UT_SEARCH_PAGE,
  UT_UNCLASSIFIED,
  UtFetchFailed,
  UtFieldsChanged,
  UtLtgovError,
  UtSourceNotCleared,
  UtSourceRefused,
  cleanAmount,
  makeUtLtgovAdapter,
  parseUtDate,
  parseUtFolderName,
  parseUtFolderPage,
  utFilerOf,
  utFirstFileYear,
  utFolderIndex,
  utFolderListUrl,
  utLtgovEntry,
  utLtgovProfile,
  utNameKey,
  utOfficeForName,
  utYearFileUrl,
} from '../../sources/states/ut-ltgov.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { SidecarSchema, readSavedSample } from '../../testing/saved-sample.ts';
import { parseCents } from '../amounts.ts';
import { cycleOfDate } from '../period.ts';
import { loadStateReportDates } from './due.ts';
import type { StatePerson } from './inputs.ts';
import { filerNameVariants, proposeLinks, usedLinks } from './join.ts';
import type { UsedLink } from './join.ts';
import { buildStateReceipts, classify, donorIndex } from './rows.ts';
import { totalsCheckFields } from './scope.ts';
import type { StateContributionRow, StateFiler, StateScopeEntry, StateWindow } from './types.ts';

const testScope: StateScopeEntry = {
  scope: 'UT',
  topic_lines_live: false,
  window_rule: 'two_year_dated',
  topics_matched_on: null,
  official_hosts: ['fixture.example'],
  totals_as_filed: false,
  state_site_url: 'https://fixture.example/search',
};

const FIXTURE_DIR = join(import.meta.dirname, '__fixtures__', 'ut');
const NOW = new Date('2026-12-21T12:00:00.000Z');
const TODAY = '2026-12-21';
const NO_PAIRS: ReadonlySet<string> = new Set();
const CYCLES_SINCE_2018 = [2018, 2020, 2022, 2024, 2026];

type Row = Record<string, string>;
type Table = { header: string[]; rows: Row[] };

function csvTable(bytes: Buffer): Table {
  const records: string[][] = parseCsv(bytes, { bom: true, relax_quotes: true });
  const [head = [], ...rest] = records;
  const header = head.map((column) => column.trim());
  return {
    header,
    rows: rest.map((cells) =>
      Object.fromEntries(header.map((column, i) => [column, cells[i] ?? ''])),
    ),
  };
}

function csvField(value: string): string {
  return /[",\r\n]/u.test(value) ? `"${value.replace(/"/gu, '""')}"` : value;
}

/** A table as the site sends it: UTF-8 with CRLF lines. */
function encode(table: Table): Buffer {
  const lines = [table.header, ...table.rows.map((row) => table.header.map((c) => row[c] ?? ''))];
  return Buffer.from(`${lines.map((cells) => cells.map(csvField).join(',')).join('\r\n')}\r\n`);
}

const FILE = csvTable(readFileSync(join(FIXTURE_DIR, 'report-year.csv')));
const HEADER = FILE.header;
const FOLDERS_HTML = readFileSync(join(FIXTURE_DIR, 'folders.html'), 'utf8');
const CODES = JSON.parse(readFileSync(join(FIXTURE_DIR, 'codes.json'), 'utf8')) as {
  fileYear: number;
  TRAN_TYPE: Record<string, number>;
  FILED: Record<string, number>;
  INKIND: Record<string, number>;
  LOAN: Record<string, number>;
  folderOffices: Record<string, number>;
};
const FILE_YEAR = CODES.fileYear;
const FOLDERS = utFolderIndex(parseUtFolderPage(FOLDERS_HTML, 1).folders);

function filerIdOf(row: Row): string | null {
  const name = (row['PCC'] ?? '')
    .replace(/"/gu, '')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/\s+,/gu, ',');
  return utFilerOf(name, utOfficeForName(FOLDERS, utNameKey(name), FILE_YEAR))?.filerId ?? null;
}

function centsOf(row: Row): number {
  return parseCents(cleanAmount(row['TRAN_AMT'] ?? ''));
}

/** The rows the adapter keeps: filed contributions that are not loans, dated and above zero. */
function kept(row: Row): boolean {
  return (
    row['TRAN_TYPE'] === UT_CONTRIBUTION_TYPE &&
    row['LOAN'] !== 'X' &&
    row['FILED'] === 'X' &&
    parseUtDate(row['TRAN_DATE'] ?? '') !== null &&
    centsOf(row) > 0 &&
    filerIdOf(row) !== null
  );
}

const FILER_IDS = [
  ...new Set(FILE.rows.flatMap((row) => (kept(row) ? [filerIdOf(row) ?? ''] : []))),
].sort();

function windowOf(cycle: number, filerIds: readonly string[] = FILER_IDS): StateWindow {
  return {
    rule: 'two_year_dated',
    cycle,
    from: `${String(cycle - 1)}-01-01`,
    to: `${String(cycle)}-12-31`,
    chamber: null,
    filerIds: [...filerIds].sort(),
  };
}

// ---------------------------------------------------------------------------------------------
// The fake fetcher and context

type Answer = Buffer | StreamResult;

type FakeFetcher = Fetcher & { readonly urls: string[]; readonly refused: () => number };

/**
 * A fetcher whose `stream()` serves the saved folder list for the run's year, the saved file for
 * its report year and a header only for every other year; `fetch()` and `download()` are refused
 * and counted.
 */
function fakeFetcher(
  answers: { list?: Answer; years?: Readonly<Record<number, Answer>> } = {},
): FakeFetcher {
  const urls: string[] = [];
  let refused = 0;
  const refuse = (): Promise<never> => {
    refused += 1;
    return Promise.reject(new Error('the adapter used fetch or download'));
  };
  return {
    urls,
    refused: () => refused,
    fetch: (): Promise<FetchResult> => refuse(),
    download: (): Promise<FetchResult> => refuse(),
    async stream(req: FetchRequest, consume): Promise<StreamResult> {
      urls.push(req.url);
      const url = new URL(req.url);
      let answer: Answer;
      if (url.pathname.endsWith('/GetEntityReportList')) {
        answer = answers.list ?? Buffer.from(FOLDERS_HTML);
      } else {
        const year = Number(url.searchParams.get('ReportYear'));
        answer =
          answers.years?.[year] ??
          (year === FILE_YEAR ? encode(FILE) : encode({ header: HEADER, rows: [] }));
      }
      if (!Buffer.isBuffer(answer)) return answer;
      await consume(Readable.from([answer]), {
        status: 200,
        contentType: 'application/csv',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: answer.length,
      });
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status: 200,
        bytes: answer.length,
        aborted: false,
      };
    },
  };
}

function context(fetcher: Fetcher, bucket = createMemoryBucket()): RunContext {
  const log = createLogger({ service: 'pipeline', level: 'error', sink: () => undefined });
  return fixtureContext({ bucket, fetcher, now: NOW, log });
}

function sourceEntry(extra: Partial<Record<'forbidden' | 'link_only', boolean>> = {}): SourceEntry {
  return SourceEntrySchema.parse({
    id: UT_DATASET_ID,
    kind: 'dataset',
    name: 'Fixture dataset',
    publisher: 'Fixture publisher',
    url: UT_SEARCH_PAGE,
    terms_url: null,
    terms_read_on: null,
    basis: 'Fixture',
    licence_spdx: null,
    attribution: null,
    robots_checked_on: null,
    ci_status: 'unknown',
    notes: null,
    ...extra,
  });
}

async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of iterable) out.push(item);
  return out;
}

async function run(opts: { fetcher?: FakeFetcher; filerIds?: readonly string[] } = {}) {
  const fetcher = opts.fetcher ?? fakeFetcher();
  const bucket = createMemoryBucket();
  const adapter = makeUtLtgovAdapter({ sources: () => Promise.resolve([sourceEntry()]) });
  const ctx = context(fetcher, bucket);
  const filers = await collect(adapter.filers(ctx));
  const rows: StateContributionRow[] = [];
  for (const cycle of CYCLES_SINCE_2018) {
    rows.push(...(await collect(adapter.contributions(ctx, windowOf(cycle, opts.filerIds)))));
  }
  return { adapter, fetcher, bucket, filers, rows, report: adapter.report() };
}

function stringsOf(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(stringsOf);
  if (typeof value === 'object' && value !== null) return Object.values(value).flatMap(stringsOf);
  return [];
}

function person(
  extra: Partial<StatePerson> & Pick<StatePerson, 'firstName' | 'lastName'>,
): StatePerson {
  return {
    personKey: 'openstates:fixture-1',
    role: 'officeholder',
    name: `${extra.firstName ?? ''} ${extra.lastName ?? ''}`,
    officeKey: 'ut-fixture-office',
    chamber: 'house',
    district: 1,
    raceKey: null,
    electionKey: null,
    electionYear: null,
    ...extra,
  };
}

function rowWhere(predicate: (row: Row) => boolean, what: string): Row {
  const found = FILE.rows.find(predicate);
  if (found === undefined) throw new Error(`the fixture holds no ${what}`);
  return found;
}

function only(rows: Row[]): Readonly<Record<number, Answer>> {
  return { [FILE_YEAR]: encode({ header: HEADER, rows }) };
}

// ---------------------------------------------------------------------------------------------

describe('the ut-ltgov parsers', () => {
  it('addresses, phones and emails are dropped at parse', async () => {
    const { rows, filers, report } = await run();
    expect(rows.length).toBeGreaterThan(0);
    for (const text of stringsOf({ rows, filers, report })) {
      expect(looksPersonal(text)).toBe(false);
    }
    const out = JSON.stringify({ rows, filers, report });
    for (const value of ['Fixture Person', '123 Fixture St', 'Testville', '00000', 'FIXTURE-']) {
      expect(out).not.toContain(value);
    }
  });

  it("an individual's rows leave the adapter only as one total per filer and class, with no name", async () => {
    const { rows } = await run();
    expect(rows.length).toBeGreaterThan(0);
    const keys = rows.map(
      (row) => `${String(cycleOfDate(row.date))}|${row.filerId}|${row.contributorClass}`,
    );
    expect(new Set(keys).size).toBe(keys.length);
    for (const row of rows) {
      expect(row.contributorClass).toBe(UT_UNCLASSIFIED);
      expect(row.organisationName).toBeNull();
      expect(row.industryKey).toBeNull();
      expect(row.contributorsCapped).toBeNull();
      const cycle = cycleOfDate(row.date);
      const expected = FILE.rows
        .filter(
          (r) =>
            kept(r) &&
            filerIdOf(r) === row.filerId &&
            cycleOfDate(parseUtDate(r['TRAN_DATE'] ?? '') ?? '') === cycle,
        )
        .reduce((sum, r) => sum + centsOf(r), 0);
      expect(row.amountCents).toBe(expected);
    }
  });

  it("every transaction type, flag and office in the capture's codes file is the profile's or a skipped one", () => {
    expect(Object.keys(utLtgovProfile.classes)).toEqual([UT_UNCLASSIFIED]);
    expect(utLtgovProfile.classes[UT_UNCLASSIFIED]).toBe('unclassified');
    const types = Object.keys(CODES.TRAN_TYPE);
    expect(types).toContain(UT_CONTRIBUTION_TYPE);
    for (const type of types) {
      expect(type === UT_CONTRIBUTION_TYPE || UT_NOT_RECEIPT_TYPES.includes(type), type).toBe(true);
    }
    for (const flags of [CODES.FILED, CODES.INKIND, CODES.LOAN]) {
      expect(Object.keys(flags).every((flag) => flag === '' || flag === 'X')).toBe(true);
    }
    for (const office of Object.keys(CODES.folderOffices)) {
      if (office === '(no office)') continue;
      expect(Object.hasOwn(UT_OFFICES, office.toUpperCase()), office).toBe(true);
    }
  });

  it('in-kind contributions count; expenditures are skipped; loans, unfiled, returns, zero, other types and unreadable rows are dropped by reason', async () => {
    const row = rowWhere((r) => kept(r) && r['INKIND'] !== 'X', 'filed monetary contribution');
    const rows: Row[] = [
      { ...row, TRAN_ID: 'FIXTURE-901', INKIND: 'X', TRAN_AMT: '25' },
      { ...row, TRAN_ID: 'FIXTURE-902', TRAN_TYPE: 'Expenditure', TRAN_AMT: '-80' },
      { ...row, TRAN_ID: 'FIXTURE-903', LOAN: 'X' },
      { ...row, TRAN_ID: 'FIXTURE-904', FILED: '' },
      { ...row, TRAN_ID: 'FIXTURE-905', TRAN_AMT: '-100' },
      { ...row, TRAN_ID: 'FIXTURE-906', TRAN_AMT: '0' },
      { ...row, TRAN_ID: 'FIXTURE-907', TRAN_TYPE: 'Fixture Type' },
      { ...row, TRAN_ID: 'FIXTURE-908', TRAN_AMT: '1.005' },
      { ...row, TRAN_ID: 'FIXTURE-909', TRAN_DATE: '2/30/2026' },
      { ...row, TRAN_ID: 'FIXTURE-910', PCC: '' },
    ];
    const result = await run({ fetcher: fakeFetcher({ years: only(rows) }) });
    expect(result.rows).toEqual([
      expect.objectContaining({ amountCents: 2500, filerId: filerIdOf(row) }),
    ]);
    expect(result.report.rowsDropped).toEqual([
      { reason: 'loan', count: 1 },
      { reason: 'not_filed', count: 1 },
      { reason: 'refund', count: 1 },
      { reason: 'row_invalid', count: 3 },
      { reason: 'transaction_type_other', count: 1 },
      { reason: 'zero_amount', count: 1 },
    ]);
    expect(result.report.rowsRead).toBe(rows.length);
  });

  it("a report's superseded amendment adds no row, a repeated transaction keeps its latest filing, and unfiled or self-referencing rows never wipe out a filed contribution", async () => {
    const row = rowWhere((r) => kept(r), 'filed contribution');
    const original = { ...row, TRAN_ID: 'FIXTURE-801', TRAN_AMT: '100' };
    const amendment = { ...row, TRAN_ID: 'FIXTURE-802', TRAN_AMT: '150', AMENDS: 'FIXTURE-801' };
    const repeatOld = { ...row, TRAN_ID: 'FIXTURE-803', TRAN_AMT: '40' };
    const repeatNew = { ...row, TRAN_ID: 'FIXTURE-803', TRAN_AMT: '65' };
    // Unfiled draft amendment and unfiled expenditure must NOT supersede the filed original.
    const keptOriginal = { ...row, TRAN_ID: 'FIXTURE-804', TRAN_AMT: '75' };
    const unfiledDraft = {
      ...row,
      TRAN_ID: 'FIXTURE-805',
      FILED: '',
      TRAN_AMT: '99',
      AMENDS: 'FIXTURE-804',
    };
    const keptOriginal2 = { ...row, TRAN_ID: 'FIXTURE-806', TRAN_AMT: '30' };
    const unfiledExp = {
      ...row,
      TRAN_ID: 'FIXTURE-807',
      FILED: '',
      TRAN_TYPE: 'Expenditure',
      TRAN_AMT: '-30',
      AMENDS: 'FIXTURE-806',
    };
    // Chain of amendments (808 -> 809 -> 810): only 810 counts.
    const chain1 = { ...row, TRAN_ID: 'FIXTURE-808', TRAN_AMT: '10' };
    const chain2 = { ...row, TRAN_ID: 'FIXTURE-809', TRAN_AMT: '20', AMENDS: 'FIXTURE-808' };
    const chain3 = { ...row, TRAN_ID: 'FIXTURE-810', TRAN_AMT: '35', AMENDS: 'FIXTURE-809' };
    // Self-referencing AMENDS does not wipe itself out.
    const selfRef = { ...row, TRAN_ID: 'FIXTURE-811', TRAN_AMT: '15', AMENDS: 'FIXTURE-811' };
    // Filed zero-amount amendment and filed loan reclassification DO supersede their originals.
    const zeroedOrig = { ...row, TRAN_ID: 'FIXTURE-812', TRAN_AMT: '50' };
    const zeroedAmend = {
      ...row,
      TRAN_ID: 'FIXTURE-813',
      TRAN_AMT: '0',
      AMENDS: 'FIXTURE-812',
    };
    const loanOrig = { ...row, TRAN_ID: 'FIXTURE-814', TRAN_AMT: '80' };
    const loanAmend = {
      ...row,
      TRAN_ID: 'FIXTURE-815',
      LOAN: 'X',
      TRAN_AMT: '80',
      AMENDS: 'FIXTURE-814',
    };
    const years = {
      [FILE_YEAR - 1]: encode({
        header: HEADER,
        rows: [original, repeatOld, keptOriginal, keptOriginal2, chain1, zeroedOrig, loanOrig],
      }),
      [FILE_YEAR]: encode({
        header: HEADER,
        rows: [
          amendment,
          repeatNew,
          unfiledDraft,
          unfiledExp,
          chain2,
          chain3,
          selfRef,
          zeroedAmend,
          loanAmend,
        ],
      }),
    };
    const result = await run({ fetcher: fakeFetcher({ years }) });
    // Surviving: 802 (150) + 803 latest (65) + 804 (75) + 806 (30) + 810 (35) + 811 (15) = 370.00
    expect(result.rows.reduce((sum, r) => sum + r.amountCents, 0)).toBe(37000);
    // Removed: 801 (superseded), 803 earlier (replaced), 808 & 809 (superseded), 812 & 814 (superseded) = 6
    expect(result.report.duplicatesRemoved).toBe(6);
    expect(utLtgovProfile.duplicateRule).toBe('superseded_original');
  });

  it("the file's amounts and dates, and the folder list's names, offices and pager, are read exactly", () => {
    expect(cleanAmount('1,000.00')).toBe('1000.00');
    expect(parseCents(cleanAmount('26.03'))).toBe(2603);
    expect(parseCents(cleanAmount('-500'))).toBe(-50000);
    expect(parseUtDate('9/8/2024')).toBe('2024-09-08');
    expect(parseUtDate('12/31/2024 12:00:00 AM')).toBe('2024-12-31');
    expect(parseUtDate('2/30/2026')).toBeNull();
    expect(parseUtFolderName('Abbott, Nelson (2022 House-57)')).toEqual({
      name: 'Abbott, Nelson',
      officeText: 'House',
      district: '57',
    });
    expect(parseUtFolderName('Dirie , Fatima [CLOSED] (2020 House-33) [CLOSED]')).toEqual({
      name: 'Dirie, Fatima',
      officeText: 'House',
      district: '33',
    });
    expect(parseUtFolderName('Miller, Meaghan (Catherine) (2020 Lieutenant Governor)')).toEqual({
      name: 'Miller, Meaghan (Catherine)',
      officeText: 'Lieutenant Governor',
      district: null,
    });
    expect(
      parseUtFolderName('Shurtliff, LaWanna &quot;Lou&quot; (2020 House-10) [CLOSED]').name,
    ).toBe('Shurtliff, LaWanna "Lou"');
    expect(parseUtFolderName('Republican, Roses')).toEqual({
      name: 'Republican, Roses',
      officeText: null,
      district: null,
    });
    expect(utNameKey('"Shurtliff, LaWanna "Lou""')).toBe(utNameKey('Shurtliff, LaWanna "Lou"'));
    expect(utNameKey('Done , Evan ')).toBe('DONE, EVAN');
    const page = parseUtFolderPage(FOLDERS_HTML, 1);
    expect(page.hasNext).toBe(false);
    expect(page.folders.length).toBeGreaterThan(0);
    expect(parseUtFolderPage('<a onclick="setPage(3)">3</a>', 2).hasNext).toBe(true);
    expect(utFilerOf('Abbott, Nelson', { officeText: 'House', district: '57' })).toEqual({
      filerId: 'H57:ABBOTT.NELSON',
      officeText: 'House',
      district: '57',
    });
    expect(utFilerOf('Cox, Spencer', { officeText: 'Governor', district: null })?.filerId).toBe(
      'GOV:COX.SPENCER',
    );
    expect(utFilerOf('Cox, Spencer', null)).toEqual({
      filerId: 'N:COX.SPENCER',
      officeText: null,
      district: null,
    });
    expect(utFolderListUrl(2026, 2)).toBe(
      'https://disclosures.utah.gov/Search/AdvancedSearch/GetEntityReportList?Search=&EntityType=PCC&ReportYear=2026&PageNumber=2',
    );
    expect(utYearFileUrl(2024)).toBe(
      'https://disclosures.utah.gov/Search/AdvancedSearch/GenerateReport?ReportYear=2024&EntityType=PCC',
    );
  });

  it("a name's office is its folders' one office in the year, and none when they give two", () => {
    const folder = (
      folderId: string,
      officeText: string,
      district: string | null,
      years: number[],
    ) => ({
      folderId,
      name: 'Fixture, Person',
      officeText,
      district,
      years,
    });
    const key = utNameKey('Fixture, Person');
    const index = (...folders: ReturnType<typeof folder>[]) => utFolderIndex(folders);
    expect(utOfficeForName(index(folder('1', 'House', '5', [2018])), key, 2026)).toEqual({
      officeText: 'House',
      district: '5',
    });
    const two = index(
      folder('1', 'House', '5', [2018, 2019, 2020]),
      folder('2', 'Senate', '9', [2020, 2021, 2022]),
    );
    expect(utOfficeForName(two, key, 2018)).toEqual({ officeText: 'House', district: '5' });
    expect(utOfficeForName(two, key, 2022)).toEqual({ officeText: 'Senate', district: '9' });
    expect(utOfficeForName(two, key, 2026)).toEqual({ officeText: 'Senate', district: '9' });
    expect(utOfficeForName(two, key, 2020)).toBeNull();
    const alias = index(
      folder('1', 'Senate', '10', [2020]),
      folder('2', 'Utah Senator', '10', [2020]),
    );
    expect(utOfficeForName(alias, key, 2020)).toEqual({ officeText: 'Senate', district: '10' });
    expect(utOfficeForName(index(), key, 2020)).toBeNull();
    // In the real fixture folder list, a candidate's closed prior-office folder with $0.00
    // contributions in 2026 yields to their open 2026 Senate folder, while 2024 resolves to House.
    expect(utOfficeForName(FOLDERS, utNameKey('Fiefia, Douglas'), 2026)).toEqual({
      officeText: 'Utah Senator',
      district: '18',
    });
    expect(utOfficeForName(FOLDERS, utNameKey('Fiefia, Douglas'), 2024)).toEqual({
      officeText: 'House',
      district: '48',
    });
  });
});

describe('the ut-ltgov filers', () => {
  it('each candidate, office and district is a filer with its office text, its district and no election year', async () => {
    const { filers } = await run();
    expect(filers.map((f) => f.filerId)).toEqual(FILER_IDS);
    for (const filer of filers) {
      expect(filer.electionYear).toBeNull();
      expect(filer.officeText).not.toBeNull();
      expect(filer.district).toMatch(/^[1-9][0-9]*$/u);
    }
    expect(filers.find((f) => f.filerId === 'S18:FIEFIA.DOUGLAS')).toMatchObject({
      officeText: 'Utah Senator',
      district: '18',
    });
  });

  it('a statewide filer is resolved to its office type and a legislative one is not', async () => {
    const { filers } = await run();
    const statewide = filers.filter(
      (f) => utLtgovProfile.statewideOfficeOf?.(f.officeText) != null,
    );
    const legislative = filers.filter((f) => utLtgovProfile.chamberOf(f.officeText) !== null);
    expect(statewide.length).toBeGreaterThan(0);
    expect(new Set(legislative.map((f) => utLtgovProfile.chamberOf(f.officeText)))).toEqual(
      new Set(['house', 'senate']),
    );
    for (const filer of statewide) expect(utLtgovProfile.chamberOf(filer.officeText)).toBeNull();
    for (const filer of legislative)
      expect(utLtgovProfile.statewideOfficeOf?.(filer.officeText)).toBeNull();
    expect(utLtgovProfile.statewideOfficeOf?.('Governor')).toBe('governor');
    expect(utLtgovProfile.statewideOfficeOf?.('Lieutenant Governor')).toBe(
      'statewide-executive-other',
    );
    expect(utLtgovProfile.statewideOfficeOf?.('State School Board')).toBe('state-education-board');
    expect(utLtgovProfile.statewideOfficeOf?.('County Commission')).toBeNull();
    expect(utLtgovProfile.chamberOf('Utah Senator')).toBe('senate');
  });

  it('a statewide person is linked only through office_full_name or full_name, and a legislator never through office_full_name', async () => {
    const { filers } = await run();
    const filer = filers.find((f) => utLtgovProfile.statewideOfficeOf?.(f.officeText) != null);
    if (filer === undefined) throw new Error('no statewide filer');
    const variant = filerNameVariants(filer.candidateName, utLtgovProfile.nameFormat)[0];
    if (variant === undefined) throw new Error('no name variant');
    const statewide = person({
      personKey: 'wikidata:Q1',
      firstName: variant.first,
      lastName: variant.last,
      chamber: null,
      district: null,
      officeTypeId: utLtgovProfile.statewideOfficeOf?.(filer.officeText) ?? '',
    });
    const legislator = person({
      personKey: 'openstates:fixture-2',
      firstName: variant.first,
      lastName: variant.last,
      chamber: 'senate',
      district: 29,
    });
    const { proposals } = proposeLinks({
      persons: [statewide, legislator],
      filers,
      profile: utLtgovProfile,
      rule: 'two_year_dated',
      pairs: NO_PAIRS,
      today: TODAY,
    });
    const ofStatewide = proposals.filter((p) => p.personKey === statewide.personKey);
    expect(ofStatewide.length).toBeGreaterThan(0);
    expect(
      ofStatewide.every((p) => p.tier === 'office_full_name' && p.filerId === filer.filerId),
    ).toBe(true);
    const ofLegislator = proposals.filter((p) => p.personKey === legislator.personKey);
    expect(ofLegislator.every((p) => p.tier !== 'office_full_name')).toBe(true);
  });

  it('a filer whose family name matches and whose given name does not is queued, not linked', async () => {
    const { filers } = await run();
    const filer = filers.find((f) => utLtgovProfile.chamberOf(f.officeText) !== null);
    if (filer === undefined) throw new Error('no chamber filer');
    const family =
      filerNameVariants(filer.candidateName, utLtgovProfile.nameFormat)[0]?.last ?? null;
    const chamber = utLtgovProfile.chamberOf(filer.officeText);
    if (chamber === null || family === null) throw new Error('not a chamber filer');
    const someone = person({
      firstName: 'Fixture',
      lastName: family,
      chamber,
      district: Number(filer.district),
    });
    const { proposals, noFiler } = proposeLinks({
      persons: [someone],
      filers,
      profile: utLtgovProfile,
      rule: 'two_year_dated',
      pairs: NO_PAIRS,
      today: TODAY,
    });
    expect(noFiler).toEqual([]);
    expect(proposals.length).toBeGreaterThan(0);
    expect(
      proposals.every(
        (p) => p.tier === 'chamber_district_family' && p.outcome === 'given_name_disagrees',
      ),
    ).toBe(true);
    const used = usedLinks({
      state: utLtgovEntry.state,
      rule: 'two_year_dated',
      proposals,
      noFiler,
      entries: [],
      filers: new Map<string, StateFiler>(filers.map((f) => [f.filerId, f])),
    });
    expect(used.links).toEqual([]);
    expect(used.queue.length).toBe(proposals.length);
  });
});

describe('the ut-ltgov totals check', () => {
  it('with no summary the adapter has no summaries and the run stores no_second_source', async () => {
    const { adapter, rows } = await run();
    expect('summaries' in adapter).toBe(false);
    const total = rows.reduce((sum, row) => sum + row.amountCents, 0);
    expect(total).toBeGreaterThan(0);
    expect(totalsCheckFields(total, null)).toEqual({
      second_source_cents: null,
      second_source_url: null,
      totals_agreement: 'no_second_source',
    });
  });
});

describe('the ut-ltgov requests and the source', () => {
  it("the folder list is read, then each report year's file from the floor's first year to the run's, once per run", async () => {
    const { fetcher } = await run();
    const expected = [utFolderListUrl(2026, 1)];
    for (let year = utFirstFileYear(); year <= 2026; year += 1) expected.push(utYearFileUrl(year));
    expect(utFirstFileYear()).toBe(2017);
    expect(fetcher.urls).toEqual(expected);
  });

  it('a list page with a next page is followed, and a list longer than its cap is refused', async () => {
    const pages = [`${FOLDERS_HTML}<a onclick="setPage(2)">2</a>`, FOLDERS_HTML];
    const urls: string[] = [];
    const base = fakeFetcher();
    const fetcher: FakeFetcher = {
      ...base,
      urls,
      async stream(req, consume) {
        urls.push(req.url);
        const page = Number(new URL(req.url).searchParams.get('PageNumber'));
        if (page > 0) {
          const html = Buffer.from(pages[page - 1] ?? FOLDERS_HTML);
          return base.stream(req, async (_body, meta) => consume(Readable.from([html]), meta));
        }
        return base.stream(req, consume);
      },
    };
    await run({ fetcher });
    expect(urls.slice(0, 3)).toEqual([
      utFolderListUrl(2026, 1),
      utFolderListUrl(2026, 2),
      utYearFileUrl(2017),
    ]);
  });

  it('a selected column missing from the header fails with UtFieldsChanged, and so does a list with no folder', async () => {
    const header = HEADER.filter((column) => column !== 'TRAN_AMT');
    const fetcher = fakeFetcher({ years: { [FILE_YEAR]: encode({ header, rows: [] }) } });
    await expect(run({ fetcher })).rejects.toBeInstanceOf(UtFieldsChanged);
    const empty = fakeFetcher({ years: { 2017: Buffer.from('') } });
    await expect(run({ fetcher: empty })).rejects.toBeInstanceOf(UtFieldsChanged);
    const broken = fakeFetcher({ list: Buffer.from('<html>no table</html>') });
    await expect(run({ fetcher: broken })).rejects.toBeInstanceOf(UtFieldsChanged);
    expect(UT_CONTRIBUTION_COLUMNS).not.toContain('NAME');
  });

  it("a missing run's-year file is skipped, and any other failed file fails the read", async () => {
    const missing: StreamResult = { kind: 'error', status: 404, reason: 'http_status' };
    const thisYear = await run({ fetcher: fakeFetcher({ years: { 2026: missing } }) });
    expect(thisYear.rows).toEqual([]);
    await expect(
      run({ fetcher: fakeFetcher({ years: { 2025: missing } }) }),
    ).rejects.toBeInstanceOf(UtFetchFailed);
  });

  it('a challenge or a refusal throws UtSourceRefused', async () => {
    const fetcher = fakeFetcher({ list: { kind: 'challenge', status: 403 } });
    await expect(run({ fetcher })).rejects.toBeInstanceOf(UtSourceRefused);
    const refused = fakeFetcher({ years: { 2020: { kind: 'disallowed', reason: 'daily_cap' } } });
    await expect(run({ fetcher: refused })).rejects.toBeInstanceOf(UtSourceRefused);
  });

  it('a register entry that is missing, forbidden or link only asks for nothing', async () => {
    for (const sources of [
      [],
      [sourceEntry({ forbidden: true })],
      [sourceEntry({ link_only: true })],
    ]) {
      const fetcher = fakeFetcher();
      const adapter = makeUtLtgovAdapter({ sources: () => Promise.resolve(sources) });
      await expect(collect(adapter.filers(context(fetcher)))).rejects.toBeInstanceOf(
        UtSourceNotCleared,
      );
      expect(fetcher.urls).toEqual([]);
    }
  });

  it('a window whose rule is not two_year_dated is refused', async () => {
    const adapter = makeUtLtgovAdapter({ sources: () => Promise.resolve([sourceEntry()]) });
    await expect(
      collect(
        adapter.contributions(context(fakeFetcher()), {
          ...windowOf(2026),
          rule: 'latest_campaign',
        }),
      ),
    ).rejects.toBeInstanceOf(UtLtgovError);
  });

  it('the adapter writes nothing to the bucket and never calls fetch()', async () => {
    const { fetcher, bucket } = await run();
    expect(fetcher.refused()).toBe(0);
    expect(bucket.keys()).toEqual([]);
  });
});

describe('the ut-ltgov join and links', () => {
  it("the report link is the scope's state_site_url, on a host of its official_hosts", () => {
    expect(utLtgovProfile.reportUrl('2026 Primary', 'H7:FIXTURE.PERSON')).toBeNull();
    expect(hostAllowed(testScope.state_site_url, testScope.official_hosts)).toBe(true);
  });

  it('an unreviewed spelling is never named: the file names no contributor, so no receipt names one', async () => {
    const { rows } = await run();
    const classified = classify(rows, utLtgovProfile);
    expect(classified.unknownClasses).toEqual([]);
    expect(classified.rows.every((row) => row.organisationName === null)).toBe(true);
    const donors = donorIndex({
      state: 'UT',
      reviewedOn: '2026-12-01',
      sha256: 'a'.repeat(64),
      donors: [
        {
          key: 'state:UT:fixture-donor-1',
          name: 'Fixture Donor 1',
          spellings: ['Fixture Person'],
          decidedOn: '2026-12-01',
        },
      ],
    });
    const links: UsedLink[] = FILER_IDS.flatMap((filerId, i) =>
      CYCLES_SINCE_2018.map((cycle) => ({
        personKey: `openstates:fixture-${String(i + 1)}`,
        filerId,
        cycle,
        method: 'state_rule' as const,
        reviewedOn: '2026-12-01',
        committeeName: 'Fixture Campaign',
      })),
    );
    const built = buildStateReceipts({
      state: 'UT',
      scopeEntry: testScope,
      profile: utLtgovProfile,
      links,
      windows: CYCLES_SINCE_2018.map((cycle) => windowOf(cycle)),
      rows: classified.rows,
      spending: [],
      donors,
      today: TODAY,
      now: NOW.toISOString(),
    });
    expect(built.receipts).toEqual([]);
    expect(built.unnamedOrgRows).toBe(0);
  });
});

describe('the ut-ltgov entry and the saved files', () => {
  it("the report dates file parses, ascending, from the Lieutenant Governor's disclosure dates", () => {
    const file = loadStateReportDates(repoRoot(), ['UT']).get('UT');
    expect(file?.state).toBe('UT');
    expect(new URL(file?.source_url ?? 'https://invalid.example').host).toBe(
      'disclosures.utah.gov',
    );
    const dates = file?.dates.map((entry) => entry.date) ?? [];
    expect(dates.length).toBeGreaterThan(0);
    expect([...dates].sort()).toEqual(dates);
    for (const entry of file?.dates ?? []) expect(entry.quote).toContain(entry.report);
  });

  it('the entry names the adapter, its state and its profile, with no report link', () => {
    expect(utLtgovEntry).toMatchObject({ id: 'ut-ltgov', state: 'UT', profile: utLtgovProfile });
    expect(utLtgovProfile.datasets).toEqual([UT_DATASET_ID]);
    expect(utLtgovProfile.termYears).toBeNull();
    expect(utLtgovProfile.nameFormat).toBe('last_first');
  });

  it('every saved file has a sidecar of the six allowed keys, each cut a cut and redacted original', async () => {
    const names = readdirSync(FIXTURE_DIR).filter((name) => !name.endsWith('.meta.json'));
    expect(names.sort()).toEqual(['codes.json', 'folders.html', 'report-year.csv']);
    for (const name of names) {
      const sample = await readSavedSample(join(FIXTURE_DIR, name));
      const meta = SidecarSchema.parse(
        JSON.parse(readFileSync(join(FIXTURE_DIR, `${name}.meta.json`), 'utf8')),
      );
      expect(meta.sha256).toBe(sample.meta.sha256);
    }
    for (const name of ['folders.html', 'report-year.csv']) {
      const meta = SidecarSchema.parse(
        JSON.parse(readFileSync(join(FIXTURE_DIR, `${name}.meta.json`), 'utf8')),
      );
      expect(meta.transformations?.some((entry) => entry.startsWith('cut to '))).toBe(true);
      expect(meta.transformations?.some((entry) => entry.startsWith('redacted: '))).toBe(true);
    }
    const values = new Set(
      FILE.rows.flatMap((row) => [row['NAME'], row['ADDRESS1'], row['CITY'], row['ZIP']]),
    );
    expect([...values].sort()).toEqual(['00000', '123 Fixture St', 'Fixture Person', 'Testville']);
  });
});
