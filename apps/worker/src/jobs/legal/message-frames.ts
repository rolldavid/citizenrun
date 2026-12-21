import { emitEvent } from '@citizenrun/db';
import type { StoredMessageStatus, Tx } from '@citizenrun/db';

/**
 * The frames of a removed message (03d 7.3 row E-06), in `tx`: `message` to the sender, and to the
 * other member when the message was delivered (`sent` or `hidden`). Ids only, sent at commit.
 */
export async function emitMessageRemoved(
  tx: Tx,
  m: {
    id: string;
    conversationId: string;
    senderId: string;
    otherId: string;
    status: StoredMessageStatus;
  },
): Promise<void> {
  await emitEvent(tx, { u: m.senderId, t: 'message', c: m.conversationId, m: m.id });
  if (m.status === 'sent' || m.status === 'hidden') {
    await emitEvent(tx, { u: m.otherId, t: 'message', c: m.conversationId, m: m.id });
  }
}
