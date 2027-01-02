import { setAside } from '@citizenrun/db';
import type { Enqueue, Tx } from '@citizenrun/db';
import { sql } from 'drizzle-orm';

// Which device of the list a browser's store of private chats belongs to (D-1271). It outlives the session, so
// taking a device off closes its store also where nobody is signed in there any more.

/**
 * Writes the device down beside each store that had its part last in the session of one. A session without a
 * device takes nothing away.
 */
export async function noteStoreDevices(tx: Tx, accountId: string): Promise<void> {
  // index: chat_stores_pkey, chat_devices_session
  await tx.execute(
    sql`update chat_stores s set device_id = d.id
        from chat_devices d
        where s.account_id = ${accountId}::uuid and d.session_id = s.session_id
          and d.account_id = s.account_id and d.status = 'active'
          and s.device_id is distinct from d.id`,
  );
}

/** A device that has new keys is the same browser under a new id. */
export async function moveStoreDevice(
  tx: Tx,
  { accountId, from, to }: { accountId: string; from: string; to: string },
): Promise<void> {
  // index: chat_stores_pkey
  await tx.execute(
    sql`update chat_stores set device_id = ${to}::uuid
        where account_id = ${accountId}::uuid and device_id = ${from}::uuid`,
  );
}

/**
 * Sets the stores aside of the devices that went off the list at `now`, the time of the running transaction:
 * closed by their person, or by a fresh start. Never that of the session at hand, where the person is.
 */
export async function closeStoresOfRemoved(
  tx: Tx,
  input: { accountId: string; sessionId: string; isFreshStart: boolean; now: Date },
  enqueue: Enqueue,
): Promise<void> {
  const { accountId, sessionId, isFreshStart, now } = input;
  // index: chat_stores_pkey, chat_devices_pkey
  const stores = await tx.execute<{ id: string; goes: boolean }>(
    sql`select s.id, s.session_id is distinct from ${sessionId}::uuid
                 and exists (select 1 from chat_devices d
                             where d.id = s.device_id and d.account_id = s.account_id
                               and d.status = 'removed'
                               and d.removed_at = ${now.toISOString()}::timestamptz) as goes
        from chat_stores s where s.account_id = ${accountId}::uuid`,
    'objects',
  );
  if (!stores.some(({ goes }) => goes)) {
    return;
  }
  const keep = stores.filter(({ goes }) => !goes).map(({ id }) => id);
  const cause = isFreshStart ? 'fresh_start' : null;
  await setAside(tx, { accountId, which: { keep }, cause }, enqueue);
}
