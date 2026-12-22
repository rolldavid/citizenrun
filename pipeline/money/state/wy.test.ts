// The Wyoming adapter (`wy-sos`, PIPE-money-state) on the cut, redacted copy of the Campaign Finance
// Information System's contribution export under __fixtures__/wy: the recipients as filers with no
// office, the one unclassified class, the dropped contribution types and withdrawn rows, the header
// check, the form session's searches and exports, the join on full names and the receipt links. No
// case fetches: a fake form session serves each election year cycle's export from the saved one.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseCsv } from 'csv-parse/sync';
import { createLogger, looksPersonal } from '@citizenrun/shared';
import { hostAllowed } from '@citizenrun/shared/record';
import { describe, expect, it } from 'vitest';
import { SourceEntrySchema } from '../../lib/data-files.ts';
import type { SourceEntry } from '../../lib/data-files.ts';
import { FormExportError } from '../../lib/fetch/form-export.ts';
import type { FormSession, FormStep } from '../../lib/fetch/form-export.ts';
import type { FetchResult, Fetcher, StreamResult } from '../../lib/fetch/types.ts';
import { repoRoot } from '../../lib/paths.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  WY_CONTRIBUTION_TYPES,
  WY_DATASET_ID,
  WY_ELECTION_YEAR_FIELD,
  WY_EXPORT_COLUMNS,
  WY_EXPORT_CONTROL,
  WY_NOT_CONTRIBUTION,
  WY_RECIPIENT_TYPES,
  WY_SEARCH_CONTROL,
  WY_SEARCH_PAGE,
  WY_UNCLASSIFIED,
  WY_DELETED_STATUS,
  WyFieldsChanged,
  WySosError,
  WySourceNotCleared,
  WySourceRefused,
  cleanAmount,
  makeWySosAdapter,
  parseWyDate,
  wyCyclesThrough,
  wyFilerId,
  wySosEntry,
  wySosProfile,
} from '../../sources/states/wy-sos.ts';
import type { WyAdapterDeps } from '../../sources/states/wy-sos.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { SidecarSchema, readSavedSample } from '../../testing/saved-sample.ts';
import { parseCents } from '../amounts.ts';
import { loadStateReportDates } from './due.ts';
import type { StatePerson } from './inputs.ts';
import { filerNameVariants, proposeLinks, usedLinks } from './join.ts';
import type { UsedLink } from './join.ts';
import { buildStateReceipts, classify, donorIndex } from './rows.ts';
import { totalsCheckFields } from './scope.ts';
import { recordingClassifier } from './__fixtures__/zz-recording-classifier.ts';
import type { StateFiler, StateScopeEntry, StateWindow } from './types.ts';

const testScope: StateScopeEntry = {
  scope: 'WY',
  topic_lines_live: false,
  window_rule: 'two_year_dated',
  topics_matched_on: null,
  official_hosts: ['fixture.example'],
  totals_as_filed: false,
  state_site_url: 'https://fixture.example/search',
};

const FIXTURE_DIR = join(import.meta.dirname, '__fixtures__', 'wy');
const NOW = new Date('2026-12-21T12:00:00.000Z');
const TODAY = '2026-12-21';
const NO_PAIRS: ReadonlySet<string> = new Set();
const CYCLES_SINCE_2018 = [2018, 2020, 2022, 2024, 2026];

const EXPORT_BYTES = readFileSync(join(FIXTURE_DIR, 'export.txt'));
const CODES = JSON.parse(readFileSync(join(FIXTURE_DIR, 'codes.json'), 'utf8')) as Record<
  string,
  Record<string, number> | string[]
>;
/** The election year cycle the cut was taken from, as its sidecar names it. */
const FIXTURE_CYCLE = Number(
  /of the (\d{4}) election year cycle/u.exec(
    readFileSync(join(FIXTURE_DIR, 'export.txt.meta.json'), 'utf8'),
  )?.[1] ?? '0',
);
const PERIOD = {
  from: `${String(FIXTURE_CYCLE - 1)}-01-01`,
  to: `${String(FIXTURE_CYCLE)}-12-31`,
  cycle: FIXTURE_CYCLE,
};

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

/** An export as the site sends it: every field quoted, CRLF lines. */
function exportOf(rows: readonly Row[], header: readonly string[] = EXPORT.header): Buffer {
  const line = (cells: readonly string[]): string =>
    cells.map((value) => `"${value.replace(/"/gu, '""')}"`).join(',');
  return Buffer.from(
    `${[header, ...rows.map((row) => header.map((c) => row[c] ?? ''))].map(line).join('\r\n')}\r\n`,
  );
}

const EXPORT = csvTable(EXPORT_BYTES);

function centsOf(row: Row): number {
  return parseCents(cleanAmount(row['Amount'] ?? ''));
}

function isDeleted(row: Row): boolean {
  return (row['Filing Status'] ?? '').toUpperCase() === WY_DELETED_STATUS;
}

/** The rows the adapter reads into totals: campaigns' contributions in the period, above zero. */
function kept(row: Row): boolean {
  const date = parseWyDate(row['Date'] ?? '');
  return (
    WY_RECIPIENT_TYPES.has((row['Recipient Type'] ?? '').toUpperCase()) &&
    WY_CONTRIBUTION_TYPES.has((row['Contribution Type'] ?? '').toUpperCase()) &&
    date !== null &&
    date >= PERIOD.from &&
    date <= PERIOD.to &&
    centsOf(row) > 0
  );
}

const FILER_IDS = [
  ...new Set(EXPORT.rows.filter(kept).map((row) => wyFilerId(row['Recipient Name'] ?? ''))),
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
// The fake form session and context

type Answer = Buffer | FormExportError;
type Search = { pageUrl: string; steps: readonly FormStep[]; exportSelector: string };
type FakeSession = {
  readonly searches: Search[];
  readonly closed: () => number;
  readonly open: () => Promise<FormSession>;
};

/** A session that serves the saved export for its cycle and an export with no row for every other. */
function fakeSession(answers: Readonly<Record<number, Answer>> = {}): FakeSession {
  const searches: Search[] = [];
  let closed = 0;
  const session: FormSession = {
    exportAfterForm(opts) {
      searches.push({
        pageUrl: opts.pageUrl,
        steps: opts.steps,
        exportSelector: opts.exportSelector,
      });
      const fill = opts.steps.find((step) => step.kind === 'fill');
      const cycle = Number(fill?.kind === 'fill' ? fill.value : '0');
      const answer = answers[cycle] ?? (cycle === FIXTURE_CYCLE ? EXPORT_BYTES : exportOf([]));
      if (answer instanceof FormExportError) return Promise.reject(answer);
      return Promise.resolve({ bytes: new Uint8Array(answer), finalUrl: opts.pageUrl });
    },
    readDocument() {
      return Promise.reject(new Error('not used'));
    },
    requestLog() {
      return [{ host: 'www.wycampaignfinance.gov', path: '/WYCFWebApplication/', at: 0 }];
    },
    close() {
      closed += 1;
      return Promise.resolve();
    },
  };
  return { searches, closed: () => closed, open: () => Promise.resolve(session) };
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

function sourceEntry(extra: Partial<Record<'forbidden' | 'link_only', boolean>> = {}): SourceEntry {
  return SourceEntrySchema.parse({
    id: WY_DATASET_ID,
    kind: 'dataset',
    name: 'Fixture dataset',
    publisher: 'Fixture publisher',
    url: WY_SEARCH_PAGE,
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

async function run(
  opts: {
    answers?: Readonly<Record<number, Answer>>;
    filerIds?: readonly string[];
    deps?: WyAdapterDeps;
  } = {},
) {
  const session = fakeSession(opts.answers);
  const fetcher = fakeFetcher();
  const bucket = createMemoryBucket();
  const adapter = makeWySosAdapter({
    sources: () => Promise.resolve([sourceEntry()]),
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

function person(
  extra: Partial<StatePerson> & Pick<StatePerson, 'firstName' | 'lastName'>,
): StatePerson {
  return {
    personKey: 'wikidata:Q1',
    role: 'officeholder',
    name: `${extra.firstName ?? ''} ${extra.lastName ?? ''}`,
    officeKey: 'wy-fixture-office',
    chamber: null,
    district: null,
    officeTypeId: 'governor',
    raceKey: null,
    electionKey: null,
    electionYear: null,
    ...extra,
  };
}

function rowWhere(predicate: (row: Row) => boolean, what: string): Row {
  const row = EXPORT.rows.find(predicate);
  if (row === undefined) throw new Error(`the fixture holds no ${what}`);
  return row;
}

// ---------------------------------------------------------------------------------------------

function expectedFilerCents(rows: readonly Row[], filerId: string): number {
  const positives = new Map<string, number>();
  for (const r of rows) {
    if (!kept(r) || wyFilerId(r['Recipient Name'] ?? '') !== filerId || isDeleted(r)) continue;
    const key = `${(r['Contribution Type'] ?? '').toUpperCase()}|${parseWyDate(r['Date'] ?? '') ?? ''}|${String(centsOf(r))}`;
    positives.set(key, (positives.get(key) ?? 0) + 1);
  }
  for (const r of rows) {
    if (!kept(r) || wyFilerId(r['Recipient Name'] ?? '') !== filerId || !isDeleted(r)) continue;
    const key = `${(r['Contribution Type'] ?? '').toUpperCase()}|${parseWyDate(r['Date'] ?? '') ?? ''}|${String(centsOf(r))}`;
    const remaining = positives.get(key) ?? 0;
    if (remaining > 0) positives.set(key, remaining - 1);
  }
  let total = 0;
  for (const [key, count] of positives) {
    total += Number(key.split('|')[2] ?? '0') * count;
  }
  return total;
}

describe('the wy-sos parsers', () => {
  it('addresses, phones and emails are dropped at parse', async () => {
    const { rows, filers, report } = await run();
    expect(rows.length).toBeGreaterThan(0);
    for (const text of stringsOf({ rows, filers, report })) {
      expect(looksPersonal(text)).toBe(false);
    }
    expect(JSON.stringify({ rows, filers })).not.toContain('FIXTURE CONTRIBUTOR');
  });

  it("an individual's rows leave the adapter only as one total per filer and class, with no name", async () => {
    const { rows } = await run();
    expect(rows.length).toBeGreaterThan(0);
    const keys = rows.map((row) => `${row.filerId}|${row.contributorClass}`);
    expect(new Set(keys).size).toBe(keys.length);
    for (const row of rows) {
      expect(row).toMatchObject({
        contributorClass: WY_UNCLASSIFIED,
        organisationName: null,
        industryKey: null,
        contributorsCapped: null,
      });
      expect(row.amountCents).toBe(expectedFilerCents(EXPORT.rows, row.filerId));
    }
    // Neil Jeske's positive contributions ($1,400) survive his unmatched $8,357.05 AMEND - DELETE.
    expect(rows.find((row) => row.filerId === wyFilerId('NEIL JESKE'))?.amountCents).toBe(140_000);
  });

  it("every contribution type in the capture's codes file is a contribution's or a dropped receipt's, and the one class is unclassified", () => {
    const types = Object.keys(CODES['Contribution Type'] ?? {});
    expect(types.length).toBeGreaterThan(0);
    for (const type of types) {
      expect(
        WY_CONTRIBUTION_TYPES.has(type) || Object.hasOwn(WY_NOT_CONTRIBUTION, type),
        type,
      ).toBe(true);
    }
    expect(wySosProfile.classes).toEqual({ [WY_UNCLASSIFIED]: 'unclassified' });
    const header = CODES['header'] as string[];
    for (const column of WY_EXPORT_COLUMNS) expect(header).toContain(column);
  });

  it("a report's superseded amendment adds no row: a matched delete cancels its original and an unmatched delete is dropped rather than subtracted", async () => {
    expect(wySosProfile.duplicateRule).toBe('superseded_original');
    const template = rowWhere((row) => kept(row) && !isDeleted(row), 'filed contribution');
    const filed = { ...template, 'Filing Status': 'FILED', Amount: '100' };
    const deleted = { ...filed, 'Filing Status': WY_DELETED_STATUS };
    const added = { ...filed, 'Filing Status': 'AMEND - ADD', Amount: '40' };
    const amended = await run({ answers: { [FIXTURE_CYCLE]: exportOf([filed, deleted, added]) } });
    expect(amended.rows.map((row) => row.amountCents)).toEqual([4000]);
    expect(amended.report.duplicatesRemoved).toBe(1);
    const gone = await run({ answers: { [FIXTURE_CYCLE]: exportOf([filed, deleted]) } });
    expect(gone.rows).toEqual([]);
    expect(gone.report.duplicatesRemoved).toBe(1);
    // An unmatched AMEND-DELETE does not subtract from unrelated positive contributions.
    const orphanDelete = {
      ...template,
      'Filing Status': 'AMEND-DELETE',
      Date: '4/1/2026',
      Amount: '500',
    };
    const withOrphan = await run({
      answers: { [FIXTURE_CYCLE]: exportOf([filed, orphanDelete]) },
    });
    expect(withOrphan.rows.map((row) => row.amountCents)).toEqual([10_000]);
    expect(withOrphan.report.duplicatesRemoved).toBe(0);
    expect(withOrphan.report.rowsDropped).toContainEqual({ reason: 'unmatched_delete', count: 1 });
  });

  it('loans, unknown types, returns and unreadable rows are dropped by reason, and other recipients add no row', async () => {
    const template = rowWhere((row) => kept(row), 'contribution');
    const { rows, report, filers } = await run({
      answers: {
        [FIXTURE_CYCLE]: exportOf([
          { ...template, 'Contribution Type': 'LOAN' },
          { ...template, 'Contribution Type': 'FIXTURE TYPE' },
          { ...template, Amount: '-25' },
          { ...template, Date: 'not a date' },
          { ...template, 'Recipient Type': 'PAC', 'Recipient Name': 'FIXTURE PAC' },
        ]),
      },
    });
    expect(rows).toEqual([]);
    expect(filers).toEqual([]);
    expect(report.rowsDropped).toEqual([
      { reason: 'contribution_type_other', count: 1 },
      { reason: 'loan', count: 1 },
      { reason: 'refund', count: 1 },
      { reason: 'row_invalid', count: 1 },
    ]);
  });

  it("the export's amounts, dates and hardened name-keyed filer ids are read exactly", () => {
    expect(cleanAmount('1.06')).toBe('1.06');
    expect(cleanAmount('$1,250.00')).toBe('1250.00');
    expect(parseWyDate('12/31/2024')).toBe('2024-12-31');
    expect(parseWyDate('02/30/2024')).toBeNull();
    expect(wyFilerId('  Fixture   For Wyoming ')).toBe('FIXTURE-FOR-WYOMING');
    expect(wyFilerId("O'Neil,  José.")).toBe(wyFilerId('ONEIL JOSE'));
    expect(wyFilerId('123 Fixture St')).toBe('');
    const longA = wyFilerId(`${'Committee For State Senate District '.repeat(3)}A`);
    const longB = wyFilerId(`${'Committee For State Senate District '.repeat(3)}B`);
    expect(longA).toMatch(/^[A-Za-z0-9._:-]{1,64}$/);
    expect(longB).toMatch(/^[A-Za-z0-9._:-]{1,64}$/);
    expect(longA).not.toBe(longB);
    expect(wyCyclesThrough(TODAY)).toEqual(CYCLES_SINCE_2018);
    expect(wyCyclesThrough('2027-03-01')).toEqual([...CYCLES_SINCE_2018, 2028]);
  });
});

describe('the wy-sos filers', () => {
  it('every recipient is a filer by name, with no office, district or election year', async () => {
    const { filers } = await run();
    expect(filers.map((f) => f.filerId)).toEqual(FILER_IDS);
    for (const filer of filers) {
      expect(filer).toMatchObject({ officeText: null, district: null, electionYear: null });
    }
  });

  it('a statewide filer is resolved to its office type and a legislative one is not: with no office field, neither is', async () => {
    const { filers } = await run();
    for (const filer of filers) {
      expect(wySosProfile.statewideOfficeOf?.(filer.officeText)).toBeNull();
      expect(wySosProfile.chamberOf(filer.officeText)).toBeNull();
    }
  });

  it('a statewide person is linked only through office_full_name or full_name', async () => {
    const { filers } = await run();
    const filer = filers.find(
      (f) => filerNameVariants(f.candidateName, wySosProfile.nameFormat).length > 0,
    );
    if (filer === undefined) throw new Error('no filer');
    const variant = filerNameVariants(filer.candidateName, wySosProfile.nameFormat)[0];
    if (variant === undefined) throw new Error('no name variant');
    const governor = person({ firstName: variant.first, lastName: variant.last });
    const { proposals } = proposeLinks({
      persons: [governor],
      filers,
      profile: wySosProfile,
      rule: 'two_year_dated',
      pairs: NO_PAIRS,
      today: TODAY,
    });
    expect(proposals.length).toBeGreaterThan(0);
    for (const proposal of proposals) {
      expect(['office_full_name', 'full_name']).toContain(proposal.tier);
    }
    expect([...new Set(proposals.map((p) => p.cycle))]).toEqual(CYCLES_SINCE_2018);
  });
});

describe('the wy-sos totals check', () => {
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

describe('the wy-sos searches and the source', () => {
  it("each election year cycle is searched and exported once per run on the page's own controls", async () => {
    const { session, filers } = await run();
    expect(filers.length).toBeGreaterThan(0);
    expect(session.searches).toEqual(
      CYCLES_SINCE_2018.map((cycle) => ({
        pageUrl: WY_SEARCH_PAGE,
        steps: [
          { kind: 'fill', selector: WY_ELECTION_YEAR_FIELD, value: String(cycle) },
          { kind: 'click', selector: WY_SEARCH_CONTROL, waitForUrl: null },
        ],
        exportSelector: WY_EXPORT_CONTROL,
      })),
    );
    expect(session.closed()).toBe(1);
  });

  it('a column missing from the header fails with WyFieldsChanged', async () => {
    const header = EXPORT.header.filter((column) => column !== 'Amount');
    await expect(
      run({ answers: { [FIXTURE_CYCLE]: exportOf([], header) } }),
    ).rejects.toBeInstanceOf(WyFieldsChanged);
  });

  it('a page whose search or export control is gone fails with WyFieldsChanged', async () => {
    const missing = new FormExportError('control_missing', null, WY_EXPORT_CONTROL);
    await expect(run({ answers: { 2020: missing } })).rejects.toBeInstanceOf(WyFieldsChanged);
  });

  it('a challenge or a refusal throws WySourceRefused and the session is closed', async () => {
    const session = fakeSession({ 2018: new FormExportError('challenge', 403) });
    const adapter = makeWySosAdapter({
      sources: () => Promise.resolve([sourceEntry()]),
      openSession: session.open,
    });
    await expect(collect(adapter.filers(context()))).rejects.toBeInstanceOf(WySourceRefused);
    expect(session.closed()).toBe(1);
  });

  it('a register entry that is missing, forbidden or link only opens no session', async () => {
    for (const sources of [
      [],
      [sourceEntry({ forbidden: true })],
      [sourceEntry({ link_only: true })],
    ]) {
      const session = fakeSession();
      const adapter = makeWySosAdapter({
        sources: () => Promise.resolve(sources),
        openSession: session.open,
      });
      await expect(collect(adapter.filers(context()))).rejects.toBeInstanceOf(WySourceNotCleared);
      expect(session.searches).toEqual([]);
    }
  });

  it('a window whose rule is not two_year_dated is refused', async () => {
    const adapter = makeWySosAdapter({ openSession: fakeSession().open });
    await expect(
      collect(adapter.contributions(context(), { ...window(), rule: 'latest_campaign' })),
    ).rejects.toBeInstanceOf(WySosError);
  });

  it('the adapter writes nothing to the bucket and never calls fetch()', async () => {
    const { fetcher, bucket } = await run();
    expect(fetcher.calls()).toBe(0);
    expect(bucket.keys()).toEqual([]);
  });
});

describe('the wy-sos join and links', () => {
  it("the report link is on a host of the scope's official_hosts, and an unclassified total names nobody", async () => {
    const { rows } = await run();
    const classified = classify(rows, wySosProfile);
    expect(classified.unknownClasses).toEqual([]);
    expect(classified.rows.every((row) => row.organisationName === null)).toBe(true);
    const filerId = rows[0]?.filerId ?? '';
    expect(wySosProfile.reportUrl(`election ${String(FIXTURE_CYCLE)}`, filerId)).toBeNull();
    const links: UsedLink[] = [
      {
        personKey: 'wikidata:Q1',
        filerId,
        cycle: PERIOD.cycle,
        method: 'state_rule',
        reviewedOn: '2026-12-01',
        committeeName: 'Fixture Campaign',
      },
    ];
    const built = buildStateReceipts({
      state: 'WY',
      scopeEntry: testScope,
      profile: wySosProfile,
      links,
      windows: [window([filerId])],
      rows: classified.rows,
      spending: [],
      donors: donorIndex({
        state: 'WY',
        reviewedOn: '2026-12-01',
        sha256: 'a'.repeat(64),
        donors: [],
      }),
      today: TODAY,
      now: NOW.toISOString(),
    });
    for (const receipt of built.receipts) {
      expect(receipt.source_url).toBe(testScope.state_site_url);
      expect(hostAllowed(receipt.source_url, testScope.official_hosts)).toBe(true);
    }
    expect(built.receipts.some((receipt) => receipt.channel === 'state_direct')).toBe(false);
  });

  it('an unreviewed spelling is never named: the export names no contributor at all', async () => {
    const { rows } = await run();
    expect(rows.every((row) => row.organisationName === null)).toBe(true);
  });

  it('a filer whose family name matches and whose given name does not is queued, not linked', async () => {
    const { filers } = await run();
    const filer = filers.find(
      (f) => filerNameVariants(f.candidateName, wySosProfile.nameFormat).length > 0,
    );
    if (filer === undefined) throw new Error('no filer');
    const family = filerNameVariants(filer.candidateName, wySosProfile.nameFormat)[0]?.last ?? null;
    if (family === null) throw new Error('no family name');
    const someone = person({ firstName: 'Fixture', lastName: family });
    const { proposals, noFiler } = proposeLinks({
      persons: [someone],
      filers,
      profile: wySosProfile,
      rule: 'two_year_dated',
      pairs: NO_PAIRS,
      today: TODAY,
    });
    const used = usedLinks({
      state: wySosEntry.state,
      rule: 'two_year_dated',
      proposals,
      noFiler,
      entries: [],
      filers: new Map<string, StateFiler>(filers.map((f) => [f.filerId, f])),
    });
    expect(proposals).toEqual([]);
    expect(noFiler).toEqual([someone.personKey]);
    expect(used.links).toEqual([]);
    expect(used.queue.map((item) => item.kind)).toEqual(['state_no_filer']);
  });
});

describe('the wy-sos entry, the saved files and the contributor classifier', () => {
  it("the report dates file parses, ascending, from the Secretary of State's 2026 calendar", () => {
    const file = loadStateReportDates(repoRoot(), ['WY']).get('WY');
    expect(file?.state).toBe('WY');
    expect(new URL(file?.source_url ?? 'https://invalid.example').host).toBe('sos.wyo.gov');
    const dates = file?.dates.map((entry) => entry.date) ?? [];
    expect(dates.length).toBeGreaterThan(0);
    expect([...dates].sort()).toEqual(dates);
  });

  it('the entry names the adapter, its state and its profile, with no report link', () => {
    expect(wySosEntry).toMatchObject({ id: 'wy-sos', state: 'WY', profile: wySosProfile });
    expect(wySosProfile.datasets).toEqual([WY_DATASET_ID]);
    expect(wySosProfile.tiers).toEqual(['full_name']);
  });

  it('every saved file has a sidecar of the six allowed keys, the export a cut and redacted original', async () => {
    const names = readdirSync(FIXTURE_DIR).filter((name) => !name.endsWith('.meta.json'));
    expect(names.sort()).toEqual(['codes.json', 'export.txt']);
    for (const name of names) {
      const sample = await readSavedSample(join(FIXTURE_DIR, name));
      const meta = SidecarSchema.parse(
        JSON.parse(readFileSync(join(FIXTURE_DIR, `${name}.meta.json`), 'utf8')),
      );
      expect(meta.sha256).toBe(sample.meta.sha256);
    }
    const meta = SidecarSchema.parse(
      JSON.parse(readFileSync(join(FIXTURE_DIR, 'export.txt.meta.json'), 'utf8')),
    );
    expect(meta.transformations?.some((entry) => entry.startsWith('cut to '))).toBe(true);
    expect(meta.transformations?.some((entry) => entry.startsWith('redacted: '))).toBe(true);
  });

  it("no contributor's text reaches the classifier: the export files no class", async () => {
    const classifier = recordingClassifier();
    await run({ deps: { classifier } });
    expect(classifier.texts).toEqual([]);
    expect(classifier.hashes()).toBe(0);
  });
});
