import { BMoneyPersonCycleSchema } from '@citizenrun/shared/kinds';
import { describe, expect, it } from 'vitest';
import { loadSources } from '../lib/data-files.ts';
import type { SourceEntry } from '../lib/data-files.ts';
import type { FetchRequest } from '../lib/fetch/types.ts';
import type { RunContext } from '../lib/runner.ts';
import { fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  AUS_CANDIDATE_FORMS,
  AUS_COLUMNS,
  AUS_NEVER_SELECTED,
  AUS_REPORTS,
  AUS_SCOPE,
  AUS_SUMMARY_SELECT,
  AUS_TRANSACTIONS,
  CHI_CONTRIB_NAMED_COLUMNS,
  CHI_CONTRIB_NEVER_SELECTED,
  CHI_LOBBY_COMPENSATION,
  CHI_LOBBY_CONTRIBUTIONS,
  CHI_LOBBY_CONTRIBUTIONS_ID,
  CHI_NAMED_COLUMNS,
  CITY_FINANCE_ADAPTERS,
  CITY_LOBBYING_ADAPTERS,
  CITY_PORTALS,
  CityPortalError,
  CityPortalFieldsChanged,
  DAL_COLUMNS,
  DAL_DATASET_ID,
  DAL_HOST,
  DAL_NEVER_SELECTED,
  DAL_SCOPE,
  DAL_TRANSACTIONS,
  MOCO_LOBBY_ACTIVITY,
  MOCO_NAMED_COLUMNS,
  SOURCE_IDS,
  austinCfProfile,
  austinLocalOfficeOf,
  chiLobbyContribParams,
  createAustinCfAdapter,
  createChicagoLobbyAdapter,
  createChicagoLobbyContributionsReader,
  createDallasCfAdapter,
  createMocoLobbyAdapter,
  dallasFilerId,
  dallasLocalOfficeOf,
  dateOf,
  decimalCents,
  parseAustinFiledReports,
  parseAustinNamedRows,
  parseAustinReportRows,
  parseAustinSumRows,
  parseAustinSummaryRows,
  reconcileReports,
  reportVersionKey,
} from './city-portals.ts';
import type { AusRecordedFields } from './city-portals.ts';
import type { CategoryResult, ContributorText } from './categories/classify.ts';
import { writeStateEditions } from './lobbying-state/editions.ts';
import { streamFetcher, zzMetadata } from './lobbying-state/testing.ts';
import type { StreamAnswer, StreamFetcher } from './lobbying-state/testing.ts';
import { LobbyDatasetError } from './lobbying-state/types.ts';
import type { LobbyEmployerYear } from './lobbying-state/types.ts';
import { assertAdapterRegistry } from './state/adapters.ts';
import { aggregateCycleFiledReports } from './state/filed-reports.ts';
import { LOCAL_SCOPE_PATTERN } from './state/local.ts';
import { contributorHasher } from './state/rows-individuals.ts';
import { buildStatePersonCycles } from './state/scope.ts';
import type {
  StateClassifier,
  StateContributionRow,
  StateMoneyAdapter,
  StateSummaryRow,
  StateWindow,
} from './state/types.ts';

// Every name, report id and figure below is made up: "Fixture, Ada", "Sample, Bo", "Other, Cy",
// Fixture Builders PAC and the Fixture employers are not real filers, and the office texts only
// copy the form the City Clerk's sets file them in.

const NOW = new Date('2026-12-22T12:00:00.000Z');
const EDITION = 1797858861;

let sourcesCache: Promise<readonly SourceEntry[]> | null = null;
function sources(): Promise<readonly SourceEntry[]> {
  sourcesCache ??= loadSources();
  return sourcesCache;
}

async function registered(id: string): Promise<SourceEntry> {
  const found = (await sources()).find((entry) => entry.id === id);
  if (found === undefined) throw new Error(`${id} is not registered`);
  return found;
}

/** `sources` with one entry's fields replaced. */
async function withFields(
  id: string,
  change: (fields: readonly string[]) => string[],
): Promise<() => Promise<readonly SourceEntry[]>> {
  const changed = (await sources()).map((entry) =>
    entry.id === id ? { ...entry, fields: change(entry.fields ?? []) } : entry,
  );
  return () => Promise.resolve(changed);
}

function contextOf(fetcher: StreamFetcher, bucket = createMemoryBucket()) {
  return fixtureContext({ bucket, fetcher, now: NOW });
}

async function all<T>(items: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of items) out.push(item);
  return out;
}

/** The adapter's summaries of a window; the Austin adapter always has the method. */
function summariesOf(
  adapter: StateMoneyAdapter,
  ctx: RunContext,
  window: StateWindow,
): AsyncIterable<StateSummaryRow> {
  if (adapter.summaries === undefined) throw new Error('the adapter reads no summaries');
  return adapter.summaries(ctx, window);
}

async function rejection(run: Promise<unknown>): Promise<unknown> {
  return run.then(
    () => null,
    (error: unknown) => error,
  );
}

function paramsOf(url: string): URLSearchParams {
  return new URL(url).searchParams;
}

function pathOf(url: string): string {
  return new URL(url).pathname;
}

// ---- The survey and the register -------------------------------------------------------------

describe('the city portal survey', () => {
  it('covers the surveyed city systems, each read, left to its state system or not read with a reason', () => {
    expect(CITY_PORTALS.map((portal) => portal.city).sort()).toEqual([
      'Austin',
      'Chicago',
      'Dallas',
      'Denver',
      'Minneapolis',
      'Montgomery County',
      'Philadelphia',
      'Portland',
      'San Diego',
      'Seattle',
    ]);
    for (const portal of CITY_PORTALS) {
      const read = portal.status === 'finance_adapter' || portal.status === 'lobbying_adapter';
      expect(portal.reason === null, portal.city).toBe(read);
      expect(portal.scope !== null, portal.city).toBe(portal.status === 'finance_adapter');
      if (read) expect(portal.sourceIds.length, portal.city).toBeGreaterThan(0);
    }
  });

  it('registers every read source with its terms, robots check, hosts and fields', async () => {
    const read = new Set(
      CITY_PORTALS.filter((portal) => portal.reason === null).flatMap((portal) => portal.sourceIds),
    );
    expect([...read].sort()).toEqual([...SOURCE_IDS].sort());
    for (const portal of CITY_PORTALS) {
      for (const id of portal.sourceIds) {
        const entry = await registered(id);
        expect(entry.state, id).toBe(portal.state);
        for (const host of entry.hosts ?? []) expect(portal.hosts, id).toContain(host);
        if (read.has(id)) {
          expect(entry.url.startsWith('https://'), id).toBe(true);
          expect(entry.terms_read_on, id).not.toBeNull();
          expect(entry.robots_checked_on, id).not.toBeNull();
          expect(entry.fetch_class, id).toBe('api');
          expect(entry.fields?.length, id).toBeGreaterThan(0);
        } else if (
          portal.reason === 'terms' &&
          entry.adapter === undefined &&
          entry.schedule !== undefined &&
          'none' in entry.schedule
        ) {
          // Public government portal unlocked from terms hold, awaiting a totals adapter.
          expect(entry.terms_read_on, id).not.toBeNull();
          expect(entry.schedule.none.length, id).toBeGreaterThan(0);
        } else {
          // A portal not read keeps a register row that says why.
          expect(entry.adapter, id).toBe('none');
          expect(entry.reason, id).toBe(portal.reason);
        }
      }
    }
  });

  it('names only registered columns, and never a contributor address, city or ZIP code', async () => {
    const fieldsOf = async (id: string) => new Set((await registered(id)).fields ?? []);
    const transactions = await fieldsOf(AUS_TRANSACTIONS);
    const reports = await fieldsOf(AUS_REPORTS);
    for (const column of AUS_COLUMNS['g4yx-aw9r'])
      expect(transactions.has(column), column).toBe(true);
    for (const column of AUS_COLUMNS['b2pc-2s8n']) expect(reports.has(column), column).toBe(true);
    for (const column of AUS_NEVER_SELECTED) {
      expect([...AUS_COLUMNS['g4yx-aw9r'], ...AUS_COLUMNS['b2pc-2s8n']]).not.toContain(column);
    }
    const dallas = await fieldsOf(DAL_TRANSACTIONS);
    for (const column of DAL_COLUMNS) expect(dallas.has(column), column).toBe(true);
    for (const column of DAL_NEVER_SELECTED) {
      expect(DAL_COLUMNS).not.toContain(column);
    }
    const chicago = await fieldsOf(CHI_LOBBY_COMPENSATION);
    for (const column of CHI_NAMED_COLUMNS) expect(chicago.has(column), column).toBe(true);
    const chicagoContrib = await fieldsOf(CHI_LOBBY_CONTRIBUTIONS);
    for (const column of CHI_CONTRIB_NAMED_COLUMNS)
      expect(chicagoContrib.has(column), column).toBe(true);
    for (const forbidden of CHI_CONTRIB_NEVER_SELECTED) {
      expect(CHI_CONTRIB_NAMED_COLUMNS).not.toContain(forbidden);
    }
    const moco = await fieldsOf(MOCO_LOBBY_ACTIVITY);
    for (const column of MOCO_NAMED_COLUMNS) expect(moco.has(column), column).toBe(true);
  });

  it('builds finance entries the state registry accepts, under a local scope', () => {
    expect(() => {
      assertAdapterRegistry(CITY_FINANCE_ADAPTERS);
    }).not.toThrow();
    expect(CITY_FINANCE_ADAPTERS.map((entry) => entry.scope)).toEqual([AUS_SCOPE, DAL_SCOPE]);
    for (const entry of CITY_FINANCE_ADAPTERS) {
      expect(LOCAL_SCOPE_PATTERN.test(entry.scope ?? '')).toBe(true);
      expect(entry.profile.datasets.length).toBeGreaterThan(0);
    }
    expect(new Set(CITY_LOBBYING_ADAPTERS.map((entry) => entry.id)).size).toBe(
      CITY_LOBBYING_ADAPTERS.length,
    );
  });
});

// ---- Austin: pure parts ----------------------------------------------------------------------

describe('austinLocalOfficeOf', () => {
  it('reads the mayor and the ten council districts in every filed spelling', () => {
    const mayor = { officeTypeId: 'mayor', jurisdictionName: 'Austin city', district: null };
    expect(austinLocalOfficeOf('MAYOR')).toEqual(mayor);
    expect(austinLocalOfficeOf('MAYOR District Austin')).toEqual(mayor);
    const seven = { officeTypeId: 'city-council', jurisdictionName: 'Austin city', district: '7' };
    expect(austinLocalOfficeOf('COUNCIL_MBR_DISTRICT_07')).toEqual(seven);
    expect(austinLocalOfficeOf('COUNCIL_MBR_DISTRICT_07 District District 7')).toEqual(seven);
    expect(austinLocalOfficeOf('COUNCIL_MBR_DISTRICT_10 District 10')?.district).toBe('10');
    expect(austinLocalOfficeOf('COUNCIL_MBR_DISTRICT_01 District One')?.district).toBe('1');
  });

  it('names no office for NONE, a blank, district 0 or 11, or another text', () => {
    for (const text of [
      'NONE',
      'COUNCIL_MBR_DISTRICT_00',
      'COUNCIL_MBR_DISTRICT_11',
      'MAYORAL PAC',
    ]) {
      expect(austinLocalOfficeOf(text), text).toBeNull();
    }
    expect(austinLocalOfficeOf(null)).toBeNull();
    expect(austinCfProfile.chamberOf('COUNCIL_MBR_DISTRICT_03')).toBeNull();
  });
});

describe('amounts and dates', () => {
  it('reads Socrata decimals to the exact cent and refuses a fraction of a cent', () => {
    expect(decimalCents('26699.36')).toBe(2_669_936);
    expect(decimalCents('62719.2400')).toBe(6_271_924);
    expect(decimalCents('10706')).toBe(1_070_600);
    expect(decimalCents('-25.5')).toBe(-2_550);
    expect(decimalCents('1.234')).toBeNull();
    expect(decimalCents('12,000')).toBeNull();
    expect(decimalCents(null)).toBeNull();
  });

  it('reads a floating timestamp as its calendar date and refuses an impossible one', () => {
    expect(dateOf('2025-03-01T00:00:00.000')).toBe('2025-03-01');
    expect(dateOf('2025-02-30T00:00:00.000')).toBeNull();
    expect(dateOf(null)).toBeNull();
  });
});

describe('report versions', () => {
  it('groups the versions of a report by filer, first day of the period and report type', () => {
    const original = reportVersionKey('f1', 'R20250101100720476', 'July 15th semiannual');
    expect(reportVersionKey('f1', 'R20250101100720506', 'July 15th semiannual')).toBe(original);
    expect(reportVersionKey('f1', 'R20250101100720506', 'Runoff')).not.toBe(original);
    expect(reportVersionKey('f2', 'R20250101100720506', 'July 15th semiannual')).not.toBe(original);
    expect(reportVersionKey('f1', 'X20250101', 'July 15th semiannual')).toBeNull();
  });
});

/** The report query's grouped rows of the fixture: three candidates, four office texts. */
const REPORT_ROWS = [
  {
    filer_name: 'Fixture, Ada',
    office_sought: 'COUNCIL_MBR_DISTRICT_03 District 3',
    report_id: 'R20250101100000001',
    report_type: 'July 15th semiannual',
    row_count: '3',
  },
  {
    filer_name: 'Fixture, Ada',
    office_sought: 'COUNCIL_MBR_DISTRICT_03',
    report_id: 'R20250101100000009',
    report_type: 'July 15th semiannual',
    row_count: '3',
  },
  {
    filer_name: 'Fixture, Ada',
    office_sought: 'NONE',
    report_id: 'R20250701100000020',
    report_type: 'January 15th semiannual',
    row_count: '2',
  },
  {
    filer_name: 'Fixture ,  Ada',
    office_sought: 'COUNCIL_MBR_DISTRICT_03 District 3',
    report_id: 'R20260101100000030',
    report_type: 'July 15th semiannual',
    row_count: '4',
  },
  {
    filer_name: 'Sample, Bo',
    office_sought: 'MAYOR District Austin',
    report_id: 'R20260101100000040',
    report_type: 'July 15th semiannual',
    row_count: '2',
  },
  {
    filer_name: 'Sample, Bo',
    office_sought: 'COUNCIL_MBR_DISTRICT_08',
    report_id: 'R20250101100000050',
    report_type: 'July 15th semiannual',
    row_count: '1',
  },
  {
    filer_name: 'Other, Cy',
    office_sought: 'NONE',
    report_id: 'R20250101100000060',
    report_type: 'July 15th semiannual',
    row_count: '2',
  },
  {
    filer_name: 'Sample, Bo',
    office_sought: null,
    report_id: 'R20250701100000070',
    report_type: 'January 15th semiannual',
    row_count: '1',
  },
  { filer_name: 'Fixture, Ada', office_sought: 'MAYOR', report_id: 'X1', row_count: '1' },
];

describe('parseAustinReportRows', () => {
  it('makes one filer per candidate, office and district, keeping each report’s last version', () => {
    const parsed = parseAustinReportRows(REPORT_ROWS);
    const ada = parsed.filers.find((filer) => filer.candidateName === 'Fixture, Ada');
    expect(ada).toMatchObject({
      officeText: 'COUNCIL_MBR_DISTRICT_03 District 3',
      district: '3',
      electionYear: null,
      jurisdictionText: null,
      // The correction (…009) replaces the original (…001); the NONE report joins her only filer.
      reportIds: ['R20250101100000009', 'R20250701100000020', 'R20260101100000030'],
    });
    const bo = parsed.filers.filter((filer) => filer.candidateName === 'Sample, Bo');
    expect(bo.map((filer) => [filer.officeText, filer.district]).sort()).toEqual([
      ['COUNCIL_MBR_DISTRICT_08', '8'],
      ['MAYOR District Austin', null],
    ]);
    expect(parsed.filers).toHaveLength(3);
    expect(parsed.superseded).toBe(3);
    expect(parsed.filerOfReport.has('R20250101100000001')).toBe(false);
    expect(parsed.filerOfReport.get('R20250701100000020')).toBe(ada?.filerId);
    // Cy has no covered office, Bo two: neither NONE report can be placed.
    expect(parsed.dropped).toEqual({ office_not_covered: 3, filer_invalid: 1 });
  });

  it('gives a filer the same id on every read, whatever the row order', () => {
    const forward = parseAustinReportRows(REPORT_ROWS).filers.map((filer) => filer.filerId);
    const backward = parseAustinReportRows([...REPORT_ROWS].reverse()).filers.map(
      (filer) => filer.filerId,
    );
    expect(backward).toEqual(forward);
    for (const id of forward) expect(id).toMatch(/^[0-9a-f]{16}$/);
  });
});

/** A classifier that records what it is given and classifies one employer. */
function recordingClassifier(): StateClassifier & { readonly seen: ContributorText[] } {
  const seen: ContributorText[] = [];
  return {
    seen,
    classify(text: ContributorText): CategoryResult {
      seen.push(text);
      return text.kind === 'individual' && text.employer === 'Fixture Co'
        ? { code: 'fixture-industry', method: 'rule' }
        : { code: null, method: null };
    },
    hash: contributorHasher(),
  };
}

describe('the Austin receipt parsers', () => {
  const filerOf = (reportId: string): string | null =>
    reportId.startsWith('R2025') ? 'filer-a' : null;

  it('keeps an organisation’s name, withholds a person-shaped one and drops pledges and zeros', () => {
    const parsed = parseAustinNamedRows(
      [
        {
          report_id: 'R20250101100000009',
          transaction_date: '2025-03-01T00:00:00.000',
          transaction_amount: '500.00',
          transactor_name: 'Fixture Builders PAC',
          entity: 'ENTITY',
          schedule_reported: 'Monetary Political Contributions',
        },
        {
          report_id: 'R20250101100000009',
          transaction_date: '2025-03-02T00:00:00.000',
          transaction_amount: '100',
          transactor_name: 'Fixture, Dee',
          entity: 'ENTITY',
          schedule_reported: 'Monetary Political Contributions',
        },
        {
          report_id: 'R20250101100000009',
          transaction_date: '2025-03-03T00:00:00.000',
          transaction_amount: '75',
          transactor_name: 'Fixture Pledge LLC',
          entity: 'ENTITY',
          schedule_reported: 'Pledged Contribution',
        },
        {
          report_id: 'R20250101100000009',
          transaction_date: '2025-03-04T00:00:00.000',
          transaction_amount: '0.00',
          transactor_name: 'Fixture Zero LLC',
          entity: 'ENTITY',
        },
        { report_id: 'R20990101100000001', transaction_amount: '5', entity: 'ENTITY' },
      ],
      filerOf,
    );
    expect(parsed.named.map((row) => [row.organisationName, row.amountCents])).toEqual([
      ['Fixture Builders PAC', 50_000],
      [null, 10_000],
    ]);
    expect(parsed.named[0]).toMatchObject({
      filerId: 'filer-a',
      reportId: 'R20250101100000009',
      date: '2025-03-01',
      contributorClass: 'ENTITY',
      contributorsCapped: null,
    });
    expect(parsed.dropped).toEqual({
      organisation_name_withheld: 1,
      pledge: 1,
      zero_amount: 1,
      filer_not_listed: 1,
    });
    expect(parsed.withheld.size).toBe(0);
    expect(parsed.itemised.get('R20250101100000009')).toBe(60_000);
  });

  it('withholds a filer whose receipts include a return or an unreadable row', () => {
    const refund = parseAustinNamedRows(
      [
        {
          report_id: 'R20250101100000009',
          transaction_date: '2025-03-01T00:00:00.000',
          transaction_amount: '-25.00',
          transactor_name: 'Fixture Builders PAC',
          entity: 'ENTITY',
        },
      ],
      filerOf,
    );
    expect(refund.dropped).toEqual({ refund: 1 });
    expect([...refund.withheld]).toEqual(['filer-a']);
    const unreadable = parseAustinSumRows(
      [
        {
          report_id: 'R20250101100000009',
          entity: 'INDIVIDUAL',
          amount_sum: '1.005',
          last_date: '2025-01-01',
        },
      ],
      filerOf,
    );
    expect(unreadable.dropped).toEqual({ row_invalid: 1 });
    expect([...unreadable.withheld]).toEqual(['filer-a']);
  });

  it('classifies an individual’s sum by employer and occupation only, and keeps no text', () => {
    const classifier = recordingClassifier();
    const parsed = parseAustinSumRows(
      [
        {
          report_id: 'R20250101100000009',
          entity: 'INDIVIDUAL',
          schedule_reported: 'Monetary Political Contributions',
          transactor_employer: 'Fixture Co',
          transactor_occupation: 'Engineer',
          amount_sum: '1250.50',
          last_date: '2025-05-01T00:00:00.000',
          row_count: '4',
        },
        {
          report_id: 'R20250101100000009',
          schedule_reported: 'Monetary Political Contributions',
          amount_sum: '40',
          last_date: '2025-05-02T00:00:00.000',
          row_count: '1',
        },
      ],
      filerOf,
      { classifier },
    );
    expect(classifier.seen).toEqual([
      { kind: 'individual', employer: 'Fixture Co', occupation: 'Engineer' },
    ]);
    expect(
      parsed.parts.map((part) => [part.contributorClass, part.amountCents, part.category.code]),
    ).toEqual([
      ['INDIVIDUAL', 125_050, 'fixture-industry'],
      ['', 4_000, null],
    ]);
    expect(parsed.parts.every((part) => part.contributor === null && !part.counted)).toBe(true);
    expect(JSON.stringify(parsed.parts)).not.toMatch(/Fixture Co|Engineer/);
  });
});

describe('reconcileReports', () => {
  const summary = (
    reportId: string,
    total: number,
    unitemised: number | null,
  ): StateSummaryRow => ({
    filerId: 'filer-a',
    reportId,
    periodFrom: '2025-01-01',
    periodTo: '2025-06-30',
    contributionsCents: total,
    unitemisedCents: unitemised,
  });

  it('agrees when the itemised receipts equal the total less the unitemised line, to the cent', () => {
    const itemised = new Map([
      ['R20250101100000009', 2_669_936],
      ['R20250701100000020', 6_271_924],
    ]);
    expect(
      reconcileReports(itemised, [
        summary('R20250701100000020', 6_271_924, null),
        summary('R20250101100000009', 2_684_036, 14_100),
      ]),
    ).toEqual([
      {
        reportId: 'R20250101100000009',
        filerId: 'filer-a',
        itemisedCents: 2_669_936,
        filedItemisedCents: 2_669_936,
        agrees: true,
      },
      {
        reportId: 'R20250701100000020',
        filerId: 'filer-a',
        itemisedCents: 6_271_924,
        filedItemisedCents: 6_271_924,
        agrees: true,
      },
    ]);
  });

  it('disagrees by a single cent, and counts a report with no receipts read as zero', () => {
    const rows = reconcileReports(new Map([['R20250101100000009', 2_669_935]]), [
      summary('R20250101100000009', 2_669_936, null),
      summary('R20260101100000030', 1_000, null),
    ]);
    expect(rows.map((row) => [row.itemisedCents, row.filedItemisedCents, row.agrees])).toEqual([
      [2_669_935, 2_669_936, false],
      [0, 1_000, false],
    ]);
  });

  it('drops a summary of a report that is not current and withholds an unreadable one', () => {
    const filerOf = (reportId: string): string | null =>
      reportId === 'R20250101100000001' ? null : 'filer-a';
    const parsed = parseAustinSummaryRows(
      [
        {
          report_id: 'R20250101100000001',
          period_from: '2025-01-01T00:00:00.000',
          period_to: '2025-06-30T00:00:00.000',
          contrib_total: '10.00',
        },
        {
          report_id: 'R20250101100000009',
          period_from: '2025-01-01T00:00:00.000',
          period_to: '2025-06-30T00:00:00.000',
          contrib_total: '20.00',
          unitemized_contrib_total: '5.00',
        },
      ],
      filerOf,
      new Set(),
    );
    expect(parsed.rows).toEqual([
      {
        filerId: 'filer-a',
        reportId: 'R20250101100000009',
        periodFrom: '2025-01-01',
        periodTo: '2025-06-30',
        contributionsCents: 2_000,
        unitemisedCents: 500,
      },
    ]);
    expect(parsed.dropped).toEqual({ summary_not_current: 1 });
    const blank = parseAustinSummaryRows(
      [
        {
          report_id: 'R20250101100000009',
          period_from: '2025-01-01T00:00:00.000',
          period_to: '2025-06-30T00:00:00.000',
        },
        {
          report_id: 'R20250701100000020',
          period_from: '2025-07-01T00:00:00.000',
          period_to: '2025-12-31T00:00:00.000',
          contrib_total: '3.00',
        },
      ],
      filerOf,
      new Set(),
    );
    // A blank total is not zero: the filer's summaries are withheld, never estimated.
    expect(blank.rows).toEqual([]);
    expect(blank.dropped).toEqual({ summary_invalid: 1, summary_withheld: 1 });
  });
});

// ---- Austin: the adapter end to end ----------------------------------------------------------

const TRANSACTION_FIELDS = AUS_COLUMNS['g4yx-aw9r'];
const REPORT_FIELDS = AUS_COLUMNS['b2pc-2s8n'];
const RECORDED: () => Promise<AusRecordedFields> = () =>
  Promise.resolve({ 'g4yx-aw9r': TRANSACTION_FIELDS, 'b2pc-2s8n': REPORT_FIELDS });

const NAMED_ROWS = [
  {
    report_id: 'R20250101100000009',
    transaction_id: 'T1',
    transaction_date: '2025-03-01T00:00:00.000',
    transaction_amount: '500.00',
    transactor_name: 'Fixture Builders PAC',
    entity: 'ENTITY',
    schedule_reported: 'Monetary Political Contributions',
  },
  {
    report_id: 'R20250101100000009',
    transaction_id: 'T2',
    transaction_date: '2025-03-02T00:00:00.000',
    transaction_amount: '100.00',
    transactor_name: 'Fixture, Dee',
    entity: 'ENTITY',
    schedule_reported: 'Monetary Political Contributions',
  },
];

const SUM_ROWS = [
  {
    report_id: 'R20250101100000009',
    entity: 'INDIVIDUAL',
    schedule_reported: 'Monetary Political Contributions',
    transactor_employer: 'Fixture Co',
    transactor_occupation: 'Engineer',
    amount_sum: '1250.50',
    last_date: '2025-05-01T00:00:00.000',
    row_count: '4',
  },
  {
    report_id: 'R20250701100000020',
    entity: 'INDIVIDUAL',
    schedule_reported: 'Monetary Political Contributions',
    transactor_employer: 'Fixture School',
    transactor_occupation: 'Teacher',
    amount_sum: '300',
    last_date: '2025-08-01T00:00:00.000',
    row_count: '2',
  },
  {
    report_id: 'R20250701100000020',
    entity: 'INDIVIDUAL',
    schedule_reported: 'Pledged Contribution',
    amount_sum: '50',
    last_date: '2025-08-02T00:00:00.000',
    row_count: '1',
  },
];

const SUMMARY_ROWS = [
  {
    report_id: 'R20250101100000009',
    form_type: 'CORCOH - Correction Affidavit For Candidate/Officeholder',
    report_type: 'July 15th semiannual',
    period_from: '2025-01-01T00:00:00.000',
    period_to: '2025-06-30T00:00:00.000',
    date_filed: '2025-07-20T00:00:00.000',
    contrib_total: '2050.50',
    unitemized_contrib_total: '200.00',
    expend_total: '1100.00',
    contrib_balance: '950.50',
    outstand_loan: '0.00',
  },
  {
    report_id: 'R20250701100000020',
    form_type: 'COH - Candidate /Officeholder Campaign Finance Report',
    report_type: 'January 15th semiannual',
    period_from: '2025-07-01T00:00:00.000',
    period_to: '2025-12-31T00:00:00.000',
    date_filed: '2026-01-15T00:00:00.000',
    contrib_total: '300.00',
    expend_total: '125.00',
    contrib_balance: '1125.50',
    outstand_loan: '50.00',
  },
  // A version the correction replaced; the query never asks for it, but a reply holding it is
  // still not current.
  {
    report_id: 'R20250101100000001',
    form_type: 'COH - Candidate /Officeholder Campaign Finance Report',
    period_from: '2025-01-01T00:00:00.000',
    period_to: '2025-06-30T00:00:00.000',
    date_filed: '2025-07-15T00:00:00.000',
    contrib_total: '1900.00',
    expend_total: '1000.00',
    contrib_balance: '900.00',
  },
];

function austinFetcher(
  overrides: { transactionFields?: readonly string[]; refuse?: boolean } = {},
): StreamFetcher {
  return streamFetcher((url): StreamAnswer | undefined => {
    if (overrides.refuse === true) return { kind: 'challenge', status: 403 };
    const path = pathOf(url);
    if (path === '/api/views/g4yx-aw9r.json') {
      return { body: zzMetadata(overrides.transactionFields ?? TRANSACTION_FIELDS, EDITION) };
    }
    if (path === '/api/views/b2pc-2s8n.json') return { body: zzMetadata(REPORT_FIELDS, EDITION) };
    const select = paramsOf(url).get('$select') ?? '';
    if (path === '/resource/g4yx-aw9r.json' && select.startsWith('filer_name')) {
      return { body: JSON.stringify(REPORT_ROWS) };
    }
    if (path === '/resource/g4yx-aw9r.json' && select.startsWith('report_id,transaction_id')) {
      return { body: JSON.stringify(NAMED_ROWS) };
    }
    if (path === '/resource/g4yx-aw9r.json' && select.startsWith('report_id,entity')) {
      return { body: JSON.stringify(SUM_ROWS) };
    }
    if (path === '/resource/b2pc-2s8n.json') return { body: JSON.stringify(SUMMARY_ROWS) };
    return undefined;
  });
}

const WINDOW_BASE = {
  rule: 'two_year_dated',
  cycle: 2026,
  from: '2025-01-01',
  to: '2026-12-31',
  chamber: null,
} as const;

describe('the Austin adapter', () => {
  it('lists filers, reads the current reports’ receipts and reconciles them with the summaries', async () => {
    const fetcher = austinFetcher();
    const ctx = contextOf(fetcher);
    const classifier = recordingClassifier();
    const adapter = createAustinCfAdapter({ recordedFields: RECORDED, classifier });
    const filers = await all(adapter.filers(ctx));
    expect(filers.map((filer) => [filer.candidateName, filer.officeText, filer.district])).toEqual(
      expect.arrayContaining([
        ['Fixture, Ada', 'COUNCIL_MBR_DISTRICT_03 District 3', '3'],
        ['Sample, Bo', 'MAYOR District Austin', null],
        ['Sample, Bo', 'COUNCIL_MBR_DISTRICT_08', '8'],
      ]),
    );
    for (const filer of filers) {
      expect(austinCfProfile.localOfficeOf?.(filer.officeText, null)).not.toBeNull();
    }
    const ada = filers.find((filer) => filer.candidateName === 'Fixture, Ada');
    const window: StateWindow = { ...WINDOW_BASE, filerIds: [ada?.filerId ?? ''] };
    const rows: StateContributionRow[] = await all(adapter.contributions(ctx, window));
    expect(
      rows.map((row) => [
        row.contributorClass,
        row.organisationName,
        row.amountCents,
        row.industryKey,
      ]),
    ).toEqual([
      ['ENTITY', 'Fixture Builders PAC', 50_000, null],
      ['ENTITY', null, 10_000, null],
      ['INDIVIDUAL', null, 125_050, 'fixture-industry'],
      ['INDIVIDUAL', null, 30_000, null],
    ]);
    expect(rows.every((row) => row.filerId === ada?.filerId)).toBe(true);
    const summaries = await all(summariesOf(adapter, ctx, window));
    expect(summaries.map((row) => row.reportId)).toEqual([
      'R20250101100000009',
      'R20250701100000020',
    ]);
    // The two sources agree to the cent: 500.00 + 100.00 + 1,250.50 = 2,050.50 - 200.00.
    const itemised = new Map<string, number>();
    for (const row of rows) {
      itemised.set(row.reportId, (itemised.get(row.reportId) ?? 0) + row.amountCents);
    }
    expect(itemised.get('R20250101100000009')).toBe(185_050);
    expect(reconcileReports(itemised, summaries).every((row) => row.agrees)).toBe(true);

    const report = adapter.report();
    expect(report.duplicatesRemoved).toBe(3);
    expect(Object.keys(report.datasets).sort()).toEqual([AUS_REPORTS, AUS_TRANSACTIONS]);
    expect(report.rowsDropped).toEqual([
      { reason: 'filer_invalid', count: 1 },
      { reason: 'office_not_covered', count: 3 },
      { reason: 'organisation_name_withheld', count: 1 },
      { reason: 'pledge', count: 1 },
      { reason: 'summary_not_current', count: 1 },
    ]);
    expect(report.categoryCents).toEqual({ rule: 125_050, model: 0, none: 30_000 });
  });

  it('asks only for current report versions and never for an address, a ZIP code or an individual’s name', async () => {
    const fetcher = austinFetcher();
    const ctx = contextOf(fetcher);
    const adapter = createAustinCfAdapter({ recordedFields: RECORDED });
    const filers = await all(adapter.filers(ctx));
    const window: StateWindow = { ...WINDOW_BASE, filerIds: filers.map((f) => f.filerId).sort() };
    await all(adapter.contributions(ctx, window));
    await all(summariesOf(adapter, ctx, window));
    const queries = fetcher.requests
      .map((req: FetchRequest) => req.url)
      .filter((url) => url.includes('/resource/'));
    expect(queries.length).toBeGreaterThan(3);
    for (const url of queries) {
      const params = paramsOf(url);
      const select = params.get('$select') ?? '';
      for (const column of AUS_NEVER_SELECTED) expect(select).not.toContain(column);
      if (select.includes('sum(transaction_amount)'))
        expect(select).not.toContain('transactor_name');
      expect(params.get('$where') ?? '').not.toContain('R20250101100000001');
    }
    for (const req of fetcher.requests) {
      expect(req).toMatchObject({ class: 'api', state: 'TX' });
      expect(new URL(req.url).host).toBe('datahub.austintexas.gov');
    }
  });

  it('fails when a column it names is gone from the dataset or the register', async () => {
    const gone = TRANSACTION_FIELDS.filter((field) => field !== 'transactor_employer');
    const adapter = createAustinCfAdapter({ recordedFields: RECORDED });
    const error = await rejection(
      all(adapter.filers(contextOf(austinFetcher({ transactionFields: gone })))),
    );
    expect(error).toBeInstanceOf(CityPortalFieldsChanged);
    const unregistered = createAustinCfAdapter({
      recordedFields: () => Promise.resolve({ 'g4yx-aw9r': gone, 'b2pc-2s8n': REPORT_FIELDS }),
    });
    expect(await rejection(all(unregistered.filers(contextOf(austinFetcher()))))).toBeInstanceOf(
      CityPortalFieldsChanged,
    );
  });

  it('stops on a refusal and refuses a window rule it cannot date', async () => {
    const refused = await rejection(
      all(
        createAustinCfAdapter({ recordedFields: RECORDED }).filers(
          contextOf(austinFetcher({ refuse: true })),
        ),
      ),
    );
    expect(refused).toBeInstanceOf(CityPortalError);
    expect((refused as CityPortalError).reason).toBe('request_failed');
    const adapter = createAustinCfAdapter({ recordedFields: RECORDED });
    const latest = await rejection(
      all(
        adapter.contributions(contextOf(austinFetcher()), {
          ...WINDOW_BASE,
          rule: 'latest_campaign',
          filerIds: ['x'],
        }),
      ),
    );
    expect((latest as CityPortalError).reason).toBe('window_rule_unsupported');
  });

  it('reads the register for its field lists when none are given', async () => {
    const adapter = createAustinCfAdapter();
    const filers = await all(adapter.filers(contextOf(austinFetcher())));
    expect(filers).toHaveLength(3);
    expect(adapter.report().rowsDropped.some((row) => row.reason === 'fields_unrecorded')).toBe(
      false,
    );
  });

  it('selects COH/CORCOH raised, spent, cash, and loans, deduplicates repeated periods by newest date_filed, and emits filedReports', async () => {
    expect(AUS_CANDIDATE_FORMS).toEqual([
      'COH - Candidate /Officeholder Campaign Finance Report',
      'CORCOH - Correction Affidavit For Candidate/Officeholder',
    ]);
    for (const col of [
      'expend_total',
      'contrib_balance',
      'outstand_loan',
      'period_from',
      'period_to',
      'date_filed',
    ]) {
      expect(AUS_SUMMARY_SELECT).toContain(col);
    }

    const filerOf = () => 'filer-a';
    const parsed = parseAustinFiledReports(
      [
        // Original COH for H1 2025
        {
          report_id: 'R20250101100000001',
          form_type: 'COH - Candidate /Officeholder Campaign Finance Report',
          period_from: '2025-01-01T00:00:00.000',
          period_to: '2025-06-30T00:00:00.000',
          date_filed: '2025-07-15T00:00:00.000',
          contrib_total: '1900.00',
          expend_total: '1000.00',
          contrib_balance: '900.00',
          outstand_loan: '0.00',
        },
        // Correction filed later for the exact same period replaces original
        {
          report_id: 'R20250101100000009',
          form_type: 'CORCOH - Correction Affidavit For Candidate/Officeholder',
          period_from: '2025-01-01T00:00:00.000',
          period_to: '2025-06-30T00:00:00.000',
          date_filed: '2025-07-20T00:00:00.000',
          contrib_total: '2050.50',
          expend_total: '1100.00',
          contrib_balance: '950.50',
          outstand_loan: '0.00',
        },
        // Newer period H2 2025
        {
          report_id: 'R20250701100000020',
          form_type: 'COH - Candidate /Officeholder Campaign Finance Report',
          period_from: '2025-07-01T00:00:00.000',
          period_to: '2025-12-31T00:00:00.000',
          date_filed: '2026-01-15T00:00:00.000',
          contrib_total: '300.00',
          expend_total: '125.00',
          contrib_balance: '1125.50',
          outstand_loan: '50.00',
        },
        // Non-COH form must be dropped
        {
          report_id: 'R20250701100000021',
          form_type: 'COHFR - Candidate/Officeholder Designation Of Final Report',
          period_from: '2025-07-01T00:00:00.000',
          period_to: '2025-12-31T00:00:00.000',
          date_filed: '2026-01-16T00:00:00.000',
          contrib_total: '0.00',
          expend_total: '0.00',
          contrib_balance: '0.00',
        },
      ],
      filerOf,
    );
    expect(parsed.superseded).toBe(1);
    expect(parsed.dropped['filed_report_not_coh']).toBe(1);
    expect(parsed.reports).toHaveLength(2);
    expect(parsed.reports[0]).toMatchObject({
      reportId: 'R20250101100000009',
      raisedCents: 205_050,
      spentCents: 110_000,
      closingCashCents: 95_050,
      reportDate: '2025-07-20',
    });
    expect(parsed.reports[1]).toMatchObject({
      reportId: 'R20250701100000020',
      raisedCents: 30_000,
      spentCents: 12_500,
      closingCashCents: 112_550,
      debtsCents: 5_000,
      reportDate: '2026-01-15',
    });

    // End-to-end adapter filedReports emits raised, spent, and cash for the window.
    const fetcher = austinFetcher();
    const ctx = contextOf(fetcher);
    const adapter = createAustinCfAdapter({ recordedFields: RECORDED });
    const filers = await all(adapter.filers(ctx));
    const ada = filers.find((filer) => filer.candidateName === 'Fixture, Ada');
    const window: StateWindow = { ...WINDOW_BASE, filerIds: [ada?.filerId ?? ''] };
    const filed =
      adapter.filedReports === undefined ? null : await all(adapter.filedReports(ctx, window));
    expect(filed).not.toBeNull();
    expect(
      (filed ?? []).map((r) => [r.reportId, r.raisedCents, r.spentCents, r.closingCashCents]),
    ).toEqual([
      ['R20250101100000009', 205_050, 110_000, 95_050],
      ['R20250701100000020', 30_000, 12_500, 112_550],
    ]);

    // End-to-end TX-AUS bundle flow: raised, spent, ending cash, and debts all flow into
    // BMoneyPersonCycleSchema; COH reports with omitted contrib_total still emit spent + cash;
    // negative contrib_balance is withheld as null rather than failing schema validation.
    const extraParsed = parseAustinFiledReports(
      [
        // Omitted contrib_total (zero receipts in period) with valid spending and ending cash
        {
          report_id: 'R20250701100000050',
          form_type: 'COH - Candidate /Officeholder Campaign Finance Report',
          period_from: '2025-07-01T00:00:00.000',
          period_to: '2025-12-31T00:00:00.000',
          date_filed: '2026-01-15T00:00:00.000',
          expend_total: '450.25',
          contrib_balance: '13367.68',
          outstand_loan: '0.00',
        },
        // Negative ending cash must be withheld as null (never clamped to 0)
        {
          report_id: 'R20250701100000051',
          form_type: 'COH - Candidate /Officeholder Campaign Finance Report',
          period_from: '2025-07-01T00:00:00.000',
          period_to: '2025-12-31T00:00:00.000',
          date_filed: '2026-01-15T00:00:00.000',
          contrib_total: '100.00',
          expend_total: '250.00',
          contrib_balance: '-150.00',
          outstand_loan: '0.00',
        },
      ],
      (id) => (id === 'R20250701100000050' ? 'filer-zero-contrib' : 'filer-neg-cash'),
    );
    expect(extraParsed.reports).toHaveLength(2);
    expect(extraParsed.reports.find((r) => r.filerId === 'filer-zero-contrib')).toMatchObject({
      raisedCents: 0,
      spentCents: 45_025,
      closingCashCents: 1_336_768,
    });
    expect(extraParsed.reports.find((r) => r.filerId === 'filer-neg-cash')).toMatchObject({
      raisedCents: 10_000,
      spentCents: 25_000,
      closingCashCents: null,
    });

    const allReports = [...(filed ?? []), ...extraParsed.reports];
    const personKey = 'legistar:socrata-austin:ada-fixture';
    const filerId = ada?.filerId ?? '';
    const { personCycles } = buildStatePersonCycles({
      state: AUS_SCOPE,
      rule: 'two_year_dated',
      persons: [
        {
          personKey,
          name: 'Ada Fixture',
          firstName: 'Ada',
          lastName: 'Fixture',
          chamber: null,
          district: null,
          officeKey: 'tx-aus-d1',
          officeTypeId: 'city-council',
          jurisdictionKey: 'census:176394',
          localDistrict: '1',
          role: 'officeholder',
          electionYear: null,
          electionKey: null,
          raceKey: null,
        },
      ],
      links: [
        {
          personKey,
          filerId,
          cycle: 2026,
          method: 'state_rule',
          reviewedOn: '2026-01-01',
          committeeName: 'Fixture, Ada',
        },
      ],
      termYears: null,
      totalsOf: () => ({
        totalCents: 235_050,
        organisationCents: 30_000,
        partyCaucusCents: 0,
        individualCents: 205_050,
        unclassifiedCents: 0,
        firstDate: '2025-01-10',
        lastDate: '2025-12-20',
        rows: 4,
      }),
      partyClassFiled: false,
      cycleFiguresOf: () => aggregateCycleFiledReports([filerId], window, allReports).figures,
      now: '2026-02-01T00:00:00.000Z',
    });

    expect(personCycles).toHaveLength(1);
    const cycleRow = BMoneyPersonCycleSchema.parse(personCycles[0]);
    expect(cycleRow.total_receipts_cents).toBe(235_050);
    expect(cycleRow.total_spent_cents).toBe(122_500);
    expect(cycleRow.cash_on_hand_cents).toBe(112_550);
    expect(cycleRow.debts_cents).toBe(5_000);
    expect(cycleRow.balances_as_of).toBe('2025-12-31');
    expect(cycleRow.covered_from).toBe('2025-01-01');
  });
});

// ---- Chicago and Montgomery County -----------------------------------------------------------

function lobbyFetcher(
  host: string,
  socrataId: string,
  fields: readonly string[],
  pages: readonly (readonly Record<string, string | null>[])[],
  opts: { refuse?: boolean; edition?: number } = {},
): StreamFetcher {
  return streamFetcher((url): StreamAnswer | undefined => {
    if (opts.refuse === true) return { kind: 'challenge', status: 403 };
    if (new URL(url).host !== host) return undefined;
    if (pathOf(url) === `/api/views/${socrataId}.json`) {
      return { body: zzMetadata(fields, opts.edition ?? EDITION) };
    }
    if (pathOf(url) === `/resource/${socrataId}.json`) {
      const limit = Number(paramsOf(url).get('$limit'));
      const offset = Number(paramsOf(url).get('$offset'));
      return { body: JSON.stringify(pages[Math.floor(offset / limit)] ?? []) };
    }
    return undefined;
  });
}

describe('the Chicago lobbying adapter', () => {
  const rows = [
    {
      client_id: '101',
      client_label: 'Fixture Employer Inc',
      income_year: '2025',
      income_total: '12000.5',
    },
    {
      client_id: '102',
      client_label: 'Fixture Union Local 1',
      income_year: '2025',
      income_total: '300',
    },
    { client_id: 'bad', client_label: 'Fixture Odd', income_year: '2025', income_total: '1' },
    {
      client_id: '103',
      client_label: 'Fixture Fraction',
      income_year: '2025',
      income_total: '1.234',
    },
    { client_id: '104', client_label: 'Fixture Negative', income_year: '2025', income_total: '-5' },
    { client_id: '105', client_label: 'Fixture Early', income_year: '2019', income_total: '9' },
  ];

  it('yields client-years of compensation in cents, paging the grouped query', async () => {
    const fields = (await registered(CHI_LOBBY_COMPENSATION)).fields ?? [];
    const fetcher = lobbyFetcher('data.cityofchicago.org', 'dw2f-w78u', fields, [
      rows.slice(0, 4),
      rows.slice(4),
    ]);
    const ctx = contextOf(fetcher);
    const adapter = createChicagoLobbyAdapter({ sources, pageRows: 4 });
    const years: LobbyEmployerYear[] = await all(adapter.employerYears(ctx, [2024, 2025]));
    expect(years).toEqual([
      {
        employerId: '101',
        employerNameAsFiled: 'Fixture Employer Inc',
        year: 2025,
        compensationCents: 1_200_050,
        expensesCents: null,
        sourceUrl: 'https://data.cityofchicago.org/resource/dw2f-w78u.json',
      },
      {
        employerId: '102',
        employerNameAsFiled: 'Fixture Union Local 1',
        year: 2025,
        compensationCents: 30_000,
        expensesCents: null,
        sourceUrl: 'https://data.cityofchicago.org/resource/dw2f-w78u.json',
      },
    ]);
    // Reconciled: the client-years add up to the grouped query's readable total.
    expect(years.reduce((sum, row) => sum + (row.compensationCents ?? 0), 0)).toBe(1_230_050);
    expect(adapter.report().rowsDropped).toEqual([
      { reason: 'negative_amount', count: 1 },
      { reason: 'row_unreadable', count: 2 },
      { reason: 'unparsable_amount', count: 1 },
    ]);
    const queries = fetcher.requests.filter((req) => req.url.includes('/resource/'));
    expect(queries.map((req) => paramsOf(req.url).get('$offset'))).toEqual(['0', '4']);
    for (const req of queries) expect(paramsOf(req.url).get('$select')).not.toMatch(/lobbyist_/);
    expect(await all(adapter.officialRecords(ctx, [2025]))).toEqual([]);
  });

  it('fails as fields_changed when the dataset’s columns differ from the register', async () => {
    const changedSources = await withFields(CHI_LOBBY_COMPENSATION, (fields) => fields.slice(1));
    const fields = (await registered(CHI_LOBBY_COMPENSATION)).fields ?? [];
    const adapter = createChicagoLobbyAdapter({ sources: changedSources });
    const error = await rejection(
      all(
        adapter.employerYears(
          contextOf(lobbyFetcher('data.cityofchicago.org', 'dw2f-w78u', fields, [rows])),
          [2025],
        ),
      ),
    );
    expect(error).toBeInstanceOf(LobbyDatasetError);
    expect((error as LobbyDatasetError).reason).toBe('fields_changed');
  });

  it('fails as refused on a challenge, and reports a change of edition', async () => {
    const fields = (await registered(CHI_LOBBY_COMPENSATION)).fields ?? [];
    const refused = await rejection(
      all(
        createChicagoLobbyAdapter({ sources }).employerYears(
          contextOf(
            lobbyFetcher('data.cityofchicago.org', 'dw2f-w78u', fields, [], { refuse: true }),
          ),
          [2025],
        ),
      ),
    );
    expect((refused as LobbyDatasetError).reason).toBe('refused');
    const bucket = createMemoryBucket();
    const ctx = contextOf(lobbyFetcher('data.cityofchicago.org', 'dw2f-w78u', fields, []), bucket);
    const adapter = createChicagoLobbyAdapter({ sources });
    expect(await adapter.changed(ctx)).toBe(true);
    await writeStateEditions(ctx, 'IL', {
      [CHI_LOBBY_COMPENSATION]: new Date(EDITION * 1000).toISOString(),
    });
    expect(await adapter.changed(ctx)).toBe(false);
  });
});

describe('the Chicago lobbyist contributions reader (p9p7-vfqc)', () => {
  const rows = [
    {
      recipient: 'CITIZENS FOR FIXTURE ONE',
      period_start: '2025-01-01T00:00:00.000',
      period_end: '2025-03-31T00:00:00.000',
      amount_total: '4500.50',
      row_count: '4',
    },
    {
      recipient: 'FRIENDS OF FIXTURE TWO',
      period_start: '2025-04-01T00:00:00.000',
      period_end: '2025-06-30T00:00:00.000',
      amount_total: '1200',
      row_count: '2',
    },
    {
      recipient: 'ZERO RECIPIENT',
      period_start: '2025-04-01T00:00:00.000',
      period_end: '2025-06-30T00:00:00.000',
      amount_total: '0',
      row_count: '1',
    },
    {
      recipient: 'NEGATIVE RECIPIENT',
      period_start: '2025-04-01T00:00:00.000',
      period_end: '2025-06-30T00:00:00.000',
      amount_total: '-250',
      row_count: '1',
    },
    {
      recipient: 'BAD FRACTION RECIPIENT',
      period_start: '2025-07-01T00:00:00.000',
      period_end: '2025-09-30T00:00:00.000',
      amount_total: '10.123',
      row_count: '1',
    },
    {
      recipient: 'EARLY YEAR RECIPIENT',
      period_start: '2020-01-01T00:00:00.000',
      period_end: '2020-03-31T00:00:00.000',
      amount_total: '500',
      row_count: '1',
    },
  ];

  it('aggregates strictly by recipient and reporting period with zero lobbyist PII in SoQL queries', async () => {
    const params = chiLobbyContribParams([2025, 2026]);
    const joined = Object.values(params).join(' ');
    for (const forbidden of CHI_CONTRIB_NEVER_SELECTED) {
      expect(joined).not.toContain(forbidden);
    }

    const fields = (await registered(CHI_LOBBY_CONTRIBUTIONS)).fields ?? [];
    const fetcher = lobbyFetcher('data.cityofchicago.org', CHI_LOBBY_CONTRIBUTIONS_ID, fields, [
      rows.slice(0, 4),
      rows.slice(4),
    ]);
    const ctx = contextOf(fetcher);
    const reader = createChicagoLobbyContributionsReader({ sources, pageRows: 4 });
    const totals = await all(reader.aggregates(ctx, [2025, 2026]));
    expect(totals).toEqual([
      {
        recipient: 'CITIZENS FOR FIXTURE ONE',
        periodStart: '2025-01-01',
        periodEnd: '2025-03-31',
        year: 2025,
        amountCents: 450_050,
        contributionCount: 4,
        sourceUrl: 'https://data.cityofchicago.org/resource/p9p7-vfqc.json',
      },
      {
        recipient: 'FRIENDS OF FIXTURE TWO',
        periodStart: '2025-04-01',
        periodEnd: '2025-06-30',
        year: 2025,
        amountCents: 120_000,
        contributionCount: 2,
        sourceUrl: 'https://data.cityofchicago.org/resource/p9p7-vfqc.json',
      },
    ]);
    expect(reader.report().rowsDropped).toEqual([
      { reason: 'negative_amount', count: 1 },
      { reason: 'row_unreadable', count: 1 },
      { reason: 'unparsable_amount', count: 1 },
      { reason: 'zero_amount', count: 1 },
    ]);
    const queries = fetcher.requests.filter((req) => req.url.includes('/resource/'));
    expect(queries.map((req) => paramsOf(req.url).get('$offset'))).toEqual(['0', '4']);
    for (const req of queries) {
      expect(paramsOf(req.url).get('$select')).not.toMatch(/lobbyist_/);
    }
  });

  it('fails as fields_changed when columns drift and detects edition changes', async () => {
    const changedSources = await withFields(CHI_LOBBY_CONTRIBUTIONS, (fields) => fields.slice(1));
    const fields = (await registered(CHI_LOBBY_CONTRIBUTIONS)).fields ?? [];
    const reader = createChicagoLobbyContributionsReader({ sources: changedSources });
    const error = await rejection(
      all(
        reader.aggregates(
          contextOf(lobbyFetcher('data.cityofchicago.org', CHI_LOBBY_CONTRIBUTIONS_ID, fields, [])),
          [2025],
        ),
      ),
    );
    expect(error).toBeInstanceOf(LobbyDatasetError);
    expect((error as LobbyDatasetError).reason).toBe('fields_changed');

    const bucket = createMemoryBucket();
    const ctx = contextOf(
      lobbyFetcher('data.cityofchicago.org', CHI_LOBBY_CONTRIBUTIONS_ID, fields, []),
      bucket,
    );
    const liveReader = createChicagoLobbyContributionsReader({ sources });
    expect(await liveReader.changed(ctx)).toBe(true);
    await writeStateEditions(ctx, 'IL', {
      [CHI_LOBBY_CONTRIBUTIONS]: new Date(EDITION * 1000).toISOString(),
    });
    expect(await liveReader.changed(ctx)).toBe(false);
  });
});

describe('the Montgomery County lobbying adapter', () => {
  it('sums each principal-year’s two halves as expenses, joining spellings of one name', async () => {
    const fields = (await registered(MOCO_LOBBY_ACTIVITY)).fields ?? [];
    const rows = [
      { principal: 'Fixture Association', year: '2025', first_total: '3781', second_total: '0' },
      { principal: 'FIXTURE ASSOCIATION.', year: '2025', first_total: '100', second_total: null },
      { principal: 'Fixture Corp', year: '2025', first_total: null, second_total: null },
      { principal: 'Fixture Corp', year: '2024', first_total: '12.5', second_total: null },
      { principal: 'Fixture Odd', year: '2025', first_total: '1.234', second_total: null },
      { principal: '', year: '2025', first_total: '5', second_total: null },
    ];
    const fetcher = lobbyFetcher('data.montgomerycountymd.gov', 'd6t5-ejmw', fields, [rows]);
    const adapter = createMocoLobbyAdapter({ sources });
    const years = await all(adapter.employerYears(contextOf(fetcher), [2024, 2025]));
    expect(
      years.map((row) => [
        row.employerNameAsFiled,
        row.year,
        row.expensesCents,
        row.compensationCents,
      ]),
    ).toEqual(
      expect.arrayContaining([
        ['FIXTURE ASSOCIATION.', 2025, 388_100, null],
        ['Fixture Corp', 2024, 1_250, null],
      ]),
    );
    expect(years).toHaveLength(2);
    expect(new Set(years.map((row) => row.employerId)).size).toBe(2);
    expect(adapter.report().rowsDropped).toEqual([
      { reason: 'no_figure', count: 1 },
      { reason: 'row_unreadable', count: 1 },
      { reason: 'unparsable_amount', count: 1 },
    ]);
    for (const req of fetcher.requests.filter((r) => r.url.includes('/resource/'))) {
      expect(paramsOf(req.url).get('$select')).not.toMatch(/lobbyist|firm|additional/);
      expect(req).toMatchObject({ class: 'api', state: 'MD' });
    }
  });
});

describe('the Dallas local campaign finance adapter (TX-DAL)', () => {
  it('maps Dallas mayor and council places 1-14', () => {
    expect(dallasLocalOfficeOf('Mayor')).toEqual({
      officeTypeId: 'mayor',
      jurisdictionName: 'Dallas city',
      district: null,
    });
    expect(dallasLocalOfficeOf('City Council Place 15')).toEqual({
      officeTypeId: 'mayor',
      jurisdictionName: 'Dallas city',
      district: null,
    });
    expect(dallasLocalOfficeOf('City Council District 7')).toEqual({
      officeTypeId: 'city-council',
      jurisdictionName: 'Dallas city',
      district: '7',
    });
    expect(dallasLocalOfficeOf('Place 03')).toEqual({
      officeTypeId: 'city-council',
      jurisdictionName: 'Dallas city',
      district: '3',
    });
    expect(dallasLocalOfficeOf('')).toBeNull();
  });

  it('queries strictly non-PII columns, enforces money adapter rules, and caches reads', async () => {
    const fields = (await registered(DAL_TRANSACTIONS)).fields ?? [];
    const rows = [
      // Amended transaction_id T1: newer filing_date wins (600 over 400)
      {
        candidate_name: 'Fixture, Ada',
        record_type: 'Contribution',
        transaction_date: '2026-03-10T00:00:00.000',
        amount: '400.00',
        contact_type: 'PAC',
        entity_name: 'Trinity Builders PAC',
        report_id: 'R100',
        transaction_id: 'T1',
        filing_date: '2026-04-01',
        office_sought: 'City Council District 7',
        district: '7',
        election_date: '2026-05-02',
      },
      {
        candidate_name: 'Fixture, Ada',
        record_type: 'Contribution',
        transaction_date: '2026-03-10T00:00:00.000',
        amount: '600.00',
        contact_type: 'PAC',
        entity_name: 'Trinity Builders PAC',
        report_id: 'R101',
        transaction_id: 'T1',
        filing_date: '2026-05-01',
        office_sought: 'City Council District 7',
        district: '7',
        election_date: '2026-05-02',
      },
      // In-kind contribution counted
      {
        candidate_name: 'Fixture, Ada',
        record_type: 'In-Kind Contribution',
        transaction_date: '2026-03-15',
        amount: '250.00',
        contact_type: 'ENTITY',
        entity_name: 'North Texas Print LLC',
        report_id: 'R101',
        transaction_id: 'T2',
        filing_date: '2026-05-01',
        office_sought: 'City Council District 7',
        district: '7',
        election_date: '2026-05-02',
      },
      // Individual contribution aggregated without ever requesting giver name
      {
        candidate_name: 'Fixture, Ada',
        record_type: 'Contribution',
        transaction_date: '2026-03-18',
        amount: '100.00',
        contact_type: 'INDIVIDUAL',
        entity_name: '',
        report_id: 'R101',
        transaction_id: 'T3',
        filing_date: '2026-05-01',
        office_sought: 'City Council District 7',
        district: '7',
        election_date: '2026-05-02',
      },
      // Loan, expenditure, and future date dropped
      {
        candidate_name: 'Fixture, Ada',
        record_type: 'Loan',
        transaction_date: '2026-03-20',
        amount: '5000.00',
        contact_type: 'SELF',
        entity_name: '',
        report_id: 'R101',
        transaction_id: 'T4',
        filing_date: '2026-05-01',
        office_sought: 'City Council District 7',
        district: '7',
        election_date: '2026-05-02',
      },
      {
        candidate_name: 'Fixture, Ada',
        record_type: 'Expenditure',
        transaction_date: '2026-03-21',
        amount: '300.00',
        contact_type: 'ENTITY',
        entity_name: 'Sign Shop LLC',
        report_id: 'R101',
        transaction_id: 'T5',
        filing_date: '2026-05-01',
        office_sought: 'City Council District 7',
        district: '7',
        election_date: '2026-05-02',
      },
      {
        candidate_name: 'Fixture, Ada',
        record_type: 'Contribution',
        transaction_date: '2027-02-01',
        amount: '200.00',
        contact_type: 'PAC',
        entity_name: 'Future PAC',
        report_id: 'R101',
        transaction_id: 'T6',
        filing_date: '2026-05-01',
        office_sought: 'City Council District 7',
        district: '7',
        election_date: '2026-05-02',
      },
      // Second filer with missing election_date -> electionYear null, negative org group emits no line
      {
        candidate_name: 'Sample, Bo',
        record_type: 'Contribution',
        transaction_date: '2026-04-01',
        amount: '-150.00',
        contact_type: 'ENTITY',
        entity_name: 'Oak Cliff Logistics LLC',
        report_id: 'R200',
        transaction_id: 'T7',
        filing_date: '2026-04-15',
        office_sought: 'Mayor',
        district: '',
        election_date: '',
      },
      // Third filer with unreadable amount -> entire filer withheld
      {
        candidate_name: 'Other, Cy',
        record_type: 'Contribution',
        transaction_date: '2026-04-02',
        amount: '300.00',
        contact_type: 'ENTITY',
        entity_name: 'Metro Civic Corp',
        report_id: 'R300',
        transaction_id: 'T8',
        filing_date: '2026-04-15',
        office_sought: 'City Council District 2',
        district: '2',
        election_date: '',
      },
      {
        candidate_name: 'Other, Cy',
        record_type: 'Contribution',
        transaction_date: '2026-04-03',
        amount: 'INVALID',
        contact_type: 'ENTITY',
        entity_name: 'Metro Civic Corp',
        report_id: 'R300',
        transaction_id: 'T9',
        filing_date: '2026-04-15',
        office_sought: 'City Council District 2',
        district: '2',
        election_date: '',
      },
    ];

    const fetcher = streamFetcher((rawUrl): StreamAnswer => {
      const url = new URL(rawUrl);
      if (url.hostname === DAL_HOST && url.pathname === `/api/views/${DAL_DATASET_ID}.json`) {
        return { body: zzMetadata(fields, EDITION) };
      }
      if (url.hostname === DAL_HOST && url.pathname === `/resource/${DAL_DATASET_ID}.json`) {
        const select = url.searchParams.get('$select') ?? '';
        for (const forbidden of DAL_NEVER_SELECTED) {
          expect(select.split(',')).not.toContain(forbidden);
        }
        return { body: JSON.stringify(rows) };
      }
      return { kind: 'error', status: 404, reason: 'http_status' };
    });

    const ctx = contextOf(fetcher);
    const adapter = createDallasCfAdapter({ sources });
    const filers = await all(adapter.filers(ctx));
    expect(filers).toHaveLength(3);
    const ada = filers.find((f) => f.candidateName === 'Fixture, Ada');
    const bo = filers.find((f) => f.candidateName === 'Sample, Bo');
    expect(ada).toMatchObject({
      filerId: dallasFilerId('Fixture, Ada'),
      district: '7',
      electionYear: 2026,
      jurisdictionText: 'Dallas city',
    });
    expect(bo?.electionYear).toBeNull();

    const window2026: StateWindow = {
      rule: 'two_year_dated',
      cycle: 2026,
      from: '2025-01-01',
      to: '2026-12-31',
      chamber: null,
      filerIds: filers.map((f) => f.filerId),
    };
    const contribs = await all(adapter.contributions(ctx, window2026));
    // Re-running contributions uses cached Socrata read.
    await all(adapter.contributions(ctx, window2026));
    expect(fetcher.requests.filter((r) => pathOf(r.url).includes('/resource/'))).toHaveLength(1);

    expect(contribs).toHaveLength(3);
    expect(contribs.find((r) => r.organisationName === 'Trinity Builders PAC')?.amountCents).toBe(
      60_000,
    );
    expect(contribs.find((r) => r.organisationName === 'North Texas Print LLC')?.amountCents).toBe(
      25_000,
    );
    expect(contribs.find((r) => r.contributorClass === 'INDIVIDUAL')).toMatchObject({
      filerId: dallasFilerId('Fixture, Ada'),
      amountCents: 10_000,
      organisationName: null,
    });
    expect(adapter.report().duplicatesRemoved).toBe(1);
    expect(adapter.report().rowsDropped).toEqual(
      expect.arrayContaining([
        { reason: 'loan', count: 1 },
        { reason: 'non_contribution', count: 1 },
        { reason: 'future_date', count: 1 },
        { reason: 'negative_or_zero_group', count: 1 },
        { reason: 'row_unreadable', count: 1 },
        { reason: 'filer_withheld_unreadable', count: 1 },
      ]),
    );
  });
});
