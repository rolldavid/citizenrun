import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../env.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { createRunContext } from '../../lib/runner.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { SOURCE, SOURCE_IDS } from './fl.ts';
import { ResultsFormatError } from './types.ts';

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

/** A fetcher that records every call and answers none. */
function recordingFetcher(): Fetcher & { calls: FetchRequest[] } {
  const calls: FetchRequest[] = [];
  const refuse = (req: FetchRequest) => {
    calls.push(req);
    return Promise.reject(new Error('a terms source makes no request'));
  };
  return { calls, fetch: refuse, download: refuse, stream: refuse };
}

describe('fl-dos-results', () => {
  it('a terms source makes no request', async () => {
    const fetcher = recordingFetcher();
    const ctx = createRunContext({
      env: ENV,
      now: new Date('2026-12-06T12:00:00.000Z'),
      bucket: createMemoryBucket(),
      fetcher,
      log: captureLogger().log,
    });
    expect(SOURCE).toMatchObject({
      id: 'fl-dos-results',
      state: 'FL',
      status: 'terms',
      resolver: 'inventory',
      certifiedLabel: null,
    });
    expect(await SOURCE.listDates(ctx)).toBeNull();
    expect(await SOURCE.fetchDate(ctx, '2024-11-05', null)).toBeNull();
    expect(fetcher.calls).toEqual([]);
  });

  it('no layout is known, so every file is refused', async () => {
    await expect(
      SOURCE.parse(new Uint8Array(Buffer.from('a,b\r\n1,2\r\n', 'utf8')), '2024-11-05'),
    ).rejects.toThrow(ResultsFormatError);
  });

  it('its entry records the terms that refuse it and no certified label', async () => {
    const entry = (await loadSources()).find((s) => s.id === SOURCE_IDS[0]);
    expect(entry).toMatchObject({ state: 'FL', results_host: true });
    expect(entry?.basis).toMatch(/^terms forbid/u);
    expect(entry?.certified_label ?? null).toBeNull();
  });
});
