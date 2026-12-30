import { BundlePointerSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { bucketKeys } from '../../lib/bucket.ts';
import { prepare } from './engine.ts';
import { ORDER_KEY, OrderSchema, attachEndedTerms, orderFor, workload } from './work-order.ts';
import { buildDispatchAttemptSpec, summarizeAttemptTracking } from './work-order.ts';
import type { Work } from './work-order.ts';
import { allocateDispatchBudget, orderWorkBySchedule } from './dispatch.ts';

const version = '20261217T050000Z-full',
  day = '2026-12-17';
const base: Work = { lane: 'local', state: 'KY', deadlines: [], loss: 0, gap: 18 };
const rows = [
  base,
  { ...base, state: 'NC', gap: 4, loss: 1 },
  { ...base, state: 'WA', deadlines: [day] },
  { ...base, state: 'AZ', deadlines: [day], loss: 55 },
  { ...base, state: 'WI', lane: 'crawl' as const, gap: 500 },
];
const states = ['KY', 'NC', 'WA', 'WI'];
async function fixture(input: Work[] = rows) {
  const bucket = createMemoryBucket();
  await bucket.putJson(
    bucketKeys.pointer('full'),
    {
      kind: 'full',
      version,
      manifest: 'bundles/' + version + '/manifest.json',
      published_at: '2026-12-17T05:00:00.000Z',
    },
    BundlePointerSchema,
  );
  await bucket.putJson(ORDER_KEY, { version, day, rows: input }, OrderSchema);
  return { bucket, today: day };
}
describe('matrix work order', () => {
  it('keeps exactly the due set, ordering deadlines, losses and remaining gaps within a lane', async () => {
    const ctx = await fixture();
    expect(await orderFor(ctx, 'local', states)).toEqual(['WA', 'NC', 'KY', 'WI']);
    expect(await orderFor(ctx, 'crawl', states)).toEqual(['WI', 'KY', 'NC', 'WA']);
    expect(await orderFor(ctx, 'local', ['WA'])).toEqual(['WA']);
    expect(await orderFor({ ...ctx, today: '2026-12-18' }, 'local', states)).toEqual([
      'NC',
      'KY',
      'WA',
      'WI',
    ]);
  });
  it('handles missed refresh dates after urgent closing dates and losses, ahead of gap size', async () => {
    const ctx = await fixture([
      { ...base, gap: 9999 },
      { ...base, state: 'NC', gap: 1, outstanding: '2026-11-03' },
      { ...base, state: 'WA', loss: 1 },
      { ...base, state: 'WI', deadlines: [day] },
    ]);
    expect(await orderFor(ctx, 'local', states)).toEqual(['WI', 'WA', 'NC', 'KY']);
  });
  it('keeps the second closing date when the first has passed', async () => {
    const ctx = await fixture(
      rows.map((r) => (r.state === 'WA' ? { ...r, deadlines: [day, '2026-12-18'] } : r)),
    );
    expect(await orderFor({ ...ctx, today: '2026-12-18' }, 'local', states)).toEqual([
      'WA',
      'NC',
      'KY',
      'WI',
    ]);
  });
  it('falls back for duplicate, stale, future, superseded or unreadable plans', async () => {
    const ctx = await fixture();
    expect(await orderFor(await fixture([...rows, base]), 'local', states)).toEqual(states);
    for (const today of ['2026-12-16', '2026-12-20'])
      expect(await orderFor({ ...ctx, today }, 'local', states)).toEqual(states);
    await ctx.bucket.putJson(
      ORDER_KEY,
      { day, version: '20261216T050000Z-full', rows },
      OrderSchema,
    );
    expect(await orderFor(ctx, 'local', states)).toEqual(states);
    await ctx.bucket.putBytes(ORDER_KEY, Buffer.from('invalid'), 'application/json');
    expect(await orderFor(ctx, 'local', states)).toEqual(states);
  });
  it('does not multiply deficits by the number of offices in a sample', () => {
    const offices = new Map(
      [1, 2, 3].map((n) => [
        'office-' + String(n),
        {
          type: 'county-clerk',
          district: null,
          unit: 'county:' + String(n),
          due: day,
          page: true,
          hits: 0,
        },
      ]),
    );
    const { plan } = prepare({
      state: 'KY',
      day,
      version,
      offices,
      access: [],
      receipts: [],
      pending: 0,
      previous: null,
    });
    plan.actions = plan.actions.filter((a) => a.field === 'sourcedRoster');
    expect(plan.actions).toHaveLength(3);
    expect(workload(plan).find((w) => w.lane === 'local')).toMatchObject({
      deadlines: [day],
      gap: 3,
    });
    const [first] = plan.actions;
    if (!first) throw new Error('missing action');
    plan.actions.push({ ...first, lane: 'pipeline-crawl', due: '2026-12-18' });
    expect(workload(plan).map((w) => w.gap)).toEqual([1.5, 1.5]);
    expect(workload(plan).find((w) => w.lane === 'crawl')?.deadlines).toEqual(['2026-12-18']);
  });
});

it('puts changed rosters ahead of a larger gap while preserving deadlines and measured losses', async () => {
  const ctx = await fixture();
  expect(await orderFor(ctx, 'local', states, new Set(['WI']))).toEqual(['WA', 'NC', 'WI', 'KY']);
  expect(await orderFor(ctx, 'local', states)).toEqual(['WA', 'NC', 'KY', 'WI']);
});

it('attaches ended-term office keys and prioritizes states with ended terms ahead of routine gaps', async () => {
  const enriched = attachEndedTerms(rows, [
    {
      officeKey: 'wi-sample-mayor',
      state: 'WI',
      officeType: 'mayor',
      population: 250_000,
      state_of_seat: 'empty',
      cause: 'vote_not_read',
      since: '2026-12-14',
      lastVote: '2026-11-03',
    },
    {
      officeKey: 'ky-sample-mayor',
      state: 'KY',
      officeType: 'mayor',
      population: 120_000,
      state_of_seat: 'soon',
      cause: 'second_vote_not_read',
      since: '2027-01-01',
      lastVote: '2026-11-03',
    },
  ]);
  expect(enriched.find((r) => r.lane === 'local' && r.state === 'WI')?.endedTermOffices).toEqual([
    'wi-sample-mayor',
  ]);
  expect(enriched.find((r) => r.lane === 'local' && r.state === 'KY')?.endedTermOffices).toEqual([
    'ky-sample-mayor',
  ]);

  const ctx = await fixture([
    { ...base, state: 'KY', gap: 500 },
    { ...base, state: 'WI', gap: 1, endedTermOffices: ['wi-sample-mayor'] },
    { ...base, state: 'NC', loss: 1 },
    { ...base, state: 'WA', deadlines: [day] },
  ]);
  expect(await orderFor(ctx, 'local', states, new Set(['KY']))).toEqual(['WA', 'NC', 'WI', 'KY']);
});

it('preserves schedule priority rank end-to-end across orderWorkBySchedule -> index -> orderFor and falls back on expired index', async () => {
  const equalRows: Work[] = [
    { lane: 'local', state: 'AK', deadlines: [], loss: 0, gap: 10 },
    { lane: 'local', state: 'VT', deadlines: [], loss: 0, gap: 10 },
  ];
  const schedule = allocateDispatchBudget(
    [
      {
        state: 'VT',
        lane: 'pipeline-local',
        method: 'body-page',
        field: 'sourcedRoster',
        scope: 'local',
        due: 5,
        overdue: 5,
        unitsDue: 5,
        oldest: '2026-11-01',
      },
      {
        state: 'AK',
        lane: 'pipeline-local',
        method: 'body-page',
        field: 'sourcedRoster',
        scope: 'local',
        due: 5,
        overdue: 1,
        unitsDue: 5,
        oldest: '2026-12-16',
      },
    ],
    { day, budget: 20 },
  );
  const ordered = orderWorkBySchedule(equalRows, schedule);
  expect(ordered.map((r) => r.state)).toEqual(['VT', 'AK']);
  expect(ordered[0]?.scheduleRank).toBe(0);
  expect(ordered[1]?.scheduleRank).toBe(1);

  // Write the scheduled order into ORDER_KEY and read back via orderFor with reversed input ['AK', 'VT'].
  const ctx = await fixture(ordered);
  expect(await orderFor(ctx, 'local', ['AK', 'VT'])).toEqual(['VT', 'AK']);

  // Expired index (> 2 days old) falls back cleanly to caller input order ['AK', 'VT'].
  expect(await orderFor({ ...ctx, today: '2026-12-21' }, 'local', ['AK', 'VT'])).toEqual([
    'AK',
    'VT',
  ]);
});

it('tracks planned, dispatched, attempted, observed, placed, held, loaded, and verified attempt stages separately', () => {
  const specA = buildDispatchAttemptSpec({
    state: 'VT',
    unit: 'census:500101',
    lane: 'pipeline-local',
    method: 'body-page',
    field: 'sourcedRoster',
    reason: 'starved-oldest',
    generation: version,
    sequence: 0,
  });
  const specB = buildDispatchAttemptSpec({
    state: 'AK',
    unit: 'census:020101',
    lane: 'pipeline-local',
    method: 'roster-page',
    field: 'sourcedRoster',
    reason: 'priority-backlog',
    generation: version,
    sequence: 1,
  });
  expect(specA.attemptId).not.toBe(specB.attemptId);

  const summary = summarizeAttemptTracking([
    {
      spec: specA,
      counts: {
        planned: 10,
        dispatched: 8,
        attempted: 7,
        observed: 6,
        placed: 4,
        held: 2,
        loaded: 3,
        verified: 3,
      },
    },
    {
      spec: specB,
      counts: {
        planned: 5,
        dispatched: 5,
        attempted: 4,
        observed: 3,
        placed: 2,
        held: 1,
        loaded: 1,
        verified: 0,
      },
    },
  ]);
  expect(summary).toEqual({
    planned: 15,
    dispatched: 13,
    attempted: 11,
    observed: 9,
    placed: 6,
    held: 3,
    loaded: 4,
    verified: 3,
  });
});
