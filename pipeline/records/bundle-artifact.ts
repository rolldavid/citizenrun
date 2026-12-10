// PIPE-promote "The artifact" for the `records` kind: the folder `records-bundle --artifact-dir`
// fills for the `promote` job. It mirrors bucket keys (`<dir>/<key>`): every file of the published
// bundle, then the month's AI ledger totals when they exist, and `promote.json` last. Never a key
// under `bundles/index/`, `reports/`, `stage-out/`, `pipeline-state/`, `labels/` or a private
// prefix (INV-86; D-116).
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Transform } from 'node:stream';
import type { TransformCallback } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { AiLabelsTotalSchema, AiMonthTotalSchema } from '@citizenrun/shared';
import type { KindManifest } from '@citizenrun/shared/kinds';
import {
  ArtifactKeyError,
  PROMOTE_FILE as PROMOTE_ARTIFACT_FILE,
  PromoteArtifactSchema,
  isPromotableKey,
  requiredKindKeys,
  resolveBundlePath,
} from '../bundle/promote-artifact.ts';
import type { PromoteArtifact } from '../bundle/promote-artifact.ts';
import { BucketMissingError, bucketKeys, isPrivateKey } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';

export { ArtifactKeyError };

class Hashing extends Transform {
  readonly hash = createHash('sha256');
  bytes = 0;

  override _transform(chunk: Buffer, _encoding: BufferEncoding, done: TransformCallback): void {
    this.hash.update(chunk);
    this.bytes += chunk.byteLength;
    done(null, chunk);
  }
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

/** Throws ArtifactKeyError, naming the first segment only, for a key the artifact may not hold. */
function checkKey(key: string): void {
  if (!isPromotableKey(key) || isPrivateKey(key)) {
    throw new ArtifactKeyError(key);
  }
}

/** The month totals of `now`'s UTC month that exist and parse (an invalid one reads as absent). */
async function monthTotals(ctx: RunContext): Promise<string[]> {
  const month = ctx.now.toISOString().slice(0, 7);
  const out: string[] = [];
  const total = bucketKeys.aiLedgerTotal(month);
  if ((await ctx.bucket.readIndexFile(total, AiMonthTotalSchema)) !== null) out.push(total);
  const labels = bucketKeys.aiLabelsTotal(month);
  if ((await ctx.bucket.readIndexFile(labels, AiLabelsTotalSchema)) !== null) out.push(labels);
  return out;
}

/** Streams one object from the bucket to `<dir>/<key>`, hashing and counting while it writes. */
async function copyOut(
  ctx: RunContext,
  dir: string,
  key: string,
): Promise<{ sha256: string; bytes: number }> {
  const found = await ctx.bucket.getStream(key);
  if (found === null) {
    throw new BucketMissingError(key);
  }
  const target = join(dir, key);
  await mkdir(dirname(target), { recursive: true });
  const hashing = new Hashing();
  await pipeline(found.body, hashing, createWriteStream(target));
  return { sha256: hashing.hash.digest('hex'), bytes: hashing.bytes };
}

/**
 * Writes the promotion artifact of the published `version` into `dir`: every key the manifest
 * needs, then the month's totals, then `promote.json` (kind `records`, `complete: true`: every
 * records bundle is complete, D-587), written only after every listed file is complete. A stale
 * `promote.json` is removed first, so a run that stops part-way leaves none.
 */
export async function writeRecordsArtifact(
  ctx: RunContext,
  opts: { dir: string; version: string; manifest: KindManifest },
): Promise<{ files: number; bytes: number }> {
  // The document texts records_gate_11 reads are bundle files the manifest lists in document_texts.
  const bundleKeys = [
    ...new Set([
      ...requiredKindKeys(opts.version, opts.manifest),
      ...(opts.manifest.document_texts ?? []).map((text) =>
        resolveBundlePath(opts.version, text.path),
      ),
    ]),
  ];
  for (const key of bundleKeys) {
    checkKey(key);
  }
  await mkdir(opts.dir, { recursive: true });
  await rm(join(opts.dir, PROMOTE_ARTIFACT_FILE), { force: true });
  const totals = await monthTotals(ctx);
  for (const key of totals) {
    checkKey(key);
  }
  const files: PromoteArtifact['files'] = [];
  let bytes = 0;
  for (const key of [...bundleKeys, ...totals]) {
    const copied = await copyOut(ctx, opts.dir, key);
    files.push({ key, sha256: copied.sha256, bytes: copied.bytes });
    bytes += copied.bytes;
  }
  files.sort((a, b) => byteOrder(a.key, b.key));
  const artifact = PromoteArtifactSchema.parse({
    format: 'citizenrun-promote',
    kind: 'records',
    version: opts.version,
    created_at: ctx.now.toISOString(),
    complete: true,
    files,
  });
  // After the loop over keys: the file promote --from checks first is written last.
  const partial = join(opts.dir, `${PROMOTE_ARTIFACT_FILE}.part`);
  await writeFile(partial, `${JSON.stringify(artifact, null, 2)}\n`);
  await rename(partial, join(opts.dir, PROMOTE_ARTIFACT_FILE));
  ctx.log.info('records.artifact_written', { files: files.length, bytes });
  return { files: files.length, bytes };
}
