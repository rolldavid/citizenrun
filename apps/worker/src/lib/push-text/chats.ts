import { notificationDeepLink } from '@citizenrun/shared';
import type { NotificationsT } from '../email/render.ts';
import type { PushMessage } from '../push.ts';
import type { PushText } from './render.ts';

// The pushes about chats. They hold no word of a message, and name a chat only when its name is given:
// it is null while the person keeps the text of messages out of their notices.

const PLAIN_TEXT = { interpolation: { escapeValue: false } } as const;

type Actor = { id: string; actorId: string; actorHandle: string };

/** An invitation into a group. */
export type GroupInvitedRow = Actor & {
  type: 'group_invited';
  invitationId: string;
  groupName: string | null;
};

/**
 * A room as a push may show it. `secret` is the discussion of an office the recipient runs for in private:
 * not even its id leaves, since that leads to the office.
 */
export type RoomOfPush = {
  id: string;
  kind: 'group' | 'discussion';
  name: string | null;
  secret: boolean;
};

/** An answer to the recipient in a room. */
export type RoomReplyRow = Actor & { type: 'room_reply'; room: RoomOfPush };

export function groupInvitedText(row: GroupInvitedRow, t: NotificationsT): PushText {
  const actor = `@${row.actorHandle}`;
  return {
    title: null,
    body:
      row.groupName === null
        ? t('notifications:groupInvited.generic', { actor, ...PLAIN_TEXT })
        : t('notifications:groupInvited.single', { actor, group: row.groupName, ...PLAIN_TEXT }),
    url: notificationDeepLink({ type: 'group_invited' }),
  };
}

/** The answers in one room name its newest author; those in several are counted by room. */
export function roomReplyText(rows: readonly RoomReplyRow[], t: NotificationsT): PushText {
  const newest = rows[0];
  if (newest === undefined) {
    throw new RangeError('A push needs at least one row.');
  }
  const rooms = new Set(rows.map((row) => row.room.id)).size;
  if (rooms > 1) {
    return {
      title: null,
      body: t('notifications:roomReply.pushMany', { count: rooms, ...PLAIN_TEXT }),
      url: notificationDeepLink({ type: 'room_reply', room: null }),
    };
  }
  const values = { actor: `@${newest.actorHandle}`, ...PLAIN_TEXT };
  const { name: room, secret } = newest.room;
  const count = new Set(rows.map((row) => row.actorId)).size - 1;
  const single = (): string =>
    room === null
      ? t('notifications:roomReply.generic', values)
      : t('notifications:roomReply.single', { ...values, room });
  const grouped = (): string =>
    room === null
      ? t('notifications:roomReply.genericGrouped', { ...values, count })
      : t('notifications:roomReply.grouped', { ...values, count, room });
  return {
    title: null,
    body: count === 0 ? single() : grouped(),
    url: notificationDeepLink({ type: 'room_reply', room: secret ? null : newest.room }),
  };
}

/** That something waits in a protected chat: neither where, nor from whom, nor what. */
export function renderWaitingPush(t: NotificationsT): Omit<PushMessage, 'to'> {
  return {
    title: null,
    body: t('notifications:waiting'),
    data: { url: '/messages', nid: null, t: 'message' },
    ttl: 3_600,
    priority: 'high',
    collapseId: 'waiting',
    channelId: 'messages',
    sound: 'default',
  };
}

/** That something is new in a group: neither what nor by whom. */
export function renderGroupActivePush(
  group: { roomId: string; name: string | null },
  t: NotificationsT,
): Omit<PushMessage, 'to'> {
  return {
    title: null,
    body:
      group.name === null
        ? t('notifications:groupActive.generic', PLAIN_TEXT)
        : t('notifications:groupActive.single', { group: group.name, ...PLAIN_TEXT }),
    data: {
      url: notificationDeepLink({ type: 'group_active', roomId: group.roomId }),
      nid: null,
      t: 'group_active',
    },
    ttl: 3_600,
    priority: 'high',
    collapseId: `g:${group.roomId}`,
    channelId: 'messages',
    sound: 'default',
  };
}
