import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RunRecordSchema } from '@citizenrun/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultCliDeps, main } from '../cli.ts';
import type { CliDeps } from '../cli.ts';
import { loadEnv } from '../env.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import type { BucketConfig, DataBucket } from './bucket.ts';
import { bucketKeys } from './bucket.ts';

let dir: string;

beforeEach(async () => {
  await resetStorage();
  dir = await mkdtemp(join(tmpdir(), 'run-record-'));
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

/** The command line's dependencies, with the environment of `config`'s bucket. */
function depsFor(config: BucketConfig, endpoint: string = config.endpoint) {
  const { log, lines } = captureLogger();
  const deps: CliDeps = {
    ...defaultCliDeps(),
    makeLogger: () => log,
    makeFetcher: () => Promise.reject(new Error('these commands make no request')),
    loadEnv: (envLog) =>
      loadEnv(
        {
          DATA_BUCKET: config.bucket,
          DATA_ENDPOINT: endpoint,
          DATA_REGION: config.region,
          DATA_ACCESS_KEY_ID: config.accessKeyId,
          DATA_SECRET_ACCESS_KEY: config.secretAccessKey,
          S3_FORCE_PATH_STYLE: 'true',
          FEC_API_KEY: 'fixture-key',
          ANTHROPIC_API_KEY: 'fixture-ai-key',
        },
        envLog,
      ),
  };
  return { deps, lines };
}

async function recordKeys(bucket: DataBucket): Promise<string[]> {
  const keys: string[] = [];
  for await (const info of bucket.list(bucketKeys.runRecordsPrefix())) {
    keys.push(info.key);
  }
  return keys.sort();
}

describe('the run record', () => {
  it('one record per run', async () => {
    const { bucket, config } = await getTestBucket('data');
    const { deps } = depsFor(config);
    const before = new Date();
    expect(await main(['housekeeping'], deps)).toBe(0);
    const keys = await recordKeys(bucket);
    expect(keys).toHaveLength(1);
    const [key] = keys;
    const record = await bucket.getJson(key ?? '', RunRecordSchema);
    expect(record).toMatchObject({
      command: 'housekeeping',
      scope: null,
      trigger: 'hand',
      exit_code: 0,
      outcome: 'success',
    });
    // The record lies under the UTC day the run started.
    expect(key).toBe(
      bucketKeys.runRecord(record?.started_at.slice(0, 10) ?? '', record?.record_id ?? ''),
    );
    expect(Date.parse(record?.started_at ?? '')).toBeGreaterThanOrEqual(before.getTime() - 1000);

    // A dry run writes none.
    expect(await main(['housekeeping', '--dry-run'], deps)).toBe(0);
    expect(await recordKeys(bucket)).toEqual(keys);

    // A second run writes a second record.
    expect(await main(['housekeeping'], deps)).toBe(0);
    expect(await recordKeys(bucket)).toHaveLength(2);
  }, 60_000);

  it('a failed record write leaves the exit code', async () => {
    const { config } = await getTestBucket('data');
    // A store that does not answer: the command itself touches no bucket, the record's write fails.
    const { deps, lines } = depsFor(config, 'http://127.0.0.1:9');
    const out = join(dir, 'plan.json');
    expect(await main(['crawl', '--state', 'NC', '--plan-out', out], deps)).toBe(0);
    expect(
      lines
        .filter((line) => line.parsed.event === 'run_record.write_failed')
        .map((line) => line.parsed.level),
    ).toEqual(['warn']);
  }, 60_000);
});
