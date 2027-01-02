// PIPE-records-executive on the storage harness: the stage of `records-executive` over the
// fixture full bundle and the saved source samples, every outside read given as a reader.
import { join } from 'node:path';
import { congressMeasureKey } from '@citizenrun/shared/record';
import { beforeEach, describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import type { LegistarClientsFile } from '../lib/data-files-records.ts';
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
  GOVERNOR_ORDER_FEEDS,
  createRecordsExecutiveStage,
  governorOrdersFrom,
} from './executive.ts';
import type { ExecutiveReaders } from './executive.ts';
import { buildExecutiveOutput } from './executive-holders.ts';
import type { HolderIndex } from './executive-holders.ts';
import { EXECUTIVE_STAGE, latestExecutiveOutput } from './executive-io.ts';
import type { LocalVetoRead } from './executive-local.ts';
import { GOVERNOR_OFFICE_TYPE } from './executive-states.ts';
import type { StateExecutiveRead } from './executive-states.ts';
import { REGULATORY_FEEDS } from './regulatory.ts';
import type { FeedRead, RegulatoryFeed, VerifiedAct } from './regulatory.ts';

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
    whiteHouseFeed: () => Promise.resolve({ status: 'unavailable' }),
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
    governorOrders: () => Promise.resolve([]),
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

/** A made-up governor's order list of North Carolina, read through the governor orders reader. */
const NC_ORDERS_FEED: RegulatoryFeed = {
  id: 'nc-fixture-executive-orders',
  family: 'governor_executive_order',
  state: 'NC',
  officeTypeId: GOVERNOR_OFFICE_TYPE,
  format: 'ny_governor_orders',
  hosts: ['governor.example.test'],
  paged: true,
  pages: () => [],
};

function orderAct(number: string, date: string): VerifiedAct {
  return {
    number,
    identifier: `No. ${number}`,
    docket: null,
    title: `Fixture order ${number}`,
    actionText: 'Executive Order',
    dateText: date,
    date,
    url: `https://governor.example.test/executive-order/no-${number}`,
    documentUrl: null,
    feedId: NC_ORDERS_FEED.id,
    family: 'governor_executive_order',
    state: 'NC',
  };
}

function ordersRead(acts: readonly VerifiedAct[], stop: FeedRead['stop'] = 'done'): FeedRead {
  return { feed: NC_ORDERS_FEED, acts, dropped: {}, pages: 1, stop };
}

/** A Legistar client of the fixture bundle's jurisdictions, with the veto key. */
function vetoClient(client: string, jurisdiction: string): LegistarClientsFile[number] {
  return {
    client,
    jurisdiction,
    body: `legistar:${client}`,
    office_type_ids: ['city-council'],
    action_rules: [{ action_name: 'passed', final: true }],
    from: '2023-01-01',
    executive_actions: {
      veto_status_names: ['Vetoed'],
      veto_action_names: ['Vetoed'],
      verified_on: '2026-12-01',
    },
  };
}

/** A veto reader's answer with no rows: every client given counts as read whole. */
function vetoesRead(
  index: HolderIndex,
  scope: string,
  done: readonly string[],
): { output: ReturnType<typeof buildExecutiveOutput>; read: LocalVetoRead } {
  return {
    output: buildExecutiveOutput(index, { scope, drafts: [], checkedAt: DAY_1 }),
    read: {
      drafts: [],
      dropped: {},
      done,
      failed: [],
      waiting: [],
      noMayorOffice: [],
      severalMayorOffices: [],
      unplaced: [],
      requests: 0,
      stop: 'done',
    },
  };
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
      expect(calls.orders).toEqual([{ signedSince: '2017-01-01' }]);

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
  it(
    "a governor's order list is read whole in a full run, then for the lookback in a checks run that keeps the other orders",
    async () => {
      // Only the governors' feeds are read by this stage; the other families have no kind here.
      expect(GOVERNOR_ORDER_FEEDS.length).toBeGreaterThanOrEqual(25);
      expect(GOVERNOR_ORDER_FEEDS.every((feed) => feed.family === 'governor_executive_order')).toBe(
        true,
      );
      expect(GOVERNOR_ORDER_FEEDS.map((feed) => feed.id)).toContain('ny-governor-executive-orders');
      expect(REGULATORY_FEEDS.filter((feed) => !GOVERNOR_ORDER_FEEDS.includes(feed)).length).toBe(
        3,
      );
      const froms: string[] = [];
      const reader =
        (reads: FeedRead[]): ExecutiveReaders['governorOrders'] =>
        (_ctx, scope, from) => {
          froms.push(`${scope} ${from}`);
          return Promise.resolve(scope === 'NC' ? reads : []);
        };
      const first = await fixtureReaders({
        governorOrders: reader([
          ordersRead([orderAct('1', '2025-02-01'), orderAct('2', '2025-03-01')]),
        ]),
      });
      const full = await run(DAY_1, 'run-1', ['NC'], { readers: first.readers });
      expect(full.exitCode).toBe(0);
      expect(froms).toEqual(['NC 2018-01-01']);
      expect(full.stage.polled.has(NC_ORDERS_FEED.id)).toBe(true);
      const nc = await latestExecutiveOutput(full.ctx, 'NC');
      const orders = nc?.rows.filter((row) => row.kind === 'executive_order') ?? [];
      expect(orders.map((row) => [row.key, row.office_key, row.person_key])).toEqual([
        ['exec:NC:executive_order:1', GOVERNOR_NC_OFFICE, GOVERNOR_2],
        ['exec:NC:executive_order:2', GOVERNOR_NC_OFFICE, GOVERNOR_2],
      ]);
      expect(nc?.rows.some((row) => row.kind === 'bill_signed')).toBe(true);

      // The next day's checks: ICE's workbook is unchanged, and the list gives one new order in
      // the lookback before the last part's day. The part is written with all three orders.
      froms.length = 0;
      const second = await fixtureReaders({
        governorOrders: reader([ordersRead([orderAct('3', '2026-12-12')])]),
      });
      const checked = await run(DAY_2, 'run-2', ['NC'], {
        checksOnly: true,
        readers: second.readers,
      });
      // The lookback ends on the day the last part was written.
      const lastDay = Date.parse(`${nc?.meta.finished_at.slice(0, 10) ?? ''}T00:00:00.000Z`);
      expect(froms).toEqual([
        `NC ${new Date(lastDay - 31 * 86_400_000).toISOString().slice(0, 10)}`,
      ]);
      expect(governorOrdersFrom('checks', nc ?? null)).toBe(froms[0]?.slice(3));
      expect(governorOrdersFrom('full', nc ?? null)).toBe('2018-01-01');
      expect(governorOrdersFrom('daily', null)).toBe('2018-01-01');
      expect(
        governorOrdersFrom('daily', { meta: { finished_at: '2018-01-20T00:00:00.000Z' } }),
      ).toBe('2018-01-01');
      expect(checked.summaries.map((summary) => summary.status)).toEqual(['done']);
      const after = await latestExecutiveOutput(checked.ctx, 'NC');
      expect(
        after?.rows.filter((row) => row.kind === 'executive_order').map((row) => row.key),
      ).toEqual([
        'exec:NC:executive_order:1',
        'exec:NC:executive_order:2',
        'exec:NC:executive_order:3',
      ]);
      expect(after?.rows.filter((row) => row.kind === 'bill_signed')).toEqual(
        nc?.rows.filter((row) => row.kind === 'bill_signed'),
      );

      // The same order again changes nothing: the checks run writes no part.
      const same = await fixtureReaders({
        governorOrders: reader([ordersRead([orderAct('3', '2026-12-12')])]),
      });
      const again = await run(DAY_2, 'run-3', ['NC'], { checksOnly: true, readers: same.readers });
      expect(again.summaries.map((summary) => summary.status)).toEqual(['skipped']);

      // A full run whose read stopped keeps every order of the last part.
      const refused = await fixtureReaders({
        governorOrders: reader([ordersRead([], 'host_refused')]),
      });
      const stopped = await run(DAY_2, 'run-4', ['NC'], { readers: refused.readers });
      expect(stopped.stage.polled.has(NC_ORDERS_FEED.id)).toBe(false);
      const kept = await latestExecutiveOutput(stopped.ctx, 'NC');
      expect(kept?.rows.filter((row) => row.kind === 'executive_order').length).toBe(3);

      // A full run whose read was whole keeps only what the list still gives.
      const whole = await fixtureReaders({
        governorOrders: reader([ordersRead([orderAct('2', '2025-03-01')])]),
      });
      const rebuilt = await run(DAY_2, 'run-5', ['NC'], { readers: whole.readers });
      const last = await latestExecutiveOutput(rebuilt.ctx, 'NC');
      expect(
        last?.rows.filter((row) => row.kind === 'executive_order').map((row) => row.key),
      ).toEqual(['exec:NC:executive_order:2']);
    },
    CASE_MS,
  );

  it(
    "a client whose jurisdiction has no mayor office is read again at its county's executive office",
    async () => {
      // Durham County gains a county executive office, which a checks run places its client at.
      const base = fixtureHolderIndex();
      const durhamSheriff = base.offices.get(SHERIFF_DURHAM_OFFICE);
      if (durhamSheriff === undefined) throw new Error('the fixture has no Durham County sheriff');
      const offices = new Map(base.offices);
      offices.set('durham-county-executive', {
        ...durhamSheriff,
        officeTypeId: 'county-executive',
      });
      const index: HolderIndex = { ...base, offices };
      const city = vetoClient('durham-fixture', 'census:990003');
      const county = vetoClient('durham-county-fixture', 'census:990004');
      const got = { mayors: [] as string[][], counties: [] as string[][], changed: [] as string[] };
      const readers = (await fixtureReaders()).readers;
      const vetoReaders: Partial<ExecutiveReaders> = {
        ...readers,
        holders: () => Promise.resolve(index),
        legistarClients: () => [city, county],
        localVetoes: (_ctx, input) => {
          got.mayors.push(input.clients.map((entry) => entry.client));
          return Promise.resolve(vetoesRead(index, input.scope, [city.client]));
        },
        countyVetoes: (_ctx, input) => {
          got.counties.push(input.clients.map((entry) => entry.client));
          return Promise.resolve(vetoesRead(index, input.scope, [county.client]));
        },
        legistarChanged: (_ctx, client) => {
          got.changed.push(client);
          return Promise.resolve(true);
        },
      };
      const full = await run(DAY_1, 'run-1', ['NC'], { readers: vetoReaders });
      expect(full.exitCode).toBe(0);
      expect(got.mayors).toEqual([[city.client, county.client]]);
      expect(got.counties).toEqual([[county.client]]);
      expect(full.stage.polled.has('legistar')).toBe(true);
      const stored = await bucket.getJson(EXECUTIVE_CHECKS_KEY, ExecutiveChecksSchema);
      expect(Object.keys(stored?.legistar ?? {}).sort()).toEqual([county.client, city.client]);

      // A checks run asks both clients whether their veto matters changed.
      await run(DAY_2, 'run-2', ['NC'], { checksOnly: true, readers: vetoReaders });
      expect([...got.changed].sort()).toEqual([county.client, city.client]);
    },
    CASE_MS,
  );

  it(
    'skips previously checked Senate tie votes on subsequent runs and preserves held tie rows',
    async () => {
      const requested: string[][] = [];
      const first = await fixtureReaders({
        senateTallies: () =>
          Promise.resolve([
            { key: 'senate:119:1:10', yeas: 50, nays: 50 },
            { key: 'senate:119:1:11', yeas: 50, nays: 50 },
          ]),
        tieBreakers: (_ctx, keys) => {
          requested.push([...keys]);
          return Promise.resolve({
            status: 'ok',
            tieBreakers: keys.includes('senate:119:1:10')
              ? [
                  {
                    congress: 119,
                    session: 1,
                    voteNumber: 10,
                    voteDate: '2025-02-01',
                    question: 'On the Nomination',
                    questionText: 'Confirmation of Nominee',
                    byWhom: 'Vice President of the United States',
                    vote: 'Yea',
                  },
                ]
              : [],
            unavailable: 0,
          });
        },
      });
      const r1 = await run(DAY_1, 'run-ties-1', ['US'], { readers: first.readers });
      expect(r1.exitCode).toBe(0);
      expect(requested).toEqual([['senate:119:1:11', 'senate:119:1:10']]);
      const stored = await bucket.getJson(EXECUTIVE_CHECKS_KEY, ExecutiveChecksSchema);
      expect(stored?.checked_ties).toEqual(['senate:119:1:11']);
      const us1 = await latestExecutiveOutput(r1.ctx, 'US');
      expect(us1?.rows.filter((row) => row.kind === 'tie_breaking_vote')).toHaveLength(1);

      // Second run with the same two ties plus one new tie asks only for the new tie and keeps the old row.
      const second = await fixtureReaders({
        senateTallies: () =>
          Promise.resolve([
            { key: 'senate:119:1:10', yeas: 50, nays: 50 },
            { key: 'senate:119:1:11', yeas: 50, nays: 50 },
            { key: 'senate:119:1:12', yeas: 50, nays: 50 },
          ]),
        tieBreakers: (_ctx, keys) => {
          requested.push([...keys]);
          return Promise.resolve({ status: 'ok', tieBreakers: [], unavailable: 0 });
        },
      });
      const r2 = await run(DAY_2, 'run-ties-2', ['US'], { readers: second.readers });
      expect(r2.exitCode).toBe(0);
      expect(requested).toEqual([['senate:119:1:11', 'senate:119:1:10'], ['senate:119:1:12']]);
      const us2 = await latestExecutiveOutput(r2.ctx, 'US');
      expect(us2?.rows.filter((row) => row.kind === 'tie_breaking_vote')).toHaveLength(1);
    },
    CASE_MS,
  );

  it(
    'merges daily state executive bill actions and joins pending White House orders once Federal Register prints them',
    async () => {
      const first = await fixtureReaders();
      await run(DAY_1, 'run-seed', ['US', 'NC'], { readers: first.readers });

      const pendingOrder = {
        postId: '59320',
        kind: 'executive_order' as const,
        title: 'PROTECTING AMERICAN INFRASTRUCTURE',
        url: 'https://www.whitehouse.gov/presidential-actions/2026/12/protecting-american-infrastructure/',
        publishedAt: '2026-12-14T02:00:00.000Z',
        publishedDate: '2026-12-13',
        signingDate: '2026-12-13',
        categories: ['Presidential Actions', 'Executive Orders'],
        text: 'THE WHITE HOUSE, December 13, 2026.',
      };

      const dailyBillId = 'ocd-bill/00000000-0000-4000-8000-00000000b777';
      const dailyRun1 = await fixtureReaders({
        orders: () =>
          Promise.resolve({
            status: 'ok',
            orders: [],
            skipped: { no_order_number: 0, no_signing_date: 0, no_document_type: 0, bad_row: 0 },
            pages: 1,
          }),
        whiteHouseFeed: () => Promise.resolve({ status: 'ok', actions: [pendingOrder] }),
        dailyStateActions: (_ctx, scope) =>
          Promise.resolve(
            scope === 'NC'
              ? {
                  bills: new Map([
                    [
                      dailyBillId,
                      {
                        identifier: 'HB 777',
                        title: 'Daily Post-Session Veto Act',
                        sourceUrl: 'https://www.ncleg.gov/BillLookUp/2026/H777',
                      },
                    ],
                  ]),
                  actions: [
                    {
                      billId: dailyBillId,
                      description: 'Vetoed by Governor',
                      date: '2026-06-15',
                      classification: ['executive-veto'],
                      order: 10,
                    },
                  ],
                }
              : null,
          ),
      });

      const r1 = await run(DAY_2, 'run-daily-1', ['US', 'NC'], {
        daily: true,
        readers: dailyRun1.readers,
      });
      expect(r1.exitCode).toBe(0);

      // NC now holds BOTH the carried monthly bill_signed and the new daily bill_vetoed!
      const nc = await latestExecutiveOutput(r1.ctx, 'NC');
      expect(nc?.rows.some((r) => r.kind === 'bill_signed')).toBe(true);
      expect(
        nc?.rows.find((r) => r.key === `exec:NC:bill_vetoed:openstates:${dailyBillId}`),
      ).toMatchObject({
        kind: 'bill_vetoed',
        action_date: '2026-06-15',
        person_key: GOVERNOR_2,
      });

      // US holds the pending White House order before Federal Register publication.
      const usBefore = await latestExecutiveOutput(r1.ctx, 'US');
      expect(usBefore?.rows.some((r) => r.key === 'exec:US:executive_order:wh-59320')).toBe(true);

      // Next daily run: Federal Register prints the order (signed 1 day earlier, Title Case).
      // The pending wh-59320 row MUST be replaced cleanly with exec:US:executive_order:14499.
      const dailyRun2 = await fixtureReaders({
        orders: () =>
          Promise.resolve({
            status: 'ok',
            orders: [
              {
                documentNumber: '2026-29999',
                orderNumber: '14499',
                documentType: 'Executive Order',
                title: 'Protecting American Infrastructure',
                signingDate: '2026-12-12',
                publicationDate: '2026-12-18',
                presidentName: 'Briar T. Fixture',
                htmlUrl:
                  'https://www.federalregister.gov/documents/2026/12/18/2026-29999/protecting-american-infrastructure',
                rawTextUrl: null,
                citation: '91 FR 61000',
              },
            ],
            skipped: { no_order_number: 0, no_signing_date: 0, no_document_type: 0, bad_row: 0 },
            pages: 1,
          }),
        whiteHouseFeed: () => Promise.resolve({ status: 'ok', actions: [pendingOrder] }),
      });

      const r2 = await run('2026-12-18T12:00:00.000Z', 'run-daily-2', ['US'], {
        daily: true,
        readers: dailyRun2.readers,
      });
      expect(r2.exitCode).toBe(0);
      const usAfter = await latestExecutiveOutput(r2.ctx, 'US');
      expect(usAfter?.rows.some((r) => r.key === 'exec:US:executive_order:wh-59320')).toBe(false);
      expect(usAfter?.rows.some((r) => r.key === 'exec:US:executive_order:14499')).toBe(true);
    },
    CASE_MS,
  );
});
