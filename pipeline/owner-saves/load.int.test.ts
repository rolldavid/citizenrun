import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { OwnerSaveSidecarSchema, OwnerSavesIndexSchema } from '@citizenrun/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultCliDeps, main } from '../cli.ts';
import type { CliDeps } from '../cli.ts';
import { loadEnv } from '../env.ts';
import type { BucketConfig, DataBucket } from '../lib/bucket.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { resetRunCounts, runCounts } from '../lib/run-record.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import { fixtureContext, fixtureItem } from './__fixtures__/zz-fixtures.ts';
import { listLines, runOwnerSavesLoad } from './load.ts';

let root: string;
let printed: string[];

beforeEach(async () => {
  await resetStorage();
  resetRunCounts();
  root = await realpath(await mkdtemp(join(tmpdir(), 'owner-load-')));
  printed = [];
  vi.spyOn(console, 'log').mockImplementation((line: unknown) => {
    printed.push(String(line));
  });
  vi.spyOn(console, 'error').mockImplementation((line: unknown) => {
    printed.push(String(line));
  });
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

async function put(path: string, body: string): Promise<void> {
  const full = join(root, path);
  await mkdir(dirname(full), { recursive: true });
  await writeFile(full, body);
}

async function allKeys(bucket: DataBucket): Promise<string[]> {
  const out: string[] = [];
  for await (const info of bucket.list('')) {
    out.push(info.key);
  }
  return out.sort();
}

const RETENTION = fixtureItem({
  id: 'tn-courts-retention',
  state: 'TN',
  folder: 'tn-courts',
  save_as: 'tncourts-retention.pdf',
});
const KNOX = fixtureItem({ id: 'tn-knox', state: 'TN', name_pattern: '^knox-[a-z0-9-]+\\.pdf$' });
const OHIO = fixtureItem({ id: 'oh-sos-candidate-lists', state: 'OH', save_as: 'oh-list.csv' });
const ITEMS = [RETENTION, KNOX, OHIO];

describe('owner-saves load', () => {
  it('folder then bucket', async () => {
    const { bucket } = await getTestBucket('data');
    const owner = join(root, 'Citizen');
    await put('Citizen/tn-courts/TNCOURTS-RETENTION.PDF ', 'a retention fixture');
    await put('Citizen/tn/knox-sample-ballot-2026.pdf', 'a ballot fixture');
    await put('Citizen/tx/TEC_CF_CSV/contribs_01.csv', 'not asked for');
    await put('Citizen/tn/_STATUS.md', 'notes');

    const first = await runOwnerSavesLoad(fixtureContext(bucket), {
      from: 'dir',
      dir: owner,
      items: ITEMS,
    });
    expect(first.index.saves.map((save) => [save.folder, save.item_id, save.via])).toEqual([
      ['tn', 'tn-knox', 'folder'],
      ['tn-courts', 'tn-courts-retention', 'folder'],
    ]);
    expect(first.index.unmatched_local).toEqual([
      { folder: 'tx', name: 'TEC_CF_CSV/contribs_01.csv', bytes: 13 },
    ]);
    expect(first.index.new_since_previous).toBe(2);
    expect(first.index.previous_generated_at).toBeNull();
    expect(first.counts).toMatchObject({
      files_seen: 3,
      files_matched: 2,
      files_stored: 2,
      files_unmatched: 1,
      saves: 2,
      saves_matched: 2,
    });
    expect(runCounts()).toMatchObject({ files_stored: 2, files_unmatched: 1 });
    const stored = await bucket.getJson(bucketKeys.ownerSavesIndex(), OwnerSavesIndexSchema);
    expect(stored).toEqual(first.index);
    // The unmatched file is never stored; no key holds a saved file's name.
    const keys = await allKeys(bucket);
    expect(keys.filter((key) => key.startsWith('owner-saves/'))).toHaveLength(4);
    expect(keys.some((key) => /tx|knox|retention|TEC/i.test(key))).toBe(false);

    const later = new Date('2026-12-08T10:43:00.000Z');
    const second = await runOwnerSavesLoad(fixtureContext(bucket, { now: later }), {
      from: 'dir',
      dir: owner,
      items: ITEMS,
    });
    expect(second.index.new_since_previous).toBe(0);
    expect(second.index.previous_generated_at).toBe(first.index.generated_at);
    expect(second.counts).toMatchObject({ files_stored: 0, files_present: 2 });

    // An upload the worker copied into the home is matched by --from bucket.
    const body = 'a,b\n1,2\n';
    const sha256 = createHash('sha256').update(body).digest('hex');
    const uploadId = 'u-00000000-0000-4000-8000-0000000000aa';
    await bucket.putBytes(
      bucketKeys.ownerSave('oh', uploadId, 'csv'),
      new TextEncoder().encode(body),
      'text/csv',
    );
    await bucket.putJson(
      bucketKeys.ownerSaveSidecar('oh', uploadId),
      {
        version: 1,
        save_id: uploadId,
        folder: 'oh',
        name: 'OH-LIST.csv',
        sha256,
        bytes: Buffer.byteLength(body),
        content_type: 'text/csv',
        saved_at: later.toISOString(),
        via: 'upload',
      },
      OwnerSaveSidecarSchema,
    );
    const third = await runOwnerSavesLoad(
      fixtureContext(bucket, { now: new Date('2026-12-09T10:43:00.000Z') }),
      { from: 'bucket', dir: null, items: ITEMS },
    );
    expect(third.index.saves.map((save) => [save.save_id, save.item_id])).toContainEqual([
      uploadId,
      'oh-sos-candidate-lists',
    ]);
    expect(third.index.new_since_previous).toBe(1);
    expect(third.counts.files_seen).toBe(0);
    // The bucket has no listing of the folder: the last folder run's unmatched files stay.
    expect(third.index.unmatched_local).toEqual(second.index.unmatched_local);
  });

  it('seeds a matched dataset save and records it', async () => {
    const { bucket } = await getTestBucket('data');
    const item = fixtureItem({
      id: 'tx-school-finance',
      state: 'TX',
      url: 'https://www2.census.gov/programs-surveys/school-finances/tables/2024/',
      save_as: 'elsec24t.xlsx',
      seed: { kind: 'dataset', dataset: 'school-finance', edition: '2024' },
    });
    await put('Citizen/tx/elsec24t.xlsx', 'a fixture workbook');
    const first = await runOwnerSavesLoad(fixtureContext(bucket), {
      from: 'dir',
      dir: join(root, 'Citizen'),
      items: [item],
    });
    expect(first.counts.saves_seeded).toBe(1);
    expect(first.index.saves[0]?.seeded?.key).toBe('datasets/school-finance/2024/elsec24t.xlsx');
    const second = await runOwnerSavesLoad(
      fixtureContext(bucket, { now: new Date('2026-12-08T10:43:00.000Z') }),
      { from: 'bucket', dir: null, items: [item] },
    );
    // Seeded once: the second run keeps the first run's seed.
    expect(second.counts.saves_seeded).toBe(0);
    expect(second.index.saves[0]?.seeded).toEqual(first.index.saves[0]?.seeded);
  });

  it('a byte cap leaves a file for the next run', async () => {
    const { bucket } = await getTestBucket('data');
    await put('Citizen/tn/knox-a.pdf', 'twenty bytes of text');
    const result = await runOwnerSavesLoad(fixtureContext(bucket), {
      from: 'dir',
      dir: join(root, 'Citizen'),
      items: ITEMS,
      cap: 10,
    });
    expect(result.counts).toMatchObject({ files_matched: 1, files_waiting: 1, files_stored: 0 });
    expect(result.index.saves).toEqual([]);
  });

  it('lists the index by folder', async () => {
    const { bucket } = await getTestBucket('data');
    await put('Citizen/tn/knox-a.pdf', 'a fixture');
    await put('Citizen/co/guide.pdf', 'another fixture');
    const { index } = await runOwnerSavesLoad(fixtureContext(bucket), {
      from: 'dir',
      dir: join(root, 'Citizen'),
      items: ITEMS,
    });
    const lines = listLines(index);
    expect(lines[0]).toContain('1 saves, 1 matched, 0 seeded, 1 unmatched local files');
    expect(lines.slice(1)).toEqual(['co/', '  unmatched: "guide.pdf"', 'tn/', '  items: tn-knox']);
    expect(listLines(null)).toEqual(['no owner-saves index yet: run owner-saves load']);
  });
});

/** The command line over `config`'s bucket, with OWNER_SAVES_DIR when given. */
function depsFor(config: BucketConfig, ownerDir?: string): CliDeps {
  const { log } = captureLogger();
  return {
    ...defaultCliDeps(),
    makeLogger: () => log,
    makeFetcher: () => Promise.reject(new Error('these commands make no request')),
    loadEnv: (envLog) =>
      loadEnv(
        {
          DATA_BUCKET: config.bucket,
          DATA_ENDPOINT: config.endpoint,
          DATA_REGION: config.region,
          DATA_ACCESS_KEY_ID: config.accessKeyId,
          DATA_SECRET_ACCESS_KEY: config.secretAccessKey,
          S3_FORCE_PATH_STYLE: 'true',
          FEC_API_KEY: 'fixture-key',
          ANTHROPIC_API_KEY: 'fixture-ai-key',
          ...(ownerDir === undefined ? {} : { OWNER_SAVES_DIR: ownerDir }),
        },
        envLog,
      ),
  };
}

describe('the owner-saves commands', () => {
  it('load --from bucket --dry-run exits 0 on an empty home and writes nothing', async () => {
    const { bucket, config } = await getTestBucket('data');
    expect(
      await main(['owner-saves', 'load', '--from', 'bucket', '--dry-run'], depsFor(config)),
    ).toBe(0);
    expect(await allKeys(bucket)).toEqual([]);
    expect(printed.join('\n')).toContain('owner-saves load --from bucket: files seen 0');
  });

  it('usage errors and a missing folder exit 2', async () => {
    const { bucket, config } = await getTestBucket('data');
    const deps = depsFor(config);
    for (const argv of [
      ['owner-saves', 'load'],
      ['owner-saves', 'load', '--from', 'folder'],
      ['owner-saves', 'load', '--from', 'dir', '--state', 'TN'],
      ['owner-saves', 'load', '--from', 'dir', '--dir', '/x'],
      ['owner-saves', 'list', '--from', 'bucket'],
    ]) {
      expect(await main(argv, deps), argv.join(' ')).toBe(2);
    }
    // No usage error leaves a run record.
    expect(await allKeys(bucket)).toEqual([]);
    expect(await main(['owner-saves', 'load', '--from', 'dir'], deps)).toBe(2);
    expect(printed.join('\n')).toContain('OWNER_SAVES_DIR, which is not set');
    expect(
      await main(['owner-saves', 'load', '--from', 'dir'], depsFor(config, 'relative/dir')),
    ).toBe(2);
    expect(
      await main(['owner-saves', 'load', '--from', 'dir'], depsFor(config, join(root, 'none'))),
    ).toBe(2);
    // Eight CLI runs in one case outlast the default timeout on a loaded runner.
  }, 120_000);

  it("load --from dir stores the real file's matches and list prints them", async () => {
    const { bucket, config } = await getTestBucket('data');
    await put('Citizen/tn-courts/tncourts-retention.pdf', 'a retention fixture');
    await put('Citizen/me/unlisted-notes-2026.pdf ', 'an unlisted fixture');
    const deps = depsFor(config, join(root, 'Citizen'));
    expect(await main(['owner-saves', 'load', '--from', 'dir'], deps)).toBe(0);
    const index = await bucket.getJson(bucketKeys.ownerSavesIndex(), OwnerSavesIndexSchema);
    expect(index?.saves.map((save) => save.item_id)).toEqual(['tn-courts-retention']);
    expect(index?.unmatched_local.map((file) => file.name)).toEqual(['unlisted-notes-2026.pdf ']);
    const records: string[] = [];
    for await (const info of bucket.list(bucketKeys.runRecordsPrefix())) {
      records.push(info.key);
    }
    expect(records).toHaveLength(1);
    printed = [];
    expect(await main(['owner-saves', 'list'], deps)).toBe(0);
    expect(printed).toContain('  items: tn-courts-retention');
    expect(printed).toContain('  unmatched: "unlisted-notes-2026.pdf "');
  }, 60_000);
});
