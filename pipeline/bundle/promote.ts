// PIPE-promote: `promote --version <v> --from <dir>` copies one published bundle from its workflow
// artifact (promote-artifact.ts) to the `DATA_*` bucket, production's in the `promote` job. It
// runs steps 1 to 8 in order and writes nothing before step 8: the artifact, its files, the
// manifest, the target (never the pipeline's home), the target's loader, completeness, then the
// upload with the manifest after its files and the pointer after the manifest. The allow-list of
// `isPromotableKey` (which no key under a private prefix matches) and the checksums of
// `promote.json` are its key checks, both before any write (D-116; D-588; INV-86).
// `packFromBucket` writes the artifact of a version already published.
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { performance } from 'node:perf_hooks';
import {
  AiLabelsTotalSchema,
  AiMonthTotalSchema,
  BundleManifestSchema,
  BundlePointerSchema,
} from '@citizenrun/shared';
import type { BundleManifest } from '@citizenrun/shared';
import { KindManifestSchema, KindPointerSchema } from '@citizenrun/shared/kinds';
import type { KindManifest } from '@citizenrun/shared/kinds';
import type { z } from 'zod';
import { BucketJsonError, BucketMissingError, bucketKeys } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import {
  ArtifactKeyError,
  ArtifactPathError,
  ArtifactVersionError,
  PROMOTE_FILE,
  PromoteArtifactShapeSchema,
  filingsArtifactKeys,
  fullArtifactKeys,
  isPromotableKey,
  requiredKeys,
  requiredKindKeys,
  resolveBundlePath,
  resolveManifestPath,
  writeArtifact,
} from './promote-artifact.ts';
import type { ArtifactKind, PromoteArtifact, StoredManifest } from './promote-artifact.ts';
import { readLoader } from './publish.ts';

export type PromoteRefusal =
  | 'loader_missing'
  | 'loader_too_old'
  | 'artifact_invalid'
  | 'version_mismatch'
  | 'promote_unexpected_file'
  | 'promote_checksum'
  | 'promote_incomplete'
  | 'promote_target_is_home';

export type PromoteResult =
  | {
      readonly status: 'promoted';
      readonly uploaded: number;
      readonly present: number;
      readonly pointers: readonly string[];
      readonly totalCopied: boolean;
    }
  | { readonly status: 'skipped'; readonly reason: 'awaiting_first_full' }
  | {
      readonly status: 'refused';
      readonly reason: PromoteRefusal;
      readonly missing: {
        readonly assets: number;
        readonly geometry: number;
        readonly bundle: number;
      } | null;
    };

/** What step 8 uploads, in order; a dry run hands it to `onPlan` and writes nothing. */
export type PromotePlan = {
  readonly uploads: readonly string[];
  readonly present: number;
  readonly pointers: readonly string[];
  readonly totals: readonly string[];
};

export type PointerDecision = 'write' | 'keep_newer';

/** `write` when the target's pointer is absent, invalid (read as null) or names an older version. */
export function pointerDecision(
  current: { readonly version: string } | null,
  version: string,
): PointerDecision {
  return current === null || current.version < version ? 'write' : 'keep_newer';
}

const MONTH_TOTAL = /^ai-ledger\/\d{4}-(0[1-9]|1[0-2])\/pipeline-total\.json$/;
const LABELS_TOTAL = /^ai-ledger\/\d{4}-(0[1-9]|1[0-2])\/labels-total\.json$/;
/** The kinds whose manifest is a `KindManifestSchema` one; the others have a `BundleManifestSchema`. */
type KindOnly = Exclude<ArtifactKind, 'full' | 'filings'>;

function hasKindManifest(kind: ArtifactKind): kind is KindOnly {
  return kind !== 'full' && kind !== 'filings';
}

type PointerKind = ArtifactKind | 'geometry';

/** The pointer's file name under `bundles/index/`. */
function pointerName(kind: PointerKind): string {
  return `${kind}.json`;
}

function pointerKey(kind: PointerKind): string {
  return `${bucketKeys.bundlesIndexPrefix()}${pointerName(kind)}`;
}
// Only the pipeline's home holds this prefix (PIPE-bucket-layout).
const HOME_PREFIX = 'pipeline-state/';
const ASSETS_PREFIX = 'assets/';

/** `bundles/<version>/`, the folder of one bundle. */
function folderOf(version: string): string {
  return `${bucketKeys.bundlesPrefix()}${version}/`;
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

function contentTypeOf(key: string): string {
  if (key.endsWith('.ndjson.gz')) return 'application/gzip';
  if (key.endsWith('.json')) return 'application/json';
  if (key.endsWith('.md')) return 'text/markdown; charset=utf-8';
  if (key.endsWith('.jpg')) return 'image/jpeg';
  if (key.endsWith('.pdf')) return 'application/pdf';
  return 'application/octet-stream';
}

class Refused extends Error {
  readonly reason: PromoteRefusal;
  readonly missing: { assets: number; geometry: number; bundle: number } | null;

  constructor(
    reason: PromoteRefusal,
    missing: { assets: number; geometry: number; bundle: number } | null = null,
  ) {
    super(reason);
    this.reason = reason;
    this.missing = missing;
  }
}

/** Every regular file under `dir` as a `/`-separated key; a link or other entry is a key of its own name. */
async function artifactFiles(dir: string): Promise<{ files: string[]; others: number }> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  const files: string[] = [];
  let others = 0;
  for (const entry of entries) {
    if (entry.isDirectory()) {
      continue;
    }
    if (!entry.isFile()) {
      others += 1;
      continue;
    }
    files.push(relative(dir, join(entry.parentPath, entry.name)).split(sep).join('/'));
  }
  return { files: files.sort(byteOrder), others };
}

async function hashFile(path: string): Promise<{ sha256: string; bytes: number }> {
  const hash = createHash('sha256');
  let bytes = 0;
  for await (const chunk of createReadStream(path) as AsyncIterable<Buffer>) {
    hash.update(chunk);
    bytes += chunk.byteLength;
  }
  return { sha256: hash.digest('hex'), bytes };
}

async function readArtifact(dir: string, version: string): Promise<PromoteArtifact> {
  let text: string;
  try {
    text = await readFile(join(dir, PROMOTE_FILE), 'utf8');
  } catch {
    throw new Refused('artifact_invalid');
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Refused('artifact_invalid');
  }
  const parsed = PromoteArtifactShapeSchema.safeParse(value);
  if (!parsed.success) {
    throw new Refused('artifact_invalid');
  }
  if (parsed.data.version !== version) {
    throw new Refused('version_mismatch');
  }
  return parsed.data;
}

async function checkFiles(dir: string, artifact: PromoteArtifact): Promise<void> {
  const listed = new Map(artifact.files.map((file) => [file.key, file]));
  const { files, others } = await artifactFiles(dir);
  if (others > 0) {
    throw new Refused('promote_unexpected_file');
  }
  const held = files.filter((key) => key !== PROMOTE_FILE);
  // The allow-list first: a file held or listed under a private or pipeline-only prefix is
  // refused by its key, before any write (D-588; INV-86).
  if (
    held.some((key) => !isPromotableKey(key) || !listed.has(key)) ||
    artifact.files.some((file) => !isPromotableKey(file.key))
  ) {
    throw new Refused('promote_unexpected_file');
  }
  const present = new Set(held);
  for (const file of artifact.files) {
    if (!present.has(file.key)) {
      throw new Refused('promote_checksum');
    }
    const actual = await hashFile(join(dir, file.key));
    if (actual.sha256 !== file.sha256 || actual.bytes !== file.bytes) {
      throw new Refused('promote_checksum');
    }
  }
}

/** An object the bundle needs, with its length when a manifest gives one. */
type Need = { readonly key: string; readonly bytes: number | null };

/** What the checked manifests say: the objects needed, the objects to upload and the pointers. */
type Subject = {
  readonly schemaRevision: number;
  readonly needs: {
    readonly assets: readonly Need[];
    readonly geometry: readonly Need[];
    readonly bundle: readonly Need[];
  };
  /** The artifact's objects in upload order, each manifest after the files it lists. */
  readonly uploads: readonly { readonly key: string; readonly bytes: number }[];
  /** The pointers to move, in order. */
  readonly pointers: readonly { readonly kind: PointerKind; readonly version: string }[];
};

type ArtifactFile = PromoteArtifact['files'][number];

function byKeyOf(artifact: PromoteArtifact): ReadonlyMap<string, ArtifactFile> {
  return new Map(artifact.files.map((file) => [file.key, file]));
}

/** The JSON of one artifact file parsed with `schema`; anything else is an invalid artifact. */
async function readArtifactJson<T>(dir: string, key: string, schema: z.ZodType<T>): Promise<T> {
  let value: unknown;
  try {
    value = JSON.parse(await readFile(join(dir, key), 'utf8'));
  } catch {
    throw new Refused('artifact_invalid');
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new Refused('artifact_invalid');
  }
  return parsed.data;
}

/** Step 3 for a bundle of the kinds with a `KindManifestSchema` manifest: one folder, no asset. */
async function kindSubject(
  dir: string,
  artifact: PromoteArtifact,
  kind: KindOnly,
): Promise<Subject> {
  const { version } = artifact;
  const manifestKey = bucketKeys.bundleFile(version, 'manifest.json');
  const held = byKeyOf(artifact);
  if (!held.has(manifestKey)) {
    throw new Refused('artifact_invalid');
  }
  const manifest: KindManifest = await readArtifactJson(dir, manifestKey, KindManifestSchema);
  if (manifest.kind !== kind || manifest.version !== version) {
    throw new Refused('artifact_invalid');
  }
  const lengths = new Map<string, number>();
  for (const file of manifest.files) {
    const key = resolveBundlePath(version, file.path);
    const entry = held.get(key);
    if (entry !== undefined && (entry.sha256 !== file.sha256 || entry.bytes !== file.bytes)) {
      throw new Refused('promote_checksum');
    }
    lengths.set(key, file.bytes);
  }
  const folder = artifact.files.filter((file) => file.key.startsWith(folderOf(version)));
  return {
    schemaRevision: manifest.schema_revision,
    needs: {
      assets: [],
      geometry: [],
      bundle: requiredKindKeys(version, manifest).map((key) => ({
        key,
        bytes: lengths.get(key) ?? null,
      })),
    },
    uploads: [
      ...folder.filter((file) => file.key !== manifestKey),
      ...folder.filter((file) => file.key === manifestKey),
    ],
    pointers: [{ kind, version }],
  };
}

/** Every manifest file and asset the directory holds matches its manifest; returns their lengths. */
function checkAgainstManifest(
  { manifestKey, manifest }: StoredManifest,
  held: ReadonlyMap<string, ArtifactFile>,
  lengths: Map<string, number>,
): void {
  for (const listed of [...manifest.files, ...manifest.assets]) {
    const key = resolveManifestPath(manifestKey, listed.path);
    const entry = held.get(key);
    if (entry !== undefined && (entry.sha256 !== listed.sha256 || entry.bytes !== listed.bytes)) {
      throw new Refused('promote_checksum');
    }
    lengths.set(key, listed.bytes);
  }
}

/**
 * Step 3 for a full or filings bundle. A full bundle's geometry manifest is the directory's, or
 * else the target's; one neither holds is a missing geometry file, which step 7 counts.
 */
async function bundleSubject(
  ctx: RunContext,
  dir: string,
  artifact: PromoteArtifact,
  kind: 'full' | 'filings',
): Promise<Subject> {
  const { version } = artifact;
  const held = byKeyOf(artifact);
  const manifestKey = bucketKeys.bundleFile(version, 'manifest.json');
  if (!held.has(manifestKey)) {
    throw new Refused('artifact_invalid');
  }
  const manifest = await readArtifactJson(dir, manifestKey, BundleManifestSchema);
  const geometryVersion = manifest.geometry_version;
  if (
    manifest.kind !== kind ||
    manifest.version !== version ||
    (kind === 'full') !== (geometryVersion !== null)
  ) {
    throw new Refused('artifact_invalid');
  }
  const lengths = new Map<string, number>();
  checkAgainstManifest({ manifestKey, manifest }, held, lengths);

  let geometry: StoredManifest | null = null;
  let geometryKey: string | null = null;
  if (geometryVersion !== null) {
    geometryKey = bucketKeys.bundleFile(geometryVersion, 'manifest.json');
    const found = held.has(geometryKey)
      ? await readArtifactJson(dir, geometryKey, BundleManifestSchema)
      : await ctx.bucket.readIndexFile(geometryKey, BundleManifestSchema);
    if (found !== null) {
      if (found.kind !== 'geometry' || found.version !== geometryVersion) {
        throw new Refused('artifact_invalid');
      }
      geometry = { manifestKey: geometryKey, manifest: found };
      checkAgainstManifest(geometry, held, lengths);
    }
  }

  const keys = requiredKeys(manifestKey, manifest, geometry);
  if (geometryKey !== null && geometry === null) {
    keys.geometry.push(geometryKey);
  }
  // Only the objects the manifests name are uploaded, and each is a key the artifact may hold.
  const ordered = [...keys.assets, ...keys.geometry, ...keys.bundle];
  if (ordered.some((key) => !isPromotableKey(key))) {
    throw new Refused('artifact_invalid');
  }
  const need = (key: string): Need => ({ key, bytes: lengths.get(key) ?? null });
  return {
    schemaRevision: manifest.schema_revision,
    needs: {
      assets: keys.assets.map(need),
      geometry: keys.geometry.map(need),
      bundle: keys.bundle.map(need),
    },
    uploads: ordered.flatMap((key) => held.get(key) ?? []),
    pointers: [
      ...(geometryVersion !== null && geometryKey !== null && held.has(geometryKey)
        ? [{ kind: 'geometry' as const, version: geometryVersion }]
        : []),
      { kind, version },
    ],
  };
}

async function readSubject(
  ctx: RunContext,
  dir: string,
  artifact: PromoteArtifact,
): Promise<Subject> {
  const { kind } = artifact;
  try {
    return hasKindManifest(kind)
      ? await kindSubject(dir, artifact, kind)
      : await bundleSubject(ctx, dir, artifact, kind);
  } catch (error) {
    if (error instanceof ArtifactPathError) {
      throw new Refused('artifact_invalid');
    }
    throw error;
  }
}

async function targetIsHome(ctx: RunContext): Promise<boolean> {
  const keys = ctx.bucket.list(HOME_PREFIX)[Symbol.asyncIterator]();
  const first = await keys.next();
  await keys.return?.();
  return first.done !== true;
}

/** Step 5, against the bundle's own revision, not this writer's: the artifact may be an older run's. */
async function checkLoader(ctx: RunContext, schemaRevision: number): Promise<void> {
  const loader = await readLoader(ctx, schemaRevision);
  if (loader.kind === 'missing') {
    throw new Refused('loader_missing');
  }
  if (loader.kind === 'too_old') {
    throw new Refused('loader_too_old');
  }
}

/** The keys and lengths the target holds under every folder the subject needs. */
async function targetSizes(ctx: RunContext, subject: Subject): Promise<Map<string, number>> {
  const { assets, geometry, bundle } = subject.needs;
  const prefixes = new Set<string>();
  if (assets.length > 0) {
    prefixes.add(ASSETS_PREFIX);
  }
  for (const { key } of [...geometry, ...bundle]) {
    prefixes.add(key.split('/').slice(0, 2).join('/') + '/');
  }
  const sizes = new Map<string, number>();
  for (const prefix of prefixes) {
    for await (const info of ctx.bucket.list(prefix)) {
      sizes.set(info.key, info.size);
    }
  }
  return sizes;
}

/** Step 7: every needed object is in the directory, or in the target at its length. */
function checkComplete(
  artifact: PromoteArtifact,
  subject: Subject,
  sizes: ReadonlyMap<string, number>,
): void {
  const inDir = new Set(artifact.files.map((file) => file.key));
  const missingOf = (needs: readonly Need[]): number =>
    needs.filter(({ key, bytes }) => {
      const size = sizes.get(key);
      return !inDir.has(key) && (size === undefined || (bytes !== null && size !== bytes));
    }).length;
  const missing = {
    assets: missingOf(subject.needs.assets),
    geometry: missingOf(subject.needs.geometry),
    bundle: missingOf(subject.needs.bundle),
  };
  if (missing.assets + missing.geometry + missing.bundle > 0) {
    throw new Refused('promote_incomplete', missing);
  }
}

type PointerMove = {
  readonly kind: PointerKind;
  readonly version: string;
  readonly current: string | null;
  readonly decision: PointerDecision;
};

async function pointerMoves(ctx: RunContext, subject: Subject): Promise<PointerMove[]> {
  const moves: PointerMove[] = [];
  for (const { kind, version } of subject.pointers) {
    const key = pointerKey(kind);
    const current =
      kind === 'geometry' || !hasKindManifest(kind)
        ? await ctx.bucket.readIndexFile(key, BundlePointerSchema)
        : await ctx.bucket.readIndexFile(key, KindPointerSchema);
    moves.push({
      kind,
      version,
      current: current?.version ?? null,
      decision: pointerDecision(current, version),
    });
  }
  return moves;
}

async function writePointer(ctx: RunContext, { kind, version }: PointerMove): Promise<void> {
  const key = pointerKey(kind);
  const manifest = bucketKeys.bundleFile(version, 'manifest.json');
  if (kind === 'geometry' || !hasKindManifest(kind)) {
    const published_at = new Date().toISOString();
    await ctx.bucket.putJson(key, { kind, version, manifest, published_at }, BundlePointerSchema);
    return;
  }
  const published_at = ctx.now.toISOString();
  await ctx.bucket.putJson(key, { kind, version, manifest, published_at }, KindPointerSchema);
}

function plan(
  artifact: PromoteArtifact,
  subject: Subject,
  sizes: ReadonlyMap<string, number>,
  moves: readonly PointerMove[],
): PromotePlan {
  const uploads: string[] = [];
  let present = 0;
  for (const file of subject.uploads) {
    if (sizes.get(file.key) === file.bytes) {
      present += 1;
    } else {
      uploads.push(file.key);
    }
  }
  const totals = artifact.files
    .map((file) => file.key)
    .filter((key) => MONTH_TOTAL.test(key) || LABELS_TOTAL.test(key))
    .sort((a, b) => {
      // The month total first, then the labels total beside it.
      const rank = (key: string) => (MONTH_TOTAL.test(key) ? 0 : 1);
      return rank(a) - rank(b) || byteOrder(a, b);
    });
  return {
    uploads,
    present,
    pointers: moves
      .filter((move) => move.decision === 'write')
      .map((move) => pointerKey(move.kind)),
    totals,
  };
}

/** Copies one month total's bytes after its schema check; an invalid one is skipped. */
async function copyTotal<T>(
  ctx: RunContext,
  dir: string,
  key: string,
  schema: z.ZodType<T>,
): Promise<boolean> {
  const bytes = await readFile(join(dir, key));
  let value: unknown = null;
  try {
    value = JSON.parse(bytes.toString('utf8'));
  } catch {
    value = null;
  }
  if (!schema.safeParse(value).success) {
    ctx.log.warn('index_file.invalid', { objectKey: key });
    return false;
  }
  await ctx.bucket.putBytes(key, bytes, 'application/json');
  return true;
}

/**
 * PIPE-promote's steps 1 to 8 for one artifact. With `dryRun` it runs steps 1 to 7, hands step 8's
 * plan to `onPlan` and writes nothing. A key under a private prefix, listed or present, is refused
 * at step 2 with `promote_unexpected_file`, before any write.
 */
export async function promoteFromDir(
  ctx: RunContext,
  opts: {
    readonly version: string;
    readonly dir: string;
    readonly dryRun: boolean;
    readonly onPlan?: (plan: PromotePlan) => void;
  },
): Promise<PromoteResult> {
  const started = performance.now();
  try {
    // 1. promote.json.
    const artifact = await readArtifact(opts.dir, opts.version);
    const kind = artifact.kind;
    // 2. Every file allowed, listed and matching its checksum.
    await checkFiles(opts.dir, artifact);
    // 3. The manifest, and a full bundle's geometry manifest.
    const subject = await readSubject(ctx, opts.dir, artifact);
    // 4. Never the pipeline's home.
    if (await targetIsHome(ctx)) {
      throw new Refused('promote_target_is_home');
    }
    // 5. The target's loader.
    await checkLoader(ctx, subject.schemaRevision);
    // 6. A target with no full bundle yet takes a complete full artifact first.
    if (
      (kind === 'filings' || (kind === 'full' && !artifact.complete)) &&
      (await ctx.bucket.readIndexFile(pointerKey('full'), BundlePointerSchema)) === null
    ) {
      const reason = 'awaiting_first_full';
      ctx.log.info('promote.skipped', { version: artifact.version, reason });
      return { status: 'skipped', reason };
    }
    // 7. Completeness.
    const sizes = await targetSizes(ctx, subject);
    checkComplete(artifact, subject, sizes);

    // 8. Upload.
    const moves = await pointerMoves(ctx, subject);
    const steps = plan(artifact, subject, sizes, moves);
    if (opts.dryRun) {
      opts.onPlan?.(steps);
      ctx.log.info('promote.dry_run', {
        version: artifact.version,
        kind: artifact.kind,
        uploads: steps.uploads.length,
        present: steps.present,
        pointers: steps.pointers,
        totals: steps.totals.length,
      });
      return {
        status: 'promoted',
        uploaded: steps.uploads.length,
        present: steps.present,
        pointers: steps.pointers.map((key) => key.slice(bucketKeys.bundlesIndexPrefix().length)),
        totalCopied: steps.totals.some((key) => MONTH_TOTAL.test(key)),
      };
    }
    for (const key of steps.uploads) {
      await ctx.bucket.putStream(key, createReadStream(join(opts.dir, key)), contentTypeOf(key));
    }
    const pointers: string[] = [];
    for (const move of moves) {
      if (move.decision === 'write') {
        await writePointer(ctx, move);
        pointers.push(pointerName(move.kind));
      } else {
        ctx.log.info('promote.pointer_kept', {
          kind: move.kind,
          version: move.version,
          current: move.current,
        });
      }
    }
    let totalCopied = false;
    let labelsTotalCopied = false;
    for (const key of steps.totals) {
      if (MONTH_TOTAL.test(key)) {
        totalCopied = (await copyTotal(ctx, opts.dir, key, AiMonthTotalSchema)) || totalCopied;
      } else {
        labelsTotalCopied =
          (await copyTotal(ctx, opts.dir, key, AiLabelsTotalSchema)) || labelsTotalCopied;
      }
    }
    ctx.log.info('promote.done', {
      version: artifact.version,
      kind: artifact.kind,
      uploaded: steps.uploads.length,
      present: steps.present,
      assets: steps.uploads.filter((key) => key.startsWith(ASSETS_PREFIX)).length,
      pointers,
      totalCopied,
      labelsTotalCopied,
      durationMs: Math.round(performance.now() - started),
    });
    return {
      status: 'promoted',
      uploaded: steps.uploads.length,
      present: steps.present,
      pointers,
      totalCopied,
    };
  } catch (error) {
    if (!(error instanceof Refused)) {
      throw error;
    }
    // The reason and counts only: never a key, which may name a private prefix.
    ctx.log.warn('promote.refused', {
      version: opts.version,
      reason: error.reason,
      missing: error.missing,
    });
    return { status: 'refused', reason: error.reason, missing: error.missing };
  }
}

export type PackResult =
  | {
      readonly status: 'packed';
      readonly files: number;
      readonly bytes: number;
      readonly complete: boolean;
    }
  | { readonly status: 'refused'; readonly reason: 'not_published' | 'artifact_invalid' };

/** The manifest of a published full or filings version; null when it is absent. */
async function publishedManifest(ctx: RunContext, version: string): Promise<BundleManifest | null> {
  return ctx.bucket.getJson(bucketKeys.bundleFile(version, 'manifest.json'), BundleManifestSchema);
}

/** The manifest of a published money or records version; null when it is absent. */
async function publishedKindManifest(
  ctx: RunContext,
  version: string,
): Promise<KindManifest | null> {
  return ctx.bucket.getJson(bucketKeys.bundleFile(version, 'manifest.json'), KindManifestSchema);
}

/** Every bucket key a money or records bundle artifact holds, including records document texts. */
function kindArtifactKeys(version: string, manifest: KindManifest): string[] {
  return [
    ...new Set([
      ...requiredKindKeys(version, manifest),
      ...(manifest.document_texts ?? []).map((text) => resolveBundlePath(version, text.path)),
    ]),
  ].sort(byteOrder);
}

/** The newest published full manifest of a lower version, or null. */
async function previousFull(ctx: RunContext, version: string): Promise<BundleManifest | null> {
  const versions = new Set<string>();
  for await (const { key } of ctx.bucket.list(bucketKeys.bundlesPrefix())) {
    const found = /^bundles\/(\d{8}T\d{6}Z-full)\/manifest\.json$/.exec(key)?.[1];
    if (found !== undefined && found < version) {
      versions.add(found);
    }
  }
  for (const candidate of [...versions].sort(byteOrder).reverse()) {
    try {
      const manifest = await publishedManifest(ctx, candidate);
      if (manifest !== null) {
        return manifest;
      }
    } catch (error) {
      // A manifest that no longer reads is not one the target can have been given.
      if (!(error instanceof BucketJsonError)) {
        throw error;
      }
    }
  }
  return null;
}

/**
 * `promote --pack`: writes the artifact of a full, filings, money or records version already
 * published in the `DATA_*` bucket. Full versions are incremental against the newest published
 * full manifest of a lower version, or complete with `all`; filings, money and records versions
 * are always complete. A dry run counts the objects and writes nothing.
 */
export async function packFromBucket(
  ctx: RunContext,
  opts: {
    readonly version: string;
    readonly dir: string;
    readonly all: boolean;
    readonly dryRun?: boolean;
  },
): Promise<PackResult> {
  const refuse = (reason: 'not_published' | 'artifact_invalid'): PackResult => {
    ctx.log.warn('promote.pack_refused', { version: opts.version, reason });
    return { status: 'refused', reason };
  };
  try {
    let kind: ArtifactKind;
    let packed: { keys: string[]; complete: boolean };
    if (opts.version.endsWith('-money') || opts.version.endsWith('-records')) {
      const manifest = await publishedKindManifest(ctx, opts.version);
      if (manifest === null) {
        return refuse('not_published');
      }
      if (manifest.version !== opts.version || !opts.version.endsWith(`-${manifest.kind}`)) {
        return refuse('artifact_invalid');
      }
      kind = manifest.kind;
      packed = { keys: kindArtifactKeys(opts.version, manifest), complete: true };
    } else {
      const manifest = await publishedManifest(ctx, opts.version);
      if (manifest === null) {
        return refuse('not_published');
      }
      if (manifest.kind === 'geometry' || manifest.version !== opts.version) {
        return refuse('artifact_invalid');
      }
      kind = manifest.kind;
      if (kind === 'filings') {
        packed = { keys: filingsArtifactKeys(manifest), complete: true };
      } else {
        const geometry =
          manifest.geometry_version === null
            ? null
            : await publishedManifest(ctx, manifest.geometry_version);
        if (geometry === null) {
          return refuse('artifact_invalid');
        }
        packed = fullArtifactKeys({
          manifest,
          geometry,
          previous: opts.all ? null : await previousFull(ctx, opts.version),
          all: opts.all,
        });
      }
    }
    const { keys, complete } = packed;
    if (opts.dryRun === true) {
      let bytes = 0;
      for (const key of keys) {
        const info = await ctx.bucket.head(key);
        if (info === null) {
          return refuse('artifact_invalid');
        }
        bytes += info.size;
      }
      return { status: 'packed', files: keys.length, bytes, complete };
    }
    const written = await writeArtifact(ctx, {
      dir: opts.dir,
      kind,
      version: opts.version,
      keys,
      complete,
    });
    return { status: 'packed', ...written, complete };
  } catch (error) {
    // A manifest that does not read, or one that names an object the bucket lacks or may not give.
    if (
      error instanceof BucketJsonError ||
      error instanceof BucketMissingError ||
      error instanceof ArtifactKeyError ||
      error instanceof ArtifactPathError ||
      error instanceof ArtifactVersionError
    ) {
      return refuse('artifact_invalid');
    }
    throw error;
  }
}
