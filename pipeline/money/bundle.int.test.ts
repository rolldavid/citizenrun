import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { join as joinPath } from 'node:path';
import { BUNDLE_SCHEMA_REVISION, STATE_LOBBYING_REVISION } from '@citizenrun/shared';
import {
  EqualTreatmentSchema,
  KindManifestSchema,
  KindPointerSchema,
  MONEY_FILE_FIRST_REVISION,
} from '@citizenrun/shared/kinds';
import type { MoneyKindFileName } from '@citizenrun/shared/kinds';
import { PromoteArtifactSchema } from '../bundle/promote-artifact.ts';
import { bucketKeys, equalTreatmentKey } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { loadRubricFilesSync } from '../lib/data-files-records.ts';
import { repoRoot } from '../lib/paths.ts';
import { StageFailedSchema } from '../lib/runner.ts';
import { greatestRubricVersion } from '../records/bundle-write.ts';
import { issueFamilyRows } from '../records/rubric.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import { LastBundleSchema, moneyBundleExitCode, runMoneyBundle } from './bundle.ts';
import type { MoneyBundleOutcome } from './bundle.ts';
import {
  LAST_VERSION,
  buildFiles,
  fixtureQueues,
  fixtureRows,
  fundingFiles,
  ndjsonGz,
  publishLastBundle,
  topicFiles,
  writeBundleInputs,
  writeStageOutput,
} from './bundle-testing.ts';
import {
  FIXTURE_AGREEMENT_QUEUE,
  FIXTURE_PERSON,
  FIXTURE_SPLIT,
  PUBLISHED_BOUNDS,
  committeeIndividuals,
  personCommittees,
  personIndividuals,
  writeCategoryInputs,
} from './bundle-categories-testing.ts';
import { rawContext } from './raw-testing.ts';
import {
  FIXTURE_ENTITY,
  conflictsFile,
  employerYearRow,
  officialRow,
  writeLobbyingOutput,
} from './__fixtures__/lobbying-state-bundle/zz-lobbying.ts';

const VERSION = '20261204T120000Z-money';
const dirs: string[] = [];

beforeEach(async () => {
  await resetStorage();
});

afterAll(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'money-bundle-'));
  dirs.push(dir);
  return dir;
}

async function keysOf(bucket: DataBucket, prefix = ''): Promise<string[]> {
  const keys: string[] = [];
  for await (const info of bucket.list(prefix)) keys.push(info.key);
  return keys.sort();
}

async function run(
  bucket: DataBucket,
  opts: { artifactDir?: string | null; files?: ReturnType<typeof fundingFiles> } = {},
): Promise<MoneyBundleOutcome> {
  return (await runWithLog(bucket, opts)).outcome;
}

/** The own-words fixture link's committee page, as the fake web serves it: the quote is gone. */
const QUOTE_HOST = 'fixture-conduit.example.test';

async function runWithLog(
  bucket: DataBucket,
  opts: { artifactDir?: string | null; files?: ReturnType<typeof fundingFiles> } = {},
): Promise<{ outcome: MoneyBundleOutcome; events: () => Record<string, unknown>[] }> {
  const { ctx, events } = await rawContext(bucket, new Map(), {
    other: (url) =>
      url.hostname === QUOTE_HOST
        ? {
            status: 200,
            headers: { 'content-type': 'text/html' },
            body: '<html><body><p>Fixture Conduit PAC news of the week.</p></body></html>',
          }
        : null,
  });
  const outcome = await runMoneyBundle(ctx, {
    exportsDir: null,
    artifactDir: opts.artifactDir ?? null,
    files: opts.files ?? fundingFiles(),
  });
  return { outcome, events };
}

async function bundleRows(
  bucket: DataBucket,
  version: string,
  name: string,
): Promise<Record<string, unknown>[]> {
  const bytes = await bucket.getBytes(bucketKeys.bundleFile(version, `${name}.ndjson.gz`));
  if (bytes === null) throw new Error(`no ${name}`);
  return gunzipSync(bytes)
    .toString('utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

const failedNames = (outcome: MoneyBundleOutcome) =>
  outcome.result.checks.filter((check) => !check.passed).map((check) => check.name);

describe('runMoneyBundle', () => {
  it('the same inputs twice give byte-identical files', async () => {
    const { bucket: a } = await getTestBucket('data');
    const { bucket: b } = await getTestBucket('target');
    await writeBundleInputs(a);
    await writeBundleInputs(b);
    expect((await run(a)).published).toBe(VERSION);
    expect((await run(b)).published).toBe(VERSION);
    const keys = [...(await keysOf(a, `bundles/${VERSION}/`)), equalTreatmentKey(VERSION)];
    expect(keys.length).toBe(19);
    expect([...(await keysOf(b, `bundles/${VERSION}/`)), equalTreatmentKey(VERSION)]).toEqual(keys);
    for (const key of keys) {
      expect(
        Buffer.from((await a.getBytes(key)) ?? []).equals(
          Buffer.from((await b.getBytes(key)) ?? []),
        ),
        key,
      ).toBe(true);
    }
  }, 60_000);

  const VARIANTS = [
    ['01', 'money_receipts'],
    ['02', 'money_receipts'],
    ['03', 'money_filers'],
    ['04', 'donor_entities'],
    ['05', 'money_receipts'],
    ['06', 'money_receipts'],
    ['07', 'money_receipts'],
    ['08', 'donor_entity_names'],
    ['09', 'donor_entities'],
    ['11', 'money_scopes'],
    ['12', 'money_person_cycles'],
    ['13', 'money_comparisons'],
  ] as const;

  it.each(VARIANTS)(
    'a fixture breaking gate %s stops the publish with that gate id',
    async (nn, file) => {
      const { bucket } = await getTestBucket('data');
      await writeBundleInputs(bucket, { files: { [file]: buildFiles({ nn, file })[file] ?? [] } });
      const outcome = await run(bucket);
      expect(outcome.published).toBeNull();
      expect(moneyBundleExitCode(outcome)).toBe(1);
      // A live flag with queued committees also fails the topic check; a listed committee that
      // becomes a platform also fails gate 10.
      const expected =
        nn === '11'
          ? ['topic_lines_queue_open', 'money_gate_11']
          : nn === '09'
            ? ['money_gate_09', 'money_gate_10']
            : [`money_gate_${nn}`];
      expect(failedNames(outcome)).toEqual(expected);
      expect(await keysOf(bucket, 'bundles/')).toEqual(['bundles/index/loader.json']);
    },
  );

  it("a bundle carries the two topic files in B-kind-manifest's order", async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket);
    const outcome = await run(bucket);
    expect(moneyBundleExitCode(outcome)).toBe(0);
    const manifest = await bucket.getJson(
      bucketKeys.bundleFile(VERSION, 'manifest.json'),
      KindManifestSchema,
    );
    expect(manifest?.schema_revision).toBe(BUNDLE_SCHEMA_REVISION);
    expect(manifest?.rubric_version).toBe(
      greatestRubricVersion(issueFamilyRows(loadRubricFilesSync(joinPath(repoRoot(), 'data')))),
    );
    expect(manifest?.rubric_version).toMatch(/^\d{4}\.\d+$/);
    expect(manifest?.checks.find((c) => c.name === 'money_gate_10')).toEqual({
      name: 'money_gate_10',
      passed: true,
      detail: 'checked 2 rows',
    });
    expect(manifest?.checks.map((c) => c.name)).toEqual([
      'topic_lines_queue_open',
      'topic_references',
      ...Array.from({ length: 15 }, (_, i) => `money_gate_${String(i + 1).padStart(2, '0')}`),
      'fec_reader_selftest',
      'personal_data',
    ]);
    expect(manifest?.checks.slice(0, 2)).toEqual([
      { name: 'topic_lines_queue_open', passed: true, detail: 'not live' },
      { name: 'topic_references', passed: true, detail: 'checked 21 rows' },
    ]);
    expect(manifest?.checks.every((c) => c.passed)).toBe(true);
    expect(await bundleRows(bucket, VERSION, 'entity_topic_links')).toHaveLength(2);
    expect(await bundleRows(bucket, VERSION, 'issue_money_lists')).toHaveLength(19);
    expect(manifest?.files.map((f) => f.name)).toEqual([
      'entity_groups',
      'donor_entities',
      'donor_entity_names',
      'entity_links',
      'money_scopes',
      'money_filers',
      'money_filings',
      'finance_filer_links',
      'money_receipts',
      'money_person_cycles',
      'money_comparisons',
      'entity_topic_links',
      'issue_money_lists',
      'label_changes',
      'override_resolutions',
      'record_report_resolutions',
    ]);
    expect(manifest?.reports_path).toBe(`reports/funding/${VERSION}/`);
    expect(manifest?.attribution_path).toBe(`bundles/${VERSION}/ATTRIBUTION.md`);
  });

  it("a 6% fall of a closed cycle's rows publishes with money_gate_14 passed and hold_expected true", async () => {
    const { bucket } = await getTestBucket('data');
    // 45 more rows in 2024 from fixture givers, each with its entity, filer and filing: 47 rows staged.
    const files = buildFiles();
    const facts = fixtureRows('pass', 'filing_facts');
    const template = (files.money_receipts as Record<string, unknown>[])[0] ?? {};
    const entityTemplate = (files.donor_entities as Record<string, unknown>[])[0] ?? {};
    const filerTemplate = (files.money_filers as Record<string, unknown>[])[0] ?? {};
    for (let i = 1; i <= 45; i += 1) {
      const id = `C999980${String(i).padStart(2, '0')}`;
      const fileNumber = 2_000_000 + i;
      files.donor_entities?.push({
        ...entityTemplate,
        source_key: `fec:${id}`,
        fec_committee_id: id,
        name_as_filed: `Fixture Giver PAC ${String(i)}`,
        display_name: null,
        display_name_on: null,
      });
      files.money_filers?.push({
        ...filerTemplate,
        source_key: `fec:${id}|2024`,
        entity_key: `fec:${id}`,
        line23_summary_cents: 50_000,
        line23_itemised_cents: 50_000,
        file_numbers: [fileNumber],
      });
      files.money_receipts?.push({
        ...template,
        source_key: `fec:2024:C99999201:${id}:direct`,
        entity_key: `fec:${id}`,
        committee_id: id,
        amount_net_cents: 50_000,
        gross_cents: 50_000,
        source_files: [fileNumber],
        source_url: `https://docquery.fec.gov/cgi-bin/forms/${id}/${String(fileNumber)}/`,
      });
      facts.push({ ...facts[3], fileNumber, filerCommitteeId: id });
    }
    await writeBundleInputs(bucket, { files: { ...files, filing_facts: facts } });
    const staged = (files.money_receipts as Record<string, unknown>[]).filter(
      (r) => r.cycle === 2024,
    );
    expect(staged.length).toBe(47);
    const extra = Array.from({ length: 3 }, (_, i) => ({
      ...staged[0],
      source_key: `fec:2024:C99999201:C9999809${String(i)}:direct`,
    }));
    await publishLastBundle(bucket, [...(files.money_receipts ?? []), ...extra]);
    const outcome = await run(bucket);
    expect(outcome.published).toBe(VERSION);
    const gate = outcome.result.checks.find((c) => c.name === 'money_gate_14');
    expect(gate?.passed).toBe(true);
    expect(JSON.parse(gate?.detail ?? '{}')).toEqual({
      hold_expected: true,
      cycles: [{ scope: 'federal', cycle: 2024, staged: 47, previous: 50, hold_expected: true }],
    });
  });

  it('the pointer is written after the manifest, and both parse with KindPointerSchema and KindManifestSchema at the bundle schema revision', async () => {
    const { bucket: inner } = await getTestBucket('data');
    await writeBundleInputs(inner);
    const writes: string[] = [];
    const bucket = new Proxy(inner, {
      get(target, prop, receiver) {
        const value = Reflect.get(target, prop, receiver) as unknown;
        if ((prop === 'putJson' || prop === 'putBytes') && typeof value === 'function') {
          return (key: string, ...rest: unknown[]) => {
            writes.push(key);
            return (value as (...args: unknown[]) => unknown).call(target, key, ...rest);
          };
        }
        return value;
      },
    });
    await run(bucket);
    const manifestKey = bucketKeys.bundleFile(VERSION, 'manifest.json');
    const bundleWrites = writes.filter((key) => key.startsWith('bundles/'));
    expect(bundleWrites.at(-2)).toBe(manifestKey);
    expect(bundleWrites.at(-1)).toBe('bundles/index/money.json');
    expect(writes.indexOf('pipeline-state/funding/last-bundle.json')).toBe(writes.length - 1);
    const manifest = KindManifestSchema.parse(
      JSON.parse(Buffer.from((await inner.getBytes(manifestKey)) ?? []).toString('utf8')),
    );
    expect(manifest.schema_revision).toBe(BUNDLE_SCHEMA_REVISION);
    expect(BUNDLE_SCHEMA_REVISION).toBe(38);
    // The files of a later revision are not written before the loader that reads them is live (D-702).
    const written = manifest.files.map((file) => file.name as MoneyKindFileName);
    expect(
      written.filter((name) => (MONEY_FILE_FIRST_REVISION[name] ?? 0) > BUNDLE_SCHEMA_REVISION),
    ).toEqual([]);
    // The money kind's state lobbying file is a revision this build writes and loads (DL-S26).
    expect(STATE_LOBBYING_REVISION).toBeLessThanOrEqual(BUNDLE_SCHEMA_REVISION);
    const pointer = KindPointerSchema.parse(
      JSON.parse(
        Buffer.from((await inner.getBytes('bundles/index/money.json')) ?? []).toString('utf8'),
      ),
    );
    expect(pointer).toMatchObject({ kind: 'money', version: VERSION, manifest: manifestKey });
  });

  it('no loader.json stops with loader_missing, and a loader one revision older stops with loader_too_old, and nothing is written under bundles/', async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket, { revision: null });
    const missing = await run(bucket);
    expect(failedNames(missing)).toEqual(['loader_missing']);
    expect(moneyBundleExitCode(missing)).toBe(1);
    expect(await keysOf(bucket, 'bundles/')).toEqual([]);
    await writeBundleInputs(bucket, { revision: BUNDLE_SCHEMA_REVISION - 1 });
    const old = await run(bucket);
    expect(failedNames(old)).toEqual(['loader_too_old']);
    expect(await keysOf(bucket, 'bundles/')).toEqual(['bundles/index/loader.json']);
    expect(await keysOf(bucket, 'reports/')).toEqual([]);
  });

  it('an fec_outage newer than the build output publishes nothing and exits 0', async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket, { fundingFinishedAt: '2026-12-03T10:00:00.000Z' });
    await bucket.putJson(
      bucketKeys.stageFailed('s07-money-bulk', 'US', 'outage-run'),
      {
        stage: 's07-money-bulk',
        state: 'US',
        run_id: 'outage-run',
        started_at: '2026-12-04T06:00:00.000Z',
        finished_at: '2026-12-04T06:01:00.000Z',
        error: null,
        checks: [{ name: 'fec_outage', passed: false, detail: '{"stale":true}' }],
      },
      StageFailedSchema,
    );
    const outcome = await run(bucket);
    expect(outcome.published).toBeNull();
    expect(moneyBundleExitCode(outcome)).toBe(0);
    expect(outcome.result.checks).toEqual([
      { name: 'bundle_skipped', passed: true, detail: 'fec_outage' },
    ]);
    expect(await keysOf(bucket, 'bundles/')).toEqual(['bundles/index/loader.json']);
  });

  it('a second run over the same build output publishes nothing and exits 0', async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket);
    expect((await run(bucket)).published).toBe(VERSION);
    const again = await run(bucket);
    expect(again.published).toBeNull();
    expect(again.result.checks).toEqual([
      { name: 'bundle_skipped', passed: true, detail: 'nothing_new' },
    ]);
  });

  it('the reports and queues are copied to reports/funding/<version>/ even when a gate fails', async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket, {
      files: { money_scopes: buildFiles({ nn: '11', file: 'money_scopes' }).money_scopes ?? [] },
    });
    const outcome = await run(bucket);
    expect(outcome.published).toBeNull();
    expect(await keysOf(bucket, 'reports/')).toEqual(
      [
        `reports/funding/${VERSION}/disputes.json`,
        `reports/funding/${VERSION}/filers-by-status.json`,
        `reports/funding/${VERSION}/queues/links.json`,
        ...TOPIC_QUEUE_KEYS(VERSION),
      ].sort(),
    );
    const report = JSON.parse(
      Buffer.from(
        (await bucket.getBytes(`reports/funding/${VERSION}/filers-by-status.json`)) ?? [],
      ).toString('utf8'),
    ) as unknown;
    expect(report).toEqual(fixtureRows('pass', 'report_filers_by_status')[0]);
  });

  it('money_filings holds exactly the cited file numbers, each with a report name for its code', async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket);
    await run(bucket);
    const filings = await bundleRows(bucket, VERSION, 'money_filings');
    expect(filings.map((f) => [f.file_number, f.report_code, f.report_name])).toEqual([
      [1000001, 'Q3', 'October quarterly'],
      [1000002, 'M10', 'October monthly'],
      [1000003, '24H', '24-hour'],
      [1000011, 'YE', 'Year end'],
      [1000012, 'YE', 'Year end'],
    ]);
  });

  it('ATTRIBUTION.md carries Federal Election Commission, the dataset lines and, when the API was used, openFEC API', async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket);
    await run(bucket);
    const text = Buffer.from(
      (await bucket.getBytes(bucketKeys.bundleFile(VERSION, 'ATTRIBUTION.md'))) ?? [],
    ).toString('utf8');
    expect(text).toContain('- Federal Election Commission');
    expect(text).toContain('(2026), edition 20261201T060000Z, downloaded 2026-12-01');
    expect(text).toContain('Raw electronic filings');
    expect(text).toContain('Electronic filing RSS feed');
    expect(text).toContain('Apache-2.0');
    expect(text).toContain('outside the data licence');
    expect(text).not.toContain('openFEC API');

    await resetStorage();
    const entities = buildFiles().donor_entities ?? [];
    const spender = entities.find(
      (e) => (e as { source_key: string }).source_key === 'fec:C99999103',
    ) as Record<string, unknown>;
    Object.assign(spender, {
      connected_org_name: 'Fixture Spender Organisation',
      connected_org_source: 'api',
    });
    await writeBundleInputs(bucket, { files: { donor_entities: entities } });
    expect((await run(bucket)).published).toBe(VERSION);
    const withApi = Buffer.from(
      (await bucket.getBytes(bucketKeys.bundleFile(VERSION, 'ATTRIBUTION.md'))) ?? [],
    ).toString('utf8');
    expect(withApi).toContain('- openFEC API');
    expect(withApi).toContain('openFEC API, filings');
  });

  it('a personal-data pattern in a committee name fails personal_data naming the key and field only', async () => {
    const { bucket } = await getTestBucket('data');
    const entities = buildFiles().donor_entities ?? [];
    const giver = entities.find(
      (e) => (e as { source_key: string }).source_key === 'fec:C99999101',
    ) as Record<string, unknown>;
    giver.name_as_filed = 'Fixture Action PAC 100 Main Street';
    await writeBundleInputs(bucket, { files: { donor_entities: entities } });
    const outcome = await run(bucket);
    expect(outcome.published).toBeNull();
    const check = outcome.result.checks.find((c) => c.name === 'personal_data');
    expect(check?.passed).toBe(false);
    expect(check?.detail).toContain('donor_entities fec:C99999101 name_as_filed');
    expect(JSON.stringify(outcome)).not.toContain('Main Street');
  });

  it("label changes: a new display name writes an entity_display_name row and the previous bundle's rows are carried forward", async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket);
    await publishLastBundle(bucket);
    expect((await run(bucket)).published).toBe(VERSION);
    // The last bundle has no topic file, so the two listed links are logged too (their own test below).
    const changes = (await bundleRows(bucket, VERSION, 'label_changes')).filter(
      (c) => c.subject_type !== 'entity_topic_link',
    );
    // Sorted by source_key in byte order: the new row, then the carried one.
    expect(changes).toEqual([
      {
        source_key: 'entity_display_name|fec:C99999101|2026-12-04|1',
        subject_type: 'entity_display_name',
        subject_key: 'fec:C99999101',
        measure_key: null,
        entity_key: 'fec:C99999101',
        issue_id: null,
        old_value: null,
        new_value: { display_name: 'Fixture Action PAC' },
        reason: 'source_correction',
        report_id: null,
        changed_on: '2026-12-04',
      },
      fixtureRows('last', 'label_changes')[0],
    ]);

    await resetStorage();
    await writeBundleInputs(bucket);
    await publishLastBundle(bucket);
    const reviewed = fundingFiles({
      displayNames: [
        { entity: 'fec:C99999101', display_name: 'Fixture Action PAC', decided_on: '2026-12-01' },
      ],
    });
    await run(bucket, { files: reviewed });
    const owner = await bundleRows(bucket, VERSION, 'label_changes');
    expect(owner[0]).toMatchObject({ subject_key: 'fec:C99999101', reason: 'owner_review' });
  });
});

const ISSUE_IDS_IN_ORDER = (fixtureQueues() as { issue_id: string }[]).map((q) => q.issue_id);
const TOPIC_QUEUE_KEYS = (version: string) =>
  ISSUE_IDS_IN_ORDER.map((id) => `reports/funding/${version}/queues/topics/${id}.json`);

/** The worker's exports of one test: report and override rows written as the worker writes them. */
async function writeTopicExports(
  bucket: DataBucket,
  opts: { reports?: Record<string, unknown>[]; overrides?: Record<string, unknown>[] },
): Promise<void> {
  if (opts.reports !== undefined) {
    await bucket.putBytes(
      'record-reports/2026-12-02/export-topics.ndjson.gz',
      ndjsonGz(opts.reports),
      'application/gzip',
    );
  }
  if (opts.overrides !== undefined) {
    await bucket.putBytes(
      'record-overrides/current.ndjson.gz',
      ndjsonGz(opts.overrides),
      'application/gzip',
    );
  }
}

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NAME_LINK = 'fec:C99999101|climate';
const OWN_LINK = 'fec:C99999102|healthcare';

function topicOverride(n: number, targetKey: string, reportId: string | null) {
  return {
    override_id: uid(n),
    target_type: 'entity_topic_link',
    target_key: targetKey,
    value: { target_type: 'entity_topic_link', action: 'withdraw' },
    source_url: null,
    created_at: '2026-12-01T10:00:00.000Z',
    report_id: reportId,
  };
}

describe('the topic tables (rule P)', () => {
  it('topic_lines_live true with one queued committee refuses to publish', async () => {
    const { bucket } = await getTestBucket('data');
    const lists = fixtureRows('closed', 'issue_money_lists').map((l) =>
      l.issue_id === 'transit' ? { ...l, queued_count: 1 } : l,
    );
    await writeBundleInputs(bucket, {
      files: {
        money_scopes: buildFiles({ nn: '11', file: 'money_scopes' }).money_scopes ?? [],
        issue_money_lists: lists,
      },
    });
    await publishLastBundle(bucket);
    const outcome = await run(bucket);
    expect(failedNames(outcome)).toEqual(['topic_lines_queue_open', 'money_gate_11']);
    expect(outcome.result.checks[0]).toEqual({
      name: 'topic_lines_queue_open',
      passed: false,
      detail: 'transit: queued 1',
    });
    expect(moneyBundleExitCode(outcome)).toBe(1);
    expect(outcome.published).toBeNull();
    expect(await keysOf(bucket, `bundles/${VERSION}/`)).toEqual([]);
    expect(await bucket.getJson('bundles/index/money.json', KindPointerSchema)).toMatchObject({
      version: LAST_VERSION,
    });
    expect(await bucket.getBytes(equalTreatmentKey(VERSION))).toBeNull();
  });

  it('topic_lines_live true with every queue closed publishes', async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket, {
      files: {
        money_scopes: buildFiles({ nn: '11', file: 'money_scopes' }).money_scopes ?? [],
        issue_money_lists: fixtureRows('closed', 'issue_money_lists'),
      },
    });
    const outcome = await run(bucket);
    expect(outcome.published).toBe(VERSION);
    const checks = outcome.result.checks.filter((c) =>
      ['topic_lines_queue_open', 'money_gate_11'].includes(c.name),
    );
    expect(checks).toEqual([
      { name: 'topic_lines_queue_open', passed: true, detail: 'every queue closed' },
      { name: 'money_gate_11', passed: true, detail: 'checked 1 rows' },
    ]);
  });

  it("equal treatment is published as aggregates and the owner's copy stays private", async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket);
    const dir = await tempDir();
    const { outcome, events } = await runWithLog(bucket, { artifactDir: dir });
    expect(outcome.published).toBe(VERSION);
    const lists = await bundleRows(bucket, VERSION, 'issue_money_lists');
    for (const list of lists) {
      EqualTreatmentSchema.parse(list.equal_treatment);
    }
    // The listed Action PAC gave $2,500 directly to the covered campaign of bioguide:Z000001 in
    // 2026, whose party no stage output gives; the own-words committee's rows are earmarked
    // $6,000 to the same campaign, so the person is named under both issues, once each.
    expect(lists.find((l) => l.issue_id === 'climate')?.equal_treatment).toEqual({
      committees_listed: 1,
      people_named: { none: 1 },
      as_of: '2026-12-04',
    });
    expect(lists.find((l) => l.issue_id === 'transit')?.equal_treatment).toEqual({
      committees_listed: 0,
      people_named: {},
      as_of: '2026-12-04',
    });
    const key = equalTreatmentKey(VERSION);
    expect(key).toBe(`funding-private/equal-treatment/${VERSION}.json`);
    const copy = JSON.parse(Buffer.from((await bucket.getBytes(key)) ?? []).toString('utf8')) as {
      issues: { issue_id: string; committees: { name_as_filed: string }[] }[];
    };
    expect(copy.issues.map((i) => i.issue_id)).toEqual(ISSUE_IDS_IN_ORDER);
    const names = copy.issues.flatMap((i) => i.committees.map((c) => c.name_as_filed));
    expect(names.sort()).toEqual(['Fixture Action PAC', 'Fixture Conduit PAC']);
    const copyBytes = Buffer.from((await bucket.getBytes(key)) ?? []);
    for (const prefix of [`bundles/${VERSION}/`, `reports/funding/${VERSION}/`]) {
      for (const other of await keysOf(bucket, prefix)) {
        const bytes = Buffer.from((await bucket.getBytes(other)) ?? []);
        expect(bytes.equals(copyBytes), other).toBe(false);
        expect(bytes.toString('utf8'), other).not.toContain('"by_party"');
      }
    }
    const artifactFiles = await readdir(dir, { recursive: true });
    expect(artifactFiles.some((f) => f.includes('funding-private'))).toBe(false);
    expect(artifactFiles.some((f) => f.includes('equal-treatment'))).toBe(false);
    const logged = JSON.stringify(events());
    for (const name of names) expect(logged).not.toContain(name);
    expect(logged).not.toContain('funding-private');
    expect(events().filter((e) => e.event === 'money.equal_treatment_written')).toEqual([
      expect.objectContaining({ version: VERSION, committees: 2 }),
    ]);
  });

  it('a withdraw override withdraws the link and logs a dispute change', async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket);
    await publishLastBundle(bucket, undefined, { topicLinks: true });
    await writeTopicExports(bucket, { overrides: [topicOverride(601, NAME_LINK, uid(61))] });
    const outcome = await run(bucket);
    expect(outcome.published).toBe(VERSION);
    const links = await bundleRows(bucket, VERSION, 'entity_topic_links');
    expect(links.find((l) => l.source_key === NAME_LINK)).toMatchObject({
      status: 'withdrawn',
      basis: 'name',
      term: 'ACTION',
    });
    const changes = await bundleRows(bucket, VERSION, 'label_changes');
    expect(changes.find((c) => c.subject_key === NAME_LINK)).toEqual({
      source_key: `entity_topic_link|${NAME_LINK}|2026-12-04|1`,
      subject_type: 'entity_topic_link',
      subject_key: NAME_LINK,
      measure_key: null,
      entity_key: 'fec:C99999101',
      issue_id: 'climate',
      old_value: { issue_id: 'climate', status: 'listed', basis: 'name' },
      new_value: { issue_id: 'climate', status: 'withdrawn', basis: 'name' },
      reason: 'dispute_upheld',
      report_id: uid(61),
      changed_on: '2026-12-04',
    });
    const lists = await bundleRows(bucket, VERSION, 'issue_money_lists');
    expect(lists.find((l) => l.issue_id === 'climate')).toMatchObject({
      listed_count: 0,
      equal_treatment: { committees_listed: 0, people_named: {}, as_of: '2026-12-04' },
    });
  });

  it('earlier label changes are carried forward', async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket);
    await publishLastBundle(bucket, undefined, { topicLinks: true });
    expect((await run(bucket)).published).toBe(VERSION);
    const changes = await bundleRows(bucket, VERSION, 'label_changes');
    const carried = fixtureRows('last', 'label_changes');
    for (const row of carried) {
      expect(JSON.stringify(changes.find((c) => c.source_key === row.source_key))).toBe(
        JSON.stringify(row),
      );
    }
    // The last bundle listed the name link; the own-words link is new.
    expect(changes.filter((c) => c.subject_type === 'entity_topic_link')).toEqual([
      expect.objectContaining({
        subject_key: OWN_LINK,
        old_value: null,
        new_value: { issue_id: 'healthcare', status: 'listed', basis: 'own_statement' },
        reason: 'owner_review',
        report_id: null,
      }),
    ]);
    expect(changes).toHaveLength(carried.length + 2);
  });

  it('topic queues are published even when a gate fails', async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket, {
      files: { entity_topic_links: topicFiles({ links: 'gate-10' }).entity_topic_links ?? [] },
    });
    const outcome = await run(bucket);
    expect(failedNames(outcome)).toEqual(['money_gate_10']);
    expect(outcome.published).toBeNull();
    const keys = await keysOf(bucket, `reports/funding/${VERSION}/queues/topics/`);
    expect(keys).toEqual([...TOPIC_QUEUE_KEYS(VERSION)].sort());
    const queues = fixtureQueues() as { issue_id: string }[];
    for (const queue of queues) {
      const bytes = await bucket.getBytes(
        `reports/funding/${VERSION}/queues/topics/${queue.issue_id}.json`,
      );
      expect(JSON.parse(Buffer.from(bytes ?? []).toString('utf8'))).toEqual(queue);
    }
    expect(await keysOf(bucket, `bundles/${VERSION}/`)).toEqual([]);
  });

  it('a build output without the topic files stops the run', async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket, { withoutTopics: true });
    const outcome = await run(bucket);
    expect(failedNames(outcome)).toEqual(['input_missing:topics']);
    expect(moneyBundleExitCode(outcome)).toBe(1);
    expect(await keysOf(bucket, 'bundles/')).toEqual(['bundles/index/loader.json']);
    expect(await keysOf(bucket, 'reports/')).toEqual([]);
    expect(await keysOf(bucket, 'funding-private/')).toEqual([]);
  });

  it('a dangling topic link fails topic_references', async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket, {
      files: { entity_topic_links: topicFiles({ links: 'refs' }).entity_topic_links ?? [] },
    });
    const outcome = await run(bucket);
    expect(failedNames(outcome)).toEqual(['topic_references']);
    expect(outcome.result.checks[1]?.detail).toContain('fec:C99999199|healthcare');
    expect(outcome.published).toBeNull();
    expect(await keysOf(bucket, `bundles/${VERSION}/`)).toEqual([]);
  });

  it('an entity_topic_link report is checked and resolved in the money bundle', async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket);
    await writeTopicExports(bucket, {
      reports: [
        {
          report_id: uid(71),
          target_type: 'entity_topic_link',
          target_key: OWN_LINK,
          measure_key: null,
          reason: 'wrong_placement',
          source_url: `https://${QUOTE_HOST}/about`,
          created_at: '2026-12-02T09:00:00.000Z',
        },
      ],
    });
    const outcome = await run(bucket);
    expect(outcome.published).toBe(VERSION);
    expect(await bundleRows(bucket, VERSION, 'record_report_resolutions')).toEqual([
      {
        source_key: uid(71),
        report_id: uid(71),
        target_key: OWN_LINK,
        source_check: 'source_differs',
        official_value: null,
        result: 'not_supported',
        checked_at: '2026-12-04T12:00:00.000Z',
      },
    ]);
  });

  it('a topic override resolves repository through a dated topics entry', async () => {
    const decided = (decidedOn: string) =>
      fundingFiles({
        topics: new Map([
          [
            'healthcare',
            {
              issue: 'healthcare' as const,
              decisions: [
                {
                  entity: 'fec:C99999102',
                  status: 'listed' as const,
                  basis: 'own_statement' as const,
                  term: null,
                  quote: 'Fixture Conduit PAC works for lower fixture clinic costs.',
                  quote_url: `https://${QUOTE_HOST}/about`,
                  read_on: '2026-11-18',
                  saved_copy_sha256:
                    '3f2a6c1d9e8b7a6f5e4d3c2b1a0f9e8d7c6b5a4f3e2d1c0b9a8f7e6d5c4b3a29',
                  connected_org: null,
                  decided_on: decidedOn,
                },
              ],
            },
          ],
        ]),
      });
    const { bucket } = await getTestBucket('data');
    for (const [files, source] of [
      [decided('2026-12-02'), 'repository'],
      [decided('2026-11-20'), 'bucket'],
      [fundingFiles(), 'bucket'],
    ] as const) {
      await resetStorage();
      await writeBundleInputs(bucket);
      await writeTopicExports(bucket, { overrides: [topicOverride(602, OWN_LINK, null)] });
      expect((await run(bucket, { files })).published).toBe(VERSION);
      expect(await bundleRows(bucket, VERSION, 'override_resolutions')).toEqual([
        {
          source_key: uid(602),
          override_id: uid(602),
          target_type: 'entity_topic_link',
          target_key: OWN_LINK,
          source: source,
        },
      ]);
    }
  }, 60_000);
});

describe('the promotion artifact', () => {
  async function totals(bucket: DataBucket): Promise<void> {
    await bucket.putBytes(
      'ai-ledger/2026-12/pipeline-total.json',
      Buffer.from(
        JSON.stringify({
          month: '2026-12',
          settled_micro_usd: 1,
          reserved_micro_usd: 0,
          updated_at: '2026-12-04T11:00:00.000Z',
        }),
      ),
      'application/json',
    );
  }

  async function filesUnder(dir: string): Promise<string[]> {
    const entries = await readdir(dir, { recursive: true });
    const out: string[] = [];
    for (const entry of entries) {
      if ((await stat(join(dir, entry))).isFile()) out.push(entry.split('\\').join('/'));
    }
    return out.sort();
  }

  it('with artifactDir, a published bundle writes promote.json last, as kind money, complete, listing exactly the bundle folder and the month totals present, each matching its SHA-256 and length', async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket);
    await totals(bucket);
    const dir = await tempDir();
    const outcome = await run(bucket, { artifactDir: dir });
    expect(moneyBundleExitCode(outcome)).toBe(0);
    const artifact = PromoteArtifactSchema.parse(
      JSON.parse(await readFile(join(dir, 'promote.json'), 'utf8')),
    );
    expect(artifact).toMatchObject({
      format: 'citizenrun-promote',
      kind: 'money',
      version: VERSION,
      complete: true,
    });
    const folder = await keysOf(bucket, `bundles/${VERSION}/`);
    expect(artifact.files.map((f) => f.key)).toEqual([
      'ai-ledger/2026-12/pipeline-total.json',
      ...folder,
    ]);
    expect(await filesUnder(dir)).toEqual(
      [...artifact.files.map((f) => f.key), 'promote.json'].sort(),
    );
    for (const file of artifact.files) {
      const bytes = await readFile(join(dir, file.key));
      expect(bytes.byteLength).toBe(file.bytes);
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(file.sha256);
    }
    const promoteTime = (await stat(join(dir, 'promote.json'))).mtimeMs;
    for (const file of artifact.files) {
      expect((await stat(join(dir, file.key))).mtimeMs).toBeLessThanOrEqual(promoteTime);
    }
    expect(
      await bucket.getJson('pipeline-state/funding/last-bundle.json', LastBundleSchema),
    ).toMatchObject({ version: VERSION });
  });

  it('the artifact holds no key under raw/, funding-private/, notices-private/, pipeline-state/, reports/, record-reports/, record-overrides/ or bundles/index/', async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket);
    for (const key of [
      'raw/fec-filings/C99999101/1000001.fec',
      'funding-private/txn/2026/C99999201/C99999102.ndjson.gz',
      'notices-private/committee_listed/20261204T000000Z.ndjson.gz',
      'pipeline-state/funding/conduits.json',
      'reports/funding/20261127T120000Z-money/filers-by-status.json',
      'record-reports/2026-12-01/export-1.ndjson.gz',
      'record-overrides/current.ndjson.gz',
    ]) {
      await bucket.putBytes(key, Buffer.from('x'), 'application/octet-stream');
    }
    const dir = await tempDir();
    await run(bucket, { artifactDir: dir });
    const artifact = PromoteArtifactSchema.parse(
      JSON.parse(await readFile(join(dir, 'promote.json'), 'utf8')),
    );
    expect(artifact.files.length).toBeGreaterThan(0);
    for (const file of artifact.files) {
      expect(file.key.startsWith(`bundles/${VERSION}/`), file.key).toBe(true);
    }
    for (const prefix of [
      'raw',
      'funding-private',
      'notices-private',
      'pipeline-state',
      'reports',
      'record-reports',
      'record-overrides',
    ]) {
      expect((await readdir(dir)).includes(prefix), prefix).toBe(false);
    }
    expect((await filesUnder(dir)).some((f) => f.startsWith('bundles/index/'))).toBe(false);
  });

  it('a run that publishes nothing (a failed gate; nothing new) writes no promote.json', async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket, {
      files: { money_scopes: buildFiles({ nn: '11', file: 'money_scopes' }).money_scopes ?? [] },
    });
    const refusedDir = await tempDir();
    await run(bucket, { artifactDir: refusedDir });
    expect(await readdir(refusedDir)).toEqual([]);

    await resetStorage();
    await writeBundleInputs(bucket);
    expect((await run(bucket, { artifactDir: await tempDir() })).published).toBe(VERSION);
    const skippedDir = await tempDir();
    const skipped = await run(bucket, { artifactDir: skippedDir });
    expect(skipped.published).toBeNull();
    expect(await readdir(skippedDir)).toEqual([]);
  }, 60_000);

  it('a failed artifact write exits 1 with the manifest and pointer published and last-bundle.json unchanged, and the next run publishes again', async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket);
    const base = await tempDir();
    const file = join(base, 'a-file');
    await writeFile(file, 'not a folder');
    const failed = await run(bucket, { artifactDir: join(file, 'artifact') });
    expect(failed.published).toBe(VERSION);
    expect(moneyBundleExitCode(failed)).toBe(1);
    expect(failedNames(failed)).toEqual(['promotion_artifact']);
    expect(await bucket.head(bucketKeys.bundleFile(VERSION, 'manifest.json'))).not.toBeNull();
    expect(await bucket.getJson('bundles/index/money.json', KindPointerSchema)).toMatchObject({
      version: VERSION,
    });
    expect(await bucket.getBytes('pipeline-state/funding/last-bundle.json')).toBeNull();

    const dir = await tempDir();
    const next = await run(bucket, { artifactDir: dir });
    expect(next.published).toBe('20261204T120001Z-money');
    expect(moneyBundleExitCode(next)).toBe(0);
    const artifact = PromoteArtifactSchema.parse(
      JSON.parse(await readFile(join(dir, 'promote.json'), 'utf8')),
    );
    expect(artifact.version).toBe('20261204T120001Z-money');
  });

  it('without artifactDir no artifact is written', async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket);
    const dir = await tempDir();
    expect((await run(bucket)).published).toBe(VERSION);
    expect(await readdir(dir)).toEqual([]);
    expect(
      await bucket.getJson('pipeline-state/funding/last-bundle.json', LastBundleSchema),
    ).toMatchObject({ version: VERSION });
  });
});

describe('the build inputs', () => {
  it('a missing s07-funding output stops with input:s07-funding', async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket);
    await writeStageOutput(bucket, 's07-funding', { donor_entities: [] });
    const outcome = await run(bucket);
    expect(failedNames(outcome)).toEqual(['input:s07-funding']);
  });

  it('platform-totals.json and queues/lda-registrants.json are copied to reports/funding/<version>/ even when a gate fails', async () => {
    const { bucket } = await getTestBucket('data');
    const platformTotalsReport = {
      version: 1,
      conduits_output: '2026-12-04T09:00:00.000Z',
      totals: [
        {
          campaign_committee_id: 'C99999201',
          platform_committee_id: 'C99999801',
          cycle: 2026,
          status: 'small',
          cents: null,
          rows: null,
          matched_rows: null,
          matched_cents: null,
        },
      ],
    };
    const registrantsQueue = {
      version: 1,
      generated_at: '2026-12-04T10:00:00.000Z',
      items: [],
    };
    await writeBundleInputs(bucket, {
      files: {
        money_scopes: buildFiles({ nn: '11', file: 'money_scopes' }).money_scopes ?? [],
        report_platform_totals: [platformTotalsReport],
        queue_lda_registrants: [registrantsQueue],
      },
    });
    const outcome = await run(bucket);
    expect(outcome.published).toBeNull();
    expect(
      JSON.parse(
        Buffer.from(
          (await bucket.getBytes(`reports/funding/${VERSION}/platform-totals.json`)) ?? [],
        ).toString('utf8'),
      ),
    ).toEqual(platformTotalsReport);
    expect(
      JSON.parse(
        Buffer.from(
          (await bucket.getBytes(`reports/funding/${VERSION}/queues/lda-registrants.json`)) ?? [],
        ).toString('utf8'),
      ),
    ).toEqual(registrantsQueue);
  });

  it('house-lda is not listed and the LDA statement is absent when the build did not read it', async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket);
    const outcome = await run(bucket);
    expect(outcome.published).toBe(VERSION);
    const manifest = await bucket.getJson(
      bucketKeys.bundleFile(VERSION, 'manifest.json'),
      KindManifestSchema,
    );
    expect(manifest?.datasets['house-lda']).toBeUndefined();
    const attribution = Buffer.from(
      (await bucket.getBytes(bucketKeys.bundleFile(VERSION, 'ATTRIBUTION.md'))) ?? [],
    ).toString('utf8');
    expect(attribution).not.toContain('Senate Office of Public Records cannot vouch');
    expect(attribution).not.toContain('House Clerk lobbying');
  });
});

describe('the state lobbying rows', () => {
  const NEXT = '20261204T120001Z-money';

  it("two states' lobbying outputs give one bundle file with both states' rows", async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket);
    const wa = await writeLobbyingOutput(bucket, 'WA', [
      employerYearRow('WA', 1),
      officialRow('WA', 2),
    ]);
    const ny = await writeLobbyingOutput(bucket, 'NY', [employerYearRow('NY', 3)]);
    const outcome = await run(bucket);
    expect(failedNames(outcome)).toEqual([]);
    expect(outcome.published).toBe(VERSION);
    const rows = await bundleRows(bucket, VERSION, 'state_lobbying_rows');
    expect(rows.map((row) => row.source_key)).toEqual([
      'lobby:NY:zz-fixture-employers:3-2025',
      'lobby:WA:zz-fixture-employers:1-2025',
      'lobby:WA:zz-fixture-officials:2',
    ]);
    expect(rows[1]).toEqual(employerYearRow('WA', 1));
    const manifest = await bucket.getJson(
      bucketKeys.bundleFile(VERSION, 'manifest.json'),
      KindManifestSchema,
    );
    const names = manifest?.files.map((f) => f.name) ?? [];
    expect(names.indexOf('state_lobbying_rows')).toBe(names.indexOf('issue_money_lists') + 1);
    expect(names.indexOf('label_changes')).toBe(names.indexOf('state_lobbying_rows') + 1);
    expect(manifest?.files.find((f) => f.name === 'state_lobbying_rows')?.rows).toBe(3);
    expect(manifest?.checks.find((c) => c.name === 'money_gate_15')).toEqual({
      name: 'money_gate_15',
      passed: true,
      detail: 'checked 3 rows',
    });
    expect(Object.keys(manifest?.datasets ?? {})).toEqual(
      expect.arrayContaining(['wa-pdc-lobby-employers', 'ny-lobby-bimonthly']),
    );
    const attribution = Buffer.from(
      (await bucket.getBytes(bucketKeys.bundleFile(VERSION, 'ATTRIBUTION.md'))) ?? [],
    ).toString('utf8');
    expect(attribution).toContain('https://example.org/zz-lobbying/WA/employers');
    // Each state's conflicts file is copied beside the funding reports.
    for (const state of ['WA', 'NY']) {
      expect(
        JSON.parse(
          Buffer.from(
            (await bucket.getBytes(
              `reports/funding/${VERSION}/lobbying-conflicts-${state}.json`,
            )) ?? [],
          ).toString('utf8'),
        ),
      ).toEqual(conflictsFile(state));
    }
    // The nothing-new rule counts each state's rows file among the inputs.
    const last = await bucket.getJson('pipeline-state/funding/last-bundle.json', LastBundleSchema);
    expect(last?.inputs.lobbying_wa).toBe(wa.files[0]?.sha256);
    expect(last?.inputs.lobbying_ny).toBe(ny.files[0]?.sha256);
    const same = await run(bucket);
    expect(same.published).toBeNull();
    expect(same.result.checks).toEqual([
      { name: 'bundle_skipped', passed: true, detail: 'nothing_new' },
    ]);
    // A state whose output changed is new, with the s07-funding output unchanged (the daily run).
    await writeLobbyingOutput(bucket, 'NY', [employerYearRow('NY', 3), employerYearRow('NY', 4)]);
    const changed = await run(bucket);
    expect(changed.published).toBe(NEXT);
    expect(await bundleRows(bucket, NEXT, 'state_lobbying_rows')).toHaveLength(4);
  }, 60_000);

  it('a state with no output adds nothing and the bundle still publishes', async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket);
    await writeLobbyingOutput(bucket, 'WA', [employerYearRow('WA', 1)]);
    // A failed run of another state leaves only its failure record: no output to read.
    await bucket.putBytes(
      'stage-out/s07-lobbying-state/NY/_failed-zz-run.json',
      Buffer.from('{}', 'utf8'),
      'application/json',
    );
    const outcome = await run(bucket);
    expect(outcome.published).toBe(VERSION);
    expect(
      (await bundleRows(bucket, VERSION, 'state_lobbying_rows')).map((row) => row.scope),
    ).toEqual(['WA']);
    expect(await bucket.head(`reports/funding/${VERSION}/lobbying-conflicts-NY.json`)).toBeNull();
  });

  it('with no lobbying output the bundle lists no lobbying file, until a bundle has listed one', async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket);
    expect((await run(bucket)).published).toBe(VERSION);
    const first = await bucket.getJson(
      bucketKeys.bundleFile(VERSION, 'manifest.json'),
      KindManifestSchema,
    );
    expect(first?.files.map((f) => f.name)).not.toContain('state_lobbying_rows');
    expect(first?.checks.find((c) => c.name === 'money_gate_15')).toEqual({
      name: 'money_gate_15',
      passed: true,
      detail: 'checked 0 rows',
    });
    // Once listed, a later bundle keeps the file, empty when no state has an output, so the
    // loader clears the table instead of leaving it as it was.
    await writeLobbyingOutput(bucket, 'WA', [employerYearRow('WA', 1)]);
    expect((await run(bucket)).published).toBe(NEXT);
    await bucket.delete([bucketKeys.stageMeta('s07-lobbying-state', 'WA')]);
    const third = await run(bucket);
    expect(third.published).toBe('20261204T120002Z-money');
    const manifest = await bucket.getJson(
      bucketKeys.bundleFile('20261204T120002Z-money', 'manifest.json'),
      KindManifestSchema,
    );
    expect(manifest?.files.find((f) => f.name === 'state_lobbying_rows')?.rows).toBe(0);
  }, 60_000);

  it('gate 15 stops the publish on a fixture row with an unresolved entity key', async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket);
    await writeLobbyingOutput(bucket, 'WA', [
      employerYearRow('WA', 1),
      employerYearRow('WA', 5, { entity_key: 'fec:C99999999' }),
    ]);
    const outcome = await run(bucket);
    expect(outcome.published).toBeNull();
    expect(moneyBundleExitCode(outcome)).toBe(1);
    expect(failedNames(outcome)).toEqual(['money_gate_15']);
    expect(outcome.result.checks.find((c) => c.name === 'money_gate_15')?.detail).toBe(
      '1 failing of 2: lobby:WA:zz-fixture-employers:5-2025 (entity_key names no donor_entities row of the bundle)',
    );
    expect(await keysOf(bucket, 'bundles/')).toEqual(['bundles/index/loader.json']);
    expect(FIXTURE_ENTITY).toBe('fec:C99999101');
  });

  it('gate 15 refuses a duplicate key, a personal string and a row that does not parse', async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket);
    await writeLobbyingOutput(bucket, 'WA', [
      employerYearRow('WA', 1),
      employerYearRow('WA', 1),
      officialRow('WA', 2, { amount_text: 'Write to fixture@example.org' }),
      officialRow('WA', 3, { person_key: null }),
    ]);
    const outcome = await run(bucket);
    expect(outcome.published).toBeNull();
    expect(failedNames(outcome)).toEqual(['money_gate_15']);
    const detail = outcome.result.checks.find((c) => c.name === 'money_gate_15')?.detail ?? '';
    expect(detail).toContain('3 failing of 4');
    expect(detail).toContain('lobby:WA:zz-fixture-employers:1-2025 (source_key is not unique)');
    expect(detail).toContain('lobby:WA:zz-fixture-officials:2 (a string field looks personal)');
    expect(detail).toContain('lobby:WA:zz-fixture-officials:3 (row does not parse)');
    expect(detail).not.toContain('fixture@example.org');
  });

  it('a lobbying output whose rows file does not match its _meta.json stops with input:s07-lobbying-state', async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket);
    await writeLobbyingOutput(bucket, 'WA', [employerYearRow('WA', 1)]);
    await bucket.putBytes(
      'stage-out/s07-lobbying-state/WA/state_lobbying_rows.ndjson.gz',
      ndjsonGz([employerYearRow('WA', 9)]),
      'application/gzip',
    );
    const outcome = await run(bucket);
    expect(outcome.published).toBeNull();
    expect(failedNames(outcome)).toEqual(['input:s07-lobbying-state']);
  });
});

describe('the donor categories', () => {
  const CATEGORY_KEYS = [
    `bundles/${VERSION}/donor_categories.ndjson.gz`,
    `bundles/${VERSION}/money_category_breakdowns.ndjson.gz`,
  ];

  it('a good build publishes both files and the split', async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket);
    const { scheme } = await writeCategoryInputs(bucket);
    const version = scheme[0]?.scheme_version ?? '';
    const outcome = await run(bucket);
    expect(failedNames(outcome)).toEqual([]);
    expect(outcome.published).toBe(VERSION);
    const keys = await keysOf(bucket, `bundles/${VERSION}/`);
    for (const key of CATEGORY_KEYS) expect(keys).toContain(key);
    const manifest = KindManifestSchema.parse(
      JSON.parse(
        Buffer.from((await bucket.getBytes(`bundles/${VERSION}/manifest.json`)) ?? []).toString(
          'utf8',
        ),
      ),
    );
    // In the kind's file order: the scheme before the breakdowns, after the topic lists.
    const names = manifest.files.map((file) => file.name);
    expect(names.indexOf('donor_categories')).toBeGreaterThan(names.indexOf('issue_money_lists'));
    expect(names.indexOf('money_category_breakdowns')).toBe(names.indexOf('donor_categories') + 1);
    expect(manifest.files.find((file) => file.name === 'donor_categories')?.rows).toBe(
      scheme.length,
    );
    const checks = Object.fromEntries(manifest.checks.map((check) => [check.name, check]));
    expect(checks['money_gate_16']).toEqual({
      name: 'money_gate_16',
      passed: true,
      detail: `checked ${String(scheme.length + 3)} rows`,
    });
    expect(checks['category_five_rule']?.passed).toBe(true);
    expect(checks['category_five_rule']?.detail).toContain('checked 2 federal rows');
    // The scheme in sort order; the breakdowns by source_key, as built.
    const categories = await bundleRows(bucket, VERSION, 'donor_categories');
    expect(categories.map((row) => row.code)).toEqual(scheme.map((row) => row.code));
    const breakdowns = await bundleRows(bucket, VERSION, 'money_category_breakdowns');
    expect(breakdowns).toEqual(
      [committeeIndividuals(version), personCommittees(version), personIndividuals(version)].sort(
        (a, b) => (a.source_key < b.source_key ? -1 : 1),
      ),
    );
    // The federal scope carries the split; the run's report is copied under categories/.
    const [scope] = await bundleRows(bucket, VERSION, 'money_scopes');
    expect(scope?.category_split).toEqual(FIXTURE_SPLIT);
    const report = await bucket.getBytes(
      `reports/funding/${VERSION}/categories/queue-category-agreement.json`,
    );
    expect(JSON.parse(Buffer.from(report ?? []).toString('utf8'))).toEqual(FIXTURE_AGREEMENT_QUEUE);
    // The partials stay private: no key of the bundle or its reports is under funding-private/.
    expect(await keysOf(bucket, 'funding-private/categories/partials/')).toHaveLength(2);
    expect(
      [...keys, ...(await keysOf(bucket, `reports/funding/${VERSION}/`))].some((key) =>
        key.includes('funding-private'),
      ),
    ).toBe(false);
  });

  it('a line resting on four contributors stops the publish', async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket);
    await writeCategoryInputs(bucket, { bounds: { ...PUBLISHED_BOUNDS, agriculture: 4 } });
    const outcome = await run(bucket);
    expect(outcome.published).toBeNull();
    expect(failedNames(outcome)).toEqual(['category_five_rule']);
    const detail =
      outcome.result.checks.find((check) => check.name === 'category_five_rule')?.detail ?? '';
    expect(detail).toContain('2 failing of 2');
    expect(detail).toContain('a line rests on fewer than five contributors');
    expect(detail).not.toContain(FIXTURE_PERSON);
    expect(await keysOf(bucket, 'bundles/')).toEqual(['bundles/index/loader.json']);
    // The reports are still copied, so the refusal can be read.
    expect(await keysOf(bucket, `reports/funding/${VERSION}/categories/`)).toEqual([
      `reports/funding/${VERSION}/categories/queue-category-agreement.json`,
    ]);
  });

  it('a withheld row with lines stops it', async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket);
    await writeCategoryInputs(bucket, {
      breakdowns: (version) => [
        personIndividuals(version, {
          withheld: 'few_contributors',
          base_cents: null,
          smaller_cents: null,
          smaller_includes_not_classified: false,
        }),
      ],
    });
    const outcome = await run(bucket);
    expect(outcome.published).toBeNull();
    expect(failedNames(outcome)).toEqual(['money_gate_16']);
    const detail =
      outcome.result.checks.find((check) => check.name === 'money_gate_16')?.detail ?? '';
    expect(detail).toContain('money_category_breakdowns:1 row does not parse');
    expect(await keysOf(bucket, 'bundles/')).toEqual(['bundles/index/loader.json']);
  });

  it('a changed breakdown file publishes again and an unchanged one publishes nothing', async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket);
    await writeCategoryInputs(bucket);
    expect((await run(bucket)).published).toBe(VERSION);
    const last = await bucket.getJson(
      bucketKeys.fundingStateKey('last-bundle.json'),
      LastBundleSchema,
    );
    expect(Object.keys(last?.inputs ?? {})).toEqual(
      expect.arrayContaining([
        's07-money-categories/US/donor_categories',
        's07-money-categories/US/money_category_breakdowns',
        's07-money-categories/US/category_split.json',
      ]),
    );
    const again = await run(bucket);
    expect(again.published).toBeNull();
    expect(again.result.checks).toEqual([
      { name: 'bundle_skipped', passed: true, detail: 'nothing_new' },
    ]);
    await writeCategoryInputs(bucket, {
      breakdowns: (version) => [personIndividuals(version)],
      runId: 'fixture-run-2',
    });
    const next = await run(bucket);
    expect(failedNames(next)).toEqual([]);
    expect(next.published).not.toBeNull();
    expect(
      await bundleRows(bucket, next.published ?? '', 'money_category_breakdowns'),
    ).toHaveLength(1);
  }, 60_000);

  it('a categories output whose breakdowns do not match its _meta.json stops with input:s07-money-categories', async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket);
    await writeCategoryInputs(bucket);
    await bucket.putBytes(
      'stage-out/s07-money-categories/US/money_category_breakdowns.ndjson.gz',
      ndjsonGz([]),
      'application/gzip',
    );
    const outcome = await run(bucket);
    expect(outcome.published).toBeNull();
    expect(failedNames(outcome)).toEqual(['input:s07-money-categories']);
  });
});

describe('the winners benchmark', () => {
  /** The passing set's person cycles, its first covered federal cycle given a total to be a winner. */
  function personCycles(): Record<string, unknown>[] {
    let given = false;
    return (buildFiles().money_person_cycles as Record<string, unknown>[]).map((row) => {
      if (given || row.scope !== 'federal' || row.coverage !== 'covered') {
        return row;
      }
      given = true;
      return { ...row, total_receipts_cents: 1_250_000 };
    });
  }

  /** The person cycles' covered federal cycles with a total, in source key order. */
  function coveredCycles(): Record<string, unknown>[] {
    return personCycles()
      .filter(
        (row) =>
          row.scope === 'federal' &&
          row.coverage === 'covered' &&
          typeof row.total_receipts_cents === 'number',
      )
      .sort((a, b) => (String(a.source_key) < String(b.source_key) ? -1 : 1));
  }

  function benchmark(
    winners: Record<string, unknown>[],
    overrides: Record<string, unknown> = {},
  ): Record<string, unknown> {
    const cycle = Number(winners[0]?.cycle ?? 2026);
    return {
      source_key: `federal|us-house|ZZ|${String(cycle)}`,
      scope: 'federal',
      office_type_id: 'us-house',
      state: 'ZZ',
      level: 'federal',
      cycles: [cycle],
      sample: winners.length,
      median_receipts_cents: null,
      group_level: 'state',
      winner_person_cycles: winners.map((row) => String(row.source_key)),
      checked_at: '2026-12-04T10:00:00.000Z',
      ...overrides,
    };
  }

  const REPORT = {
    version: 1,
    checked_at: '2026-12-04T10:00:00.000Z',
    counts: { rows: 1, groups_under_floor: 1, elections: 1, winner_unknown: 0, money_missing: 0 },
    groups: [],
    own_money_conflicts: [],
  };

  it('a build with benchmarks publishes the file before the label changes, money_gate_17 and the report', async () => {
    const { bucket } = await getTestBucket('data');
    const [winner] = coveredCycles();
    expect(winner).toBeDefined();
    await writeBundleInputs(bucket, {
      files: {
        money_person_cycles: personCycles(),
        money_win_benchmarks: [benchmark([winner ?? {}])],
        report_win_benchmarks: [REPORT],
      },
    });
    const outcome = await run(bucket);
    expect(failedNames(outcome)).toEqual([]);
    expect(outcome.published).toBe(VERSION);
    const manifest = KindManifestSchema.parse(
      JSON.parse(
        Buffer.from((await bucket.getBytes(`bundles/${VERSION}/manifest.json`)) ?? []).toString(
          'utf8',
        ),
      ),
    );
    const names = manifest.files.map((file) => file.name);
    expect(names.indexOf('money_win_benchmarks')).toBe(names.indexOf('label_changes') - 1);
    expect(manifest.checks.find((check) => check.name === 'money_gate_17')).toEqual({
      name: 'money_gate_17',
      passed: true,
      detail: 'checked 1 rows',
    });
    expect(await bundleRows(bucket, VERSION, 'money_win_benchmarks')).toEqual([
      benchmark([winner ?? {}]),
    ]);
    const report = await bucket.getBytes(`reports/funding/${VERSION}/win-benchmarks.json`);
    expect(JSON.parse(Buffer.from(report ?? []).toString('utf8'))).toEqual(REPORT);
  });

  it('a winner the bundle does not carry is dropped and the median recomputed', async () => {
    const { bucket } = await getTestBucket('data');
    const [winner] = coveredCycles();
    const gone = { ...winner, source_key: `${String(winner?.person_key)}|federal|2020` };
    const winners = [winner ?? {}, gone].sort((a, b) =>
      String(a.source_key) < String(b.source_key) ? -1 : 1,
    );
    await writeBundleInputs(bucket, {
      files: { money_person_cycles: personCycles(), money_win_benchmarks: [benchmark(winners)] },
    });
    const outcome = await run(bucket);
    expect(failedNames(outcome)).toEqual([]);
    const [published] = await bundleRows(bucket, VERSION, 'money_win_benchmarks');
    expect(published).toMatchObject({
      sample: 1,
      median_receipts_cents: null,
      winner_person_cycles: [String(winner?.source_key)],
    });
  });

  it('a row that does not parse stops the publish with money_gate_17', async () => {
    const { bucket } = await getTestBucket('data');
    const [winner] = coveredCycles();
    await writeBundleInputs(bucket, {
      files: {
        money_person_cycles: personCycles(),
        money_win_benchmarks: [benchmark([winner ?? {}], { group_level: 'national' })],
      },
    });
    const outcome = await run(bucket);
    expect(outcome.published).toBeNull();
    expect(failedNames(outcome)).toEqual(['money_gate_17']);
    const detail = outcome.result.checks.find((check) => check.name === 'money_gate_17')?.detail;
    expect(detail).toContain('row does not parse');
  });

  it('a build without benchmarks lists no benchmark file and runs no money_gate_17', async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket);
    const outcome = await run(bucket);
    expect(outcome.published).toBe(VERSION);
    expect(outcome.result.checks.some((check) => check.name === 'money_gate_17')).toBe(false);
    expect(await keysOf(bucket, `bundles/${VERSION}/money_win_benchmarks`)).toEqual([]);
  });

  it('skips categoryChecks when an earlier cheap gate fails', async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket, {
      files: {
        money_receipts: buildFiles({ nn: '01', file: 'money_receipts' })['money_receipts'] ?? [],
      },
    });
    await writeCategoryInputs(bucket);
    const { outcome, events } = await runWithLog(bucket);
    expect(outcome.published).toBeNull();
    expect(failedNames(outcome)).toContain('money_gate_01');
    const checkNames = outcome.result.checks.map((check) => check.name);
    expect(checkNames).not.toContain('money_gate_16');
    expect(checkNames).not.toContain('category_five_rule');
    expect(events().some((line) => line['event'] === 'categories.federal_cells')).toBe(false);
  });
});
