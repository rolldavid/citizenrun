// PIPE-records-bundle with executive actions (DL-S17), on the storage harness: each scope's part
// of `executive_actions`, its queues under the version's reports, gate 12's pipeline side, and
// the SHA-256 of an unchanged part kept from the last bundle.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BundleManifestSchema, BundlePointerSchema } from '@citizenrun/shared';
import type { BundleManifest } from '@citizenrun/shared';
import { RECORDS_FILES_R18 } from '@citizenrun/shared/kinds';
import { beforeEach, describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import { runStage } from '../lib/runner.ts';
import type { StageModule } from '../lib/runner.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import {
  PRESIDENT_1,
  PRESIDENT_OFFICE,
  SHERIFF_LAFOURCHE_OFFICE,
  executiveFullRows,
  fixtureHolderIndex,
} from './__fixtures__/executive/full/zz-full.ts';
import { LATER, fixtureScopeRows } from './__fixtures__/bundle/zz-world.ts';
import { writeScopeOutput } from './bundle-rows.ts';
import type { ScopeExecutive } from './bundle-rows.ts';
import {
  bundleContext,
  bundleRows,
  failedNames,
  keysUnder,
  readManifest,
  runBundle,
  writeHome,
} from './bundle-testing.ts';
import { buildExecutiveOutput } from './executive-holders.ts';
import { EXECUTIVE_STAGE, writeExecutiveOutput } from './executive-io.ts';
import type { ExecutiveDraft, ExecutiveOutput } from './executive-types.ts';
import { fixtureChecks, fixtureDatasets, fixtureReports } from './__fixtures__/bundle/zz-world.ts';

const CASE_MS = 60_000;
const MERGED_FULL = '20261202T020000Z-full';
const OWN_WORDS_FULL = join(import.meta.dirname, '__fixtures__', 'own-words', 'full');
const FULL_NAMES = ['jurisdictions', 'offices', 'people', 'officeholders'] as const;

let bucket: DataBucket;

beforeEach(async () => {
  await resetStorage();
  bucket = (await getTestBucket('data')).bucket;
});

function ownWordsRows(name: string): Record<string, unknown>[] {
  const path = join(OWN_WORDS_FULL, `zz-${name}.ndjson`);
  return readFileSync(path, 'utf8')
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
    documentUrl: null,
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

function asScope(out: ExecutiveOutput, scope: string): ScopeExecutive {
  return {
    rows: out.rows,
    holderConflicts: { scope, entries: [...out.queues.holderConflicts] },
    agenciesUnmatched: { scope, entries: [...out.queues.agenciesUnmatched] },
    report: out.report,
  };
}

/** The US scope output as `records-build` writes it with the executive part copied. */
async function writeUsWithExecutive(out: ExecutiveOutput): Promise<void> {
  await writeScopeOutput(
    bundleContext(bucket),
    'US',
    fixtureScopeRows().US,
    fixtureReports('US'),
    fixtureChecks('US'),
    fixtureDatasets('US'),
    asScope(out, 'US'),
  );
}

/** A Louisiana sheriff's agreement: LA has no records body, so the bundle reads its part itself. */
function laOutput(signed: string): ExecutiveOutput {
  return output('LA', [
    draft({
      scope: 'LA',
      kind: 'agreement_287g',
      ref: `lafourche-parish-sheriff@${signed}`,
      officeKey: SHERIFF_LAFOURCHE_OFFICE,
      title: "Lafourche Parish Sheriff's Office",
      date: signed,
      actionText: 'Task Force Model',
      number: null,
      agreementModel: 'task_force',
      sourceUrl: 'https://www.ice.gov/287g',
    }),
  ]);
}

async function writeExecutiveStage(scope: string, out: ExecutiveOutput): Promise<void> {
  const module: StageModule = {
    id: EXECUTIVE_STAGE,
    milestone: 15,
    blockingChecks: [],
    states: () => Promise.resolve([scope]),
    async run(_ctx, state, opts) {
      const files = await writeExecutiveOutput(opts.out, state, out.rows, out.queues, out.report);
      return { files, checks: [], datasets: {} };
    },
  };
  const { exitCode } = await runStage(module, bundleContext(bucket), [scope], { dryRun: false });
  expect(exitCode).toBe(0);
}

async function home(): Promise<ExecutiveOutput> {
  await writeHome(bucket);
  await publishMergedFullBundle();
  const us = output('US', [
    draft({}),
    draft({ ref: '14998', number: '14998', date: '2025-02-01' }),
  ]);
  await writeUsWithExecutive(us);
  await writeExecutiveStage('LA', laOutput('2025-02-26'));
  return us;
}

async function published(outcome: ReturnType<typeof runBundle>): Promise<string> {
  const result = await outcome;
  if (result.published === null) {
    throw new Error(`nothing published: ${failedNames(result).join(', ')}`);
  }
  return result.published;
}

describe('records-bundle with executive actions', () => {
  it(
    'each scope has its part of executive_actions, its queues are copied and gate 12 passes',
    async () => {
      const us = await home();
      const version = await published(runBundle(bucket));
      const manifest = await readManifest(bucket, version);
      const parts = manifest.files.filter((file) => file.name === 'executive_actions');
      expect(parts.map((file) => [file.part, file.path, file.rows])).toEqual([
        ['LA', 'executive_actions/LA.ndjson.gz', 1],
        ['US', 'executive_actions/US.ndjson.gz', 2],
      ]);
      // The executive parts take their place in the load order: after every other revision 18
      // file and before the revision 19 files.
      const names = manifest.files.map((file) => file.name);
      const r18 = new Set<string>(RECORDS_FILES_R18);
      expect(names.filter((name) => r18.has(name)).at(-1)).toBe('executive_actions');
      expect(
        names.slice(names.lastIndexOf('executive_actions') + 1).every((name) => !r18.has(name)),
      ).toBe(true);
      expect(manifest.checks.find((check) => check.name === 'records_gate_12')).toEqual({
        name: 'records_gate_12',
        passed: true,
        detail: 'checked 3; failed 0',
      });
      expect(await bundleRows(bucket, version, 'executive_actions', 'US')).toEqual(
        us.rows.map((row) => ({ ...row })),
      );
      const la = await bundleRows(bucket, version, 'executive_actions', 'LA');
      expect(la.map((row) => row.kind)).toEqual(['agreement_287g']);
      expect(await keysUnder(bucket, `reports/records/${version}/queues/`)).toEqual([
        `reports/records/${version}/queues/executive-agencies-unmatched-LA.json`,
        `reports/records/${version}/queues/executive-agencies-unmatched-US.json`,
        `reports/records/${version}/queues/executive-holder-conflicts-LA.json`,
        `reports/records/${version}/queues/executive-holder-conflicts-US.json`,
        `reports/records/${version}/queues/executive-report-LA.json`,
        `reports/records/${version}/queues/executive-report-US.json`,
      ]);
      const promote = await bucket.getBytes(
        `reports/records/${version}/queues/executive-report-US.json`,
      );
      expect(JSON.parse(Buffer.from(promote ?? new Uint8Array()).toString('utf8'))).toEqual(
        us.report,
      );
    },
    CASE_MS,
  );

  it(
    'an unchanged part keeps its SHA-256 from the last bundle; a part read directly joins the nothing-new rule',
    async () => {
      await home();
      const first = await readManifest(bucket, await published(runBundle(bucket)));
      // Nothing new: the same inputs publish nothing.
      expect((await runBundle(bucket, { now: LATER })).published).toBeNull();
      // Louisiana's list changed: only its part changes.
      await writeExecutiveStage('LA', laOutput('2025-03-04'));
      const second = await readManifest(bucket, await published(runBundle(bucket, { now: LATER })));
      const shaOf = (manifest: typeof first, part: string) =>
        manifest.files.find((file) => file.name === 'executive_actions' && file.part === part)
          ?.sha256;
      expect(shaOf(second, 'US')).toBe(shaOf(first, 'US'));
      expect(shaOf(second, 'LA')).not.toBe(shaOf(first, 'LA'));
    },
    CASE_MS,
  );

  it(
    "gate 12 refuses a person whose officeholder rows do not cover the action's date",
    async () => {
      await home();
      const out = output('US', [draft({})]);
      const wrong = { ...out, rows: out.rows.map((row) => ({ ...row, person_key: PRESIDENT_1 })) };
      await writeUsWithExecutive(wrong);
      const outcome = await runBundle(bucket);
      expect(outcome.published).toBeNull();
      expect(failedNames(outcome)).toContain('records_gate_12');
      const gate = outcome.result.checks.find((check) => check.name === 'records_gate_12');
      expect(gate?.detail).toBe('checked 2; failed 1: exec:US:executive_order:14999: term');
    },
    CASE_MS,
  );
});
