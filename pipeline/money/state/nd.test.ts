// The North Dakota adapter (`nd-sos`, PIPE-money-state) on the cut, redacted copies of the
// Campaign Finance Reporting System's lists and contributions file under __fixtures__/nd: the files
// list as served, the candidates of the cut (a candidate of each chamber, a statewide candidate, a
// district judge and a committee), and one year's contributions cut to those candidates. The filers
// by registrant, the classes the contributor types file, the dropped receipts, the repeated
// contributions, the list and header checks, the requests, the join tiers (statewide included) and
// the receipt links. No case fetches: a fake fetcher serves each list, each file's address and the
// file from the saved copies.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { parse as parseCsv } from 'csv-parse/sync';
import { createLogger, looksPersonal } from '@citizenrun/shared';
import { ROW_FLOOR_CENTS } from '@citizenrun/shared/funding';
import { hostAllowed } from '@citizenrun/shared/record';
import { describe, expect, it } from 'vitest';
import { SourceEntrySchema, loadSources } from '../../lib/data-files.ts';
import type { SourceEntry } from '../../lib/data-files.ts';
import type { FetchRequest, FetchResult, Fetcher, StreamResult } from '../../lib/fetch/types.ts';
import { repoRoot } from '../../lib/paths.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  ND_CANDIDATES_URL,
  ND_CANDIDATE_KEYS,
  ND_CONTRIBUTION_CATEGORIES,
  ND_CONTRIBUTION_COLUMNS,
  ND_CONTRIBUTION_TYPE,
  ND_COUNT_COLUMNS,
  ND_DATASET_ID,
  ND_DOWNLOAD_KEYS,
  ND_DOWNLOAD_LIST_URL,
  ND_FILE_HOST,
  ND_FIRST_YEAR,
  ND_HOME_PAGE,
  ND_NOT_CONTRIBUTION_CATEGORIES,
  ND_OFFICES,
  ND_PAGE_SIZE,
  ND_TEXT_COLUMNS,
  ND_UNCLASSIFIED,
  NdFieldsChanged,
  NdSosError,
  NdSourceNotCleared,
  NdSourceRefused,
  cleanAmount,
  makeNdSosAdapter,
  ndContributionFiles,
  ndDownloadFileUrl,
  ndFilerOf,
  ndSosEntry,
  ndSosProfile,
  ndYears,
  parseNdDate,
  zipOf,
} from '../../sources/states/nd-sos.ts';
import type { NdAdapterDeps, NdDownload } from '../../sources/states/nd-sos.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { SidecarSchema, readSavedSample } from '../../testing/saved-sample.ts';
import { cycleOfDate } from '../period.ts';
import { parseCents } from '../amounts.ts';
import { loadStateReportDates } from './due.ts';
import type { StatePerson } from './inputs.ts';
import { filerNameVariants, proposeLinks, usedLinks } from './join.ts';
import type { UsedLink } from './join.ts';
import { buildStateReceipts, classify, donorIndex, spellingKey } from './rows.ts';
import { totalsCheckFields } from './scope.ts';
import { recordingClassifier } from './__fixtures__/zz-recording-classifier.ts';
import type { StateContributionRow, StateFiler, StateScopeEntry, StateWindow } from './types.ts';

const testScope: StateScopeEntry = {
  scope: 'ND',
  topic_lines_live: false,
  window_rule: 'two_year_dated',
  topics_matched_on: null,
  official_hosts: ['fixture.example'],
  totals_as_filed: false,
  state_site_url: 'https://fixture.example/home',
};

const FIXTURE_DIR = join(import.meta.dirname, '__fixtures__', 'nd');
const NOW = new Date('2026-12-21T12:00:00.000Z');
const TODAY = '2026-12-21';
const NO_PAIRS: ReadonlySet<string> = new Set();
const CYCLES_SINCE_2018 = [2018, 2020, 2022, 2024, 2026];
const GROUPS = ['house', 'senate', 'statewide'] as const;
type Group = (typeof GROUPS)[number];

type Row = Record<string, string>;
type Table = { header: string[]; rows: Row[] };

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

function csvField(value: string): string {
  return /[",\r\n]/u.test(value) ? `"${value.replace(/"/gu, '""')}"` : value;
}

/** A table as the bucket serves it: UTF-8 with CRLF lines. */
function encode(table: Table): Buffer {
  const lines = [table.header, ...table.rows.map((row) => table.header.map((c) => row[c] ?? ''))];
  return Buffer.from(`${lines.map((cells) => cells.map(csvField).join(',')).join('\r\n')}\r\n`);
}

const CODES = JSON.parse(readFileSync(join(FIXTURE_DIR, 'codes.json'), 'utf8')) as {
  header: string[];
  downloads: NdDownload[];
  offices: Record<string, number>;
  transactionTypes: Record<string, number>;
  transactionCategories: Record<string, number>;
  contributorTypes: Record<string, number>;
  fixture: { year: number; downloadId: number };
};
const CONTRIBUTIONS = csvTable(
  readFileSync(join(FIXTURE_DIR, `contributions-${String(CODES.fixture.year)}.csv`)),
);
const HEADER = CONTRIBUTIONS.header;
const DOWNLOADS = readFileSync(join(FIXTURE_DIR, 'downloads.json'));
const CANDIDATES_BYTES = readFileSync(join(FIXTURE_DIR, 'candidates.json'));
type Item = Record<string, unknown>;
const CANDIDATES = (
  JSON.parse(CANDIDATES_BYTES.toString('utf8')) as { responseData: { data: Item[] } }
).responseData.data;

/** The covered filers of the saved candidates list, by id. */
const COVERED = new Map(
  CANDIDATES.flatMap((item) => {
    const filer = ndFilerOf(item);
    return filer === null ? [] : [[filer.filerId, filer] as const];
  }),
);

function groupOf(office: string | null): Group | null {
  const found = office !== null && Object.hasOwn(ND_OFFICES, office) ? ND_OFFICES[office] : null;
  if (found === null || found === undefined) return null;
  return found.chamber ?? 'statewide';
}

function classOf(row: Row): string {
  const type = row['ContributorPayeeType'] ?? '';
  return type === '' ? ND_UNCLASSIFIED : type;
}

function categoryOf(row: Row): string | undefined {
  const type = classOf(row);
  return Object.hasOwn(ndSosProfile.classes, type) ? ndSosProfile.classes[type] : undefined;
}

function centsOf(row: Row): number {
  return parseCents(cleanAmount(row['TransactionAmount'] ?? ''));
}

/** The rows the adapter keeps: contributions of a covered registrant, dated and above zero. */
function kept(row: Row): boolean {
  return (
    row['TransactionType'] === ND_CONTRIBUTION_TYPE &&
    ND_CONTRIBUTION_CATEGORIES.includes(row['TransactionCategory'] ?? '') &&
    categoryOf(row) !== undefined &&
    COVERED.has(row['RegistrantID'] ?? '') &&
    parseNdDate(row['TransactionDate'] ?? '') !== null &&
    parseNdDate(row['FiledDate'] ?? '') !== null &&
    centsOf(row) > 0
  );
}

const FILER_IDS = [...COVERED.keys()].sort();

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

type Asked = { readonly url: string; readonly method: string; readonly body: string | null };

type FakeFetcher = Fetcher & { readonly asked: Asked[]; readonly refused: () => number };

const FILE_PREFIX = `https://${ND_FILE_HOST}/fixture/`;

/**
 * A fetcher whose `stream()` serves the saved candidates and files lists, each listed file's
 * address on the recorded host, the saved contributions file for its year and a header only for
 * every other year; `fetch()` and `download()` are refused and counted.
 */
function fakeFetcher(
  answers: {
    contributions?: Answer;
    contributionsById?: Readonly<Record<string, Answer>>;
    candidates?: Answer;
    downloads?: Answer;
    address?: (id: string) => Answer;
  } = {},
): FakeFetcher {
  const asked: Asked[] = [];
  let refused = 0;
  const refuse = (): Promise<never> => {
    refused += 1;
    return Promise.reject(new Error('the adapter used fetch or download'));
  };
  const json = (value: unknown): Buffer => Buffer.from(JSON.stringify(value));
  return {
    asked,
    refused: () => refused,
    fetch: (): Promise<FetchResult> => refuse(),
    download: (): Promise<FetchResult> => refuse(),
    async stream(req: FetchRequest, consume): Promise<StreamResult> {
      asked.push({
        url: req.url,
        method: req.method ?? 'GET',
        body: req.body === undefined ? null : Buffer.from(req.body).toString('utf8'),
      });
      let answer: Answer;
      if (req.url === ND_CANDIDATES_URL) {
        answer = answers.candidates ?? CANDIDATES_BYTES;
      } else if (req.url === ND_DOWNLOAD_LIST_URL) {
        answer = answers.downloads ?? DOWNLOADS;
      } else if (req.url.startsWith(ndDownloadFileUrl(0).slice(0, -1))) {
        const id = req.url.slice(req.url.lastIndexOf('/') + 1);
        answer =
          answers.address?.(id) ??
          json({ isSuccess: true, responseData: { fileUrl: `${FILE_PREFIX}${id}.csv` } });
      } else if (req.url.startsWith(FILE_PREFIX)) {
        const id = req.url.slice(FILE_PREFIX.length).replace(/\.csv$/u, '');
        const byId = answers.contributionsById?.[id];
        answer =
          byId !== undefined
            ? byId
            : id === String(CODES.fixture.downloadId)
              ? (answers.contributions ?? encode(CONTRIBUTIONS))
              : encode({ header: HEADER, rows: [] });
      } else {
        throw new Error(`the fake fetcher has no answer for ${req.url}`);
      }
      if (!Buffer.isBuffer(answer)) return answer;
      await consume(Readable.from([answer]), {
        status: 200,
        contentType: 'application/json',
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

function sourceEntry(
  fields: readonly string[] | null,
  extra: Partial<Record<'forbidden' | 'link_only', boolean>> = {},
): SourceEntry {
  return SourceEntrySchema.parse({
    id: ND_DATASET_ID,
    kind: 'dataset',
    name: 'Fixture dataset',
    publisher: 'Fixture publisher',
    url: ND_HOME_PAGE,
    terms_url: null,
    terms_read_on: null,
    basis: 'Fixture',
    licence_spdx: null,
    attribution: null,
    robots_checked_on: null,
    ci_status: 'unknown',
    notes: null,
    ...extra,
    ...(fields === null ? {} : { fields: [...fields] }),
  });
}

async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of iterable) out.push(item);
  return out;
}

async function run(
  opts: {
    fetcher?: FakeFetcher;
    filerIds?: readonly string[];
    deps?: NdAdapterDeps;
    fields?: readonly string[] | null;
  } = {},
) {
  const fetcher = opts.fetcher ?? fakeFetcher();
  const bucket = createMemoryBucket();
  const adapter = makeNdSosAdapter({
    sources: () => Promise.resolve([sourceEntry(opts.fields === undefined ? null : opts.fields)]),
    ...opts.deps,
  });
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

function atFloor(rows: readonly StateContributionRow[]): StateContributionRow[] {
  return rows.map((row) =>
    row.organisationName === null
      ? row
      : { ...row, amountCents: Math.max(row.amountCents, ROW_FLOOR_CENTS) },
  );
}

function person(
  extra: Partial<StatePerson> & Pick<StatePerson, 'firstName' | 'lastName'>,
): StatePerson {
  return {
    personKey: 'openstates:fixture-1',
    role: 'officeholder',
    name: `${extra.firstName ?? ''} ${extra.lastName ?? ''}`,
    officeKey: 'nd-fixture-office',
    chamber: 'house',
    district: 1,
    raceKey: null,
    electionKey: null,
    electionYear: null,
    ...extra,
  };
}

function rowWhere(predicate: (row: Row) => boolean, what: string): Row {
  const found = CONTRIBUTIONS.rows.find((row) => predicate(row));
  if (found === undefined) throw new Error(`the fixture holds no ${what}`);
  return found;
}

function only(rows: Row[]): Buffer {
  return encode({ header: HEADER, rows });
}

function page(items: unknown[], total = items.length): Buffer {
  return Buffer.from(
    JSON.stringify({ isSuccess: true, responseData: { totalRecords: total, data: items } }),
  );
}

// ---------------------------------------------------------------------------------------------

describe('the nd-sos parsers', () => {
  it('addresses, phones and emails are dropped at parse', async () => {
    const { rows, filers, report } = await run();
    expect(rows.length).toBeGreaterThan(0);
    for (const text of stringsOf({ rows, filers, report })) {
      expect(looksPersonal(text)).toBe(false);
    }
    const out = JSON.stringify({ rows, filers, report });
    for (const value of ['Person, Fixture', 'Fixture Organisation', 'Testville', 'Fixture St']) {
      expect(out).not.toContain(value);
    }
  });

  it("an individual's rows leave the adapter only as one total per filer and class, with no name", async () => {
    const { rows } = await run();
    const totals = rows.filter((row) => {
      const category = ndSosProfile.classes[row.contributorClass];
      return category === 'individual' || category === 'self' || category === 'unclassified';
    });
    expect(totals.length).toBeGreaterThan(0);
    const keys = totals.map(
      (row) =>
        `${String(cycleOfDate(row.date))}|${row.filerId}|${row.contributorClass}|${row.industryKey ?? ''}`,
    );
    expect(new Set(keys).size).toBe(keys.length);
    for (const row of totals) {
      expect(row.organisationName).toBeNull();
      const cycle = cycleOfDate(row.date);
      const expected = CONTRIBUTIONS.rows
        .filter(
          (r) =>
            kept(r) &&
            r['RegistrantID'] === row.filerId &&
            classOf(r) === row.contributorClass &&
            cycleOfDate(parseNdDate(r['TransactionDate'] ?? '') ?? '') === cycle,
        )
        .reduce((sum, r) => sum + centsOf(r), 0);
      expect(row.amountCents).toBe(expected);
    }
  });

  it('in-kind contributions count in the totals', async () => {
    const { rows } = await run();
    const inKind = CONTRIBUTIONS.rows.filter(
      (r) => kept(r) && r['TransactionCategory'] === 'In-Kind',
    );
    expect(inKind.length).toBeGreaterThan(0);
    const expected = CONTRIBUTIONS.rows.filter(kept).reduce((sum, r) => sum + centsOf(r), 0);
    expect(rows.reduce((sum, row) => sum + row.amountCents, 0)).toBe(expected);
  });

  it("every contributor type, category and transaction type in the capture's codes file is the profile's or a dropped receipt's", () => {
    const types = Object.keys(CODES.contributorTypes);
    expect(types.length).toBeGreaterThan(0);
    for (const type of types) {
      const code = type === '' ? ND_UNCLASSIFIED : type;
      expect(Object.hasOwn(ndSosProfile.classes, code), type).toBe(true);
    }
    for (const category of Object.keys(CODES.transactionCategories)) {
      const known =
        ND_CONTRIBUTION_CATEGORIES.includes(category) ||
        Object.hasOwn(ND_NOT_CONTRIBUTION_CATEGORIES, category);
      expect(known, category).toBe(true);
    }
    expect(Object.keys(CODES.transactionTypes)).toEqual([ND_CONTRIBUTION_TYPE]);
  });

  it('reimbursements, other transactions, unknown categories, returns, unreadable rows and uncovered registrants are dropped by reason', async () => {
    const row = rowWhere((r) => kept(r) && categoryOf(r) === 'individual', 'individual row');
    const rows: Row[] = [
      { ...row, TransactionCategory: 'Reimbursement of Expenditure' },
      { ...row, TransactionType: 'Expenditures' },
      { ...row, TransactionCategory: 'Fixture Category' },
      { ...row, TransactionAmount: '-25.0000' },
      { ...row, TransactionAmount: '0.0000' },
      { ...row, TransactionAmount: '1.0050' },
      { ...row, TransactionDate: '2026-02-30' },
      { ...row, FiledDate: '' },
      { ...row, RegistrantID: '1010009999' },
    ];
    const result = await run({ fetcher: fakeFetcher({ contributions: only(rows) }) });
    expect(result.rows).toEqual([]);
    expect(result.report.rowsDropped).toEqual([
      { reason: 'category_unknown', count: 1 },
      { reason: 'filer_not_covered', count: 1 },
      { reason: 'not_contribution', count: 1 },
      { reason: 'refund', count: 2 },
      { reason: 'reimbursement', count: 1 },
      { reason: 'row_invalid', count: 3 },
    ]);
  });

  it("an organisation's name that reads as an address is withheld and never classified", async () => {
    const row = rowWhere((r) => kept(r) && categoryOf(r) === 'organisation', 'organisation row');
    const classifier = recordingClassifier();
    const { rows: out, report } = await run({
      fetcher: fakeFetcher({
        contributions: only([
          { ...row, ContributorPayeeName: '123 Fixture St' },
          { ...row, ContributorPayeeName: '' },
        ]),
      }),
      deps: { classifier },
    });
    expect(out).toHaveLength(2);
    expect(out.every((r) => r.organisationName === null)).toBe(true);
    expect(classifier.texts).toEqual([]);
    expect(report.rowsDropped).toContainEqual({ reason: 'entity_unnamed', count: 2 });
  });

  it("another candidate's row is never named or classified and keeps its class, whatever its name", async () => {
    const row = rowWhere(
      (r) => kept(r) && r['ContributorPayeeType'] === 'Candidate',
      "another candidate's row",
    );
    const classifier = recordingClassifier({ 'Candidate, Fixture': 'Z9000' });
    const { rows: out, report } = await run({
      fetcher: fakeFetcher({
        contributions: only([
          { ...row, ContributorPayeeName: 'Candidate, Fixture' },
          {
            ...row,
            ContributorPayeeName: 'Fixture Candidate Committee',
            TransactionDate: '2026-03-10',
          },
        ]),
      }),
      deps: { classifier },
    });
    expect(classifier.texts).toEqual([]);
    expect(out).toHaveLength(2);
    for (const r of out) {
      expect(r).toMatchObject({
        contributorClass: 'Candidate',
        organisationName: null,
        industryKey: null,
      });
    }
    expect(ndSosProfile.classes['Candidate']).toBe('organisation');
    expect(JSON.stringify({ out, report })).not.toContain('Candidate, Fixture');
    expect(report.rowsDropped).toContainEqual({ reason: 'entity_unnamed', count: 2 });
  });

  it("a committee's or business's name with a person's LAST, FIRST shape is withheld and never classified; an organisation word keeps it named", async () => {
    const row = rowWhere(
      (r) => kept(r) && r['ContributorPayeeType'] === 'Business or Organization',
      "a business's row",
    );
    const classifier = recordingClassifier();
    const { rows: out } = await run({
      fetcher: fakeFetcher({
        contributions: only([
          { ...row, ContributorPayeeName: 'Person, Fixture' },
          { ...row, ContributorPayeeName: 'Fixture, Builders PAC', TransactionDate: '2026-03-10' },
        ]),
      }),
      deps: { classifier },
    });
    expect(out.map((r) => r.organisationName).sort()).toEqual(['Fixture, Builders PAC', null]);
    expect(classifier.texts).toEqual([
      { kind: 'organisation', name: 'Fixture, Builders PAC', connectedOrg: null },
    ]);
  });

  it("the file's amounts, dates and the list's filers are read exactly", () => {
    expect(cleanAmount('500.0000')).toBe('500.00');
    expect(cleanAmount('1,000.5000')).toBe('1000.50');
    expect(cleanAmount('440.5500')).toBe('440.55');
    expect(parseCents(cleanAmount('445.7000'))).toBe(44570);
    expect(() => parseCents(cleanAmount('12.3450'))).toThrow();
    expect(parseNdDate('2026-04-02')).toBe('2026-04-02');
    expect(parseNdDate('2026-04-02T12:22:01.923')).toBe('2026-04-02');
    expect(parseNdDate('2026-02-30')).toBeNull();
    expect(parseNdDate('4/2/2026')).toBeNull();
    expect(zipOf('1 Fixture St, Testville, ZZ, 00000')).toBe('00000');
    expect(zipOf('1 Fixture St, Testville, ZZ, 00000-1234')).toBe('00000');
    expect(zipOf('             ')).toBeNull();
    expect(
      ndFilerOf({
        entityId: '1010000001',
        candidateName: 'Mr. Fixture, Jane',
        office: 'State Senator',
        district: 'District 7',
      }),
    ).toEqual({
      filerId: '1010000001',
      officeText: 'State Senator',
      district: '7',
      candidateName: 'Mr. Fixture, Jane',
      electionYear: null,
    });
    expect(
      ndFilerOf({
        entityId: '1010000002',
        candidateName: 'Fixture, Jane',
        office: 'Governor and Lt. Governor',
        district: null,
      }),
    ).toMatchObject({ district: null, officeText: 'Governor and Lt. Governor' });
    for (const office of ['District Court Judge', 'Superintendent of Public Instruction', null]) {
      expect(
        ndFilerOf({ entityId: '1', candidateName: 'Fixture, Jane', office, district: null }),
      ).toBeNull();
    }
    expect(
      ndFilerOf({
        entityId: '1',
        candidateName: 'Fixture, Jane',
        office: 'State Representative',
        district: 'Northwest District',
      }),
    ).toBeNull();
  });

  it("the run reads the contributions files from the system's 2025 floor to today's year only", () => {
    expect(ND_FIRST_YEAR).toBe(2025);
    expect(ndYears(TODAY)).toEqual({ first: 2025, last: 2026 });
    const listed: NdDownload[] = [
      { id: 1, dataType: 'Contributions', year: 2016 },
      { id: 2, dataType: 'Contributions', year: 2017 },
      { id: 7, dataType: 'Contributions', year: 2024 },
      { id: 3, dataType: 'Contributions', year: 2026 },
      { id: 4, dataType: 'Contributions', year: 2027 },
      { id: 5, dataType: 'Expenditures', year: 2026 },
      { id: 6, dataType: 'Contributions', year: 2025 },
    ];
    expect(ndContributionFiles(listed, TODAY).map((file) => file.id)).toEqual([6, 3]);
    expect(ndContributionFiles(listed, '2027-01-02').map((file) => file.id)).toEqual([6, 3, 4]);
    expect(ndContributionFiles(listed, '2024-12-31')).toEqual([]);
  });

  it('cycles before the 2025 system floor yield no rows even if a newer file holds an earlier transaction date', async () => {
    const row = rowWhere((r) => kept(r) && categoryOf(r) === 'organisation', 'organisation row');
    const backdated = { ...row, TransactionDate: '2024-12-28', FiledDate: '2025-01-15' };
    const { rows } = await run({
      fetcher: fakeFetcher({
        contributionsById: {
          '1018': only([backdated]),
          '1019': encode({ header: HEADER, rows: [] }),
        },
      }),
    });
    expect(rows).toEqual([]);
  });

  it('each report id combines the export year, registrant id and filed date so different registrants on one day stay distinct', async () => {
    const first = rowWhere((r) => kept(r) && categoryOf(r) === 'organisation', 'first org row');
    const second = rowWhere(
      (r) =>
        kept(r) && categoryOf(r) === 'organisation' && r['RegistrantID'] !== first['RegistrantID'],
      'second registrant org row',
    );
    const sameFiledDate = '2026-10-06';
    const { rows } = await run({
      fetcher: fakeFetcher({
        contributions: only([
          { ...first, FiledDate: sameFiledDate },
          { ...second, FiledDate: sameFiledDate },
        ]),
      }),
    });
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.reportId).sort()).toEqual(
      [
        `2026:${first['RegistrantID'] ?? ''}:${sameFiledDate}`,
        `2026:${second['RegistrantID'] ?? ''}:${sameFiledDate}`,
      ].sort(),
    );
  });
});

describe('the nd-sos filers', () => {
  it('each covered candidate of the list is a filer with its office text, its district and no election year', async () => {
    const { filers } = await run();
    expect(filers.map((f) => f.filerId)).toEqual(FILER_IDS);
    expect(filers.length).toBeLessThan(CANDIDATES.length);
    for (const filer of filers) {
      expect(filer.electionYear).toBeNull();
      const item = CANDIDATES.find((c) => c['entityId'] === filer.filerId);
      expect(item?.['office']).toBe(filer.officeText);
      expect(item?.['candidateName']).toBe(filer.candidateName);
      if (groupOf(filer.officeText) === 'statewide') expect(filer.district).toBeNull();
      else expect(filer.district).toMatch(/^[1-9][0-9]*$/u);
    }
    expect(new Set(filers.map((f) => groupOf(f.officeText)))).toEqual(new Set(GROUPS));
  });

  it('a statewide filer is resolved to its office type and a legislative one is not', async () => {
    const { filers } = await run();
    const statewide = filers.filter((f) => groupOf(f.officeText) === 'statewide');
    const legislative = filers.filter((f) => groupOf(f.officeText) !== 'statewide');
    expect(statewide.length).toBeGreaterThan(0);
    expect(legislative.length).toBeGreaterThan(0);
    for (const filer of statewide) {
      expect(ndSosProfile.statewideOfficeOf?.(filer.officeText)).not.toBeNull();
      expect(ndSosProfile.chamberOf(filer.officeText)).toBeNull();
    }
    for (const filer of legislative) {
      expect(ndSosProfile.statewideOfficeOf?.(filer.officeText)).toBeNull();
      expect(ndSosProfile.chamberOf(filer.officeText)).not.toBeNull();
    }
    expect(ndSosProfile.statewideOfficeOf?.('Governor and Lt. Governor')).toBe('governor');
    expect(ndSosProfile.statewideOfficeOf?.('Public Service Commissioner')).toBe(
      'utility-commission',
    );
    expect(ndSosProfile.statewideOfficeOf?.('Superintendent of Public Instruction')).toBeNull();
    expect(ndSosProfile.statewideOfficeOf?.('District Court Judge')).toBeNull();
    expect(ndSosProfile.chamberOf('State Senator')).toBe('senate');
    expect(ndSosProfile.chamberOf('State Representative')).toBe('house');
  });

  it('a statewide person is linked only through office_full_name or full_name, and a legislator never through office_full_name', async () => {
    const { filers } = await run();
    const filer = filers.find((f) => groupOf(f.officeText) === 'statewide');
    if (filer === undefined) throw new Error('no statewide filer');
    const variant = filerNameVariants(filer.candidateName, ndSosProfile.nameFormat)[0];
    if (variant === undefined) throw new Error('no name variant');
    const statewide = person({
      personKey: 'wikidata:Q1',
      firstName: variant.first,
      lastName: variant.last,
      chamber: null,
      district: null,
      officeTypeId: ndSosProfile.statewideOfficeOf?.(filer.officeText) ?? '',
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
      profile: ndSosProfile,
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
});

describe('the nd-sos repeats and the totals check', () => {
  it('a contribution listed again on a later report adds no row; two equal gifts on one report are two', async () => {
    const row = rowWhere((r) => kept(r) && categoryOf(r) === 'organisation', 'organisation row');
    const later = { ...row, FiledDate: '2026-12-01' };
    const once = await run({ fetcher: fakeFetcher({ contributions: only([row, later]) }) });
    expect(once.rows).toHaveLength(1);
    expect(once.rows[0]?.amountCents).toBe(centsOf(row));
    expect(once.report.duplicatesRemoved).toBe(1);
    const twice = await run({ fetcher: fakeFetcher({ contributions: only([row, row]) }) });
    expect(twice.rows).toHaveLength(2);
    expect(twice.report.duplicatesRemoved).toBe(0);
    const individual = rowWhere((r) => kept(r) && categoryOf(r) === 'individual', 'individual row');
    const sums = await run({
      fetcher: fakeFetcher({
        contributions: only([individual, { ...individual, FiledDate: '2026-12-01' }]),
      }),
    });
    expect(sums.rows.map((r) => r.amountCents)).toEqual([centsOf(individual)]);
  });

  it('a contribution repeated across yearly export files is kept once', async () => {
    const row = rowWhere((r) => kept(r) && categoryOf(r) === 'organisation', 'organisation row');
    const in2025 = { ...row, TransactionDate: '2025-12-28', FiledDate: '2025-12-30' };
    const in2026 = { ...row, TransactionDate: '2025-12-28', FiledDate: '2026-01-15' };
    const { rows, report } = await run({
      fetcher: fakeFetcher({
        contributionsById: {
          '1018': only([in2025]),
          '1019': only([in2026]),
        },
      }),
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.amountCents).toBe(centsOf(row));
    expect(rows[0]?.reportId).toBe(`2025:${row['RegistrantID'] ?? ''}:2025-12-30`);
    expect(report.duplicatesRemoved).toBe(1);
  });

  it("two other candidates' equal gifts on one day stay two when one is listed again on a later report", async () => {
    const row = rowWhere(
      (r) => kept(r) && r['ContributorPayeeType'] === 'Candidate',
      "another candidate's row",
    );
    const first = { ...row, ContributorPayeeName: 'Candidate, Fixture' };
    const second = { ...row, ContributorPayeeName: 'Candidate, Other' };
    const { rows: out, report } = await run({
      fetcher: fakeFetcher({
        contributions: only([first, second, { ...first, FiledDate: '2026-12-01' }]),
      }),
    });
    expect(out.map((r) => r.amountCents)).toEqual([centsOf(row), centsOf(row)]);
    expect(report.duplicatesRemoved).toBe(1);
  });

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

describe('the nd-sos requests and the source', () => {
  it("the lists are read, then each contributions file since the floor's year through its address, once per run", async () => {
    const fetcher = fakeFetcher();
    const { adapter } = await run({ fetcher });
    await collect(adapter.filers(context(fetcher)));
    const files = ndContributionFiles(CODES.downloads, TODAY);
    expect(files.map((file) => file.year)).toEqual([2025, 2026]);
    const grid = JSON.stringify({ pageNumber: 1, pageSize: ND_PAGE_SIZE });
    expect(fetcher.asked).toEqual([
      { url: ND_CANDIDATES_URL, method: 'POST', body: grid },
      { url: ND_DOWNLOAD_LIST_URL, method: 'POST', body: grid },
      ...files.flatMap((file) => [
        { url: ndDownloadFileUrl(file.id), method: 'POST', body: '' },
        { url: `${FILE_PREFIX}${String(file.id)}.csv`, method: 'GET', body: null },
      ]),
    ]);
  });

  it('a list of two pages is read page by page', async () => {
    const items = CANDIDATES;
    let calls = 0;
    const base = fakeFetcher();
    const fetcher: FakeFetcher = {
      ...base,
      async stream(req, consume) {
        if (req.url !== ND_CANDIDATES_URL) return base.stream(req, consume);
        calls += 1;
        const half = Math.ceil(items.length / 2);
        const part = calls === 1 ? items.slice(0, half) : items.slice(half);
        return base.stream(req, async (body, meta) => {
          body.resume();
          return consume(Readable.from([page(part, items.length)]), meta);
        });
      },
    };
    const { filers } = await run({ fetcher });
    expect(calls).toBe(2);
    expect(filers.map((f) => f.filerId)).toEqual(FILER_IDS);
  });

  it('a selected column missing from the header, a list that is not a list, an item lacking a key and an address on another host fail with NdFieldsChanged', async () => {
    const header = HEADER.filter((column) => column !== 'TransactionAmount');
    await expect(
      run({ fetcher: fakeFetcher({ contributions: encode({ header, rows: [] }) }) }),
    ).rejects.toBeInstanceOf(NdFieldsChanged);
    await expect(
      run({ fetcher: fakeFetcher({ downloads: Buffer.from('<html>not a list</html>') }) }),
    ).rejects.toBeInstanceOf(NdFieldsChanged);
    await expect(
      run({ fetcher: fakeFetcher({ candidates: page([{ entityId: '1', office: null }]) }) }),
    ).rejects.toBeInstanceOf(NdFieldsChanged);
    const elsewhere = fakeFetcher({
      address: () =>
        Buffer.from(JSON.stringify({ responseData: { fileUrl: 'https://fixture.example/a.csv' } })),
    });
    await expect(run({ fetcher: elsewhere })).rejects.toBeInstanceOf(NdFieldsChanged);
    expect(elsewhere.asked.some((a) => a.url.startsWith('https://fixture.example'))).toBe(false);
  });

  it('a header-less empty file fails with NdFieldsChanged rather than reading as zero rows', async () => {
    await expect(
      run({ fetcher: fakeFetcher({ contributions: Buffer.from('', 'utf8') }) }),
    ).rejects.toBeInstanceOf(NdFieldsChanged);
  });

  it('a challenge or a refusal throws NdSourceRefused', async () => {
    const fetcher = fakeFetcher({ candidates: { kind: 'challenge', status: 403 } });
    await expect(run({ fetcher })).rejects.toBeInstanceOf(NdSourceRefused);
    const refused = fakeFetcher({ contributions: { kind: 'disallowed', reason: 'daily_cap' } });
    await expect(run({ fetcher: refused })).rejects.toBeInstanceOf(NdSourceRefused);
  });

  it('a register entry that is missing, forbidden or link only asks for nothing', async () => {
    for (const sources of [
      [],
      [sourceEntry(null, { forbidden: true })],
      [sourceEntry(null, { link_only: true })],
    ]) {
      const fetcher = fakeFetcher();
      const adapter = makeNdSosAdapter({ sources: () => Promise.resolve(sources) });
      await expect(collect(adapter.filers(context(fetcher)))).rejects.toBeInstanceOf(
        NdSourceNotCleared,
      );
      expect(fetcher.asked).toEqual([]);
    }
  });

  it("the register entry names every host the adapter requests, the service's POST paths, every column and key it reads, and no browser mode", async () => {
    const entry = (await loadSources()).find((source) => source.id === ND_DATASET_ID);
    expect(entry).toBeDefined();
    const fetcher = fakeFetcher();
    await run({ fetcher });
    const hosts = [...new Set(fetcher.asked.map((asked) => new URL(asked.url).hostname))].sort();
    expect(hosts).toEqual([new URL(ND_CANDIDATES_URL).hostname, ND_FILE_HOST].sort());
    for (const host of hosts) {
      expect(entry?.hosts, host).toContain(host);
    }
    expect(entry?.mode).toBe('http');
    expect(entry?.mode_reason).toBeUndefined();
    const posted = fetcher.asked.filter((asked) => asked.method === 'POST');
    expect(posted.length).toBeGreaterThan(0);
    for (const asked of posted) {
      const path = new URL(asked.url).pathname.replace(/\/\d+$/u, '/<id>');
      expect(entry?.notes, path).toContain(path);
    }
    expect(entry?.notes).toContain('POST');
    const recorded = new Set(entry?.fields ?? []);
    const read = [
      ...ND_CONTRIBUTION_COLUMNS,
      ND_TEXT_COLUMNS.employer,
      ND_COUNT_COLUMNS.name,
      ND_COUNT_COLUMNS.address,
      ...[...ND_DOWNLOAD_KEYS, ...ND_CANDIDATE_KEYS].map((key) => `responseData.data[].${key}`),
      'responseData.totalRecords',
      'responseData.fileUrl',
    ];
    expect(read.filter((field) => !recorded.has(field))).toEqual([]);
    expect(HEADER.filter((column) => !recorded.has(column))).toEqual([]);
  });

  it('a window whose rule is not two_year_dated is refused', async () => {
    const adapter = makeNdSosAdapter({ sources: () => Promise.resolve([sourceEntry(null)]) });
    await expect(
      collect(
        adapter.contributions(context(fakeFetcher()), {
          ...windowOf(2026),
          rule: 'latest_campaign',
        }),
      ),
    ).rejects.toBeInstanceOf(NdSosError);
  });

  it('the adapter writes nothing to the bucket and never calls fetch()', async () => {
    const { fetcher, bucket } = await run();
    expect(fetcher.refused()).toBe(0);
    expect(bucket.keys()).toEqual([]);
  });
});

describe('the nd-sos join and links', () => {
  it("the report link is on a host of the scope's official_hosts", async () => {
    const { rows } = await run();
    const classified = classify(atFloor(rows), ndSosProfile);
    expect(classified.unknownClasses).toEqual([]);
    const named = classified.rows.find((row) => row.organisationName !== null);
    if (named === undefined) throw new Error('no named row');
    const cycle = cycleOfDate(named.date);
    const donors = donorIndex({
      state: 'ND',
      reviewedOn: '2026-12-01',
      sha256: 'a'.repeat(64),
      donors: [
        {
          key: 'state:ND:fixture-donor-1',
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
        cycle,
        method: 'state_rule',
        reviewedOn: '2026-12-01',
        committeeName: 'Fixture Campaign',
      },
    ];
    expect(ndSosProfile.reportUrl(named.reportId, named.filerId)).toBeNull();
    const built = buildStateReceipts({
      state: 'ND',
      scopeEntry: testScope,
      profile: ndSosProfile,
      links,
      windows: [windowOf(cycle, [named.filerId])],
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
    const classified = classify(atFloor(rows), ndSosProfile).rows;
    const named = classified.filter((row) => row.organisationName !== null);
    const families = new Map<string, Set<string>>();
    for (const row of named) {
      const family = (row.organisationName ?? '').toUpperCase().replace(/[^A-Z0-9]+/gu, '');
      families.set(
        family,
        (families.get(family) ?? new Set()).add(spellingKey(row.organisationName ?? '')),
      );
    }
    const pair = [...families.values()].find((spellings) => spellings.size >= 2);
    if (pair === undefined) throw new Error('the rows hold no organisation under two spellings');
    const [reviewed, omitted] = [...pair].sort();
    const donors = donorIndex({
      state: 'ND',
      reviewedOn: '2026-12-01',
      sha256: 'a'.repeat(64),
      donors: [
        {
          key: 'state:ND:fixture-donor-1',
          name: 'Fixture Donor 1',
          spellings: [reviewed ?? ''],
          decidedOn: '2026-12-01',
        },
      ],
    });
    const filerIds = [...new Set(classified.map((row) => row.filerId))].sort();
    const links: UsedLink[] = filerIds.flatMap((filerId, i) =>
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
      state: 'ND',
      scopeEntry: testScope,
      profile: ndSosProfile,
      links,
      windows: CYCLES_SINCE_2018.map((cycle) => windowOf(cycle, filerIds)),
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
    const filer = filers.find((f) => f.district !== null);
    if (filer === undefined) throw new Error('no filer with a district');
    const family = filerNameVariants(filer.candidateName, ndSosProfile.nameFormat)[0]?.last ?? null;
    const chamber = ndSosProfile.chamberOf(filer.officeText);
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
      profile: ndSosProfile,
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
      state: ndSosEntry.state,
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

describe('the nd-sos entry, the saved files and the contributor classifier', () => {
  it("the report dates file parses, ascending, from the Secretary of State's reporting due dates page", () => {
    const file = loadStateReportDates(repoRoot(), ['ND']).get('ND');
    expect(file?.state).toBe('ND');
    expect(new URL(file?.source_url ?? 'https://invalid.example').host).toBe('www.sos.nd.gov');
    const dates = file?.dates.map((entry) => entry.date) ?? [];
    expect(dates.length).toBeGreaterThan(0);
    expect([...dates].sort()).toEqual(dates);
    for (const entry of file?.dates ?? []) {
      expect(entry.quote).toContain(entry.report);
    }
  });

  it('the entry names the adapter, its state and its profile, with no report link', () => {
    expect(ndSosEntry).toMatchObject({ id: 'nd-sos', state: 'ND', profile: ndSosProfile });
    expect(ndSosProfile.datasets).toEqual([ND_DATASET_ID]);
    expect(ndSosProfile.termYears).toBeNull();
    expect(ndSosProfile.nameFormat).toBe('last_first');
  });

  it('every saved file has a sidecar of the six allowed keys, each cut file a cut and redacted original', async () => {
    const names = readdirSync(FIXTURE_DIR).filter((name) => !name.endsWith('.meta.json'));
    expect(names.sort()).toEqual([
      'candidates.json',
      'codes.json',
      `contributions-${String(CODES.fixture.year)}.csv`,
      'downloads.json',
    ]);
    for (const name of names) {
      const sample = await readSavedSample(join(FIXTURE_DIR, name));
      const meta = SidecarSchema.parse(
        JSON.parse(readFileSync(join(FIXTURE_DIR, `${name}.meta.json`), 'utf8')),
      );
      expect(meta.sha256).toBe(sample.meta.sha256);
    }
    for (const name of ['candidates.json', `contributions-${String(CODES.fixture.year)}.csv`]) {
      const meta = SidecarSchema.parse(
        JSON.parse(readFileSync(join(FIXTURE_DIR, `${name}.meta.json`), 'utf8')),
      );
      expect(meta.transformations?.some((entry) => entry.startsWith('cut to '))).toBe(true);
      expect(meta.transformations?.some((entry) => entry.startsWith('redacted: '))).toBe(true);
    }
    for (const item of CANDIDATES) {
      expect(Object.keys(item).sort()).toEqual(
        ['candidateName', 'district', 'election', 'entityId', 'office', 'orgType'].sort(),
      );
    }
  });

  it("with the employer recorded, an individual's text reaches the classifier and its code is the total's industryKey", async () => {
    const row = rowWhere(
      (r) =>
        kept(r) &&
        categoryOf(r) === 'individual' &&
        r['ContributorPayeeName'] === 'Person, Fixture' &&
        r['EmployerName'] === 'Fixture Organisation',
      "named individual's contribution with an employer",
    );
    const classifier = recordingClassifier({ 'Fixture Organisation': 'Z9000' });
    const fetcher = fakeFetcher({ contributions: only([row]) });
    const { rows } = await run({ fetcher, deps: { classifier }, fields: HEADER });
    expect(classifier.texts).toEqual([
      { kind: 'individual', employer: 'Fixture Organisation', occupation: null },
    ]);
    expect(rows).toEqual([
      expect.objectContaining({
        industryKey: 'Z9000',
        organisationName: null,
        contributorsCapped: 1,
      }),
    ]);
  });

  it('without a recorded field list no individual text reaches the classifier', async () => {
    const row = rowWhere(
      (r) =>
        kept(r) && categoryOf(r) === 'individual' && r['EmployerName'] === 'Fixture Organisation',
      "individual's contribution with an employer",
    );
    const classifier = recordingClassifier({ 'Fixture Organisation': 'Z9000' });
    const fetcher = fakeFetcher({ contributions: only([row]) });
    const { rows } = await run({ fetcher, deps: { classifier }, fields: null });
    expect(classifier.texts).toEqual([{ kind: 'individual', employer: null, occupation: null }]);
    expect(rows[0]?.industryKey).toBeNull();
  });
});
