import { sql } from 'drizzle-orm';
import type { Tx } from '../client.ts';

/**
 * L-power-search: powers.search from the name (A), the description (B) and every phrase (B), with
 * the text-search configuration 'english' passed explicitly (D-292). The load runs it after writing
 * phrases, and a revert after restoring them.
 */
export async function refreshPowerSearch(tx: Tx): Promise<void> {
  await tx.execute(
    sql`update powers p
        set search =
              setweight(to_tsvector('english', p.name), 'A')
           || setweight(to_tsvector('english', p.description), 'B')
           || setweight(to_tsvector('english', array_to_string(p.phrases, ' . ')), 'B')`,
  );
}
