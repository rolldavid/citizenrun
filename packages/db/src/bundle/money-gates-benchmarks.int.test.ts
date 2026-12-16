import { WIN_BENCHMARKS_REVISION } from '@citizenrun/shared';
import { personCycleKey } from '@citizenrun/shared/funding';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../client.ts';
import { getTestDb } from '../testing/index.ts';
import { FIXTURE_CHECKED_AT, buildMoneyFixture } from './__fixtures__/money/build.ts';
import { MONEY_LOAD_NOW, insertLoadingMoneyBundle } from './__fixtures__/money/world.ts';
import { moneyGate17 } from './money-gates.ts';
import type { MoneyGateContext } from './money-gates.ts';

// money_gate_17 (D-943) over rows staged directly: made-up `bioguide:Z9999nn` people and round
// totals, so the gate's own clauses are reached without the rest of a bundle.

const KEY = 'federal|us-house|ZZ|2026';

let db: Db;
let bundleId: string;
let line = 0;

const person = (n: number): string => `bioguide:Z9999${String(n).padStart(2, '0')}`;
const cycleKey = (n: number, cycle = 2026): string =>
  personCycleKey({ personKey: person(n), scope: 'federal', cycle });

async function stage(
  file: string,
  sourceKey: string,
  data: Record<string, unknown>,
): Promise<void> {
  line += 1;
  await db.execute(
    sql`insert into staging.money_records_rows (bundle_id, kind, file, part, line, id, source_key, data)
        values (${bundleId}::uuid, 'money', ${file}, '', ${line}, null, ${sourceKey},
                ${JSON.stringify(data)}::jsonb)`,
  );
}

/** Five covered 2026 person cycles with totals 100 to 500 thousand dollars. */
async function stageWinners(
  overrides: Record<number, Record<string, unknown>> = {},
): Promise<void> {
  for (const n of [1, 2, 3, 4, 5]) {
    await stage('money_person_cycles', cycleKey(n), {
      source_key: cycleKey(n),
      person_key: person(n),
      scope: 'federal',
      cycle: 2026,
      coverage: 'covered',
      total_receipts_cents: n * 10_000_000,
      ...overrides[n],
    });
  }
}

function benchmark(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    source_key: KEY,
    scope: 'federal',
    office_type_id: 'us-house',
    state: 'ZZ',
    level: 'federal',
    cycles: [2026],
    sample: 5,
    median_receipts_cents: 30_000_000,
    group_level: 'state',
    winner_person_cycles: [1, 2, 3, 4, 5].map((n) => cycleKey(n)),
    checked_at: FIXTURE_CHECKED_AT,
    ...overrides,
  };
}

async function gate(row: Record<string, unknown>) {
  await stage('money_win_benchmarks', String(row.source_key), row);
  const manifest = buildMoneyFixture({}, { schemaRevision: WIN_BENCHMARKS_REVISION }).manifest;
  const c: MoneyGateContext = { db, bundleId, manifest, now: MONEY_LOAD_NOW, persons: new Map() };
  return moneyGate17(c);
}

beforeEach(async () => {
  db = getTestDb();
  bundleId = await insertLoadingMoneyBundle(db, '20260601T120000Z-money');
  line = 0;
});

describe('money_gate_17', () => {
  it('passes a benchmark whose median recomputes from its staged winners', async () => {
    await stageWinners();
    expect(await gate(benchmark())).toEqual({
      name: 'money_gate_17',
      passed: true,
      detail: null,
      failures: [],
    });
  });

  it('rejects a benchmark whose median does not recompute', async () => {
    await stageWinners();
    const result = await gate(benchmark({ median_receipts_cents: 30_000_001 }));
    expect(result.passed).toBe(false);
    expect(result.detail).toContain('the median does not recompute');
    expect(result.failures).toEqual([{ file: 'money_win_benchmarks', line: 6 }]);
    // A detail names lines, never a person key or an amount.
    expect(result.detail).not.toContain(person(1));
    expect(result.detail).not.toContain('30000001');
  });

  it('rejects a median with a sample of 4', async () => {
    await stageWinners();
    const result = await gate(
      benchmark({
        sample: 4,
        winner_person_cycles: [1, 2, 3, 4].map((n) => cycleKey(n)),
        median_receipts_cents: 25_000_000,
      }),
    );
    expect(result.passed).toBe(false);
    expect(result.detail).toContain('a median with a sample under five');
  });

  it('rejects a winner that is not staged, not covered or outside the cycles', async () => {
    await stageWinners({ 2: { coverage: 'not_covered' } });
    expect((await gate(benchmark())).detail).toContain(
      'a winner is not a covered total of its scope and cycles',
    );
    await db.execute(
      sql`delete from staging.money_records_rows where bundle_id = ${bundleId}::uuid`,
    );
    await stageWinners();
    const missing = benchmark({
      winner_person_cycles: [1, 2, 3, 4, 6].map((n) => cycleKey(n)),
    });
    expect((await gate(missing)).detail).toContain('a winner is no staged person cycle');
    await db.execute(
      sql`delete from staging.money_records_rows where bundle_id = ${bundleId}::uuid`,
    );
    await stageWinners();
    const older = benchmark({ cycles: [2028], source_key: 'federal|us-house|ZZ|2028' });
    expect((await gate(older)).detail).toContain(
      'a winner is not a covered total of its scope and cycles',
    );
  });

  it('passes a benchmark under the floor with no median', async () => {
    await stageWinners();
    const result = await gate(
      benchmark({
        sample: 2,
        winner_person_cycles: [1, 2].map((n) => cycleKey(n)),
        median_receipts_cents: null,
      }),
    );
    expect(result.passed).toBe(true);
  });
});
