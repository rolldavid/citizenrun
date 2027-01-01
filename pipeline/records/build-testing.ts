// Test harness of `records-build` and `records-audit`: a run context at a fixed instant whose
// fetcher fails on any call, the fixture full bundle, the ingest outputs, cached texts and label
// findings of the fixture world, and the repository's own records files. Test code only; no
// command imports it.
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { BundleManifestSchema, BundlePointerSchema } from '@citizenrun/shared';
import type { BundleManifest, Logger } from '@citizenrun/shared';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { loadIssues } from '../lib/data-files.ts';
import { loadRecordsFiles, loadRubricFiles } from '../lib/data-files-records.ts';
import type { RecordsBodyEntry } from '../lib/data-files-records.ts';
import type { Fetcher } from '../lib/fetch/types.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import { dataDir, repoRoot } from '../lib/paths.ts';
import { StageMetaSchema } from '../lib/runner.ts';
import type { RunContext, StageMeta } from '../lib/runner.ts';
import { filingsRunContext } from '../testing/filings.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { ingestStageOf } from './build-inputs.ts';
import type { RecordsBuildInputs } from './build-inputs.ts';
import { LabelFindingsFileSchema } from './label-collect.ts';
import type { LabelFindingsFile } from './label-collect.ts';
import { RECORDS_INGEST_FILES } from './rows.ts';
import {
  CACHED_TEXTS,
  CLIMATE_LABEL,
  NOW,
  RENT_LABEL,
  TEXT_4001,
  TEXT_4003,
  TEXT_WA_A,
  US_DATASETS,
  WA_BILLS,
  congressIngest,
  fullRows,
  passA,
  passB,
  stateVersionKey,
  washingtonIngest,
} from './__fixtures__/build/zz-world.ts';
import type { FullRows, IngestRows } from './__fixtures__/build/zz-world.ts';

export const FULL_VERSION = '20261201T020000Z-full';

/** A fetcher that counts every call and fails it: the build makes no request. */
export function failingFetcher(): { fetcher: Fetcher; calls: () => number } {
  let calls = 0;
  const fail = (): Promise<never> => {
    calls += 1;
    return Promise.reject(new Error('records-build made a request'));
  };
  return { fetcher: { fetch: fail, download: fail, stream: fail }, calls: () => calls };
}

/** A run context at `now` reading `bucket`, with a kept log and the fetcher passed in (a failing one by default). */
export function buildContext(
  bucket: DataBucket,
  opts: { now?: string; runId?: string; log?: Logger; fetcher?: Fetcher } = {},
): RunContext {
  const base = filingsRunContext({
    bucket,
    now: opts.now ?? NOW,
    runId: opts.runId ?? 'fixture-build',
    log: opts.log ?? captureLogger().log,
  });
  return { ...base, fetcher: opts.fetcher ?? failingFetcher().fetcher };
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Publishes a full bundle of the given people, officeholders and offices, its manifest and pointer. */
export async function publishFullBundle(
  bucket: DataBucket,
  rows: FullRows = fullRows(),
): Promise<void> {
  const files: BundleManifest['files'] = [];
  for (const name of ['offices', 'people', 'officeholders'] as const) {
    const bytes = encodeNdjsonGz(rows[name]);
    await bucket.putBytes(`bundles/${FULL_VERSION}/${name}.ndjson.gz`, bytes, 'application/gzip');
    files.push({
      name,
      state: null,
      path: `${name}.ndjson.gz`,
      sha256: sha256(bytes),
      bytes: bytes.byteLength,
      rows: rows[name].length,
    });
  }
  const manifest: BundleManifest = {
    format: 'citizenrun-bundle',
    kind: 'full',
    version: FULL_VERSION,
    schema_version: 1,
    schema_revision: 14,
    created_at: '2026-12-01T02:00:00.000Z',
    git_sha: 'f'.repeat(40),
    geometry_version: '20261201T010000Z-geometry',
    tiger_vintage: null,
    states: ['ZZ'],
    files,
    assets: [],
    datasets: {},
    checks: [],
    filing_sources: [],
    two_source_fields: 0,
    coverage_path: null,
    attribution_path: null,
  };
  await bucket.putJson(`bundles/${FULL_VERSION}/manifest.json`, manifest, BundleManifestSchema);
  await bucket.putJson(
    bucketKeys.pointer('full'),
    {
      kind: 'full',
      version: FULL_VERSION,
      manifest: `bundles/${FULL_VERSION}/manifest.json`,
      published_at: '2026-12-01T02:10:00.000Z',
    },
    BundlePointerSchema,
  );
}

/** Writes a complete ingest output of `scope`: each file, then `_meta.json` with the datasets. */
export async function writeIngest(
  bucket: DataBucket,
  scope: string,
  rows: IngestRows,
  datasets: StageMeta['datasets'] = {},
): Promise<void> {
  const stage = ingestStageOf(scope);
  const files: Record<string, readonly Readonly<Record<string, unknown>>[]> = {
    [RECORDS_INGEST_FILES.rollCalls]: rows.rollCalls,
    [RECORDS_INGEST_FILES.memberVotes]: rows.memberVotes,
    [RECORDS_INGEST_FILES.members]: rows.members,
    [RECORDS_INGEST_FILES.measures]: rows.measures,
    [RECORDS_INGEST_FILES.versions]: rows.versions,
    [RECORDS_INGEST_FILES.sponsors]: rows.sponsors,
  };
  const entries: StageMeta['files'] = [];
  for (const [name, list] of Object.entries(files)) {
    const bytes = encodeNdjsonGz(list);
    await bucket.putBytes(
      bucketKeys.stageOut(stage, scope, `${name}.ndjson.gz`),
      bytes,
      'application/gzip',
    );
    entries.push({ name, rows: list.length, sha256: sha256(bytes) });
  }
  await bucket.putJson(
    bucketKeys.stageMeta(stage, scope),
    {
      stage,
      state: scope,
      run_id: 'fixture-ingest',
      started_at: '2026-12-07T00:00:00.000Z',
      finished_at: '2026-12-07T00:00:01.000Z',
      git_sha: null,
      files: entries,
      checks: [],
      datasets: { ...datasets },
    },
    StageMetaSchema,
  );
}

/** Stores each text in `cache/text/` as the ingest does. */
export async function cacheTexts(bucket: DataBucket, texts: readonly string[]): Promise<void> {
  for (const text of texts) {
    const sha = createHash('sha256').update(text, 'utf8').digest('hex');
    await bucket.putBytes(
      bucketKeys.textCache(sha),
      gzipSync(Buffer.from(text, 'utf8')),
      'application/gzip',
    );
  }
}

/** Stores a label or screen finding where collect writes it. */
export async function putFindings(bucket: DataBucket, findings: LabelFindingsFile): Promise<void> {
  const pass = findings.pass;
  await bucket.putJson(
    bucketKeys.labelFindings(findings.text_sha256, pass),
    findings,
    LabelFindingsFileSchema,
  );
}

/** The repository's records files, read once per test file (the same rule objects every time). */
let repositoryInputs: Promise<RecordsBuildInputs> | null = null;

async function loadRepositoryInputs(): Promise<RecordsBuildInputs> {
  const files = loadRecordsFiles(repoRoot());
  const issues = await loadIssues(dataDir());
  return {
    bodies: files.bodies ?? [],
    motionRules: files.motionRules,
    fixtureRoot: repoRoot(),
    rubric: await loadRubricFiles(dataDir()),
    screenKeywords: files.screenKeywords,
    audits: new Map(),
    fairness: [],
    labelOverrides: [],
    issueIds: [...issues].sort((a, b) => a.sort - b.sort).map((issue) => issue.id),
  };
}

/**
 * The repository's records files with the given bodies changed, and no audit or fairness file. The
 * fixture votes link to `votes.example.test`, an official host here, and a few of them are enough.
 */
export async function fixtureInputs(
  overrides: Partial<RecordsBuildInputs> = {},
  bodies: Readonly<Record<string, Partial<RecordsBodyEntry>>> = {},
): Promise<RecordsBuildInputs> {
  repositoryInputs ??= loadRepositoryInputs();
  const base = await repositoryInputs;
  return {
    ...base,
    bodies: base.bodies.map((body) => ({
      ...body,
      official_hosts: [...body.official_hosts, 'votes.example.test'],
      ...(bodies[body.key] ?? {}),
    })),
    publishedVotesMin: 1,
    ...overrides,
  };
}

/**
 * The fixture home: the full bundle, the ingest outputs of `US` and `WA`, the cached texts, and
 * the findings of H.R. 4001 (a climate label), H.R. 4003 (no label) and bill A (a rent label).
 */
export async function writeFixtureHome(
  bucket: DataBucket,
  inputs: RecordsBuildInputs,
): Promise<void> {
  await publishFullBundle(bucket);
  await writeIngest(bucket, 'US', congressIngest(), US_DATASETS);
  await writeIngest(bucket, 'WA', washingtonIngest());
  await cacheTexts(bucket, CACHED_TEXTS);
  const rubric = inputs.rubric;
  const v4001 = 'congress:119:hr:4001@eh';
  await putFindings(
    bucket,
    passA({ text: TEXT_4001, versionKey: v4001, body: 'us-house', rubric, label: CLIMATE_LABEL }),
  );
  await putFindings(
    bucket,
    passB({ text: TEXT_4001, versionKey: v4001, body: 'us-house', rubric, label: CLIMATE_LABEL }),
  );
  await putFindings(
    bucket,
    passA({
      text: TEXT_4003,
      versionKey: 'congress:119:hr:4003@eh',
      body: 'us-house',
      rubric,
      label: null,
    }),
  );
  const vA = stateVersionKey(WA_BILLS.a, TEXT_WA_A);
  await putFindings(
    bucket,
    passA({ text: TEXT_WA_A, versionKey: vA, body: 'wa-house', rubric, label: RENT_LABEL }),
  );
  await putFindings(
    bucket,
    passB({ text: TEXT_WA_A, versionKey: vA, body: 'wa-house', rubric, label: RENT_LABEL }),
  );
}
