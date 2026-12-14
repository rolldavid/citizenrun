import { beforeEach, describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../env.ts';
import { bucketKeys, createDataBucket } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import { NO_FETCHER, createRunContext, runStage } from '../lib/runner.ts';
import type { RunContext, StageModule } from '../lib/runner.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { getTestBucket, resetStorage, testRunId } from '../testing/setup.ts';
import {
  readPreviousReport,
  readRecordsRows,
  writeIngestReport,
  writeRecordsRows,
  writeRecordsState,
} from './io.ts';
import { ClerkCheckRowSchema, CongressCountRowSchema, VersionMapRowSchema } from './rows.ts';
import type { ClerkCheckRow, CongressCountRow, RecordsIngestReport } from './rows.ts';
import type { VersionMapRow } from './types.ts';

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

const HEX = 'b'.repeat(64);
const VERSION_MAP_KEY = 'pipeline-state/records/version-map/us-house.ndjson.gz';

const CHECKS: ClerkCheckRow[] = [
  {
    roll_call_key: 'house:119:1:17',
    status: 'ok',
    xml_sha256: HEX,
    disagreements: 0,
    missing_members: 0,
    fetched_at: '2026-12-08T12:00:00.000Z',
  },
  {
    roll_call_key: 'house:119:1:18',
    status: 'not_yet',
    xml_sha256: null,
    disagreements: 0,
    missing_members: 0,
    fetched_at: null,
  },
];
const COUNTS: CongressCountRow[] = [{ congress: 119, chamber: 'house', roll_calls: 2 }];
const REPORT: RecordsIngestReport = {
  stage: 's13-records-congress',
  scope: 'US',
  run_id: 'fixture-run',
  transport: 'fetch',
  counts: { roll_calls: 2 },
  rates: { link_rate: 1 },
  source_hosts: ['voteview.com'],
  fallbacks: ['senate_voteview_only'],
  senate_lis: { status: 'refused', http_status: 403, roll_call_key: null, xml_sha256: null },
};

function mapRow(text: string): VersionMapRow {
  return {
    roll_call_key: 'house:119:1:17',
    measure_key: 'congress:119:hr:23',
    version_key: 'congress:119:hr:23@eh',
    text_basis: 'whole',
    text_sha256: text,
    division_text_sha256: [],
    full_text_sha256: text,
    raw_sha256: null,
    reason: null,
  };
}

async function context(): Promise<{ ctx: RunContext; bucket: DataBucket }> {
  const { config } = await getTestBucket('data');
  const { log } = captureLogger();
  const bucket = createDataBucket(config, { dryRun: false, log });
  const ctx = createRunContext({
    env: { ...ENV, PIPELINE_RUN_ID: testRunId() },
    now: new Date('2026-12-08T12:00:00.000Z'),
    bucket,
    fetcher: NO_FETCHER,
    log,
  });
  return { ctx, bucket };
}

function ingestStage(opts: { throwBeforeMeta?: boolean; text: string }): StageModule {
  return {
    id: 's13-records-congress',
    milestone: 15,
    blockingChecks: [],
    states: () => Promise.resolve(['US']),
    async run(_ctx, _state, runOpts) {
      const checks = await writeRecordsRows(
        runOpts.out,
        'clerk_checks',
        ClerkCheckRowSchema,
        CHECKS,
      );
      const counts = await writeRecordsRows(
        runOpts.out,
        'congress_counts',
        CongressCountRowSchema,
        (async function* () {
          await Promise.resolve();
          yield* COUNTS;
        })(),
      );
      await writeIngestReport(runOpts.out, REPORT);
      if (opts.throwBeforeMeta === true) {
        throw new RangeError('fixture failure');
      }
      return {
        files: [
          { name: 'clerk_checks', ...checks },
          { name: 'congress_counts', ...counts },
        ],
        checks: [],
        datasets: {},
      };
    },
    async afterCommit(ctx) {
      await writeRecordsState(ctx, VERSION_MAP_KEY, [mapRow(opts.text)], VersionMapRowSchema);
    },
  };
}

async function collect<T>(rows: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const row of rows) out.push(row);
  return out;
}

beforeEach(async () => {
  await resetStorage();
});

describe('records ingest I/O', () => {
  it('writes and reads back', async () => {
    const { ctx } = await context();
    const result = await runStage(ingestStage({ text: HEX }), ctx, ['US'], { dryRun: false });
    expect(result.exitCode).toBe(0);
    expect(
      await collect(
        readRecordsRows(ctx, 's13-records-congress', 'US', 'clerk_checks', ClerkCheckRowSchema),
      ),
    ).toEqual(CHECKS);
    expect(
      await collect(
        readRecordsRows(
          ctx,
          's13-records-congress',
          'US',
          'congress_counts',
          CongressCountRowSchema,
        ),
      ),
    ).toEqual(COUNTS);
    expect(await readPreviousReport(ctx, 's13-records-congress', 'US')).toEqual(REPORT);
    // A file the output does not list reads as nothing.
    expect(
      await collect(
        readRecordsRows(ctx, 's13-records-congress', 'US', 'selection', ClerkCheckRowSchema),
      ),
    ).toEqual([]);
  });

  it('reads nothing without _meta', async () => {
    const { ctx, bucket } = await context();
    await bucket.putBytes(
      bucketKeys.stageOut('s13-records-congress', 'US', 'clerk_checks.ndjson.gz'),
      encodeNdjsonGz(CHECKS),
      'application/gzip',
    );
    expect(
      await collect(
        readRecordsRows(ctx, 's13-records-congress', 'US', 'clerk_checks', ClerkCheckRowSchema),
      ),
    ).toEqual([]);
    expect(await readPreviousReport(ctx, 's13-records-congress', 'US')).toBeNull();
  });

  it('state written after meta', async () => {
    const { ctx, bucket } = await context();
    expect(
      (await runStage(ingestStage({ text: HEX }), ctx, ['US'], { dryRun: false })).exitCode,
    ).toBe(0);
    const before = await bucket.getBytes(VERSION_MAP_KEY);
    expect(before).not.toBeNull();

    const failed = await runStage(
      ingestStage({ text: 'c'.repeat(64), throwBeforeMeta: true }),
      ctx,
      ['US'],
      { dryRun: false },
    );
    expect(failed.exitCode).toBe(1);
    expect(await bucket.getBytes(VERSION_MAP_KEY)).toEqual(before);
    expect(await readPreviousReport(ctx, 's13-records-congress', 'US')).toEqual(REPORT);
  });

  it('refuses a key outside pipeline-state/records/', async () => {
    const { ctx } = await context();
    await expect(
      writeRecordsState(ctx, 'pipeline-state/funding/x.ndjson.gz', [], VersionMapRowSchema),
    ).rejects.toThrow(RangeError);
  });
});
