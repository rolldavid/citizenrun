// Unit tests for the Connecticut SEEC eCRIS campaign finance adapter (`ct-seec`) using synthetic
// fixtures with zero real personal data.
import { Readable } from 'node:stream';
import { createLogger } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { SourceEntrySchema } from '../../lib/data-files.ts';
import type { SourceEntry } from '../../lib/data-files.ts';
import type { FetchRequest, FetchResult, Fetcher, StreamResult } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import { writeXlsx } from '../../lib/xlsx.ts';
import {
  CT_CANDIDATE_COMMITTEE_TYPE,
  CT_CONTRIBUTION_COLUMNS,
  CT_COUNT_COLUMNS,
  CT_DATASET_ID,
  CT_DOWNLOADS_PAGE,
  CT_OFFICES,
  CT_TEXT_COLUMNS,
  CtFieldsChanged,
  CtSeecError,
  CtSourceNotCleared,
  CtSourceRefused,
  cleanAmount,
  ctOrganisationNamed,
  ctReceiptDownloads,
  ctSeecEntry,
  ctSeecProfile,
  isOwnCandidateCommitteeTransfer,
  makeCtSeecAdapter,
  parseCtDate,
  zipOf,
} from '../../sources/states/ct-seec.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { recordingClassifier } from './__fixtures__/zz-recording-classifier.ts';
import { STATE_SCOPE_STATEWIDE_TYPES } from './inputs.ts';
import type { StateContributionRow, StateFiler, StateWindow } from './types.ts';

const NOW = new Date('2026-12-23T12:00:00.000Z');
const TODAY = '2026-12-23';

const ALL_HEADERS = [
  ...CT_CONTRIBUTION_COLUMNS,
  CT_COUNT_COLUMNS.zip,
  CT_TEXT_COLUMNS.employer,
  CT_TEXT_COLUMNS.occupation,
];

const URL_2026_CSV =
  'https://seec.ct.gov/ecrisreporting/Data/eCrisDownloads/exportdatafiles/Receipts2026ElectionYearCandidateExploratoryCommittees.csv';
const URL_2025_XLSX =
  'https://seec.ct.gov/ecrisreporting/Data/eCrisDownloads/exportdatafiles/Receipts2025ElectionYearCandidateExploratoryCommittees.xlsx';

const FIXTURE_INDEX_HTML = `<!doctype html><html><body>
  <a href="${URL_2026_CSV}">2026 CSV</a>
  <a href="https://seec.ct.gov/ecrisreporting/Data/eCrisDownloads/exportdatafiles/Receipts2026ElectionYearCandidateExploratoryCommittees.xlsx">2026 XLSX</a>
  <a href="${URL_2025_XLSX}">2025 XLSX</a>
  <a href="https://seec.ct.gov/ecrisreporting/Data/eCrisDownloads/exportdatafiles/Receipts2028ElectionYearCandidateExploratoryCommittees.csv">2028 CSV</a>
  <a href="https://seec.ct.gov/ecrisreporting/Data/eCrisDownloads/exportdatafiles/Receipts2026CalendarYearPartyPACCommittees.csv">PAC CSV</a>
</body></html>`;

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
    Committee: 'Alpha for House 2026',
    'Contributor Name': 'Alex DonorOne',
    District: '42',
    'Office Sought': 'State Representative',
    Employer: 'Hartford Health Clinic',
    'Receipt Type': 'Itemized Contributions from Individuals',
    'Committee Type': CT_CANDIDATE_COMMITTEE_TYPE,
    'Transaction Date': '05/12/2026',
    'File To State': '07/10/2026',
    Amount: '100.00',
    'Receipt State': 'Original',
    Occupation: 'Technician',
    zip: '06103-',
    'Committee ID': '14001',
    'Report ID': 'E130001',
    'Contributor First Name': 'Alex',
    'Contributor Last Name': 'DonorOne',
    'Candidate First Name': 'Alpha',
    'Candidate Last Name': 'Candidate',
    ...overrides,
  };
}

type Asked = { readonly url: string; readonly method: string };

function fakeFetcher(options: {
  indexHtml?: string;
  files?: Readonly<Record<string, Buffer>>;
  streamOverride?: (req: FetchRequest) => StreamResult | null;
}): Fetcher & { readonly asked: Asked[] } {
  const asked: Asked[] = [];
  const refuse = (): Promise<FetchResult> => Promise.reject(new Error('unexpected fetch/download'));
  return {
    asked,
    fetch: refuse,
    download: refuse,
    async stream(req, consume): Promise<StreamResult> {
      asked.push({ url: req.url, method: req.method ?? 'GET' });
      const forced = options.streamOverride?.(req) ?? null;
      if (forced !== null) return forced;

      let buf: Buffer;
      if (req.url === CT_DOWNLOADS_PAGE) {
        buf = Buffer.from(options.indexHtml ?? FIXTURE_INDEX_HTML, 'utf8');
      } else {
        const hit = options.files?.[req.url];
        if (hit === undefined) throw new Error(`unexpected URL ${req.url}`);
        buf = hit;
      }
      await consume(Readable.from([buf]), {
        status: 200,
        contentType: 'application/octet-stream',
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
    id: CT_DATASET_ID,
    kind: 'dataset',
    name: 'Fixture CT dataset',
    publisher: 'Fixture publisher',
    url: CT_DOWNLOADS_PAGE,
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

describe('ct-seec profile and pure helpers', () => {
  it('maps every covered statewide office to a valid statewide office type and uses strictly office-checked tiers', () => {
    expect(ctSeecProfile.tiers).toEqual([
      'chamber_district_family',
      'chamber_full_name',
      'office_full_name',
    ]);
    expect(ctSeecProfile.tiers).not.toContain('full_name');
    for (const [office, info] of Object.entries(CT_OFFICES)) {
      if (info.officeType !== null) {
        expect(STATE_SCOPE_STATEWIDE_TYPES, office).toContain(info.officeType);
      }
    }
    expect(ctSeecProfile.chamberOf('State Representative')).toBe('house');
    expect(ctSeecProfile.chamberOf('State Senator')).toBe('senate');
    expect(ctSeecProfile.statewideOfficeOf?.('State Comptroller')).toBe('state-treasurer');
    expect(ctSeecProfile.statewideOfficeOf?.('Secretary of the State')).toBe('secretary-of-state');
    expect(ctSeecProfile.chamberOf('Judge of Probate')).toBeNull();
    expect(ctSeecProfile.reportUrl('1', '14001')).toBeNull();
  });

  it('discovers yearly receipt links, prefers CSV over XLSX, and caps years at today (rule 2)', () => {
    expect(ctReceiptDownloads(FIXTURE_INDEX_HTML, TODAY)).toEqual([
      { year: 2025, format: 'xlsx', url: URL_2025_XLSX },
      { year: 2026, format: 'csv', url: URL_2026_CSV },
    ]);
    expect(cleanAmount('$1,250.50')).toBe('1250.50');
    expect(parseCtDate('04/17/2026')).toBe('2026-04-17');
    expect(parseCtDate('02/30/2026')).toBeNull();
    expect(zipOf('06268-')).toBe('06268');
  });

  it('guards person-shaped organisation names (rule 4) and detects own-committee transfers (rule 1)', () => {
    expect(ctOrganisationNamed('Nutmeg Trades PAC', null)).toBe(true);
    expect(ctOrganisationNamed('Smith, Jordan', null)).toBe(false);
    expect(ctOrganisationNamed('Jordan Smith', 'Jordan')).toBe(false);
    expect(ctOrganisationNamed('info@example.com', null)).toBe(false);
    expect(
      isOwnCandidateCommitteeTransfer(
        'Alpha for House 2026',
        'Alpha Candidate',
        'Exploratory Committee for Alpha Candidate',
      ),
    ).toBe(true);
  });
});

describe('ct-seec adapter 9-rule contract', () => {
  it('enforces transfer drops, in-kind inclusion, single-pass reading, XLSX support, org name guard, and amendment deduplication', async () => {
    const xlsx2025Bytes = Buffer.from(
      await writeXlsx([
        {
          name: 'Receipts',
          rows: [
            ALL_HEADERS,
            ALL_HEADERS.map(
              (h) =>
                baseRow({
                  'Committee ID': '14002',
                  Committee: 'Beta for Governor',
                  'Office Sought': 'Governor',
                  District: '',
                  'Candidate First Name': 'Beta',
                  'Candidate Last Name': 'Exec',
                  'Transaction Date': '11/10/2025',
                  'File To State': '01/10/2026',
                  Amount: '250.00',
                  'Report ID': 'E129001',
                })[h] ?? '',
            ),
          ],
        },
      ]),
    );

    const rows2026 = [
      // Individual contribution
      baseRow({ Amount: '100.00' }),
      // In-kind contribution (rule 5: counted in receipts)
      baseRow({
        'Receipt Type': 'In Kind Contribution',
        'Contributor Name': 'Nutmeg Printers LLC',
        'Contributor First Name': '',
        'Contributor Last Name': '',
        Amount: '300.00',
      }),
      // Own-committee transfer under Contributions from Other Committees (rule 1: dropped)
      baseRow({
        'Receipt Type': 'Contributions from Other Committees',
        'Contributor Name': 'Alpha for House 2026',
        'Contributor First Name': '',
        'Contributor Last Name': '',
        Amount: '500.00',
      }),
      // Non-contribution receipt types (rule 1: dropped)
      baseRow({ 'Receipt Type': 'Misc. Monetary NCC', Amount: '200.00' }),
      baseRow({ 'Receipt Type': 'Public Grants', Amount: '30000.00' }),
      baseRow({ 'Receipt Type': 'Loans Received', Amount: '1000.00' }),
      baseRow({ 'Receipt Type': 'Interest from Authorized Accounts', Amount: '5.50' }),
      baseRow({ 'Receipt Type': 'Reimbursements and Distribution of Surplus', Amount: '75.00' }),
      // Person-shaped name in org class with First Name set (rule 4: never sent to org classifier)
      baseRow({
        'Receipt Type': 'Contributions from Other Committees',
        'Contributor Name': 'Pat PersonName',
        'Contributor First Name': 'Pat',
        'Contributor Last Name': 'PersonName',
        Amount: '175.00',
      }),
      // Exact repeat across Original and Amended reports (rule 9: deduplicated, latest kept)
      baseRow({
        'Receipt Type': 'Contributions from Other Committees',
        'Contributor Name': 'Connecticut Builders PAC',
        'Contributor First Name': '',
        'Contributor Last Name': '',
        'Transaction Date': '06/01/2026',
        'File To State': '07/10/2026',
        'Receipt State': 'Original',
        'Report ID': 'E131001',
        Amount: '500.00',
      }),
      baseRow({
        'Receipt Type': 'Contributions from Other Committees',
        'Contributor Name': 'Connecticut Builders PAC',
        'Contributor First Name': '',
        'Contributor Last Name': '',
        'Transaction Date': '06/01/2026',
        'File To State': '08/15/2026',
        'Receipt State': 'Amended',
        'Report ID': 'E132001',
        Amount: '500.00',
      }),
      // Self contribution
      baseRow({
        'Receipt Type': 'Personal Funds of Candidate',
        'Contributor Name': 'Alpha Candidate',
        Amount: '400.00',
      }),
      // Non-covered probate judge row (skipped)
      baseRow({
        'Committee ID': '14999',
        'Office Sought': 'Judge of Probate',
        District: '12',
        Amount: '50.00',
      }),
    ];

    const fetcher = fakeFetcher({
      files: {
        [URL_2025_XLSX]: xlsx2025Bytes,
        [URL_2026_CSV]: encodeCsv(ALL_HEADERS, rows2026),
      },
    });
    const rec = recordingClassifier();
    const adapter = makeCtSeecAdapter({
      sources: () => Promise.resolve([sourceEntry(ALL_HEADERS)]),
      classifier: rec,
    });
    const ctx = makeCtx(fetcher);

    const filers: StateFiler[] = await collect(adapter.filers(ctx));
    expect(filers).toEqual([
      {
        filerId: '14001',
        officeText: 'State Representative',
        district: '42',
        candidateName: 'Alpha Candidate',
        electionYear: 2026,
      },
      {
        filerId: '14002',
        officeText: 'Governor',
        district: null,
        candidateName: 'Beta Exec',
        electionYear: 2025,
      },
    ]);

    // Query twice — each bulk file must only be read ONCE per run (rule 6)
    const rowsA: StateContributionRow[] = await collect(
      adapter.contributions(ctx, window2026(['14001', '14002'])),
    );
    const rowsB: StateContributionRow[] = await collect(
      adapter.contributions(ctx, window2026(['14001', '14002'])),
    );
    expect(rowsB).toEqual(rowsA);
    expect(fetcher.asked.map((a) => a.url)).toEqual([
      CT_DOWNLOADS_PAGE,
      URL_2025_XLSX,
      URL_2026_CSV,
    ]);

    // Verify in-kind contribution counted (rule 5)
    expect(rowsA.find((r) => r.contributorClass === 'In Kind Contribution')?.amountCents).toBe(
      30_000,
    );

    // Verify repeat deduplication kept Amended report E132001 (rule 9)
    const pacRows = rowsA.filter((r) => r.organisationName === 'Connecticut Builders PAC');
    expect(pacRows).toHaveLength(1);
    expect(pacRows[0]?.reportId).toBe('E132001');
    expect(pacRows[0]?.amountCents).toBe(50_000);

    // Verify person-shaped org row was withheld and never sent to org classifier (rule 4)
    expect(
      rowsA.find(
        (r) =>
          r.contributorClass === 'Contributions from Other Committees' &&
          r.organisationName === null,
      )?.amountCents,
    ).toBe(17_500);
    const orgCalls = rec.texts.filter((t) => t.kind === 'organisation');
    expect(orgCalls.every((t) => !/PersonName|Pat/u.test(t.name))).toBe(true);

    // Verify 2025 XLSX governor contribution arrived
    expect(rowsA.find((r) => r.filerId === '14002')?.amountCents).toBe(25_000);

    const report = adapter.report();
    expect(report.duplicatesRemoved).toBe(1);
    expect(report.rowsDropped).toContainEqual({ reason: 'transfer', count: 2 });
    expect(report.rowsDropped).toContainEqual({ reason: 'public_funding', count: 1 });
    expect(report.rowsDropped).toContainEqual({ reason: 'loan', count: 1 });
    expect(report.rowsDropped).toContainEqual({ reason: 'interest', count: 1 });
    expect(report.rowsDropped).toContainEqual({ reason: 'reimbursement', count: 1 });
    expect(report.datasets[CT_DATASET_ID]).toEqual({
      edition: TODAY,
      downloaded_on: TODAY,
      source_url: CT_DOWNLOADS_PAGE,
    });
  });

  it('withholds employer/occupation when register does not record text columns (rule 7)', async () => {
    const fetcher = fakeFetcher({
      indexHtml: `<a href="${URL_2026_CSV}">2026 CSV</a>`,
      files: { [URL_2026_CSV]: encodeCsv(ALL_HEADERS, [baseRow()]) },
    });
    const rec = recordingClassifier();
    const adapter = makeCtSeecAdapter({
      sources: () => Promise.resolve([sourceEntry([...CT_CONTRIBUTION_COLUMNS])]),
      classifier: rec,
    });
    await collect(adapter.contributions(makeCtx(fetcher), window2026(['14001'])));
    const indivCall = rec.texts.find((t) => t.kind === 'individual');
    expect(indivCall).toEqual({ kind: 'individual', employer: null, occupation: null });
  });

  it('refuses forbidden/missing entries, challenges, changed headers, missing links, and unsupported windows', async () => {
    const fetcher = fakeFetcher({});
    const ctx = makeCtx(fetcher);

    await expect(
      collect(makeCtSeecAdapter({ sources: () => Promise.resolve([]) }).filers(ctx)),
    ).rejects.toThrow(CtSourceNotCleared);

    await expect(
      collect(
        makeCtSeecAdapter({
          sources: () => Promise.resolve([sourceEntry(ALL_HEADERS, { link_only: true })]),
        }).filers(ctx),
      ),
    ).rejects.toThrow(CtSourceNotCleared);

    const challenged = fakeFetcher({
      streamOverride: () => ({ kind: 'challenge', status: 403 }),
    });
    await expect(
      collect(
        makeCtSeecAdapter({ sources: () => Promise.resolve([sourceEntry(ALL_HEADERS)]) }).filers(
          makeCtx(challenged),
        ),
      ),
    ).rejects.toThrow(CtSourceRefused);

    const noLinks = fakeFetcher({ indexHtml: '<html><body>No links</body></html>' });
    await expect(
      collect(
        makeCtSeecAdapter({ sources: () => Promise.resolve([sourceEntry(ALL_HEADERS)]) }).filers(
          makeCtx(noLinks),
        ),
      ),
    ).rejects.toThrow(CtSeecError);

    const badHeader = fakeFetcher({
      indexHtml: `<a href="${URL_2026_CSV}">2026 CSV</a>`,
      files: { [URL_2026_CSV]: encodeCsv(['Committee ID'], []) },
    });
    await expect(
      collect(
        makeCtSeecAdapter({ sources: () => Promise.resolve([sourceEntry(ALL_HEADERS)]) }).filers(
          makeCtx(badHeader),
        ),
      ),
    ).rejects.toThrow(CtFieldsChanged);

    const adapter = ctSeecEntry.create(recordingClassifier());
    await expect(
      collect(
        adapter.contributions(ctx, {
          rule: 'latest_campaign',
          cycle: 2026,
          from: '2025-01-01',
          to: '2026-12-31',
          chamber: null,
          filerIds: ['14001'],
        }),
      ),
    ).rejects.toThrow(CtSeecError);
  });
});
