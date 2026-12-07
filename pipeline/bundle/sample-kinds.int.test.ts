import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { KindManifestSchema, MONEY_FILES_R6 } from '@citizenrun/shared/kinds';
import type { KindManifest, MoneyFileName } from '@citizenrun/shared/kinds';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { loadFundingFiles } from '../lib/data-files-funding.ts';
import { repoRoot } from '../lib/paths.ts';
import { emptyMoneyRows, moneyPointerKey } from '../money/bundle-rows.ts';
import type { MoneyRows } from '../money/bundle-rows.ts';
import { checkMoneyGates, personalDataCheck } from '../money/gates.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import {
  FIXTURE_ATTRIBUTION,
  FIXTURE_SOURCE_VERSION,
  WORLD,
  publishMoneySource,
  worldFiling,
  worldSourceRows,
  writeSampleKindsWorld,
} from './__fixtures__/sample-kinds/zz-build.ts';
import { sha256Hex } from './files.ts';
import { SampleError, buildSampleKinds } from './sample-kinds.ts';

// PIPE-sample-money-records on a fixture source bundle in the test `data` bucket and a fixture
// base folder on disk (zz-build.ts).

const NOW = new Date('2026-12-06T10:00:00.000Z');
const LATER = new Date('2026-12-06T10:00:01.000Z');
const GIT_SHA = 'f'.repeat(40);
const BASE_HOLDERS = [
  { personKey: WORLD.house, officeType: 'us-house' as const },
  { personKey: WORLD.senator, officeType: 'us-senate' as const },
];
const CONDUIT_HOUSE = `fec:${WORLD.conduit}|2026|earmarked_through|house`;

let dirs: string[] = [];
let store: DataBucket;
let outDir: string;

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'sample-kinds-'));
  dirs.push(dir);
  return dir;
}

function build(dir = outDir, now = NOW) {
  return buildSampleKinds({ store, outDir: dir, kinds: ['money'], now, gitSha: GIT_SHA });
}

async function readRows(dir: string): Promise<MoneyRows> {
  const rows = emptyMoneyRows();
  for (const name of MONEY_FILES_R6) {
    const text = gunzipSync(await readFile(join(dir, 'money', `${name}.ndjson.gz`))).toString(
      'utf8',
    );
    (rows[name] as unknown[]).push(
      ...text
        .split('\n')
        .filter((line) => line !== '')
        .map((line) => JSON.parse(line) as unknown),
    );
  }
  return rows;
}

async function readManifest(dir: string): Promise<KindManifest> {
  return KindManifestSchema.parse(
    JSON.parse(await readFile(join(dir, 'money', 'manifest.json'), 'utf8')),
  );
}

async function sourceManifest(): Promise<KindManifest> {
  const manifest = await store.getJson(
    bucketKeys.bundleFile(FIXTURE_SOURCE_VERSION, 'manifest.json'),
    KindManifestSchema,
  );
  if (manifest === null) throw new Error('no source manifest');
  return manifest;
}

async function expectSampleError(code: SampleError['code'], detail?: string): Promise<void> {
  const error: unknown = await build().then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(SampleError);
  expect((error as SampleError).code).toBe(code);
  if (detail !== undefined) expect((error as SampleError).detail).toContain(detail);
}

/** An earlier `money/` folder the failing cases must leave untouched. */
async function previousFolder(): Promise<string> {
  await mkdir(join(outDir, 'money'), { recursive: true });
  const path = join(outDir, 'money', 'manifest.json');
  await writeFile(path, '{"previous":true}\n');
  return path;
}

beforeEach(async () => {
  await resetStorage();
  ({ bucket: store } = await getTestBucket('data'));
  outDir = await tempDir();
  await writeSampleKindsWorld({ store, outDir });
});

afterEach(async () => {
  for (const dir of dirs) await rm(dir, { recursive: true, force: true });
  dirs = [];
});

describe('buildSampleKinds', () => {
  it('two runs give byte-identical row files', async () => {
    const second = await tempDir();
    await writeSampleKindsWorld({ store, outDir: second });
    await build(outDir, NOW);
    await build(second, LATER);
    const names = (await readdir(join(outDir, 'money'))).filter((f) => f.endsWith('.ndjson.gz'));
    expect(names).toHaveLength(MONEY_FILES_R6.length);
    expect((await readdir(join(second, 'money'))).sort()).toEqual(
      (await readdir(join(outDir, 'money'))).sort(),
    );
    for (const name of names) {
      const a = await readFile(join(outDir, 'money', name));
      const b = await readFile(join(second, 'money', name));
      expect(Buffer.compare(a, b), name).toBe(0);
    }
    expect(await readdir(outDir)).not.toContain('.money-tmp');
  });

  it('every key reference resolves inside the sample', async () => {
    await build();
    const rows = await readRows(outDir);
    const entities = new Set(rows.donor_entities.map((e) => e.source_key));
    const filers = new Set(rows.money_filers.map((f) => f.source_key));
    const filings = new Set(rows.money_filings.map((f) => f.file_number));
    const groups = new Set(rows.entity_groups.map((g) => g.source_key));
    const people = new Set([WORLD.house, WORLD.senator, `filing:${worldFiling().filing_key}`]);
    expect(rows.money_receipts.length).toBeGreaterThan(0);
    for (const row of rows.money_receipts) {
      expect(entities.has(row.entity_key), row.source_key).toBe(true);
      expect(filers.has(`${row.entity_key}|${String(row.cycle)}`), row.source_key).toBe(true);
      const link = rows.finance_filer_links.find(
        (l) =>
          l.cycle === row.cycle &&
          (row.candidate_id === null
            ? l.fec_committee_id === row.recipient_committee_id
            : l.filer_kind === 'fec_candidate' && l.fec_candidate_id === row.candidate_id),
      );
      expect(link, row.source_key).toBeDefined();
      for (const n of row.source_files ?? []) expect(filings.has(n), String(n)).toBe(true);
    }
    for (const link of rows.finance_filer_links) {
      expect(people.has(link.person_key), link.source_key).toBe(true);
    }
    for (const cycle of rows.money_person_cycles) {
      expect(people.has(cycle.person_key), cycle.source_key).toBe(true);
    }
    for (const link of rows.entity_links) {
      expect(entities.has(link.from_entity_key), link.source_key).toBe(true);
      if (link.to_entity_key !== null) expect(entities.has(link.to_entity_key)).toBe(true);
    }
    for (const entity of rows.donor_entities) {
      if (entity.group_key !== null) expect(groups.has(entity.group_key)).toBe(true);
    }
    for (const name of rows.donor_entity_names) expect(entities.has(name.entity_key)).toBe(true);
    // The organisation one link away is kept with its group; the committee two links away is not.
    expect(entities.has(WORLD.org)).toBe(true);
    expect(groups.has(WORLD.group)).toBe(true);
    expect(entities.has(`fec:${WORLD.farFunder}`)).toBe(false);
    expect(rows.entity_links).toHaveLength(1);
  });

  it('the manifest is sample- and its files are right', async () => {
    const result = await build();
    const manifest = await readManifest(outDir);
    const source = await sourceManifest();
    expect(manifest.version).toBe(`sample-${FIXTURE_SOURCE_VERSION}`);
    expect(result.money?.version).toBe(manifest.version);
    expect(result.money?.sourceVersion).toBe(FIXTURE_SOURCE_VERSION);
    expect(manifest.created_at).toBe(NOW.toISOString());
    expect(manifest.git_sha).toBe(GIT_SHA);
    expect(manifest.reports_path).toBeNull();
    expect(manifest.attribution_path).toBe('ATTRIBUTION.md');
    expect(manifest.datasets).toEqual(source.datasets);
    expect(manifest.checks).toEqual(source.checks);
    expect(manifest.files.map((f) => f.name)).toEqual([...MONEY_FILES_R6]);
    for (const file of manifest.files) {
      const bytes = await readFile(join(outDir, 'money', file.path));
      expect(file.part).toBe('');
      expect(file.sha256, file.name).toBe(sha256Hex(bytes));
      expect(file.bytes, file.name).toBe(bytes.byteLength);
      const lines = gunzipSync(bytes)
        .toString('utf8')
        .split('\n')
        .filter((l) => l !== '');
      expect(file.rows, file.name).toBe(lines.length);
    }
    expect(await readFile(join(outDir, 'money', 'ATTRIBUTION.md'), 'utf8')).toBe(
      FIXTURE_ATTRIBUTION,
    );
  });

  it('the sample passes gates 1 to 13 and personal_data', async () => {
    await build();
    const rows = await readRows(outDir);
    const results = [
      ...checkMoneyGates(rows, {
        currentOfficeholders: BASE_HOLDERS,
        previous: null,
        files: loadFundingFiles(repoRoot()),
      }),
      personalDataCheck(rows),
    ];
    const names = results.map((r) => r.name);
    for (let n = 1; n <= 13; n += 1) {
      expect(names).toContain(`money_gate_${String(n).padStart(2, '0')}`);
    }
    expect(results.filter((r) => !r.passed)).toEqual([]);
  });

  it('a comparison with campaigns outside the sample is recomputed', async () => {
    const source = worldSourceRows();
    const before = source.money_comparisons.find((c) => c.source_key === CONDUIT_HOUSE);
    expect(before?.campaigns_count).toBe(12);
    expect(before?.median_cents).not.toBeNull();
    const result = await build();
    const rows = await readRows(outDir);
    const after = rows.money_comparisons.find((c) => c.source_key === CONDUIT_HOUSE);
    expect(after).toMatchObject({ campaigns_count: 1, median_cents: null });
    expect(result.money?.comparisonsRecomputed).toBe(rows.money_comparisons.length);
    const gate13 = checkMoneyGates(rows, {
      currentOfficeholders: BASE_HOLDERS,
      previous: null,
      files: loadFundingFiles(repoRoot()),
    }).find((r) => r.name === 'money_gate_13');
    expect(gate13?.passed).toBe(true);
    // The `all` row counts the sample's own officeholders: the House member only.
    expect(
      rows.money_comparisons.find(
        (c) => c.source_key === `fec:${WORLD.conduit}|2026|earmarked_through|all`,
      ),
    ).toMatchObject({ officeholders_house: 1, officeholders_senate: 0 });
  });

  it('a filed candidate is kept and a person outside the base sample is not', async () => {
    await build();
    const rows = await readRows(outDir);
    const filed = `filing:${worldFiling().filing_key}`;
    expect(rows.finance_filer_links.some((l) => l.person_key === filed)).toBe(true);
    expect(rows.money_person_cycles.some((p) => p.person_key === filed)).toBe(true);
    expect(
      rows.money_receipts.some((r) => r.recipient_committee_id === WORLD.filingCommittee),
    ).toBe(true);
    expect(JSON.stringify(rows)).not.toContain('Z000009');
    expect(JSON.stringify(rows)).not.toContain(WORLD.outsideCommittee);
    // The spending row naming the House member's candidate id is kept through the candidate link.
    expect(rows.money_receipts.some((r) => r.candidate_id === WORLD.houseCandidate)).toBe(true);
  });

  it('no resolution rows', async () => {
    await build();
    const manifest = await readManifest(outDir);
    for (const name of ['override_resolutions', 'record_report_resolutions'] as MoneyFileName[]) {
      expect(manifest.files.find((f) => f.name === name)?.rows, name).toBe(0);
    }
  });

  it('topic lines stay off', async () => {
    await build();
    const rows = await readRows(outDir);
    expect(rows.money_scopes).toHaveLength(1);
    expect(rows.money_scopes[0]).toMatchObject({ source_key: 'federal', topic_lines_live: false });
  });

  it('a missing pointer writes nothing', async () => {
    const previous = await previousFolder();
    await store.delete([moneyPointerKey()]);
    await expectSampleError('sample.money_bundle_missing');
    expect(await readFile(previous, 'utf8')).toBe('{"previous":true}\n');
    expect(await readdir(join(outDir, 'money'))).toEqual(['manifest.json']);
  });

  it('a failing gate writes nothing', async () => {
    const previous = await previousFolder();
    const rows = worldSourceRows();
    rows.money_filers = rows.money_filers.filter(
      (f) => f.source_key !== `fec:${WORLD.action}|2026`,
    );
    await publishMoneySource(store, rows);
    await expectSampleError('sample.gate_failed', 'money_gate_01');
    expect(await readFile(previous, 'utf8')).toBe('{"previous":true}\n');
    expect(await readdir(outDir)).not.toContain('.money-tmp');
  });

  it('a source file with a wrong checksum is refused', async () => {
    const previous = await previousFolder();
    await store.putBytes(
      bucketKeys.bundleFile(FIXTURE_SOURCE_VERSION, 'money_receipts.ndjson.gz'),
      new Uint8Array([0x1f, 0x8b, 0x08, 0x00]),
      'application/gzip',
    );
    await expectSampleError('sample.source_invalid', 'money_receipts');
    expect(await readFile(previous, 'utf8')).toBe('{"previous":true}\n');
  });

  it('a missing base folder is refused', async () => {
    await rm(join(outDir, 'full'), { recursive: true, force: true });
    await expectSampleError('sample.base_missing');
  });

  it('replaces an earlier folder and logs its counts, never a row', async () => {
    await previousFolder();
    const { log, lines } = captureLogger();
    const result = await buildSampleKinds({
      store,
      outDir,
      kinds: ['money'],
      now: NOW,
      gitSha: GIT_SHA,
      log,
    });
    expect((await readManifest(outDir)).version).toBe(`sample-${FIXTURE_SOURCE_VERSION}`);
    expect(await readdir(outDir)).not.toContain('.money-old');
    const done = lines.filter((l) => l.parsed['event'] === 'sample.money.done');
    expect(done).toHaveLength(1);
    expect(done[0]?.parsed).toMatchObject({
      sourceVersion: FIXTURE_SOURCE_VERSION,
      peopleKept: 3,
      comparisonsRecomputed: result.money?.comparisonsRecomputed,
    });
    expect(done[0]?.parsed['bytes']).toBeGreaterThan(0);
    expect(done[0]?.raw).not.toContain('Fixture Committee');
  });
});
