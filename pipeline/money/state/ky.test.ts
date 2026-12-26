// The Kentucky adapter (`ky-kref`, PIPE-money-state) on the cut, redacted copies of the Registry of
// Election Finance's contribution exports under __fixtures__/ky: one candidate of each chamber in
// the latest general election and one statewide candidate, with the page's lists of those
// elections. The filers by candidate, office and district, the classes the contribution types file,
// the dropped receipts, the header and list checks, the requests, the join tiers (statewide
// included) and the receipt links. No case fetches: a fake fetcher streams each list and export from
// the saved files, with CRLF lines as the site sends them.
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
import type {
  FetchRequest,
  FetchResult,
  Fetcher,
  StreamMeta,
  StreamResult,
} from '../../lib/fetch/types.ts';
import { repoRoot } from '../../lib/paths.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  KY_CONTRIBUTION_MODES,
  KY_COUNT_COLUMNS,
  KY_DATASET_ID,
  KY_ELECTION_DATES_URL,
  KY_EXPORT_COLUMNS,
  KY_EXPORT_HEADERS_TIMEOUT_MS,
  KY_EXPORT_URL,
  KY_LIST_HEADERS_TIMEOUT_MS,
  KY_NOT_CONTRIBUTION_MODES,
  KY_NOT_CONTRIBUTION_TYPES,
  KY_OFFICES,
  KY_SEARCH_PAGE,
  KY_TEXT_COLUMNS,
  KY_UNCLASSIFIED,
  KyExportFailed,
  KyFieldsChanged,
  KyKrefError,
  KySourceNotCleared,
  KySourceRefused,
  bisectKyDateRange,
  cleanAmount,
  isClosedUnavailableKyElection,
  kyElectionTypesUrl,
  kyExportUrl,
  kyFilerOf,
  kyInitialDateChunks,
  kyKrefEntry,
  kyKrefProfile,
  kyListDate,
  kyOfficesUrl,
  makeKyKrefAdapter,
  parseKyDate,
} from '../../sources/states/ky-kref.ts';
import type { KyAdapterDeps } from '../../sources/states/ky-kref.ts';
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
  scope: 'KY',
  topic_lines_live: false,
  window_rule: 'two_year_dated',
  topics_matched_on: null,
  official_hosts: ['fixture.example'],
  totals_as_filed: false,
  state_site_url: 'https://fixture.example/search',
};

const FIXTURE_DIR = join(import.meta.dirname, '__fixtures__', 'ky');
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

/** A table as the site sends it: UTF-8 with CRLF lines. */
function encode(table: Table): Buffer {
  const lines = [table.header, ...table.rows.map((row) => table.header.map((c) => row[c] ?? ''))];
  return Buffer.from(`${lines.map((cells) => cells.map(csvField).join(',')).join('\r\n')}\r\n`);
}

const EXPORTS: Readonly<Record<Group, Table>> = {
  house: csvTable(readFileSync(join(FIXTURE_DIR, 'export-house.csv'))),
  senate: csvTable(readFileSync(join(FIXTURE_DIR, 'export-senate.csv'))),
  statewide: csvTable(readFileSync(join(FIXTURE_DIR, 'export-statewide.csv'))),
};
const CODES = JSON.parse(readFileSync(join(FIXTURE_DIR, 'codes.json'), 'utf8')) as {
  header: string[];
  pageContributionTypes: string[];
  pageContributionModes: string[];
  contributionTypes: Record<string, number>;
  contributionModes: Record<string, number>;
  fixtureLists: {
    dates: string[];
    types: Record<string, string[]>;
    offices: Record<string, string[]>;
  };
};
const HEADER = EXPORTS.house.header;

function groupOf(office: string): Group | null {
  const found = Object.hasOwn(KY_OFFICES, office) ? KY_OFFICES[office] : undefined;
  if (found === undefined) return null;
  return found.chamber ?? 'statewide';
}

/** Each saved export's election and office, from the saved lists. */
const SAVED: { group: Group; electionDate: string; electionType: string; office: string }[] =
  Object.entries(CODES.fixtureLists.offices).flatMap(([key, offices]) => {
    const [electionDate = '', electionType = ''] = key.split('|');
    return offices.flatMap((office) => {
      const group = groupOf(office);
      return group === null ? [] : [{ group, electionDate, electionType, office }];
    });
  });

const ALL_ROWS = GROUPS.flatMap((group) => EXPORTS[group].rows.map((row) => ({ group, row })));

function filerIdOf(row: Row): string | null {
  return (
    kyFilerOf(
      row['Recipient Last Name'] ?? '',
      row['Recipient First Name'] ?? '',
      row['Office Sought'] ?? '',
      row['Location'] ?? '',
    )?.filerId ?? null
  );
}

function classOf(row: Row): string {
  const type = row['Contribution Type'] ?? '';
  return type === '' ? KY_UNCLASSIFIED : type;
}

function categoryOf(row: Row): string | undefined {
  const type = classOf(row);
  return Object.hasOwn(kyKrefProfile.classes, type) ? kyKrefProfile.classes[type] : undefined;
}

function centsOf(row: Row): number {
  return parseCents(cleanAmount(row['Amount'] ?? ''));
}

/** The rows the adapter keeps: contributions of a covered candidate, dated and above zero. */
function kept(row: Row): boolean {
  const mode = row['Contribution Mode'] ?? '';
  return (
    KY_CONTRIBUTION_MODES.includes(mode) &&
    !Object.hasOwn(KY_NOT_CONTRIBUTION_TYPES, classOf(row)) &&
    categoryOf(row) !== undefined &&
    filerIdOf(row) !== null &&
    parseKyDate(row['Receipt Date'] ?? '') !== null &&
    centsOf(row) > 0
  );
}

const FILER_IDS = [
  ...new Set(ALL_ROWS.flatMap(({ row }) => (kept(row) ? [filerIdOf(row) ?? ''] : []))),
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
 * A fetcher whose `stream()` serves the page's saved lists (with one election before the floor's
 * added to the dates), each saved export for its election and office, and a header only for every
 * other export; `fetch()` and `download()` are refused and counted.
 */
function fakeFetcher(
  answers: { exports?: Partial<Record<Group, Answer>>; dates?: Answer } = {},
): FakeFetcher {
  const urls: string[] = [];
  let refused = 0;
  const refuse = (): Promise<never> => {
    refused += 1;
    return Promise.reject(new Error('the adapter used fetch or download'));
  };
  const json = (value: unknown): Buffer => Buffer.from(JSON.stringify(value));
  return {
    urls,
    refused: () => refused,
    fetch: (): Promise<FetchResult> => refuse(),
    download: (): Promise<FetchResult> => refuse(),
    async stream(req: FetchRequest, consume): Promise<StreamResult> {
      urls.push(req.url);
      const url = new URL(req.url);
      let answer: Answer;
      if (req.url === KY_ELECTION_DATES_URL) {
        answer = answers.dates ?? json([...CODES.fixtureLists.dates, '11/8/2016']);
      } else if (url.pathname.endsWith('/GetElectionTypeByDate')) {
        const date = parseKyDate(url.searchParams.get('electionDate') ?? '') ?? '';
        answer = json(CODES.fixtureLists.types[date] ?? []);
      } else if (url.pathname.endsWith('/GetOfficeByDate_Type')) {
        const date = parseKyDate(url.searchParams.get('electionDate') ?? '') ?? '';
        const type = url.searchParams.get('electionType') ?? '';
        answer = json(CODES.fixtureLists.offices[`${date}|${type}`] ?? []);
      } else {
        const date = parseKyDate(url.searchParams.get('ElectionDate') ?? '') ?? '';
        const saved = SAVED.find(
          (s) =>
            s.electionDate === date &&
            s.electionType === url.searchParams.get('ElectionType') &&
            s.office === url.searchParams.get('OfficeSought'),
        );
        answer =
          saved === undefined
            ? encode({ header: HEADER, rows: [] })
            : (answers.exports?.[saved.group] ?? encode(EXPORTS[saved.group]));
      }
      if (!Buffer.isBuffer(answer)) return answer;
      await consume(Readable.from([answer]), {
        status: 200,
        contentType: 'text/csv',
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
    id: KY_DATASET_ID,
    kind: 'dataset',
    name: 'Fixture dataset',
    publisher: 'Fixture publisher',
    url: KY_SEARCH_PAGE,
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
    deps?: KyAdapterDeps;
    fields?: readonly string[] | null;
  } = {},
) {
  const fetcher = opts.fetcher ?? fakeFetcher();
  const bucket = createMemoryBucket();
  const adapter = makeKyKrefAdapter({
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
    officeKey: 'ky-fixture-office',
    chamber: 'house',
    district: 1,
    raceKey: null,
    electionKey: null,
    electionYear: null,
    ...extra,
  };
}

function rowWhere(predicate: (row: Row) => boolean, what: string): { group: Group; row: Row } {
  const found = ALL_ROWS.find(({ row }) => predicate(row));
  if (found === undefined) throw new Error(`the fixture holds no ${what}`);
  return found;
}

function only(group: Group, rows: Row[]): Partial<Record<Group, Answer>> {
  return Object.fromEntries(
    GROUPS.map((g) => [g, encode({ header: HEADER, rows: g === group ? rows : [] })]),
  );
}

// ---------------------------------------------------------------------------------------------

describe('the ky-kref parsers', () => {
  it('addresses, phones and emails are dropped at parse', async () => {
    const { rows, filers, report } = await run();
    expect(rows.length).toBeGreaterThan(0);
    for (const text of stringsOf({ rows, filers, report })) {
      expect(looksPersonal(text)).toBe(false);
    }
    const out = JSON.stringify({ rows, filers, report });
    for (const value of [
      'Fixture Person',
      'Fixture Organisation',
      'Testville',
      'Fixture in-kind',
    ]) {
      expect(out).not.toContain(value);
    }
  });

  it("an individual's rows leave the adapter only as one total per filer and class, with no name", async () => {
    const { rows } = await run();
    const totals = rows.filter((row) => {
      const category = kyKrefProfile.classes[row.contributorClass];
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
      const expected = ALL_ROWS.filter(
        ({ row: r }) =>
          kept(r) &&
          filerIdOf(r) === row.filerId &&
          classOf(r) === row.contributorClass &&
          cycleOfDate(parseKyDate(r['Receipt Date'] ?? '') ?? '') === cycle,
      ).reduce((sum, { row: r }) => sum + centsOf(r), 0);
      expect(row.amountCents).toBe(expected);
    }
  });

  it("every contribution type and mode in the capture's codes file is the profile's or a dropped receipt's", () => {
    const types = new Set([
      ...Object.keys(CODES.contributionTypes),
      ...CODES.pageContributionTypes,
    ]);
    expect(types.size).toBeGreaterThan(0);
    for (const type of types) {
      const code = type === '' ? KY_UNCLASSIFIED : type;
      const known =
        Object.hasOwn(kyKrefProfile.classes, code) ||
        Object.hasOwn(KY_NOT_CONTRIBUTION_TYPES, code);
      expect(known, type).toBe(true);
    }
    const modes = new Set([
      ...Object.keys(CODES.contributionModes),
      ...CODES.pageContributionModes,
    ]);
    for (const mode of modes) {
      const known =
        KY_CONTRIBUTION_MODES.includes(mode) || Object.hasOwn(KY_NOT_CONTRIBUTION_MODES, mode);
      expect(known, mode).toBe(true);
    }
  });

  it('loans, transfers, interest, carried balances, unknown modes, returns and unreadable rows are dropped by reason', async () => {
    const { group, row } = rowWhere(
      (r) => kept(r) && categoryOf(r) === 'individual',
      "individual's contribution",
    );
    const rows: Row[] = [
      { ...row, 'Contribution Mode': 'LOAN' },
      { ...row, 'Contribution Mode': 'TRANSFER' },
      { ...row, 'Contribution Mode': 'FIXTURE_MODE' },
      { ...row, 'Contribution Type': 'INTEREST' },
      { ...row, 'Contribution Type': 'BALANCE_CARRYFORWARD' },
      { ...row, Amount: '-25.00' },
      { ...row, Amount: '1.005' },
      { ...row, 'Receipt Date': '2/30/2026' },
      { ...row, 'Office Sought': 'SHERIFF' },
    ];
    const result = await run({ fetcher: fakeFetcher({ exports: only(group, rows) }) });
    expect(result.rows).toEqual([]);
    expect(result.report.rowsDropped).toEqual([
      { reason: 'carry_forward', count: 1 },
      { reason: 'interest', count: 1 },
      { reason: 'loan', count: 1 },
      { reason: 'mode_unknown', count: 1 },
      { reason: 'refund', count: 1 },
      { reason: 'row_invalid', count: 3 },
      { reason: 'transfer', count: 1 },
    ]);
  });

  it("an organisation's name that reads as an address, or comes with a person's given name, is withheld and never classified", async () => {
    const { group, row } = rowWhere(
      (r) => kept(r) && categoryOf(r) === 'organisation',
      "organisation's contribution",
    );
    const classifier = recordingClassifier();
    const rows: Row[] = [
      { ...row, 'From Organization Name': '123 Fixture St', 'Contributor First Name': '' },
      { ...row, 'From Organization Name': 'Smith, Jane', 'Contributor First Name': '' },
      { ...row, 'Contributor First Name': 'Fixture' },
    ];
    const { rows: out } = await run({
      fetcher: fakeFetcher({ exports: only(group, rows) }),
      deps: { classifier },
    });
    expect(out).toHaveLength(3);
    expect(out.every((r) => r.organisationName === null)).toBe(true);
    expect(classifier.texts).toEqual([]);
  });

  it("the export's amounts, dates and filers are read exactly", () => {
    expect(cleanAmount('1,000.00')).toBe('1000.00');
    expect(parseCents(cleanAmount('-50.00'))).toBe(-5000);
    expect(parseCents(cleanAmount('520.21'))).toBe(52021);
    expect(parseKyDate('9/8/2023')).toBe('2023-09-08');
    expect(parseKyDate('11/07/2023 00:00:00')).toBe('2023-11-07');
    expect(parseKyDate('2/30/2026')).toBeNull();
    expect(kyFilerOf('Smith', 'Jane', 'STATE REPRESENTATIVE', '20TH DISTRICT')).toEqual({
      filerId: 'H20:SMITH.JANE',
      officeText: 'STATE REPRESENTATIVE',
      district: '20',
      candidateName: 'Jane Smith',
    });
    expect(kyFilerOf('Smith', 'Jane', 'STATE SENATOR (EVEN)', '3RD DISTRICT')?.filerId).toBe(
      'S3:SMITH.JANE',
    );
    expect(kyFilerOf('Smith', 'Jane', 'GOVERNOR', 'STATEWIDE')).toMatchObject({
      filerId: 'GOV:SMITH.JANE',
      district: null,
    });
    expect(kyFilerOf('Smith', 'Jane', 'SLATE', 'STATEWIDE')).toMatchObject({
      filerId: 'GOV:SMITH.JANE',
      officeText: 'SLATE',
      district: null,
    });
    expect(kyFilerOf('Smith', 'Jane', 'SUPREME COURT JUSTICE', '3RD DISTRICT')).toMatchObject({
      filerId: 'SCJ3:SMITH.JANE',
      officeText: 'SUPREME COURT JUSTICE',
      district: null,
    });
    // Accented names normalize without splitting on diacritics, and long names stay collision-free.
    expect(kyFilerOf('Peña', 'José', 'STATE REPRESENTATIVE', '20TH DISTRICT')?.filerId).toBe(
      'H20:PENA.JOSE',
    );
    const longA = kyFilerOf(
      'Bartholomew-Vanderbilt-Montgomery-Smythe-Williamson',
      'Alexandria-Elizabeth-A',
      'STATE REPRESENTATIVE',
      '20TH DISTRICT',
    );
    const longB = kyFilerOf(
      'Bartholomew-Vanderbilt-Montgomery-Smythe-Williamson',
      'Alexandria-Elizabeth-B',
      'STATE REPRESENTATIVE',
      '20TH DISTRICT',
    );
    expect(longA?.filerId.length).toBeLessThanOrEqual(64);
    expect(longB?.filerId.length).toBeLessThanOrEqual(64);
    expect(longA?.filerId).not.toBe(longB?.filerId);
    expect(kyFilerOf('Smith', 'Jane', 'SHERIFF', 'FRANKLIN')).toBeNull();
    expect(kyListDate('2023-11-07')).toBe('11/7/2023');
    expect(kyElectionTypesUrl('2023-11-07')).toBe(
      'https://secure.kentucky.gov/kref/publicsearch/BallotSearch/GetElectionTypeByDate?electionDate=11%2F7%2F2023',
    );
    expect(kyOfficesUrl('2022-05-17', 'PRIMARY')).toBe(
      'https://secure.kentucky.gov/kref/publicsearch/GetOfficeByDate_Type?electionDate=5%2F17%2F2022&electionType=PRIMARY',
    );
    expect(kyExportUrl('2023-11-07', 'GENERAL', 'SECRETARY OF STATE')).toBe(
      `${KY_EXPORT_URL}?ElectionDate=11%2F07%2F2023%2000%3A00%3A00&ElectionType=GENERAL&OfficeSought=SECRETARY%20OF%20STATE&ContributionSearchType=Candidate`,
    );
  });
});

describe('the ky-kref filers', () => {
  it('each candidate, office and district is a filer with its office text, its district and no election year', async () => {
    const { filers } = await run();
    expect(filers.map((f) => f.filerId)).toEqual(FILER_IDS);
    for (const filer of filers) {
      expect(filer.electionYear).toBeNull();
      const rows = ALL_ROWS.filter(({ row }) => filerIdOf(row) === filer.filerId);
      expect(rows.map(({ row }) => row['Office Sought'])).toContain(filer.officeText);
      const group = groupOf(filer.officeText ?? '');
      if (group === 'statewide') expect(filer.district).toBeNull();
      else expect(filer.district).toMatch(/^[1-9][0-9]*$/u);
    }
    expect(new Set(filers.map((f) => groupOf(f.officeText ?? '')))).toEqual(new Set(GROUPS));
  });

  it('a statewide filer is resolved to its office type and a legislative one is not', async () => {
    const { filers } = await run();
    const statewide = filers.filter((f) => groupOf(f.officeText ?? '') === 'statewide');
    const legislative = filers.filter((f) => groupOf(f.officeText ?? '') !== 'statewide');
    expect(statewide.length).toBeGreaterThan(0);
    expect(legislative.length).toBeGreaterThan(0);
    for (const filer of statewide) {
      expect(kyKrefProfile.statewideOfficeOf?.(filer.officeText)).not.toBeNull();
      expect(kyKrefProfile.chamberOf(filer.officeText)).toBeNull();
    }
    for (const filer of legislative) {
      expect(kyKrefProfile.statewideOfficeOf?.(filer.officeText)).toBeNull();
      expect(kyKrefProfile.chamberOf(filer.officeText)).not.toBeNull();
    }
    expect(kyKrefProfile.statewideOfficeOf?.('GOVERNOR')).toBe('governor');
    expect(kyKrefProfile.statewideOfficeOf?.('SLATE')).toBe('governor');
    expect(kyKrefProfile.statewideOfficeOf?.('SUPREME COURT JUSTICE')).toBe(
      'state-appellate-judge',
    );
    expect(kyKrefProfile.statewideOfficeOf?.('AUDITOR OF PUBLIC ACCOUNTS')).toBe(
      'statewide-executive-other',
    );
    expect(kyKrefProfile.statewideOfficeOf?.('SHERIFF')).toBeNull();
    expect(kyKrefProfile.chamberOf('STATE SENATOR (ODD)')).toBe('senate');
  });

  it('a statewide person is linked only through office_full_name or full_name, and a legislator never through office_full_name', async () => {
    const { filers } = await run();
    const filer = filers.find((f) => groupOf(f.officeText ?? '') === 'statewide');
    if (filer === undefined) throw new Error('no statewide filer');
    const variant = filerNameVariants(filer.candidateName, kyKrefProfile.nameFormat)[0];
    if (variant === undefined) throw new Error('no name variant');
    const statewide = person({
      personKey: 'wikidata:Q1',
      firstName: variant.first,
      lastName: variant.last,
      chamber: null,
      district: null,
      officeTypeId: kyKrefProfile.statewideOfficeOf?.(filer.officeText) ?? '',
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
      profile: kyKrefProfile,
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

describe('the ky-kref totals check', () => {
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

describe('the ky-kref requests and the source', () => {
  it("the page's lists are read, then each covered office's export of each election since the floor's, once per run", async () => {
    const { fetcher } = await run();
    const dates = [...new Set(CODES.fixtureLists.dates.map((d) => parseKyDate(d) ?? ''))].sort();
    const expected = [KY_ELECTION_DATES_URL];
    for (const date of dates) {
      expected.push(kyElectionTypesUrl(date));
      for (const type of CODES.fixtureLists.types[date] ?? []) {
        expected.push(kyOfficesUrl(date, type));
        for (const office of CODES.fixtureLists.offices[`${date}|${type}`] ?? []) {
          if (groupOf(office) !== null) expected.push(kyExportUrl(date, type, office));
        }
      }
    }
    expect(fetcher.urls).toEqual(expected);
    expect(fetcher.urls.some((url) => url.includes('SHERIFF'))).toBe(false);
    expect(fetcher.urls.some((url) => url.includes('2016'))).toBe(false);
    expect(SAVED.map((s) => s.group).sort()).toEqual([...GROUPS].sort());
  });

  it('a selected column missing from the header, an empty export body, or a non-list fails with KyFieldsChanged', async () => {
    const header = HEADER.filter((column) => column !== 'Amount');
    const fetcher = fakeFetcher({ exports: { house: encode({ header, rows: [] }) } });
    await expect(run({ fetcher })).rejects.toBeInstanceOf(KyFieldsChanged);
    const emptyBody = fakeFetcher({ exports: { house: Buffer.alloc(0) } });
    await expect(run({ fetcher: emptyBody })).rejects.toBeInstanceOf(KyFieldsChanged);
    const broken = fakeFetcher({ dates: Buffer.from('<html>not a list</html>') });
    await expect(run({ fetcher: broken })).rejects.toBeInstanceOf(KyFieldsChanged);
  });

  it('uncovered offices listed by the page are logged during indexing', async () => {
    const logged: Record<string, unknown>[] = [];
    const log = createLogger({
      service: 'pipeline',
      level: 'info',
      sink: (line) => {
        logged.push(JSON.parse(line) as Record<string, unknown>);
      },
    });
    const fetcher = fakeFetcher();
    const adapter = makeKyKrefAdapter({ sources: () => Promise.resolve([sourceEntry(null)]) });
    const ctx = fixtureContext({ bucket: createMemoryBucket(), fetcher, now: NOW, log });
    await collect(adapter.filers(ctx));
    const events = logged.filter((entry) => entry['event'] === 'ky_kref.offices_uncovered');
    expect(events.length).toBeGreaterThan(0);
  });

  it('a challenge or a refusal throws KySourceRefused', async () => {
    const fetcher = fakeFetcher({ dates: { kind: 'challenge', status: 403 } });
    await expect(run({ fetcher })).rejects.toBeInstanceOf(KySourceRefused);
    const refused = fakeFetcher({
      exports: { senate: { kind: 'disallowed', reason: 'daily_cap' } },
    });
    await expect(run({ fetcher: refused })).rejects.toBeInstanceOf(KySourceRefused);
  });

  it('a pre-answer timeout retries and succeeds when the next attempt streams', async () => {
    const inner = fakeFetcher();
    let timedOutOnce = false;
    const exportTimeouts: (number | undefined)[] = [];
    const listTimeouts: (number | undefined)[] = [];
    const flaky = {
      ...inner,
      stream: async (
        request: Parameters<Fetcher['stream']>[0],
        consume: Parameters<Fetcher['stream']>[1],
      ) => {
        if (request.url.includes('ExportContributors')) {
          exportTimeouts.push(request.headersTimeoutMs);
        } else {
          listTimeouts.push(request.headersTimeoutMs);
        }
        if (!timedOutOnce && request.url.includes('ExportContributors')) {
          timedOutOnce = true;
          return { kind: 'error', status: null, reason: 'timeout' } as const;
        }
        return inner.stream(request, consume);
      },
    };
    const result = await run({ fetcher: flaky });
    expect(timedOutOnce).toBe(true);
    expect(result.rows.length).toBeGreaterThan(0);
    expect(result.report.requests).toBe(inner.urls.length + 1);
    expect(exportTimeouts.length).toBeGreaterThan(0);
    expect(exportTimeouts.every((ms) => ms === KY_EXPORT_HEADERS_TIMEOUT_MS)).toBe(true);
    expect(listTimeouts.every((ms) => ms === KY_LIST_HEADERS_TIMEOUT_MS)).toBe(true);
  });

  it('a register entry that is missing, forbidden or link only asks for nothing', async () => {
    for (const sources of [
      [],
      [sourceEntry(null, { forbidden: true })],
      [sourceEntry(null, { link_only: true })],
    ]) {
      const fetcher = fakeFetcher();
      const adapter = makeKyKrefAdapter({ sources: () => Promise.resolve(sources) });
      await expect(collect(adapter.filers(context(fetcher)))).rejects.toBeInstanceOf(
        KySourceNotCleared,
      );
      expect(fetcher.urls).toEqual([]);
    }
  });

  it('a window whose rule is not two_year_dated is refused', async () => {
    const adapter = makeKyKrefAdapter({ sources: () => Promise.resolve([sourceEntry(null)]) });
    await expect(
      collect(
        adapter.contributions(context(fakeFetcher()), {
          ...windowOf(2026),
          rule: 'latest_campaign',
        }),
      ),
    ).rejects.toBeInstanceOf(KyKrefError);
  });

  it('the adapter writes nothing to the bucket and never calls fetch()', async () => {
    const { fetcher, bucket } = await run();
    expect(fetcher.refused()).toBe(0);
    expect(bucket.keys()).toEqual([]);
  });
});

describe('the ky-kref join and links', () => {
  it("the report link is on a host of the scope's official_hosts", async () => {
    const { rows } = await run();
    const classified = classify(atFloor(rows), kyKrefProfile);
    expect(classified.unknownClasses).toEqual([]);
    const named = classified.rows.find((row) => row.organisationName !== null);
    if (named === undefined) throw new Error('no named row');
    const cycle = cycleOfDate(named.date);
    const donors = donorIndex({
      state: 'KY',
      reviewedOn: '2026-12-01',
      sha256: 'a'.repeat(64),
      donors: [
        {
          key: 'state:KY:fixture-donor-1',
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
    expect(kyKrefProfile.reportUrl(named.reportId, named.filerId)).toBeNull();
    const built = buildStateReceipts({
      state: 'KY',
      scopeEntry: testScope,
      profile: kyKrefProfile,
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
    const classified = classify(atFloor(rows), kyKrefProfile).rows;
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
      state: 'KY',
      reviewedOn: '2026-12-01',
      sha256: 'a'.repeat(64),
      donors: [
        {
          key: 'state:KY:fixture-donor-1',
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
      state: 'KY',
      scopeEntry: testScope,
      profile: kyKrefProfile,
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
    const family =
      filerNameVariants(filer.candidateName, kyKrefProfile.nameFormat)[0]?.last ?? null;
    const chamber = kyKrefProfile.chamberOf(filer.officeText);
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
      profile: kyKrefProfile,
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
      state: kyKrefEntry.state,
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

describe('the ky-kref entry, the saved files and the contributor classifier', () => {
  it("the report dates file parses, ascending, from the Registry's tables of reporting dates", () => {
    const file = loadStateReportDates(repoRoot(), ['KY']).get('KY');
    expect(file?.state).toBe('KY');
    expect(new URL(file?.source_url ?? 'https://invalid.example').host).toBe('kref.ky.gov');
    const dates = file?.dates.map((entry) => entry.date) ?? [];
    expect(dates.length).toBeGreaterThan(0);
    expect([...dates].sort()).toEqual(dates);
    for (const entry of file?.dates ?? []) {
      expect(entry.quote).toContain(entry.report);
    }
  });

  it('the entry names the adapter, its state and its profile, with no report link', () => {
    expect(kyKrefEntry).toMatchObject({ id: 'ky-kref', state: 'KY', profile: kyKrefProfile });
    expect(kyKrefProfile.datasets).toEqual([KY_DATASET_ID]);
    expect(kyKrefProfile.termYears).toBeNull();
  });

  it('every saved file has a sidecar of the six allowed keys, each export a cut and redacted original', async () => {
    const names = readdirSync(FIXTURE_DIR).filter((name) => !name.endsWith('.meta.json'));
    expect(names.sort()).toEqual([
      'codes.json',
      'export-house.csv',
      'export-senate.csv',
      'export-statewide.csv',
    ]);
    for (const name of names) {
      const sample = await readSavedSample(join(FIXTURE_DIR, name));
      const meta = SidecarSchema.parse(
        JSON.parse(readFileSync(join(FIXTURE_DIR, `${name}.meta.json`), 'utf8')),
      );
      expect(meta.sha256).toBe(sample.meta.sha256);
    }
    for (const group of GROUPS) {
      const meta = SidecarSchema.parse(
        JSON.parse(readFileSync(join(FIXTURE_DIR, `export-${group}.csv.meta.json`), 'utf8')),
      );
      expect(meta.transformations?.some((entry) => entry.startsWith('cut to '))).toBe(true);
      expect(meta.transformations?.some((entry) => entry.startsWith('redacted: '))).toBe(true);
    }
  });

  it("with the employer and occupation recorded, an individual's text reaches the classifier and its code is the total's industryKey", async () => {
    const { group, row } = rowWhere(
      (r) =>
        kept(r) &&
        categoryOf(r) === 'individual' &&
        r['Contributor Last Name'] === 'Person' &&
        r['Employer'] === 'Fixture Organisation' &&
        r['Occupation'] === 'Fixture',
      "named individual's contribution with an employer and occupation",
    );
    const classifier = recordingClassifier({ 'Fixture Organisation': 'Z9000' });
    const fetcher = fakeFetcher({ exports: only(group, [row]) });
    const { rows } = await run({ fetcher, deps: { classifier }, fields: HEADER });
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

  it('every column the adapter reads is in the fields data/sources.yaml records for its dataset, in the export header as captured', async () => {
    const entry = (await loadSources()).find((source) => source.id === KY_DATASET_ID);
    expect(entry?.fields).toEqual(HEADER);
    const recorded = new Set(entry?.fields ?? []);
    const read = [
      ...KY_EXPORT_COLUMNS,
      ...Object.values(KY_TEXT_COLUMNS),
      ...Object.values(KY_COUNT_COLUMNS),
    ];
    expect(read.filter((column) => !recorded.has(column))).toEqual([]);
  });

  it('without a recorded field list no individual text reaches the classifier', async () => {
    const { group, row } = rowWhere(
      (r) =>
        kept(r) &&
        categoryOf(r) === 'individual' &&
        r['Contributor Last Name'] === 'Person' &&
        r['Employer'] === 'Fixture Organisation' &&
        r['Occupation'] === 'Fixture',
      "named individual's contribution with an employer and occupation",
    );
    const classifier = recordingClassifier({ 'Fixture Organisation': 'Z9000' });
    const fetcher = fakeFetcher({ exports: only(group, [row]) });
    const { rows } = await run({ fetcher, deps: { classifier }, fields: null });
    expect(classifier.texts).toEqual([{ kind: 'individual', employer: null, occupation: null }]);
    expect(rows[0]?.industryKey).toBeNull();
  });

  it('splits an export cleanly across non-overlapping MinimalDate/MaximalDate chunks on HTTP 504', async () => {
    const chunks = kyInitialDateChunks('2024-11-05', '2026-12-22');
    expect(chunks).toEqual([
      { from: '2000-01-01', to: '2024-05-31' },
      { from: '2024-06-01', to: '2024-09-30' },
      { from: '2024-10-01', to: '2024-10-31' },
      { from: '2024-11-01', to: '2026-12-22' },
    ]);
    expect(bisectKyDateRange({ from: '2024-10-01', to: '2024-10-31' })).toEqual([
      { from: '2024-10-01', to: '2024-10-16' },
      { from: '2024-10-17', to: '2024-10-31' },
    ]);
    expect(bisectKyDateRange({ from: '2024-10-01', to: '2024-10-01' })).toBeNull();
    const rangedUrl = kyExportUrl('2024-11-05', 'GENERAL', 'STATE REPRESENTATIVE', {
      from: '2024-10-01',
      to: '2024-10-31',
    });
    expect(rangedUrl).toContain('MinimalDate=10%2F01%2F2024');
    expect(rangedUrl).toContain('MaximalDate=10%2F31%2F2024');

    const { group, row } = rowWhere(
      (r) => kept(r) && categoryOf(r) === 'organisation',
      'organisation contribution',
    );
    const base = fakeFetcher({ exports: only(group, [row]) });
    const seenUrls: string[] = [];
    const chunkedFetcher = {
      ...base,
      stream: async (
        req: FetchRequest,
        consume: (body: Readable, meta: StreamMeta) => Promise<'done' | 'abort'>,
      ): Promise<StreamResult> => {
        seenUrls.push(req.url);
        if (req.url.includes('/ExportContributors?') && !req.url.includes('MinimalDate=')) {
          return { kind: 'error', status: 504, reason: 'http_status' };
        }
        if (req.url.includes('MinimalDate=01%2F01%2F2000')) {
          return base.stream({ ...req, url: req.url.replace(/&MinimalDate=.*$/u, '') }, consume);
        }
        if (req.url.includes('/ExportContributors?')) {
          const line = `${HEADER.join(',')}\r\n`;
          await consume(Readable.from([line]), {
            status: 200,
            contentType: 'text/csv',
            etag: null,
            lastModified: null,
            contentRange: null,
            contentLength: line.length,
          });
          return {
            kind: 'streamed',
            status: 200,
            finalUrl: req.url,
            bytes: line.length,
            aborted: false,
          };
        }
        return base.stream(req, consume);
      },
    };
    const { rows } = await run({ fetcher: chunkedFetcher });
    expect(rows).toHaveLength(1);
    expect(seenUrls.some((u) => u.includes('MinimalDate=01%2F01%2F2000'))).toBe(true);
    expect(seenUrls.some((u) => u.includes('MinimalDate=11%2F01%2F'))).toBe(true);
  });

  it('skips closed 2019 exports returning 500 or 504 without retrying or failing the run', async () => {
    expect(isClosedUnavailableKyElection('2019-11-05')).toBe(true);
    expect(isClosedUnavailableKyElection('2019-05-21')).toBe(true);
    expect(isClosedUnavailableKyElection('2020-11-03')).toBe(false);

    for (const status of [500, 504] as const) {
      const base = fakeFetcher();
      const seenUrls: string[] = [];
      const fetcherWith2019 = {
        ...base,
        stream: async (
          req: FetchRequest,
          consume: (body: Readable, meta: StreamMeta) => Promise<'done' | 'abort'>,
        ): Promise<StreamResult> => {
          seenUrls.push(req.url);
          if (req.url === KY_ELECTION_DATES_URL) {
            const payload = Buffer.from(JSON.stringify(['11/5/2019', '11/3/2026']), 'utf8');
            await consume(Readable.from([payload]), {
              status: 200,
              contentType: 'application/json',
              etag: null,
              lastModified: null,
              contentRange: null,
              contentLength: payload.length,
            });
            return {
              kind: 'streamed',
              finalUrl: req.url,
              status: 200,
              bytes: payload.length,
              aborted: false,
            };
          }
          if (req.url === kyElectionTypesUrl('2019-11-05')) {
            const payload = Buffer.from(JSON.stringify(['GENERAL']), 'utf8');
            await consume(Readable.from([payload]), {
              status: 200,
              contentType: 'application/json',
              etag: null,
              lastModified: null,
              contentRange: null,
              contentLength: payload.length,
            });
            return {
              kind: 'streamed',
              finalUrl: req.url,
              status: 200,
              bytes: payload.length,
              aborted: false,
            };
          }
          if (req.url === kyOfficesUrl('2019-11-05', 'GENERAL')) {
            const payload = Buffer.from(JSON.stringify(['GOVERNOR']), 'utf8');
            await consume(Readable.from([payload]), {
              status: 200,
              contentType: 'application/json',
              etag: null,
              lastModified: null,
              contentRange: null,
              contentLength: payload.length,
            });
            return {
              kind: 'streamed',
              finalUrl: req.url,
              status: 200,
              bytes: payload.length,
              aborted: false,
            };
          }
          if (req.url.includes('ElectionDate=11%2F05%2F2019')) {
            return { kind: 'error', status, reason: 'http_status' };
          }
          return base.stream(req, consume);
        },
      };
      const { filers } = await run({ fetcher: fetcherWith2019 });
      expect(filers.length).toBeGreaterThan(0);
      const export2019Calls = seenUrls.filter((u) => u.includes('ElectionDate=11%2F05%2F2019'));
      expect(export2019Calls).toHaveLength(1);
      expect(export2019Calls[0]).not.toContain('MinimalDate=');
    }

    const failing2026 = fakeFetcher();
    const fetcher500On2026 = {
      ...failing2026,
      stream: async (
        req: FetchRequest,
        consume: (body: Readable, meta: StreamMeta) => Promise<'done' | 'abort'>,
      ): Promise<StreamResult> => {
        if (req.url.includes('ElectionDate=11%2F03%2F2026')) {
          return { kind: 'error', status: 500, reason: 'http_status' };
        }
        return failing2026.stream(req, consume);
      },
    };
    await expect(run({ fetcher: fetcher500On2026 })).rejects.toThrow(KyExportFailed);
  });
});
