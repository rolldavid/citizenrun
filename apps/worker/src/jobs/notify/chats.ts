import {
  addedDiscussionsSql,
  discussionAddedRow,
  groupInvitedRow,
  listedNotificationSql,
  newChatRow,
  renewInvitation,
  openRoomSql,
  roomReplyRow,
} from '@citizenrun/db';
import type { NotificationRowInput } from '@citizenrun/db';
import type { JobPayload } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import { drop, finish, recipientsOf, writePlanned, NO_EMAIL } from './write-rows.ts';
import type { DropReason } from './write-rows.ts';

// What is told of chats. Every event holds ids only and is looked at again here: whether the person is
// still in the chat, sees who wrote and has not muted it is decided by the rule of the list itself, on
// the row that would be written.

type NotifyEventPayload = JobPayload<'notify.event'>;
export type ChatEvent = Extract<
  NotifyEventPayload,
  { event: 'chat_started' | 'discussion_added' | 'group_invited' | 'room_reply' | 'group_active' }
>;
type Of<E extends ChatEvent['event']> = Extract<ChatEvent, { event: E }>;

/** How long somebody has to open the discussions of a follow before a row tells of them. */
const ADDED_WAIT_MS = 5 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const utcDay = (at: Date): string => at.toISOString().slice(0, 10);

/** Whether Activity would list the row for the person now. */
async function wouldList(
  ctx: JobContext,
  userId: string,
  row: NotificationRowInput,
): Promise<boolean> {
  const [found] = await ctx.db.execute<{ one: number }>(
    sql`select 1 as one
        from (select ${row.type}::text as type, ${row.actorId}::uuid as actor_id,
                     ${JSON.stringify(row.target)}::jsonb as target, now() as created_at) n
        where ${listedNotificationSql(userId, { hasChats: true })}`,
    'objects',
  );
  return found !== undefined;
}

/** Writes the row for one person when Activity lists it, or says why not. */
async function tell(
  ctx: JobContext,
  event: ChatEvent['event'],
  userId: string,
  row: NotificationRowInput,
): Promise<DropReason | null> {
  const [recipient] = await recipientsOf(ctx, [userId]);
  if (recipient === undefined) {
    return 'recipient_inactive';
  }
  if (!(await wouldList(ctx, userId, row))) {
    return 'not_listed';
  }
  const inserted = await writePlanned(ctx, [{ recipient, row }], NO_EMAIL);
  finish(ctx, event, { recipients: 1, inserted });
  return null;
}

/** The first message of a conversation, or the answer to a request: told unless it was read meanwhile. */
async function chatStarted(ctx: JobContext, event: Of<'chat_started'>): Promise<DropReason | null> {
  const { conversationId, userId } = event;
  // index: conversations_pkey, conversation_members_pkey, messages_thread
  const [chat] = await ctx.db.execute<{ otherId: string; read: boolean }>(
    sql`select o.id as "otherId",
               exists (select 1 from messages m
                       where m.conversation_id = c.id and m.sender_id = o.id
                         and m.id <= me.last_read_id) as read
        from conversations c
        join conversation_members me on me.conversation_id = c.id and me.user_id = ${userId}::uuid
        join users o on o.id = case when c.user_a = ${userId}::uuid then c.user_b else c.user_a end
        where c.id = ${conversationId}::uuid`,
    'objects',
  );
  if (chat === undefined) {
    return 'gone';
  }
  if (chat.read) {
    return 'already_read';
  }
  return tell(ctx, event.event, userId, newChatRow({ conversationId, otherId: chat.otherId }));
}

/**
 * The first invitation of a day by one person is told; the others, to whatever group, wait in the
 * requests without a push. Was the first one taken back, the day's row names the one that came after it.
 */
async function groupInvited(
  ctx: JobContext,
  { event, invitationId }: Of<'group_invited'>,
  now: Date,
): Promise<DropReason | null> {
  // index: room_invitations_pkey
  const [invitation] = await ctx.db.execute<{
    roomId: string;
    inviterId: string;
    inviteeId: string;
  }>(
    sql`select room_id as "roomId", inviter_id as "inviterId", invitee_id as "inviteeId"
        from room_invitations where id = ${invitationId}::uuid`,
    'objects',
  );
  if (invitation === undefined) {
    return 'gone';
  }
  const { inviteeId, ...from } = invitation;
  const row = groupInvitedRow({ invitationId, day: utcDay(now), ...from });
  const dropped = await tell(ctx, event, inviteeId, row);
  if (dropped === null) {
    await renewInvitation(ctx.db, { userId: inviteeId, row });
  }
  return dropped;
}

type Added = { roomId: string; joinedAt: Date };

/** The user's first membership by a follow since a moment, of those that still stand. */
async function firstAdded(ctx: JobContext, userId: string, since: SQL): Promise<Added | null> {
  // index: room_members_user
  const [row] = await ctx.db.execute<{ roomId: string; joinedAt: Date }>(
    sql`select room_id as "roomId", joined_at as "joinedAt" from room_members
        where user_id = ${userId}::uuid and status = 'active' and entry = 'follow'
          and joined_at >= ${since}
        order by joined_at, room_id limit 1`,
    'objects',
  );
  return row === undefined ? null : { roomId: row.roomId, joinedAt: new Date(row.joinedAt) };
}

/**
 * One row for the discussions of a day, five minutes after the follow, and none when all were opened. An
 * event stands for every follow of its five minutes: is its own discussion left again, the next one
 * counts, and a follow of a later day gets an event of its own.
 */
async function discussionAdded(
  ctx: JobContext,
  payload: Of<'discussion_added'>,
  now: Date,
): Promise<DropReason | null> {
  const { event, userId, roomId } = payload;
  // index: room_members_pkey
  const first = await firstAdded(
    ctx,
    userId,
    sql`(select joined_at from room_members
         where room_id = ${roomId}::uuid and user_id = ${userId}::uuid)`,
  );
  if (first === null) {
    return 'gone';
  }
  const again = async (added: Added): Promise<boolean> => {
    const tellAt = new Date(added.joinedAt.getTime() + ADDED_WAIT_MS);
    if (now >= tellAt) {
      return false;
    }
    await ctx.enqueue(
      'notify.event',
      { event, userId, roomId: added.roomId },
      { startAfter: tellAt },
    );
    return true;
  };
  if (await again(first)) {
    return null;
  }
  const day = utcDay(first.joinedAt);
  const nextDay = new Date(Date.parse(`${day}T00:00:00.000Z`) + DAY_MS).toISOString();
  const later = await firstAdded(ctx, userId, sql`${nextDay}::timestamptz`);
  if (later !== null && !(await again(later))) {
    await ctx.enqueue('notify.event', { event, userId, roomId: later.roomId });
  }
  // Opening a room moves the mark to its newest message; before a new one came nothing tells it apart.
  // index: room_members_user, room_members_pkey, room_messages_position
  const [unopened] = await ctx.db.execute<{ one: number }>(
    sql`select 1 as one from ${addedDiscussionsSql(userId, sql`${day}::text`)} a
        join room_members me on me.room_id = a.room_id and me.user_id = ${userId}::uuid
        where not exists (select 1 from room_messages m
                          where m.room_id = a.room_id and m.position <= me.last_read_position
                            and m.posted_at > me.joined_at)
        limit 1`,
    'objects',
  );
  if (unopened === undefined) {
    return 'already_read';
  }
  return tell(ctx, event, userId, discussionAddedRow({ day }));
}

async function roomReply(
  ctx: JobContext,
  { event, messageId }: Of<'room_reply'>,
): Promise<DropReason | null> {
  // index: room_messages_pkey, room_members_pkey
  const [reply] = await ctx.db.execute<{
    roomId: string;
    position: string;
    senderId: string;
    authorId: string;
    read: boolean;
  }>(
    sql`select m.room_id as "roomId", m.position, m.sender_id as "senderId",
               original.sender_id as "authorId", me.last_read_position >= m.position as read
        from room_messages m
        join room_messages original on original.id = m.reply_to_id
        join room_members me on me.room_id = m.room_id and me.user_id = original.sender_id
        where m.id = ${messageId}::uuid and m.position is not null
          and m.sender_id <> original.sender_id`,
    'objects',
  );
  if (reply === undefined) {
    return 'gone';
  }
  if (reply.read) {
    return 'already_read';
  }
  const { roomId, senderId } = reply;
  const position = Number(reply.position);
  return tell(ctx, event, reply.authorId, roomReplyRow({ messageId, roomId, position, senderId }));
}

/** One push for each member who has not read the group; the push job looks at what they may see. */
async function groupActive(
  ctx: JobContext,
  { event, roomId }: Of<'group_active'>,
): Promise<DropReason | null> {
  // index: room_members_room, rooms_pkey, users_pkey, push_tokens_user
  const members = await ctx.db.execute<{ userId: string }>(
    sql`select me.user_id as "userId" from room_members me
        join rooms r on r.id = me.room_id
        join users u on u.id = me.user_id and u.status = 'active'
        where me.room_id = ${roomId}::uuid and me.status = 'active' and not me.muted
          and r.kind = 'group' and ${openRoomSql('r')} and me.last_read_position < r.last_position
          and exists (select 1 from push_tokens t where t.user_id = me.user_id)
        order by me.user_id`,
    'objects',
  );
  if (members.length === 0) {
    return 'no_recipient';
  }
  await ctx.db.transaction(async (tx) => {
    for (const { userId } of members) {
      await ctx.enqueue(
        'notify.push',
        { kind: 'group_active', roomId, recipientId: userId, sessionIds: null },
        { tx },
      );
    }
  });
  finish(ctx, event, { recipients: members.length, inserted: 0 });
  return null;
}

async function handle(ctx: JobContext, event: ChatEvent, now: Date): Promise<DropReason | null> {
  switch (event.event) {
    case 'chat_started':
      return chatStarted(ctx, event);
    case 'group_invited':
      return groupInvited(ctx, event, now);
    case 'discussion_added':
      return discussionAdded(ctx, event, now);
    case 'room_reply':
      return roomReply(ctx, event);
    case 'group_active':
      return groupActive(ctx, event);
  }
}

/** J-notify.event of the chats; while `activity_reader_on` is off nobody is told of one. */
export async function chatEvent(ctx: JobContext, event: ChatEvent, now: Date): Promise<void> {
  const dropped = (await ctx.flags.isOn('activity_reader_on'))
    ? await handle(ctx, event, now)
    : 'switch_off';
  if (dropped !== null) {
    drop(ctx, event.event, dropped);
  }
}
