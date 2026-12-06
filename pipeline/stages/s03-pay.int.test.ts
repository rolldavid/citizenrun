import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import { z } from 'zod';
import { zzStage1 } from '../__fixtures__/s04/zz-units.ts';
import type { DataBucket } from '../lib/bucket.ts';
import type { FetchRequest, FetchResult, Fetcher } from '../lib/fetch/types.ts';
import { readStageMeta, runStage } from '../lib/runner.ts';
import type { StageModule, StageResult } from '../lib/runner.ts';
import {
  ZZ_REGISTER_ID,
  ZZ_REGISTER_NAMES,
  ZZ_REGISTER_URL,
  ZZ_TITLE_MAP,
  zzRegister,
} from '../pay/__fixtures__/zz-register.ts';
import { loadSocrataPayroll } from '../pay/data-files.ts';
import { PAY_FILES, PayRegisterRowSchema, StatutePayRowSchema } from '../pay/schema.ts';
import type { ParsedListingRow } from '../sources/census-gus.ts';
import { writeDatasetRows } from '../sources/dataset.ts';
import { SOCRATA_PAYROLL_ENTRIES, payrollUrl } from '../sources/pay/socrata-payroll.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { fakeFetcher, fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { getTestBucket, resetStorage, testRunId } from '../testing/setup.ts';
import { repoRoot } from './shared/repo.ts';
import { makeS03Pay } from './s03-pay.ts';
import type { S03PayDeps } from './s03-pay.ts';
import { loadStageRows } from './shared/stage-io.ts';

const NOW = new Date('2026-12-06T07:29:00.000Z');
const PayCoverage = z.strictObject({ name: z.string(), value: z.int() });
const STATUTES = join(repoRoot(), 'pipeline', 'pay', '__fixtures__', 'statutes');

/** Every quote of the ZZ statute fixture, on its two fixture pages. */
const PAGES = {
  'https://example.test/zz/code': {
    body: 'Fixture code. the sheriff receives an annual salary of 80,000 dollars. End.',
    contentType: 'text/plain',
  },
  'https://example.test/zz/pay-code': {
    body: [
      'Fixture text: the office of sheriff is a full-time office.',
      'Fixture text: a fire commissioner may be paid not more than 128 dollars for each day of service, and not more than 12,288 dollars in a year.',
      'Fixture text: the county provides group health coverage to each elected county officer.',
      'Fixture text: each elected county officer is a member of the fixture public employees retirement system.',
      'Fixture text: the county executive devotes full time to the office, at least 40 hours a week.',
      'Fixture text: members of a village council serve without compensation.',
    ].join('\n'),
    contentType: 'text/plain',
  },
};

let temp: string | null = null;

beforeEach(async () => {
  await resetStorage();
});

afterEach(async () => {
  if (temp !== null) await rm(temp, { recursive: true, force: true });
  temp = null;
});

/** A data folder with the repository's office types and the fixture register's title map. */
async function dataFolder(): Promise<string> {
  temp = await mkdtemp(join(tmpdir(), 'pay-int-'));
  await mkdir(join(temp, 'pay', 'title-maps'), { recursive: true });
  await copyFile(join(repoRoot(), 'data', 'office-types.yaml'), join(temp, 'office-types.yaml'));
  await writeFile(
    join(temp, 'pay', 'title-maps', `${ZZ_REGISTER_ID}.yaml`),
    stringify(ZZ_TITLE_MAP),
  );
  return temp;
}

/** Stage 1's listing edition for ZZ and the parsed listing it names. */
async function seedListing(bucket: DataBucket): Promise<void> {
  const ctx = fixtureContext({
    bucket,
    fetcher: fakeFetcher(bucket, {}),
    now: NOW,
    runId: testRunId(),
  });
  const base: StageModule = {
    id: 's01-base',
    milestone: 2,
    blockingChecks: [],
    states: () => Promise.resolve(['ZZ']),
    run: (): Promise<StageResult> =>
      Promise.resolve({
        files: [],
        checks: [],
        datasets: {
          'census-gus': {
            edition: '2026',
            downloaded_on: '2026-11-01',
            source_url: 'https://example.test/zz/listing.zip',
          },
        },
      }),
  };
  expect((await runStage(base, ctx, ['ZZ'], { dryRun: false })).exitCode).toBe(0);
  await writeDatasetRows(
    ctx,
    { dataset: 'census-gus', edition: '2026', file: 'parsed.ndjson.gz' },
    zzStage1().listing,
  );
}

function deps(dir: string, register = zzRegister()): S03PayDeps {
  return {
    registers: [{ register, sourceIds: [ZZ_REGISTER_ID] }],
    statutesDir: STATUTES,
    dataDir: dir,
    sources: () =>
      Promise.resolve([
        { id: ZZ_REGISTER_ID, forbidden: false, adapter: undefined, link_only: undefined },
      ]),
  };
}

describe('the pay stage', () => {
  it('writes the register and statute files, the counters, and no name', async () => {
    const { bucket } = await getTestBucket('data');
    await seedListing(bucket);
    const dir = await dataFolder();
    const { log, lines } = captureLogger();
    const fetcher = fakeFetcher(bucket, PAGES);
    const ctx = fixtureContext({ bucket, fetcher, now: NOW, runId: testRunId(), log });
    const module = makeS03Pay(deps(dir));
    const fetched = await module.fetchRegisters(ctx);
    expect(fetched).toEqual({
      [ZZ_REGISTER_ID]: {
        edition: '2025',
        downloaded_on: '2026-12-06',
        source_url: ZZ_REGISTER_URL,
      },
    });
    expect((await runStage(module, ctx, ['ZZ'], { dryRun: false })).exitCode).toBe(0);

    const meta = await readStageMeta(bucket, 's03-pay', 'ZZ');
    expect(meta?.files.map((file) => file.name)).toEqual(Object.values(PAY_FILES));
    expect(meta?.datasets[ZZ_REGISTER_ID]?.edition).toBe('2025');

    const register =
      (await loadStageRows(ctx, 's03-pay', 'ZZ', PAY_FILES.register, PayRegisterRowSchema)) ?? [];
    expect(
      register.map((row) => [row.jurisdiction_key, row.office_type_id, row.pay, row.benefits]),
    ).toEqual([
      [
        'census:990001',
        'sheriff',
        { kind: 'salary', amount_cents: 9_000_000, period: 'year' },
        null,
      ],
      [
        'census:990002',
        'city-council',
        { kind: 'salary', amount_cents: 60_000, period: 'month' },
        { health: true, retirement: false },
      ],
    ]);
    expect(register[0]?.quote).toBe('Sheriff, 2025: $90,000 reported');

    const statute =
      (await loadStageRows(ctx, 's03-pay', 'ZZ', PAY_FILES.statute, StatutePayRowSchema)) ?? [];
    expect(statute).toHaveLength(5);
    for (const row of statute) {
      for (const [part, mark] of Object.entries(row.grounded)) {
        expect(mark.grounded, `${row.key}:${part}`).toBe(true);
      }
    }
    expect(statute.find((row) => row.key === 'zz-county-officer-benefits')?.grounded).toMatchObject(
      {
        'benefits.health': { grounded: true },
        'benefits.retirement': { grounded: true },
      },
    );

    const coverage = Object.fromEntries(
      ((await loadStageRows(ctx, 's03-pay', 'ZZ', PAY_FILES.coverage, PayCoverage)) ?? []).map(
        (row) => [row.name, row.value],
      ),
    );
    expect(coverage).toMatchObject({
      [`register_rows:${ZZ_REGISTER_ID}`]: 2,
      [`positions_unmapped:${ZZ_REGISTER_ID}`]: 1,
      [`units_unmatched:${ZZ_REGISTER_ID}`]: 1,
      [`units_ambiguous:${ZZ_REGISTER_ID}`]: 0,
      [`pay_varies:${ZZ_REGISTER_ID}`]: 0,
      [`register_failed:${ZZ_REGISTER_ID}`]: 0,
      statute_entries: 5,
      statute_quote_ungrounded: 0,
      statute_changed: 0,
    });

    // No stage file, and no log line, holds a fixture name, employee id or department.
    const texts: string[] = lines.map((line) => line.raw);
    for await (const info of bucket.list('stage-out/s03-pay/ZZ/')) {
      const bytes = await bucket.getBytes(info.key);
      if (bytes === null) continue;
      texts.push(
        info.key.endsWith('.gz')
          ? gunzipSync(bytes).toString('utf8')
          : Buffer.from(bytes).toString('utf8'),
      );
    }
    expect(texts.length).toBeGreaterThan(4);
    for (const name of [...ZZ_REGISTER_NAMES, 'FX-00411', 'FX-00412', 'FX-00413']) {
      for (const text of texts) {
        expect(text.includes(name), name).toBe(false);
      }
    }
  });

  it('a register that fails keeps its previous good rows', async () => {
    const { bucket } = await getTestBucket('data');
    await seedListing(bucket);
    const dir = await dataFolder();
    const fetcher = fakeFetcher(bucket, PAGES);
    const first = fixtureContext({ bucket, fetcher, now: NOW, runId: testRunId() });
    await runStage(makeS03Pay(deps(dir)), first, ['ZZ'], { dryRun: false });
    const second = fixtureContext({ bucket, fetcher, now: NOW, runId: testRunId() });
    const failing = makeS03Pay(deps(dir, zzRegister({ failing: true })));
    expect((await runStage(failing, second, ['ZZ'], { dryRun: false })).exitCode).toBe(0);
    const register =
      (await loadStageRows(second, 's03-pay', 'ZZ', PAY_FILES.register, PayRegisterRowSchema)) ??
      [];
    expect(register).toHaveLength(2);
    expect(failing.countsOf('ZZ')).toMatchObject({ [`register_failed:${ZZ_REGISTER_ID}`]: 1 });
  });

  it('a register whose source row may not be read is never requested', async () => {
    const { bucket } = await getTestBucket('data');
    const dir = await dataFolder();
    let requested = 0;
    const register = {
      ...zzRegister(),
      fetch: () => {
        requested += 1;
        return Promise.resolve(null);
      },
    };
    const module = makeS03Pay({
      ...deps(dir, register),
      sources: () =>
        Promise.resolve([
          { id: ZZ_REGISTER_ID, forbidden: false, adapter: 'none' as const, link_only: undefined },
        ]),
    });
    const ctx = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, PAGES),
      now: NOW,
      runId: testRunId(),
    });
    expect(await module.fetchRegisters(ctx)).toEqual({});
    expect(requested).toBe(0);
    await runStage(module, ctx, ['ZZ'], { dryRun: false });
    expect(module.countsOf('ZZ')?.[`register_rows:${ZZ_REGISTER_ID}`]).toBeUndefined();
  });
});

describe('the payroll datasets in the pay stage', () => {
  const CAMBRIDGE = 'socrata-pay-datacambridgemagov-ixg8-tyau';
  const MACOUPIN = 'socrata-pay-datamacoupincountyilgov-mvgg-3mfu';
  const ANSWERS = join(repoRoot(), 'pipeline', 'sources', 'pay', '__fixtures__', 'socrata-payroll');

  /** A listing row of a fixture unit with the PID6 and state of a listed dataset's unit. */
  function unit(
    pid6: string,
    state: string,
    fips: string,
    unitType: string,
    name: string,
  ): ParsedListingRow {
    return {
      tab: 'General Purpose',
      pid6,
      unit_name: name,
      unit_type: unitType,
      title: null,
      city: null,
      state,
      zip: null,
      web_address: null,
      political_code_description: null,
      population: null,
      population_source_year: null,
      fips_state: fips,
      fips_county: '001',
      fips_place: null,
      county_area_name: null,
      active: true,
      function_name: null,
      school_enrollment: null,
      enrollment_year: null,
      school_level_description: null,
      parent_pid6: null,
      parent_unit_name: null,
    };
  }

  /** A fetcher whose `download` answers each URL from `answers` as JSON. */
  function downloadFetcher(
    bucket: DataBucket,
    answers: Readonly<Record<string, string>>,
  ): Fetcher & { requests: FetchRequest[] } {
    const requests: FetchRequest[] = [];
    const fail = (): never => {
      throw new Error('only download is used');
    };
    return {
      requests,
      fetch: fail,
      stream: fail,
      async download(req, key): Promise<FetchResult> {
        requests.push(req);
        const body = answers[req.url];
        if (body === undefined) return { kind: 'error', status: null, reason: 'network' };
        const bytes = new TextEncoder().encode(body);
        await bucket.putBytes(key, bytes, 'application/json');
        return {
          kind: 'ok',
          finalUrl: req.url,
          status: 200,
          contentType: 'application/json;charset=utf-8',
          etag: '"fixture"',
          lastModified: null,
          sha256: createHash('sha256').update(bytes).digest('hex'),
          bytes: bytes.byteLength,
          cacheKey: key,
        };
      },
    };
  }

  it("maps each dataset's rows by its own positions, with no title map file", async () => {
    const { bucket } = await getTestBucket('data');
    const ctx = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, {}),
      now: NOW,
      runId: testRunId(),
    });
    const base: StageModule = {
      id: 's01-base',
      milestone: 2,
      blockingChecks: [],
      states: () => Promise.resolve(['MA', 'IL']),
      run: (): Promise<StageResult> =>
        Promise.resolve({
          files: [],
          checks: [],
          datasets: {
            'census-gus': {
              edition: '2026',
              downloaded_on: '2026-11-01',
              source_url: 'https://example.test/listing.zip',
            },
          },
        }),
    };
    expect((await runStage(base, ctx, ['MA', 'IL'], { dryRun: false })).exitCode).toBe(0);
    await writeDatasetRows(
      ctx,
      { dataset: 'census-gus', edition: '2026', file: 'parsed.ndjson.gz' },
      [
        unit('166448', 'MA', '25', '2 - MUNICIPAL', 'FIXTURE CITY'),
        unit('162148', 'IL', '17', '1 - COUNTY', 'FIXTURE COUNTY'),
      ],
    );

    // The data folder holds the office types and no title map of either dataset.
    temp = await mkdtemp(join(tmpdir(), 'pay-int-'));
    await copyFile(join(repoRoot(), 'data', 'office-types.yaml'), join(temp, 'office-types.yaml'));
    const datasets = (await loadSocrataPayroll()).datasets;
    const urlOf = (id: string): string => {
      const dataset = datasets.find((row) => row.id === id);
      if (dataset === undefined) throw new Error(`no dataset ${id}`);
      return payrollUrl(dataset);
    };
    const fetcher = downloadFetcher(bucket, {
      [urlOf(CAMBRIDGE)]: readFileSync(join(ANSWERS, 'cambridge-ixg8-tyau-2027.json'), 'utf8'),
      [urlOf(MACOUPIN)]: readFileSync(join(ANSWERS, 'macoupin-mvgg-3mfu-2026.json'), 'utf8'),
    });
    const module = makeS03Pay({
      registers: SOCRATA_PAYROLL_ENTRIES,
      statutesDir: STATUTES,
      dataDir: temp,
      sources: () =>
        Promise.resolve(
          [CAMBRIDGE, MACOUPIN].map((id) => ({
            id,
            forbidden: false,
            adapter: undefined,
            link_only: undefined,
          })),
        ),
    });
    const run = fixtureContext({ bucket, fetcher, now: NOW, runId: testRunId() });
    const fetched = await module.fetchRegisters(run);
    expect(Object.keys(fetched).sort()).toEqual([CAMBRIDGE, MACOUPIN]);
    expect(fetched[CAMBRIDGE]?.edition).toBe('2027');
    expect(fetched[MACOUPIN]?.edition).toBe('2026');
    expect((await runStage(module, run, ['MA', 'IL'], { dryRun: false })).exitCode).toBe(0);

    // Cambridge's eight councillors agree on one rate: one city-council row.
    expect(module.countsOf('MA')).toMatchObject({
      [`register_rows:${CAMBRIDGE}`]: 1,
      [`positions_unmapped:${CAMBRIDGE}`]: 0,
      [`units_unmatched:${CAMBRIDGE}`]: 0,
      [`register_failed:${CAMBRIDGE}`]: 0,
    });
    const ma =
      (await loadStageRows(run, 's03-pay', 'MA', PAY_FILES.register, PayRegisterRowSchema)) ?? [];
    expect(
      ma.map((row) => [
        row.register,
        row.jurisdiction_key,
        row.office_type_id,
        row.rows_reported,
        row.pay,
      ]),
    ).toEqual([
      [
        CAMBRIDGE,
        'census:166448',
        'city-council',
        8,
        { kind: 'salary', amount_cents: 10_273_700, period: 'year' },
      ],
    ]);

    // Macoupin County's five officers are all mapped; their stated amounts of 0 give no pay.
    expect(module.countsOf('IL')).toMatchObject({
      [`positions_unmapped:${MACOUPIN}`]: 0,
      [`units_unmatched:${MACOUPIN}`]: 0,
      [`register_failed:${MACOUPIN}`]: 0,
      [`register_rows:${MACOUPIN}`]: 0,
    });
  });
});
