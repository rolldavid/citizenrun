// PIPE-records-bundle with executive action labels (DL-S18), on the storage harness: each scope's
// part of `executive_action_labels` beside its actions, the rule label of a part read directly,
// and records_gate_14's pipeline side refusing a label whose family is not a family of its issue.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BundleManifestSchema, BundlePointerSchema } from '@citizenrun/shared';
import type { BExecutiveActionLabel, BundleManifest } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import { runStage } from '../lib/runner.ts';
import type { StageModule } from '../lib/runner.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import {
  PRESIDENT_OFFICE,
  SHERIFF_LAFOURCHE_OFFICE,
  executiveFullRows,
  fixtureHolderIndex,
} from './__fixtures__/executive/full/zz-full.ts';
import {
  FAMILY_PLAN,
  fixtureChecks,
  fixtureDatasets,
  fixtureReports,
  fixtureScopeRows,
} from './__fixtures__/bundle/zz-world.ts';
import { executiveLabelsGate } from './bundle.ts';
import { writeScopeOutput } from './bundle-rows.ts';
import {
  bundleContext,
  bundleRows,
  failedNames,
  readManifest,
  runBundle,
  writeHome,
} from './bundle-testing.ts';
import { buildExecutiveOutput } from './executive-holders.ts';
import { EXECUTIVE_STAGE, writeExecutiveOutput } from './executive-io.ts';
import type { ExecutiveDraft, ExecutiveOutput } from './executive-types.ts';

const CASE_MS = 60_000;
const MERGED_FULL = '20261202T020000Z-full';
const OWN_WORDS_FULL = join(import.meta.dirname, '__fixtures__', 'own-words', 'full');
const FULL_NAMES = ['jurisdictions', 'offices', 'people', 'officeholders'] as const;
const ORDER_KEY = 'exec:US:executive_order:14999';

let bucket: DataBucket;

beforeEach(async () => {
  await resetStorage();
  bucket = (await getTestBucket('data')).bucket;
});

function ownWordsRows(name: string): Record<string, unknown>[] {
  return readFileSync(join(OWN_WORDS_FULL, `zz-${name}.ndjson`), 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

/** The newest full bundle: the own-words fixture people with the executive fixture's offices and terms. */
async function publishMergedFullBundle(): Promise<void> {
  const rows: Record<(typeof FULL_NAMES)[number], Record<string, unknown>[]> = {
    jurisdictions: executiveFullRows('jurisdictions'),
    offices: [...ownWordsRows('offices'), ...executiveFullRows('offices')],
    people: [
      ...ownWordsRows('people'),
      ...executiveFullRows('people').map((row) => ({ party: null, website: null, ...row })),
    ],
    officeholders: [
      ...ownWordsRows('officeholders').map((row) => ({ since: null, ...row })),
      ...executiveFullRows('officeholders'),
    ],
  };
  const files: BundleManifest['files'] = [];
  for (const name of FULL_NAMES) {
    const bytes = encodeNdjsonGz(rows[name]);
    await bucket.putBytes(`bundles/${MERGED_FULL}/${name}.ndjson.gz`, bytes, 'application/gzip');
    files.push({
      name,
      state: null,
      path: `${name}.ndjson.gz`,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      bytes: bytes.byteLength,
      rows: rows[name].length,
    });
  }
  const manifest: BundleManifest = {
    format: 'citizenrun-bundle',
    kind: 'full',
    version: MERGED_FULL,
    schema_version: 1,
    schema_revision: 14,
    created_at: '2026-12-02T02:00:00.000Z',
    git_sha: 'f'.repeat(40),
    geometry_version: '20261201T010000Z-geometry',
    tiger_vintage: null,
    states: ['FL', 'LA', 'NC', 'ZZ'],
    files,
    assets: [],
    datasets: {},
    checks: [],
    filing_sources: [],
    two_source_fields: 0,
    coverage_path: null,
    attribution_path: null,
  };
  await bucket.putJson(`bundles/${MERGED_FULL}/manifest.json`, manifest, BundleManifestSchema);
  await bucket.putJson(
    bucketKeys.pointer('full'),
    {
      kind: 'full',
      version: MERGED_FULL,
      manifest: `bundles/${MERGED_FULL}/manifest.json`,
      published_at: '2026-12-02T02:10:00.000Z',
    },
    BundlePointerSchema,
  );
}

function draft(over: Partial<ExecutiveDraft>): ExecutiveDraft {
  return {
    scope: 'US',
    kind: 'executive_order',
    ref: '14999',
    officeKey: PRESIDENT_OFFICE,
    namedActor: null,
    measureKey: null,
    identifier: null,
    title: 'A fixture order',
    date: '2025-03-10',
    actionText: 'Executive order signed.',
    number: '14999',
    agreementModel: null,
    sourceUrl: 'https://www.federalregister.gov/d/2025-99999',
    documentUrl: 'https://www.federalregister.gov/documents/full_text/text/2025/03/10/99999.txt',
    ...over,
  };
}

function output(scope: string, drafts: readonly ExecutiveDraft[]): ExecutiveOutput {
  return buildExecutiveOutput(fixtureHolderIndex(), {
    scope,
    drafts,
    checkedAt: '2026-12-10T07:00:00.000Z',
  });
}

/** A two-pass label of the US order in the family given. */
function orderLabel(family: string): BExecutiveActionLabel {
  return {
    source_key: `${ORDER_KEY}|medicare-for-all|${family}`,
    action_key: ORDER_KEY,
    issue_id: 'medicare-for-all',
    family_id: family,
    quote: 'a fixture plan for every resident',
    quote_source: 'text',
    method: 'two_pass',
    rule_basis: null,
    rubric_version: '2026.1',
    model: 'fixture-model',
    checked_at: '2026-12-10T08:00:00.000Z',
  };
}

/** The US scope output as `records-build` writes it, with the order and its labels. */
async function writeUs(labels: readonly BExecutiveActionLabel[]): Promise<void> {
  const out = output('US', [draft({})]);
  await writeScopeOutput(
    bundleContext(bucket),
    'US',
    fixtureScopeRows().US,
    fixtureReports('US'),
    fixtureChecks('US'),
    fixtureDatasets('US'),
    {
      rows: out.rows,
      holderConflicts: { scope: 'US', entries: [...out.queues.holderConflicts] },
      agenciesUnmatched: { scope: 'US', entries: [...out.queues.agenciesUnmatched] },
      report: out.report,
      labels,
    },
  );
}

/** A Louisiana sheriff's agreement: LA has no records body, so the bundle reads its part itself. */
async function writeLa(): Promise<void> {
  const out = output('LA', [
    draft({
      scope: 'LA',
      kind: 'agreement_287g',
      ref: 'lafourche-parish-sheriff@2025-02-26',
      officeKey: SHERIFF_LAFOURCHE_OFFICE,
      title: "Lafourche Parish Sheriff's Office",
      date: '2025-02-26',
      actionText: 'Task Force Model',
      number: null,
      agreementModel: 'task_force',
      sourceUrl: 'https://www.ice.gov/287g',
      documentUrl: null,
    }),
  ]);
  const module: StageModule = {
    id: EXECUTIVE_STAGE,
    milestone: 15,
    blockingChecks: [],
    states: () => Promise.resolve(['LA']),
    async run(_ctx, state, opts) {
      const files = await writeExecutiveOutput(opts.out, state, out.rows, out.queues, out.report);
      return { files, checks: [], datasets: {} };
    },
  };
  const { exitCode } = await runStage(module, bundleContext(bucket), ['LA'], { dryRun: false });
  expect(exitCode).toBe(0);
}

async function home(labels: readonly BExecutiveActionLabel[]): Promise<void> {
  await writeHome(bucket);
  await publishMergedFullBundle();
  await writeUs(labels);
  await writeLa();
}

describe('records-bundle with executive action labels', () => {
  it(
    'each executive part has its labels part, a part read directly takes the rule label, and gate 14 passes',
    async () => {
      const labels = [orderLabel(FAMILY_PLAN)];
      await home(labels);
      const outcome = await runBundle(bucket);
      if (outcome.published === null) {
        throw new Error(`nothing published: ${failedNames(outcome).join(', ')}`);
      }
      const version = outcome.published;
      const manifest = await readManifest(bucket, version);
      const parts = manifest.files.filter((file) => file.name === 'executive_action_labels');
      expect(parts.map((file) => [file.part, file.path, file.rows])).toEqual([
        ['LA', 'executive_action_labels/LA.ndjson.gz', 1],
        ['US', 'executive_action_labels/US.ndjson.gz', 1],
      ]);
      // The labels load after the actions they name.
      const names = manifest.files.map((file) => file.name);
      expect(names.indexOf('executive_action_labels')).toBeGreaterThan(
        names.lastIndexOf('executive_actions'),
      );
      expect(manifest.checks.find((check) => check.name === 'records_gate_14')).toEqual({
        name: 'records_gate_14',
        passed: true,
        detail: 'checked 2; failed 0',
      });
      expect(await bundleRows(bucket, version, 'executive_action_labels', 'US')).toEqual(
        labels.map((row) => ({ ...row })),
      );
      const la = await bundleRows(bucket, version, 'executive_action_labels', 'LA');
      expect(la.map((row) => [row.method, row.issue_id, row.rule_basis, row.quote])).toEqual([
        ['rule', 'policing-justice', '287g-policing', null],
      ]);
      // No direction for an executive document (R2).
      expect(JSON.stringify([...la, ...labels])).not.toMatch(/yes_means|direction/);
    },
    CASE_MS,
  );

  it(
    "gate 14 refuses a label whose family is not one of its issue's families",
    async () => {
      await home([orderLabel('medicare-for-all.no-such-family')]);
      const outcome = await runBundle(bucket);
      expect(outcome.published).toBeNull();
      expect(failedNames(outcome)).toContain('records_gate_14');
      const gate = outcome.result.checks.find((check) => check.name === 'records_gate_14');
      expect(gate?.detail).toBe(
        `checked 2; failed 1: ${ORDER_KEY}|medicare-for-all|medicare-for-all.no-such-family: family`,
      );
    },
    CASE_MS,
  );

  it('gate 14 refuses a label whose action is not in its part', () => {
    const gate = executiveLabelsGate(
      [{ scope: 'US', rows: [], labels: [orderLabel(FAMILY_PLAN)] }],
      [{ source_key: FAMILY_PLAN, issue_id: 'medicare-for-all' }],
    );
    expect(gate).toEqual({
      name: 'records_gate_14',
      passed: false,
      detail: `checked 1; failed 1: ${ORDER_KEY}|medicare-for-all|${FAMILY_PLAN}: action`,
    });
  });
});
