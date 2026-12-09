import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { AiLabelsTotalSchema, AiMonthTotalSchema, LoaderInfoSchema } from '@citizenrun/shared';
import { KindManifestSchema, KindPointerSchema } from '@citizenrun/shared/kinds';
import type { KindManifest } from '@citizenrun/shared/kinds';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import { NO_FETCHER, createRunContext } from '../lib/runner.ts';
import { LAST_VERSION, publishLastBundle } from '../money/bundle-testing.ts';
import { RAW_ENV } from '../money/raw-testing.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import {
  PROMOTE_FILE,
  PromoteArtifactSchema,
  requiredKindKeys,
  writeArtifact,
} from './promote-artifact.ts';
import type { PromoteArtifact } from './promote-artifact.ts';
import { promoteFromDir } from './promote.ts';
import type { PromotePlan } from './promote.ts';

const VERSION = LAST_VERSION;
const NOW = new Date('2026-12-04T12:00:00.000Z');
const MONTH = '2026-12';
const POINTER = 'bundles/index/money.json';
const MANIFEST_KEY = `bundles/${VERSION}/manifest.json`;
const ATTRIBUTION_KEY = `bundles/${VERSION}/ATTRIBUTION.md`;
const TOTAL = {
  month: MONTH,
  settled_micro_usd: 1200,
  reserved_micro_usd: 0,
  updated_at: '2026-12-04T11:00:00.000Z',
};
const LABELS = { ...TOTAL, settled_micro_usd: 300, cap_micro_usd: 5_000_000 };
const dirs: string[] = [];

afterAll(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

beforeEach(async () => {
  await resetStorage();
});

function contextFor(bucket: DataBucket) {
  const { log, lines } = captureLogger();
  const ctx = createRunContext({ env: RAW_ENV, now: NOW, bucket, fetcher: NO_FETCHER, log });
  return { ctx, lines };
}

async function keysOf(bucket: DataBucket): Promise<string[]> {
  const out: string[] = [];
  for await (const info of bucket.list('')) {
    out.push(info.key);
  }
  return out.sort();
}

async function putLoader(target: DataBucket, revision: number): Promise<void> {
  await target.putJson(
    bucketKeys.loaderInfo(),
    { schema_version: 1, schema_revision: revision, updated_at: '2026-12-04T10:00:00.000Z' },
    LoaderInfoSchema,
  );
}

/**
 * The fixture money bundle published in the home bucket, with its ATTRIBUTION.md and the month's
 * two totals, then its artifact written by writeArtifact; the target holds a revision-6 loader.
 */
async function setup() {
  const home = (await getTestBucket('data')).bucket;
  const target = (await getTestBucket('target')).bucket;
  const manifest: KindManifest = await publishLastBundle(home);
  await home.putBytes(ATTRIBUTION_KEY, Buffer.from('# Attribution\n\nFixture.\n'), 'text/markdown');
  await home.putJson(bucketKeys.aiLedgerTotal(MONTH), TOTAL, AiMonthTotalSchema);
  await home.putJson(bucketKeys.aiLabelsTotal(MONTH), LABELS, AiLabelsTotalSchema);
  const dir = await mkdtemp(join(tmpdir(), 'promote-money-'));
  dirs.push(dir);
  await writeArtifact(contextFor(home).ctx, {
    dir,
    kind: 'money',
    version: VERSION,
    keys: requiredKindKeys(VERSION, manifest),
    complete: true,
  });
  await putLoader(target, 6);
  return { home, target, dir, manifest };
}

/** A target that records the key of every write, in order. */
function recording(target: DataBucket, order: string[]): DataBucket {
  return {
    ...target,
    putStream: (key, body, type) => {
      order.push(key);
      return target.putStream(key, body, type);
    },
    putBytes: (key, body, type) => {
      order.push(key);
      return target.putBytes(key, body, type);
    },
    putJson: (key, value, schema) => {
      order.push(key);
      return target.putJson(key, value, schema);
    },
  };
}

async function readArtifact(dir: string): Promise<PromoteArtifact> {
  return PromoteArtifactSchema.parse(
    JSON.parse(await readFile(join(dir, PROMOTE_FILE), 'utf8')) as unknown,
  );
}

async function writeArtifactFile(dir: string, artifact: unknown): Promise<void> {
  await writeFile(join(dir, PROMOTE_FILE), `${JSON.stringify(artifact, null, 2)}\n`);
}

/** Replaces one file of the artifact and its promote.json entry, so only later steps can catch it. */
async function replaceListed(dir: string, key: string, bytes: Buffer): Promise<void> {
  await writeFile(join(dir, key), bytes);
  const artifact = await readArtifact(dir);
  await writeArtifactFile(dir, {
    ...artifact,
    files: artifact.files.map((file) =>
      file.key === key
        ? { key, sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length }
        : file,
    ),
  });
}

async function addFile(dir: string, key: string): Promise<void> {
  await mkdir(dirname(join(dir, key)), { recursive: true });
  await writeFile(join(dir, key), 'fixture private bytes');
}

describe('promote --from a money artifact', () => {
  it('uploads its bundle files, then the manifest, then a money.json that parses with KindPointerSchema, then pipeline-total.json and labels-total.json beside it', async () => {
    const { target, dir, manifest } = await setup();
    const order: string[] = [];
    const { ctx, lines } = contextFor(recording(target, order));
    const result = await promoteFromDir(ctx, { version: VERSION, dir, dryRun: false });
    const files = [
      ...manifest.files.map((file) => `bundles/${VERSION}/${file.path}`),
      ATTRIBUTION_KEY,
    ].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
    expect(order).toEqual([
      ...files,
      MANIFEST_KEY,
      POINTER,
      bucketKeys.aiLedgerTotal(MONTH),
      bucketKeys.aiLabelsTotal(MONTH),
    ]);
    expect(result).toEqual({
      status: 'promoted',
      uploaded: files.length + 1,
      present: 0,
      pointers: ['money.json'],
      totalCopied: true,
    });
    expect(await target.getJson(POINTER, KindPointerSchema)).toEqual({
      kind: 'money',
      version: VERSION,
      manifest: MANIFEST_KEY,
      published_at: NOW.toISOString(),
    });
    expect(await target.getJson(bucketKeys.aiLedgerTotal(MONTH), AiMonthTotalSchema)).toEqual(
      TOTAL,
    );
    expect(await target.getJson(bucketKeys.aiLabelsTotal(MONTH), AiLabelsTotalSchema)).toEqual(
      LABELS,
    );
    for (const key of [...files, MANIFEST_KEY]) {
      expect(Buffer.from((await target.getBytes(key)) ?? [])).toEqual(
        await readFile(join(dir, key)),
      );
    }
    const done = lines.find((line) => line.parsed.event === 'promote.done');
    expect(done?.parsed).toMatchObject({
      kind: 'money',
      uploaded: files.length + 1,
      totalCopied: true,
      labelsTotalCopied: true,
    });
    // A second run uploads nothing new and keeps the pointer of the same version.
    const again = await promoteFromDir(contextFor(target).ctx, {
      version: VERSION,
      dir,
      dryRun: false,
    });
    expect(again).toMatchObject({
      status: 'promoted',
      uploaded: 0,
      present: files.length + 1,
      pointers: [],
    });
  });

  it('a production loader of revision 5 refuses a revision-6 money bundle with loader_too_old, an absent loader.json refuses with loader_missing, and nothing is written', async () => {
    const { target, dir } = await setup();
    await putLoader(target, 5);
    const before = await keysOf(target);
    expect(
      await promoteFromDir(contextFor(target).ctx, { version: VERSION, dir, dryRun: false }),
    ).toEqual({
      status: 'refused',
      reason: 'loader_too_old',
      missing: null,
    });
    expect(await keysOf(target)).toEqual(before);
    await target.delete([bucketKeys.loaderInfo()]);
    expect(
      await promoteFromDir(contextFor(target).ctx, { version: VERSION, dir, dryRun: false }),
    ).toMatchObject({ status: 'refused', reason: 'loader_missing' });
    expect(await keysOf(target)).toEqual([]);
  });

  it('a money artifact holding a file under funding-private/ (and one under raw/fec-filings/) is refused with promote_unexpected_file and nothing is uploaded', async () => {
    for (const key of [
      'funding-private/txn/2026/C99999201/C99999101.ndjson.gz',
      'raw/fec-filings/C99999101/1000001.fec',
    ]) {
      await resetStorage();
      const { target, dir } = await setup();
      await addFile(dir, key);
      const { ctx, lines } = contextFor(target);
      const result = await promoteFromDir(ctx, { version: VERSION, dir, dryRun: false });
      expect(result).toMatchObject({ status: 'refused', reason: 'promote_unexpected_file' });
      expect(await keysOf(target)).toEqual([bucketKeys.loaderInfo()]);
      // The refusal names its reason, never the key.
      const logged = lines.map((line) => line.raw).join('\n');
      expect(logged).not.toContain('C99999101');
    }
  });

  it('a money artifact file whose bytes differ from its promote.json entry is refused with promote_checksum', async () => {
    const { target, dir, manifest } = await setup();
    const key = `bundles/${VERSION}/${manifest.files[0]?.path ?? ''}`;
    const bytes = await readFile(join(dir, key));
    bytes[bytes.length - 1] = (bytes.at(-1) ?? 0) ^ 0xff;
    await writeFile(join(dir, key), bytes);
    expect(
      await promoteFromDir(contextFor(target).ctx, { version: VERSION, dir, dryRun: false }),
    ).toMatchObject({ status: 'refused', reason: 'promote_checksum' });
    expect(await keysOf(target)).toEqual([bucketKeys.loaderInfo()]);
  });

  it("a manifest file listed with its new bytes in promote.json but not matching the manifest's sha256 is refused with promote_checksum", async () => {
    const { target, dir, manifest } = await setup();
    const key = `bundles/${VERSION}/${manifest.files[0]?.path ?? ''}`;
    await replaceListed(dir, key, Buffer.from('other bytes'));
    expect(
      await promoteFromDir(contextFor(target).ctx, { version: VERSION, dir, dryRun: false }),
    ).toMatchObject({ status: 'refused', reason: 'promote_checksum' });
  });

  it('a promote.json naming another version is refused with version_mismatch, and a money manifest that fails KindManifestSchema with artifact_invalid', async () => {
    const { target, dir } = await setup();
    expect(
      await promoteFromDir(contextFor(target).ctx, {
        version: '20261211T120000Z-money',
        dir,
        dryRun: false,
      }),
    ).toMatchObject({ status: 'refused', reason: 'version_mismatch' });
    const manifest = JSON.parse(await readFile(join(dir, MANIFEST_KEY), 'utf8')) as Record<
      string,
      unknown
    >;
    await replaceListed(
      dir,
      MANIFEST_KEY,
      Buffer.from(JSON.stringify({ ...manifest, schema_revision: 5, extra: true })),
    );
    expect(
      await promoteFromDir(contextFor(target).ctx, { version: VERSION, dir, dryRun: false }),
    ).toMatchObject({ status: 'refused', reason: 'artifact_invalid' });
    await rm(join(dir, PROMOTE_FILE));
    expect(
      await promoteFromDir(contextFor(target).ctx, { version: VERSION, dir, dryRun: false }),
    ).toMatchObject({ status: 'refused', reason: 'artifact_invalid' });
    expect(await keysOf(target)).toEqual([bucketKeys.loaderInfo()]);
  });

  it('a money artifact into a target with no full.json is promoted, not skipped with awaiting_first_full', async () => {
    const { target, dir } = await setup();
    expect(await target.head(bucketKeys.pointer('full'))).toBeNull();
    expect(
      await promoteFromDir(contextFor(target).ctx, { version: VERSION, dir, dryRun: false }),
    ).toMatchObject({ status: 'promoted' });
  });

  it('a target holding pipeline-state/ is refused with promote_target_is_home', async () => {
    const { target, dir } = await setup();
    await target.putBytes('pipeline-state/hosts.json', Buffer.from('{}'), 'application/json');
    expect(
      await promoteFromDir(contextFor(target).ctx, { version: VERSION, dir, dryRun: false }),
    ).toMatchObject({ status: 'refused', reason: 'promote_target_is_home' });
    expect(await keysOf(target)).toEqual([bucketKeys.loaderInfo(), 'pipeline-state/hosts.json']);
  });

  it('a target whose money.json names a newer version keeps its pointer', async () => {
    const { target, dir } = await setup();
    const newer = {
      kind: 'money' as const,
      version: '20261211T120000Z-money',
      manifest: 'bundles/20261211T120000Z-money/manifest.json',
      published_at: '2026-12-11T12:00:00.000Z',
    };
    await target.putJson(POINTER, newer, KindPointerSchema);
    const result = await promoteFromDir(contextFor(target).ctx, {
      version: VERSION,
      dir,
      dryRun: false,
    });
    expect(result).toMatchObject({ status: 'promoted', pointers: [] });
    expect(await target.getJson(POINTER, KindPointerSchema)).toEqual(newer);
    expect(await target.head(MANIFEST_KEY)).not.toBeNull();
  });

  it('a bundle file neither in the artifact nor in the target is refused with promote_incomplete, counted and not named', async () => {
    const { target, dir, manifest } = await setup();
    const key = `bundles/${VERSION}/${manifest.files[0]?.path ?? ''}`;
    await rm(join(dir, key));
    const artifact = await readArtifact(dir);
    await writeArtifactFile(dir, {
      ...artifact,
      complete: false,
      files: artifact.files.filter((file) => file.key !== key),
    });
    expect(
      await promoteFromDir(contextFor(target).ctx, { version: VERSION, dir, dryRun: false }),
    ).toEqual({
      status: 'refused',
      reason: 'promote_incomplete',
      missing: { assets: 0, geometry: 0, bundle: 1 },
    });
    // The same file already in the target at its length completes the artifact.
    await target.putBytes(
      key,
      Buffer.from((await (await getTestBucket('data')).bucket.getBytes(key)) ?? []),
      'application/gzip',
    );
    expect(
      await promoteFromDir(contextFor(target).ctx, { version: VERSION, dir, dryRun: false }),
    ).toMatchObject({ status: 'promoted' });
  });

  it('--dry-run with a money artifact writes nothing and prints the keys step 8 would upload', async () => {
    const { target, dir, manifest } = await setup();
    const before = await keysOf(target);
    let plan: PromotePlan | null = null;
    const result = await promoteFromDir(contextFor(target).ctx, {
      version: VERSION,
      dir,
      dryRun: true,
      onPlan: (p) => {
        plan = p;
      },
    });
    expect(result).toMatchObject({
      status: 'promoted',
      pointers: ['money.json'],
      totalCopied: true,
    });
    expect(await keysOf(target)).toEqual(before);
    const seen = plan as PromotePlan | null;
    expect(seen?.uploads.length).toBe(manifest.files.length + 2);
    expect(seen?.uploads.at(-1)).toBe(MANIFEST_KEY);
    expect(seen?.pointers).toEqual([POINTER]);
    expect(seen?.totals).toEqual([
      bucketKeys.aiLedgerTotal(MONTH),
      bucketKeys.aiLabelsTotal(MONTH),
    ]);
  });

  it('a full artifact is not promoted by this build and nothing is written', async () => {
    const { target, dir } = await setup();
    const artifact = await readArtifact(dir);
    const full = '20261204T120000Z-full';
    await writeArtifactFile(dir, { ...artifact, kind: 'full', version: full, files: [] });
    expect(
      await promoteFromDir(contextFor(target).ctx, { version: full, dir, dryRun: false }),
    ).toMatchObject({ status: 'refused', reason: 'artifact_invalid' });
    expect(await keysOf(target)).toEqual([bucketKeys.loaderInfo()]);
  });
});

const RECORDS_VERSION = '20261205T120000Z-records';
const RECORDS_POINTER = 'bundles/index/records.json';
const RECORDS_MANIFEST_KEY = `bundles/${RECORDS_VERSION}/manifest.json`;
const RECORDS_ATTRIBUTION_KEY = `bundles/${RECORDS_VERSION}/ATTRIBUTION.md`;

/**
 * A fixture records bundle published in the home bucket (two files, its ATTRIBUTION.md and the
 * month's two totals), then its artifact written by writeArtifact; the target holds a revision-6
 * loader.
 */
async function setupRecords() {
  const home = (await getTestBucket('data')).bucket;
  const target = (await getTestBucket('target')).bucket;
  const files = [
    { name: 'record_bodies' as const, rows: [{ body_key: 'us-house', fixture: true }] },
    { name: 'roll_calls' as const, rows: [{ roll_call_key: 'house:119:2:323', fixture: true }] },
  ].map((file) => ({ ...file, bytes: encodeNdjsonGz(file.rows) }));
  for (const file of files) {
    await home.putBytes(
      bucketKeys.bundleFile(RECORDS_VERSION, `${file.name}.ndjson.gz`),
      file.bytes,
      'application/gzip',
    );
  }
  const manifest: KindManifest = {
    format: 'citizenrun-bundle',
    kind: 'records',
    version: RECORDS_VERSION,
    schema_version: 1,
    schema_revision: 6,
    created_at: '2026-12-05T12:00:00.000Z',
    git_sha: 'b'.repeat(40),
    scopes: ['US'],
    bodies: ['us-house'],
    rule_version: 'r1',
    rubric_version: null,
    files: files.map((file) => ({
      name: file.name,
      part: '',
      path: `${file.name}.ndjson.gz`,
      sha256: createHash('sha256').update(file.bytes).digest('hex'),
      bytes: file.bytes.byteLength,
      rows: file.rows.length,
    })),
    datasets: {},
    checks: [],
    reports_path: null,
    attribution_path: 'ATTRIBUTION.md',
  };
  await home.putJson(RECORDS_MANIFEST_KEY, manifest, KindManifestSchema);
  await home.putBytes(
    RECORDS_ATTRIBUTION_KEY,
    Buffer.from('# Attribution\n\nFixture.\n'),
    'text/markdown',
  );
  await home.putJson(bucketKeys.aiLedgerTotal(MONTH), TOTAL, AiMonthTotalSchema);
  await home.putJson(bucketKeys.aiLabelsTotal(MONTH), LABELS, AiLabelsTotalSchema);
  const dir = await mkdtemp(join(tmpdir(), 'promote-records-'));
  dirs.push(dir);
  await writeArtifact(contextFor(home).ctx, {
    dir,
    kind: 'records',
    version: RECORDS_VERSION,
    keys: requiredKindKeys(RECORDS_VERSION, manifest),
    complete: true,
  });
  await putLoader(target, 6);
  return { home, target, dir, manifest };
}

/** Adds `key` to the artifact's promote.json with `sha256` and `bytes`, keeping byte order. */
async function listExtra(dir: string, key: string, sha256: string, bytes: number): Promise<void> {
  const artifact = await readArtifact(dir);
  await writeArtifactFile(dir, {
    ...artifact,
    files: [...artifact.files, { key, sha256, bytes }].sort((a, b) =>
      Buffer.compare(Buffer.from(a.key), Buffer.from(b.key)),
    ),
  });
}

describe('promote --from a records artifact', () => {
  it('promotes a records bundle', async () => {
    const { target, dir, manifest } = await setupRecords();
    const artifact = await readArtifact(dir);
    expect(artifact.kind).toBe('records');
    expect(artifact.files.map((file) => file.key)).toContain(bucketKeys.aiLabelsTotal(MONTH));
    const order: string[] = [];
    const { ctx, lines } = contextFor(recording(target, order));
    const result = await promoteFromDir(ctx, { version: RECORDS_VERSION, dir, dryRun: false });
    const files = [
      ...manifest.files.map((file) => `bundles/${RECORDS_VERSION}/${file.path}`),
      RECORDS_ATTRIBUTION_KEY,
    ].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
    expect(order).toEqual([
      ...files,
      RECORDS_MANIFEST_KEY,
      RECORDS_POINTER,
      bucketKeys.aiLedgerTotal(MONTH),
      bucketKeys.aiLabelsTotal(MONTH),
    ]);
    expect(result).toEqual({
      status: 'promoted',
      uploaded: files.length + 1,
      present: 0,
      pointers: ['records.json'],
      totalCopied: true,
    });
    expect(await target.getJson(RECORDS_POINTER, KindPointerSchema)).toEqual({
      kind: 'records',
      version: RECORDS_VERSION,
      manifest: RECORDS_MANIFEST_KEY,
      published_at: NOW.toISOString(),
    });
    expect(await target.head(POINTER)).toBeNull();
    expect(await target.getJson(bucketKeys.aiLabelsTotal(MONTH), AiLabelsTotalSchema)).toEqual(
      LABELS,
    );
    expect(await target.getJson(bucketKeys.aiLedgerTotal(MONTH), AiMonthTotalSchema)).toEqual(
      TOTAL,
    );
    const done = lines.find((line) => line.parsed.event === 'promote.done');
    expect(done?.parsed).toMatchObject({ kind: 'records', labelsTotalCopied: true });
  });

  it('refuses a private key', async () => {
    const privateKeys = [
      'notices-private/body_go_live/20261205T120000Z.ndjson.gz',
      'funding-private/equal-treatment/20261204T120000Z-money.json',
    ];
    const bytes = Buffer.from('fixture private bytes');
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    for (const key of privateKeys) {
      // Held in the directory and not listed; held and listed with its true checksum; listed only.
      for (const form of ['held', 'held_and_listed', 'listed'] as const) {
        await resetStorage();
        const { target, dir } = await setupRecords();
        if (form !== 'listed') {
          await addFile(dir, key);
        }
        if (form !== 'held') {
          await listExtra(dir, key, sha256, bytes.length);
        }
        const { ctx, lines } = contextFor(target);
        expect(
          await promoteFromDir(ctx, { version: RECORDS_VERSION, dir, dryRun: false }),
          `${form} ${key}`,
        ).toEqual({ status: 'refused', reason: 'promote_unexpected_file', missing: null });
        expect(await keysOf(target)).toEqual([bucketKeys.loaderInfo()]);
        const logged = lines.map((line) => line.raw).join('\n');
        expect(logged).not.toContain('body_go_live');
        expect(logged).not.toContain('equal-treatment');
      }
    }
  });

  it('version mismatch', async () => {
    const { target, dir } = await setupRecords();
    expect(
      await promoteFromDir(contextFor(target).ctx, {
        version: '20261212T120000Z-records',
        dir,
        dryRun: false,
      }),
    ).toMatchObject({ status: 'refused', reason: 'version_mismatch' });
    expect(await keysOf(target)).toEqual([bucketKeys.loaderInfo()]);
  });

  it('checksum', async () => {
    const { target, dir, manifest } = await setupRecords();
    const key = `bundles/${RECORDS_VERSION}/${manifest.files[1]?.path ?? ''}`;
    const bytes = await readFile(join(dir, key));
    bytes[bytes.length - 1] = (bytes.at(-1) ?? 0) ^ 0xff;
    await writeFile(join(dir, key), bytes);
    expect(
      await promoteFromDir(contextFor(target).ctx, {
        version: RECORDS_VERSION,
        dir,
        dryRun: false,
      }),
    ).toMatchObject({ status: 'refused', reason: 'promote_checksum' });
    expect(await keysOf(target)).toEqual([bucketKeys.loaderInfo()]);
  });

  it('target is home', async () => {
    const { target, dir } = await setupRecords();
    await target.putBytes(
      'pipeline-state/records/dump-cursor.json',
      Buffer.from('{}'),
      'application/json',
    );
    expect(
      await promoteFromDir(contextFor(target).ctx, {
        version: RECORDS_VERSION,
        dir,
        dryRun: false,
      }),
    ).toMatchObject({ status: 'refused', reason: 'promote_target_is_home' });
    expect(await keysOf(target)).toEqual([
      bucketKeys.loaderInfo(),
      'pipeline-state/records/dump-cursor.json',
    ]);
  });

  it('loader_missing for kind records', async () => {
    const { target, dir } = await setupRecords();
    await target.delete([bucketKeys.loaderInfo()]);
    expect(
      await promoteFromDir(contextFor(target).ctx, {
        version: RECORDS_VERSION,
        dir,
        dryRun: false,
      }),
    ).toEqual({ status: 'refused', reason: 'loader_missing', missing: null });
    expect(await keysOf(target)).toEqual([]);
  });
});
