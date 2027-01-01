import { createHash } from 'node:crypto';
import { readFile, rm } from 'node:fs/promises';
import { gunzipSync, gzipSync } from 'node:zlib';
import {
  BElectionSchema,
  BOfficeSchema,
  BPartySchema,
  BPersonMergeSchema,
  BPersonSchema,
  BResultSchema,
  BUNDLE_LOAD_STATUS_KEY,
  BundleLoadStatusSchema,
  BundleManifestSchema,
  FILE_FIRST_REVISION,
  partsBehindOf,
  personPairKey,
} from '@citizenrun/shared';
import type {
  BFiling,
  BOffice,
  BOfficeholder,
  BParty,
  BPerson,
  BPersonMerge,
  BResult,
} from '@citizenrun/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { parse, stringify } from 'yaml';
import { runFilings } from '../filings/run.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { StageMetaSchema, runStage } from '../lib/runner.ts';
import type { RunContext, StageId } from '../lib/runner.ts';
import { loadSlugRegistry, saveSlugRegistry } from '../lib/slug.ts';
import { InventoryRowSchema } from '../stages/contests/inventory.ts';
import { OfficeRefRowSchema } from '../stages/shared/office-ref.ts';
import { loadStageRows } from '../stages/shared/stage-io.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { fakeAdapter, filingsRunContext, fixtureParsedFiling } from '../testing/filings.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import type { WithholdableFile } from './load-status.ts';
import type { Fact } from '../lib/facts.ts';
import { writeMinimalState } from './testing/editions.ts';
import { holder as fixtureHolder, person as fixturePerson } from './testing/rows.ts';
import {
  ZZ_TEMPLATE_FIXTURE,
  fixtureStage,
  rewriteStageOutput,
  writeZzNationOutputs,
  writeZzStageOutputs,
  zzBundleDeps,
  zzContext,
  zzTemplatesDir,
} from './testing/zz-outputs.ts';
import { assemble, createBundleAssembler } from './assemble.ts';
import { DIRECTORY_FUNNEL_FILE } from './directory-funnel.ts';
import { planGeometry, planGeometryAsync } from './geometry.ts';
import {
  PARTY_LABELS_FILE,
  mergeRecordActivityScopes,
  readBlockedHostsByState,
  readBundleNationalTables,
  readBundleStaticInputs,
  readInputs,
  readNation,
  readOneState,
  readRecordActivityScope,
} from './inputs.ts';
import { LISTING_DATASET } from '../sources/census-gus.ts';
import { applyPrecinctRamp } from './merge.ts';
import { extractAssemblyMetadata, runBundle, stripStateInputsForCoverage } from './writer.ts';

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

  it('writes the older filings of a fallen-back state as no list read, also when both have as many rows', async () => {
    const { bucket, templatesDir } = await setupRevision1Bucket();
    await bucket.putBytes(
      bucketKeys.loaderInfo(),
      Buffer.from(
        JSON.stringify({
          schema_version: 1,
          schema_revision: 3,
          updated_at: '2026-12-21T14:00:00.000Z',
        }),
      ),
      'application/json',
    );
    const readList = async (at: string, names: readonly string[]) => {
      const adapter = fakeAdapter({
        id: 'zz-alpha',
        state: 'ZZ',
        class: 'single_file',
        conditional: true,
        bodies: [Buffer.from(names.join('\n'))],
        rows: () => ({
          rows: names.map((name) => fixtureParsedFiling({ name })),
          errors: 0,
          partyLabels: [],
          statusLabels: [],
        }),
      });
      const result = await runFilings(filingsRunContext({ bucket, now: at }), {
        sources: ['zz-alpha'],
        states: null,
        fromArchive: false,
        dryRun: false,
        adapters: [adapter],
        writerRevision: 2,
      });
      expect(['full', 'not_modified']).toContain(result.outcomes[0]?.outcome);
    };
    const night = async (at: string, extra: Partial<Parameters<typeof zzBundleDeps>[1]> = {}) => {
      const outcome = await runBundle(
        await zzContext(bucket, new Date(at), `older-filings-${at.slice(8, 10)}`),
        { kind: 'full', dryRun: false, states: [] },
        zzBundleDeps(templatesDir, {
          writerRevision: 3,
          filingAdapters: [{ id: 'zz-alpha', state: 'ZZ' }],
          clock: () => new Date('2026-12-22T18:05:00.000Z'),
          ...extra,
        }),
      );
      if (outcome.status !== 'published') {
        throw new Error('the edition was not published');
      }
      const version = outcome.fullVersion ?? '';
      const manifest = await bucket.getJson(
        bucketKeys.bundleFile(version, 'manifest.json'),
        BundleManifestSchema,
      );
      const filings = await readNdjsonRows<BFiling>(
        bucket,
        bucketKeys.bundleFile(version, 'filings.ndjson.gz'),
      );
      return {
        version,
        names: filings.map((row) => row.raw.name),
        sources: manifest?.filing_sources,
        read: manifest?.checks.filter((check) => check.name.startsWith('filings_')),
      };
    };

    await readList('2026-12-21T17:30:00.000Z', ['Ana Fixture', 'Bo Fixture']);
    const accepted = await night('2026-12-21T18:00:00.000Z');
    expect(accepted.sources).toMatchObject([{ source: 'zz-alpha', snapshot: 'full', rows: 2 }]);
    expect(accepted.read).toHaveLength(1);
    await bucket.putJson(
      BUNDLE_LOAD_STATUS_KEY,
      {
        checked_at: '2026-12-22T18:04:00.000Z',
        loads: [
          {
            kind: 'full',
            latest: accepted.version,
            status: 'loaded',
            failed_gate: null,
            active: {
              version: accepted.version,
              loaded_at: '2026-12-21T18:10:00.000Z',
              rows: {},
            },
          },
        ],
      },
      BundleLoadStatusSchema,
    );
    // Another file hash with the same rows makes the calendar stale, and its recovery fails.
    await rewriteStageOutput(
      await zzContext(bucket, new Date('2026-12-22T17:00:00.000Z'), 'older-filings-stale'),
      's02-known',
      'ZZ',
      { office_refs: (rows) => rows.reverse() },
    );
    for (const day of ['22', '23']) {
      await readList(`2026-12-${day}T17:30:00.000Z`, ['Ana Fixture', 'Carl Fixture']);
      const older = await night(`2026-12-${day}T18:00:00.000Z`, {
        runStage: () => Promise.resolve({ failedChecks: ['stage_error'] }),
      });
      expect(older.names).toEqual(['Ana Fixture', 'Bo Fixture']);
      expect(older.sources).toMatchObject([
        { source: 'zz-alpha', state: 'ZZ', snapshot: 'none', rows: 2 },
      ]);
      expect(older.read).toEqual([]);
    }
  }, 60_000);

  it('publishes healthy states fresh when 11 states fail and falls back the 11 failed states', async () => {
    const { bucket, templatesDir } = await setupRevision1Bucket();
    await writeMinimalState(bucket, 'YY', '98', 'YY Governor v1', '2026-12-21T17:00:00.000Z');
    const elevenExtra = [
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
    ] as const;
    for (const [st, fips] of elevenExtra) {
      await writeMinimalState(bucket, st, fips, `${st} Governor v1`, '2026-12-21T17:00:00.000Z');
    }

    const v1Version = '20261221T180000Z-full';
    const deps = zzBundleDeps(templatesDir, {
      writerRevision: 1,
      clock: () => new Date('2026-12-22T18:05:00.000Z'),
    });
    expect(
      await runBundle(
        await zzContext(bucket, new Date('2026-12-21T18:00:00.000Z'), 'v1-eleven-run'),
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

    // Update YY fresh while 11 states (ZZ + AA..JJ) fail.
    await writeMinimalState(bucket, 'YY', '98', 'YY Governor v2 fresh', '2026-12-22T17:00:00.000Z');
    const failedEleven = ['ZZ', ...elevenExtra.map(([st]) => st)];
    const v2Version = '20261222T180000Z-full';
    const { log, lines } = captureLogger();
    const second = await runBundle(
      { ...(await zzContext(bucket, new Date('2026-12-22T18:00:00.000Z'), 'v2-eleven-run')), log },
      {
        kind: 'full',
        dryRun: false,
        states: [],
        failedStages: failedEleven.map((st) => `s04-expand:${st}`),
      },
      deps,
    );
    expect(second).toMatchObject({ status: 'published', fullVersion: v2Version });

    const offices = await readNdjsonRows<BOffice>(
      bucket,
      bucketKeys.bundleFile(v2Version, 'offices.ndjson.gz'),
    );
    expect(offices.find((o) => o.source_key === 'yy-governor')?.title).toBe('YY Governor v2 fresh');
    for (const [st] of elevenExtra) {
      expect(offices.find((o) => o.source_key === `${st.toLowerCase()}-governor`)?.title).toBe(
        `${st} Governor v1`,
      );
    }
    const fallbackLogs = lines.filter((line) => line.parsed.event === 'bundle.state_fallback_used');
    expect(fallbackLogs).toHaveLength(11);
    const manifest = await bucket.getJson(
      bucketKeys.bundleFile(v2Version, 'manifest.json'),
      BundleManifestSchema,
    );
    for (const st of failedEleven) {
      expect(manifest?.checks.some((c) => c.name === `state_fallback:${st}` && c.passed)).toBe(
        true,
      );
    }
  }, 60_000);

  it('refuses the full edition when more than 40 states fail', async () => {
    const { bucket, templatesDir } = await setupRevision1Bucket();
    const fortyOneStates = [
      'AL',
      'AK',
      'AZ',
      'AR',
      'CA',
      'CO',
      'CT',
      'DE',
      'FL',
      'GA',
      'HI',
      'ID',
      'IL',
      'IN',
      'IA',
      'KS',
      'KY',
      'LA',
      'ME',
      'MD',
      'MA',
      'MI',
      'MN',
      'MS',
      'MO',
      'MT',
      'NE',
      'NV',
      'NH',
      'NJ',
      'NM',
      'NY',
      'NC',
      'ND',
      'OH',
      'OK',
      'OR',
      'PA',
      'RI',
      'SC',
      'SD',
    ];
    const { log, lines } = captureLogger();
    const deps = zzBundleDeps(templatesDir, {
      writerRevision: 1,
      runStage: () => Promise.resolve({ failedChecks: ['stage_error'] }),
    });
    const outcome = await runBundle(
      { ...(await zzContext(bucket, new Date(PROCESS_START), 'forty-one-bad')), log },
      {
        kind: 'full',
        dryRun: false,
        states: [],
        failedStages: fortyOneStates.map((st) => `s04-expand:${st}`),
      },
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

const FIRE_DISTRICT = 'census:990003';
const FIRE_LAND = `county_approx:${FIRE_DISTRICT}`;
const FIRE_SLUG = 'zz-fixture-fire-district';
const FIRST_EDITION = '2026-12-21T18:00:00.000Z';
const SECOND_EDITION = '2026-12-22T18:00:00.000Z';

type TemplateOffice = Record<string, unknown>;

/** A template folder whose fire district block has the offices `edit` gives; null removes the block. */
async function fireDistrictTemplates(
  edit: (offices: readonly TemplateOffice[]) => readonly TemplateOffice[] | null,
): Promise<string> {
  const template = parse(await readFile(ZZ_TEMPLATE_FIXTURE, 'utf8')) as {
    special_districts: { key: string; offices: readonly TemplateOffice[] }[];
  };
  template.special_districts = template.special_districts.flatMap((block) => {
    if (block.key !== 'fire-district') return [block];
    const offices = edit(block.offices);
    return offices === null ? [] : [{ ...block, offices }];
  });
  const dir = await zzTemplatesDir(stringify(template));
  tempDirs.push(dir);
  return dir;
}

/** Ballots that name one more board of the fire district. */
async function writeFireBallot(bucket: DataBucket, officeType: string, title: string) {
  const row = InventoryRowSchema.parse({
    key: `ZZ|${FIRE_DISTRICT}|${officeType}|all`,
    state: 'ZZ',
    jurisdiction_key: FIRE_DISTRICT,
    office_type_id: officeType,
    label: null,
    title,
    body_text: title.toUpperCase(),
    magnitudes: [1],
    special_only: false,
    contests: [
      {
        source: 'medsl',
        election_date: '2025-11-04',
        kind: 'general',
        office_text: title.toUpperCase(),
        district_text: null,
        source_url: 'https://example.test/zz/medsl-2025',
      },
    ],
    first_seen: '2025-11-04',
    last_seen: '2025-11-04',
  });
  const ctx = await zzContext(bucket, new Date(SECOND_EDITION), 'zz-ballots');
  const stage = fixtureStage('s03-contests', 'ZZ', { inventory: [row] });
  expect((await runStage(stage, ctx, ['ZZ'], { dryRun: false })).exitCode).toBe(0);
}

/** A full edition; `templatesDir` runs stages 3 to 5 again on it, null publishes the outputs as they are. */
async function edition(bucket: DataBucket, at: string, templatesDir: string | null) {
  const { log, lines } = captureLogger();
  const ctx = await zzContext(bucket, new Date(at), `zz-${at.slice(0, 10)}`);
  const outcome = await runBundle(
    { ...ctx, log },
    { kind: 'full', dryRun: false, states: templatesDir === null ? [] : 'all' },
    zzBundleDeps(templatesDir ?? '', { writerRevision: 1 }),
  );
  return { ctx, outcome, lines };
}

/** The first edition: no template places the fire district, so one placeholder has its address. */
async function placeholderEdition(): Promise<DataBucket> {
  const { bucket } = await setupRevision1Bucket();
  const { outcome } = await edition(bucket, FIRST_EDITION, await fireDistrictTemplates(() => null));
  expect(outcome.status).toBe('published');
  expect(await identitiesOf(bucket, FIRE_SLUG)).toEqual([
    `${FIRE_DISTRICT}|placeholder|${FIRE_LAND}`,
  ]);
  return bucket;
}

/** The addresses stage 4's output records as handed over, each with its new and its old identity. */
async function handedOver(ctx: RunContext): Promise<(string | undefined)[][]> {
  const refs = await loadStageRows(ctx, 's04-expand', 'ZZ', 'office_refs', OfficeRefRowSchema);
  return (refs ?? [])
    .filter((ref) => ref.slug_from !== undefined)
    .map((ref) => [ref.slug, ref.identity, ref.slug_from]);
}

async function identitiesOf(bucket: DataBucket, slug: string): Promise<string[]> {
  return [...(await loadSlugRegistry(bucket, 'offices'))]
    .filter(([, registered]) => registered === slug)
    .map(([identity]) => identity);
}

describe('bundle writer office addresses', () => {
  it("a template's new office keeps the old address when the ballots add a second office", async () => {
    const bucket = await placeholderEdition();
    await writeFireBallot(
      bucket,
      'special-district-other',
      'Fixture Fire District Board of Directors',
    );
    const { ctx, outcome } = await edition(
      bucket,
      SECOND_EDITION,
      await fireDistrictTemplates((offices) => offices),
    );
    expect(outcome.status).toBe('published');
    const board = `${FIRE_DISTRICT}|fire-board|${FIRE_LAND}`;
    expect(await handedOver(ctx)).toEqual([
      [FIRE_SLUG, board, `${FIRE_DISTRICT}|placeholder|${FIRE_LAND}`],
    ]);
    expect(await identitiesOf(bucket, FIRE_SLUG)).toEqual([board]);

    // An edition on the stored outputs keeps it, though their record names a done handover.
    const stored = await edition(bucket, '2026-12-22T21:00:00.000Z', null);
    expect(stored.outcome.status).toBe('published');
    expect(stored.lines.some((l) => l.parsed.event === 'bundle.office_left_out_alarm')).toBe(false);
    expect(await identitiesOf(bucket, FIRE_SLUG)).toEqual([board]);

    // The next edition finds the address registered and hands nothing over.
    const next = await edition(
      bucket,
      '2026-12-23T18:00:00.000Z',
      await fireDistrictTemplates((offices) => offices),
    );
    expect(next.outcome.status).toBe('published');
    expect(await handedOver(next.ctx)).toEqual([]);
    expect(await identitiesOf(bucket, FIRE_SLUG)).toEqual([board]);
  }, 60_000);

  it("a ballot's new office keeps the old address when the template adds two others", async () => {
    const bucket = await placeholderEdition();
    await writeFireBallot(
      bucket,
      'water-district-board',
      'Fixture Fire District Water Commissioners',
    );
    const { ctx, outcome } = await edition(
      bucket,
      SECOND_EDITION,
      await fireDistrictTemplates((offices) => [
        ...offices,
        ...offices.map((entry) => ({
          ...entry,
          key: 'moderator',
          office_type: 'special-district-other',
          title: '{jurisdiction} Moderator',
        })),
      ]),
    );
    expect(outcome.status).toBe('published');
    const board = `contest:ZZ|${FIRE_DISTRICT}|water-district-board|all`;
    expect(await handedOver(ctx)).toEqual([
      [FIRE_SLUG, board, `${FIRE_DISTRICT}|placeholder|${FIRE_LAND}`],
    ]);
    expect(await identitiesOf(bucket, FIRE_SLUG)).toEqual([board]);
  }, 60_000);

  it('a ballot office that is still listed keeps its address when the template adds the same title', async () => {
    const { bucket } = await setupRevision1Bucket();
    const title = 'Fixture Fire District Board of Directors';
    await writeFireBallot(bucket, 'special-district-other', title);
    const first = await edition(bucket, FIRST_EDITION, await fireDistrictTemplates(() => null));
    expect(first.outcome.status).toBe('published');
    const slug = `${FIRE_SLUG}-board-of-directors`;
    const ballot = `contest:ZZ|${FIRE_DISTRICT}|special-district-other|all`;
    expect(await identitiesOf(bucket, slug)).toEqual([ballot]);

    const second = await edition(
      bucket,
      SECOND_EDITION,
      await fireDistrictTemplates((offices) =>
        offices.map((entry) => ({ ...entry, title: '{jurisdiction} Board of Directors' })),
      ),
    );
    expect(second.outcome.status).toBe('published');
    expect(await handedOver(second.ctx)).toEqual([]);
    expect(await identitiesOf(bucket, slug)).toEqual([ballot]);
    expect(await identitiesOf(bucket, `${slug}-2`)).toEqual([
      `${FIRE_DISTRICT}|fire-board|${FIRE_LAND}`,
    ]);
  }, 60_000);

  it('an output written before the record keeps the old address', async () => {
    const bucket = await placeholderEdition();
    await writeFireBallot(
      bucket,
      'special-district-other',
      'Fixture Fire District Board of Directors',
    );
    const templates = await fireDistrictTemplates((offices) => offices);
    const at = new Date(SECOND_EDITION);
    const stages = zzBundleDeps(templates).stages;
    const stageCtx = await zzContext(bucket, at, 'zz-older-code');
    for (const stage of [stages.s03, stages.s04]) {
      expect((await runStage(stage, stageCtx, ['ZZ'], { dryRun: false })).exitCode).toBe(0);
    }
    await rewriteStageOutput(stageCtx, 's04-expand', 'ZZ', {
      office_refs: (rows) =>
        rows.map((row) =>
          Object.fromEntries(Object.entries(row).filter(([name]) => name !== 'slug_from')),
        ),
    });
    expect((await runStage(stages.s05, stageCtx, ['ZZ'], { dryRun: false })).exitCode).toBe(0);
    expect(await handedOver(stageCtx)).toEqual([]);

    const { outcome, lines } = await edition(bucket, SECOND_EDITION, null);
    expect(outcome.status).toBe('published');
    expect(lines.some((l) => l.parsed.event === 'bundle.office_left_out_alarm')).toBe(false);
    expect(await identitiesOf(bucket, FIRE_SLUG)).toEqual([
      `${FIRE_DISTRICT}|fire-board|${FIRE_LAND}`,
    ]);
  }, 60_000);

  it('leaves an office whose address clashes out with its rows and says that it had an officeholder', async () => {
    const { bucket } = await setupRevision1Bucket();
    const slug = 'zz-fixture-state-state-senator-district-1';
    await saveSlugRegistry(bucket, 'offices', new Map([['state:ZZ|old-seat|tiger:cd:9901', slug]]));
    const { outcome, lines } = await edition(bucket, FIRST_EDITION, null);
    expect(outcome.status).toBe('published');

    expect(
      lines
        .filter((line) => line.parsed.event === 'bundle.office_left_out_alarm')
        .map((line) => line.parsed),
    ).toMatchObject([
      {
        level: 'warn',
        slug: 'zz fixture state state senator district 1',
        identity: 'state:ZZ|state senate|tiger:sldu:99001',
        held_by: 'state:ZZ|old seat|tiger:cd:9901',
        officeholders: 1,
      },
    ]);
    const version = '20261221T180000Z-full';
    const manifest = await bucket.getJson(
      bucketKeys.bundleFile(version, 'manifest.json'),
      BundleManifestSchema,
    );
    expect(manifest?.checks).toContainEqual({
      name: 'offices_left_out_alarm',
      passed: true,
      detail: 'warning offices=1 with_officeholder=1',
    });
    for (const file of [
      'offices',
      'office_powers',
      'elections',
      'filing_tracks',
      'officeholders',
    ]) {
      const rows = await readNdjsonRows(
        bucket,
        bucketKeys.bundleFile(version, `${file}.ndjson.gz`),
      );
      expect(rows.length).toBeGreaterThan(0);
      expect(JSON.stringify(rows)).not.toContain(slug);
    }
    expect(await identitiesOf(bucket, slug)).toEqual(['state:ZZ|old-seat|tiger:cd:9901']);
  }, 60_000);

  it('stops from 50 clashing offices on and names the first 20', async () => {
    const { bucket } = await setupRevision1Bucket();
    const slugs = Array.from({ length: 50 }, (_, i) => `zz-fixture-seat-${String(i + 1)}`);
    const copies = (rows: Record<string, unknown>[], of: (slug: string) => object) => [
      ...rows,
      ...slugs.map((slug) => ({
        ...rows.find((row) => row['slug'] === 'zz-fixture-county-sheriff'),
        ...of(slug),
      })),
    ];
    const seats = await zzContext(bucket, new Date(PROCESS_START), 'zz-fifty-seats');
    await rewriteStageOutput(seats, 's04-expand', 'ZZ', {
      offices: (rows) => copies(rows, (slug) => ({ slug, source_key: slug })),
      office_refs: (rows) =>
        copies(rows, (slug) => ({ slug, identity: `census:990001|${slug}|tiger:county:99001` })),
    });
    // The deadlines follow their offices, so the bundle does not make the offices again.
    await rewriteStageOutput(seats, 's05-deadlines', 'ZZ', {});
    const held = slugs.map((slug) => [`census:990007|${slug}|tiger:county:99003`, slug] as const);
    await saveSlugRegistry(bucket, 'offices', new Map(held));
    const stopped = await edition(bucket, FIRST_EDITION, null);
    expect(stopped.outcome).toEqual({
      status: 'stopped',
      reason: 'checks_failed',
      failed: ['slug_unique'],
    });
    expect(await bucket.head(bucketKeys.pointer('full'))).toBeNull();
    const line = stopped.lines.find((l) => l.parsed.event === 'bundle.stopped')?.parsed;
    const [check] = (line?.checks ?? []) as { count: number; offices: { slug: string }[] }[];
    expect(check).toMatchObject({ count: 50, kinds: { 'offices.taken': 50 } });
    expect(check?.offices).toHaveLength(20);
    expect(check?.offices[0]).toEqual({
      slug: 'zz fixture seat 1',
      identity: 'census:990001|zz fixture seat 1|tiger:county:99001',
      held_by: 'census:990007|zz fixture seat 1|tiger:county:99003',
    });

    await saveSlugRegistry(bucket, 'offices', new Map(held.slice(1)));
    const published = await edition(bucket, SECOND_EDITION, null);
    expect(published.outcome.status).toBe('published');
    expect(
      published.lines.filter((l) => l.parsed.event === 'bundle.office_left_out_alarm'),
    ).toHaveLength(49);
  }, 60_000);

  it('surfaces a non-blocking 5% overnight state holder drop alarm in logs and manifest checks', async () => {
    const { bucket, templatesDir } = await setupRevision1Bucket();
    const seedCtx = await zzContext(bucket, new Date(PROCESS_START), 'zz-drop-alarm-seed');
    const extraHolders = Array.from({ length: 15 }, (_, i) => {
      const idx = String(i + 1);
      const slug = `zz-fixture-extra-office-${idx}`;
      const personKey = `fixture:drop-alarm:${idx}`;
      return {
        slug,
        personKey,
        office: {
          slug,
          source_key: slug,
          jurisdiction_key: 'census:990001',
          district_key: 'tiger:county:99001',
          office_type_id: 'county-commission',
          title: `Fixture County Extra Seat ${idx}`,
          seats: 1,
          body_size: null,
          placeholder: false,
          partisan: false,
          term_years: 4,
          term_limit_terms: null,
          pay_cents: null,
          pay_period: null,
          pay_notes: null,
          pay_range_low_cents: null,
          pay_range_high_cents: null,
          benefits: null,
          eligibility: [],
          job_restrictions: [],
          schedule_key: null,
          track_set: null,
          website: null,
          origin: { created_by: 's04-expand', key: slug, datasets: ['tiger'] },
        },
        ref: {
          slug,
          identity: `census:990001|extra-seat-${idx}|tiger:county:99001`,
          jurisdiction_key: 'census:990001',
          jurisdiction_kind: 'county',
          district_key: 'tiger:county:99001',
          office_type_id: 'county-commission',
          seats: 1,
          body_size: null,
        },
        person: {
          source_key: personKey,
          slug: `extra-holder-${idx}`,
          name: `Extra Holder ${idx}`,
          first_name: 'Extra',
          middle_name: null,
          last_name: `Holder${idx}`,
          suffix: null,
          party: null,
          photo: null,
          website: null,
          roster_only: false,
          origin: { created_by: 'bundle', key: personKey, datasets: ['crawl'] },
        },
        holder: {
          source_key: `${slug}|${personKey}|`,
          office_key: slug,
          person_key: personKey,
          seat_label: null,
          since: '2025-01-01',
          until: null,
          term_end: '2029-01-01',
          seat_up_next: null,
          term_limited: null,
          not_running: null,
          cash_on_hand_cents: null,
          cash_as_of: null,
          cash_source_url: null,
          field_meta: {
            person: {
              source_url: 'https://www.fixturecounty.gov/officials',
              quote: `Extra Holder ${idx}`,
              confidence: 'medium',
              checked_at: '2026-12-21T10:00:00.000Z',
            },
          },
        },
      };
    });

    await rewriteStageOutput(seedCtx, 's04-expand', 'ZZ', {
      offices: (existing) => [
        ...existing,
        ...extraHolders.map((entry) => ({
          ...(existing.find((row) => row['slug'] === 'zz-fixture-county-sheriff') ?? {}),
          slug: entry.slug,
          source_key: entry.slug,
          title: entry.office.title,
        })),
      ],
      office_refs: (existing) => [
        ...existing,
        ...extraHolders.map((entry) => ({
          ...(existing.find((row) => row['slug'] === 'zz-fixture-county-sheriff') ?? {}),
          slug: entry.slug,
          identity: entry.ref.identity,
        })),
      ],
    });
    await rewriteStageOutput(seedCtx, 's05-deadlines', 'ZZ', {});
    const seedLocal = fixtureStage('s09-local', 'ZZ', {
      people: extraHolders.map((entry) => entry.person),
      person_aliases: [],
      officeholders: extraHolders.map((entry) => entry.holder),
      facts: [],
      assets: [],
    });
    expect((await runStage(seedLocal, seedCtx, ['ZZ'], { dryRun: false })).exitCode).toBe(0);

    // 1. Publish v1 with all 15 extra ZZ holders and mark it as the accepted edition.
    const v1Time = '2026-12-21T18:00:00.000Z';
    const v1Version = '20261221T180000Z-full';
    const deps = zzBundleDeps(templatesDir, {
      writerRevision: 1,
      clock: () => new Date('2026-12-22T18:05:00.000Z'),
    });
    const first = await runBundle(
      await zzContext(bucket, new Date(v1Time), 'drop-alarm-v1'),
      { kind: 'full', dryRun: false, states: [] },
      deps,
    );
    expect(first).toMatchObject({ status: 'published', fullVersion: v1Version });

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

    // 2. Drop 12 of the 15 extra ZZ holders in s09-local and publish v2 (>5% and >=10 drop).
    const v2Time = '2026-12-22T18:00:00.000Z';
    const v2Version = '20261222T180000Z-full';
    const v2Ctx = await zzContext(bucket, new Date(v2Time), 'drop-alarm-v2');
    const droppedKeys = new Set(extraHolders.slice(0, 12).map((entry) => entry.personKey));
    await rewriteStageOutput(v2Ctx, 's09-local', 'ZZ', {
      officeholders: (existing) =>
        existing.filter(
          (row) => !(typeof row['person_key'] === 'string' && droppedKeys.has(row['person_key'])),
        ),
    });

    const { log, lines } = captureLogger();
    const second = await runBundle(
      { ...v2Ctx, log },
      { kind: 'full', dryRun: false, states: [] },
      deps,
    );
    expect(second).toMatchObject({ status: 'published', fullVersion: v2Version });

    expect(
      lines.find((line) => line.parsed.event === 'bundle.state_holder_drop_alarm')?.parsed,
    ).toMatchObject({
      level: 'warn',
      state: 'ZZ',
      dropped: 12,
      threshold_percent: 5,
      baseline_version: v1Version,
    });

    const manifest = await bucket.getJson(
      bucketKeys.bundleFile(v2Version, 'manifest.json'),
      BundleManifestSchema,
    );
    const alarmCheck = manifest?.checks.find((c) => c.name === 'state_holder_drop_alarm:ZZ');
    expect(alarmCheck).toBeDefined();
    expect(alarmCheck?.passed).toBe(true);
    expect(alarmCheck?.detail).toContain('warning');
    expect(alarmCheck?.detail).toContain('dropped=12');
    expect(alarmCheck?.detail).toContain(`baseline_version=${v1Version}`);
  }, 60_000);
});

describe('bundle writer lightweight metadata extraction and early memory release', () => {
  it('preserves party names, directory funnel logs, stage-1 checks, and state fallback after releasing raw inputs', async () => {
    const { bucket, templatesDir } = await setupRevision1Bucket();
    const revision = FILE_FIRST_REVISION.parties;
    await bucket.putBytes(
      bucketKeys.loaderInfo(),
      Buffer.from(
        JSON.stringify({
          schema_version: 1,
          schema_revision: revision,
          updated_at: '2026-12-21T14:00:00.000Z',
        }),
      ),
      'application/json',
    );
    await writeMinimalState(bucket, 'YY', '98', 'YY Governor v1', '2026-12-21T17:00:00.000Z');

    // Add a printed party label and a person with that party in YY, plus a directory funnel row.
    const seedCtx = await zzContext(bucket, new Date('2026-12-21T17:05:00.000Z'), 'meta-seed-yy');
    const yyPerson = BPersonSchema.parse({
      source_key: 'yy:person:gov',
      slug: 'yy-gov-holder',
      name: 'Taylor Fixture',
      first_name: 'Taylor',
      middle_name: null,
      last_name: 'Fixture',
      suffix: null,
      party: 'fixture_reform',
      photo: null,
      website: null,
      roster_only: false,
      origin: { created_by: 'bundle', key: 'yy:person:gov', datasets: ['crawl'] },
    });
    const yyPeopleStage = fixtureStage('s09-people', 'YY', {
      people: [yyPerson],
      person_aliases: [],
      officeholders: [
        {
          source_key: 'yy-governor|yy:person:gov|',
          office_key: 'yy-governor',
          person_key: 'yy:person:gov',
          seat_label: null,
          since: '2025-01-01',
          until: null,
          term_end: '2029-01-01',
          seat_up_next: null,
          term_limited: null,
          not_running: null,
          cash_on_hand_cents: null,
          cash_as_of: null,
          cash_source_url: null,
          field_meta: {},
        },
      ],
      assets: [],
      [PARTY_LABELS_FILE]: [
        {
          key: 'fixture_reform',
          label: 'Fixture Reform Party',
          source_url: 'https://sos.yy.gov/parties',
          rank: 50,
        },
      ],
    });
    expect((await runStage(yyPeopleStage, seedCtx, ['YY'], { dryRun: false })).exitCode).toBe(0);
    const yyLocalStage = fixtureStage('s09-local', 'YY', {
      people: [],
      person_aliases: [],
      officeholders: [],
      facts: [],
      assets: [],
      [DIRECTORY_FUNNEL_FILE]: [
        {
          directory: 'yy-state-roster',
          state: 'YY',
          status: 'ok',
          rows_read: 1,
          rows_matched: 1,
          people_seated: 1,
          sole_source: 1,
          confirmed_source: 0,
          loss_reasons: {},
          seated_by_office: { 'yy-governor': 1 },
        },
      ],
    });
    expect((await runStage(yyLocalStage, seedCtx, ['YY'], { dryRun: false })).exitCode).toBe(0);

    // Verify extractAssemblyMetadata captures lightweight summaries accurately before stripping.
    const rawInputs = await readInputs(seedCtx, ['YY', 'ZZ']);
    const meta = extractAssemblyMetadata(rawInputs, { full: true, withParties: true });
    expect(meta.jurisdictionKeysByState.get('YY')).toContain('state:YY');
    expect(meta.jurisdictionKeysByState.get('ZZ')).toContain('state:ZZ');
    expect(meta.directoryFunnelByState.get('YY')).toHaveLength(1);
    expect(meta.hasResultsMeta.has('ZZ')).toBe(true);
    expect(meta.datedPartyLabels.some((label) => label.key === 'fixture_reform')).toBe(true);

    // Verify streaming planGeometryAsync is byte-identical to planGeometry and consumes its Map.
    const geomMap = new Map(rawInputs.states.map((s) => [s.state, s.base.geometry]));
    const syncPlan = planGeometry(geomMap, rawInputs.zipCentroids, null);
    const asyncPlan = await planGeometryAsync(geomMap, rawInputs.zipCentroids, null, {
      consume: true,
    });
    expect(geomMap.size).toBe(0);
    expect(asyncPlan.changed).toBe(syncPlan.changed);
    expect(
      asyncPlan.files.map((f) => ({ path: f.path, sha256: f.sha256, bytes: f.bytes })),
    ).toEqual(syncPlan.files.map((f) => ({ path: f.path, sha256: f.sha256, bytes: f.bytes })));

    // Publish v1 accepted edition with both YY and ZZ.
    const v1Version = '20261221T180000Z-full';
    const deps = zzBundleDeps(templatesDir, {
      writerRevision: revision,
      clock: () => new Date('2026-12-22T18:05:00.000Z'),
    });
    const first = await runBundle(
      await zzContext(bucket, new Date('2026-12-21T18:00:00.000Z'), 'meta-v1'),
      { kind: 'full', dryRun: false, states: [] },
      deps,
    );
    expect(first).toMatchObject({ status: 'published', fullVersion: v1Version });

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

    // Publish v2 with ZZ falling back while YY publishes fresh, keeping parties, funnel, and stage-1 checks.
    const v2Version = '20261222T180000Z-full';
    const v2Ctx = await zzContext(bucket, new Date('2026-12-22T18:00:00.000Z'), 'meta-v2');
    const { log, lines } = captureLogger();
    const second = await runBundle(
      { ...v2Ctx, log },
      { kind: 'full', dryRun: false, states: [], failedStages: ['s04-expand:ZZ'] },
      deps,
    );
    expect(second).toMatchObject({ status: 'published', fullVersion: v2Version });

    const parties = (
      await readNdjsonRows<BParty>(bucket, bucketKeys.bundleFile(v2Version, 'parties.ndjson.gz'))
    ).map((row) => BPartySchema.parse(row));
    expect(parties.find((p) => p.key === 'fixture_reform')?.name).toBe('Fixture Reform Party');

    const manifest = await bucket.getJson(
      bucketKeys.bundleFile(v2Version, 'manifest.json'),
      BundleManifestSchema,
    );
    expect(manifest?.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'listing_header', passed: true }),
        expect.objectContaining({ name: 'unit_counts', passed: true }),
        expect.objectContaining({ name: 'join_rate', passed: true }),
        expect.objectContaining({ name: 'geometry_valid:YY', passed: true }),
        expect.objectContaining({ name: 'state_fallback:ZZ', passed: true }),
      ]),
    );
    expect(manifest?.checks.some((c) => c.name === 'geometry_valid:ZZ')).toBe(false);
    expect(lines.some((line) => line.parsed.event === 'bundle.party_names')).toBe(true);
    expect(
      lines.find((line) => line.parsed.event === 'bundle.directory_funnel')?.parsed,
    ).toMatchObject({
      totals: { directories: 1, people_seated: 1, people_landed: 1 },
    });
  }, 60_000);

  it('falls back per state on unexplained >5% and >10 holder loss after Feb 1 without restoring ended terms, emitting parts-behind alert', async () => {
    const { bucket, templatesDir } = await setupRevision1Bucket();
    await writeMinimalState(bucket, 'YY', '98', 'YY Governor v1', '2027-02-04T17:00:00.000Z');

    // Seed ZZ with 15 continuing holders (term_end 2029-01-01) and 2 ended-term holders (2027-01-01).
    const seedCtx = await zzContext(bucket, new Date('2027-02-04T17:30:00.000Z'), 'drop-fb-seed');
    const extraHolders = Array.from({ length: 17 }, (_, i) => {
      const idx = String(i + 1).padStart(2, '0');
      const slug = `zz-fixture-county-extra-seat-${idx}`;
      const personKey = `local:zz-extra-holder-${idx}`;
      const isEnded = i >= 15;
      return {
        slug,
        personKey,
        isEnded,
        title: `Extra Seat ${idx}`,
        identity: `census:990001|extra-seat-${idx}|tiger:county:99001`,
        person: {
          source_key: personKey,
          slug: `extra-holder-${idx}`,
          name: `Extra Holder ${idx}`,
          first_name: 'Extra',
          middle_name: null,
          last_name: `Holder${idx}`,
          suffix: null,
          party: null,
          photo: null,
          website: null,
          roster_only: false,
          origin: { created_by: 'bundle', key: personKey, datasets: ['crawl'] },
        },
        holder: {
          source_key: `${slug}|${personKey}|`,
          office_key: slug,
          person_key: personKey,
          seat_label: null,
          since: '2025-01-01',
          until: null,
          term_end: isEnded ? '2027-01-01' : '2029-01-01',
          seat_up_next: null,
          term_limited: null,
          not_running: null,
          cash_on_hand_cents: null,
          cash_as_of: null,
          cash_source_url: null,
          field_meta: {
            person: {
              source_url: 'https://www.fixturecounty.gov/officials',
              quote: `Extra Holder ${idx}`,
              confidence: 'medium',
              checked_at: '2027-02-04T10:00:00.000Z',
            },
          },
        },
      };
    });

    await rewriteStageOutput(seedCtx, 's04-expand', 'ZZ', {
      offices: (existing) => [
        ...existing,
        ...extraHolders.map((entry) => ({
          ...(existing.find((row) => row['slug'] === 'zz-fixture-county-sheriff') ?? {}),
          slug: entry.slug,
          source_key: entry.slug,
          title: entry.title,
        })),
      ],
      office_refs: (existing) => [
        ...existing,
        ...extraHolders.map((entry) => ({
          ...(existing.find((row) => row['slug'] === 'zz-fixture-county-sheriff') ?? {}),
          slug: entry.slug,
          identity: entry.identity,
        })),
      ],
    });
    await rewriteStageOutput(seedCtx, 's05-deadlines', 'ZZ', {});
    const seedLocal = fixtureStage('s09-local', 'ZZ', {
      people: extraHolders.map((entry) => entry.person),
      person_aliases: [],
      officeholders: extraHolders.map((entry) => entry.holder),
      facts: [],
      assets: [],
    });
    expect((await runStage(seedLocal, seedCtx, ['ZZ'], { dryRun: false })).exitCode).toBe(0);

    const v1Time = '2027-02-04T18:00:00.000Z';
    const v1Version = '20270204T180000Z-full';
    const deps = zzBundleDeps(templatesDir, {
      writerRevision: 1,
      clock: () => new Date('2027-02-05T18:05:00.000Z'),
    });
    expect(
      await runBundle(
        await zzContext(bucket, new Date(v1Time), 'drop-fb-v1'),
        { kind: 'full', dryRun: false, states: [] },
        deps,
      ),
    ).toMatchObject({ status: 'published', fullVersion: v1Version });

    await bucket.putJson(
      BUNDLE_LOAD_STATUS_KEY,
      {
        checked_at: '2027-02-05T18:04:00.000Z',
        loads: [
          {
            kind: 'full',
            latest: v1Version,
            status: 'loaded',
            failed_gate: null,
            active: {
              version: v1Version,
              loaded_at: '2027-02-04T18:10:00.000Z',
              rows: {},
            },
          },
        ],
      },
      BundleLoadStatusSchema,
    );

    // In v2 on 2027-02-05: ZZ loses 12 continuing holders + 2 ended holders; YY updates fresh.
    await writeMinimalState(bucket, 'YY', '98', 'YY Governor v2', '2027-02-05T17:00:00.000Z');
    const v2Version = '20270205T180000Z-full';
    const v2Ctx = await zzContext(bucket, new Date('2027-02-05T18:00:00.000Z'), 'drop-fb-v2');
    const droppedKeys = new Set([
      ...extraHolders.slice(0, 12).map((entry) => entry.personKey),
      ...extraHolders.filter((entry) => entry.isEnded).map((entry) => entry.personKey),
    ]);
    await rewriteStageOutput(v2Ctx, 's09-local', 'ZZ', {
      officeholders: (existing) =>
        existing.filter(
          (row) => !(typeof row['person_key'] === 'string' && droppedKeys.has(row['person_key'])),
        ),
    });

    const { log, lines } = captureLogger();
    const second = await runBundle(
      { ...v2Ctx, log },
      { kind: 'full', dryRun: false, states: [] },
      deps,
    );
    expect(second).toMatchObject({ status: 'published', fullVersion: v2Version });

    // ZZ fell back with immediate ops.alert check (parts_behind), while YY published fresh v2.
    const manifest = await bucket.getJson(
      bucketKeys.bundleFile(v2Version, 'manifest.json'),
      BundleManifestSchema,
    );
    expect(manifest?.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'state_fallback:ZZ', passed: true }),
      ]),
    );
    expect(partsBehindOf(manifest?.checks ?? [])).toEqual({ ZZ: 1 });
    expect(
      lines.find((line) => line.parsed.event === 'bundle.state_holder_drop_fallback')?.parsed,
    ).toMatchObject({
      state: 'ZZ',
      term_ended_dropped: 2,
      unexplained_dropped: 12,
    });

    const publishedOffices = await readNdjsonRows<BOffice>(
      bucket,
      bucketKeys.bundleFile(v2Version, 'offices.ndjson.gz'),
    );
    expect(publishedOffices.find((o) => o.slug === 'yy-governor')?.title).toBe('YY Governor v2');

    // Fallback restored the 12 unexplained dropped continuing holders, NEVER the 2 ended-term ones.
    const publishedHolders = await readNdjsonRows<BOfficeholder>(
      bucket,
      bucketKeys.bundleFile(v2Version, 'officeholders.ndjson.gz'),
    );
    const zzHolderKeys = new Set(
      publishedHolders
        .filter((h) => h.office_key.startsWith('zz-fixture-county-extra-seat-'))
        .map((h) => h.person_key),
    );
    expect(zzHolderKeys.size).toBe(15);
    for (const ended of extraHolders.filter((entry) => entry.isEnded)) {
      expect(zzHolderKeys.has(ended.personKey)).toBe(false);
    }
  }, 60_000);

  it('writes proof-gated person_merges at revision 42, refuses unproven pairs, excludes old_key from people, and omits empty files', async () => {
    const bucket = createMemoryBucket();
    await writeZzStageOutputs(bucket);
    const revision = FILE_FIRST_REVISION.person_merges;
    await bucket.putBytes(
      bucketKeys.loaderInfo(),
      Buffer.from(
        JSON.stringify({
          schema_version: 1,
          schema_revision: revision,
          updated_at: '2026-12-21T14:00:00.000Z',
        }),
      ),
      'application/json',
    );
    const templatesDir = await zzTemplatesDir();
    tempDirs.push(templatesDir);

    const probeCtx = await zzContext(bucket, new Date(PROCESS_START), 'pm-probe');
    const peopleRows =
      (await loadStageRows(probeCtx, 's09-people', 'ZZ', 'people', BPersonSchema)) ?? [];
    const targetPerson = peopleRows[0];
    if (targetPerson === undefined) {
      throw new Error('Fixture ZZ outputs lack a person row');
    }

    // 1. Zero verified pairs: person_merges.ndjson.gz is omitted cleanly and bundle stays valid.
    const emptyCtx = await zzContext(bucket, new Date('2026-12-21T18:00:00.000Z'), 'pm-empty');
    const emptyRes = await runBundle(
      emptyCtx,
      { kind: 'full', dryRun: false, states: [] },
      zzBundleDeps(templatesDir, { writerRevision: revision }),
    );
    expect(emptyRes).toMatchObject({ status: 'published' });
    if (emptyRes.status !== 'published' || emptyRes.fullVersion === null) {
      throw new Error('expected published bundle');
    }
    const emptyManifest = await bucket.getJson(
      bucketKeys.bundleFile(emptyRes.fullVersion, 'manifest.json'),
      BundleManifestSchema,
    );
    expect(emptyManifest?.files.some((f) => f.name === 'person_merges')).toBe(false);

    // 2. Mix of proven and unproven candidates: only proven shared_id/official_page pairs whose
    //    old_key is absent from people are emitted; unproven pairs are refused and counted.
    const withPairsCtx = await zzContext(
      bucket,
      new Date('2026-12-21T19:00:00.000Z'),
      'pm-verified',
    );
    const withPairsRes = await runBundle(
      withPairsCtx,
      { kind: 'full', dryRun: false, states: [] },
      zzBundleDeps(templatesDir, {
        writerRevision: revision,
        personMerges: () =>
          Promise.resolve([
            {
              old_key: 'roster:zz-elm-mayor:retired-1',
              new_key: targetPerson.source_key,
              proof: 'shared_id',
              source_url: 'https://example.invalid/register/filers',
              quote: 'Filer ID 7781 matches state official record.',
            },
            {
              old_key: 'wikidata:Q8880002',
              new_key: targetPerson.source_key,
              proof: 'official_page',
              source_url: 'https://example.invalid/gov/official-bio',
              quote: 'Official page names former surname Vale.',
              former_surname: 'Vale',
            },
            {
              old_key: 'roster:zz-elm-mayor:unproven',
              new_key: targetPerson.source_key,
              proof: null,
              source_url: null,
              quote: null,
            },
            {
              old_key: targetPerson.source_key,
              new_key: 'openstates:ocd-person/missing',
              proof: 'shared_id',
              source_url: 'https://example.invalid/register/still-listed',
              quote: 'Still listed in people.',
            },
          ]),
      }),
    );
    expect(withPairsRes).toMatchObject({ status: 'published' });
    if (withPairsRes.status !== 'published' || withPairsRes.fullVersion === null) {
      throw new Error('expected published bundle');
    }
    const manifest = await bucket.getJson(
      bucketKeys.bundleFile(withPairsRes.fullVersion, 'manifest.json'),
      BundleManifestSchema,
    );
    expect(manifest?.files.find((f) => f.name === 'person_merges')?.rows).toBe(2);
    expect(manifest?.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'person_merges',
          passed: true,
          detail: 'emitted=2 refused=2 not_proven=1 still_listed=1',
        }),
      ]),
    );
    const emittedMerges = (
      await readNdjsonRows<BPersonMerge>(
        bucket,
        bucketKeys.bundleFile(withPairsRes.fullVersion, 'person_merges.ndjson.gz'),
      )
    ).map((row) => BPersonMergeSchema.parse(row));
    expect(emittedMerges).toHaveLength(2);
    expect(emittedMerges.map((r) => r.source_key)).toEqual([
      personPairKey('roster:zz-elm-mayor:retired-1', targetPerson.source_key),
      personPairKey('wikidata:Q8880002', targetPerson.source_key),
    ]);

    // Guarantee none of the emitted old_key values appear in the edition's people file.
    const emittedPeople = await readNdjsonRows<{ source_key: string }>(
      bucket,
      bucketKeys.bundleFile(withPairsRes.fullVersion, 'people.ndjson.gz'),
    );
    const emittedPeopleKeys = new Set(emittedPeople.map((p) => p.source_key));
    for (const merge of emittedMerges) {
      expect(emittedPeopleKeys.has(merge.old_key)).toBe(false);
      expect(emittedPeopleKeys.has(merge.new_key)).toBe(true);
    }
  }, 60_000);

  it('omits failed replacement files rather than emitting empty files while keeping intact valid replacements', async () => {
    const { bucket, templatesDir } = await setupRevision1Bucket();
    const revision = FILE_FIRST_REVISION.district_registrations;
    await bucket.putBytes(
      bucketKeys.loaderInfo(),
      Buffer.from(
        JSON.stringify({
          schema_version: 1,
          schema_revision: revision,
          updated_at: '2026-12-21T14:00:00.000Z',
        }),
      ),
      'application/json',
    );
    const ctx = await zzContext(bucket, new Date(PROCESS_START), 'zz-replacement-guard');
    const { log, lines } = captureLogger();
    const deps = zzBundleDeps(templatesDir, { writerRevision: revision });

    const outcome = await runBundle(
      { ...ctx, log },
      {
        kind: 'full',
        dryRun: false,
        states: [],
        replacementStates: { district_registrations: 'failed', parties: 'ready' },
      },
      deps,
    );
    expect(outcome).toMatchObject({ status: 'published', fullVersion: EXPECTED_VERSION });

    const manifest = await bucket.getJson(
      bucketKeys.bundleFile(EXPECTED_VERSION, 'manifest.json'),
      BundleManifestSchema,
    );
    expect(manifest?.files.some((file) => file.name === 'district_registrations')).toBe(false);
    expect(
      await bucket.getBytes(
        bucketKeys.bundleFile(EXPECTED_VERSION, 'district_registrations.ndjson.gz'),
      ),
    ).toBeNull();
    expect(manifest?.files.some((file) => file.name === 'parties')).toBe(true);
    expect(manifest?.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'replacement_omitted:district_registrations',
          passed: true,
          detail: 'reason=job_failed',
        }),
      ]),
    );
    expect(
      lines.some(
        (line) =>
          line.parsed.event === 'bundle.replacement_file_omitted' &&
          line.parsed.file === 'district_registrations' &&
          line.parsed.reason === 'job_failed',
      ),
    ).toBe(true);
  }, 60_000);

  it('releases per-state raw inputs during assemble() and consumes preRamp during applyPrecinctRamp() with byte-identical output and intact coverage metadata', async () => {
    const { bucket } = await setupRevision1Bucket();
    await writeMinimalState(bucket, 'YY', '98', 'YY Governor', '2026-12-21T17:00:00.000Z');
    const seedCtx = await zzContext(bucket, new Date('2026-12-21T17:30:00.000Z'), 'stream-mem');
    const rawInputs = await readInputs(seedCtx, ['YY', 'ZZ']);
    const baseline = assemble(rawInputs, '2026-12-21');

    // Simulate writer.ts streaming release: strip each state's raw inputs immediately after it assembles.
    const mutableStates = [...rawInputs.states];
    const streamingInputs = { ...rawInputs, states: mutableStates };
    const releasedOrder: string[] = [];
    const streamed = assemble(streamingInputs, '2026-12-21', {
      onStateAssembled: (index) => {
        const raw = mutableStates[index];
        if (raw !== undefined) {
          releasedOrder.push(raw.state);
          mutableStates[index] = stripStateInputsForCoverage(raw);
        }
      },
    });

    expect(releasedOrder).toEqual(['YY', 'ZZ']);
    expect(streamed).toEqual(baseline);
    for (const stripped of mutableStates) {
      expect(stripped.base.geometry).toEqual([]);
      expect(stripped.base.districts).toEqual([]);
      expect(stripped.expand.offices).toEqual([]);
      expect(stripped.people.people).toEqual([]);
      // Lightweight coverage metadata stays intact.
      expect(stripped.base.meta.stage).toBe('s01-base');
      expect(stripped.base.coverage.length).toBeGreaterThanOrEqual(0);
    }

    // Verify consuming applyPrecinctRamp matches non-consuming output identically while releasing source slots.
    const nonConsuming = applyPrecinctRamp(
      assemble(rawInputs, '2026-12-21'),
      [],
      { offices: 0, states: new Set() },
      undefined,
      [],
      { holdFailedMaps: true },
    );
    const consumableInput = assemble(rawInputs, '2026-12-21');
    const consuming = applyPrecinctRamp(
      consumableInput,
      [],
      { offices: 0, states: new Set() },
      undefined,
      [],
      { holdFailedMaps: true, consumeAssembled: true },
    );
    expect(consuming).toEqual(nonConsuming);
    expect(
      (consumableInput.states as readonly unknown[]).every((entry) => entry === undefined),
    ).toBe(true);
    expect(consumableInput.geometry.size).toBe(0);
  }, 60_000);

  it('streams one state at a time through readOneState + createBundleAssembler with 100% parity against in-memory readInputs + assemble', async () => {
    const { bucket } = await setupRevision1Bucket();
    await writeMinimalState(bucket, 'YY', '98', 'YY Governor', '2026-12-21T17:00:00.000Z');
    const seedCtx = await zzContext(bucket, new Date('2026-12-21T17:30:00.000Z'), 'stream-parity');
    const baselineInputs = await readInputs(seedCtx, ['YY', 'ZZ']);
    const baseline = assemble(baselineInputs, '2026-12-21');

    // Stream one state at a time without ever holding two raw StateInputs simultaneously.
    const blocked = await readBlockedHostsByState(seedCtx);
    const staticInputs = await readBundleStaticInputs(seedCtx);
    const nationRecordScope = await readRecordActivityScope(seedCtx, 'US');
    const assembler = createBundleAssembler('2026-12-21');
    const editions = new Set<string>();
    let liveRawStates = 0;
    let peakRawStates = 0;

    for (const state of ['YY', 'ZZ']) {
      const loaded = await readOneState(seedCtx, state, blocked.get(state) ?? new Set());
      if (loaded.input === null) throw new Error(`expected state input for ${state}`);
      liveRawStates += 1;
      peakRawStates = Math.max(peakRawStates, liveRawStates);
      const edition = loaded.input.base.meta.datasets[LISTING_DATASET]?.edition;
      if (edition !== undefined) editions.add(edition);
      const stateScope = await readRecordActivityScope(seedCtx, state);
      const records = mergeRecordActivityScopes(seedCtx.today, [nationRecordScope, stateScope]);
      assembler.addState(
        loaded.input,
        records === null ? null : { records, powers: staticInputs.powers },
      );
      liveRawStates -= 1;
    }

    const nation = await readNation(seedCtx);
    if (nation !== null) {
      const nationRecords = mergeRecordActivityScopes(seedCtx.today, [nationRecordScope]);
      assembler.addNation(
        nation,
        nationRecords === null ? null : { records: nationRecords, powers: staticInputs.powers },
      );
    }

    const nationalTables = await readBundleNationalTables(seedCtx, editions);
    const streamed = assembler.finish({
      givenNameAliases: nationalTables.givenNameAliases,
      powerPhrases: staticInputs.powerPhrases,
      searchSynonyms: staticInputs.searchSynonyms,
      zipCentroids: nationalTables.zipCentroids,
    });

    expect(peakRawStates).toBe(1);
    expect(streamed).toEqual(baseline);
  }, 60_000);
});
