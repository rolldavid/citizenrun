// The Kansas adapter (`ks-sos`, PIPE-money-state) on the cut, redacted copy of the Campaign Finance
// Viewer's contribution export of 2026 under __fixtures__/ks: two statewide candidates' rows. The
// filers by name with no office, every row unclassified and summed per filer, the dropped loans and
// refunds, the in-kind amounts, the header and cell checks, the year-by-year searches, the join and
// the receipt links. No case fetches: a fake form session serves the saved export for 2026 and an
// export with no row for every other year.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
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
  KS_DATASET_ID,
  KS_EXPORT_CONTROL,
  KS_NOT_CONTRIBUTION,
  KS_SEARCH_PAGE,
  KS_TENDERS,
  KS_UNCLASSIFIED,
  KsFieldsChanged,
  KsSosError,
  KsSourceNotCleared,
  KsSourceRefused,
  cleanAmount,
  ksFilerId,
  ksHeader,
  ksSosEntry,
  ksSosProfile,
  ksYearsThrough,
  makeKsSosAdapter,
  parseKsDate,
} from '../../sources/states/ks-sos.ts';
import type { KsAdapterDeps } from '../../sources/states/ks-sos.ts';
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
  scope: 'KS',
  topic_lines_live: false,
  window_rule: 'two_year_dated',
  topics_matched_on: null,
  official_hosts: ['fixture.example'],
  totals_as_filed: false,
  state_site_url: 'https://fixture.example/search',
};

const FIXTURE_DIR = join(import.meta.dirname, '__fixtures__', 'ks');
const NOW = new Date('2026-12-21T12:00:00.000Z');
const TODAY = '2026-12-21';
const NO_PAIRS: ReadonlySet<string> = new Set();
const CYCLES_SINCE_2018 = [2018, 2020, 2022, 2024, 2026];
const FIXTURE_YEAR = 2026;
const PERIOD = { from: '2025-01-01', to: '2026-12-31', cycle: 2026 };

const FIXTURE_NAME = `contributions-${String(FIXTURE_YEAR)}.html`;
const EXPORT = readFileSync(join(FIXTURE_DIR, FIXTURE_NAME), 'utf8');
const CODES = JSON.parse(readFileSync(join(FIXTURE_DIR, 'codes.json'), 'utf8')) as {
  header: string[];
  tenders: Record<string, number>;
};

/** The saved export's table head, as sent. */
const HEAD = /^[\s\S]*?<\/tr>/u.exec(EXPORT)?.[0] ?? '';
type Row = Record<string, string>;
const SPAN = /<span\b[^>]*\bid="lbl([A-Za-z0-9]+)_\d+"[^>]*>([^<]*)<\/span>/gu;
const ROWS: Row[] = [...EXPORT.slice(HEAD.length).matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/gu)].map(
  (match) =>
    Object.fromEntries([...match[0].matchAll(SPAN)].map((span) => [span[1] ?? '', span[2] ?? ''])),
);
const CELLS = [
  'CandName',
  'Contributor',
  'Address',
  'Address2',
  'City',
  'State',
  'Zip',
  'Occupation',
  'Industry',
  'Date',
  'TypeofTender',
  'Amount',
  'InKindAmount',
  'InKindDescription',
  'StartDate',
  'EndDate',
];

/** An export as the site sends it: the saved head, then each row's cells as spans. */
function exportOf(rows: readonly Row[], head = HEAD, cells = CELLS): Buffer {
  const body = rows
    .map(
      (row, i) =>
        `<tr>\n${cells.map((cell) => `<td><span id="lbl${cell}_${String(i)}">${row[cell] ?? ''}</span></td>`).join('')}\n</tr>`,
    )
    .join('\n');
  return Buffer.from(`${head}\n${body}\n</table>`, 'utf8');
}

function centsOfRow(row: Row): number {
  return [row['Amount'] ?? '', row['InKindAmount'] ?? '']
    .filter((text) => text.trim() !== '')
    .reduce((sum, text) => sum + parseCents(cleanAmount(text)), 0);
}

/** The rows the adapter keeps: contributions (not loans or refunds) of the period. */
function kept(row: Row): boolean {
  const date = parseKsDate(row['Date'] ?? '');
  return (
    !Object.hasOwn(KS_NOT_CONTRIBUTION, row['TypeofTender'] ?? '') &&
    date !== null &&
    date >= PERIOD.from &&
    date <= PERIOD.to &&
    centsOfRow(row) > 0
  );
}

const FILER_IDS = [...new Set(ROWS.map((row) => ksFilerId(row['CandName'] ?? '')))].sort();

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

/** A session that serves the saved export for its year and an export with no row for every other. */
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
      const start = opts.steps.find((step) => step.kind === 'fill');
      const year = Number(start?.kind === 'fill' ? start.value.slice(-4) : '0');
      const answer = answers[year] ?? (year === FIXTURE_YEAR ? exportOf(ROWS) : exportOf([]));
      if (answer instanceof FormExportError) return Promise.reject(answer);
      return Promise.resolve({ bytes: new Uint8Array(answer), finalUrl: opts.pageUrl });
    },
    readDocument() {
      return Promise.reject(new Error('not used'));
    },
    requestLog() {
      return [{ host: 'www.kssos.org', path: '/elections/cfr_viewer/', at: 0 }];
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
    id: KS_DATASET_ID,
    kind: 'dataset',
    name: 'Fixture dataset',
    publisher: 'Fixture publisher',
    url: KS_SEARCH_PAGE,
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
    deps?: KsAdapterDeps;
  } = {},
) {
  const session = fakeSession(opts.answers);
  const fetcher = fakeFetcher();
  const bucket = createMemoryBucket();
  const adapter = makeKsSosAdapter({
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
    officeKey: 'ks-fixture-office',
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
  const row = ROWS.find(predicate);
  if (row === undefined) throw new Error(`the fixture holds no ${what}`);
  return row;
}

// ---------------------------------------------------------------------------------------------

describe('the ks-sos parsers', () => {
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
    expect(rows.length).toBe(FILER_IDS.length);
    expect(new Set(rows.map((row) => row.filerId)).size).toBe(rows.length);
    for (const row of rows) {
      expect(row.contributorClass).toBe(KS_UNCLASSIFIED);
      expect(row.organisationName).toBeNull();
      expect(row.industryKey).toBeNull();
      expect(row.contributorsCapped).toBeNull();
      const expected = ROWS.filter(
        (r) => kept(r) && ksFilerId(r['CandName'] ?? '') === row.filerId,
      ).reduce((sum, r) => sum + centsOfRow(r), 0);
      expect(row.amountCents).toBe(expected);
    }
  });

  it("every tender in the capture's codes file is a contribution's or a dropped receipt's, and the one class is unclassified", () => {
    const tenders = Object.keys(CODES.tenders);
    expect(tenders.length).toBeGreaterThan(0);
    for (const tender of tenders) {
      const known =
        (KS_TENDERS as readonly string[]).includes(tender) ||
        Object.hasOwn(KS_NOT_CONTRIBUTION, tender);
      expect(known, tender).toBe(true);
    }
    expect(ksSosProfile.classes).toEqual({ [KS_UNCLASSIFIED]: 'unclassified' });
  });

  it('loans, refunds, transfers, interest and unknown tenders are dropped by reason, a return or an unreadable date or amount is dropped, and in-kind counts', async () => {
    const row = rowWhere(
      (r) => kept(r) && (r['Amount'] ?? '') !== '' && (r['InKindAmount'] ?? '') === '',
      'contribution',
    );
    const rows: Row[] = [
      { ...row, TypeofTender: 'Loan' },
      { ...row, TypeofTender: 'Refund' },
      { ...row, TypeofTender: 'Transfer' },
      { ...row, TypeofTender: 'Interest' },
      { ...row, TypeofTender: 'Fixture Tender' },
      { ...row, Date: '02/30/2026' },
      { ...row, Amount: '$1.005' },
      { ...row, Amount: '($25.00)' },
      { ...row, TypeofTender: '', Amount: '', InKindAmount: '$50.00' },
    ];
    const result = await run({ answers: { [FIXTURE_YEAR]: exportOf(rows) } });
    expect(result.rows).toEqual([
      expect.objectContaining({
        filerId: ksFilerId(row['CandName'] ?? ''),
        contributorClass: KS_UNCLASSIFIED,
        amountCents: 5000,
      }),
    ]);
    expect(result.report.rowsDropped).toEqual([
      { reason: 'interest', count: 1 },
      { reason: 'loan', count: 1 },
      { reason: 'refund', count: 2 },
      { reason: 'row_invalid', count: 2 },
      { reason: 'tender_unknown', count: 1 },
      { reason: 'transfer', count: 1 },
    ]);
  });

  it("the export's amounts, dates, names and head are read exactly", () => {
    expect(cleanAmount('$1,250.00')).toBe('1250.00');
    expect(cleanAmount('($25.00)')).toBe('-25.00');
    expect(parseCents(cleanAmount('$13.78'))).toBe(1378);
    expect(() => parseCents(cleanAmount('$1.005'))).toThrow();
    expect(parseKsDate('02/08/2026')).toBe('2026-02-08');
    expect(parseKsDate('2/8/2026')).toBe('2026-02-08');
    expect(parseKsDate('02/30/2026')).toBeNull();
    expect(ksFilerId('Cindy  Holscher')).toBe('CINDY-HOLSCHER');
    expect(ksFilerId('cindy holscher')).toBe(ksFilerId('Cindy Holscher'));
    expect(ksFilerId('José García')).toBe('JOSE-GARCIA');
    const longA = ksFilerId('Alexandria Elizabeth Bartholomew Vanderbilt Montgomery Smythe Alpha');
    const longB = ksFilerId('Alexandria Elizabeth Bartholomew Vanderbilt Montgomery Smythe Beta');
    expect(longA.length).toBeLessThanOrEqual(64);
    expect(longB.length).toBeLessThanOrEqual(64);
    expect(longA).not.toBe(longB);
    expect(ksHeader(EXPORT)).toEqual([
      "Candidate's Name",
      "Contributor's Name",
      'Occupation and Industry',
      'Date Received/Type',
      'Amount',
      'In-Kind Amount',
      'In-Kind Description',
      'Period Covered',
    ]);
  });
});

describe('the ks-sos filers', () => {
  it('every candidate is a filer by name, with no office, district or election year', async () => {
    const { filers } = await run();
    expect(filers.map((f) => f.filerId)).toEqual(FILER_IDS);
    for (const filer of filers) {
      expect(filer).toMatchObject({ officeText: null, district: null, electionYear: null });
      expect(ROWS.map((r) => r['CandName'])).toContain(filer.candidateName);
    }
  });

  it('a statewide filer is resolved to its office type and a legislative one is not: with no office field, neither is', async () => {
    const { filers } = await run();
    expect(filers.length).toBeGreaterThan(0);
    for (const filer of filers) {
      expect(ksSosProfile.statewideOfficeOf?.(filer.officeText)).toBeNull();
      expect(ksSosProfile.chamberOf(filer.officeText)).toBeNull();
    }
  });

  it('a statewide person is linked only through office_full_name or full_name', async () => {
    const { filers } = await run();
    const filer = filers[0];
    if (filer === undefined) throw new Error('no filer');
    const variant = filerNameVariants(filer.candidateName, ksSosProfile.nameFormat)[0];
    if (variant === undefined) throw new Error('no name variant');
    const governor = person({ firstName: variant.first, lastName: variant.last });
    const { proposals } = proposeLinks({
      persons: [governor],
      filers,
      profile: ksSosProfile,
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

    // Legislators are never matched against Kansas statewide filers through full_name.
    const legislator: StatePerson = {
      personKey: 'openstates:ocd-person/ks-leg-1',
      role: 'officeholder',
      name: `${variant.first ?? ''} ${variant.last ?? ''}`,
      firstName: variant.first,
      lastName: variant.last,
      officeKey: 'ks-house-district-1',
      chamber: 'house',
      district: 1,
      raceKey: null,
      electionKey: null,
      electionYear: null,
    };
    const legResult = proposeLinks({
      persons: [legislator],
      filers,
      profile: ksSosProfile,
      rule: 'two_year_dated',
      pairs: NO_PAIRS,
      today: TODAY,
    });
    expect(legResult.proposals).toEqual([]);
    expect(legResult.noFiler).toEqual([legislator.personKey]);
  });
});

describe('the ks-sos totals check', () => {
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

describe('the ks-sos searches and the source', () => {
  it("each calendar year is searched and exported once per run on the page's own controls, from the floor's year to the run's", async () => {
    const { session } = await run();
    const years = ksYearsThrough(TODAY);
    expect(years).toEqual([2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026]);
    expect(session.searches).toHaveLength(years.length);
    session.searches.forEach((search, i) => {
      const year = String(years[i] ?? 0);
      expect(search.pageUrl).toBe(KS_SEARCH_PAGE);
      expect(search.exportSelector).toBe(KS_EXPORT_CONTROL);
      const last = i === years.length - 1;
      expect(search.steps).toEqual([
        { kind: 'fill', selector: '#txtStartDate', value: `01/01/${year}` },
        { kind: 'fill', selector: '#txtEndDate', value: last ? '12/21/2026' : `12/31/${year}` },
        { kind: 'click', selector: '#btnSubmit', waitForUrl: expect.any(RegExp) as RegExp },
      ]);
    });
    expect(session.closed()).toBe(1);
  });

  it('a column missing from the head or a cell missing from a row fails with KsFieldsChanged', async () => {
    const head = HEAD.replace('<th scope="col">Amount</th>', '');
    await expect(run({ answers: { [FIXTURE_YEAR]: exportOf(ROWS, head) } })).rejects.toBeInstanceOf(
      KsFieldsChanged,
    );
    const cells = CELLS.filter((cell) => cell !== 'TypeofTender');
    await expect(
      run({ answers: { [FIXTURE_YEAR]: exportOf(ROWS, HEAD, cells) } }),
    ).rejects.toBeInstanceOf(KsFieldsChanged);
  });

  it('a page whose search or export control is gone fails with KsFieldsChanged', async () => {
    await expect(
      run({ answers: { 2019: new FormExportError('control_missing', null, KS_EXPORT_CONTROL) } }),
    ).rejects.toBeInstanceOf(KsFieldsChanged);
  });

  it('a challenge or a refusal throws KsSourceRefused and the session is closed', async () => {
    const session = fakeSession({ 2017: new FormExportError('challenge', 403) });
    const adapter = makeKsSosAdapter({
      sources: () => Promise.resolve([sourceEntry()]),
      openSession: session.open,
    });
    await expect(collect(adapter.filers(context()))).rejects.toBeInstanceOf(KsSourceRefused);
    expect(session.closed()).toBe(1);
    await expect(
      run({ answers: { 2017: new FormExportError('disallowed', null) } }),
    ).rejects.toBeInstanceOf(KsSourceRefused);
  });

  it('a register entry that is missing, forbidden or link only opens no session', async () => {
    for (const sources of [
      [],
      [sourceEntry({ forbidden: true })],
      [sourceEntry({ link_only: true })],
    ]) {
      const session = fakeSession();
      const adapter = makeKsSosAdapter({
        sources: () => Promise.resolve(sources),
        openSession: session.open,
      });
      await expect(collect(adapter.filers(context()))).rejects.toBeInstanceOf(KsSourceNotCleared);
      expect(session.searches).toEqual([]);
    }
  });

  it('a window whose rule is not two_year_dated is refused', async () => {
    const adapter = makeKsSosAdapter({
      sources: () => Promise.resolve([sourceEntry()]),
      openSession: fakeSession().open,
    });
    await expect(
      collect(adapter.contributions(context(), { ...window(), rule: 'latest_campaign' })),
    ).rejects.toBeInstanceOf(KsSosError);
  });

  it('the adapter writes nothing to the bucket and never calls fetch()', async () => {
    const { fetcher, bucket } = await run();
    expect(fetcher.calls()).toBe(0);
    expect(bucket.keys()).toEqual([]);
  });
});

describe('the ks-sos join and links', () => {
  it("the report link is on a host of the scope's official_hosts, and an unclassified total names nobody", async () => {
    const { rows } = await run();
    const classified = classify(rows, ksSosProfile);
    expect(classified.unknownClasses).toEqual([]);
    expect(classified.rows.every((row) => row.organisationName === null)).toBe(true);
    const filerId = rows[0]?.filerId ?? '';
    expect(ksSosProfile.reportUrl('2026-07-24_2026-10-22', filerId)).toBeNull();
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
      state: 'KS',
      scopeEntry: testScope,
      profile: ksSosProfile,
      links,
      windows: [window([filerId])],
      rows: classified.rows,
      spending: [],
      donors: donorIndex({
        state: 'KS',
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

  it('a filer whose family name matches and whose given name does not is queued, not linked', async () => {
    const { filers } = await run();
    const filer = filers[0];
    if (filer === undefined) throw new Error('no filer');
    const family = filerNameVariants(filer.candidateName, ksSosProfile.nameFormat)[0]?.last ?? null;
    if (family === null) throw new Error('no family name');
    const someone = person({ firstName: 'Fixture', lastName: family });
    const { proposals, noFiler } = proposeLinks({
      persons: [someone],
      filers,
      profile: ksSosProfile,
      rule: 'two_year_dated',
      pairs: NO_PAIRS,
      today: TODAY,
    });
    expect(proposals).toEqual([]);
    expect(noFiler).toEqual([someone.personKey]);
    const used = usedLinks({
      state: ksSosEntry.state,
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

describe('the ks-sos entry, the saved files and the contributor classifier', () => {
  it("the report dates file parses, ascending, from the Commission's chart of 2026 reporting dates", () => {
    const file = loadStateReportDates(repoRoot(), ['KS']).get('KS');
    expect(file?.state).toBe('KS');
    expect(new URL(file?.source_url ?? 'https://invalid.example').host).toBe('kpdc.kansas.gov');
    const dates = file?.dates.map((entry) => entry.date) ?? [];
    expect(dates.length).toBeGreaterThan(0);
    expect([...dates].sort()).toEqual(dates);
  });

  it('the entry names the adapter, its state and its profile, with no report link', () => {
    expect(ksSosEntry).toMatchObject({ id: 'ks-sos', state: 'KS', profile: ksSosProfile });
    expect(ksSosProfile.datasets).toEqual([KS_DATASET_ID]);
    expect(ksSosProfile.tiers).toEqual(['full_name']);
    expect(ksSosProfile.termYears).toBeNull();
  });

  it('every saved file has a sidecar of the six allowed keys, the export a cut and redacted original', async () => {
    const names = readdirSync(FIXTURE_DIR).filter((name) => !name.endsWith('.meta.json'));
    expect(names.sort()).toEqual(['codes.json', FIXTURE_NAME]);
    for (const name of names) {
      const sample = await readSavedSample(join(FIXTURE_DIR, name));
      const meta = SidecarSchema.parse(
        JSON.parse(readFileSync(join(FIXTURE_DIR, `${name}.meta.json`), 'utf8')),
      );
      expect(meta.sha256).toBe(sample.meta.sha256);
    }
    const meta = SidecarSchema.parse(
      JSON.parse(readFileSync(join(FIXTURE_DIR, `${FIXTURE_NAME}.meta.json`), 'utf8')),
    );
    expect(meta.transformations?.some((entry) => entry.startsWith('cut to '))).toBe(true);
    expect(meta.transformations?.some((entry) => entry.startsWith('redacted: '))).toBe(true);
    expect(CODES.header).toEqual(ksHeader(EXPORT));
  });

  it("no contributor's text reaches the classifier: the export files no class", async () => {
    const classifier = recordingClassifier({ Fixture: 'Z9000' });
    const { rows } = await run({ deps: { classifier } });
    expect(rows.length).toBeGreaterThan(0);
    expect(classifier.texts).toEqual([]);
    expect(rows.every((row) => row.industryKey === null)).toBe(true);
  });
});
