import { sql } from 'drizzle-orm';
import type { Tx } from '../client.ts';

/**
 * Holds, until the caller's transaction ends, the lock of each keyed identity hash
 * (T-banned_identities). A sign-up takes it before it looks for a ban and creates an account; the
 * deletion that writes a ban takes it before it writes and then looks for an account made
 * meanwhile. So whichever comes second sees the other. Take every hash of a transaction in one
 * call, before any `users` row: the hashes are locked in one order, so two callers never wait on
 * each other.
 */
export async function lockIdentityHashes(tx: Tx, hashes: readonly string[]): Promise<void> {
  for (const hash of [...new Set(hashes)].sort()) {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended('identity:' || ${hash}::text, 0))`,
    );
  }
}
