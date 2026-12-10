// PIPE-promote: `promote --version <v> --from <dir>` copies one published bundle from its workflow
// artifact (promote-artifact.ts) to the `DATA_*` bucket, production's in the `promote` job. It
// runs steps 1 to 8 in order and writes nothing before step 8: the artifact, its files, the
// manifest, the target (never the pipeline's home), the target's loader, completeness, then the
// upload with the manifest after its files and the pointer after the manifest. This build
// promotes kinds `money` and `records`; the allow-list of `isPromotableKey` (which no key under a
// private prefix matches) and the checksums of `promote.json` are its key checks, both before any
// write (D-116; D-588; INV-86).
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { performance } from 'node:perf_hooks';
import { AiLabelsTotalSchema, AiMonthTotalSchema, LoaderInfoSchema } from '@citizenrun/shared';
import { KindManifestSchema, KindPointerSchema } from '@citizenrun/shared/kinds';
import type { KindManifest, KindPointer } from '@citizenrun/shared/kinds';
import type { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import {
  ArtifactPathError,
  PROMOTE_FILE,
  PromoteArtifactShapeSchema,
  isPromotableKey,
  requiredKindKeys,
  resolveBundlePath,
} from './promote-artifact.ts';
import type { PromoteArtifact } from './promote-artifact.ts';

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
  current: Pick<KindPointer, 'version'> | null,
  version: string,
): PointerDecision {
  return current === null || current.version < version ? 'write' : 'keep_newer';
}

const MONTH_TOTAL = /^ai-ledger\/\d{4}-(0[1-9]|1[0-2])\/pipeline-total\.json$/;
const LABELS_TOTAL = /^ai-ledger\/\d{4}-(0[1-9]|1[0-2])\/labels-total\.json$/;
/** The kinds this build promotes, each with its pointer under `bundles/index/`. */
type PromotedKind = 'money' | 'records';
const PROMOTED_KINDS: ReadonlySet<string> = new Set<PromotedKind>(['money', 'records']);

function isPromotedKind(kind: string): kind is PromotedKind {
  return PROMOTED_KINDS.has(kind);
}

/** `money.json` or `records.json`. */
function pointerName(kind: PromotedKind): string {
  return `${kind}.json`;
}

function pointerKey(kind: PromotedKind): string {
  return `${bucketKeys.bundlesIndexPrefix()}${pointerName(kind)}`;
}
// Only the pipeline's home holds this prefix (PIPE-bucket-layout).
const HOME_PREFIX = 'pipeline-state/';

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

async function readManifest(dir: string, artifact: PromoteArtifact): Promise<KindManifest> {
  const key = bucketKeys.bundleFile(artifact.version, 'manifest.json');
  if (!artifact.files.some((file) => file.key === key)) {
    throw new Refused('artifact_invalid');
  }
  let value: unknown;
  try {
    value = JSON.parse(await readFile(join(dir, key), 'utf8'));
  } catch {
    throw new Refused('artifact_invalid');
  }
  const parsed = KindManifestSchema.safeParse(value);
  if (
    !parsed.success ||
    parsed.data.kind !== artifact.kind ||
    parsed.data.version !== artifact.version
  ) {
    throw new Refused('artifact_invalid');
  }
  const byKey = new Map(artifact.files.map((file) => [file.key, file]));
  for (const file of parsed.data.files) {
    let fileKey: string;
    try {
      fileKey = resolveBundlePath(artifact.version, file.path);
    } catch (error) {
      if (error instanceof ArtifactPathError) {
        throw new Refused('artifact_invalid');
      }
      throw error;
    }
    const held = byKey.get(fileKey);
    if (held !== undefined && (held.sha256 !== file.sha256 || held.bytes !== file.bytes)) {
      throw new Refused('promote_checksum');
    }
  }
  return parsed.data;
}

async function targetIsHome(ctx: RunContext): Promise<boolean> {
  const keys = ctx.bucket.list(HOME_PREFIX)[Symbol.asyncIterator]();
  const first = await keys.next();
  await keys.return?.();
  return first.done !== true;
}

async function checkLoader(ctx: RunContext, manifest: KindManifest): Promise<void> {
  const loader = await ctx.bucket.readIndexFile(bucketKeys.loaderInfo(), LoaderInfoSchema);
  if (loader === null) {
    throw new Refused('loader_missing');
  }
  // Both schemas hold schema_version 1, so the revision decides.
  if (loader.schema_revision < manifest.schema_revision) {
    throw new Refused('loader_too_old');
  }
}

async function targetSizes(ctx: RunContext, prefix: string): Promise<Map<string, number>> {
  const sizes = new Map<string, number>();
  for await (const info of ctx.bucket.list(prefix)) {
    sizes.set(info.key, info.size);
  }
  return sizes;
}

function expectedLength(
  key: string,
  version: string,
  manifest: KindManifest,
  artifact: PromoteArtifact,
): number | null {
  for (const file of manifest.files) {
    if (resolveBundlePath(version, file.path) === key) {
      return file.bytes;
    }
  }
  return artifact.files.find((file) => file.key === key)?.bytes ?? null;
}

function checkComplete(
  artifact: PromoteArtifact,
  manifest: KindManifest,
  sizes: ReadonlyMap<string, number>,
): void {
  const inDir = new Set(artifact.files.map((file) => file.key));
  let missing = 0;
  for (const key of requiredKindKeys(artifact.version, manifest)) {
    if (inDir.has(key)) {
      continue;
    }
    const size = sizes.get(key);
    const length = expectedLength(key, artifact.version, manifest, artifact);
    if (size === undefined || (length !== null && size !== length)) {
      missing += 1;
    }
  }
  if (missing > 0) {
    throw new Refused('promote_incomplete', { assets: 0, geometry: 0, bundle: missing });
  }
}

function plan(
  artifact: PromoteArtifact,
  kind: PromotedKind,
  sizes: ReadonlyMap<string, number>,
  pointerWrite: boolean,
): PromotePlan {
  const folder = folderOf(artifact.version);
  const manifestKey = bucketKeys.bundleFile(artifact.version, 'manifest.json');
  const bundleKeys = artifact.files.filter((file) => file.key.startsWith(folder));
  const ordered = [
    ...bundleKeys
      .filter((file) => file.key !== manifestKey)
      .sort((a, b) => byteOrder(a.key, b.key)),
    ...bundleKeys.filter((file) => file.key === manifestKey),
  ];
  const uploads: string[] = [];
  let present = 0;
  for (const file of ordered) {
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
  return { uploads, present, pointers: pointerWrite ? [pointerKey(kind)] : [], totals };
}

async function copyTotal<T>(
  ctx: RunContext,
  dir: string,
  key: string,
  schema: z.ZodType<T>,
): Promise<boolean> {
  let value: unknown;
  try {
    value = JSON.parse(await readFile(join(dir, key), 'utf8'));
  } catch {
    return false;
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    ctx.log.warn('index_file.invalid', { objectKey: key });
    return false;
  }
  await ctx.bucket.putJson(key, parsed.data, schema);
  return true;
}

/**
 * PIPE-promote's steps 1 to 8 for one artifact of kind `money` or `records`. With `dryRun` it
 * runs steps 1 to 7, hands step 8's plan to `onPlan` and writes nothing. A key under a private
 * prefix, listed or present, is refused at step 2 with `promote_unexpected_file`, before any write.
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
    if (!isPromotedKind(kind)) {
      // This build promotes the money and records kinds only.
      ctx.log.warn('promote.kind_not_built', { kind });
      throw new Refused('artifact_invalid');
    }
    // 2. Every file allowed, listed and matching its checksum.
    await checkFiles(opts.dir, artifact);
    // 3. The manifest.
    const manifest = await readManifest(opts.dir, artifact);
    // 4. Never the pipeline's home.
    if (await targetIsHome(ctx)) {
      throw new Refused('promote_target_is_home');
    }
    // 5. The target's loader.
    await checkLoader(ctx, manifest);
    // 6. `awaiting_first_full` concerns a filings or an incomplete full artifact only.
    // 7. Completeness.
    const sizes = await targetSizes(ctx, folderOf(artifact.version));
    checkComplete(artifact, manifest, sizes);

    // 8. Upload.
    const current = await ctx.bucket.readIndexFile(pointerKey(kind), KindPointerSchema);
    const decision = pointerDecision(current, artifact.version);
    const steps = plan(artifact, kind, sizes, decision === 'write');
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
    if (decision === 'write') {
      await ctx.bucket.putJson(
        pointerKey(kind),
        {
          kind,
          version: artifact.version,
          manifest: bucketKeys.bundleFile(artifact.version, 'manifest.json'),
          published_at: ctx.now.toISOString(),
        },
        KindPointerSchema,
      );
      pointers.push(pointerName(kind));
    } else {
      ctx.log.info('promote.pointer_kept', {
        kind,
        version: artifact.version,
        current: current?.version ?? null,
      });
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
      assets: 0,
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
