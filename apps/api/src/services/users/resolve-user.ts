import { people, users, visibleUser } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { and, eq, isNull } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

// E-USR-01 step 1: every profile route starts from the handle in its path. A missing, suspended,
// deleting or blocked user resolves to null alike, so the routes answer one 404 for all of them.

/** The profile columns the user routes read. */
export type ResolvedUser = {
  id: string;
  handle: string;
  bio: string | null;
  bioHeld: boolean;
  link: string | null;
};

const u = alias(users, 'u');

/** The user with this normalised handle whom the viewer may see (active, no block either way), or null. */
export async function resolveVisibleUser(
  db: Db | Tx,
  viewerId: string | null,
  handle: string,
): Promise<ResolvedUser | null> {
  // index: users_handle_key
  const [row] = await db
    .select({ id: u.id, handle: u.handle, bio: u.bio, bioHeld: u.bioHeld, link: u.link })
    .from(u)
    .where(and(eq(u.handle, handle), visibleUser(viewerId, u)));
  if (row === undefined || row.handle === null) {
    return null;
  }
  return { ...row, handle: row.handle };
}

/** The person the user owns (claimed_by, not retired, not merged), or null. */
export async function ownedPersonId(db: Db | Tx, userId: string): Promise<string | null> {
  // index: people_one_owner
  const [row] = await db
    .select({ id: people.id })
    .from(people)
    .where(and(eq(people.claimedBy, userId), isNull(people.retiredAt), isNull(people.mergedInto)));
  return row?.id ?? null;
}
