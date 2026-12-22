import { OpsSnapshotSchema } from '@citizenrun/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FIXTURE_VERSION } from '../bundle/__fixtures__/coverage-report/zz-stats.fixtures.ts';
import { defaultCliDeps, main } from '../cli.ts';
import type { CliDeps } from '../cli.ts';
import { loadEnv } from '../env.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { BucketConfig, DataBucket } from '../lib/bucket.ts';
import { repoRoot } from '../lib/paths.ts';
import { resetRunCounts } from '../lib/run-record.ts';
import { fixtureContext } from '../owner-saves/__fixtures__/zz-fixtures.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import {
  WATCHED_PATH,
  writeCoverageAndSaves,
  writeCrawlAndFreshness,
} from './__fixtures__/zz-home.ts';
import { runOpsSnapshot } from './snapshot.ts';

let printed: string[];

beforeEach(async () => {
  await resetStorage();
  resetRunCounts();
  printed = [];
  vi.spyOn(console, 'log').mockImplementation((line: unknown) => {
    printed.push(String(line));
  });
  vi.spyOn(console, 'error').mockImplementation((line: unknown) => {
    printed.push(String(line));
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function allKeys(bucket: DataBucket): Promise<string[]> {
  const out: string[] = [];
  for await (const info of bucket.list('')) out.push(info.key);
  return out.sort();
}

/** The command line over `config`'s bucket; the snapshot makes no request. */
function depsFor(config: BucketConfig): CliDeps {
  const { log } = captureLogger();
  return {
    ...defaultCliDeps(),
    makeLogger: () => log,
    makeFetcher: () => Promise.reject(new Error('the snapshot makes no request')),
    loadEnv: (envLog) =>
      loadEnv(
        {
          DATA_BUCKET: config.bucket,
          DATA_ENDPOINT: config.endpoint,
          DATA_REGION: config.region,
          DATA_ACCESS_KEY_ID: config.accessKeyId,
          DATA_SECRET_ACCESS_KEY: config.secretAccessKey,
          S3_FORCE_PATH_STYLE: 'true',
        },
        envLog,
      ),
  };
}

describe('ops-snapshot', () => {
  it('writes and validates', async () => {
    const { bucket } = await getTestBucket('data');
    await writeCrawlAndFreshness(bucket);
    await writeCoverageAndSaves(bucket);

    const result = await runOpsSnapshot(fixtureContext(bucket), { repoRoot: repoRoot() });
    expect(result.keys).toEqual({
      dated: 'reports/ops/20261207T104300Z.json',
      latest: 'reports/ops/latest.json',
    });
    const dated = await bucket.getBytes(result.keys.dated);
    const latest = await bucket.getBytes(result.keys.latest);
    expect(dated).not.toBeNull();
    expect(
      Buffer.from(latest ?? new Uint8Array()).equals(Buffer.from(dated ?? new Uint8Array())),
    ).toBe(true);
    const stored = OpsSnapshotSchema.parse(
      JSON.parse(new TextDecoder().decode(dated ?? new Uint8Array())),
    );
    expect(stored).toEqual(result.snapshot);
    expect(stored.generated_at).toBe('2026-12-07T10:43:00.000Z');
    expect(stored.coverage?.version).toBe(FIXTURE_VERSION);
    expect(stored.coverage?.states.map((row) => row.state)).toEqual(['TN']);
    expect(stored.owner_saves?.saves).toHaveLength(1);
    expect(stored.sources?.map((row) => row.id)).toEqual(['new-a', 'new-b']);
    expect(new TextDecoder().decode(dated ?? new Uint8Array())).not.toContain(WATCHED_PATH);

    // A missing coverage report gives coverage: null.
    await bucket.delete([bucketKeys.pointer('full')]);
    const second = await runOpsSnapshot(
      fixtureContext(bucket, { now: new Date('2026-12-08T10:43:00.000Z') }),
      { repoRoot: repoRoot() },
    );
    expect(second.snapshot.coverage).toBeNull();
    const latestAgain = await bucket.getJson(bucketKeys.opsLatest(), OpsSnapshotSchema);
    expect(latestAgain?.generated_at).toBe('2026-12-08T10:43:00.000Z');
    expect(latestAgain?.coverage).toBeNull();
    expect((await allKeys(bucket)).filter((key) => key.startsWith('reports/ops/'))).toEqual([
      'reports/ops/20261207T104300Z.json',
      'reports/ops/20261208T104300Z.json',
      'reports/ops/latest.json',
    ]);
  });

  it('--dry-run writes nothing; a run writes the snapshot and its run record', async () => {
    const { bucket, config } = await getTestBucket('data');
    const deps = depsFor(config);
    expect(await main(['ops-snapshot', '--dry-run'], deps)).toBe(0);
    expect(await allKeys(bucket)).toEqual([]);
    expect(printed.some((line) => line.startsWith('dry run ops-snapshot:'))).toBe(true);
    expect(printed).toContain('dry run coverage states: not known yet');

    for (const argv of [
      ['ops-snapshot', '--state', 'TN'],
      ['ops-snapshot', '--out', 'x.json'],
    ]) {
      expect(await main(argv, deps), argv.join(' ')).toBe(2);
    }
    expect(await allKeys(bucket)).toEqual([]);

    expect(await main(['ops-snapshot'], deps)).toBe(0);
    const keys = await allKeys(bucket);
    expect(keys.filter((key) => key.startsWith('reports/ops/'))).toHaveLength(2);
    expect(keys).toContain('reports/ops/latest.json');
    expect(keys.filter((key) => key.startsWith(bucketKeys.runRecordsPrefix()))).toHaveLength(1);
  }, 60_000);
});
