import type { Db, Tx } from '@citizenrun/db';
import { sql } from 'drizzle-orm';

// The hash block-list of D-353: intimate images an admin has listed. The original's SHA-256 is
// matched exactly; the photo function's difference hash is matched within a few bits. Every photo
// path calls these two functions.

/** The largest Hamming distance between two difference hashes that still counts as a match. */
export const HAMMING_NEAR = 4; // D-353

/** True when the SHA-256 (lower-case hex) is listed (index media_hash_blocklist_one_sha256). */
export async function isExactBlocked(db: Db | Tx, sha256: string): Promise<boolean> {
  const [row] = await db.execute<{ found: boolean }>(
    sql`select exists (select 1 from media_hash_blocklist where sha256 = ${sha256}) as found`,
    'objects',
  );
  return row?.found === true;
}

/**
 * True when a listed difference hash is within HAMMING_NEAR bits of `dhash`. The list is read
 * whole; the hash goes as a decimal string cast to bigint, since a JavaScript number would lose
 * its low bits.
 */
export async function isNearBlocked(db: Db | Tx, dhash: bigint): Promise<boolean> {
  const [row] = await db.execute<{ found: boolean }>(
    sql`select exists (
          select 1 from media_hash_blocklist
          where dhash is not null
            and bit_count((dhash # ${dhash.toString()}::bigint)::bit(64)) <= ${HAMMING_NEAR}
        ) as found`,
    'objects',
  );
  return row?.found === true;
}
