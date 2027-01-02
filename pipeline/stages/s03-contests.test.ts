import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { parse as parseSync } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';
import { loadEnv } from '../env.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { NO_FETCHER, createRunContext, readStageMeta, runStage } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import type { MedslYearSource } from '../sources/medsl.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import type { MemoryBucket } from '../testing/memory-bucket.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import { InventoryRowSchema } from './contests/inventory.ts';
import { foldUnitName } from './contests/resolve.ts';
import type { UnitIndexEntry } from './contests/resolve.ts';
import { LocalContestRulesSchema } from './contests/rules.ts';
import { ExportSidecarSchema, exportKey } from '../sources/state-results/store.ts';
import type { StateResultsSource } from '../sources/state-results/types.ts';
import {
  INVENTORY_SHRINK,
  S03_CONTESTS_FILES,
  UnplacedRowSchema,
  hasHistoryMode,
  inventoryShrinkCheck,
  makeS03Contests,
  previousPlacedCount,
  previousYearsRead,
} from './s03-contests.ts';
import type { S03ContestsDeps } from './s03-contests.ts';
import { loadStageRows } from './shared/stage-io.ts';

const VA_EXCERPT = join(
  import.meta.dirname,
  '..',
  'sources',
  '__fixtures__',
  'medsl-local',
  'medsl-2024-va-local-excerpt.csv',
);
const SOURCE_URL = 'https://doi.org/10.7910/DVN/NYTPDU';

const ENV = {
  DATA_BUCKET: 'fixture-bucket',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'fixture-access-id',
  DATA_SECRET_ACCESS_KEY: 'fixture-secret-value',
  S3_FORCE_PATH_STYLE: 'true',
};

// A fixture rule file: a mayor rule, a by-district council rule for one city, and an at-large one.
const RULES = LocalContestRulesSchema.parse([
  {
    state: 'VA',
    source: 'medsl',
    office_pattern: '^(?<unit>.+) CITY MAYOR$',
    office_type_id: 'mayor',
    unit_kind: 'city',
    unit_from: 'unit',
    strip_words: ['city'],
    district_from: 'none',
    title: 'Mayor',
  },
  {
    state: 'VA',
    source: 'medsl',
    office_pattern: '^(?<unit>VIRGINIA BEACH) CITY COUNCIL MEMBER$',
    office_type_id: 'city-council',
    unit_kind: 'city',
    unit_from: 'unit',
    strip_words: ['city'],
    district_from: 'district',
    title: 'City Council',
  },
  {
    state: 'VA',
    source: 'medsl',
    office_pattern: '^(?<unit>.+) CITY COUNCIL MEMBER$',
    office_type_id: 'city-council',
    unit_kind: 'city',
    unit_from: 'unit',
    strip_words: ['city'],
    district_from: 'none',
    title: 'City Council',
  },
]);

function city(key: string, name: string): UnitIndexEntry {
  return {
    key,
    kind: 'city',
    name,
    folded: foldUnitName(name, []),
    countyGeoids: [],
    active: true,
  };
}

// Two of the excerpt's three cities; Manassas Park is left out, so its contests have no unit.
const UNITS = [
  city('census:990101', 'Martinsville city'),
  city('census:990102', 'Virginia Beach city'),
];

async function excerpt(): Promise<string> {
  return Buffer.from((await readSavedSample(VA_EXCERPT)).bytes).toString('utf8');
}

function context(bucket: MemoryBucket): RunContext {
  const { log } = captureLogger();
  return createRunContext({
    env: loadEnv(ENV, log),
    now: new Date('2026-12-05T12:00:00Z'),
    bucket,
    fetcher: NO_FETCHER,
    log,
  });
}

function deps(text: string, overrides: Partial<S03ContestsDeps> = {}): Partial<S03ContestsDeps> {
  return {
    loadRules: () => Promise.resolve(RULES),
    loadMedslYear: (_ctx, year) =>
      Promise.resolve<MedslYearSource>(
        year === 2024
          ? {
              status: 'ok',
              datasetId: 'medsl-precinct-2024',
              edition: '2026-05-01',
              sourceUrl: SOURCE_URL,
              lines: async function* lines() {
                await Promise.resolve();
                yield* text.trimEnd().split('\n');
              },
            }
          : {
              status: 'needs_seed',
              datasetId: `medsl-precinct-${String(year)}`,
              detail: 'guestbook',
            },
      ),
    resultsSources: () => [],
    loadUnits: () => Promise.resolve(UNITS),
    hasTemplate: () => Promise.resolve(true),
    ...overrides,
  };
}

function detail(meta: Awaited<ReturnType<typeof readStageMeta>>, name: string): string {
  return meta?.checks.find((check) => check.name === name)?.detail ?? '';
}

describe('s03-contests', () => {
  it('places the excerpt by the fixture rules and counts every reason', async () => {
    const bucket = createMemoryBucket();
    const ctx = context(bucket);
    const stage = makeS03Contests(deps(await excerpt()));
    const result = await runStage(stage, ctx, ['VA'], { dryRun: false });
    expect(result.exitCode).toBe(0);

    const meta = await readStageMeta(bucket, 's03-contests', 'VA');
    // Eight LOCAL contests: Martinsville's council, Virginia Beach's council seat 005 and mayor are
    // placed; Manassas Park's council and mayor have no unit; two school board contests and the
    // sheriff have no rule. The federal rows are not LOCAL rows.
    const counts = detail(meta, 'contests');
    for (const part of [
      'groups=8',
      'placed=3',
      'no_rule=3',
      'unit_not_found=2',
      'unit_ambiguous=0',
      'label_unreadable=0',
      'no_template=0',
      'rows=3',
      'medsl_years=1',
    ]) {
      expect(counts.split(' ')).toContain(part);
    }
    expect(meta?.checks.find((check) => check.name === 'inventory_valid')?.passed).toBe(true);

    const rows =
      (await loadStageRows(
        ctx,
        's03-contests',
        'VA',
        S03_CONTESTS_FILES.inventory,
        InventoryRowSchema,
      )) ?? [];
    expect(rows.map((row) => [row.key, row.title, row.magnitudes])).toEqual([
      ['VA|census:990101|city-council|all', 'Martinsville city City Council', [3]],
      ['VA|census:990102|city-council|005', 'Virginia Beach city City Council, 005', [1]],
      ['VA|census:990102|mayor|all', 'Virginia Beach city Mayor', [1]],
    ]);
    expect(rows[0]?.contests).toEqual([
      {
        source: 'medsl',
        election_date: '2024-11-05',
        kind: 'general',
        magnitude: 3,
        office_text: 'MARTINSVILLE CITY COUNCIL MEMBER',
        district_text: 'MARTINSVILLE CITY',
        source_url: SOURCE_URL,
      },
    ]);

    const unplaced =
      (await loadStageRows(
        ctx,
        's03-contests',
        'VA',
        S03_CONTESTS_FILES.unplaced,
        UnplacedRowSchema,
      )) ?? [];
    expect(
      unplaced.map((row) => [row.office_text, row.district_text, row.reason, row.rows]),
    ).toEqual([
      ['MANASSAS PARK CITY COUNCIL MEMBER', 'MANASSAS PARK CITY', 'unit_not_found', 5],
      ['MANASSAS PARK CITY MAYOR', null, 'unit_not_found', 2],
      ['SCHOOL BOARD MEMBER', '005', 'no_rule', 3],
      ['SCHOOL BOARD MEMBER', 'VIRGINIA BEACH CITY', 'no_rule', 3],
      ['VIRGINIA BEACH CITY SHERIFF', 'VIRGINIA BEACH CITY', 'no_rule', 3],
    ]);
  });

  it('the unplaced file holds no candidate name', async () => {
    const text = await excerpt();
    const records: Record<string, string>[] = parseSync(text, { columns: true });
    const names = [...new Set(records.map((record) => record['candidate'] ?? ''))].filter(
      (name) => name.length > 3,
    );
    expect(names.length).toBeGreaterThan(5);
    const bucket = createMemoryBucket();
    await runStage(makeS03Contests(deps(text)), context(bucket), ['VA'], { dryRun: false });
    const found = await bucket.getBytes(
      bucketKeys.stageOut('s03-contests', 'VA', `${S03_CONTESTS_FILES.unplaced}.ndjson.gz`),
    );
    const written = gunzipSync(found ?? new Uint8Array()).toString('utf8');
    expect(written.split('\n').filter((line) => line !== '')).toHaveLength(5);
    for (const name of names) {
      expect(written).not.toContain(name);
    }
  });

  it('a state with no template still writes its rows and counts every group no_template', async () => {
    const bucket = createMemoryBucket();
    const ctx = context(bucket);
    const stage = makeS03Contests(
      deps(await excerpt(), { hasTemplate: () => Promise.resolve(false) }),
    );
    expect((await runStage(stage, ctx, ['VA'], { dryRun: false })).exitCode).toBe(0);
    const meta = await readStageMeta(bucket, 's03-contests', 'VA');
    expect(detail(meta, 'contests').split(' ')).toContain('no_template=8');
    expect(meta?.files.find((file) => file.name === 'inventory')?.rows).toBe(3);
  });

  it('a year that is not ok counts nothing and the guestbook years wait for their seed', async () => {
    const bucket = createMemoryBucket();
    const ctx = context(bucket);
    const stage = makeS03Contests(
      deps('', {
        loadMedslYear: (_ctx, year) =>
          Promise.resolve({
            status: 'needs_seed',
            datasetId: `medsl-precinct-${String(year)}`,
            detail: 'guestbook',
          }),
      }),
    );
    expect((await runStage(stage, ctx, ['VA'], { dryRun: false })).exitCode).toBe(0);
    const meta = await readStageMeta(bucket, 's03-contests', 'VA');
    expect(detail(meta, 'contests').split(' ')).toEqual(
      expect.arrayContaining(['groups=0', 'placed=0', 'medsl_years=0', 'rows=0']),
    );
  });

  it('a year whose file is in an older layout fails that year alone', async () => {
    const bucket = createMemoryBucket();
    const ctx = context(bucket);
    const text = await excerpt();
    // Made-up rows in the older layout: one `party` column, no date, magnitude or place codes.
    const older = [
      'precinct,office,party,mode,votes,jurisdiction,county,candidate,district,dataverse,year,stage,state,special,writein,state_po,state_fips,state_cen,state_ic',
      'P1,State House,fixture,total,12,Fixtureville,Fixture,Pat Fixture,001,state,2018,gen,Virginia,FALSE,FALSE,VA,51,54,40',
    ];
    const year = (lines: readonly string[], edition: string): MedslYearSource => ({
      status: 'ok',
      datasetId: `medsl-precinct-${edition.slice(0, 4)}`,
      edition,
      sourceUrl: SOURCE_URL,
      lines: async function* read() {
        await Promise.resolve();
        yield* lines;
      },
    });
    const stage = makeS03Contests(
      deps(text, {
        loadMedslYear: (_ctx, which) =>
          Promise.resolve<MedslYearSource>(
            which === 2018
              ? year(older, '2018-11-03')
              : which === 2024
                ? year(text.trimEnd().split('\n'), '2024-05-01')
                : { status: 'not_found', datasetId: `medsl-precinct-${String(which)}`, detail: '' },
          ),
      }),
    );
    const result = await runStage(stage, ctx, ['VA'], { dryRun: false });
    expect(result.summaries.map((s) => s.errorClass)).toEqual([null]);
    expect(result.exitCode).toBe(0);
    const meta = await readStageMeta(bucket, 's03-contests', 'VA');
    expect(detail(meta, 'contests').split(' ')).toEqual(
      expect.arrayContaining(['groups=8', 'placed=3', 'medsl_years=1', 'medsl_year_failed=1']),
    );
  });

  it('a dry run writes nothing', async () => {
    const bucket = createMemoryBucket({ dryRun: true });
    const stage = makeS03Contests(deps(await excerpt()));
    expect((await runStage(stage, context(bucket), ['VA'], { dryRun: true })).exitCode).toBe(0);
    expect(await readStageMeta(bucket, 's03-contests', 'VA')).toBeNull();
  });

  it('counts its groups per year', async () => {
    const bucket = createMemoryBucket();
    const stage = makeS03Contests(deps(await excerpt()));
    expect((await runStage(stage, context(bucket), ['VA'], { dryRun: false })).exitCode).toBe(0);
    const meta = await readStageMeta(bucket, 's03-contests', 'VA');
    expect(meta?.checks.filter((check) => check.name.startsWith('contests:'))).toEqual([
      { name: 'contests:2024', passed: true, detail: 'groups=8 placed=3 unplaced=5' },
    ]);
  });

  it('a county site’s contests carry its county, which tells units of one name apart', async () => {
    const bucket = createMemoryBucket();
    const ctx = context(bucket);
    // A made-up county site: one export per site of a date, its contests the county's.
    const source: StateResultsSource = {
      id: 'clarity-enr',
      state: 'VA',
      status: 'export',
      resolver: 'inventory',
      certifiedLabel: null,
      severalPerDate: true,
      parserVersion: 1,
      listDates: () => Promise.resolve([]),
      fetchDate: () => Promise.resolve(null),
      parse: () =>
        Promise.resolve([
          {
            contestName: 'Clerk Fixture Township',
            jurisdictionText: 'Fixture',
            districtText: null,
            partyText: null,
            electionLabel: 'General Election',
            magnitude: 1,
            candidates: [{ name: 'Fixture Candidate', partyText: null, votes: 3, writeIn: false }],
            writeInTotal: 0,
          },
        ]),
    };
    const key = exportKey(source, '2024-11-05', '2026-12-01', 'fixture.zip');
    const stored = await bucket.putBytes(key, Buffer.from('fixture'), 'application/zip');
    await bucket.putJson(
      `${key}.json`,
      {
        url: 'https://example.test/fixture.zip',
        fetched_at: '2026-12-01T12:00:00.000Z',
        sha256: stored.sha256,
        etag: null,
        last_modified: null,
        bytes: stored.bytes,
      },
      ExportSidecarSchema,
    );
    const unit = (key: string, kind: 'county' | 'township', name: string, county: string) => ({
      key,
      kind,
      name,
      folded: foldUnitName(name, []),
      countyGeoids: [county],
      active: true,
    });
    const rules = LocalContestRulesSchema.parse([
      {
        state: 'VA',
        source: 'clarity-enr',
        office_pattern: '^Clerk (?<unit>.+) Township$',
        office_type_id: 'township-officer',
        unit_kind: 'township',
        unit_from: 'unit',
        strip_words: ['township'],
        district_from: 'none',
        title: 'Clerk',
      },
    ]);
    const stage = makeS03Contests({
      ...deps(await excerpt(), { resultsSources: () => [source] }),
      loadRules: () => Promise.resolve(rules),
      loadUnits: () =>
        Promise.resolve([
          unit('census:990201', 'county', 'Fixture County', '51990'),
          unit('census:990202', 'township', 'Fixture township', '51990'),
          unit('census:990203', 'township', 'Fixture township', '51991'),
        ]),
    });
    expect((await runStage(stage, ctx, ['VA'], { dryRun: false })).exitCode).toBe(0);
    const rows =
      (await loadStageRows(ctx, 's03-contests', 'VA', 'inventory', InventoryRowSchema)) ?? [];
    expect(rows.map((row) => row.key)).toEqual(['VA|census:990202|township-officer|all']);
  });

  it('history mode keeps the contests outside its window: it reads what the default run reads', async () => {
    const bucket = createMemoryBucket();
    const ctx = context(bucket);
    // A made-up results source with a stored export of 2018 and one of 2023.
    const source: StateResultsSource = {
      id: 'clarity-enr',
      state: 'VA',
      status: 'export',
      resolver: 'inventory',
      certifiedLabel: null,
      parserVersion: 1,
      listDates: () => Promise.resolve([]),
      fetchDate: () => Promise.resolve(null),
      parse: (_raw, date) =>
        Promise.resolve([
          {
            contestName: 'MARTINSVILLE CITY MAYOR',
            jurisdictionText: null,
            districtText: null,
            partyText: null,
            electionLabel: date.startsWith('2023') ? 'Municipal Election' : 'General Election',
            magnitude: 1,
            candidates: [{ name: 'Fixture Candidate', partyText: null, votes: 3, writeIn: false }],
            writeInTotal: 0,
          },
        ]),
    };
    for (const date of ['2018-11-06', '2023-05-02']) {
      const key = exportKey(source, date, '2026-12-01', 'fixture.zip');
      const written = await bucket.putBytes(key, Buffer.from(date), 'application/zip');
      await bucket.putJson(
        `${key}.json`,
        {
          url: 'https://example.test/fixture.zip',
          fetched_at: '2026-12-01T12:00:00.000Z',
          sha256: written.sha256,
          etag: null,
          last_modified: null,
          bytes: written.bytes,
        },
        ExportSidecarSchema,
      );
    }
    const asked: number[] = [];
    const base = deps(await excerpt(), { resultsSources: () => [source] });
    const counting = (extra: Partial<S03ContestsDeps> = {}): Partial<S03ContestsDeps> => ({
      ...base,
      ...extra,
      loadMedslYear: (runCtx, year, state) => {
        asked.push(year);
        return base.loadMedslYear?.(runCtx, year, state) ?? Promise.reject(new Error('none'));
      },
    });
    const written = async (name: string): Promise<string> =>
      gunzipSync(
        (await bucket.getBytes(bucketKeys.stageOut('s03-contests', 'VA', `${name}.ndjson.gz`))) ??
          new Uint8Array(),
      ).toString('utf8');

    // The default run reads every year and both stored exports.
    expect(hasHistoryMode(makeS03Contests())).toBe(true);
    expect(
      (await runStage(makeS03Contests(counting()), ctx, ['VA'], { dryRun: false })).exitCode,
    ).toBe(0);
    expect(asked).toEqual([2018, 2020, 2022, 2024]);
    const inventory = await written(S03_CONTESTS_FILES.inventory);
    const unplaced = await written(S03_CONTESTS_FILES.unplaced);
    // The made-up export's contests match no rule (the rules read MEDSL), so they are listed.
    const years = unplaced
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => UnplacedRowSchema.parse(JSON.parse(line)))
      .filter((row) => row.source === 'clarity-enr')
      .map((row) => row.year);
    expect(years).toEqual([2018, 2023]);

    // A history run from 2020 asks for the same years and keeps the 2018 export's contest.
    asked.length = 0;
    const stage = makeS03Contests(counting()).withFrom(2020);
    expect((await runStage(stage, context(bucket), ['VA'], { dryRun: false })).exitCode).toBe(0);
    expect(asked).toEqual([2018, 2020, 2022, 2024]);
    const meta = await readStageMeta(bucket, 's03-contests', 'VA');
    expect(detail(meta, 'contests').split(' ')).toEqual(
      expect.arrayContaining(['exports=2', 'medsl_years=1', 'groups=10']),
    );
    expect(
      meta?.checks.filter((check) => check.name.startsWith('contests:')).map((c) => c.name),
    ).toEqual(['contests:2018', 'contests:2023', 'contests:2024']);
    expect(await written(S03_CONTESTS_FILES.inventory)).toBe(inventory);
    expect(await written(S03_CONTESTS_FILES.unplaced)).toBe(unplaced);
  });

  it('skips and keeps the previous inventory when all previously read MEDSL years fail', async () => {
    const bucket = createMemoryBucket();
    const text = await excerpt();
    const first = await runStage(makeS03Contests(deps(text)), context(bucket), ['VA'], {
      dryRun: false,
    });
    expect(first.exitCode).toBe(0);
    const metaBefore = await readStageMeta(bucket, 's03-contests', 'VA');
    expect(previousYearsRead(metaBefore)).toEqual([2024]);
    const inventoryBefore = await bucket.getBytes(
      bucketKeys.stageOut('s03-contests', 'VA', `${S03_CONTESTS_FILES.inventory}.ndjson.gz`),
    );

    const { log, lines } = captureLogger();
    const secondCtx = createRunContext({
      env: loadEnv(ENV, log),
      now: new Date('2026-12-06T12:00:00Z'),
      bucket,
      fetcher: NO_FETCHER,
      log,
    });
    const outage = makeS03Contests(
      deps('', {
        loadMedslYear: (_ctx, year) =>
          Promise.resolve({
            status: 'failed',
            datasetId: `medsl-precinct-${String(year)}`,
            detail: 'http_status',
          }),
      }),
    );
    const second = await runStage(outage, secondCtx, ['VA'], { dryRun: false });
    expect(second.exitCode).toBe(0);
    expect(second.summaries.map((s) => s.status)).toEqual(['skipped']);
    expect(lines.some((line) => line.parsed['event'] === 'contests.year_unreadable')).toBe(true);
    expect(await readStageMeta(bucket, 's03-contests', 'VA')).toEqual(metaBefore);
    expect(
      await bucket.getBytes(
        bucketKeys.stageOut('s03-contests', 'VA', `${S03_CONTESTS_FILES.inventory}.ndjson.gz`),
      ),
    ).toEqual(inventoryBefore);
  });

  it('skips and keeps the previous inventory when one previously read year fails', async () => {
    const bucket = createMemoryBucket();
    const text = await excerpt();
    const text2022 = text.replaceAll('2024-11-05', '2022-11-08').replaceAll(',2024,', ',2022,');
    const yearSource = (year: number, body: string): MedslYearSource => ({
      status: 'ok',
      datasetId: `medsl-precinct-${String(year)}`,
      edition: `${String(year)}-05-01`,
      sourceUrl: SOURCE_URL,
      lines: async function* read() {
        await Promise.resolve();
        yield* body.trimEnd().split('\n');
      },
    });
    const good = makeS03Contests(
      deps(text, {
        loadMedslYear: (_ctx, year) =>
          Promise.resolve<MedslYearSource>(
            year === 2022
              ? yearSource(2022, text2022)
              : year === 2024
                ? yearSource(2024, text)
                : { status: 'not_found', datasetId: `medsl-precinct-${String(year)}`, detail: '' },
          ),
      }),
    );
    expect((await runStage(good, context(bucket), ['VA'], { dryRun: false })).exitCode).toBe(0);
    const metaBefore = await readStageMeta(bucket, 's03-contests', 'VA');
    expect(previousYearsRead(metaBefore)).toEqual([2022, 2024]);

    const partialOutage = makeS03Contests(
      deps(text, {
        loadMedslYear: (_ctx, year) =>
          Promise.resolve<MedslYearSource>(
            year === 2022
              ? {
                  status: 'failed',
                  datasetId: 'medsl-precinct-2022',
                  detail: 'blocked_host',
                }
              : year === 2024
                ? yearSource(2024, text)
                : { status: 'not_found', datasetId: `medsl-precinct-${String(year)}`, detail: '' },
          ),
      }),
    );
    const second = await runStage(partialOutage, context(bucket), ['VA'], { dryRun: false });
    expect(second.exitCode).toBe(0);
    expect(second.summaries.map((s) => s.status)).toEqual(['skipped']);
    expect(await readStageMeta(bucket, 's03-contests', 'VA')).toEqual(metaBefore);
  });

  it('writes normally with no previous output even when some years fail', async () => {
    const bucket = createMemoryBucket();
    const text = await excerpt();
    const stage = makeS03Contests(
      deps(text, {
        loadMedslYear: (_ctx, year) =>
          Promise.resolve<MedslYearSource>(
            year === 2024
              ? {
                  status: 'ok',
                  datasetId: 'medsl-precinct-2024',
                  edition: '2026-05-01',
                  sourceUrl: SOURCE_URL,
                  lines: async function* read() {
                    await Promise.resolve();
                    yield* text.trimEnd().split('\n');
                  },
                }
              : {
                  status: 'failed',
                  datasetId: `medsl-precinct-${String(year)}`,
                  detail: 'http_status',
                },
          ),
      }),
    );
    const result = await runStage(stage, context(bucket), ['VA'], { dryRun: false });
    expect(result.exitCode).toBe(0);
    expect(result.summaries.map((s) => s.status)).toEqual(['done']);
    const meta = await readStageMeta(bucket, 's03-contests', 'VA');
    expect(previousYearsRead(meta)).toEqual([2024]);
  });

  it('keeps needs_seed and not_found non-blocking after a good run', async () => {
    const bucket = createMemoryBucket();
    const text = await excerpt();
    expect(
      (await runStage(makeS03Contests(deps(text)), context(bucket), ['VA'], { dryRun: false }))
        .exitCode,
    ).toBe(0);
    const next = makeS03Contests(
      deps('', {
        loadMedslYear: (_ctx, year) =>
          Promise.resolve({
            status: year === 2024 ? 'needs_seed' : 'not_found',
            datasetId: `medsl-precinct-${String(year)}`,
            detail: year === 2024 ? 'guestbook' : 'no_dataset',
          }),
      }),
    );
    const second = await runStage(next, context(bucket), ['VA'], { dryRun: false });
    expect(second.exitCode).toBe(0);
    expect(second.summaries.map((s) => s.status)).toEqual(['done']);
  });

  it('blocks when the new inventory shrinks by more than 10% and more than 10 rows', async () => {
    expect(inventoryShrinkCheck(90, 100).passed).toBe(true);
    expect(inventoryShrinkCheck(89, 100).passed).toBe(false);
    expect(inventoryShrinkCheck(10, 20).passed).toBe(true);
    expect(inventoryShrinkCheck(9, 20).passed).toBe(false);
    expect(inventoryShrinkCheck(450, 500).passed).toBe(true);
    expect(inventoryShrinkCheck(449, 500).passed).toBe(false);
    expect(inventoryShrinkCheck(0, null).passed).toBe(true);

    const bucket = createMemoryBucket();
    const header =
      'precinct,office,party_detailed,party_simplified,mode,votes,county_name,county_fips,jurisdiction_name,jurisdiction_fips,candidate,district,dataverse,year,stage,state,special,writein,state_po,state_fips,state_cen,state_ic,date,magnitude';
    const makeLines = (count: number) => [
      header,
      ...Array.from({ length: count }, (_, i) => {
        const idx = String(i + 1).padStart(2, '0');
        return `P1,CITY ${idx} MAYOR,,,TOTAL,10,FIXTURE COUNTY,51990,CITY ${idx},51990,Candidate ${idx},,LOCAL,2024,GEN,Virginia,FALSE,FALSE,VA,51,54,40,2024-11-05,1`;
      }),
    ];
    const units = Array.from({ length: 20 }, (_, i) => {
      const idx = String(i + 1).padStart(2, '0');
      return city(`census:9910${idx}`, `City ${idx}`);
    });
    const rules = LocalContestRulesSchema.parse([
      {
        state: 'VA',
        source: 'medsl',
        office_pattern: '^(?<unit>CITY \\d+) MAYOR$',
        office_type_id: 'mayor',
        unit_kind: 'city',
        unit_from: 'unit',
        strip_words: [],
        district_from: 'none',
        title: 'Mayor',
      },
    ]);
    const stageFor = (count: number) =>
      makeS03Contests({
        ...deps(makeLines(count).join('\n')),
        loadRules: () => Promise.resolve(rules),
        loadUnits: () => Promise.resolve(units),
      });

    expect(
      (await runStage(stageFor(20), context(bucket), ['VA'], { dryRun: false })).exitCode,
    ).toBe(0);
    const before = await readStageMeta(bucket, 's03-contests', 'VA');
    expect(before?.files.find((f) => f.name === S03_CONTESTS_FILES.inventory)?.rows).toBe(20);

    // Dropping 11 of 20 placed contests (55%, >10) fails the blocking inventory_shrink check and keeps prior output.
    const shrunk = await runStage(stageFor(9), context(bucket), ['VA'], { dryRun: false });
    expect(shrunk.exitCode).toBe(1);
    expect(shrunk.summaries[0]?.failedChecks).toEqual([INVENTORY_SHRINK]);
    expect(await readStageMeta(bucket, 's03-contests', 'VA')).toEqual(before);
  });

  it('passes with a warning when raw inventory rows shrink due to intentional merging but placed contests hold steady', async () => {
    const bucket = createMemoryBucket();
    const header =
      'precinct,office,party_detailed,party_simplified,mode,votes,county_name,county_fips,jurisdiction_name,jurisdiction_fips,candidate,district,dataverse,year,stage,state,special,writein,state_po,state_fips,state_cen,state_ic,date,magnitude';
    // 20 placed contests: 10 cities x 2 commissioner districts each.
    const rowsCsv = [
      header,
      ...Array.from({ length: 10 }, (_, i) => {
        const idx = String(i + 1).padStart(2, '0');
        return [
          `P1,COUNTY ${idx} COMMISSIONER,,,TOTAL,10,COUNTY ${idx},180${idx},COUNTY ${idx},180${idx},Candidate A${idx},01,LOCAL,2024,GEN,Indiana,FALSE,FALSE,IN,18,32,22,2024-11-05,1`,
          `P1,COUNTY ${idx} COMMISSIONER,,,TOTAL,10,COUNTY ${idx},180${idx},COUNTY ${idx},180${idx},Candidate B${idx},02,LOCAL,2024,GEN,Indiana,FALSE,FALSE,IN,18,32,22,2024-11-05,1`,
        ];
      }).flat(),
    ].join('\n');
    const units: UnitIndexEntry[] = Array.from({ length: 10 }, (_, i) => {
      const idx = String(i + 1).padStart(2, '0');
      return {
        key: `census:9920${idx}`,
        name: `County ${idx}`,
        folded: foldUnitName(`County ${idx}`, []),
        kind: 'county',
        countyGeoids: [`180${idx}`],
        active: true,
      };
    });
    const splitRules = LocalContestRulesSchema.parse([
      {
        state: 'IN',
        source: 'medsl',
        office_pattern: '^(?:.+ )?COMMISSIONER$',
        office_type_id: 'county-executive',
        unit_kind: 'county',
        unit_from: 'county',
        strip_words: [],
        district_from: 'district',
        title: 'Board of Commissioners',
      },
    ]);
    const mergedRules = LocalContestRulesSchema.parse([
      {
        state: 'IN',
        source: 'medsl',
        office_pattern: '^(?:.+ )?COMMISSIONER$',
        office_type_id: 'county-executive',
        unit_kind: 'county',
        unit_from: 'county',
        strip_words: [],
        district_from: 'none',
        title: 'Board of Commissioners',
      },
    ]);

    // First run: 20 placed contests -> 20 inventory rows (one per district).
    const first = await runStage(
      makeS03Contests({
        ...deps(rowsCsv),
        loadRules: () => Promise.resolve(splitRules),
        loadUnits: () => Promise.resolve(units),
      }),
      context(bucket),
      ['IN'],
      { dryRun: false },
    );
    expect(first.exitCode).toBe(0);
    const metaBefore = await readStageMeta(bucket, 's03-contests', 'IN');
    expect(previousPlacedCount(metaBefore)).toBe(20);
    expect(metaBefore?.files.find((f) => f.name === S03_CONTESTS_FILES.inventory)?.rows).toBe(20);

    // Second run: districts merge onto one Board of Commissioners row per county -> 20 placed, 10 rows (50% row drop).
    const captured = captureLogger();
    const ctxWarn = createRunContext({
      env: loadEnv(ENV),
      now: new Date('2026-12-28T12:00:00.000Z'),
      bucket,
      fetcher: NO_FETCHER,
      log: captured.log,
    });
    const second = await runStage(
      makeS03Contests({
        ...deps(rowsCsv),
        loadRules: () => Promise.resolve(mergedRules),
        loadUnits: () => Promise.resolve(units),
      }),
      ctxWarn,
      ['IN'],
      { dryRun: false },
    );
    expect(second.exitCode).toBe(0);
    const metaAfter = await readStageMeta(bucket, 's03-contests', 'IN');
    expect(previousPlacedCount(metaAfter)).toBe(20);
    expect(metaAfter?.files.find((f) => f.name === S03_CONTESTS_FILES.inventory)?.rows).toBe(10);
    expect(
      captured.lines.some(
        (line) =>
          line.parsed['level'] === 'warn' &&
          line.parsed['event'] === 'contests.inventory_rows_dropped' &&
          line.parsed['rows'] === 10 &&
          line.parsed['previous_rows'] === 20 &&
          line.parsed['placed'] === 20 &&
          line.parsed['previous_placed'] === 20,
      ),
    ).toBe(true);
  });

  it('New Mexico falls back to its state contest map for official SOS canvass titles without disabling the inventory_shrink guard', async () => {
    const bucket = createMemoryBucket();
    const nmUnits: UnitIndexEntry[] = Array.from({ length: 15 }, (_, i) => {
      const idx = String(i + 1).padStart(2, '0');
      return {
        key: `census:3501${idx}`,
        kind: 'city',
        name: `Sampletown ${idx} village`,
        folded: foldUnitName(`Sampletown ${idx} village`, []),
        countyGeoids: ['35033'],
        active: true,
      };
    });
    // Mirror the narrow YAML rules that only match `Village Councilor At Large`.
    const narrowNmRules = LocalContestRulesSchema.parse([
      {
        state: 'NM',
        source: 'nm-sos-results',
        office_pattern: '^(?:City|Town|Village) (?:Councilor|Commissioner|Trustee)(?: At Large)?$',
        office_type_id: 'city-council',
        unit_kind: 'city',
        unit_from: 'district',
        strip_words: ['city', 'town', 'village'],
        district_from: 'none',
        title: 'Council',
      },
    ]);

    const makeNmSource = (mode: 'electionstats' | 'official'): StateResultsSource => ({
      id: 'nm-sos-results',
      state: 'NM',
      status: 'export',
      resolver: 'inventory',
      certifiedLabel: null,
      parserVersion: 3,
      listDates: () => Promise.resolve([]),
      fetchDate: () => Promise.resolve(null),
      parse: () =>
        Promise.resolve(
          nmUnits.map((u, i) => {
            const idx = String(i + 1).padStart(2, '0');
            return {
              contestName:
                mode === 'electionstats' ? 'Village Councilor At Large' : 'Councilor At Large',
              jurisdictionText: 'Mora',
              districtText:
                mode === 'electionstats' ? `Sampletown ${idx}` : `SAMPLETOWN ${idx} MUNICIPAL`,
              partyText: null,
              electionLabel: 'Regular Local Election',
              magnitude: 2,
              candidates: [
                { name: `Candidate ${idx}`, partyText: null, votes: 100 + i, writeIn: false },
              ],
              writeInTotal: 0,
            };
          }),
        ),
    });

    const seedExport = async (source: StateResultsSource, fetchedAt: string, payload: string) => {
      const key = exportKey(source, '2025-11-04', '2026-12-30', 'nm-2025.csv');
      const written = await bucket.putBytes(key, Buffer.from(payload), 'text/csv');
      await bucket.putJson(
        `${key}.json`,
        {
          url: `https://electionresults.sos.nm.gov/${payload}`,
          fetched_at: fetchedAt,
          sha256: written.sha256,
          etag: null,
          last_modified: null,
          bytes: written.bytes,
        },
        ExportSidecarSchema,
      );
    };

    const runNm = (source: StateResultsSource) =>
      runStage(
        makeS03Contests({
          loadRules: () => Promise.resolve(narrowNmRules),
          loadMedslYear: (_ctx, year) =>
            Promise.resolve({
              status: 'not_found',
              datasetId: `medsl-precinct-${String(year)}`,
              detail: 'none',
            }),
          resultsSources: () => [source],
          loadUnits: () => Promise.resolve(nmUnits),
          hasTemplate: () => Promise.resolve(true),
        }),
        context(bucket),
        ['NM'],
        { dryRun: false },
      );

    // 1. Initial ElectionStats export: 15 placed contests via YAML rules.
    const electionStatsSource = makeNmSource('electionstats');
    await seedExport(electionStatsSource, '2026-12-01T12:00:00.000Z', 'electionstats-2025.csv');
    const first = await runNm(electionStatsSource);
    expect(first.exitCode).toBe(0);
    const meta1 = await readStageMeta(bucket, 's03-contests', 'NM');
    expect(previousPlacedCount(meta1)).toBe(15);

    // 2. Upgraded official SOS CSV with `Councilor At Large` titles: fallback places all 15 -> passes inventory_shrink!
    const officialSource = makeNmSource('official');
    await seedExport(officialSource, '2026-12-30T12:00:00.000Z', 'official-2025.csv');
    const second = await runNm(officialSource);
    expect(second.exitCode).toBe(0);
    const meta2 = await readStageMeta(bucket, 's03-contests', 'NM');
    expect(previousPlacedCount(meta2)).toBe(15);
    expect(meta2?.checks.find((c) => c.name === INVENTORY_SHRINK)?.passed).toBe(true);

    // 3. Lost/empty source STILL triggers blocking inventory_shrink!
    const lostSource = runStage(
      makeS03Contests({
        loadRules: () => Promise.resolve(narrowNmRules),
        loadMedslYear: (_ctx, year) =>
          Promise.resolve({
            status: 'not_found',
            datasetId: `medsl-precinct-${String(year)}`,
            detail: 'none',
          }),
        resultsSources: () => [],
        loadUnits: () => Promise.resolve(nmUnits),
        hasTemplate: () => Promise.resolve(true),
      }),
      context(bucket),
      ['NM'],
      { dryRun: false },
    );
    const third = await lostSource;
    expect(third.exitCode).toBe(1);
    expect(third.summaries[0]?.failedChecks).toEqual([INVENTORY_SHRINK]);
  });
});
