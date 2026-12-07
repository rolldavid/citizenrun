import { join } from 'node:path';
import { parse as parseSync } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';
import { loadEnv } from '../../env.ts';
import { NO_FETCHER, createRunContext } from '../../lib/runner.ts';
import type { RunContext } from '../../lib/runner.ts';
import { MedslHeaderError } from '../../sources/medsl.ts';
import type { MedslYear, MedslYearSource } from '../../sources/medsl.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { MemoryBucket } from '../../testing/memory-bucket.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import { measureLocalCoverage, measureReportKey } from './measure.ts';
import type { LocalCoverage, MeasureDeps } from './measure.ts';

const DIR = join(import.meta.dirname, '..', '..', 'sources', '__fixtures__', 'medsl-local');
const VA = 'medsl-2024-va-local-excerpt.csv';
const AZ = 'medsl-2024-az-local-excerpt.csv';

const ENV = {
  DATA_BUCKET: 'fixture-bucket',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'fixture-access-id',
  DATA_SECRET_ACCESS_KEY: 'fixture-secret-value',
  S3_FORCE_PATH_STYLE: 'true',
};

async function sample(name: string): Promise<string> {
  return Buffer.from((await readSavedSample(join(DIR, name))).bytes).toString('utf8');
}

function context(): { ctx: RunContext; bucket: MemoryBucket } {
  const { log } = captureLogger();
  const bucket = createMemoryBucket();
  const ctx = createRunContext({
    env: loadEnv(ENV, log),
    now: new Date('2026-12-05T12:00:00Z'),
    bucket,
    fetcher: NO_FETCHER,
    log,
  });
  return { ctx, bucket };
}

function ok(year: number, text: string): MedslYearSource {
  return {
    status: 'ok',
    datasetId: `medsl-precinct-${String(year)}`,
    edition: '2026-05-01',
    sourceUrl: 'https://doi.org/10.7910/DVN/NYTPDU',
    lines: async function* lines() {
      await Promise.resolve();
      yield* text.trimEnd().split('\n');
    },
  };
}

/** A loader answering each year from the table, `not_found` for a year it does not name. */
function stubLoader(
  table: Partial<Record<MedslYear, MedslYearSource>>,
): MeasureDeps & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    loadMedslYear(_ctx, year, state) {
      calls.push(`${state}:${String(year)}`);
      return Promise.resolve(
        table[year] ?? {
          status: 'not_found',
          datasetId: `medsl-precinct-${String(year)}`,
          detail: 'no_dataset',
        },
      );
    },
  };
}

function year(coverage: LocalCoverage, value: number) {
  return coverage.years.find((entry) => entry.year === value);
}

describe('measureLocalCoverage', () => {
  it('contests are distinct by office, district and place', async () => {
    const { ctx, bucket } = context();
    const coverage = await measureLocalCoverage(
      ctx,
      'VA',
      stubLoader({ 2024: ok(2024, await sample(VA)) }),
    );
    // Hand-counted from the excerpt: 31 LOCAL rows in 8 contests of 3 cities, each with one
    // magnitude; the school board is one office string in a ward and at large.
    expect(year(coverage, 2024)).toEqual({
      year: 2024,
      status: 'ok',
      rows: 31,
      contests: 8,
      jurisdictions: 3,
      withMagnitude: 8,
      subdivisionContests: 0,
    });
    expect(coverage.distinctOffices).toBe(7);
    expect(coverage.offices[0]).toEqual({
      office: 'SCHOOL BOARD MEMBER',
      contests: 2,
      rows: 6,
      districtValues: 2,
      sampleDistricts: ['005', 'VIRGINIA BEACH CITY'],
    });
    expect(
      coverage.offices.find((office) => office.office === 'VIRGINIA BEACH CITY MAYOR'),
    ).toEqual({
      office: 'VIRGINIA BEACH CITY MAYOR',
      contests: 1,
      rows: 6,
      districtValues: 1,
      sampleDistricts: [''],
    });
    expect(
      coverage.offices.find((office) => office.office === 'MARTINSVILLE CITY COUNCIL MEMBER'),
    ).toMatchObject({ contests: 1, rows: 6, sampleDistricts: ['MARTINSVILLE CITY'] });
    // The same file read as two years doubles contests and rows, never the distinct strings.
    const twice = await measureLocalCoverage(
      ctx,
      'VA',
      stubLoader({ 2022: ok(2022, await sample(VA)), 2024: ok(2024, await sample(VA)) }),
    );
    expect(twice.offices[0]).toMatchObject({
      office: 'SCHOOL BOARD MEMBER',
      contests: 4,
      rows: 12,
    });
    expect(twice.distinctOffices).toBe(7);
    // Written to the home's reports prefix.
    expect(bucket.keys()).toEqual(['reports/contests/measure/VA.json']);
    expect(await bucket.getBytes(measureReportKey('VA'))).not.toBeNull();
  });

  it('the Arizona excerpt counts its under-vote lines as rows of their contests', async () => {
    const { ctx } = context();
    const coverage = await measureLocalCoverage(
      ctx,
      'AZ',
      stubLoader({ 2024: ok(2024, await sample(AZ)) }),
    );
    expect(year(coverage, 2024)).toEqual({
      year: 2024,
      status: 'ok',
      rows: 51,
      contests: 10,
      jurisdictions: 1,
      withMagnitude: 10,
      subdivisionContests: 0,
    });
    expect(coverage.offices.map((office) => office.office)).toContain(
      'BOARD MEMBER - KAYENTA USD #27',
    );
    expect(
      coverage.offices.find((office) => office.office === 'NAVAJO COUNTY BOARD OF SUPERVISORS'),
    ).toMatchObject({ contests: 1, rows: 4, sampleDistricts: ['001'] });
  });

  it('no candidate name is kept', async () => {
    const { ctx } = context();
    const texts = [await sample(VA), await sample(AZ)];
    const coverages = [
      await measureLocalCoverage(ctx, 'VA', stubLoader({ 2024: ok(2024, texts[0] ?? '') })),
      await measureLocalCoverage(ctx, 'AZ', stubLoader({ 2024: ok(2024, texts[1] ?? '') })),
    ];
    const markers = new Set(['UNDERVOTES', 'OVERVOTES', 'WRITE-IN', 'YES', 'NO']);
    const names = texts.flatMap((text) =>
      parseSync<Record<string, string>>(text, { columns: true })
        .map((record) => record['candidate'] ?? '')
        .filter((name) => name !== '' && !markers.has(name)),
    );
    expect(names.length).toBeGreaterThan(40);
    const json = JSON.stringify(coverages);
    for (const name of names) {
      expect(json).not.toContain(name);
    }
  });

  it('a guestbook year is reported', async () => {
    const { ctx } = context();
    const guestbook = (value: number): MedslYearSource => ({
      status: 'needs_seed',
      datasetId: `medsl-precinct-${String(value)}`,
      detail: 'guestbook',
    });
    const loader = stubLoader({
      2018: guestbook(2018),
      2020: guestbook(2020),
      2024: ok(2024, await sample(VA)),
    });
    const coverage = await measureLocalCoverage(ctx, 'VA', loader);
    expect(loader.calls).toEqual(['VA:2018', 'VA:2020', 'VA:2022', 'VA:2024']);
    expect(coverage.years.map((entry) => [entry.year, entry.status, entry.rows])).toEqual([
      [2018, 'needs_seed', 0],
      [2020, 'needs_seed', 0],
      [2022, 'not_found', 0],
      [2024, 'ok', 31],
    ]);
    expect(year(coverage, 2018)).toEqual({
      year: 2018,
      status: 'needs_seed',
      rows: 0,
      contests: 0,
      jurisdictions: 0,
      withMagnitude: 0,
      subdivisionContests: 0,
    });
  });

  it('a malformed file fails its year and a missing column throws', async () => {
    const { ctx, bucket } = context();
    const va = await sample(VA);
    const broken = `${va.trimEnd()}\n2024,"unclosed\n`;
    const coverage = await measureLocalCoverage(
      ctx,
      'VA',
      stubLoader({ 2022: ok(2022, broken), 2024: ok(2024, va) }),
    );
    expect(year(coverage, 2022)).toMatchObject({ status: 'failed', rows: 0, contests: 0 });
    expect(year(coverage, 2024)).toMatchObject({ status: 'ok', rows: 31 });
    const header = va.split('\n', 1)[0] ?? '';
    const renamed = va.replace(header, header.replace('jurisdiction_name', 'jurisdiction_label'));
    const error = await measureLocalCoverage(
      ctx,
      'VA',
      stubLoader({ 2024: ok(2024, renamed) }),
    ).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(MedslHeaderError);
    expect((error as MedslHeaderError).missing).toEqual(['jurisdiction_name']);
    expect(bucket.keys()).toEqual(['reports/contests/measure/VA.json']);
  });

  it('a town code counts as a county subdivision contest', async () => {
    const { ctx } = context();
    const header =
      'year,stage,special,state_po,office,district,candidate,party_simplified,writein,votes,magnitude,date,dataverse,county_fips,county_name,jurisdiction_fips,jurisdiction_name';
    const line = (place: string, magnitude: string) =>
      `2024,GEN,FALSE,ZZ,FIXTURE SELECTBOARD,,Fixture Alpha,NONPARTISAN,FALSE,5,${magnitude},2024-11-05,LOCAL,25001,FIXTURE COUNTY,${place},FIXTURE TOWN`;
    const text = [
      header,
      line('2500100100', '2'),
      line('2500100100', '2'),
      line('2500100200', '1'),
      line('2500100200', ''),
    ].join('\n');
    const coverage = await measureLocalCoverage(ctx, 'ZZ', stubLoader({ 2024: ok(2024, text) }));
    expect(year(coverage, 2024)).toEqual({
      year: 2024,
      status: 'ok',
      rows: 4,
      contests: 2,
      jurisdictions: 2,
      withMagnitude: 1,
      subdivisionContests: 2,
    });
  });
});
