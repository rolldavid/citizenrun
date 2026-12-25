// The New York City Campaign Finance Board adapter (`ny-nyccfb`, scope NY-NYC; PIPE-money-state) on
// the cut, redacted copies of the Board's 2025 contributions file and financial analysis under
// __fixtures__/ny-nyc: a council candidate's and a citywide candidate's schedules and classes, and
// an organisation under two spellings. The filers by candidate and election, the classes the
// contributor codes file, the dropped schedules, the second source, the header and page checks,
// the requests, the local join tiers and the receipt links. No case fetches: a fake fetcher serves
// the library page built from the capture's links, the saved files for 2025 and a header only for
// every other election. Scopes, hosts and jurisdictions are fixture values (`ZZ-TOWN`,
// `fixture.example`).
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { parse as parseCsv } from 'csv-parse/sync';
import { createLogger, looksPersonal } from '@citizenrun/shared';
import { ROW_FLOOR_CENTS } from '@citizenrun/shared/funding';
import { hostAllowed } from '@citizenrun/shared/record';
import { describe, expect, it } from 'vitest';
import { SourceEntrySchema } from '../../lib/data-files.ts';
import type { SourceEntry } from '../../lib/data-files.ts';
import type { FetchRequest, FetchResult, Fetcher, StreamResult } from '../../lib/fetch/types.ts';
import { repoRoot } from '../../lib/paths.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  NYC_CONTRIBUTIONS_ID,
  NYC_CONTRIBUTION_SCHEDULES,
  NYC_JURISDICTION_NAME,
  NYC_LIBRARY_PAGE,
  NYC_NOT_CONTRIBUTION_SCHEDULES,
  NYC_OFFICES,
  NYC_SCOPE,
  NYC_SUMMARY_ID,
  NYC_UNCLASSIFIED,
  NycCfbError,
  NycFieldsChanged,
  NycSourceNotCleared,
  NycSourceRefused,
  cleanAmount,
  makeNyNyccfbAdapter,
  nyNyccfbEntry,
  nyNyccfbProfile,
  nycDistrict,
  nycFilerId,
  nycLibraryFiles,
  nycOfficeType,
  parseNycDate,
} from '../../sources/states/ny-nyccfb.ts';
import type { NycAdapterDeps } from '../../sources/states/ny-nyccfb.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { SidecarSchema, readSavedSample } from '../../testing/saved-sample.ts';
import { parseCents } from '../amounts.ts';
import { loadStateReportDates } from './due.ts';
import type { StatePerson } from './inputs.ts';
import { filerNameVariants, proposeLinks, usedLinks } from './join.ts';
import type { UsedLink } from './join.ts';
import { jurisdictionKeyOf } from './local.ts';
import type { JurisdictionName } from './local.ts';
import {
  buildStateReceipts,
  classify,
  donorIndex,
  latestSummaries,
  personTotals,
  secondSourceSum,
  spellingKey,
} from './rows.ts';
import { totalsCheckFields } from './scope.ts';
import { recordingClassifier } from './__fixtures__/zz-recording-classifier.ts';
import type {
  StateAdapterProfile,
  StateContributionRow,
  StateFiler,
  StateScopeEntry,
  StateSummaryRow,
  StateWindow,
} from './types.ts';

const FIXTURE_SCOPE = 'ZZ-TOWN';
const FIXTUREVILLE = 'tiger:place:9912345';
const testScope: StateScopeEntry = {
  scope: FIXTURE_SCOPE,
  topic_lines_live: false,
  window_rule: 'latest_campaign',
  topics_matched_on: null,
  official_hosts: ['fixture.example'],
  totals_as_filed: false,
  state_site_url: 'https://fixture.example/town-search',
  local: { jurisdictions: [FIXTUREVILLE] },
};
/** The fixture jurisdictions: the Board's city under a fixture key, and another town. */
const JURISDICTIONS: readonly JurisdictionName[] = [
  { source_key: FIXTUREVILLE, name: NYC_JURISDICTION_NAME },
  { source_key: 'tiger:place:9912346', name: 'Fixtureville town' },
];

const FIXTURE_DIR = join(import.meta.dirname, '__fixtures__', 'ny-nyc');
const NOW = new Date('2026-12-21T12:00:00.000Z');
const TODAY = '2026-12-21';
const ELECTION = 2025;
const NO_PAIRS: ReadonlySet<string> = new Set();
const LAST_MODIFIED = 'Fri, 16 Jan 2026 16:21:40 GMT';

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

/** A table as the Board sends it: UTF-8 with CRLF lines. */
function encode(table: Table): Buffer {
  const lines = [table.header, ...table.rows.map((row) => table.header.map((c) => row[c] ?? ''))];
  return Buffer.from(`${lines.map((cells) => cells.map(csvField).join(',')).join('\r\n')}\r\n`);
}

const CONTRIBUTIONS = csvTable(readFileSync(join(FIXTURE_DIR, 'contributions-2025.csv')));
const ANALYSIS = csvTable(readFileSync(join(FIXTURE_DIR, 'financial-analysis-2025.csv')));
const CODES = JSON.parse(readFileSync(join(FIXTURE_DIR, 'codes.json'), 'utf8')) as {
  contributionsHeader: string[];
  summaryHeader: string[];
  library: string[];
  elections: Record<
    string,
    {
      contributions: string;
      summary: string | null;
      offices: Record<string, number>;
      schedules: Record<string, number>;
      scheduleClasses: Record<string, number>;
      analysisOffices: Record<string, number> | null;
    }
  >;
};
/** A made-up link to a later election's file: the run's year caps what is read. */
const LATER_FILE = '/DataLibrary/2027_Contributions.csv';

/** The library page: an anchor for each link the capture saw, and the later election's. */
function libraryPage(): Buffer {
  return Buffer.from(
    `<html><body>${[...CODES.library, LATER_FILE].map((href) => `<a href="${href}">file</a>`).join('')}</body></html>`,
  );
}

const ELECTION_FILES = nycLibraryFiles(libraryPage().toString('utf8'), 2026);
const LATEST = ELECTION_FILES.find((file) => file.year === ELECTION);

function filerOf(row: Row): string {
  return nycFilerId(row['ELECTION'] ?? '', row['RECIPID'] ?? '');
}

function classOf(row: Row): string {
  const code = (row['C_CODE'] ?? '').toUpperCase();
  return code === '' ? NYC_UNCLASSIFIED : code;
}

function categoryOf(row: Row): string | undefined {
  const code = classOf(row);
  return Object.hasOwn(nyNyccfbProfile.classes, code) ? nyNyccfbProfile.classes[code] : undefined;
}

function centsOf(row: Row): number {
  return parseCents(cleanAmount(row['AMNT'] ?? ''));
}

/** The rows the adapter keeps: a covered candidate's contribution, dated and above zero. */
function kept(row: Row): boolean {
  return (
    NYC_CONTRIBUTION_SCHEDULES.includes(row['SCHEDULE'] ?? '') &&
    nycOfficeType(row['OFFICECD'] ?? '') !== null &&
    categoryOf(row) !== undefined &&
    parseNycDate(row['DATE'] ?? '') !== null &&
    centsOf(row) > 0
  );
}

const FILER_IDS = [
  ...new Set([
    ...CONTRIBUTIONS.rows.filter(kept).map(filerOf),
    ...ANALYSIS.rows.map((row) => nycFilerId(row['el_cycle'] ?? '', row['cand_id'] ?? '')),
  ]),
].sort();

function windowOf(filerIds: readonly string[] = FILER_IDS, cycle = ELECTION): StateWindow {
  return {
    rule: 'latest_campaign',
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
 * A fetcher whose `stream()` serves the library page, the saved 2025 files (or the answers given)
 * and a header only for every other election's files; `fetch()` and `download()` are refused and
 * counted.
 */
function fakeFetcher(
  answers: { contributions?: Answer; analysis?: Answer; page?: Answer } = {},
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
      let answer: Answer;
      let lastModified: string | null = null;
      if (req.url === NYC_LIBRARY_PAGE) {
        answer = answers.page ?? libraryPage();
      } else if (req.url === LATEST?.contributions) {
        answer = answers.contributions ?? encode(CONTRIBUTIONS);
        lastModified = LAST_MODIFIED;
      } else if (req.url === LATEST?.summary) {
        answer = answers.analysis ?? encode(ANALYSIS);
      } else if (ELECTION_FILES.some((file) => file.contributions === req.url)) {
        answer = encode({ header: CONTRIBUTIONS.header, rows: [] });
      } else if (ELECTION_FILES.some((file) => file.summary === req.url)) {
        answer = encode({ header: ANALYSIS.header, rows: [] });
      } else {
        answer = { kind: 'error', status: 404, reason: 'http_status' };
      }
      if (!Buffer.isBuffer(answer)) return answer;
      await consume(Readable.from([answer]), {
        status: 200,
        contentType: 'text/csv',
        etag: null,
        lastModified,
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
  id: string,
  fields: readonly string[] | null,
  extra: Partial<Record<'forbidden' | 'link_only', boolean>> = {},
): SourceEntry {
  return SourceEntrySchema.parse({
    id,
    kind: 'dataset',
    name: 'Fixture dataset',
    publisher: 'Fixture publisher',
    url: 'https://fixture.example/data.csv',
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

function register(fields: readonly string[] | null = null): SourceEntry[] {
  return [sourceEntry(NYC_CONTRIBUTIONS_ID, fields), sourceEntry(NYC_SUMMARY_ID, null)];
}

/** The adapter's summaries of a window; the adapter always offers them. */
function summariesOf(
  adapter: ReturnType<typeof makeNyNyccfbAdapter>,
  ctx: RunContext,
  window: StateWindow,
): AsyncIterable<StateSummaryRow> {
  if (adapter.summaries === undefined) throw new Error('the adapter offers no summaries');
  return adapter.summaries(ctx, window);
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
    deps?: NycAdapterDeps;
    fields?: readonly string[] | null;
  } = {},
) {
  const fetcher = opts.fetcher ?? fakeFetcher();
  const bucket = createMemoryBucket();
  const adapter = makeNyNyccfbAdapter({
    sources: () => Promise.resolve(register(opts.fields ?? null)),
    ...opts.deps,
  });
  const ctx = context(fetcher, bucket);
  const filers = await collect(adapter.filers(ctx));
  const window = windowOf(opts.filerIds ?? filers.map((f) => f.filerId));
  const rows =
    window.filerIds.length === 0 ? [] : await collect(adapter.contributions(ctx, window));
  const summaries: StateSummaryRow[] =
    window.filerIds.length === 0 ? [] : await collect(summariesOf(adapter, ctx, window));
  return { adapter, ctx, fetcher, bucket, filers, rows, summaries, report: adapter.report() };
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

function rowWhere(predicate: (row: Row) => boolean, what: string): Row {
  const found = CONTRIBUTIONS.rows.find(predicate);
  if (found === undefined) throw new Error(`the fixture holds no ${what}`);
  return found;
}

function contributions(rows: Row[]): Buffer {
  return encode({ header: CONTRIBUTIONS.header, rows });
}

function analysis(rows: Row[]): Buffer {
  return encode({ header: ANALYSIS.header, rows });
}

const NO_ANALYSIS = analysis([]);

/** A local person of the fixture city: an office type, a seat label and a name. */
function localPerson(
  extra: Partial<StatePerson> & Pick<StatePerson, 'firstName' | 'lastName' | 'officeTypeId'>,
): StatePerson {
  return {
    personKey: 'roster:zz-fixtureville:fixture-1',
    role: 'officeholder',
    name: `${extra.firstName ?? ''} ${extra.lastName ?? ''}`,
    officeKey: 'zz-fixtureville-office',
    chamber: null,
    district: null,
    raceKey: null,
    electionKey: null,
    electionYear: null,
    jurisdictionKey: FIXTUREVILLE,
    localDistrict: null,
    ...extra,
  };
}

/** The council filer of the fixture and its name's first variant. */
async function councilFiler(): Promise<{ filer: StateFiler; first: string; last: string }> {
  const { filers } = await run();
  const filer = filers.find(
    (f) => nycOfficeType(f.officeText) === 'city-council' && f.district !== null,
  );
  if (filer === undefined) throw new Error('no council filer with a district');
  const variant = filerNameVariants(filer.candidateName, nyNyccfbProfile.nameFormat)[0];
  if (variant === undefined) throw new Error('no name variant');
  return { filer, first: variant.first ?? '', last: variant.last ?? '' };
}

// ---------------------------------------------------------------------------------------------

describe('the ny-nyccfb parsers', () => {
  it('addresses, phones and emails are dropped at parse', async () => {
    const { rows, filers, summaries, report } = await run();
    expect(rows.length).toBeGreaterThan(0);
    for (const text of stringsOf({ rows, filers, summaries, report })) {
      expect(looksPersonal(text)).toBe(false);
    }
    const out = JSON.stringify({ rows, filers, summaries, report });
    for (const value of ['Fixture Person', 'Fixture Organisation', 'Testville']) {
      expect(out).not.toContain(value);
    }
  });

  it("an individual's rows leave the adapter only as one total per filer and class, with no name", async () => {
    const { rows } = await run();
    const totals = rows.filter((row) => {
      const category = nyNyccfbProfile.classes[row.contributorClass];
      return category === 'individual' || category === 'self' || category === 'unclassified';
    });
    expect(totals.length).toBeGreaterThan(0);
    const keys = totals.map(
      (row) => `${row.filerId}|${row.contributorClass}|${row.industryKey ?? ''}`,
    );
    expect(new Set(keys).size).toBe(keys.length);
    for (const row of totals) {
      expect(row.organisationName).toBeNull();
      const expected = CONTRIBUTIONS.rows
        .filter((r) => kept(r) && filerOf(r) === row.filerId && classOf(r) === row.contributorClass)
        .reduce((sum, r) => sum + centsOf(r), 0);
      expect(row.amountCents).toBe(expected);
    }
    // In-kind contributions count in the totals (D-1057).
    const inKind = rowWhere((r) => kept(r) && r['SCHEDULE'] === 'D', 'in-kind contribution');
    const sum = totals.find(
      (row) => row.filerId === filerOf(inKind) && row.contributorClass === classOf(inKind),
    );
    expect(sum?.amountCents ?? 0).toBeGreaterThanOrEqual(centsOf(inKind));
  });

  it("every class, schedule and office in the capture's codes file is the profile's or a dropped row's", () => {
    const years = Object.values(CODES.elections);
    expect(years.length).toBeGreaterThan(0);
    for (const year of years) {
      for (const pair of Object.keys(year.scheduleClasses)) {
        const [schedule = '', code = ''] = pair.split('|');
        const known =
          NYC_CONTRIBUTION_SCHEDULES.includes(schedule) ||
          Object.hasOwn(NYC_NOT_CONTRIBUTION_SCHEDULES, schedule);
        expect(known, schedule).toBe(true);
        expect(
          Object.hasOwn(nyNyccfbProfile.classes, code === '' ? NYC_UNCLASSIFIED : code),
          code,
        ).toBe(true);
      }
      for (const office of [
        ...Object.keys(year.offices),
        ...Object.keys(year.analysisOffices ?? {}),
      ]) {
        // Each office code is a covered office, the undeclared codes or an independent spender.
        const known = Object.hasOwn(NYC_OFFICES, office) || ['6', '66', 'IS'].includes(office);
        expect(known, office).toBe(true);
      }
    }
  });

  it('transfers, forgiven loans, adjustments, liabilities, independent spenders, unknown schedules, returns and unreadable rows are dropped by reason', async () => {
    const row = rowWhere(
      (r) => kept(r) && categoryOf(r) === 'individual' && r['SCHEDULE'] === 'ABC',
      "individual's contribution",
    );
    const rows: Row[] = [
      { ...row, SCHEDULE: 'G' },
      { ...row, SCHEDULE: 'K' },
      { ...row, SCHEDULE: 'M', AMNT: '-50' },
      { ...row, SCHEDULE: 'N' },
      { ...row, SCHEDULE: 'ICONT' },
      { ...row, OFFICECD: 'IS' },
      { ...row, SCHEDULE: 'Q' },
      { ...row, AMNT: '-25' },
      { ...row, AMNT: '1.005' },
      { ...row, DATE: '2/30/2025' },
      { ...row, ELECTION: '' },
      { ...row, ELECTION: '2023' },
    ];
    const fetcher = fakeFetcher({ contributions: contributions(rows), analysis: NO_ANALYSIS });
    const result = await run({ fetcher });
    expect(result.rows).toEqual([]);
    expect(result.filers).toEqual([]);
    expect(result.report.rowsDropped).toEqual([
      { reason: 'election_mismatch', count: 1 },
      { reason: 'independent_spender', count: 2 },
      { reason: 'liability', count: 1 },
      { reason: 'loan_forgiven', count: 1 },
      { reason: 'receipt_adjustment', count: 1 },
      { reason: 'refund', count: 1 },
      { reason: 'row_invalid', count: 3 },
      { reason: 'schedule_unknown', count: 1 },
      { reason: 'transfer', count: 1 },
    ]);
  });

  it("an organisation's name that reads as an address or as a person's LAST, FIRST is withheld and never classified", async () => {
    const row = rowWhere((r) => kept(r) && categoryOf(r) === 'organisation', 'organisation row');
    const classifier = recordingClassifier();
    const rows: Row[] = [
      { ...row, NAME: '123 Fixture St' },
      { ...row, NAME: 'Person, Fixture' },
    ];
    const { rows: out } = await run({
      fetcher: fakeFetcher({ contributions: contributions(rows), analysis: NO_ANALYSIS }),
      deps: { classifier },
    });
    expect(out).toHaveLength(2);
    expect(out.every((r) => r.organisationName === null && r.industryKey === null)).toBe(true);
    expect(classifier.texts).toEqual([]);
  });

  it("the intermediary columns are never read, and a candidate's own money is never classified", async () => {
    const row = rowWhere((r) => kept(r) && categoryOf(r) === 'individual', 'individual row');
    const classifier = recordingClassifier();
    const rows: Row[] = [
      { ...row, INTERMNAME: 'Intermediary Fixture', INTOCCUPA: 'Intermediary Fixture' },
      { ...row, C_CODE: 'CAN', EMPNAME: 'Fixture Organisation', OCCUPATION: 'Fixture' },
    ];
    const { rows: out } = await run({
      fetcher: fakeFetcher({ contributions: contributions(rows), analysis: NO_ANALYSIS }),
      deps: { classifier },
      fields: CONTRIBUTIONS.header,
    });
    expect(JSON.stringify({ out, texts: classifier.texts })).not.toContain('Intermediary');
    expect(classifier.texts).toHaveLength(1);
    const self = out.find((r) => r.contributorClass === 'CAN');
    expect(self).toMatchObject({ organisationName: null, industryKey: null });
  });

  it("the files' amounts, dates, districts and the page's links are read exactly", () => {
    expect(cleanAmount('1,000.00')).toBe('1000.00');
    expect(parseCents(cleanAmount('-50.5'))).toBe(-5050);
    expect(parseCents(cleanAmount('132.9'))).toBe(13290);
    expect(parseCents(cleanAmount('1438944.39'))).toBe(143894439);
    expect(parseNycDate('4/20/2025')).toBe('2025-04-20');
    expect(parseNycDate('11/05/2023 12:00:00 AM')).toBe('2023-11-05');
    expect(parseNycDate('2025-04-20')).toBe('2025-04-20');
    expect(parseNycDate('2/30/2025')).toBeNull();
    expect(parseNycDate('')).toBeNull();
    expect(nycDistrict('5', '(04)')).toBe('4');
    expect(nycDistrict('55', '(51)')).toBe('51');
    expect(nycDistrict('4', '(K)')).toBe('K');
    expect(nycDistrict('1', '()')).toBeNull();
    expect(nycDistrict('5', '()')).toBeNull();
    expect(nycFilerId('2025', '2859')).toBe('2025-2859');
    const files = nycLibraryFiles(libraryPage().toString('utf8'), 2026);
    expect(files.map((file) => file.year)).toEqual([2021, 2023, 2025]);
    expect(files.every((file) => file.summary !== null)).toBe(true);
    expect(files.every((file) => new URL(file.contributions).host === 'www.nyccfb.info')).toBe(
      true,
    );
    // A link off the Board's host is not a file of the library.
    expect(
      nycLibraryFiles(
        '<a href="https://fixture.example/DataLibrary/2025_Contributions.csv">',
        2026,
      ),
    ).toEqual([]);
  });
});

describe('the ny-nyccfb filers', () => {
  it('each candidate in each election is a filer with its office code, its district and its election year', async () => {
    const { filers } = await run();
    expect(filers.map((f) => f.filerId)).toEqual(FILER_IDS);
    for (const filer of filers) {
      expect(filer.electionYear).toBe(ELECTION);
      expect(filer.jurisdictionText ?? null).toBeNull();
      const office = nycOfficeType(filer.officeText);
      expect(office).not.toBeNull();
      if (office === 'city-council') expect(filer.district).toMatch(/^[1-9][0-9]?$/u);
      if (office === 'city-officer' || office === 'mayor') expect(filer.district).toBeNull();
      // The name as the contributions file spells it, never with the analysis's id suffix.
      expect(filer.candidateName).not.toContain('(ID:');
    }
    expect(new Set(filers.map((f) => nycOfficeType(f.officeText)))).toEqual(
      new Set(['city-council', 'city-officer']),
    );
  });

  it('a filer whose office names no covered office type is not listed and is counted', async () => {
    const row = rowWhere((r) => kept(r) && categoryOf(r) === 'individual', 'individual row');
    const rows: Row[] = [row, { ...row, RECIPID: '99999', OFFICECD: '6' }];
    const { filers, report } = await run({
      fetcher: fakeFetcher({ contributions: contributions(rows), analysis: NO_ANALYSIS }),
    });
    expect(filers.map((f) => f.filerId)).toEqual([filerOf(row)]);
    expect(report.rowsDropped).toContainEqual({ reason: 'office_not_covered', count: 1 });
  });

  it('a local filer resolves to its jurisdiction and office type', async () => {
    expect(nyNyccfbProfile.localOfficeOf?.('5', null)).toEqual({
      officeTypeId: 'city-council',
      jurisdictionName: NYC_JURISDICTION_NAME,
      district: null,
    });
    expect(nyNyccfbProfile.localOfficeOf?.('11', null)?.officeTypeId).toBe('mayor');
    expect(nyNyccfbProfile.localOfficeOf?.('3', null)?.officeTypeId).toBe('city-officer');
    expect(nyNyccfbProfile.localOfficeOf?.('44', null)?.officeTypeId).toBe('county-executive');
    for (const text of ['6', '66', 'IS', null]) {
      expect(nyNyccfbProfile.localOfficeOf?.(text, null)).toBeNull();
      expect(nyNyccfbProfile.chamberOf(text)).toBeNull();
    }
    expect(jurisdictionKeyOf(NYC_JURISDICTION_NAME, JURISDICTIONS)).toBe(FIXTUREVILLE);
    const { filer, first, last } = await councilFiler();
    expect(nyNyccfbProfile.chamberOf(filer.officeText)).toBeNull();
    const member = localPerson({
      firstName: first,
      lastName: last,
      officeTypeId: 'city-council',
      localDistrict: `district-${filer.district ?? ''}`,
    });
    const { filers } = await run();
    const { proposals } = proposeLinks({
      persons: [member],
      filers,
      profile: nyNyccfbProfile,
      rule: 'latest_campaign',
      pairs: NO_PAIRS,
      today: TODAY,
      jurisdictions: JURISDICTIONS,
    });
    expect(proposals.map((p) => [p.filerId, p.tier, p.outcome, p.cycle])).toEqual([
      [filer.filerId, 'jurisdiction_office_full_name', 'proposed', ELECTION],
    ]);
  });

  it('a filer whose jurisdiction name matches two jurisdictions is not linked', async () => {
    const { filer, first, last } = await councilFiler();
    const { filers } = await run();
    const member = localPerson({
      firstName: first,
      lastName: last,
      officeTypeId: 'city-council',
      localDistrict: `district-${filer.district ?? ''}`,
    });
    const twice: JurisdictionName[] = [
      ...JURISDICTIONS,
      { source_key: 'tiger:place:9912347', name: 'City of New York' },
    ];
    expect(jurisdictionKeyOf(NYC_JURISDICTION_NAME, twice)).toBeNull();
    const { proposals, noFiler } = proposeLinks({
      persons: [member],
      filers,
      profile: nyNyccfbProfile,
      rule: 'latest_campaign',
      pairs: NO_PAIRS,
      today: TODAY,
      jurisdictions: twice,
    });
    // The jurisdiction tier cannot place the filer; the name alone only proposes it for review.
    expect(proposals.every((p) => p.tier === 'full_name')).toBe(true);
    const used = usedLinks({
      state: NYC_SCOPE,
      rule: 'latest_campaign',
      proposals,
      noFiler,
      entries: [],
      filers: new Map(filers.map((f) => [f.filerId, f])),
    });
    expect(used.links).toEqual([]);
  });

  it('a local person is linked only through jurisdiction_office_full_name or full_name', async () => {
    const { filer, first, last } = await councilFiler();
    const { filers } = await run();
    const member = localPerson({
      firstName: first,
      lastName: last,
      officeTypeId: 'city-council',
      localDistrict: `district-${filer.district ?? ''}`,
    });
    const wider: StateAdapterProfile = {
      ...nyNyccfbProfile,
      tiers: ['chamber_district_family', 'chamber_full_name', ...nyNyccfbProfile.tiers],
    };
    for (const profile of [nyNyccfbProfile, wider]) {
      const { proposals } = proposeLinks({
        persons: [member],
        filers,
        profile,
        rule: 'latest_campaign',
        pairs: NO_PAIRS,
        today: TODAY,
        jurisdictions: JURISDICTIONS,
      });
      expect(proposals.length).toBeGreaterThan(0);
      expect(
        proposals.every(
          (p) => p.tier === 'jurisdiction_office_full_name' || p.tier === 'full_name',
        ),
      ).toBe(true);
    }
    // Another seat of the same office: the district disagrees, so only the name proposes it.
    const other = localPerson({
      personKey: 'roster:zz-fixtureville:fixture-2',
      firstName: first,
      lastName: last,
      officeTypeId: 'city-council',
      localDistrict: 'district-99',
    });
    const { proposals } = proposeLinks({
      persons: [other],
      filers,
      profile: nyNyccfbProfile,
      rule: 'latest_campaign',
      pairs: NO_PAIRS,
      today: TODAY,
      jurisdictions: JURISDICTIONS,
    });
    expect(proposals.map((p) => p.tier)).toEqual(['full_name']);
  });

  it('a filer whose family name matches and whose given name does not is queued, not linked', async () => {
    const { filer, last } = await councilFiler();
    const { filers } = await run();
    const someone = localPerson({
      firstName: 'Fixture',
      lastName: last,
      officeTypeId: 'city-council',
      localDistrict: `district-${filer.district ?? ''}`,
    });
    const { proposals, noFiler } = proposeLinks({
      persons: [someone],
      filers,
      profile: nyNyccfbProfile,
      rule: 'latest_campaign',
      pairs: NO_PAIRS,
      today: TODAY,
      jurisdictions: JURISDICTIONS,
    });
    expect(proposals).toEqual([]);
    expect(noFiler).toEqual([someone.personKey]);
    const used = usedLinks({
      state: NYC_SCOPE,
      rule: 'latest_campaign',
      proposals,
      noFiler,
      entries: [],
      filers: new Map(filers.map((f) => [f.filerId, f])),
    });
    expect(used.links).toEqual([]);
    expect(used.queue.length).toBe(1);
  });
});

describe('the ny-nyccfb totals check', () => {
  /** The council filer's rows with no adjustment, and the analysis's row for it with `bump` added. */
  function comparable(bump: number): { filerId: string; contributions: Buffer; analysis: Buffer } {
    const council = ANALYSIS.rows.find((row) => row['office'] === '5' && row['boro_dist'] !== '()');
    if (council === undefined) throw new Error('no council candidate in the analysis');
    const filerId = nycFilerId(council['el_cycle'] ?? '', council['cand_id'] ?? '');
    const rows = CONTRIBUTIONS.rows.filter((row) => filerOf(row) === filerId && kept(row));
    const total = rows.reduce((sum, row) => sum + centsOf(row), 0);
    const net = ((total + bump) / 100).toFixed(2);
    return {
      filerId,
      contributions: contributions(rows),
      analysis: analysis([{ ...council, net_cntns: net }]),
    };
  }

  it("summaries yield the analysis's net contributions over its statements", async () => {
    const setup = comparable(0);
    const { summaries, rows } = await run({
      fetcher: fakeFetcher({ contributions: setup.contributions, analysis: setup.analysis }),
    });
    const dates = csvTable(setup.contributions)
      .rows.map((row) => parseNycDate(row['DATE'] ?? '') ?? '')
      .sort();
    expect(summaries).toEqual([
      {
        filerId: setup.filerId,
        reportId: `EC${String(ELECTION)}:${setup.filerId}:1-16`,
        periodFrom: dates[0],
        periodTo: dates[dates.length - 1],
        contributionsCents: rows.reduce((sum, row) => sum + row.amountCents, 0),
        unitemisedCents: null,
      },
    ]);
  });

  it('a run with summaries stores agrees for matching fixture totals and conflict for a fixture whose summary is 1% higher', async () => {
    const check = async (bump: number) => {
      const setup = comparable(bump);
      const { rows, summaries } = await run({
        fetcher: fakeFetcher({ contributions: setup.contributions, analysis: setup.analysis }),
      });
      const w = windowOf([setup.filerId]);
      const classified = classify(rows, nyNyccfbProfile).rows;
      const totals = personTotals([setup.filerId], w, classified);
      const second = secondSourceSum([setup.filerId], w, latestSummaries(summaries));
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

  it("a filer with a transfer, an adjustment, an unreadable row or a row on a statement the analysis does not cover gets no summary, and an unattributed row withholds the election's", async () => {
    const setup = comparable(0);
    const base = csvTable(setup.contributions).rows;
    const row = base[0];
    if (row === undefined) throw new Error('no comparable row');
    for (const extra of [
      { ...row, SCHEDULE: 'G' },
      { ...row, SCHEDULE: 'M', AMNT: '-50' },
      { ...row, DATE: '' },
      { ...row, FILING: '17' },
      { ...row, RECIPID: '' },
    ]) {
      const { summaries, report } = await run({
        fetcher: fakeFetcher({
          contributions: contributions([...base, extra]),
          analysis: setup.analysis,
        }),
      });
      expect(summaries, JSON.stringify(extra)).toEqual([]);
      expect(report.rowsDropped).toContainEqual({ reason: 'summary_withheld', count: 1 });
    }
    // A liability or an independent spender's row is not in the Board's figure: the summary stays.
    for (const extra of [
      { ...row, SCHEDULE: 'N' },
      { ...row, OFFICECD: 'IS' },
    ]) {
      const { summaries } = await run({
        fetcher: fakeFetcher({
          contributions: contributions([...base, extra]),
          analysis: setup.analysis,
        }),
      });
      expect(summaries).toHaveLength(1);
    }
  });

  it('the saved fixture, with its adjustments, offers no summary for the filers that have one', async () => {
    const { summaries } = await run();
    const adjusted = new Set(
      CONTRIBUTIONS.rows.filter((row) => row['SCHEDULE'] === 'M').map(filerOf),
    );
    expect(adjusted.size).toBeGreaterThan(0);
    expect(summaries.some((row) => adjusted.has(row.filerId))).toBe(false);
  });
});

describe('the ny-nyccfb requests and the source', () => {
  it("the library page is read, then each election's analysis and contributions from the floor's year to the run's, once per run", async () => {
    const { fetcher, adapter, ctx } = await run();
    const expected = [NYC_LIBRARY_PAGE];
    for (const file of ELECTION_FILES) {
      if (file.summary !== null) expected.push(file.summary);
      expected.push(file.contributions);
    }
    expect(fetcher.urls).toEqual(expected);
    expect(fetcher.urls.some((url) => url.includes('2027'))).toBe(false);
    expect(fetcher.urls.some((url) => url.includes('2017'))).toBe(false);
    // A window after the run's year reads nothing and asks for nothing more.
    expect(await collect(adapter.contributions(ctx, windowOf(FILER_IDS, 2027)))).toEqual([]);
    expect(await collect(summariesOf(adapter, ctx, windowOf(FILER_IDS, 2027)))).toEqual([]);
    expect(fetcher.urls).toEqual(expected);
  });

  it("the edition is the latest election's file's Last-Modified date", async () => {
    const { report } = await run();
    expect(report.datasets[NYC_CONTRIBUTIONS_ID]).toEqual({
      edition: '2026-01-16',
      downloaded_on: TODAY,
      source_url: LATEST?.contributions,
    });
    expect(report.datasets[NYC_SUMMARY_ID]?.edition).toBe(TODAY);
  });

  it('a selected column missing from the header fails with NycFieldsChanged, and so does a page that links no file', async () => {
    const header = CONTRIBUTIONS.header.filter((column) => column !== 'AMNT');
    const fetcher = fakeFetcher({ contributions: encode({ header, rows: [] }) });
    await expect(run({ fetcher })).rejects.toBeInstanceOf(NycFieldsChanged);
    const noNet = ANALYSIS.header.filter((column) => column !== 'net_cntns');
    const analysisFetcher = fakeFetcher({ analysis: encode({ header: noNet, rows: [] }) });
    await expect(run({ fetcher: analysisFetcher })).rejects.toBeInstanceOf(NycFieldsChanged);
    const empty = fakeFetcher({ page: Buffer.from('<html>no files</html>') });
    await expect(run({ fetcher: empty })).rejects.toBeInstanceOf(NycFieldsChanged);
    const emptyCsv = fakeFetcher({ contributions: Buffer.alloc(0) });
    await expect(run({ fetcher: emptyCsv })).rejects.toBeInstanceOf(NycFieldsChanged);
    const emptySummary = fakeFetcher({ analysis: Buffer.alloc(0) });
    await expect(run({ fetcher: emptySummary })).rejects.toBeInstanceOf(NycFieldsChanged);
  });

  it('a challenge or a refusal throws NycSourceRefused', async () => {
    const fetcher = fakeFetcher({ page: { kind: 'challenge', status: 403 } });
    await expect(run({ fetcher })).rejects.toBeInstanceOf(NycSourceRefused);
    const refused = fakeFetcher({ contributions: { kind: 'disallowed', reason: 'daily_cap' } });
    await expect(run({ fetcher: refused })).rejects.toBeInstanceOf(NycSourceRefused);
  });

  it('a register entry that is missing, forbidden or link only asks for nothing', async () => {
    for (const sources of [
      [],
      [sourceEntry(NYC_CONTRIBUTIONS_ID, null, { forbidden: true })],
      [sourceEntry(NYC_CONTRIBUTIONS_ID, null, { link_only: true })],
    ]) {
      const fetcher = fakeFetcher();
      const adapter = makeNyNyccfbAdapter({ sources: () => Promise.resolve(sources) });
      await expect(collect(adapter.filers(context(fetcher)))).rejects.toBeInstanceOf(
        NycSourceNotCleared,
      );
      expect(fetcher.urls).toEqual([]);
    }
    // Without the analysis's entry no analysis is asked for and no summary is offered.
    const fetcher = fakeFetcher();
    const adapter = makeNyNyccfbAdapter({
      sources: () => Promise.resolve([sourceEntry(NYC_CONTRIBUTIONS_ID, null)]),
    });
    const ctx = context(fetcher);
    const filers = await collect(adapter.filers(ctx));
    expect(filers.length).toBeGreaterThan(0);
    expect(fetcher.urls.some((url) => ELECTION_FILES.some((f) => f.summary === url))).toBe(false);
    const window = windowOf(filers.map((f) => f.filerId));
    expect(await collect(summariesOf(adapter, ctx, window))).toEqual([]);
  });

  it('a window whose rule is not latest_campaign is refused', async () => {
    const adapter = makeNyNyccfbAdapter({ sources: () => Promise.resolve(register()) });
    await expect(
      collect(
        adapter.contributions(context(fakeFetcher()), { ...windowOf(), rule: 'two_year_dated' }),
      ),
    ).rejects.toBeInstanceOf(NycCfbError);
  });

  it('the adapter writes nothing to the bucket and never calls fetch()', async () => {
    const { fetcher, bucket } = await run();
    expect(fetcher.refused()).toBe(0);
    expect(bucket.keys()).toEqual([]);
  });
});

describe('the ny-nyccfb join and links', () => {
  it("the report link is on a host of the scope's official_hosts", async () => {
    const { rows } = await run();
    const classified = classify(atFloor(rows), nyNyccfbProfile);
    expect(classified.unknownClasses).toEqual([]);
    const named = classified.rows.find((row) => row.organisationName !== null);
    if (named === undefined) throw new Error('no named row');
    const donors = donorIndex({
      state: FIXTURE_SCOPE,
      reviewedOn: '2026-12-01',
      sha256: 'a'.repeat(64),
      donors: [
        {
          key: `state:${FIXTURE_SCOPE}:fixture-donor-1`,
          name: 'Fixture Donor 1',
          spellings: [named.organisationName ?? ''],
          decidedOn: '2026-12-01',
        },
      ],
    });
    const links: UsedLink[] = [
      {
        personKey: 'roster:zz-fixtureville:fixture-1',
        filerId: named.filerId,
        cycle: ELECTION,
        method: 'state_rule',
        reviewedOn: '2026-12-01',
        committeeName: 'Fixture Campaign',
      },
    ];
    expect(nyNyccfbProfile.reportUrl(named.reportId, named.filerId)).toBeNull();
    const built = buildStateReceipts({
      state: FIXTURE_SCOPE,
      scopeEntry: testScope,
      profile: nyNyccfbProfile,
      links,
      windows: [windowOf([named.filerId])],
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
    const classified = classify(atFloor(rows), nyNyccfbProfile).rows;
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
      state: FIXTURE_SCOPE,
      reviewedOn: '2026-12-01',
      sha256: 'a'.repeat(64),
      donors: [
        {
          key: `state:${FIXTURE_SCOPE}:fixture-donor-1`,
          name: 'Fixture Donor 1',
          spellings: [reviewed ?? ''],
          decidedOn: '2026-12-01',
        },
      ],
    });
    const filerIds = [...new Set(classified.map((row) => row.filerId))].sort();
    const links: UsedLink[] = filerIds.map((filerId, i) => ({
      personKey: `roster:zz-fixtureville:fixture-${String(i + 1)}`,
      filerId,
      cycle: ELECTION,
      method: 'state_rule' as const,
      reviewedOn: '2026-12-01',
      committeeName: 'Fixture Campaign',
    }));
    const built = buildStateReceipts({
      state: FIXTURE_SCOPE,
      scopeEntry: testScope,
      profile: nyNyccfbProfile,
      links,
      windows: [windowOf(filerIds)],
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
});

describe('the ny-nyccfb entry, the saved files and the contributor classifier', () => {
  it("the report dates file parses, ascending, from the Board's disclosure deadlines", () => {
    const file = loadStateReportDates(repoRoot(), [NYC_SCOPE]).get(NYC_SCOPE);
    expect(file?.state).toBe(NYC_SCOPE);
    expect(new URL(file?.source_url ?? 'https://invalid.example').host).toBe('www.nyccfb.info');
    const dates = file?.dates.map((entry) => entry.date) ?? [];
    expect(dates.length).toBeGreaterThan(0);
    expect([...dates].sort()).toEqual(dates);
    for (const entry of file?.dates ?? []) {
      const number = /\d+$/u.exec(entry.report)?.[0] ?? '';
      expect(entry.quote.startsWith(`${number} `)).toBe(true);
    }
  });

  it('the entry names the adapter, its state, its local scope and its profile, with no report link', () => {
    expect(nyNyccfbEntry).toMatchObject({
      id: 'ny-nyccfb',
      state: 'NY',
      scope: NYC_SCOPE,
      profile: nyNyccfbProfile,
    });
    expect(nyNyccfbProfile.datasets).toEqual([NYC_CONTRIBUTIONS_ID, NYC_SUMMARY_ID]);
    expect(nyNyccfbProfile.termYears).toBeNull();
    expect(nyNyccfbProfile.tiers).toEqual(['jurisdiction_office_full_name', 'full_name']);
  });

  it('every saved file has a sidecar of the six allowed keys, each file a cut and redacted original', async () => {
    const names = readdirSync(FIXTURE_DIR).filter((name) => !name.endsWith('.meta.json'));
    expect(names.sort()).toEqual([
      'codes.json',
      'contributions-2025.csv',
      'financial-analysis-2025.csv',
    ]);
    for (const name of names) {
      const sample = await readSavedSample(join(FIXTURE_DIR, name));
      const meta = SidecarSchema.parse(
        JSON.parse(readFileSync(join(FIXTURE_DIR, `${name}.meta.json`), 'utf8')),
      );
      expect(meta.sha256).toBe(sample.meta.sha256);
    }
    for (const name of ['contributions-2025.csv', 'financial-analysis-2025.csv']) {
      const meta = SidecarSchema.parse(
        JSON.parse(readFileSync(join(FIXTURE_DIR, `${name}.meta.json`), 'utf8')),
      );
      expect(meta.transformations?.some((entry) => entry.startsWith('cut to '))).toBe(true);
      expect(meta.transformations?.some((entry) => entry.startsWith('redacted: '))).toBe(true);
    }
    // Every intermediary column of the saved rows is blank.
    for (const row of CONTRIBUTIONS.rows) {
      for (const column of CONTRIBUTIONS.header.filter((c) => c.startsWith('INT'))) {
        expect(row[column], column).toBe('');
      }
    }
  });

  it("with the employer and occupation recorded, an individual's text reaches the classifier and its code is the total's industryKey", async () => {
    const row = rowWhere((r) => kept(r) && categoryOf(r) === 'individual', 'individual row');
    const named = { ...row, EMPNAME: 'Fixture Organisation', OCCUPATION: 'Fixture' };
    const classifier = recordingClassifier({ 'Fixture Organisation': 'Z9000' });
    const fetcher = fakeFetcher({ contributions: contributions([named]), analysis: NO_ANALYSIS });
    const { rows } = await run({ fetcher, deps: { classifier }, fields: CONTRIBUTIONS.header });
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

  it('without a recorded field list no individual text reaches the classifier', async () => {
    const row = rowWhere((r) => kept(r) && categoryOf(r) === 'individual', 'individual row');
    const named = { ...row, EMPNAME: 'Fixture Organisation', OCCUPATION: 'Fixture' };
    const classifier = recordingClassifier({ 'Fixture Organisation': 'Z9000' });
    const fetcher = fakeFetcher({ contributions: contributions([named]), analysis: NO_ANALYSIS });
    const { rows } = await run({ fetcher, deps: { classifier }, fields: null });
    expect(classifier.texts).toEqual([{ kind: 'individual', employer: null, occupation: null }]);
    expect(rows[0]?.industryKey).toBeNull();
  });

  it('records individual categoryCents during each contributions window rather than before windowing', async () => {
    const row = rowWhere((r) => kept(r) && categoryOf(r) === 'individual', 'individual row');
    const named = { ...row, EMPNAME: 'Fixture Organisation', OCCUPATION: 'Fixture' };
    const classifier = recordingClassifier({ 'Fixture Organisation': 'Z9000' });
    const fetcher = fakeFetcher({ contributions: contributions([named]), analysis: NO_ANALYSIS });
    const adapter = makeNyNyccfbAdapter({
      classifier,
      sources: () => Promise.resolve(register(CONTRIBUTIONS.header)),
    });
    const ctx = context(fetcher);
    const filers = await collect(adapter.filers(ctx));
    expect(adapter.report().categoryCents).toEqual({ rule: 0, model: 0, none: 0 });
    const before = adapter.report().categoryCents;
    await collect(
      adapter.contributions(
        ctx,
        windowOf(
          filers.map((filer) => filer.filerId),
          ELECTION,
        ),
      ),
    );
    const after = adapter.report().categoryCents;
    expect(after.rule - before.rule).toBe(centsOf(named));
    expect(after.none - before.none).toBe(0);
  });

  it('passes conditional validators and skips unchanged election files on not_modified', async () => {
    const seenConditionals: (FetchRequest['conditional'] | undefined)[] = [];
    const base = fakeFetcher({
      contributions: { kind: 'not_modified', finalUrl: LATEST?.contributions ?? '' },
      analysis: { kind: 'not_modified', finalUrl: LATEST?.summary ?? '' },
    });
    const fetcher: Fetcher = {
      fetch: (req) => base.fetch(req),
      download: (req, key) => base.download(req, key),
      stream: (req, consume) => {
        if (req.url === LATEST?.contributions || req.url === LATEST?.summary) {
          seenConditionals.push(req.conditional);
        }
        return base.stream(req, consume);
      },
    };
    const previous: Record<string, { etag?: string | null; lastModified?: string | null }> = {};
    if (LATEST?.contributions !== undefined) {
      previous[LATEST.contributions] = { etag: '"fixture-etag"', lastModified: LAST_MODIFIED };
    }
    if (LATEST?.summary !== undefined && LATEST.summary !== null) {
      previous[LATEST.summary] = { lastModified: LAST_MODIFIED };
    }
    const adapter = makeNyNyccfbAdapter({
      previous,
      sources: () => Promise.resolve(register(CONTRIBUTIONS.header)),
    });
    const ctx = context(fetcher);
    const filers = await collect(adapter.filers(ctx));
    expect(filers).toEqual([]);
    expect(seenConditionals).toContainEqual({
      etag: '"fixture-etag"',
      lastModified: LAST_MODIFIED,
    });
  });
});
