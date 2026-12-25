// Stage 7's results step against the storage harness: a scripted fetcher serves the hand-written ZZ
// file as the 2024 file of a Dataverse by-state release, finds no other year and lists no past
// TIGER file, so every House row is district_overlap. The scratch database helper is the real one.
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  BDistrictSchema,
  BElectionSchema,
  BElectorContestSchema,
  BGeometrySchema,
  BResultSchema,
} from '@citizenrun/shared';
import type { BElectorContest, BResult } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ZodType } from 'zod';
import type { PipelineEnv } from '../env.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { loadElectoralVotes } from '../lib/data-files.ts';
import { quietLogger } from '../lib/fetch/test-fakes.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import {
  StageFailedSchema,
  createRunContext,
  readStageMeta,
  readStageRows,
  runStage,
} from '../lib/runner.ts';
import type { RunContext, StageId, StageModule } from '../lib/runner.ts';
import { withScratchDb } from '../lib/scratch-db.ts';
import { multiPolygonToWkb, toHex } from '../lib/wkb.ts';
import { scriptedFetcher } from '../sources/dataset.fixtures.ts';
import { zzTemplateOutput } from '../__fixtures__/s04/zz-template-output.ts';
import type { Answer } from '../sources/dataset.fixtures.ts';
import type { MemoryBucket } from '../testing/memory-bucket.ts';
import { getTestBucket, resetStorage, testRunId, testScratchUrl } from '../testing/setup.ts';
import { ResultsFormatError } from '../sources/state-results/index.ts';
import type { StateResultsOutcome, runStateResults } from '../sources/state-results/index.ts';
import { CoverageRowSchema, UnmappedRowSchema, makeS07Results, runResults } from './s07-results.ts';
import { OfficeRefRowSchema } from './shared/office-ref.ts';
import type { OfficeRefRow } from './shared/office-ref.ts';
import { foldUnitName } from './contests/resolve.ts';
import type { LocalContestRule } from './contests/rules.ts';
import { ConflictRowSchema } from '../lib/conflicts.ts';
import { readNdjsonGz } from '../lib/ndjson.ts';
import mapshaper from 'mapshaper';
import { storedZip } from '../lib/zip.fixtures.ts';
import { readSavedSample } from '../testing/saved-sample.ts';

const FIXTURES = join(import.meta.dirname, '..', '__fixtures__', 's07');
const DATAVERSE = 'https://dataverse.harvard.edu';
const DOI = 'doi:10.7910/DVN/FIXTURE';
const ZZ_FILE_ID = 4242;
const NOW = new Date('2026-11-29T12:00:00.000Z');
const HASH = '0'.repeat(64);

function env(runId: string): PipelineEnv {
  return Object.freeze({
    DATA_BUCKET: 'fixture',
    DATA_ENDPOINT: 'http://localhost:8333',
    DATA_REGION: 'us-east-1',
    DATA_ACCESS_KEY_ID: 'fixture',
    DATA_SECRET_ACCESS_KEY: 'fixture',
    S3_FORCE_PATH_STYLE: true,
    LOG_LEVEL: 'error',
    PIPELINE_RUN_ID: runId,
    FEC_API_KEY: null,
    PIPELINE_SCRATCH_URL: testScratchUrl(),
    ANTHROPIC_API_KEY: null,
    AI_BUDGET_USD: null,
    AI_LABELS_BUDGET_USD: null,
    isCi: false,
  });
}

function json(value: unknown): Answer {
  return { kind: 'body', contentType: 'application/json', body: JSON.stringify(value) };
}

/**
 * The fetcher of a run: a 2024 by-state release holding the ZZ file when `withFile` (else only a
 * Washington file), nothing else found.
 */
function script(csv: string, withFile: boolean) {
  const md5 = createHash('md5').update(csv).digest('hex');
  return (url: string): Answer | undefined => {
    if (url.startsWith(`${DATAVERSE}/api/search`)) {
      return json({
        status: 'OK',
        data: {
          items: [{ name: 'Precinct-Level Returns 2024 by Individual State', global_id: DOI }],
        },
      });
    }
    if (url === `${DATAVERSE}/api/datasets/:persistentId/?persistentId=${DOI}`) {
      return json({
        status: 'OK',
        data: {
          latestVersion: {
            releaseTime: '2026-05-04T17:13:22Z',
            versionNumber: 1,
            versionMinorNumber: 0,
            files: [
              { dataFile: { id: 1, filename: 'README.md' } },
              { dataFile: { id: 2, filename: '2024-wa-precinct-general.tab' } },
              ...(withFile
                ? [{ dataFile: { id: ZZ_FILE_ID, filename: '2024-zz-precinct-general.csv', md5 } }]
                : []),
            ],
          },
        },
      });
    }
    if (url === `${DATAVERSE}/api/access/datafile/${String(ZZ_FILE_ID)}`) {
      return { kind: 'body', contentType: 'text/plain; charset=utf-8', body: csv };
    }
    if (url.startsWith('https://www2.census.gov/geo/tiger/')) {
      return {
        kind: 'body',
        contentType: 'text/html',
        body: '<html><body><pre></pre></body></html>',
      };
    }
    return undefined;
  };
}

function context(bucket: DataBucket, csv: string, withFile: boolean): RunContext {
  // The scripted fetcher stores bodies through the bucket the same way the memory bucket does.
  const fetcher = scriptedFetcher(bucket as MemoryBucket, script(csv, withFile));
  return createRunContext({ env: env(testRunId()), now: NOW, bucket, fetcher, log: quietLogger() });
}

/** Writes a stage's output for ZZ (or `state`) through the runner, as that stage would. */
async function writeStage(
  ctx: RunContext,
  id: StageId,
  files: Readonly<Record<string, readonly Readonly<Record<string, unknown>>[]>>,
  state = 'ZZ',
): Promise<void> {
  const module: StageModule = {
    id,
    milestone: 2,
    blockingChecks: [],
    states: () => Promise.resolve([state]),
    async run(_ctx, _state, opts) {
      const written = [];
      for (const [name, rows] of Object.entries(files)) {
        written.push(await opts.out.writeRows(name, rows));
      }
      return { files: written, checks: [], datasets: {} };
    },
  };
  const { exitCode } = await runStage(module, ctx, [state], { dryRun: false });
  expect(exitCode).toBe(0);
}

function ref(slug: string, typeId: string, districtKey: string, state = 'ZZ'): OfficeRefRow {
  return OfficeRefRowSchema.parse({
    slug,
    identity: `state:${state}|${typeId}|${districtKey}`,
    origin: 's02-known',
    template_key: null,
    office_type_id: typeId,
    jurisdiction_key: `state:${state}`,
    jurisdiction_kind: 'state',
    district_key: districtKey,
    county_geoid: null,
    party: null,
    party_selection: null,
    partisan: true,
    schedule: null,
    track_set: null,
    stagger: [],
    stagger_group: null,
    seats: 1,
    body_size: null,
    term_years: null,
    pay_annual_cents: null,
    pay_range: null,
    template_seats: null,
    population: null,
  });
}

function district(
  key: string,
  level: 'state' | 'federal',
  adults: number | null = null,
  state = 'ZZ',
) {
  return BDistrictSchema.parse({
    source_key: key,
    jurisdiction_key: `state:${state}`,
    name: `Fixture ${key}`,
    level,
    geometry_quality: 'exact',
    geom_hash: HASH,
    population: null,
    population_18: adults,
    lean: null,
    lean_basis: null,
    field_meta: {},
  });
}

const BOX = toHex(
  multiPolygonToWkb([
    [
      [
        [-100, 40],
        [-99, 40],
        [-99, 41],
        [-100, 41],
        [-100, 40],
      ],
    ],
  ]),
);

async function seed(ctx: RunContext, stateAdults: number | null = null): Promise<void> {
  await writeStage(ctx, 's02-known', {
    office_refs: [
      ref('zz-us-senator-class-1', 'us-senate', 'tiger:state:99'),
      ref('zz-us-senator-class-2', 'us-senate', 'tiger:state:99'),
      ref('zz-us-representative-district-1', 'us-house', 'tiger:cd:9901'),
    ],
  });
  await writeStage(ctx, 's01-base', {
    districts: [
      district('tiger:state:99', 'state', stateAdults),
      district('tiger:cd:9901', 'federal'),
    ],
    geometry: [
      BGeometrySchema.parse({
        source_key: 'tiger:cd:9901',
        lookup_wkb: BOX,
        display_wkb: null,
        label_point: null,
        outline_svg: null,
        outline_bbox: null,
        geom_hash: HASH,
      }),
    ],
  });
}

async function rows<T>(
  bucket: DataBucket,
  name: string,
  schema: ZodType<T>,
  state = 'ZZ',
): Promise<T[]> {
  const out: T[] = [];
  for await (const row of readStageRows(bucket, 's07-results', state, name, schema)) {
    out.push(row);
  }
  return out;
}

let csv: string;

beforeEach(async () => {
  await resetStorage();
  csv = await readFile(join(FIXTURES, 'zz-medsl.fixtures.csv'), 'utf8');
});

const stage = makeS07Results({ withScratchDb });

describe('s07-results', () => {
  it('run writes results, unmapped and coverage for ZZ', async () => {
    const { bucket } = await getTestBucket('data');
    const ctx = context(bucket, csv, true);
    await seed(ctx);
    expect(await stage.states(ctx)).toEqual(['ZZ']);
    const { exitCode, summaries } = await runStage(stage, ctx, ['ZZ'], { dryRun: false });
    expect(summaries.map((s) => [s.errorClass, s.failedChecks])).toEqual([[null, []]]);
    expect(exitCode).toBe(0);
    const meta = await readStageMeta(bucket, 's07-results', 'ZZ');
    expect(meta?.files.map((file) => file.name)).toEqual(['results', 'unmapped', 'coverage']);
    expect(Object.keys(meta?.datasets ?? {})).toEqual(['medsl-precinct-2024']);
    expect(meta?.datasets['medsl-precinct-2024']).toMatchObject({ edition: '2026-05-04' });
    const results = await rows(bucket, 'results', BResultSchema);
    expect(results.map((row) => [row.source_key, row.turnout_class, row.winner_votes])).toEqual([
      ['zz-us-senator-class-1|2018-11-06|general|', 'midterm_general', 600],
      ['zz-us-senator-class-1|2024-11-05|general|', 'presidential_general', 700],
      ['zz-us-senator-class-2|2018-11-06|special|', 'standalone_local', 550],
    ]);
    // A candidate's party is party_detailed's, not party_simplified's OTHER (D-944).
    expect(results[1]?.candidates?.map((c) => [c.name, c.party])).toEqual([
      ['Fixture Senator One', 'democratic'],
      ['Fixture Epsilon', 'constitution'],
    ]);
    expect(results[0]).toMatchObject({
      total_votes: 1000,
      margin_votes: 200,
      certified: true,
      checked_at: NOW.toISOString(),
      source_url: 'https://doi.org/10.7910/DVN/FIXTURE',
    });
    const unmapped = await rows(bucket, 'unmapped', UnmappedRowSchema);
    expect(unmapped.map((row) => [row.source_key, row.rows])).toEqual([
      ['2024|HOUSE|US HOUSE|001|district_overlap', 4],
      ['2024|HOUSE|US HOUSE|002|district_overlap', 2],
      ['2024|HOUSE|US HOUSE|003|district_overlap', 2],
      ['2024|SENATE|US SENATE|STATEWIDE|senate_special_ambiguous', 2],
      ['2024|STATE|STATE HOUSE|004|office_string', 6],
      ['2024|STATE|STATE HOUSE|005|office_string', 2],
    ]);
    const coverage = new Map(
      (await rows(bucket, 'coverage', CoverageRowSchema)).map((row) => [row.name, row.value]),
    );
    expect(Object.fromEntries(coverage)).toMatchObject({
      'rows_read:2024': 31,
      'rows_skipped:bad_bool': 1,
      'rows_skipped:bad_date': 1,
      'rows_skipped:bad_votes': 1,
      'rows_skipped:other_state': 1,
      contests: 4,
      results: 3,
      'unmapped:district_overlap': 3,
      'unmapped:office_string': 2,
      'unmapped:senate_special_ambiguous': 1,
      duplicate_contest: 0,
    });
    const checks = new Map(meta?.checks.map((check) => [check.name, check]));
    expect(checks.get('medsl_years')).toEqual({
      name: 'medsl_years',
      passed: true,
      detail: '2024',
    });
    expect(checks.get('tiger_past:2024:cd')).toMatchObject({
      passed: false,
      detail: 'missing:no_file',
    });
  });

  it('the LOCAL and PRESIDENT rows produce no result', async () => {
    const { bucket } = await getTestBucket('data');
    const ctx = context(bucket, csv, true);
    await seed(ctx);
    await runStage(stage, ctx, ['ZZ'], { dryRun: false });
    const results = await rows(bucket, 'results', BResultSchema);
    const unmapped = await rows(bucket, 'unmapped', UnmappedRowSchema);
    const all = JSON.stringify([results, unmapped]);
    for (const text of [
      'CITY COUNCIL',
      'US PRESIDENT',
      'Fixture Whiskey',
      'Fixture Xray',
      'LOCAL',
      'PRESIDENT|',
    ]) {
      expect(all).not.toContain(text);
    }
  });

  it('the 2018 special maps to the class 2 office and the 2024 special won by the regular winner is unmapped as senate_special_ambiguous', async () => {
    const { bucket } = await getTestBucket('data');
    const ctx = context(bucket, csv, true);
    await seed(ctx);
    await runStage(stage, ctx, ['ZZ'], { dryRun: false });
    const results = await rows(bucket, 'results', BResultSchema);
    const special2018 = results.find(
      (row) => row.source_key === 'zz-us-senator-class-2|2018-11-06|special|',
    );
    expect(special2018?.candidates?.find((c) => c.winner)?.name).toBe('Fixture Gamma');
    expect(
      results.some((row) => row.election_date === '2024-11-05' && row.kind === 'special'),
    ).toBe(false);
    const unmapped = await rows(bucket, 'unmapped', UnmappedRowSchema);
    expect(unmapped.filter((row) => row.reason === 'senate_special_ambiguous')).toEqual([
      {
        source_key: '2024|SENATE|US SENATE|STATEWIDE|senate_special_ambiguous',
        year: 2024,
        dataverse: 'SENATE',
        office: 'US SENATE',
        district: 'STATEWIDE',
        reason: 'senate_special_ambiguous',
        rows: 2,
      },
    ]);
    const coverage = await rows(bucket, 'coverage', CoverageRowSchema);
    expect(coverage.find((row) => row.name === 'unmapped:senate_special_ambiguous')?.value).toBe(1);
  });

  it('a year not found is a passed-false dataset check and the stage still writes', async () => {
    const { bucket } = await getTestBucket('data');
    const ctx = context(bucket, csv, true);
    await seed(ctx);
    await runStage(stage, ctx, ['ZZ'], { dryRun: false });
    const meta = await readStageMeta(bucket, 's07-results', 'ZZ');
    const checks = new Map(meta?.checks.map((check) => [check.name, check]));
    for (const year of ['2018', '2020', '2022']) {
      expect(checks.get(`dataset:medsl-precinct-${year}`)).toEqual({
        name: `dataset:medsl-precinct-${year}`,
        passed: false,
        detail: 'not_found:no_dataset',
      });
    }
    expect(checks.get('dataset:medsl-precinct-2024')).toMatchObject({ passed: true, detail: 'ok' });
    expect(meta?.files.find((file) => file.name === 'results')?.rows).toBe(3);
  });

  it('a precinct whose TOTAL row stands beside its mode rows is counted once and its year is read', async () => {
    const { bucket } = await getTestBucket('data');
    // The 700 TOTAL of P1 also comes as two mode rows, as the Delaware and New York files write it.
    const withModes = `${csv.trimEnd()}
2024,GEN,FALSE,ZZ,US SENATE,STATEWIDE,Fixture Senator One,DEMOCRAT,DEMOCRAT,FALSE,500,1,2024-11-05,SENATE,ELECTION DAY,99001,99001,P1
2024,GEN,FALSE,ZZ,US SENATE,STATEWIDE,Fixture Senator One,DEMOCRAT,DEMOCRAT,FALSE,200,1,2024-11-05,SENATE,ABSENTEE,99001,99001,P1
2024,GEN,FALSE,ZZ,US SENATE,STATEWIDE,Fixture Epsilon,CONSTITUTION,OTHER,FALSE,280,1,2024-11-05,SENATE,ELECTION DAY,99001,99001,P1
2024,GEN,FALSE,ZZ,US SENATE,STATEWIDE,Fixture Epsilon,CONSTITUTION,OTHER,FALSE,10,1,2024-11-05,SENATE,ABSENTEE,99001,99001,P1
`;
    const ctx = context(bucket, withModes, true);
    await seed(ctx);
    const { exitCode, summaries } = await runStage(stage, ctx, ['ZZ'], { dryRun: false });
    expect(summaries.map((s) => [s.errorClass, s.failedChecks])).toEqual([[null, []]]);
    expect(exitCode).toBe(0);
    const results = await rows(bucket, 'results', BResultSchema);
    expect(
      results.find((row) => row.source_key === 'zz-us-senator-class-1|2024-11-05|general|'),
    ).toMatchObject({ winner_votes: 700, total_votes: 1000, margin_votes: 400 });
    const coverage = new Map(
      (await rows(bucket, 'coverage', CoverageRowSchema)).map((row) => [row.name, row.value]),
    );
    expect(coverage.get('rows_skipped:mode_breakdown')).toBe(4);
    // Senator One's modes add to the TOTAL of 700, Epsilon's to 290 against a TOTAL of 300: both
    // are partial breakdowns, and the TOTAL is counted.
    expect(coverage.get('mode_partial')).toBe(2);
    expect(coverage.get('mode_conflict')).toBe(0);
    const meta = await readStageMeta(bucket, 's07-results', 'ZZ');
    expect(meta?.checks.find((check) => check.name === 'medsl_years')?.detail).toBe('2024');
  });

  it('modes above their TOTAL skip that contest only and are listed in the conflicts report', async () => {
    const { bucket } = await getTestBucket('data');
    // Senator One's 2024 modes add to 800 against a TOTAL of 700 in P1.
    const withModes = `${csv.trimEnd()}
2024,GEN,FALSE,ZZ,US SENATE,STATEWIDE,Fixture Senator One,DEMOCRAT,DEMOCRAT,FALSE,500,1,2024-11-05,SENATE,ELECTION DAY,99001,99001,P1
2024,GEN,FALSE,ZZ,US SENATE,STATEWIDE,Fixture Senator One,DEMOCRAT,DEMOCRAT,FALSE,300,1,2024-11-05,SENATE,ABSENTEE,99001,99001,P1
`;
    const ctx = context(bucket, withModes, true);
    await seed(ctx);
    const { exitCode, summaries } = await runStage(stage, ctx, ['ZZ'], { dryRun: false });
    expect(summaries.map((s) => [s.errorClass, s.failedChecks])).toEqual([[null, []]]);
    expect(exitCode).toBe(0);
    const results = await rows(bucket, 'results', BResultSchema);
    // The year is read; only the 2024 Senate contest is gone, and the 2024 special beside it,
    // whose seat the regular contest's winner decides, stays unmatched.
    expect(results.map((row) => row.source_key)).toEqual([
      'zz-us-senator-class-1|2018-11-06|general|',
      'zz-us-senator-class-2|2018-11-06|special|',
    ]);
    expect(
      (await rows(bucket, 'unmapped', UnmappedRowSchema)).find(
        (row) => row.reason === 'senate_special_ambiguous',
      ),
    ).toMatchObject({ year: 2024, dataverse: 'SENATE' });
    const coverage = new Map(
      (await rows(bucket, 'coverage', CoverageRowSchema)).map((row) => [row.name, row.value]),
    );
    expect(coverage.get('mode_conflict')).toBe(1);
    expect(coverage.get('mode_conflict_contests')).toBe(1);
    expect(coverage.get('rows_skipped:mode_conflict')).toBeGreaterThan(0);
    const meta = await readStageMeta(bucket, 's07-results', 'ZZ');
    expect(meta?.checks.find((check) => check.name === 'medsl_years')?.detail).toBe('2024');
    const report = await bucket.getStream(bucketKeys.conflictsReport('s07-results', 'ZZ'));
    if (report === null) throw new Error('no conflicts report');
    const listed: unknown[] = [];
    for await (const row of readNdjsonGz(report.body, ConflictRowSchema)) listed.push(row);
    expect(listed).toEqual([
      {
        table: 'results',
        row_key: '2024|SENATE|US SENATE|STATEWIDE|GEN|false|2024-11-05|99001|99001|P1',
        field: 'mode_total',
        chosen: {
          value: '700',
          source_url: 'https://doi.org/10.7910/DVN/FIXTURE',
          checked_at: NOW.toISOString(),
        },
        others: [
          {
            value: '800',
            source_url: 'https://doi.org/10.7910/DVN/FIXTURE',
            quote: null,
            checked_at: NOW.toISOString(),
          },
        ],
      },
    ]);
  });

  it('a county total beside its precincts is not counted, and a contest with more votes than adults is skipped', async () => {
    const { bucket } = await getTestBucket('data');
    // The 2024 Senate contest also comes as a county total row, as New Jersey's 2022 file writes
    // it; one stray 2018 vote takes that contest past the state's 1,000 adults.
    const withTotals = `${csv.trimEnd()}
2024,GEN,FALSE,ZZ,US SENATE,STATEWIDE,Fixture Senator One,DEMOCRAT,DEMOCRAT,FALSE,700,1,2024-11-05,SENATE,TOTAL,99001,99001,Fixture County Totals
2024,GEN,FALSE,ZZ,US SENATE,STATEWIDE,Fixture Epsilon,CONSTITUTION,OTHER,FALSE,300,1,2024-11-05,SENATE,TOTAL,99001,99001,Fixture County Totals
2018,GEN,FALSE,ZZ,US SENATE,STATEWIDE,Fixture Alpha,DEMOCRAT,DEMOCRAT,FALSE,1,1,2018-11-06,SENATE,TOTAL,99001,99001,P9
`;
    const ctx = context(bucket, withTotals, true);
    await seed(ctx, 1000);
    const { exitCode, summaries } = await runStage(stage, ctx, ['ZZ'], { dryRun: false });
    expect(summaries.map((s) => [s.errorClass, s.failedChecks])).toEqual([[null, []]]);
    expect(exitCode).toBe(0);
    const results = await rows(bucket, 'results', BResultSchema);
    expect(results.map((row) => [row.source_key, row.total_votes])).toEqual([
      ['zz-us-senator-class-1|2024-11-05|general|', 1000],
      ['zz-us-senator-class-2|2018-11-06|special|', 1000],
    ]);
    const coverage = new Map(
      (await rows(bucket, 'coverage', CoverageRowSchema)).map((row) => [row.name, row.value]),
    );
    expect(coverage.get('rows_skipped:aggregate_precinct')).toBe(2);
    expect(coverage.get('skipped:votes_over_population')).toBe(1);
  });

  it('an unmapped office string longer than 400 characters is written to the unmapped file', async () => {
    const { bucket } = await getTestBucket('data');
    const question = `BOND QUESTION 1: ${'SHALL THE STATE ISSUE BONDS FOR CAPITAL PROJECTS '.repeat(12).trim()}`;
    expect(question.length).toBeGreaterThan(400);
    const withQuestion = `${csv.trimEnd()}
2024,GEN,FALSE,ZZ,"${question}",STATEWIDE,FOR,,,FALSE,600,1,2024-11-05,STATE,TOTAL,99001,99001,P1
2024,GEN,FALSE,ZZ,"${question}",STATEWIDE,AGAINST,,,FALSE,400,1,2024-11-05,STATE,TOTAL,99001,99001,P1
`;
    const ctx = context(bucket, withQuestion, true);
    await seed(ctx);
    const { exitCode, summaries } = await runStage(stage, ctx, ['ZZ'], { dryRun: false });
    expect(summaries.map((s) => s.errorClass)).toEqual([null]);
    expect(exitCode).toBe(0);
    const unmapped = await rows(bucket, 'unmapped', UnmappedRowSchema);
    expect(unmapped.find((row) => row.office === question)).toMatchObject({
      reason: 'office_string',
      rows: 2,
    });
  });

  it('rows with a blank office are written to the unmapped file as an unmapped office string', async () => {
    const { bucket } = await getTestBucket('data');
    const withBlank = `${csv.trimEnd()}
2024,GEN,FALSE,ZZ,,003,Fixture Gamma,,,TRUE,7,,2024-11-05,STATE,TOTAL,99001,99001,P1
2024,GEN,FALSE,ZZ,,003,Fixture Delta,,,FALSE,5,,2024-11-05,STATE,TOTAL,99001,99001,P2
2024,GEN,FALSE,ZZ,,,Fixture Delta,,,FALSE,3,,2024-11-05,STATE,TOTAL,99001,99001,P1
`;
    const ctx = context(bucket, withBlank, true);
    await seed(ctx);
    const { exitCode, summaries } = await runStage(stage, ctx, ['ZZ'], { dryRun: false });
    expect(summaries.map((s) => s.errorClass)).toEqual([null]);
    expect(exitCode).toBe(0);
    const unmapped = await rows(bucket, 'unmapped', UnmappedRowSchema);
    expect(
      unmapped
        .filter((row) => row.office === '')
        .map((row) => [row.source_key, row.district, row.reason, row.rows]),
    ).toEqual([
      ['2024|STATE||003|office_string', '003', 'office_string', 2],
      ['2024|STATE|||office_string', '', 'office_string', 1],
    ]);
  });

  it('a contest on the date of its office retention election is a retention result under the template rule', async () => {
    const { bucket } = await getTestBucket('data');
    // Fixture rows: a yes and no question counted to the class 1 office on the date of a retention
    // election stage 2 wrote for it; 590 of 1,000 is below the fixture template's three-fifths.
    const withRetention = `${csv.trimEnd()}
2018,GEN,FALSE,ZZ,US SENATE,STATEWIDE,YES,,,FALSE,590,1,2018-08-07,SENATE,TOTAL,99001,99001,P1
2018,GEN,FALSE,ZZ,US SENATE,STATEWIDE,NO,,,FALSE,410,1,2018-08-07,SENATE,TOTAL,99001,99001,P1
`;
    const ctx = context(bucket, withRetention, true);
    await seed(ctx);
    const retentionKey = 'zz-us-senator-class-1|2018-08-07|retention|';
    await writeStage(ctx, 's02-known', {
      office_refs: [
        {
          ...ref('zz-us-senator-class-1', 'us-senate', 'tiger:state:99'),
          template_key: 'associate-judge-east',
        },
        ref('zz-us-senator-class-2', 'us-senate', 'tiger:state:99'),
        ref('zz-us-representative-district-1', 'us-house', 'tiger:cd:9901'),
      ],
      elections: [
        BElectionSchema.parse({
          source_key: retentionKey,
          office_key: 'zz-us-senator-class-1',
          election_date: '2018-08-07',
          kind: 'retention',
          party: null,
          turnout_class: 'standalone_local',
          deadline_conflict: null,
          field_meta: {},
        }),
      ],
    });
    await writeStage(ctx, 's03-templates', { template: [await zzTemplateOutput()] });
    const { exitCode, summaries } = await runStage(stage, ctx, ['ZZ'], { dryRun: false });
    expect(summaries.map((s) => [s.errorClass, s.failedChecks])).toEqual([[null, []]]);
    expect(exitCode).toBe(0);
    const results = await rows(bucket, 'results', BResultSchema);
    expect(results.find((row) => row.source_key === retentionKey)).toMatchObject({
      office_key: 'zz-us-senator-class-1',
      election_key: retentionKey,
      election_date: '2018-08-07',
      kind: 'retention',
      total_votes: 1000,
      yes_votes: 590,
      no_votes: 410,
      retained: false,
      winner_votes: null,
      margin_votes: null,
      contested: null,
      candidates: null,
    });
    // The office's other contests keep the kind their MEDSL stage gives.
    expect(
      results.find((row) => row.source_key === 'zz-us-senator-class-1|2018-11-06|general|'),
    ).toMatchObject({ kind: 'general', retained: null });
  });

  it('LOCAL rows give results for inventory offices', async () => {
    const { bucket } = await getTestBucket('data');
    const header =
      'year,stage,special,state_po,office,district,candidate,party_detailed,party_simplified,writein,votes,magnitude,date,dataverse,mode,county_fips,jurisdiction_fips,precinct,county_name,jurisdiction_name';
    const line = (
      office: string,
      district: string,
      candidate: string,
      votes: number,
      precinct: string,
      writein = false,
    ) =>
      `2024,GEN,FALSE,ZZ,${office},${district},${candidate},NONPARTISAN,NONPARTISAN,${writein ? 'TRUE' : 'FALSE'},${String(votes)},1,2024-11-05,LOCAL,TOTAL,99001,9900100001,${precinct},FIXTURE,FIXTURE CITY`;
    const ward = 'CITY OF FIXTURE COUNCIL';
    const localCsv = [
      header,
      line(ward, 'WARD 2', 'Fixture Alpha', 300, 'P1'),
      line(ward, 'WARD 2', 'Fixture Bravo', 200, 'P1'),
      line(ward, 'WARD 2', 'Fixture Charlie', 50, 'P1'),
      line(ward, 'WARD 2', 'Fixture Alpha', 100, 'P2'),
      line(ward, 'WARD 2', 'Fixture Bravo', 150, 'P2'),
      line(ward, 'WARD 2', 'Fixture Charlie', 25, 'P2'),
      // A write-in total counts in the total only; under-votes are never counted.
      line(ward, 'WARD 2', 'WRITEIN', 10, 'P1', true),
      line(ward, 'WARD 2', 'UNDERVOTES', 40, 'P1'),
      // No rule places it: reported, never mapped.
      line('FIXTURE MOSQUITO DISTRICT TRUSTEE', '', 'Fixture Delta', 30, 'P1'),
      line('FIXTURE MOSQUITO DISTRICT TRUSTEE', '', 'Fixture Echo', 20, 'P1'),
      '',
    ].join('\n');
    const ctx = context(bucket, localCsv, true);
    await seed(ctx);
    const unitKey = 'census:990001';
    const inventoryKey = `ZZ|${unitKey}|city-council|ward-2`;
    // Stage 4's office made from the inventory row (PIPE-expand step 3a).
    await writeStage(ctx, 's04-expand', {
      office_refs: [
        OfficeRefRowSchema.parse({
          ...ref(
            'zz-fixture-city-council-ward-2',
            'city-council',
            `parent_fallback:${unitKey}:ward-2`,
          ),
          identity: `contest:${inventoryKey}`,
          origin: 's04-expand',
          jurisdiction_key: unitKey,
          jurisdiction_kind: 'city',
          partisan: false,
        }),
      ],
    });
    const rule: LocalContestRule = {
      state: 'ZZ',
      source: 'medsl',
      office_pattern: '^CITY OF (?<unit>.+) COUNCIL$',
      office_type_id: 'city-council',
      unit_kind: 'city',
      unit_from: 'unit',
      strip_words: ['city'],
      district_from: 'district',
      title: 'Council',
    };
    const module = makeS07Results({
      withScratchDb,
      loadLocalRules: () => Promise.resolve([rule]),
      loadUnits: () =>
        Promise.resolve([
          {
            key: unitKey,
            kind: 'city',
            name: 'Fixture city',
            folded: foldUnitName('Fixture city', []),
            countyGeoids: ['99001'],
            active: true,
          },
        ]),
    });
    const { exitCode } = await runStage(module, ctx, ['ZZ'], { dryRun: false });
    expect(exitCode).toBe(0);
    const results = await rows(bucket, 'results', BResultSchema);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      source_key: 'zz-fixture-city-council-ward-2|2024-11-05|general|',
      office_key: 'zz-fixture-city-council-ward-2',
      kind: 'general',
      total_votes: 835,
      winner_votes: 400,
      margin_votes: 50,
      contested: true,
      certified: true,
      source_url: 'https://doi.org/10.7910/DVN/FIXTURE',
    });
    expect(results[0]?.candidates?.map((c) => [c.name, c.votes, c.winner])).toEqual([
      ['Fixture Alpha', 400, true],
      ['Fixture Bravo', 350, false],
      ['Fixture Charlie', 75, false],
    ]);
    const unmapped = await rows(bucket, 'unmapped', UnmappedRowSchema);
    expect(unmapped.map((row) => [row.dataverse, row.office, row.reason, row.rows])).toEqual([
      ['LOCAL', 'FIXTURE MOSQUITO DISTRICT TRUSTEE', 'local_unplaced', 2],
    ]);
    // No candidate name reaches the unmapped file.
    expect(JSON.stringify(unmapped)).not.toContain('Fixture Delta');
    const coverage = new Map(
      (await rows(bucket, 'coverage', CoverageRowSchema)).map((row) => [row.name, row.value]),
    );
    expect(Object.fromEntries(coverage)).toMatchObject({
      local_rows: 10,
      local_contests: 1,
      local_results: 1,
      local_unplaced: 2,
      local_no_office: 0,
      'unmapped:local_unplaced': 1,
    });
  });

  it('with no year read the state keeps its previous output', async () => {
    const { bucket } = await getTestBucket('data');
    const first = context(bucket, csv, true);
    await seed(first);
    await runStage(stage, first, ['ZZ'], { dryRun: false });
    const before = await readStageMeta(bucket, 's07-results', 'ZZ');
    const second = context(bucket, csv, false);
    const { exitCode, summaries } = await runStage(stage, second, ['ZZ'], { dryRun: false });
    expect(exitCode).toBe(1);
    expect(summaries[0]?.failedChecks).toEqual(['medsl_years']);
    expect(await readStageMeta(bucket, 's07-results', 'ZZ')).toEqual(before);
    const failed = await bucket.getJson(
      bucketKeys.stageFailed('s07-results', 'ZZ', second.runId),
      StageFailedSchema,
    );
    expect(failed?.checks.find((check) => check.name === 'dataset:medsl-precinct-2024')).toEqual({
      name: 'dataset:medsl-precinct-2024',
      passed: false,
      detail: `not_found:no_file:${DOI}`,
    });
  });

  it('a history run reads every MEDSL year, so its output keeps the rows before its year', async () => {
    const { bucket } = await getTestBucket('data');
    const first = context(bucket, csv, true);
    await seed(first);
    expect((await runStage(stage, first, ['ZZ'], { dryRun: false })).exitCode).toBe(0);
    const before = await rows(bucket, 'results', BResultSchema);
    expect(before.map((row) => row.election_date)).toEqual([
      '2018-11-06',
      '2024-11-05',
      '2018-11-06',
    ]);
    // A window that starts after every MEDSL year still reads them all and writes the same rows.
    const { exitCode, summaries } = await runStage(
      stage.withFrom(2026),
      context(bucket, csv, true),
      ['ZZ'],
      { dryRun: false },
    );
    expect(summaries.map((s) => [s.errorClass, s.failedChecks])).toEqual([[null, []]]);
    expect(exitCode).toBe(0);
    expect(await rows(bucket, 'results', BResultSchema)).toEqual(before);
    const names = (await readStageMeta(bucket, 's07-results', 'ZZ'))?.checks.map((c) => c.name);
    for (const year of ['2018', '2020', '2022', '2024']) {
      expect(names).toContain(`dataset:medsl-precinct-${year}`);
    }
  });
});

describe('s07-results parts', () => {
  const EXPORT_HOST = 'results.example.test';
  const hosts = () => Promise.resolve(new Set([EXPORT_HOST]));
  const noScratch = (() =>
    Promise.reject(
      new Error('the state part never runs MEDSL'),
    )) as unknown as typeof withScratchDb;

  function result(slug: string, over: Partial<BResult> = {}): BResult {
    return BResultSchema.parse({
      source_key: `${slug}|2024-11-05|general|`,
      office_key: slug,
      election_key: null,
      election_date: '2024-11-05',
      kind: 'general',
      party: null,
      turnout_class: 'presidential_general',
      total_votes: 1000,
      winner_votes: 600,
      margin_votes: 200,
      contested: true,
      candidates: null,
      certified: true,
      source_url: 'https://doi.org/10.7910/DVN/FIXTURE',
      checked_at: '2026-11-01T00:00:00.000Z',
      ...over,
    });
  }

  /** A state-export row: its source is a results host. */
  function exportRow(slug: string, certified: boolean): BResult {
    return result(slug, {
      certified,
      winner_votes: 650,
      source_url: `https://${EXPORT_HOST}/2024-11-05/export.csv`,
    });
  }

  /** A fake state part: `rows`, its check and dataset, or a format error. */
  function fakeExports(
    rows: readonly BResult[] | 'format',
  ): typeof runStateResults & { calls(): number } {
    let calls = 0;
    const fake = (_ctx: RunContext, state: string): Promise<StateResultsOutcome> => {
      calls += 1;
      if (rows === 'format') {
        return Promise.reject(new ResultsFormatError('nc-enrs', 'unknown header'));
      }
      return Promise.resolve({
        rows,
        datasets: {
          'nc-enrs': {
            edition: '2024-11-05',
            downloaded_on: '2026-11-29',
            source_url: `https://${EXPORT_HOST}/2024-11-05/export.csv`,
          },
        },
        check: {
          name: `results_export:${state}`,
          passed: true,
          detail: JSON.stringify({
            source: 'nc-enrs',
            status: 'loaded',
            dates: 1,
            contests: rows.length,
            mapped: rows.length,
            unmapped: 0,
            skipped: { too_many_candidates: 0, tie: 0 },
          }),
        },
        coverage: {
          status: 'loaded',
          dates: 1,
          contests: rows.length,
          mapped: rows.length,
          unmapped: 0,
          skipped: 0,
        },
      });
    };
    return Object.assign(fake, { calls: () => calls });
  }

  /** Writes a complete s07-results output of `state` through the runner. */
  async function previous(
    ctx: RunContext,
    state: string,
    results: readonly BResult[],
  ): Promise<void> {
    const module: StageModule = {
      id: 's07-results',
      milestone: 3,
      blockingChecks: [],
      states: () => Promise.resolve([state]),
      async run(_ctx, _state, opts) {
        return {
          files: [
            await opts.out.writeRows('results', results),
            await opts.out.writeRows('unmapped', []),
            await opts.out.writeRows('coverage', [{ name: 'results', value: results.length }]),
          ],
          checks: [{ name: 'medsl_years', passed: true, detail: '2024' }],
          datasets: {
            'medsl-precinct-2024': {
              edition: '2026-05-04',
              downloaded_on: '2026-11-01',
              source_url: 'https://doi.org/10.7910/DVN/FIXTURE',
            },
          },
        };
      },
    };
    expect((await runStage(module, ctx, [state], { dryRun: false })).exitCode).toBe(0);
  }

  async function lines(bucket: DataBucket, state: string): Promise<string[]> {
    const bytes = await bucket.getBytes(
      bucketKeys.stageOut('s07-results', state, 'results.ndjson.gz'),
    );
    return gunzipSync(bytes ?? new Uint8Array())
      .toString('utf8')
      .split('\n')
      .filter((line) => line !== '');
  }

  function stateStage(rows: readonly BResult[] | 'format') {
    const exports = fakeExports(rows);
    return {
      exports,
      module: makeS07Results({
        withScratchDb: noScratch,
        runStateResults: exports,
        resultsHosts: hosts,
      }),
    };
  }

  it('the state part keeps the MEDSL rows', async () => {
    const { bucket } = await getTestBucket('data');
    const ctx = context(bucket, csv, true);
    await previous(ctx, 'NC', [result('nc-office-a'), result('nc-office-c')]);
    const before = await lines(bucket, 'NC');
    const { module, exports } = stateStage([exportRow('nc-office-b', true)]);
    const run = await runResults(module, ctx, ['NC'], { dryRun: false, part: 'state' });
    expect(run.exitCode).toBe(0);
    expect(exports.calls()).toBe(1);
    const after = await lines(bucket, 'NC');
    expect(after).toHaveLength(3);
    // The two MEDSL rows byte for byte, the state row between them by source_key.
    expect(after[0]).toBe(before[0]);
    expect(after[2]).toBe(before[1]);
    expect(BResultSchema.parse(JSON.parse(after[1] ?? '')).office_key).toBe('nc-office-b');
    const meta = await readStageMeta(bucket, 's07-results', 'NC');
    expect(meta?.files.map((file) => file.name)).toEqual(['results', 'unmapped', 'coverage']);
    expect(meta?.checks.map((check) => check.name)).toEqual([
      'medsl_years',
      'results_export:NC',
      'results_export_format:NC',
      'results_shrink',
    ]);
    expect(Object.keys(meta?.datasets ?? {}).sort()).toEqual(['medsl-precinct-2024', 'nc-enrs']);
  });

  it('the MEDSL part keeps the state rows', async () => {
    const { bucket } = await getTestBucket('data');
    const ctx = context(bucket, csv, true);
    await seed(ctx);
    await previous(ctx, 'ZZ', [exportRow('zz-state-export-office', true)]);
    const module = makeS07Results({ withScratchDb, resultsHosts: hosts });
    const run = await runResults(module, ctx, ['ZZ'], { dryRun: false, part: 'medsl' });
    expect(run.exitCode).toBe(0);
    const results = await rows(bucket, 'results', BResultSchema);
    expect(results.map((row) => row.source_key)).toEqual([
      'zz-state-export-office|2024-11-05|general|',
      'zz-us-senator-class-1|2018-11-06|general|',
      'zz-us-senator-class-1|2024-11-05|general|',
      'zz-us-senator-class-2|2018-11-06|special|',
    ]);
  });

  it('a certified state row replaces the MEDSL row', async () => {
    const { bucket } = await getTestBucket('data');
    const ctx = context(bucket, csv, true);
    await previous(ctx, 'NC', [result('nc-office-a'), result('nc-office-b')]);
    const certified = stateStage([exportRow('nc-office-a', true), exportRow('nc-office-b', false)]);
    await runResults(certified.module, ctx, ['NC'], { dryRun: false, part: 'state' });
    const after = (await lines(bucket, 'NC')).map((line) => BResultSchema.parse(JSON.parse(line)));
    expect(after.map((row) => [row.office_key, row.source_url, row.certified])).toEqual([
      // The certified state row wins its key; an uncertified one does not.
      ['nc-office-a', `https://${EXPORT_HOST}/2024-11-05/export.csv`, true],
      ['nc-office-b', 'https://doi.org/10.7910/DVN/FIXTURE', true],
    ]);
  });

  it('outside the results states the state part does nothing', async () => {
    const { bucket } = await getTestBucket('data');
    const ctx = context(bucket, csv, true);
    const { module, exports } = stateStage([exportRow('ms-office', true)]);
    const run = await runResults(module, ctx, ['MS'], { dryRun: false, part: 'state' });
    expect(run.exitCode).toBe(0);
    expect(exports.calls()).toBe(0);
    const written: string[] = [];
    for await (const info of bucket.list('stage-out/s07-results/')) written.push(info.key);
    expect(written).toEqual([]);
  });

  it('the export check is recorded', async () => {
    const { bucket } = await getTestBucket('data');
    const ctx = context(bucket, csv, true);
    const { module } = stateStage([exportRow('nc-office-b', true)]);
    expect((await runResults(module, ctx, ['NC'], { dryRun: false, part: 'state' })).exitCode).toBe(
      0,
    );
    const meta = await readStageMeta(bucket, 's07-results', 'NC');
    const check = meta?.checks.find((entry) => entry.name === 'results_export:NC');
    expect(check?.passed).toBe(true);
    expect(JSON.parse(check?.detail ?? '{}')).toMatchObject({
      source: 'nc-enrs',
      status: 'loaded',
      dates: 1,
      mapped: 1,
      unmapped: 0,
    });
  });

  it('a broken export keeps the last good output', async () => {
    const { bucket } = await getTestBucket('data');
    const ctx = context(bucket, csv, true);
    await previous(ctx, 'NC', [result('nc-office-a')]);
    const before = await readStageMeta(bucket, 's07-results', 'NC');
    const beforeLines = await lines(bucket, 'NC');
    const { module } = stateStage('format');
    const run = await runResults(module, ctx, ['NC'], { dryRun: false, part: 'state' });
    expect(run.exitCode).toBe(1);
    expect(run.summaries[0]?.failedChecks).toEqual(['results_export_format:NC']);
    expect(await readStageMeta(bucket, 's07-results', 'NC')).toEqual(before);
    expect(await lines(bucket, 'NC')).toEqual(beforeLines);
    const failed = await bucket.getJson(
      bucketKeys.stageFailed('s07-results', 'NC', ctx.runId),
      StageFailedSchema,
    );
    expect(failed?.checks.find((entry) => entry.name === 'results_export_format:NC')?.passed).toBe(
      false,
    );
  });

  it('a conflicting export and MEDSL row keep the merged row and write a conflicts row', async () => {
    const { bucket } = await getTestBucket('data');
    const ctx = context(bucket, csv, true);
    const candidates = (winner: 'Fixture Ann' | 'Fixture Bob') => [
      {
        name: 'Fixture Ann',
        party: 'democratic',
        votes: winner === 'Fixture Ann' ? 600 : 400,
        winner: winner === 'Fixture Ann',
      },
      {
        name: 'Fixture Bob',
        party: 'republican',
        votes: winner === 'Fixture Bob' ? 600 : 400,
        winner: winner === 'Fixture Bob',
      },
    ];
    await previous(ctx, 'NC', [
      result('nc-office-a', { candidates: candidates('Fixture Ann') }),
      result('nc-office-b', { candidates: candidates('Fixture Ann') }),
      result('nc-office-c', { candidates: candidates('Fixture Ann') }),
    ]);
    const { module } = stateStage([
      // Another winner: the certified export row wins its key and the MEDSL winner is the other value.
      { ...exportRow('nc-office-a', true), candidates: candidates('Fixture Bob') },
      // The same winner with another total: an uncertified export row, so the MEDSL row stands.
      {
        ...exportRow('nc-office-b', false),
        candidates: candidates('Fixture Ann'),
        total_votes: 1010,
      },
      // Agreement.
      { ...exportRow('nc-office-c', true), candidates: candidates('Fixture Ann') },
    ]);
    expect((await runResults(module, ctx, ['NC'], { dryRun: false, part: 'state' })).exitCode).toBe(
      0,
    );
    const after = (await lines(bucket, 'NC')).map((line) => BResultSchema.parse(JSON.parse(line)));
    expect(after.map((row) => [row.office_key, row.source_url])).toEqual([
      ['nc-office-a', `https://${EXPORT_HOST}/2024-11-05/export.csv`],
      ['nc-office-b', 'https://doi.org/10.7910/DVN/FIXTURE'],
      ['nc-office-c', `https://${EXPORT_HOST}/2024-11-05/export.csv`],
    ]);
    const report = await bucket.getStream(bucketKeys.conflictsReport('s07-results', 'NC'));
    expect(report).not.toBeNull();
    const conflicts = [];
    if (report !== null) {
      for await (const row of readNdjsonGz(report.body, ConflictRowSchema)) {
        conflicts.push(row);
      }
    }
    expect(conflicts).toEqual([
      {
        table: 'results',
        row_key: 'nc-office-a|2024-11-05|general|',
        field: 'winners',
        chosen: {
          value: 'republican',
          source_url: `https://${EXPORT_HOST}/2024-11-05/export.csv`,
          checked_at: '2026-11-01T00:00:00.000Z',
        },
        others: [
          {
            value: 'democratic',
            source_url: 'https://doi.org/10.7910/DVN/FIXTURE',
            quote: null,
            checked_at: '2026-11-01T00:00:00.000Z',
          },
        ],
      },
    ]);
    const coverage = new Map(
      (await rows(bucket, 'coverage', CoverageRowSchema, 'NC')).map((row) => [row.name, row.value]),
    );
    expect(Object.fromEntries(coverage)).toMatchObject({
      results_two_sources: 3,
      results_conflict: 2,
      'results_conflict:winners': 1,
      'results_conflict:total_votes': 1,
      // A total is no value the report holds: it is counted, not listed.
      results_conflict_unreported: 1,
    });
  });

  it('a format error on the newest stored export keeps the last good output', async () => {
    const { bucket } = await getTestBucket('data');
    const ctx = context(bucket, csv, true);
    await previous(ctx, 'NC', [result('nc-office-a')]);
    const before = await readStageMeta(bucket, 's07-results', 'NC');
    const module = makeS07Results({
      withScratchDb: noScratch,
      runStateResults: fakeExports([exportRow('nc-office-b', true)]),
      resultsHosts: hosts,
      readNewestExport: () => Promise.reject(new ResultsFormatError('nc-enrs', 'unknown header')),
    });
    const run = await runResults(module, ctx, ['NC'], { dryRun: false, part: 'state' });
    expect(run.exitCode).toBe(1);
    expect(run.summaries[0]?.failedChecks).toEqual(['results_export_format:NC']);
    expect(await readStageMeta(bucket, 's07-results', 'NC')).toEqual(before);
  });
});

describe('s07-results US', () => {
  const PRESIDENT = 'president-of-the-united-states';
  const VICE_PRESIDENT = 'vice-president-of-the-united-states';
  const STATE_FILES = { ME: 501, DE: 502 } as const;
  const HEADER =
    'year,stage,special,state_po,office,district,candidate,party_detailed,party_simplified,writein,votes,magnitude,date,dataverse,mode,county_fips,jurisdiction_fips,precinct';

  function line(
    state: string,
    candidate: string,
    party: string,
    votes: number,
    precinct: string,
    mode = 'TOTAL',
  ): string {
    return `2024,GEN,FALSE,${state},US PRESIDENT,STATEWIDE,${candidate},${party},${party},FALSE,${String(votes)},1,2024-11-05,PRESIDENT,${mode},99001,99001,${precinct}`;
  }

  // Two States' presidential rows with invented names: Maine counts the TOTAL row of a precinct
  // whose modes are also listed, and drops an undervote marker and another office's row.
  const FILES: Readonly<Record<keyof typeof STATE_FILES, string>> = {
    ME: [
      HEADER,
      line('ME', 'ALICE Q FIXTURE', 'DEMOCRAT', 300, 'P1'),
      line('ME', 'ALICE Q FIXTURE', 'DEMOCRAT', 200, 'P2'),
      line('ME', 'BRUNO R SAMPLE', 'REPUBLICAN', 200, 'P1'),
      line('ME', 'BRUNO R SAMPLE', 'REPUBLICAN', 150, 'P2', 'ELECTION DAY'),
      line('ME', 'BRUNO R SAMPLE', 'REPUBLICAN', 100, 'P2', 'ABSENTEE'),
      line('ME', 'BRUNO R SAMPLE', 'REPUBLICAN', 250, 'P2'),
      line('ME', 'UNDERVOTES', '', 10, 'P1'),
      '2024,GEN,FALSE,ME,US SENATE,STATEWIDE,FIXTURE SENATOR,DEMOCRAT,DEMOCRAT,FALSE,999,1,2024-11-05,SENATE,TOTAL,99001,99001,P1',
      '',
    ].join('\n'),
    DE: [
      HEADER,
      line('DE', 'ALICE Q FIXTURE', 'DEMOCRAT', 600, 'P1'),
      line('DE', 'BRUNO R SAMPLE', 'REPUBLICAN', 400, 'P1'),
      '',
    ].join('\n'),
  };

  /**
   * An Archives results page of 2024 with invented candidates: every State's electors for Alice
   * Q. Fixture and Carla Example, but Maine's, split three to one.
   */
  async function archivesPage(): Promise<string> {
    const register = await loadElectoralVotes();
    const cells = (values: readonly (number | string)[]) =>
      values
        .map(
          (value) => `<td>${typeof value === 'number' && value === 0 ? '-' : String(value)}</td>`,
        )
        .join('');
    const body = PIPELINE_STATES.map(({ code, name }) => {
      const electors = register.states.find((row) => row.state === code)?.electoral_votes ?? 0;
      const [alice, bruno] = code === 'ME' ? [3, 1] : [electors, 0];
      return `<tr>${cells([name, electors, alice, bruno, alice, bruno])}</tr>`;
    });
    const total = register.states.reduce((sum, row) => sum + row.electoral_votes, 0);
    return [
      '<html><body><table>',
      '<tr><th rowspan="2">State</th><th rowspan="2">Electoral Votes</th>',
      '<th colspan="2">For President</th><th colspan="2">For Vice-President</th></tr>',
      '<tr><th>Alice Q. Fixture, of Fixtureland</th><th>Bruno R. Sample, of Sampleland</th>',
      '<th>Carla Example, of Fixtureland</th><th>Dmitri Placeholder, of Sampleland</th></tr>',
      ...body,
      `<tr>${cells(['Total', total, total - 1, 1, total - 1, 1])}</tr>`,
      '</table></body></html>',
    ].join('\n');
  }

  function usContext(bucket: DataBucket, archives: string | null): RunContext {
    const fetcher = scriptedFetcher(bucket as MemoryBucket, (url) => {
      if (url.startsWith(`${DATAVERSE}/api/search`)) {
        return json({
          status: 'OK',
          data: {
            items: [{ name: 'Precinct-Level Returns 2024 by Individual State', global_id: DOI }],
          },
        });
      }
      if (url === `${DATAVERSE}/api/datasets/:persistentId/?persistentId=${DOI}`) {
        return json({
          status: 'OK',
          data: {
            latestVersion: {
              releaseTime: '2026-05-04T17:13:22Z',
              versionNumber: 1,
              versionMinorNumber: 0,
              files: Object.entries(STATE_FILES).map(([state, id]) => ({
                dataFile: {
                  id,
                  filename: `2024-${state.toLowerCase()}-precinct-general.csv`,
                  md5: createHash('md5')
                    .update(FILES[state as keyof typeof STATE_FILES])
                    .digest('hex'),
                },
              })),
            },
          },
        });
      }
      for (const [state, id] of Object.entries(STATE_FILES)) {
        if (url === `${DATAVERSE}/api/access/datafile/${String(id)}`) {
          return {
            kind: 'body',
            contentType: 'text/plain; charset=utf-8',
            body: FILES[state as keyof typeof STATE_FILES],
          };
        }
      }
      if (url === 'https://www.archives.gov/electoral-college/2024' && archives !== null) {
        return { kind: 'body', contentType: 'text/html; charset=utf-8', body: archives };
      }
      return undefined;
    });
    return createRunContext({
      env: env(testRunId()),
      now: NOW,
      bucket,
      fetcher,
      log: quietLogger(),
    });
  }

  async function knownStates(ctx: RunContext, states: readonly string[]): Promise<void> {
    const module: StageModule = {
      id: 's02-known',
      milestone: 2,
      blockingChecks: [],
      states: () => Promise.resolve(states),
      async run(_ctx, _state, opts) {
        return { files: [await opts.out.writeRows('office_refs', [])], checks: [], datasets: {} };
      },
    };
    expect((await runStage(module, ctx, states, { dryRun: false })).exitCode).toBe(0);
  }

  async function electorRows(bucket: DataBucket): Promise<BElectorContest[]> {
    const out: BElectorContest[] = [];
    for await (const row of readStageRows(
      bucket,
      's07-results',
      'US',
      'elector_results',
      BElectorContestSchema,
    )) {
      out.push(row);
    }
    return out;
  }

  it('the US run writes elector results', async () => {
    const { bucket } = await getTestBucket('data');
    const ctx = usContext(bucket, await archivesPage());
    await knownStates(ctx, ['DE', 'US']);
    expect(await stage.states(ctx)).toEqual(['DE', 'US']);
    const { exitCode, summaries } = await runStage(stage, ctx, ['US'], { dryRun: false });
    expect(summaries.map((s) => [s.errorClass, s.failedChecks])).toEqual([[null, []]]);
    expect(exitCode).toBe(0);
    const meta = await readStageMeta(bucket, 's07-results', 'US');
    expect(meta?.files.map((file) => file.name)).toEqual(['elector_results', 'coverage']);
    expect(Object.keys(meta?.datasets ?? {}).sort()).toEqual([
      'archives-electoral-college:2024',
      'medsl-precinct-2024',
    ]);
    const checks = new Map(meta?.checks.map((check) => [check.name, check]));
    expect(checks.get('medsl_years')).toMatchObject({ passed: true, detail: '2024' });
    expect(checks.get('archives_electoral:2024')).toMatchObject({ passed: true });
    expect(checks.get('dataset:medsl-precinct-2024:president')).toMatchObject({
      passed: true,
      detail: 'not_found=49 read=2',
    });
    expect(checks.get('dataset:medsl-precinct-2020:president')).toMatchObject({ passed: false });

    const rows = await electorRows(bucket);
    // 51 State contests and Maine's and Nebraska's 5 district contests, for each office.
    expect(rows).toHaveLength(112);
    expect(rows.every((row) => row.election_date === '2024-11-05')).toBe(true);
    expect(rows.some((row) => row.state === 'US')).toBe(false);
    const byKey = new Map(rows.map((row) => [row.source_key, row]));
    expect(byKey.get(`${PRESIDENT}|2024-11-05|DE`)).toMatchObject({
      total_votes: 1000,
      winner_votes: 600,
      margin_votes: 200,
      electoral_votes: 3,
      source_url: 'https://www.archives.gov/electoral-college/2024',
      candidates: [
        {
          name: 'ALICE Q FIXTURE',
          party: 'democratic',
          votes: 600,
          electoral_votes: 3,
          winner: true,
        },
        {
          name: 'BRUNO R SAMPLE',
          party: 'republican',
          votes: 400,
          electoral_votes: 0,
          winner: false,
        },
      ],
    });
    // Maine: the TOTAL row of a precinct with modes counted once, the undervote left out.
    expect(byKey.get(`${PRESIDENT}|2024-11-05|ME`)).toMatchObject({
      unit: 'state',
      allocation: 'district',
      electoral_votes: 2,
      total_votes: 950,
      winner_votes: 500,
      margin_votes: 50,
    });
    expect(byKey.get(`${PRESIDENT}|2024-11-05|ME-cd2`)).toMatchObject({
      unit: 'cd:2',
      electoral_votes: 1,
      total_votes: null,
      candidates: null,
    });
    // A State with no MEDSL file: electoral votes only.
    expect(byKey.get(`${PRESIDENT}|2024-11-05|CA`)).toMatchObject({
      electoral_votes: 54,
      total_votes: null,
      candidates: [
        { name: 'Alice Q. Fixture', party: null, votes: null, electoral_votes: 54, winner: true },
      ],
    });
    expect(byKey.get(`${VICE_PRESIDENT}|2024-11-05|DE`)).toMatchObject({
      total_votes: null,
      candidates: [
        { name: 'Carla Example', party: null, votes: null, electoral_votes: 3, winner: true },
      ],
    });

    const coverage = new Map<string, number>();
    for await (const row of readStageRows(
      bucket,
      's07-results',
      'US',
      'coverage',
      CoverageRowSchema,
    )) {
      coverage.set(row.name, row.value);
    }
    expect(Object.fromEntries(coverage)).toMatchObject({
      'elector_results:2024': 51,
      'elector_popular:2024': 2,
      'elector_electoral:2024': 51,
      'elector_agree:2024': 2,
      'elector_rows:2024': 112,
      elector_conflicts: 0,
      president_rows_unmatched: 0,
      'president_rows_skipped:mode_breakdown': 2,
    });
    // No disagreement, so no conflicts report.
    expect(await bucket.head(bucketKeys.conflictsReport('s07-results', 'US'))).toBeNull();
  });

  it('with no Archives page the US run keeps the popular figures and leaves electoral votes null', async () => {
    const { bucket } = await getTestBucket('data');
    const ctx = usContext(bucket, null);
    const { exitCode } = await runStage(stage, ctx, ['US'], { dryRun: false });
    expect(exitCode).toBe(0);
    const meta = await readStageMeta(bucket, 's07-results', 'US');
    expect(meta?.checks.find((check) => check.name === 'archives_electoral:2024')).toMatchObject({
      passed: false,
    });
    const rows = await electorRows(bucket);
    expect(rows.map((row) => row.source_key)).toEqual([
      `${PRESIDENT}|2024-11-05|DE`,
      `${PRESIDENT}|2024-11-05|ME`,
    ]);
    expect(rows[0]?.candidates?.map((candidate) => candidate.electoral_votes)).toEqual([
      null,
      null,
    ]);
  });
});

describe('lettered and named districts', () => {
  const MA_FIXTURE = join(
    import.meta.dirname,
    '..',
    'sources',
    '__fixtures__',
    'medsl-repair',
    'medsl-2024-ma-state-house-excerpt.csv',
  );
  /** The three House districts of the excerpt: GEOID, TIGER name and the fixture office. */
  const MA_HOUSE = [
    {
      geoid: '25006',
      name: 'Barnstable-Dukes-Nantucket District',
      slug: 'ma-fixture-house-barnstable-dukes-nantucket',
    },
    { geoid: '25121', name: '11th Plymouth District', slug: 'ma-fixture-house-11th-plymouth' },
    { geoid: '25151', name: '10th Worcester District', slug: 'ma-fixture-house-10th-worcester' },
  ];
  const square = (i: number): [number, number][][] => [
    [
      [-71 + i, 42],
      [-70.5 + i, 42],
      [-70.5 + i, 42.5],
      [-71 + i, 42.5],
      [-71 + i, 42],
    ],
  ];

  /** The 2024 TIGER SLDL file of the three districts, as the Census serves it. */
  async function sldlZip(): Promise<Buffer> {
    const layer = {
      type: 'FeatureCollection',
      features: MA_HOUSE.map((d, i) => ({
        type: 'Feature',
        properties: { STATEFP: '25', SLDLST: d.geoid.slice(2), GEOID: d.geoid, NAMELSAD: d.name },
        geometry: { type: 'Polygon', coordinates: square(i) },
      })),
    };
    const shapefile = await mapshaper.applyCommands(
      '-i layer.json -o tl_2024_25_sldl.shp format=shapefile',
      { 'layer.json': JSON.stringify(layer) },
    );
    return storedZip(
      Object.entries(shapefile).map(([name, data]) => ({
        name,
        data: typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data),
      })),
    );
  }

  function maScript(body: string, zip: Buffer) {
    const md5 = createHash('md5').update(body).digest('hex');
    const sldlDir = 'https://www2.census.gov/geo/tiger/TIGER2024/SLDL/';
    return (url: string): Answer | undefined => {
      if (url.startsWith(`${DATAVERSE}/api/search`)) {
        return json({
          status: 'OK',
          data: {
            items: [{ name: 'Precinct-Level Returns 2024 by Individual State', global_id: DOI }],
          },
        });
      }
      if (url === `${DATAVERSE}/api/datasets/:persistentId/?persistentId=${DOI}`) {
        return json({
          status: 'OK',
          data: {
            latestVersion: {
              releaseTime: '2026-05-01T14:12:59Z',
              versionNumber: 1,
              versionMinorNumber: 0,
              files: [
                { dataFile: { id: 2, filename: '2024-wa-precinct-general.tab' } },
                { dataFile: { id: ZZ_FILE_ID, filename: '2024-ma-precinct-general.csv', md5 } },
              ],
            },
          },
        });
      }
      if (url === `${DATAVERSE}/api/access/datafile/${String(ZZ_FILE_ID)}`) {
        return { kind: 'body', contentType: 'text/csv', body };
      }
      if (url === sldlDir) {
        return {
          kind: 'body',
          contentType: 'text/html',
          body: '<html><body><a href="tl_2024_25_sldl.zip">tl_2024_25_sldl.zip</a></body></html>',
        };
      }
      if (url === `${sldlDir}tl_2024_25_sldl.zip`) {
        return { kind: 'body', contentType: 'application/zip', body: zip };
      }
      if (url.startsWith('https://www2.census.gov/geo/tiger/')) {
        return {
          kind: 'body',
          contentType: 'text/html',
          body: '<html><body><pre></pre></body></html>',
        };
      }
      return undefined;
    };
  }

  it('a lettered state maps its House rows', { timeout: 60_000 }, async () => {
    const { bucket } = await getTestBucket('data');
    const body = Buffer.from((await readSavedSample(MA_FIXTURE)).bytes).toString('utf8');
    const fetcher = scriptedFetcher(bucket as MemoryBucket, maScript(body, await sldlZip()));
    const ctx = createRunContext({
      env: env(testRunId()),
      now: NOW,
      bucket,
      fetcher,
      log: quietLogger(),
    });
    await writeStage(
      ctx,
      's02-known',
      {
        office_refs: MA_HOUSE.map((d) => ref(d.slug, 'state-house', `tiger:sldl:${d.geoid}`, 'MA')),
      },
      'MA',
    );
    await writeStage(
      ctx,
      's01-base',
      {
        districts: [
          district('tiger:state:25', 'state', null, 'MA'),
          ...MA_HOUSE.map((d) => district(`tiger:sldl:${d.geoid}`, 'state', null, 'MA')),
        ],
        geometry: MA_HOUSE.map((d, i) =>
          BGeometrySchema.parse({
            source_key: `tiger:sldl:${d.geoid}`,
            lookup_wkb: toHex(multiPolygonToWkb([square(i)])),
            display_wkb: null,
            label_point: null,
            outline_svg: null,
            outline_bbox: null,
            geom_hash: HASH,
          }),
        ),
      },
      'MA',
    );
    const { exitCode, summaries } = await runStage(stage, ctx, ['MA'], { dryRun: false });
    expect(summaries.map((s) => [s.errorClass, s.failedChecks])).toEqual([[null, []]]);
    expect(exitCode).toBe(0);
    const results = await rows(bucket, 'results', BResultSchema, 'MA');
    expect(results.map((row) => row.source_key)).toEqual([
      'ma-fixture-house-10th-worcester|2024-11-05|general|',
      'ma-fixture-house-11th-plymouth|2024-11-05|general|',
      'ma-fixture-house-barnstable-dukes-nantucket|2024-11-05|general|',
    ]);
    expect(results.every((row) => (row.total_votes ?? 0) > 0 && row.certified)).toBe(true);
    expect(await rows(bucket, 'unmapped', UnmappedRowSchema, 'MA')).toEqual([]);
    const coverage = new Map(
      (await rows(bucket, 'coverage', CoverageRowSchema, 'MA')).map((row) => [row.name, row.value]),
    );
    expect(coverage.get('unmapped:label')).toBeUndefined();
    expect(coverage.get('results')).toBe(3);
  });
});
