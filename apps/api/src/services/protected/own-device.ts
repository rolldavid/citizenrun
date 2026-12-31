import type { Db, Tx } from '@citizenrun/db';
import { ApiError } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Viewer } from '../../middleware/session.ts';

/**
 * Whether the request comes from the device of its session, by its own word: another tab of a browser may
 * have signed somebody else in since. An older version of the app names none.
 */
export const isNamed = ({ namedDevice }: Pick<Viewer, 'namedDevice'>, device: string): boolean =>
  namedDevice === undefined || namedDevice === device;

/** The device this session is tied to, for a read or before a write: it holds nothing. */
export async function deviceIdOf(
  db: Db | Tx,
  viewer: Pick<Viewer, 'userId' | 'sessionId' | 'namedDevice'>,
): Promise<string> {
  // index: chat_devices_session
  const [row] = await db.execute<{ id: string }>(
    sql`select id from chat_devices
        where session_id = ${viewer.sessionId}::uuid and account_id = ${viewer.userId}::uuid
          and status = 'active'`,
    'objects',
  );
  if (row === undefined || !isNamed(viewer, row.id)) {
    throw new ApiError('device_not_active');
  }
  return row.id;
}
