import { conversations, selectPushPreview, users, visibleConversation } from '@citizenrun/db';
import { resolveNotificationSetting, resolveNotificationSettings } from '@citizenrun/shared';
import type { JobPayload } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { JobContext } from '../../context.ts';
import type { PushMessage } from '../../lib/push.ts';
import { messagePushFields, renderMessagePush } from '../../lib/push-text/message.ts';
import { loadRecipient, loadTokens, sendAndRecord, translatorFor } from './push.ts';
import { splitByQuietHours } from './quiet-hours.ts';

// L-message-push: J-notify.push for one message. The preview is read at send time and lives only
// in the outgoing push: it is never logged, stored, or put in a payload, a ticket or an alert.

type MessagePush = Extract<JobPayload<'notify.push'>, { kind: 'message' }>;

type Subject = {
  id: string;
  conversation_id: string;
  sender_id: string;
  status: string;
  removed: boolean;
  has_photo: boolean;
  has_shared: boolean;
  conversation_status: string;
  sender_handle: string;
  muted: boolean;
  unread: boolean;
  visible: boolean;
  newest_from_sender: boolean;
};

const c = alias(conversations, 'c');
const s = alias(users, 's');

// Step 1: the message, its conversation, its sender and the recipient's member row in one read,
// with no text column. Null when the recipient is not a member or the message does not exist.
async function loadSubject(
  ctx: JobContext,
  messageId: string,
  recipientId: string,
): Promise<Subject | null> {
  // index: messages_pkey; the newest test: messages_thread
  const [row] = await ctx.db.execute<Subject>(
    sql`select m.id, m.conversation_id, m.sender_id, m.status, m.deleted_at is not null as removed,
               m.media_key is not null as has_photo, m.shared_type is not null as has_shared,
               ${c.status} as conversation_status, ${s.handle} as sender_handle, rm.muted,
               (rm.last_read_id is null or rm.last_read_id < m.id) as unread,
               ${visibleConversation(recipientId, c, s)} as visible,
               not exists (select 1 from messages n
                           where n.conversation_id = m.conversation_id
                             and n.sender_id = m.sender_id
                             and n.status = 'sent' and n.deleted_at is null
                             and n.id > m.id) as newest_from_sender
        from messages m
        join ${conversations} ${c} on ${c.id} = m.conversation_id
        join ${users} ${s} on ${s.id} = m.sender_id
        join conversation_members rm on rm.conversation_id = ${c.id}
                                    and rm.user_id = ${recipientId}::uuid
        where m.id = ${messageId}::uuid`,
    'objects',
  );
  return row ?? null;
}

// P-01 to P-04 and P-06, and for a deferred push the newest-unread rule (PCM-24).
function mayPush(subject: Subject, recipientId: string, deferred: boolean): boolean {
  return (
    subject.sender_id !== recipientId &&
    subject.status === 'sent' &&
    !subject.removed &&
    subject.conversation_status === 'active' &&
    subject.visible &&
    !subject.muted &&
    subject.unread &&
    (!deferred || subject.newest_from_sender)
  );
}

/** J-notify.push for kind 'message': checks P-01 to P-07, quiet hours, the newest-unread rule for a deferred job, then the send. */
export async function pushMessage(
  payload: { messageId: string; recipientId: string; sessionIds: string[] | null },
  ctx: JobContext,
): Promise<void> {
  const now = ctx.now();
  const { messageId, recipientId, sessionIds } = payload;
  // Step 1: the recipient is active (P-03), then the message's checks.
  const recipient = await loadRecipient(ctx, recipientId);
  if (recipient?.status !== 'active') {
    return;
  }
  const subject = await loadSubject(ctx, messageId, recipient.id);
  if (subject === null || !mayPush(subject, recipient.id, sessionIds !== null)) {
    return;
  }
  // Step 2 (P-05).
  if (!resolveNotificationSetting(recipient.notification_settings, 'message', 'push')) {
    return;
  }
  const previewsOn = resolveNotificationSettings(recipient.notification_settings).messagePreviews;
  // Step 3 (P-07): no device, no push and no ticket.
  const tokens = await loadTokens(ctx, recipient.id, sessionIds, 'message');
  if (tokens.length === 0) {
    return;
  }

  // Step 4 (D-238): quiet devices get this job again at the end of their quiet hours.
  const split = splitByQuietHours(tokens, now);
  const deferred = split.deferred.map((group) => ({
    at: group.at,
    payload: {
      kind: 'message',
      messageId,
      recipientId: recipient.id,
      sessionIds: group.sessionIds,
    } satisfies MessagePush,
  }));
  if (split.awake.length === 0) {
    await ctx.db.transaction(async (tx) => {
      for (const resend of deferred) {
        await ctx.enqueue('notify.push', resend.payload, { tx, startAfter: resend.at });
      }
    });
    return;
  }

  // Step 5: the text, read now through the message-body module only when previews are on.
  let previewText: string | null = null;
  if (previewsOn) {
    const preview = await selectPushPreview(ctx.db, messageId);
    if (preview === null) {
      return;
    }
    previewText = preview.text;
  }
  const rendered = renderMessagePush(
    {
      senderHandle: subject.sender_handle,
      previewText,
      hasPhoto: subject.has_photo,
      hasShared: subject.has_shared,
      previewsOn,
    },
    translatorFor(recipient.locale),
  );
  const fields = messagePushFields(subject.conversation_id);
  const messages: PushMessage[] = split.awake.map((token) => ({
    to: token.token,
    ...rendered,
    ...fields,
  }));

  // Steps 6, 7 and 9; a message has no notification row, so step 8 does not apply.
  await sendAndRecord(
    ctx,
    { type: 'message', messages, ticketNotificationId: null, carried: [], deferred },
    now,
  );
}
