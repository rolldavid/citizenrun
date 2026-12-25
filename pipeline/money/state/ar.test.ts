// The Arkansas adapter (`ar-sos`, PIPE-money-state) on the cut, redacted copy of the portal's
// contributions and loans file under __fixtures__/ar: the candidates' committees as filers with no
// office, the classes as filed, the dropped transaction types, the superseded transactions, the
// header check, the form session's exports, the join on full names and the receipt links. No case
// fetches: a fake form session serves each filing year's file from the saved one.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseCsv } from 'csv-parse/sync';
import { createLogger, looksPersonal } from '@citizenrun/shared';
import { ROW_FLOOR_CENTS } from '@citizenrun/shared/funding';
import { hostAllowed } from '@citizenrun/shared/record';
import { describe, expect, it } from 'vitest';
import { SourceEntrySchema } from '../../lib/data-files.ts';
import type { SourceEntry } from '../../lib/data-files.ts';
import { FormExportError } from '../../lib/fetch/form-export.ts';
import type { FormSession } from '../../lib/fetch/form-export.ts';
import type { FetchResult, Fetcher, StreamResult } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  AR_DATASET_ID,
  AR_DOWNLOADS_PAGE,
  AR_FIRST_COMPLETE_CYCLE,
  AR_FIRST_FILE_YEAR,
  AR_UNCLASSIFIED,
  ArFieldsChanged,
  ArSosError,
  ArSourceNotCleared,
  ArSourceRefused,
  arCandidateName,
  arExportSelector,
  arSosEntry,
  arSosProfile,
  cleanAmount,
  makeArSosAdapter,
  parseArDate,
} from '../../sources/states/ar-sos.ts';
import type { ArAdapterDeps, AR_CONTRIBUTION_COLUMNS } from '../../sources/states/ar-sos.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { SidecarSchema, readSavedSample } from '../../testing/saved-sample.ts';
import { parseCents } from '../amounts.ts';
import type { StatePerson } from './inputs.ts';
import { filerNameVariants, proposeLinks, usedLinks } from './join.ts';
import type { UsedLink } from './join.ts';
import { buildStateReceipts, classify, donorIndex, spellingKey } from './rows.ts';
import { totalsCheckFields } from './scope.ts';
import { recordingClassifier } from './__fixtures__/zz-recording-classifier.ts';
import type { StateContributionRow, StateFiler, StateScopeEntry, StateWindow } from './types.ts';

const testScope: StateScopeEntry = {
  scope: 'AR',
  topic_lines_live: false,
  window_rule: 'two_year_dated',
  topics_matched_on: null,
  official_hosts: ['fixture.example'],
  totals_as_filed: false,
  state_site_url: 'https://fixture.example/search',
};

const FIXTURE_DIR = join(import.meta.dirname, '__fixtures__', 'ar');
const NOW = new Date('2026-12-21T12:00:00.000Z');
const TODAY = '2026-12-21';
const NO_PAIRS: ReadonlySet<string> = new Set();
const CYCLES_SINCE_2018 = [2018, 2020, 2022, 2024, 2026];

function fixtureFile(name: string): string {
  const path = join(FIXTURE_DIR, name);
  if (!existsSync(path)) {
    throw new Error(`no fixture named ${name}`);
  }
  return path;
}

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

const CONTRIBUTIONS = csvTable(readFileSync(fixtureFile('contributions.csv')));
const CODES = JSON.parse(readFileSync(fixtureFile('codes.json'), 'utf8')) as Record<
  string,
  Record<string, unknown>
>;
/** The filing year the cut was taken from: the latest the capture exported. */
const FIXTURE_YEAR = Math.max(...Object.keys(CODES['years'] ?? {}).map(Number));
const CYCLE = FIXTURE_YEAR % 2 === 0 ? FIXTURE_YEAR : FIXTURE_YEAR + 1;
const PERIOD = { from: `${String(CYCLE - 1)}-01-01`, to: `${String(CYCLE)}-12-31`, cycle: CYCLE };

const col = (row: Row, column: (typeof AR_CONTRIBUTION_COLUMNS)[number]): string =>
  row[column] ?? '';

function isCandidate(row: Row): boolean {
  return col(row, 'FilerType') === 'Candidate';
}

function classOf(row: Row): string {
  const filed = col(row, 'Funding Source / Loan Source Type');
  return filed === '' ? AR_UNCLASSIFIED : filed;
}

function isContribution(row: Row): boolean {
  return isCandidate(row) && col(row, 'Transaction Type') === 'Contribution';
}

/**
 * The rows the adapter keeps: candidates' contributions in the period, each on its transaction's
 * latest filing (a row with no transaction id always).
 */
function kept(row: Row): boolean {
  if (!isContribution(row)) return false;
  const date = parseArDate(col(row, 'Transaction Date'));
  if (date === null || date < PERIOD.from || date > PERIOD.to) return false;
  const id = col(row, 'Transaction ID');
  if (id === '') return true;
  const latest = CONTRIBUTIONS.rows
    .filter(
      (other) =>
        isContribution(other) &&
        col(other, 'Filing Entity ID') === col(row, 'Filing Entity ID') &&
        col(other, 'Transaction ID') === id,
    )
    .map((other) => parseArDate(col(other, 'Report Filed Date')) ?? '')
    .sort()
    .at(-1);
  return parseArDate(col(row, 'Report Filed Date')) === latest;
}

/** How many filings the capture's reports filed more than once were filed on, by report. */
function reportsFiledTwice(): number[] {
  const reports = new Map<string, Set<string>>();
  for (const row of CONTRIBUTIONS.rows.filter(isContribution)) {
    const key = `${col(row, 'Filing Entity ID')}\u0000${col(row, 'Report Name')}`;
    reports.set(key, (reports.get(key) ?? new Set<string>()).add(col(row, 'Report Filed Date')));
  }
  return [...reports.values()].map((filed) => filed.size).filter((size) => size > 1);
}

function centsOf(row: Row): number {
  return parseCents(cleanAmount(col(row, 'Transaction Amount')));
}

const FILER_IDS = [
  ...new Set(CONTRIBUTIONS.rows.filter(isCandidate).map((row) => col(row, 'Filing Entity ID'))),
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
// The fake form session, fetcher and context

type Answer = Buffer | FormExportError;

function headerOnly(): Buffer {
  return encodeCsv({ header: CONTRIBUTIONS.header, rows: [] });
}

type FakeSession = {
  readonly selectors: string[];
  readonly closed: () => number;
  readonly open: () => Promise<FormSession>;
};

/** A form session serving the fixture as its year's file and every other year as a header only. */
function fakeSession(answers: Readonly<Record<number, Answer>> = {}): FakeSession {
  const selectors: string[] = [];
  let closed = 0;
  const session: FormSession = {
    exportAfterForm(opts) {
      selectors.push(opts.exportSelector);
      expect(opts.pageUrl).toBe(AR_DOWNLOADS_PAGE);
      expect(opts.steps).toEqual([]);
      const year = Number(/"(\d{4})"/u.exec(opts.exportSelector)?.[1] ?? '0');
      const answer =
        answers[year] ??
        (year === FIXTURE_YEAR ? readFileSync(fixtureFile('contributions.csv')) : headerOnly());
      if (answer instanceof FormExportError) return Promise.reject(answer);
      return Promise.resolve({ bytes: new Uint8Array(answer), finalUrl: AR_DOWNLOADS_PAGE });
    },
    readDocument() {
      return Promise.reject(new Error('not used'));
    },
    requestLog() {
      return [{ host: 'ethics-disclosures.sos.arkansas.gov', path: '/public/cf/downloads', at: 0 }];
    },
    close() {
      closed += 1;
      return Promise.resolve();
    },
  };
  return { selectors, closed: () => closed, open: () => Promise.resolve(session) };
}

type FakeFetcher = Fetcher & { readonly calls: () => number };

/** A fetcher the adapter must never use: every request is counted and refused. */
function fakeFetcher(): FakeFetcher {
  let calls = 0;
  const refuse = (): Promise<never> => {
    calls += 1;
    return Promise.reject(new Error('the adapter used the fetcher'));
  };
  return {
    calls: () => calls,
    fetch: (): Promise<FetchResult> => refuse(),
    download: (): Promise<FetchResult> => refuse(),
    stream: (): Promise<StreamResult> => refuse(),
  };
}

function context(fetcher: Fetcher = fakeFetcher(), bucket = createMemoryBucket()): RunContext {
  const log = createLogger({ service: 'pipeline', level: 'error', sink: () => undefined });
  return fixtureContext({ bucket, fetcher, now: NOW, log });
}

function sourceEntry(
  fields: readonly string[] | null,
  extra: Partial<Record<'forbidden' | 'link_only', boolean>> = {},
): SourceEntry {
  return SourceEntrySchema.parse({
    id: AR_DATASET_ID,
    kind: 'dataset',
    name: 'Fixture dataset',
    publisher: 'Fixture publisher',
    url: AR_DOWNLOADS_PAGE,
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
    answers?: Readonly<Record<number, Answer>>;
    filerIds?: readonly string[];
    deps?: ArAdapterDeps;
    fields?: readonly string[] | null;
  } = {},
) {
  const session = fakeSession(opts.answers);
  const fetcher = fakeFetcher();
  const bucket = createMemoryBucket();
  const adapter = makeArSosAdapter({
    sources: () =>
      Promise.resolve([
        sourceEntry(opts.fields === undefined ? CONTRIBUTIONS.header : opts.fields),
      ]),
    ...opts.deps,
    openSession: session.open,
  });
  const ctx = context(fetcher, bucket);
  const filers = await collect(adapter.filers(ctx));
  const rows = await collect(adapter.contributions(ctx, window(opts.filerIds)));
  return { adapter, session, fetcher, bucket, filers, rows, report: adapter.report() };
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
    officeKey: 'ar-fixture-office',
    chamber: 'house',
    district: 1,
    raceKey: null,
    electionKey: null,
    electionYear: null,
    ...extra,
  };
}

function rowWhere(predicate: (row: Row) => boolean, what: string): Row {
  const row = CONTRIBUTIONS.rows.find(predicate);
  if (row === undefined) throw new Error(`the fixture holds no ${what}`);
  return row;
}

// ---------------------------------------------------------------------------------------------

describe('the ar-sos parsers', () => {
  it('addresses, phones and emails are dropped at parse', async () => {
    const { rows, filers, report } = await run();
    expect(rows.length).toBeGreaterThan(0);
    for (const text of stringsOf({ rows, filers, report })) {
      expect(looksPersonal(text)).toBe(false);
    }
  });

  it("an individual's rows leave the adapter only as one total per filer and class, with no name", async () => {
    const { rows } = await run();
    const individualClasses = Object.entries(arSosProfile.classes)
      .filter(
        ([, category]) =>
          category === 'individual' || category === 'self' || category === 'unclassified',
      )
      .map(([code]) => code);
    const totals = rows.filter((row) => individualClasses.includes(row.contributorClass));
    expect(totals.length).toBeGreaterThan(0);
    const keys = totals.map(
      (row) => `${row.filerId}|${row.contributorClass}|${row.industryKey ?? ''}`,
    );
    expect(new Set(keys).size).toBe(keys.length);
    for (const row of totals) {
      expect(row.organisationName).toBeNull();
      const expected = CONTRIBUTIONS.rows
        .filter(
          (r) =>
            kept(r) &&
            col(r, 'Filing Entity ID') === row.filerId &&
            classOf(r) === row.contributorClass,
        )
        .reduce((sum, r) => sum + centsOf(r), 0);
      expect(row.amountCents).toBe(expected);
    }
    expect(JSON.stringify(rows)).not.toContain('Fixture Person');
  });

  it("every class in the capture's codes file is in the profile, mapped by the filed text only", () => {
    const filed = Object.keys(CODES['Funding Source / Loan Source Type'] ?? {});
    expect(filed.length).toBeGreaterThan(0);
    for (const code of filed) {
      const key = code === '' ? AR_UNCLASSIFIED : code;
      expect(Object.hasOwn(arSosProfile.classes, key), code).toBe(true);
    }
    expect(arSosProfile.classes['Individual']).toBe('individual');
    expect(arSosProfile.classes[AR_UNCLASSIFIED]).toBe('unclassified');
  });

  it("the capture's report filed twice keeps both filings' rows, whose transactions differ", async () => {
    expect(reportsFiledTwice()).toEqual([2]);
    const latestRows = CONTRIBUTIONS.rows.filter((row) => kept(row));
    const inPeriod = CONTRIBUTIONS.rows.filter(
      (row) =>
        isContribution(row) &&
        (parseArDate(col(row, 'Transaction Date')) ?? '') >= PERIOD.from &&
        (parseArDate(col(row, 'Transaction Date')) ?? '') <= PERIOD.to,
    );
    expect(latestRows).toEqual(inPeriod);
    const { rows, report } = await run();
    const total = rows.reduce((sum, row) => sum + row.amountCents, 0);
    expect(total).toBe(inPeriod.reduce((sum, row) => sum + centsOf(row), 0));
    expect(report.duplicatesRemoved).toBe(0);
  });

  it("a later filing that adds a row to a report keeps every row of the report's earlier filing", async () => {
    const template = rowWhere(
      (row) => kept(row) && arSosProfile.classes[classOf(row)] === 'organisation',
      "organisation's contribution",
    );
    const added = {
      ...template,
      'Transaction ID': 'FIXTURE-ADDED',
      'Report Filed Date': '12/20/2026',
      'Transaction Amount': '$1.00',
      Amended: 'Y',
    };
    const table = { header: CONTRIBUTIONS.header, rows: [template, added] };
    const again = await run({ answers: { [FIXTURE_YEAR]: encodeCsv(table) } });
    expect(again.rows.map((row) => row.amountCents).sort((a, b) => a - b)).toEqual([
      100,
      centsOf(template),
    ]);
    expect(again.report.duplicatesRemoved).toBe(0);
  });

  it('a later filing that restates a transaction counts only its latest row; a row with no transaction id is never dropped', async () => {
    const template = rowWhere(
      (row) => kept(row) && arSosProfile.classes[classOf(row)] === 'organisation',
      "organisation's contribution",
    );
    const later = { ...template, 'Report Filed Date': '12/20/2026', 'Transaction Amount': '$1.00' };
    const table = { header: CONTRIBUTIONS.header, rows: [template, later] };
    const again = await run({ answers: { [FIXTURE_YEAR]: encodeCsv(table) } });
    expect(again.rows.map((row) => row.amountCents)).toEqual([100]);
    expect(again.report.duplicatesRemoved).toBe(1);
    const unnumbered = {
      header: CONTRIBUTIONS.header,
      rows: [template, later].map((row) => ({ ...row, 'Transaction ID': '' })),
    };
    const both = await run({ answers: { [FIXTURE_YEAR]: encodeCsv(unnumbered) } });
    expect(both.rows.map((row) => row.amountCents).sort((a, b) => a - b)).toEqual([
      100,
      centsOf(template),
    ]);
    expect(both.report.duplicatesRemoved).toBe(0);
  });

  it('loans and returned contributions are dropped and counted, and rows of other filer types add no row', async () => {
    const template = rowWhere((row) => kept(row), 'contribution');
    const table = {
      header: CONTRIBUTIONS.header,
      rows: [
        { ...template, 'Transaction Type': 'Loan' },
        { ...template, 'Transaction Type': 'Return Contribution' },
        { ...template, FilerType: 'Political Action Committee', 'Filing Entity ID': '999999' },
        { ...template, 'Transaction Date': 'not a date' },
      ],
    };
    const { rows, report, filers } = await run({ answers: { [FIXTURE_YEAR]: encodeCsv(table) } });
    expect(rows).toEqual([]);
    expect(filers.map((f) => f.filerId)).not.toContain('999999');
    expect(report.rowsDropped).toEqual([
      { reason: 'loan', count: 1 },
      { reason: 'refund', count: 1 },
      { reason: 'row_invalid', count: 1 },
    ]);
  });

  it("a non-individual's name that reads as an address or a person name is withheld and never classified", async () => {
    const template = rowWhere(
      (row) => kept(row) && arSosProfile.classes[classOf(row)] === 'organisation',
      "organisation's contribution",
    );
    const classifier = recordingClassifier();
    const table = {
      header: CONTRIBUTIONS.header,
      rows: [
        { ...template, 'Transaction ID': 'P-1', 'Source Name': '123 Fixture St' },
        { ...template, 'Transaction ID': 'P-2', 'Source Name': 'Smith, Jane' },
        { ...template, 'Transaction ID': 'P-3', 'Source Name': "O'Neil, John A." },
        { ...template, 'Transaction ID': 'P-4', 'Source Name': 'Smith Consulting, LLC' },
      ],
    };
    const { rows } = await run({
      answers: { [FIXTURE_YEAR]: encodeCsv(table) },
      deps: { classifier },
    });
    expect(rows.map((row) => row.organisationName)).toEqual([
      null,
      null,
      null,
      'Smith Consulting, LLC',
    ]);
    expect(classifier.texts).toEqual([
      { kind: 'organisation', name: 'Smith Consulting, LLC', connectedOrg: null },
    ]);
  });

  it("a candidate's own-committee balance transfer is dropped as transfer and not counted as an organisation gift", async () => {
    const template = rowWhere(
      (row) => kept(row) && arSosProfile.classes[classOf(row)] === 'organisation',
      "organisation's contribution",
    );
    const entity = 'Shepard, Timothy  (Committee to Elect Tim Shepard )';
    const classifier = recordingClassifier();
    const table = {
      header: CONTRIBUTIONS.header,
      rows: [
        {
          ...template,
          'Transaction ID': 'T-1',
          'Entity Name': entity,
          'Transaction Sub Type': 'Itemized Monetary',
          'Funding Source / Loan Source Type': 'Business/Organization/Unlisted PAC',
          'Source Name': 'Committee to Elect Tim Shepard',
        },
        {
          ...template,
          'Transaction ID': 'T-2',
          'Entity Name': entity,
          'Transaction Sub Type': 'Itemized Monetary',
          'Funding Source / Loan Source Type': 'Political Action Committee',
          'Source Name': 'Shepard for State Senate',
        },
        {
          ...template,
          'Transaction ID': 'T-3',
          'Entity Name': entity,
          'Transaction Sub Type': 'Itemized Monetary',
          'Funding Source / Loan Source Type': 'Exploratory Committee',
          'Source Name': 'Friends of Timothy Shepard',
        },
        {
          ...template,
          'Transaction ID': 'T-4',
          'Entity Name': entity,
          'Transaction Sub Type': 'Itemized Monetary',
          'Funding Source / Loan Source Type': 'Business/Organization/Unlisted PAC',
          'Source Name': 'Shepard & Associates LLC',
        },
        {
          ...template,
          'Transaction ID': 'T-5',
          'Entity Name': entity,
          'Transaction Sub Type': 'Itemized Monetary',
          'Funding Source / Loan Source Type': 'Political Action Committee',
          'Source Name': 'Truth in Politics #2',
        },
      ],
    };
    const { rows, report } = await run({
      answers: { [FIXTURE_YEAR]: encodeCsv(table) },
      deps: { classifier },
    });
    expect(rows.map((row) => row.organisationName)).toEqual([
      'Shepard & Associates LLC',
      'Truth in Politics #2',
    ]);
    expect(report.rowsDropped).toEqual([{ reason: 'transfer', count: 3 }]);
    expect(classifier.texts).toEqual([
      { kind: 'organisation', name: 'Shepard & Associates LLC', connectedOrg: null },
      { kind: 'organisation', name: 'Truth in Politics #2', connectedOrg: null },
    ]);
  });

  it("the file's amounts, dates and candidate names are read exactly", () => {
    expect(cleanAmount('$5,000.00')).toBe('5000.00');
    expect(cleanAmount('($25.00)')).toBe('-25.00');
    expect(cleanAmount('-$3.50')).toBe('-3.50');
    expect(parseArDate('03/02/2026')).toBe('2026-03-02');
    expect(parseArDate('02/30/2026')).toBeNull();
    expect(arCandidateName('Fixture, Person  (Fixture for Arkansas )')).toBe('Fixture, Person');
  });
});

describe('the ar-sos filers', () => {
  it("every candidate's committee is a filer with no office, district or election year", async () => {
    const { filers } = await run();
    expect(filers.map((f) => f.filerId)).toEqual(
      [...FILER_IDS].sort((a, b) => a.length - b.length || (a < b ? -1 : 1)),
    );
    for (const filer of filers) {
      expect(filer).toMatchObject({ officeText: null, district: null, electionYear: null });
      expect(filer.candidateName).not.toMatch(/\(/u);
    }
  });

  it('a statewide filer is resolved to its office type and a legislative one is not: with no office field, neither is', async () => {
    const { filers } = await run();
    for (const filer of filers) {
      expect(arSosProfile.statewideOfficeOf?.(filer.officeText)).toBeNull();
      expect(arSosProfile.chamberOf(filer.officeText)).toBeNull();
    }
  });

  it('a statewide person is linked only through office_full_name or full_name', async () => {
    const { filers } = await run();
    const filer = filers[0];
    if (filer === undefined) throw new Error('no filer');
    const variant = filerNameVariants(filer.candidateName, arSosProfile.nameFormat)[0];
    if (variant === undefined) throw new Error('no name variant');
    const governor = person({
      personKey: 'wikidata:Q1',
      firstName: variant.first,
      lastName: variant.last,
      chamber: null,
      district: null,
      officeTypeId: 'governor',
    });
    const { proposals } = proposeLinks({
      persons: [governor],
      filers,
      profile: arSosProfile,
      rule: 'two_year_dated',
      pairs: NO_PAIRS,
      today: TODAY,
    });
    expect(proposals.length).toBeGreaterThan(0);
    for (const proposal of proposals) {
      expect(['office_full_name', 'full_name']).toContain(proposal.tier);
      expect(proposal.filerId).toBe(filer.filerId);
    }
    expect(proposals.map((p) => p.cycle)).toEqual(CYCLES_SINCE_2018);
  });
});

describe('the ar-sos totals check', () => {
  it('with no summary file the adapter has no summaries and the run stores no_second_source', async () => {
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

describe('the ar-sos exports and the source', () => {
  it("each filing year's file is pressed once per run on the page's own control, from the first year to the run's", async () => {
    const { session, filers } = await run();
    expect(filers.length).toBeGreaterThan(0);
    const years: number[] = [];
    for (let year = AR_FIRST_FILE_YEAR; year <= Number(TODAY.slice(0, 4)); year += 1)
      years.push(year);
    expect(session.selectors).toEqual(years.map(arExportSelector));
    expect(session.closed()).toBe(1);
  });

  it('a selected column missing from the header fails with ArFieldsChanged', async () => {
    const header = CONTRIBUTIONS.header.filter((column) => column !== 'Transaction Amount');
    const table = { header, rows: [] };
    await expect(run({ answers: { [FIXTURE_YEAR]: encodeCsv(table) } })).rejects.toBeInstanceOf(
      ArFieldsChanged,
    );
  });

  it("a page whose year control is gone fails with ArFieldsChanged, except the run's own year", async () => {
    const missing = new FormExportError('control_missing', null, arExportSelector(2024));
    await expect(run({ answers: { 2024: missing } })).rejects.toBeInstanceOf(ArFieldsChanged);
    const lastYear = Number(TODAY.slice(0, 4));
    const notYet = new FormExportError('control_missing', null, arExportSelector(lastYear));
    const { filers } = await run({ answers: { [lastYear]: notYet } });
    expect(filers).toEqual(lastYear === FIXTURE_YEAR ? [] : expect.any(Array));
  });

  it('a challenge or a robots refusal throws ArSourceRefused and yields no row', async () => {
    const challenge = new FormExportError('challenge', 403);
    await expect(run({ answers: { [AR_FIRST_FILE_YEAR]: challenge } })).rejects.toBeInstanceOf(
      ArSourceRefused,
    );
  });

  it('a register entry that is missing, forbidden or link only opens no session', async () => {
    for (const sources of [
      [],
      [sourceEntry(null, { forbidden: true })],
      [sourceEntry(null, { link_only: true })],
    ]) {
      const session = fakeSession();
      const adapter = makeArSosAdapter({
        sources: () => Promise.resolve(sources),
        openSession: session.open,
      });
      await expect(collect(adapter.filers(context()))).rejects.toBeInstanceOf(ArSourceNotCleared);
      expect(session.selectors).toEqual([]);
    }
  });

  it('a window whose rule is not two_year_dated is refused', async () => {
    const adapter = makeArSosAdapter({ openSession: fakeSession().open });
    await expect(
      collect(adapter.contributions(context(), { ...window(), rule: 'latest_campaign' })),
    ).rejects.toBeInstanceOf(ArSosError);
  });

  it('cycles before the first complete two-year period (2022 lacks 2021 filings) yield no rows', async () => {
    expect(AR_FIRST_COMPLETE_CYCLE).toBe(2024);
    const template = rowWhere((row) => kept(row), 'contribution');
    const row2022 = {
      ...template,
      'Transaction Date': '11/15/2022',
      'Report Filed Date': '12/01/2022',
    };
    const session = fakeSession({
      2022: encodeCsv({ header: CONTRIBUTIONS.header, rows: [row2022] }),
    });
    const adapter = makeArSosAdapter({
      sources: () => Promise.resolve([sourceEntry(CONTRIBUTIONS.header)]),
      openSession: session.open,
    });
    const ctx = context(fakeFetcher(), createMemoryBucket());
    await collect(adapter.filers(ctx));
    const window2022: StateWindow = {
      rule: 'two_year_dated',
      cycle: 2022,
      from: '2021-01-01',
      to: '2022-12-31',
      chamber: null,
      filerIds: [col(row2022, 'Filing Entity ID')],
    };
    expect(await collect(adapter.contributions(ctx, window2022))).toEqual([]);
  });

  it('the adapter writes nothing to the bucket and never calls fetch()', async () => {
    const { fetcher, bucket } = await run();
    expect(fetcher.calls()).toBe(0);
    expect(bucket.keys()).toEqual([]);
  });
});

describe('the ar-sos join and links', () => {
  it("the report link is on a host of the scope's official_hosts", async () => {
    const { rows } = await run();
    const classified = classify(atFloor(rows), arSosProfile);
    expect(classified.unknownClasses).toEqual([]);
    const named = classified.rows.find((row) => row.organisationName !== null);
    if (named === undefined) throw new Error('no named row');
    const donors = donorIndex({
      state: 'AR',
      reviewedOn: '2026-12-01',
      sha256: 'a'.repeat(64),
      donors: [
        {
          key: 'state:AR:fixture-donor-1',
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
    expect(arSosProfile.reportUrl(named.reportId, named.filerId)).toBeNull();
    const built = buildStateReceipts({
      state: 'AR',
      scopeEntry: testScope,
      profile: arSosProfile,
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
    const classified = classify(atFloor(rows), arSosProfile).rows;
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
      state: 'AR',
      reviewedOn: '2026-12-01',
      sha256: 'a'.repeat(64),
      donors: [
        {
          key: 'state:AR:fixture-donor-1',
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
      state: 'AR',
      scopeEntry: testScope,
      profile: arSosProfile,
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
    const family = filerNameVariants(filer.candidateName, arSosProfile.nameFormat)[0]?.last ?? null;
    if (family === null) throw new Error('no family name');
    const someone = person({ firstName: 'Fixture', lastName: family });
    const { proposals, noFiler } = proposeLinks({
      persons: [someone],
      filers,
      profile: arSosProfile,
      rule: 'two_year_dated',
      pairs: NO_PAIRS,
      today: TODAY,
    });
    expect(proposals).toEqual([]);
    expect(noFiler).toEqual([someone.personKey]);
    const used = usedLinks({
      state: arSosEntry.state,
      rule: 'two_year_dated',
      proposals,
      noFiler,
      entries: [],
      filers: new Map<string, StateFiler>(filers.map((f) => [f.filerId, f])),
    });
    expect(used.links).toEqual([]);
    expect(used.queue.map((item) => item.kind)).toEqual(['state_no_filer']);
  });
});

describe('the ar-sos entry, the saved files and the contributor classifier', () => {
  it('the entry names the adapter, its state and its profile, with no report link', () => {
    expect(arSosEntry).toMatchObject({ id: 'ar-sos', state: 'AR', profile: arSosProfile });
    expect(arSosProfile.datasets).toEqual([AR_DATASET_ID]);
    expect(arSosProfile.tiers).toEqual(['full_name']);
  });

  it('every saved file has a sidecar of the six allowed keys, the file a cut and redacted original', async () => {
    const names = readdirSync(FIXTURE_DIR).filter((name) => !name.endsWith('.meta.json'));
    expect(names.sort()).toEqual(['codes.json', 'contributions.csv']);
    for (const name of names) {
      const sample = await readSavedSample(join(FIXTURE_DIR, name));
      const meta = SidecarSchema.parse(
        JSON.parse(readFileSync(join(FIXTURE_DIR, `${name}.meta.json`), 'utf8')),
      );
      expect(meta.sha256).toBe(sample.meta.sha256);
    }
    const meta = SidecarSchema.parse(
      JSON.parse(readFileSync(join(FIXTURE_DIR, 'contributions.csv.meta.json'), 'utf8')),
    );
    expect(meta.transformations?.some((entry) => entry.startsWith('cut to '))).toBe(true);
    expect(meta.transformations?.some((entry) => entry.startsWith('redacted: '))).toBe(true);
  });

  it("an individual's employer and occupation reach the classifier, and its code is the total's industryKey", async () => {
    const template = rowWhere(
      (row) => kept(row) && classOf(row) === 'Individual',
      "individual's contribution",
    );
    const classifier = recordingClassifier({ 'Fixture Organisation': 'Z9000' });
    const table = { header: CONTRIBUTIONS.header, rows: [template] };
    const { rows } = await run({
      answers: { [FIXTURE_YEAR]: encodeCsv(table) },
      deps: { classifier },
    });
    expect(classifier.texts).toEqual([
      { kind: 'individual', employer: 'Fixture Organisation', occupation: 'Fixture' },
    ]);
    expect(rows).toEqual([
      expect.objectContaining({
        industryKey: 'Z9000',
        organisationName: null,
        contributorsCapped: 1,
      }),
    ]);
  });

  it('without the employer in the recorded field list no individual text reaches the classifier', async () => {
    const template = rowWhere(
      (row) => kept(row) && classOf(row) === 'Individual',
      "individual's contribution",
    );
    const classifier = recordingClassifier({ 'Fixture Organisation': 'Z9000' });
    const table = { header: CONTRIBUTIONS.header, rows: [template] };
    const fields = CONTRIBUTIONS.header.filter((column) => column !== 'Employer Name');
    const { rows } = await run({
      answers: { [FIXTURE_YEAR]: encodeCsv(table) },
      deps: { classifier },
      fields,
    });
    expect(classifier.texts).toEqual([{ kind: 'individual', employer: null, occupation: null }]);
    expect(rows[0]?.industryKey).toBeNull();
  });
});
