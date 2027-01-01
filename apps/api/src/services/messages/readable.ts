import type { Db, Tx } from '@citizenrun/db';
import { ApiError } from '@citizenrun/shared';
import { isPartOpen } from '../protected/open.ts';

/**
 * 409 chat_protected once private chats are open: readable messages are taken until then, and never
 * again, from nobody. Asked before the work, and once more in the transaction that holds the
 * conversation, so that no process goes on by what it knew before.
 */
export async function refuseReadable(db: Db | Tx): Promise<void> {
  if (await isPartOpen(db, 'protected_chats')) {
    throw new ApiError('chat_protected');
  }
}
