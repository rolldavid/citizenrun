import type { BDistrictRegistration } from '@citizenrun/shared';
import { BDistrictRegistrationSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import { ConflictRowSchema } from '../lib/conflicts.ts';
import { readNdjsonGz } from '../lib/ndjson.ts';
import {
  NO_FETCHER,
  StageFailedSchema,
  readStageMeta,
  readStageRows,
  runStage,
} from '../lib/runner.ts';
import { CT_CROSSWALK } from '../sources/ct-cousub-crosswalk.ts';
import { EAVS_EDITIONS } from '../sources/eavs.ts';
import type { EavsEditionRows, EavsRow } from '../sources/eavs.ts';
import type { StateStatisticsReader } from '../sources/registration/index.ts';
import type { StateStatisticsFile } from '../sources/registration/schema.ts';
import { fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { writeStageOutput } from '../testing/filings.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  S07_REGISTRATION_FILES,
  eavsRegistrations,
  makeS07Registration,
  registrationConflicts,
  stateRegistrations,
} from './s07-registration.ts';

const NOW = new Date('2026-12-06T12:00:00.000Z');
const COUNTY = 'tiger:county:99001';
const STATE_URL = 'https://example.test/zz/registration-statistics.csv';
const EAVS_URL = 'https://example.test/zz/eavs.zip';
const CHECKED = '2026-12-05T00:00:00.000Z';

function row(
  basis: 'eavs' | 'state_statistics',
  asOf: string,
  registered: number,
  district = COUNTY,
): BDistrictRegistration {
  return BDistrictRegistrationSchema.parse({
    source_key: `${district}|${asOf}|${basis}`,
    district_key: district,
    as_of: asOf,
    registered,
    active: null,
    basis,
    source_url: basis === 'eavs' ? EAVS_URL : STATE_URL,
    quote: `FIXTURE COUNTY: ${String(registered)} registered as of ${asOf}`,
    checked_at: CHECKED,
  });
}

describe('registrationConflicts', () => {
  it('an EAVS row and a state row 3 days apart differing by 3% give one conflict row', () => {
    const { conflicts, compared } = registrationConflicts([
      row('eavs', '2024-11-05', 10_000),
      row('state_statistics', '2024-11-02', 10_300),
    ]);
    expect(compared).toBe(1);
    expect(conflicts).toEqual([
      {
        table: 'districts',
        row_key: COUNTY,
        field: 'registered',
        chosen: { value: '10300', source_url: STATE_URL, checked_at: CHECKED },
        others: [
          {
            value: '10000',
            source_url: EAVS_URL,
            quote: 'FIXTURE COUNTY: 10000 registered as of 2024-11-05',
            checked_at: CHECKED,
          },
        ],
      },
    ]);
  });

  it('a difference of 1% is no conflict', () => {
    const { conflicts, compared } = registrationConflicts([
      row('eavs', '2024-11-05', 10_000),
      row('state_statistics', '2024-11-02', 10_100),
    ]);
    expect(compared).toBe(1);
    expect(conflicts).toEqual([]);
  });

  it('exactly 2% of the larger count is still agreement', () => {
    expect(
      registrationConflicts([
        row('eavs', '2024-11-05', 9_800),
        row('state_statistics', '2024-11-05', 10_000),
      ]).conflicts,
    ).toEqual([]);
    expect(
      registrationConflicts([
        row('eavs', '2024-11-05', 9_799),
        row('state_statistics', '2024-11-05', 10_000),
      ]).conflicts,
    ).toHaveLength(1);
  });

  it('rows 10 days apart, or 7 days and one apart, are not compared', () => {
    expect(
      registrationConflicts([
        row('eavs', '2024-11-05', 10_000),
        row('state_statistics', '2024-10-26', 20_000),
      ]),
    ).toEqual({ conflicts: [], compared: 0 });
    expect(
      registrationConflicts([
        row('eavs', '2024-11-05', 10_000),
        row('state_statistics', '2024-11-13', 20_000),
      ]).compared,
    ).toBe(0);
    expect(
      registrationConflicts([
        row('eavs', '2024-11-05', 10_000),
        row('state_statistics', '2024-11-12', 20_000),
      ]).compared,
    ).toBe(1);
  });

  it('two rows of one basis, or of two districts, are never compared', () => {
    expect(
      registrationConflicts([
        row('eavs', '2024-11-05', 10_000),
        row('eavs', '2024-11-04', 20_000),
        row('state_statistics', '2024-11-05', 30_000, 'tiger:county:99003'),
      ]).compared,
    ).toBe(0);
  });
});

describe('the rows of each basis', () => {
  it('a state row and an EAVS row of one district and nearby dates are both kept', () => {
    const counts: Record<string, number> = {};
    const state = stateRegistrations(
      [
        {
          level: 'county',
          label: 'Fixture County',
          districtKey: COUNTY,
          registered: 10_300,
          active: 9_000,
          asOf: '2024-11-02',
          sourceUrl: STATE_URL,
          checkedAt: CHECKED,
        },
      ],
      counts,
    );
    const eavs = eavsRegistrations({
      edition: edition([eavsRow('9900100000', 10_000)]),
      state: 'ZZ',
      stateFips: '99',
      districts: new Set([COUNTY]),
      counts,
    });
    expect([...state, ...eavs].map((r) => r.source_key)).toEqual([
      `${COUNTY}|2024-11-02|state_statistics`,
      `${COUNTY}|2024-11-05|eavs`,
    ]);
    expect(state[0]?.quote).toBe('Fixture County: 10300 registered as of 2024-11-02');
    expect(counts).toMatchObject({ 'state_stats_rows:county': 1, eavs_rows: 1 });
  });

  it('a second state row for one district and date is counted, not written', () => {
    const counts: Record<string, number> = {};
    const one = {
      level: 'county' as const,
      label: 'Fixture County',
      districtKey: COUNTY,
      registered: 10,
      active: null,
      asOf: '2024-11-02',
      sourceUrl: STATE_URL,
      checkedAt: CHECKED,
    };
    expect(stateRegistrations([one, { ...one, registered: 11 }], counts)).toHaveLength(1);
    expect(counts).toMatchObject({ state_stats_duplicate: 1, 'state_stats_rows:county': 1 });
  });
});

function eavsRow(code: string, registered: number | null): EavsRow {
  return {
    code,
    name: 'FIXTURE COUNTY',
    state: 'ZZ',
    registered,
    registeredText: registered === null ? '-99' : String(registered),
    active: null,
  };
}

function edition(rows: readonly EavsRow[]): EavsEditionRows {
  const first = EAVS_EDITIONS[0];
  if (first === undefined) throw new Error('no edition');
  return {
    edition: { ...first, url: EAVS_URL },
    byState: new Map([['ZZ', rows]]),
    dataset: { edition: '2024', downloaded_on: '2026-12-05', source_url: EAVS_URL },
  };
}

const NO_REGISTER: StateStatisticsFile = { states: [] };
const ZZ_REGISTER: StateStatisticsFile = {
  states: [
    {
      id: 'zz-registration-stats',
      state: 'ZZ',
      list_format: 'csv_file',
      sheet: null,
      levels: [
        {
          level: 'county',
          label_column: 'County',
          count_column: 'Total',
          active_column: null,
          filter: null,
        },
      ],
      as_of: { kind: 'column', column: 'Date' },
    },
  ],
};

async function stageOne(bucket: ReturnType<typeof createMemoryBucket>): Promise<void> {
  await writeStageOutput(bucket, 's01-base', 'ZZ', {
    districts: [{ source_key: 'tiger:state:99' }, { source_key: COUNTY }],
  });
}

async function written(bucket: ReturnType<typeof createMemoryBucket>): Promise<string[]> {
  const out: string[] = [];
  for await (const r of readStageRows(
    bucket,
    's07-registration',
    'ZZ',
    S07_REGISTRATION_FILES.registrations,
    BDistrictRegistrationSchema,
  )) {
    out.push(`${r.source_key} ${String(r.registered)}`);
  }
  return out;
}

describe('the registration stage', () => {
  it('writes the rows of both bases, an empty conflicts file at 1% and its counters', async () => {
    const bucket = createMemoryBucket();
    await stageOne(bucket);
    const seen: boolean[] = [];
    const reader: StateStatisticsReader = (_ctx, entry, input) => {
      seen.push(input.fetch);
      expect(entry.id).toBe('zz-registration-stats');
      expect(input.stateFips).toBe('99');
      return Promise.resolve({
        rows: [
          {
            level: 'county',
            label: 'Fixture County',
            districtKey: COUNTY,
            registered: 10_100,
            active: null,
            asOf: '2024-11-02',
            sourceUrl: STATE_URL,
            checkedAt: CHECKED,
          },
        ],
        unmapped: { county: 2 },
        datasets: {},
      });
    };
    const module = makeS07Registration({
      fetch: true,
      loadEavs: () =>
        Promise.resolve([edition([eavsRow('9900100000', 10_000), eavsRow('9900300000', 5)])]),
      loadStateStatistics: () => Promise.resolve(ZZ_REGISTER),
      readers: { 'zz-registration-stats': reader },
    });
    const ctx = fixtureContext({ bucket, fetcher: NO_FETCHER, now: NOW });
    expect((await runStage(module, ctx, ['ZZ'], { dryRun: false })).exitCode).toBe(0);
    expect(seen).toEqual([true]);
    expect(await written(bucket)).toEqual([
      `${COUNTY}|2024-11-02|state_statistics 10100`,
      `${COUNTY}|2024-11-05|eavs 10000`,
    ]);
    const coverage: Record<string, number> = {};
    for await (const c of readStageRows(
      bucket,
      's07-registration',
      'ZZ',
      'coverage',
      z.object({ name: z.string(), value: z.number() }),
    )) {
      coverage[c.name] = c.value;
    }
    expect(coverage).toMatchObject({
      eavs_rows: 1,
      eavs_unmapped: 1,
      'state_stats_rows:county': 1,
      'state_stats_unmapped:county': 2,
      registration_conflict: 0,
    });
    const report = await bucket.getStream(bucketKeys.conflictsReport('s07-registration', 'ZZ'));
    if (report === null) throw new Error('no conflicts file');
    const rows = [];
    for await (const r of readNdjsonGz(report.body, ConflictRowSchema)) rows.push(r);
    expect(rows).toEqual([]);
  });

  it('an edition it cannot read keeps the last good output', async () => {
    const bucket = createMemoryBucket();
    await stageOne(bucket);
    const module = makeS07Registration({
      fetch: false,
      loadEavs: () => {
        const first = EAVS_EDITIONS[0];
        if (first === undefined) throw new Error('no edition');
        return Promise.resolve([{ edition: first, reason: 'not_fetched' }]);
      },
      loadStateStatistics: () => Promise.resolve(NO_REGISTER),
    });
    const ctx = fixtureContext({ bucket, fetcher: NO_FETCHER, now: NOW, runId: 'zz-failed' });
    expect((await runStage(module, ctx, ['ZZ'], { dryRun: false })).exitCode).toBe(1);
    const failed = await bucket.getJson(
      bucketKeys.stageFailed('s07-registration', 'ZZ', 'zz-failed'),
      StageFailedSchema,
    );
    expect(failed?.checks.find((check) => !check.passed)).toMatchObject({
      name: 'eavs_file:eavs-2024',
      detail: 'not_fetched',
    });
    expect(await bucket.getStream(bucketKeys.conflictsReport('s07-registration', 'ZZ'))).toBeNull();
  });

  it('a state with no stage 1 output fails base_districts', async () => {
    const bucket = createMemoryBucket();
    const module = makeS07Registration({
      fetch: false,
      loadEavs: () => Promise.resolve([]),
      loadStateStatistics: () => Promise.resolve(NO_REGISTER),
    });
    const ctx = fixtureContext({ bucket, fetcher: NO_FETCHER, now: NOW, runId: 'zz-no-base' });
    expect((await runStage(module, ctx, ['ZZ'], { dryRun: false })).exitCode).toBe(1);
    const failed = await bucket.getJson(
      bucketKeys.stageFailed('s07-registration', 'ZZ', 'zz-no-base'),
      StageFailedSchema,
    );
    expect(failed?.checks).toEqual([
      { name: 'base_districts', passed: false, detail: 'no stage 1 output' },
    ]);
  });

  it("Connecticut's towns are read through the crosswalk, which the stage records", async () => {
    const bucket = createMemoryBucket();
    const town = 'tiger:cousub:0912008070';
    await writeStageOutput(bucket, 's01-base', 'CT', {
      districts: [{ source_key: 'tiger:state:09' }, { source_key: town }],
    });
    const crosswalkUse = {
      edition: '2022',
      downloaded_on: '2026-12-06',
      source_url: CT_CROSSWALK.url,
    };
    const fetched: boolean[] = [];
    const ctEdition = edition([]);
    const module = makeS07Registration({
      fetch: true,
      loadCtCrosswalk: (_ctx, fetch) => {
        fetched.push(fetch);
        return Promise.resolve({
          codes: new Map([['0900108070', '0912008070']]),
          dataset: crosswalkUse,
        });
      },
      loadEavs: () =>
        Promise.resolve([
          {
            ...ctEdition,
            byState: new Map([
              [
                'CT',
                [
                  { ...eavsRow('0900108070', 80_000), state: 'CT' },
                  { ...eavsRow('0900123890', 5_000), state: 'CT' },
                ],
              ],
            ]),
          },
        ]),
      loadStateStatistics: () => Promise.resolve(NO_REGISTER),
    });
    const ctx = fixtureContext({ bucket, fetcher: NO_FETCHER, now: NOW });
    expect((await runStage(module, ctx, ['CT'], { dryRun: false })).exitCode).toBe(0);
    expect(fetched).toEqual([true]);
    const out: string[] = [];
    for await (const r of readStageRows(
      bucket,
      's07-registration',
      'CT',
      S07_REGISTRATION_FILES.registrations,
      BDistrictRegistrationSchema,
    )) {
      out.push(`${r.source_key} ${String(r.registered)}`);
    }
    // Easton's code is not in this crosswalk: it stays unmapped, counted.
    expect(out).toEqual([`${town}|2024-11-05|eavs 80000`]);
    const meta = await readStageMeta(bucket, 's07-registration', 'CT');
    expect(meta?.datasets[CT_CROSSWALK.dataset]).toEqual(crosswalkUse);
  });

  it('another state never reads the crosswalk', async () => {
    const bucket = createMemoryBucket();
    await stageOne(bucket);
    const module = makeS07Registration({
      fetch: false,
      loadCtCrosswalk: () => Promise.reject(new Error('read for ZZ')),
      loadEavs: () => Promise.resolve([edition([eavsRow('9900100000', 10)])]),
      loadStateStatistics: () => Promise.resolve(NO_REGISTER),
    });
    const ctx = fixtureContext({ bucket, fetcher: NO_FETCHER, now: NOW });
    expect((await runStage(module, ctx, ['ZZ'], { dryRun: false })).exitCode).toBe(0);
    const meta = await readStageMeta(bucket, 's07-registration', 'ZZ');
    expect(Object.keys(meta?.datasets ?? {})).toEqual(['eavs-2024']);
  });

  it('runs every state of stage 1 but the nation', async () => {
    const bucket = createMemoryBucket();
    await stageOne(bucket);
    await writeStageOutput(bucket, 's01-base', 'US', { districts: [] });
    const module = makeS07Registration({ fetch: false });
    const ctx = fixtureContext({ bucket, fetcher: NO_FETCHER, now: NOW });
    expect(await module.states(ctx)).toEqual(['ZZ']);
  });
});
