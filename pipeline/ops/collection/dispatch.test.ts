import { describe, expect, it } from 'vitest';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { rankUnits } from '../office-scan.ts';
import { bit, prepare } from './engine.ts';
import type { Observation } from './feedback.ts';
import { buildLedger, officeSteps, publishLedger } from './office-ledger.ts';
import { discoveryUnits } from './discovery.ts';
import {
  DispatchSchema,
  allocateDispatchBudget,
  dispatchDemands,
  dispatchFor,
  dispatchHealth,
  dispatchKey,
  orderWorkBySchedule,
  summarizeBudgetedDispatch,
} from './dispatch.ts';
import type { DispatchDemand } from './dispatch.ts';
import { OrderSchema } from './work-order.ts';
import type { Work } from './work-order.ts';

const version = '20261221T014337Z-full',
  day = '2026-12-21';
function office(unit: string, due: string | null = null): Observation {
  return {
    unit,
    due,
    hits: bit('nonPlaceholder'),
    type: 'city-council',
    district: null,
    page: false,
  };
}
function sample(offices: Map<string, Observation>) {
  const { plan } = prepare({
    state: 'IA',
    version,
    day,
    offices,
    access: [],
    receipts: [],
    pending: 0,
    previous: null,
  });
  plan.actions = [];
  return plan;
}

describe('complete office routing', () => {
  it('matches the expanded office instructions without the sample and carries missed deadlines', async () => {
    const offices = new Map([
      ['west-seat', office('census:100000', '2026-12-28')],
      ['east-seat', office('census:100000', '2026-12-27')],
      ['other-seat', office('census:100001')],
    ]);
    const plan = sample(offices);
    const first = buildLedger(plan, offices, null);
    const later = buildLedger({ ...plan, day: '2027-04-30' }, offices, first.book);
    DispatchSchema.parse(later.dispatch);
    const steps = later.book.offices
      .flatMap((row) => officeSteps(later.book, row))
      .filter((s) => s.checkOn !== null);
    const rows = later.dispatch.routes.flatMap((route) => route.fields);
    expect(rows.reduce((n, r) => n + r.scheduled, 0)).toBe(steps.length);
    expect(rows.reduce((n, r) => n + r.due, 0)).toBe(later.refresh.due);
    expect(rows.reduce((n, r) => n + r.overdue, 0)).toBe(later.refresh.scheduled);
    expect(rows.reduce((n, r) => n + r.applicability, 0)).toBe(
      steps.filter((s) => s.status === 'check-applicability').length,
    );
    expect(rows.find((r) => r.field === 'nearBasics')?.scheduled).toBe(2);
    expect(later.order.find((w) => w.lane === 'crawl')?.outstanding).toBe(day);
    expect(first.order.find((w) => w.lane === 'local')?.deadlines).toEqual([
      '2026-12-27',
      '2026-12-28',
    ]);
    expect(later.roster.size).toBe(2);
    expect(later.body.size).toBe(2);
    const bucket = createMemoryBucket();
    await publishLedger(bucket, plan, offices);
    expect(await bucket.getJson(dispatchKey('IA'), DispatchSchema)).toEqual(first.dispatch);
  });
  it('counts a shared reader once per unit and apportions each deficit across first choices', () => {
    const o = office('census:100000', day);
    const offices = new Map(
      Array.from({ length: 20 }, (_, i) => ['seat-' + String(i), o] as const),
    );
    const plan = sample(offices);
    const queue = dispatchFor(plan);
    for (let i = 0; i < 20; i++)
      queue.note(
        o,
        'sourcedRoster',
        i < 5 ? 'roster-page' : 'state-directory',
        i === 0 ? '2026-11-21' : day,
        false,
        true,
        i === 0,
      );
    queue.note(o, 'withHolder', 'state-directory', '2026-12-22', false, true, false);
    const { dispatch, order } = queue.finish(20);
    DispatchSchema.parse(dispatch);
    expect(dispatch.routes.map((r) => r.unitsDue)).toEqual([1, 1]);
    expect(order[1]).toMatchObject({ gap: 4.75, loss: 1, outstanding: '2026-11-21' });
    expect(order[0]?.gap).toBeCloseTo(15.2);
    expect(order[0]?.deadlines).toEqual([day]);
    expect(order[0]?.outstanding).toEqual(day);
    expect(
      DispatchSchema.safeParse({ ...dispatch, routes: [...dispatch.routes, ...dispatch.routes] })
        .success,
    ).toBe(false);
    const route = dispatch.routes[0];
    if (!route) throw Error('No reader');
    expect(
      DispatchSchema.safeParse({ ...dispatch, routes: [{ ...route, unitsDue: 21 }] }).success,
    ).toBe(false);
    expect(
      DispatchSchema.safeParse({ ...dispatch, routes: [{ ...route, lane: 'pipeline-base' }] })
        .success,
    ).toBe(false);
    expect(() => dispatchKey('../')).toThrow();
  });
  it('orders only eligible units, preserving imminent closes and losses before oldest checks', () => {
    const rows = ['census:100001', 'census:100002', 'census:100003', 'census:100004'].map(
      (unit, i) => ({
        unit,
        closing: i === 3 ? day : null,
        missing: 5 - i,
        page: true,
      }),
    );
    const earlier = new Map([
      ['census:100002', '2026-10-21'],
      ['census:100003', '2026-11-12'],
      ['unrelated', '2026-01-21'],
    ]);
    expect(rankUnits(rows, new Map(), new Map([['census:100001', null]]), earlier)).toEqual([
      'census:100004',
      'census:100001',
      'census:100002',
      'census:100003',
    ]);
    const offices = new Map(rows.map((row) => [row.unit, office(row.unit, row.closing)]));
    expect(discoveryUnits(offices, new Map([['census:100001', 10]]), earlier)).toEqual([
      'census:100004',
      'census:100002',
      'census:100003',
      'census:100001',
    ]);
  });

  it('reports no-reader backlogs and starved overdue routes via dispatchHealth (ENG-07)', () => {
    const plan = sample(new Map([['office-a', office('census:100001', day)]]));
    const queue = dispatchFor(plan);
    const o = { unit: 'census:100001', type: 'city-council', due: day };
    queue.note(o, 'sourcedRoster', 'roster-page', '2026-11-21', false, true, true);
    queue.note(o, 'pay', 'unassigned-method', '2026-12-01', false, true, false);
    queue.note(o, 'contact', 'body-page', day, false, true, false);
    const { dispatch } = queue.finish(10);
    const health = dispatchHealth(dispatch, { staleDays: 14 });
    expect(health.noReaderDue).toBe(1);
    expect(health.noReaderOverdue).toBe(1);
    expect(health.oldestMissed).toBe('2026-11-21');
    expect(health.starvedRoutes.map((r) => [r.method, r.ageDays])).toEqual([
      ['roster-page', 30],
      ['unassigned-method', 20],
    ]);
    expect(health.byLane['source-review']).toMatchObject({
      due: 1,
      overdue: 1,
      oldest: '2026-12-01',
    });
  });

  it('prevents a high-volume lane from starving overdue local or party routes across consecutive capped runs (ENG-07)', () => {
    let remaining: DispatchDemand[] = [
      {
        state: 'TX',
        lane: 'pipeline-crawl',
        method: 'body-page',
        field: 'sourcedRoster',
        scope: 'state',
        due: 200,
        overdue: 20,
        unitsDue: 200,
        oldest: '2026-12-20',
        loss: 50,
      },
      {
        state: 'IA',
        lane: 'pipeline-local',
        method: 'state-directory',
        field: 'sourcedRoster',
        scope: 'local',
        due: 4,
        overdue: 4,
        unitsDue: 4,
        oldest: '2026-11-10',
      },
      {
        state: 'OH',
        lane: 'pipeline-local',
        method: 'state-directory',
        field: 'sourcedRoster',
        scope: 'party',
        due: 3,
        overdue: 3,
        unitsDue: 3,
        oldest: '2026-11-12',
      },
    ];

    const completedLocal: number[] = [];
    const completedParty: number[] = [];
    const completedCrawl: number[] = [];
    for (let run = 0; run < 3; run++) {
      const batch = allocateDispatchBudget(remaining, { day, budget: 10, staleDays: 14 });
      expect(batch.allocatedTotal).toBe(10);
      expect(batch.reservedUsed).toBeGreaterThanOrEqual(1);
      const localAlloc =
        batch.items.find((i) => i.scope === 'local' && i.state === 'IA')?.allocated ?? 0;
      const partyAlloc =
        batch.items.find((i) => i.scope === 'party' && i.state === 'OH')?.allocated ?? 0;
      const crawlAlloc = batch.items.find((i) => i.lane === 'pipeline-crawl')?.allocated ?? 0;
      completedLocal.push(localAlloc);
      completedParty.push(partyAlloc);
      completedCrawl.push(crawlAlloc);
      // Crawl can never consume 100% of a capped run while local/party routes are overdue.
      if (remaining.some((r) => r.scope === 'local' || r.scope === 'party')) {
        expect(crawlAlloc).toBeLessThan(10);
      }
      remaining = [...batch.deferred];
    }

    // Both overdue local (4) and party (3) routes fully drained within 3 capped runs despite huge crawl volume.
    expect(completedLocal.reduce((a, b) => a + b, 0)).toBe(4);
    expect(completedParty.reduce((a, b) => a + b, 0)).toBe(3);
    expect(completedLocal[0]).toBeGreaterThanOrEqual(1);
    expect(completedParty[0]).toBeGreaterThanOrEqual(1);
    expect(completedCrawl.reduce((a, b) => a + b, 0)).toBe(23);
    expect(remaining.some((r) => r.scope === 'local' || r.scope === 'party')).toBe(false);
  });

  it('coalesces duplicate demands, excludes source-review and blocked methods, and stays deterministic', () => {
    const plan = sample(new Map([['office-a', office('census:100001', day)]]));
    const queue = dispatchFor(plan);
    const o = { unit: 'census:100001', type: 'city-council', due: day };
    queue.note(o, 'sourcedRoster', 'roster-page', '2026-11-21', false, true, true);
    queue.note(o, 'pay', 'unassigned-method', '2026-11-01', false, true, false);
    queue.note(o, 'contact', 'body-page', day, false, true, false);
    const { dispatch } = queue.finish(10);

    const extracted = dispatchDemands([dispatch, dispatch]);
    expect(extracted.some((d) => d.lane === 'source-review')).toBe(false);
    expect(extracted.find((d) => d.method === 'roster-page')?.unitsDue).toBe(2);

    const first = allocateDispatchBudget(extracted, {
      day,
      budget: 5,
      blockedMethods: new Set(['body-page']),
    });
    const second = allocateDispatchBudget([...extracted].reverse(), {
      day,
      budget: 5,
      blockedMethods: new Set(['body-page']),
    });
    expect(first).toEqual(second);
    expect(first.items.map((i) => [i.method, i.allocated, i.reason])).toEqual([
      ['roster-page', 2, 'starved-oldest'],
    ]);
    expect(first.items.some((i) => i.method === 'body-page')).toBe(false);
    expect(first.deferred).toEqual([]);
  });

  it('summarizes starvation-protection metrics and reorders order.json rows without altering schema (ENG-07)', () => {
    const schedule = allocateDispatchBudget(
      [
        {
          state: 'TX',
          lane: 'pipeline-crawl',
          method: 'body-page',
          field: 'sourcedRoster',
          scope: 'state',
          due: 50,
          overdue: 10,
          unitsDue: 50,
          oldest: '2026-12-20',
          loss: 10,
        },
        {
          state: 'IA',
          lane: 'pipeline-local',
          method: 'state-directory',
          field: 'sourcedRoster',
          scope: 'local',
          due: 3,
          overdue: 3,
          unitsDue: 3,
          oldest: '2026-11-10',
        },
        {
          state: 'OH',
          lane: 'pipeline-local',
          method: 'state-directory',
          field: 'sourcedRoster',
          scope: 'party',
          due: 2,
          overdue: 2,
          unitsDue: 2,
          oldest: '2026-12-15',
        },
      ],
      { day, budget: 10, staleDays: 14 },
    );

    const metrics = summarizeBudgetedDispatch(schedule);
    expect(metrics).toMatchObject({
      budget: 10,
      allocatedTotal: 10,
      starvedAllocated: 2,
      protectedAllocated: 3,
      deferredDemands: 3,
    });
    expect(metrics.deferredUnits).toBe(45);

    const rows: Work[] = [
      { state: 'TX', lane: 'crawl', deadlines: [], loss: 10, gap: 50, outstanding: '2026-12-20' },
      { state: 'OH', lane: 'local', deadlines: [], loss: 0, gap: 2, outstanding: '2026-12-15' },
      { state: 'IA', lane: 'local', deadlines: [], loss: 0, gap: 3, outstanding: '2026-11-10' },
      { state: 'WA', lane: 'crawl', deadlines: [], loss: 0, gap: 1, outstanding: null },
    ];
    const reordered = orderWorkBySchedule(rows, schedule);
    expect(reordered.map((r) => `${r.state}:${r.lane}`)).toEqual([
      'IA:local',
      'OH:local',
      'TX:crawl',
      'WA:crawl',
    ]);
    expect(OrderSchema.safeParse({ version, day, rows: reordered }).success).toBe(true);
  });

  it('boosts untried newly-discovered official routes and bounded parser-recovery probes while preserving starvation floors and demotion cooldowns', () => {
    const demands: DispatchDemand[] = [
      // Steady-state verified re-crawls (older check date, huge backlog, zero untried).
      {
        state: 'TX',
        lane: 'pipeline-crawl',
        method: 'body-page',
        field: 'sourcedRoster',
        scope: 'state',
        due: 500,
        overdue: 500,
        unitsDue: 500,
        oldest: '2026-12-19',
      },
      // Starved protected local route (must STILL win Pass 1 starvation protection!).
      {
        state: 'IA',
        lane: 'pipeline-local',
        method: 'state-directory',
        field: 'sourcedRoster',
        scope: 'local',
        due: 2,
        overdue: 2,
        unitsDue: 2,
        oldest: '2026-11-10',
      },
      // Newly seeded official URLs (e.g., ny-its-locality-websites: zero prior attempts, dated today).
      {
        state: 'NY',
        lane: 'pipeline-crawl',
        method: 'body-page',
        field: 'sourcedRoster',
        scope: 'state',
        due: 1418,
        overdue: 0,
        unitsDue: 1418,
        oldest: day,
        untriedUnits: 1418,
      },
      // Parser-upgraded zero-yield recovery candidate across two fields (bounded per (state, method)!).
      {
        state: 'CA',
        lane: 'pipeline-crawl',
        method: 'roster-page',
        field: 'sourcedRoster',
        scope: 'state',
        due: 40,
        overdue: 10,
        unitsDue: 40,
        oldest: '2026-12-18',
        recoveryProbeUnits: 3,
      },
      {
        state: 'CA',
        lane: 'pipeline-crawl',
        method: 'roster-page',
        field: 'contact',
        scope: 'state',
        due: 40,
        overdue: 10,
        unitsDue: 40,
        oldest: '2026-12-18',
        recoveryProbeUnits: 3,
      },
      // Actively demoted cohort still in cooldown: must NOT receive parser-recovery probe!
      {
        state: 'FL',
        lane: 'pipeline-crawl',
        method: 'body-page',
        field: 'sourcedRoster',
        scope: 'state',
        due: 25,
        overdue: 5,
        unitsDue: 25,
        oldest: '2026-12-18',
        recoveryProbeUnits: 3,
      },
    ];

    const schedule = allocateDispatchBudget(demands, {
      day,
      budget: 20,
      staleDays: 14,
      maxRecoveryProbePerRoute: 2,
      coolingDownMethods: new Set(['FL|body-page']),
    });
    const metrics = summarizeBudgetedDispatch(schedule);

    expect(schedule.allocatedTotal).toBe(20);
    // Pass 1 starvation/protected floor preserved for IA.
    expect(schedule.items.find((i) => i.state === 'IA')).toMatchObject({
      allocated: 2,
      reason: 'starved-oldest',
    });
    // NY untried official URLs receive boosted allocation ahead of TX steady-state re-crawls.
    const ny = schedule.items.find((i) => i.state === 'NY');
    expect(ny?.reason).toBe('untried-discovery');
    expect(ny?.allocated).toBeGreaterThanOrEqual(5);
    expect(metrics.untriedAllocated).toBeGreaterThanOrEqual(5);
    // CA recovery probe is strictly bounded to 2 units across both fields of (CA, roster-page).
    expect(metrics.recoveryProbeAllocated).toBe(2);
    expect(schedule.items.some((i) => i.state === 'CA' && i.reason === 'parser-recovery')).toBe(
      true,
    );
    // FL is in coolingDownMethods: zero parser-recovery probe and deprioritized behind healthy backlog!
    expect(schedule.items.some((i) => i.state === 'FL' && i.reason === 'parser-recovery')).toBe(
      false,
    );
    expect(schedule.items.some((i) => i.state === 'FL')).toBe(false);

    // Deterministic regardless of demand input order.
    expect(
      allocateDispatchBudget([...demands].reverse(), {
        day,
        budget: 20,
        staleDays: 14,
        maxRecoveryProbePerRoute: 2,
        coolingDownMethods: new Set(['FL|body-page']),
      }),
    ).toEqual(schedule);

    // OrderSchema compatibility preserved, ordering starved/underserved -> untried-discovery -> parser-recovery -> steady-state.
    const workRows: Work[] = [
      { state: 'TX', lane: 'crawl', deadlines: [], loss: 0, gap: 500, outstanding: '2026-12-19' },
      { state: 'FL', lane: 'crawl', deadlines: [], loss: 0, gap: 25, outstanding: '2026-12-18' },
      { state: 'CA', lane: 'crawl', deadlines: [], loss: 0, gap: 40, outstanding: '2026-12-18' },
      { state: 'NY', lane: 'crawl', deadlines: [], loss: 0, gap: 1418, outstanding: day },
      { state: 'IA', lane: 'local', deadlines: [], loss: 0, gap: 2, outstanding: '2026-11-10' },
    ];
    const reordered = orderWorkBySchedule(workRows, schedule);
    expect(reordered[0]?.state).toBe('IA');
    expect(reordered.findIndex((r) => r.state === 'NY')).toBeLessThan(
      reordered.findIndex((r) => r.state === 'TX'),
    );
    expect(reordered.findIndex((r) => r.state === 'CA')).toBeLessThan(
      reordered.findIndex((r) => r.state === 'TX'),
    );
    expect(reordered.at(-1)?.state).toBe('FL');
    expect(OrderSchema.safeParse({ version, day, rows: reordered }).success).toBe(true);
  });

  it('blocks cooling-down demoted methods from Pass 1/2/3 budget and throttles repair_needed steady re-crawls while still boosting untried units', () => {
    const demands: DispatchDemand[] = [
      // Starved protected local demoted cohort in cooldown (e.g. LA roster-page): must get ZERO budget!
      {
        state: 'LA',
        lane: 'pipeline-local',
        method: 'roster-page',
        field: 'sourcedRoster',
        scope: 'local',
        due: 30,
        overdue: 30,
        unitsDue: 30,
        oldest: '2026-10-01',
      },
      // Starved repair_needed (yield_drop) cohort with both steady-state backlog and untried fresh .gov units.
      {
        state: 'IL',
        lane: 'pipeline-crawl',
        method: 'body-page',
        field: 'sourcedRoster',
        scope: 'state',
        due: 40,
        overdue: 20,
        unitsDue: 40,
        oldest: '2026-11-01',
        untriedUnits: 6,
      },
      // Healthy high-yield state-directory route waiting for budget.
      {
        state: 'WI',
        lane: 'pipeline-local',
        method: 'state-directory',
        field: 'sourcedRoster',
        scope: 'local',
        due: 10,
        overdue: 4,
        unitsDue: 10,
        oldest: '2026-12-10',
      },
      // Healthy untried body-page cohort in fresh state.
      {
        state: 'PA',
        lane: 'pipeline-crawl',
        method: 'body-page',
        field: 'sourcedRoster',
        scope: 'state',
        due: 15,
        overdue: 0,
        unitsDue: 15,
        oldest: day,
        untriedUnits: 15,
      },
    ];

    const schedule = allocateDispatchBudget(demands, {
      day,
      budget: 25,
      staleDays: 14,
      coolingDownMethods: new Set(['LA|roster-page']),
      repairNeededMethods: new Set(['IL|body-page']),
      maxRepairNeededPerRoute: 3,
    });
    const metrics = summarizeBudgetedDispatch(schedule);

    // LA|roster-page receives 0 budget even though it is oldest, overdue, and in a protected lane!
    expect(schedule.items.some((i) => i.state === 'LA')).toBe(false);
    expect(schedule.coolingDownDeferredUnits).toBe(30);
    expect(metrics.coolingDownDeferredUnits).toBe(30);

    // Healthy WI state-directory and PA untried units absorb redirected capacity.
    expect(schedule.items.find((i) => i.state === 'WI')?.allocated).toBeGreaterThanOrEqual(8);
    expect(schedule.items.find((i) => i.state === 'PA')?.allocated).toBeGreaterThanOrEqual(10);

    // IL|body-page (repair_needed) still gets its untried fresh units boosted, plus at most 3 steady-state units.
    const il = schedule.items.find((i) => i.state === 'IL');
    expect(il).toBeDefined();
    expect(il?.allocated).toBeLessThanOrEqual(9);
    expect(schedule.allocatedTotal).toBe(25);
  });
});
