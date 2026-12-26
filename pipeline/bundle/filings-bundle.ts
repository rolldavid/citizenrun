// B-filings-bundle: a bundle of kind `filings`, its file, then its manifest, then the pointer
// `bundles/index/filings.json`, then `published.json`. Nothing is written on a refusal,
// and no log line names a row value (D-084, D-116).
import {
  BFilingSchema,
  BUNDLE_SCHEMA_REVISION,
  BUNDLE_SCHEMA_VERSION,
  BundleManifestSchema,
  BundlePointerSchema,
  filesOfRevision,
  filingRowLooksPersonal,
  filingsReadChecks,
} from '@citizenrun/shared';
import type { BFiling, BundleManifest, FilingsRead } from '@citizenrun/shared';
import { bucketKeys } from '../lib/bucket.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import type { RunContext } from '../lib/runner.ts';
import { readPublished, rowsSha256, sortFilings, writePublished } from '../filings/state-files.ts';
import type { PublishedFile } from '../filings/state-files.ts';
import { sha256Hex } from './files.ts';
import { filingsArtifactKeys, writeArtifact } from './promote-artifact.ts';
import { checkoutGitSha, readLoader, versionStamp } from './publish.ts';
import { incompleteSources } from './incomplete-sources.ts';
import { rowCutsCheck } from './row-repair.ts';
import type { RowCuts } from './row-repair.ts';
import { soundRows } from './row-values.ts';

export type FilingsBundleSource = {
  readonly source: string;
  readonly state: string;
  readonly fetchedAt: string;
  /** What the read proves (provenBy). */
  readonly proven: FilingsRead;
  readonly rows: readonly BFiling[];
  /**
   * One state's part of a national source (`state` 'US' in its adapter): `published.json` keeps one
   * entry for the source, with state `US`, the rows of every state and their hash.
   */
  readonly national?: boolean;
};

/** The state `published.json` records for a national source. */
const NATIONAL_STATE = 'US';

export type PublishResult =
  | { readonly status: 'published'; readonly version: string }
  | {
      readonly status: 'refused';
      readonly reason:
        | 'nothing_to_publish'
        | 'revision_too_low'
        | 'loader_missing'
        | 'loader_too_old'
        | 'personal_data';
    };

export type FilingsBundleDeps = { readonly writerRevision: number }; // BUNDLE_SCHEMA_REVISION; tests change it

export type PublishFilingsOptions = Partial<FilingsBundleDeps> & {
  /** The folder a published bundle's promotion artifact is written to; default none. */
  readonly artifactDir?: string | null;
};

/** No git checkout to name in the manifest: the publication cannot be made. */
export class FilingsBundleGitShaError extends Error {
  override readonly name = 'FilingsBundleGitShaError';
}

const FILINGS_FILE = 'filings.ndjson.gz';
const MANIFEST_FILE = 'manifest.json';
const ONE_SECOND_MS = 1000;

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

/** True when a writer of `revision` writes filings (FILE_FIRST_REVISION.filings). */
export function revisionWritesFilings(revision: number): boolean {
  return filesOfRevision(revision).includes('filings');
}

/** The first `<stamp>-filings` version from `now` whose manifest is not yet in the bucket. */
async function freeVersion(ctx: RunContext): Promise<string> {
  for (let at = ctx.now.getTime(); ; at += ONE_SECOND_MS) {
    const version = `${versionStamp(new Date(at))}-filings`;
    if ((await ctx.bucket.head(bucketKeys.bundleFile(version, MANIFEST_FILE))) === null) {
      return version;
    }
  }
}

/**
 * Writes the promotion artifact of the published filings bundle `version` to `dir`: the folder's
 * two objects and the month total, complete.
 */
export async function writeFilingsArtifact(
  ctx: RunContext,
  opts: { readonly version: string; readonly dir: string },
): Promise<void> {
  const manifest = await ctx.bucket.getJson(
    bucketKeys.bundleFile(opts.version, MANIFEST_FILE),
    BundleManifestSchema,
  );
  if (manifest === null) {
    throw new Error('the published filings bundle has no manifest');
  }
  await writeArtifact(ctx, {
    dir: opts.dir,
    kind: 'filings',
    version: opts.version,
    keys: filingsArtifactKeys(manifest),
    complete: true,
  });
}

/**
 * Publishes one filings-only bundle with every source given, each its complete current list
 * (`snapshot: 'full'`); a row that looks like personal data or whose election day does not exist is
 * left out, and its source is then `'none'` (D-1140). Refuses, writing nothing, when there is no
 * source, below the revision that carries filings, or when the deployed loader is missing or older.
 * Throws FilingsBundleGitShaError outside a git checkout. With `artifactDir` a published bundle's
 * promotion artifact is written after it.
 */
export async function publishFilingsBundle(
  ctx: RunContext,
  sources: readonly FilingsBundleSource[],
  deps?: PublishFilingsOptions,
): Promise<PublishResult> {
  const writerRevision = deps?.writerRevision ?? BUNDLE_SCHEMA_REVISION;
  const refuse = (reason: Extract<PublishResult, { status: 'refused' }>['reason']) => {
    ctx.log.warn('filings.publish_refused', {
      reason,
      revision: writerRevision,
      sources: sources.length,
    });
    return { status: 'refused', reason } as const;
  };
  if (sources.length === 0) return refuse('nothing_to_publish');
  if (!revisionWritesFilings(writerRevision)) return refuse('revision_too_low');

  const loader = await readLoader(ctx, writerRevision);
  if (loader.kind === 'missing') return refuse('loader_missing');
  if (loader.kind === 'too_old') return refuse('loader_too_old');

  // A row whose election day does not exist, or that holds personal data, is left out, and its source
  // is then written as not read in full, so nothing is inferred from what it lacks (D-328).
  const cuts: RowCuts = new Map();
  const real = new Map(
    sources.map((source) => [
      source,
      soundRows(
        'filings',
        source.rows.map((row) => BFilingSchema.parse(row)),
        cuts,
      ),
    ]),
  );
  const all = [...real.values()].flat();
  // Nothing is left for this to find: it stands behind the scan above. No value is logged (D-084).
  if (all.some(filingRowLooksPersonal)) return refuse('personal_data');
  if (cuts.size > 0) ctx.log.warn('filings.rows_cut', { cuts: Object.fromEntries(cuts) });

  const gitSha = checkoutGitSha();
  if (gitSha === null) {
    throw new FilingsBundleGitShaError('a filings bundle names the checkout commit');
  }
  const version = await freeVersion(ctx);
  const rows = sortFilings(all);
  const body = encodeNdjsonGz(rows);
  const ordered = [...sources].sort(
    (a, b) => byteOrder(a.source, b.source) || byteOrder(a.state, b.state),
  );
  const filingSources = ordered.map((source) => {
    const written = real.get(source)?.length ?? 0;
    return {
      source: source.source,
      state: source.state,
      snapshot: written === source.rows.length ? ('full' as const) : ('none' as const),
      fetched_at: source.fetchedAt,
      rows: written,
    };
  });
  const incomplete = await incompleteSources(ctx, filingSources);
  const manifest: BundleManifest = BundleManifestSchema.parse({
    format: 'citizenrun-bundle',
    kind: 'filings',
    version,
    schema_version: BUNDLE_SCHEMA_VERSION,
    schema_revision: writerRevision,
    created_at: ctx.now.toISOString(),
    git_sha: gitSha,
    geometry_version: null,
    tiger_vintage: null,
    states: [...new Set(sources.map((source) => source.state))].sort(byteOrder),
    files: [
      {
        name: 'filings',
        state: null,
        path: FILINGS_FILE,
        sha256: sha256Hex(body),
        bytes: body.byteLength,
        rows: rows.length,
      },
    ],
    assets: [],
    datasets: {},
    checks: [
      { name: 'personal_data', passed: true, detail: `rows ${String(rows.length)}` },
      ...(cuts.size > 0 ? [rowCutsCheck(cuts)] : []),
      ...incomplete.checks,
      ...ordered.flatMap(({ source, state, proven }, at) =>
        filingSources[at]?.snapshot === 'full' ? filingsReadChecks(source, state, proven) : [],
      ),
    ],
    filing_sources: filingSources,
    two_source_fields: 0,
    coverage_path: null,
    attribution_path: null,
  });

  await ctx.bucket.putBytes(bucketKeys.bundleFile(version, FILINGS_FILE), body, 'application/gzip');
  await ctx.bucket.putJson(
    bucketKeys.bundleFile(version, MANIFEST_FILE),
    manifest,
    BundleManifestSchema,
  );
  const publishedAt = new Date().toISOString();
  await ctx.bucket.putJson(
    bucketKeys.pointer('filings'),
    {
      kind: 'filings',
      version,
      manifest: bucketKeys.bundleFile(version, MANIFEST_FILE),
      published_at: publishedAt,
    },
    BundlePointerSchema,
  );
  const published: PublishedFile = { ...(await readPublished(ctx.bucket)) };
  const nationalRows = new Map<string, BFiling[]>();
  for (const source of ordered) {
    if (source.national === true) {
      nationalRows.set(source.source, [...(nationalRows.get(source.source) ?? []), ...source.rows]);
      continue;
    }
    published[source.source] = {
      state: source.state,
      rows: source.rows.length,
      rows_sha256: rowsSha256(source.rows),
      version,
      published_at: publishedAt,
    };
  }
  for (const [id, rows] of nationalRows) {
    published[id] = {
      state: NATIONAL_STATE,
      rows: rows.length,
      rows_sha256: rowsSha256(rows),
      version,
      published_at: publishedAt,
    };
  }
  await incomplete.save();
  await writePublished(ctx.bucket, published);

  const counts: Record<string, number> = {};
  for (const source of ordered) {
    counts[`${source.source}:${source.state}`] = source.rows.length;
  }
  ctx.log.info('filings.published', { version, rows: counts });
  const artifactDir = deps?.artifactDir ?? null;
  if (artifactDir !== null) {
    await writeFilingsArtifact(ctx, { version, dir: artifactDir });
  }
  return { status: 'published', version };
}
