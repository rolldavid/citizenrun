// The Wisconsin adapter (`wi-ethics`, PIPE-money-state) on the cut, redacted copies of Sunshine's
// downloads under __fixtures__/wi: the state candidates' registrations (a legislative and a
// statewide candidate of the cut, two candidates for offices not covered) and one month's
// contributions. The filers by office and district, the classes as filed, the dropped categories,
// the month ranges and the row cap, the header checks, the join tiers (statewide included) and the
// receipt links. No case fetches: a fake fetcher streams each download from the saved files.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { parse as parseCsv } from 'csv-parse/sync';
import { createLogger, looksPersonal } from '@citizenrun/shared';
import { ROW_FLOOR_CENTS } from '@citizenrun/shared/funding';
import { hostAllowed } from '@citizenrun/shared/record';
import { describe, expect, it, onTestFinished } from 'vitest';
import { SourceEntrySchema } from '../../lib/data-files.ts';
import type { SourceEntry } from '../../lib/data-files.ts';
import type { FetchRequest, FetchResult, Fetcher, StreamResult } from '../../lib/fetch/types.ts';
import { repoRoot } from '../../lib/paths.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  WI_COMMITTEES_URL,
  WI_CONTRIBUTION_CATEGORIES,
  WI_DATASET_ID,
  WI_EXPORT_ROW_CAP,
  WI_FIRST_YEAR,
  WI_NOT_CONTRIBUTION,
  WI_TRANSACTIONS_PAGE,
  WI_UNCLASSIFIED,
  WiEthicsError,
  WiExportFailed,
  WiFieldsChanged,
  WiSourceNotCleared,
  WiSourceRefused,
  cleanAmount,
  latestEvent,
  makeWiEthicsAdapter,
  parseBallotEvents,
  parseWiDate,
  wiEthicsEntry,
  wiEthicsProfile,
  wiMonthRanges,
  wiReportId,
  wiTransactionsUrl,
} from '../../sources/states/wi-ethics.ts';
import type { WiAdapterDeps } from '../../sources/states/wi-ethics.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { SidecarSchema, readSavedSample } from '../../testing/saved-sample.ts';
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
  scope: 'WI',
  topic_lines_live: false,
  window_rule: 'two_year_dated',
  topics_matched_on: null,
  official_hosts: ['fixture.example'],
  totals_as_filed: false,
  state_site_url: 'https://fixture.example/search',
};

const FIXTURE_DIR = join(import.meta.dirname, '__fixtures__', 'wi');
const NOW = new Date('2026-12-21T12:00:00.000Z');
const TODAY = '2026-12-21';
const NO_PAIRS: ReadonlySet<string> = new Set();
const CYCLES_SINCE_2018 = [2018, 2020, 2022, 2024, 2026];
const NAME = 'Contributor Name (-> Related Payer Name if applicable)';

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

function encodeCsv(table: Table): Buffer {
  const lines = [table.header, ...table.rows.map((row) => table.header.map((c) => row[c] ?? ''))];
  return Buffer.from(`${lines.map((cells) => cells.map(csvField).join(',')).join('\n')}\n`);
}

const COMMITTEES_BYTES = readFileSync(join(FIXTURE_DIR, 'committees.csv'));
const TRANSACTIONS_BYTES = readFileSync(join(FIXTURE_DIR, 'transactions.csv'));
const COMMITTEES = csvTable(COMMITTEES_BYTES);
const TRANSACTIONS = csvTable(TRANSACTIONS_BYTES);
const CODES = JSON.parse(readFileSync(join(FIXTURE_DIR, 'codes.json'), 'utf8')) as Record<
  string,
  Record<string, unknown>
>;
/** The month the cut was taken from, as its sidecar's URL names it. */
const META = SidecarSchema.parse(
  JSON.parse(readFileSync(join(FIXTURE_DIR, 'transactions.csv.meta.json'), 'utf8')),
);
const CUT_URL = META.url;
const CYCLE = 2026;
const PERIOD = { from: '2025-01-01', to: '2026-12-31', cycle: CYCLE };

/** The covered registrations of the fixture: each by its candidate, office and district. */
const COVERED = new Map(
  COMMITTEES.rows.flatMap((row) => {
    const event = latestEvent(parseBallotEvents(row['Ballot events'] ?? ''));
    if (event === null) return [];
    const covered =
      wiEthicsProfile.chamberOf(event.office) !== null ||
      wiEthicsProfile.statewideOfficeOf?.(event.office) !== null;
    return covered ? [[row['Registrant ID'] ?? '', event] as const] : [];
  }),
);

function classOf(row: Row): string {
  const filed = row['Contributor Entity Type'] ?? '';
  return filed === '' ? WI_UNCLASSIFIED : filed;
}

function categoryOf(row: Row): string | undefined {
  const code = classOf(row);
  return Object.hasOwn(wiEthicsProfile.classes, code) ? wiEthicsProfile.classes[code] : undefined;
}

/** The rows the adapter keeps: covered filers' contributions of a kept category. */
function kept(row: Row): boolean {
  return (
    COVERED.has(row['Registrant ID'] ?? '') &&
    row['Transaction Type'] === 'Contribution' &&
    WI_CONTRIBUTION_CATEGORIES.has(row['Transaction Category'] ?? '') &&
    parseWiDate(row['Date'] ?? '') !== null
  );
}

function centsOf(row: Row): number {
  return parseCents(cleanAmount(row['Amount'] ?? ''));
}

const FILER_IDS = [
  ...new Set(TRANSACTIONS.rows.filter(kept).map((row) => row['Registrant ID'] ?? '')),
].sort();

function window(filerIds: readonly string[] = FILER_IDS): StateWindow {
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
// The fake fetcher and context

type Answer = Buffer | StreamResult;

type FakeFetcher = Fetcher & { readonly urls: string[]; readonly refused: () => number };

function headerOnly(): Buffer {
  return encodeCsv({ header: TRANSACTIONS.header, rows: [] });
}

/** A fetcher streaming the saved registrations, the cut's month, and every other month as a header only. */
function fakeFetcher(answers: Readonly<Record<string, Answer>> = {}): FakeFetcher {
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
      expect(req.class).toBe('dataset');
      const answer =
        answers[req.url] ??
        (req.url === WI_COMMITTEES_URL
          ? COMMITTEES_BYTES
          : req.url === CUT_URL
            ? TRANSACTIONS_BYTES
            : headerOnly());
      if (!Buffer.isBuffer(answer)) return answer;
      await consume(Readable.from([answer]), {
        status: 200,
        contentType: 'text/csv',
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
    id: WI_DATASET_ID,
    kind: 'dataset',
    name: 'Fixture dataset',
    publisher: 'Fixture publisher',
    url: WI_TRANSACTIONS_PAGE,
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
    answers?: Readonly<Record<string, Answer>>;
    filerIds?: readonly string[];
    deps?: WiAdapterDeps;
    fields?: readonly string[] | null;
  } = {},
) {
  const fetcher = fakeFetcher(opts.answers);
  const bucket = createMemoryBucket();
  const adapter = makeWiEthicsAdapter({
    sources: () => Promise.resolve([sourceEntry(opts.fields === undefined ? null : opts.fields)]),
    ...opts.deps,
  });
  const ctx = context(fetcher, bucket);
  const filers = await collect(adapter.filers(ctx));
  const rows = await collect(adapter.contributions(ctx, window(opts.filerIds)));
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
    officeKey: 'wi-fixture-office',
    chamber: 'house',
    district: 1,
    raceKey: null,
    electionKey: null,
    electionYear: null,
    ...extra,
  };
}

function rowWhere(predicate: (row: Row) => boolean, what: string): Row {
  const row = TRANSACTIONS.rows.find(predicate);
  if (row === undefined) throw new Error(`the fixture holds no ${what}`);
  return row;
}

function withRows(rows: Row[]): Readonly<Record<string, Answer>> {
  return { [CUT_URL]: encodeCsv({ header: TRANSACTIONS.header, rows }) };
}

// ---------------------------------------------------------------------------------------------

describe('the wi-ethics parsers', () => {
  it('addresses, phones and emails are dropped at parse', async () => {
    const { rows, filers, report } = await run();
    expect(rows.length).toBeGreaterThan(0);
    for (const text of stringsOf({ rows, filers, report })) {
      expect(looksPersonal(text)).toBe(false);
    }
  });

  it("an individual's rows leave the adapter only as one total per filer and class, with no name", async () => {
    const { rows } = await run();
    const totalClasses = Object.entries(wiEthicsProfile.classes)
      .filter(([, category]) => category === 'individual' || category === 'unclassified')
      .map(([code]) => code);
    const totals = rows.filter((row) => totalClasses.includes(row.contributorClass));
    expect(totals.length).toBeGreaterThan(0);
    const keys = totals.map(
      (row) => `${row.filerId}|${row.contributorClass}|${row.industryKey ?? ''}`,
    );
    expect(new Set(keys).size).toBe(keys.length);
    for (const row of totals) {
      expect(row.organisationName).toBeNull();
      const expected = TRANSACTIONS.rows
        .filter(
          (r) =>
            kept(r) && r['Registrant ID'] === row.filerId && classOf(r) === row.contributorClass,
        )
        .reduce((sum, r) => sum + centsOf(r), 0);
      expect(row.amountCents).toBe(expected);
    }
    expect(JSON.stringify(rows)).not.toContain('Fixture Person');
  });

  it("every class in the capture's codes file is in the profile, mapped by the filed text only", () => {
    const filed = Object.keys(CODES['Contributor Entity Type'] ?? {});
    expect(filed.length).toBeGreaterThan(0);
    for (const code of filed) {
      const key = code === '' ? WI_UNCLASSIFIED : code;
      expect(Object.hasOwn(wiEthicsProfile.classes, key), code).toBe(true);
    }
    expect(wiEthicsProfile.classes['Individual']).toBe('individual');
    expect(wiEthicsProfile.classes['Anonymous']).toBe('unclassified');
  });

  it("every category in the capture's codes file is a contribution or dropped by its reason", () => {
    for (const category of Object.keys(CODES['Transaction Category'] ?? {})) {
      expect(
        WI_CONTRIBUTION_CATEGORIES.has(category) || Object.hasOwn(WI_NOT_CONTRIBUTION, category),
        category,
      ).toBe(true);
    }
  });

  it("a report's superseded amendment adds no row: the download holds each report as last filed", async () => {
    expect(wiEthicsProfile.duplicateRule).toBe('none');
    const { rows, report } = await run();
    const total = rows.reduce((sum, row) => sum + row.amountCents, 0);
    expect(total).toBe(TRANSACTIONS.rows.filter(kept).reduce((sum, r) => sum + centsOf(r), 0));
    expect(report.duplicatesRemoved).toBe(0);
  });

  it('loans, refunds, transfers and other income are dropped and counted, and rows of filers not covered add no row', async () => {
    const template = rowWhere((row) => kept(row), 'contribution');
    const { rows, report, filers } = await run({
      answers: withRows([
        { ...template, 'Transaction Category': 'Personal Loan' },
        { ...template, 'Transaction Category': 'Returned Contribution' },
        { ...template, 'Transaction Category': 'Local Office' },
        { ...template, 'Transaction Category': 'Other Income' },
        { ...template, 'Registrant ID': '0999999' },
        { ...template, Date: 'not a date' },
      ]),
    });
    expect(rows).toEqual([]);
    expect(filers).toEqual([]);
    expect(report.rowsDropped).toEqual([
      { reason: 'loan', count: 1 },
      { reason: 'other_income', count: 1 },
      { reason: 'refund', count: 1 },
      { reason: 'row_invalid', count: 1 },
      { reason: 'transfer', count: 1 },
    ]);
  });

  it("a non-individual's name that reads as an address, a person's name or a related-payer pair is withheld and never classified, while an organisation word keeps it", async () => {
    const template = rowWhere(
      (row) => kept(row) && categoryOf(row) === 'organisation',
      "organisation's contribution",
    );
    const classifier = recordingClassifier({ 'Acme, Inc.': 'Z9000' });
    const { rows, report } = await run({
      answers: withRows([
        { ...template, [NAME]: '123 Fixture St' },
        { ...template, [NAME]: 'Smith, Jane' },
        { ...template, [NAME]: 'Smith, Jane -> Acme PAC' },
        { ...template, [NAME]: 'Acme, Inc.' },
      ]),
      deps: { classifier },
    });
    expect(rows).toHaveLength(4);
    expect(rows.map((row) => row.organisationName)).toEqual([null, null, null, 'Acme, Inc.']);
    expect(classifier.texts).toEqual([
      { kind: 'organisation', name: 'Acme, Inc.', connectedOrg: null },
    ]);
    expect(report.rowsDropped).toContainEqual({ reason: 'entity_unnamed', count: 3 });
  });

  it("the downloads' amounts, dates, ballot events and reports are read exactly", () => {
    expect(cleanAmount('169606.2')).toBe('169606.2');
    expect(cleanAmount('$1,000.00')).toBe('1000.00');
    expect(parseWiDate('10/30/2026')).toBe('2026-10-30');
    expect(parseWiDate('02/30/2026')).toBeNull();
    const events = parseBallotEvents(
      '2026 Fall Primary (Date: 08/11/2026, Type: Election) - State Senate / State Senate, District No. 01\n' +
        '2026 Fall General (Date: 11/03/2026, Type: Election) - State Senate / State Senate, District No. 01',
    );
    expect(events).toEqual([
      { date: '2026-08-11', office: 'State Senate', district: '1' },
      { date: '2026-11-03', office: 'State Senate', district: '1' },
    ]);
    expect(latestEvent(events)?.date).toBe('2026-11-03');
    expect(
      parseBallotEvents('2026 Fall General (Date: 11/03/2026, Type: Election) - Governor'),
    ).toEqual([{ date: '2026-11-03', office: 'Governor', district: null }]);
    expect(
      wiReportId('2023 January Continuing (ID: 128839)\nTermination Report (ID: 132912)'),
    ).toBe('2023 January Continuing 128839');
  });
});

describe('the wi-ethics filers', () => {
  it('every covered registration with a contribution is a filer with its office and district and no election year', async () => {
    const { filers } = await run();
    expect(filers.map((f) => f.filerId)).toEqual(FILER_IDS);
    for (const filer of filers) {
      const event = COVERED.get(filer.filerId);
      expect(filer.officeText).toBe(event?.office);
      expect(filer.electionYear).toBeNull();
    }
    const uncovered = COMMITTEES.rows.filter((row) => !COVERED.has(row['Registrant ID'] ?? ''));
    expect(uncovered.length).toBeGreaterThan(0);
  });

  it('a statewide filer is resolved to its office type and a legislative one is not', async () => {
    const { filers } = await run();
    const statewide = filers.filter((f) => wiEthicsProfile.chamberOf(f.officeText) === null);
    const legislative = filers.filter((f) => wiEthicsProfile.chamberOf(f.officeText) !== null);
    expect(statewide.length).toBeGreaterThan(0);
    expect(legislative.length).toBeGreaterThan(0);
    for (const filer of statewide) {
      expect(wiEthicsProfile.statewideOfficeOf?.(filer.officeText)).not.toBeNull();
      expect(filer.district).toBeNull();
    }
    for (const filer of legislative) {
      expect(wiEthicsProfile.statewideOfficeOf?.(filer.officeText)).toBeNull();
      expect(filer.district).toMatch(/^[0-9]+$/u);
    }
    expect(wiEthicsProfile.statewideOfficeOf?.('Governor')).toBe('governor');
    expect(wiEthicsProfile.statewideOfficeOf?.('Supreme Court')).toBe('state-appellate-judge');
    expect(wiEthicsProfile.statewideOfficeOf?.('Circuit Court')).toBeNull();
    expect(wiEthicsProfile.chamberOf('State Assembly')).toBe('house');
    expect(wiEthicsProfile.chamberOf('State Senate')).toBe('senate');
  });

  it('a statewide person is linked only through office_full_name or full_name, and a legislator never through office_full_name', async () => {
    const { filers } = await run();
    const filer = filers.find((f) => wiEthicsProfile.chamberOf(f.officeText) === null);
    if (filer === undefined) throw new Error('no statewide filer');
    const variant = filerNameVariants(filer.candidateName, wiEthicsProfile.nameFormat)[0];
    if (variant === undefined) throw new Error('no name variant');
    const statewide = person({
      personKey: 'wikidata:Q1',
      firstName: variant.first,
      lastName: variant.last,
      chamber: null,
      district: null,
      officeTypeId: wiEthicsProfile.statewideOfficeOf?.(filer.officeText) ?? '',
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
      profile: wiEthicsProfile,
      rule: 'two_year_dated',
      pairs: NO_PAIRS,
      today: TODAY,
    });
    const ofStatewide = proposals.filter((p) => p.personKey === statewide.personKey);
    expect(ofStatewide.length).toBeGreaterThan(0);
    expect(
      ofStatewide.every((p) => p.tier === 'office_full_name' && p.filerId === filer.filerId),
    ).toBe(true);
    expect(ofStatewide.map((p) => p.cycle)).toEqual(CYCLES_SINCE_2018);
    const ofLegislator = proposals.filter((p) => p.personKey === legislator.personKey);
    expect(ofLegislator.every((p) => p.tier !== 'office_full_name')).toBe(true);
  });
});

describe('the wi-ethics totals check', () => {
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

describe('the wi-ethics downloads and the source', () => {
  it("the registrations are read once, then every month from the first year read to the run's day", async () => {
    const { fetcher } = await run();
    const months = wiMonthRanges(TODAY);
    expect(months[0]).toEqual({
      from: `${String(WI_FIRST_YEAR)}-01-01`,
      to: `${String(WI_FIRST_YEAR)}-01-31`,
    });
    expect(months.at(-1)).toEqual({ from: '2026-12-01', to: TODAY });
    expect(fetcher.urls).toEqual([
      WI_COMMITTEES_URL,
      ...months.map((range) => wiTransactionsUrl(range.from, range.to)),
    ]);
    expect(fetcher.urls).toContain(CUT_URL);
  });

  it('a month that reaches the row cap is read again in halves, and a day that reaches it fails the run', async () => {
    const cut = wiMonthRanges(TODAY).find(
      (range) => wiTransactionsUrl(range.from, range.to) === CUT_URL,
    );
    if (cut === undefined) throw new Error('the cut is not a month');
    // The reader builds one error per skipped line; without stack traces the capped files read fast.
    const { stackTraceLimit } = Error;
    onTestFinished(() => {
      Error.stackTraceLimit = stackTraceLimit;
    });
    Error.stackTraceLimit = 0;
    // A download of exactly the cap's number of records (each a line the reader counts and skips).
    const capped = Buffer.concat([headerOnly(), Buffer.from('x\n'.repeat(WI_EXPORT_ROW_CAP))]);
    const first = { from: cut.from, to: `${cut.from.slice(0, 8)}16` };
    const second = { from: `${cut.from.slice(0, 8)}17`, to: cut.to };
    const split = await run({
      answers: {
        [CUT_URL]: capped,
        [wiTransactionsUrl(first.from, first.to)]: TRANSACTIONS_BYTES,
      },
    });
    expect(split.fetcher.urls).toContain(wiTransactionsUrl(first.from, first.to));
    expect(split.fetcher.urls).toContain(wiTransactionsUrl(second.from, second.to));
    const plain = await run();
    expect(split.rows).toEqual(plain.rows);
    const day = { from: '2026-12-01', to: '2026-12-01' };
    const answers: Record<string, Answer> = {};
    for (const range of [
      { from: '2026-12-01', to: TODAY },
      { from: '2026-12-01', to: '2026-12-11' },
      { from: '2026-12-01', to: '2026-12-06' },
      { from: '2026-12-01', to: '2026-12-03' },
      { from: '2026-12-01', to: '2026-12-02' },
      day,
    ]) {
      answers[wiTransactionsUrl(range.from, range.to)] = capped;
    }
    await expect(run({ answers })).rejects.toBeInstanceOf(WiExportFailed);
  }, 30_000);

  it('a selected column missing from a header fails with WiFieldsChanged', async () => {
    const header = TRANSACTIONS.header.filter((column) => column !== 'Amount');
    await expect(
      run({ answers: { [CUT_URL]: encodeCsv({ header, rows: [] }) } }),
    ).rejects.toBeInstanceOf(WiFieldsChanged);
    const committees = csvTable(COMMITTEES_BYTES);
    const cHeader = committees.header.filter((column) => column !== 'Ballot events');
    await expect(
      run({ answers: { [WI_COMMITTEES_URL]: encodeCsv({ header: cHeader, rows: [] }) } }),
    ).rejects.toBeInstanceOf(WiFieldsChanged);
  });

  it('a challenge or a robots refusal throws WiSourceRefused and yields no row', async () => {
    await expect(
      run({ answers: { [WI_COMMITTEES_URL]: { kind: 'challenge' } as StreamResult } }),
    ).rejects.toBeInstanceOf(WiSourceRefused);
  });

  it('a register entry that is missing, forbidden or link only requests nothing', async () => {
    for (const sources of [
      [],
      [sourceEntry(null, { forbidden: true })],
      [sourceEntry(null, { link_only: true })],
    ]) {
      const fetcher = fakeFetcher();
      const adapter = makeWiEthicsAdapter({ sources: () => Promise.resolve(sources) });
      await expect(collect(adapter.filers(context(fetcher)))).rejects.toBeInstanceOf(
        WiSourceNotCleared,
      );
      expect(fetcher.urls).toEqual([]);
    }
  });

  it('a window whose rule is not two_year_dated is refused', async () => {
    const adapter = makeWiEthicsAdapter({ sources: () => Promise.resolve([sourceEntry(null)]) });
    await expect(
      collect(
        adapter.contributions(context(fakeFetcher()), { ...window(), rule: 'latest_campaign' }),
      ),
    ).rejects.toBeInstanceOf(WiEthicsError);
  });

  it('the cap check counts skipped CSV error lines and fails closed when committees reach the cap', async () => {
    const cut = wiMonthRanges(TODAY).find(
      (range) => wiTransactionsUrl(range.from, range.to) === CUT_URL,
    );
    if (cut === undefined) throw new Error('the cut is not a month');
    const first = { from: cut.from, to: `${cut.from.slice(0, 8)}16` };
    const second = { from: `${cut.from.slice(0, 8)}17`, to: cut.to };
    // Nine valid records plus one unclosed-quote CSV error reach a cap of ten (above committees).
    const cap = 10;
    const withCsvError = Buffer.concat([
      headerOnly(),
      Buffer.from(`${'x\n'.repeat(cap - 1)}"unclosed\n`),
    ]);
    const split = await run({
      answers: {
        [CUT_URL]: withCsvError,
        [wiTransactionsUrl(first.from, first.to)]: TRANSACTIONS_BYTES,
      },
      deps: { rowCap: cap },
    });
    expect(split.fetcher.urls).toContain(wiTransactionsUrl(first.from, first.to));
    expect(split.fetcher.urls).toContain(wiTransactionsUrl(second.from, second.to));

    await expect(
      run({
        deps: { rowCap: COMMITTEES.rows.length },
      }),
    ).rejects.toBeInstanceOf(WiExportFailed);
  });

  it('closed prior cycles are cached in the bucket without personal data so a later run skips them', async () => {
    const bucket = createMemoryBucket();
    const firstFetcher = fakeFetcher();
    const firstAdapter = makeWiEthicsAdapter({
      sources: () => Promise.resolve([sourceEntry(null)]),
    });
    const firstCtx = context(firstFetcher, bucket);
    const firstFilers = await collect(firstAdapter.filers(firstCtx));
    const firstRows = await collect(firstAdapter.contributions(firstCtx, window()));

    // Cached objects hold only closed cycles and zero personal data or raw CSV files.
    const keys = bucket.keys();
    expect(keys.length).toBe(4);
    expect(keys.every((key) => key.startsWith(`datasets/${WI_DATASET_ID}/`))).toBe(true);
    for (const key of keys) {
      const text = Buffer.from((await bucket.getBytes(key)) ?? new Uint8Array()).toString('utf8');
      expect(looksPersonal(text)).toBe(false);
      expect(text).not.toContain('Fixture Person');
    }

    // Second run against the same bucket reads registrations and only the live cycle's months.
    const secondFetcher = fakeFetcher();
    const secondAdapter = makeWiEthicsAdapter({
      sources: () => Promise.resolve([sourceEntry(null)]),
    });
    const secondCtx = context(secondFetcher, bucket);
    const secondFilers = await collect(secondAdapter.filers(secondCtx));
    const secondRows = await collect(secondAdapter.contributions(secondCtx, window()));

    expect(secondFilers).toEqual(firstFilers);
    expect(secondRows).toEqual(firstRows);
    const liveMonths = wiMonthRanges(TODAY).filter((range) => range.from >= '2025-01-01');
    expect(secondFetcher.urls).toEqual([
      WI_COMMITTEES_URL,
      ...liveMonths.map((range) => wiTransactionsUrl(range.from, range.to)),
    ]);
  });

  it('the adapter never stores raw CSV bytes in the bucket and never calls fetch()', async () => {
    const { fetcher, bucket } = await run();
    expect(fetcher.refused()).toBe(0);
    expect(bucket.keys().every((key) => !key.startsWith('raw/') && !key.endsWith('.csv'))).toBe(
      true,
    );
  });
});

describe('the wi-ethics join and links', () => {
  it("the report link is on a host of the scope's official_hosts", async () => {
    const { rows } = await run();
    const classified = classify(atFloor(rows), wiEthicsProfile);
    expect(classified.unknownClasses).toEqual([]);
    const named = classified.rows.find((row) => row.organisationName !== null);
    if (named === undefined) throw new Error('no named row');
    const donors = donorIndex({
      state: 'WI',
      reviewedOn: '2026-12-01',
      sha256: 'a'.repeat(64),
      donors: [
        {
          key: 'state:WI:fixture-donor-1',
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
    expect(wiEthicsProfile.reportUrl(named.reportId, named.filerId)).toBeNull();
    const built = buildStateReceipts({
      state: 'WI',
      scopeEntry: testScope,
      profile: wiEthicsProfile,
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
    const classified = classify(atFloor(rows), wiEthicsProfile).rows;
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
      state: 'WI',
      reviewedOn: '2026-12-01',
      sha256: 'a'.repeat(64),
      donors: [
        {
          key: 'state:WI:fixture-donor-1',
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
      state: 'WI',
      scopeEntry: testScope,
      profile: wiEthicsProfile,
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
    const filer = filers.find((f) => wiEthicsProfile.chamberOf(f.officeText) !== null);
    if (filer === undefined) throw new Error('no legislative filer');
    const family =
      filerNameVariants(filer.candidateName, wiEthicsProfile.nameFormat)[0]?.last ?? null;
    if (family === null) throw new Error('no family name');
    const someone = person({
      firstName: 'Fixture',
      lastName: family,
      chamber: wiEthicsProfile.chamberOf(filer.officeText),
      district: Number(filer.district),
    });
    const { proposals, noFiler } = proposeLinks({
      persons: [someone],
      filers,
      profile: wiEthicsProfile,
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
      state: wiEthicsEntry.state,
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

describe('the wi-ethics entry, the saved files and the contributor classifier', () => {
  it("the report dates file parses, ascending, from the Ethics Commission's calendar", () => {
    const file = loadStateReportDates(repoRoot(), ['WI']).get('WI');
    expect(file?.state).toBe('WI');
    expect(new URL(file?.source_url ?? 'https://invalid.example').host).toBe('ethics.wi.gov');
    const dates = file?.dates.map((entry) => entry.date) ?? [];
    expect(dates.length).toBeGreaterThan(0);
    expect([...dates].sort()).toEqual(dates);
  });

  it('the entry names the adapter, its state and its profile, with no report link', () => {
    expect(wiEthicsEntry).toMatchObject({ id: 'wi-ethics', state: 'WI', profile: wiEthicsProfile });
    expect(wiEthicsProfile.datasets).toEqual([WI_DATASET_ID]);
  });

  it('every saved file has a sidecar of the six allowed keys, the file a cut and redacted original', async () => {
    const names = readdirSync(FIXTURE_DIR).filter((name) => !name.endsWith('.meta.json'));
    expect(names.sort()).toEqual(['codes.json', 'committees.csv', 'transactions.csv']);
    for (const name of names) {
      const sample = await readSavedSample(join(FIXTURE_DIR, name));
      const meta = SidecarSchema.parse(
        JSON.parse(readFileSync(join(FIXTURE_DIR, `${name}.meta.json`), 'utf8')),
      );
      expect(meta.sha256).toBe(sample.meta.sha256);
      if (name.endsWith('.csv')) {
        expect(meta.transformations?.some((entry) => entry.startsWith('cut to '))).toBe(true);
        expect(meta.transformations?.some((entry) => entry.startsWith('redacted: '))).toBe(true);
      }
    }
  });

  it("an individual's occupation reaches the classifier when the register records it, and contributors are counted", async () => {
    const template = rowWhere(
      (row) => kept(row) && classOf(row) === 'Individual',
      "individual's contribution",
    );
    const classifier = recordingClassifier({ Fixture: 'Z9000' });
    const { rows } = await run({
      answers: withRows([template]),
      deps: { classifier },
      fields: TRANSACTIONS.header,
    });
    expect(classifier.texts).toEqual([
      { kind: 'individual', employer: null, occupation: 'Fixture' },
    ]);
    expect(rows).toEqual([
      expect.objectContaining({ organisationName: null, contributorsCapped: 1 }),
    ]);
  });

  it('without the occupation in the recorded field list no individual text reaches the classifier', async () => {
    const template = rowWhere(
      (row) => kept(row) && classOf(row) === 'Individual',
      "individual's contribution",
    );
    const classifier = recordingClassifier({ Fixture: 'Z9000' });
    const { rows } = await run({ answers: withRows([template]), deps: { classifier } });
    expect(classifier.texts).toEqual([{ kind: 'individual', employer: null, occupation: null }]);
    expect(rows[0]?.industryKey).toBeNull();
  });
});
