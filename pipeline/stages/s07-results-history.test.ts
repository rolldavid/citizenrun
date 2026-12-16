import { createHash } from 'node:crypto';
import { basename, join } from 'node:path';
import { BResultSchema } from '@citizenrun/shared';
import type { BResult } from '@citizenrun/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { district, officeRef } from '../bundle/testing/rows.ts';
import { readStageMeta, runStage } from '../lib/runner.ts';
import type { RunContext, StageModule } from '../lib/runner.ts';
import { storedZip } from '../lib/zip.fixtures.ts';
import { scriptedRun } from '../sources/dataset.fixtures.ts';
import type { Answer } from '../sources/dataset.fixtures.ts';
import * as history from '../sources/medsl-primary.ts';
import { DATAVERSE_SEARCH_URL } from '../sources/medsl.ts';
import { writeStageOutput } from '../testing/filings.ts';
import { seedDataset } from './base/datasets-seed.ts';
import { foldUnitName } from './contests/resolve.ts';
import { CoverageRowSchema, UnmappedRowSchema, makeS07Results } from './s07-results.ts';
import { loadStageRows } from './shared/stage-io.ts';

const PRIMARY = history.MEDSL_PRIMARY_2018;
const LOCAL = history.MEDSL_LOCAL_2018;
const FIXTURE = join(
  import.meta.dirname,
  '../sources/__fixtures__/medsl-primary/zz-2018-local.fixtures.csv',
);
const COUNTY = 'census:990001';
const SLUG = 'fixture-county-council';
const SHERIFF = 'fixture-county-sheriff';
const OFFICE = 'FIXTURE COUNTY COUNCIL';

afterEach(() => {
  vi.restoreAllMocks();
});

async function inputs(ctx: RunContext, state: string) {
  await writeStageOutput(ctx.bucket, 's01-base', state, {
    districts: [district('tiger:state:99', { level: 'state', jurisdiction_key: `state:${state}` })],
    geometry: [],
  });
  await writeStageOutput(ctx.bucket, 's04-expand', state, {
    office_refs: [
      officeRef(state === 'AL' ? SHERIFF : SLUG, {
        identity: `contest:${state}|${COUNTY}|${state === 'AL' ? 'sheriff' : 'county-commission'}|all`,
        office_type_id: state === 'AL' ? 'sheriff' : 'county-commission',
        jurisdiction_key: COUNTY,
        jurisdiction_kind: 'county',
        seats: 2,
      }),
    ],
  });
}

function stage(official: readonly BResult[] = []) {
  return makeS07Results({
    withScratchDb: () => Promise.reject(new Error('no geometry')),
    resultsHosts: () => Promise.resolve(new Set(['archive.example.org'])),
    loadLocalRules: () =>
      Promise.resolve(
        ['SC', 'AL'].map((state) => ({
          state,
          source: 'medsl' as const,
          office_pattern: state === 'AL' ? '^COUNTY SHERIFF$' : '^(?<unit>.+) COUNTY COUNCIL$',
          office_type_id: state === 'AL' ? 'sheriff' : 'county-commission',
          unit_kind: 'county' as const,
          unit_from: state === 'AL' ? 'jurisdiction_name' : 'unit',
          strip_words: ['county'],
          district_from: 'none' as const,
          title: state === 'AL' ? 'Sheriff' : 'Council',
        })),
      ),
    loadUnits: () =>
      Promise.resolve([
        {
          key: COUNTY,
          kind: 'county',
          name: 'Fixture County',
          folded: foldUnitName('Fixture County', []),
          countyGeoids: [],
          active: true,
        },
      ]),
    readNewestExport: () => Promise.resolve(),
    runStateResults: (_ctx, state, input) => {
      expect(input.history).toEqual({ fromYear: 2018 });
      return Promise.resolve({
        rows: official,
        datasets: {},
        check: { name: `results_export:${state}`, passed: true, detail: 'read' },
        coverage: {
          status: 'loaded',
          dates: 1,
          contests: official.length,
          mapped: official.length,
          unmapped: 0,
          skipped: 0,
        },
      });
    },
  });
}

async function run(
  ctx: RunContext,
  state: string,
  module: StageModule,
  part: 'medsl' | 'all' = 'medsl',
) {
  const result = await runStage(module, ctx, [state], { dryRun: false, part });
  expect(result.exitCode).toBe(0);
  const meta = await readStageMeta(ctx.bucket, 's07-results', state);
  const coverage = await loadStageRows(ctx, 's07-results', state, 'coverage', CoverageRowSchema);
  return {
    meta,
    counts: Object.fromEntries((coverage ?? []).map(({ name, value }) => [name, value])),
    rows: await loadStageRows(ctx, 's07-results', state, 'results', BResultSchema),
    unmapped: await loadStageRows(ctx, 's07-results', state, 'unmapped', UnmappedRowSchema),
  };
}

/** A by-state file independent of both national releases. */
function byState(state: string, duplicate = false) {
  const json = (data: unknown): Answer => ({
    kind: 'body',
    contentType: 'application/json',
    body: JSON.stringify({ data }),
  });
  return scriptedRun((url) => {
    if (url === DATAVERSE_SEARCH_URL) {
      return json({
        items: [{ name: 'Precinct-Level Returns 2018', global_id: 'doi:10.7910/DVN/FIXTURE' }],
      });
    }
    if (url.includes('/api/datasets/')) {
      return json({
        latestVersion: {
          releaseTime: '2022-01-01',
          files: [
            { dataFile: { id: 1, filename: `2018-${state.toLowerCase()}-precinct-general.csv` } },
          ],
        },
      });
    }
    if (url.endsWith('/api/access/datafile/1')) {
      const office = duplicate ? 'COUNTY SHERIFF' : 'FIXTURE UNKNOWN';
      return {
        kind: 'body',
        contentType: 'text/plain',
        body: [
          history.MEDSL_LOCAL_2018_COLUMNS.join(','),
          `P1,${office},,,TOTAL,83,FIXTURE COUNTY,99001,FIXTURE COUNTY,99001,FIXTURE ROMEO,,1,LOCAL,2018,GEN,FIXTURE,FALSE,FALSE,${state},99,99,99,2018-11-06,FALSE`,
        ].join('\n'),
      };
    }
    return undefined;
  });
}

function primaryCsv() {
  const row = (name: string, party: string, votes: number, runoff = false, office = OFFICE) =>
    [
      'P1',
      office,
      '',
      name,
      party,
      party,
      'TOTAL',
      votes,
      'FIXTURE COUNTY',
      '99001',
      'FIXTURE COUNTY',
      '99001',
      'local',
      2018,
      runoff ? 'runoff' : 'pri',
      'SC',
      'FALSE',
      'FALSE',
      runoff ? '2018-06-26' : '2018-06-12',
    ].join(',');
  return [
    history.MEDSL_PRIMARY_COLUMNS.join(','),
    row('FIXTURE ALPHA', 'DEMOCRAT', 51),
    row('FIXTURE BRAVO', 'DEMOCRAT', 32),
    row('FIXTURE CHARLIE', 'DEMOCRAT', 10),
    row('UNDERVOTES', 'DEMOCRAT', 200),
    row('FIXTURE DELTA', 'REPUBLICAN', 19),
    row('FIXTURE ECHO', 'DEMOCRAT', 42, true),
    row('FIXTURE FOXTROT', 'REPUBLICAN', 21, true),
    row('FIXTURE GOLF', 'REPUBLICAN', 100, false, 'UNKNOWN COUNTY COUNCIL'),
    row('FIXTURE HOTEL', 'GREEN', -1),
    row('FIXTURE INDIA', 'GREEN', 12),
    row('', 'LIBERTARIAN', 99),
    row('---', 'INDEPENDENT', 123),
  ].join('\n');
}

function archive(party: string, certified: boolean) {
  return BResultSchema.parse({
    source_key: `${SLUG}|2018-06-12|primary|${party}`,
    office_key: SLUG,
    election_key: null,
    election_date: '2018-06-12',
    kind: 'primary',
    party,
    turnout_class: 'primary',
    total_votes: 123,
    winner_votes: null,
    margin_votes: null,
    contested: null,
    candidates: null,
    certified,
    source_url: 'https://archive.example.org/results',
    checked_at: '2026-12-01T00:00:00.000Z',
  });
}

function primaryRun(csv: string) {
  const { ctx, fetcher } = scriptedRun((url) =>
    url === history.primaryFileUrl(PRIMARY)
      ? {
          kind: 'body',
          contentType: 'application/zip',
          body: storedZip([{ name: PRIMARY.member, data: Buffer.from(csv) }]),
        }
      : undefined,
  );
  const release = { ...PRIMARY, md5: createHash('md5').update(csv).digest('hex') };
  vi.spyOn(history, 'loadMedslHistorySources').mockImplementation(async (context, state) => [
    await history.loadMedslPrimary2018(context, state, release),
    await history.loadMedslLocal2018(context, state),
  ]);
  return { ctx, fetcher };
}

describe('results history from 2018', () => {
  it('uses office seats, separates party runoffs and gives only certified archives priority', async () => {
    const { ctx, fetcher } = primaryRun(primaryCsv());
    await inputs(ctx, 'SC');
    const module = stage([archive('republican', true), archive('democratic', false)]).withFrom(
      2018,
    );
    const { rows, counts, unmapped, meta } = await run(ctx, 'SC', module, 'all');
    expect(rows?.map((r) => [r.kind, r.party, r.total_votes])).toEqual([
      ['primary', 'democratic', 93],
      ['primary', 'republican', 123],
      ['primary_runoff', 'democratic', 42],
      ['primary_runoff', 'republican', 21],
    ]);
    expect(rows?.[0]).toMatchObject({
      winner_votes: 32,
      margin_votes: 22,
      contested: true,
      certified: true,
      source_url: history.primarySourceUrl(PRIMARY),
    });
    expect(rows?.[1]?.source_url).toBe('https://archive.example.org/results');
    expect(rows?.[2]?.turnout_class).toBe('runoff');
    expect(unmapped).toMatchObject([
      { office: 'UNKNOWN COUNTY COUNCIL', reason: 'local_unplaced', rows: 1 },
    ]);
    expect(JSON.stringify(unmapped)).not.toContain('FIXTURE GOLF');
    expect(counts).toMatchObject({
      results_two_sources: 2,
      local_unplaced: 1,
      'skipped:no_candidates': 1,
      'skipped:candidate_name': 1,
      [`rows_skipped:${PRIMARY.datasetId}:masked`]: 2,
    });
    expect(meta?.datasets[PRIMARY.datasetId]?.edition).toBe(PRIMARY.edition);
    expect(meta?.checks).toContainEqual({
      name: `dataset:${LOCAL.datasetId}`,
      passed: false,
      detail: 'not_found:no_rows',
    });
    expect(fetcher.requests.some(({ url }) => url.includes('openelections'))).toBe(false);
    const rerun = await run(ctx, 'SC', stage().withFrom(2018), 'all');
    expect(rerun.rows).toEqual(rows);
    expect(rerun.counts['history_archive_retained']).toBe(1);
  });

  it('maps a regular Senate primary but leaves a House district without overlap unplaced', async () => {
    const { ctx } = primaryRun(
      [
        history.MEDSL_PRIMARY_COLUMNS.join(','),
        'P1,US SENATE,,FIXTURE ALPHA,DEMOCRAT,DEMOCRAT,TOTAL,55,,99001,,99001,senate,2018,pri,MN,FALSE,FALSE,2018-08-14',
        'P1,US SENATE,,FIXTURE BRAVO,DEMOCRAT,DEMOCRAT,TOTAL,15,,99001,,99001,senate,2018,pri,MN,TRUE,FALSE,2018-08-14',
        'P1,US HOUSE,001,FIXTURE CHARLIE,DEMOCRAT,DEMOCRAT,TOTAL,74,,99001,,99001,house,2018,pri,MN,FALSE,FALSE,2018-08-14',
      ].join('\n'),
    );
    await inputs(ctx, 'MN');
    await writeStageOutput(ctx.bucket, 's02-known', 'MN', {
      office_refs: [
        officeRef('fixture-senator-class-1', {
          office_type_id: 'us-senate',
          jurisdiction_key: 'state:MN',
          district_key: 'tiger:state:99',
        }),
      ],
    });
    const { rows, unmapped, counts } = await run(ctx, 'MN', stage().withFrom(2018));
    expect(rows).toMatchObject([
      { source_key: 'fixture-senator-class-1|2018-08-14|primary|democratic', total_votes: 55 },
    ]);
    expect(unmapped).toMatchObject([{ office: 'US HOUSE', reason: 'district_overlap' }]);
    expect(counts[`rows_skipped:${PRIMARY.datasetId}:special_primary`]).toBe(1);
  });

  it.each([true, false])(
    'reads the seed without double-counting a by-state copy (%s)',
    async (duplicate) => {
      const { ctx } = byState('AL', duplicate);
      await inputs(ctx, 'AL');
      const seeded = await seedDataset(ctx, {
        dataset: LOCAL.datasetId,
        edition: LOCAL.edition,
        file: FIXTURE,
        sourceUrl: LOCAL.sourceUrl,
      });
      if (seeded.exitCode !== 0) throw new Error(seeded.usage);
      const release = {
        ...LOCAL,
        file: basename(FIXTURE),
        sha256: seeded.sha256,
        bytes: seeded.bytes,
      };
      const load = vi
        .spyOn(history, 'loadMedslHistorySources')
        .mockImplementation(async (context, state) => [
          await history.loadMedslPrimary2018(context, state),
          await history.loadMedslLocal2018(context, state, release),
        ]);
      const module = stage();
      const { rows, meta, counts } = await run(ctx, 'AL', module.withFrom(2018));
      expect(rows).toMatchObject([
        {
          source_key: `${SHERIFF}|2018-11-06|general|`,
          party: null,
          total_votes: duplicate ? 83 : 286,
          winner_votes: duplicate ? 83 : 166,
          margin_votes: duplicate ? null : 46,
          certified: true,
          source_url: duplicate ? 'https://doi.org/10.7910/DVN/FIXTURE' : LOCAL.sourceUrl,
        },
      ]);
      expect(counts['history_already_covered'] ?? 0).toBe(duplicate ? 1 : 0);
      expect(meta?.datasets[LOCAL.datasetId]?.source_url).toBe(LOCAL.sourceUrl);
      expect(meta?.checks).toContainEqual({ name: 'medsl_years', passed: true, detail: '2018' });
      expect((await run(ctx, 'AL', module.withFrom(2018))).rows).toEqual(rows);
      load.mockClear();
      expect((await run(ctx, 'AL', module.withFrom(2020))).rows).toEqual(rows);
      const weekly = await run(ctx, 'AL', module);
      expect(weekly.rows).toEqual(rows);
      if (!duplicate)
        expect(weekly.meta?.datasets[LOCAL.datasetId]?.source_url).toBe(LOCAL.sourceUrl);
      expect(load).not.toHaveBeenCalled();
    },
  );

  it('reports a held primary and a missing seed without requesting either', async () => {
    const { ctx, fetcher } = byState('AZ');
    await inputs(ctx, 'AZ');
    const { meta, counts, rows } = await run(ctx, 'AZ', stage().withFrom(2018));
    expect(rows).toEqual([]);
    expect(meta?.checks).toContainEqual({
      name: `dataset:${PRIMARY.datasetId}`,
      passed: false,
      detail: 'not_found:file_date',
    });
    expect(meta?.checks).toContainEqual({
      name: `dataset:${LOCAL.datasetId}`,
      passed: false,
      detail: expect.stringMatching(/^needs_seed:guestbook/),
    });
    expect(counts[`missing:${PRIMARY.datasetId}`]).toBe(1);
    expect(counts[`missing:${LOCAL.datasetId}`]).toBe(1);
    expect(
      fetcher.requests.filter(({ url }) => url.includes('github') || url === LOCAL.sourceUrl),
    ).toEqual([]);
  });
});
