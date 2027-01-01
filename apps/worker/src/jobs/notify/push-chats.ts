import {
  nameableRooms,
  readDiscussionCards,
  readDiscussionRecords,
  readInvitationNames,
  readRoomNames,
  subjectKey,
} from '@citizenrun/db';
import type { Db, DiscussionSubjectRef } from '@citizenrun/db';
import {
  displayPersonName,
  resolveNotificationSettings,
  usesGenericAlert,
} from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { RoomOfPush } from '../../lib/push-text/chats.ts';
import { loadRuns, rulingRun } from './runs.ts';

// How a push about a chat may call it. A person who keeps the text of messages out of their notices gets
// no name, and nothing in a push leads to the discussion of an office they run for in private (INV-46,
// D-1172).

export type ChatNames = {
  /** By id; a room that is gone is left out. */
  rooms: ReadonlyMap<string, RoomOfPush>;
  /** The names of the rooms of account notices, where a notice may name them. */
  noticeRooms: ReadonlyMap<string, string>;
  /** The group of each invitation that may be named. */
  invitations: ReadonlyMap<string, string>;
};

type RoomRow = {
  id: string;
  kind: 'group' | 'discussion';
  subjectKind: DiscussionSubjectRef['kind'] | null;
  subjectId: string | null;
};

export async function loadChatNames(
  db: Db,
  recipientId: string,
  asked: {
    roomIds: readonly string[];
    noticeRoomIds: readonly string[];
    invitationIds: readonly string[];
  },
  now: Date,
): Promise<ChatNames> {
  const roomIds = [...new Set([...asked.roomIds, ...asked.noticeRoomIds])];
  if (roomIds.length === 0 && asked.invitationIds.length === 0) {
    return { rooms: new Map(), noticeRooms: new Map(), invitations: new Map() };
  }
  const [[user], rows, nameable] = await Promise.all([
    // index: users_pkey
    db.execute<{ settings: unknown }>(
      sql`select notification_settings as settings from users where id = ${recipientId}::uuid`,
      'objects',
    ),
    // index: rooms_pkey
    db.execute<RoomRow>(
      sql`select id, kind, subject_kind as "subjectKind", subject_id as "subjectId" from rooms
          where id = any(${sql.param(roomIds)}::uuid[])`,
      'objects',
    ),
    nameableRooms(db, recipientId, asked.noticeRoomIds),
  ]);
  const named = user !== undefined && resolveNotificationSettings(user.settings).messagePreviews;
  const subjects = rows.flatMap((row): DiscussionSubjectRef[] =>
    row.subjectKind === null || row.subjectId === null
      ? []
      : [{ kind: row.subjectKind, id: row.subjectId }],
  );
  const officeIds = subjects.filter(({ kind }) => kind === 'office').map(({ id }) => id);
  const groupIds = rows.filter((row) => row.kind === 'group').map((row) => row.id);
  const [invitations, groups, records, runs] = await Promise.all([
    readInvitationNames(db, named ? asked.invitationIds : []),
    readRoomNames(db, named ? groupIds : []),
    readDiscussionRecords(db, named ? subjects : [], now),
    loadRuns(db, recipientId, officeIds),
  ]);
  const shown = [...records.values()].filter(({ standing }) => standing !== 'gone');
  const cards = await readDiscussionCards(db, shown);
  const rooms = new Map<string, RoomOfPush>();
  for (const { id, kind, subjectKind, subjectId } of rows) {
    if (subjectKind === null || subjectId === null) {
      rooms.set(id, { id, kind, name: groups.get(id) ?? null, secret: false });
      continue;
    }
    const record = records.get(subjectKey({ kind: subjectKind, id: subjectId }));
    const name = record === undefined ? undefined : cards.get(subjectKey(record))?.name;
    const secret = subjectKind === 'office' && usesGenericAlert(rulingRun(runs, subjectId));
    const called = subjectKind === 'person' && name !== undefined ? displayPersonName(name) : name;
    rooms.set(id, { id, kind, name: secret ? null : (called ?? null), secret });
  }
  const noticeRooms = new Map<string, string>();
  for (const id of nameable) {
    const name = rooms.get(id)?.name ?? null;
    if (name !== null) noticeRooms.set(id, name);
  }
  return { rooms, noticeRooms, invitations };
}
