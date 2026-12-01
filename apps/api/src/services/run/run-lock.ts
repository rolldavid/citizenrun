import type { Tx } from '@citizenrun/db';
import { sql } from 'drizzle-orm';

/**
 * Serialises one user's Run taps and public toggles inside their transactions, so the counted
 * limits hold under concurrent requests and a second tap on one office finds the open row.
 * The lock is released at commit or rollback.
 */
export async function lockRunState(tx: Tx, userId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('run:' || ${userId}, 0))`);
}
