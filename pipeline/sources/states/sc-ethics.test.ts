import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { SourceEntry } from '../../lib/data-files.ts';
import type { FetchRequest, Fetcher, StreamMeta, StreamResult } from '../../lib/fetch/types.ts';
import { contributorHasher } from '../../money/state/rows-individuals.ts';
import type {
  StateClassifier,
  StateContributionRow,
  StateWindow,
} from '../../money/state/types.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  SC_CONTRIBUTIONS_URL,
  SC_DATASET_ID,
  SC_EXPENDITURES_URL,
  SC_REPORTS_URL,
  SC_REPORT_OVERVIEW_PREFIX,
  ScFieldsChanged,
  ScSourceNotCleared,
  ScSourceRefused,
  makeScEthicsAdapter,
  scChamberOf,
  scLocalOfficeOf,
  scStatewideOfficeOf,
} from './sc-ethics.ts';

// All candidate, contributor, and organisation names below are synthetic test fixtures.
const NOW = new Date('2026-12-25T12:00:00.000Z');

const CLEARED_SOURCE: SourceEntry = {
  id: SC_DATASET_ID,
  kind: 'dataset',
  name: 'South Carolina State Ethics Commission campaign finance API',
  publisher: 'South Carolina State Ethics Commission',
  url: 'https://ethicsfiling.sc.gov/',
  terms_url: 'https://ethics.sc.gov/',
  terms_read_on: '2026-12-24',
  basis:
    'Public campaign finance disclosures served by the South Carolina State Ethics Commission.',
  licence_spdx: null,
  attribution: 'South Carolina State Ethics Commission',
  robots_checked_on: '2026-12-24',
  ci_status: 'unknown',
  state: 'SC',
  forbidden: false,
  hosts: ['ethicsfiling.sc.gov'],
  fetch_class: 'api',
  cadence: 'daily',
  notes: '',
  results_host: false,
  election_night_reads: false,
  mode: 'http',
};

function makeClassifier(): StateClassifier {
  const hash = contributorHasher();
  return {
    classify(text) {
      if (text.kind === 'individual' && text.occupation?.toLowerCase().includes('attorney')) {
        return { code: 'legal', method: 'rule' };
      }
      if (text.kind === 'organisation' && text.name.toLowerCase().includes('builders')) {
        return { code: 'construction', method: 'rule' };
      }
      return { code: null, method: null };
    },
    hash,
  };
}

function makeFetcher(
  handler: (
    req: FetchRequest,
  ) => string | { kind: 'challenge' } | { kind: 'disallowed'; reason: string },
): { fetcher: Fetcher; calls: FetchRequest[] } {
  const calls: FetchRequest[] = [];
  const fetcher: Fetcher = {
    fetch: () => Promise.reject(new Error('unexpected fetch')),
    download: () => Promise.reject(new Error('unexpected download')),
    async stream(
      req: FetchRequest,
      consume: (body: Readable, meta: StreamMeta) => Promise<'done' | 'abort'>,
    ): Promise<StreamResult> {
      calls.push(req);
      const reply = handler(req);
      if (typeof reply !== 'string') {
        return reply as StreamResult;
      }
      const bytes = Buffer.byteLength(reply);
      const outcome = await consume(Readable.from([Buffer.from(reply, 'utf8')]), {
        status: 200,
        contentType: 'application/json',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: bytes,
      });
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status: 200,
        bytes,
        aborted: outcome === 'abort',
      };
    },
  };
  return { fetcher, calls };
}

async function collect<T>(iter: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of iter) out.push(item);
  return out;
}

describe('sc-ethics office classification', () => {
  it('classifies legislative, statewide, and local South Carolina offices', () => {
    expect(scChamberOf('SC House of Representatives District 45')).toBe('house');
    expect(scChamberOf('SC Senate District 8')).toBe('senate');
    expect(scStatewideOfficeOf('Governor')).toBe('governor');
    expect(scStatewideOfficeOf('SC Attorney General')).toBe('attorney-general');
    expect(scLocalOfficeOf('Richland County Council District 4', null)).toEqual({
      officeTypeId: 'county-commission',
      jurisdictionName: 'Richland County',
      district: '4',
    });
    expect(scLocalOfficeOf('Charleston School Board Seat 2', null)).toEqual({
      officeTypeId: 'school-board',
      jurisdictionName: 'Charleston',
      district: '2',
    });
    expect(scLocalOfficeOf('Columbia City Council District 3', null)).toEqual({
      officeTypeId: 'city-council',
      jurisdictionName: 'Columbia',
      district: '3',
    });
    expect(scLocalOfficeOf('Greenville County Sheriff', null)).toEqual({
      officeTypeId: 'sheriff',
      jurisdictionName: 'Greenville County',
      district: null,
    });
  });
});

describe('sc-ethics adapter', () => {
  const window2026: StateWindow = {
    rule: 'two_year_dated',
    cycle: 2026,
    from: '2025-01-01',
    to: '2026-12-31',
    chamber: null,
    filerIds: ['1001', '1002', '1003', '1004'],
  };

  it('enforces all campaign finance adapter rules on masked fixtures and reads each year once', async () => {
    const rows2026 = [
      // Valid org contribution + superseded earlier amendment of the same contributionId
      {
        contributionId: 'C1',
        officeRunId: '1001',
        candidateId: '501',
        candidateName: 'Fixture, Ada',
        date: '2026-03-10',
        amount: 500,
        officeName: 'SC House of Representatives District 45',
        electionDate: '2026-11-03',
        contributorName: 'Palmetto Builders PAC',
        contributorOccupation: '',
        group: 'PAC',
        contributionDescription: 'Monetary',
        reportId: '9001',
        lastUpdated: '2026-04-01',
      },
      {
        contributionId: 'C1',
        officeRunId: '1001',
        candidateId: '501',
        candidateName: 'Fixture, Ada',
        date: '2026-03-10',
        amount: 750,
        officeName: 'SC House of Representatives District 45',
        electionDate: '2026-11-03',
        contributorName: 'Palmetto Builders PAC',
        contributorOccupation: '',
        group: 'PAC',
        contributionDescription: 'Amended Monetary',
        reportId: '9002',
        lastUpdated: '2026-05-01',
      },
      // In-kind contribution counted in receipts
      {
        contributionId: 'C2',
        officeRunId: '1001',
        candidateId: '501',
        candidateName: 'Fixture, Ada',
        date: '2026-04-12',
        amount: '250.00',
        officeName: 'SC House of Representatives District 45',
        electionDate: '2026-11-03',
        contributorName: 'Midlands Print Corp',
        contributorOccupation: '',
        group: 'Business',
        contributionDescription: 'In-Kind printing',
        reportId: '9002',
        lastUpdated: '2026-05-01',
      },
      // Individual contribution: never exposes person name, classifies occupation only
      {
        contributionId: 'C3',
        officeRunId: '1001',
        candidateId: '501',
        candidateName: 'Fixture, Ada',
        date: '2026-04-15',
        amount: 100,
        officeName: 'SC House of Representatives District 45',
        electionDate: '2026-11-03',
        contributorName: 'Sample, Pat',
        contributorOccupation: 'Attorney',
        group: 'Individual',
        contributionDescription: 'Monetary',
        reportId: '9002',
        lastUpdated: '2026-05-01',
      },
      // Own-committee transfer: dropped
      {
        contributionId: 'C4',
        officeRunId: '1001',
        candidateId: '501',
        candidateName: 'Fixture, Ada',
        date: '2026-04-18',
        amount: 2000,
        officeName: 'SC House of Representatives District 45',
        electionDate: '2026-11-03',
        contributorName: 'Friends of Fixture Committee',
        contributorOccupation: '',
        group: 'Committee',
        contributionDescription: 'Carryover',
        reportId: '9002',
        lastUpdated: '2026-05-01',
      },
      // Loan: dropped
      {
        contributionId: 'C5',
        officeRunId: '1001',
        candidateId: '501',
        candidateName: 'Fixture, Ada',
        date: '2026-04-20',
        amount: 5000,
        officeName: 'SC House of Representatives District 45',
        electionDate: '2026-11-03',
        contributorName: 'Fixture, Ada',
        contributorOccupation: '',
        group: 'Self',
        contributionDescription: 'Candidate Loan',
        reportId: '9002',
        lastUpdated: '2026-05-01',
      },
      // Future date past today: dropped
      {
        contributionId: 'C6',
        officeRunId: '1001',
        candidateId: '501',
        candidateName: 'Fixture, Ada',
        date: '2027-02-01',
        amount: 300,
        officeName: 'SC House of Representatives District 45',
        electionDate: '2026-11-03',
        contributorName: 'Future Org LLC',
        contributorOccupation: '',
        group: 'Business',
        contributionDescription: 'Monetary',
        reportId: '9002',
        lastUpdated: '2026-05-01',
      },
      // Filer 1002: missing electionDate -> electionYear must be null; local office; negative group emits no line
      {
        contributionId: 'C7',
        officeRunId: '1002',
        candidateId: '502',
        candidateName: 'Example, Bo',
        date: '2026-05-10',
        amount: -400,
        officeName: 'Richland County Council District 4',
        electionDate: '',
        contributorName: 'Coastal Logistics LLC',
        contributorOccupation: '',
        group: 'Business',
        contributionDescription: 'Adjustment',
        reportId: '9010',
        lastUpdated: '2026-06-01',
      },
      // Filer 1003: has one valid row and one unreadable amount -> entire filer withheld in cycle
      {
        contributionId: 'C8',
        officeRunId: '1003',
        candidateId: '503',
        candidateName: 'Test, Cy',
        date: '2026-05-11',
        amount: 300,
        officeName: 'SC Senate District 8',
        electionDate: '2026-11-03',
        contributorName: 'Upstate Energy Inc',
        contributorOccupation: '',
        group: 'Corporation',
        contributionDescription: 'Monetary',
        reportId: '9020',
        lastUpdated: '2026-06-01',
      },
      {
        contributionId: 'C9',
        officeRunId: '1003',
        candidateId: '503',
        candidateName: 'Test, Cy',
        date: '2026-05-12',
        amount: 'NOT_A_NUMBER',
        officeName: 'SC Senate District 8',
        electionDate: '2026-11-03',
        contributorName: 'Upstate Energy Inc',
        contributorOccupation: '',
        group: 'Corporation',
        contributionDescription: 'Monetary',
        reportId: '9020',
        lastUpdated: '2026-06-01',
      },
    ];

    const { fetcher, calls } = makeFetcher((req) => {
      if (req.url === SC_CONTRIBUTIONS_URL) {
        const body = JSON.parse(Buffer.from(req.body ?? new Uint8Array()).toString('utf8')) as {
          contributionYear: number;
        };
        return JSON.stringify(body.contributionYear === 2026 ? rows2026 : []);
      }
      if (req.url === SC_REPORTS_URL) {
        const body = JSON.parse(Buffer.from(req.body ?? new Uint8Array()).toString('utf8')) as {
          electionyear: number;
        };
        expect(body).toMatchObject({ reportType: 'Any', electionType: 'Any' });
        if (body.electionyear !== 2026) return '[]';
        return JSON.stringify([
          {
            campaignId: '1001',
            reportId: '9001',
            reportName: 'Q2 2026',
            lastUpdated: '2026-04-01',
          },
          {
            campaignId: '1001',
            reportId: '9002',
            reportName: 'Q2 2026',
            lastUpdated: '2026-05-01',
          },
        ]);
      }
      if (req.url === `${SC_REPORT_OVERVIEW_PREFIX}9002`) {
        return JSON.stringify({
          periodStartDate: '2026-01-01',
          periodEndDate: '2026-06-30',
          totalContributions: 1100,
        });
      }
      if (req.url === SC_EXPENDITURES_URL) {
        const body = JSON.parse(Buffer.from(req.body ?? new Uint8Array()).toString('utf8')) as {
          expYear: number;
        };
        if (body.expYear !== 2026) return '[]';
        return JSON.stringify([
          {
            officeRunId: '1001',
            reportId: '9002',
            date: '2026-05-05',
            amount: 450,
            vendorName: 'Palmetto Media LLC',
            expDesc: 'Yard signs',
          },
          {
            officeRunId: '1001',
            reportId: '9002',
            date: '2026-05-06',
            amount: 120,
            vendorName: 'Jane Doe',
            expDesc: 'Consulting',
          },
        ]);
      }
      return '[]';
    });

    const ctx = fixtureContext({ bucket: createMemoryBucket(), fetcher, now: NOW });
    const adapter = makeScEthicsAdapter({
      sources: () => Promise.resolve([CLEARED_SOURCE]),
      classifier: makeClassifier(),
    });
    adapter.planWindows?.([window2026]);

    const filers = await collect(adapter.filers(ctx));
    expect(filers).toEqual([
      {
        filerId: '1001',
        officeText: 'SC House of Representatives District 45',
        district: '45',
        candidateName: 'Fixture, Ada',
        electionYear: 2026,
      },
      {
        filerId: '1002',
        officeText: 'Richland County Council District 4',
        district: '4',
        candidateName: 'Example, Bo',
        electionYear: null,
        jurisdictionText: 'Richland County',
      },
      {
        filerId: '1003',
        officeText: 'SC Senate District 8',
        district: '8',
        candidateName: 'Test, Cy',
        electionYear: 2026,
      },
    ]);

    const contribs: StateContributionRow[] = await collect(adapter.contributions(ctx, window2026));
    // Calling contributions a second time reuses cached year exports (no extra contribution requests).
    const contribCallsBefore = calls.filter((c) => c.url === SC_CONTRIBUTIONS_URL).length;
    await collect(adapter.contributions(ctx, window2026));
    expect(calls.filter((c) => c.url === SC_CONTRIBUTIONS_URL).length).toBe(contribCallsBefore);
    expect(contribCallsBefore).toBe(2); // 2025 and 2026 only

    // Filer 1001 has amended PAC (75000), in-kind Business (25000), and Individual (10000, unnamed).
    // Filer 1002 negative group emitted no line. Filer 1003 withheld on unreadable row.
    expect(contribs).toHaveLength(3);
    expect(contribs.find((r) => r.organisationName === 'Palmetto Builders PAC')?.amountCents).toBe(
      75_000,
    );
    expect(contribs.find((r) => r.organisationName === 'Midlands Print Corp')?.amountCents).toBe(
      25_000,
    );
    const ind = contribs.find((r) => r.contributorClass === 'Individual');
    expect(ind).toMatchObject({
      filerId: '1001',
      amountCents: 10_000,
      organisationName: null,
      industryKey: 'legal',
      contributorsCapped: 1,
    });
    // Never exposes an individual's name.
    expect(JSON.stringify(contribs)).not.toContain('Sample, Pat');

    const summaries = adapter.summaries ? await collect(adapter.summaries(ctx, window2026)) : [];
    expect(summaries).toEqual([
      {
        filerId: '1001',
        reportId: '9002',
        periodFrom: '2026-01-01',
        periodTo: '2026-06-30',
        contributionsCents: 110_000,
        unitemisedCents: null,
      },
    ]);

    const expenditures = adapter.expenditures
      ? await collect(adapter.expenditures(ctx, window2026))
      : [];
    expect(expenditures).toHaveLength(2);
    expect(expenditures[0]?.payeeName).toBe('Palmetto Media LLC');
    expect(expenditures[1]?.payeeName).toBeNull(); // person name stripped

    const report = adapter.report();
    expect(report.duplicatesRemoved).toBe(1);
    expect(report.rowsDropped).toEqual(
      expect.arrayContaining([
        { reason: 'transfer', count: 1 },
        { reason: 'loan', count: 1 },
        { reason: 'future_date', count: 1 },
        { reason: 'negative_or_zero_group', count: 1 },
        { reason: 'row_unreadable', count: 1 },
        { reason: 'filer_withheld_unreadable', count: 1 },
      ]),
    );
  });

  it('throws ScFieldsChanged on missing required keys, ScSourceRefused on challenge, and ScSourceNotCleared when forbidden', async () => {
    const ctxBad = fixtureContext({
      bucket: createMemoryBucket(),
      fetcher: makeFetcher(() => JSON.stringify([{ unexpected: 1 }])).fetcher,
      now: NOW,
    });
    const bad = makeScEthicsAdapter({ sources: () => Promise.resolve([CLEARED_SOURCE]) });
    await expect(collect(bad.filers(ctxBad))).rejects.toThrow(ScFieldsChanged);

    const ctxChallenge = fixtureContext({
      bucket: createMemoryBucket(),
      fetcher: makeFetcher(() => ({ kind: 'challenge' })).fetcher,
      now: NOW,
    });
    const challenged = makeScEthicsAdapter({ sources: () => Promise.resolve([CLEARED_SOURCE]) });
    await expect(collect(challenged.filers(ctxChallenge))).rejects.toThrow(ScSourceRefused);

    const forbidden = makeScEthicsAdapter({
      sources: () => Promise.resolve([{ ...CLEARED_SOURCE, forbidden: true }]),
    });
    await expect(collect(forbidden.filers(ctxBad))).rejects.toThrow(ScSourceNotCleared);
  });
});
