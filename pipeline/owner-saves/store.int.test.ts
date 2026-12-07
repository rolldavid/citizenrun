import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { OwnerSaveSidecarSchema } from '@citizenrun/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DataBucket } from '../lib/bucket.ts';
import { bucketKeys, createDataBucket } from '../lib/bucket.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import { FIXTURE_NOW, fixtureContext } from './__fixtures__/zz-fixtures.ts';
import { scanOwnerFolder } from './scan.ts';
import type { ScannedFile } from './scan.ts';
import { listBucketSaves, storeBudget, storeLocalSave } from './store.ts';

let root: string;

beforeEach(async () => {
  await resetStorage();
  root = await realpath(await mkdtemp(join(tmpdir(), 'owner-store-')));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function put(path: string, body: string): Promise<void> {
  const full = join(root, path);
  await mkdir(dirname(full), { recursive: true });
  await writeFile(full, body);
  // A saved file from the day before the run.
  const at = new Date('2026-12-06T09:00:00.000Z');
  await utimes(full, at, at);
}

async function scanned(path: string): Promise<ScannedFile> {
  const file = (await scanOwnerFolder(root)).find(
    (entry) => `${entry.folder}/${entry.name}` === path,
  );
  if (file === undefined) {
    throw new Error(`fixture ${path} not scanned`);
  }
  return file;
}

async function keys(bucket: DataBucket): Promise<string[]> {
  const out: string[] = [];
  for await (const info of bucket.list(bucketKeys.ownerSavesPrefix())) {
    out.push(info.key);
  }
  return out.sort();
}

const sha = (body: string) => createHash('sha256').update(body).digest('hex');

describe('storeLocalSave', () => {
  it('stored once', async () => {
    const { bucket } = await getTestBucket('data');
    const ctx = fixtureContext(bucket);
    const body = 'a retention page saved by hand, fixture\n';
    await put('tn-courts/tncourts-retention.pdf', body);
    await put('tn-courts/copy of tncourts-retention.pdf', body);
    const budget = storeBudget();
    const first = await storeLocalSave(
      ctx,
      await scanned('tn-courts/tncourts-retention.pdf'),
      budget,
    );
    const again = await storeLocalSave(
      ctx,
      await scanned('tn-courts/tncourts-retention.pdf'),
      budget,
    );
    const copy = await storeLocalSave(
      ctx,
      await scanned('tn-courts/copy of tncourts-retention.pdf'),
      budget,
    );
    const id = `f-${sha(body).slice(0, 24)}`;
    expect(first.status).toBe('stored');
    expect(again.status).toBe('present');
    expect(copy.status).toBe('present');
    expect(budget.used).toBe(Buffer.byteLength(body));
    expect(await keys(bucket)).toEqual([
      `owner-saves/tn-courts/${id}.meta.json`,
      `owner-saves/tn-courts/${id}.pdf`,
    ]);
    const sidecar = await bucket.getJson(
      bucketKeys.ownerSaveSidecar('tn-courts', id),
      OwnerSaveSidecarSchema,
    );
    expect(sidecar).toEqual({
      version: 1,
      save_id: id,
      folder: 'tn-courts',
      name: 'tncourts-retention.pdf',
      sha256: sha(body),
      bytes: Buffer.byteLength(body),
      content_type: 'application/pdf',
      saved_at: '2026-12-06T09:00:00.000Z',
      via: 'folder',
    });
    expect(first.status === 'stored' && first.sidecar).toEqual(sidecar);
    const stored = await bucket.getBytes(bucketKeys.ownerSave('tn-courts', id, 'pdf'));
    expect(Buffer.from(stored ?? new Uint8Array()).toString()).toBe(body);
  });

  it('byte cap', async () => {
    const { bucket } = await getTestBucket('data');
    const ctx = fixtureContext(bucket);
    await put('tn/big.pdf', 'twenty bytes of text');
    await put('tn/small.pdf', 'ten bytes!');
    const budget = storeBudget(10);
    const big = await storeLocalSave(ctx, await scanned('tn/big.pdf'), budget);
    expect(big).toEqual({ status: 'waiting', bytes: 20 });
    expect(await keys(bucket)).toEqual([]);
    const small = await storeLocalSave(ctx, await scanned('tn/small.pdf'), budget);
    expect(small.status).toBe('stored');
    expect(budget.used).toBe(10);
  });

  it('a saved name of any form keeps its save-id key; json keeps its extension', async () => {
    const { bucket } = await getTestBucket('data');
    const ctx = fixtureContext(bucket);
    await put('tx/tx/civix-elections.json', '{"fixture":true}');
    await put('me/me-guide-2026.pdf ', 'a guide fixture');
    const json = await storeLocalSave(
      ctx,
      await scanned('tx/tx/civix-elections.json'),
      storeBudget(),
    );
    const spaced = await storeLocalSave(ctx, await scanned('me/me-guide-2026.pdf '), storeBudget());
    expect(json.status === 'stored' && json.sidecar.name).toBe('tx/civix-elections.json');
    expect(json.status === 'stored' && json.sidecar.content_type).toBe('application/json');
    expect(spaced.status === 'stored' && spaced.sidecar.name).toBe('me-guide-2026.pdf ');
    const stored = await keys(bucket);
    const jsonId = `f-${sha('{"fixture":true}').slice(0, 24)}`;
    expect(stored).toContain(`owner-saves/tx/${jsonId}.json`);
    expect(stored).toContain(`owner-saves/tx/${jsonId}.meta.json`);
    expect(stored).toContain(`owner-saves/me/f-${sha('a guide fixture').slice(0, 24)}.pdf`);
    expect(stored.every((key) => !key.includes('civix') && !key.includes('guide'))).toBe(true);
  });

  it('a dry run writes nothing', async () => {
    const { config } = await getTestBucket('data');
    const { log } = captureLogger();
    const dry = createDataBucket(config, { dryRun: true, log });
    await put('tn/a.pdf', 'a fixture');
    const result = await storeLocalSave(
      fixtureContext(dry),
      await scanned('tn/a.pdf'),
      storeBudget(),
    );
    expect(result.status).toBe('stored');
    const { bucket } = await getTestBucket('data');
    expect(await keys(bucket)).toEqual([]);
  });
});

describe('listBucketSaves', () => {
  it('reads every valid sidecar with its file, and skips the rest by key', async () => {
    const { bucket } = await getTestBucket('data');
    const { log, lines } = captureLogger();
    const ctx = fixtureContext(bucket, { log });
    await put('tn/a.pdf', 'a fixture');
    await storeLocalSave(ctx, await scanned('tn/a.pdf'), storeBudget());
    // An upload the worker copied, with its sidecar.
    const uploadId = 'u-00000000-0000-4000-8000-000000000001';
    await bucket.putBytes(
      bucketKeys.ownerSave('oh', uploadId, 'csv'),
      new TextEncoder().encode('a,b\n'),
      'text/csv',
    );
    await bucket.putJson(
      bucketKeys.ownerSaveSidecar('oh', uploadId),
      {
        version: 1,
        save_id: uploadId,
        folder: 'oh',
        name: 'oh-sos-candidate-list.csv',
        sha256: sha('a,b\n'),
        bytes: 4,
        content_type: 'text/csv',
        saved_at: FIXTURE_NOW.toISOString(),
        via: 'upload',
      },
      OwnerSaveSidecarSchema,
    );
    // A broken sidecar, and a sidecar whose file is missing.
    const broken = bucketKeys.ownerSaveSidecar('ca', `f-${'1'.repeat(24)}`);
    await bucket.putBytes(broken, new TextEncoder().encode('not json'), 'application/json');
    const orphan = `f-${'2'.repeat(24)}`;
    await bucket.putJson(
      bucketKeys.ownerSaveSidecar('ca', orphan),
      {
        version: 1,
        save_id: orphan,
        folder: 'ca',
        name: 'x.pdf',
        sha256: '2'.repeat(64),
        bytes: 1,
        content_type: 'application/pdf',
        saved_at: FIXTURE_NOW.toISOString(),
        via: 'folder',
      },
      OwnerSaveSidecarSchema,
    );
    const saves = await listBucketSaves(ctx);
    expect(saves.map((save) => [save.sidecar.folder, save.sidecar.via, save.objectKey])).toEqual([
      ['oh', 'upload', `owner-saves/oh/${uploadId}.csv`],
      ['tn', 'folder', `owner-saves/tn/f-${sha('a fixture').slice(0, 24)}.pdf`],
    ]);
    const warned = lines.map((line) => [line.parsed.event, line.parsed.key]);
    expect(warned).toContainEqual(['owner_saves.sidecar_invalid', broken]);
    expect(warned).toContainEqual([
      'owner_saves.object_missing',
      bucketKeys.ownerSaveSidecar('ca', orphan),
    ]);
  });
});
