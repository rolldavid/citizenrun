import { createHash } from 'node:crypto';
import { BundleManifestSchema, BundlePointerSchema } from '@citizenrun/shared';
import type { BundleManifest } from '@citizenrun/shared';
import { KindPointerSchema } from '@citizenrun/shared/kinds';
import { LAST_VERSION, publishLastBundle } from '../money/bundle-testing.ts';
import { beforeEach, describe, expect, it } from 'vitest';
import { captureLogger } from '../testing/capture-log.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import { bucketKeys, createDataBucket } from './bucket.ts';
import type { DataBucket } from './bucket.ts';
import {
  HOME_COPY_SOURCE,
  HomeCopyError,
  assertRemoteTarget,
  homeCopy,
  isNeverCopied,
} from './home-copy.ts';

const VERSION = '20261116T030000Z-full';
const FILE_BYTES = Buffer.from('fixture bundle file bytes');
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

const MANIFEST: BundleManifest = {
  format: 'citizenrun-bundle',
  kind: 'full',
  version: VERSION,
  schema_version: 1,
  schema_revision: 0,
  created_at: '2026-11-16T03:00:00.000Z',
  git_sha: 'f'.repeat(40),
  geometry_version: '20261116T000000Z-geometry',
  tiger_vintage: null,
  states: ['ZZ'],
  files: [
    {
      name: 'jurisdictions',
      state: null,
      path: 'jurisdictions.ndjson.gz',
      sha256: sha256(FILE_BYTES),
      bytes: FILE_BYTES.length,
      rows: 1,
    },
  ],
  assets: [],
  datasets: {},
  checks: [{ name: 'personal_data', passed: true, detail: 'Fixture check passed.' }],
  filing_sources: [],
  two_source_fields: 0,
  coverage_path: null,
  attribution_path: null,
};

const COPIED: Readonly<Record<string, string>> = {
  'datasets/fixture/2026/listing.csv': 'text/csv',
  'raw/filings/ZZ/2026-11-16/fixture-source/120000Z.html': 'text/html',
  'pipeline-state/hosts.json': 'application/json',
  'ai-ledger/2026-11/pipeline-total.json': 'application/json',
};

const NEVER: readonly string[] = [
  'bundles/index/loader.json',
  'bundles/index/load-status.json',
  'field-reports/2026-11-16/fixture-export.ndjson.gz',
  'ai-ledger/2026-11/worker.json',
  'pipeline-state/field-reports/processed.json',
  'ml/x.ndjson',
  'models/m.onnx',
];

async function seed(source: DataBucket): Promise<void> {
  await source.putBytes(
    bucketKeys.bundleFile(VERSION, 'jurisdictions.ndjson.gz'),
    FILE_BYTES,
    'application/gzip',
  );
  await source.putJson(
    bucketKeys.bundleFile(VERSION, 'manifest.json'),
    MANIFEST,
    BundleManifestSchema,
  );
  await source.putJson(
    bucketKeys.pointer('full'),
    {
      kind: 'full',
      version: VERSION,
      manifest: `bundles/${VERSION}/manifest.json`,
      published_at: '2026-11-16T03:10:00.000Z',
    },
    BundlePointerSchema,
  );
  for (const [key, type] of Object.entries(COPIED)) {
    await source.putBytes(key, Buffer.from(`content of ${key}`), type);
  }
  for (const key of NEVER) {
    await source.putBytes(key, Buffer.from('local only'), 'application/octet-stream');
  }
}

async function keysOf(bucket: DataBucket): Promise<string[]> {
  const out: string[] = [];
  for await (const info of bucket.list('')) {
    out.push(info.key);
  }
  return out.sort();
}

/** A target that records the order of its copies. */
function recording(target: DataBucket, order: string[]): DataBucket {
  return {
    ...target,
    copyFrom: async (source, key) => {
      order.push(key);
      return target.copyFrom(source, key);
    },
  };
}

async function buckets() {
  const source = (await getTestBucket('data')).bucket;
  const target = (await getTestBucket('target')).bucket;
  await seed(source);
  return { source, target };
}

beforeEach(async () => {
  await resetStorage();
});

describe('homeCopy', () => {
  it('copies every object outside the never-copied list with key, length and content type', async () => {
    const { source, target } = await buckets();
    const { log, lines } = captureLogger();
    const report = await homeCopy(source, target, { dryRun: false, log });
    const expected = [
      ...Object.keys(COPIED),
      bucketKeys.bundleFile(VERSION, 'jurisdictions.ndjson.gz'),
      bucketKeys.bundleFile(VERSION, 'manifest.json'),
      bucketKeys.pointer('full'),
    ].sort();
    expect(await keysOf(target)).toEqual(expected);
    for (const key of expected) {
      const from = await source.head(key);
      const to = await target.head(key);
      expect(to?.size).toBe(from?.size);
      expect(to?.contentType).toBe(from?.contentType);
    }
    expect(report.neverCopied).toBe(NEVER.length);
    expect(report.copied.raw).toEqual({ objects: 1, bytes: expect.any(Number) as number });
    const done = lines.find((line) => line.parsed.event === 'home_copy.done');
    expect(done).toBeDefined();
    // A raw/ key is counted, never written to a log line.
    expect(lines.map((line) => line.raw).join('\n')).not.toContain('raw/filings');
  });

  it('never copies loader.json, field-reports, worker.json, processed.json, ml or models', async () => {
    const { source, target } = await buckets();
    await homeCopy(source, target, { dryRun: false, log: captureLogger().log });
    const copied = await keysOf(target);
    for (const key of NEVER) {
      expect(isNeverCopied(key)).toBe(true);
      expect(copied).not.toContain(key);
    }
    expect(isNeverCopied('mlx/a')).toBe(false);
    expect(isNeverCopied('modelsx/a')).toBe(false);
    expect(isNeverCopied('ai-ledger/2026-11/pipeline-total.json')).toBe(false);
    expect(isNeverCopied('bundles/index/full.json')).toBe(false);
  });

  it('writes the pointers last', async () => {
    const { source, target } = await buckets();
    const order: string[] = [];
    await homeCopy(source, recording(target, order), { dryRun: false, log: captureLogger().log });
    expect(order.at(-1)).toBe(bucketKeys.pointer('full'));
    expect(order.indexOf(bucketKeys.bundleFile(VERSION, 'manifest.json'))).toBeLessThan(
      order.indexOf(bucketKeys.pointer('full')),
    );
    const rest = order.slice(0, -1);
    expect(rest).toEqual([...rest].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))));
  });

  it('a target key of a different length stops before any write', async () => {
    const { source, target } = await buckets();
    await target.putBytes('pipeline-state/hosts.json', Buffer.from('{}'), 'application/json');
    const order: string[] = [];
    const attempt = homeCopy(source, recording(target, order), {
      dryRun: false,
      log: captureLogger().log,
    });
    await expect(attempt).rejects.toMatchObject({
      errorCode: 'home_copy.target_differs',
      keys: ['pipeline-state/hosts.json'],
    });
    expect(order).toEqual([]);
    expect(await keysOf(target)).toEqual(['pipeline-state/hosts.json']);
  });

  it('a manifest file changed in the target fails the verify', async () => {
    const { source, target } = await buckets();
    // Same length, other bytes: skipped as present, then caught by the manifest's hash.
    const changed = Buffer.from(FILE_BYTES);
    changed[0] = changed[0] === 0x41 ? 0x42 : 0x41;
    await target.putBytes(
      bucketKeys.bundleFile(VERSION, 'jurisdictions.ndjson.gz'),
      changed,
      'application/gzip',
    );
    const attempt = homeCopy(source, target, { dryRun: false, log: captureLogger().log });
    await expect(attempt).rejects.toBeInstanceOf(HomeCopyError);
    await expect(attempt).rejects.toMatchObject({
      errorCode: 'home_copy.verify_failed',
      keys: [bucketKeys.bundleFile(VERSION, 'jurisdictions.ndjson.gz')],
    });
  });

  it("checks a manifest file named in an earlier version's folder", async () => {
    const { source, target } = await buckets();
    const earlier = '20261115T030000Z-geometry';
    const later = '20261116T000000Z-geometry';
    const bytes = Buffer.from('fixture geometry bytes');
    await source.putBytes(
      bucketKeys.bundleFile(earlier, 'geometry/ZZ.ndjson.gz'),
      bytes,
      'application/gzip',
    );
    await source.putJson(
      bucketKeys.bundleFile(later, 'manifest.json'),
      {
        ...MANIFEST,
        kind: 'geometry',
        version: later,
        geometry_version: null,
        files: [
          {
            name: 'geometry',
            state: 'ZZ',
            path: `../${earlier}/geometry/ZZ.ndjson.gz`,
            sha256: sha256(bytes),
            bytes: bytes.length,
            rows: 1,
          },
        ],
      },
      BundleManifestSchema,
    );
    await homeCopy(source, target, { dryRun: false, log: captureLogger().log });
    expect(await keysOf(target)).toContain(bucketKeys.bundleFile(earlier, 'geometry/ZZ.ndjson.gz'));
  });

  it('record-reports/ and record-overrides/ keys never arrive', async () => {
    const { source, target } = await buckets();
    const exports = [
      'record-reports/2026-12-02/export-1.ndjson.gz',
      'record-overrides/current.ndjson.gz',
    ];
    for (const key of exports) {
      await source.putBytes(key, Buffer.from('local export'), 'application/gzip');
      expect(isNeverCopied(key)).toBe(true);
    }
    const report = await homeCopy(source, target, { dryRun: false, log: captureLogger().log });
    const copied = await keysOf(target);
    for (const key of exports) {
      expect(copied).not.toContain(key);
    }
    expect(report.neverCopied).toBe(NEVER.length + exports.length);
    expect(isNeverCopied('record-reportsx/a')).toBe(false);
  });

  it('funding-private/ and raw/fec-filings/ keys arrive with their lengths, counted and never logged', async () => {
    const { source, target } = await buckets();
    const priv = [
      'funding-private/txn/2026/C99999201/C99999101.ndjson.gz',
      `funding-private/pages/fec:C99999101/${sha256(Buffer.from('page'))}.html`,
      'raw/fec-filings/C99999101/1000001.fec',
      'pipeline-state/funding/raw-progress.json',
      'reports/funding/20261127T120000Z-money/filers-by-status.json',
    ];
    for (const key of priv) {
      await source.putBytes(key, Buffer.from(`content of ${key}`), 'application/octet-stream');
    }
    const { log, lines } = captureLogger();
    const report = await homeCopy(source, target, { dryRun: false, log });
    for (const key of priv) {
      expect((await target.head(key))?.size).toBe((await source.head(key))?.size);
    }
    expect(report.copied['funding-private']).toEqual({
      objects: 2,
      bytes: expect.any(Number) as number,
    });
    const logged = lines.map((line) => line.raw).join('\n');
    expect(logged).not.toContain('funding-private/txn');
    expect(logged).not.toContain('C99999101');
  });

  it('money.json is written after the bundle it names and verifies with KindPointerSchema', async () => {
    const { source, target } = await buckets();
    const manifest = await publishLastBundle(source);
    const order: string[] = [];
    await homeCopy(source, recording(target, order), { dryRun: false, log: captureLogger().log });
    const pointer = 'bundles/index/money.json';
    const manifestKey = bucketKeys.bundleFile(LAST_VERSION, 'manifest.json');
    for (const file of manifest.files) {
      expect(order.indexOf(bucketKeys.bundleFile(LAST_VERSION, file.path))).toBeLessThan(
        order.indexOf(pointer),
      );
    }
    expect(order.indexOf(manifestKey)).toBeLessThan(order.indexOf(pointer));
    expect(await target.getJson(pointer, KindPointerSchema)).toMatchObject({
      kind: 'money',
      version: LAST_VERSION,
    });
  });

  it('a money.json that fails KindPointerSchema, or a money manifest file changed in the target, fails the verify', async () => {
    const { source, target } = await buckets();
    await source.putBytes(
      'bundles/index/money.json',
      Buffer.from(JSON.stringify({ kind: 'money', version: 'x' })),
      'application/json',
    );
    await expect(
      homeCopy(source, target, { dryRun: false, log: captureLogger().log }),
    ).rejects.toMatchObject({
      errorCode: 'home_copy.verify_failed',
      keys: ['bundles/index/money.json'],
    });

    await resetStorage();
    const fresh = await buckets();
    const manifest = await publishLastBundle(fresh.source);
    const first = bucketKeys.bundleFile(LAST_VERSION, manifest.files[0]?.path ?? '');
    const bytes = Buffer.from((await fresh.source.getBytes(first)) ?? []);
    bytes[bytes.length - 1] = (bytes.at(-1) ?? 0) ^ 0xff;
    await fresh.target.putBytes(first, bytes, 'application/gzip');
    await expect(
      homeCopy(fresh.source, fresh.target, { dryRun: false, log: captureLogger().log }),
    ).rejects.toMatchObject({ errorCode: 'home_copy.verify_failed', keys: [first] });
  });

  it('a target on localhost is refused', async () => {
    const { config } = await getTestBucket('target');
    expect(() => {
      assertRemoteTarget(HOME_COPY_SOURCE, config);
    }).toThrow(expect.objectContaining({ errorCode: 'home_copy.bad_target' }) as Error);
    for (const endpoint of ['http://127.0.0.1:8333', 'http://seaweedfs:8333']) {
      expect(() => {
        assertRemoteTarget(HOME_COPY_SOURCE, { ...config, endpoint });
      }).toThrow(HomeCopyError);
    }
    expect(() => {
      assertRemoteTarget(HOME_COPY_SOURCE, { ...HOME_COPY_SOURCE });
    }).toThrow(HomeCopyError);
    expect(() => {
      assertRemoteTarget(HOME_COPY_SOURCE, {
        ...config,
        endpoint: 'https://storage.example.test',
      });
    }).not.toThrow();
  });

  it('a second run copies nothing', async () => {
    const { source, target } = await buckets();
    await homeCopy(source, target, { dryRun: false, log: captureLogger().log });
    const order: string[] = [];
    const report = await homeCopy(source, recording(target, order), {
      dryRun: false,
      log: captureLogger().log,
    });
    expect(order).toEqual([]);
    expect(report.copied).toEqual({});
    expect(report.skippedPresent).toBe(Object.keys(COPIED).length + 3);
  });

  it('dry run writes nothing', async () => {
    const { source } = await buckets();
    const { config } = await getTestBucket('target');
    const { log, lines } = captureLogger();
    const dryTarget = createDataBucket(config, { dryRun: true, log });
    const report = await homeCopy(source, dryTarget, { dryRun: true, log });
    expect(await keysOf(dryTarget)).toEqual([]);
    expect(report.dryRun).toBe(true);
    expect(report.copied.bundles?.objects).toBe(3);
    expect(lines.some((line) => line.parsed.event === 'home_copy.done')).toBe(true);
  });
});

describe('homeCopy of the records prefixes', () => {
  const TEXT = sha256(Buffer.from('fixture text'));
  const RECORDS_VERSION = '20261205T120000Z-records';
  const RECORDS_POINTER = 'bundles/index/records.json';

  it('never copies notices-private', async () => {
    const { source, target } = await buckets();
    const carried = [
      'stage-out/s13-records-congress/US/roll_calls.ndjson.gz',
      'stage-out/s13-records-openstates/NC/_meta.json',
      'pipeline-state/records/version-map/us-house.ndjson.gz',
      'pipeline-state/records/dump-cursor.json',
      `labels/findings/${TEXT}/LA.json`,
      `cache/text/${TEXT}.txt.gz`,
      'datasets/voteview-rollcalls/119-2026-12-02/HS119_rollcalls.csv',
      'datasets/govinfo-billstatus/119-2026-12-02/BILLSTATUS-119-hr.zip',
      'datasets/house-clerk-votes/2026-12-02/roll323.xml',
    ];
    const notices = [
      'notices-private/body_go_live/20261205T120000Z.ndjson.gz',
      'notices-private/committee_listed/20261205T120000Z.ndjson.gz',
    ];
    for (const key of [...carried, ...notices]) {
      await source.putBytes(key, Buffer.from(`content of ${key}`), 'application/octet-stream');
    }
    const { log, lines } = captureLogger();
    const report = await homeCopy(source, target, { dryRun: false, log });
    const copied = await keysOf(target);
    for (const key of carried) {
      expect(copied, key).toContain(key);
    }
    for (const key of notices) {
      expect(isNeverCopied(key)).toBe(true);
      expect(copied).not.toContain(key);
    }
    expect(report.neverCopied).toBe(NEVER.length + notices.length);
    expect(report.copied['notices-private']).toBeUndefined();
    expect(isNeverCopied('notices-privatex/a')).toBe(false);
    expect(lines.map((line) => line.raw).join('\n')).not.toContain('body_go_live');
  });

  it('verifies records.json', async () => {
    const { source, target } = await buckets();
    await source.putJson(
      RECORDS_POINTER,
      {
        kind: 'records',
        version: RECORDS_VERSION,
        manifest: `bundles/${RECORDS_VERSION}/manifest.json`,
        published_at: '2026-12-05T12:10:00.000Z',
      },
      KindPointerSchema,
    );
    await homeCopy(source, target, { dryRun: false, log: captureLogger().log });
    expect(await target.getJson(RECORDS_POINTER, KindPointerSchema)).toMatchObject({
      kind: 'records',
      version: RECORDS_VERSION,
    });

    // A pointer that arrives corrupted in the target fails the verify.
    await resetStorage();
    const fresh = await buckets();
    await fresh.source.putBytes(
      RECORDS_POINTER,
      Buffer.from(JSON.stringify({ kind: 'records', version: RECORDS_VERSION })),
      'application/json',
    );
    await expect(
      homeCopy(fresh.source, fresh.target, { dryRun: false, log: captureLogger().log }),
    ).rejects.toMatchObject({
      errorCode: 'home_copy.verify_failed',
      keys: [RECORDS_POINTER],
    });
  });
});
