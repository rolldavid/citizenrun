import { describe, expect, it } from 'vitest';
import {
  HASH_A,
  HASH_B,
  MONDAY,
  NOW,
  admitted,
  expected,
  jobRecords,
  keyOf,
  minutesAfter,
  planInput,
  record,
  sent,
} from './__fixtures__/zz-replay.ts';
import { PARTITIONS, weeklyWindowStart, weeklyWindows } from './catalog.ts';
import { stopIdOf } from './ledger.ts';
import type { LedgerEvent, StopEvent } from './ledger.ts';
import { operationIdOf } from './operation.ts';
import { ReplayScopeError, planWork } from './plan.ts';
import type { OperationDisposition, ReplayPlan } from './plan.ts';
import { classifyFailure, jobRuns } from './reconcile.ts';

function only(plan: ReplayPlan, state: string, partition?: string): OperationDisposition {
  const list = plan.operations.filter(
    (entry) => entry.state === state && (partition === undefined || entry.partition === partition),
  );
  const [first] = list;
  if (first === undefined) throw new Error(`no operation for ${state}`);
  return first;
}

const HISTORY_WA = keyOf('results.history', 'WA', 'from-2018');
const HISTORY_OP = operationIdOf(HISTORY_WA);

function historyRecords(
  started: string,
  runId: string,
  last: Parameters<typeof jobRecords>[1] = {},
  state = 'WA',
) {
  return jobRecords(
    { started_at: started, run_id: runId, job: 'history', scope: `state ${state}` },
    last,
  );
}

describe('the Monday windows', () => {
  it('the window at or before an instant starts Monday 11:00 UTC', () => {
    expect(weeklyWindowStart(NOW)).toBe(MONDAY);
    expect(weeklyWindowStart(MONDAY)).toBe(MONDAY);
    expect(weeklyWindowStart('2027-01-04T10:59:59.000Z')).toBe('2026-12-28T11:00:00.000Z');
    expect(weeklyWindows(NOW, 14)).toEqual(['2026-12-28T11:00:00.000Z', MONDAY]);
  });
});

describe('the dry plan', () => {
  it('is deterministic: the same inputs in any order give the same plan and id', () => {
    const records = [
      ...historyRecords('2027-01-05T10:00:00.000Z', '2000-1'),
      ...jobRecords({
        started_at: '2027-01-04T11:40:00.000Z',
        run_id: '1000-1',
        scope: 'state KY',
      }),
    ];
    const events: LedgerEvent[] = [
      expected(HISTORY_WA),
      expected(keyOf('results.history', 'KY', 'from-2018')),
    ];
    const input = planInput({
      states: ['WA', 'KY'],
      partitions: ['results.history', 'results.weekly'],
      events,
      records,
    });
    const first = planWork(input);
    const again = planWork(
      planInput({
        states: ['KY', 'WA'],
        partitions: ['results.weekly', 'results.history'],
        events: [...events].reverse(),
        records: [...records].reverse(),
      }),
    );
    expect(again).toEqual(first);
    expect(first.id).toMatch(/^rp-20270105T150000Z-[0-9a-f]{12}$/);
    expect(JSON.stringify(planWork(input))).toBe(JSON.stringify(first));
  });

  it('never widens an empty, wide, unknown or malformed scope to every state', () => {
    const refused: Parameters<typeof planInput>[0][] = [
      { states: [] },
      { states: ['ZZ'] },
      { states: ['all'] },
      { states: ['US'] },
      {
        states: [
          'AK',
          'AL',
          'AR',
          'AZ',
          'CA',
          'CO',
          'CT',
          'DC',
          'DE',
          'FL',
          'GA',
          'HI',
          'IA',
          'ID',
          'IL',
          'IN',
          'KS',
          'KY',
          'LA',
          'MA',
          'MD',
        ],
      },
      { partitions: ['results.everything'] },
      { repairs: [{ route: 'results.history', period: '2018' }] },
      { repairs: [{ route: 'filings.state', period: 'yesterday' }] },
      { repairs: [{ route: 'crawl.everything', period: null }] },
      { repairs: [{ route: 'crawl.crawl', period: '2027-01-05' }] },
      { windowDays: 0 },
      { windowDays: 15 },
    ];
    for (const fields of refused) {
      expect(() => planWork(planInput(fields)), JSON.stringify(fields)).toThrow(ReplayScopeError);
    }
  });

  it('weekly work is the Monday run’s while it can still run, then due with one dispatch', () => {
    const during = planWork(planInput({ asOf: '2027-01-04T12:00:00.000Z' }));
    expect(only(during, 'WA').disposition).toBe('scheduled');
    expect(during.dispatches).toEqual([]);
    const after = planWork(planInput());
    expect(only(after, 'WA')).toMatchObject({
      disposition: 'due',
      generation: 1,
      persisted: false,
    });
    expect(after.dispatches.map((dispatch) => dispatch.line)).toEqual([
      'gh workflow run pipeline-results.yml --ref main -f command=results -f states=WA',
    ]);
    expect(after.writes.map((event) => event.op)).toEqual([only(after, 'WA').op]);
    const done = planWork(
      planInput({
        records: jobRecords({ started_at: '2027-01-04T11:40:00.000Z', run_id: '1000-1' }),
      }),
    );
    expect(only(done, 'WA')).toMatchObject({ disposition: 'done', evidence: 'verified' });
    expect(done.dispatches).toEqual([]);
  });

  it('proposes the smallest existing dispatch: one named list per partition and period', () => {
    const plan = planWork(
      planInput({
        states: ['WA', 'KY', 'OR'],
        partitions: ['results.history'],
        repairs: [{ route: 'results.history', period: null }],
      }),
    );
    expect(plan.dispatches).toHaveLength(1);
    expect(plan.dispatches[0]?.line).toBe(
      'gh workflow run pipeline-results.yml --ref main -f command=history -f from_year=2018 -f states=KY,OR,WA',
    );
    expect(plan.dispatches[0]?.run_group).toBe('pipeline-results-KY,OR,WA');
    expect(plan.counts.due).toBe(3);
  });

  it('a route it does not support stays an explicit manual dispatch', () => {
    const plan = planWork(
      planInput({
        states: ['KY'],
        repairs: [
          { route: 'crawl.crawl', period: null },
          { route: 'results.money', period: null },
        ],
      }),
    );
    expect(plan.manual.map((entry) => [entry.route, entry.reason, entry.line])).toEqual([
      [
        'crawl.crawl',
        'crawl_state_group_single_queue',
        'gh workflow run pipeline-crawl.yml --ref main -f command=crawl -f states=KY',
      ],
      [
        'results.money',
        'fec_single_consumer',
        'gh workflow run pipeline-results.yml --ref main -f command=money -f states=KY',
      ],
    ]);
    expect(plan.dispatches.every((dispatch) => dispatch.partition === 'results.weekly')).toBe(true);
  });
});

describe('reconciling results', () => {
  it('interrupted checkpoint: an attempt admitted but never recorded as sent is lost, then tried again', () => {
    const events = [expected(HISTORY_WA), admitted(HISTORY_OP, 1, '2027-01-05T14:50:00.000Z')];
    const input = planInput({ partitions: ['results.history'], events });
    expect(only(planWork(input), 'WA')).toMatchObject({
      disposition: 'in_flight',
      reasons: ['unconfirmed'],
    });
    const later = planWork({ ...input, asOf: '2027-01-05T15:10:00.000Z' });
    expect(only(later, 'WA')).toMatchObject({
      disposition: 'retry_wait',
      reasons: ['class:lost'],
      attempts: 1,
    });
    const retry = planWork({ ...input, asOf: '2027-01-05T16:00:00.000Z' });
    expect(only(retry, 'WA')).toMatchObject({ disposition: 'due', attempts: 1, persisted: true });
    expect(retry.writes).toEqual([]);
  });

  it('duplicate delivery: a record delivered twice and a re-run of the job count as one completion', () => {
    const records = historyRecords('2027-01-05T10:00:00.000Z', '2000-1');
    const rerun = historyRecords('2027-01-05T11:00:00.000Z', '2000-2');
    const doubled = [...records, ...records, ...rerun];
    const partition = PARTITIONS.find((entry) => entry.id === 'results.history');
    if (partition === undefined) throw new Error('no partition');
    expect(
      jobRuns(partition, 'WA', doubled, NOW).map((run) => [
        run.runId,
        run.result.kind,
        run.records.length,
      ]),
    ).toEqual([
      ['2000-1', 'success', 2],
      ['2000-2', 'success', 2],
    ]);
    const plan = planWork(
      planInput({
        partitions: ['results.history'],
        events: [expected(HISTORY_WA)],
        records: doubled,
      }),
    );
    expect(only(plan, 'WA')).toMatchObject({ disposition: 'done', reasons: [] });
    expect(plan.dispatches).toEqual([]);
  });

  it('a nonretryable schema change stops the work and is never retried', () => {
    const records = historyRecords('2027-01-05T10:00:00.000Z', '2000-1', {
      outcome: 'failure',
      error_class: 'ZodError',
    });
    for (const asOf of [NOW, '2027-01-09T15:00:00.000Z']) {
      const plan = planWork(
        planInput({
          asOf,
          partitions: ['results.history'],
          events: [expected(HISTORY_WA)],
          records,
        }),
      );
      expect(only(plan, 'WA')).toMatchObject({
        disposition: 'stopped',
        reasons: ['invalid_schema', 'class:ZodError'],
      });
      expect(plan.dispatches).toEqual([]);
    }
    expect(classifyFailure('FilingFormatError')).toBe('invalid_schema');
    expect(classifyFailure('SomethingNew')).toBe('unclassified');
    expect(classifyFailure(null)).toBe('unclassified');
  });

  it('an empty source is an unexplained zero, not done; absent counts are unmeasured, never zero', () => {
    const empty = planWork(
      planInput({
        records: jobRecords(
          { started_at: '2027-01-04T11:40:00.000Z', run_id: '1000-1' },
          { counts: { states_done: 1, states_failed: 0, rows_written: 0 } },
        ),
      }),
    );
    expect(only(empty, 'WA')).toMatchObject({
      disposition: 'stopped',
      reasons: ['unexplained_zero'],
    });
    expect(empty.dispatches).toEqual([]);
    const absent = planWork(
      planInput({
        records: jobRecords(
          { started_at: '2027-01-04T11:40:00.000Z', run_id: '1000-1' },
          { counts: {} },
        ),
      }),
    );
    expect(only(absent, 'WA')).toMatchObject({ disposition: 'done', evidence: 'unmeasured' });
    const filings = PARTITIONS.find((entry) => entry.id === 'filings.state');
    const counts = { sources_run: 3, rows_read: 0, sources_not_modified: 0, sources_local_only: 0 };
    expect(filings?.unexplainedZero(counts)).toBe(true);
    expect(filings?.unexplainedZero({ ...counts, sources_not_modified: 3 })).toBe(false);
    expect(filings?.unexplainedZero({ sources_run: 3 })).toBeNull();
  });

  it('lease expiry: an attempt with no run holds its state until the lease ends, then is retried', () => {
    const events = [
      expected(HISTORY_WA),
      admitted(HISTORY_OP, 1, '2027-01-05T09:30:00.000Z'),
      sent(HISTORY_OP, 1, '2027-01-05T09:30:00.000Z'),
    ];
    const input = planInput({
      states: ['WA'],
      partitions: ['results.history', 'results.weekly'],
      events,
    });
    const inLease = planWork(input);
    expect(only(inLease, 'WA', 'results.history')).toMatchObject({
      disposition: 'in_flight',
      reasons: ['awaiting_run'],
      not_before: '2027-01-05T16:45:00.000Z',
    });
    // The weekly work of the same state waits for the attempt's lease: one writer per state.
    expect(only(inLease, 'WA', 'results.weekly')).toMatchObject({
      disposition: 'held',
      reasons: ['state_busy'],
    });
    const expired = planWork({ ...input, asOf: '2027-01-05T17:00:00.000Z' });
    expect(only(expired, 'WA', 'results.history')).toMatchObject({
      disposition: 'retry_wait',
      reasons: ['class:lost'],
    });
    const retry = planWork({
      ...input,
      partitions: ['results.history'],
      asOf: '2027-01-05T18:00:00.000Z',
    });
    expect(only(retry, 'WA', 'results.history')).toMatchObject({
      disposition: 'due',
      reasons: ['retry', 'class:lost'],
    });
    // With the weekly work due too, the current lane goes first and history waits for the state.
    const both = planWork({ ...input, asOf: '2027-01-05T18:00:00.000Z' });
    expect(both.dispatches.map((dispatch) => dispatch.partition)).toEqual(['results.weekly']);
    expect(only(both, 'WA', 'results.history')).toMatchObject({
      disposition: 'held',
      reasons: ['retry', 'class:lost', 'run_group_busy', 'state_busy'],
    });
  });

  it('a late worker’s receipt cannot complete or replace the newer attempt', () => {
    const events = [
      expected(HISTORY_WA),
      admitted(HISTORY_OP, 1, '2027-01-05T09:30:00.000Z'),
      sent(HISTORY_OP, 1, '2027-01-05T09:30:00.000Z'),
      admitted(HISTORY_OP, 2, '2027-01-05T17:30:00.000Z'),
      sent(HISTORY_OP, 2, '2027-01-05T17:30:00.000Z'),
    ];
    // Attempt 1's run waited in its group and started just before its lease ran out.
    const records = historyRecords('2027-01-05T16:40:00.000Z', '2000-1');
    const plan = planWork(
      planInput({
        asOf: '2027-01-05T18:00:00.000Z',
        partitions: ['results.history'],
        events,
        records,
      }),
    );
    expect(only(plan, 'WA')).toMatchObject({
      disposition: 'in_flight',
      reasons: ['late_receipt', 'awaiting_run'],
    });
    const own = historyRecords('2027-01-05T17:40:00.000Z', '2000-2');
    const done = planWork(
      planInput({
        asOf: '2027-01-05T19:00:00.000Z',
        partitions: ['results.history'],
        events,
        records: [...records, ...own],
      }),
    );
    expect(only(done, 'WA')).toMatchObject({ disposition: 'done', reasons: ['late_receipt'] });
  });

  it('retries a transient failure twice, then parks it until the next Monday', () => {
    const failed = (at: string, run: string) =>
      jobRecords(
        { started_at: at, run_id: run },
        { outcome: 'failure', error_class: 'TimeoutError' },
      );
    const once = planWork(planInput({ records: failed('2027-01-04T11:40:00.000Z', '1000-1') }));
    expect(only(once, 'WA')).toMatchObject({
      disposition: 'due',
      reasons: ['retry', 'class:TimeoutError'],
      tries: 1,
    });
    const thrice = planWork(
      planInput({
        records: [
          ...failed('2027-01-04T11:40:00.000Z', '1000-1'),
          ...failed('2027-01-04T18:00:00.000Z', '1001-1'),
          ...failed('2027-01-05T09:00:00.000Z', '1002-1'),
        ],
      }),
    );
    expect(only(thrice, 'WA')).toMatchObject({
      disposition: 'parked',
      reasons: ['retries_exhausted', 'class:TimeoutError'],
      not_before: '2027-01-11T11:00:00.000Z',
    });
  });

  it('mixed input generations: new inputs replace unfinished work, and an older run cannot finish it', () => {
    const failedA = historyRecords('2027-01-05T09:30:00.000Z', '2000-1', {
      outcome: 'failure',
      error_class: 'TimeoutError',
    });
    const hashB = { 'filings.state': HASH_A, 'results.history': HASH_B, 'results.weekly': HASH_A };
    const plan = planWork(
      planInput({
        partitions: ['results.history'],
        events: [expected(HISTORY_WA)],
        records: failedA,
        inputHashes: hashB,
      }),
    );
    const next = keyOf('results.history', 'WA', 'from-2018', HASH_B);
    expect(
      plan.operations.map((entry) => [
        entry.op,
        entry.generation,
        entry.disposition,
        entry.persisted,
      ]),
    ).toEqual([
      [HISTORY_OP, 1, 'superseded', true],
      [operationIdOf(next), 2, 'due', false],
    ]);
    expect(plan.writes.map((event) => [event.op, event.at])).toEqual([[operationIdOf(next), NOW]]);
    // Once generation 2 is persisted, a run that started before it was known does not finish it.
    const oldRun = historyRecords('2027-01-05T14:00:00.000Z', '2001-1');
    const later = planWork(
      planInput({
        asOf: '2027-01-05T16:00:00.000Z',
        partitions: ['results.history'],
        events: [expected(HISTORY_WA), expected(next, { at: NOW })],
        records: [...failedA, ...oldRun],
        inputHashes: hashB,
      }),
    );
    expect(only(later, 'WA', 'results.history').disposition).toBe('superseded');
    expect(later.operations.find((entry) => entry.generation === 2)).toMatchObject({
      disposition: 'due',
      persisted: true,
    });
  });

  it('finished work is not redone for new inputs unless a repair asks for it', () => {
    const doneA = historyRecords('2027-01-05T10:00:00.000Z', '2000-1');
    const hashB = { 'filings.state': HASH_A, 'results.history': HASH_B, 'results.weekly': HASH_A };
    const base = {
      partitions: ['results.history'],
      events: [expected(HISTORY_WA)],
      records: doneA,
      inputHashes: hashB,
    };
    const kept = planWork(planInput(base));
    expect(kept.operations.map((entry) => [entry.generation, entry.disposition])).toEqual([
      [1, 'done'],
    ]);
    const repaired = planWork(
      planInput({ ...base, repairs: [{ route: 'results.history', period: 'from-2018' }] }),
    );
    expect(repaired.operations.map((entry) => [entry.generation, entry.disposition])).toEqual([
      [1, 'superseded'],
      [2, 'due'],
    ]);
  });

  it('reduced access stops the work: a refused host is never retried by the planner', () => {
    const plan = planWork(
      planInput({
        partitions: ['results.history'],
        events: [expected(HISTORY_WA)],
        records: historyRecords('2027-01-05T10:00:00.000Z', '2000-1', {
          outcome: 'failure',
          error_class: 'ForbiddenHostError',
        }),
      }),
    );
    expect(only(plan, 'WA')).toMatchObject({
      disposition: 'stopped',
      reasons: ['access_refused', 'class:ForbiddenHostError'],
    });
    expect(plan.dispatches).toEqual([]);
  });

  it('a failed worker load stops that release and freezes its publisher', () => {
    const ky = keyOf('filings.state', 'KY', '2027-01-05');
    const wa = keyOf('filings.state', 'WA', '2027-01-05');
    const filingsRun = record({
      started_at: '2027-01-05T10:00:00.000Z',
      run_id: '3000-1',
      workflow: 'pipeline-filings.yml',
      job: 'filings',
      command: 'filings',
      scope: 'state KY',
      counts: { sources_run: 4, rows_read: 210, sources_not_modified: 0, sources_local_only: 0 },
    });
    const input = planInput({
      states: ['KY', 'WA'],
      partitions: ['filings.state'],
      events: [expected(ky), expected(wa)],
      records: [filingsRun],
    });
    const failed = planWork({
      ...input,
      workerLoads: [{ publisher: 'filings', at: '2027-01-05T11:00:00.000Z', status: 'failed' }],
    });
    expect(only(failed, 'KY')).toMatchObject({ disposition: 'stopped', reasons: ['load_failed'] });
    expect(only(failed, 'WA')).toMatchObject({
      disposition: 'held',
      reasons: ['publisher_frozen'],
    });
    expect(failed.dispatches).toEqual([]);
    const loaded = planWork({
      ...input,
      workerLoads: [{ publisher: 'filings', at: '2027-01-05T11:00:00.000Z', status: 'loaded' }],
    });
    expect(only(loaded, 'KY')).toMatchObject({ disposition: 'done', evidence: 'verified' });
    expect(loaded.dispatches.map((dispatch) => dispatch.line)).toEqual([
      'gh workflow run pipeline-filings.yml --ref main -f states=WA',
    ]);
    const unmeasured = planWork(input);
    expect(only(unmeasured, 'KY')).toMatchObject({ disposition: 'done', evidence: 'unmeasured' });
  });

  it('live work preempts history: live goes first and history waits for the live window', () => {
    const plan = planWork(
      planInput({
        states: ['WA'],
        partitions: ['filings.state', 'results.history'],
        repairs: [
          { route: 'filings.state', period: null },
          { route: 'results.history', period: null },
        ],
        liveWindows: [
          {
            workflow: 'pipeline-results.yml',
            state: 'WA',
            from: '2027-01-05T08:00:00.000Z',
            to: '2027-01-05T14:00:00.000Z',
          },
        ],
        asOf: '2027-01-05T10:00:00.000Z',
      }),
    );
    expect(plan.dispatches.map((dispatch) => [dispatch.lane, dispatch.line])).toEqual([
      ['live', 'gh workflow run pipeline-filings.yml --ref main -f states=WA'],
    ]);
    expect(only(plan, 'WA', 'results.history')).toMatchObject({
      disposition: 'held',
      reasons: ['live_window'],
      not_before: '2027-01-05T14:00:00.000Z',
    });
    // After the window the history work is dispatched.
    const after = planWork(
      planInput({
        states: ['WA'],
        partitions: ['results.history'],
        repairs: [{ route: 'results.history', period: null }],
        liveWindows: [
          {
            workflow: 'pipeline-results.yml',
            state: 'WA',
            from: '2027-01-05T08:00:00.000Z',
            to: '2027-01-05T14:00:00.000Z',
          },
        ],
        asOf: '2027-01-06T10:00:00.000Z',
      }),
    );
    expect(after.dispatches).toHaveLength(1);
  });

  it('a stop holds due work until it is lifted', () => {
    const at = '2027-01-05T14:00:00.000Z';
    const scope = { states: ['WA'], lanes: null, partitions: null };
    const stop: StopEvent = {
      version: 1,
      kind: 'stop',
      id: stopIdOf(scope, 'operator', at),
      at,
      scope,
      reason: 'operator',
    };
    const held = planWork(planInput({ states: ['KY', 'WA'], events: [stop] }));
    expect(only(held, 'WA')).toMatchObject({ disposition: 'stopped', reasons: ['stop:operator'] });
    expect(held.dispatches.map((dispatch) => dispatch.states)).toEqual([['KY']]);
    const lifted = planWork(
      planInput({
        states: ['KY', 'WA'],
        events: [stop, { version: 1, kind: 'lift', stop: stop.id, at: minutesAfter(at, 10) }],
      }),
    );
    expect(lifted.dispatches.map((dispatch) => dispatch.states)).toEqual([['KY', 'WA']]);
  });

  it('reports ledger events it cannot place', () => {
    const plan = planWork(
      planInput({
        partitions: ['results.history'],
        events: [
          expected(HISTORY_WA),
          admitted(HISTORY_OP, 2, '2027-01-05T09:30:00.000Z'),
          admitted(operationIdOf(keyOf('results.history', 'KY', 'from-2018')), 1, NOW),
        ],
      }),
    );
    expect(plan.problems).toHaveLength(2);
  });
});
