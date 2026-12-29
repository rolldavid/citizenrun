import { users } from '@citizenrun/db';
import type { Tx } from '@citizenrun/db';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

/**
 * Replaces the user's `user_districts` rows by `districtIds`; an empty list forgets them. The user's
 * row is locked first, so a second change sent at the same time waits for this one and then replaces
 * its districts instead of adding to them. When the set of districts changes, the suggestions made
 * from the old ones go with them; the next J-suggestions.build writes new ones. True when what the
 * feed reads of the location is changed: the set of districts, or a stale mark that the caller now
 * clears. No id is ever logged.
 */
export async function replaceDistricts(
  tx: Tx,
  input: { userId: string; districtIds: readonly string[]; now?: Date },
): Promise<boolean> {
  const { userId, districtIds } = input;
  // index: users_pkey
  const [user] = await tx.execute<{ stale: boolean }>(
    sql`select districts_stale_at is not null as stale from users where id = ${userId} for update`,
    'objects',
  );
  // index: user_districts_pkey
  const removed = await tx.execute<{ district_id: string }>(
    sql`delete from user_districts where user_id = ${userId} returning district_id`,
    'objects',
  );
  if (districtIds.length > 0) {
    await tx.execute(
      sql`insert into user_districts (user_id, district_id, created_at)
          select ${userId}::uuid, unnest(${sql.param(districtIds)}::uuid[]), ${input.now ?? sql`now()`}::timestamptz
          on conflict do nothing`,
    );
  }
  const before = new Set(removed.map((row) => row.district_id));
  const after = new Set(districtIds);
  const same = before.size === after.size && [...after].every((id) => before.has(id));
  if (!same) {
    // index: suggestions_pkey
    await tx.execute(
      sql`delete from suggestions
          where user_id = ${userId}
            and reason in ('declared_in_district', 'posts_in_district', 'candidate_in_district', 'candidate_on_issue')`,
    );
  }
  return !same || user?.stale === true;
}

/** `users.feed_revision` for an update: one more when what the feed is made from changed, else as it is. */
export function feedRevisionAfter(changed: boolean): SQL {
  return changed ? sql`${users.feedRevision} + 1` : sql`${users.feedRevision}`;
}
