import { describe, expect, it } from 'vitest';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  NOW,
  expected,
  jobRecords,
  keyOf,
  minutesAfter,
  planInput,
} from './__fixtures__/zz-replay.ts';
import { executePlan } from './executor.ts';
import type { Dispatcher, ExecuteOptions } from './executor.ts';
import { foldLedger, stopIdOf } from './ledger.ts';
import type { LedgerEvent, StopEvent } from './ledger.ts';
import type { PartitionId } from './operation.ts';
import { operationIdOf } from './operation.ts';
import { planWork } from './plan.ts';
import type { PlanInput, ProposedDispatch, ReplayPlan } from './plan.ts';
import type { ShadowRecord } from './shadow.ts';
import { readEvents, replayKeys, writeEvent } from './store.ts';

const LATER = minutesAfter(NOW, 5);

function parity(partitions: PartitionId[], at = '2027-01-04T15:00:00.000Z'): ShadowRecord[] {
  const shadow = (cycle: 'normal' | 'interruption', minutes: number, id: string): ShadowRecord => ({
    version: 1,
    plan: `rp-20270104T150000Z-${id}`,
    as_of: minutesAfter(at, minutes),
    cycle,
    states: ['WA'],
    partitions,
    checks: {
      every_disposed: true,
      no_duplicate_writes: true,
      no_missed_live: true,
      no_unauthorized_dispatch: true,
      no_unexplained_loss: true,
      resumed_same: true,
    },
    writes: { written: 2, unchanged: 0 },
    passed: true,
  });
  return [
    shadow('normal', 0, '00000000000a'),
    shadow('normal', 60, '00000000000b'),
    shadow('interruption', 120, '00000000000c'),
  ];
}

function fakeGh(): Dispatcher & { sent: ProposedDispatch[] } {
  const sent: ProposedDispatch[] = [];
  return {
    mode: 'gh',
    sent,
    send(dispatch) {
      sent.push(dispatch);
      return Promise.resolve({ result: 'sent', errorClass: null });
    },
  };
}

/** WA's history failed at a timeout and KY's finished: the scoped repair is WA alone. */
function scopedInput(fields: Partial<PlanInput> = {}): PlanInput {
  const wa = keyOf('results.history', 'WA', 'from-2018');
  const ky = keyOf('results.history', 'KY', 'from-2018');
  return planInput({
    states: ['KY', 'WA'],
    partitions: ['results.history'],
    events: [expected(wa), expected(ky)],
    records: [
      ...jobRecords({
        started_at: '2027-01-05T10:00:00.000Z',
        run_id: '2000-1',
        job: 'history',
        scope: 'state KY',
      }),
      ...jobRecords(
        {
          started_at: '2027-01-05T10:00:00.000Z',
          run_id: '2000-1',
          job: 'history',
          scope: 'state WA',
        },
        { outcome: 'failure', error_class: 'TimeoutError' },
      ),
    ],
    ...fields,
  });
}

function options(
  plan: ReplayPlan,
  bucket: ReturnType<typeof createMemoryBucket>,
  fields: Partial<ExecuteOptions> = {},
): ExecuteOptions {
  return {
    plan,
    fresh: plan,
    now: LATER,
    shadows: parity(['filings.state', 'results.history', 'results.weekly']),
    max: 1,
    dispatcher: fakeGh(),
    readStops: async () => foldLedger(await readEvents(bucket)).stops,
    writeEvent: (event) => writeEvent(bucket, event),
    ...fields,
  };
}

describe('the bounded executor', () => {
  it('scoped recovery: sends only the failed state, writes the attempt first, then sees it through', async () => {
    const bucket = createMemoryBucket();
    for (const event of scopedInput().events) await writeEvent(bucket, event);
    const plan = planWork(scopedInput());
    expect(plan.dispatches.map((dispatch) => dispatch.line)).toEqual([
      'gh workflow run pipeline-results.yml --ref main -f command=history -f from_year=2018 -f states=WA',
    ]);
    const gh = fakeGh();
    const order: string[] = [];
    const result = await executePlan(
      options(plan, bucket, {
        dispatcher: {
          mode: 'gh',
          send: (dispatch) => {
            order.push('send');
            return gh.send(dispatch);
          },
        },
        writeEvent: (event) => {
          order.push(event.kind);
          return writeEvent(bucket, event);
        },
      }),
    );
    expect(result).toEqual({
      refused: [],
      sent: [{ dispatch: plan.dispatches[0]?.id, result: { result: 'sent', errorClass: null } }],
      skipped: [],
      manual: [],
    });
    expect(order).toEqual(['admitted', 'send', 'sent']);
    const wa = operationIdOf(keyOf('results.history', 'WA', 'from-2018'));
    expect(bucket.keys().filter((key) => key.includes('/attempt-'))).toEqual(
      [replayKeys.admitted(wa, 1), replayKeys.sent(wa, 1)].sort(),
    );
    // Planned again: WA is in flight and nothing more is proposed; KY was never touched.
    const events = await readEvents(bucket);
    const after = planWork(scopedInput({ events, asOf: minutesAfter(NOW, 10) }));
    expect(after.operations.map((entry) => [entry.state, entry.disposition])).toEqual([
      ['KY', 'done'],
      ['WA', 'in_flight'],
    ]);
    expect(after.dispatches).toEqual([]);
    const own = jobRecords({
      started_at: minutesAfter(NOW, 20),
      run_id: '2002-1',
      job: 'history',
      scope: 'state WA',
    });
    const done = planWork(
      scopedInput({
        events,
        asOf: minutesAfter(NOW, 120),
        records: [...scopedInput().records, ...own],
      }),
    );
    expect(done.operations.map((entry) => entry.disposition)).toEqual(['done', 'done']);
    // The same plan cannot be sent twice: its decisions no longer hold.
    const again = await executePlan(options(plan, bucket, { fresh: after }));
    expect(again.refused).toEqual(['drift']);
  });

  it('refuses a stale plan, a plan that drifted, a bound outside 1 to 3 and a ledger with problems', async () => {
    const bucket = createMemoryBucket();
    const plan = planWork(scopedInput());
    expect(
      (await executePlan(options(plan, bucket, { now: minutesAfter(NOW, 31) }))).refused,
    ).toEqual(['stale_plan']);
    expect((await executePlan(options(plan, bucket, { max: 0 }))).refused).toEqual(['bound']);
    expect((await executePlan(options(plan, bucket, { max: 4 }))).refused).toEqual(['bound']);
    const moved = planWork(scopedInput({ records: [] }));
    expect((await executePlan(options(plan, bucket, { fresh: moved }))).refused).toEqual(['drift']);
    const broken = { ...plan, problems: ['op-x: attempt without expected work'] };
    expect((await executePlan(options(broken, bucket, { fresh: broken }))).refused).toEqual([
      'ledger_problems',
    ]);
    expect(bucket.keys()).toEqual([]);
  });

  it('sends nothing for a partition without shadow parity', async () => {
    const bucket = createMemoryBucket();
    const plan = planWork(scopedInput());
    const gh = fakeGh();
    const missing = await executePlan(
      options(plan, bucket, { dispatcher: gh, shadows: parity(['results.weekly']) }),
    );
    expect(missing.skipped.map((entry) => entry.reason)).toEqual(['no_shadow_parity']);
    const failing = parity(['results.history']).map((shadow, index) =>
      index === 2 ? { ...shadow, passed: false } : shadow,
    );
    const stale = parity(['results.history'], '2026-12-01T15:00:00.000Z');
    for (const shadows of [failing, stale]) {
      const result = await executePlan(options(plan, bucket, { dispatcher: gh, shadows }));
      expect(result.skipped.map((entry) => entry.reason)).toEqual(['no_shadow_parity']);
    }
    expect(gh.sent).toEqual([]);
    expect(bucket.keys()).toEqual([]);
  });

  it('the manual dispatcher sends and writes nothing and prints the dispatch', async () => {
    const bucket = createMemoryBucket();
    const plan = planWork(scopedInput());
    const result = await executePlan(
      options(plan, bucket, {
        dispatcher: { mode: 'manual', send: () => Promise.reject(new Error('never sent')) },
      }),
    );
    expect(result.manual).toEqual([
      'gh workflow run pipeline-results.yml --ref main -f command=history -f from_year=2018 -f states=WA',
    ]);
    expect(result.sent).toEqual([]);
    expect(bucket.keys()).toEqual([]);
  });

  it('stop controls: a stop written between two dispatches holds the second', async () => {
    const bucket = createMemoryBucket();
    const input = planInput({
      states: ['KY', 'WA'],
      partitions: ['filings.state', 'results.history'],
      repairs: [
        { route: 'filings.state', period: null },
        { route: 'results.history', period: null },
      ],
    });
    const plan = planWork(input);
    expect(plan.dispatches.map((dispatch) => dispatch.partition)).toEqual([
      'filings.state',
      'results.history',
    ]);
    const scope = { states: null, lanes: ['history' as const], partitions: null };
    const stop: StopEvent = {
      version: 1,
      kind: 'stop',
      id: stopIdOf(scope, 'operator', NOW),
      at: NOW,
      scope,
      reason: 'operator',
    };
    const gh = fakeGh();
    let reads = 0;
    const result = await executePlan(
      options(plan, bucket, {
        max: 2,
        dispatcher: gh,
        readStops: () => {
          reads += 1;
          return Promise.resolve(reads === 1 ? [] : [stop]);
        },
      }),
    );
    expect(result.sent.map((entry) => entry.dispatch)).toEqual([plan.dispatches[0]?.id]);
    expect(result.skipped).toEqual([{ dispatch: plan.dispatches[1]?.id, reason: 'stopped' }]);
    expect(gh.sent.map((dispatch) => dispatch.partition)).toEqual(['filings.state']);
    // The live work's expected entries went in before its attempts (persist before fan-out).
    const kinds = bucket.keys().map((key) => key.split('/').at(-1));
    expect(kinds.filter((name) => name === 'expected.json')).toHaveLength(2);
  });

  it('keeps the bound, and holds everything but live work while live work is overdue', async () => {
    const bucket = createMemoryBucket();
    const filings = keyOf('filings.state', 'WA', '2027-01-05');
    const input = planInput({
      states: ['WA'],
      partitions: ['filings.state', 'results.history'],
      repairs: [{ route: 'results.history', period: null }],
      events: [expected(filings, { due_by: '2027-01-05T12:00:00.000Z' })],
    });
    const plan = planWork(input);
    expect(plan.operations.find((entry) => entry.partition === 'filings.state')?.reasons).toEqual([
      'overdue',
    ]);
    const overdue = await executePlan(options(plan, bucket, { max: 3 }));
    expect(overdue.sent).toHaveLength(1);
    expect(overdue.skipped.map((entry) => entry.reason)).toEqual(['live_overdue']);
    const bucket2 = createMemoryBucket();
    const plain = planWork(
      planInput({
        states: ['KY', 'WA'],
        partitions: ['filings.state', 'results.history'],
        repairs: [
          { route: 'filings.state', period: null },
          { route: 'results.history', period: null },
        ],
      }),
    );
    const bounded = await executePlan(options(plain, bucket2, { max: 1 }));
    expect(bounded.sent).toHaveLength(1);
    expect(bounded.skipped.map((entry) => entry.reason)).toEqual(['bound']);
  });

  it('never sends a dispatch that holds a provider budget no ledger coordinates', async () => {
    const bucket = createMemoryBucket();
    const base = planWork(scopedInput());
    const plan = {
      ...base,
      dispatches: base.dispatches.map((dispatch) => ({ ...dispatch, resources: ['fec-api-key'] })),
    };
    const gh = fakeGh();
    const result = await executePlan(options(plan, bucket, { fresh: plan, dispatcher: gh }));
    expect(result.skipped.map((entry) => entry.reason)).toEqual(['budget_uncertain']);
    expect(gh.sent).toEqual([]);
  });

  it('another coordinator’s attempt at the same key stops the run before anything is sent', async () => {
    const bucket = createMemoryBucket();
    const plan = planWork(scopedInput());
    const wa = operationIdOf(keyOf('results.history', 'WA', 'from-2018'));
    const theirs: LedgerEvent = {
      version: 1,
      kind: 'admitted',
      op: wa,
      attempt: 1,
      at: NOW,
      lease_until: minutesAfter(NOW, 435),
      dispatch: {
        workflow: 'pipeline-results.yml',
        inputs: { command: 'history', from_year: '2018', states: 'WA' },
      },
      plan: 'rp-20270105T150000Z-ffffffffffff',
    };
    await writeEvent(bucket, theirs);
    const gh = fakeGh();
    const result = await executePlan(options(plan, bucket, { dispatcher: gh }));
    expect(result.skipped.map((entry) => entry.reason)).toEqual(['ledger_conflict']);
    expect(gh.sent).toEqual([]);
  });

  it('records a refused dispatch, which the next plan retries', async () => {
    const bucket = createMemoryBucket();
    for (const event of scopedInput().events) await writeEvent(bucket, event);
    const plan = planWork(scopedInput());
    const result = await executePlan(
      options(plan, bucket, {
        dispatcher: { mode: 'gh', send: () => Promise.reject(new Error('offline')) },
      }),
    );
    expect(result.sent.map((entry) => entry.result)).toEqual([
      { result: 'refused', errorClass: 'Error' },
    ]);
    const next = planWork(
      scopedInput({ events: await readEvents(bucket), asOf: minutesAfter(NOW, 240) }),
    );
    expect(next.operations.find((entry) => entry.state === 'WA')).toMatchObject({
      disposition: 'due',
      reasons: ['retry', 'class:dispatch_refused'],
      attempts: 1,
      tries: 2,
    });
  });
});
