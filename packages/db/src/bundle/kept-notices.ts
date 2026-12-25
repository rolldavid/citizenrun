import { KindBundleStatsSchema } from '@citizenrun/shared/kinds';
import type { KindBundleStats } from '@citizenrun/shared/kinds';
import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import { NOTICE_LIFE_MS } from './notice-wait.ts';

// A bundle loaded again finds its rows in place, so nothing is new to that load; the notices of its
// earlier load may still be waiting, and they read their ids from the bundle's stats (D-1115).

/**
 * The lists a kind bundle's stats carry for its notices: this load's own ids, then those the same
 * bundle's last load stored, while a notice of that load can still be waiting (`loaded_at` is that
 * load's time, also through a hold). At most `max` a key.
 */
export async function withKeptNotices(
  tx: Db | Tx,
  input: {
    bundleId: string;
    now: Date;
    field: 'new_roll_calls' | 'new_money_people';
    max: number;
  },
  fresh: Readonly<Record<string, readonly string[]>>,
): Promise<Record<string, string[]>> {
  const since = new Date(input.now.getTime() - NOTICE_LIFE_MS).toISOString();
  // index: data_bundles_pkey
  const [row] = await tx.execute<{ stats: unknown }>(
    sql`select stats from data_bundles
        where id = ${input.bundleId}::uuid and loaded_at >= ${since}::timestamptz`,
    'objects',
  );
  const read = KindBundleStatsSchema.safeParse(row?.stats);
  const stored: KindBundleStats['new_roll_calls'] = read.success ? read.data[input.field] : {};
  const lists: Record<string, string[]> = {};
  for (const key of new Set([...Object.keys(fresh), ...Object.keys(stored ?? {})])) {
    const ids = new Set([...(fresh[key] ?? []), ...(stored?.[key] ?? [])]);
    lists[key] = [...ids].slice(0, input.max);
  }
  return lists;
}
