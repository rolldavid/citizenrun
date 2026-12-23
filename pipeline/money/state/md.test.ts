// Unit tests for the Maryland MDCRIS campaign finance adapter (`md-sbe`) using synthetic
// fixtures with zero real personal data.
import { Readable } from 'node:stream';
import { createLogger } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { SourceEntrySchema } from '../../lib/data-files.ts';
import type { SourceEntry } from '../../lib/data-files.ts';
import type { FetchRequest, FetchResult, Fetcher, StreamResult } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  MD_COMMITTEES_URL,
  MD_CONTRIBUTION_COLUMNS,
  MD_COUNT_COLUMNS,
  MD_DATASET_ID,
  MD_EXPORT_URL,
  MD_HOME_PAGE,
  MD_OFFICES,
  MD_UNCLASSIFIED,
  MD_YEARS_URL,
  MdFieldsChanged,
  MdSbeError,
  MdSourceNotCleared,
  MdSourceRefused,
  cleanAmount,
  isOwnCandidateCommitteeTransfer,
  makeMdSbeAdapter,
  mdFilerOf,
  mdFilingYears,
  mdOrganisationName,
  mdSbeEntry,
  mdSbeProfile,
  parseMdDate,
  zipOf,
} from '../../sources/states/md-sbe.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { recordingClassifier } from './__fixtures__/zz-recording-classifier.ts';
import { STATE_SCOPE_STATEWIDE_TYPES } from './inputs.ts';
import type { StateContributionRow, StateFiler, StateWindow } from './types.ts';

const NOW = new Date('2026-12-23T12:00:00.000Z');
const TODAY = '2026-12-23';

const ALL_HEADERS = [...MD_CONTRIBUTION_COLUMNS, MD_COUNT_COLUMNS.zip];

function csvCell(value: string): string {
  return /[",\r\n]/u.test(value) ? `"${value.replace(/"/gu, '""')}"` : value;
}

function encodeMdCsv(
  headers: readonly string[],
  rows: readonly Record<string, string>[],
  withBanner = true,
): Buffer {
  const lines: string[] = [];
  if (withBanner) {
    lines.push('Contributions and Loan Download as of 12/22/2026 01:02 AM,');
  }
  lines.push(headers.join(','));
  for (const row of rows) {
    lines.push(headers.map((col) => csvCell(row[col] ?? '')).join(','));
  }
  return Buffer.from(`${lines.join('\r\n')}\r\n`, 'utf8');
}

function baseRow(overrides: Partial<Record<string, string>> = {}): Record<string, string> {
  return {
    'Filing Entity Id': '2001',
    'Committee Name': 'Friends of Alpha Delegate',
    'Committee Type': 'Candidate',
    'Contributor Type': 'Individual',
    'Contributor Company Name': '',
    'Contributor Last Name': 'DonorOne',
    'Contributor First Name': 'Jamie',
    'Contributor ZipCode': '="21401"',
    'Transaction Type': 'Contribution',
    'Transaction Date': '06/10/2026',
    'Transaction Amount': '$150.00',
    'Coordinated In-Kind': 'False',
    'Report Name': '2026 Pre-Primary',
    ...overrides,
  };
}

const FIXTURE_COMMITTEES = {
  data: {
    items: [
      {
        filingEntityId: 2001,
        candidateName: 'DELEGATE, ALPHA',
        committeeName: 'Friends of Alpha Delegate',
        officeSought: 'House of Delegates',
      },
      {
        filingEntityId: 2002,
        candidateName: 'SENATOR, BETA',
        committeeName: 'Beta Senator for Senate',
        officeSought: 'State Senator',
      },
      {
        filingEntityId: 2003,
        candidateName: 'COMPTROLLER, GAMMA',
        committeeName: 'Gamma for Comptroller',
        officeSought: 'Comptroller',
      },
      {
        filingEntityId: 2004,
        candidateName: 'JUDGE, DELTA',
        committeeName: 'Delta for Circuit Judge',
        officeSought: 'Judge of the Circuit Court',
      },
    ],
    totalItems: 4,
  },
};

const FIXTURE_YEARS = {
  data: {
    filingYears: ['2028', '2027', '2026', '2025'],
  },
};

type Asked = { readonly url: string; readonly method: string; readonly body: string | null };

function fakeFetcher(options: {
  committees?: unknown;
  years?: unknown;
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
      if (req.url === MD_COMMITTEES_URL) {
        buf = Buffer.from(JSON.stringify(options.committees ?? FIXTURE_COMMITTEES), 'utf8');
      } else if (req.url === MD_YEARS_URL) {
        buf = Buffer.from(JSON.stringify(options.years ?? FIXTURE_YEARS), 'utf8');
      } else if (req.url === MD_EXPORT_URL) {
        const parsed = JSON.parse(bodyStr ?? '{}') as { FilingYear?: string };
        const yr = parsed.FilingYear ?? '';
        buf = options.csvByYear?.[yr] ?? encodeMdCsv(ALL_HEADERS, []);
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
    id: MD_DATASET_ID,
    kind: 'dataset',
    name: 'Fixture MD dataset',
    publisher: 'Fixture publisher',
    url: MD_HOME_PAGE,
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

describe('md-sbe profile and pure helpers', () => {
  it('maps every covered statewide office to a valid statewide office type and uses strictly office-checked tiers', () => {
    expect(mdSbeProfile.tiers).toEqual(['chamber_full_name', 'office_full_name']);
    expect(mdSbeProfile.tiers).not.toContain('full_name');
    for (const [office, info] of Object.entries(MD_OFFICES)) {
      if (info.officeType !== null) {
        expect(STATE_SCOPE_STATEWIDE_TYPES, office).toContain(info.officeType);
      }
    }
    expect(mdSbeProfile.chamberOf('House of Delegates')).toBe('house');
    expect(mdSbeProfile.chamberOf('State Senator')).toBe('senate');
    expect(mdSbeProfile.statewideOfficeOf?.('Comptroller')).toBe('state-treasurer');
    expect(mdSbeProfile.statewideOfficeOf?.('Governor/Lieutenant Governor')).toBe('governor');
    expect(mdSbeProfile.chamberOf('Judge of the Circuit Court')).toBeNull();
    expect(mdSbeProfile.reportUrl('1', '2001')).toBeNull();
  });

  it('parses amounts, dates, Excel-wrapped ZIP codes, and caps filing years at today (rule 2)', () => {
    expect(cleanAmount('$2,500.00')).toBe('2500.00');
    expect(cleanAmount('($15.25)')).toBe('-15.25');
    expect(parseMdDate('03/17/2026')).toBe('2026-03-17');
    expect(parseMdDate('02/29/2026')).toBeNull();
    expect(zipOf('="20613"')).toBe('20613');
    expect(mdFilingYears(JSON.stringify(FIXTURE_YEARS), TODAY)).toEqual([2025, 2026]);
  });

  it('sets electionYear to null (rule 3) and guards person-shaped org names (rule 4)', () => {
    const filer = mdFilerOf(FIXTURE_COMMITTEES.data.items[0] as Record<string, unknown>);
    expect(filer).toEqual({
      filerId: '2001',
      officeText: 'House of Delegates',
      district: null,
      candidateName: 'DELEGATE, ALPHA',
      electionYear: null,
    });
    expect(
      mdOrganisationName('Business/Group/Organization', 'Chesapeake Trades Council', null, null),
    ).toBe('Chesapeake Trades Council');
    expect(mdOrganisationName('Business/Group/Organization', null, 'Smith', 'Alex')).toBeNull();
    expect(mdOrganisationName('Business/Group/Organization', 'Smith, Alex', null, null)).toBeNull();
    expect(
      mdOrganisationName('Business/Group/Organization', 'user@example.com', null, null),
    ).toBeNull();
    expect(mdOrganisationName('Candidate Committee', 'Friends of Rival', null, null)).toBeNull();
    expect(
      isOwnCandidateCommitteeTransfer(
        'Friends of Alpha Delegate',
        'DELEGATE, ALPHA',
        'Citizens for Alpha Delegate',
      ),
    ).toBe(true);
  });
});

describe('md-sbe adapter 9-rule contract', () => {
  it('enforces transfer drops, in-kind inclusion, single-pass reading, org name guard, and repeat deduplication', async () => {
    const rows2026 = [
      // Individual contribution
      baseRow({ 'Transaction Amount': '$100.00' }),
      // Coordinated in-kind contribution (rule 5: counted in receipts)
      baseRow({
        'Contributor Type': 'Party Central Committee',
        'Contributor Company Name': 'Maryland Democratic State Central Committee',
        'Contributor Last Name': '',
        'Contributor First Name': '',
        'Coordinated In-Kind': 'True',
        'Transaction Amount': '$850.00',
      }),
      // Own-candidate committee transfer (rule 1: dropped as transfer)
      baseRow({
        'Contributor Type': 'Candidate Committee',
        'Contributor Company Name': 'Friends of Alpha Delegate',
        'Contributor Last Name': '',
        'Contributor First Name': '',
        'Transaction Amount': '$500.00',
      }),
      // Non-contribution receipts: loan, return, public funds, explicit transfer (rule 1)
      baseRow({ 'Transaction Type': 'Loan Received', 'Transaction Amount': '$1,000.00' }),
      baseRow({ 'Transaction Type': 'Return Contribution', 'Transaction Amount': '$50.00' }),
      baseRow({ 'Transaction Type': 'Public Funds Received', 'Transaction Amount': '$5,000.00' }),
      baseRow({ 'Transaction Type': 'Transfer In', 'Transaction Amount': '$300.00' }),
      // Person-shaped name in org class (rule 4: never sent to org classifier)
      baseRow({
        'Contributor Type': 'Business/Group/Organization',
        'Contributor Company Name': '',
        'Contributor Last Name': 'PersonName',
        'Contributor First Name': 'Taylor',
        'Transaction Amount': '$250.00',
      }),
      // Exact repeat across two reports (rule 9: deduplicated, latest report kept)
      baseRow({
        'Contributor Type': 'Political Action Committee',
        'Contributor Company Name': 'Bay Health PAC',
        'Contributor Last Name': '',
        'Contributor First Name': '',
        'Transaction Date': '04/05/2026',
        'Transaction Amount': '$400.00',
        'Report Name': '2026 April Report',
      }),
      baseRow({
        'Contributor Type': 'Political Action Committee',
        'Contributor Company Name': 'Bay Health PAC',
        'Contributor Last Name': '',
        'Contributor First Name': '',
        'Transaction Date': '04/05/2026',
        'Transaction Amount': '$400.00',
        'Report Name': '2026 Amended April Report',
      }),
      // Untyped contribution (unclassified)
      baseRow({
        'Contributor Type': '',
        'Contributor Last Name': '',
        'Contributor First Name': '',
        'Transaction Amount': '$45.00',
      }),
      // Non-covered circuit judge filer
      baseRow({ 'Filing Entity Id': '2004', 'Transaction Amount': '$99.00' }),
    ];

    const fetcher = fakeFetcher({
      csvByYear: {
        '2025': encodeMdCsv(ALL_HEADERS, []),
        '2026': encodeMdCsv(ALL_HEADERS, rows2026),
      },
    });
    const rec = recordingClassifier();
    const adapter = makeMdSbeAdapter({
      sources: () => Promise.resolve([sourceEntry(ALL_HEADERS)]),
      classifier: rec,
    });
    const ctx = makeCtx(fetcher);

    const filers: StateFiler[] = await collect(adapter.filers(ctx));
    expect(filers.map((f) => f.filerId)).toEqual(['2001', '2002', '2003']);
    expect(filers.every((f) => f.electionYear === null)).toBe(true);

    // Query contributions twice — export must only be streamed ONCE per run (rule 6)
    const rowsA: StateContributionRow[] = await collect(
      adapter.contributions(ctx, window2026(['2001'])),
    );
    const rowsB: StateContributionRow[] = await collect(
      adapter.contributions(ctx, window2026(['2001', '2002'])),
    );
    expect(rowsB).toEqual(rowsA);

    const exportCalls = fetcher.asked.filter((a) => a.url === MD_EXPORT_URL);
    expect(exportCalls).toHaveLength(2); // 2025 and 2026 only — 2027/2028 capped at today (rule 2)

    // Verify in-kind contribution counted (rule 5)
    expect(
      rowsA.find((r) => r.organisationName === 'Maryland Democratic State Central Committee')
        ?.amountCents,
    ).toBe(85_000);

    // Verify repeat deduplication kept single $400 row (rule 9)
    const pacRows = rowsA.filter((r) => r.organisationName === 'Bay Health PAC');
    expect(pacRows).toHaveLength(1);
    expect(pacRows[0]?.amountCents).toBe(40_000);

    // Verify person-shaped org row was withheld and never sent to org classifier (rule 4)
    expect(
      rowsA.find(
        (r) => r.contributorClass === 'Business/Group/Organization' && r.organisationName === null,
      )?.amountCents,
    ).toBe(25_000);
    const orgCalls = rec.texts.filter((t) => t.kind === 'organisation');
    expect(orgCalls.every((t) => !/PersonName|Taylor/u.test(t.name))).toBe(true);

    expect(rowsA.find((r) => r.contributorClass === MD_UNCLASSIFIED)?.amountCents).toBe(4_500);

    const report = adapter.report();
    expect(report.duplicatesRemoved).toBe(1);
    expect(report.rowsDropped).toContainEqual({ reason: 'transfer', count: 2 });
    expect(report.rowsDropped).toContainEqual({ reason: 'loan', count: 1 });
    expect(report.rowsDropped).toContainEqual({ reason: 'refund', count: 1 });
    expect(report.rowsDropped).toContainEqual({ reason: 'public_funding', count: 1 });
    expect(report.rowsDropped).toContainEqual({ reason: 'filer_not_covered', count: 1 });
    expect(report.datasets[MD_DATASET_ID]).toEqual({
      edition: TODAY,
      downloaded_on: TODAY,
      source_url: MD_HOME_PAGE,
    });
  });

  it('withholds contributor counts when ZIP column is omitted from register field list (rule 7)', async () => {
    const fetcher = fakeFetcher({
      csvByYear: {
        '2025': encodeMdCsv(ALL_HEADERS, []),
        '2026': encodeMdCsv(ALL_HEADERS, [baseRow()]),
      },
    });
    const adapter = makeMdSbeAdapter({
      sources: () => Promise.resolve([sourceEntry([...MD_CONTRIBUTION_COLUMNS])]),
      classifier: recordingClassifier(),
    });
    const rows = await collect(adapter.contributions(makeCtx(fetcher), window2026(['2001'])));
    expect(rows[0]?.contributorsCapped).toBeNull();
  });

  it('refuses forbidden/missing entries, challenges, changed headers, and unsupported windows', async () => {
    const fetcher = fakeFetcher({});
    const ctx = makeCtx(fetcher);

    await expect(
      collect(makeMdSbeAdapter({ sources: () => Promise.resolve([]) }).filers(ctx)),
    ).rejects.toThrow(MdSourceNotCleared);

    await expect(
      collect(
        makeMdSbeAdapter({
          sources: () => Promise.resolve([sourceEntry(ALL_HEADERS, { forbidden: true })]),
        }).filers(ctx),
      ),
    ).rejects.toThrow(MdSourceNotCleared);

    const challenged = fakeFetcher({
      streamOverride: () => ({ kind: 'challenge', status: 403 }),
    });
    await expect(
      collect(
        makeMdSbeAdapter({ sources: () => Promise.resolve([sourceEntry(ALL_HEADERS)]) }).filers(
          makeCtx(challenged),
        ),
      ),
    ).rejects.toThrow(MdSourceRefused);

    const badHeader = fakeFetcher({
      csvByYear: {
        '2025': encodeMdCsv(['Filing Entity Id'], []),
        '2026': encodeMdCsv(['Filing Entity Id'], []),
      },
    });
    await expect(
      collect(
        makeMdSbeAdapter({ sources: () => Promise.resolve([sourceEntry(ALL_HEADERS)]) }).filers(
          makeCtx(badHeader),
        ),
      ),
    ).rejects.toThrow(MdFieldsChanged);

    const adapter = mdSbeEntry.create(recordingClassifier());
    await expect(
      collect(
        adapter.contributions(ctx, {
          rule: 'election_cycle_by_chamber',
          cycle: 2026,
          from: '2025-01-01',
          to: '2026-12-31',
          chamber: 'house',
          filerIds: ['2001'],
        }),
      ),
    ).rejects.toThrow(MdSbeError);
  });
});
