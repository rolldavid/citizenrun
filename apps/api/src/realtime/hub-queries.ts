import type { Db } from '@citizenrun/db';
import { sql } from 'drizzle-orm';

/** The ids among sessionIds whose session is live; suspended users stay live, deleting users do not. Empty input: empty set, no query. */
export async function selectLiveSessionIds(
  db: Db,
  sessionIds: readonly string[],
): Promise<Set<string>> {
  if (sessionIds.length === 0) {
    return new Set();
  }
  // index: sessions primary key
  const rows = await db.execute<{ id: string }>(
    sql`select s.id from sessions s join users u on u.id = s.user_id where s.id = any(${sql.param([...sessionIds])}::uuid[]) and s.expires_at > now() and s.created_at > now() - interval '1 year' and u.status <> 'deleting'`,
    'objects',
  );
  return new Set(rows.map((row) => row.id));
}
