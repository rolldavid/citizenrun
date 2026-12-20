import type { OsEvent } from '@citizenrun/shared';
import { OS_EVENTS_CHANNEL, OsEventSchema } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Tx } from './client.ts';

// L-emit-event and L-counterpart-unread. The only code outside tests that calls pg_notify. Nothing
// here logs.

/** Sends one live event when tx commits; nothing is sent if it rolls back (D-234). */
export async function emitEvent(tx: Tx, event: OsEvent): Promise<void> {
  const payload = JSON.stringify(OsEventSchema.parse(event));
  await tx.execute(sql`select pg_notify(${OS_EVENTS_CHANNEL}, ${payload})`);
}

/** Sends `unread` to every user who shares a conversation with `userId` (D-467). */
export async function notifyCounterparts(tx: Tx, userId: string): Promise<void> {
  // index: conversation_members_user
  const rows = await tx.execute<{ other: string }>(
    sql`select distinct case when c.user_a = ${userId}::uuid then c.user_b else c.user_a end as other
        from conversation_members cm
        join conversations c on c.id = cm.conversation_id
        where cm.user_id = ${userId}::uuid
        order by other`,
    'objects',
  );
  for (const row of rows) {
    await emitEvent(tx, { u: row.other, t: 'unread' });
  }
}
