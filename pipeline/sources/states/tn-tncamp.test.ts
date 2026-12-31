import { Readable } from 'node:stream';
import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../env.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { createRunContext } from '../../lib/runner.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  TN_TNCAMP_CANDIDATE_LIST_URL,
  newestTnReportLink,
  parseTnCandidateList,
  parseTnReportSummary,
  readTnFiledReports,
  tnReportUrl,
} from './tn-tncamp.ts';

const MOCK_ENV: PipelineEnv = Object.freeze({
  DATA_BUCKET: 'fixture',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'fixture',
  DATA_SECRET_ACCESS_KEY: 'fixture',
  S3_FORCE_PATH_STYLE: true,
  LOG_LEVEL: 'error',
  PIPELINE_RUN_ID: 'fixture-tn-tncamp',
  FEC_API_KEY: null,
  PIPELINE_SCRATCH_URL: null,
  ANTHROPIC_API_KEY: null,
  AI_BUDGET_USD: null,
  AI_LABELS_BUDGET_USD: null,
  isCi: false,
});

function mockCtx(pages: Readonly<Record<string, string>>, today = '2026-12-30') {
  const fetcher: Fetcher = {
    fetch() {
      return Promise.reject(new Error('fetch unused'));
    },
    download() {
      return Promise.reject(new Error('download unused'));
    },
    async stream(req, consume) {
      const body = pages[req.url];
      if (body === undefined) {
        return { kind: 'error', status: 404, reason: 'http_status' };
      }
      const bytes = Buffer.byteLength(body);
      const outcome = await consume(Readable.from([Buffer.from(body, 'utf8')]), {
        status: 200,
        contentType: 'text/html',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: bytes,
      });
      return {
        kind: 'streamed',
        status: 200,
        finalUrl: req.url,
        bytes,
        aborted: outcome === 'abort',
      };
    },
  };
  return createRunContext({
    env: MOCK_ENV,
    bucket: createMemoryBucket(),
    fetcher,
    log: captureLogger().log,
    now: new Date(`${today}T12:00:00.000Z`),
  });
}

describe('TN tncamp filed reports reader (DN-232)', () => {
  it('extracts ONLY the four summary figures and discards itemized donor names and home addresses', () => {
    const htmlWithDonors = `
      <html>
        <body>
          <h1>Campaign Financial Disclosure Statement</h1>
          <p>Reporting Period: 07/01/2026 to 09/30/2026</p>
          <p>Date Filed: 10/10/2026</p>
          <table>
            <tr><td>Beginning Balance</td><td>$15,000.00</td></tr>
            <tr><td>Total Receipts</td><td>$9,450.50</td></tr>
            <tr><td>Total Disbursements</td><td>$6,120.25</td></tr>
            <tr><td>Ending Balance</td><td>$18,330.25</td></tr>
          </table>
          <h2>Itemized Contributions - Schedule A</h2>
          <table>
            <tr><th>Contributor Name</th><th>Donor Address</th><th>Amount</th></tr>
            <tr><td>Private Synthetic Donor</td><td>100 Example Avenue, Fixtureville, TN 00000</td><td>$500.00</td></tr>
            <tr><td>Another Synthetic Donor</td><td>123 Main Street, Exampleton, TN 00000</td><td>$250.00</td></tr>
          </table>
        </body>
      </html>
    `;

    const parsed = parseTnReportSummary(htmlWithDonors, {
      filerId: 'TN-CAND-1',
      reportId: 'REP-9001',
      reportName: '3rd Quarter 2026',
      sourceUrl: tnReportUrl('REP-9001'),
    });

    expect(parsed.kind).toBe('report');
    if (parsed.kind !== 'report') return;
    expect(parsed.isShortForm).toBe(false);
    expect(parsed.report).toEqual({
      filerId: 'TN-CAND-1',
      reportId: 'REP-9001',
      isAmendment: false,
      reportName: '3rd Quarter 2026',
      periodFrom: '2026-07-01',
      periodTo: '2026-09-30',
      reportDate: '2026-10-10',
      openingCashCents: 1_500_000,
      raisedCents: 945_050,
      spentCents: 612_025,
      closingCashCents: 1_833_025,
      loansIncludedInRaised: true,
      carryForwardIncludedInRaised: false,
      sourceUrl: tnReportUrl('REP-9001'),
      isShortForm: false,
    });

    // Privacy invariant: ZERO donor names, home addresses, or raw HTML retained anywhere!
    const serialized = JSON.stringify(parsed);
    expect(serialized).not.toContain('Private Synthetic Donor');
    expect(serialized).not.toContain('Example Avenue');
    expect(serialized).not.toContain('Main Street');
    expect(serialized).not.toContain('Schedule A');
    expect(looksPersonal(serialized)).toBe(false);
  });

  it('handles Tennessee short forms (balances only) and holds imbalanced reports', () => {
    const shortFormHtml = `
      <div>
        <h2>Short Form Disclosure</h2>
        <p>Reporting Period: 07/01/2026 to 09/30/2026</p>
        <p>Date Filed: 10/08/2026</p>
        <p>Beginning Balance: $500.00</p>
        <p>Ending Balance: $500.00</p>
      </div>
    `;
    const shortParsed = parseTnReportSummary(shortFormHtml, {
      filerId: 'TN-CAND-2',
      reportId: 'REP-9002',
      sourceUrl: tnReportUrl('REP-9002'),
    });
    expect(shortParsed.kind).toBe('report');
    if (shortParsed.kind === 'report') {
      expect(shortParsed.isShortForm).toBe(true);
      expect(shortParsed.report.openingCashCents).toBe(50_000);
      expect(shortParsed.report.raisedCents).toBe(0);
      expect(shortParsed.report.spentCents).toBe(0);
      expect(shortParsed.report.closingCashCents).toBe(50_000);
    }

    const badHtml = `
      <div>
        <p>Reporting Period: 07/01/2026 to 09/30/2026</p>
        <p>Date Filed: 10/09/2026</p>
        <p>Beginning Balance: $1,000.00</p>
        <p>Total Receipts: $500.00</p>
        <p>Total Disbursements: $200.00</p>
        <p>Ending Balance: $9,999.00</p>
      </div>
    `;
    const badParsed = parseTnReportSummary(badHtml, {
      filerId: 'TN-CAND-3',
      reportId: 'REP-9003',
      sourceUrl: tnReportUrl('REP-9003'),
    });
    expect(badParsed.kind).toBe('held');
    if (badParsed.kind === 'held') {
      expect(badParsed.held.reason).toBe('imbalanced_four_figures');
      expect(badParsed.held.expectedClosingCents).toBe(130_000);
      expect(badParsed.held.actualClosingCents).toBe(999_900);
    }
  });

  it('reads candidate list, selects newest amended report, and counts short forms and candidates without reports', async () => {
    const listHtml = `
      <table>
        <tr><th>Candidate</th><th>Office</th><th>District</th><th>Election Year</th><th>Reports</th></tr>
        <tr>
          <td><a href="/tncamp/public/cand.htm?candidateId=C101">Alex Synthetic</a></td>
          <td>State Senate</td><td>District 5</td><td>2026</td>
          <td>
            <a href="/tncamp/public/viewreport.htm?reportId=R1">3rd Quarter 10/10/2026</a>
            <a href="/tncamp/public/viewreport.htm?reportId=R2">3rd Quarter Amended 10/15/2026</a>
          </td>
        </tr>
        <tr>
          <td><a href="/tncamp/public/cand.htm?candidateId=C102">Morgan Shortform</a></td>
          <td>State House</td><td>District 12</td><td>2026</td>
          <td><a href="/tncamp/public/viewreport.htm?reportId=R3">Short Form 10/08/2026</a></td>
        </tr>
        <tr>
          <td><a href="/tncamp/public/cand.htm?candidateId=C103">Casey Noreport</a></td>
          <td>State House</td><td>District 13</td><td>2026</td>
          <td>No report filed</td>
        </tr>
      </table>
    `;

    const cands = parseTnCandidateList(listHtml);
    expect(cands).toHaveLength(3);
    const firstCand = cands[0];
    if (firstCand === undefined) throw new Error('expected first candidate');
    expect(newestTnReportLink(firstCand.reportLinks)?.reportId).toBe('R2');

    const ctx = mockCtx({
      [TN_TNCAMP_CANDIDATE_LIST_URL]: listHtml,
      [tnReportUrl('R2')]: `
        <p>Reporting Period: 07/01/2026 to 09/30/2026</p>
        <p>Date Filed: 10/15/2026</p>
        <p>Beginning Balance: $2,000.00</p>
        <p>Total Receipts: $3,000.00</p>
        <p>Total Disbursements: $1,000.00</p>
        <p>Ending Balance: $4,000.00</p>
      `,
      [tnReportUrl('R3')]: `
        <p>Short Form</p>
        <p>Reporting Period: 07/01/2026 to 09/30/2026</p>
        <p>Date Filed: 10/08/2026</p>
        <p>Beginning Balance: $0.00</p>
        <p>Ending Balance: $0.00</p>
      `,
    });

    const result = await readTnFiledReports(ctx, { electionYear: 2026 });
    expect(result.reports).toHaveLength(2);
    expect(result.held).toEqual([]);
    expect(result.shortForms).toBe(1);
    expect(result.withoutReport).toBe(1);
    expect(result.reports.find((r) => r.filerId === 'C101')).toMatchObject({
      reportId: 'R2',
      openingCashCents: 200_000,
      raisedCents: 300_000,
      spentCents: 100_000,
      closingCashCents: 400_000,
    });
  });
});
