// Test harness of money-bundle: the made-up fixture rows of `__fixtures__/bundle/` (every name
// `Fixture`, committee ids of the C99999xxx range), written to their bucket keys under their real
// names, the stage outputs' `_meta.json`, the deployed loader's file, a last published bundle and
// the worker's exports. Test code only; no command imports it.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BUNDLE_SCHEMA_REVISION, BUNDLE_SCHEMA_VERSION } from '@citizenrun/shared';
import { KindManifestSchema, KindPointerSchema } from '@citizenrun/shared/kinds';
import type { KindManifest } from '@citizenrun/shared/kinds';
import { gzipFixed, sha256Hex } from '../bundle/files.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { loadFundingFiles } from '../lib/data-files-funding.ts';
import type { FundingFiles } from '../lib/data-files-funding.ts';
import { repoRoot } from '../lib/paths.ts';
import { StageMetaSchema } from '../lib/runner.ts';
import type { StageId, StageMeta } from '../lib/runner.ts';
import { BUILD_FILES, emptyMoneyRows, moneyPointerKey } from './bundle-rows.ts';
import type { MoneyRows } from './bundle-rows.ts';

export const BUNDLE_FIXTURES = join(import.meta.dirname, '__fixtures__', 'bundle');

/** The rows of one fixture file, `zz-<set>-<file>.ndjson`. */
export function fixtureRows(set: string, file: string): Record<string, unknown>[] {
  const text = readFileSync(join(BUNDLE_FIXTURES, `zz-${set}-${file}.ndjson`), 'utf8');
  return text
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

/** The passing set's ten build files, with a gate's variant file in place of its own when given. */
export function buildFiles(gate?: { nn: string; file: string }): Record<string, unknown[]> {
  const out: Record<string, unknown[]> = {};
  for (const file of BUILD_FILES) {
    out[file] =
      gate !== undefined && gate.file === file
        ? fixtureRows(`gate-${gate.nn}`, file)
        : fixtureRows('pass', file);
  }
  return out;
}

/** `topic-queues.json` of a fixture set: the topic queue files, one per issue in issue sort order. */
export const TOPIC_QUEUES_JSON = 'topic-queues.json';

export function fixtureQueues(set = 'pass'): unknown[] {
  return JSON.parse(
    readFileSync(join(BUNDLE_FIXTURES, `zz-${set}-${TOPIC_QUEUES_JSON}`), 'utf8'),
  ) as unknown[];
}

/**
 * The passing set's topic files as the build writes them: two listed links (a `name` basis and an
 * own-words basis), the 19 issue lists (two with a queued committee, none approved) and the queues.
 */
export function topicFiles(
  replace: { links?: string; lists?: string } = {},
): Record<string, unknown[]> {
  return {
    entity_topic_links: fixtureRows(replace.links ?? 'pass', 'entity_topic_links'),
    issue_money_lists: fixtureRows(replace.lists ?? 'pass', 'issue_money_lists'),
    [TOPIC_QUEUES_JSON]: fixtureQueues(),
  };
}

/** The passing set as MoneyRows with its topic tables, for the pure gate tests (no filings, label changes or resolutions yet). */
export function passRows(): MoneyRows {
  const rows = emptyMoneyRows() as unknown as Record<string, unknown[]>;
  for (const [file, list] of Object.entries(buildFiles())) {
    rows[file] = list;
  }
  rows.entity_topic_links = fixtureRows('pass', 'entity_topic_links');
  rows.issue_money_lists = fixtureRows('pass', 'issue_money_lists');
  return rows as unknown as MoneyRows;
}

/** The repository's funding files with any list replaced, for a test's reviewed entries. */
export function fundingFiles(partial: Partial<FundingFiles> = {}): FundingFiles {
  return { ...loadFundingFiles(repoRoot()), ...partial };
}

function ndjsonGz(rows: readonly unknown[]): Uint8Array {
  return gzipFixed(rows.map((row) => `${JSON.stringify(row)}\n`).join(''));
}

/** Writes one stage output for scope US: each file gzipped (a `.json` name as its JSON value), then `_meta.json`. */
export async function writeStageOutput(
  bucket: DataBucket,
  stage: StageId,
  files: Readonly<Record<string, readonly unknown[]>>,
  opts: { runId?: string; finishedAt?: string; datasets?: StageMeta['datasets'] } = {},
): Promise<StageMeta> {
  const entries: StageMeta['files'] = [];
  for (const [name, rows] of Object.entries(files)) {
    if (name.endsWith('.json')) {
      const bytes = Buffer.from(JSON.stringify(rows), 'utf8');
      await bucket.putBytes(bucketKeys.stageOut(stage, 'US', name), bytes, 'application/json');
      entries.push({ name, rows: 1, sha256: sha256Hex(bytes) });
      continue;
    }
    const bytes = ndjsonGz(rows);
    await bucket.putBytes(
      bucketKeys.stageOut(stage, 'US', `${name}.ndjson.gz`),
      bytes,
      'application/gzip',
    );
    entries.push({ name, rows: rows.length, sha256: sha256Hex(bytes) });
  }
  const finishedAt = opts.finishedAt ?? '2026-12-04T10:00:00.000Z';
  const meta: StageMeta = {
    stage,
    state: 'US',
    run_id: opts.runId ?? 'fixture-run',
    started_at: finishedAt,
    finished_at: finishedAt,
    git_sha: null,
    files: entries,
    checks: [],
    datasets: opts.datasets ?? {},
  };
  await bucket.putJson(bucketKeys.stageMeta(stage, 'US'), meta, StageMetaSchema);
  return meta;
}

export const BULK_DATASETS: StageMeta['datasets'] = {
  'fec-pas2@2026': {
    edition: '20261201T060000Z',
    downloaded_on: '2026-12-01',
    source_url: 'https://www.fec.gov/files/bulk-downloads/2026/pas226.zip',
  },
  'fec-cm@2026': {
    edition: '20261201T060000Z',
    downloaded_on: '2026-12-01',
    source_url: 'https://www.fec.gov/files/bulk-downloads/2026/cm26.zip',
  },
};

/**
 * The inputs of a passing run: the deployed loader at `revision`, the bulk output's meta with its
 * datasets, the raw reader's checks and the `s07-funding` output of the passing set with its topic
 * files (with `files` replacing any of its files; `withoutTopics` writes an output built before
 * rule P).
 */
export async function writeBundleInputs(
  bucket: DataBucket,
  opts: {
    revision?: number | null;
    files?: Readonly<Record<string, readonly unknown[]>>;
    fundingFinishedAt?: string;
    withoutTopics?: boolean;
  } = {},
): Promise<StageMeta> {
  if (opts.revision !== null) {
    await bucket.putBytes(
      bucketKeys.loaderInfo(),
      Buffer.from(
        JSON.stringify({
          schema_version: BUNDLE_SCHEMA_VERSION,
          schema_revision: opts.revision ?? BUNDLE_SCHEMA_REVISION,
          updated_at: '2026-12-04T09:00:00.000Z',
        }),
      ),
      'application/json',
    );
  }
  await writeStageOutput(bucket, 's07-money-bulk', {}, { datasets: BULK_DATASETS });
  await writeStageOutput(bucket, 's07-money-raw', {
    checks_2026: fixtureRows('pass', 'checks_2026'),
  });
  return writeStageOutput(
    bucket,
    's07-funding',
    {
      ...buildFiles(),
      filing_facts: fixtureRows('pass', 'filing_facts'),
      report_filers_by_status: fixtureRows('pass', 'report_filers_by_status'),
      queue_links: fixtureRows('pass', 'queue_links'),
      ...(opts.withoutTopics === true ? {} : topicFiles()),
      ...opts.files,
    },
    opts.fundingFinishedAt === undefined ? {} : { finishedAt: opts.fundingFinishedAt },
  );
}

export const LAST_VERSION = '20261127T120000Z-money';

/**
 * Publishes the fixture's last bundle (`zz-last-*`) with its manifest and pointer; `receipts`
 * replaces its receipts, and `topicLinks` adds its `entity_topic_links` file (one listed link).
 */
export async function publishLastBundle(
  bucket: DataBucket,
  receipts?: readonly unknown[],
  opts: { topicLinks?: boolean } = {},
): Promise<KindManifest> {
  const files: KindManifest['files'] = [];
  for (const name of [
    'donor_entities',
    'entity_links',
    'money_receipts',
    ...(opts.topicLinks === true ? (['entity_topic_links'] as const) : []),
    'label_changes',
  ] as const) {
    const rows =
      name === 'money_receipts' && receipts !== undefined ? receipts : fixtureRows('last', name);
    const bytes = ndjsonGz(rows);
    const path = `${name}.ndjson.gz`;
    await bucket.putBytes(bucketKeys.bundleFile(LAST_VERSION, path), bytes, 'application/gzip');
    files.push({
      name,
      part: '',
      path,
      sha256: sha256Hex(bytes),
      bytes: bytes.byteLength,
      rows: rows.length,
    });
  }
  const manifest: KindManifest = {
    format: 'citizenrun-bundle',
    kind: 'money',
    version: LAST_VERSION,
    schema_version: BUNDLE_SCHEMA_VERSION,
    schema_revision: 6,
    created_at: '2026-11-27T12:00:00.000Z',
    git_sha: 'a'.repeat(40),
    scopes: ['federal'],
    bodies: [],
    rule_version: null,
    rubric_version: null,
    files,
    datasets: {},
    checks: [],
    reports_path: null,
    attribution_path: null,
  };
  await bucket.putJson(
    bucketKeys.bundleFile(LAST_VERSION, 'manifest.json'),
    manifest,
    KindManifestSchema,
  );
  await bucket.putJson(
    moneyPointerKey(),
    {
      kind: 'money',
      version: LAST_VERSION,
      manifest: `bundles/${LAST_VERSION}/manifest.json`,
      published_at: '2026-11-27T12:00:00.000Z',
    },
    KindPointerSchema,
  );
  return manifest;
}

/** The fixture export rows whose ids end in the given numbers. */
function pick(rows: Record<string, unknown>[], idKey: string, ids: readonly number[]) {
  return rows.filter((row) =>
    ids.some((n) => String(row[idKey]).endsWith(String(n).padStart(12, '0'))),
  );
}

/** Writes the worker's exports into the home: the chosen reports in one export file and the chosen overrides. */
export async function writeExports(
  bucket: DataBucket,
  opts: { reports?: readonly number[]; overrides?: readonly number[] },
): Promise<void> {
  if (opts.reports !== undefined) {
    await bucket.putBytes(
      'record-reports/2026-12-02/export-1.ndjson.gz',
      ndjsonGz(pick(fixtureRows('export', 'record-reports'), 'report_id', opts.reports)),
      'application/gzip',
    );
  }
  if (opts.overrides !== undefined) {
    await bucket.putBytes(
      'record-overrides/current.ndjson.gz',
      ndjsonGz(pick(fixtureRows('export', 'record-overrides'), 'override_id', opts.overrides)),
      'application/gzip',
    );
  }
}

/** The fixture export rows themselves, for the pure tests. */
export function exportRows(kind: 'record-reports' | 'record-overrides'): Record<string, unknown>[] {
  return fixtureRows('export', kind);
}

export { ndjsonGz };
