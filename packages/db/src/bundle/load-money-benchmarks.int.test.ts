import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DONOR_CATEGORIES_REVISION, WIN_BENCHMARKS_REVISION } from '@citizenrun/shared';
import { personCycleKey } from '@citizenrun/shared/funding';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../client.ts';
import type { Enqueue } from '../queue/enqueue.ts';
import { fixtureEnqueue, getTestDb } from '../testing/index.ts';
import { FIXTURE_CHECKED_AT, baseMoneyRows, personCycle } from './__fixtures__/money/build.ts';
import type { MoneyFixtureRows } from './__fixtures__/money/build.ts';
import { firstFailedGate, insertMoneyWorld, loadMoneyFixture } from './__fixtures__/money/world.ts';
import type { InsertedMoneyWorld } from './__fixtures__/money/world.ts';
import type { MoneyLoadResult } from './load-money.ts';

// T-money_win_benchmarks and the person cycle's own-money columns through PIPE-money-loader
// (D-943): the fixture world's person A, whose two covered periods are the winners named, and the
// fixture state ZZ. No real person, office or amount.

let db: Db;
let dir: string;
let world: InsertedMoneyWorld;
let enqueue: Enqueue;
let second = 0;

beforeEach(async () => {
  db = getTestDb();
  dir = await mkdtemp(join(tmpdir(), 'money-benchmarks-'));
  world = await insertMoneyWorld(db);
  enqueue = await fixtureEnqueue();
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function nextVersion(): string {
  second += 1;
  return `20260601T1400${String(second % 60).padStart(2, '0')}Z-money`;
}

const cycleOf = (personKey: string, cycle: number): string =>
  personCycleKey({ personKey, scope: 'federal', cycle });

function benchmark(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    source_key: 'federal|us-house|ZZ|2026',
    scope: 'federal',
    office_type_id: 'us-house',
    state: 'ZZ',
    level: 'federal',
    cycles: [2026, 2024],
    sample: 2,
    median_receipts_cents: null,
    group_level: 'state',
    winner_person_cycles: [cycleOf(world.personA, 2024), cycleOf(world.personA, 2026)],
    checked_at: FIXTURE_CHECKED_AT,
    ...overrides,
  };
}

async function load(
  benchmarks: Record<string, unknown>[] | null,
  opts: { revision?: number; change?: (rows: MoneyFixtureRows) => void } = {},
): Promise<MoneyLoadResult> {
  const rows: MoneyFixtureRows = { ...structuredClone(baseMoneyRows(world)) };
  if (benchmarks !== null) {
    rows.money_win_benchmarks = benchmarks;
  }
  opts.change?.(rows);
  const { result } = await loadMoneyFixture(
    db,
    dir,
    {
      rows,
      options: { version: nextVersion(), schemaRevision: opts.revision ?? WIN_BENCHMARKS_REVISION },
    },
    { enqueue },
  );
  return result;
}

type Stored = {
  source_key: string;
  state: string | null;
  cycles: number[];
  sample: number;
  median_receipts_cents: number | null;
  group_level: string;
};

async function stored(): Promise<Stored[]> {
  return db.execute<Stored>(
    sql`select source_key, state, cycles, sample, median_receipts_cents::float8 as median_receipts_cents,
               group_level
        from money_win_benchmarks order by source_key collate "C"`,
    'objects',
  );
}

describe('win benchmarks in the money load', () => {
  it('benchmarks load and are replaced by the next bundle', async () => {
    const first = await load([benchmark()]);
    expect(firstFailedGate(first)).toBeNull();
    expect(first.status).toBe('loaded');
    expect(first.stats.gates).toContainEqual({ name: 'money_gate_17', passed: true, detail: null });
    expect(first.stats.counts.money_win_benchmarks).toEqual({
      rows: 1,
      inserted: 1,
      updated: 0,
      retired: 0,
    });
    expect(await stored()).toEqual([
      {
        source_key: 'federal|us-house|ZZ|2026',
        state: 'ZZ',
        cycles: [2026, 2024],
        sample: 2,
        median_receipts_cents: null,
        group_level: 'state',
      },
    ]);

    // The next bundle's group has a new newest cycle: the old row goes before the new one comes,
    // so the group key never meets the row it replaces.
    const next = await load([
      benchmark({
        source_key: 'federal|us-house|US|2024',
        state: null,
        group_level: 'national',
        cycles: [2024],
        sample: 1,
        winner_person_cycles: [cycleOf(world.personA, 2024)],
      }),
      benchmark({
        source_key: 'federal|us-house|ZZ|2024',
        cycles: [2024],
        sample: 1,
        winner_person_cycles: [cycleOf(world.personA, 2024)],
      }),
    ]);
    expect(next.status).toBe('loaded');
    expect(next.stats.counts.money_win_benchmarks).toMatchObject({
      rows: 2,
      inserted: 2,
      retired: 1,
    });
    expect((await stored()).map((row) => [row.source_key, row.group_level])).toEqual([
      ['federal|us-house|US|2024', 'national'],
      ['federal|us-house|ZZ|2024', 'state'],
    ]);
  });

  it('a bundle without the file loads and leaves the benchmarks as they were', async () => {
    expect((await load([benchmark()])).status).toBe('loaded');
    const older = await load(null, { revision: DONOR_CATEGORIES_REVISION });
    expect(older.status).toBe('loaded');
    expect(older.stats.counts.money_win_benchmarks).toBeUndefined();
    expect((await stored()).map((row) => row.source_key)).toEqual(['federal|us-house|ZZ|2026']);
  });

  it('a bundle of an earlier revision may not list the file', async () => {
    const result = await load([benchmark()], { revision: DONOR_CATEGORIES_REVISION });
    expect(result.status).toBe('rejected');
    expect(result.stats.gates).toContainEqual({
      name: 'schema_valid',
      passed: false,
      detail: 'money_win_benchmarks',
    });
    expect(await stored()).toEqual([]);
  });

  it('a benchmark naming an office type that does not exist fails references', async () => {
    const result = await load([
      benchmark({
        office_type_id: 'zz-no-such-type',
        source_key: 'federal|zz-no-such-type|ZZ|2026',
      }),
    ]);
    expect(result.status).toBe('rejected');
    expect(firstFailedGate(result)).toBe('references');
    expect(await stored()).toEqual([]);
  });

  it('a benchmark naming a winner the bundle does not carry is rejected by money_gate_17', async () => {
    const result = await load([
      benchmark({ sample: 1, winner_person_cycles: [`${world.personA}|federal|2022`] }),
    ]);
    expect(result.status).toBe('rejected');
    expect(firstFailedGate(result)).toBe('money_gate_17');
    expect(await stored()).toEqual([]);
  });

  it("the person cycle's own contributions and loans load, and an earlier row loads them as null", async () => {
    const result = await load(null, {
      change: (rows) => {
        rows.money_person_cycles = [
          personCycle(world.personA, 2026, {
            office_key: world.officeKey,
            election_key: world.electionKey,
            candidate_contributions_cents: 10_100,
            candidate_loans_cents: 5_632_266,
          }),
          personCycle(world.personA, 2024),
        ];
      },
    });
    expect(result.status).toBe('loaded');
    const own = await db.execute<{ cycle: number; c: number | null; l: number | null }>(
      sql`select cycle, candidate_contributions_cents::float8 as c, candidate_loans_cents::float8 as l
          from money_person_cycles where person_id = ${world.personAId}::uuid order by cycle`,
      'objects',
    );
    expect(own).toEqual([
      { cycle: 2024, c: null, l: null },
      { cycle: 2026, c: 10_100, l: 5_632_266 },
    ]);
  });
});
