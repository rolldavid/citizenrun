import type { Tx } from '@citizenrun/db';
import { ApiError } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';

// L-report-context rules 1 and 2: what a message or conversation report is stored against.
// Membership is enough to report; blocks and suspensions do not apply, so "block, then report"
// works. Only ids, statuses and times are read here: the copy of the messages is the
// message-body module's.

export type MessageReportTarget = {
  storedTargetId: string;
  conversationId: string;
  kind: 'message' | 'conversation';
};

type MessageRow = {
  id: string;
  conversationId: string;
  senderId: string;
  visible: boolean;
};

async function resolveMessage(
  tx: Tx,
  reporterId: string,
  messageId: string,
): Promise<MessageReportTarget> {
  // A message the reporter sees (a visible message): delivered after the reporter's cleared_at,
  // removed ones included, or the reporter's own processing or blocked photo.
  // index: messages primary key; conversation_members primary key
  const rows = await tx.execute<MessageRow>(
    sql`select m.id, m.conversation_id as "conversationId", m.sender_id as "senderId",
               (m.created_at > coalesce(cm.cleared_at, '-infinity'::timestamptz)
                and (m.status in ('sent', 'hidden')
                     or (m.sender_id = ${reporterId}::uuid
                         and m.status in ('processing', 'blocked')))) as visible
        from messages m
        join conversation_members cm
          on cm.conversation_id = m.conversation_id and cm.user_id = ${reporterId}::uuid
        where m.id = ${messageId}::uuid`,
    'objects',
  );
  const row = rows[0];
  if (row === undefined || !row.visible) {
    throw new ApiError('not_found');
  }
  if (row.senderId === reporterId) {
    throw new ApiError('cannot_report_self');
  }
  return { storedTargetId: row.id, conversationId: row.conversationId, kind: 'message' };
}

async function resolveConversation(
  tx: Tx,
  reporterId: string,
  conversationId: string,
): Promise<MessageReportTarget> {
  // index: conversations primary key; conversation_members primary key
  const members = await tx.execute<{ id: string; clearedAt: string | null }>(
    sql`select c.id, cm.cleared_at::text as "clearedAt"
        from conversations c
        join conversation_members cm
          on cm.conversation_id = c.id and cm.user_id = ${reporterId}::uuid
        where c.id = ${conversationId}::uuid`,
    'objects',
  );
  const member = members[0];
  if (member === undefined) {
    throw new ApiError('not_found');
  }
  // The newest delivered message after the reporter's cleared_at, removed ones included; it may be
  // the reporter's own.
  // index: messages_thread
  const anchors = await tx.execute<{ id: string }>(
    sql`select id from messages
        where conversation_id = ${member.id}::uuid
          and created_at > coalesce(${member.clearedAt}::timestamptz, '-infinity'::timestamptz)
          and status in ('sent', 'hidden')
        order by id desc
        limit 1`,
    'objects',
  );
  const anchor = anchors[0];
  if (anchor === undefined) {
    throw new ApiError('report_target_empty');
  }
  return { storedTargetId: anchor.id, conversationId: member.id, kind: 'conversation' };
}

/** Throws ApiError not_found, cannot_report_self or report_target_empty. Membership is enough: blocks and suspensions do not apply. */
export async function resolveMessageReportTarget(
  tx: Tx,
  args: { reporterId: string; targetType: 'message' | 'conversation'; targetId: string },
): Promise<MessageReportTarget> {
  return args.targetType === 'message'
    ? resolveMessage(tx, args.reporterId, args.targetId)
    : resolveConversation(tx, args.reporterId, args.targetId);
}
