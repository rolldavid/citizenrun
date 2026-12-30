// The Minnesota adapter (`mn-cfb`, PIPE-money-state) on the cut, redacted copy of the Campaign
// Finance Board's candidates file and the downloads page that links it, under __fixtures__/mn: the
// filers read from the committees' registered names, the contributor types, the dropped receipt
// types, the header checks, the join tiers and the receipt links. No case fetches: a fake fetcher
// serves the saved page and the file.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { parse as parseCsv } from 'csv-parse/sync';
import { createLogger, looksPersonal } from '@citizenrun/shared';
import { ROW_FLOOR_CENTS } from '@citizenrun/shared/funding';
import { hostAllowed } from '@citizenrun/shared/record';
import { describe, expect, it } from 'vitest';
import { SourceEntrySchema } from '../../lib/data-files.ts';
import type { SourceEntry } from '../../lib/data-files.ts';
import type { FetchResult, Fetcher, StreamMeta, StreamResult } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  MN_CONTRIBUTION_COLUMNS,
  MN_DATASET_ID,
  MN_DOWNLOADS_PAGE,
  MN_HEADERS_TIMEOUT_MS,
  MN_STATEWIDE_OFFICES,
  MnCfbError,
  MnFieldsChanged,
  MnSourceRefused,
  cleanAmount,
  MN_EXPENDITURES_SECTION,
  MN_EXPENDITURE_COLUMNS,
  MN_PURPOSE_CLASSES,
  extractMnDownloadLink,
  makeMnCfbAdapter,
  mnCfbEntry,
  mnCfbProfile,
  mnRecipientSeat,
  parseMnDate,
} from '../../sources/states/mn-cfb.ts';
import type { MnAdapterDeps } from '../../sources/states/mn-cfb.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { SidecarSchema, readSavedSample } from '../../testing/saved-sample.ts';
import { parseCents } from '../amounts.ts';
import type { StatePerson } from './inputs.ts';
import { filerNameVariants, proposeLinks, usedLinks } from './join.ts';
import type { UsedLink } from './join.ts';
import { buildStateReceipts, classify, donorIndex, personTotals, spellingKey } from './rows.ts';
import { unclassifiedStateClassifier } from './rows-individuals.ts';
import { totalsCheckFields } from './scope.ts';
import { NO_PURPOSE_MAP, buildStateSpendingLines } from './spending.ts';
import { recordingClassifier } from './__fixtures__/zz-recording-classifier.ts';
import type { StateContributionRow, StateFiler, StateScopeEntry, StateWindow } from './types.ts';

const testScope: StateScopeEntry = {
  scope: 'MN',
  topic_lines_live: false,
  window_rule: 'two_year_dated',
  topics_matched_on: null,
  official_hosts: ['fixture.example'],
  totals_as_filed: false,
  state_site_url: 'https://fixture.example/search',
};

const FIXTURE_DIR = join(import.meta.dirname, '__fixtures__', 'mn');
const NOW = new Date('2026-12-20T12:00:00.000Z');
const TODAY = '2026-12-20';
const NO_PAIRS: ReadonlySet<string> = new Set();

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

/** A saved CSV, read as the adapter reads it. */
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

function encodeCsv(table: Table): Buffer {
  const lines = [table.header, ...table.rows.map((row) => table.header.map((c) => row[c] ?? ''))];
  return Buffer.from(`${lines.map((cells) => cells.map(csvField).join(',')).join('\r\n')}\r\n`);
}

const PAGE = readFileSync(fixtureFile('downloads.html'));
const LINK = extractMnDownloadLink(PAGE.toString('utf8'), MN_DOWNLOADS_PAGE) ?? '';
const CONTRIBUTIONS = csvTable(readFileSync(fixtureFile('contributions.csv')));
/** The captured statewide campaign's rows, cut and redacted as the chambers'. */
const STATEWIDE = csvTable(readFileSync(fixtureFile('statewide-contributions.csv')));
/** The page with its expenditures section, as the Board serves both on one page. */
const FULL_PAGE = Buffer.concat([PAGE, readFileSync(fixtureFile('downloads-expenditures.html'))]);
const EXP_LINK =
  extractMnDownloadLink(FULL_PAGE.toString('utf8'), MN_DOWNLOADS_PAGE, MN_EXPENDITURES_SECTION) ??
  '';
const EXPENDITURES = csvTable(readFileSync(fixtureFile('expenditures.csv')));

/** The period the capture cut to: the last complete two-year period before its own. */
function capturePeriod(): { from: string; to: string; cycle: number } {
  const { fetchedAt } = JSON.parse(
    readFileSync(fixtureFile('contributions.csv.meta.json'), 'utf8'),
  ) as { fetchedAt: string };
  const year = Number.parseInt(fetchedAt.slice(0, 4), 10);
  const end = (year % 2 === 0 ? year : year + 1) - 2;
  return { from: `${String(end - 1)}-01-01`, to: `${String(end)}-12-31`, cycle: end };
}

const PERIOD = capturePeriod();

function dateOf(row: Row): string | null {
  return parseMnDate(row['Receipt date'] ?? '');
}

function inPeriod(row: Row): boolean {
  const date = dateOf(row);
  return date !== null && date >= PERIOD.from && date <= PERIOD.to;
}

function centsOf(row: Row): number {
  return parseCents(cleanAmount(row['Amount'] ?? ''));
}

/** The rows the adapter keeps: contributions in the period. */
function kept(row: Row): boolean {
  return row['Receipt type'] === 'Contribution' && inPeriod(row);
}

const FIXTURE_FILER_IDS = [
  ...new Set(CONTRIBUTIONS.rows.map((row) => row['Recipient reg num'] ?? '')),
]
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

function rowOf(predicate: (row: Row) => boolean, what: string): Row {
  const row = CONTRIBUTIONS.rows.find(predicate);
  if (row === undefined) throw new Error(`the fixture holds no ${what}`);
  return row;
}

// ---------------------------------------------------------------------------------------------
// The fake fetcher and context

type FakeFetcher = Fetcher & {
  readonly urls: string[];
  readonly headersTimeouts: (number | undefined)[];
  readonly fetchCalls: number;
  readonly downloadCalls: number;
};

type Answer = Buffer | Exclude<StreamResult, { kind: 'streamed' }>;

/**
 * Serves the page and the file; a list of answers is served one per request, its last answer
 * from then on.
 */
function fakeFetcher(
  answers: {
    page?: Answer | readonly Answer[];
    file?: Answer | readonly Answer[];
    expenditures?: Answer | readonly Answer[];
  } = {},
): FakeFetcher {
  const urls: string[] = [];
  const headersTimeouts: (number | undefined)[] = [];
  let fetchCalls = 0;
  let downloadCalls = 0;
  const listOf = (answer: Answer | readonly Answer[]): Answer[] =>
    Buffer.isBuffer(answer) || !Array.isArray(answer) ? [answer as Answer] : [...answer];
  const queues = new Map<string, Answer[]>([
    [MN_DOWNLOADS_PAGE, listOf(answers.page ?? PAGE)],
    [LINK, listOf(answers.file ?? encodeCsv(CONTRIBUTIONS))],
    [EXP_LINK, listOf(answers.expenditures ?? encodeCsv(EXPENDITURES))],
  ]);
  const served = {
    get(url: string): Answer | undefined {
      const queue = queues.get(url);
      return queue === undefined ? undefined : queue.length > 1 ? queue.shift() : queue[0];
    },
  };
  return {
    urls,
    headersTimeouts,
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
      headersTimeouts.push(req.headersTimeoutMs);
      const answer = served.get(req.url) ?? {
        kind: 'error',
        status: 404,
        reason: 'http_status',
      };
      if (!Buffer.isBuffer(answer)) {
        return answer;
      }
      const chunks: Buffer[] = [];
      for (let at = 0; at < answer.length; at += 1024) {
        chunks.push(answer.subarray(at, at + 1024));
      }
      const verdict = await consume(Readable.from(chunks), {
        status: 200,
        contentType: req.url === LINK ? 'application/octet-stream' : 'text/html',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: null,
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

function context(fetcher: Fetcher): RunContext {
  const log = createLogger({ service: 'pipeline', level: 'error', sink: () => undefined });
  return fixtureContext({ bucket: createMemoryBucket(), fetcher, now: NOW, log });
}

/** A fixture `mn-cfb-cf` register entry with the recorded field list given. */
function sourceEntry(fields: readonly string[] | null): SourceEntry {
  return SourceEntrySchema.parse({
    id: MN_DATASET_ID,
    kind: 'dataset',
    name: 'Fixture dataset',
    publisher: 'Fixture publisher',
    url: LINK,
    terms_url: null,
    terms_read_on: null,
    basis: 'Fixture',
    licence_spdx: null,
    attribution: null,
    robots_checked_on: null,
    ci_status: 'unknown',
    notes: null,
    ...(fields === null ? {} : { fields: [...fields] }),
  });
}

function recorded(fields: readonly string[] | null = CONTRIBUTIONS.header): MnAdapterDeps {
  return { sources: () => Promise.resolve([sourceEntry(fields)]) };
}

const RECORDED = recorded();

async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of iterable) out.push(item);
  return out;
}

async function run(
  opts: { file?: Table; filerIds?: readonly string[]; deps?: MnAdapterDeps } = {},
) {
  const fetcher = fakeFetcher(opts.file === undefined ? {} : { file: encodeCsv(opts.file) });
  const adapter = makeMnCfbAdapter(opts.deps ?? RECORDED);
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
    officeKey: 'mn-fixture-office',
    district: null,
    raceKey: null,
    electionKey: null,
    electionYear: null,
    ...extra,
  };
}

const ORGANISATION_TEMPLATE = rowOf(
  (row) => kept(row) && mnCfbProfile.classes[row['Contrib type'] ?? ''] === 'organisation',
  "organisation's contribution in the period",
);
const INDIVIDUAL_TEMPLATE = rowOf(
  (row) => kept(row) && row['Contrib type'] === 'Individual',
  "individual's contribution in the period",
);

// ---------------------------------------------------------------------------------------------

describe('the mn-cfb parsers', () => {
  it('addresses, phones and emails are dropped at parse', async () => {
    const { filers, rows, report } = await run();
    expect(rows.length).toBeGreaterThan(0);
    for (const text of stringsOf([filers, rows, report])) {
      expect(looksPersonal(text), text).toBe(false);
      for (const fixtureValue of ['00000', 'Fixture Person']) {
        expect(text).not.toContain(fixtureValue);
      }
    }
    expect(stringsOf(rows).some((text) => text === 'Fixture')).toBe(false);
  });

  it("an individual's rows leave the adapter only as one total per filer and class, with no name", async () => {
    const individuals = CONTRIBUTIONS.rows.filter(
      (row) => kept(row) && mnCfbProfile.classes[row['Contrib type'] ?? ''] === 'individual',
    );
    expect(individuals.length).toBeGreaterThan(0);
    const { rows } = await run();
    const totals = new Map<string, number>();
    for (const row of individuals) {
      const key = `${row['Recipient reg num'] ?? ''}|${row['Contrib type'] ?? ''}`;
      totals.set(key, (totals.get(key) ?? 0) + centsOf(row));
    }
    const out = rows.filter((row) => mnCfbProfile.classes[row.contributorClass] === 'individual');
    expect(
      out.map((row) => [
        `${row.filerId}|${row.contributorClass}`,
        row.amountCents,
        row.organisationName,
        row.industryKey,
      ]),
    ).toEqual(
      [...totals]
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([key, cents]) => [key, cents, null, null]),
    );
  });

  it("every class in the capture's codes file is in the profile, mapped by the filed code only", () => {
    const codes = JSON.parse(readFileSync(fixtureFile('codes.json'), 'utf8')) as Record<
      string,
      unknown
    >;
    const filed = Object.keys(codes['contribTypes'] as Record<string, number>);
    expect(filed.length).toBeGreaterThan(0);
    for (const code of filed) {
      expect(Object.hasOwn(mnCfbProfile.classes, code), code).toBe(true);
    }
    expect(mnCfbProfile.classes['Individual']).toBe('individual');
    expect(mnCfbProfile.classes['Lobbyist']).toBe('individual');
    expect(mnCfbProfile.classes['Self']).toBe('self');
    expect(mnCfbProfile.classes['Party Unit']).toBe('party_caucus');
    expect(mnCfbProfile.classes['Political Committee/Fund']).toBe('organisation');
    expect(mnCfbProfile.classes['']).toBe('unclassified');
  });

  it("a lobbyist's contribution is summed as an individual's", async () => {
    const lobbyist = rowOf(
      (row) => kept(row) && row['Contrib type'] === 'Lobbyist',
      "lobbyist's contribution in the period",
    );
    const filerId = lobbyist['Recipient reg num'] ?? '';
    const file: Table = {
      header: CONTRIBUTIONS.header,
      rows: [
        { ...lobbyist, Contributor: 'Fixture Person 1', Amount: '300.0000' },
        { ...lobbyist, Contributor: 'Fixture Person 2', Amount: '200.0000' },
      ],
    };
    const classifier = recordingClassifier();
    const { rows } = await run({ file, filerIds: [filerId], deps: { ...RECORDED, classifier } });
    expect(
      rows.map((row) => [
        row.contributorClass,
        row.amountCents,
        row.organisationName,
        row.contributorsCapped,
      ]),
    ).toEqual([['Lobbyist', 50_000, null, 2]]);
    expect(classifier.texts).toEqual([
      { kind: 'individual', employer: 'Fixture', occupation: null },
      { kind: 'individual', employer: 'Fixture', occupation: null },
    ]);
    const classified = classify(rows, mnCfbProfile);
    expect(classified.rows.map((row) => row.category)).toEqual(['individual']);
    expect(JSON.stringify(rows)).not.toContain('Fixture Person');
  });

  it("a report's superseded amendment adds no row", async () => {
    // The file names no report or amendment and lists each report's rows as last filed: every
    // row of the window counts once, nothing is removed, and two equal gifts are two gifts.
    expect(mnCfbProfile.duplicateRule).toBe('none');
    const { rows, report } = await run();
    const expected = CONTRIBUTIONS.rows.filter(kept).reduce((sum, row) => sum + centsOf(row), 0);
    expect(rows.reduce((sum, row) => sum + row.amountCents, 0)).toBe(expected);
    expect(report.duplicatesRemoved).toBe(0);
    const twice: Table = {
      header: CONTRIBUTIONS.header,
      rows: [ORGANISATION_TEMPLATE, ORGANISATION_TEMPLATE],
    };
    const again = await run({
      file: twice,
      filerIds: [ORGANISATION_TEMPLATE['Recipient reg num'] ?? ''],
    });
    expect(again.rows.map((row) => row.amountCents)).toEqual([
      centsOf(ORGANISATION_TEMPLATE),
      centsOf(ORGANISATION_TEMPLATE),
    ]);
    expect(again.report.duplicatesRemoved).toBe(0);
  });

  it('loans, miscellaneous income and rows dated outside every window are dropped and counted', async () => {
    const template = ORGANISATION_TEMPLATE;
    const file: Table = {
      header: CONTRIBUTIONS.header,
      rows: [
        { ...template, Amount: '100.0000' },
        { ...template, Amount: '200.0000', 'Receipt type': 'Loan Payable' },
        { ...template, Amount: '400.0000', 'Receipt type': 'Miscellaneous Income' },
        { ...template, Amount: '800.0000', 'Receipt type': 'Miscellaneous' },
        { ...template, Amount: '1600.0000', 'Receipt date': `${String(PERIOD.cycle - 3)}-01-01` },
        { ...template, Amount: '3200.0000', 'Receipt type': 'Fixture Receipt' },
        { ...template, Amount: '12.3456' },
        { ...template, 'Receipt date': 'not a date' },
      ],
    };
    const { rows, report } = await run({
      file,
      filerIds: [template['Recipient reg num'] ?? ''],
    });
    expect(rows.reduce((sum, row) => sum + row.amountCents, 0)).toBe(10_000);
    expect(report.rowsDropped).toEqual([
      { reason: 'loan', count: 1 },
      { reason: 'miscellaneous', count: 1 },
      { reason: 'miscellaneous_income', count: 1 },
      { reason: 'outside_window', count: 1 },
      { reason: 'receipt_type_other', count: 1 },
      { reason: 'row_invalid', count: 2 },
    ]);

    // Across two windows, a row inside one window is not counted as outside every window,
    // while a row dated outside both windows is counted once.
    const reg = template['Recipient reg num'] ?? '';
    const multiFile: Table = {
      header: CONTRIBUTIONS.header,
      rows: [
        { ...template, Amount: '100.0000', 'Receipt date': `${String(PERIOD.cycle)}-06-01` },
        { ...template, Amount: '200.0000', 'Receipt date': `${String(PERIOD.cycle - 2)}-06-01` },
        { ...template, Amount: '300.0000', 'Receipt date': `${String(PERIOD.cycle - 5)}-06-01` },
      ],
    };
    const fetcher = fakeFetcher({ file: encodeCsv(multiFile) });
    const adapter = makeMnCfbAdapter(RECORDED);
    const ctx = context(fetcher);
    const prevWindow: StateWindow = {
      ...window([reg]),
      cycle: PERIOD.cycle - 2,
      from: `${String(PERIOD.cycle - 3)}-01-01`,
      to: `${String(PERIOD.cycle - 2)}-12-31`,
    };
    const r1 = await collect(adapter.contributions(ctx, window([reg])));
    const r2 = await collect(adapter.contributions(ctx, prevWindow));
    expect(r1.reduce((sum, r) => sum + r.amountCents, 0)).toBe(10_000);
    expect(r2.reduce((sum, r) => sum + r.amountCents, 0)).toBe(20_000);
    expect(adapter.report().rowsDropped).toEqual([{ reason: 'outside_window', count: 1 }]);
  });

  it('the fixture rows of loans and miscellaneous income are dropped by their reason', async () => {
    const dropped = CONTRIBUTIONS.rows.filter(
      (row) => inPeriod(row) && row['Receipt type'] !== 'Contribution',
    );
    const { report } = await run();
    const expected = dropped.length;
    const counted = report.rowsDropped
      .filter((entry) => ['loan', 'miscellaneous', 'miscellaneous_income'].includes(entry.reason))
      .reduce((sum, entry) => sum + entry.count, 0);
    expect(counted).toBe(expected);
  });

  it('a row that files no type counts in one total with no name and no category', async () => {
    const file: Table = {
      header: CONTRIBUTIONS.header,
      rows: [
        {
          ...INDIVIDUAL_TEMPLATE,
          'Contrib type': '',
          Contributor: 'Fixture Organisation',
          Amount: '100.0000',
        },
        { ...INDIVIDUAL_TEMPLATE, 'Contrib type': '', Amount: '50.0000' },
      ],
    };
    const classifier = recordingClassifier();
    const { rows } = await run({
      file,
      filerIds: [INDIVIDUAL_TEMPLATE['Recipient reg num'] ?? ''],
      deps: { ...RECORDED, classifier },
    });
    expect(
      rows.map((row) => [
        row.contributorClass,
        row.amountCents,
        row.organisationName,
        row.industryKey,
      ]),
    ).toEqual([['', 15_000, null, null]]);
    expect(classifier.texts).toEqual([]);
    const classified = classify(rows, mnCfbProfile);
    expect(classified.contractBreaches).toBe(0);
    expect(classified.rows.map((row) => row.category)).toEqual(['unclassified']);
  });

  it("the candidate's own money is summed with no name and never classified", async () => {
    const file: Table = {
      header: CONTRIBUTIONS.header,
      rows: [
        { ...INDIVIDUAL_TEMPLATE, 'Contrib type': 'Self', Amount: '1000.0000' },
        { ...INDIVIDUAL_TEMPLATE, 'Contrib type': 'Self', Amount: '500.0000' },
      ],
    };
    const classifier = recordingClassifier();
    const { rows, report } = await run({
      file,
      filerIds: [INDIVIDUAL_TEMPLATE['Recipient reg num'] ?? ''],
      deps: { ...RECORDED, classifier },
    });
    expect(
      rows.map((row) => [
        row.contributorClass,
        row.amountCents,
        row.organisationName,
        row.industryKey,
      ]),
    ).toEqual([['Self', 150_000, null, null]]);
    expect(classifier.texts).toEqual([]);
    expect(report.categoryCents).toEqual({ rule: 0, model: 0, none: 0 });
    expect(classify(rows, mnCfbProfile).rows.map((row) => row.category)).toEqual(['self']);
  });

  it('a class the profile does not hold is yielded with no name and reported by classify', async () => {
    const { rows } = await run({
      file: {
        header: CONTRIBUTIONS.header,
        rows: [{ ...ORGANISATION_TEMPLATE, 'Contrib type': 'Fixture Type' }],
      },
      filerIds: [ORGANISATION_TEMPLATE['Recipient reg num'] ?? ''],
    });
    expect(rows.map((row) => [row.contributorClass, row.organisationName])).toEqual([
      ['Fixture Type', null],
    ]);
    expect(classify(rows, mnCfbProfile).unknownClasses).toEqual(['Fixture Type']);
  });

  it("an organisation's row keeps its name as filed, its report its year as filed", async () => {
    const { rows } = await run();
    expect(rows).toContainEqual({
      filerId: ORGANISATION_TEMPLATE['Recipient reg num'],
      reportId: ORGANISATION_TEMPLATE['Year'],
      date: dateOf(ORGANISATION_TEMPLATE),
      amountCents: centsOf(ORGANISATION_TEMPLATE),
      contributorClass: ORGANISATION_TEMPLATE['Contrib type'],
      organisationName: ORGANISATION_TEMPLATE['Contributor'],
      industryKey: null,
      contributorsCapped: null,
    });
    const party = rows.find((row) => mnCfbProfile.classes[row.contributorClass] === 'party_caucus');
    expect(party?.organisationName).not.toBeNull();
  });

  it("the file's amounts and dates are read exactly", () => {
    expect(parseCents(cleanAmount('250.0000'))).toBe(25_000);
    expect(parseCents(cleanAmount('$1,228.5800'))).toBe(122_858);
    expect(() => parseCents(cleanAmount('12.3456'))).toThrow();
    expect(parseMnDate('2024-09-16')).toBe('2024-09-16');
    expect(parseMnDate('2024-09-16 00:00:00')).toBe('2024-09-16');
    expect(parseMnDate('2024-02-30')).toBeNull();
    expect(parseMnDate('9/16/2024')).toBeNull();
  });
});

describe('the mn-cfb filers', () => {
  it('a House committee maps to the house and a Senate committee to the senate', () => {
    expect(mnCfbProfile.chamberOf('House')).toBe('house');
    expect(mnCfbProfile.chamberOf(' senate ')).toBe('senate');
    expect(mnCfbProfile.chamberOf('Gov')).toBeNull();
    expect(mnCfbProfile.chamberOf(null)).toBeNull();
    expect(mnRecipientSeat('Fixture, Person A House Committee')).toEqual({
      officeText: 'House',
      candidateName: 'Fixture, Person A',
    });
    expect(mnRecipientSeat('Fixture, Person  Senate Committee')?.officeText).toBe('Senate');
    expect(mnRecipientSeat('Fixture, Person Dist Court Committee')).toBeNull();
    expect(mnRecipientSeat('Fixture Senate Fund')).toBeNull();
  });

  it("a filer is named by the candidate in the committee's registered name, with no district or year", async () => {
    const { filers } = await run();
    expect(filers.map((filer) => filer.filerId)).toEqual(FIXTURE_FILER_IDS);
    for (const filer of filers) {
      const recipient =
        CONTRIBUTIONS.rows.find((row) => row['Recipient reg num'] === filer.filerId)?.[
          'Recipient'
        ] ?? '';
      expect(recipient).toBe(`${filer.candidateName} ${filer.officeText ?? ''} Committee`);
      expect(['House', 'Senate']).toContain(filer.officeText);
      expect(filer.district).toBeNull();
      expect(filer.electionYear).toBeNull();
    }
  });

  it('a committee of another office lists no filer, and one filed under two names is one filer named by the name with most rows', async () => {
    const template = INDIVIDUAL_TEMPLATE;
    const file: Table = {
      header: CONTRIBUTIONS.header,
      rows: [
        {
          ...template,
          'Recipient reg num': '900001',
          Recipient: 'Fixture, Person Dist Court Committee',
        },
        {
          ...template,
          'Recipient reg num': '900002',
          Recipient: 'Fixture, Person B House Committee',
          'Recipient type': 'PCF',
        },
        {
          ...template,
          'Recipient reg num': '900003',
          Recipient: 'Fixture, Person C Senate Committee',
        },
        {
          ...template,
          'Recipient reg num': '900003',
          Recipient: 'Fixture, Person C Senate Committee',
        },
        {
          ...template,
          'Recipient reg num': '900003',
          Recipient: 'Fixture, Person Charles Senate Committee',
        },
      ],
    };
    const { filers } = await run({ file, filerIds: ['900003'] });
    expect(filers).toEqual([
      {
        filerId: '900003',
        officeText: 'Senate',
        district: null,
        candidateName: 'Fixture, Person C',
        electionYear: null,
      },
    ]);
  });
});

describe('the mn-cfb statewide campaigns', () => {
  const both: Table = {
    header: CONTRIBUTIONS.header,
    rows: [...CONTRIBUTIONS.rows, ...STATEWIDE.rows],
  };
  const statewideIds = [...new Set(STATEWIDE.rows.map((row) => row['Recipient reg num'] ?? ''))]
    .filter((id) => id !== '')
    .sort();
  const namesOf = (filer: StateFiler): { firstName: string | null; lastName: string | null } => {
    const variant = filerNameVariants(filer.candidateName, 'last_first')[0];
    return { firstName: variant?.first ?? null, lastName: variant?.last ?? null };
  };

  it('a statewide filer is resolved to its office type and a legislative one is not', async () => {
    expect(STATEWIDE.header).toEqual(CONTRIBUTIONS.header);
    // Every statewide office word the capture counted in the committees' registered names.
    const { statewideOfficeNames } = JSON.parse(
      readFileSync(fixtureFile('statewide-codes.json'), 'utf8'),
    ) as { statewideOfficeNames: Record<string, number> };
    expect(Object.keys(statewideOfficeNames).sort()).toEqual(
      Object.keys(MN_STATEWIDE_OFFICES).sort(),
    );
    for (const [words, type] of Object.entries(MN_STATEWIDE_OFFICES)) {
      expect(mnCfbProfile.statewideOfficeOf?.(words)).toBe(type);
      expect(mnCfbProfile.statewideOfficeOf?.(` ${words.toUpperCase()} `)).toBe(type);
      expect(mnCfbProfile.chamberOf(words)).toBeNull();
      expect(mnRecipientSeat(`Fixture, Person A ${words} Committee`)).toEqual({
        officeText: words,
        candidateName: 'Fixture, Person A',
      });
    }
    expect(mnCfbProfile.statewideOfficeOf?.('House')).toBeNull();
    expect(mnCfbProfile.statewideOfficeOf?.('Senate')).toBeNull();
    expect(mnCfbProfile.statewideOfficeOf?.('Dist Court')).toBeNull();
    expect(mnCfbProfile.statewideOfficeOf?.(null)).toBeNull();

    const { filers } = await run({ file: both });
    expect(filers.map((filer) => filer.filerId)).toEqual(
      [...FIXTURE_FILER_IDS, ...statewideIds].sort(
        (a, b) => a.length - b.length || (a < b ? -1 : 1),
      ),
    );
    for (const filer of filers) {
      const statewide = statewideIds.includes(filer.filerId);
      const office = mnCfbProfile.statewideOfficeOf?.(filer.officeText) ?? null;
      const chamber = mnCfbProfile.chamberOf(filer.officeText);
      expect(office === null, filer.filerId).toBe(!statewide);
      expect(chamber === null, filer.filerId).toBe(statewide);
      expect(filer.district).toBeNull();
      expect(filer.electionYear).toBeNull();
    }
  });

  it('a statewide person is linked only through office_full_name or full_name', async () => {
    const { filers } = await run({ file: both });
    const statewideFiler = filers.find((filer) => statewideIds.includes(filer.filerId));
    if (statewideFiler === undefined) throw new Error('no statewide filer');
    const office = mnCfbProfile.statewideOfficeOf?.(statewideFiler.officeText) ?? null;
    expect(office).not.toBeNull();
    const statewide = person({
      ...namesOf(statewideFiler),
      personKey: 'wikidata:Q-fixture-mn-statewide',
      chamber: null,
      officeTypeId: office ?? '',
    });
    const propose = (who: StatePerson) =>
      proposeLinks({
        persons: [who],
        filers,
        profile: mnCfbProfile,
        rule: 'two_year_dated',
        pairs: NO_PAIRS,
        today: TODAY,
      });

    const own = propose(statewide);
    expect(own.noFiler).toEqual([]);
    expect(new Set(own.proposals.map((p) => p.tier))).toEqual(new Set(['office_full_name']));
    expect(new Set(own.proposals.map((p) => p.filerId))).toEqual(new Set([statewideFiler.filerId]));
    expect(new Set(own.proposals.map((p) => p.outcome))).toEqual(new Set(['proposed']));

    // Another statewide office of the same name: the office disagrees, so full_name decides.
    const other = propose({ ...statewide, officeTypeId: 'secretary-of-state' });
    expect(new Set(other.proposals.map((p) => p.tier))).toEqual(new Set(['full_name']));

    // A legislator of the same name is never tried on office_full_name, nor matched by chamber.
    const legislator = propose(person({ ...namesOf(statewideFiler), chamber: 'house' }));
    expect(legislator.proposals.some((p) => p.tier === 'office_full_name')).toBe(false);
    expect(legislator.proposals.some((p) => p.tier === 'chamber_full_name')).toBe(false);
  });

  it("the statewide committee's window yields its rows", async () => {
    const dated = STATEWIDE.rows
      .map((row) => dateOf(row))
      .filter((date): date is string => date !== null)
      .sort();
    const from = `${dated[0]?.slice(0, 4) ?? ''}-01-01`;
    const to = `${dated.at(-1)?.slice(0, 4) ?? ''}-12-31`;
    const fetcher = fakeFetcher({ file: encodeCsv(both) });
    const adapter = makeMnCfbAdapter(RECORDED);
    const ctx = context(fetcher);
    await collect(adapter.filers(ctx));
    const rows = await collect(
      adapter.contributions(ctx, {
        ...window(statewideIds),
        from,
        to,
        cycle: Number(to.slice(0, 4)),
      }),
    );
    expect(rows.every((row) => statewideIds.includes(row.filerId))).toBe(true);
    const organisations = STATEWIDE.rows
      .filter(
        (row) =>
          row['Receipt type'] === 'Contribution' &&
          mnCfbProfile.classes[row['Contrib type'] ?? ''] !== 'individual' &&
          mnCfbProfile.classes[row['Contrib type'] ?? ''] !== 'self',
      )
      .map((row) => row['Contributor'] ?? '')
      .sort();
    expect(
      rows
        .map((row) => row.organisationName)
        .filter((name): name is string => name !== null)
        .sort(),
    ).toEqual(organisations);
    expect(rows.some((row) => row.organisationName === null)).toBe(true);
  });
});

describe('the mn-cfb totals check', () => {
  it('with no summary file the adapter has no summaries and the run stores no_second_source', async () => {
    const adapter = mnCfbEntry.create(unclassifiedStateClassifier());
    expect('summaries' in adapter).toBe(false);
    const { rows } = await run();
    const w = window();
    const totals = personTotals(FIXTURE_FILER_IDS, w, classify(rows, mnCfbProfile).rows);
    expect(totals.totalCents).toBeGreaterThan(0);
    expect(totalsCheckFields(totals.totalCents, null)).toEqual({
      second_source_cents: null,
      second_source_url: null,
      totals_agreement: 'no_second_source',
    });
  });
});

describe('the mn-cfb header checks and the source', () => {
  it('a selected column missing from the header fails with MnFieldsChanged', async () => {
    for (const column of ['Recipient reg num', 'Amount', 'Contrib type']) {
      await expect(
        run({
          file: {
            header: CONTRIBUTIONS.header.filter((c) => c !== column),
            rows: CONTRIBUTIONS.rows,
          },
          deps: recorded(null),
        }),
      ).rejects.toMatchObject({ name: 'MnFieldsChanged', datasetId: MN_DATASET_ID, column });
    }
    const empty = fakeFetcher({ file: Buffer.alloc(0) });
    await expect(collect(makeMnCfbAdapter(RECORDED).filers(context(empty)))).rejects.toMatchObject({
      name: 'MnFieldsChanged',
      datasetId: MN_DATASET_ID,
    });
  });

  it("a column read that the register's recorded field list lacks fails before any request", async () => {
    const fetcher = fakeFetcher();
    const adapter = makeMnCfbAdapter(
      recorded(CONTRIBUTIONS.header.filter((column) => column !== 'Receipt date')),
    );
    await expect(collect(adapter.filers(context(fetcher)))).rejects.toThrow(MnFieldsChanged);
    expect(fetcher.urls).toEqual([]);
  });

  it('the link is taken from the downloads page, and a page without it fails before the file is asked for', async () => {
    expect(LINK.startsWith(`${MN_DOWNLOADS_PAGE}?download=`)).toBe(true);
    const { fetcher, report } = await run();
    expect(fetcher.urls).toEqual([MN_DOWNLOADS_PAGE, LINK]);
    expect(report.requests).toBe(2);
    const moved = PAGE.toString('utf8').replace(/>Candidates</u, '>Fixture<');
    const none = fakeFetcher({ page: Buffer.from(moved, 'utf8') });
    await expect(collect(makeMnCfbAdapter(RECORDED).filers(context(none)))).rejects.toMatchObject({
      name: 'MnCfbError',
      reason: 'download_link_missing',
    });
    expect(none.urls).toEqual([MN_DOWNLOADS_PAGE]);
    const offHost = PAGE.toString('utf8').replace(
      /href="\/reports-and-data\/self-help\/data-downloads\/campaign-finance\/\?download=/gu,
      'href="https://fixture.example/?download=',
    );
    expect(extractMnDownloadLink(offHost, MN_DOWNLOADS_PAGE)).toBeNull();
    // Same host but wrong path, non-numeric download id, or extra query parameter are rejected.
    const wrongPath = PAGE.toString('utf8').replace(
      /href="\/reports-and-data\/self-help\/data-downloads\/campaign-finance\/\?download=/gu,
      'href="/other-path/?download=',
    );
    expect(extractMnDownloadLink(wrongPath, MN_DOWNLOADS_PAGE)).toBeNull();
    const badId = PAGE.toString('utf8').replace(/\?download=2"/gu, '?download=abc"');
    expect(extractMnDownloadLink(badId, MN_DOWNLOADS_PAGE)).toBeNull();
    const extraParam = PAGE.toString('utf8').replace(/\?download=2"/gu, '?download=2&extra=1"');
    expect(extractMnDownloadLink(extraParam, MN_DOWNLOADS_PAGE)).toBeNull();
    const missingParam = PAGE.toString('utf8').replace(/\?download=2"/gu, '?other=2"');
    expect(extractMnDownloadLink(missingParam, MN_DOWNLOADS_PAGE)).toBeNull();
    const signedId = PAGE.toString('utf8').replace(/\?download=2"/gu, '?download=-2113865252"');
    expect(extractMnDownloadLink(signedId, MN_DOWNLOADS_PAGE)).toBe(
      `${MN_DOWNLOADS_PAGE}?download=-2113865252`,
    );
  });

  it('a timeout before the answer is asked again once, and a second timeout fails the read', async () => {
    const timeout = { kind: 'error', status: null, reason: 'timeout' } as const;
    const once = fakeFetcher({ file: [timeout, encodeCsv(CONTRIBUTIONS)] });
    const adapter = makeMnCfbAdapter(RECORDED);
    const filers = await collect(adapter.filers(context(once)));
    expect(filers.map((filer) => filer.filerId)).toEqual(FIXTURE_FILER_IDS);
    expect(once.urls).toEqual([MN_DOWNLOADS_PAGE, LINK, LINK]);
    expect(adapter.report().requests).toBe(3);
    const twice = fakeFetcher({ file: [timeout, timeout, encodeCsv(CONTRIBUTIONS)] });
    await expect(collect(makeMnCfbAdapter(RECORDED).filers(context(twice)))).rejects.toMatchObject({
      name: 'MnFetchFailed',
      reason: 'timeout',
    });
    expect(twice.urls).toEqual([MN_DOWNLOADS_PAGE, LINK, LINK]);
    const refused = fakeFetcher({
      file: [{ kind: 'challenge', status: 403 }, encodeCsv(CONTRIBUTIONS)],
    });
    await expect(collect(makeMnCfbAdapter(RECORDED).filers(context(refused)))).rejects.toThrow(
      MnSourceRefused,
    );
    expect(refused.urls).toEqual([MN_DOWNLOADS_PAGE, LINK]);
  });

  it('a window whose rule is not two_year_dated is refused', async () => {
    const adapter = makeMnCfbAdapter(RECORDED);
    const ctx = context(fakeFetcher());
    await expect(
      collect(adapter.contributions(ctx, { ...window(), rule: 'latest_campaign' })),
    ).rejects.toThrow(MnCfbError);
  });

  it('a challenge or a robots refusal throws MnSourceRefused and yields no row', async () => {
    for (const answer of [
      { kind: 'challenge', status: 403 } as const,
      { kind: 'disallowed', reason: 'blocked_host' } as const,
    ]) {
      for (const which of ['page', 'file'] as const) {
        const adapter = makeMnCfbAdapter(RECORDED);
        const ctx = context(fakeFetcher({ [which]: answer }));
        await expect(collect(adapter.filers(ctx))).rejects.toThrow(MnSourceRefused);
      }
    }
  });

  it('the adapter writes nothing to the bucket and never calls fetch()', async () => {
    const fetcher = fakeFetcher();
    const bucket = createMemoryBucket();
    const adapter = makeMnCfbAdapter(RECORDED);
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    await collect(adapter.filers(ctx));
    await collect(adapter.contributions(ctx, window()));
    expect(bucket.keys()).toEqual([]);
    expect(fetcher.fetchCalls).toBe(0);
    expect(fetcher.downloadCalls).toBe(0);
    expect(adapter.report().datasets).toEqual({
      [MN_DATASET_ID]: { edition: TODAY, downloaded_on: TODAY, source_url: LINK },
    });
  });
});

/** The named rows raised to the receipt floor, so one row makes a receipt: these cases test naming and links, not amounts. */
function atFloor(rows: readonly StateContributionRow[]): StateContributionRow[] {
  return rows.map((row) =>
    row.organisationName === null
      ? row
      : { ...row, amountCents: Math.max(row.amountCents, ROW_FLOOR_CENTS) },
  );
}

describe('the mn-cfb join and links', () => {
  it("the report link is on a host of the scope's official_hosts", async () => {
    const { rows } = await run();
    const classified = classify(atFloor(rows), mnCfbProfile);
    expect(classified.unknownClasses).toEqual([]);
    const named = classified.rows.find((row) => row.organisationName !== null);
    if (named === undefined) throw new Error('no named row');
    const donors = donorIndex({
      state: 'MN',
      reviewedOn: '2026-12-01',
      sha256: 'a'.repeat(64),
      donors: [
        {
          key: 'state:MN:fixture-donor-1',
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
    expect(mnCfbProfile.reportUrl(named.reportId, named.filerId)).toBeNull();
    const built = buildStateReceipts({
      state: 'MN',
      scopeEntry: testScope,
      profile: mnCfbProfile,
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
    const classified = classify(atFloor(rows), mnCfbProfile).rows;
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
    if (pair === undefined) throw new Error('the rows hold no organisation under two spellings');
    const [reviewed, omitted] = [...pair].sort();
    const donors = donorIndex({
      state: 'MN',
      reviewedOn: '2026-12-01',
      sha256: 'a'.repeat(64),
      donors: [
        {
          key: 'state:MN:fixture-donor-1',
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
      state: 'MN',
      scopeEntry: testScope,
      profile: mnCfbProfile,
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
    const filer = filers[0];
    if (filer === undefined) throw new Error('no filer');
    const variant = filerNameVariants(filer.candidateName, 'last_first')[0];
    const chamber = mnCfbProfile.chamberOf(filer.officeText);
    if (chamber === null || variant === undefined) throw new Error('not a chamber filer');
    const someone = person({ firstName: 'Fixture', lastName: variant.last, chamber });
    const holder = person({
      personKey: 'openstates:fixture-2',
      firstName: variant.first,
      lastName: variant.last,
      chamber,
    });
    const { proposals, noFiler } = proposeLinks({
      persons: [someone, holder],
      filers,
      profile: mnCfbProfile,
      rule: 'two_year_dated',
      pairs: NO_PAIRS,
      today: TODAY,
    });
    // The file names no district, so only a full name in the chamber proposes a filer.
    expect(noFiler).toEqual([someone.personKey]);
    expect(proposals.length).toBeGreaterThan(0);
    for (const proposal of proposals) {
      expect(proposal).toMatchObject({
        personKey: holder.personKey,
        filerId: filer.filerId,
        tier: 'chamber_full_name',
        outcome: 'proposed',
      });
    }
    const used = usedLinks({
      state: mnCfbEntry.state,
      rule: 'two_year_dated',
      proposals,
      noFiler,
      entries: [],
      filers: new Map<string, StateFiler>(filers.map((f) => [f.filerId, f])),
    });
    expect(used.links).toEqual([]);
    expect(used.queue.filter((item) => item.personKey === someone.personKey)).toEqual([
      expect.objectContaining({ kind: 'state_no_filer', filerId: null }),
    ]);
    expect(
      used.queue.filter((item) => item.personKey === holder.personKey).map((item) => item.kind),
    ).toEqual(proposals.map(() => 'state_link_proposed'));
  });
});

describe('the mn-cfb entry and the saved files', () => {
  it('the entry names the adapter, its state and its profile, with no report link', () => {
    expect(mnCfbEntry.id).toBe('mn-cfb');
    expect(mnCfbEntry.state).toBe('MN');
    expect(mnCfbEntry.profile).toBe(mnCfbProfile);
    expect(mnCfbProfile.termYears).toBeNull();
    expect(mnCfbProfile.tiers).toEqual(['chamber_full_name', 'full_name']);
    expect(mnCfbProfile.datasets).toEqual([MN_DATASET_ID]);
    for (const column of MN_CONTRIBUTION_COLUMNS) {
      expect(CONTRIBUTIONS.header).toContain(column);
    }
  });

  it('every saved file has a sidecar of the six allowed keys, the file a cut and redacted original', async () => {
    const names = readdirSync(FIXTURE_DIR).sort();
    const files = names.filter((name) => !name.endsWith('.meta.json'));
    expect(files.filter((name) => name.startsWith('zz-'))).toEqual([]);
    expect(files).toEqual([
      'codes.json',
      'contributions.csv',
      'downloads-expenditures.html',
      'downloads.html',
      'expenditures.csv',
      'statewide-codes.json',
      'statewide-contributions.csv',
    ]);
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
      if (name === 'downloads.html' || name === 'downloads-expenditures.html') {
        expect(meta.url).toBe(MN_DOWNLOADS_PAGE);
      } else {
        expect(meta.url.startsWith(`${MN_DOWNLOADS_PAGE}?download=`)).toBe(true);
      }
      if (
        name === 'contributions.csv' ||
        name === 'expenditures.csv' ||
        name === 'statewide-contributions.csv'
      ) {
        expect(meta.originalSha256).toMatch(/^[0-9a-f]{64}$/);
        expect(meta.transformations?.some((entry) => entry.startsWith('cut to '))).toBe(true);
        expect(meta.transformations?.some((entry) => entry.startsWith('redacted: '))).toBe(true);
      }
    }
    for (const row of [...CONTRIBUTIONS.rows, ...STATEWIDE.rows]) {
      if (mnCfbProfile.classes[row['Contrib type'] ?? ''] === 'individual') {
        expect(row['Contributor']).toBe('Fixture Person');
        expect(row['Contrib Reg Num']).toBe('');
      }
      expect(['', '00000']).toContain(row['Contrib zip']);
    }
  });
});

describe('the mn-cfb contributor classifier', () => {
  const filerId = INDIVIDUAL_TEMPLATE['Recipient reg num'] ?? '';

  function individual(n: number, employer: string): Row {
    return {
      ...INDIVIDUAL_TEMPLATE,
      Contributor: `Fixture Person ${String(n)}`,
      'Contrib zip': '00000',
      'Contrib Employer name': employer,
      Amount: '100.0000',
    };
  }

  it('the employer reaches the classifier and not the row', async () => {
    const file: Table = {
      header: CONTRIBUTIONS.header,
      rows: [1, 2, 3, 4, 5, 6, 7].map((n) =>
        individual(n, n <= 6 ? 'FIXTURE EMPLOYER MARKER 1' : 'FIXTURE EMPLOYER 2'),
      ),
    };
    const classifier = recordingClassifier({ 'FIXTURE EMPLOYER MARKER 1': 'naics-54' });
    const { rows, report } = await run({
      file,
      filerIds: [filerId],
      deps: { ...RECORDED, classifier },
    });
    expect(classifier.texts).toContainEqual({
      kind: 'individual',
      employer: 'FIXTURE EMPLOYER MARKER 1',
      occupation: null,
    });
    const text = JSON.stringify(rows);
    for (const marker of ['MARKER', 'FIXTURE EMPLOYER', 'Fixture Person 1']) {
      expect(text).not.toContain(marker);
    }
    expect(rows.map((row) => [row.industryKey, row.amountCents, row.contributorsCapped])).toEqual([
      [null, 10_000, 1],
      ['naics-54', 60_000, 5],
    ]);
    expect(report.categoryCents).toEqual({ rule: 60_000, model: 0, none: 10_000 });
  });

  it('without the employer in the recorded field list it is not read', async () => {
    const classifier = recordingClassifier({ 'FIXTURE EMPLOYER MARKER 1': 'naics-54' });
    const { rows } = await run({
      file: { header: CONTRIBUTIONS.header, rows: [individual(1, 'FIXTURE EMPLOYER MARKER 1')] },
      filerIds: [filerId],
      deps: {
        ...recorded(CONTRIBUTIONS.header.filter((c) => c !== 'Contrib Employer name')),
        classifier,
      },
    });
    expect(classifier.texts).toEqual([{ kind: 'individual', employer: null, occupation: null }]);
    expect(rows.map((row) => row.industryKey)).toEqual([null]);
  });

  it('withholds person-shaped names and personal contact strings on organisation rows without classifying them', async () => {
    const classifier = recordingClassifier({ 'SMITH, JANE': 'naics-54' });
    const { rows } = await run({
      file: {
        header: CONTRIBUTIONS.header,
        rows: [
          { ...INDIVIDUAL_TEMPLATE, 'Contrib type': 'Other', Contributor: 'SMITH, JANE' },
          { ...INDIVIDUAL_TEMPLATE, 'Contrib type': 'Other', Contributor: '123 Main St' },
        ],
      },
      filerIds: [filerId],
      deps: { ...RECORDED, classifier },
    });
    expect(rows.map((row) => [row.organisationName, row.industryKey])).toEqual([
      [null, null],
      [null, null],
    ]);
    expect(classifier.texts).toEqual([]);
  });
});

describe('the mn-cfb expenditures', () => {
  /** The rows the adapter keeps for a window: the fixture filers' rows dated in it. */
  function keptExpense(row: Row): boolean {
    const date = parseMnDate(row['Date'] ?? '');
    return (
      FIXTURE_FILER_IDS.includes(row['Committee reg num'] ?? '') &&
      date !== null &&
      date >= PERIOD.from &&
      date <= PERIOD.to
    );
  }

  async function spend(opts: { expenditures?: Answer; windows?: readonly StateWindow[] } = {}) {
    const fetcher = fakeFetcher({
      page: FULL_PAGE,
      ...(opts.expenditures === undefined ? {} : { expenditures: opts.expenditures }),
    });
    const adapter = makeMnCfbAdapter(RECORDED);
    const bucket = createMemoryBucket();
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    await collect(adapter.filers(ctx));
    const reads = [];
    for (const w of opts.windows ?? [window()]) {
      reads.push(await collect(adapter.expenditures(ctx, w)));
    }
    return { adapter, fetcher, bucket, reads, rows: reads[0] ?? [], report: adapter.report() };
  }

  function lines(rows: Awaited<ReturnType<typeof spend>>['rows'], w: StateWindow = window()) {
    return buildStateSpendingLines({
      scope: 'MN',
      profile: mnCfbProfile,
      stateSiteUrl: testScope.state_site_url,
      reads: [{ window: w, rows, totals: [] }],
      purposeMap: NO_PURPOSE_MAP,
      now: NOW.toISOString(),
    });
  }

  it('the expenditure read selects no vendor city or state and no in-kind or committee description', () => {
    for (const column of [
      'Vendor city',
      'Vendor state',
      'In-kind descr',
      'Affected committee name',
    ]) {
      expect(MN_EXPENDITURE_COLUMNS).not.toContain(column);
    }
    for (const column of MN_EXPENDITURE_COLUMNS) {
      expect(EXPENDITURES.header).toContain(column);
    }
  });

  it("the expenditures file is linked from the page's own section and read once for every window", async () => {
    expect(EXP_LINK.startsWith(`${MN_DOWNLOADS_PAGE}?download=`)).toBe(true);
    expect(EXP_LINK).not.toBe(LINK);
    const earlier: StateWindow = {
      ...window(),
      cycle: PERIOD.cycle - 2,
      from: `${String(PERIOD.cycle - 3)}-01-01`,
      to: `${String(PERIOD.cycle - 2)}-12-31`,
    };
    const { fetcher, reads, bucket } = await spend({ windows: [window(), earlier] });
    expect(fetcher.urls).toEqual([MN_DOWNLOADS_PAGE, LINK, EXP_LINK]);
    expect(fetcher.fetchCalls).toBe(0);
    expect(bucket.keys()).toEqual([]);
    const expected = EXPENDITURES.rows.filter(keptExpense);
    expect(expected.length).toBeGreaterThan(0);
    expect(
      (reads[0] ?? []).map((row) => [row.filerId, row.reportId, row.date, row.amountCents]),
    ).toEqual(
      expected.map((row) => [
        row['Committee reg num'] ?? '',
        row['Year'] ?? '',
        row['Date'] ?? '',
        parseCents(cleanAmount(row['Amount'] ?? '')),
      ]),
    );
    expect(reads[1]).toEqual([]);
  });

  it('the expenditure type maps to a purpose by code only: a contribution made is a contribution, every other type not_categorised', async () => {
    const { rows } = await spend();
    for (const row of rows) {
      expect(Object.hasOwn(MN_PURPOSE_CLASSES, row.purposeCode ?? ''), row.purposeCode ?? '').toBe(
        true,
      );
    }
    const built = lines(rows);
    const byPurpose = new Map(built.lines.map((line) => [line.purpose, line]));
    expect([...byPurpose.keys()].sort()).toEqual(['contributions', 'not_categorised']);
    expect(byPurpose.get('contributions')?.basis).toBe('filed_code');
    expect(byPurpose.get('not_categorised')?.basis).toBe('none');
    const unknown = { ...(EXPENDITURES.rows.find(keptExpense) ?? {}), Type: 'Fixture Type' };
    const out = await spend({
      expenditures: encodeCsv({ header: EXPENDITURES.header, rows: [unknown] }),
    });
    expect(lines(out.rows).report.rows.unknown_code).toBe(1);
  });

  it('no vendor is named and, with no report summary, every line reads no_second_source', async () => {
    const { adapter, rows } = await spend();
    expect('expenditureTotals' in adapter).toBe(false);
    const built = lines(rows);
    expect(built.payees).toEqual([]);
    for (const line of built.lines) {
      expect(line.totals_agreement).toBe('no_second_source');
    }
    const text = JSON.stringify(built);
    for (const value of ['Fixture', 'Testville', '00000']) {
      expect(text).not.toContain(value);
    }
  });

  it("another entity's rows are skipped, and a row whose date or amount cannot be read is yielded unreadable by its year", async () => {
    const base = EXPENDITURES.rows.find(keptExpense);
    if (base === undefined) throw new Error('no kept expenditure');
    const { rows } = await spend({
      expenditures: encodeCsv({
        header: EXPENDITURES.header,
        rows: [
          { ...base, 'Entity type': 'PCF' },
          { ...base, Date: '' },
          { ...base, Amount: 'N/A' },
          base,
        ],
      }),
    });
    expect(rows.map((row) => [row.date, Number.isNaN(row.amountCents)])).toEqual([
      ['', false],
      [base['Date'] ?? '', true],
      [base['Date'] ?? '', false],
    ]);
    expect(lines(rows).report.rows.unreadable).toBe(2);
  });

  it('an expenditure column missing from the header fails with MnFieldsChanged', async () => {
    const header = EXPENDITURES.header.filter((column) => column !== 'Amount');
    await expect(
      spend({ expenditures: encodeCsv({ header, rows: EXPENDITURES.rows }) }),
    ).rejects.toMatchObject({ name: 'MnFieldsChanged', column: 'Amount' });
  });

  it('passes a 60s headers timeout for cfb.mn.gov stream requests', async () => {
    expect(MN_HEADERS_TIMEOUT_MS).toBe(60_000);
    const { fetcher } = await spend();
    expect(fetcher.urls).toEqual([MN_DOWNLOADS_PAGE, LINK, EXP_LINK]);
    expect(fetcher.headersTimeouts).toEqual([60_000, 60_000, 60_000]);
  });
});
