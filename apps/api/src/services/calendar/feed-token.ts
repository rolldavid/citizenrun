import { users } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { eq, sql } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import { calendarTokenHash, feedUrls, newCalendarToken } from './calendar-token.ts';

// E-CAL-03 to E-CAL-05: the feed token is stored only as its hash; the token itself lives only in
// rotateCalendarToken's return value (INV-40).

/** E-CAL-03: whether the viewer has a feed. */
export async function getCalendarTokenStatus(
  db: Db,
  viewerId: string,
): Promise<{ enabled: boolean }> {
  // index: users_pkey
  const [row] = await db
    .select({ enabled: sql<boolean>`${users.calendarTokenHash} is not null` })
    .from(users)
    .where(eq(users.id, viewerId));
  return { enabled: row?.enabled ?? false };
}

/** E-CAL-04: a new token replaces the previous one at once; the URLs are returned once. */
export async function rotateCalendarToken(
  deps: Deps,
  viewerId: string,
): Promise<{ url: string; webcalUrl: string }> {
  const token = newCalendarToken();
  // index: users_pkey
  await deps.db
    .update(users)
    .set({ calendarTokenHash: calendarTokenHash(token) })
    .where(eq(users.id, viewerId));
  return feedUrls(deps.env.PUBLIC_URL, token);
}

/** E-CAL-05: forgets the token's hash; disabling a disabled feed succeeds. */
export async function disableCalendarToken(db: Db, viewerId: string): Promise<void> {
  // index: users_pkey
  await db.update(users).set({ calendarTokenHash: null }).where(eq(users.id, viewerId));
}
