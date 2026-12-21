import { newId } from '@citizenrun/shared';
import type { MessageMediaJson } from '@citizenrun/shared';
import { marker } from '@citizenrun/shared/testing';
import { and, eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import type { Db } from '../../client.ts';
import {
  insertMessage as insertMessageRow,
  markMessageBlocked,
  markMessageDelivered,
  removeMessage,
} from '../../message-body.ts';
import { conversationMembers, conversations, messages } from '../../schema/messages.ts';
import { idAt } from '../ids.ts';
import { putTestObject } from '../storage.ts';
import { insertUser } from './accounts.ts';
import { defaultFactoryContext } from './context.ts';
import { FIXTURE_BLURHASH } from './social.ts';

// The message factories write message text and the conversation preview only through the
// message-body module (TEST-harness-factories rule 6).

type ConversationStatus = 'active' | 'request' | 'declined';
type MessageStatusValue = 'processing' | 'sent' | 'hidden' | 'blocked';
type SharedTypeValue = 'post' | 'office' | 'person' | 'user';

function rowId(id: string | undefined, createdAt: Date | undefined): string {
  return id ?? (createdAt === undefined ? newId() : idAt(createdAt));
}

// ---------------------------------------------------------------------------------------------------
// Conversations and members

export type ConversationOverrides = {
  id?: string;
  /** Default: two users made with insertUser. */
  users?: readonly [string, string];
  /** Default 'active'. */
  status?: ConversationStatus;
  /** Default users[0], before ordering. */
  requestedBy?: string;
  /** Required when status is 'declined'. */
  declinedAt?: Date | null;
  createdAt?: Date;
  /** Default 'both'. */
  members?: 'both' | 'none';
};

export type ConversationFixture = {
  id: string;
  userA: string;
  userB: string;
  status: ConversationStatus;
  requestedBy: string;
  declinedAt: Date | null;
  createdAt: Date;
};

/** A conversation row with the pair in uuid order and no last message; written by nothing. */
export function makeConversation(
  overrides: ConversationOverrides & { users: readonly [string, string] },
): ConversationFixture {
  const status = overrides.status ?? 'active';
  const declinedAt = overrides.declinedAt ?? null;
  if (status === 'declined' && declinedAt === null) {
    throw new Error('declinedAt is required for a declined conversation');
  }
  const [first, second] = overrides.users;
  // Lower-case canonical uuids sort as strings in uuid order.
  const [userA, userB] =
    first.toLowerCase() < second.toLowerCase() ? [first, second] : [second, first];
  const createdAt = overrides.createdAt ?? defaultFactoryContext().now;
  return {
    id: rowId(overrides.id, overrides.createdAt),
    userA,
    userB,
    status,
    requestedBy: overrides.requestedBy ?? first,
    declinedAt,
    createdAt,
  };
}

/** Writes makeConversation, creating the two users when not given, and both member rows unless `members` is 'none'. */
export async function insertConversation(
  db: Db,
  overrides: ConversationOverrides = {},
): Promise<ConversationFixture> {
  const pair: readonly [string, string] = overrides.users ?? [
    (await insertUser(db)).id,
    (await insertUser(db)).id,
  ];
  const fixture = makeConversation({ ...overrides, users: pair });
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(conversations)
      .values({
        id: fixture.id,
        userA: fixture.userA,
        userB: fixture.userB,
        status: fixture.status,
        requestedBy: fixture.requestedBy,
        declinedAt: fixture.declinedAt,
        ...(overrides.createdAt === undefined ? {} : { createdAt: overrides.createdAt }),
      })
      .returning({ createdAt: conversations.createdAt });
    if (row === undefined) {
      throw new Error('The conversations insert returned no row.');
    }
    if ((overrides.members ?? 'both') === 'both') {
      await tx.insert(conversationMembers).values([
        { conversationId: fixture.id, userId: fixture.userA },
        { conversationId: fixture.id, userId: fixture.userB },
      ]);
    }
    return { ...fixture, createdAt: row.createdAt };
  });
}

export type ConversationMemberOverrides = {
  conversationId: string;
  userId: string;
  lastReadId?: string | null;
  muted?: boolean;
  clearedAt?: Date | null;
};

export type ConversationMemberFixture = Required<ConversationMemberOverrides> & {
  createdAt: Date;
};

/** A member row: no read marker, not muted, never cleared. */
export function makeConversationMember(
  overrides: ConversationMemberOverrides,
): ConversationMemberFixture {
  return {
    lastReadId: null,
    muted: false,
    clearedAt: null,
    createdAt: defaultFactoryContext().now,
    ...overrides,
  };
}

/** Inserts the member row, or replaces its read marker, mute and cleared time when it exists. */
export async function insertConversationMember(
  db: Db,
  overrides: ConversationMemberOverrides,
): Promise<ConversationMemberFixture> {
  const values = makeConversationMember(overrides);
  const [row] = await db
    .insert(conversationMembers)
    .values({
      conversationId: values.conversationId,
      userId: values.userId,
      lastReadId: values.lastReadId,
      muted: values.muted,
      clearedAt: values.clearedAt,
    })
    .onConflictDoUpdate({
      target: [conversationMembers.conversationId, conversationMembers.userId],
      set: {
        lastReadId: sql`excluded.last_read_id`,
        muted: sql`excluded.muted`,
        clearedAt: sql`excluded.cleared_at`,
      },
    })
    .returning({ createdAt: conversationMembers.createdAt });
  if (row === undefined) {
    throw new Error('The conversation_members upsert returned no row.');
  }
  return { ...values, createdAt: row.createdAt };
}

// ---------------------------------------------------------------------------------------------------
// Messages

export type MessageOverrides = {
  conversationId: string;
  senderId: string;
  id?: string;
  /** Default `Fixture message <marker>` unless photo or shared is set, then null. */
  body?: string | null;
  /** Default 'sent'. */
  status?: MessageStatusValue;
  photo?: boolean;
  media?: MessageMediaJson;
  /** Photo only: writes small JPEGs at the 1080 and 320 keys in the media test bucket. */
  withObjects?: boolean;
  uploadId?: string | null;
  shared?: { type: SharedTypeValue; id: string } | null;
  createdAt?: Date;
  deletedAt?: Date | null;
};

export type MessageFixture = {
  id: string;
  conversationId: string;
  senderId: string;
  body: string | null;
  status: MessageStatusValue;
  mediaKey: string | null;
  sharedType: string | null;
  sharedId: string | null;
  createdAt: Date;
  deletedAt: Date | null;
};

function photoKey(conversationId: string, messageId: string, size: '1080' | '320'): string {
  return `messages/${conversationId}/${messageId}/${size}.jpg`;
}

/** The `messages.media` of a finished fixture photo: 1080 by 1350, fixture blurhash and hashes. */
function fixtureMedia(conversationId: string, messageId: string): MessageMediaJson {
  return {
    thumb_key: photoKey(conversationId, messageId, '320'),
    width: 1080,
    height: 1350,
    blurhash: FIXTURE_BLURHASH,
    original_sha256: 'a'.repeat(64),
    sha256: 'b'.repeat(64),
    dhash: '0',
  };
}

/** A message as insertMessage would write it, without writing it. */
export function makeMessage(overrides: MessageOverrides): MessageFixture {
  const id = rowId(overrides.id, overrides.createdAt);
  const photo = overrides.photo ?? false;
  const shared = overrides.shared ?? null;
  const status = overrides.status ?? 'sent';
  if (photo && status === 'hidden') {
    throw new Error('a photo message is processing, sent or blocked');
  }
  if (!photo && (status === 'processing' || status === 'blocked')) {
    throw new Error('only a photo message is processing or blocked');
  }
  if (overrides.withObjects === true && !photo) {
    throw new Error('withObjects needs a photo');
  }
  const body =
    overrides.body !== undefined
      ? overrides.body
      : photo || shared !== null
        ? null
        : `Fixture message ${marker()}`;
  return {
    id,
    conversationId: overrides.conversationId,
    senderId: overrides.senderId,
    body,
    status,
    mediaKey: photo ? photoKey(overrides.conversationId, id, '1080') : null,
    sharedType: shared?.type ?? null,
    sharedId: shared?.id ?? null,
    createdAt: overrides.createdAt ?? defaultFactoryContext().now,
    deletedAt: overrides.deletedAt ?? null,
  };
}

async function smallJpeg(): Promise<Uint8Array> {
  const jpeg = await sharp({
    create: { width: 8, height: 10, channels: 3, background: { r: 128, g: 128, b: 128 } },
  })
    .jpeg()
    .toBuffer();
  return new Uint8Array(jpeg);
}

/**
 * Writes one message in one transaction through the message-body module: a photo is inserted
 * `processing` and then delivered or blocked as requested; a given `createdAt` and `deletedAt` are
 * written afterwards. The returned body is the input value; no text is read back.
 */
export async function insertMessage(db: Db, overrides: MessageOverrides): Promise<MessageFixture> {
  const fixture = makeMessage(overrides);
  const photo = overrides.photo ?? false;
  const stored = await db.transaction(async (tx) => {
    await insertMessageRow(tx, {
      id: fixture.id,
      conversationId: fixture.conversationId,
      senderId: fixture.senderId,
      body: fixture.body,
      uploadId: overrides.uploadId ?? null,
      mediaKey: fixture.mediaKey,
      sharedType: overrides.shared?.type ?? null,
      sharedId: fixture.sharedId,
      status: photo ? 'processing' : fixture.status === 'hidden' ? 'hidden' : 'sent',
    });
    if (photo && fixture.status === 'sent') {
      await markMessageDelivered(
        tx,
        fixture.id,
        overrides.media ?? fixtureMedia(fixture.conversationId, fixture.id),
      );
    } else if (photo && fixture.status === 'blocked') {
      await markMessageBlocked(tx, fixture.id);
    }
    if (overrides.createdAt !== undefined) {
      await tx
        .update(messages)
        .set({ createdAt: overrides.createdAt })
        .where(eq(messages.id, fixture.id));
      await tx
        .update(conversations)
        .set({ lastMessageAt: overrides.createdAt })
        .where(
          and(
            eq(conversations.id, fixture.conversationId),
            eq(conversations.lastMessageId, fixture.id),
          ),
        );
    }
    if (overrides.deletedAt !== undefined && overrides.deletedAt !== null) {
      await removeMessage(tx, fixture.id);
      await tx
        .update(messages)
        .set({ deletedAt: overrides.deletedAt })
        .where(eq(messages.id, fixture.id));
    }
    const [row] = await tx
      .select({ createdAt: messages.createdAt, deletedAt: messages.deletedAt })
      .from(messages)
      .where(eq(messages.id, fixture.id));
    if (row === undefined) {
      throw new Error('The messages insert stored no row.');
    }
    return row;
  });
  if (overrides.withObjects === true && fixture.mediaKey !== null) {
    const jpeg = await smallJpeg();
    await putTestObject('media', fixture.mediaKey, jpeg, 'image/jpeg');
    await putTestObject(
      'media',
      photoKey(fixture.conversationId, fixture.id, '320'),
      jpeg,
      'image/jpeg',
    );
  }
  return { ...fixture, createdAt: stored.createdAt, deletedAt: stored.deletedAt };
}
