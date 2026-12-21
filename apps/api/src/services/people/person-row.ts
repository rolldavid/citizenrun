import type { Tx } from '@citizenrun/db';
import { ApiError } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { resolvePerson } from './resolve-person.ts';

// The person row the candidate routes act on (E-PPL-03 to E-PPL-07): the survivor of
// L-person-resolve, read with its owner and links, locked for the transaction when asked.

/** The columns the person routes act on. `photo_pending_key` is never read here (INV-41). */
export type PersonRow = {
  id: string;
  claimedBy: string | null;
  retired: boolean;
  website: string | null;
  donateUrl: string | null;
  volunteerUrl: string | null;
  /** people.pending_links as stored. */
  pendingLinks: unknown;
};

/** The surviving person of `id`, or 404 `not_found`; `lock` takes the row lock (`for update`). */
export async function personRowOf(
  tx: Tx,
  id: string,
  options: { lock: boolean } = { lock: false },
): Promise<PersonRow> {
  const resolved = await resolvePerson(tx, id);
  if (resolved === null) {
    throw new ApiError('not_found');
  }
  const lock = options.lock ? sql`for update` : sql``;
  // index: people_pkey
  const rows = await tx.execute<PersonRow>(
    sql`select id, claimed_by as "claimedBy", retired_at is not null as retired, website,
               donate_url as "donateUrl", volunteer_url as "volunteerUrl",
               pending_links as "pendingLinks"
        from people
        where id = ${resolved.id}::uuid
        ${lock}`,
    'objects',
  );
  const row = rows[0];
  if (row === undefined) {
    throw new ApiError('not_found');
  }
  return row;
}
