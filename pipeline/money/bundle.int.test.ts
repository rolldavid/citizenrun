import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { BUNDLE_SCHEMA_REVISION } from '@citizenrun/shared';
import { KindManifestSchema, KindPointerSchema } from '@citizenrun/shared/kinds';
import { PromoteArtifactSchema } from '../bundle/promote-artifact.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { StageFailedSchema } from '../lib/runner.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import { LastBundleSchema, moneyBundleExitCode, runMoneyBundle } from './bundle.ts';
import type { MoneyBundleOutcome } from './bundle.ts';
import {
  buildFiles,
  fixtureRows,
  fundingFiles,
  publishLastBundle,
  writeBundleInputs,
  writeStageOutput,
} from './bundle-testing.ts';
import { rawContext } from './raw-testing.ts';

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
  const { ctx } = await rawContext(bucket, new Map());
  return runMoneyBundle(ctx, {
    exportsDir: null,
    artifactDir: opts.artifactDir ?? null,
    files: opts.files ?? fundingFiles(),
  });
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
    const keys = await keysOf(a, `bundles/${VERSION}/`);
    expect(keys.length).toBe(16);
    expect(await keysOf(b, `bundles/${VERSION}/`)).toEqual(keys);
    for (const key of keys) {
      expect(
        Buffer.from((await a.getBytes(key)) ?? []).equals(
          Buffer.from((await b.getBytes(key)) ?? []),
        ),
        key,
      ).toBe(true);
    }
  });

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
      expect(failedNames(outcome)).toEqual([`money_gate_${nn}`]);
      expect(await keysOf(bucket, 'bundles/')).toEqual(['bundles/index/loader.json']);
    },
  );

  it('the passing fixture records money_gate_10 passed with its revision 6 detail, and every check of the manifest', async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket);
    const outcome = await run(bucket);
    expect(moneyBundleExitCode(outcome)).toBe(0);
    const manifest = await bucket.getJson(
      bucketKeys.bundleFile(VERSION, 'manifest.json'),
      KindManifestSchema,
    );
    expect(manifest?.checks.find((c) => c.name === 'money_gate_10')).toEqual({
      name: 'money_gate_10',
      passed: true,
      detail: 'no entity_topic_links file at revision 6',
    });
    expect(manifest?.checks.map((c) => c.name)).toEqual([
      ...Array.from({ length: 14 }, (_, i) => `money_gate_${String(i + 1).padStart(2, '0')}`),
      'fec_reader_selftest',
      'personal_data',
    ]);
    expect(manifest?.checks.every((c) => c.passed)).toBe(true);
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
    expect(BUNDLE_SCHEMA_REVISION).toBe(11);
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
    expect(await keysOf(bucket, 'reports/')).toEqual([
      `reports/funding/${VERSION}/disputes.json`,
      `reports/funding/${VERSION}/filers-by-status.json`,
      `reports/funding/${VERSION}/queues/links.json`,
    ]);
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
    const changes = await bundleRows(bucket, VERSION, 'label_changes');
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
  });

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
});
