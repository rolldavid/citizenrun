import type { Readable } from 'node:stream';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import type { PipelineEnv } from '../env.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import type { MemoryBucket } from '../testing/memory-bucket.ts';
import { bucketKeys } from './bucket.ts';
import type { DataBucket } from './bucket.ts';
import {
  NO_FETCHER,
  createRunContext,
  readStageMeta,
  readStageRows,
  runStage,
  verifyStageOutput,
  verifiedStageMeta,
  StageCommitConflictError,
  StageOutputMismatchError,
} from './runner.ts';
import type { RunContext, StageId, StageModule, StageResult } from './runner.ts';

const ENV: PipelineEnv = Object.freeze({
  DATA_BUCKET: 'unused',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'unused',
  DATA_SECRET_ACCESS_KEY: 'unused',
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

const ReportSchema = z.strictObject({ count: z.int().min(0) });

type Behaviour = {
  skip?: boolean;
  throw?: boolean;
  failCheck?: boolean;
  report?: unknown;
  value?: number;
};

function context(
  bucket: MemoryBucket,
  runId: string,
): {
  ctx: RunContext;
  lines: ReturnType<typeof captureLogger>['lines'];
} {
  const { log, lines } = captureLogger();
  const ctx = createRunContext({
    env: { ...ENV, PIPELINE_RUN_ID: runId },
    now: new Date('2026-12-08T12:00:00.000Z'),
    bucket,
    fetcher: NO_FETCHER,
    log,
  });
  return { ctx, lines };
}

function stage(behaviour: Behaviour, calls: string[]): StageModule {
  return {
    id: 's13-records-congress',
    milestone: 15,
    blockingChecks: ['must_pass'],
    states: () => Promise.resolve(['US']),
    async run(_ctx, _state, opts): Promise<StageResult> {
      const file = await opts.out.writeRows('roll_calls', [
        { key: 'a', value: behaviour.value ?? 1 },
      ]);
      if (opts.out.writeJson === undefined) throw new Error('the runner gives writeJson');
      const report = await opts.out.writeJson(
        'report.json',
        behaviour.report ?? { count: 1 },
        ReportSchema,
      );
      if (behaviour.throw === true) throw new RangeError('fixture failure');
      return {
        ...(behaviour.skip === true ? { skipped: true as const } : {}),
        files: [file, report],
        checks: [{ name: 'must_pass', passed: behaviour.failCheck !== true, detail: 'fixture' }],
        datasets: {},
      };
    },
    afterCommit(_ctx, state) {
      calls.push(state);
      return Promise.resolve();
    },
  };
}

function objectBytes(bucket: MemoryBucket, key: string): Promise<Uint8Array | null> {
  return bucket.getBytes(key);
}

describe('stage 13 in the runner', () => {
  it('stage ids of stage 13', () => {
    expectTypeOf<'s13-records-congress'>().toExtend<StageId>();
    expectTypeOf<'s13-records-openstates'>().toExtend<StageId>();
    expectTypeOf<'s13-records'>().toExtend<StageId>();
    expectTypeOf<'s13-own-words'>().toExtend<StageId>();
    expectTypeOf<'s13-records-local'>().toExtend<StageId>();
  });

  it('a skipped state keeps its output', async () => {
    const bucket = createMemoryBucket();
    const calls: string[] = [];
    const first = context(bucket, 'run-one');
    expect(
      (await runStage(stage({ value: 1 }, calls), first.ctx, 'all', { dryRun: false })).exitCode,
    ).toBe(0);
    const metaBefore = await objectBytes(
      bucket,
      bucketKeys.stageMeta('s13-records-congress', 'US'),
    );
    const rowsBefore = await objectBytes(
      bucket,
      bucketKeys.stageOut('s13-records-congress', 'US', 'roll_calls.ndjson.gz'),
    );

    const second = context(bucket, 'run-two');
    const result = await runStage(stage({ skip: true, value: 2 }, calls), second.ctx, 'all', {
      dryRun: false,
    });
    expect(result.exitCode).toBe(0);
    expect(result.summaries.map((summary) => summary.status)).toEqual(['skipped']);
    expect(await objectBytes(bucket, bucketKeys.stageMeta('s13-records-congress', 'US'))).toEqual(
      metaBefore,
    );
    expect(
      await objectBytes(
        bucket,
        bucketKeys.stageOut('s13-records-congress', 'US', 'roll_calls.ndjson.gz'),
      ),
    ).toEqual(rowsBefore);
    expect(bucket.keys().filter((key) => key.includes('_failed-'))).toEqual([]);
    expect(bucket.keys().filter((key) => key.includes('.part-'))).toEqual([]);
    expect(second.lines.map((line) => line.parsed['event'])).toContain('stage.skipped');
    // afterCommit ran for the first run only.
    expect(calls).toEqual(['US']);
  });

  it('afterCommit runs after _meta.json only', async () => {
    const calls: string[] = [];
    const seenMeta: boolean[] = [];
    const bucket = createMemoryBucket();
    const watched = stage({}, calls);
    const module: StageModule = {
      ...watched,
      async afterCommit(ctx, state) {
        seenMeta.push((await readStageMeta(ctx.bucket, 's13-records-congress', state)) !== null);
        calls.push(state);
      },
    };
    expect(
      (await runStage(module, context(bucket, 'run-a').ctx, 'all', { dryRun: false })).exitCode,
    ).toBe(0);
    expect(calls).toEqual(['US']);
    expect(seenMeta).toEqual([true]);

    for (const behaviour of [{ throw: true }, { failCheck: true }, { skip: true }]) {
      const before = calls.length;
      await runStage(stage(behaviour, calls), context(createMemoryBucket(), 'run-b').ctx, 'all', {
        dryRun: false,
      });
      expect(calls.length, JSON.stringify(behaviour)).toBe(before);
    }
    const dry = createMemoryBucket({ dryRun: true });
    await runStage(stage({}, calls), context(dry, 'run-c').ctx, 'all', { dryRun: true });
    expect(calls).toEqual(['US']);
  });

  it('writeJson lists the file in _meta.json', async () => {
    const bucket = createMemoryBucket();
    const { ctx } = context(bucket, 'run-json');
    expect(
      (await runStage(stage({ report: { count: 3 } }, []), ctx, 'all', { dryRun: false })).exitCode,
    ).toBe(0);
    const meta = await readStageMeta(bucket, 's13-records-congress', 'US');
    const entry = meta?.files.find((file) => file.name === 'report.json');
    const bytes = await objectBytes(
      bucket,
      bucketKeys.stageOut('s13-records-congress', 'US', 'report.json'),
    );
    expect(bytes).not.toBeNull();
    expect(JSON.parse(Buffer.from(bytes ?? new Uint8Array()).toString('utf8'))).toEqual({
      count: 3,
    });
    expect(entry?.rows).toBe(1);
    const { createHash } = await import('node:crypto');
    expect(entry?.sha256).toBe(
      createHash('sha256')
        .update(bytes ?? new Uint8Array())
        .digest('hex'),
    );
    expect(await verifyStageOutput(bucket, 's13-records-congress', 'US')).toBe(true);

    // A value that fails its schema throws before any part is written.
    const failing = createMemoryBucket();
    const written: string[] = [];
    const module: StageModule = {
      ...stage({}, []),
      async run(_ctx, _state, opts) {
        if (opts.out.writeJson === undefined) throw new Error('the runner gives writeJson');
        await opts.out.writeJson('report.json', { count: -1 }, ReportSchema);
        written.push('after');
        return { files: [], checks: [], datasets: {} };
      },
    };
    const result = await runStage(module, context(failing, 'run-bad').ctx, 'all', {
      dryRun: false,
    });
    expect(result.exitCode).toBe(1);
    expect(written).toEqual([]);
    expect(failing.keys().filter((key) => key.includes('report.json'))).toEqual([]);
  });

  it('a JSON name with hyphens is written and listed in _meta.json', async () => {
    const bucket = createMemoryBucket();
    const module: StageModule = {
      ...stage({}, []),
      async run(_ctx, _state, opts) {
        if (opts.out.writeJson === undefined) throw new Error('the runner gives writeJson');
        const file = await opts.out.writeJson('report-own-words.json', { count: 2 }, ReportSchema);
        return { files: [file], checks: [], datasets: {} };
      },
    };
    const result = await runStage(module, context(bucket, 'run-hyphen').ctx, 'all', {
      dryRun: false,
    });
    expect(result.exitCode).toBe(0);
    const meta = await readStageMeta(bucket, 's13-records-congress', 'US');
    expect(meta?.files.map((file) => file.name)).toEqual(['report-own-words.json']);
    expect(
      await objectBytes(
        bucket,
        bucketKeys.stageOut('s13-records-congress', 'US', 'report-own-words.json'),
      ),
    ).not.toBeNull();
    expect(await verifyStageOutput(bucket, 's13-records-congress', 'US')).toBe(true);
  });

  it('pins the verified manifest while reading, rejecting a later rewrite or different scope', async () => {
    const bucket = createMemoryBucket();
    const scope = 's13-records-congress';
    const schema = z.strictObject({ key: z.string(), value: z.int() });
    const run = async (value: number) => {
      const { ctx } = context(bucket, 'revision-' + String(value));
      expect((await runStage(stage({ value }, []), ctx, 'all', { dryRun: false })).exitCode).toBe(
        0,
      );
    };
    await run(1);
    const snapshot = await verifiedStageMeta(bucket, scope, 'US');
    if (!snapshot) throw new Error('missing fixture');
    await run(2);
    const read = async (state: string) => {
      const output = [];
      for await (const row of readStageRows(bucket, scope, state, 'roll_calls', schema, snapshot))
        output.push(row);
      return output;
    };
    await expect(read('US')).rejects.toThrow(StageOutputMismatchError);
    await expect(read('ZZ')).rejects.toThrow(StageOutputMismatchError);
    expect(await verifyStageOutput(bucket, scope, 'US')).toBe(true);
  });

  it('destroys the underlying bucket stream when readStageRows breaks early', async () => {
    const bucket = createMemoryBucket();
    const module: StageModule = {
      ...stage({}, []),
      async run(_ctx, _state, opts) {
        const file = await opts.out.writeRows(
          'roll_calls',
          Array.from({ length: 200 }, (_, i) => ({ key: `k-${String(i)}`, value: i })),
        );
        return { files: [file], checks: [], datasets: {} };
      },
    };
    expect(
      (await runStage(module, context(bucket, 'run-early-break').ctx, 'all', { dryRun: false }))
        .exitCode,
    ).toBe(0);

    const opened: Readable[] = [];
    const trackingBucket: DataBucket = {
      ...bucket,
      async getStream(key) {
        const found = await bucket.getStream(key);
        if (found !== null && key.endsWith('roll_calls.ndjson.gz')) {
          opened.push(found.body);
        }
        return found;
      },
    };
    const RowSchema = z.strictObject({ key: z.string(), value: z.int() });
    const seen: string[] = [];
    for await (const row of readStageRows(
      trackingBucket,
      's13-records-congress',
      'US',
      'roll_calls',
      RowSchema,
    )) {
      seen.push(row.key);
      break;
    }
    expect(seen).toEqual(['k-0']);
    expect(opened).toHaveLength(1);
    expect(opened[0]?.destroyed).toBe(true);
  });

  it('aborts a partial stage rewrite when another run updates _meta.json before commit', async () => {
    const bucket = createMemoryBucket();
    const initial = context(bucket, 'run-initial');
    expect(
      (await runStage(stage({ value: 1 }, []), initial.ctx, 'all', { dryRun: false })).exitCode,
    ).toBe(0);

    // Concurrent writer commits while a partial rewrite is executing.
    const partial = context(bucket, 'run-partial');
    const concurrentModule: StageModule = {
      ...stage({}, []),
      async run(_ctx, _state, opts) {
        const file = await opts.out.writeRows('roll_calls', [{ key: 'a', value: 99 }]);
        if (opts.out.writeJson === undefined) throw new Error('the runner gives writeJson');
        const report = await opts.out.writeJson('report.json', { count: 99 }, ReportSchema);
        // Simulate another job finishing and committing _meta.json before this job commits.
        const winner = context(bucket, 'run-winner');
        expect(
          (await runStage(stage({ value: 2 }, []), winner.ctx, 'all', { dryRun: false })).exitCode,
        ).toBe(0);
        return {
          files: [file, report],
          checks: [{ name: 'must_pass', passed: true, detail: 'fixture' }],
          datasets: {},
        };
      },
    };

    await expect(
      runStage(concurrentModule, partial.ctx, 'all', { dryRun: false, part: 'websites' }),
    ).rejects.toThrow(StageCommitConflictError);

    // The concurrent winner's files and _meta.json remain intact and valid; partial parts are gone.
    expect((await readStageMeta(bucket, 's13-records-congress', 'US'))?.run_id).toBe('run-winner');
    expect(await verifyStageOutput(bucket, 's13-records-congress', 'US')).toBe(true);
    expect(bucket.keys().filter((key) => key.includes('.part-'))).toEqual([]);
    expect(
      partial.lines.find((line) => line.parsed.event === 'stage.commit_conflict')?.parsed,
    ).toMatchObject({
      expectedRunId: 'run-initial',
      actualRunId: 'run-winner',
    });

    // A partial rewrite with no concurrent overwrite commits cleanly.
    const cleanPartial = context(bucket, 'run-partial-clean');
    expect(
      (
        await runStage(stage({ value: 3 }, []), cleanPartial.ctx, 'all', {
          dryRun: false,
          refresh: 'budgets',
        })
      ).exitCode,
    ).toBe(0);
    expect((await readStageMeta(bucket, 's13-records-congress', 'US'))?.run_id).toBe(
      'run-partial-clean',
    );
    expect(await verifyStageOutput(bucket, 's13-records-congress', 'US')).toBe(true);
  });
});

describe('a failed state in the log', () => {
  function failing(error: Error, where: 'run' | 'afterCommit'): StageModule {
    const base = stage({}, []);
    return where === 'run'
      ? { ...base, run: () => Promise.reject(error) }
      : { ...base, afterCommit: () => Promise.reject(error) };
  }

  async function failedLine(module: StageModule): Promise<Record<string, unknown> | undefined> {
    const { ctx, lines } = context(createMemoryBucket(), 'run-failed');
    expect((await runStage(module, ctx, 'all', { dryRun: false })).exitCode).toBe(1);
    return lines.find((line) => line.parsed.event === 'stage.failed')?.parsed;
  }

  it('carries the code and message of an error whose class is only Error', async () => {
    const reset = Object.assign(new Error('aborted'), { code: 'ECONNRESET' });
    expect(await failedLine(failing(reset, 'run'))).toMatchObject({
      errorClass: 'Error',
      errorCode: 'ECONNRESET',
      errorMessage: 'aborted',
    });
    expect(await failedLine(failing(reset, 'afterCommit'))).toMatchObject({
      errorClass: 'Error',
      errorCode: 'ECONNRESET',
      errorMessage: 'aborted',
      afterCommit: true,
    });
  });

  it('masks coordinates, addresses and emails in the message', async () => {
    const error = new Error('no ring at 37.5407,-77.4360 or 1200 East Main Street for a@b.example');
    const { ctx, lines } = context(createMemoryBucket(), 'run-masked');
    await runStage(failing(error, 'run'), ctx, 'all', { dryRun: false });
    const line = lines.find((entry) => entry.parsed.event === 'stage.failed');
    expect(line?.parsed.errorMessage).toBe('no ring at [number],[number] or [address] for [email]');
    expect(line?.raw).not.toMatch(/37\.5407|77\.4360|Main Street|a@b/);
  });
});
