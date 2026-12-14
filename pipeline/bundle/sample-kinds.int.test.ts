import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import {
  KindManifestSchema,
  MONEY_FILES_R6,
  MONEY_FILES_R7,
  RECORDS_FILES_R7,
  RECORDS_ROW_SCHEMAS,
} from '@citizenrun/shared/kinds';
import type { KindManifest, MoneyFileName, RecordsFileName } from '@citizenrun/shared/kinds';
import { ISSUE_IDS } from '@citizenrun/shared';
import { memberVoteKey } from '@citizenrun/shared/record';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { loadFundingFiles } from '../lib/data-files-funding.ts';
import { repoRoot } from '../lib/paths.ts';
import type { RunContext } from '../lib/runner.ts';
import { emptyMoneyRows, moneyPointerKey } from '../money/bundle-rows.ts';
import type { MoneyRows } from '../money/bundle-rows.ts';
import { checkMoneyGates, personalDataCheck, topicReferencesCheck } from '../money/gates.ts';
import type { FinalRows } from '../records/bundle-assemble.ts';
import { checkRecordsGates } from '../records/bundle-gates.ts';
import { RECORDS_STAGE } from '../records/bundle-rows.ts';
import { failedNames, runBundle, writeHome } from '../records/bundle-testing.ts';
import {
  bodyRow,
  fixtureRubric,
  label as fixtureLabel,
} from '../records/__fixtures__/bundle/zz-world.ts';
import { issueFamilyRows } from '../records/rubric.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { filingsRunContext } from '../testing/filings.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import {
  FIXTURE_ATTRIBUTION,
  FIXTURE_SOURCE_VERSION,
  IDENTITY_PAC,
  ISRAEL_POLICY_PAC,
  LABOUR_PAC,
  REGISTRATION_ISSUE,
  TOPIC_ISSUE,
  WORLD,
  publishMoneySource,
  worldFiling,
  worldQueues,
  worldSourceRows,
  writeSampleKindsWorld,
} from './__fixtures__/sample-kinds/zz-build.ts';
import {
  RECORDS_BASE_PEOPLE,
  publishHandRecords,
  writeRecordsBase,
} from './__fixtures__/sample-kinds/zz-records.ts';
import { sha256Hex } from './files.ts';
import { SampleError, buildSampleKinds } from './sample-kinds.ts';
import type { SampleKind } from './sample-kinds.ts';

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

function context(now: Date, log?: RunContext['log']): RunContext {
  return filingsRunContext({ bucket: store, now, ...(log === undefined ? {} : { log }) });
}

function build(dir = outDir, now = NOW, kinds: SampleKind[] = ['money']) {
  return buildSampleKinds({
    ctx: context(now),
    outDir: dir,
    kinds,
    gitSha: GIT_SHA,
    inputs: { rubric: fixtureRubric() },
  });
}

async function readRows(dir: string): Promise<MoneyRows> {
  const rows = emptyMoneyRows();
  for (const name of MONEY_FILES_R7) {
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
    expect(names).toHaveLength(MONEY_FILES_R7.length);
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
    expect(rows.entity_topic_links.length).toBeGreaterThan(0);
    for (const link of rows.entity_topic_links) {
      expect(entities.has(link.entity_key), link.source_key).toBe(true);
    }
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
    expect(manifest.schema_revision).toBe(source.schema_revision);
    expect(manifest.files.map((f) => f.name)).toEqual([...MONEY_FILES_R7]);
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

  it('the topic-revision money sample passes every gate', async () => {
    await build();
    const rows = await readRows(outDir);
    const files = loadFundingFiles(repoRoot());
    const results = [
      ...checkMoneyGates(rows, {
        currentOfficeholders: BASE_HOLDERS,
        previous: null,
        files,
        identityTerms: files.identityTerms?.identity_terms ?? [],
        issueIds: ISSUE_IDS,
      }),
      topicReferencesCheck(
        rows.entity_topic_links,
        new Set(rows.donor_entities.map((e) => e.source_key)),
        rows.issue_money_lists,
        ISSUE_IDS,
      ),
      personalDataCheck(rows),
    ];
    const names = results.map((r) => r.name);
    for (let n = 1; n <= 13; n += 1) {
      expect(names).toContain(`money_gate_${String(n).padStart(2, '0')}`);
    }
    expect(results.filter((r) => !r.passed)).toEqual([]);
    // money_gate_11 passes with topic lines live: every list approved, every queue closed.
    expect(rows.money_scopes[0]?.topic_lines_live).toBe(true);
    expect(results.find((r) => r.name === 'money_gate_11')?.passed).toBe(true);
    expect(rows.issue_money_lists).toHaveLength(ISSUE_IDS.length);
    // The manifest holds the builder's own topic checks, every other check the source's.
    const manifest = await readManifest(outDir);
    const source = await sourceManifest();
    const own = ['money_gate_10', 'money_gate_11', 'topic_lines_queue_open', 'topic_references'];
    for (const check of manifest.checks) {
      if (own.includes(check.name)) {
        expect(check.passed, check.name).toBe(true);
      } else {
        expect(check, check.name).toEqual(source.checks.find((c) => c.name === check.name));
      }
    }
    const detail = (m: KindManifest, name: string) => m.checks.find((c) => c.name === name)?.detail;
    expect(detail(source, 'money_gate_10')).toBe('no topic links');
    expect(detail(manifest, 'money_gate_10')).toBe('checked 1 rows');
    expect(detail(source, 'topic_lines_queue_open')).toBe('not live');
    expect(detail(manifest, 'topic_lines_queue_open')).toBe('every queue closed');
    expect(manifest.checks.map((c) => c.name)).toEqual(source.checks.map((c) => c.name));
  });

  it('the stand-ins are as step 5 says', async () => {
    const result = await build();
    const rows = await readRows(outDir);
    expect(rows.entity_topic_links).toEqual([
      expect.objectContaining({
        entity_key: `fec:${WORLD.action}`,
        issue_id: TOPIC_ISSUE,
        basis: 'name',
        term: 'ISRAEL',
        status: 'listed',
        method: 'term_scan',
        reviewed_on: '2026-12-01',
        quote: null,
        quote_url: null,
      }),
    ]);
    const names = new Map(rows.donor_entities.map((e) => [e.source_key, e.name_as_filed]));
    expect(names.get(`fec:${WORLD.action}`)).toBe(ISRAEL_POLICY_PAC);
    // The identity-named committee and the labour registration are kept entities and in no row.
    expect(names.get(`fec:${WORLD.candidatePac}`)).toBe(IDENTITY_PAC);
    expect(names.get(`fec:${WORLD.spender}`)).toBe(LABOUR_PAC);
    expect(rows.label_changes).toEqual([]);
    for (const list of rows.issue_money_lists) {
      expect(list.approved_on, list.issue_id).toBe('2026-12-01');
      expect(list.queued_count, list.issue_id).toBe(0);
      expect(list.listed_count, list.issue_id).toBe(list.issue_id === TOPIC_ISSUE ? 1 : 0);
      expect(list.rejected_count, list.issue_id).toBe(1);
      expect(list.equal_treatment?.as_of, list.issue_id).toBe('2026-12-01');
    }
    const source = worldSourceRows();
    expect(
      source.issue_money_lists.find((l) => l.issue_id === REGISTRATION_ISSUE)?.queued_count,
    ).toBe(1);
    // The action committee gives to the senator, whose party the base sample does not know.
    expect(rows.issue_money_lists.find((l) => l.issue_id === TOPIC_ISSUE)?.equal_treatment).toEqual(
      {
        committees_listed: 1,
        people_named: { none: 1 },
        as_of: '2026-12-01',
      },
    );
    expect(result.money?.standIns[TOPIC_ISSUE]).toBe(1);
    expect(result.money?.standIns[REGISTRATION_ISSUE]).toBe(0);
  });

  it('an older source is refused', async () => {
    await build();
    const before = await readFile(join(outDir, 'money', 'manifest.json'));
    const rows = worldSourceRows();
    await publishMoneySource(store, rows, { revision: 13, files: MONEY_FILES_R6 });
    await expectSampleError('sample.source_invalid', 'revision_below_14');
    expect(Buffer.compare(await readFile(join(outDir, 'money', 'manifest.json')), before)).toBe(0);
  });

  it('a missing topic queue file is refused', async () => {
    const previous = await previousFolder();
    await store.delete([
      bucketKeys.fundingReportKey(FIXTURE_SOURCE_VERSION, 'queues/topics/transit.json'),
    ]);
    await expectSampleError('sample.source_invalid', 'transit');
    expect(await readFile(previous, 'utf8')).toBe('{"previous":true}\n');
  });

  it('a topic queue file that fails its schema is refused', async () => {
    await publishMoneySource(store, worldSourceRows(), {
      queues: worldQueues().filter((q) => q.issue_id !== 'schools'),
    });
    await store.putBytes(
      bucketKeys.fundingReportKey(FIXTURE_SOURCE_VERSION, 'queues/topics/schools.json'),
      Buffer.from('{"issue_id":"schools"}', 'utf8'),
      'application/json',
    );
    await expectSampleError('sample.source_invalid', 'schools');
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

  it('topic lines are live in the sample and stay off in the source', async () => {
    await build();
    const rows = await readRows(outDir);
    expect(rows.money_scopes).toHaveLength(1);
    expect(rows.money_scopes[0]).toMatchObject({ source_key: 'federal', topic_lines_live: true });
    expect(worldSourceRows().money_scopes[0]?.topic_lines_live).toBe(false);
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
      ctx: context(NOW, log),
      outDir,
      kinds: ['money'],
      gitSha: GIT_SHA,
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
    expect(done[0]?.raw).not.toContain(ISRAEL_POLICY_PAC);
  });
});

// ---------------------------------------------------------------------------------------------
// The records sample

const RECORDS_NOW = new Date('2026-12-09T10:00:00.000Z');

/** The records writer's own bundle of the records fixture world, published to the store. */
async function publishRecordsWorld(): Promise<string> {
  await writeHome(store);
  const outcome = await runBundle(store);
  expect(failedNames(outcome)).toEqual([]);
  if (outcome.published === null) throw new Error('nothing published');
  return outcome.published;
}

async function recordsDir(): Promise<string> {
  const dir = await tempDir();
  await writeRecordsBase(dir);
  return dir;
}

async function readRecordsManifest(dir: string): Promise<KindManifest> {
  return KindManifestSchema.parse(
    JSON.parse(await readFile(join(dir, 'records', 'manifest.json'), 'utf8')),
  );
}

async function readRecordsRows(dir: string): Promise<FinalRows> {
  const manifest = await readRecordsManifest(dir);
  const out = {} as Record<RecordsFileName, unknown[]>;
  for (const name of RECORDS_FILES_R7) out[name] = [];
  for (const file of manifest.files) {
    const bytes = await readFile(join(dir, 'records', file.path));
    expect(sha256Hex(bytes), file.path).toBe(file.sha256);
    const name = file.name as RecordsFileName;
    for (const line of gunzipSync(bytes).toString('utf8').split('\n')) {
      if (line !== '') out[name].push(RECORDS_ROW_SCHEMAS[name].parse(JSON.parse(line)));
    }
  }
  return out as FinalRows;
}

function buildRecords(dir: string, now = RECORDS_NOW) {
  return buildSampleKinds({
    ctx: context(now),
    outDir: dir,
    kinds: ['records'],
    gitSha: GIT_SHA,
    inputs: { rubric: fixtureRubric() },
  });
}

describe('buildSampleKinds: records', () => {
  it('no records pointer leaves the records folder absent', async () => {
    const dir = await recordsDir();
    const result = await buildRecords(dir);
    expect(result).toEqual({ money: null, records: { absent: 'no_records_bundle' } });
    expect(await readdir(dir)).not.toContain('records');
  });

  it('a records bundle with every kept body off writes nothing', async () => {
    const dir = await recordsDir();
    await mkdir(join(dir, 'records'), { recursive: true });
    await writeFile(join(dir, 'records', 'manifest.json'), '{"previous":true}\n');
    const out = {} as Record<RecordsFileName, unknown[]>;
    for (const name of RECORDS_FILES_R7) out[name] = [];
    await publishHandRecords(
      store,
      { ...(out as FinalRows), record_bodies: [bodyRow('nc-house'), bodyRow('nc-senate')] },
      { scopes: ['NC'], bodies: ['nc-house', 'nc-senate'] },
    );
    const result = await buildRecords(dir);
    expect(result.records).toEqual({ absent: 'no_listed_body' });
    expect(await readFile(join(dir, 'records', 'manifest.json'), 'utf8')).toBe(
      '{"previous":true}\n',
    );
    expect(await readdir(join(dir, 'records'))).toEqual(['manifest.json']);
  });

  it('the records sample passes records gates 1 to 9', async () => {
    const source = await publishRecordsWorld();
    const dir = await recordsDir();
    const { log, lines } = captureLogger();
    const result = await buildSampleKinds({
      ctx: context(RECORDS_NOW, log),
      outDir: dir,
      kinds: ['records'],
      gitSha: GIT_SHA,
      inputs: { rubric: fixtureRubric() },
    });
    const manifest = await readRecordsManifest(dir);
    expect(manifest.version).toBe(`sample-${source}`);
    expect(result.records).toMatchObject({ sourceVersion: source, version: manifest.version });
    expect(manifest.reports_path).toBeNull();
    expect(manifest.attribution_path).toBe('ATTRIBUTION.md');
    expect(manifest.bodies).toEqual(['us-house', 'us-senate', 'nc-house', 'nc-senate']);
    expect(manifest.scopes).toEqual(['US', 'NC']);
    // Parts recomputed: every measure part and body part, each file's rows its own.
    expect(
      manifest.files.filter((f) => f.name === 'roll_calls').map((f) => [f.part, f.rows]),
    ).toEqual([
      ['us-house', 5],
      ['us-senate', 1],
      ['nc-house', 0],
      ['nc-senate', 0],
    ]);
    expect(manifest.files.filter((f) => f.name === 'measures').map((f) => f.part)).toEqual([
      'US',
      'NC',
    ]);
    const rows = await readRecordsRows(dir);
    const gates = checkRecordsGates(rows, {
      families: new Map(issueFamilyRows(fixtureRubric()).map((f) => [f.source_key, f])),
      previous: null,
    });
    expect(gates.filter((g) => !g.passed)).toEqual([]);
    expect(gates.map((g) => g.name)).toContain('records_gate_09');
    // Bodies directed, labels audited, the Senate's direction from the scope output.
    expect(rows.record_bodies.map((b) => [b.source_key, b.stage, b.audit_status])).toEqual([
      ['nc-house', 'off', 'none'],
      ['nc-senate', 'off', 'none'],
      ['us-house', 'directed', 'passed'],
      ['us-senate', 'directed', 'passed'],
    ]);
    expect(rows.measure_labels.find((l) => l.source_key === fixtureLabel.L6)).toMatchObject({
      status: 'audited',
      yes_means: 'advances',
    });
    expect(rows.position_claims.some((c) => c.body_key === 'us-senate')).toBe(true);
    // Only the base sample's people.
    const people = new Set<string>(RECORDS_BASE_PEOPLE);
    for (const vote of rows.member_votes) expect(people.has(vote.person_key)).toBe(true);
    expect(rows.override_resolutions).toEqual([]);
    expect(rows.record_report_resolutions).toEqual([]);
    expect(await readFile(join(dir, 'records', 'ATTRIBUTION.md'))).toEqual(
      Buffer.from(
        (await store.getBytes(bucketKeys.bundleFile(source, 'ATTRIBUTION.md'))) ?? new Uint8Array(),
      ),
    );
    const done = lines.filter((l) => l.parsed['event'] === 'sample.records.done');
    expect(done).toHaveLength(1);
    expect(done[0]?.parsed).toMatchObject({
      sourceVersion: source,
      claimsComputed: rows.position_claims.length,
      peopleKept: 3,
    });
  });

  it('every key reference resolves inside the records sample', async () => {
    await publishRecordsWorld();
    const dir = await recordsDir();
    await buildRecords(dir);
    const rows = await readRecordsRows(dir);
    const rollCalls = new Set(rows.roll_calls.map((r) => r.source_key));
    const votes = new Set(rows.member_votes.map((v) => v.source_key));
    const labels = new Set(rows.measure_labels.map((l) => l.source_key));
    const versions = new Set(rows.measure_versions.map((v) => v.source_key));
    const measures = new Set(rows.measures.map((m) => m.source_key));
    const families = new Set(rows.issue_families.map((f) => f.source_key));
    const quotes = new Set(rows.person_quotes.map((q) => q.source_key));
    expect(rows.position_claims.length).toBeGreaterThan(0);
    for (const claim of rows.position_claims) {
      expect(families.has(claim.family_id), claim.source_key).toBe(true);
      for (const entry of claim.evidence) {
        if (entry.type === 'roll_call') {
          expect(rollCalls.has(entry.key), entry.key).toBe(true);
          expect(labels.has(entry.label), entry.label).toBe(true);
          expect(
            votes.has(memberVoteKey({ rollCallKey: entry.key, personKey: claim.person_key })),
          ).toBe(true);
        } else if (entry.type === 'measure') {
          expect(measures.has(entry.key), entry.key).toBe(true);
        } else if (entry.type === 'quote') {
          expect(quotes.has(entry.key), entry.key).toBe(true);
        }
      }
    }
    for (const vote of rows.member_votes) expect(rollCalls.has(vote.roll_call_key)).toBe(true);
    for (const rc of rows.roll_calls) {
      expect(measures.has(rc.measure_key), rc.source_key).toBe(true);
      if (rc.version_key !== null) expect(versions.has(rc.version_key), rc.source_key).toBe(true);
    }
    for (const label of rows.measure_labels) {
      expect(versions.has(label.version_key), label.source_key).toBe(true);
      if (label.family_id !== null) expect(families.has(label.family_id)).toBe(true);
    }
    for (const sponsor of rows.measure_sponsors)
      expect(measures.has(sponsor.measure_key)).toBe(true);
    for (const quote of rows.person_quotes) {
      if (quote.roll_call_key !== null) expect(rollCalls.has(quote.roll_call_key)).toBe(true);
    }
  });

  it('a scope with no complete stage output stops the build', async () => {
    await publishRecordsWorld();
    await store.delete([bucketKeys.stageMeta(RECORDS_STAGE, 'US')]);
    const dir = await recordsDir();
    const error: unknown = await buildRecords(dir).then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(SampleError);
    expect((error as SampleError).detail).toBe('scope_output_missing:US');
    expect(await readdir(dir)).not.toContain('records');
  });

  it('two runs give byte-identical records row files', async () => {
    await publishRecordsWorld();
    const first = await recordsDir();
    const second = await recordsDir();
    const a = await buildRecords(first, RECORDS_NOW);
    const b = await buildRecords(second, new Date('2026-12-09T11:00:00.000Z'));
    expect(a.records).toMatchObject({ version: expect.stringMatching(/^sample-/) as unknown });
    expect(b.records).toMatchObject({ version: expect.stringMatching(/^sample-/) as unknown });
    const ma = await readRecordsManifest(first);
    const mb = await readRecordsManifest(second);
    expect(ma.files).toEqual(mb.files);
    for (const file of ma.files) {
      const x = await readFile(join(first, 'records', file.path));
      const y = await readFile(join(second, 'records', file.path));
      expect(Buffer.compare(x, y), file.path).toBe(0);
    }
    expect(await readdir(first)).not.toContain('.records-tmp');
  });

  it('both kinds build together, each from its own source', async () => {
    await publishRecordsWorld();
    const result = await build(outDir, NOW, ['money', 'records']);
    expect(result.money?.version).toBe(`sample-${FIXTURE_SOURCE_VERSION}`);
    // The money world's base sample holds none of the records world's people: the records
    // folder is still written, with no member and so no claim.
    expect(result.records).toMatchObject({ claimsComputed: 0, peopleKept: 0 });
    expect(await readdir(outDir)).toEqual(expect.arrayContaining(['money', 'records']));
  });
});
