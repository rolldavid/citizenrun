import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { PipelineEnv } from '../../env.ts';
import { bucketKeys } from '../../lib/bucket.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import { encodeNdjsonGz } from '../../lib/ndjson.ts';
import { NO_FETCHER, StageMetaSchema, createRunContext } from '../../lib/runner.ts';
import type { RunContext, StageMeta } from '../../lib/runner.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { StageFileInvalid, loadStageRows } from './stage-io.ts';

const ENV: PipelineEnv = Object.freeze({
  DATA_BUCKET: 'unused',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'unused',
  DATA_SECRET_ACCESS_KEY: 'unused',
  S3_FORCE_PATH_STYLE: true,
  LOG_LEVEL: 'debug',
  PIPELINE_RUN_ID: 'test-run',
  FEC_API_KEY: null,
  PIPELINE_SCRATCH_URL: null,
  ANTHROPIC_API_KEY: null,
  AI_BUDGET_USD: null,
  AI_LABELS_BUDGET_USD: null,
  isCi: false,
});

const RowSchema = z.strictObject({ key: z.string(), value: z.int() });

function makeMeta(sha256: string, rows: number, runId = 'run-1'): StageMeta {
  return {
    stage: 's09-local',
    state: 'NY',
    run_id: runId,
    started_at: '2026-12-24T17:18:00.000Z',
    finished_at: '2026-12-24T17:19:12.000Z',
    git_sha: '0000000000000000000000000000000000000000',
    datasets: {},
    files: [{ name: 'people', rows, sha256 }],
    checks: [],
  };
}

function makeCtx(bucket: DataBucket): {
  ctx: RunContext;
  lines: ReturnType<typeof captureLogger>['lines'];
} {
  const { log, lines } = captureLogger();
  return {
    ctx: createRunContext({
      env: ENV,
      now: new Date('2026-12-24T17:19:12.619Z'),
      bucket,
      fetcher: NO_FETCHER,
      log,
    }),
    lines,
  };
}

function sha256Of(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

describe('loadStageRows hash-mismatch retry', () => {
  it('recovers cleanly on retry when a concurrent stage write finishes updating _meta.json', async () => {
    const bucket = createMemoryBucket();
    const oldBytes = encodeNdjsonGz([{ key: 'old', value: 1 }]);
    const newBytes = encodeNdjsonGz([
      { key: 'new-1', value: 10 },
      { key: 'new-2', value: 20 },
    ]);
    const oldMeta = makeMeta(sha256Of(oldBytes), 1, 'run-old');
    const newMeta = makeMeta(sha256Of(newBytes), 2, 'run-new');

    const metaKey = bucketKeys.stageMeta('s09-local', 'NY');
    const fileKey = bucketKeys.stageOut('s09-local', 'NY', 'people.ndjson.gz');

    // Stage writer has already promoted the new people file, while _meta.json still reflects the prior run.
    await bucket.putJson(metaKey, oldMeta, StageMetaSchema);
    await bucket.putBytes(fileKey, newBytes, 'application/gzip');

    // Intercept the second _meta.json read (after retry backoff) to simulate the writer committing _meta.json.
    let metaReads = 0;
    const racingBucket: DataBucket = {
      ...bucket,
      async getJson(key, schema) {
        if (key === metaKey) {
          metaReads += 1;
          if (metaReads === 2) {
            await bucket.putJson(metaKey, newMeta, StageMetaSchema);
          }
        }
        return bucket.getJson(key, schema);
      },
    };

    const { ctx, lines } = makeCtx(racingBucket);
    const rows = await loadStageRows(ctx, 's09-local', 'NY', 'people', RowSchema, undefined, {
      retryDelayMs: 0,
    });
    expect(rows).toEqual([
      { key: 'new-1', value: 10 },
      { key: 'new-2', value: 20 },
    ]);
    expect(metaReads).toBe(2);
    expect(lines.some((line) => line.parsed.event === 'stage_io.mismatch_retry')).toBe(true);
  });

  it('recovers cleanly when a pinned snapshot went stale during a concurrent stage write', async () => {
    const bucket = createMemoryBucket();
    const oldBytes = encodeNdjsonGz([{ key: 'old', value: 1 }]);
    const newBytes = encodeNdjsonGz([{ key: 'fresh', value: 2 }]);
    const oldMeta = makeMeta(sha256Of(oldBytes), 1, 'run-old');
    const newMeta = makeMeta(sha256Of(newBytes), 1, 'run-new');

    await bucket.putJson(bucketKeys.stageMeta('s09-local', 'NY'), newMeta, StageMetaSchema);
    await bucket.putBytes(
      bucketKeys.stageOut('s09-local', 'NY', 'people.ndjson.gz'),
      newBytes,
      'application/gzip',
    );

    const { ctx, lines } = makeCtx(bucket);
    const rows = await loadStageRows(ctx, 's09-local', 'NY', 'people', RowSchema, oldMeta, {
      retryDelayMs: 0,
    });
    expect(rows).toEqual([{ key: 'fresh', value: 2 }]);
    expect(lines.some((line) => line.parsed.event === 'stage_io.mismatch_retry')).toBe(true);
  });

  it('still throws StageFileInvalid after one retry when a stage file is genuinely corrupt', async () => {
    const bucket = createMemoryBucket();
    const expectedBytes = encodeNdjsonGz([{ key: 'expected', value: 1 }]);
    const corruptBytes = encodeNdjsonGz([{ key: 'tampered', value: 99 }]);
    const meta = makeMeta(sha256Of(expectedBytes), 1, 'run-1');

    await bucket.putJson(bucketKeys.stageMeta('s09-local', 'NY'), meta, StageMetaSchema);
    await bucket.putBytes(
      bucketKeys.stageOut('s09-local', 'NY', 'people.ndjson.gz'),
      corruptBytes,
      'application/gzip',
    );

    let streamReads = 0;
    const trackedBucket: DataBucket = {
      ...bucket,
      async getStream(key) {
        streamReads += 1;
        return bucket.getStream(key);
      },
    };

    const { ctx, lines } = makeCtx(trackedBucket);
    const error: unknown = await loadStageRows(
      ctx,
      's09-local',
      'NY',
      'people',
      RowSchema,
      undefined,
      { retryDelayMs: 0 },
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(StageFileInvalid);
    expect((error as StageFileInvalid).message).toContain(
      's09-local/NY/people does not match its _meta.json',
    );
    // Initial attempt plus exactly one retry.
    expect(streamReads).toBe(2);
    expect(lines.filter((line) => line.parsed.event === 'stage_io.mismatch_retry')).toHaveLength(1);
  });

  it('does not retry when a line fails schema validation', async () => {
    const bucket = createMemoryBucket();
    const badSchemaBytes = encodeNdjsonGz([{ key: 'bad', value: 'not-an-int' }]);
    const meta = makeMeta(sha256Of(badSchemaBytes), 1, 'run-1');

    await bucket.putJson(bucketKeys.stageMeta('s09-local', 'NY'), meta, StageMetaSchema);
    await bucket.putBytes(
      bucketKeys.stageOut('s09-local', 'NY', 'people.ndjson.gz'),
      badSchemaBytes,
      'application/gzip',
    );

    const { ctx, lines } = makeCtx(bucket);
    const error: unknown = await loadStageRows(
      ctx,
      's09-local',
      'NY',
      'people',
      RowSchema,
      undefined,
      { retryDelayMs: 0 },
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(StageFileInvalid);
    expect((error as StageFileInvalid).lineNumber).toBe(1);
    expect(lines.some((line) => line.parsed.event === 'stage_io.mismatch_retry')).toBe(false);
  });
});
