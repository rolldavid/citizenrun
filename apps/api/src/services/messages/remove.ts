import { emitEvent, removeMessage } from '@citizenrun/db';
import { ApiError, decideAction } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import type { Viewer } from '../../middleware/session.ts';
import { loadConversationForViewer } from './read.ts';
import { isVisibleMessage } from './state.ts';

// E-MSG-06: removal for both members, through the message-body module only (D-488). No statement
// here reads a body or a preview, and none is logged.

type MessageFacts = {
  id: string;
  senderId: string;
  status: 'processing' | 'sent' | 'hidden' | 'blocked';
  removed: boolean;
};

/** E-MSG-06: the sender removes their own message for both members, through removeMessage only (D-488). */
export async function removeOwnMessage(
  deps: Deps,
  viewer: Viewer,
  messageId: string,
): Promise<void> {
  const viewerId = viewer.userId;
  // index: messages_pkey
  const [found] = await deps.db.execute<{ conversationId: string }>(
    sql`select conversation_id as "conversationId" from messages where id = ${messageId}::uuid`,
    'objects',
  );
  if (found === undefined) {
    throw new ApiError('not_found');
  }
  await deps.db.transaction(async (tx) => {
    const row = await loadConversationForViewer(tx, {
      viewerId,
      conversationId: found.conversationId,
      forUpdate: true,
    });
    if (row === null) {
      throw new ApiError('not_found');
    }
    // index: messages_pkey
    const [message] = await tx.execute<MessageFacts>(
      sql`select id, sender_id as "senderId", status, (deleted_at is not null) as removed
          from messages where id = ${messageId}::uuid`,
      'objects',
    );
    // A message the viewer cannot see (another member's processing or blocked photo, or one
    // before the viewer's cleared_at) answers exactly as a missing id: 404 before 403.
    const visible =
      message !== undefined &&
      (await isVisibleMessage(tx, {
        conversationId: row.id,
        viewerId,
        clearedAt: row.viewer.clearedAt,
        messageId,
      }));
    if (message === undefined || !visible) {
      throw new ApiError('not_found');
    }
    const decided = decideAction(message.senderId === viewerId ? 'remove_own' : 'remove_other', {
      visible: true,
      status: row.status,
      viewerIsRequester: row.requestedBy === viewerId,
    });
    if (!decided.ok) {
      throw new ApiError(decided.code);
    }
    // Idempotency: a removed message answers 204 again with no write and no event.
    if (message.removed) {
      return;
    }
    await removeMessage(tx, messageId);
    // E-06: the other member only when the message was delivered. A processing photo is left to
    // the media job, which discards it.
    await emitEvent(tx, { u: viewerId, t: 'message', c: row.id, m: messageId });
    if (message.status === 'sent' || message.status === 'hidden') {
      await emitEvent(tx, { u: row.other.userId, t: 'message', c: row.id, m: messageId });
    }
  });
}
