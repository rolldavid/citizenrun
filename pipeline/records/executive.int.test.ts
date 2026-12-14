// PIPE-records-executive on the storage harness: the stage of `records-executive` over the
// fixture full bundle and the saved source samples, every outside read given as a reader.
import { join } from 'node:path';
import { congressMeasureKey } from '@citizenrun/shared/record';
import { beforeEach, describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { StageMetaSchema, runStage } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import { dailyWindow, parseExecutiveOrdersPage } from '../sources/federal-register.ts';
import { parseBillPresidentActions } from '../sources/govinfo.ts';
import type { IceAgency, IceRead } from '../sources/ice-287g.ts';
import { filingsRunContext } from '../testing/filings.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import {
  GOVERNOR_2,
  GOVERNOR_NC_OFFICE,
  PRESIDENT_OFFICE,
  SHERIFF_DURHAM_OFFICE,
  fixtureHolderIndex,
  publishExecutiveFullBundle,
} from './__fixtures__/executive/full/zz-full.ts';
import {
  EXECUTIVE_CHECKS_KEY,
  ExecutiveChecksSchema,
  createRecordsExecutiveStage,
} from './executive.ts';
import type { ExecutiveReaders } from './executive.ts';
import { EXECUTIVE_STAGE, latestExecutiveOutput } from './executive-io.ts';
import type { StateExecutiveRead } from './executive-states.ts';

const SOURCES = join(import.meta.dirname, '..', 'sources', '__fixtures__');
const CASE_MS = 60_000;
const DAY_1 = '2026-12-13T07:11:00.000Z';
const DAY_2 = '2026-12-14T06:17:00.000Z';
const PAGE = 'https://www.ice.gov/287g';
const FILE = 'https://www.ice.gov/doclib/about/offices/ero/287g/participatingAgencies.xlsx';
const NC_BILL = 'ocd-bill/00000000-0000-4000-8000-0000000000a1';
const FILE_SHA = 'a'.repeat(64);

let bucket: DataBucket;

beforeEach(async () => {
  await resetStorage();
  bucket = (await getTestBucket('data')).bucket;
  await publishExecutiveFullBundle(bucket);
});

async function savedText(...parts: string[]): Promise<string> {
  return Buffer.from((await readSavedSample(join(SOURCES, ...parts))).bytes).toString('utf8');
}

function context(now: string, runId: string): RunContext {
  return filingsRunContext({ bucket, now, runId });
}

const DURHAM: IceAgency = {
  state: 'NORTH CAROLINA',
  agency: "Durham County Sheriff's Office",
  agencyType: 'County',
  supportType: 'Warrant Service Officer',
  signed: '2025-04-02',
  agreementUrl: null,
};

function iceOk(agencies: readonly IceAgency[], sha256 = FILE_SHA): IceRead {
  return {
    kind: 'ok',
    pageUrl: PAGE,
    fileUrl: FILE,
    agencies,
    file: { etag: '"fixture-etag"', lastModified: null, sha256 },
  };
}

const NC_READ: StateExecutiveRead = {
  states: new Map([
    [
      'NC',
      {
        bills: new Map([
          [
            NC_BILL,
            {
              identifier: 'HB 101',
              title: 'A fixture bill HB 101',
              sourceUrl: 'https://legislature.example.test/bills/HB101',
            },
          ],
        ]),
        actions: [
          {
            billId: NC_BILL,
            description: 'Signed by Governor',
            date: '2025-03-01',
            classification: ['executive-signature'],
            order: 4,
          },
        ],
      },
    ],
  ]),
  counts: { actions_executive: 1, actions_in_window: 1, bills_other_jurisdiction: 0 },
};

/** The readers of a day: the saved samples, with the calls each reader got. */
async function fixtureReaders(over: Partial<ExecutiveReaders> = {}) {
  const calls = { stateActions: 0, ice: [] as unknown[], orders: [] as unknown[] };
  const bill = parseBillPresidentActions(
    await savedText('govinfo-actions', 'BILLSTATUS-119hjres35.xml'),
    congressMeasureKey(119, 'hjres', 35),
  );
  const orders = parseExecutiveOrdersPage(
    await savedText('federal-register', 'executive-orders-page-1.json'),
  ).orders.map((order) => ({ ...order, presidentName: null }));
  const readers: Partial<ExecutiveReaders> = {
    billStatus: () => Promise.resolve({ bills: [bill] }),
    orders: (_ctx, window) => {
      calls.orders.push(window);
      return Promise.resolve({
        status: 'ok',
        orders,
        skipped: { no_order_number: 0, no_signing_date: 0, no_document_type: 0, bad_row: 0 },
        pages: 1,
      });
    },
    senateTallies: () => Promise.resolve([]),
    tieBreakers: () => Promise.resolve({ status: 'ok', tieBreakers: [], unavailable: 0 }),
    stateActions: () => {
      calls.stateActions += 1;
      return Promise.resolve(NC_READ);
    },
    ice: (_ctx, conditional) => {
      calls.ice.push(conditional);
      return Promise.resolve(iceOk([DURHAM]));
    },
    legistarClients: () => [],
    ...over,
  };
  return { readers, calls };
}

async function run(
  now: string,
  runId: string,
  scopes: readonly string[],
  opts: { daily?: boolean; checksOnly?: boolean; readers: Partial<ExecutiveReaders> },
) {
  const ctx = context(now, runId);
  const stage = createRecordsExecutiveStage({
    scopes,
    daily: opts.daily ?? false,
    checksOnly: opts.checksOnly ?? false,
    readers: opts.readers,
  });
  const outcome = await runStage(stage, ctx, scopes, { dryRun: false });
  await stage.commitChecks(ctx);
  return { ...outcome, stage, ctx };
}

async function metaOf(scope: string) {
  return bucket.getJson(bucketKeys.stageMeta(EXECUTIVE_STAGE, scope), StageMetaSchema);
}

describe('records-executive', () => {
  it(
    "a full bundle without the President's office leaves the US part as it was",
    async () => {
      const { readers, calls } = await fixtureReaders();
      const index = fixtureHolderIndex();
      const offices = new Map(
        [...index.offices].filter(([, office]) => office.officeTypeId !== 'us-president'),
      );
      const { exitCode, summaries } = await run(DAY_1, 'run-1', ['US'], {
        readers: { ...readers, holders: () => Promise.resolve({ ...index, offices }) },
      });
      expect(exitCode).toBe(0);
      expect(summaries.map((summary) => summary.status)).toEqual(['skipped']);
      expect(calls.orders).toEqual([]);
      expect(await metaOf('US')).toBeNull();
    },
    CASE_MS,
  );

  it(
    '--scope US,NC writes both parts, each with its rows, queues and report',
    async () => {
      const { readers, calls } = await fixtureReaders();
      const { exitCode, summaries, stage, ctx } = await run(DAY_1, 'run-1', ['US', 'NC'], {
        readers,
      });
      expect(exitCode).toBe(0);
      expect(summaries.map((summary) => [summary.state, summary.status])).toEqual([
        ['US', 'done'],
        ['NC', 'done'],
      ]);
      // The dump is read once for the run's states.
      expect(calls.stateActions).toBe(1);
      expect(calls.orders).toEqual([{ signedSince: '2023-01-01' }]);

      const us = await latestExecutiveOutput(ctx, 'US');
      expect(us?.rows.length).toBeGreaterThan(0);
      expect(us?.rows.every((row) => row.office_key === PRESIDENT_OFFICE)).toBe(true);
      expect(new Set(us?.rows.map((row) => row.kind))).toEqual(
        new Set(['executive_order', 'bill_signed']),
      );
      const nc = await latestExecutiveOutput(ctx, 'NC');
      const governor = nc?.rows.find((row) => row.kind === 'bill_signed');
      expect(governor).toMatchObject({
        key: `exec:NC:bill_signed:openstates:${NC_BILL}`,
        office_key: GOVERNOR_NC_OFFICE,
        person_key: GOVERNOR_2,
        measure_key: `openstates:${NC_BILL}`,
      });
      expect(nc?.rows.find((row) => row.kind === 'agreement_287g')).toMatchObject({
        office_key: SHERIFF_DURHAM_OFFICE,
        agreement_model: 'warrant_service_officer',
        source_url: PAGE,
      });
      expect(nc?.report.by_kind).toMatchObject({ bill_signed: 1, agreement_287g: 1 });
      expect([...stage.reports.keys()]).toEqual(['US', 'NC']);
      expect([...stage.polled].sort()).toEqual([
        'federal-register-eo',
        'govinfo-billstatus',
        'ice-287g',
        'openstates-dump',
        'senate-lis-votes',
      ]);
      // The workbook's validators are kept for the daily check.
      expect((await bucket.getJson(EXECUTIVE_CHECKS_KEY, ExecutiveChecksSchema))?.ice).toEqual({
        etag: '"fixture-etag"',
        last_modified: null,
        sha256: FILE_SHA,
      });
    },
    CASE_MS,
  );

  it(
    '--checks-only with unchanged validators writes nothing',
    async () => {
      const first = await fixtureReaders();
      await run(DAY_1, 'run-1', ['US', 'NC'], { readers: first.readers });
      const before = { US: await metaOf('US'), NC: await metaOf('NC') };

      // ICE answers 304 to the stored validators; no Legistar client has the veto key.
      const notModified = await fixtureReaders({
        ice: (_ctx, conditional) => {
          notModified.calls.ice.push(conditional);
          return Promise.resolve({ kind: 'not_modified', pageUrl: PAGE, fileUrl: FILE });
        },
      });
      const checked = await run(DAY_2, 'run-2', ['US', 'NC'], {
        checksOnly: true,
        readers: notModified.readers,
      });
      expect(checked.exitCode).toBe(0);
      expect(checked.summaries.map((summary) => summary.status)).toEqual(['skipped', 'skipped']);
      expect(notModified.calls.ice).toEqual([{ etag: '"fixture-etag"', lastModified: null }]);
      expect(notModified.calls.stateActions).toBe(0);
      expect(notModified.calls.orders).toEqual([]);

      // A workbook served again with the same bytes changes nothing either.
      const same = await fixtureReaders();
      const again = await run(DAY_2, 'run-3', ['NC'], { checksOnly: true, readers: same.readers });
      expect(again.summaries.map((summary) => summary.status)).toEqual(['skipped']);
      expect(await metaOf('US')).toEqual(before.US);
      expect(await metaOf('NC')).toEqual(before.NC);

      // A changed workbook writes the state whose rows it changed, and keeps the governor's.
      const changed = await fixtureReaders({
        ice: () => Promise.resolve(iceOk([{ ...DURHAM, signed: '2025-05-06' }], 'b'.repeat(64))),
      });
      const written = await run(DAY_2, 'run-4', ['NC'], {
        checksOnly: true,
        readers: changed.readers,
      });
      expect(written.summaries.map((summary) => summary.status)).toEqual(['done']);
      const nc = await latestExecutiveOutput(written.ctx, 'NC');
      expect(nc?.rows.find((row) => row.kind === 'agreement_287g')?.action_date).toBe('2025-05-06');
      expect(nc?.rows.some((row) => row.kind === 'bill_signed')).toBe(true);
    },
    CASE_MS,
  );

  it(
    'a refused source keeps the last good part, and a daily run keeps the month’s rows',
    async () => {
      const first = await fixtureReaders();
      const { ctx } = await run(DAY_1, 'run-1', ['US', 'NC'], { readers: first.readers });
      const lastUs = await latestExecutiveOutput(ctx, 'US');
      const lastNc = await latestExecutiveOutput(ctx, 'NC');
      const orders = lastUs?.rows.filter((row) => row.kind === 'executive_order') ?? [];
      expect(orders.length).toBeGreaterThan(0);

      // The Federal Register refuses and ICE's host refuses: their rows of the last part stay,
      // each with the day it was checked on.
      const refused = await fixtureReaders({
        orders: () => Promise.resolve({ status: 'refused' }),
        ice: () => Promise.resolve({ kind: 'refused', url: PAGE, status: 403 }),
      });
      const second = await run(DAY_2, 'run-2', ['US', 'NC'], { readers: refused.readers });
      expect(second.exitCode).toBe(0);
      const us = await latestExecutiveOutput(second.ctx, 'US');
      expect(us?.rows.filter((row) => row.kind === 'executive_order')).toEqual(orders);
      expect(us?.meta.run_id).not.toBe(lastUs?.meta.run_id);
      expect(second.stage.polled.has('federal-register-eo')).toBe(false);
      const nc = await latestExecutiveOutput(second.ctx, 'NC');
      expect(nc?.rows.filter((row) => row.kind === 'agreement_287g')).toEqual(
        lastNc?.rows.filter((row) => row.kind === 'agreement_287g'),
      );
      expect(nc?.report.dropped).toMatchObject({ ice_refused: 1 });

      // A daily run reads no dump and merges by key: the governor's month stays, and the Federal
      // Register is asked only for what was published since the last part.
      const daily = await fixtureReaders();
      const third = await run(DAY_2, 'run-3', ['US', 'NC'], {
        daily: true,
        readers: daily.readers,
      });
      expect(third.exitCode).toBe(0);
      expect(daily.calls.stateActions).toBe(0);
      const lastRun = await latestExecutiveOutput(second.ctx, 'US');
      expect(daily.calls.orders).toEqual([
        dailyWindow(lastRun?.meta.finished_at.slice(0, 10) ?? ''),
      ]);
      const dailyNc = await latestExecutiveOutput(third.ctx, 'NC');
      expect(dailyNc?.rows.filter((row) => row.kind === 'bill_signed')).toEqual(
        nc?.rows.filter((row) => row.kind === 'bill_signed'),
      );
      expect(dailyNc?.rows.filter((row) => row.kind === 'bill_signed')).toHaveLength(1);
      const dailyUs = await latestExecutiveOutput(third.ctx, 'US');
      expect(dailyUs?.rows.filter((row) => row.kind === 'executive_order').length).toBe(
        orders.length,
      );
    },
    CASE_MS,
  );
});
