import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { KindManifest } from '@citizenrun/shared/kinds';
import { NO_FETCHER, createRunContext } from '../lib/runner.ts';
import { RAW_ENV } from '../money/raw-testing.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  ArtifactKeyError,
  ArtifactPathError,
  PromotableVersionSchema,
  PromoteArtifactSchema,
  isPromotableKey,
  requiredKindKeys,
  writeArtifact,
} from './promote-artifact.ts';

const MONEY = '20261204T120000Z-money';
const FULL = '20261204T120000Z-full';
const RECORDS = '20261204T120000Z-records';
const NOW = new Date('2026-12-04T12:00:00.000Z');
const dirs: string[] = [];

afterAll(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'promote-artifact-'));
  dirs.push(dir);
  return dir;
}

function context() {
  const { log, lines } = captureLogger();
  const bucket = createMemoryBucket({ log });
  const ctx = createRunContext({ env: RAW_ENV, now: NOW, bucket, fetcher: NO_FETCHER, log });
  return { ctx, bucket, lines };
}

const TOTAL = {
  month: '2026-12',
  settled_micro_usd: 10,
  reserved_micro_usd: 0,
  updated_at: '2026-12-04T11:00:00.000Z',
};
const LABELS = { ...TOTAL, cap_micro_usd: 100 };

function manifestOf(paths: readonly string[]): KindManifest {
  return {
    format: 'citizenrun-bundle',
    kind: 'money',
    version: MONEY,
    schema_version: 1,
    schema_revision: 6,
    created_at: '2026-12-04T12:00:00.000Z',
    git_sha: 'a'.repeat(40),
    scopes: ['federal'],
    bodies: [],
    rule_version: null,
    rubric_version: null,
    files: paths.map((path) => ({
      name: 'money_receipts' as const,
      part: '' as const,
      path,
      sha256: 'b'.repeat(64),
      bytes: 1,
      rows: 1,
    })),
    datasets: {},
    checks: [],
    reports_path: null,
    attribution_path: null,
  };
}

describe('isPromotableKey', () => {
  it('accepts a money bundle file, its manifest, its ATTRIBUTION.md and ai-ledger/<yyyy-mm>/labels-total.json', () => {
    for (const key of [
      `bundles/${MONEY}/money_receipts.ndjson.gz`,
      `bundles/${MONEY}/manifest.json`,
      `bundles/${MONEY}/ATTRIBUTION.md`,
      'ai-ledger/2026-12/labels-total.json',
      'ai-ledger/2026-12/pipeline-total.json',
      `bundles/${FULL}/offices.ndjson.gz`,
      `bundles/${RECORDS}/roll_calls.ndjson.gz`,
      `bundles/${RECORDS}/manifest.json`,
    ]) {
      expect(isPromotableKey(key), key).toBe(true);
    }
  });

  it('refuses every private and pipeline-only prefix and a money path holding ..', () => {
    for (const key of [
      'raw/fec-filings/C99999101/1000001.fec',
      'funding-private/txn/2026/C99999201/C99999102.ndjson.gz',
      'funding-private/pages/fec:C99999101/' + 'c'.repeat(64) + '.html',
      'notices-private/committee_listed/20261204T120000Z.ndjson.gz',
      'notices-private/body_go_live/20261204T120000Z.ndjson.gz',
      'funding-private/equal-treatment/20261204T120000Z-money.json',
      'pipeline-state/funding/last-bundle.json',
      'pipeline-state/records/version-map/us-house.ndjson.gz',
      `reports/records/${RECORDS}/recall.json`,
      'bundles/index/records.json',
      `bundles/${RECORDS}/../index/records.json`,
      `reports/funding/${MONEY}/filers-by-status.json`,
      'record-reports/2026-12-01/export-1.ndjson.gz',
      'record-overrides/current.ndjson.gz',
      'bundles/index/money.json',
      `bundles/${MONEY}/../index/money.json`,
      `bundles/${MONEY}/a/../../x.json`,
      'ai-ledger/2026-13/labels-total.json',
      'ai-ledger/2026-12/pipeline/run-1.json',
      `bundles/sample-${MONEY}/manifest.json`,
    ]) {
      expect(isPromotableKey(key), key).toBe(false);
    }
  });
});

describe('PromoteArtifactSchema', () => {
  const base = {
    format: 'citizenrun-promote',
    created_at: '2026-12-04T12:00:00.000Z',
    complete: true,
    files: [],
  };

  it('accepts kind money with a -money version and kind records with a -records version, and refuses a kind and version that disagree', () => {
    expect(
      PromoteArtifactSchema.safeParse({ ...base, kind: 'money', version: MONEY }).success,
    ).toBe(true);
    expect(PromoteArtifactSchema.safeParse({ ...base, kind: 'money', version: FULL }).success).toBe(
      false,
    );
    expect(PromoteArtifactSchema.safeParse({ ...base, kind: 'full', version: MONEY }).success).toBe(
      false,
    );
    expect(
      PromoteArtifactSchema.safeParse({ ...base, kind: 'records', version: RECORDS }).success,
    ).toBe(true);
    expect(
      PromoteArtifactSchema.safeParse({ ...base, kind: 'records', version: MONEY }).success,
    ).toBe(false);
    expect(
      PromoteArtifactSchema.safeParse({ ...base, kind: 'money', version: RECORDS }).success,
    ).toBe(false);
    expect(PromotableVersionSchema.safeParse(RECORDS).success).toBe(true);
    expect(PromotableVersionSchema.safeParse(`sample-${RECORDS}`).success).toBe(false);
    expect(PromotableVersionSchema.safeParse('20261204T120000Z-geometry').success).toBe(false);
  });

  it('refuses a listed key that is not promotable and keys out of byte order', () => {
    const file = (key: string) => ({ key, sha256: 'd'.repeat(64), bytes: 1 });
    expect(
      PromoteArtifactSchema.safeParse({
        ...base,
        kind: 'money',
        version: MONEY,
        files: [file('pipeline-state/funding/last-bundle.json')],
      }).success,
    ).toBe(false);
    expect(
      PromoteArtifactSchema.safeParse({
        ...base,
        kind: 'money',
        version: MONEY,
        files: [file(`bundles/${MONEY}/manifest.json`), file(`bundles/${MONEY}/ATTRIBUTION.md`)],
      }).success,
    ).toBe(false);
  });
});

describe('requiredKindKeys', () => {
  it('lists every manifest file, ATTRIBUTION.md and manifest.json under bundles/<version>/ in byte order', () => {
    const keys = requiredKindKeys(
      MONEY,
      manifestOf([
        'money_receipts.ndjson.gz',
        'donor_entities.ndjson.gz',
        'label_changes.ndjson.gz',
      ]),
    );
    expect(keys).toEqual([
      `bundles/${MONEY}/ATTRIBUTION.md`,
      `bundles/${MONEY}/donor_entities.ndjson.gz`,
      `bundles/${MONEY}/label_changes.ndjson.gz`,
      `bundles/${MONEY}/manifest.json`,
      `bundles/${MONEY}/money_receipts.ndjson.gz`,
    ]);
  });

  it('throws ArtifactPathError for a path that leaves the folder', () => {
    expect(() => requiredKindKeys(MONEY, manifestOf(['../index/money.json']))).toThrow(
      ArtifactPathError,
    );
    expect(() => requiredKindKeys(MONEY, manifestOf(['a/./b.ndjson.gz']))).toThrow(
      ArtifactPathError,
    );
  });
});

describe('writeArtifact', () => {
  it('for money copies each key and both month totals, and writes promote.json last with each SHA-256 and length', async () => {
    const { ctx, bucket } = context();
    const keys = [`bundles/${MONEY}/manifest.json`, `bundles/${MONEY}/money_receipts.ndjson.gz`];
    for (const key of keys) {
      await bucket.putBytes(key, Buffer.from(`body of ${key}`), 'application/octet-stream');
    }
    await bucket.putBytes(
      'ai-ledger/2026-12/pipeline-total.json',
      Buffer.from(JSON.stringify(TOTAL)),
      'application/json',
    );
    await bucket.putBytes(
      'ai-ledger/2026-12/labels-total.json',
      Buffer.from(JSON.stringify(LABELS)),
      'application/json',
    );
    const dir = await tempDir();
    const written = await writeArtifact(ctx, {
      dir,
      kind: 'money',
      version: MONEY,
      keys,
      complete: true,
    });
    expect(written.files).toBe(4);
    const artifact = PromoteArtifactSchema.parse(
      JSON.parse(await readFile(join(dir, 'promote.json'), 'utf8')),
    );
    expect(artifact).toMatchObject({ kind: 'money', version: MONEY, complete: true });
    expect(artifact.files.map((f) => f.key)).toEqual([
      'ai-ledger/2026-12/labels-total.json',
      'ai-ledger/2026-12/pipeline-total.json',
      ...keys,
    ]);
    for (const file of artifact.files) {
      const bytes = await readFile(join(dir, file.key));
      expect(file.bytes).toBe(bytes.byteLength);
      expect(file.sha256).toBe(createHash('sha256').update(bytes).digest('hex'));
    }
  });

  it('for full adds no labels-total.json', async () => {
    const { ctx, bucket } = context();
    const key = `bundles/${FULL}/manifest.json`;
    await bucket.putBytes(key, Buffer.from('{}'), 'application/json');
    await bucket.putBytes(
      'ai-ledger/2026-12/pipeline-total.json',
      Buffer.from(JSON.stringify(TOTAL)),
      'application/json',
    );
    await bucket.putBytes(
      'ai-ledger/2026-12/labels-total.json',
      Buffer.from(JSON.stringify(LABELS)),
      'application/json',
    );
    const dir = await tempDir();
    await writeArtifact(ctx, { dir, kind: 'full', version: FULL, keys: [key], complete: false });
    const artifact = PromoteArtifactSchema.parse(
      JSON.parse(await readFile(join(dir, 'promote.json'), 'utf8')),
    );
    expect(artifact.files.map((f) => f.key)).toEqual([
      'ai-ledger/2026-12/pipeline-total.json',
      key,
    ]);
    expect(await readdir(join(dir, 'ai-ledger', '2026-12'))).toEqual(['pipeline-total.json']);
  });

  it('treats an invalid labels total as absent and logs index_file.invalid with its key', async () => {
    const { ctx, bucket, lines } = context();
    const key = `bundles/${MONEY}/manifest.json`;
    await bucket.putBytes(key, Buffer.from('{}'), 'application/json');
    await bucket.putBytes(
      'ai-ledger/2026-12/labels-total.json',
      Buffer.from('{"month":"2026-12"}'),
      'application/json',
    );
    const dir = await tempDir();
    await writeArtifact(ctx, { dir, kind: 'money', version: MONEY, keys: [key], complete: true });
    const artifact = PromoteArtifactSchema.parse(
      JSON.parse(await readFile(join(dir, 'promote.json'), 'utf8')),
    );
    expect(artifact.files.map((f) => f.key)).toEqual([key]);
    expect(
      lines.some(
        (line) =>
          line.parsed.event === 'index_file.invalid' &&
          line.parsed.objectKey === 'ai-ledger/2026-12/labels-total.json',
      ),
    ).toBe(true);
  });

  it('throws ArtifactKeyError on a refused key before writing anything', async () => {
    const { ctx } = context();
    const dir = await tempDir();
    await expect(
      writeArtifact(ctx, {
        dir,
        kind: 'money',
        version: MONEY,
        keys: ['funding-private/txn/2026/C99999201/C99999102.ndjson.gz'],
        complete: true,
      }),
    ).rejects.toBeInstanceOf(ArtifactKeyError);
    expect(await readdir(dir)).toEqual([]);
  });
});
