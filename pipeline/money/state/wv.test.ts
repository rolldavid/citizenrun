// Unit tests for the West Virginia campaign finance adapter (`wv-sos`) using synthetic fixtures.
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { SourceEntrySchema } from '../../lib/data-files.ts';
import type { SourceEntry } from '../../lib/data-files.ts';
import type { FetchRequest, Fetcher, StreamMeta, StreamResult } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  WV_CANDIDATES_URL,
  WV_CONTRIBUTION_COLUMNS,
  WV_COUNT_COLUMNS,
  WV_DATASET_ID,
  WV_DOWNLOAD_LIST_URL,
  WV_FILE_HOST,
  WV_HOME_PAGE,
  WV_PAGE_SIZE,
  WV_TEXT_COLUMNS,
  WvExportFailed,
  WvFieldsChanged,
  WvSosError,
  WvSourceNotCleared,
  WvSourceRefused,
  cleanAmount,
  makeWvSosAdapter,
  parseWvDate,
  wvContributionFiles,
  wvDownloadFileUrl,
  wvFilerOf,
  wvOrganisationNamed,
  wvSosEntry,
  wvSosProfile,
  zipOf,
} from '../../sources/states/wv-sos.ts';
import type { WvAdapterDeps, WvDownload } from '../../sources/states/wv-sos.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { StatePerson } from './inputs.ts';
import { proposeLinks } from './join.ts';
import { recordingClassifier } from './__fixtures__/zz-recording-classifier.ts';
import type { StateContributionRow, StateFiler, StateWindow } from './types.ts';

const NOW = new Date('2026-12-22T12:00:00.000Z');
const TODAY = '2026-12-22';

const CSV_HEADER = [
  'RegistrantID',
  'CommitteeName',
  'CandidateName',
  'TransactionType',
  'TransactionCategory',
  'TransactionDate',
  'TransactionAmount',
  'ContributorPayeeType',
  'ContributorPayeeName',
  'ContributorAddress',
  'EmployerName',
  'FiledDate',
] as const;

function csvLine(cells: readonly string[]): string {
  return cells.map((c) => (/[",\r\n]/u.test(c) ? `"${c.replace(/"/gu, '""')}"` : c)).join(',');
}

function makeCsv(rows: readonly (readonly string[])[]): Buffer {
  return Buffer.from(`${[CSV_HEADER, ...rows].map(csvLine).join('\r\n')}\r\n`, 'utf8');
}

const SYNTHETIC_CANDIDATES = [
  {
    entityId: '1010000001',
    candidateName: 'Alpha, Avery',
    office: 'House of Delegates',
    district: '12',
  },
  {
    entityId: '1010000002',
    candidateName: 'Bravo, Bailey',
    office: 'State Senator',
    district: 'District 4',
  },
  {
    entityId: '1010000003',
    candidateName: 'Charlie, Casey',
    office: 'Governor',
    district: null,
  },
  {
    entityId: '1010000004',
    candidateName: 'Delta, Devon',
    office: 'Justice of the Supreme Court of Appeals 2018',
    district: null,
  },
  {
    entityId: '1010000005',
    candidateName: 'Echo, Ellis',
    office: 'County Commission',
    district: '1',
  },
  {
    entityId: '1010000006',
    candidateName: 'Foxtrot, Finley',
    office: 'State Senator',
    district: null,
  },
];

const SYNTHETIC_DOWNLOADS = [
  { id: 2016, dataType: 'Contributions', year: '2016' },
  { id: 2026, dataType: 'Contributions', year: '2026' },
  { id: 2027, dataType: 'Contributions', year: '2027' },
  { id: 9026, dataType: 'Expenditures', year: '2026' },
];

const SYNTHETIC_FILE_URL = `https://${WV_FILE_HOST}/prd/CFDataDownload/Contributions_2026_synthetic.csv`;

const SYNTHETIC_ROWS: readonly (readonly string[])[] = [
  // 1. Organisation monetary contribution
  [
    '1010000001',
    'Alpha for House',
    'Avery Alpha',
    'Contributions',
    'Monetary',
    '2026-03-10',
    '500.0000',
    'Business or Organization',
    'Appalachian Builders Association',
    '100 Main St, Charleston, WV 25301',
    '',
    '2026-04-01',
  ],
  // 2. Duplicate exact repeat on a later filing report (deduped)
  [
    '1010000001',
    'Alpha for House',
    'Avery Alpha',
    'Contributions',
    'Monetary',
    '2026-03-10',
    '500.0000',
    'Business or Organization',
    'Appalachian Builders Association',
    '100 Main St, Charleston, WV 25301',
    '',
    '2026-05-01',
  ],
  // 3. In-kind party committee contribution (kept)
  [
    '1010000001',
    'Alpha for House',
    'Avery Alpha',
    'Contributions',
    'In-Kind',
    '2026-03-15',
    '250.5000',
    'Political Party Committee / Caucus Campaign Committee',
    'Mountain State Party Committee',
    '200 Capitol St, Charleston, WV 25301',
    '',
    '2026-04-01',
  ],
  // 4. Individual monetary contribution (hashed & classified, never named)
  [
    '1010000001',
    'Alpha for House',
    'Avery Alpha',
    'Contributions',
    'Monetary',
    '2026-03-20',
    '100.0000',
    'Individual',
    'Donor One',
    '10 Oak Ln, Testville, WV 25301',
    'River Hospital',
    '2026-04-01',
  ],
  // 5. Second individual monetary contribution (same employer, distinct hash)
  [
    '1010000001',
    'Alpha for House',
    'Avery Alpha',
    'Contributions',
    'Monetary',
    '2026-03-21',
    '75.0000',
    'Individual',
    'Donor Two',
    '20 Pine Rd, Testville, WV 25302',
    'River Hospital',
    '2026-04-01',
  ],
  // 6. Self contribution
  [
    '1010000001',
    'Alpha for House',
    'Avery Alpha',
    'Contributions',
    'Monetary',
    '2026-03-22',
    '300.0000',
    'Self',
    'Avery Alpha',
    '30 Elm Ave, Testville, WV 25301',
    '',
    '2026-04-01',
  ],
  // 7. Person-shaped name misfiled under Business or Organization (kept unnamed, never classified)
  [
    '1010000002',
    'Bravo for Senate',
    'Bailey Bravo',
    'Contributions',
    'Monetary',
    '2026-04-05',
    '200.0000',
    'Business or Organization',
    'Smith, Jordan',
    '40 Cedar St, Testville, WV 25303',
    '',
    '2026-05-01',
  ],
  // 8. State Candidate contributor (class kept, name withheld)
  [
    '1010000002',
    'Bravo for Senate',
    'Bailey Bravo',
    'Contributions',
    'Monetary',
    '2026-04-06',
    '150.0000',
    'State Candidate',
    'Other Candidate Committee',
    '50 Birch St, Testville, WV 25304',
    '',
    '2026-05-01',
  ],
  // 9. Transfer of excess funds (dropped as transfer)
  [
    '1010000002',
    'Bravo for Senate',
    'Bailey Bravo',
    'Contributions',
    'Receipt of Transfer of Excess Funds',
    '2026-04-07',
    '1000.0000',
    'State Political Action Committee',
    'Valley PAC',
    '60 Maple St, Testville, WV 25305',
    '',
    '2026-05-01',
  ],
  // 10. Return (dropped as refund)
  [
    '1010000002',
    'Bravo for Senate',
    'Bailey Bravo',
    'Contributions',
    'Return',
    '2026-04-08',
    '50.0000',
    'Individual',
    'Donor Three',
    '70 Ash St, Testville, WV 25306',
    '',
    '2026-05-01',
  ],
  // 11. Other income (dropped as other_income)
  [
    '1010000003',
    'Charlie for Governor',
    'Casey Charlie',
    'Contributions',
    'Other Income',
    '2026-04-09',
    '12.5000',
    'Business or Organization',
    'State Bank',
    '80 Bank Plaza, Testville, WV 25307',
    '',
    '2026-05-01',
  ],
  // 12. Uncovered registrant (County Commission — dropped as filer_not_covered)
  [
    '1010000005',
    'Echo for County',
    'Ellis Echo',
    'Contributions',
    'Monetary',
    '2026-04-10',
    '400.0000',
    'Business or Organization',
    'County Builders Inc',
    '90 Hill Rd, Testville, WV 25308',
    '',
    '2026-05-01',
  ],
  // 13. Unclassified empty contributor type (counted in total only)
  [
    '1010000003',
    'Charlie for Governor',
    'Casey Charlie',
    'Contributions',
    'Monetary',
    '2026-04-11',
    '25.0000',
    '',
    '',
    '',
    '',
    '2026-05-01',
  ],
];

function clearedSource(fields: readonly string[] = [...CSV_HEADER]): SourceEntry {
  return SourceEntrySchema.parse({
    id: WV_DATASET_ID,
    kind: 'dataset',
    name: 'West Virginia CFRS fixture',
    publisher: 'West Virginia Secretary of State',
    url: WV_HOME_PAGE,
    terms_url: WV_HOME_PAGE,
    terms_read_on: TODAY,
    basis: 'Public campaign finance records.',
    licence_spdx: null,
    attribution: 'West Virginia Secretary of State',
    robots_checked_on: TODAY,
    ci_status: 'unknown',
    state: 'WV',
    notes: 'Synthetic fixture.',
    hosts: ['cfrs.wvsos.gov', WV_FILE_HOST],
    fields: [...fields],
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
      WV_CANDIDATES_URL,
      () =>
        Buffer.from(
          JSON.stringify({
            responseData: { totalRecords: SYNTHETIC_CANDIDATES.length, data: SYNTHETIC_CANDIDATES },
          }),
        ),
    ],
    [
      WV_DOWNLOAD_LIST_URL,
      () =>
        Buffer.from(
          JSON.stringify({
            responseData: { totalRecords: SYNTHETIC_DOWNLOADS.length, data: SYNTHETIC_DOWNLOADS },
          }),
        ),
    ],
    [
      wvDownloadFileUrl(2026),
      () => Buffer.from(JSON.stringify({ responseData: { fileUrl: SYNTHETIC_FILE_URL } })),
    ],
    [SYNTHETIC_FILE_URL, () => csvBytes],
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

describe('wv-sos pure helpers', () => {
  it('parses ISO dates, amounts, and ZIP codes', () => {
    expect(parseWvDate('2026-03-13')).toBe('2026-03-13');
    expect(parseWvDate('2026-03-13T12:00:00')).toBe('2026-03-13');
    expect(parseWvDate('2026-02-30')).toBeNull();
    expect(parseWvDate('03/13/2026')).toBeNull();
    expect(cleanAmount('1,250.5000')).toBe('1250.50');
    expect(cleanAmount('150.0000')).toBe('150.00');
    expect(zipOf('10 Oak Ln, Testville, WV 25301-1234')).toBe('25301');
    expect(zipOf('no zip here')).toBeNull();
  });

  it('caps contribution download files at today and picks the latest id per year', () => {
    const listed: WvDownload[] = [
      { id: 1, dataType: 'Contributions', year: 2016 },
      { id: 2, dataType: 'Contributions', year: 2017 },
      { id: 3, dataType: 'Contributions', year: 2024 },
      { id: 5, dataType: 'Contributions', year: 2024 },
      { id: 6, dataType: 'Contributions', year: 2026 },
      { id: 7, dataType: 'Contributions', year: 2027 },
      { id: 8, dataType: 'Expenditures', year: 2026 },
    ];
    expect(wvContributionFiles(listed, TODAY)).toEqual([
      { id: 2, dataType: 'Contributions', year: 2017 },
      { id: 5, dataType: 'Contributions', year: 2024 },
      { id: 6, dataType: 'Contributions', year: 2026 },
    ]);
  });

  it('extracts covered filers with office and district and rejects uncovered or incomplete records', () => {
    const [house, senate, gov, justice, county, missingDist] = SYNTHETIC_CANDIDATES;
    expect(wvFilerOf(house ?? {})).toEqual<StateFiler>({
      filerId: '1010000001',
      officeText: 'House of Delegates',
      district: '12',
      candidateName: 'Alpha, Avery',
      electionYear: null,
    });
    expect(wvFilerOf(senate ?? {})).toEqual<StateFiler>({
      filerId: '1010000002',
      officeText: 'State Senator',
      district: '4',
      candidateName: 'Bravo, Bailey',
      electionYear: null,
    });
    expect(wvFilerOf(gov ?? {})).toEqual<StateFiler>({
      filerId: '1010000003',
      officeText: 'Governor',
      district: null,
      candidateName: 'Charlie, Casey',
      electionYear: null,
    });
    expect(wvFilerOf(justice ?? {})).toEqual<StateFiler>({
      filerId: '1010000004',
      officeText: 'Justice of the Supreme Court of Appeals 2018',
      district: null,
      candidateName: 'Delta, Devon',
      electionYear: null,
    });
    expect(wvFilerOf(county ?? {})).toBeNull();
    expect(wvFilerOf(missingDist ?? {})).toBeNull();
  });

  it('withholds person-shaped names, personal contact strings, and State Candidate names', () => {
    expect(
      wvOrganisationNamed('Business or Organization', 'Appalachian Builders Association'),
    ).toBe(true);
    expect(wvOrganisationNamed('Business or Organization', 'Smith, Jordan')).toBe(false);
    expect(wvOrganisationNamed('Business or Organization', 'donor@example.test')).toBe(false);
    expect(wvOrganisationNamed('State Candidate', 'Other Candidate Committee')).toBe(false);
  });
});

describe('wv-sos adapter end-to-end on synthetic fixtures', () => {
  it('streams once per run, keeps in-kind, drops transfers/refunds/other income, hashes individuals, and dedupes repeats', async () => {
    const fetcher = makeFetcher(defaultRoutes());
    const classifier = recordingClassifier({
      'River Hospital': 'healthcare',
      'Appalachian Builders Association': 'construction',
    });
    const deps: WvAdapterDeps = {
      sources: () => Promise.resolve([clearedSource()]),
      classifier,
    };
    const adapter = makeWvSosAdapter(deps);
    const ctx = runCtx(fetcher);

    const filers = await collect(adapter.filers(ctx));
    expect(filers.map((f) => f.filerId)).toEqual([
      '1010000001',
      '1010000002',
      '1010000003',
      '1010000004',
    ]);

    const window2026: StateWindow = {
      rule: 'two_year_dated',
      cycle: 2026,
      from: '2025-01-01',
      to: '2026-12-31',
      chamber: null,
      filerIds: ['1010000001', '1010000002', '1010000003'],
    };
    const rows = await collect(adapter.contributions(ctx, window2026));
    // Calling a second window reuses the cached single-pass index without extra HTTP requests.
    const empty2024 = await collect(
      adapter.contributions(ctx, {
        ...window2026,
        cycle: 2024,
        from: '2023-01-01',
        to: '2024-12-31',
      }),
    );
    expect(empty2024).toEqual([]);
    expect(fetcher.calls.length).toBe(4);

    // Verify expected rows: 4 named (Builders once, Party In-Kind, unnamed person-shaped, unnamed State Candidate)
    // + 3 individual/self/unclassified sums.
    const byFiler = (id: string): StateContributionRow[] => rows.filter((r) => r.filerId === id);
    expect(byFiler('1010000001')).toEqual([
      {
        filerId: '1010000001',
        reportId: 'filed 2026-04-01',
        date: '2026-03-10',
        amountCents: 50_000,
        contributorClass: 'Business or Organization',
        organisationName: 'Appalachian Builders Association',
        industryKey: 'construction',
        contributorsCapped: null,
      },
      {
        filerId: '1010000001',
        reportId: 'filed 2026-04-01',
        date: '2026-03-15',
        amountCents: 25_050,
        contributorClass: 'Political Party Committee / Caucus Campaign Committee',
        organisationName: 'Mountain State Party Committee',
        industryKey: null,
        contributorsCapped: null,
      },
      {
        filerId: '1010000001',
        reportId: 'filed 2026-04-01',
        date: '2026-03-21',
        amountCents: 17_500,
        contributorClass: 'Individual',
        organisationName: null,
        industryKey: 'healthcare',
        contributorsCapped: 2,
      },
      {
        filerId: '1010000001',
        reportId: 'filed 2026-04-01',
        date: '2026-03-22',
        amountCents: 30_000,
        contributorClass: 'Self',
        organisationName: null,
        industryKey: null,
        contributorsCapped: 1,
      },
    ]);

    expect(byFiler('1010000002')).toEqual([
      {
        filerId: '1010000002',
        reportId: 'filed 2026-05-01',
        date: '2026-04-05',
        amountCents: 20_000,
        contributorClass: 'Business or Organization',
        organisationName: null,
        industryKey: null,
        contributorsCapped: null,
      },
      {
        filerId: '1010000002',
        reportId: 'filed 2026-05-01',
        date: '2026-04-06',
        amountCents: 15_000,
        contributorClass: 'State Candidate',
        organisationName: null,
        industryKey: null,
        contributorsCapped: null,
      },
    ]);

    expect(byFiler('1010000003')).toEqual([
      {
        filerId: '1010000003',
        reportId: 'filed 2026-05-01',
        date: '2026-04-11',
        amountCents: 2_500,
        contributorClass: 'UNCLASSIFIED',
        organisationName: null,
        industryKey: null,
        contributorsCapped: null,
      },
    ]);

    // Person-shaped names and State Candidate names were never sent to the organisation classifier.
    const orgCalls = classifier.texts.filter((c) => c.kind === 'organisation');
    expect(orgCalls.map((c) => c.name)).toEqual([
      'Appalachian Builders Association',
      'Appalachian Builders Association',
      'Mountain State Party Committee',
    ]);

    const report = adapter.report();
    expect(report.duplicatesRemoved).toBe(1);
    expect(report.rowsRead).toBe(SYNTHETIC_ROWS.length);
    expect(report.categoryCents).toEqual({ rule: 17_500, model: 0, none: 0 });
    expect(report.rowsDropped).toEqual([
      { reason: 'entity_unnamed', count: 2 },
      { reason: 'filer_not_covered', count: 1 },
      { reason: 'other_income', count: 1 },
      { reason: 'refund', count: 1 },
      { reason: 'transfer', count: 1 },
    ]);
    expect(report.datasets[WV_DATASET_ID]).toEqual({
      edition: TODAY,
      downloaded_on: TODAY,
      source_url: WV_HOME_PAGE,
    });
  });

  it('proposes office-checked links for legislative and statewide filers', async () => {
    const fetcher = makeFetcher(defaultRoutes());
    const adapter = makeWvSosAdapter({ sources: () => Promise.resolve([clearedSource()]) });
    const filers = await collect(adapter.filers(runCtx(fetcher)));
    const persons: StatePerson[] = [
      {
        personKey: 'openstates:wv-house-12',
        role: 'officeholder',
        name: 'Avery Alpha',
        firstName: 'Avery',
        lastName: 'Alpha',
        officeKey: 'wv-house-district-12',
        chamber: 'house',
        district: 12,
        raceKey: null,
        electionKey: null,
        electionYear: null,
      },
      {
        personKey: 'openstates:wv-gov',
        role: 'officeholder',
        name: 'Casey Charlie',
        firstName: 'Casey',
        lastName: 'Charlie',
        officeKey: 'wv-governor',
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
      profile: wvSosProfile,
      rule: 'two_year_dated',
      today: TODAY,
      pairs: new Set(),
    });
    expect(
      proposals.some(
        (p) =>
          p.personKey === 'openstates:wv-house-12' &&
          p.outcome === 'proposed' &&
          p.tier === 'chamber_district_family',
      ),
    ).toBe(true);
    expect(
      proposals.some(
        (p) =>
          p.personKey === 'openstates:wv-gov' &&
          p.outcome === 'proposed' &&
          p.tier === 'office_full_name',
      ),
    ).toBe(true);
  });

  it('handles clearance failures, refusals, host mismatch, missing columns, and unsupported windows', async () => {
    const ctx = runCtx(makeFetcher(defaultRoutes()));
    await expect(
      collect(makeWvSosAdapter({ sources: () => Promise.resolve([]) }).filers(ctx)),
    ).rejects.toThrow(WvSourceNotCleared);
    await expect(
      collect(
        makeWvSosAdapter({
          sources: () => Promise.resolve([{ ...clearedSource(), link_only: true }]),
        }).filers(ctx),
      ),
    ).rejects.toThrow(WvSourceNotCleared);

    const challenged = makeFetcher(
      new Map([[WV_CANDIDATES_URL, () => ({ kind: 'challenge' as const, status: 403 })]]),
    );
    await expect(
      collect(
        makeWvSosAdapter({ sources: () => Promise.resolve([clearedSource()]) }).filers(
          runCtx(challenged),
        ),
      ),
    ).rejects.toThrow(WvSourceRefused);

    const badHostRoutes = defaultRoutes();
    badHostRoutes.set(wvDownloadFileUrl(2026), () =>
      Buffer.from(JSON.stringify({ responseData: { fileUrl: 'https://evil.example/file.csv' } })),
    );
    await expect(
      collect(
        makeWvSosAdapter({ sources: () => Promise.resolve([clearedSource()]) }).filers(
          runCtx(makeFetcher(badHostRoutes)),
        ),
      ),
    ).rejects.toThrow(WvFieldsChanged);

    const badCsv = Buffer.from('RegistrantID,TransactionType\r\n1,Contributions\r\n');
    await expect(
      collect(
        makeWvSosAdapter({ sources: () => Promise.resolve([clearedSource()]) }).filers(
          runCtx(makeFetcher(defaultRoutes(badCsv))),
        ),
      ),
    ).rejects.toThrow(WvFieldsChanged);

    const errFetcher = makeFetcher(
      new Map([
        [
          WV_CANDIDATES_URL,
          () => ({ kind: 'error' as const, status: null, reason: 'timeout' as const }),
        ],
      ]),
    );
    await expect(
      collect(
        makeWvSosAdapter({ sources: () => Promise.resolve([clearedSource()]) }).filers(
          runCtx(errFetcher),
        ),
      ),
    ).rejects.toThrow(WvExportFailed);

    const adapter = wvSosEntry.create(recordingClassifier());
    await expect(
      collect(
        adapter.contributions(ctx, {
          rule: 'latest_campaign',
          cycle: 2026,
          from: '2025-01-01',
          to: '2026-12-31',
          chamber: null,
          filerIds: ['1010000001'],
        }),
      ),
    ).rejects.toThrow(WvSosError);

    expect(WV_CONTRIBUTION_COLUMNS.length).toBeGreaterThan(0);
    expect(WV_TEXT_COLUMNS.employer).toBe('EmployerName');
    expect(WV_COUNT_COLUMNS.address).toBe('ContributorAddress');
  });

  it('requests 5000-row pages and deduplicates overlapping server pages by distinct entityId', async () => {
    expect(WV_PAGE_SIZE).toBe(5000);
    const seenRequests: { pageNumber: number; pageSize: number }[] = [];
    const routes = defaultRoutes();
    routes.set(WV_CANDIDATES_URL, (req) => {
      const body = JSON.parse(new TextDecoder().decode(req.body)) as {
        pageNumber: number;
        pageSize: number;
      };
      seenRequests.push(body);
      if (body.pageNumber === 1) {
        return Buffer.from(
          JSON.stringify({
            responseData: {
              totalRecords: 3,
              data: [SYNTHETIC_CANDIDATES[0], SYNTHETIC_CANDIDATES[1]],
            },
          }),
        );
      }
      // Page 2 overlaps with page 1 on entityId 1010000002 and adds 1010000003.
      return Buffer.from(
        JSON.stringify({
          responseData: {
            totalRecords: 3,
            data: [SYNTHETIC_CANDIDATES[1], SYNTHETIC_CANDIDATES[2]],
          },
        }),
      );
    });

    const fetcher = makeFetcher(routes);
    const adapter = makeWvSosAdapter({ sources: () => Promise.resolve([clearedSource()]) });
    const filers = await collect(adapter.filers(runCtx(fetcher)));

    expect(seenRequests).toEqual([
      { pageNumber: 1, pageSize: 5000 },
      { pageNumber: 2, pageSize: 5000 },
    ]);
    expect(filers.map((f) => f.filerId)).toEqual(['1010000001', '1010000002', '1010000003']);
  });
});
