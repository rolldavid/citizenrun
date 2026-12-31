import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../env.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { createRunContext } from '../../lib/runner.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  MT_COPP_SEARCH_URL,
  MT_COPP_THRESHOLD_CENTS,
  fetchMtCoppThresholdMarks,
  isMtUnder500Statement,
  parseMtCoppThresholdMarks,
} from './mt-copp.ts';

describe('MT COPP threshold affidavit marks (DN-231)', () => {
  it('distinguishes below-$500 statements from $500-or-more statements', () => {
    expect(isMtUnder500Statement('Will spend less than $500')).toBe(true);
    expect(isMtUnder500Statement('Box B - Under $500')).toBe(true);
    expect(isMtUnder500Statement('Will spend more than $500')).toBe(false);
    expect(isMtUnder500Statement('$500 or more')).toBe(false);
    expect(isMtUnder500Statement('Box C')).toBe(false);
  });

  it('parses structured JSON rows and HTML search tables into per-person no-report marks', () => {
    const html = `
      <table>
        <tr><th>Candidate Name</th><th>Office Sought</th><th>County</th><th>Election Year</th><th>Reporting Status</th><th>Filed Date</th></tr>
        <tr><td><a href="/view?candidateId=4401">Alex Synthetic</a></td><td>County Commissioner</td><td>Fixture County</td><td>2026</td><td>Will spend less than $500</td><td>03/10/2026</td></tr>
        <tr><td><a href="/view?candidateId=4402">Morgan Fullfiler</a></td><td>State Representative</td><td>District 12</td><td>2026</td><td>Will spend more than $500</td><td>03/12/2026</td></tr>
      </table>
    `;
    const parsed = parseMtCoppThresholdMarks(html, { asOfDate: '2026-12-30' });
    expect(parsed.marks).toHaveLength(1);
    expect(parsed.notExempt).toBe(1);
    expect(parsed.held).toEqual([]);
    expect(parsed.marks[0]).toMatchObject({
      state: 'MT',
      kind: 'mt_copp_under_500',
      filerId: '4401',
      candidateName: 'Alex Synthetic',
      cycle: 2026,
      reason: 'declared_under',
      thresholdCents: MT_COPP_THRESHOLD_CENTS,
      markDate: '2026-03-10',
      printedMark: 'Will spend less than $500',
      precedence: 'person_register',
    });
  });

  it('fetches and parses JSON search payloads in memory', async () => {
    const payload = JSON.stringify({
      candidates: [
        {
          candidateId: 5501,
          candidateName: 'Jordan Synthetic',
          officeTitle: 'City Council',
          electionYear: 2026,
          reportingStatus: 'Will spend less than $500',
          filedDate: '2026-04-02',
        },
      ],
    });
    const env: PipelineEnv = Object.freeze({
      DATA_BUCKET: 'fixture',
      DATA_ENDPOINT: 'http://localhost:8333',
      DATA_REGION: 'us-east-1',
      DATA_ACCESS_KEY_ID: 'fixture',
      DATA_SECRET_ACCESS_KEY: 'fixture',
      S3_FORCE_PATH_STYLE: true,
      LOG_LEVEL: 'error',
      PIPELINE_RUN_ID: 'fixture-mt-copp',
      FEC_API_KEY: null,
      PIPELINE_SCRATCH_URL: null,
      ANTHROPIC_API_KEY: null,
      AI_BUDGET_USD: null,
      AI_LABELS_BUDGET_USD: null,
      isCi: false,
    });
    const fetcher: Fetcher = {
      fetch() {
        return Promise.reject(new Error('fetch unused'));
      },
      download() {
        return Promise.reject(new Error('download unused'));
      },
      async stream(req, consume) {
        const bytes = Buffer.byteLength(payload);
        const outcome = await consume(Readable.from([Buffer.from(payload, 'utf8')]), {
          status: 200,
          contentType: 'application/json',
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
    const ctx = createRunContext({
      env,
      bucket: createMemoryBucket(),
      fetcher,
      log: captureLogger().log,
      now: new Date('2026-12-30T12:00:00.000Z'),
    });
    const out = await fetchMtCoppThresholdMarks(ctx, {
      electionYear: 2026,
      url: `${MT_COPP_SEARCH_URL}?electionYear=2026`,
    });
    expect(out.marks).toHaveLength(1);
    expect(out.marks[0]?.candidateName).toBe('Jordan Synthetic');
  });
});
