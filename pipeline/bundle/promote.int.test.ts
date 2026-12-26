import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import {
  AiLabelsTotalSchema,
  AiMonthTotalSchema,
  BFormSchema,
  BundleManifestSchema,
  BundlePointerSchema,
  LoaderInfoSchema,
} from '@citizenrun/shared';
import type { BundleManifest } from '@citizenrun/shared';
import { KindManifestSchema, KindPointerSchema } from '@citizenrun/shared/kinds';
import type { KindManifest } from '@citizenrun/shared/kinds';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import { NO_FETCHER, createRunContext, runStage } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import { buildFilingRows } from '../filings/run.ts';
import { LAST_VERSION, publishLastBundle } from '../money/bundle-testing.ts';
import { RAW_ENV } from '../money/raw-testing.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { filingsRunContext, fixtureParsedFiling } from '../testing/filings.ts';
import { getTestBucket, resetStorage, testRunId } from '../testing/setup.ts';
import { publishFilingsBundle } from './filings-bundle.ts';
import {
  PROMOTE_FILE,
  PromoteArtifactSchema,
  isPromotableKey,
  requiredKindKeys,
  writeArtifact,
} from './promote-artifact.ts';
import type { PromoteArtifact } from './promote-artifact.ts';
import { packFromBucket, promoteFromDir } from './promote.ts';
import type { PromotePlan, PromoteResult } from './promote.ts';
import {
  fixtureStage,
  rewriteStageOutput,
  writeZzStageOutputs,
  zzBundleDeps,
  zzContext,
  zzTemplatesDir,
} from './testing/zz-outputs.ts';
import { runBundle } from './writer.ts';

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

// The full and filings bundles, from the pipeline's home to a bucket that stands in for production's.

const REVISION = 3;
const T1 = '2026-12-04T12:00:00.000Z';
const V1 = '20261204T120000Z-full';
const V2 = '20261204T120100Z-full';
const G1 = '20261204T120000Z-geometry';
const FILINGS_VERSION = '20261204T122900Z-filings';
const FULL_POINTER = 'bundles/index/full.json';
const GEOMETRY_POINTER = 'bundles/index/geometry.json';
const FILINGS_POINTER = 'bundles/index/filings.json';
const TOTAL_KEY = bucketKeys.aiLedgerTotal(MONTH);
const LOADER_KEY = bucketKeys.loaderInfo();
/** Private and pipeline-only objects of the home, which no artifact may ever hold. */
const HOME_ONLY = [
  'raw/filings/NC/2026-12-04/fixture/120000Z.json',
  'pipeline-state/crawl/fixture.json',
  `cache/raw/${'c'.repeat(64)}.html`,
  'field-reports/2026-12-04/a.ndjson.gz',
];

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'promote-full-'));
  dirs.push(dir);
  return dir;
}

function sha256Of(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

async function bytesOf(bucket: DataBucket, key: string): Promise<Buffer> {
  const bytes = await bucket.getBytes(key);
  expect(bytes, key).not.toBeNull();
  return Buffer.from(bytes ?? []);
}

/** Gives one more person of the ZZ output a photo of its own, stored in the home. */
async function addPhoto(home: DataBucket, ctx: RunContext, label: string): Promise<string> {
  const bytes = Buffer.from(`fixture photo ${label}`);
  const sha256 = sha256Of(bytes);
  const key = bucketKeys.asset('photos', sha256, 'jpg');
  await home.putBytes(key, bytes, 'image/jpeg');
  await rewriteStageOutput(ctx, 's09-people', 'ZZ', {
    people: (rows) => {
      const photo = rows.find((row) => row['photo'] !== null)?.['photo'];
      const at = rows.findIndex((row) => row['photo'] === null);
      expect(photo).toBeDefined();
      expect(at).toBeGreaterThan(-1);
      return rows.map((row, i) =>
        i === at ? { ...row, photo: { ...(photo as object), asset: `../../${key}` } } : row,
      );
    },
    assets: (rows) => [
      ...rows,
      { ...rows[0], path: key, sha256, bytes: bytes.length, content_type: 'image/jpeg' },
    ],
  });
  return key;
}

async function publishFull(home: DataBucket, at: string): Promise<BundleManifest> {
  const ctx = await zzContext(home, new Date(at), testRunId());
  const deps = zzBundleDeps(await zzTemplatesDir(), { writerRevision: REVISION });
  const result = await runBundle(ctx, { kind: 'full', dryRun: false, states: [] }, deps);
  expect(result.status).toBe('published');
  const version = result.status === 'published' ? (result.fullVersion ?? '') : '';
  return BundleManifestSchema.parse(
    JSON.parse((await bytesOf(home, `bundles/${version}/manifest.json`)).toString('utf8')),
  );
}

/** The home with one published ZZ full bundle: two photos, one form, and private objects beside it. */
async function fullHome() {
  const home = (await getTestBucket('data')).bucket;
  const production = (await getTestBucket('production')).bucket;
  await writeZzStageOutputs(home);
  await putLoader(home, REVISION);
  const ctx = await zzContext(home, new Date(T1), testRunId());
  await addPhoto(home, ctx, 'one');
  const pdf = Buffer.from('%PDF-1.7\n% fixture form\n%%EOF\n');
  const form = bucketKeys.asset('forms', sha256Of(pdf), 'pdf');
  await home.putBytes(form, pdf, 'application/pdf');
  const written = await runStage(
    fixtureStage('s12-forms', 'ZZ', {
      forms: [
        BFormSchema.parse({
          source_key: 'ZZ|zz-notice',
          state: 'ZZ',
          office_type_id: null,
          jurisdiction_key: null,
          kind: 'declaration',
          ballot_line: null,
          title: 'Fixture Notice of Candidacy',
          source_url: 'https://example.test/zz/forms/notice.pdf',
          asset: `../../${form}`,
          sha256: sha256Of(pdf),
          field_map: null,
          status: 'link_only',
          check_by_hand: false,
          checked_at: '2026-12-01T00:00:00.000Z',
        }),
      ],
    }),
    ctx,
    ['ZZ'],
    { dryRun: false },
  );
  expect(written.exitCode).toBe(0);
  for (const key of HOME_ONLY) {
    await home.putBytes(key, Buffer.from('fixture private bytes'), 'application/octet-stream');
  }
  await home.putJson(TOTAL_KEY, TOTAL, AiMonthTotalSchema);
  const manifest = await publishFull(home, T1);
  return { home, production, manifest };
}

async function pack(home: DataBucket, version: string, all: boolean): Promise<string> {
  const dir = await tempDir();
  const result = await packFromBucket(contextFor(home).ctx, { version, dir, all });
  expect(result.status).toBe('packed');
  return dir;
}

function promote(target: DataBucket, version: string, dir: string): Promise<PromoteResult> {
  return promoteFromDir(contextFor(target).ctx, { version, dir, dryRun: false });
}

/** Production after its first complete full bundle. */
async function promotedHome() {
  const made = await fullHome();
  const dir = await pack(made.home, V1, true);
  await putLoader(made.production, REVISION);
  const first = await promote(made.production, V1, dir);
  expect(first.status).toBe('promoted');
  return { ...made, dir, first };
}

async function publishFilings(home: DataBucket, dir: string): Promise<void> {
  const ctx = filingsRunContext({ bucket: home, now: '2026-12-04T12:29:00.000Z' });
  const rows = buildFilingRows(
    { id: 'zz-alpha', state: 'ZZ' },
    {
      rows: [fixtureParsedFiling({ name: 'Alpha One' })],
      errors: 0,
      partyLabels: [],
      statusLabels: [],
    },
  ).rows;
  expect(
    await publishFilingsBundle(
      ctx,
      [
        {
          source: 'zz-alpha',
          state: 'ZZ',
          fetchedAt: '2026-12-04T12:20:00.000Z',
          proven: { complete: true, incomplete: null, unstated: [] },
          rows,
        },
      ],
      { writerRevision: REVISION, artifactDir: dir },
    ),
  ).toEqual({ status: 'published', version: FILINGS_VERSION });
}

describe('promote --from a full or filings artifact', () => {
  it('uploads files and assets, then the manifest, then the pointers, then the month total', async () => {
    const { home, production, manifest } = await fullHome();
    expect(manifest.assets.map((asset) => asset.kind).sort()).toEqual(['form', 'photo', 'photo']);
    const dir = await pack(home, V1, true);
    await putLoader(production, REVISION);
    const order: string[] = [];
    const { ctx, lines } = contextFor(recording(production, order));
    const result = await promoteFromDir(ctx, { version: V1, dir, dryRun: false });
    const assets = manifest.assets.map((asset) => asset.path.slice('../../'.length));
    const geometry = ['ATTRIBUTION.md', 'geometry/ZZ.ndjson.gz', 'zip_centroids.ndjson.gz'];
    const files = ['ATTRIBUTION.md', ...manifest.files.map((file) => file.path)].sort((a, b) =>
      Buffer.compare(Buffer.from(a), Buffer.from(b)),
    );
    expect(order).toEqual([
      ...assets,
      ...geometry.map((path) => `bundles/${G1}/${path}`),
      `bundles/${G1}/manifest.json`,
      ...files.map((path) => `bundles/${V1}/${path}`),
      `bundles/${V1}/manifest.json`,
      GEOMETRY_POINTER,
      FULL_POINTER,
      TOTAL_KEY,
    ]);
    expect(result).toEqual({
      status: 'promoted',
      uploaded: order.length - 3,
      present: 0,
      pointers: ['geometry.json', 'full.json'],
      totalCopied: true,
    });
    // The stored objects, with the home's bytes and their content types, and nothing else.
    expect(await keysOf(production)).toEqual([...order, LOADER_KEY].sort());
    for (const key of order.slice(0, -3)) {
      expect((await bytesOf(production, key)).equals(await bytesOf(home, key)), key).toBe(true);
    }
    for (const [key, type] of [
      [assets.find((path) => path.endsWith('.jpg')), 'image/jpeg'],
      [assets.find((path) => path.endsWith('.pdf')), 'application/pdf'],
      [`bundles/${V1}/offices.ndjson.gz`, 'application/gzip'],
      [`bundles/${V1}/manifest.json`, 'application/json'],
    ] as const) {
      expect((await production.head(key ?? ''))?.contentType, key).toBe(type);
    }
    expect(await production.getJson(FULL_POINTER, BundlePointerSchema)).toMatchObject({
      kind: 'full',
      version: V1,
      manifest: `bundles/${V1}/manifest.json`,
    });
    expect(await production.getJson(GEOMETRY_POINTER, BundlePointerSchema)).toMatchObject({
      kind: 'geometry',
      version: G1,
    });
    expect(lines.find((line) => line.parsed.event === 'promote.done')?.parsed).toMatchObject({
      version: V1,
      kind: 'full',
      assets: 3,
    });
  });

  it('copies the month total and goes on without one', async () => {
    const { home, production } = await promotedHome();
    expect(await bytesOf(production, TOTAL_KEY)).toEqual(await bytesOf(home, TOTAL_KEY));
    await home.delete([TOTAL_KEY]);
    const dir = await pack(home, V1, true);
    await production.delete(await keysOf(production));
    await putLoader(production, REVISION);
    expect(await promote(production, V1, dir)).toMatchObject({
      status: 'promoted',
      totalCopied: false,
    });
    expect((await keysOf(production)).filter((key) => key.startsWith('ai-ledger/'))).toEqual([]);
  });

  it('refuses without loader.json', async () => {
    const { home, production } = await fullHome();
    const dir = await pack(home, V1, true);
    expect(await promote(production, V1, dir)).toEqual({
      status: 'refused',
      reason: 'loader_missing',
      missing: null,
    });
    expect(await keysOf(production)).toEqual([]);
  });

  it('refuses an older production loader', async () => {
    const { home, production } = await fullHome();
    const dir = await pack(home, V1, true);
    const at = '2026-12-04T10:00:00.000Z';
    for (const [loader, reason] of [
      [{ schema_version: 1, schema_revision: REVISION - 1, updated_at: at }, 'loader_too_old'],
      [{ schema_version: 2, schema_revision: REVISION, updated_at: at }, 'loader_too_old'],
      [{ schema_version: 1 }, 'loader_missing'],
    ] as const) {
      await production.putBytes(
        LOADER_KEY,
        Buffer.from(JSON.stringify(loader)),
        'application/json',
      );
      expect(await promote(production, V1, dir)).toMatchObject({ status: 'refused', reason });
      expect(await keysOf(production)).toEqual([LOADER_KEY]);
    }
  });

  it('waits for the first full bundle', async () => {
    const { home, production } = await fullHome();
    const second = await publishFull(home, '2026-12-04T12:01:00.000Z');
    expect(second.version).toBe(V2);
    const incremental = await pack(home, V2, false);
    expect((await readArtifact(incremental)).complete).toBe(false);
    const filings = await tempDir();
    await publishFilings(home, filings);
    await putLoader(production, REVISION);
    for (const [version, dir] of [
      [V2, incremental],
      [FILINGS_VERSION, filings],
    ] as const) {
      const { ctx, lines } = contextFor(production);
      expect(await promoteFromDir(ctx, { version, dir, dryRun: false })).toEqual({
        status: 'skipped',
        reason: 'awaiting_first_full',
      });
      expect(await keysOf(production)).toEqual([LOADER_KEY]);
      expect(lines.map((line) => line.parsed.event)).toContain('promote.skipped');
    }
  });

  it('promotes a filings bundle once a full bundle is there', async () => {
    const { home, production } = await promotedHome();
    const dir = await tempDir();
    await publishFilings(home, dir);
    const order: string[] = [];
    expect(await promote(recording(production, order), FILINGS_VERSION, dir)).toMatchObject({
      status: 'promoted',
      uploaded: 2,
      pointers: ['filings.json'],
    });
    expect(order).toEqual([
      `bundles/${FILINGS_VERSION}/filings.ndjson.gz`,
      `bundles/${FILINGS_VERSION}/manifest.json`,
      FILINGS_POINTER,
      TOTAL_KEY,
    ]);
    expect(await production.getJson(FILINGS_POINTER, BundlePointerSchema)).toMatchObject({
      kind: 'filings',
      version: FILINGS_VERSION,
    });
  });

  it('an incremental artifact completes against production', async () => {
    const { home, production, manifest } = await promotedHome();
    const photo = await addPhoto(home, await zzContext(home, new Date(T1), testRunId()), 'two');
    const second = await publishFull(home, '2026-12-04T12:01:00.000Z');
    expect(second.assets).toHaveLength(manifest.assets.length + 1);
    expect(second.geometry_version).toBe(G1);
    const dir = await pack(home, V2, false);
    const held = (await readArtifact(dir)).files.map((file) => file.key);
    expect(held.filter((key) => !key.startsWith(`bundles/${V2}/`))).toEqual([TOTAL_KEY, photo]);
    const pointerBefore = await bytesOf(production, GEOMETRY_POINTER);
    const order: string[] = [];
    expect(await promote(recording(production, order), V2, dir)).toMatchObject({
      status: 'promoted',
      pointers: ['full.json'],
    });
    expect(order).not.toContain(GEOMETRY_POINTER);
    expect(await bytesOf(production, GEOMETRY_POINTER)).toEqual(pointerBefore);
    for (const asset of second.assets) {
      expect(await production.head(asset.path.slice('../../'.length)), asset.path).not.toBeNull();
    }
    expect(await production.getJson(FULL_POINTER, BundlePointerSchema)).toMatchObject({
      version: V2,
    });
  });

  it('refuses an incomplete artifact once production has a full bundle', async () => {
    const { home, production, manifest } = await promotedHome();
    await publishFull(home, '2026-12-04T12:01:00.000Z');
    const dir = await pack(home, V2, false);
    await production.delete([manifest.assets[0]?.path.slice('../../'.length) ?? '']);
    const before = await keysOf(production);
    const { ctx, lines } = contextFor(production);
    expect(await promoteFromDir(ctx, { version: V2, dir, dryRun: false })).toEqual({
      status: 'refused',
      reason: 'promote_incomplete',
      missing: { assets: 1, geometry: 0, bundle: 0 },
    });
    expect(await keysOf(production)).toEqual(before);
    // The counts are logged, never the key.
    const logged = lines.map((line) => line.raw).join('\n');
    expect(logged).toContain('promote_incomplete');
    expect(logged).not.toContain(manifest.assets[0]?.sha256);
  });

  it('counts the geometry production lacks', async () => {
    const { home, production } = await promotedHome();
    await publishFull(home, '2026-12-04T12:01:00.000Z');
    const dir = await pack(home, V2, false);
    await production.delete([`bundles/${G1}/geometry/ZZ.ndjson.gz`]);
    expect(await promote(production, V2, dir)).toMatchObject({
      reason: 'promote_incomplete',
      missing: { assets: 0, geometry: 1, bundle: 0 },
    });
    // With its manifest gone too, the geometry is still reported as missing.
    await production.delete([`bundles/${G1}/manifest.json`]);
    expect(await promote(production, V2, dir)).toMatchObject({
      reason: 'promote_incomplete',
      missing: { assets: 0, geometry: 1, bundle: 0 },
    });
  });

  it('refuses a changed byte', async () => {
    const { home, production, manifest } = await fullHome();
    await putLoader(production, REVISION);
    const changed = async (key: string) => {
      const dir = await pack(home, V1, true);
      const bytes = await readFile(join(dir, key));
      bytes[bytes.length - 1] = (bytes.at(-1) ?? 0) ^ 0xff;
      return { dir, bytes };
    };
    const file = `bundles/${V1}/offices.ndjson.gz`;
    const { dir, bytes } = await changed(file);
    await writeFile(join(dir, file), bytes);
    expect(await promote(production, V1, dir)).toMatchObject({ reason: 'promote_checksum' });
    // Listed with its new hash, the file, an asset or a geometry file still differs from its manifest.
    for (const key of [
      file,
      `bundles/${G1}/geometry/ZZ.ndjson.gz`,
      manifest.assets[0]?.path.slice('../../'.length) ?? '',
    ]) {
      const listed = await changed(key);
      await replaceListed(listed.dir, key, listed.bytes);
      expect(await promote(production, V1, listed.dir), key).toMatchObject({
        status: 'refused',
        reason: 'promote_checksum',
      });
    }
    expect(await keysOf(production)).toEqual([LOADER_KEY]);
  });

  it('refuses a file outside the open-data list', async () => {
    const { home, production } = await fullHome();
    await putLoader(production, REVISION);
    const dir = await pack(home, V1, true);
    // The pack of a home full of private objects holds none of them.
    const entries = await readdir(dir, { recursive: true, withFileTypes: true });
    const held = entries
      .filter((entry) => entry.isFile())
      .map((entry) => relative(dir, join(entry.parentPath, entry.name)));
    expect(held).toContain(PROMOTE_FILE);
    expect(held.filter((key) => key !== PROMOTE_FILE && !isPromotableKey(key))).toEqual([]);
    await addFile(dir, 'raw/filings/NC/x.json');
    expect(await promote(production, V1, dir)).toEqual({
      status: 'refused',
      reason: 'promote_unexpected_file',
      missing: null,
    });
    expect(await keysOf(production)).toEqual([LOADER_KEY]);
  });

  it('never moves a pointer backwards', async () => {
    const { home, production } = await fullHome();
    const dir = await pack(home, V1, true);
    await putLoader(production, REVISION);
    const newer = {
      kind: 'full' as const,
      version: '20261211T120000Z-full',
      manifest: 'bundles/20261211T120000Z-full/manifest.json',
      published_at: '2026-12-11T12:00:00.000Z',
    };
    await production.putJson(FULL_POINTER, newer, BundlePointerSchema);
    const { ctx, lines } = contextFor(production);
    expect(await promoteFromDir(ctx, { version: V1, dir, dryRun: false })).toMatchObject({
      status: 'promoted',
      pointers: ['geometry.json'],
    });
    expect(await production.getJson(FULL_POINTER, BundlePointerSchema)).toEqual(newer);
    expect(await production.head(`bundles/${V1}/manifest.json`)).not.toBeNull();
    expect(
      lines.find((line) => line.parsed.event === 'promote.pointer_kept')?.parsed,
    ).toMatchObject({ kind: 'full', version: V1, current: newer.version });
  });

  it('a second run writes only the total', async () => {
    const { production, dir, first } = await promotedHome();
    const order: string[] = [];
    expect(await promote(recording(production, order), V1, dir)).toEqual({
      status: 'promoted',
      uploaded: 0,
      present: first.status === 'promoted' ? first.uploaded : -1,
      pointers: [],
      totalCopied: true,
    });
    expect(order).toEqual([TOTAL_KEY]);
  });

  it('a run stopped part-way is finished by the next', async () => {
    const { home, production } = await fullHome();
    const dir = await pack(home, V1, true);
    await putLoader(production, REVISION);
    const manifestKey = `bundles/${V1}/manifest.json`;
    const failing: DataBucket = {
      ...production,
      putStream: (key, body, type) => {
        if (key !== manifestKey) return production.putStream(key, body, type);
        body.destroy();
        return Promise.reject(new Error('fixture store failure'));
      },
    };
    await expect(promote(failing, V1, dir)).rejects.toThrow('fixture store failure');
    expect(await production.head(FULL_POINTER)).toBeNull();
    expect(await production.head(GEOMETRY_POINTER)).toBeNull();
    expect(await promote(production, V1, dir)).toMatchObject({
      status: 'promoted',
      uploaded: 1,
      pointers: ['geometry.json', 'full.json'],
    });
  });

  it("refuses the pipeline's home as the target", async () => {
    const { home } = await fullHome();
    const dir = await pack(home, V1, true);
    const before = await keysOf(home);
    expect(await promote(home, V1, dir)).toEqual({
      status: 'refused',
      reason: 'promote_target_is_home',
      missing: null,
    });
    expect(await keysOf(home)).toEqual(before);
  });

  it('dry run writes nothing', async () => {
    const { home, production } = await fullHome();
    const dir = await pack(home, V1, true);
    await putLoader(production, REVISION);
    let planned: PromotePlan | null = null;
    const dry = await promoteFromDir(contextFor(production).ctx, {
      version: V1,
      dir,
      dryRun: true,
      onPlan: (plan) => {
        planned = plan;
      },
    });
    expect(await keysOf(production)).toEqual([LOADER_KEY]);
    const order: string[] = [];
    expect(await promote(recording(production, order), V1, dir)).toEqual(dry);
    const seen = planned as PromotePlan | null;
    expect([...(seen?.uploads ?? []), ...(seen?.pointers ?? []), ...(seen?.totals ?? [])]).toEqual(
      order,
    );
  });
});

describe('promote --pack', () => {
  it('refuses a version the bucket does not hold and one whose files are gone', async () => {
    const { home } = await fullHome();
    const { ctx } = contextFor(home);
    const dir = await tempDir();
    expect(await packFromBucket(ctx, { version: V2, dir, all: true })).toEqual({
      status: 'refused',
      reason: 'not_published',
    });
    await home.delete([`bundles/${V1}/offices.ndjson.gz`]);
    expect(await packFromBucket(ctx, { version: V1, dir, all: true })).toEqual({
      status: 'refused',
      reason: 'artifact_invalid',
    });
    expect(await readdir(dir)).not.toContain(PROMOTE_FILE);
  });

  it('without an earlier version is complete, and a dry run counts and writes no file', async () => {
    const { home } = await fullHome();
    const { ctx } = contextFor(home);
    const dir = await tempDir();
    const dry = await packFromBucket(ctx, { version: V1, dir, all: false, dryRun: true });
    expect(dry).toMatchObject({ status: 'packed', complete: true });
    expect(await readdir(dir)).toEqual([]);
    const wet = await packFromBucket(ctx, { version: V1, dir, all: false });
    // The written artifact holds the month total besides.
    expect(wet).toMatchObject({
      complete: true,
      files: (dry.status === 'packed' ? dry.files : 0) + 1,
    });
  });

  it('packs and promotes a money version from home to production, and a second run uploads 0', async () => {
    const { home, target } = await setup();
    const dir = await tempDir();
    const dry = await packFromBucket(contextFor(home).ctx, {
      version: VERSION,
      dir,
      all: false,
      dryRun: true,
    });
    expect(dry).toMatchObject({ status: 'packed', complete: true });
    expect(await readdir(dir)).toEqual([]);

    const packed = await packFromBucket(contextFor(home).ctx, {
      version: VERSION,
      dir,
      all: false,
    });
    expect(packed).toMatchObject({
      status: 'packed',
      complete: true,
      // Written artifact adds pipeline-total.json and labels-total.json.
      files: (dry.status === 'packed' ? dry.files : 0) + 2,
    });

    const first = await promote(target, VERSION, dir);
    expect(first).toMatchObject({
      status: 'promoted',
      pointers: ['money.json'],
      totalCopied: true,
    });
    expect(await target.getJson(POINTER, KindPointerSchema)).toMatchObject({
      kind: 'money',
      version: VERSION,
    });
    const second = await promote(target, VERSION, dir);
    expect(second).toMatchObject({ status: 'promoted', uploaded: 0, pointers: [] });
  });

  it('packs and promotes a records version (including document texts) from home to production, and a second run uploads 0', async () => {
    const { home, target, manifest } = await setupRecords();
    const docTextPath = 'document_texts/US.ndjson.gz';
    const docBytes = encodeNdjsonGz([{ document_key: 'us-doc-1', text: 'fixture text' }]);
    await home.putBytes(
      bucketKeys.bundleFile(RECORDS_VERSION, docTextPath),
      docBytes,
      'application/gzip',
    );
    const updatedManifest: KindManifest = {
      ...manifest,
      document_texts: [
        {
          path: docTextPath,
          sha256: sha256Of(docBytes),
          bytes: docBytes.byteLength,
        },
      ],
    };
    await home.putJson(RECORDS_MANIFEST_KEY, updatedManifest, KindManifestSchema);

    const dir = await tempDir();
    const dry = await packFromBucket(contextFor(home).ctx, {
      version: RECORDS_VERSION,
      dir,
      all: false,
      dryRun: true,
    });
    expect(dry).toMatchObject({ status: 'packed', complete: true });
    expect(await readdir(dir)).toEqual([]);

    const packed = await packFromBucket(contextFor(home).ctx, {
      version: RECORDS_VERSION,
      dir,
      all: false,
    });
    expect(packed).toMatchObject({
      status: 'packed',
      complete: true,
      files: (dry.status === 'packed' ? dry.files : 0) + 2,
    });

    const first = await promote(target, RECORDS_VERSION, dir);
    expect(first).toMatchObject({
      status: 'promoted',
      pointers: ['records.json'],
      totalCopied: true,
    });
    expect(await target.getJson(RECORDS_POINTER, KindPointerSchema)).toMatchObject({
      kind: 'records',
      version: RECORDS_VERSION,
    });
    expect(await target.head(bucketKeys.bundleFile(RECORDS_VERSION, docTextPath))).not.toBeNull();
    const second = await promote(target, RECORDS_VERSION, dir);
    expect(second).toMatchObject({ status: 'promoted', uploaded: 0, pointers: [] });
  });

  it('packs and promotes a filings version from home to production, and a second run uploads 0', async () => {
    const { home, production } = await promotedHome();
    const unused = await tempDir();
    await publishFilings(home, unused);
    const dir = await tempDir();
    const packed = await packFromBucket(contextFor(home).ctx, {
      version: FILINGS_VERSION,
      dir,
      all: false,
    });
    expect(packed).toMatchObject({ status: 'packed', complete: true });
    const first = await promote(production, FILINGS_VERSION, dir);
    expect(first).toMatchObject({
      status: 'promoted',
      uploaded: 2,
      pointers: ['filings.json'],
    });
    const second = await promote(production, FILINGS_VERSION, dir);
    expect(second).toMatchObject({ status: 'promoted', uploaded: 0, pointers: [] });
  });

  it('refuses an absent or broken money or records version', async () => {
    const { home } = await setup();
    const { ctx } = contextFor(home);
    const dir = await tempDir();
    expect(
      await packFromBucket(ctx, { version: '20261211T120000Z-money', dir, all: false }),
    ).toEqual({ status: 'refused', reason: 'not_published' });
    expect(
      await packFromBucket(ctx, { version: '20261211T120000Z-records', dir, all: false }),
    ).toEqual({ status: 'refused', reason: 'not_published' });
    await home.delete([ATTRIBUTION_KEY]);
    expect(await packFromBucket(ctx, { version: VERSION, dir, all: false })).toEqual({
      status: 'refused',
      reason: 'artifact_invalid',
    });
  });
});
