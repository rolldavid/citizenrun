import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  FEATURE_TABLES,
  captureStatements,
  getTestDb,
  insertMoneyScope,
  insertMoneyWinBenchmark,
} from '../testing/index.ts';
import { SCORE_MONEY_MARKER, scoreBenchmarkKey, scoreBenchmarkRows } from './score-money.ts';
import type { ScoreBenchmarkGroup } from './score-money.ts';

// J-score.offices' one money read (D-949 item 4): each group's state and national win benchmarks
// and whether money is shown for its scope, in one statement.

const CHECKED_AT = new Date('2027-01-04T00:00:00.000Z');
const HOUSE: ScoreBenchmarkGroup = { scope: 'federal', officeTypeId: 'us-house', state: 'ZZ' };
const COUNCIL: ScoreBenchmarkGroup = { scope: 'ZZ', officeTypeId: 'city-council', state: 'ZZ' };
const MAYOR: ScoreBenchmarkGroup = { scope: 'ZZ', officeTypeId: 'mayor', state: 'ZZ' };

async function fundingOn(enabled: boolean): Promise<void> {
  await getTestDb().execute(
    sql`update app_flags set enabled = ${enabled} where key = 'funding_on'`,
  );
}

async function insertStateScope(): Promise<void> {
  await insertMoneyScope(getTestDb(), {
    scope: 'ZZ',
    windowRule: 'latest_campaign',
    ruleM: null,
    cycles: [2026],
    currentCycle: 2026,
    officialHosts: ['www.example.test'],
    stateSiteUrl: 'https://www.example.test/finance',
  });
}

/** The relations a statement reads: the words after from and join, the unnest of its groups left out. */
function tablesOf(statement: string): string[] {
  const names = [...statement.matchAll(/\b(?:from|join)\s+([a-z_][a-z0-9_.]*)/gi)].map(
    (match) => match[1] ?? '',
  );
  return [...new Set(names)].filter((name) => name !== 'unnest' && name !== 'g').sort();
}

describe('scoreBenchmarkRows', () => {
  it('one statement for a batch of groups', async () => {
    const db = getTestDb();
    await fundingOn(true);
    await insertMoneyScope(db);
    await insertStateScope();
    await insertMoneyWinBenchmark(db, { checkedAt: CHECKED_AT });
    await insertMoneyWinBenchmark(db, {
      state: null,
      medianReceiptsCents: 20_000_000,
      sample: 40,
      checkedAt: CHECKED_AT,
    });
    await insertMoneyWinBenchmark(db, {
      scope: 'ZZ',
      officeTypeId: 'city-council',
      level: 'local',
      medianReceiptsCents: null,
      sample: 3,
      checkedAt: CHECKED_AT,
    });
    const { result, statements } = await captureStatements(() =>
      scoreBenchmarkRows(db, { groups: [HOUSE, COUNCIL, MAYOR, HOUSE] }),
    );
    expect(statements).toHaveLength(1);
    expect(statements[0]?.trimStart().startsWith(SCORE_MONEY_MARKER)).toBe(true);
    expect(result.size).toBe(3);
    expect(result.get(scoreBenchmarkKey(HOUSE))).toEqual({
      state: { medianReceiptsCents: 30_000_000, checkedAt: CHECKED_AT.toISOString() },
      national: { medianReceiptsCents: 20_000_000, checkedAt: CHECKED_AT.toISOString() },
      fundingShown: true,
    });
    // A group under the sample floor has its row with no median; a group with no row has none.
    expect(result.get(scoreBenchmarkKey(COUNCIL))).toEqual({
      state: { medianReceiptsCents: null, checkedAt: CHECKED_AT.toISOString() },
      national: null,
      fundingShown: true,
    });
    expect(result.get(scoreBenchmarkKey(MAYOR))).toEqual({
      state: null,
      national: null,
      fundingShown: true,
    });
  });

  it("reads no person's receipts", async () => {
    const db = getTestDb();
    await insertMoneyWinBenchmark(db);
    const { statements } = await captureStatements(() =>
      scoreBenchmarkRows(db, { groups: [HOUSE, COUNCIL] }),
    );
    const [statement] = statements;
    expect(statements).toHaveLength(1);
    expect(tablesOf(statement ?? '')).toEqual([
      'app_flags',
      'money_scopes',
      'money_win_benchmarks',
    ]);
    // Of the feature's tables, only the benchmarks and the scopes are named.
    const named = FEATURE_TABLES.filter((table) =>
      new RegExp(`(?<![A-Za-z0-9_])${table}(?![A-Za-z0-9_])`).test(statement ?? ''),
    );
    expect(named.sort()).toEqual(['money_scopes', 'money_win_benchmarks']);
  });

  it('money is shown only with funding_on and a loaded scope', async () => {
    const db = getTestDb();
    await insertMoneyWinBenchmark(db);
    // funding_on is off after a reset.
    expect(
      (await scoreBenchmarkRows(db, { groups: [HOUSE] })).get(scoreBenchmarkKey(HOUSE)),
    ).toMatchObject({ fundingShown: false, state: { medianReceiptsCents: 30_000_000 } });
    await fundingOn(true);
    // On, but no money_scopes row for the federal scope.
    expect(
      (await scoreBenchmarkRows(db, { groups: [HOUSE] })).get(scoreBenchmarkKey(HOUSE))
        ?.fundingShown,
    ).toBe(false);
    await insertMoneyScope(db);
    expect(
      (await scoreBenchmarkRows(db, { groups: [HOUSE] })).get(scoreBenchmarkKey(HOUSE))
        ?.fundingShown,
    ).toBe(true);
    // The state scope is not loaded, so its groups show no money while the federal one does.
    const both = await scoreBenchmarkRows(db, { groups: [HOUSE, COUNCIL] });
    expect(both.get(scoreBenchmarkKey(COUNCIL))?.fundingShown).toBe(false);
    expect(both.get(scoreBenchmarkKey(HOUSE))?.fundingShown).toBe(true);
  });

  it('no groups, no statement', async () => {
    const { result, statements } = await captureStatements(() =>
      scoreBenchmarkRows(getTestDb(), { groups: [] }),
    );
    expect(result.size).toBe(0);
    expect(statements).toEqual([]);
  });

  it('a missing funding_on row is an error, never a default', async () => {
    const db = getTestDb();
    await db.execute(sql`delete from app_flags where key = 'funding_on'`);
    await expect(scoreBenchmarkRows(db, { groups: [HOUSE] })).rejects.toThrow(/funding_on/);
  });
});
