import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { zzTemplateOutput } from '../__fixtures__/s04/zz-template-output.ts';
import { ZZ_PL_URL, zzStage1 } from '../__fixtures__/s04/zz-units.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { NO_FETCHER, readStageMeta, runStage } from '../lib/runner.ts';
import type { StageId, StageModule, StageResult } from '../lib/runner.ts';
import { writeDatasetRows } from '../sources/dataset.ts';
import type { MedslYearSource } from '../sources/medsl.ts';
import { ExportSidecarSchema, exportKey } from '../sources/state-results/store.ts';
import type { ContestTally, StateResultsSource } from '../sources/state-results/types.ts';
import { fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { getTestBucket, resetStorage, testRunId } from '../testing/setup.ts';
import { InventoryRowSchema } from './contests/inventory.ts';
import { LocalContestRulesSchema } from './contests/rules.ts';
import { S03_CONTESTS_FILES, UnplacedRowSchema, makeS03Contests } from './s03-contests.ts';
import { loadStageRows } from './shared/stage-io.ts';

const NOW = new Date('2026-12-05T12:00:00.000Z');
const MEDSL_URL = 'https://example.test/zz/medsl-2024';
const EXPORT_URL = 'https://example.test/zz/clarity/detail.xml';
const ELECTION = '2024-11-05';

// A made-up MEDSL file of the fixture state: two Fixture City contests, one of a place the state
// has no unit of, and a federal row the reader skips.
const HEADER =
  'precinct,office,party_detailed,party_simplified,mode,votes,county_name,county_fips,jurisdiction_name,jurisdiction_fips,candidate,district,dataverse,year,stage,state,special,writein,state_po,state_fips,state_cen,state_ic,date,magnitude';
const line = (office: string, district: string, candidate: string, dataverse = 'LOCAL') =>
  `P1,${office},,,TOTAL,10,FIXTURE COUNTY,99001,FIXTURE CITY,99001,${candidate},${district},${dataverse},2024,GEN,FIXTURE STATE,FALSE,FALSE,ZZ,99,0,0,${ELECTION},1`;
const MEDSL_TEXT = [
  HEADER,
  line('FIXTURE CITY MAYOR', '', 'FIXTURE PERSON A'),
  line('FIXTURE CITY MAYOR', '', 'FIXTURE PERSON B'),
  line('FIXTURE CITY COUNCIL', 'WARD 2', 'FIXTURE PERSON C'),
  line('FIXTURE NOWHERE MAYOR', '', 'FIXTURE PERSON D'),
  line('US HOUSE', '001', 'FIXTURE PERSON E', 'HOUSE'),
].join('\n');

const TALLIES: readonly ContestTally[] = [
  {
    contestName: 'FIXTURE COUNTY SHERIFF',
    jurisdictionText: null,
    districtText: null,
    partyText: null,
    electionLabel: 'General Election',
    magnitude: 1,
    candidates: [{ name: 'FIXTURE PERSON F', partyText: null, votes: 20, writeIn: false }],
    writeInTotal: 0,
  },
];

const RULES = LocalContestRulesSchema.parse([
  {
    state: 'ZZ',
    source: 'medsl',
    office_pattern: '^(?<unit>.+) MAYOR$',
    office_type_id: 'mayor',
    unit_kind: 'city',
    unit_from: 'unit',
    strip_words: ['city'],
    district_from: 'none',
    title: 'Mayor',
  },
  {
    state: 'ZZ',
    source: 'medsl',
    office_pattern: '^(?<unit>.+) COUNCIL$',
    office_type_id: 'city-council',
    unit_kind: 'city',
    unit_from: 'unit',
    strip_words: ['city'],
    district_from: 'district',
    title: 'City Council',
  },
  {
    state: 'ZZ',
    source: 'clarity-enr',
    office_pattern: '^(?<unit>.+) SHERIFF$',
    office_type_id: 'sheriff',
    unit_kind: 'county',
    unit_from: 'unit',
    strip_words: ['county'],
    district_from: 'none',
    title: 'Sheriff',
  },
]);

/** A results source of the fixture state whose stored export is the JSON of its tallies. */
const ZZ_SOURCE: StateResultsSource = {
  id: 'clarity-enr',
  // The fixture state is no state code; a county results source may serve any state.
  state: 'ZZ' as string as StateResultsSource['state'],
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: null,
  listDates: () => Promise.resolve(null),
  fetchDate: () => Promise.resolve(null),
  parse: (raw) => Promise.resolve(JSON.parse(Buffer.from(raw).toString('utf8')) as ContestTally[]),
  parserVersion: 1,
};

function context(bucket: DataBucket) {
  return fixtureContext({ bucket, fetcher: NO_FETCHER, now: NOW, runId: testRunId() });
}

function writer(
  id: StageId,
  files: Readonly<Record<string, readonly Readonly<Record<string, unknown>>[]>>,
  datasets: StageResult['datasets'] = {},
): StageModule {
  return {
    id,
    milestone: 2,
    blockingChecks: [],
    states: () => Promise.resolve(['ZZ']),
    async run(_ctx, _state, opts) {
      const written: StageResult['files'][number][] = [];
      for (const [name, rows] of Object.entries(files)) {
        written.push(await opts.out.writeRows(name, rows));
      }
      return { files: written, checks: [], datasets };
    },
  };
}

async function seed(bucket: DataBucket, withTemplate: boolean): Promise<void> {
  const ctx = context(bucket);
  const stage1 = zzStage1();
  const datasetEntry = { downloaded_on: '2026-11-01', source_url: ZZ_PL_URL };
  const modules = [
    writer(
      's01-base',
      {
        jurisdictions: stage1.jurisdictions,
        districts: stage1.districts,
        district_fallbacks: stage1.fallbacks,
        geometry: stage1.geometry,
      },
      { 'census-gus': { edition: '2026', ...datasetEntry } },
    ),
    ...(withTemplate ? [writer('s03-templates', { template: [await zzTemplateOutput()] })] : []),
  ];
  for (const module of modules) {
    expect((await runStage(module, ctx, ['ZZ'], { dryRun: false })).exitCode).toBe(0);
  }
  await writeDatasetRows(
    ctx,
    { dataset: 'census-gus', edition: '2026', file: 'parsed.ndjson.gz' },
    stage1.listing,
  );
  const bytes = Buffer.from(JSON.stringify(TALLIES), 'utf8');
  const key = exportKey(ZZ_SOURCE.id, ELECTION, '2024-11-07', 'zz-detail.xml');
  await bucket.putBytes(key, new Uint8Array(bytes), 'application/xml');
  await bucket.putJson(
    `${key}.json`,
    {
      url: EXPORT_URL,
      fetched_at: '2024-11-07T12:00:00.000Z',
      sha256: createHash('sha256').update(bytes).digest('hex'),
      etag: null,
      last_modified: null,
      bytes: bytes.byteLength,
    },
    ExportSidecarSchema,
  );
}

const stage = makeS03Contests({
  loadRules: () => Promise.resolve(RULES),
  loadMedslYear: (_ctx, year) =>
    Promise.resolve<MedslYearSource>(
      year === 2024
        ? {
            status: 'ok',
            datasetId: 'medsl-precinct-2024',
            edition: '2026-05-01',
            sourceUrl: MEDSL_URL,
            lines: async function* lines() {
              await Promise.resolve();
              yield* MEDSL_TEXT.split('\n');
            },
          }
        : {
            status: 'not_found',
            datasetId: `medsl-precinct-${String(year)}`,
            detail: 'no_dataset',
          },
    ),
  resultsSources: (state) => (state === 'ZZ' ? [ZZ_SOURCE] : []),
});

function counts(meta: Awaited<ReturnType<typeof readStageMeta>>): readonly string[] {
  return (meta?.checks.find((check) => check.name === 'contests')?.detail ?? '').split(' ');
}

beforeEach(async () => {
  await resetStorage();
});

describe('stage 3b', () => {
  it('writes the inventory and the unplaced file from MEDSL and a stored export, and the gate passes', async () => {
    const { bucket } = await getTestBucket('data');
    await seed(bucket, true);
    const ctx = context(bucket);
    expect(await stage.states(ctx)).toEqual(['ZZ']);
    expect((await runStage(stage, ctx, ['ZZ'], { dryRun: false })).exitCode).toBe(0);

    const meta = await readStageMeta(bucket, 's03-contests', 'ZZ');
    expect(meta?.files.map((file) => file.name).sort()).toEqual(['inventory', 'unplaced']);
    expect(meta?.checks.find((check) => check.name === 'inventory_valid')).toMatchObject({
      passed: true,
      detail: 'rows=3 invalid=0 duplicate=0',
    });
    expect(counts(meta)).toEqual(
      expect.arrayContaining([
        'groups=4',
        'placed=3',
        'unit_not_found=1',
        'no_rule=0',
        'no_template=0',
        'exports=1',
        'medsl_years=1',
      ]),
    );

    const rows =
      (await loadStageRows(
        ctx,
        's03-contests',
        'ZZ',
        S03_CONTESTS_FILES.inventory,
        InventoryRowSchema,
      )) ?? [];
    expect(rows.map((row) => [row.key, row.title, row.contests[0]?.source_url])).toEqual([
      ['ZZ|census:990001|sheriff|all', 'Fixture County Sheriff', EXPORT_URL],
      ['ZZ|census:990002|city-council|ward-2', 'Fixture City City Council, Ward 2', MEDSL_URL],
      ['ZZ|census:990002|mayor|all', 'Fixture City Mayor', MEDSL_URL],
    ]);
    const unplaced =
      (await loadStageRows(
        ctx,
        's03-contests',
        'ZZ',
        S03_CONTESTS_FILES.unplaced,
        UnplacedRowSchema,
      )) ?? [];
    expect(unplaced).toEqual([
      {
        source: 'medsl',
        year: 2024,
        office_text: 'FIXTURE NOWHERE MAYOR',
        district_text: null,
        jurisdiction_text: 'FIXTURE CITY',
        reason: 'unit_not_found',
        rows: 1,
      },
    ]);
  });

  it('without a template output the rows are still written and every group is no_template', async () => {
    const { bucket } = await getTestBucket('data');
    await seed(bucket, false);
    const ctx = context(bucket);
    expect((await runStage(stage, ctx, ['ZZ'], { dryRun: false })).exitCode).toBe(0);
    const meta = await readStageMeta(bucket, 's03-contests', 'ZZ');
    expect(counts(meta)).toEqual(expect.arrayContaining(['groups=4', 'no_template=4']));
    expect(meta?.files.find((file) => file.name === 'inventory')?.rows).toBe(3);
  });

  it('a state with no stage 1 output fails', async () => {
    const { bucket } = await getTestBucket('data');
    const result = await runStage(stage, context(bucket), ['ZZ'], { dryRun: false });
    expect(result.exitCode).toBe(1);
    expect(result.summaries[0]?.errorClass).toBe('ContestsInputMissing');
  });
});
