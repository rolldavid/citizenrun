import { areChatsPrivate, areGroupsPrivate } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { ApiError } from '@citizenrun/shared';

/**
 * 409 chat_protected once private chats are open: readable messages are taken until then, and never
 * again, from nobody. Asked before the work, and once more in the transaction that holds the
 * conversation, so that no process goes on by what it knew before.
 */
export async function refuseReadable(db: Db | Tx): Promise<void> {
  if (await areChatsPrivate(db)) {
    throw new ApiError('chat_protected');
  }
}

/** 409 chat_protected for a message into a private group. A discussion is public and stays readable. */
export async function refuseReadableInGroup(db: Db | Tx): Promise<void> {
  if (await areGroupsPrivate(db)) {
    throw new ApiError('chat_protected');
  }
}
