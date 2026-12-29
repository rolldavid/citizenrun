import { randomUUID } from 'node:crypto';
import {
  chatAttachments,
  insertAttachment,
  insertGroupRoom,
  insertWaitingRoomMessage,
  lockRoom,
  messages,
  placeRoomMessage,
  roomMembers,
  roomSeats,
  rooms,
} from '@citizenrun/db';
import type { UploadRow, UserRow } from '@citizenrun/db';
import {
  getTestDb,
  insertConversation,
  insertMessage,
  insertPerson,
  insertUpload,
  insertUser,
  putTestObject,
} from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import type { UploadContentType } from '@citizenrun/shared';
import { chatAttachmentKeys } from '@citizenrun/shared/storage';
import type { FakeClock } from '@citizenrun/shared/testing';
import { eq } from 'drizzle-orm';

// A chat message that waits for its photo, video or file, as the API leaves it: a consumed `chat`
// upload with its original under its `incoming/` key, the message, and the attachment.

const SENT_BEFORE_MS = 4_000;

export type ChatFixture = {
  sender: Pick<UserRow, 'id'>;
  other: Pick<UserRow, 'id'>;
  chat: { roomId: string } | { conversationId: string };
  messageId: string;
  attachmentId: string;
  upload: UploadRow;
  keys: { object: string; thumb: string | null; poster: string | null };
  payload: { target: 'chat'; attachmentId: string; heldBy: 'slurs' | null };
};

/** A discussion or a group with these members, the first of them its owner. */
export async function roomOf(
  kind: 'discussion' | 'group',
  users: readonly Pick<UserRow, 'id'>[],
  now: Date,
): Promise<string> {
  const db = getTestDb();
  const roomId = newId();
  if (kind === 'group') {
    await db.transaction((tx) => insertGroupRoom(tx, { roomId, name: 'Fixture group', now }));
  } else {
    const person = await insertPerson(db);
    await db
      .insert(rooms)
      .values({ id: roomId, kind, subjectKind: 'person', subjectId: person.id });
  }
  await db
    .insert(roomSeats)
    .values({ roomId, memberLimit: Math.max(10, users.length), activeCount: users.length });
  await db.insert(roomMembers).values(
    users.map((user, n) => ({
      roomId,
      userId: user.id,
      joinedAt: now,
      roleSince: now,
      entry: kind === 'group' ? (n === 0 ? 'created' : 'invite') : 'discuss',
      role: kind === 'group' && n === 0 ? 'owner' : 'member',
    })),
  );
  return roomId;
}

export async function chatAttachment(
  clock: FakeClock,
  bytes: Uint8Array,
  options: {
    in: 'discussion' | 'group' | 'direct';
    kind: 'photo' | 'video' | 'file';
    contentType: UploadContentType;
    /** The type the object has, when it is not the declared one. */
    stored?: string;
    name?: string;
    heldBy?: 'slurs';
    replyToId?: string;
    roomId?: string;
    sender?: Pick<UserRow, 'id'>;
    other?: Pick<UserRow, 'id'>;
  },
): Promise<ChatFixture> {
  const db = getTestDb();
  const now = new Date(clock.now().getTime() - SENT_BEFORE_MS);
  const { kind, contentType } = options;
  const sender = options.sender ?? (await insertUser(db));
  const other = options.other ?? (await insertUser(db));
  const upload = await insertUpload(db, {
    userId: sender.id,
    purpose: 'chat',
    kind,
    contentType,
    declaredBytes: bytes.byteLength,
    consumedAt: now,
    maxBytes: 30_000_000,
  });
  await putTestObject('media', upload.key, bytes, options.stored ?? contentType);
  const keys = chatAttachmentKeys(randomUUID(), kind);
  const messageId = newId();
  const attachmentId = newId();
  const carried = {
    id: attachmentId,
    uploadId: upload.id,
    kind,
    keys,
    name: options.name ?? (kind === 'file' ? 'Fixture notes.pdf' : null),
    contentType,
    sizeBytes: bytes.byteLength,
    now,
  };
  const payload = { target: 'chat', attachmentId, heldBy: options.heldBy ?? null } as const;
  const shared = { sender, other, messageId, attachmentId, upload, keys, payload };
  if (options.in === 'direct') {
    const conversation = await insertConversation(db, { users: [sender.id, other.id] });
    await insertMessage(db, {
      id: messageId,
      conversationId: conversation.id,
      senderId: sender.id,
      photo: true,
      status: 'processing',
      uploadId: upload.id,
      createdAt: now,
    });
    await db.transaction((tx) => insertAttachment(tx, { ...carried, message: { messageId } }));
    return { ...shared, chat: { conversationId: conversation.id } };
  }
  const roomId =
    options.roomId ??
    (await roomOf(options.in, [sender, other], new Date(now.getTime() - SENT_BEFORE_MS)));
  await db.transaction(async (tx) => {
    await lockRoom(tx, roomId);
    await insertWaitingRoomMessage(tx, {
      id: messageId,
      roomId,
      senderId: sender.id,
      epoch: 1,
      sendKey: newId(),
      body: 'Words beside it',
      replyToId: options.replyToId ?? null,
      shared: null,
      now,
    });
    await insertAttachment(tx, { ...carried, message: { roomMessageId: messageId } });
  });
  return { ...shared, chat: { roomId } };
}

/** Shows one that waits, as the job does when all is well with it. */
export async function showChatAttachment(fixture: ChatFixture, now: Date): Promise<void> {
  const { chat, messageId, sender, keys } = fixture;
  await getTestDb().transaction(async (tx) => {
    if ('roomId' in chat) {
      await lockRoom(tx, chat.roomId);
      const senderId = sender.id;
      await placeRoomMessage(tx, { id: messageId, ...chat, senderId, status: 'sent', now });
    } else {
      await tx
        .update(messages)
        .set({ status: 'sent', mediaKey: keys.object })
        .where(eq(messages.id, messageId));
    }
    await tx
      .update(chatAttachments)
      .set({ state: 'ready' })
      .where(eq(chatAttachments.id, fixture.attachmentId));
  });
}
