import type { Tx } from '@citizenrun/db';
import { RETURN_SECONDS } from '@citizenrun/messaging/server/protected';
import { sql } from 'drizzle-orm';

const MS_PER_SECOND = 1000;

/**
 * Where somebody came back into their private chats with a passkey less than an hour ago, as its session, and
 * when that hour is over (D-1262). Null where nobody did, or where that place is signed out. The caller holds
 * the account's row.
 */
export async function returnedPlace(
  tx: Tx,
  { accountId, now }: { accountId: string; now: Date },
): Promise<{ sessionId: string; until: Date } | null> {
  // index: chat_identities_current, chat_devices_pkey, sessions_pkey
  const [row] = await tx.execute<{ sessionId: string; at: Date | string }>(
    sql`select s.id as "sessionId", i.returned_at as at
        from chat_identities i
        join chat_devices d on d.id = i.returned_id
        join sessions s on s.id = d.session_id and s.user_id = i.account_id
        where i.account_id = ${accountId}::uuid and i.state = 'current'`,
    'objects',
  );
  if (row === undefined) {
    return null;
  }
  const until = new Date(new Date(row.at).getTime() + RETURN_SECONDS * MS_PER_SECOND);
  return until > now ? { sessionId: row.sessionId, until } : null;
}
