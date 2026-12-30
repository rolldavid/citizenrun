import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../../env.ts';
import type { Fetcher, FetchRequest } from '../../../lib/fetch/types.ts';
import { createRunContext } from '../../../lib/runner.ts';
import { captureLogger } from '../../../testing/capture-log.ts';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';
import { VA_ELECT_SCHEDULES, VA_SCHEDULES_PAGE } from '../../../sources/state-local-rosters/va.ts';
import {
  VA_ELECTION_WINNERS,
  VA_ENR_INDEX_URL,
} from '../../../sources/state-local-rosters/va-election-winners.ts';
import { READERS, readVirginiaSchedulesOnce } from './va.ts';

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

describe('VA local readers schedule sharing', () => {
  it('fetches Virginia seat schedules only once per RunContext when both schedule and election-winners readers run', async () => {
    const requestedUrls: string[] = [];
    const bucket = createMemoryBucket();
    const fetcher: Fetcher = {
      async fetch(request: FetchRequest) {
        requestedUrls.push(request.url);
        const body =
          request.url === VA_SCHEDULES_PAGE
            ? '<html><body>No PDF links</body></html>'
            : request.url === VA_ENR_INDEX_URL
              ? JSON.stringify({ id: 'jur-1', elections: [] })
              : '{}';
        const key = `cache/${String(requestedUrls.length)}`;
        const bytes = new TextEncoder().encode(body);
        const stored = await bucket.putBytes(key, bytes, 'text/html');
        return {
          kind: 'ok',
          status: 200,
          finalUrl: request.url,
          contentType: 'text/html',
          etag: null,
          lastModified: null,
          cacheKey: key,
          sha256: stored.sha256,
          bytes: stored.bytes,
        };
      },
      download() {
        throw new Error('unexpected download');
      },
      stream() {
        throw new Error('unexpected stream');
      },
    };

    const ctx = createRunContext({
      env: ENV,
      now: new Date('2026-12-29T12:00:00.000Z'),
      bucket,
      fetcher,
      log: captureLogger().log,
    });

    const schedulesReader = READERS.find(([k]) => k === VA_ELECT_SCHEDULES.key)?.[1];
    const winnersReader = READERS.find(([k]) => k === VA_ELECTION_WINNERS.key)?.[1];
    expect(schedulesReader).toBeDefined();
    expect(winnersReader).toBeDefined();
    if (schedulesReader === undefined || winnersReader === undefined) {
      throw new Error('missing VA reader');
    }

    const [schedA, schedB] = await Promise.all([
      readVirginiaSchedulesOnce(ctx),
      schedulesReader(ctx, null, []),
    ]);
    expect(schedA).toBe(schedB);

    await winnersReader(ctx, null, []);
    const scheduleFetches = requestedUrls.filter((url) => url === VA_SCHEDULES_PAGE);
    expect(scheduleFetches).toHaveLength(1);
    expect(requestedUrls).toContain(VA_ENR_INDEX_URL);
  });
});
