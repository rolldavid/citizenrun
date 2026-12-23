// Unit tests for the Idaho campaign finance adapter (`id-sos`) using synthetic fixtures.
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { SourceEntrySchema } from '../../lib/data-files.ts';
import type { SourceEntry } from '../../lib/data-files.ts';
import type { FetchRequest, Fetcher, StreamMeta, StreamResult } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  ID_CANDIDATES_URL,
  ID_CONTRIBUTION_COLUMNS,
  ID_COUNT_COLUMNS,
  ID_DATASET_ID,
  ID_DOWNLOADS_PAGE,
  ID_DOWNLOAD_LIST_URL,
  ID_EXPORT_URL,
  IdExportFailed,
  IdFieldsChanged,
  IdSosError,
  IdSourceNotCleared,
  IdSourceRefused,
  cleanAmount,
  idContributionYears,
  idFilerOf,
  idSosEntry,
  idSosProfile,
  makeIdSosAdapter,
  parseIdDate,
  zipOf,
} from '../../sources/states/id-sos.ts';
import type { IdAdapterDeps } from '../../sources/states/id-sos.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { StatePerson } from './inputs.ts';
import { proposeLinks } from './join.ts';
import { recordingClassifier } from './__fixtures__/zz-recording-classifier.ts';
import type { StateContributionRow, StateFiler, StateWindow } from './types.ts';

const NOW = new Date('2026-12-22T12:00:00.000Z');
const TODAY = '2026-12-22';

const CSV_HEADER = [
  'Filing Entity ID',
  'Filing Entity Name',
  'Campaign Name',
  'Registration Type',
  'Transaction Id',
  'Transaction Type',
  'Transaction Sub Type',
  'Contributor Type',
  'Contributor Last Name',
  'Contributor First Name',
  'Contributor Company Name',
  'Contributor Address Line 1',
  'Contributor Address Line 2',
  'Contributor Address City',
  'Contributor Address State',
  'Contributor Address Zip Code',
  'Transaction Date',
  'Transaction Amount',
  'Loan Interest Amount',
  'Total Loan Amount',
  'Election Type',
  'Election Year',
  'Transaction Description',
  'Amended',
  'Timed Report Name',
  'Timed Report Date',
  'Report Name',
  'Report Filed Date',
] as const;

function csvLine(cells: readonly string[]): string {
  return cells.map((c) => (/[",\r\n]/u.test(c) ? `"${c.replace(/"/gu, '""')}"` : c)).join(',');
}

function makeCsv(rows: readonly (readonly string[])[]): Buffer {
  return Buffer.from(`${[CSV_HEADER, ...rows].map(csvLine).join('\r\n')}\r\n`, 'utf8');
}

function rowOf(overrides: Partial<Record<(typeof CSV_HEADER)[number], string>>): string[] {
  return CSV_HEADER.map((col) => overrides[col] ?? '');
}

const SYNTHETIC_CANDIDATES = [
  {
    filerEntityID: 201,
    filerName: 'Cedar, Morgan',
    office: 'State Representative',
    cityDistrict: 'Legislative District 16',
    jurisdiction: 'Idaho State',
  },
  // Duplicate entity across cycles (deduped)
  {
    filerEntityID: 201,
    filerName: 'Cedar, Morgan',
    office: 'State Representative',
    cityDistrict: 'Legislative District 16',
    jurisdiction: 'Idaho State',
  },
  {
    filerEntityID: 202,
    filerName: 'Pine, Jordan',
    office: 'State Senator',
    cityDistrict: 'Legislative District 8',
    jurisdiction: 'Idaho State',
  },
  {
    filerEntityID: 203,
    filerName: 'Spruce, Taylor',
    office: 'Governor',
    cityDistrict: ' ',
    jurisdiction: 'Idaho State',
  },
  {
    filerEntityID: 204,
    filerName: 'Birch, Riley',
    office: 'Mayor',
    cityDistrict: 'Boise',
    jurisdiction: 'City of Boise',
  },
  {
    filerEntityID: 205,
    filerName: 'Aspen, Casey',
    office: 'State Senator',
    cityDistrict: '',
    jurisdiction: 'Idaho State',
  },
];

const SYNTHETIC_ROWS: readonly (readonly string[])[] = [
  // 1. Original filing of transaction TX-1 (will be superseded by amended filing #2)
  rowOf({
    'Filing Entity ID': '201',
    'Registration Type': 'Candidate',
    'Transaction Id': 'TX-1',
    'Transaction Type': 'Contribution',
    'Transaction Sub Type': 'Itemized',
    'Contributor Type': 'Company',
    'Contributor Company Name': 'Gem State Timber LLC',
    'Transaction Date': '03/10/2026',
    'Transaction Amount': '$500.00',
    'Report Name': '2026 March Monthly',
    'Report Filed Date': '04/05/2026',
  }),
  // 2. Amended filing of transaction TX-1 (supersedes #1)
  rowOf({
    'Filing Entity ID': '201',
    'Registration Type': 'Candidate',
    'Transaction Id': 'TX-1',
    'Transaction Type': 'Contribution',
    'Transaction Sub Type': 'Itemized',
    'Contributor Type': 'Company',
    'Contributor Company Name': 'Gem State Timber LLC',
    'Transaction Date': '03/10/2026',
    'Transaction Amount': '$750.00',
    Amended: 'Y',
    'Report Name': '2026 March Monthly Amended',
    'Report Filed Date': '04/20/2026',
  }),
  // 3. In-kind party contribution via timed report
  rowOf({
    'Filing Entity ID': '201',
    'Registration Type': 'Candidate',
    'Transaction Id': 'TX-2',
    'Transaction Type': 'Contribution',
    'Transaction Sub Type': 'In-Kind',
    'Contributor Type': 'Central Committee',
    'Contributor Company Name': 'Boise Valley Central Committee',
    'Transaction Date': '03/15/2026',
    'Transaction Amount': '$200.00',
    'Timed Report Name': '48-Hour Notice',
    'Timed Report Date': '03/16/2026',
  }),
  // 4. Individual Person contribution (hashed with ZIP, never named)
  rowOf({
    'Filing Entity ID': '201',
    'Registration Type': 'Candidate',
    'Transaction Id': 'TX-3',
    'Transaction Type': 'Contribution',
    'Transaction Sub Type': 'Itemized',
    'Contributor Type': 'Person',
    'Contributor First Name': 'Example',
    'Contributor Last Name': 'Donor',
    'Contributor Address Zip Code': '83702-1234',
    'Transaction Date': '03/20/2026',
    'Transaction Amount': '$100.00',
    'Report Name': '2026 March Monthly',
    'Report Filed Date': '04/05/2026',
  }),
  // 5. Self contribution
  rowOf({
    'Filing Entity ID': '201',
    'Registration Type': 'Candidate',
    'Transaction Id': 'TX-4',
    'Transaction Type': 'Contribution',
    'Transaction Sub Type': 'Itemized',
    'Contributor Type': 'Self',
    'Contributor First Name': 'Morgan',
    'Contributor Last Name': 'Cedar',
    'Contributor Address Zip Code': '83702',
    'Transaction Date': '03/22/2026',
    'Transaction Amount': '$300.00',
    'Report Name': '2026 March Monthly',
    'Report Filed Date': '04/05/2026',
  }),
  // 6. Unitemized empty contributor type -> UNCLASSIFIED
  rowOf({
    'Filing Entity ID': '201',
    'Registration Type': 'Candidate',
    'Transaction Id': 'TX-5',
    'Transaction Type': 'Contribution',
    'Transaction Sub Type': 'Unitemized',
    'Contributor Type': '',
    'Transaction Date': '03/25/2026',
    'Transaction Amount': '$45.00',
    'Report Name': '2026 March Monthly',
    'Report Filed Date': '04/05/2026',
  }),
  // 7. Person-shaped name misfiled under Company -> withheld unnamed, never sent to classifier
  rowOf({
    'Filing Entity ID': '202',
    'Registration Type': 'Candidate',
    'Transaction Id': 'TX-6',
    'Transaction Type': 'Contribution',
    'Transaction Sub Type': 'Itemized',
    'Contributor Type': 'Company',
    'Contributor Company Name': 'Rivera, Alex',
    'Transaction Date': '04/01/2026',
    'Transaction Amount': '$150.00',
    'Report Name': '2026 April Monthly',
    'Report Filed Date': '05/05/2026',
  }),
  // 8. Loan Received -> dropped as loan
  rowOf({
    'Filing Entity ID': '202',
    'Registration Type': 'Candidate',
    'Transaction Id': 'TX-7',
    'Transaction Type': 'Loan Received',
    'Transaction Sub Type': '',
    'Contributor Type': 'Self',
    'Transaction Date': '04/02/2026',
    'Transaction Amount': '$1,000.00',
    'Report Name': '2026 April Monthly',
    'Report Filed Date': '05/05/2026',
  }),
  // 9. Return Contribution -> dropped as refund
  rowOf({
    'Filing Entity ID': '202',
    'Registration Type': 'Candidate',
    'Transaction Id': 'TX-8',
    'Transaction Type': 'Return Contribution',
    'Transaction Sub Type': 'Itemized',
    'Contributor Type': 'Person',
    'Transaction Date': '04/03/2026',
    'Transaction Amount': '$50.00',
    'Report Name': '2026 April Monthly',
    'Report Filed Date': '05/05/2026',
  }),
  // 10. Interest subtype -> dropped as interest
  rowOf({
    'Filing Entity ID': '202',
    'Registration Type': 'Candidate',
    'Transaction Id': 'TX-9',
    'Transaction Type': 'Contribution',
    'Transaction Sub Type': 'Interest',
    'Contributor Type': 'Company',
    'Transaction Date': '04/04/2026',
    'Transaction Amount': '$10.00',
    'Report Name': '2026 April Monthly',
    'Report Filed Date': '05/05/2026',
  }),
  // 11. Transfer subtype -> dropped as transfer
  rowOf({
    'Filing Entity ID': '202',
    'Registration Type': 'Candidate',
    'Transaction Id': 'TX-10',
    'Transaction Type': 'Contribution',
    'Transaction Sub Type': 'Transfer In',
    'Contributor Type': 'Political Committee',
    'Transaction Date': '04/05/2026',
    'Transaction Amount': '$500.00',
    'Report Name': '2026 April Monthly',
    'Report Filed Date': '05/05/2026',
  }),
  // 12. Uncovered filer (Mayor) -> dropped as filer_not_covered
  rowOf({
    'Filing Entity ID': '204',
    'Registration Type': 'Candidate',
    'Transaction Id': 'TX-11',
    'Transaction Type': 'Contribution',
    'Transaction Sub Type': 'Itemized',
    'Contributor Type': 'Company',
    'Contributor Company Name': 'City Contractors Inc',
    'Transaction Date': '04/06/2026',
    'Transaction Amount': '$250.00',
    'Report Name': '2026 April Monthly',
    'Report Filed Date': '05/05/2026',
  }),
];

function clearedSource(): SourceEntry {
  return SourceEntrySchema.parse({
    id: ID_DATASET_ID,
    kind: 'dataset',
    name: 'Idaho Sunshine fixture',
    publisher: 'Idaho Secretary of State',
    url: ID_DOWNLOADS_PAGE,
    terms_url: ID_DOWNLOADS_PAGE,
    terms_read_on: TODAY,
    basis: 'Public campaign finance records.',
    licence_spdx: null,
    attribution: 'Idaho Secretary of State',
    robots_checked_on: TODAY,
    ci_status: 'unknown',
    state: 'ID',
    notes: 'Synthetic fixture.',
    hosts: ['sunshine.voteidaho.gov', 'api-sunshine.voteidaho.gov'],
    fields: [...CSV_HEADER],
  });
}

type RouteHandler = (req: FetchRequest) => Buffer | Exclude<StreamResult, { kind: 'streamed' }>;

function makeFetcher(
  handlers: ReadonlyMap<string, RouteHandler>,
): Fetcher & { calls: FetchRequest[] } {
  const calls: FetchRequest[] = [];
  return {
    calls,
    fetch: () => Promise.reject(new Error('unexpected fetch')),
    download: () => Promise.reject(new Error('unexpected download')),
    async stream(
      req: FetchRequest,
      consume: (body: Readable, meta: StreamMeta) => Promise<'done' | 'abort'>,
    ): Promise<StreamResult> {
      calls.push(req);
      const handler = handlers.get(req.url);
      if (handler === undefined) {
        return { kind: 'error', status: 404, reason: 'http_status' };
      }
      const res = handler(req);
      if (!Buffer.isBuffer(res)) {
        return res;
      }
      const decision = await consume(Readable.from([res]), {
        status: 200,
        contentType: 'application/octet-stream',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: res.length,
      });
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status: 200,
        bytes: res.length,
        aborted: decision === 'abort',
      };
    },
  };
}

function defaultRoutes(csvBytes: Buffer = makeCsv(SYNTHETIC_ROWS)): Map<string, RouteHandler> {
  return new Map<string, RouteHandler>([
    [
      ID_CANDIDATES_URL,
      () =>
        Buffer.from(
          JSON.stringify({
            data: { items: SYNTHETIC_CANDIDATES, totalItems: SYNTHETIC_CANDIDATES.length },
            succeeded: true,
          }),
        ),
    ],
    [
      ID_DOWNLOAD_LIST_URL,
      () =>
        Buffer.from(
          JSON.stringify({
            data: {
              items: [{ transactionTypeCode: 'TCON', year: '2016,2026,2027' }],
              totalItems: 1,
            },
            succeeded: true,
          }),
        ),
    ],
    [ID_EXPORT_URL, () => csvBytes],
  ]);
}

function runCtx(fetcher: Fetcher): RunContext {
  return fixtureContext({ now: NOW, fetcher, bucket: createMemoryBucket() });
}

async function collect<T>(iter: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of iter) out.push(item);
  return out;
}

describe('id-sos pure helpers', () => {
  it('parses dates, currency amounts, ZIP codes, and capped contribution years', () => {
    expect(parseIdDate('06/24/2026')).toBe('2026-06-24');
    expect(parseIdDate('2026-06-24T00:00:00')).toBe('2026-06-24');
    expect(parseIdDate('02/30/2026')).toBeNull();
    expect(cleanAmount('$15,000.00')).toBe('15000.00');
    expect(cleanAmount('($25.50)')).toBe('-25.50');
    expect(zipOf('83702-1234')).toBe('83702');
    expect(idContributionYears('2015,2020,2026,2027', TODAY)).toEqual([2020, 2026]);
  });

  it('extracts covered state legislative and statewide filers and skips local or incomplete rows', () => {
    const [rep, , , gov, mayor, missingDist] = SYNTHETIC_CANDIDATES;
    expect(idFilerOf(rep ?? {})).toEqual<StateFiler>({
      filerId: '201',
      officeText: 'State Representative',
      district: '16',
      candidateName: 'Cedar, Morgan',
      electionYear: null,
    });
    expect(idFilerOf(gov ?? {})).toEqual<StateFiler>({
      filerId: '203',
      officeText: 'Governor',
      district: null,
      candidateName: 'Spruce, Taylor',
      electionYear: null,
    });
    expect(idFilerOf(mayor ?? {})).toBeNull();
    expect(idFilerOf(missingDist ?? {})).toBeNull();
  });
});

describe('id-sos adapter end-to-end on synthetic fixtures', () => {
  it('supersedes earlier transaction filings, keeps in-kind, drops loans/refunds/interest/transfers, and protects PII', async () => {
    const fetcher = makeFetcher(defaultRoutes());
    const classifier = recordingClassifier({
      'Gem State Timber LLC': 'forestry',
    });
    const deps: IdAdapterDeps = {
      sources: () => Promise.resolve([clearedSource()]),
      classifier,
    };
    const adapter = makeIdSosAdapter(deps);
    const ctx = runCtx(fetcher);

    const filers = await collect(adapter.filers(ctx));
    expect(filers.map((f) => f.filerId)).toEqual(['201', '202', '203']);

    const window2026: StateWindow = {
      rule: 'two_year_dated',
      cycle: 2026,
      from: '2025-01-01',
      to: '2026-12-31',
      chamber: null,
      filerIds: ['201', '202'],
    };
    const rows = await collect(adapter.contributions(ctx, window2026));
    // Reuses cached single-pass index for subsequent window reads.
    expect(
      await collect(
        adapter.contributions(ctx, {
          ...window2026,
          cycle: 2024,
          from: '2023-01-01',
          to: '2024-12-31',
        }),
      ),
    ).toEqual([]);
    expect(fetcher.calls.length).toBe(3);

    const byFiler = (id: string): StateContributionRow[] => rows.filter((r) => r.filerId === id);
    expect(byFiler('201')).toEqual([
      {
        filerId: '201',
        reportId: '2026-04-20 2026 March Monthly Amended',
        date: '2026-03-10',
        amountCents: 75_000,
        contributorClass: 'Company',
        organisationName: 'Gem State Timber LLC',
        industryKey: 'forestry',
        contributorsCapped: null,
      },
      {
        filerId: '201',
        reportId: '2026-03-16 48-Hour Notice',
        date: '2026-03-15',
        amountCents: 20_000,
        contributorClass: 'Central Committee',
        organisationName: 'Boise Valley Central Committee',
        industryKey: null,
        contributorsCapped: null,
      },
      {
        filerId: '201',
        reportId: '2026-04-05 2026 March Monthly',
        date: '2026-03-20',
        amountCents: 10_000,
        contributorClass: 'Person',
        organisationName: null,
        industryKey: null,
        contributorsCapped: 1,
      },
      {
        filerId: '201',
        reportId: '2026-04-05 2026 March Monthly',
        date: '2026-03-22',
        amountCents: 30_000,
        contributorClass: 'Self',
        organisationName: null,
        industryKey: null,
        contributorsCapped: 1,
      },
      {
        filerId: '201',
        reportId: '2026-04-05 2026 March Monthly',
        date: '2026-03-25',
        amountCents: 4_500,
        contributorClass: 'UNCLASSIFIED',
        organisationName: null,
        industryKey: null,
        contributorsCapped: null,
      },
    ]);

    // Person-shaped name misfiled under Company is unnamed and never classified.
    expect(byFiler('202')).toEqual([
      {
        filerId: '202',
        reportId: '2026-05-05 2026 April Monthly',
        date: '2026-04-01',
        amountCents: 15_000,
        contributorClass: 'Company',
        organisationName: null,
        industryKey: null,
        contributorsCapped: null,
      },
    ]);
    const orgCalls = classifier.texts.filter((c) => c.kind === 'organisation');
    expect(orgCalls.map((c) => c.name)).toEqual([
      'Gem State Timber LLC',
      'Gem State Timber LLC',
      'Boise Valley Central Committee',
    ]);

    const report = adapter.report();
    expect(report.duplicatesRemoved).toBe(1);
    expect(report.rowsRead).toBe(SYNTHETIC_ROWS.length);
    expect(report.rowsDropped).toEqual([
      { reason: 'entity_unnamed', count: 1 },
      { reason: 'filer_not_covered', count: 1 },
      { reason: 'interest', count: 1 },
      { reason: 'loan', count: 1 },
      { reason: 'refund', count: 1 },
      { reason: 'transfer', count: 1 },
    ]);
    expect(report.datasets[ID_DATASET_ID]).toEqual({
      edition: TODAY,
      downloaded_on: TODAY,
      source_url: ID_DOWNLOADS_PAGE,
    });
  });

  it('proposes office-checked links for legislative and statewide filers', async () => {
    const adapter = makeIdSosAdapter({ sources: () => Promise.resolve([clearedSource()]) });
    const filers = await collect(adapter.filers(runCtx(makeFetcher(defaultRoutes()))));
    const persons: StatePerson[] = [
      {
        personKey: 'openstates:id-house-16',
        role: 'officeholder',
        name: 'Morgan Cedar',
        firstName: 'Morgan',
        lastName: 'Cedar',
        officeKey: 'id-house-district-16',
        chamber: 'house',
        district: 16,
        raceKey: null,
        electionKey: null,
        electionYear: null,
      },
      {
        personKey: 'openstates:id-gov',
        role: 'officeholder',
        name: 'Taylor Spruce',
        firstName: 'Taylor',
        lastName: 'Spruce',
        officeKey: 'id-governor',
        chamber: null,
        district: null,
        officeTypeId: 'governor',
        raceKey: null,
        electionKey: null,
        electionYear: null,
      },
    ];
    const { proposals } = proposeLinks({
      persons,
      filers,
      profile: idSosProfile,
      rule: 'two_year_dated',
      today: TODAY,
      pairs: new Set(),
    });
    expect(
      proposals.some(
        (p) =>
          p.personKey === 'openstates:id-house-16' &&
          p.outcome === 'proposed' &&
          p.tier === 'chamber_district_family',
      ),
    ).toBe(true);
    expect(
      proposals.some(
        (p) =>
          p.personKey === 'openstates:id-gov' &&
          p.outcome === 'proposed' &&
          p.tier === 'office_full_name',
      ),
    ).toBe(true);
  });

  it('handles clearance failures, refusals, schema changes, export failures, and unsupported windows', async () => {
    const ctx = runCtx(makeFetcher(defaultRoutes()));
    await expect(
      collect(makeIdSosAdapter({ sources: () => Promise.resolve([]) }).filers(ctx)),
    ).rejects.toThrow(IdSourceNotCleared);
    await expect(
      collect(
        makeIdSosAdapter({
          sources: () => Promise.resolve([{ ...clearedSource(), forbidden: true }]),
        }).filers(ctx),
      ),
    ).rejects.toThrow(IdSourceNotCleared);

    const challenged = makeFetcher(
      new Map([[ID_CANDIDATES_URL, () => ({ kind: 'challenge' as const, status: 403 })]]),
    );
    await expect(
      collect(
        makeIdSosAdapter({ sources: () => Promise.resolve([clearedSource()]) }).filers(
          runCtx(challenged),
        ),
      ),
    ).rejects.toThrow(IdSourceRefused);

    const badCsv = Buffer.from('Filing Entity ID,Registration Type\r\n201,Candidate\r\n');
    await expect(
      collect(
        makeIdSosAdapter({ sources: () => Promise.resolve([clearedSource()]) }).filers(
          runCtx(makeFetcher(defaultRoutes(badCsv))),
        ),
      ),
    ).rejects.toThrow(IdFieldsChanged);

    const errFetcher = makeFetcher(
      new Map([
        [
          ID_CANDIDATES_URL,
          () => ({ kind: 'error' as const, status: null, reason: 'timeout' as const }),
        ],
      ]),
    );
    await expect(
      collect(
        makeIdSosAdapter({ sources: () => Promise.resolve([clearedSource()]) }).filers(
          runCtx(errFetcher),
        ),
      ),
    ).rejects.toThrow(IdExportFailed);

    const adapter = idSosEntry.create(recordingClassifier());
    await expect(
      collect(
        adapter.contributions(ctx, {
          rule: 'latest_campaign',
          cycle: 2026,
          from: '2025-01-01',
          to: '2026-12-31',
          chamber: null,
          filerIds: ['201'],
        }),
      ),
    ).rejects.toThrow(IdSosError);

    expect(ID_CONTRIBUTION_COLUMNS.length).toBeGreaterThan(0);
    expect(ID_COUNT_COLUMNS.zip).toBe('Contributor Address Zip Code');
  });
});
