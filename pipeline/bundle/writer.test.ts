import { rm } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import {
  BElectionSchema,
  BOfficeSchema,
  BResultSchema,
  BUNDLE_LOAD_STATUS_KEY,
  BundleLoadStatusSchema,
  BundleManifestSchema,
} from '@citizenrun/shared';
import type { BResult } from '@citizenrun/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { runStage } from '../lib/runner.ts';
import { loadStageRows } from '../stages/shared/stage-io.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import type { WithholdableFile } from './load-status.ts';
import {
  fixtureStage,
  writeZzStageOutputs,
  zzBundleDeps,
  zzContext,
  zzTemplatesDir,
} from './testing/zz-outputs.ts';
import { runBundle } from './writer.ts';

const PROCESS_START = '2026-12-21T18:44:02.000Z';
const EXPECTED_VERSION = '20261221T184402Z-full';
const tempDirs: string[] = [];

afterAll(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

function fixtureResult(officeKey: string, date: string, extra: Partial<BResult> = {}): BResult {
  return BResultSchema.parse({
    source_key: `${officeKey}|${date}|general|`,
    office_key: officeKey,
    election_key: null,
    election_date: date,
    kind: 'general',
    party: null,
    turnout_class: 'midterm_general',
    total_votes: 1000,
    winner_votes: 600,
    margin_votes: 200,
    contested: true,
    candidates: [
      { name: 'Fixture Winner', party: null, votes: 600, winner: true },
      { name: 'Fixture Runner', party: null, votes: 400, winner: false },
    ],
    certified: true,
    source_url: 'https://example.test/zz/results',
    checked_at: '2026-11-01T00:00:00.000Z',
    ...extra,
  });
}

async function setupRevision1Bucket() {
  const bucket = createMemoryBucket();
  await writeZzStageOutputs(bucket);
  await bucket.putBytes(
    bucketKeys.loaderInfo(),
    Buffer.from(
      JSON.stringify({
        schema_version: 1,
        schema_revision: 1,
        updated_at: '2026-12-21T14:00:00.000Z',
      }),
    ),
    'application/json',
  );
  const templatesDir = await zzTemplatesDir();
  tempDirs.push(templatesDir);
  const setupCtx = await zzContext(bucket, new Date(PROCESS_START), 'zz-withhold-setup');
  const offices =
    (await loadStageRows(setupCtx, 's04-expand', 'ZZ', 'offices', BOfficeSchema)) ?? [];
  const elections =
    (await loadStageRows(setupCtx, 's04-expand', 'ZZ', 'elections', BElectionSchema)) ?? [];
  const election = elections.find((row) => row.kind === 'general');
  const office = offices.find((row) => row.slug === election?.office_key);
  if (election === undefined || office === undefined) {
    throw new Error('Fixture ZZ outputs lack a general election or office');
  }
  const results: BResult[] = [
    fixtureResult(office.slug, election.election_date, {
      source_key: election.source_key,
      kind: election.kind,
    }),
    fixtureResult(office.slug, '2022-11-08', { certified: false }),
  ];
  const stage = fixtureStage(
    's07-results',
    'ZZ',
    { results, unmapped: [], coverage: [] },
    {
      datasets: {
        'medsl-precinct-2024': {
          edition: '2026-05-01',
          downloaded_on: '2026-11-26',
          source_url: 'https://doi.org/10.7910/DVN/NYTPDU',
        },
      },
    },
  );
  expect((await runStage(stage, setupCtx, ['ZZ'], { dryRun: false })).exitCode).toBe(0);
  return { bucket, templatesDir };
}

async function readNdjsonCount(bucket: DataBucket, key: string): Promise<number> {
  const bytes = await bucket.getBytes(key);
  expect(bytes).not.toBeNull();
  return gunzipSync(bytes ?? new Uint8Array())
    .toString('utf8')
    .split('\n')
    .filter((line) => line !== '').length;
}

describe('bundle writer file withholds and load-status clock', () => {
  it('writes results to the edition folder, omits it from manifest.files, records withheld check and logs bundle.file_withheld', async () => {
    const { bucket, templatesDir } = await setupRevision1Bucket();
    await bucket.putJson(
      BUNDLE_LOAD_STATUS_KEY,
      {
        checked_at: '2026-12-21T18:45:10.000Z',
        loads: [
          {
            kind: 'full',
            latest: '20261221T160500Z-full',
            status: 'loaded',
            failed_gate: null,
            active: {
              version: '20261221T160500Z-full',
              loaded_at: '2026-12-21T18:00:00.000Z',
              rows: { results: 500 },
            },
          },
        ],
      },
      BundleLoadStatusSchema,
    );

    const { log, lines } = captureLogger();
    const baseCtx = await zzContext(bucket, new Date(PROCESS_START), 'zz-withhold-run');
    const deps = zzBundleDeps(templatesDir, {
      writerRevision: 1,
      withholds: () =>
        Promise.resolve([
          {
            file: 'results',
            reason: 'Hold out results until upstream state recovery finishes.',
            expires_on: '2027-01-07',
          },
        ]),
      clock: () => new Date('2026-12-21T18:48:00.000Z'),
    });

    const outcome = await runBundle(
      { ...baseCtx, log },
      { kind: 'full', dryRun: false, states: [] },
      deps,
    );
    expect(outcome).toMatchObject({ status: 'published', fullVersion: EXPECTED_VERSION });

    // Still written to the edition folder for offline diagnosis.
    const diagnosticKey = bucketKeys.bundleFile(EXPECTED_VERSION, 'results.ndjson.gz');
    expect(await readNdjsonCount(bucket, diagnosticKey)).toBe(2);

    // Omitted from manifest.files and recorded in checks.
    const manifest = await bucket.getJson(
      bucketKeys.bundleFile(EXPECTED_VERSION, 'manifest.json'),
      BundleManifestSchema,
    );
    expect(manifest).not.toBeNull();
    expect(manifest?.files.some((file) => file.name === 'results')).toBe(false);
    expect(manifest?.files.some((file) => file.name === 'offices')).toBe(true);
    expect(manifest?.files.some((file) => file.name === 'officeholders')).toBe(true);
    expect(manifest?.checks).toContainEqual({
      name: 'withheld:results',
      passed: true,
      detail: 'rows=2,expires=2027-01-07',
    });

    // Logged bundle.file_withheld, accepted the post-start load report, and emitted no false shrink warning.
    expect(
      lines.find((line) => line.parsed.event === 'bundle.file_withheld')?.parsed,
    ).toMatchObject({
      name: 'results',
      rows: 2,
      expires: '2027-01-07',
    });
    expect(lines.some((line) => line.parsed.event === 'bundle.accepted_counts_unavailable')).toBe(
      false,
    );
    expect(lines.some((line) => line.parsed.event === 'bundle.shrink_risk')).toBe(false);
  }, 60_000);

  it('ignores expired committed withholds and supports explicit --withhold results', async () => {
    const { bucket, templatesDir } = await setupRevision1Bucket();
    const baseCtx = await zzContext(bucket, new Date(PROCESS_START), 'zz-expired-run');
    const expiredDeps = zzBundleDeps(templatesDir, {
      writerRevision: 1,
      withholds: () =>
        Promise.resolve([
          {
            file: 'results',
            reason: 'Expired withhold entry.',
            expires_on: '2026-12-20',
          },
        ]),
    });

    const normal = await runBundle(
      baseCtx,
      { kind: 'full', dryRun: false, states: [] },
      expiredDeps,
    );
    expect(normal).toMatchObject({ status: 'published', fullVersion: EXPECTED_VERSION });
    const normalManifest = await bucket.getJson(
      bucketKeys.bundleFile(EXPECTED_VERSION, 'manifest.json'),
      BundleManifestSchema,
    );
    expect(normalManifest?.files.some((file) => file.name === 'results')).toBe(true);
    expect(normalManifest?.checks.some((check) => check.name === 'withheld:results')).toBe(false);

    // Explicit CLI --withhold results omits results even when committed config has no active entry.
    const cliTime = '2026-12-21T18:44:03.000Z';
    const cliVersion = '20261221T184403Z-full';
    const cliCtx = await zzContext(bucket, new Date(cliTime), 'zz-cli-withhold-run');
    const cliOutcome = await runBundle(
      cliCtx,
      { kind: 'full', dryRun: false, states: [], withhold: ['results'] },
      expiredDeps,
    );
    expect(cliOutcome).toMatchObject({ status: 'published', fullVersion: cliVersion });
    const cliManifest = await bucket.getJson(
      bucketKeys.bundleFile(cliVersion, 'manifest.json'),
      BundleManifestSchema,
    );
    expect(cliManifest?.files.some((file) => file.name === 'results')).toBe(false);
    expect(cliManifest?.checks).toContainEqual({
      name: 'withheld:results',
      passed: true,
      detail: 'rows=2,expires=none',
    });
  }, 60_000);

  it('rejects non-withholdable files such as people or forms before publishing', async () => {
    const { bucket, templatesDir } = await setupRevision1Bucket();
    const ctx = await zzContext(bucket, new Date(PROCESS_START), 'zz-bad-withhold');
    const deps = zzBundleDeps(templatesDir, { writerRevision: 1 });

    for (const bad of ['people', 'forms', 'offices']) {
      await expect(
        runBundle(
          ctx,
          { kind: 'full', dryRun: false, states: [], withhold: [bad as WithholdableFile] },
          deps,
        ),
      ).rejects.toThrow(/Cannot withhold bundle file/);
    }
    expect(await bucket.head(bucketKeys.pointer('full'))).toBeNull();
  }, 60_000);
});
