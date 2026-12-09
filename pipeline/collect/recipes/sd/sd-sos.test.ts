import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../../env.ts';
import { SnapshotSidecarSchema } from '../../../crawlers/archiver.ts';
import { BrowserExportError } from '../../../lib/fetch/browser.ts';
import type { ExportResult, FormBrowserSession } from '../../../lib/fetch/browser.ts';
import type { BrowserPath, Fetcher } from '../../../lib/fetch/types.ts';
import type { PipelineFetcher } from '../../../lib/fetch/fetcher.ts';
import { createRunContext } from '../../../lib/runner.ts';
import { captureLogger } from '../../../testing/capture-log.ts';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';
import type { CollectContext } from '../../types.ts';
import {
  SD_EXPORT_CONTROL,
  SD_SETTLE_CONTROL,
  SD_SOS_HOST,
  SD_WHO_FILED_URL,
  collectSdCandidates,
  exportRows,
  sdSosRecipe,
} from './sd-sos.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');
const EXPORT = new Uint8Array(readFileSync(join(FIXTURES, 'sd-sos-who-filed-774.csv')));
/** The fixture's header with one column renamed to a voter-file column (a test-made variant). */
const VOTER_EXPORT = new Uint8Array(
  Buffer.from(Buffer.from(EXPORT).toString('utf8').replace('Ballot Order', 'Voter ID')),
);
/** A test body standing for a file that is not a CSV (a PDF's magic bytes); not a real answer. */
const PDF = new Uint8Array(Buffer.from('%PDF-1.7\nzz fixture\n'));

const ENV: PipelineEnv = Object.freeze({
  DATA_BUCKET: 'fixture',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'fixture',
  DATA_SECRET_ACCESS_KEY: 'fixture',
  S3_FORCE_PATH_STYLE: true,
  LOG_LEVEL: 'debug',
  PIPELINE_RUN_ID: null,
  FEC_API_KEY: null,
  PIPELINE_SCRATCH_URL: null,
  ANTHROPIC_API_KEY: null,
  AI_BUDGET_USD: null,
  AI_LABELS_BUDGET_USD: null,
  isCi: false,
});

type ExportCall = Parameters<FormBrowserSession['exportAfterChoices']>[0];

/** A form session whose export answers `answer`, recording each call. */
function fakeSession(answer: () => Promise<ExportResult>, calls: ExportCall[]): FormBrowserSession {
  const unused = (): never => {
    throw new Error('not used by this recipe');
  };
  return {
    readElectionIds: unused,
    exportDownload: unused,
    readSelectOptions: unused,
    readTablePages: unused,
    exportAfterChoices: (args) => {
      calls.push(args);
      return answer();
    },
    close: () => Promise.resolve(),
  };
}

function setup(answer: () => Promise<ExportResult>) {
  const bucket = createMemoryBucket();
  const calls: ExportCall[] = [];
  const session = fakeSession(answer, calls);
  const path: BrowserPath = {
    render: () => Promise.reject(new Error('not used by this recipe')),
    download: () => Promise.reject(new Error('not used by this recipe')),
    form: () => Promise.resolve(session),
    close: () => Promise.resolve(),
  };
  const fetcher = {
    userAgent: 'zz-fixture-agent',
  } as Partial<PipelineFetcher> as PipelineFetcher & Fetcher;
  const { log, lines } = captureLogger();
  const run = createRunContext({
    env: ENV,
    now: new Date('2026-12-09T20:26:44.000Z'),
    bucket,
    fetcher,
    log,
  });
  const ctx: CollectContext = {
    run,
    fetcher,
    browser: () => Promise.resolve(path),
    manifest: { add: () => undefined, flush: () => Promise.resolve() },
    state: 'SD',
    local: false,
  };
  return { ctx, bucket, calls, lines };
}

const exportOf =
  (bytes: Uint8Array): (() => Promise<ExportResult>) =>
  () =>
    Promise.resolve({
      bytes,
      suggestedName: 'csv-export.csv',
      finalUrl: 'data:text/csv;charset=utf-8,zz',
      status: 200,
    });

describe('exportRows', () => {
  it('counts the data rows under the header', () => {
    expect(exportRows(EXPORT)).toBe(0);
    // A test-made body standing for an export with rows; not a real answer.
    const body = `${Buffer.from(EXPORT).toString('utf8')}zz a,zz b,zz c,zz d,zz e,1\r\nzz f,zz g,zz h,zz i,zz j,2\r\n`;
    expect(exportRows(new Uint8Array(Buffer.from(body)))).toBe(2);
    expect(exportRows(new Uint8Array())).toBeNull();
  });
});

describe('collectSdCandidates', () => {
  it('presses the settle control, then the export, and stores the file at its raw/filings key', async () => {
    const { ctx, bucket, calls, lines } = setup(exportOf(EXPORT));
    const outcome = await collectSdCandidates(ctx);
    expect(calls).toEqual([
      {
        pageUrl: SD_WHO_FILED_URL,
        state: 'SD',
        choices: [],
        buttonText: SD_EXPORT_CONTROL,
        presses: [SD_SETTLE_CONTROL],
      },
    ]);
    const key = 'raw/filings/SD/2026-12-09/sd-sos/202644Z.csv';
    expect(outcome).toEqual({
      result: 'saved',
      rows: 0,
      files: [
        {
          key,
          sha256: createHash('sha256').update(EXPORT).digest('hex'),
          bytes: EXPORT.byteLength,
          contentType: 'text/csv',
          url: SD_WHO_FILED_URL,
          // The page's data: address holds the file itself and is never kept.
          finalUrl: SD_WHO_FILED_URL,
          fetchedAt: '2026-12-09T20:26:44.000Z',
          via: 'browser',
          capture: null,
        },
      ],
    });
    expect(Buffer.from((await bucket.getBytes(key)) ?? new Uint8Array()).equals(EXPORT)).toBe(true);
    expect(
      await bucket.getJson('raw/filings/SD/2026-12-09/sd-sos/202644Z.json', SnapshotSidecarSchema),
    ).toMatchObject({ url: SD_WHO_FILED_URL, bytes: EXPORT.byteLength, etag: null });
    // Only the list's raw/filings key and its sidecar are written.
    expect(bucket.keys()).toEqual([key, 'raw/filings/SD/2026-12-09/sd-sos/202644Z.json']);
    expect(lines.map((line) => line.raw).join('\n')).not.toContain('Contest');
  });

  it('reports a challenge with its marker and stores nothing', async () => {
    const { ctx, bucket } = setup(() =>
      Promise.reject(new BrowserExportError('challenge', 'document', 'cloudflare')),
    );
    expect(await collectSdCandidates(ctx)).toEqual({
      result: 'challenge',
      host: SD_SOS_HOST,
      marker: 'cloudflare',
    });
    expect(bucket.keys()).toEqual([]);
  });

  it('refuses a file with a voter-file column and stores nothing (R5)', async () => {
    const { ctx, bucket, lines } = setup(exportOf(VOTER_EXPORT));
    expect(await collectSdCandidates(ctx)).toEqual({ result: 'disallowed', reason: 'voter_file' });
    expect(bucket.keys()).toEqual([]);
    expect(lines.some((line) => line.parsed['event'] === 'browser.voter_file_refused')).toBe(true);
  });

  it('keeps no file that is not the CSV the control gives', async () => {
    const { ctx, bucket } = setup(exportOf(PDF));
    expect(await collectSdCandidates(ctx)).toEqual({ result: 'error', reason: 'not_csv' });
    expect(bucket.keys()).toEqual([]);
  });

  it('is registered as a candidate-list recipe of the sd-sos row', () => {
    expect(sdSosRecipe).toMatchObject({ sourceId: 'sd-sos', state: 'SD', sink: 'raw_filings' });
  });
});
