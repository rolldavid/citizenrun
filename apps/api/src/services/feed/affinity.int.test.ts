import type { Db } from '@citizenrun/db';
import { insertUser, insertUserAffinity } from '@citizenrun/db/testing';
import { applyAffinityEvents, splitAffinityKey } from '@citizenrun/shared';
import type { AffinityEvent } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { nudgeAffinities } from './affinity.ts';

// TEST-feed-logic's affinity.ts cases: L-affinity-nudge against the database, row by row of
// contracts/05 L-affinity-update's table. user_affinities.weight is real, so weights are compared
// to six decimals.

let testApp: TestApp;
let db: Db;

beforeEach(async () => {
  testApp = await createTestApp();
  db = testApp.deps.db;
});

async function storedWeights(userId: string): Promise<Map<string, number>> {
  const rows = await db.execute<{ kind: string; key: string; weight: number | string }>(
    sql`select kind, key, weight from user_affinities where user_id = ${userId}::uuid
        order by kind, key`,
    'objects',
  );
  return new Map(rows.map((row) => [`${row.kind}:${row.key}`, Number(row.weight)]));
}

function expectWeights(actual: ReadonlyMap<string, number>, expected: ReadonlyMap<string, number>) {
  expect([...actual.keys()].sort()).toEqual([...expected.keys()].sort());
  for (const [key, weight] of expected) {
    expect(actual.get(key), key).toBeCloseTo(weight, 6);
  }
}

function event(
  name: AffinityEvent['event'],
  overrides: Partial<Omit<AffinityEvent, 'event'>> = {},
): AffinityEvent {
  return {
    event: name,
    value: null,
    cardType: 'run_against',
    issueId: null,
    officeTypeId: null,
    ...overrides,
  };
}

type Row = {
  label: string;
  start: Record<string, number>;
  events: AffinityEvent[];
  /** The values the contract's table lists for the row. */
  listed: Record<string, number>;
};

const SCHOOL_BOARD = { issueId: 'schools', officeTypeId: 'school-board' } as const;
const DEADLINE_CLIMATE = {
  cardType: 'deadline',
  issueId: 'climate',
  officeTypeId: 'county-commission',
} as const;

const TABLE: readonly Row[] = [
  {
    label: 'a like on a run-against card',
    start: {},
    events: [event('like', SCHOOL_BOARD)],
    listed: {
      'issue:schools': 0.03,
      'office_type:school-board': 0.03,
      'card_type:run_against': 0.03,
    },
  },
  {
    label: 'a run clamps at 0.5',
    start: { 'issue:schools': 0.48 },
    events: [event('run', SCHOOL_BOARD)],
    listed: {
      'issue:schools': 0.5,
      'office_type:school-board': 0.1,
      'card_type:run_against': 0.1,
    },
  },
  {
    label: 'a hide on a post with no tags',
    start: { 'card_type:post': 0.1 },
    events: [event('hide', { cardType: 'post' })],
    listed: { 'card_type:post': -0.05 },
  },
  {
    label: 'a dwell of 3000 changes nothing',
    start: {},
    events: [event('dwell', { value: 3000 })],
    listed: {},
  },
  {
    label: 'a dwell of 3001 and an open on a deadline card',
    start: {},
    events: [event('dwell', { value: 3001, ...DEADLINE_CLIMATE }), event('open', DEADLINE_CLIMATE)],
    listed: {
      'issue:climate': 0.03,
      'office_type:county-commission': 0.03,
      'card_type:deadline': 0.03,
    },
  },
  {
    label: 'a hide clamps at -0.5',
    start: { 'issue:climate': -0.45 },
    events: [event('hide', { cardType: 'post', issueId: 'climate' })],
    listed: { 'issue:climate': -0.5 },
  },
];

async function insertStart(userId: string, start: Record<string, number>): Promise<void> {
  for (const [combined, weight] of Object.entries(start)) {
    const { kind, key } = splitAffinityKey(combined);
    await insertUserAffinity(db, { userId, kind, key, weight });
  }
}

describe('nudgeAffinities', () => {
  it('weights equal applyAffinityEvents', async () => {
    for (const row of TABLE) {
      const viewer = await insertUser(db, { personalize: true });
      await insertStart(viewer.id, row.start);
      await db.transaction((tx) => nudgeAffinities(tx, viewer, row.events));
      const start = new Map(Object.entries(row.start));
      const expected = new Map([...start, ...applyAffinityEvents(start, row.events, true)]);
      const stored = await storedWeights(viewer.id);
      expectWeights(stored, expected);
      for (const [key, weight] of Object.entries(row.listed)) {
        expect(stored.get(key), `${row.label}: ${key}`).toBeCloseTo(weight, 6);
      }
    }
    // The last row of the table: any events, personalize false, nothing written.
    const off = await insertUser(db, { personalize: false });
    await db.transaction((tx) => nudgeAffinities(tx, off, [event('run', SCHOOL_BOARD)]));
    expect((await storedWeights(off.id)).size).toBe(0);
  });

  it('two concurrent batches of one user on a new key lose no step', async () => {
    const viewer = await insertUser(db, { personalize: true });
    let arrived = 0;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    // Both transactions are open on their own connections before either nudges.
    const batch = () =>
      db.transaction(async (tx) => {
        await tx.execute(sql`select 1`);
        arrived += 1;
        if (arrived === 2) {
          release();
        }
        await gate;
        await nudgeAffinities(tx, viewer, [event('like', SCHOOL_BOARD)]);
      });
    await Promise.all([batch(), batch()]);
    expectWeights(
      await storedWeights(viewer.id),
      new Map([
        ['issue:schools', 0.06],
        ['office_type:school-board', 0.06],
        ['card_type:run_against', 0.06],
      ]),
    );
  });

  it('personalisation off reads and writes no row', async () => {
    const viewer = await insertUser(db, { personalize: false });
    await insertUserAffinity(db, { userId: viewer.id, kind: 'issue', key: 'schools', weight: 0.2 });
    // The statements of an empty transaction (begin and commit), then those of the call inside one.
    testApp.resetStatementCount();
    await db.transaction(async () => Promise.resolve());
    const empty = testApp.statementCount();
    testApp.resetStatementCount();
    await db.transaction((tx) =>
      nudgeAffinities(tx, viewer, [event('follow', SCHOOL_BOARD), event('run', SCHOOL_BOARD)]),
    );
    expect(testApp.statementCount() - empty).toBe(1);
    expectWeights(await storedWeights(viewer.id), new Map([['issue:schools', 0.2]]));
  });
});
