import { createHash } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { gunzipSync, gzipSync } from 'node:zlib';
import {
  BDistrictSchema,
  BElectionSchema,
  BJurisdictionSchema,
  BOfficeSchema,
  BResultSchema,
  BUNDLE_LOAD_STATUS_KEY,
  BundleLoadStatusSchema,
  BundleManifestSchema,
} from '@citizenrun/shared';
import type { BOffice, BOfficeholder, BPerson, BResult } from '@citizenrun/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { box, exactGeometry } from '../__fixtures__/s04/zz-units.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { StageMetaSchema, runStage } from '../lib/runner.ts';
import type { StageId } from '../lib/runner.ts';
import { loadStageRows } from '../stages/shared/stage-io.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import type { WithholdableFile } from './load-status.ts';
import type { Fact } from '../lib/facts.ts';
import { holder as fixtureHolder, person as fixturePerson } from './testing/rows.ts';
import {
  fixtureStage,
  rewriteStageOutput,
  writeZzNationOutputs,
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

async function readNdjsonRows<T>(bucket: DataBucket, key: string): Promise<T[]> {
  const bytes = await bucket.getBytes(key);
  expect(bytes).not.toBeNull();
  return gunzipSync(bytes ?? new Uint8Array())
    .toString('utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as T);
}

async function writeMinimalState(
  bucket: DataBucket,
  state: string,
  fips: string,
  title: string,
  at: string,
): Promise<void> {
  const tag = at.replace(/[^A-Za-z0-9]/gu, '');
  const ctx = await zzContext(bucket, new Date(at), `setup-${state}-${tag}`);
  const jurKey = `state:${state}`;
  const distKey = `tiger:state:${fips}`;
  const geom = exactGeometry(distKey, box(-90, 30, -89, 31));
  const passed = (name: string) => ({ name, passed: true, detail: 'passed' });
  const jur = BJurisdictionSchema.parse({
    source_key: jurKey,
    kind: 'state',
    name: `Fixture ${state}`,
    state,
    census_id: null,
    parent_key: null,
    population: 1000,
    website: null,
    timezone: null,
    budget_cents: null,
    budget_year: null,
    census_active: null,
    label_lng: geom.label_point?.[0] ?? null,
    label_lat: geom.label_point?.[1] ?? null,
    field_meta: {},
  });
  const dist = BDistrictSchema.parse({
    source_key: distKey,
    jurisdiction_key: jurKey,
    name: `Fixture ${state} Statewide`,
    level: 'state',
    geometry_quality: 'exact',
    geom_hash: geom.geom_hash,
    population: 1000,
    population_18: 800,
    lean: null,
    lean_basis: null,
    field_meta: {},
  });
  const office = BOfficeSchema.parse({
    source_key: `${state.toLowerCase()}-governor`,
    slug: `${state.toLowerCase()}-governor`,
    office_type_id: 'governor',
    jurisdiction_key: jurKey,
    district_key: distKey,
    title,
    placeholder: false,
    seats: 1,
    body_size: null,
    seats_up_next: null,
    vacant_seats_up_next: null,
    term_years: 4,
    term_limit_terms: null,
    partisan: true,
    party_selection: null,
    electorate: null,
    pay_annual_cents: null,
    pay_kind: null,
    pay_amount_cents: null,
    pay_period: null,
    pay_change_note: null,
    benefits: null,
    hours_per_week: null,
    full_time: null,
    meeting_times: null,
    fits_day_job: null,
    filing_fee_cents: null,
    signatures_required: null,
    where_to_file: null,
    eligibility: null,
    field_meta: {},
  });
  await runStage(
    fixtureStage(
      's01-base',
      state,
      {
        jurisdictions: [jur],
        districts: [dist],
        district_fallbacks: [],
        geometry: [geom],
        coverage: [],
      },
      {
        checks: [
          passed('listing_header'),
          passed('unit_counts'),
          passed('join_rate'),
          passed(`geometry_valid:${state}`),
        ],
      },
    ),
    ctx,
    [state],
    { dryRun: false },
  );
  await runStage(
    fixtureStage('s02-known', state, {
      offices: [office],
      office_powers: [],
      people: [],
      officeholders: [],
      office_refs: [],
      elections: [],
    }),
    ctx,
    [state],
    { dryRun: false },
  );
  await runStage(
    fixtureStage('s04-expand', state, {
      offices: [],
      office_powers: [],
      elections: [],
      jurisdictions: [],
      districts: [],
      district_fallbacks: [],
      geometry: [],
      office_refs: [],
    }),
    ctx,
    [state],
    { dryRun: false },
  );
  await runStage(
    fixtureStage('s05-deadlines', state, { filing_tracks: [], facts: [] }),
    ctx,
    [state],
    { dryRun: false },
  );
}

describe('bundle writer per-state resilience', () => {
  it('recovers a stale state calendar in-process by rerunning stages 4, 5, and 10', async () => {
    const { bucket, templatesDir } = await setupRevision1Bucket();
    const rerunStages: string[] = [];
    const baseCtx = await zzContext(bucket, new Date(PROCESS_START), 'zz-calendar-recovery');
    await rewriteStageOutput(baseCtx, 's02-known', 'ZZ', { office_refs: (rows) => rows.reverse() });

    const { log, lines } = captureLogger();
    const baseDeps = zzBundleDeps(templatesDir, { writerRevision: 1 });
    const s10Mock = fixtureStage('s10-derive', 'ZZ', {
      people: [],
      person_aliases: [],
      officeholders: [],
      facts: [],
    });
    const deps = {
      ...baseDeps,
      stages: { ...baseDeps.stages, s10: s10Mock },
      async runStage(
        c: Parameters<typeof baseDeps.runStage>[0],
        stage: Parameters<typeof baseDeps.runStage>[1],
        state: string,
        dryRun: boolean,
      ) {
        rerunStages.push(`${stage.id}:${state}`);
        return baseDeps.runStage(c, stage, state, dryRun);
      },
    };

    const outcome = await runBundle(
      { ...baseCtx, log },
      { kind: 'full', dryRun: false, states: [] },
      deps,
    );
    expect(outcome).toMatchObject({ status: 'published', fullVersion: EXPECTED_VERSION });
    expect(rerunStages).toEqual(['s04-expand:ZZ', 's05-deadlines:ZZ', 's10-derive:ZZ']);
    expect(lines.some((line) => line.parsed.event === 'bundle.state_calendar_recovered')).toBe(
      true,
    );
  }, 60_000);

  it('falls back to the last accepted edition for 1 bad state while another state publishes fresh rows', async () => {
    const { bucket, templatesDir } = await setupRevision1Bucket();
    await writeMinimalState(bucket, 'YY', '98', 'YY Governor v1', '2026-12-21T17:00:00.000Z');

    // 1. Publish accepted edition v1 containing both YY and ZZ.
    const v1Time = '2026-12-21T18:00:00.000Z';
    const v1Version = '20261221T180000Z-full';
    const deps = zzBundleDeps(templatesDir, {
      writerRevision: 1,
      clock: () => new Date('2026-12-22T18:05:00.000Z'),
    });
    const first = await runBundle(
      await zzContext(bucket, new Date(v1Time), 'v1-run'),
      { kind: 'full', dryRun: false, states: [] },
      deps,
    );
    expect(first).toMatchObject({ status: 'published', fullVersion: v1Version });

    // Mark v1 as the app's accepted full edition.
    await bucket.putJson(
      BUNDLE_LOAD_STATUS_KEY,
      {
        checked_at: '2026-12-22T18:04:00.000Z',
        loads: [
          {
            kind: 'full',
            latest: v1Version,
            status: 'loaded',
            failed_gate: null,
            active: {
              version: v1Version,
              loaded_at: '2026-12-21T18:10:00.000Z',
              rows: {},
            },
          },
        ],
      },
      BundleLoadStatusSchema,
    );

    // 2. Update YY with fresh data, while breaking ZZ's calendar and failing its in-job recovery.
    await writeMinimalState(bucket, 'YY', '98', 'YY Governor v2 fresh', '2026-12-22T17:00:00.000Z');
    const v2Time = '2026-12-22T18:00:00.000Z';
    const v2Version = '20261222T180000Z-full';
    const v2Ctx = await zzContext(bucket, new Date(v2Time), 'v2-run');
    await rewriteStageOutput(v2Ctx, 's02-known', 'ZZ', { office_refs: (rows) => rows.reverse() });

    const { log, lines } = captureLogger();
    const failingRecoveryDeps = {
      ...deps,
      runStage: () => Promise.resolve({ failedChecks: ['stage_error'] }),
    };
    const second = await runBundle(
      { ...v2Ctx, log },
      { kind: 'full', dryRun: false, states: [] },
      failingRecoveryDeps,
    );
    expect(second).toMatchObject({ status: 'published', fullVersion: v2Version });

    // YY published its fresh v2 row while ZZ fell back cleanly to its accepted v1 rows.
    const offices = await readNdjsonRows<BOffice>(
      bucket,
      bucketKeys.bundleFile(v2Version, 'offices.ndjson.gz'),
    );
    expect(offices.find((o) => o.source_key === 'yy-governor')?.title).toBe('YY Governor v2 fresh');
    expect(offices.some((o) => o.jurisdiction_key === 'state:ZZ')).toBe(true);

    // Structured warning and manifest check name the fallen-back state.
    expect(
      lines.find((line) => line.parsed.event === 'bundle.state_fallback_used')?.parsed,
    ).toMatchObject({
      state: 'ZZ',
      acceptedVersion: v1Version,
      consecutiveDays: 1,
    });
    const manifest = await bucket.getJson(
      bucketKeys.bundleFile(v2Version, 'manifest.json'),
      BundleManifestSchema,
    );
    expect(manifest?.checks.some((c) => c.name === 'state_fallback:ZZ' && c.passed)).toBe(true);
  }, 60_000);

  it('refuses the full edition when more than 10 states fail', async () => {
    const { bucket, templatesDir } = await setupRevision1Bucket();
    const extraStates = [
      ['AA', '81'],
      ['BB', '82'],
      ['CC', '83'],
      ['DD', '84'],
      ['EE', '85'],
      ['FF', '86'],
      ['GG', '87'],
      ['HH', '88'],
      ['II', '89'],
      ['JJ', '90'],
      ['KK', '91'],
    ] as const;
    for (const [st, fips] of extraStates) {
      await writeMinimalState(bucket, st, fips, `${st} Governor`, '2026-12-21T17:00:00.000Z');
      // Rewrite s02-known later so every one of the 11 states has a stale calendar.
      const later = await zzContext(bucket, new Date('2026-12-21T18:00:00.000Z'), `stale-${st}`);
      await rewriteStageOutput(later, 's02-known', st, { offices: (rows) => rows });
    }

    const { log, lines } = captureLogger();
    const deps = zzBundleDeps(templatesDir, {
      writerRevision: 1,
      runStage: () => Promise.resolve({ failedChecks: ['stage_error'] }),
    });
    const outcome = await runBundle(
      { ...(await zzContext(bucket, new Date(PROCESS_START), 'eleven-bad')), log },
      { kind: 'full', dryRun: false, states: [] },
      deps,
    );
    expect(outcome.status).toBe('stopped');
    if (outcome.status === 'stopped') {
      expect(outcome.reason).toBe('checks_failed');
    }
    expect(
      lines.find((line) => line.parsed.event === 'bundle.state_fallback_refused')?.parsed,
    ).toMatchObject({
      tooManyStates: true,
    });
  }, 60_000);

  it('falls back for a state reported in failedStages while publishing healthy states fresh', async () => {
    const { bucket, templatesDir } = await setupRevision1Bucket();
    await writeMinimalState(bucket, 'YY', '98', 'YY Governor v1', '2026-12-21T17:00:00.000Z');

    const v1Version = '20261221T180000Z-full';
    const deps = zzBundleDeps(templatesDir, {
      writerRevision: 1,
      clock: () => new Date('2026-12-22T18:05:00.000Z'),
    });
    expect(
      await runBundle(
        await zzContext(bucket, new Date('2026-12-21T18:00:00.000Z'), 'v1-run'),
        { kind: 'full', dryRun: false, states: [] },
        deps,
      ),
    ).toMatchObject({ status: 'published', fullVersion: v1Version });

    await bucket.putJson(
      BUNDLE_LOAD_STATUS_KEY,
      {
        checked_at: '2026-12-22T18:04:00.000Z',
        loads: [
          {
            kind: 'full',
            latest: v1Version,
            status: 'loaded',
            failed_gate: null,
            active: {
              version: v1Version,
              loaded_at: '2026-12-21T18:10:00.000Z',
              rows: {},
            },
          },
        ],
      },
      BundleLoadStatusSchema,
    );

    await writeMinimalState(bucket, 'YY', '98', 'YY Governor v2 fresh', '2026-12-22T17:00:00.000Z');
    const v2Version = '20261222T180000Z-full';
    const { log, lines } = captureLogger();
    const second = await runBundle(
      { ...(await zzContext(bucket, new Date('2026-12-22T18:00:00.000Z'), 'v2-run')), log },
      { kind: 'full', dryRun: false, states: [], failedStages: ['s04-expand:ZZ'] },
      deps,
    );
    expect(second).toMatchObject({ status: 'published', fullVersion: v2Version });
    expect(
      lines.find((line) => line.parsed.event === 'bundle.state_fallback_used')?.parsed,
    ).toMatchObject({
      state: 'ZZ',
      acceptedVersion: v1Version,
      reasons: ['stage_not_run:s04-expand:ZZ'],
    });
    const offices = await readNdjsonRows<BOffice>(
      bucket,
      bucketKeys.bundleFile(v2Version, 'offices.ndjson.gz'),
    );
    expect(offices.find((o) => o.source_key === 'yy-governor')?.title).toBe('YY Governor v2 fresh');
  }, 60_000);

  async function corruptStageFileWithBadLine(
    bucket: DataBucket,
    stage: StageId,
    state: string,
    fileName: string,
    badLine: string,
  ): Promise<void> {
    const metaKey = bucketKeys.stageMeta(stage, state);
    const meta = await bucket.getJson(metaKey, StageMetaSchema);
    expect(meta).not.toBeNull();
    if (meta === null) throw new Error('expected stage meta');
    const fileKey = bucketKeys.stageOut(stage, state, `${fileName}.ndjson.gz`);
    const existing = await bucket.getBytes(fileKey);
    const existingText = existing ? gunzipSync(existing).toString('utf8') : '';
    const nextText = `${existingText}${existingText.endsWith('\n') || existingText === '' ? '' : '\n'}${badLine}\n`;
    const nextBytes = gzipSync(Buffer.from(nextText, 'utf8'));
    const sha256 = createHash('sha256').update(nextBytes).digest('hex');
    await bucket.putBytes(fileKey, nextBytes, 'application/gzip');
    const nextMeta = {
      ...meta,
      files: meta.files.map((f) =>
        f.name === fileName
          ? {
              ...f,
              sha256,
              rows: nextText.split('\n').filter((line) => line !== '').length,
            }
          : f,
      ),
    };
    await bucket.putJson(metaKey, nextMeta, StageMetaSchema);
  }

  it('hands a state with an invalid core stage file line to per-state fallback without aborting the country edition', async () => {
    const { bucket, templatesDir } = await setupRevision1Bucket();
    await writeMinimalState(bucket, 'YY', '98', 'YY Governor v1', '2026-12-21T17:00:00.000Z');

    const v1Version = '20261221T180000Z-full';
    const deps = zzBundleDeps(templatesDir, {
      writerRevision: 1,
      clock: () => new Date('2026-12-22T18:05:00.000Z'),
    });
    expect(
      await runBundle(
        await zzContext(bucket, new Date('2026-12-21T18:00:00.000Z'), 'v1-core-bad-line'),
        { kind: 'full', dryRun: false, states: [] },
        deps,
      ),
    ).toMatchObject({ status: 'published', fullVersion: v1Version });

    await bucket.putJson(
      BUNDLE_LOAD_STATUS_KEY,
      {
        checked_at: '2026-12-22T18:04:00.000Z',
        loads: [
          {
            kind: 'full',
            latest: v1Version,
            status: 'loaded',
            failed_gate: null,
            active: {
              version: v1Version,
              loaded_at: '2026-12-21T18:10:00.000Z',
              rows: {},
            },
          },
        ],
      },
      BundleLoadStatusSchema,
    );

    // Update YY fresh, and inject one invalid JSON line into ZZ's core s04-expand/offices file.
    await writeMinimalState(bucket, 'YY', '98', 'YY Governor v2 fresh', '2026-12-22T17:00:00.000Z');
    await corruptStageFileWithBadLine(bucket, 's04-expand', 'ZZ', 'offices', '{not valid json');

    const v2Version = '20261222T180000Z-full';
    const { log, lines } = captureLogger();
    const second = await runBundle(
      {
        ...(await zzContext(bucket, new Date('2026-12-22T18:00:00.000Z'), 'v2-core-bad-line')),
        log,
      },
      { kind: 'full', dryRun: false, states: [] },
      deps,
    );
    expect(second).toMatchObject({ status: 'published', fullVersion: v2Version });

    expect(
      lines.find((line) => line.parsed.event === 'bundle.stage_file_held')?.parsed,
    ).toMatchObject({
      state: 'ZZ',
      stage: 's04-expand',
      file: 'offices',
      kind: 'core',
    });
    expect(
      lines.find((line) => line.parsed.event === 'bundle.state_fallback_used')?.parsed,
    ).toMatchObject({
      state: 'ZZ',
      acceptedVersion: v1Version,
      reasons: ['stage_file_held:s04-expand:offices'],
    });
    const offices = await readNdjsonRows<BOffice>(
      bucket,
      bucketKeys.bundleFile(v2Version, 'offices.ndjson.gz'),
    );
    expect(offices.find((o) => o.source_key === 'yy-governor')?.title).toBe('YY Governor v2 fresh');
    expect(offices.some((o) => o.jurisdiction_key === 'state:ZZ')).toBe(true);
    const manifest = await bucket.getJson(
      bucketKeys.bundleFile(v2Version, 'manifest.json'),
      BundleManifestSchema,
    );
    expect(manifest?.states).toEqual(['YY', 'ZZ']);
  }, 60_000);

  it('carries forward accepted additive stage rows when one state additive file has a bad schema line', async () => {
    const { bucket, templatesDir } = await setupRevision1Bucket();
    await writeMinimalState(bucket, 'YY', '98', 'YY Governor v1', '2026-12-21T17:00:00.000Z');

    const v1Version = '20261221T180000Z-full';
    const deps = zzBundleDeps(templatesDir, {
      writerRevision: 1,
      clock: () => new Date('2026-12-22T18:05:00.000Z'),
    });
    expect(
      await runBundle(
        await zzContext(bucket, new Date('2026-12-21T18:00:00.000Z'), 'v1-additive-bad-line'),
        { kind: 'full', dryRun: false, states: [] },
        deps,
      ),
    ).toMatchObject({ status: 'published', fullVersion: v1Version });

    await bucket.putJson(
      BUNDLE_LOAD_STATUS_KEY,
      {
        checked_at: '2026-12-22T18:04:00.000Z',
        loads: [
          {
            kind: 'full',
            latest: v1Version,
            status: 'loaded',
            failed_gate: null,
            active: {
              version: v1Version,
              loaded_at: '2026-12-21T18:10:00.000Z',
              rows: {},
            },
          },
        ],
      },
      BundleLoadStatusSchema,
    );

    // Update YY fresh, and inject one schema-invalid line into ZZ's additive s07-results file.
    await writeMinimalState(bucket, 'YY', '98', 'YY Governor v2 fresh', '2026-12-22T17:00:00.000Z');
    await corruptStageFileWithBadLine(
      bucket,
      's07-results',
      'ZZ',
      'results',
      JSON.stringify({ source_key: 'bad-result-row', office_key: '' }),
    );

    const v2Version = '20261222T180000Z-full';
    const { log, lines } = captureLogger();
    const second = await runBundle(
      {
        ...(await zzContext(bucket, new Date('2026-12-22T18:00:00.000Z'), 'v2-additive-bad-line')),
        log,
      },
      { kind: 'full', dryRun: false, states: [] },
      deps,
    );
    expect(second).toMatchObject({ status: 'published', fullVersion: v2Version });

    // Additive stage was held (NOT full-state fallback!) and ZZ's 2 accepted results were carried forward.
    expect(
      lines.find((line) => line.parsed.event === 'bundle.stage_file_held')?.parsed,
    ).toMatchObject({
      state: 'ZZ',
      stage: 's07-results',
      file: 'results',
      kind: 'additive',
    });
    expect(lines.some((line) => line.parsed.event === 'bundle.state_fallback_used')).toBe(false);
    expect(
      lines.find((line) => line.parsed.event === 'bundle.additive_stage_carried_forward')?.parsed,
    ).toMatchObject({
      state: 'ZZ',
      stage: 's07-results',
      acceptedVersion: v1Version,
      count: 2,
    });
    const results = await readNdjsonRows<BResult>(
      bucket,
      bucketKeys.bundleFile(v2Version, 'results.ndjson.gz'),
    );
    expect(results).toHaveLength(2);
    const offices = await readNdjsonRows<BOffice>(
      bucket,
      bucketKeys.bundleFile(v2Version, 'offices.ndjson.gz'),
    );
    expect(offices.find((o) => o.source_key === 'yy-governor')?.title).toBe('YY Governor v2 fresh');
  }, 60_000);

  it('treats s10-derive as a required core file so a bad line triggers per-state fallback and preserves derived holders', async () => {
    const { bucket, templatesDir } = await setupRevision1Bucket();
    await writeMinimalState(bucket, 'YY', '98', 'YY Governor v1', '2026-12-21T17:00:00.000Z');
    const setupCtx = await zzContext(bucket, new Date('2026-12-21T17:30:00.000Z'), 's10-setup');
    const zzOffices =
      (await loadStageRows(setupCtx, 's04-expand', 'ZZ', 'offices', BOfficeSchema)) ?? [];
    const targetOffice = zzOffices[0];
    if (targetOffice === undefined) throw new Error('expected ZZ office');

    const derivedPerson = fixturePerson('derived:zz-winner-1', {
      slug: 'zz-derived-winner',
      name: 'Derived Winner',
      first_name: 'Derived',
      last_name: 'Winner',
    });
    const derivedHolder = fixtureHolder(targetOffice.slug, derivedPerson.source_key, {
      since: '2026-12-01',
      until: '2030-12-01',
    });
    const s10Stage = fixtureStage('s10-derive', 'ZZ', {
      people: [derivedPerson],
      person_aliases: [],
      officeholders: [derivedHolder],
      facts: [],
    });
    expect((await runStage(s10Stage, setupCtx, ['ZZ'], { dryRun: false })).exitCode).toBe(0);

    const v1Version = '20261221T180000Z-full';
    const deps = zzBundleDeps(templatesDir, {
      writerRevision: 1,
      clock: () => new Date('2026-12-22T18:05:00.000Z'),
    });
    expect(
      await runBundle(
        await zzContext(bucket, new Date('2026-12-21T18:00:00.000Z'), 'v1-s10-derive'),
        { kind: 'full', dryRun: false, states: [] },
        deps,
      ),
    ).toMatchObject({ status: 'published', fullVersion: v1Version });

    await bucket.putJson(
      BUNDLE_LOAD_STATUS_KEY,
      {
        checked_at: '2026-12-22T18:04:00.000Z',
        loads: [
          {
            kind: 'full',
            latest: v1Version,
            status: 'loaded',
            failed_gate: null,
            active: {
              version: v1Version,
              loaded_at: '2026-12-21T18:10:00.000Z',
              rows: {},
            },
          },
        ],
      },
      BundleLoadStatusSchema,
    );

    await writeMinimalState(bucket, 'YY', '98', 'YY Governor v2 fresh', '2026-12-22T17:00:00.000Z');
    await corruptStageFileWithBadLine(bucket, 's10-derive', 'ZZ', 'officeholders', '{broken json');

    const v2Version = '20261222T180000Z-full';
    const { log, lines } = captureLogger();
    const second = await runBundle(
      {
        ...(await zzContext(bucket, new Date('2026-12-22T18:00:00.000Z'), 'v2-s10-derive')),
        log,
      },
      { kind: 'full', dryRun: false, states: [] },
      deps,
    );
    expect(second).toMatchObject({ status: 'published', fullVersion: v2Version });
    expect(
      lines.find((line) => line.parsed.event === 'bundle.stage_file_held')?.parsed,
    ).toMatchObject({
      state: 'ZZ',
      stage: 's10-derive',
      file: 'officeholders',
      kind: 'core',
    });
    expect(
      lines.find((line) => line.parsed.event === 'bundle.state_fallback_used')?.parsed,
    ).toMatchObject({
      state: 'ZZ',
      acceptedVersion: v1Version,
      reasons: ['stage_file_held:s10-derive:officeholders'],
    });
    const holders = await readNdjsonRows<BOfficeholder>(
      bucket,
      bucketKeys.bundleFile(v2Version, 'officeholders.ndjson.gz'),
    );
    expect(holders.some((h) => h.person_key === 'derived:zz-winner-1')).toBe(true);
    const people = await readNdjsonRows<BPerson>(
      bucket,
      bucketKeys.bundleFile(v2Version, 'people.ndjson.gz'),
    );
    expect(people.some((p) => p.source_key === 'derived:zz-winner-1')).toBe(true);
    const offices = await readNdjsonRows<BOffice>(
      bucket,
      bucketKeys.bundleFile(v2Version, 'offices.ndjson.gz'),
    );
    expect(offices.find((o) => o.source_key === 'yy-governor')?.title).toBe('YY Governor v2 fresh');
  }, 60_000);

  it('treats s06-extract as a required core file so a bad line triggers per-state fallback and preserves extracted facts', async () => {
    const { bucket, templatesDir } = await setupRevision1Bucket();
    await writeMinimalState(bucket, 'YY', '98', 'YY Governor v1', '2026-12-21T17:00:00.000Z');
    const setupCtx = await zzContext(bucket, new Date('2026-12-21T17:30:00.000Z'), 's06-setup');
    const zzOffices =
      (await loadStageRows(setupCtx, 's04-expand', 'ZZ', 'offices', BOfficeSchema)) ?? [];
    const targetOffice = zzOffices.find(
      (o) => o.pay_annual_cents === null && o.pay_amount_cents === null,
    );
    if (targetOffice === undefined) throw new Error('expected payless ZZ office');

    const extractedFact: Fact = {
      table: 'offices',
      key: targetOffice.slug,
      field: 'pay_annual_cents',
      value: 1_200_000,
      origin: 's06-extract',
      evidence: {
        kind: 'page',
        value: 1_200_000,
        source_url: 'https://example.test/zz/pay',
        quote: 'Annual salary is $12,000.',
        rule_citation: null,
        checked_at: '2026-12-21T17:00:00.000Z',
      },
    };
    const s06Stage = fixtureStage(
      's06-extract',
      'ZZ',
      { facts: [extractedFact], notices: [], holders: [] },
      {
        checks: [{ name: 'extraction', passed: true, detail: 'units_extracted=1 units_queued=1' }],
      },
    );
    expect((await runStage(s06Stage, setupCtx, ['ZZ'], { dryRun: false })).exitCode).toBe(0);

    const v1Version = '20261221T180000Z-full';
    const deps = zzBundleDeps(templatesDir, {
      writerRevision: 1,
      clock: () => new Date('2026-12-22T18:05:00.000Z'),
    });
    expect(
      await runBundle(
        await zzContext(bucket, new Date('2026-12-21T18:00:00.000Z'), 'v1-s06-extract'),
        { kind: 'full', dryRun: false, states: [] },
        deps,
      ),
    ).toMatchObject({ status: 'published', fullVersion: v1Version });

    await bucket.putJson(
      BUNDLE_LOAD_STATUS_KEY,
      {
        checked_at: '2026-12-22T18:04:00.000Z',
        loads: [
          {
            kind: 'full',
            latest: v1Version,
            status: 'loaded',
            failed_gate: null,
            active: {
              version: v1Version,
              loaded_at: '2026-12-21T18:10:00.000Z',
              rows: {},
            },
          },
        ],
      },
      BundleLoadStatusSchema,
    );

    await writeMinimalState(bucket, 'YY', '98', 'YY Governor v2 fresh', '2026-12-22T17:00:00.000Z');
    await corruptStageFileWithBadLine(bucket, 's06-extract', 'ZZ', 'facts', '{not valid json');

    const v2Version = '20261222T180000Z-full';
    const { log, lines } = captureLogger();
    const second = await runBundle(
      {
        ...(await zzContext(bucket, new Date('2026-12-22T18:00:00.000Z'), 'v2-s06-extract')),
        log,
      },
      { kind: 'full', dryRun: false, states: [] },
      deps,
    );
    expect(second).toMatchObject({ status: 'published', fullVersion: v2Version });
    expect(
      lines.find((line) => line.parsed.event === 'bundle.stage_file_held')?.parsed,
    ).toMatchObject({
      state: 'ZZ',
      stage: 's06-extract',
      file: 'facts',
      kind: 'core',
    });
    expect(
      lines.find((line) => line.parsed.event === 'bundle.state_fallback_used')?.parsed,
    ).toMatchObject({
      state: 'ZZ',
      acceptedVersion: v1Version,
      reasons: ['stage_file_held:s06-extract:facts'],
    });
    const offices = await readNdjsonRows<BOffice>(
      bucket,
      bucketKeys.bundleFile(v2Version, 'offices.ndjson.gz'),
    );
    expect(offices.find((o) => o.slug === targetOffice.slug)?.pay_annual_cents).toBe(1_200_000);
    expect(offices.find((o) => o.source_key === 'yy-governor')?.title).toBe('YY Governor v2 fresh');
  }, 60_000);

  it('stops with checks_failed when an additive file is held and no accepted edition can be read', async () => {
    const { bucket, templatesDir } = await setupRevision1Bucket();
    const deps = zzBundleDeps(templatesDir, {
      writerRevision: 1,
      clock: () => new Date('2026-12-22T18:05:00.000Z'),
    });

    // Case A: load status missing (no accepted edition exists).
    await corruptStageFileWithBadLine(
      bucket,
      's07-results',
      'ZZ',
      'results',
      JSON.stringify({ source_key: 'bad-result-row', office_key: '' }),
    );
    const { log: logMissing, lines: linesMissing } = captureLogger();
    const missingOutcome = await runBundle(
      {
        ...(await zzContext(bucket, new Date('2026-12-22T18:00:00.000Z'), 'no-accepted-additive')),
        log: logMissing,
      },
      { kind: 'full', dryRun: false, states: [] },
      deps,
    );
    expect(missingOutcome).toMatchObject({
      status: 'stopped',
      reason: 'checks_failed',
      failed: ['stage_file_held:ZZ:s07-results'],
    });
    expect(
      linesMissing.find((line) => line.parsed.event === 'bundle.additive_fallback_unavailable')
        ?.parsed,
    ).toMatchObject({
      heldStates: ['ZZ'],
    });

    // Case B: accepted edition exists in load status, but its results file fails to parse.
    const { bucket: bucket2, templatesDir: templatesDir2 } = await setupRevision1Bucket();
    const v1Version = '20261221T180000Z-full';
    const deps2 = zzBundleDeps(templatesDir2, {
      writerRevision: 1,
      clock: () => new Date('2026-12-22T18:05:00.000Z'),
    });
    expect(
      await runBundle(
        await zzContext(bucket2, new Date('2026-12-21T18:00:00.000Z'), 'v1-unparseable-accepted'),
        { kind: 'full', dryRun: false, states: [] },
        deps2,
      ),
    ).toMatchObject({ status: 'published', fullVersion: v1Version });

    await bucket2.putJson(
      BUNDLE_LOAD_STATUS_KEY,
      {
        checked_at: '2026-12-22T18:04:00.000Z',
        loads: [
          {
            kind: 'full',
            latest: v1Version,
            status: 'loaded',
            failed_gate: null,
            active: {
              version: v1Version,
              loaded_at: '2026-12-21T18:10:00.000Z',
              rows: {},
            },
          },
        ],
      },
      BundleLoadStatusSchema,
    );

    // Corrupt accepted edition's results.ndjson.gz AND update its manifest sha256 so hash matches but parse fails.
    const manifestKey = bucketKeys.bundleFile(v1Version, 'manifest.json');
    const v1Manifest = await bucket2.getJson(manifestKey, BundleManifestSchema);
    if (v1Manifest === null) throw new Error('expected v1 manifest');
    const badResultsBytes = gzipSync(Buffer.from('{not valid json\n', 'utf8'));
    const badResultsSha = createHash('sha256').update(badResultsBytes).digest('hex');
    await bucket2.putBytes(
      bucketKeys.bundleFile(v1Version, 'results.ndjson.gz'),
      badResultsBytes,
      'application/gzip',
    );
    await bucket2.putJson(
      manifestKey,
      {
        ...v1Manifest,
        files: v1Manifest.files.map((f) =>
          f.name === 'results'
            ? { ...f, sha256: badResultsSha, bytes: badResultsBytes.byteLength }
            : f,
        ),
      },
      BundleManifestSchema,
    );

    await corruptStageFileWithBadLine(
      bucket2,
      's07-results',
      'ZZ',
      'results',
      JSON.stringify({ source_key: 'bad-result-row', office_key: '' }),
    );
    const { log: logCorrupt, lines: linesCorrupt } = captureLogger();
    const corruptOutcome = await runBundle(
      {
        ...(await zzContext(bucket2, new Date('2026-12-22T18:00:00.000Z'), 'corrupt-accepted')),
        log: logCorrupt,
      },
      { kind: 'full', dryRun: false, states: [] },
      deps2,
    );
    expect(corruptOutcome).toMatchObject({
      status: 'stopped',
      reason: 'checks_failed',
      failed: ['stage_file_held:ZZ:s07-results'],
    });
    expect(
      linesCorrupt.find((line) => line.parsed.event === 'bundle.additive_fallback_unavailable')
        ?.parsed,
    ).toMatchObject({
      heldStates: ['ZZ'],
      acceptedVersion: v1Version,
      reason: 'accepted_file_unverified:results',
    });
  }, 60_000);

  it('catches StageFileInvalid in readNation and carries nation rows from the last accepted edition with an alarm', async () => {
    const { bucket, templatesDir } = await setupRevision1Bucket();
    await writeZzNationOutputs(bucket);
    await writeMinimalState(bucket, 'YY', '98', 'YY Governor v1', '2026-12-21T17:00:00.000Z');

    const v1Version = '20261221T180000Z-full';
    const deps = zzBundleDeps(templatesDir, {
      writerRevision: 1,
      clock: () => new Date('2026-12-22T18:05:00.000Z'),
    });
    expect(
      await runBundle(
        await zzContext(bucket, new Date('2026-12-21T18:00:00.000Z'), 'v1-nation-fallback'),
        { kind: 'full', dryRun: false, states: [] },
        deps,
      ),
    ).toMatchObject({ status: 'published', fullVersion: v1Version });

    await bucket.putJson(
      BUNDLE_LOAD_STATUS_KEY,
      {
        checked_at: '2026-12-22T18:04:00.000Z',
        loads: [
          {
            kind: 'full',
            latest: v1Version,
            status: 'loaded',
            failed_gate: null,
            active: {
              version: v1Version,
              loaded_at: '2026-12-21T18:10:00.000Z',
              rows: {},
            },
          },
        ],
      },
      BundleLoadStatusSchema,
    );

    // Update YY fresh, and inject one bad line into s02-known/US (people).
    await writeMinimalState(bucket, 'YY', '98', 'YY Governor v2 fresh', '2026-12-22T17:00:00.000Z');
    await corruptStageFileWithBadLine(bucket, 's02-known', 'US', 'people', '{bad json line');

    const v2Version = '20261222T180000Z-full';
    const { log, lines } = captureLogger();
    const second = await runBundle(
      {
        ...(await zzContext(bucket, new Date('2026-12-22T18:00:00.000Z'), 'v2-nation-fallback')),
        log,
      },
      { kind: 'full', dryRun: false, states: [] },
      deps,
    );
    expect(second).toMatchObject({ status: 'published', fullVersion: v2Version });
    expect(
      lines.find((line) => line.parsed.event === 'bundle.stage_file_held')?.parsed,
    ).toMatchObject({
      state: 'US',
      stage: 's02-known',
      file: 'people',
      kind: 'core',
    });
    expect(
      lines.find((line) => line.parsed.event === 'bundle.nation_fallback_used')?.parsed,
    ).toMatchObject({
      state: 'US',
      acceptedVersion: v1Version,
      reasons: ['stage_file_held:s02-known:people'],
    });

    const manifest = await bucket.getJson(
      bucketKeys.bundleFile(v2Version, 'manifest.json'),
      BundleManifestSchema,
    );
    expect(manifest?.states).toEqual(['YY', 'ZZ']);
    expect(manifest?.checks.some((c) => c.name === 'nation_fallback_alarm:US' && c.passed)).toBe(
      true,
    );

    const offices = await readNdjsonRows<BOffice>(
      bucket,
      bucketKeys.bundleFile(v2Version, 'offices.ndjson.gz'),
    );
    expect(offices.find((o) => o.source_key === 'yy-governor')?.title).toBe('YY Governor v2 fresh');
    expect(offices.some((o) => o.jurisdiction_key === 'nation:US')).toBe(true);
  }, 60_000);
});
