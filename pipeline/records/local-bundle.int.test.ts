// Local scopes in the records bundle, against the test store: the local stage over the fixture
// city's made-up Legistar replies (served by the scripted fetcher), `records-build --scope ZZ` with
// the directed fixture senate beside the city, and `records-bundle`. A listed local body with tags
// and no direction, a reviewed earlier-office claim, the queues and credits, a failing client, a
// stale local output, and nothing outside the test bucket. Fixture names, keys and hosts only.
import { gunzipSync } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import type { BMeasureLabel, KindManifest } from '@citizenrun/shared/kinds';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { loadRecordsFiles } from '../lib/data-files-records.ts';
import type { LoadedRecordsFiles } from '../lib/data-files.ts';
import type { RunContext } from '../lib/runner.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import { labelFingerprint } from './audit-promote.ts';
import { auditRunPrefix, batchFile } from './audit-worksheets.ts';
import { runRecordsBuild } from './build.ts';
import type { RecordsBuildInputs } from './build-inputs.ts';
import { buildContext, fixtureInputs } from './build-testing.ts';
import { recordsPointerKey, runRecordsBundle } from './bundle.ts';
import type { RecordsBundleInputs, RecordsBundleOutcome } from './bundle.ts';
import { MergedPriorOfficeQueueSchema } from './bundle-local.ts';
import { readScopeOutput } from './bundle-rows.ts';
import { bundleContext, readManifest, writeLoader } from './bundle-testing.ts';
import { localTagJobs, readLocalOutput, runRecordsLocal } from './local.ts';
import { fromReplies, LOCAL_NOW } from './__fixtures__/local/zz-local.ts';
import {
  person,
  readyState,
  seedClients,
  stageHarness,
} from './__fixtures__/local/zz-local-stage.ts';
import { badGateway, putTagFindings } from './__fixtures__/local-bundle/zz-local-bundle.ts';
import {
  ABATEMENT_QUOTE,
  CITY,
  EARLIER_KEY,
  ORDINANCE_QUOTE,
  OWNER_RUN,
  SENATE,
  SENATE_ROLL_CALLS,
  cityAudits,
  publishWorldPeople,
  senateAudits,
  signedFairness,
  worldCityReplies,
  writeSenateHome,
  writeWorldRoot,
} from './__fixtures__/local-bundle/zz-local-world.ts';

const CASE_MS = 240_000;
const CITY_PART = 'legistar_fixture-city';
const BODY_PART_FILES = ['roll_calls', 'member_votes', 'record_body_members', 'position_claims'];
const MEASURE_PART_FILES = ['measures', 'measure_versions', 'measure_labels', 'measure_sponsors'];
const DAY_MS = 86_400_000;

type World = {
  bucket: DataBucket;
  root: string;
  files: LoadedRecordsFiles;
  build: RecordsBuildInputs;
  bundle: RecordsBundleInputs;
  first: { outcome: RecordsBundleOutcome; version: string; manifest: KindManifest };
  written: string[];
};

let world: World;

/** The bucket with every written key kept. */
function recording(bucket: DataBucket, written: string[]): DataBucket {
  return new Proxy(bucket, {
    get(target, prop, receiver) {
      const value: unknown = Reflect.get(target, prop, receiver);
      if (
        (prop === 'putBytes' || prop === 'putJson' || prop === 'putStream') &&
        typeof value === 'function'
      ) {
        return (...args: unknown[]) => {
          if (typeof args[0] === 'string') written.push(args[0]);
          return (value as (...a: unknown[]) => unknown).apply(target, args);
        };
      }
      return typeof value === 'function'
        ? (value as (...a: unknown[]) => unknown).bind(target)
        : value;
    },
  });
}

async function localRun(bucket: DataBucket, files: LoadedRecordsFiles, failing = false) {
  const failure = failing ? await badGateway() : null;
  const h = stageHarness(
    bucket,
    failure === null ? fromReplies(worldCityReplies()) : () => failure,
    LOCAL_NOW,
  );
  await runRecordsLocal(h.ctx, { states: ['ZZ'], files });
  return h.ctx;
}

function buildCtx(bucket: DataBucket, now: string = LOCAL_NOW): RunContext {
  return buildContext(bucket, { now });
}

async function build(w: Pick<World, 'bucket' | 'build' | 'files'>, now?: string): Promise<void> {
  const result = await runRecordsBuild(buildCtx(w.bucket, now), 'ZZ', {
    inputs: w.build,
    localFiles: { legistarClients: w.files.legistarClients, priorOffice: w.files.priorOffice },
  });
  const failed = result.checks.filter((check) => !check.passed).map((check) => check.name);
  expect(failed).toEqual([]);
}

async function bundle(
  w: Pick<World, 'bucket' | 'bundle'>,
  now: string,
): Promise<RecordsBundleOutcome> {
  return runRecordsBundle(bundleContext(w.bucket, now), {
    exportsDir: null,
    artifactDir: null,
    inputs: w.bundle,
  });
}

async function rows(bucket: DataBucket, version: string, name: string, part: string) {
  const manifest = await readManifest(bucket, version);
  const file = manifest.files.find((entry) => entry.name === name && entry.part === part);
  if (file === undefined) throw new Error(`no ${name} ${part}`);
  const bytes = await bucket.getBytes(bucketKeys.bundleFile(version, file.path));
  if (bytes === null) throw new Error(`no ${file.path}`);
  return gunzipSync(bytes)
    .toString('utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

function check(manifest: KindManifest, name: string) {
  return manifest.checks.find((entry) => entry.name === name);
}

beforeAll(async () => {
  await resetStorage();
  const written: string[] = [];
  const bucket = recording((await getTestBucket('data')).bucket, written);
  const root = await writeWorldRoot();
  const files = loadRecordsFiles(root);
  const base = await fixtureInputs();
  const fairness = signedFairness(base.rubric);
  const audits = new Map([
    [SENATE, senateAudits()],
    [CITY, cityAudits()],
  ]);
  const buildInputs: RecordsBuildInputs = {
    ...base,
    bodies: files.bodies ?? [],
    motionRules: files.motionRules,
    fixtureRoot: root,
    audits,
    fairness,
  };
  const bundleInputs: RecordsBundleInputs = {
    bodies: files.bodies ?? [],
    rubric: base.rubric,
    labelOverrides: [],
    corrections: [],
    fairness,
    audits,
    issues: base.issueIds,
  };
  // The full bundle, the loader, the senate's ingest output, texts and label findings.
  await publishWorldPeople(bucket);
  await writeLoader(bucket);
  await writeSenateHome(bucket, base.rubric);
  // The local stage over the fixture city's replies, then the tags of its two selected matters.
  const stage = stageHarness(bucket, fromReplies(worldCityReplies()), LOCAL_NOW);
  await seedClients(stage.ctx, { 'fixture-city': readyState('1') });
  await runRecordsLocal(stage.ctx, { states: ['ZZ'], files });
  const output = await readLocalOutput(stage.ctx, 'ZZ');
  if (output === null) throw new Error('no local output');
  const jobs = localTagJobs(output, CITY);
  expect(jobs).toHaveLength(2);
  for (const job of jobs) {
    const measure = output.versions.find((v) => v.source_key === job.versionKey)?.measure_key;
    const ordinance = measure === `${CITY}:600`;
    await putTagFindings(bucket, {
      versionKey: job.versionKey,
      textSha256: job.textSha256,
      tags: [
        ordinance
          ? { issue: 'rent-housing', quote: ORDINANCE_QUOTE }
          : { issue: 'corporate-subsidies', quote: ABATEMENT_QUOTE },
      ],
    });
  }
  const w = { bucket, root, files, build: buildInputs, bundle: bundleInputs };
  // The build, the owner's batch of the senate's labels, and the build again (M15's promotion).
  await build(w);
  const scope = await readScopeOutput(buildCtx(bucket), 'ZZ');
  const labels = (scope?.rows.measure_labels ?? []).filter((label) =>
    label.measure_key.startsWith('openstates:'),
  );
  expect(labels).toHaveLength(5);
  await bucket.putBytes(
    `${auditRunPrefix(SENATE, OWNER_RUN)}batch.ndjson.gz`,
    batchFile(new Map(labels.map((label) => [label.source_key, labelFingerprint(label)]))),
    'application/gzip',
  );
  await build(w);
  const outcome = await bundle(w, LOCAL_NOW);
  const version = outcome.published;
  if (version === null) {
    throw new Error(
      `nothing published: ${JSON.stringify(outcome.result.checks.filter((c) => !c.passed))}`,
    );
  }
  world = {
    ...w,
    first: { outcome, version, manifest: await readManifest(bucket, version) },
    written,
  };
}, 600_000);

describe('local scopes in the records bundle', () => {
  it(
    'a listed local body with tags and no direction',
    async () => {
      const { bucket, first } = world;
      const { manifest, version } = first;
      for (let n = 1; n <= 9; n += 1) {
        const name = `records_gate_0${String(n)}`;
        expect(check(manifest, name)?.passed, name).toBe(true);
      }
      expect(check(manifest, `motion_rules:${CITY}`)).toMatchObject({
        passed: true,
        detail: 'stage=listed; reason=ok',
      });
      expect(check(manifest, `recall:${CITY}`)).toMatchObject({
        passed: true,
        detail: 'stage=listed; reason=ok',
      });
      const bodies = await rows(bucket, version, 'record_bodies', '');
      expect(bodies.find((row) => row.source_key === CITY)).toMatchObject({
        tier: 'local',
        coverage: 'votes',
        stage: 'listed',
      });
      const rollCalls = await rows(bucket, version, 'roll_calls', CITY);
      expect(rollCalls.map((row) => [row.measure_key, row.kind]).sort()).toEqual([
        [`${CITY}:600`, 'passage'],
        [`${CITY}:600`, 'unknown'],
        [`${CITY}:601`, 'passage'],
      ]);
      expect(rollCalls.some((row) => row.measure_key === `${CITY}:602`)).toBe(false);
      const labels = (await rows(bucket, version, 'measure_labels', CITY)) as BMeasureLabel[];
      expect(labels).toHaveLength(2);
      for (const label of labels) {
        expect(label).toMatchObject({
          method: 'tag_only',
          yes_means: null,
          family_id: null,
          clean: null,
          country: null,
        });
      }
      expect(manifest.files.find((f) => f.name === 'measure_labels' && f.part === CITY)?.path).toBe(
        `measure_labels/${CITY_PART}.ndjson.gz`,
      );
      expect(await rows(bucket, version, 'position_claims', CITY)).toEqual([]);
      const votes = await rows(bucket, version, 'member_votes', CITY);
      expect([...new Set(votes.map((row) => row.person_key))].sort()).toEqual(
        [1, 2, 3, 4].map(person).sort(),
      );
      expect(votes.some((row) => row.person_key === person(5))).toBe(false);
      // The manifest's scopes are the states; the city's part is a measure part of its own.
      expect(manifest.scopes).toEqual(['ZZ']);
      expect(manifest.files.find((f) => f.name === 'measures' && f.part === CITY)?.rows).toBe(2);
    },
    CASE_MS,
  );

  it(
    'a reviewed earlier-office claim',
    async () => {
      const { bucket, first } = world;
      const members = await rows(bucket, first.version, 'record_body_members', SENATE);
      expect(members.find((row) => row.person_key === person(6))).toMatchObject({
        is_current: false,
        office_key: null,
      });
      expect(members.some((row) => row.person_key === EARLIER_KEY)).toBe(false);
      const claims = await rows(bucket, first.version, 'position_claims', SENATE);
      const own = claims.filter((claim) => claim.person_key === person(6));
      expect(own.length).toBeGreaterThan(0);
      for (const claim of own) expect(claim.kind).toBe('prior_office_votes');
      // No claim of that person names another body with those roll calls.
      const everyClaim = [
        ...claims,
        ...(await rows(bucket, first.version, 'position_claims', CITY)),
      ];
      for (const claim of everyClaim.filter((c) => c.person_key === person(6))) {
        expect(claim.body_key).toBe(SENATE);
      }
      for (const claim of everyClaim.filter((c) => c.body_key !== SENATE)) {
        const text = JSON.stringify(claim);
        for (const rollCall of SENATE_ROLL_CALLS) expect(text).not.toContain(rollCall);
      }
      const votes = await rows(bucket, first.version, 'member_votes', SENATE);
      expect(votes.filter((row) => row.person_key === person(6))).toHaveLength(5);
      expect(votes.some((row) => row.person_key === EARLIER_KEY)).toBe(false);
    },
    CASE_MS,
  );

  it(
    'queues and credits',
    async () => {
      const { bucket, first } = world;
      const prefix = `reports/records/${first.version}/queues/`;
      const read = async (key: string): Promise<unknown> => {
        const bytes = await bucket.getBytes(key);
        if (bytes === null) throw new Error(`no ${key}`);
        return JSON.parse(Buffer.from(bytes).toString('utf8')) as unknown;
      };
      const matches = (await read(`${prefix}person-matches/${CITY_PART}.json`)) as {
        body_key: string;
        proposals: { source_name: string; candidates: { person: string }[] }[];
      };
      expect(matches.body_key).toBe(CITY);
      const unlinked = matches.proposals.find((row) => row.source_name === 'Fixture Member 5');
      expect(unlinked?.candidates.map((c) => c.person)).toContain(person(5));
      MergedPriorOfficeQueueSchema.parse(await read(`${prefix}prior-office.json`));
      const attribution = Buffer.from(
        (await bucket.getBytes(bucketKeys.bundleFile(first.version, 'ATTRIBUTION.md'))) ??
          new Uint8Array(),
      ).toString('utf8');
      expect(attribution).toContain('through the Granicus Legistar Web API');
      expect(attribution).toContain('Source: https://webapi.legistar.com/');
      expect(attribution).toContain('- Fixture City Council: ');
      expect(Object.keys(first.manifest.datasets)).toContain('legistar');
    },
    CASE_MS,
  );

  it(
    'a failing client turns its body no_vote_data with no roll calls',
    async () => {
      const { bucket, files, first } = world;
      await localRun(bucket, files, true);
      await build(world);
      const outcome = await bundle(world, new Date(Date.parse(LOCAL_NOW) + 60_000).toISOString());
      const version = outcome.published;
      expect(outcome.result.checks.filter((c) => !c.passed)).toEqual([]);
      if (version === null) throw new Error('nothing published');
      expect(version).not.toBe(first.version);
      const bodies = await rows(bucket, version, 'record_bodies', '');
      expect(bodies.find((row) => row.source_key === CITY)).toMatchObject({
        coverage: 'no_vote_data',
        coverage_reason: 'adapter_error',
        stage: 'off',
      });
      const manifest = await readManifest(bucket, version);
      for (const name of BODY_PART_FILES) {
        const file = manifest.files.find((f) => f.name === name && f.part === CITY);
        expect(file, name).toMatchObject({ path: `${name}/${CITY_PART}.ndjson.gz`, rows: 0 });
        expect(await bucket.head(bucketKeys.bundleFile(version, file?.path ?? '-'))).not.toBeNull();
      }
      for (const name of MEASURE_PART_FILES) {
        expect(manifest.files.find((f) => f.name === name && f.part === CITY)?.rows, name).toBe(0);
      }
      for (let n = 1; n <= 9; n += 1) {
        expect(check(manifest, `records_gate_0${String(n)}`)?.passed).toBe(true);
      }
      // Gate 10 compares votes bodies only: the city is skipped, the senate compared.
      const gate10 = check(manifest, 'records_gate_10')?.detail ?? '';
      expect(gate10).not.toContain(CITY);
      expect(gate10).toContain(`${SENATE}: staged`);
    },
    CASE_MS,
  );

  it(
    'a stale local output turns the body no_vote_data',
    async () => {
      const { bucket } = world;
      // A run that reads well again, then a build 16 days after it finished with no run between.
      await localRun(bucket, world.files);
      const output = await readLocalOutput(buildCtx(bucket), 'ZZ');
      if (output === null) throw new Error('no local output');
      const later = new Date(Date.parse(output.finishedAt) + 16 * DAY_MS).toISOString();
      await build(world, later);
      const scope = await readScopeOutput(buildCtx(bucket, later), 'ZZ');
      expect(scope?.rows.record_bodies.find((row) => row.source_key === CITY)).toMatchObject({
        coverage: 'no_vote_data',
        coverage_reason: 'stale_output',
        stage: 'off',
      });
      expect(scope?.rows.roll_calls.some((row) => row.body_key === CITY)).toBe(false);
      // Fourteen days after it, the same output is read.
      const within = new Date(Date.parse(output.finishedAt) + 14 * DAY_MS).toISOString();
      await build(world, within);
      const fresh = await readScopeOutput(buildCtx(bucket, within), 'ZZ');
      expect(fresh?.rows.record_bodies.find((row) => row.source_key === CITY)?.coverage).toBe(
        'votes',
      );
    },
    CASE_MS,
  );

  it(
    'nothing reaches the home',
    async () => {
      const { config } = await getTestBucket('data');
      expect(config.bucket).toMatch(/^t-/);
      expect(world.written.length).toBeGreaterThan(0);
      expect(world.written).toContain(recordsPointerKey());
      // The other test bucket stays empty; nothing here writes anywhere but the test bucket.
      const target = (await getTestBucket('target')).bucket;
      const keys: string[] = [];
      for await (const info of target.list('')) keys.push(info.key);
      expect(keys).toEqual([]);
    },
    CASE_MS,
  );
});
