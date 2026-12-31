import type { Db, Tx } from '@citizenrun/db';
import { ApiError } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';

// Whether readable private messages are still taken. The switch opens protected chats and can pause them.
// It never brings readable messages back: from the first protected chat of two on there are none, for
// nobody. Read from the tables each time, so that no process goes on by what it knew before.

export type ReadableState = 'taken' | 'protected' | 'paused';

type Found = { isOn: boolean; hasBegun: boolean };

const stateOf = (row: Found | undefined): ReadableState => {
  if (row?.isOn === true) {
    return 'protected';
  }
  return row?.hasBegun === true ? 'paused' : 'taken';
};

export async function readableState(db: Db | Tx): Promise<ReadableState> {
  // index: app_flags_pkey, chat_queues_conversation
  const [row] = await db.execute<Found>(
    sql`select exists (select 1 from app_flags where key = 'protected_chats' and enabled) as "isOn",
               exists (select 1 from chat_queues where conversation_id is not null) as "hasBegun"`,
    'objects',
  );
  return stateOf(row);
}

/** The same for private groups, which open and close by a switch of their own. */
async function groupState(db: Db | Tx): Promise<ReadableState> {
  // index: app_flags_pkey, chat_queues_room
  const [row] = await db.execute<Found>(
    sql`select (select count(*) = 2 from app_flags
                where key in ('protected_chats', 'protected_groups') and enabled) as "isOn",
               exists (select 1 from chat_queues where room_id is not null) as "hasBegun"`,
    'objects',
  );
  return stateOf(row);
}

const refuse = (state: ReadableState): void => {
  if (state !== 'taken') {
    throw new ApiError(state === 'protected' ? 'chat_protected' : 'protected_paused');
  }
};

/**
 * 409 chat_protected while protected chats are open, 503 protected_paused while they are closed again.
 * Asked before the work, and once more in the transaction that holds the conversation.
 */
export async function refuseReadable(db: Db | Tx): Promise<void> {
  refuse(await readableState(db));
}

/** The same for a message into a private group. A discussion is public and stays readable. */
export async function refuseReadableInGroup(db: Db | Tx): Promise<void> {
  refuse(await groupState(db));
}
