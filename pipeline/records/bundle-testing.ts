// Test harness of `records-bundle`: the fixture home (the fixture full bundle, the deployed loader,
// the two scope outputs, the own-words output), a run context at a fixed instant, and readers of a
// published bundle. Test code only; no command imports it.
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { BUNDLE_SCHEMA_REVISION, BUNDLE_SCHEMA_VERSION } from '@citizenrun/shared';
import { KindManifestSchema } from '@citizenrun/shared/kinds';
import type { BPersonQuote, KindManifest } from '@citizenrun/shared/kinds';
import type { Logger } from '@citizenrun/shared';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import { StageMetaSchema } from '../lib/runner.ts';
import type { RunContext, StageMeta } from '../lib/runner.ts';
import { filingsRunContext } from '../testing/filings.ts';
import { publishFixtureFullBundle } from './own-words.fixtures.ts';
import { runRecordsBundle } from './bundle.ts';
import type { RecordsBundleInputs, RecordsBundleOutcome } from './bundle.ts';
import {
  RECALL_POOL_FILE,
  RECORDS_STAGE,
  SCOPE_REPORT_FILES,
  SCOPE_ROW_FILES,
  writeScopeOutput,
} from './bundle-rows.ts';
import type { ScopeRows } from './bundle-rows.ts';
import {
  NOW,
  fixtureChecks,
  fixtureDatasets,
  fixtureInputs,
  fixtureQuotes,
  fixtureReports,
  fixtureScopeRows,
} from './__fixtures__/bundle/zz-world.ts';

export const RECORDS_VERSION = /^\d{8}T\d{6}Z-records$/;

/** A run context at `now`, reading `bucket`, that makes no request. */
export function bundleContext(bucket: DataBucket, now: string = NOW, log?: Logger): RunContext {
  return filingsRunContext({
    bucket,
    now,
    runId: 'fixture-records',
    ...(log === undefined ? {} : { log }),
  });
}

export async function writeLoader(
  bucket: DataBucket,
  revision: number = BUNDLE_SCHEMA_REVISION,
): Promise<void> {
  await bucket.putBytes(
    bucketKeys.loaderInfo(),
    Buffer.from(
      JSON.stringify({
        schema_version: BUNDLE_SCHEMA_VERSION,
        schema_revision: revision,
        updated_at: '2026-12-08T09:00:00.000Z',
      }),
    ),
    'application/json',
  );
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

/**
 * A scope output written as it is, without the writer's schema parse: the rows a variant breaks a
 * gate with, which the bundle's own `schema_valid` and gates must refuse.
 */
export async function writeRawScopeOutput(
  bucket: DataBucket,
  scope: 'US' | 'NC',
  rows: ScopeRows,
): Promise<void> {
  const files: StageMeta['files'] = [];
  const put = async (object: string, name: string, bytes: Uint8Array, count: number) => {
    await bucket.putBytes(
      bucketKeys.stageOut(RECORDS_STAGE, scope, object),
      bytes,
      'application/octet-stream',
    );
    files.push({ name, rows: count, sha256: sha256(bytes) });
  };
  for (const file of SCOPE_ROW_FILES) {
    const sorted = [...rows[file]].sort((a, b) => byteOrder(a.source_key, b.source_key));
    await put(`${file}.ndjson.gz`, file, encodeNdjsonGz(sorted), sorted.length);
  }
  await put(
    `${RECALL_POOL_FILE}.ndjson.gz`,
    RECALL_POOL_FILE,
    encodeNdjsonGz(rows.recallPool),
    rows.recallPool.length,
  );
  const reports = fixtureReports(scope);
  for (const [member, file] of Object.entries(SCOPE_REPORT_FILES) as [
    keyof typeof reports,
    string,
  ][]) {
    await put(file, file, Buffer.from(JSON.stringify(reports[member])), 1);
  }
  const meta: StageMeta = {
    stage: RECORDS_STAGE,
    state: scope,
    run_id: 'fixture-build',
    started_at: NOW,
    finished_at: NOW,
    git_sha: null,
    files,
    checks: [...fixtureChecks(scope)],
    datasets: { ...fixtureDatasets(scope) },
  };
  await bucket.putJson(bucketKeys.stageMeta(RECORDS_STAGE, scope), meta, StageMetaSchema);
}

/** A scope output through `writeScopeOutput`, with the fixture reports, checks and datasets. */
export async function writeScope(
  bucket: DataBucket,
  scope: 'US' | 'NC',
  rows: ScopeRows,
): Promise<void> {
  await writeScopeOutput(
    bundleContext(bucket),
    scope,
    rows,
    fixtureReports(scope),
    fixtureChecks(scope),
    fixtureDatasets(scope),
  );
}

/** A complete `s13-own-words` output of a scope holding `quotes`. */
export async function writeOwnWords(
  bucket: DataBucket,
  scope: 'US' | 'NC',
  quotes: readonly BPersonQuote[],
): Promise<void> {
  const sorted = [...quotes].sort((a, b) => byteOrder(a.source_key, b.source_key));
  const bytes = encodeNdjsonGz(sorted);
  await bucket.putBytes(
    bucketKeys.stageOut('s13-own-words', scope, 'person_quotes.ndjson.gz'),
    bytes,
    'application/gzip',
  );
  await bucket.putJson(
    bucketKeys.stageMeta('s13-own-words', scope),
    {
      stage: 's13-own-words',
      state: scope,
      run_id: 'fixture-words',
      started_at: NOW,
      finished_at: NOW,
      git_sha: null,
      files: [{ name: 'person_quotes', rows: sorted.length, sha256: sha256(bytes) }],
      checks: [],
      datasets: {},
    },
    StageMetaSchema,
  );
}

export type HomeOptions = {
  /** The scopes' rows; the fixture's when absent. */
  readonly rows?: Partial<Record<'US' | 'NC', ScopeRows>>;
  /** Scopes written without the writer's schema parse. */
  readonly raw?: readonly ('US' | 'NC')[];
  /** Scopes left without an output. */
  readonly omit?: readonly ('US' | 'NC')[];
  /** The US own-words quotes; the fixture history when absent. */
  readonly quotes?: readonly BPersonQuote[];
  /** The loader's revision; null writes no loader file. */
  readonly loader?: number | null;
};

/** The fixture home: the full bundle, the loader, the scope outputs and the US own-words output. */
export async function writeHome(bucket: DataBucket, opts: HomeOptions = {}): Promise<void> {
  await publishFixtureFullBundle(bucket);
  if (opts.loader !== null) await writeLoader(bucket, opts.loader ?? BUNDLE_SCHEMA_REVISION);
  await writeScopes(bucket, opts);
  await writeOwnWords(bucket, 'US', opts.quotes ?? fixtureQuotes());
}

/** Writes (or rewrites) the scope outputs only. */
export async function writeScopes(bucket: DataBucket, opts: HomeOptions = {}): Promise<void> {
  const base = fixtureScopeRows();
  for (const scope of ['US', 'NC'] as const) {
    if (opts.omit?.includes(scope) === true) continue;
    const rows = opts.rows?.[scope] ?? base[scope];
    if (opts.raw?.includes(scope) === true) {
      await writeRawScopeOutput(bucket, scope, rows);
    } else {
      await writeScope(bucket, scope, rows);
    }
  }
}

/** One run of the writer at `now`. */
export function runBundle(
  bucket: DataBucket,
  opts: {
    now?: string;
    clock?: () => Date;
    inputs?: RecordsBundleInputs;
    artifactDir?: string | null;
    exportsDir?: string | null;
    log?: Logger;
  } = {},
): Promise<RecordsBundleOutcome> {
  const now = opts.now ?? NOW;
  return runRecordsBundle(bundleContext(bucket, now, opts.log), {
    exportsDir: opts.exportsDir ?? null,
    artifactDir: opts.artifactDir ?? null,
    inputs: opts.inputs ?? fixtureInputs(),
    clock: opts.clock ?? (() => new Date(now)),
  });
}

/** The names of the checks that failed. */
export function failedNames(outcome: RecordsBundleOutcome): string[] {
  return outcome.result.checks.filter((check) => !check.passed).map((check) => check.name);
}

/** Every key of a `records` bundle or its pointer in the bucket. */
export async function recordsBundleKeys(bucket: DataBucket): Promise<string[]> {
  const keys: string[] = [];
  for await (const info of bucket.list('bundles/')) {
    if (
      /^bundles\/\d{8}T\d{6}Z-records\//.test(info.key) ||
      info.key === 'bundles/index/records.json'
    ) {
      keys.push(info.key);
    }
  }
  return keys.sort(byteOrder);
}

export async function keysUnder(bucket: DataBucket, prefix: string): Promise<string[]> {
  const keys: string[] = [];
  for await (const info of bucket.list(prefix)) keys.push(info.key);
  return keys.sort(byteOrder);
}

export async function readManifest(bucket: DataBucket, version: string): Promise<KindManifest> {
  const manifest = await bucket.getJson(
    bucketKeys.bundleFile(version, 'manifest.json'),
    KindManifestSchema,
  );
  if (manifest === null) throw new Error('no manifest');
  return manifest;
}

/** The rows of one published file (every part of it, or the one named). */
export async function bundleRows(
  bucket: DataBucket,
  version: string,
  name: string,
  part?: string,
): Promise<Record<string, unknown>[]> {
  const manifest = await readManifest(bucket, version);
  const out: Record<string, unknown>[] = [];
  for (const file of manifest.files.filter(
    (f) => f.name === name && (part === undefined || f.part === part),
  )) {
    const bytes = await bucket.getBytes(bucketKeys.bundleFile(version, file.path));
    if (bytes === null) throw new Error(`no ${file.path}`);
    for (const line of gunzipSync(bytes).toString('utf8').split('\n')) {
      if (line !== '') out.push(JSON.parse(line) as Record<string, unknown>);
    }
  }
  return out;
}

/** A bucket that records the order of the keys written to it. */
export function recordingBucket(bucket: DataBucket): { bucket: DataBucket; written: string[] } {
  const written: string[] = [];
  return {
    written,
    bucket: {
      ...bucket,
      putBytes(key, body, contentType) {
        written.push(key);
        return bucket.putBytes(key, body, contentType);
      },
      putStream(key, body, contentType) {
        written.push(key);
        return bucket.putStream(key, body, contentType);
      },
      putJson(key, value, schema) {
        written.push(key);
        return bucket.putJson(key, value, schema);
      },
    },
  };
}
