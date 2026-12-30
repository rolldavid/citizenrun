import type { Db, Tx } from '@citizenrun/db';
import { ApiError } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Viewer } from '../../middleware/session.ts';

/** The device this session is tied to, for a read or before a write: it holds nothing. */
export async function deviceIdOf(
  db: Db | Tx,
  viewer: Pick<Viewer, 'userId' | 'sessionId'>,
): Promise<string> {
  // index: chat_devices_session
  const [row] = await db.execute<{ id: string }>(
    sql`select id from chat_devices
        where session_id = ${viewer.sessionId}::uuid and account_id = ${viewer.userId}::uuid
          and status = 'active'`,
    'objects',
  );
  if (row === undefined) {
    throw new ApiError('device_not_active');
  }
  return row.id;
}
