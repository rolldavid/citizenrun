import { sql } from 'drizzle-orm';
import type { Tx } from '../../client.ts';
import { buildSuggestionsFor } from '../../sql/suggestions.ts';
import { SEED_USER_IDS } from '../ids.ts';
import type { SeedContext, SeedStep } from '../index.ts';

// Seed step 060-feed (TEST-seed-feed): suggestions for every seed user from the suggestions build
// run in process, and personalisation off for seed_user_44. No feed event, snapshot, hide, seen
// row or affinity is written.

const SEED_USERS: readonly string[] = Object.values(SEED_USER_IDS);

/** Writes the seed users' personalisation switch and their suggestions; a re-run leaves the same rows. */
export async function seedFeed(tx: Tx, anchor: Date): Promise<void> {
  await tx.execute(
    sql`update users set personalize = (id <> ${SEED_USER_IDS['44']}::uuid)
        where id = any(${sql.param(SEED_USERS)}::uuid[])`,
  );
  await buildSuggestionsFor(tx, SEED_USERS, anchor);
}

export const step: SeedStep = {
  name: '060-feed',
  run: (tx: Tx, ctx: SeedContext) => seedFeed(tx, ctx.anchor),
};
