import { emitEvent, settleNewChat } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { ApiError, decideAction } from '@citizenrun/shared';
import type { ConversationView } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { enqueueOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import type { Viewer } from '../../middleware/session.ts';
import { getConversation, loadConversationForViewer } from './read.ts';
import type { ConversationRow } from './read.ts';
import { tellAccepted } from '../protected/host.ts';

// E-MSG-07 to E-MSG-11: accept, the silent decline, the forward-only read marker, mute and delete
// for me. Each runs in one transaction with the conversation row locked; every event is emitted
// inside it (D-234). A decline sends nothing to the requester (E-09).

type ConversationAction = Parameters<typeof decideAction>[0];

/** The common load with the row locked; null (V-05, V-06, not a member) is 404. */
async function lockConversation(
  tx: Tx,
  viewerId: string,
  conversationId: string,
): Promise<ConversationRow> {
  const row = await loadConversationForViewer(tx, { viewerId, conversationId, forUpdate: true });
  if (row === null) {
    throw new ApiError('not_found');
  }
  return row;
}

/** decideAction for the locked row; a refusal throws its code. */
function effectOf(action: ConversationAction, row: ConversationRow, viewerId: string) {
  const decided = decideAction(action, {
    visible: true,
    status: row.status,
    viewerIsRequester: row.requestedBy === viewerId,
  });
  if (!decided.ok) {
    throw new ApiError(decided.code);
  }
  return decided.effect;
}

/** E-MSG-08 steps 2 and 3, also used by E-MSG-11 on an incoming request (A-05). */
export async function applyDecline(tx: Tx, row: ConversationRow, now: Date): Promise<void> {
  const viewerId = row.viewer.userId;
  // index: conversations_pkey
  await tx.execute(
    sql`update conversations set status = 'declined', declined_at = ${now.toISOString()}::timestamptz
        where id = ${row.id}::uuid and status = 'request'`,
  );
  // greatest ignores a null: a conversation with no last message leaves the marker as it is.
  // index: conversation_members_pkey
  await tx.execute(
    sql`update conversation_members
        set last_read_id = greatest(last_read_id, ${row.lastMessageId}::uuid)
        where conversation_id = ${row.id}::uuid and user_id = ${viewerId}::uuid`,
  );
  // E-09: the decliner only.
  await emitEvent(tx, { u: viewerId, t: 'unread' });
}

/** A visible message for a member: created after the member's cleared_at, and delivered or the member's own processing or blocked photo. */
export async function isVisibleMessage(
  db: Db | Tx,
  args: { conversationId: string; viewerId: string; clearedAt: Date | null; messageId: string },
): Promise<boolean> {
  const clearedAt = args.clearedAt === null ? null : args.clearedAt.toISOString();
  // index: messages_pkey
  const rows = await db.execute<{ one: number }>(
    sql`select 1 as one from messages m
        where m.id = ${args.messageId}::uuid and m.conversation_id = ${args.conversationId}::uuid
          and m.created_at > coalesce(${clearedAt}::timestamptz, '-infinity'::timestamptz)
          and (m.status in ('sent', 'hidden')
               or (m.sender_id = ${args.viewerId}::uuid and m.status in ('processing', 'blocked')))`,
    'objects',
  );
  return rows.length > 0;
}

/** E-MSG-07: the recipient accepts a request (A-01); an active conversation answers with no change. */
export async function acceptConversation(
  deps: Deps,
  viewer: Viewer,
  conversationId: string,
): Promise<ConversationView> {
  const viewerId = viewer.userId;
  await deps.db.transaction(async (tx) => {
    const row = await lockConversation(tx, viewerId, conversationId);
    const effect = effectOf('accept', row, viewerId);
    if (effect !== 'activate') {
      return;
    }
    // index: conversations_pkey
    await tx.execute(
      sql`update conversations set status = 'active'
          where id = ${row.id}::uuid and status = 'request'`,
    );
    // E-08: the requester's view becomes active; the conversation moves to the viewer's inbox.
    await emitEvent(tx, { u: row.requestedBy, t: 'request', c: row.id });
    await emitEvent(tx, { u: viewerId, t: 'unread' });
    // Of a protected chat no notice says who is in it.
    if (!(await tellAccepted(tx, row.id, viewerId))) {
      await enqueueOf(deps)(
        'notify.event',
        { event: 'chat_started', conversationId: row.id, userId: row.requestedBy },
        { tx },
      );
    }
  });
  return getConversation(deps, viewer, conversationId);
}

/** E-MSG-08: the recipient declines a request (A-02), silently. */
export async function declineConversation(
  deps: Deps,
  viewer: Viewer,
  conversationId: string,
): Promise<void> {
  const viewerId = viewer.userId;
  await deps.db.transaction(async (tx) => {
    const row = await lockConversation(tx, viewerId, conversationId);
    effectOf('decline', row, viewerId);
    await applyDecline(tx, row, deps.clock.now());
  });
}

/** E-MSG-09: moves the viewer's read marker forward to a visible message (A-03). */
export async function markConversationRead(
  deps: Deps,
  viewer: Viewer,
  conversationId: string,
  messageId: string,
): Promise<void> {
  const viewerId = viewer.userId;
  await deps.db.transaction(async (tx) => {
    const row = await lockConversation(tx, viewerId, conversationId);
    effectOf('read', row, viewerId);
    const visible = await isVisibleMessage(tx, {
      conversationId: row.id,
      viewerId,
      clearedAt: row.viewer.clearedAt,
      messageId,
    });
    if (!visible) {
      throw new ApiError('invalid_request', { fields: { messageId: 'not_allowed' } });
    }
    // Compared as uuids in SQL: version 7 ids order by time.
    // index: conversation_members_pkey
    const changed = await tx.execute<{ one: number }>(
      sql`update conversation_members set last_read_id = ${messageId}::uuid
          where conversation_id = ${row.id}::uuid and user_id = ${viewerId}::uuid
            and (last_read_id is null or last_read_id < ${messageId}::uuid)
          returning 1 as one`,
      'objects',
    );
    await settleNewChat(tx, { userId: viewerId, conversationId: row.id });
    if (changed.length === 0) {
      return;
    }
    // E-07: no read event in a request or a declined conversation.
    await emitEvent(tx, { u: viewerId, t: 'unread' });
    if (row.status === 'active') {
      await emitEvent(tx, { u: row.other.userId, t: 'read', c: row.id, m: messageId });
    }
  });
}

/** E-MSG-10: mutes or unmutes the conversation for the viewer (A-04); no event. */
export async function updateConversation(
  deps: Deps,
  viewer: Viewer,
  conversationId: string,
  input: { muted: boolean },
): Promise<ConversationView> {
  const viewerId = viewer.userId;
  await deps.db.transaction(async (tx) => {
    const row = await lockConversation(tx, viewerId, conversationId);
    effectOf('mute', row, viewerId);
    // index: conversation_members_pkey
    await tx.execute(
      sql`update conversation_members set muted = ${input.muted}
          where conversation_id = ${row.id}::uuid and user_id = ${viewerId}::uuid`,
    );
  });
  return getConversation(deps, viewer, conversationId);
}

/** E-MSG-11: delete for me (A-05); on an incoming request it is a decline. */
export async function deleteConversation(
  deps: Deps,
  viewer: Viewer,
  conversationId: string,
): Promise<void> {
  const viewerId = viewer.userId;
  await deps.db.transaction(async (tx) => {
    const row = await lockConversation(tx, viewerId, conversationId);
    const effect = effectOf('clear', row, viewerId);
    if (effect === 'decline') {
      await applyDecline(tx, row, deps.clock.now());
      return;
    }
    // index: conversation_members_pkey
    await tx.execute(
      sql`update conversation_members
          set cleared_at = now(), last_read_id = greatest(last_read_id, ${row.lastMessageId}::uuid)
          where conversation_id = ${row.id}::uuid and user_id = ${viewerId}::uuid`,
    );
    // E-10
    await emitEvent(tx, { u: viewerId, t: 'unread' });
  });
}
