// PIPE-promote, "The artifact": the folder a publishing run hands to the `promote` job. It mirrors
// bucket keys (`<dir>/<key>`) and ends with `promote.json`, written last. It holds open data only
// (D-116; INV-86): the bundle folders of the promoted kinds (`money` and `records` among them),
// the photo and form assets and the month totals of the AI ledger, never a key under a private or
// pipeline-only prefix (`raw/`, `funding-private/`, `notices-private/`).
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, posix } from 'node:path';
import { Transform } from 'node:stream';
import type { TransformCallback } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  AiLabelsTotalSchema,
  AiMonthTotalSchema,
  Hex64Schema,
  IsoInstantSchema,
} from '@citizenrun/shared';
import type { BundleManifest } from '@citizenrun/shared';
import type { KindManifest } from '@citizenrun/shared/kinds';
import { z } from 'zod';
import { BucketMissingError, bucketKeys } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';

/** The file every artifact ends with. */
export const PROMOTE_FILE = 'promote.json';

export type ArtifactKind = 'full' | 'filings' | 'money' | 'records';

const VERSION = /^\d{8}T\d{6}Z-(full|filings|money|records)$/;

/** A published version of a kind the artifact can carry (never `sample-`, never `geometry` alone). */
export const PromotableVersionSchema: z.ZodType<string> = z.string().regex(VERSION);

// Each pattern is one allowed family of keys; a key matching none is refused.
const PROMOTABLE_KEYS: readonly RegExp[] = [
  /^bundles\/\d{8}T\d{6}Z-(full|filings|geometry)\/(?!.*\.\.)[A-Za-z0-9_./-]+$/,
  /^bundles\/\d{8}T\d{6}Z-(money|records)\/(?!.*\.\.)[A-Za-z0-9_./-]+$/,
  /^assets\/photos\/[0-9a-f]{64}\.jpg$/,
  /^assets\/forms\/[0-9a-f]{64}\.pdf$/,
  /^ai-ledger\/\d{4}-(0[1-9]|1[0-2])\/pipeline-total\.json$/,
  /^ai-ledger\/\d{4}-(0[1-9]|1[0-2])\/labels-total\.json$/,
];

/**
 * True for a key the artifact may hold. Nothing under `raw/`, `funding-private/`,
 * `notices-private/`, `cache/`, `pipeline-state/`, `datasets/`, `stage-out/`, `reports/`,
 * `record-reports/`, `record-overrides/` or `bundles/index/` matches any pattern.
 */
export function isPromotableKey(key: string): boolean {
  return PROMOTABLE_KEYS.some((pattern) => pattern.test(key));
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

const ArtifactKeySchema = z.string().min(1).max(600);

function artifactSchema(key: z.ZodType<string>) {
  return z
    .strictObject({
      format: z.literal('citizenrun-promote'),
      kind: z.enum(['full', 'filings', 'money', 'records']),
      version: PromotableVersionSchema,
      created_at: IsoInstantSchema,
      complete: z.boolean(),
      files: z.array(z.strictObject({ key, sha256: Hex64Schema, bytes: z.int().min(0) })),
    })
    .refine((a) => a.version.endsWith(`-${a.kind}`), 'the version must end with the kind')
    .refine(
      (a) => a.files.every((f, i) => i === 0 || byteOrder(a.files[i - 1]?.key ?? '', f.key) < 0),
      'files are sorted by key in byte order, each key once',
    );
}

/** `<dir>/promote.json`. */
export const PromoteArtifactSchema = artifactSchema(
  ArtifactKeySchema.refine(isPromotableKey, 'not a promotable key'),
);
export type PromoteArtifact = z.infer<typeof PromoteArtifactSchema>;

/**
 * `promote.json` with any key: `promote` reads the file with it, so a listed key outside the
 * allow-list (a private prefix among them) is refused by step 2 as `promote_unexpected_file`,
 * before anything is written, rather than read as an invalid artifact.
 */
export const PromoteArtifactShapeSchema = artifactSchema(ArtifactKeySchema);

/** A key the artifact may not hold. Names the key's first segment only. */
export class ArtifactKeyError extends Error {
  override readonly name = 'ArtifactKeyError';

  constructor(key: string) {
    super(`the artifact may not hold a key under ${key.split('/')[0] ?? ''}/`);
  }
}

/** A manifest path that leaves its bundle folder. */
export class ArtifactPathError extends Error {
  override readonly name = 'ArtifactPathError';

  constructor(version: string) {
    super(`a manifest path of ${version} leaves its bundle folder`);
  }
}

/** A kind and version that disagree. */
export class ArtifactVersionError extends Error {
  override readonly name = 'ArtifactVersionError';

  constructor() {
    super('the artifact version does not match its kind');
  }
}

const PATH_SEGMENT = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/;

/** `bundles/<version>/<path>`; throws ArtifactPathError for a path that is not inside the folder. */
export function resolveBundlePath(version: string, path: string): string {
  const segments = path.split('/');
  if (
    path.length === 0 ||
    path.length > 300 ||
    segments.some((segment) => segment === '.' || segment === '..' || !PATH_SEGMENT.test(segment))
  ) {
    throw new ArtifactPathError(version);
  }
  return bucketKeys.bundleFile(version, path);
}

/**
 * Every key a money or records bundle's manifest needs, in byte order: `bundles/<version>/<path>` for each
 * manifest file, `bundles/<version>/ATTRIBUTION.md` and `bundles/<version>/manifest.json`.
 */
export function requiredKindKeys(version: string, manifest: KindManifest): string[] {
  const keys = new Set<string>();
  for (const file of manifest.files) {
    keys.add(resolveBundlePath(version, file.path));
  }
  keys.add(resolveBundlePath(version, 'ATTRIBUTION.md'));
  keys.add(resolveBundlePath(version, 'manifest.json'));
  return [...keys].sort(byteOrder);
}

/**
 * The bucket key of a path a bundle manifest gives relative to its own folder: an asset
 * (`../../assets/photos/<sha256>.jpg`) or a file of an earlier geometry folder among them. Throws
 * ArtifactPathError for a path that leaves the bucket.
 */
export function resolveManifestPath(manifestKey: string, relPath: string): string {
  const key = posix.normalize(posix.join(posix.dirname(manifestKey), relPath));
  if (
    relPath.length === 0 ||
    posix.isAbsolute(relPath) ||
    key === '.' ||
    key.split('/').some((segment) => segment === '..')
  ) {
    throw new ArtifactPathError(manifestKey.split('/')[1] ?? '');
  }
  return key;
}

/** A bundle manifest and the key it is stored at. */
export type StoredManifest = { readonly manifestKey: string; readonly manifest: BundleManifest };

function folderKeys({ manifestKey, manifest }: StoredManifest): string[] {
  const keys = new Set(manifest.files.map((file) => resolveManifestPath(manifestKey, file.path)));
  if (manifest.attribution_path !== null) {
    keys.add(resolveManifestPath(manifestKey, manifest.attribution_path));
  }
  keys.delete(manifestKey);
  return [...[...keys].sort(byteOrder), manifestKey];
}

/**
 * Every bucket key a full or filings bundle needs, in three groups: the bundle's and the
 * geometry's files and attribution file in byte order with the manifest last, and the assets the
 * bundle's manifest lists.
 */
export function requiredKeys(
  manifestKey: string,
  manifest: BundleManifest,
  geometry: StoredManifest | null,
): { bundle: string[]; geometry: string[]; assets: string[] } {
  return {
    bundle: folderKeys({ manifestKey, manifest }),
    geometry: geometry === null ? [] : folderKeys(geometry),
    assets: [
      ...new Set(manifest.assets.map((asset) => resolveManifestPath(manifestKey, asset.path))),
    ].sort(byteOrder),
  };
}

/** `bundles/<version>/manifest.json` with its manifest. */
export function storedManifest(manifest: BundleManifest): StoredManifest {
  return { manifestKey: bucketKeys.bundleFile(manifest.version, 'manifest.json'), manifest };
}

/**
 * The keys of a full bundle's artifact (PIPE-bundle-writer step 13). Incremental against the
 * previous published full manifest: the bundle folder, the geometry when its version differs, and
 * the assets the previous manifest did not list. Complete with `all`, or with no previous manifest.
 */
export function fullArtifactKeys(opts: {
  readonly manifest: BundleManifest;
  readonly geometry: BundleManifest;
  readonly previous: BundleManifest | null;
  readonly all: boolean;
}): { keys: string[]; complete: boolean } {
  const { previous } = opts;
  const bundle = storedManifest(opts.manifest);
  const needed = requiredKeys(bundle.manifestKey, opts.manifest, storedManifest(opts.geometry));
  if (opts.all || previous === null) {
    return { keys: [...needed.bundle, ...needed.geometry, ...needed.assets], complete: true };
  }
  const before = new Set(requiredKeys(storedManifest(previous).manifestKey, previous, null).assets);
  return {
    keys: [
      ...needed.bundle,
      ...(previous.geometry_version === opts.manifest.geometry_version ? [] : needed.geometry),
      ...needed.assets.filter((key) => !before.has(key)),
    ],
    complete: false,
  };
}

/** The keys of a filings bundle's artifact: its folder's objects, always complete. */
export function filingsArtifactKeys(manifest: BundleManifest): string[] {
  return requiredKeys(storedManifest(manifest).manifestKey, manifest, null).bundle;
}

class Hashing extends Transform {
  readonly hash = createHash('sha256');
  bytes = 0;

  override _transform(chunk: Buffer, _encoding: BufferEncoding, done: TransformCallback): void {
    this.hash.update(chunk);
    this.bytes += chunk.byteLength;
    done(null, chunk);
  }
}

/** Streams one object to `<dir>/<key>`, returning its SHA-256 and length. */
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

/** The month totals of `now`'s UTC month the kind carries, each only when it exists and parses. */
async function monthTotals(ctx: RunContext, kind: ArtifactKind): Promise<string[]> {
  const month = ctx.now.toISOString().slice(0, 7);
  const out: string[] = [];
  const total = bucketKeys.aiLedgerTotal(month);
  // readIndexFile logs `index_file.invalid` with the key and reads an invalid file as absent.
  if ((await ctx.bucket.readIndexFile(total, AiMonthTotalSchema)) !== null) {
    out.push(total);
  }
  if (kind === 'money' || kind === 'records') {
    const labels = bucketKeys.aiLabelsTotal(month);
    if ((await ctx.bucket.readIndexFile(labels, AiLabelsTotalSchema)) !== null) {
      out.push(labels);
    }
  }
  return out;
}

/**
 * Writes the artifact of one published version to `dir`: each key, streamed from the bucket, then
 * the current UTC month's totals the kind carries, then `promote.json`, last. A stale
 * `promote.json` in `dir` is removed first, so a run that stops part-way leaves none. Throws
 * ArtifactKeyError for a key the artifact may not hold, before anything is written.
 */
export async function writeArtifact(
  ctx: RunContext,
  opts: {
    dir: string;
    kind: ArtifactKind;
    version: string;
    keys: readonly string[];
    complete: boolean;
  },
): Promise<{ files: number; bytes: number }> {
  if (!PromotableVersionSchema.safeParse(opts.version).success) {
    throw new ArtifactVersionError();
  }
  if (!opts.version.endsWith(`-${opts.kind}`)) {
    throw new ArtifactVersionError();
  }
  for (const key of opts.keys) {
    if (!isPromotableKey(key)) {
      throw new ArtifactKeyError(key);
    }
  }
  await mkdir(opts.dir, { recursive: true });
  await rm(join(opts.dir, PROMOTE_FILE), { force: true });
  const keys = [...new Set([...opts.keys, ...(await monthTotals(ctx, opts.kind))])].sort(byteOrder);
  const files: PromoteArtifact['files'] = [];
  let bytes = 0;
  for (const key of keys) {
    const copied = await copyOut(ctx, opts.dir, key);
    files.push({ key, sha256: copied.sha256, bytes: copied.bytes });
    bytes += copied.bytes;
  }
  const artifact = PromoteArtifactSchema.parse({
    format: 'citizenrun-promote',
    kind: opts.kind,
    version: opts.version,
    created_at: ctx.now.toISOString(),
    complete: opts.complete,
    files,
  });
  const partial = join(opts.dir, `${PROMOTE_FILE}.part`);
  await writeFile(partial, `${JSON.stringify(artifact, null, 2)}\n`);
  await rename(partial, join(opts.dir, PROMOTE_FILE));
  ctx.log.info('promote.artifact_written', {
    kind: opts.kind,
    version: opts.version,
    files: files.length,
    bytes,
  });
  return { files: files.length, bytes };
}
