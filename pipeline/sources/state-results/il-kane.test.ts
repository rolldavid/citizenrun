import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../env.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { createRunContext } from '../../lib/runner.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  KANE_ELECTION_DATES,
  ilKaneResults,
  isKaneOfficialHtml,
  kaneContestsUrl,
  parseKaneContestsHtml,
} from './il-kane.ts';
import { ResultsFormatError } from './types.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');

const ENV: PipelineEnv = Object.freeze({
  DATA_BUCKET: 'fixture',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'fixture',
  DATA_SECRET_ACCESS_KEY: 'fixture',
  S3_FORCE_PATH_STYLE: true,
  LOG_LEVEL: 'error',
  PIPELINE_RUN_ID: 'fixture-run',
  FEC_API_KEY: null,
  PIPELINE_SCRATCH_URL: null,
  ANTHROPIC_API_KEY: null,
  AI_BUDGET_USD: null,
  AI_LABELS_BUDGET_USD: null,
  isCi: false,
});

function htmlFetcher(
  bucket: DataBucket,
  pages: ReadonlyMap<string, Uint8Array>,
): Fetcher & { requests: FetchRequest[] } {
  const requests: FetchRequest[] = [];
  return {
    requests,
    fetch: () => Promise.resolve({ kind: 'error', status: 404, reason: 'http_status' }),
    async download(req, key) {
      requests.push(req);
      const body = pages.get(req.url);
      if (body === undefined) return { kind: 'error', status: 404, reason: 'http_status' };
      const written = await bucket.putBytes(key, body, 'text/html');
      return {
        kind: 'ok',
        finalUrl: req.url,
        status: 200,
        contentType: 'text/html',
        etag: '"kane-fixture"',
        lastModified: null,
        sha256: written.sha256,
        bytes: written.bytes,
        cacheKey: key,
      };
    },
    stream: () => Promise.reject(new Error('not used')),
  };
}

describe('Kane County official contest results reader', () => {
  it('parses the saved April 2023 Kane County official HTML fixture with Vote for N and wards', async () => {
    const { bytes } = await readSavedSample(join(FIXTURES, 'il-kane-2023-04-04-contests-cut.html'));
    expect(isKaneOfficialHtml(bytes)).toBe(true);
    const tallies = parseKaneContestsHtml(bytes);
    expect(tallies.length).toBeGreaterThanOrEqual(5);

    const bataviaW6 = tallies.find((t) =>
      t.contestName.includes('CITY OF BATAVIA, WARD 6 FOR ALDERPERSON, WARD 6'),
    );
    expect(bataviaW6).toBeDefined();
    expect(bataviaW6?.jurisdictionText).toBe('Kane County');
    expect(bataviaW6?.magnitude).toBe(1);

    const algonquin = tallies.find((t) =>
      t.contestName.includes('VILLAGE OF ALGONQUIN FOR TRUSTEE TO SERVE A 4-YEAR TERM'),
    );
    expect(algonquin).toBeDefined();
    expect(algonquin?.magnitude).toBe(3);
    expect(algonquin?.candidates.length).toBeGreaterThanOrEqual(3);
    expect(algonquin?.candidates[0]?.partyText).toBe('Independent');
  });

  it('parses the saved April 2025 Kane County official HTML fixture with omitted Vote for N left null', async () => {
    const { bytes } = await readSavedSample(join(FIXTURES, 'il-kane-2025-04-01-contests-cut.html'));
    expect(isKaneOfficialHtml(bytes)).toBe(true);
    const tallies = parseKaneContestsHtml(bytes);
    expect(tallies.length).toBeGreaterThanOrEqual(5);

    const mayor = tallies.find((t) => t.contestName === 'CITY OF BATAVIA FOR MAYOR');
    expect(mayor).toBeDefined();
    expect(mayor?.magnitude).toBeNull();
    expect(mayor?.jurisdictionText).toBe('Kane County');
    expect(mayor?.candidates).toEqual([
      { name: 'Jeffery D. Schielke', partyText: 'IND', votes: 2838, writeIn: false },
      { name: 'Thomas M. Connelly', partyText: 'IND', votes: 2515, writeIn: false },
    ]);

    const twpTrustees = tallies.find((t) => t.contestName === 'AURORA TOWNSHIP FOR TRUSTEE');
    expect(twpTrustees).toBeDefined();
    expect(twpTrustees?.magnitude).toBeNull();
    expect(twpTrustees?.candidates.length).toBeGreaterThanOrEqual(4);

    const fire = tallies.find((t) =>
      t.contestName.includes('ELBURN & COUNTRYSIDE FIRE PROTECTION'),
    );
    expect(fire).toBeDefined();
    expect(fire?.candidates.length).toBeGreaterThanOrEqual(2);
  });

  it('rejects unofficial headings, empty HTML, and aggregate write-ins as candidates', () => {
    const unofficial = Buffer.from(
      '<html><body><h1>2025 Consolidated Election - Unofficial Contest Results</h1>' +
        '<div class="c"><h2>CITY OF GENEVA FOR MAYOR</h2>' +
        '<table class="results"><tbody>' +
        '<tr><td class="b">Jane Candidate (IND)</td><td>410</td></tr>' +
        '<tr><td class="b">Rejected write-ins </td><td>12</td></tr>' +
        '</tbody></table></div></body></html>',
      'utf8',
    );
    expect(isKaneOfficialHtml(unofficial)).toBe(false);
    const parsed = parseKaneContestsHtml(unofficial);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.candidates).toEqual([
      { name: 'Jane Candidate', partyText: 'IND', votes: 410, writeIn: false },
    ]);
    expect(parsed[0]?.writeInTotal).toBe(12);

    expect(() => parseKaneContestsHtml(Buffer.from('', 'utf8'))).toThrow(ResultsFormatError);
    expect(() => parseKaneContestsHtml(Buffer.from('<html><body></body></html>', 'utf8'))).toThrow(
      ResultsFormatError,
    );
  });

  it('lists verified historical dates and downloads through fetchDate', async () => {
    const { bytes } = await readSavedSample(join(FIXTURES, 'il-kane-2023-04-04-contests-cut.html'));
    const bucket = createMemoryBucket();
    const url = kaneContestsUrl('2023-04-04');
    const fetcher = htmlFetcher(bucket, new Map([[url, bytes]]));
    const ctx = createRunContext({
      env: ENV,
      now: new Date('2026-12-27T12:00:00.000Z'),
      bucket,
      fetcher,
      log: captureLogger().log,
    });

    expect(ilKaneResults.backfillListedDates).toBe(true);
    expect(ilKaneResults.countyScoped).toBe(true);
    expect(await ilKaneResults.listDates(ctx)).toEqual(KANE_ELECTION_DATES);
    expect(await ilKaneResults.fetchDate(ctx, '2021-04-06', null)).toBeNull();

    const stored = await ilKaneResults.fetchDate(ctx, '2023-04-04', null);
    expect(stored).not.toBeNull();
    if (stored === null) throw new Error('expected stored Kane export');
    expect(stored.url).toBe(url);
    expect(await ilKaneResults.certifiedStored?.(stored, bytes)).toBe(true);
  });
});
