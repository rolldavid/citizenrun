// Unit tests for the Georgia PeachFile campaign finance adapter (`ga-ethics`) using synthetic
// fixtures with zero real personal data.
import { Readable } from 'node:stream';
import { createLogger } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { SourceEntrySchema } from '../../lib/data-files.ts';
import type { SourceEntry } from '../../lib/data-files.ts';
import type { FetchRequest, FetchResult, Fetcher, StreamResult } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  GA_CANDIDATES_URL,
  GA_CANDIDATE_REGISTRATION_TYPE,
  GA_CONTRIBUTION_COLUMNS,
  GA_COUNT_COLUMNS,
  GA_DATASET_ID,
  GA_DOWNLOAD_LIST_URL,
  GA_EXPORT_URL,
  GA_HOME_PAGE,
  GA_OFFICES,
  GA_TEXT_COLUMNS,
  GA_UNCLASSIFIED,
  GaEthicsError,
  GaFieldsChanged,
  GaSourceNotCleared,
  GaSourceRefused,
  cleanAmount,
  gaContributionYears,
  gaEthicsEntry,
  gaEthicsProfile,
  gaFilerOf,
  gaOrganisationNamed,
  isOwnCandidateCommitteeTransfer,
  makeGaEthicsAdapter,
  parseGaDate,
  zipOf,
} from '../../sources/states/ga-ethics.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { recordingClassifier } from './__fixtures__/zz-recording-classifier.ts';
import { STATE_SCOPE_STATEWIDE_TYPES } from './inputs.ts';
import type { StateContributionRow, StateFiler, StateWindow } from './types.ts';

const NOW = new Date('2026-12-23T12:00:00.000Z');
const TODAY = '2026-12-23';

const ALL_HEADERS = [
  ...GA_CONTRIBUTION_COLUMNS,
  GA_COUNT_COLUMNS.zip,
  GA_TEXT_COLUMNS.employer,
  GA_TEXT_COLUMNS.occupation,
];

function csvCell(value: string): string {
  return /[",\r\n]/u.test(value) ? `"${value.replace(/"/gu, '""')}"` : value;
}

function encodeCsv(headers: readonly string[], rows: readonly Record<string, string>[]): Buffer {
  const lines = [headers.join(',')];
  for (const row of rows) {
    lines.push(headers.map((col) => csvCell(row[col] ?? '')).join(','));
  }
  return Buffer.from(`${lines.join('\r\n')}\r\n`, 'utf8');
}

function baseRow(overrides: Partial<Record<string, string>> = {}): Record<string, string> {
  return {
    'Filing Entity ID': '1001',
    'Filing Entity Name': 'Friends of Alpha Candidate',
    'Registration Type': GA_CANDIDATE_REGISTRATION_TYPE,
    'Transaction Id': '5001',
    'Transaction Type': 'Contribution',
    'Transaction Sub Type': 'Itemized Contribution',
    'Contributor Type': 'Individual',
    'Contributor Last Name': 'DonorOne',
    'Contributor First Name': 'Alex',
    'Contributor Address Zip Code': '="30301"',
    'Contributor/Person Responsible for Loan Employer': 'Peach State Clinic',
    'Contributor/Person Responsible for Loan Occupation': 'Nurse',
    'Transaction Date': '05/15/2026',
    'Transaction Amount': '$250.00',
    Amended: 'N',
    'Disclosure Report Name': '2026 June 30 CCDR',
    'Report Filed Date': '07/02/2026',
    ...overrides,
  };
}

const FIXTURE_CANDIDATES = {
  data: {
    items: [
      {
        filerEntityId: 1001,
        filerName: 'Candidate, Alpha',
        candidateFirstName: 'Alpha',
        candidateLastName: 'Candidate',
        office: 'State Representative',
        districtName: '42',
      },
      {
        filerEntityId: 1002,
        filerName: 'Senator, Beta',
        candidateFirstName: 'Beta',
        candidateLastName: 'Senator',
        office: 'State Senator',
        districtName: '14',
      },
      {
        filerEntityId: 1003,
        filerName: 'Exec, Gamma',
        candidateFirstName: 'Gamma',
        candidateLastName: 'Exec',
        office: 'Governor',
        districtName: null,
      },
      {
        filerEntityId: 1004,
        filerName: 'Local, Delta',
        candidateFirstName: 'Delta',
        candidateLastName: 'Local',
        office: 'City Councilperson',
        districtName: '3',
      },
    ],
    totalItems: 4,
  },
};

const FIXTURE_DOWNLOADS = {
  data: {
    items: [
      {
        dataType: 'Contributions, Loans and Interest Earned',
        year: '2025,2026,2027,2028',
        transactionTypeCode: 'TCON',
      },
      {
        dataType: 'Expenditures and Independent Expenditures',
        year: '2026',
        transactionTypeCode: 'TEXP',
      },
    ],
    totalItems: 2,
  },
};

type Asked = { readonly url: string; readonly method: string; readonly body: string | null };

function fakeFetcher(options: {
  candidates?: unknown;
  downloads?: unknown;
  csvByYear?: Readonly<Record<string, Buffer>>;
  streamOverride?: (req: FetchRequest) => StreamResult | null;
}): Fetcher & { readonly asked: Asked[] } {
  const asked: Asked[] = [];
  const refuse = (): Promise<FetchResult> => Promise.reject(new Error('unexpected fetch/download'));
  return {
    asked,
    fetch: refuse,
    download: refuse,
    async stream(req, consume): Promise<StreamResult> {
      const bodyStr = req.body === undefined ? null : Buffer.from(req.body).toString('utf8');
      asked.push({ url: req.url, method: req.method ?? 'GET', body: bodyStr });
      const forced = options.streamOverride?.(req) ?? null;
      if (forced !== null) return forced;

      let buf: Buffer;
      if (req.url === GA_CANDIDATES_URL) {
        buf = Buffer.from(JSON.stringify(options.candidates ?? FIXTURE_CANDIDATES), 'utf8');
      } else if (req.url === GA_DOWNLOAD_LIST_URL) {
        buf = Buffer.from(JSON.stringify(options.downloads ?? FIXTURE_DOWNLOADS), 'utf8');
      } else if (req.url === GA_EXPORT_URL) {
        const parsed = JSON.parse(bodyStr ?? '{}') as { FilingYear?: string };
        const yr = parsed.FilingYear ?? '';
        buf = options.csvByYear?.[yr] ?? encodeCsv(ALL_HEADERS, []);
      } else {
        throw new Error(`unexpected URL ${req.url}`);
      }
      await consume(Readable.from([buf]), {
        status: 200,
        contentType: 'text/csv',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: buf.length,
      });
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status: 200,
        bytes: buf.length,
        aborted: false,
      };
    },
  };
}

function sourceEntry(
  fields: readonly string[] | null,
  extra: Partial<Record<'forbidden' | 'link_only', boolean>> = {},
): SourceEntry {
  return SourceEntrySchema.parse({
    id: GA_DATASET_ID,
    kind: 'dataset',
    name: 'Fixture GA dataset',
    publisher: 'Fixture publisher',
    url: GA_HOME_PAGE,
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

function makeCtx(fetcher: Fetcher): RunContext {
  const log = createLogger({ service: 'pipeline', level: 'error', sink: () => undefined });
  return fixtureContext({ bucket: createMemoryBucket(), fetcher, now: NOW, log });
}

function window2026(filerIds: readonly string[]): StateWindow {
  return {
    rule: 'two_year_dated',
    cycle: 2026,
    from: '2025-01-01',
    to: '2026-12-31',
    chamber: null,
    filerIds: [...filerIds].sort(),
  };
}

async function collect<T>(iter: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of iter) out.push(item);
  return out;
}

describe('ga-ethics profile and pure helpers', () => {
  it('maps every covered statewide office to a valid statewide office type and uses strictly office-checked tiers', () => {
    expect(gaEthicsProfile.tiers).toEqual([
      'chamber_district_family',
      'chamber_full_name',
      'office_full_name',
    ]);
    expect(gaEthicsProfile.tiers).not.toContain('full_name');
    for (const [office, info] of Object.entries(GA_OFFICES)) {
      if (info.officeType !== null) {
        expect(STATE_SCOPE_STATEWIDE_TYPES, office).toContain(info.officeType);
      }
    }
    expect(gaEthicsProfile.chamberOf('State Representative')).toBe('house');
    expect(gaEthicsProfile.chamberOf('State Senator')).toBe('senate');
    expect(gaEthicsProfile.statewideOfficeOf?.('Governor')).toBe('governor');
    expect(gaEthicsProfile.statewideOfficeOf?.('Public Service Commissioner')).toBe(
      'utility-commission',
    );
    expect(gaEthicsProfile.chamberOf('City Councilperson')).toBeNull();
    expect(gaEthicsProfile.reportUrl('1', '1001')).toBeNull();
  });

  it('parses amounts, dates, Excel-wrapped ZIP codes, and caps filing years at today (rule 2)', () => {
    expect(cleanAmount('$1,250.50')).toBe('1250.50');
    expect(cleanAmount('($40.00)')).toBe('-40.00');
    expect(parseGaDate('02/09/2026')).toBe('2026-02-09');
    expect(parseGaDate('2026-02-09T12:00:00')).toBe('2026-02-09');
    expect(parseGaDate('02/30/2026')).toBeNull();
    expect(zipOf('="30301"')).toBe('30301');
    expect(zipOf('30301-1234')).toBe('30301');
    expect(gaContributionYears(FIXTURE_DOWNLOADS.data.items, TODAY)).toEqual([2025, 2026]);
  });

  it('sets electionYear to null for all listed filers (rule 3) and guards person-shaped org names (rule 4)', () => {
    const filer = gaFilerOf(FIXTURE_CANDIDATES.data.items[0] as Record<string, unknown>);
    expect(filer).toEqual({
      filerId: '1001',
      officeText: 'State Representative',
      district: '42',
      candidateName: 'Candidate, Alpha',
      electionYear: null,
    });
    expect(
      gaOrganisationNamed(
        'Corporation / Business / Unregistered Committee',
        'Acme Energy LLC',
        null,
      ),
    ).toBe(true);
    expect(
      gaOrganisationNamed('Corporation / Business / Unregistered Committee', 'Smith', 'Jordan'),
    ).toBe(false);
    expect(
      gaOrganisationNamed('Corporation / Business / Unregistered Committee', 'Smith, Jordan', null),
    ).toBe(false);
    expect(
      gaOrganisationNamed(
        'Corporation / Business / Unregistered Committee',
        'donor@example.com',
        null,
      ),
    ).toBe(false);
    expect(gaOrganisationNamed('Candidate / Candidate Committee', 'Friends of Rival', null)).toBe(
      false,
    );
    expect(
      isOwnCandidateCommitteeTransfer(
        'Friends of Alpha Candidate',
        'Candidate, Alpha',
        'Committee to Elect Alpha Candidate',
      ),
    ).toBe(true);
  });
});

describe('ga-ethics adapter 9-rule contract', () => {
  it('enforces transfer drops, in-kind inclusion, single-pass reading, org name guard, column readability, and amendment deduplication', async () => {
    const rows2026 = [
      // Individual contribution (classified via employer/occupation)
      baseRow({
        'Transaction Id': '101',
        'Transaction Amount': '$200.00',
      }),
      // In-kind contribution (rule 5: kept in receipts)
      baseRow({
        'Transaction Id': '102',
        'Transaction Sub Type': 'In-Kind Contribution',
        'Contributor Type': 'Corporation / Business / Unregistered Committee',
        'Contributor Last Name': 'Peach State Builders Association',
        'Contributor First Name': '',
        'Transaction Amount': '$500.00',
      }),
      // Own-candidate committee transfer (rule 1: dropped as transfer)
      baseRow({
        'Transaction Id': '103',
        'Contributor Type': 'Candidate / Candidate Committee',
        'Contributor Last Name': 'Friends of Alpha Candidate',
        'Contributor First Name': '',
        'Transaction Amount': '$1,000.00',
      }),
      // Explicit transfer subtype and loan and interest and return (rule 1: dropped)
      baseRow({
        'Transaction Id': '104',
        'Transaction Sub Type': 'Transfer In',
        'Transaction Amount': '$400.00',
      }),
      baseRow({
        'Transaction Id': '105',
        'Transaction Type': 'Loan Received',
        'Transaction Amount': '$2,000.00',
      }),
      baseRow({
        'Transaction Id': '106',
        'Transaction Type': 'Interest Earned (Non-Investment Account)',
        'Transaction Amount': '$12.50',
      }),
      baseRow({
        'Transaction Id': '107',
        'Transaction Type': 'Return Contribution',
        'Transaction Amount': '$50.00',
      }),
      // Person-shaped name in org class with First Name set (rule 4: never sent to org classifier)
      baseRow({
        'Transaction Id': '108',
        'Contributor Type': 'Corporation / Business / Unregistered Committee',
        'Contributor Last Name': 'PersonName',
        'Contributor First Name': 'Pat',
        'Transaction Amount': '$300.00',
      }),
      // Amendment replacement (rule 9: keep only latest filing for Transaction Id 109)
      baseRow({
        'Transaction Id': '109',
        'Contributor Type': 'Non-Candidate Committee',
        'Contributor Last Name': 'Georgia Trades PAC',
        'Contributor First Name': '',
        'Transaction Amount': '$750.00',
        Amended: 'N',
        'Report Filed Date': '07/02/2026',
      }),
      baseRow({
        'Transaction Id': '109',
        'Contributor Type': 'Non-Candidate Committee',
        'Contributor Last Name': 'Georgia Trades PAC',
        'Contributor First Name': '',
        'Transaction Amount': '$900.00',
        Amended: 'Y',
        'Report Filed Date': '07/15/2026',
      }),
      // Unitemized contribution (unclassified total)
      baseRow({
        'Transaction Id': '110',
        'Transaction Sub Type': 'Unitemized Contribution',
        'Contributor Type': '',
        'Contributor Last Name': '',
        'Contributor First Name': '',
        'Transaction Amount': '$75.00',
      }),
      // Self contribution
      baseRow({
        'Transaction Id': '111',
        'Contributor Type': 'Self',
        'Contributor Last Name': 'Candidate',
        'Contributor First Name': 'Alpha',
        'Transaction Amount': '$600.00',
      }),
      // Non-covered local filer row
      baseRow({
        'Filing Entity ID': '1004',
        'Transaction Id': '112',
        'Transaction Amount': '$100.00',
      }),
    ];

    const fetcher = fakeFetcher({
      csvByYear: {
        '2025': encodeCsv(ALL_HEADERS, []),
        '2026': encodeCsv(ALL_HEADERS, rows2026),
      },
    });
    const rec = recordingClassifier();
    const adapter = makeGaEthicsAdapter({
      sources: () => Promise.resolve([sourceEntry(ALL_HEADERS)]),
      classifier: rec,
    });
    const ctx = makeCtx(fetcher);

    const filers: StateFiler[] = await collect(adapter.filers(ctx));
    expect(filers.map((f) => f.filerId)).toEqual(['1001', '1002', '1003']);
    expect(filers.every((f) => f.electionYear === null)).toBe(true);

    // Query contributions twice across two windows — export must only be read ONCE per run (rule 6)
    const rowsA: StateContributionRow[] = await collect(
      adapter.contributions(ctx, window2026(['1001'])),
    );
    const rowsB: StateContributionRow[] = await collect(
      adapter.contributions(ctx, window2026(['1001', '1002'])),
    );
    expect(rowsB).toEqual(rowsA);

    const exportCalls = fetcher.asked.filter((a) => a.url === GA_EXPORT_URL);
    expect(exportCalls).toHaveLength(2); // 2025 and 2026 only — 2027/2028 capped at today (rule 2)

    // Verify in-kind contribution counted (rule 5)
    const inKind = rowsA.find((r) => r.organisationName === 'Peach State Builders Association');
    expect(inKind?.amountCents).toBe(50_000);

    // Verify amendment kept latest $900 and dropped $750 (rule 9)
    const pacRows = rowsA.filter((r) => r.organisationName === 'Georgia Trades PAC');
    expect(pacRows).toHaveLength(1);
    expect(pacRows[0]?.amountCents).toBe(90_000);

    // Verify person-shaped org row was withheld and NEVER sent to org classifier (rule 4)
    const unnamedOrg = rowsA.find(
      (r) =>
        r.contributorClass === 'Corporation / Business / Unregistered Committee' &&
        r.organisationName === null,
    );
    expect(unnamedOrg?.amountCents).toBe(30_000);
    const orgInputs = rec.texts.filter((t) => t.kind === 'organisation');
    expect(orgInputs.every((t) => !/PersonName|Pat/u.test(t.name))).toBe(true);

    // Verify unitemized row is unclassified and self row is self
    expect(rowsA.find((r) => r.contributorClass === GA_UNCLASSIFIED)?.amountCents).toBe(7_500);
    expect(rowsA.find((r) => r.contributorClass === 'Self')?.amountCents).toBe(60_000);

    const report = adapter.report();
    expect(report.duplicatesRemoved).toBe(1);
    expect(report.rowsDropped).toContainEqual({ reason: 'transfer', count: 2 });
    expect(report.rowsDropped).toContainEqual({ reason: 'loan', count: 1 });
    expect(report.rowsDropped).toContainEqual({ reason: 'interest', count: 1 });
    expect(report.rowsDropped).toContainEqual({ reason: 'refund', count: 1 });
    expect(report.rowsDropped).toContainEqual({ reason: 'filer_not_covered', count: 1 });
    expect(report.datasets[GA_DATASET_ID]).toEqual({
      edition: TODAY,
      downloaded_on: TODAY,
      source_url: GA_HOME_PAGE,
    });
  });

  it('withholds employer/occupation classification when register does not record text columns (rule 7)', async () => {
    const fetcher = fakeFetcher({
      csvByYear: {
        '2025': encodeCsv(ALL_HEADERS, []),
        '2026': encodeCsv(ALL_HEADERS, [baseRow()]),
      },
    });
    const rec = recordingClassifier();
    const adapter = makeGaEthicsAdapter({
      sources: () => Promise.resolve([sourceEntry([...GA_CONTRIBUTION_COLUMNS])]),
      classifier: rec,
    });
    await collect(adapter.contributions(makeCtx(fetcher), window2026(['1001'])));
    const indivCall = rec.texts.find((t) => t.kind === 'individual');
    expect(indivCall).toEqual({ kind: 'individual', employer: null, occupation: null });
  });

  it('refuses forbidden/missing source entries, challenges, changed headers, and unsupported windows', async () => {
    const fetcher = fakeFetcher({});
    const ctx = makeCtx(fetcher);

    await expect(
      collect(makeGaEthicsAdapter({ sources: () => Promise.resolve([]) }).filers(ctx)),
    ).rejects.toThrow(GaSourceNotCleared);

    await expect(
      collect(
        makeGaEthicsAdapter({
          sources: () => Promise.resolve([sourceEntry(ALL_HEADERS, { link_only: true })]),
        }).filers(ctx),
      ),
    ).rejects.toThrow(GaSourceNotCleared);

    const challenged = fakeFetcher({
      streamOverride: () => ({ kind: 'challenge', status: 403 }),
    });
    await expect(
      collect(
        makeGaEthicsAdapter({ sources: () => Promise.resolve([sourceEntry(ALL_HEADERS)]) }).filers(
          makeCtx(challenged),
        ),
      ),
    ).rejects.toThrow(GaSourceRefused);

    const badHeader = fakeFetcher({
      csvByYear: {
        '2025': encodeCsv(['Filing Entity ID'], []),
        '2026': encodeCsv(['Filing Entity ID'], []),
      },
    });
    await expect(
      collect(
        makeGaEthicsAdapter({ sources: () => Promise.resolve([sourceEntry(ALL_HEADERS)]) }).filers(
          makeCtx(badHeader),
        ),
      ),
    ).rejects.toThrow(GaFieldsChanged);

    const adapter = gaEthicsEntry.create(recordingClassifier());
    await expect(
      collect(
        adapter.contributions(ctx, {
          rule: 'latest_campaign',
          cycle: 2026,
          from: '2025-01-01',
          to: '2026-12-31',
          chamber: null,
          filerIds: ['1001'],
        }),
      ),
    ).rejects.toThrow(GaEthicsError);
  });
});
