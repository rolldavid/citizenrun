import { aiSpend } from '@citizenrun/db';
import { getTestDb, insertAiSpend } from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { monthOf, reserveAiSpend, settleAiSpend } from './ai-spend.ts';
import type { AiSpendTarget } from './ai-spend.ts';

// The worker's reserve-then-settle ledger (D-283, T-ai_spend) against the test database.

const NOW = new Date('2027-03-15T12:00:00.000Z');
const NO_TARGET: AiSpendTarget = { targetType: null, targetId: null };

function reserve(
  reservedMicroUsd: number,
  budgetMicroUsd: number,
  target: AiSpendTarget = NO_TARGET,
  now: Date = NOW,
): Promise<string | null> {
  return reserveAiSpend(getTestDb(), {
    now,
    kind: 'text_screen',
    target,
    model: 'fixture-model',
    reservedMicroUsd,
    budgetMicroUsd,
  });
}

describe('the AI spend ledger', () => {
  it('names the month by its first day in UTC', () => {
    expect(monthOf(NOW)).toBe('2027-03-01');
    expect(monthOf(new Date('2027-03-31T23:59:59.999Z'))).toBe('2027-03-01');
    expect(monthOf(new Date('2027-04-01T00:00:00.000Z'))).toBe('2027-04-01');
  });

  it("reserves within the month's budget", async () => {
    const ctx = { now: NOW };
    await insertAiSpend(
      getTestDb(),
      { reservedMicroUsd: 900, costMicroUsd: 600, settledAt: NOW },
      ctx,
    );
    await insertAiSpend(getTestDb(), { reservedMicroUsd: 300 }, ctx);

    const first = await reserve(50, 1_000);
    expect(first).not.toBeNull();
    const [row] = await getTestDb()
      .select()
      .from(aiSpend)
      .where(eq(aiSpend.id, first ?? ''));
    expect(row).toMatchObject({
      month: '2027-03-01',
      kind: 'text_screen',
      model: 'fixture-model',
      reservedMicroUsd: 50,
      costMicroUsd: null,
      settledAt: null,
    });
    // 600 settled + 300 open + 50 open + 200 would be 1,150.
    expect(await reserve(200, 1_000)).toBeNull();
    expect(await getTestDb().select().from(aiSpend)).toHaveLength(3);
  });

  it('settles once', async () => {
    const id = await reserve(500, 10_000);
    expect(id).not.toBeNull();
    const spendId = id ?? '';
    const first = await getTestDb().transaction((tx) =>
      settleAiSpend(tx, spendId, {
        costMicroUsd: 120,
        inputTokens: 2200,
        outputTokens: 40,
        now: NOW,
      }),
    );
    const second = await getTestDb().transaction((tx) =>
      settleAiSpend(tx, spendId, { costMicroUsd: 999, inputTokens: 1, outputTokens: 1, now: NOW }),
    );
    expect([first, second]).toEqual([true, false]);
    const [row] = await getTestDb().select().from(aiSpend).where(eq(aiSpend.id, spendId));
    expect(row).toMatchObject({
      costMicroUsd: 120,
      inputTokens: 2200,
      outputTokens: 40,
      settledAt: NOW,
    });
  });

  it('months are separate', async () => {
    await insertAiSpend(
      getTestDb(),
      { reservedMicroUsd: 1_000, costMicroUsd: 1_000, settledAt: new Date('2027-02-20T00:00:00Z') },
      { now: new Date('2027-02-20T00:00:00Z') },
    );
    await insertAiSpend(
      getTestDb(),
      { reservedMicroUsd: 1_000 },
      { now: new Date('2027-02-28T00:00:00Z') },
    );
    expect(await reserve(1_000, 1_000)).not.toBeNull();
    expect(await reserve(1, 1_000)).toBeNull();
  });

  it('a bio reservation carries no user id', async () => {
    const bio = await reserve(10, 1_000, { targetType: 'user', targetId: null });
    expect(bio).not.toBeNull();
    await expect(reserve(10, 1_000, { targetType: 'user', targetId: newId() })).rejects.toThrow();
    const rows = await getTestDb().select().from(aiSpend);
    expect(rows.map((row) => [row.targetType, row.targetId])).toEqual([['user', null]]);
  });

  it('two reservations at once cannot overspend', async () => {
    const results = await Promise.all([reserve(600, 1_000), reserve(600, 1_000)]);
    expect(results.filter((id) => id !== null)).toHaveLength(1);
    expect(await getTestDb().select().from(aiSpend)).toHaveLength(1);
  });
});
