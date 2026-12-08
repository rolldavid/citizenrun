import type { AiUsage } from '@citizenrun/ai';
import { aiSpend } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { newId } from '@citizenrun/shared';
import { and, eq, isNull, sql } from 'drizzle-orm';

// The worker's reserve-then-settle ledger for AI screening (D-283, T-ai_spend). A call is reserved
// at its worst case before it is sent, in its own transaction, and settled at its real cost in the
// transaction that applies its verdict. A bio is booked as `{ 'user', null }`, so no row holds a
// user id.

export type AiSpendKind = 'text_screen' | 'photo_screen';
export type AiSpendTarget = {
  targetType: 'post' | 'post_media' | 'comment' | 'user' | null;
  targetId: string | null;
};
/** What a settled row records: the cost and the token counts, or 0 and nulls for a failed call. */
export type AiSettlement = {
  costMicroUsd: number;
  inputTokens: number | null;
  outputTokens: number | null;
  now: Date;
};

/** The first day of now's month in UTC, as YYYY-MM-01. */
export function monthOf(now: Date): string {
  return `${now.toISOString().slice(0, 7)}-01`;
}

/**
 * Inserts the reservation and returns its id, or null when the month's settled cost plus open
 * reservations plus this one would pass the budget. The month's advisory lock serialises the check
 * and the insert, so two jobs cannot both pass it.
 */
export async function reserveAiSpend(
  db: Db,
  input: {
    now: Date;
    kind: AiSpendKind;
    target: AiSpendTarget;
    model: string;
    reservedMicroUsd: number;
    budgetMicroUsd: number;
  },
): Promise<string | null> {
  const month = monthOf(input.now);
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`ai_spend:${month}`}))`);
    // index: ai_spend_month
    const [row] = await tx.execute<{ total: number }>(
      sql`select coalesce(sum(case when settled_at is null then reserved_micro_usd
                                   else cost_micro_usd end), 0)::float8 as total
          from ai_spend where month = ${month}::date`,
      'objects',
    );
    const total = row?.total ?? 0;
    if (total + input.reservedMicroUsd > input.budgetMicroUsd) {
      return null;
    }
    const id = newId();
    await tx.insert(aiSpend).values({
      id,
      month,
      kind: input.kind,
      targetType: input.target.targetType,
      targetId: input.target.targetId,
      model: input.model,
      reservedMicroUsd: input.reservedMicroUsd,
    });
    return id;
  });
}

/** Settles a reservation once, in the caller's transaction; false when it was already settled. */
export async function settleAiSpend(tx: Tx, id: string, settled: AiSettlement): Promise<boolean> {
  const changed = await tx
    .update(aiSpend)
    .set({
      costMicroUsd: settled.costMicroUsd,
      inputTokens: settled.inputTokens,
      outputTokens: settled.outputTokens,
      settledAt: settled.now,
    })
    .where(and(eq(aiSpend.id, id), isNull(aiSpend.settledAt)))
    .returning({ id: aiSpend.id });
  return changed.length > 0;
}

/**
 * The settlement of one answered call: its cost, the input tokens with the cache writes and reads
 * counted in, and the output tokens; both counts null when the provider reported no usage.
 */
export function settlementOf(
  result: { costMicroUsd: number; usage: AiUsage | null },
  now: Date,
): AiSettlement {
  const { usage } = result;
  if (usage === null) {
    return { costMicroUsd: result.costMicroUsd, inputTokens: null, outputTokens: null, now };
  }
  return {
    costMicroUsd: result.costMicroUsd,
    inputTokens:
      usage.inputTokens +
      usage.cacheWrite5mTokens +
      usage.cacheWrite1hTokens +
      usage.cacheReadTokens,
    outputTokens: usage.outputTokens,
    now,
  };
}

/** The settlement of a call that was never answered: 0, with no token counts. */
export function unansweredSettlement(now: Date): AiSettlement {
  return { costMicroUsd: 0, inputTokens: null, outputTokens: null, now };
}

/** Settles a reservation at 0 in a statement of its own, for a call that failed before a verdict. */
export async function settleUnanswered(db: Db, id: string, now: Date): Promise<void> {
  await db.transaction((tx) => settleAiSpend(tx, id, unansweredSettlement(now)));
}
