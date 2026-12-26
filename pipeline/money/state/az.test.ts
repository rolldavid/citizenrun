// The Arizona adapter (`az-sos`, PIPE-money-state) on the cut, redacted copies of SeeTheMoney's
// income exports of two legislative districts and one statewide office and its reports export,
// under __fixtures__/az: the filers by committee id and office, the classes the transaction types
// file, the dropped receipts, the header checks, the export requests, the join tiers (statewide
// included) and the receipt links. No case fetches: a fake fetcher streams each export from the
// saved files, re-encoded as the site sends them (UTF-16LE).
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
import type { FetchRequest, FetchResult, Fetcher, StreamResult } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  AZ_CYCLES,
  AZ_DATASET_ID,
  AZ_EXPORT_HEADERS_TIMEOUT_MS,
  AZ_EXPORT_URL,
  AZ_NOT_CONTRIBUTION,
  AZ_SEARCH_PAGE,
  AZ_TIMEOUT_RETRIES,
  AzExportFailed,
  AzFieldsChanged,
  AzSosError,
  AzSourceNotCleared,
  AzSourceRefused,
  azCoveredOffices,
  azCyclesThrough,
  azExportUrl,
  azSosEntry,
  azSosProfile,
  cleanAmount,
  makeAzSosAdapter,
  parseAzDate,
} from '../../sources/states/az-sos.ts';
import type { AzAdapterDeps } from '../../sources/states/az-sos.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { SidecarSchema, readSavedSample } from '../../testing/saved-sample.ts';
import { repoRoot } from '../../lib/paths.ts';
import { parseCents } from '../amounts.ts';
import type { StatePerson } from './inputs.ts';
import { filerNameVariants, proposeLinks, usedLinks } from './join.ts';
import type { UsedLink } from './join.ts';
import { buildStateReceipts, classify, donorIndex, spellingKey } from './rows.ts';
import { loadStateReportDates } from './due.ts';
import { totalsCheckFields } from './scope.ts';
import { recordingClassifier } from './__fixtures__/zz-recording-classifier.ts';
import type { StateContributionRow, StateFiler, StateScopeEntry, StateWindow } from './types.ts';

const testScope: StateScopeEntry = {
  scope: 'AZ',
  topic_lines_live: false,
  window_rule: 'two_year_dated',
  topics_matched_on: null,
  official_hosts: ['fixture.example'],
  totals_as_filed: false,
  state_site_url: 'https://fixture.example/search',
};

const FIXTURE_DIR = join(import.meta.dirname, '__fixtures__', 'az');
const NOW = new Date('2026-12-21T12:00:00.000Z');
const TODAY = '2026-12-21';
const NO_PAIRS: ReadonlySet<string> = new Set();
const CYCLES_SINCE_2018 = [2018, 2020, 2022, 2024, 2026];
const OFFICES = ['3101', '3201', '2020'] as const;
const LABELS: Readonly<Record<string, string>> = {
  '3101': 'Senator Dist 1',
  '3201': 'Rep Dist 1',
  '2020': 'Attorney General',
};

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

/** A table as the site sends it: UTF-16LE with no byte-order mark, CRLF lines. */
function encodeWide(table: Table): Buffer {
  const lines = [table.header, ...table.rows.map((row) => table.header.map((c) => row[c] ?? ''))];
  return Buffer.from(
    `${lines.map((cells) => cells.map(csvField).join(',')).join('\r\n')}\r\n`,
    'utf16le',
  );
}

const INCOME: Readonly<Record<string, Table>> = Object.fromEntries(
  OFFICES.map((office) => [office, csvTable(readFileSync(fixtureFile(`income-${office}.csv`)))]),
);
const REPORTS = csvTable(readFileSync(fixtureFile('reports.csv')));
const CODES = JSON.parse(readFileSync(fixtureFile('codes.json'), 'utf8')) as {
  transactionTypes: Record<string, number>;
};
const INCOME_HEADER = INCOME['3101']?.header ?? [];
const CYCLE = 2026;
const PERIOD = { from: '2025-01-01', to: '2026-12-31', cycle: CYCLE };

const ALL_INCOME = OFFICES.flatMap((office) =>
  (INCOME[office]?.rows ?? []).map((row) => ({ office, row })),
);

function committeeKey(name: string): string {
  return name.replace(/\s+/gu, ' ').trim().toUpperCase();
}

const FILER_OF = new Map<string, string>(
  REPORTS.rows.map((row) => [committeeKey(row['FilerName'] ?? ''), row['FilerId'] ?? '']),
);

function filerIdOfRow(row: Row): string | undefined {
  return FILER_OF.get(committeeKey(row['CommitteeName'] ?? ''));
}

function categoryOf(row: Row): string | undefined {
  const type = row['TransactionType'] ?? '';
  return Object.hasOwn(azSosProfile.classes, type) ? azSosProfile.classes[type] : undefined;
}

/** The rows the adapter keeps: contributions of a registered committee in the period. */
function kept(row: Row): boolean {
  const date = parseAzDate(row['TransactionDate'] ?? '');
  return (
    categoryOf(row) !== undefined &&
    filerIdOfRow(row) !== undefined &&
    date !== null &&
    date >= PERIOD.from &&
    date <= PERIOD.to
  );
}

function centsOf(row: Row): number {
  return parseCents(cleanAmount(row['Amount'] ?? ''));
}

const FILER_IDS = [...new Set(REPORTS.rows.map((row) => row['FilerId'] ?? ''))].sort();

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

/**
 * A fetcher whose `stream()` serves the saved exports of the latest cycle (the reports export and
 * the three offices' income exports) and a header only for every other export; `fetch()` and
 * `download()` are refused and counted.
 */
function fakeFetcher(
  answers: { income?: Readonly<Record<string, Answer>>; reports?: Answer } = {},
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
      const latest = url.searchParams.get('CycleId') === AZ_CYCLES[CYCLE];
      const office = url.searchParams.get('OfficeId') ?? '';
      let answer: Answer;
      if (url.searchParams.get('CategoryType') === 'Reports') {
        answer =
          answers.reports ??
          (latest ? encodeWide(REPORTS) : encodeWide({ header: REPORTS.header, rows: [] }));
      } else {
        const fixture = latest ? INCOME[office] : undefined;
        answer =
          (latest ? answers.income?.[office] : undefined) ??
          (fixture === undefined
            ? encodeWide({ header: INCOME_HEADER, rows: [] })
            : encodeWide(fixture));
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

function context(fetcher: Fetcher, bucket = createMemoryBucket(), now = NOW): RunContext {
  const log = createLogger({ service: 'pipeline', level: 'error', sink: () => undefined });
  return fixtureContext({ bucket, fetcher, now, log });
}

function sourceEntry(
  fields: readonly string[] | null,
  extra: Partial<Record<'forbidden' | 'link_only', boolean>> = {},
): SourceEntry {
  return SourceEntrySchema.parse({
    id: AZ_DATASET_ID,
    kind: 'dataset',
    name: 'Fixture dataset',
    publisher: 'Fixture publisher',
    url: AZ_SEARCH_PAGE,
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
    deps?: AzAdapterDeps;
    fields?: readonly string[] | null;
  } = {},
) {
  const fetcher = opts.fetcher ?? fakeFetcher();
  const bucket = createMemoryBucket();
  const adapter = makeAzSosAdapter({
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
    officeKey: 'az-fixture-office',
    chamber: 'house',
    district: 1,
    raceKey: null,
    electionKey: null,
    electionYear: null,
    ...extra,
  };
}

function incomeWhere(predicate: (row: Row) => boolean, what: string): { office: string; row: Row } {
  const found = ALL_INCOME.find(({ row }) => predicate(row));
  if (found === undefined) throw new Error(`the fixture holds no ${what}`);
  return found;
}

function only(office: string, rows: Row[]): Readonly<Record<string, Answer>> {
  return Object.fromEntries(
    OFFICES.map((o) => [o, encodeWide({ header: INCOME_HEADER, rows: o === office ? rows : [] })]),
  );
}

// ---------------------------------------------------------------------------------------------

describe('the az-sos parsers', () => {
  it('addresses, phones and emails are dropped at parse', async () => {
    const { rows, filers, report } = await run();
    expect(rows.length).toBeGreaterThan(0);
    for (const text of stringsOf({ rows, filers, report })) {
      expect(looksPersonal(text)).toBe(false);
    }
  });

  it("an individual's rows leave the adapter only as one total per filer and class, with no name", async () => {
    const { rows } = await run();
    const totals = rows.filter((row) => {
      const category = azSosProfile.classes[row.contributorClass];
      return category === 'individual' || category === 'self';
    });
    expect(totals.length).toBeGreaterThan(0);
    const keys = totals.map(
      (row) => `${row.filerId}|${row.contributorClass}|${row.industryKey ?? ''}`,
    );
    expect(new Set(keys).size).toBe(keys.length);
    for (const row of totals) {
      expect(row.organisationName).toBeNull();
      const expected = ALL_INCOME.filter(
        ({ row: r }) =>
          kept(r) &&
          filerIdOfRow(r) === row.filerId &&
          r['TransactionType'] === row.contributorClass,
      ).reduce((sum, { row: r }) => sum + centsOf(r), 0);
      expect(row.amountCents).toBe(expected);
    }
    expect(JSON.stringify(rows)).not.toContain('Fixture Person');
  });

  it("every transaction type in the capture's codes file is a class of the profile or a dropped receipt", () => {
    const types = Object.keys(CODES.transactionTypes);
    expect(types.length).toBeGreaterThan(0);
    for (const type of types) {
      const known =
        Object.hasOwn(azSosProfile.classes, type) ||
        Object.hasOwn(AZ_NOT_CONTRIBUTION, type) ||
        /^Refund\b/u.test(type);
      expect(known, type).toBe(true);
    }
  });

  it('loans, refunds, public funding and transfers are dropped by reason, and an unregistered committee adds no row', async () => {
    const { office, row } = incomeWhere((r) => kept(r), 'contribution');
    const rows = [
      { ...row, TransactionType: 'Receive Loan from Individual' },
      { ...row, TransactionType: 'Refund Contribution from Individual', Amount: '-5.0000' },
      { ...row, TransactionType: 'Receive CCEC Funding' },
      { ...row, TransactionType: 'Transfer in Surplus from Prev Committee' },
      { ...row, CommitteeName: 'Fixture Committee Nobody Registered' },
      { ...row, Amount: '1.0050' },
    ];
    const fetcher = fakeFetcher({ income: only(office, rows) });
    const result = await run({ fetcher });
    expect(result.rows).toEqual([]);
    expect(result.report.rowsDropped).toEqual([
      { reason: 'committee_unmatched', count: 1 },
      { reason: 'loan', count: 1 },
      { reason: 'public_funding', count: 1 },
      { reason: 'refund', count: 1 },
      { reason: 'row_invalid', count: 1 },
      { reason: 'transfer', count: 1 },
    ]);
  });

  it("an organisation's name that reads as an address or a person's name is withheld and never classified, while an organisation word keeps it", async () => {
    const { office, row } = incomeWhere(
      (r) => kept(r) && categoryOf(r) === 'organisation',
      "organisation's contribution",
    );
    const classifier = recordingClassifier({ 'Smith, LLC': 'Z9000' });
    const fetcher = fakeFetcher({
      income: only(office, [
        { ...row, TransactionName: '123 Fixture St' },
        { ...row, TransactionName: 'Smith, Jane' },
        { ...row, TransactionName: 'Smith, LLC' },
      ]),
    });
    const { rows, report } = await run({ fetcher, deps: { classifier } });
    expect(rows).toHaveLength(3);
    expect(rows.map((item) => item.organisationName)).toEqual([null, null, 'Smith, LLC']);
    expect(classifier.texts).toEqual([
      { kind: 'organisation', name: 'Smith, LLC', connectedOrg: null },
    ]);
    expect(report.rowsDropped).toContainEqual({ reason: 'entity_unnamed', count: 2 });
  });

  it("the export's amounts and dates are read exactly", () => {
    expect(cleanAmount('10.0000')).toBe('10.00');
    expect(cleanAmount('-7909.5000')).toBe('-7909.50');
    expect(parseCents(cleanAmount('520.2100'))).toBe(52021);
    expect(() => parseCents(cleanAmount('1.0050'))).toThrow();
    expect(parseAzDate('1/5/2026 12:00:00 AM')).toBe('2026-01-05');
    expect(parseAzDate('12/31/2025 12:00:00 AM')).toBe('2025-12-31');
    expect(parseAzDate('2/30/2026 12:00:00 AM')).toBeNull();
  });
});

describe('the az-sos filers', () => {
  it("each committee is a filer by its reports id, with its office's label, district and no election year", async () => {
    const { filers } = await run();
    expect(filers.length).toBeGreaterThan(0);
    for (const filer of filers) {
      expect(FILER_IDS).toContain(filer.filerId);
      expect(Object.values(LABELS)).toContain(filer.officeText);
      expect(filer.electionYear).toBeNull();
      const office = Object.keys(LABELS).find((id) => LABELS[id] === filer.officeText) ?? '';
      const rows = INCOME[office]?.rows.filter((r) => filerIdOfRow(r) === filer.filerId) ?? [];
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.map((r) => r['FilerName'])).toContain(filer.candidateName);
      expect(filer.district).toBe(office === '2020' ? null : '1');
    }
  });

  it('a statewide filer is resolved to its office type and a legislative one is not', async () => {
    const { filers } = await run();
    const statewide = filers.filter((f) => f.officeText === 'Attorney General');
    const legislative = filers.filter((f) => f.officeText !== 'Attorney General');
    expect(statewide.length).toBeGreaterThan(0);
    expect(legislative.length).toBeGreaterThan(0);
    for (const filer of statewide) {
      expect(azSosProfile.statewideOfficeOf?.(filer.officeText)).toBe('attorney-general');
      expect(azSosProfile.chamberOf(filer.officeText)).toBeNull();
    }
    for (const filer of legislative) {
      expect(azSosProfile.statewideOfficeOf?.(filer.officeText)).toBeNull();
      expect(azSosProfile.chamberOf(filer.officeText)).not.toBeNull();
    }
    expect(azSosProfile.statewideOfficeOf?.('Super of Pub Instr')).toBeNull();
    expect(azSosProfile.statewideOfficeOf?.('Corp Commissioner')).toBe('utility-commission');
  });

  it('a statewide person is linked only through office_full_name or full_name, and a legislator never through office_full_name', async () => {
    const { filers } = await run();
    const filer = filers.find((f) => f.officeText === 'Attorney General');
    if (filer === undefined) throw new Error('no statewide filer');
    const variant = filerNameVariants(filer.candidateName, azSosProfile.nameFormat)[0];
    if (variant === undefined) throw new Error('no name variant');
    const statewide = person({
      personKey: 'wikidata:Q1',
      firstName: variant.first,
      lastName: variant.last,
      chamber: null,
      district: null,
      officeTypeId: 'attorney-general',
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
      profile: azSosProfile,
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

describe('the az-sos totals check', () => {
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

describe('the az-sos exports and the source', () => {
  it("each cycle's reports export and each covered office's income export are asked for once per run, dates capped at the run's day", async () => {
    const { fetcher } = await run();
    const offices = azCoveredOffices();
    expect(offices.map((o) => o.label)).not.toContain('Super of Pub Instr');
    const expected = azCyclesThrough(TODAY).flatMap(({ cycle, cycleId }) => [
      azExportUrl({ category: 'Reports', cycle, cycleId, today: TODAY, officeId: '' }),
      ...offices.map((o) =>
        azExportUrl({ category: 'Income', cycle, cycleId, today: TODAY, officeId: o.id }),
      ),
    ]);
    expect(fetcher.urls).toEqual(expected);
    expect(azCyclesThrough(TODAY).map((c) => c.cycle)).toEqual(CYCLES_SINCE_2018);
    const last = new URL(fetcher.urls.at(-1) ?? '');
    expect(`${last.origin}${last.pathname}`).toBe(AZ_EXPORT_URL);
    expect(last.searchParams.get('StartDate')).toBe('2025-01-01');
    expect(last.searchParams.get('EndDate')).toBe(TODAY);
    expect(last.searchParams.get('ExportOptions')).toBe('CSV');
  });

  it('passes extended headersTimeoutMs for CSV exports and keeps default for the search page', async () => {
    const base = fakeFetcher();
    const exportTimeouts: (number | undefined)[] = [];
    const wrapped: FakeFetcher = {
      ...base,
      stream: (req, consume) => {
        if (req.url.startsWith(AZ_EXPORT_URL)) exportTimeouts.push(req.headersTimeoutMs);
        return base.stream(req, consume);
      },
    };
    await run({ fetcher: wrapped });
    expect(exportTimeouts.length).toBeGreaterThan(0);
    expect(exportTimeouts.every((ms) => ms === AZ_EXPORT_HEADERS_TIMEOUT_MS)).toBe(true);
  });

  it('starting in 2027, missing cycles are discovered from the search page and never throw cycle_unknown', async () => {
    expect(azCyclesThrough('2027-01-04').map((c) => c.cycle)).toEqual(CYCLES_SINCE_2018);

    // Search page lists the 2028 cycle: adapter discovers and reads it.
    const cycle2028 = '45~1/1/2027 12:00:00 AM~12/31/2028 11:59:59 PM';
    const searchHtml = Buffer.from(
      `<select id="CycleId"><option value="${cycle2028}">2028</option></select>`,
    );
    const base2028 = fakeFetcher();
    const urls2028: string[] = [];
    const fetcher2028: FakeFetcher = {
      ...base2028,
      urls: urls2028,
      async stream(req, consume) {
        if (req.url === AZ_SEARCH_PAGE) {
          urls2028.push(req.url);
          await consume(Readable.from([searchHtml]), {
            status: 200,
            contentType: 'text/html',
            etag: null,
            lastModified: null,
            contentRange: null,
            contentLength: searchHtml.length,
          });
          return {
            kind: 'streamed',
            finalUrl: req.url,
            status: 200,
            bytes: searchHtml.length,
            aborted: false,
          };
        }
        urls2028.push(req.url);
        return base2028.stream(req, consume);
      },
    };
    const adapter2028 = makeAzSosAdapter({ sources: () => Promise.resolve([sourceEntry(null)]) });
    const ctx2028 = context(
      fetcher2028,
      createMemoryBucket(),
      new Date('2027-01-04T12:00:00.000Z'),
    );
    await collect(adapter2028.filers(ctx2028));
    expect(urls2028[0]).toBe(AZ_SEARCH_PAGE);
    expect(urls2028.some((u) => u.includes(encodeURIComponent(cycle2028)))).toBe(true);

    // Search page does not yet list 2028: adapter still succeeds with 2018-2026.
    const baseEmpty = fakeFetcher();
    const urlsEmpty: string[] = [];
    const fetcherEmpty: FakeFetcher = {
      ...baseEmpty,
      urls: urlsEmpty,
      async stream(req, consume) {
        if (req.url === AZ_SEARCH_PAGE) {
          urlsEmpty.push(req.url);
          const html = Buffer.from('<select id="CycleId"></select>');
          await consume(Readable.from([html]), {
            status: 200,
            contentType: 'text/html',
            etag: null,
            lastModified: null,
            contentRange: null,
            contentLength: html.length,
          });
          return {
            kind: 'streamed',
            finalUrl: req.url,
            status: 200,
            bytes: html.length,
            aborted: false,
          };
        }
        urlsEmpty.push(req.url);
        return baseEmpty.stream(req, consume);
      },
    };
    const adapterEmpty = makeAzSosAdapter({ sources: () => Promise.resolve([sourceEntry(null)]) });
    const ctxEmpty = context(
      fetcherEmpty,
      createMemoryBucket(),
      new Date('2027-01-04T12:00:00.000Z'),
    );
    const filersEmpty = await collect(adapterEmpty.filers(ctxEmpty));
    expect(filersEmpty.length).toBeGreaterThan(0);
    expect(urlsEmpty[0]).toBe(AZ_SEARCH_PAGE);
  });

  it('closed prior cycles are cached without personal data and the adapter respects the daily request cap', async () => {
    const bucket = createMemoryBucket();
    const firstFetcher = fakeFetcher();
    const firstAdapter = makeAzSosAdapter({ sources: () => Promise.resolve([sourceEntry(null)]) });
    const firstCtx = context(firstFetcher, bucket);
    const firstFilers = await collect(firstAdapter.filers(firstCtx));
    const firstRows = await collect(firstAdapter.contributions(firstCtx, window()));

    expect(bucket.keys().length).toBe(4);
    for (const key of bucket.keys()) {
      const text = Buffer.from((await bucket.getBytes(key)) ?? new Uint8Array()).toString('utf8');
      expect(looksPersonal(text)).toBe(false);
      expect(text).not.toContain('Fixture Person');
    }

    const secondFetcher = fakeFetcher();
    const secondAdapter = makeAzSosAdapter({ sources: () => Promise.resolve([sourceEntry(null)]) });
    const secondCtx = context(secondFetcher, bucket);
    const secondFilers = await collect(secondAdapter.filers(secondCtx));
    const secondRows = await collect(secondAdapter.contributions(secondCtx, window()));

    expect(secondFilers).toEqual(firstFilers);
    expect(secondRows).toEqual(firstRows);
    expect(secondFetcher.urls.length).toBe(azCoveredOffices().length + 1);

    // Request budget stops cleanly with AzSourceRefused('daily_cap') before exceeding the cap.
    const capFetcher = fakeFetcher();
    const capped = makeAzSosAdapter({
      sources: () => Promise.resolve([sourceEntry(null)]),
      maxRequests: 5,
    });
    await expect(collect(capped.filers(context(capFetcher)))).rejects.toMatchObject({
      name: 'AzSourceRefused',
      reason: 'daily_cap',
    });
    expect(capFetcher.urls.length).toBe(5);
  });

  it('a selected column missing from the header fails with AzFieldsChanged', async () => {
    const header = INCOME_HEADER.filter((column) => column !== 'Amount');
    const fetcher = fakeFetcher({ income: { '3101': encodeWide({ header, rows: [] }) } });
    await expect(run({ fetcher })).rejects.toBeInstanceOf(AzFieldsChanged);
    const emptyFetcher = fakeFetcher({ income: { '3101': Buffer.alloc(0) } });
    await expect(run({ fetcher: emptyFetcher })).rejects.toBeInstanceOf(AzFieldsChanged);
  });

  it('a challenge or a refusal throws AzSourceRefused', async () => {
    const fetcher = fakeFetcher({ reports: { kind: 'challenge', status: 403 } });
    await expect(run({ fetcher })).rejects.toBeInstanceOf(AzSourceRefused);
    const refused = fakeFetcher({ reports: { kind: 'disallowed', reason: 'blocked_host' } });
    await expect(run({ fetcher: refused })).rejects.toBeInstanceOf(AzSourceRefused);
  });

  it('retries pre-answer timeouts without losing or double-counting rows, and fails closed after answer or max retries', async () => {
    const baseline = await run();
    const targetUrl = azExportUrl({
      category: 'Income',
      cycle: CYCLE,
      cycleId: AZ_CYCLES[CYCLE] ?? '',
      today: TODAY,
      officeId: '3101',
    });

    // Two consecutive pre-answer timeouts on one income export recover on the third try.
    const events: { event: string; attempt?: number }[] = [];
    const baseRecover = fakeFetcher();
    let targetHits = 0;
    const recoverFetcher: FakeFetcher = {
      ...baseRecover,
      urls: [],
      async stream(req, consume) {
        recoverFetcher.urls.push(req.url);
        if (req.url === targetUrl) {
          targetHits += 1;
          if (targetHits <= AZ_TIMEOUT_RETRIES) {
            return { kind: 'error', status: null, reason: 'timeout' };
          }
        }
        return baseRecover.stream(req, consume);
      },
    };
    const recoverLog = createLogger({
      service: 'pipeline',
      level: 'info',
      sink: (line) => {
        events.push(JSON.parse(line) as { event: string; attempt?: number });
      },
    });
    const recoverAdapter = makeAzSosAdapter({
      sources: () => Promise.resolve([sourceEntry(null)]),
    });
    const recoverCtx = fixtureContext({
      bucket: createMemoryBucket(),
      fetcher: recoverFetcher,
      now: NOW,
      log: recoverLog,
    });
    const recoveredFilers = await collect(recoverAdapter.filers(recoverCtx));
    const recoveredRows = await collect(recoverAdapter.contributions(recoverCtx, window()));
    expect(recoveredFilers).toEqual(baseline.filers);
    expect(recoveredRows).toEqual(baseline.rows);
    expect(recoverAdapter.report().requests).toBe(baseline.report.requests + AZ_TIMEOUT_RETRIES);
    expect(events.filter((e) => e.event === 'az_sos.timeout_retry').map((e) => e.attempt)).toEqual([
      1, 2,
    ]);

    // Exhausting retries on pre-answer timeouts fails closed with AzExportFailed('timeout').
    const baseExhaust = fakeFetcher();
    let exhaustHits = 0;
    const exhaustFetcher: FakeFetcher = {
      ...baseExhaust,
      urls: [],
      async stream(req, consume) {
        exhaustFetcher.urls.push(req.url);
        if (req.url === targetUrl) {
          exhaustHits += 1;
          return { kind: 'error', status: null, reason: 'timeout' };
        }
        return baseExhaust.stream(req, consume);
      },
    };
    await expect(run({ fetcher: exhaustFetcher })).rejects.toMatchObject({
      name: 'AzExportFailed',
      reason: 'timeout',
    });
    expect(exhaustHits).toBe(AZ_TIMEOUT_RETRIES + 1);

    // Post-answer timeout (body callback already started) never retries and fails closed.
    const basePost = fakeFetcher();
    let postHits = 0;
    const postFetcher: FakeFetcher = {
      ...basePost,
      urls: [],
      async stream(req, consume) {
        postFetcher.urls.push(req.url);
        if (req.url === targetUrl) {
          postHits += 1;
          const rows = INCOME['3101'];
          if (rows === undefined) throw new Error('missing fixture INCOME[3101]');
          await consume(Readable.from([encodeWide(rows)]), {
            status: 200,
            contentType: 'text/csv',
            etag: null,
            lastModified: null,
            contentRange: null,
            contentLength: null,
          });
          return { kind: 'error', status: null, reason: 'timeout' };
        }
        return basePost.stream(req, consume);
      },
    };
    await expect(run({ fetcher: postFetcher })).rejects.toBeInstanceOf(AzExportFailed);
    expect(postHits).toBe(1);
  });

  it('a register entry that is missing, forbidden or link only asks for nothing', async () => {
    for (const sources of [
      [],
      [sourceEntry(null, { forbidden: true })],
      [sourceEntry(null, { link_only: true })],
    ]) {
      const fetcher = fakeFetcher();
      const adapter = makeAzSosAdapter({ sources: () => Promise.resolve(sources) });
      await expect(collect(adapter.filers(context(fetcher)))).rejects.toBeInstanceOf(
        AzSourceNotCleared,
      );
      expect(fetcher.urls).toEqual([]);
    }
  });

  it('a window whose rule is not two_year_dated is refused', async () => {
    const adapter = makeAzSosAdapter({ sources: () => Promise.resolve([sourceEntry(null)]) });
    await expect(
      collect(
        adapter.contributions(context(fakeFetcher()), { ...window(), rule: 'latest_campaign' }),
      ),
    ).rejects.toBeInstanceOf(AzSosError);
  });

  it('the adapter never stores raw CSV bytes in the bucket and never calls fetch()', async () => {
    const { fetcher, bucket } = await run();
    expect(fetcher.refused()).toBe(0);
    expect(bucket.keys().every((key) => !key.startsWith('raw/') && !key.endsWith('.csv'))).toBe(
      true,
    );
  });
});

describe('the az-sos join and links', () => {
  it("the report link is on a host of the scope's official_hosts", async () => {
    const { rows } = await run();
    const classified = classify(atFloor(rows), azSosProfile);
    expect(classified.unknownClasses).toEqual([]);
    const named = classified.rows.find((row) => row.organisationName !== null);
    if (named === undefined) throw new Error('no named row');
    const donors = donorIndex({
      state: 'AZ',
      reviewedOn: '2026-12-01',
      sha256: 'a'.repeat(64),
      donors: [
        {
          key: 'state:AZ:fixture-donor-1',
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
    expect(azSosProfile.reportUrl(named.reportId, named.filerId)).toBeNull();
    const built = buildStateReceipts({
      state: 'AZ',
      scopeEntry: testScope,
      profile: azSosProfile,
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
    const classified = classify(atFloor(rows), azSosProfile).rows;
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
      state: 'AZ',
      reviewedOn: '2026-12-01',
      sha256: 'a'.repeat(64),
      donors: [
        {
          key: 'state:AZ:fixture-donor-1',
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
      state: 'AZ',
      scopeEntry: testScope,
      profile: azSosProfile,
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
    const filer = filers.find((f) => f.district !== null);
    if (filer === undefined) throw new Error('no filer with a district');
    const family = filerNameVariants(filer.candidateName, azSosProfile.nameFormat)[0]?.last ?? null;
    const chamber = azSosProfile.chamberOf(filer.officeText);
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
      profile: azSosProfile,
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
      state: azSosEntry.state,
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

describe('the az-sos entry, the saved files and the contributor classifier', () => {
  it("the report dates file parses, ascending, from the Commission's chart of reporting periods", () => {
    const file = loadStateReportDates(repoRoot(), ['AZ']).get('AZ');
    expect(file?.state).toBe('AZ');
    expect(new URL(file?.source_url ?? 'https://invalid.example').host).toBe(
      'www.azcleanelections.gov',
    );
    const dates = file?.dates.map((entry) => entry.date) ?? [];
    expect(dates.length).toBeGreaterThan(0);
    expect([...dates].sort()).toEqual(dates);
    for (const entry of file?.dates ?? []) {
      expect(entry.quote.startsWith(entry.report)).toBe(true);
    }
  });

  it('the entry names the adapter, its state and its profile, with no report link', () => {
    expect(azSosEntry).toMatchObject({ id: 'az-sos', state: 'AZ', profile: azSosProfile });
    expect(azSosProfile.datasets).toEqual([AZ_DATASET_ID]);
    expect(azSosProfile.termYears).toBeNull();
  });

  it('every saved file has a sidecar of the six allowed keys, the file a cut and redacted original', async () => {
    const names = readdirSync(FIXTURE_DIR).filter((name) => !name.endsWith('.meta.json'));
    expect(names.sort()).toEqual([
      'codes.json',
      'income-2020.csv',
      'income-3101.csv',
      'income-3201.csv',
      'reports.csv',
    ]);
    for (const name of names) {
      const sample = await readSavedSample(join(FIXTURE_DIR, name));
      const meta = SidecarSchema.parse(
        JSON.parse(readFileSync(join(FIXTURE_DIR, `${name}.meta.json`), 'utf8')),
      );
      expect(meta.sha256).toBe(sample.meta.sha256);
    }
    for (const office of OFFICES) {
      const meta = SidecarSchema.parse(
        JSON.parse(readFileSync(join(FIXTURE_DIR, `income-${office}.csv.meta.json`), 'utf8')),
      );
      expect(meta.transformations?.some((entry) => entry.startsWith('cut to '))).toBe(true);
      expect(meta.transformations?.some((entry) => entry.startsWith('redacted: '))).toBe(true);
    }
  });

  it("with the employer and occupation recorded, an individual's text reaches the classifier and its code is the total's industryKey", async () => {
    const { office, row } = incomeWhere(
      (r) => kept(r) && r['TransactionType'] === 'Contribution from Individuals',
      "individual's contribution",
    );
    const classifier = recordingClassifier({ 'Fixture Organisation': 'Z9000' });
    const fetcher = fakeFetcher({ income: only(office, [row]) });
    const { rows } = await run({ fetcher, deps: { classifier }, fields: INCOME_HEADER });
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
    const { office, row } = incomeWhere(
      (r) => kept(r) && r['TransactionType'] === 'Contribution from Individuals',
      "individual's contribution",
    );
    const classifier = recordingClassifier({ 'Fixture Organisation': 'Z9000' });
    const fetcher = fakeFetcher({ income: only(office, [row]) });
    const { rows } = await run({ fetcher, deps: { classifier }, fields: null });
    expect(classifier.texts).toEqual([{ kind: 'individual', employer: null, occupation: null }]);
    expect(rows[0]?.industryKey).toBeNull();
  });
});
