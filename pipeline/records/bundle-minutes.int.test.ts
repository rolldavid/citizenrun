// Minutes bodies in the records bundle, against the test store: the local bundle test's world
// (the directed fixture senate of ZZ and the fixture city's Legistar body), a minutes body of the
// fixture city with two agreed meetings written as the minutes stage writes them, their tags, the
// state's passed minutes draw, `records-build --scope ZZ` and `records-bundle`. The minutes roll
// calls carry where they were read and their grounded sentence, pass the gates, and no minutes row
// carries a direction, a count or a category (L-19). Fixture names, keys and hosts only.
import { gunzipSync } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import { BRollCallSchema } from '@citizenrun/shared/kinds';
import type { KindManifest } from '@citizenrun/shared/kinds';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { loadRecordsFiles } from '../lib/data-files-records.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import { runRecordsBuild } from './build.ts';
import type { RecordsBuildInputs } from './build-inputs.ts';
import { buildContext, fixtureInputs } from './build-testing.ts';
import { runRecordsBundle } from './bundle.ts';
import type { RecordsBundleInputs } from './bundle.ts';
import { readScopeOutput } from './bundle-rows.ts';
import { bundleContext, readManifest, writeLoader } from './bundle-testing.ts';
import { putTagFindings } from './__fixtures__/local-bundle/zz-local-bundle.ts';
import {
  CITY,
  SENATE,
  cityAudits,
  publishWorldPeople,
  senateAudits,
  signedFairness,
  writeSenateHome,
  writeWorldRoot,
} from './__fixtures__/local-bundle/zz-local-world.ts';
import {
  MINUTES_BODY,
  MINUTES_HOST,
  MINUTES_NOW,
  TAG_QUOTE,
  VOTES_QUOTE,
  minutesAudits,
  writeMinutesBodies,
  writeMinutesOutput,
} from './__fixtures__/minutes-bundle/zz-minutes-bundle.ts';

const CASE_MS = 240_000;
const MINUTES_PART = 'legistar_minutes-fixture-city-zz-city-council';

type World = {
  bucket: DataBucket;
  version: string;
  manifest: KindManifest;
};

let world: World;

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
  const bucket = (await getTestBucket('data')).bucket;
  const root = await writeWorldRoot();
  const files = loadRecordsFiles(root);
  const base = await fixtureInputs();
  const fairness = signedFairness(base.rubric);
  const audits = new Map([
    [SENATE, senateAudits()],
    [CITY, cityAudits()],
    // The body's topics show only after a recall check, as every body's do.
    [MINUTES_BODY, { ...cityAudits(), body: MINUTES_BODY }],
  ]);
  const buildInputs: RecordsBuildInputs = {
    ...base,
    bodies: files.bodies ?? [],
    motionRules: files.motionRules,
    fixtureRoot: root,
    audits,
    fairness,
    // The state's latest minutes draw passed 10 days before the build.
    minutesAudits: new Map([['ZZ', minutesAudits('2025-12-10')]]),
  };
  const bundleInputs: RecordsBundleInputs = {
    bodies: files.bodies ?? [],
    rubric: base.rubric,
    labelOverrides: [],
    corrections: [],
    fairness,
    audits,
    issues: base.issueIds,
    socrataVoteSets: null,
  };
  await publishWorldPeople(bucket);
  await writeLoader(bucket);
  await writeSenateHome(bucket, base.rubric);
  // The minutes body, its output of two agreed meetings, and the tag of each selected item.
  const ctx = buildContext(bucket, { now: MINUTES_NOW });
  await writeMinutesBodies(bucket);
  const minutes = await writeMinutesOutput(ctx, { meetings: 2 });
  expect(minutes.versions).toHaveLength(2);
  for (const version of minutes.versions) {
    await putTagFindings(bucket, {
      versionKey: version.source_key,
      textSha256: version.text_sha256 ?? '',
      tags: [{ issue: 'public-money', quote: TAG_QUOTE }],
    });
  }
  const built = await runRecordsBuild(ctx, 'ZZ', {
    inputs: buildInputs,
    localFiles: { legistarClients: files.legistarClients, priorOffice: files.priorOffice },
  });
  expect(built.checks.filter((line) => !line.passed).map((line) => line.name)).toEqual([]);
  const outcome = await runRecordsBundle(bundleContext(bucket, MINUTES_NOW), {
    exportsDir: null,
    artifactDir: null,
    inputs: bundleInputs,
  });
  const version = outcome.published;
  if (version === null) {
    throw new Error(
      `nothing published: ${JSON.stringify(outcome.result.checks.filter((c) => !c.passed))}`,
    );
  }
  world = { bucket, version, manifest: await readManifest(bucket, version) };
}, 600_000);

describe('minutes bodies in the records bundle', () => {
  it(
    "a minutes body's roll calls carry read_from and source_quote and gate-check",
    async () => {
      const { bucket, version, manifest } = world;
      for (let n = 1; n <= 9; n += 1) {
        const name = `records_gate_0${String(n)}`;
        expect(check(manifest, name)?.passed, name).toBe(true);
      }
      for (const kind of ['motion_rules', 'recall', 'people_missing']) {
        expect(check(manifest, `${kind}:${MINUTES_BODY}`)?.passed, kind).toBe(true);
      }
      expect(check(manifest, `recall:${MINUTES_BODY}`)?.detail).toBe('stage=listed; reason=ok');
      expect(manifest.bodies).toContain(MINUTES_BODY);
      const bodies = await rows(bucket, version, 'record_bodies', '');
      expect(bodies.find((row) => row.source_key === MINUTES_BODY)).toMatchObject({
        tier: 'local',
        scope: 'ZZ',
        coverage: 'votes',
        stage: 'listed',
        legistar_client: 'minutes-fixture-city-zz-city-council',
        official_hosts: [MINUTES_HOST],
      });
      const rollCalls = await rows(bucket, version, 'roll_calls', MINUTES_BODY);
      expect(
        manifest.files.find((f) => f.name === 'roll_calls' && f.part === MINUTES_BODY)?.path,
      ).toBe(`roll_calls/${MINUTES_PART}.ndjson.gz`);
      expect(rollCalls).toHaveLength(2);
      for (const row of rollCalls) {
        expect(row).toMatchObject({
          body_key: MINUTES_BODY,
          kind: 'passage',
          read_from: 'minutes',
          source_quote: VOTES_QUOTE,
        });
        expect(String(row.source_url)).toMatch(/^https:\/\/www\.fixture-city\.example\/minutes\//);
        expect(BRollCallSchema.safeParse(row).success).toBe(true);
        // The shape gate's refinement: a minutes row without its sentence is refused.
        expect(BRollCallSchema.safeParse({ ...row, source_quote: null }).success).toBe(false);
      }
      // A structured roll call of the same bundle carries neither field.
      for (const row of await rows(bucket, version, 'roll_calls', SENATE)) {
        expect(row.read_from).toBeUndefined();
        expect(row.source_quote).toBeUndefined();
      }
      const votes = await rows(bucket, version, 'member_votes', MINUTES_BODY);
      expect(votes).toHaveLength(8);
      // The credit names the governments' own hosts, and the dataset is the minutes sites.
      const attribution = Buffer.from(
        (await bucket.getBytes(bucketKeys.bundleFile(version, 'ATTRIBUTION.md'))) ??
          new Uint8Array(),
      ).toString('utf8');
      expect(attribution).toContain(
        `- Minutes published by each government on its own site: ${MINUTES_HOST}`,
      );
      expect(manifest.datasets['minutes-sites']).toMatchObject({
        source_url: `https://${MINUTES_HOST}/`,
      });
    },
    CASE_MS,
  );

  it(
    'no minutes row carries a direction, count or category',
    async () => {
      const { bucket, version } = world;
      const labels = await rows(bucket, version, 'measure_labels', MINUTES_BODY);
      expect(labels).toHaveLength(2);
      for (const label of labels) {
        expect(label).toMatchObject({
          method: 'tag_only',
          issue_id: 'public-money',
          yes_means: null,
          family_id: null,
          clean: null,
          country: null,
        });
      }
      expect(await rows(bucket, version, 'position_claims', MINUTES_BODY)).toEqual([]);
      const body = (await rows(bucket, version, 'record_bodies', '')).find(
        (row) => row.source_key === MINUTES_BODY,
      );
      expect(body).toMatchObject({ composition: null, directed_on: null });
      // The asymmetry line the bundle writes on every body is empty: no yes majority is counted.
      const asymmetry = body?.asymmetry as { by_yes_majority: unknown[] } | null | undefined;
      expect(asymmetry?.by_yes_majority ?? []).toEqual([]);
      expect(body?.stage).not.toBe('directed');
      // Its one rule row is never counted.
      for (const rule of (body?.motion_rules ?? []) as { counted: boolean }[]) {
        expect(rule.counted).toBe(false);
      }
      // The scope output agrees: no claim names the minutes body.
      const scope = await readScopeOutput(buildContext(bucket, { now: MINUTES_NOW }), 'ZZ');
      expect(scope?.rows.position_claims.some((claim) => claim.body_key === MINUTES_BODY)).toBe(
        false,
      );
    },
    CASE_MS,
  );
});
