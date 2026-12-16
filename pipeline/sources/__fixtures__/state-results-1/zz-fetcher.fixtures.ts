// A fetcher for the state results readers' tests: it answers each URL from a fixed table of
// bodies (a missing URL is a 404), writes the body where the real fetcher would (the cache for a
// page, the given key for a download), and records every request. No request leaves the process.
import { createHash } from 'node:crypto';
import type { PipelineEnv } from '../../../env.ts';
import type { FetchRequest, FetchResult, Fetcher } from '../../../lib/fetch/types.ts';
import { createRunContext } from '../../../lib/runner.ts';
import type { RunContext } from '../../../lib/runner.ts';
import { captureLogger } from '../../../testing/capture-log.ts';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';

export const FIXTURE_ENV: PipelineEnv = Object.freeze({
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

export type TableFetcher = Fetcher & { readonly calls: FetchRequest[] };

/** A run context over a memory bucket whose fetcher answers from `bodies` (URL to bytes). */
export function tableContext(
  bodies: Readonly<Record<string, Uint8Array>>,
  now = '2026-12-14T12:00:00.000Z',
): { ctx: RunContext; fetcher: TableFetcher } {
  const bucket = createMemoryBucket();
  const calls: FetchRequest[] = [];
  const answer = async (req: FetchRequest, key: string | null): Promise<FetchResult> => {
    calls.push(req);
    const body = bodies[req.url];
    if (body === undefined) {
      return { kind: 'error', status: 404, reason: 'http_status' };
    }
    const sha256 = createHash('sha256').update(body).digest('hex');
    const cacheKey = key ?? `cache/raw/${sha256}.bin`;
    await bucket.putBytes(cacheKey, body, 'application/octet-stream');
    return {
      kind: 'ok',
      finalUrl: req.url,
      status: 200,
      contentType: null,
      etag: null,
      lastModified: null,
      sha256,
      bytes: body.byteLength,
      cacheKey,
    };
  };
  const fetcher: TableFetcher = {
    calls,
    fetch: (req) => answer(req, null),
    download: (req, key) => answer(req, key),
    stream: () => Promise.reject(new Error('no reader streams')),
  };
  const ctx = createRunContext({
    env: FIXTURE_ENV,
    now: new Date(now),
    bucket,
    fetcher,
    log: captureLogger().log,
  });
  return { ctx, fetcher };
}
