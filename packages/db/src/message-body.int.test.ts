import { randomUUID } from 'node:crypto';
import { ReportContextSchema, newId } from '@citizenrun/shared';
import type { MessageMediaJson } from '@citizenrun/shared';
import { chatAttachmentKeys } from '@citizenrun/shared/storage';
import { FakeClock } from '@citizenrun/shared/testing';
import { eq, sql } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import type { Db, Tx } from './client.ts';
import {
  ReportTargetGoneError,
  attachReportContext,
  clearBlockedMessageMedia,
  clearRefusedAttachments,
  clearRemovedMessageContent,
  clearReportContexts,
  clearSharedUserMessages,
  insertMessage as insertMessageRow,
  markMessageBlocked,
  markMessageDelivered,
  readMessageForLegalHold,
  readReportContext,
  removeMessage,
  restoreMessage,
  selectExportMessages,
  selectLastPreviews,
  selectMessagesByIds,
  selectPurgeableRemovedMessages,
  selectPushPreview,
  selectReportedMessages,
  selectStillPurgeableRemoved,
  selectThreadPage,
  trimHeldConversations,
} from './message-body.ts';
import type { ExportMessage } from './message-body.ts';
import { insertAttachment } from './room-body.ts';
import { lockItem } from './posts/lock-item.ts';
import { users } from './schema/accounts.ts';
import { adminActions, reports } from './schema/moderation.ts';
import {
  getTestDb,
  idAt,
  insertConversation,
  insertConversationMember,
  insertLegalHold,
  insertMessage,
  insertReport,
  insertUpload,
  insertUser,
} from './testing/index.ts';
import type { ConversationFixture } from './testing/index.ts';

// A test file: it reads the raw columns to check what the module stored.

const clock = new FakeClock();

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

function ago(ms: number): Date {
  return new Date(clock.now().getTime() - ms);
}

function db(): Db {
  return getTestDb();
}

function tx<T>(fn: (t: Tx) => Promise<T>): Promise<T> {
  return db().transaction(fn);
}

/** Clears these removed messages, however short ago they were removed. */
function clearNow(t: Tx, ids: readonly string[]): Promise<number> {
  return clearRemovedMessageContent(t, { removedBefore: ago(-DAY_MS), ids });
}

/** Until a statement of another connection waits for a row. */
async function untilSomebodyWaits(): Promise<void> {
  await vi.waitFor(
    async () => {
      const [row] = await db().execute<{ waiting: boolean }>(
        sql`select exists (select 1 from pg_locks l join pg_stat_activity a on a.pid = l.pid
              where not l.granted and a.datname = current_database()) as waiting`,
        'objects',
      );
      expect(row?.waiting).toBe(true);
    },
    { timeout: 15_000, interval: 25 },
  );
}

type StoredMessage = {
  body: string | null;
  status: string;
  media_key: string | null;
  media: MessageMediaJson | null;
  shared_type: string | null;
  shared_id: string | null;
  deleted_at: string | null;
};

async function stored(id: string): Promise<StoredMessage | undefined> {
  const rows = await db().execute<StoredMessage>(
    sql`select body, status, media_key, media, shared_type, shared_id, deleted_at::text
        from messages where id = ${id}::uuid`,
    'objects',
  );
  return rows[0];
}

type StoredConversation = {
  last_message_id: string | null;
  last_message_at: string | null;
  last_sender_id: string | null;
  last_preview: string | null;
};

async function conversationRow(id: string): Promise<StoredConversation | undefined> {
  const rows = await db().execute<StoredConversation>(
    sql`select last_message_id, last_message_at::text, last_sender_id, last_preview
        from conversations where id = ${id}::uuid`,
    'objects',
  );
  return rows[0];
}

async function createdAtText(id: string): Promise<string | undefined> {
  const rows = await db().execute<{ t: string }>(
    sql`select created_at::text as t from messages where id = ${id}::uuid`,
    'objects',
  );
  return rows[0]?.t;
}

async function conversation(): Promise<ConversationFixture> {
  return insertConversation(db());
}

type RowInput = Parameters<typeof insertMessageRow>[1];

function textInput(c: ConversationFixture, overrides: Partial<RowInput> = {}): RowInput {
  return {
    id: newId(),
    conversationId: c.id,
    senderId: c.userA,
    body: 'hello',
    uploadId: null,
    mediaKey: null,
    sharedType: null,
    sharedId: null,
    status: 'sent',
    ...overrides,
  };
}

function photoInput(c: ConversationFixture, overrides: Partial<RowInput> = {}): RowInput {
  const id = overrides.id ?? newId();
  return textInput(c, {
    id,
    body: null,
    mediaKey: `messages/${c.id}/${id}/1080.jpg`,
    status: 'processing',
    ...overrides,
  });
}

function mediaFor(c: ConversationFixture, id: string): MessageMediaJson {
  return {
    thumb_key: `messages/${c.id}/${id}/320.jpg`,
    width: 1080,
    height: 1350,
    blurhash: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj',
    original_sha256: 'c'.repeat(64),
    sha256: 'd'.repeat(64),
    dhash: '-42',
  };
}

async function insertRow(input: RowInput): Promise<{ inserted: boolean }> {
  return tx((t) => insertMessageRow(t, input));
}

/** `count` sent messages from alternating senders, one minute apart, oldest first. */
async function messagesIn(c: ConversationFixture, count: number): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const m = await insertMessage(db(), {
      conversationId: c.id,
      senderId: i % 2 === 0 ? c.userA : c.userB,
      createdAt: ago((count - i) * MINUTE_MS + HOUR_MS),
    });
    ids.push(m.id);
  }
  return ids;
}

/** A message of `userA` that carries a file, as it stands once shown. */
async function withFile(
  c: { id: string; userA: string },
  name: string,
  deletedAt: Date | null = null,
): Promise<{ id: string; key: string }> {
  const message = await insertMessage(db(), {
    conversationId: c.id,
    senderId: c.userA,
    body: null,
    deletedAt,
    createdAt: ago(30 * DAY_MS),
  });
  const upload = await insertUpload(db(), {
    userId: c.userA,
    purpose: 'chat',
    kind: 'file',
    contentType: 'application/pdf',
  });
  const keys = chatAttachmentKeys(randomUUID(), 'file');
  await db().execute(
    sql`update messages set media_key = ${keys.object} where id = ${message.id}::uuid`,
  );
  await tx((t) =>
    insertAttachment(t, {
      id: newId(),
      message: { messageId: message.id },
      uploadId: upload.id,
      kind: 'file',
      keys,
      name,
      contentType: 'application/pdf',
      sizeBytes: 10,
      now: clock.now(),
    }),
  );
  return { id: message.id, key: keys.object };
}

describe('L-message-body: inserts and the last_* move', () => {
  it('insertMessage stores a sent text and moves last_* with a collapsed preview', async () => {
    const c = await conversation();
    const body = `${'a'.repeat(100)}\n\n${'b'.repeat(198)}`;
    expect(body).toHaveLength(300);
    const input = textInput(c, { body });
    expect(await insertRow(input)).toEqual({ inserted: true });
    const row = await conversationRow(c.id);
    expect(row?.last_preview).toBe(`${'a'.repeat(100)} ${'b'.repeat(39)}`);
    expect(row?.last_preview).toHaveLength(140);
    expect(row?.last_message_id).toBe(input.id);
    expect(row?.last_sender_id).toBe(c.userA);
    expect(row?.last_message_at).toBe(await createdAtText(input.id));
    expect((await stored(input.id))?.body).toBe(body);
  });

  it('insertMessage with an existing id inserts nothing', async () => {
    const c = await conversation();
    const input = textInput(c, { body: 'first' });
    await insertRow(input);
    const before = await conversationRow(c.id);
    expect(await insertRow({ ...input, body: 'second', senderId: c.userB })).toEqual({
      inserted: false,
    });
    const count = await db().execute<{ n: number }>(
      sql`select count(*)::int as n from messages where conversation_id = ${c.id}::uuid`,
      'objects',
    );
    expect(count[0]?.n).toBe(1);
    expect(await conversationRow(c.id)).toEqual(before);
    expect((await stored(input.id))?.body).toBe('first');
  });

  it('a hidden message moves last_* with a null preview', async () => {
    const c = await conversation();
    const input = textInput(c, { status: 'hidden' });
    await insertRow(input);
    const row = await conversationRow(c.id);
    expect(row?.last_message_id).toBe(input.id);
    expect(row?.last_preview).toBeNull();
  });

  it('a processing photo moves nothing', async () => {
    const c = await conversation();
    await insertRow(photoInput(c));
    expect(await conversationRow(c.id)).toEqual({
      last_message_id: null,
      last_message_at: null,
      last_sender_id: null,
      last_preview: null,
    });
  });

  it('a shared item with text has a null preview', async () => {
    const c = await conversation();
    const input = textInput(c, { body: 'look at this', sharedType: 'office', sharedId: newId() });
    await insertRow(input);
    const row = await conversationRow(c.id);
    expect(row?.last_message_id).toBe(input.id);
    expect(row?.last_preview).toBeNull();
  });

  it('a photo key with a status other than processing throws', async () => {
    const c = await conversation();
    const id = newId();
    await expect(insertRow(photoInput(c, { id, status: 'sent' }))).rejects.toThrow(
      'message insert does not match its status',
    );
    await expect(insertRow(textInput(c, { status: 'processing' }))).rejects.toThrow(
      'message insert does not match its status',
    );
    expect(await stored(id)).toBeUndefined();
  });

  it('an older message never moves last_* back', async () => {
    const c = await conversation();
    const newer = textInput(c, { body: 'newer' });
    await insertRow(newer);
    const older = textInput(c, { id: idAt(ago(MINUTE_MS)), body: 'older', senderId: c.userB });
    expect(await insertRow(older)).toEqual({ inserted: true });
    const row = await conversationRow(c.id);
    expect(row?.last_message_id).toBe(newer.id);
    expect(row?.last_preview).toBe('newer');
    expect(row?.last_sender_id).toBe(c.userA);
  });
});

describe('L-message-body: photos', () => {
  it('markMessageDelivered stores media and moves last_* with a null preview', async () => {
    const c = await conversation();
    const input = photoInput(c);
    await insertRow(input);
    const media = mediaFor(c, input.id);
    expect(await tx((t) => markMessageDelivered(t, input.id, media))).toEqual({ delivered: true });
    const row = await stored(input.id);
    expect(row?.status).toBe('sent');
    expect(row?.media).toEqual(media);
    const conv = await conversationRow(c.id);
    expect(conv?.last_message_id).toBe(input.id);
    expect(conv?.last_preview).toBeNull();
    expect(conv?.last_message_at).toBe(await createdAtText(input.id));
  });

  it('markMessageDelivered returns false for a removed processing photo and for a sent message', async () => {
    const c = await conversation();
    const photo = photoInput(c);
    await insertRow(photo);
    await tx((t) => removeMessage(t, photo.id));
    expect(await tx((t) => markMessageDelivered(t, photo.id, mediaFor(c, photo.id)))).toEqual({
      delivered: false,
    });
    expect((await stored(photo.id))?.status).toBe('processing');
    const text = textInput(c);
    await insertRow(text);
    expect(await tx((t) => markMessageDelivered(t, text.id, mediaFor(c, text.id)))).toEqual({
      delivered: false,
    });
    expect((await stored(text.id))?.media).toBeNull();
  });

  it('markMessageDelivered refuses media that fails its schema', async () => {
    const c = await conversation();
    const input = photoInput(c);
    await insertRow(input);
    const bad = { ...mediaFor(c, input.id), dhash: 12 } as unknown as MessageMediaJson;
    await expect(tx((t) => markMessageDelivered(t, input.id, bad))).rejects.toThrow();
    const row = await stored(input.id);
    expect(row?.status).toBe('processing');
    expect(row?.media).toBeNull();
  });

  it('markMessageBlocked blocks a processing photo once', async () => {
    const c = await conversation();
    const input = photoInput(c);
    await insertRow(input);
    expect(await tx((t) => markMessageBlocked(t, input.id))).toEqual({ changed: true });
    const row = await stored(input.id);
    expect(row?.status).toBe('blocked');
    expect(row?.media).toBeNull();
    expect(await tx((t) => markMessageBlocked(t, input.id))).toEqual({ changed: false });

    const removed = photoInput(c);
    await insertRow(removed);
    await tx((t) => removeMessage(t, removed.id));
    expect(await tx((t) => markMessageBlocked(t, removed.id))).toEqual({ changed: true });
    expect((await stored(removed.id))?.status).toBe('blocked');
    expect((await conversationRow(c.id))?.last_message_id).toBeNull();
  });
});

describe('L-message-body: remove and restore', () => {
  it('removeMessage sets deleted_at and clears the preview of the last message', async () => {
    const c = await conversation();
    const input = textInput(c, { body: 'to remove' });
    await insertRow(input);
    expect(await tx((t) => removeMessage(t, input.id))).toEqual({ changed: true });
    expect((await stored(input.id))?.deleted_at).not.toBeNull();
    expect((await stored(input.id))?.body).toBe('to remove');
    expect((await conversationRow(c.id))?.last_preview).toBeNull();
  });

  it('removeMessage leaves the preview when an older message is removed', async () => {
    const c = await conversation();
    const older = textInput(c, { id: idAt(ago(MINUTE_MS)), body: 'older' });
    await insertRow(older);
    const newer = textInput(c, { body: 'newer' });
    await insertRow(newer);
    expect(await tx((t) => removeMessage(t, older.id))).toEqual({ changed: true });
    expect((await conversationRow(c.id))?.last_preview).toBe('newer');
  });

  it('removeMessage twice changes nothing the second time', async () => {
    const c = await conversation();
    const input = textInput(c);
    await insertRow(input);
    await tx((t) => removeMessage(t, input.id));
    const first = (await stored(input.id))?.deleted_at;
    expect(await tx((t) => removeMessage(t, input.id))).toEqual({ changed: false });
    expect((await stored(input.id))?.deleted_at).toBe(first);
  });

  it('removeMessage keeps last_message_id and last_message_at', async () => {
    const c = await conversation();
    const input = textInput(c);
    await insertRow(input);
    const before = await conversationRow(c.id);
    await tx((t) => removeMessage(t, input.id));
    const after = await conversationRow(c.id);
    expect(after?.last_message_id).toBe(before?.last_message_id);
    expect(after?.last_message_at).toBe(before?.last_message_at);
    expect(after?.last_sender_id).toBe(before?.last_sender_id);
  });

  it('restoreMessage brings back a removed message and its preview', async () => {
    const c = await conversation();
    const input = textInput(c, { body: 'line one\nline two' });
    await insertRow(input);
    await tx((t) => removeMessage(t, input.id));
    expect(await tx((t) => restoreMessage(t, input.id))).toEqual({ changed: true });
    expect((await stored(input.id))?.deleted_at).toBeNull();
    expect((await conversationRow(c.id))?.last_preview).toBe('line one line two');
    expect(await tx((t) => restoreMessage(t, input.id))).toEqual({ changed: false });
  });

  it('restoreMessage changes nothing once the content was purged', async () => {
    const c = await conversation();
    const input = textInput(c);
    await insertRow(input);
    await tx((t) => removeMessage(t, input.id));
    expect(await tx((t) => clearNow(t, [input.id]))).toBe(1);
    expect(await tx((t) => restoreMessage(t, input.id))).toEqual({ changed: false });
    expect((await stored(input.id))?.deleted_at).not.toBeNull();
    expect((await conversationRow(c.id))?.last_preview).toBeNull();
  });
});

describe('L-message-body: the legal hold read', () => {
  it('readMessageForLegalHold returns the stored body of a removed message', async () => {
    const c = await conversation();
    const input = textInput(c, { senderId: c.userB, body: 'kept for the hold' });
    await insertRow(input);
    await tx((t) => removeMessage(t, input.id));

    const read = await tx((t) => readMessageForLegalHold(t, input.id));

    expect(read).toEqual({
      id: input.id,
      conversationId: c.id,
      senderId: c.userB,
      otherId: c.userA,
      body: 'kept for the hold',
      status: 'sent',
      deletedAt: expect.any(Date),
      mediaKey: null,
      media: null,
      uploadId: null,
    });
    // The masked read loses the body the hold needs.
    const [masked] = await selectMessagesByIds(db(), [input.id]);
    expect(masked?.body).toBeNull();
  });

  it('returns null for an unknown id', async () => {
    expect(await tx((t) => readMessageForLegalHold(t, newId()))).toBeNull();
  });

  it('returns the media and upload of a photo', async () => {
    const c = await conversation();
    const upload = await insertUpload(db(), {
      userId: c.userA,
      purpose: 'message',
      kind: 'photo',
      consumedAt: clock.now(),
    });
    const input = photoInput(c, { uploadId: upload.id });
    await insertRow(input);
    const media = mediaFor(c, input.id);
    await tx((t) => markMessageDelivered(t, input.id, media));

    const read = await tx((t) => readMessageForLegalHold(t, input.id));

    expect(read).toEqual({
      id: input.id,
      conversationId: c.id,
      senderId: c.userA,
      otherId: c.userB,
      body: null,
      status: 'sent',
      deletedAt: null,
      mediaKey: input.mediaKey,
      media,
      uploadId: upload.id,
    });
  });
});

describe('L-message-body: reading threads', () => {
  it('selectThreadPage pages newest first', async () => {
    const c = await conversation();
    const ids = await messagesIn(c, 75);
    const seen: string[] = [];
    let beforeId: string | null = null;
    const sizes: number[] = [];
    for (;;) {
      const page = await selectThreadPage(db(), {
        conversationId: c.id,
        viewerId: c.userA,
        clearedAt: null,
        beforeId,
        limit: 30,
      });
      if (page.length === 0) {
        break;
      }
      sizes.push(page.length);
      seen.push(...page.map((row) => row.id));
      beforeId = page.at(-1)?.id ?? null;
    }
    expect(sizes).toEqual([30, 30, 15]);
    expect(seen).toEqual([...ids].reverse());
  });

  it('the sender sees own processing and blocked messages and the other member does not', async () => {
    const c = await conversation();
    const processing = await insertMessage(db(), {
      conversationId: c.id,
      senderId: c.userA,
      photo: true,
      status: 'processing',
    });
    const blocked = await insertMessage(db(), {
      conversationId: c.id,
      senderId: c.userA,
      photo: true,
      status: 'blocked',
    });
    const page = (viewerId: string) =>
      selectThreadPage(db(), {
        conversationId: c.id,
        viewerId,
        clearedAt: null,
        beforeId: null,
        limit: 50,
      });
    expect((await page(c.userA)).map((row) => row.id)).toEqual([blocked.id, processing.id]);
    expect(await page(c.userB)).toEqual([]);
  });

  it('hidden messages are returned to both members', async () => {
    const c = await conversation();
    const hidden = await insertMessage(db(), {
      conversationId: c.id,
      senderId: c.userA,
      status: 'hidden',
    });
    for (const viewerId of [c.userA, c.userB]) {
      const page = await selectThreadPage(db(), {
        conversationId: c.id,
        viewerId,
        clearedAt: null,
        beforeId: null,
        limit: 50,
      });
      expect(page.map((row) => [row.id, row.status, row.body])).toEqual([
        [hidden.id, 'hidden', hidden.body],
      ]);
    }
  });

  it('messages before cleared_at are left out', async () => {
    const c = await conversation();
    await insertMessage(db(), {
      conversationId: c.id,
      senderId: c.userA,
      createdAt: ago(2 * HOUR_MS),
    });
    const later = await insertMessage(db(), {
      conversationId: c.id,
      senderId: c.userB,
      createdAt: ago(30 * MINUTE_MS),
    });
    const page = await selectThreadPage(db(), {
      conversationId: c.id,
      viewerId: c.userA,
      clearedAt: ago(HOUR_MS),
      beforeId: null,
      limit: 50,
    });
    expect(page.map((row) => row.id)).toEqual([later.id]);
  });

  it('removed rows are masked', async () => {
    const c = await conversation();
    const photo = await insertMessage(db(), {
      conversationId: c.id,
      senderId: c.userA,
      photo: true,
      body: 'with a photo',
      deletedAt: ago(MINUTE_MS),
    });
    const shared = await insertMessage(db(), {
      conversationId: c.id,
      senderId: c.userB,
      shared: { type: 'post', id: newId() },
      body: 'shared text',
      deletedAt: ago(MINUTE_MS),
    });
    for (const viewerId of [c.userA, c.userB]) {
      const page = await selectThreadPage(db(), {
        conversationId: c.id,
        viewerId,
        clearedAt: null,
        beforeId: null,
        limit: 50,
      });
      expect(page).toHaveLength(2);
      for (const row of page) {
        expect(row.deletedAt).toBeInstanceOf(Date);
        expect([row.body, row.mediaKey, row.media, row.sharedType, row.sharedId]).toEqual([
          null,
          null,
          null,
          null,
          null,
        ]);
      }
    }
    expect((await stored(photo.id))?.body).toBe('with a photo');
    expect((await stored(photo.id))?.media_key).not.toBeNull();
    expect((await stored(shared.id))?.body).toBe('shared text');
  });

  it('selectMessagesByIds masks the same way and returns an empty list for no ids', async () => {
    const c = await conversation();
    const kept = await insertMessage(db(), { conversationId: c.id, senderId: c.userA });
    const removed = await insertMessage(db(), {
      conversationId: c.id,
      senderId: c.userB,
      deletedAt: ago(MINUTE_MS),
    });
    const rows = await selectMessagesByIds(db(), [kept.id, removed.id]);
    expect(rows.map((row) => row.id)).toEqual([removed.id, kept.id]);
    expect(rows[0]?.body).toBeNull();
    expect(rows[1]?.body).toBe(kept.body);
    expect(rows[1]?.createdAt).toBeInstanceOf(Date);
    expect(await selectMessagesByIds(db(), [])).toEqual([]);
  });

  it('selectLastPreviews returns a map without unknown ids, and an empty map for no ids', async () => {
    const c = await conversation();
    const quiet = await conversation();
    await insertMessage(db(), { conversationId: c.id, senderId: c.userA, body: 'preview me' });
    const previews = await selectLastPreviews(db(), [c.id, quiet.id, newId()]);
    expect([...previews.entries()].sort()).toEqual(
      [
        [c.id, 'preview me'],
        [quiet.id, null],
      ].sort(),
    );
    expect((await selectLastPreviews(db(), [])).size).toBe(0);
  });

  it('selectPushPreview gives 100 code points with each line break a space', async () => {
    const c = await conversation();
    const body = `${'x'.repeat(10)}\n\n${'😀'.repeat(95)}`;
    const m = await insertMessage(db(), { conversationId: c.id, senderId: c.userA, body });
    expect(await selectPushPreview(db(), m.id)).toEqual({
      text: `${'x'.repeat(10)}  ${'😀'.repeat(88)}`,
    });
  });

  it('selectPushPreview gives text null for a photo without text', async () => {
    const c = await conversation();
    const m = await insertMessage(db(), { conversationId: c.id, senderId: c.userA, photo: true });
    expect(await selectPushPreview(db(), m.id)).toEqual({ text: null });
  });

  it('selectPushPreview gives null for a removed, processing, hidden or unknown message', async () => {
    const c = await conversation();
    const removed = await insertMessage(db(), {
      conversationId: c.id,
      senderId: c.userA,
      deletedAt: ago(MINUTE_MS),
    });
    const processing = await insertMessage(db(), {
      conversationId: c.id,
      senderId: c.userA,
      photo: true,
      status: 'processing',
    });
    const hidden = await insertMessage(db(), {
      conversationId: c.id,
      senderId: c.userA,
      status: 'hidden',
    });
    for (const id of [removed.id, processing.id, hidden.id, newId()]) {
      expect(await selectPushPreview(db(), id)).toBeNull();
    }
  });
});

describe('L-message-body: report context', () => {
  async function reportOn(reporterId: string, targetId: string): Promise<{ id: string }> {
    return insertReport(db(), { reporterId, targetType: 'message', targetId });
  }

  it('attachReportContext for a message holds 10 before, the message and 10 after, in id order', async () => {
    const c = await conversation();
    const ids = await messagesIn(c, 25);
    const anchor = ids[11] ?? '';
    const report = await reportOn(c.userA, anchor);
    await tx((t) =>
      attachReportContext(t, {
        reportId: report.id,
        reporterId: c.userA,
        conversationId: c.id,
        anchorMessageId: anchor,
        kind: 'message',
      }),
    );
    const context = await readReportContext(db(), report.id);
    expect(context?.reported_message_id).toBe(anchor);
    expect(context?.messages.map((m) => m.id)).toEqual(ids.slice(1, 22));
  });

  it("attachReportContext keeps a removed message's body", async () => {
    const c = await conversation();
    const removed = await insertMessage(db(), {
      conversationId: c.id,
      senderId: c.userB,
      body: 'removed but reported',
      createdAt: ago(2 * MINUTE_MS),
      deletedAt: ago(MINUTE_MS),
    });
    const anchor = await insertMessage(db(), { conversationId: c.id, senderId: c.userB });
    const report = await reportOn(c.userA, anchor.id);
    await tx((t) =>
      attachReportContext(t, {
        reportId: report.id,
        reporterId: c.userA,
        conversationId: c.id,
        anchorMessageId: anchor.id,
        kind: 'message',
      }),
    );
    const context = await readReportContext(db(), report.id);
    expect(context?.messages.map((m) => [m.id, m.body])).toEqual([
      [removed.id, 'removed but reported'],
      [anchor.id, anchor.body],
    ]);
    expect(context?.messages[0]?.deleted_at).not.toBeNull();
  });

  it("attachReportContext leaves out processing and blocked messages and those before the reporter's cleared_at", async () => {
    const c = await conversation();
    await insertMessage(db(), {
      conversationId: c.id,
      senderId: c.userB,
      createdAt: ago(3 * HOUR_MS),
    });
    await insertConversationMember(db(), {
      conversationId: c.id,
      userId: c.userA,
      clearedAt: ago(2 * HOUR_MS),
    });
    const kept = await insertMessage(db(), {
      conversationId: c.id,
      senderId: c.userB,
      createdAt: ago(HOUR_MS),
    });
    await insertMessage(db(), {
      conversationId: c.id,
      senderId: c.userB,
      photo: true,
      status: 'processing',
    });
    await insertMessage(db(), {
      conversationId: c.id,
      senderId: c.userB,
      photo: true,
      status: 'blocked',
    });
    const anchor = await insertMessage(db(), { conversationId: c.id, senderId: c.userB });
    const report = await reportOn(c.userA, anchor.id);
    await tx((t) =>
      attachReportContext(t, {
        reportId: report.id,
        reporterId: c.userA,
        conversationId: c.id,
        anchorMessageId: kept.id,
        kind: 'message',
      }),
    );
    const context = await readReportContext(db(), report.id);
    expect(context?.messages.map((m) => m.id)).toEqual([kept.id, anchor.id]);
  });

  it('attachReportContext for a conversation holds the anchor and 20 before it', async () => {
    const c = await conversation();
    const ids = await messagesIn(c, 25);
    const anchor = ids[24] ?? '';
    const report = await insertReport(db(), {
      reporterId: c.userB,
      targetType: 'conversation',
      targetId: anchor,
    });
    await tx((t) =>
      attachReportContext(t, {
        reportId: report.id,
        reporterId: c.userB,
        conversationId: c.id,
        anchorMessageId: anchor,
        kind: 'conversation',
      }),
    );
    const context = await readReportContext(db(), report.id);
    expect(context?.messages.map((m) => m.id)).toEqual(ids.slice(4, 25));
  });

  it('attachReportContext refuses a non-member', async () => {
    const c = await conversation();
    const anchor = await insertMessage(db(), { conversationId: c.id, senderId: c.userA });
    const outsider = (await insertUser(db())).id;
    const report = await reportOn(outsider, anchor.id);
    await expect(
      tx((t) =>
        attachReportContext(t, {
          reportId: report.id,
          reporterId: outsider,
          conversationId: c.id,
          anchorMessageId: anchor.id,
          kind: 'message',
        }),
      ),
    ).rejects.toThrow('reporter is not a member');
  });

  it('attachReportContext refuses an anchor that is not sent or hidden', async () => {
    const c = await conversation();
    const processing = await insertMessage(db(), {
      conversationId: c.id,
      senderId: c.userB,
      photo: true,
      status: 'processing',
    });
    const report = await reportOn(c.userA, processing.id);
    await expect(
      tx((t) =>
        attachReportContext(t, {
          reportId: report.id,
          reporterId: c.userA,
          conversationId: c.id,
          anchorMessageId: processing.id,
          kind: 'message',
        }),
      ),
    ).rejects.toThrow('report anchor is not eligible');
    expect(await readReportContext(db(), report.id)).toBeNull();
  });

  it('the stored context has snake_case keys and parses with ReportContextSchema', async () => {
    const c = await conversation();
    const photo = await insertMessage(db(), {
      conversationId: c.id,
      senderId: c.userB,
      photo: true,
    });
    const report = await reportOn(c.userA, photo.id);
    await tx((t) =>
      attachReportContext(t, {
        reportId: report.id,
        reporterId: c.userA,
        conversationId: c.id,
        anchorMessageId: photo.id,
        kind: 'message',
      }),
    );
    const [row] = await db()
      .select({ context: reports.context })
      .from(reports)
      .where(eq(reports.id, report.id));
    const raw = row?.context;
    expect(ReportContextSchema.safeParse(raw).success).toBe(true);
    expect(raw).toEqual({
      messages: [
        {
          id: photo.id,
          sender_id: c.userB,
          body: null,
          media_key: photo.mediaKey,
          status: 'sent',
          deleted_at: null,
          created_at: photo.createdAt.toISOString(),
        },
      ],
      reported_message_id: photo.id,
    });
  });

  it('readReportContext returns null with no context and the parsed context otherwise', async () => {
    const c = await conversation();
    const anchor = await insertMessage(db(), { conversationId: c.id, senderId: c.userB });
    const report = await reportOn(c.userA, anchor.id);
    expect(await readReportContext(db(), report.id)).toBeNull();
    expect(await readReportContext(db(), newId())).toBeNull();
    const inside = await tx(async (t) => {
      await attachReportContext(t, {
        reportId: report.id,
        reporterId: c.userA,
        conversationId: c.id,
        anchorMessageId: anchor.id,
        kind: 'message',
      });
      return readReportContext(t, report.id);
    });
    expect(inside?.messages.map((m) => m.body)).toEqual([anchor.body]);
    expect(await readReportContext(db(), report.id)).toEqual(inside);
  });
});

// The pages of an export's messages, as the conversations they are of.
async function exportedConversations(userId: string) {
  type Message = Omit<ExportMessage, 'conversationId' | 'otherHandle'>;
  const out: { conversationId: string; otherHandle: string | null; messages: Message[] }[] = [];
  await selectExportMessages(db(), userId, (page) => {
    for (const { conversationId, otherHandle, ...message } of page) {
      const last = out.at(-1);
      if (last?.conversationId === conversationId) {
        last.messages.push(message);
      } else {
        out.push({ conversationId, otherHandle, messages: [message] });
      }
    }
    return Promise.resolve();
  });
  return out;
}

describe('L-message-body: export and retention', () => {
  it("selectExportMessages lists the visible, unremoved messages after cleared_at with the other member's handle", async () => {
    const owner = await insertUser(db());
    const friend = await insertUser(db());
    const quietFriend = await insertUser(db());
    const c = await insertConversation(db(), { users: [owner.id, friend.id] });
    await insertConversation(db(), { users: [owner.id, quietFriend.id] });
    await insertMessage(db(), {
      conversationId: c.id,
      senderId: friend.id,
      createdAt: ago(3 * HOUR_MS),
    });
    await insertConversationMember(db(), {
      conversationId: c.id,
      userId: owner.id,
      clearedAt: ago(2 * HOUR_MS),
    });
    const text = await insertMessage(db(), {
      conversationId: c.id,
      senderId: friend.id,
      createdAt: ago(HOUR_MS),
    });
    await insertMessage(db(), {
      conversationId: c.id,
      senderId: owner.id,
      createdAt: ago(50 * MINUTE_MS),
      deletedAt: ago(40 * MINUTE_MS),
    });
    const photo = await insertMessage(db(), {
      conversationId: c.id,
      senderId: owner.id,
      photo: true,
      createdAt: ago(30 * MINUTE_MS),
    });
    await insertMessage(db(), {
      conversationId: c.id,
      senderId: friend.id,
      photo: true,
      status: 'processing',
      createdAt: ago(20 * MINUTE_MS),
    });
    const ownBlocked = await insertMessage(db(), {
      conversationId: c.id,
      senderId: owner.id,
      photo: true,
      status: 'blocked',
      createdAt: ago(10 * MINUTE_MS),
    });
    const result = await exportedConversations(owner.id);
    expect(result).toEqual([
      {
        conversationId: c.id,
        otherHandle: friend.handle,
        messages: [
          {
            id: text.id,
            fromUser: false,
            body: text.body,
            hasPhoto: false,
            attachment: null,
            sharedType: null,
            sharedId: null,
            createdAt: text.createdAt.toISOString(),
          },
          {
            id: photo.id,
            fromUser: true,
            body: null,
            hasPhoto: true,
            attachment: null,
            sharedType: null,
            sharedId: null,
            createdAt: photo.createdAt.toISOString(),
          },
          {
            id: ownBlocked.id,
            fromUser: true,
            body: null,
            hasPhoto: true,
            attachment: null,
            sharedType: null,
            sharedId: null,
            createdAt: ownBlocked.createdAt.toISOString(),
          },
        ],
      },
    ]);
    expect(JSON.stringify(result)).not.toContain('messages/');

    // A conversation goes for both when either account is being deleted, whatever a report keeps.
    await db().update(users).set({ status: 'deleting' }).where(eq(users.id, friend.id));
    expect(await exportedConversations(owner.id)).toEqual([]);
  });

  it('selectExportMessages names a file only to the person who sent it', async () => {
    const c = await conversation();
    await withFile(c, 'Fixture list.pdf');
    const files = async (userId: string) =>
      (await exportedConversations(userId)).flatMap((one) =>
        one.messages.map(({ hasPhoto, attachment }) => ({ hasPhoto, attachment })),
      );
    expect(await files(c.userA)).toEqual([
      { hasPhoto: false, attachment: { kind: 'file', name: 'Fixture list.pdf' } },
    ]);
    expect(await files(c.userB)).toEqual([
      { hasPhoto: false, attachment: { kind: 'file', name: null } },
    ]);
  });

  it('selectReportedMessages names the reported message and the captured photos', async () => {
    const c = await conversation();
    const at = (minutes: number) => ({ conversationId: c.id, createdAt: ago(minutes * MINUTE_MS) });
    await insertMessage(db(), { ...at(50), senderId: c.userA });
    const captured = await insertMessage(db(), { ...at(40), senderId: c.userB, photo: true });
    const reported = await insertMessage(db(), { ...at(30), senderId: c.userA });
    const later = await insertMessage(db(), { ...at(5), senderId: c.userA, photo: true });
    const file = async (reporterId: string, targetType: 'message' | 'conversation') => {
      const report = await insertReport(db(), { reporterId, targetType, targetId: reported.id });
      await tx((t) =>
        attachReportContext(t, {
          reportId: report.id,
          reporterId,
          conversationId: c.id,
          anchorMessageId: reported.id,
          kind: targetType,
        }),
      );
      return report.id;
    };
    const reportId = await file(c.userB, 'conversation');
    const found = await selectReportedMessages(db(), c.userA);
    // A conversation report captures nothing after its message, so the later photo is not kept.
    expect(found.map((row) => [row.reportId, row.id, row.reported])).toEqual([
      [reportId, captured.id, false],
      [reportId, reported.id, true],
    ]);
    expect(found[0]?.objectKeys).toHaveLength(2);
    expect(found[1]?.objectKeys).toEqual([]);
    expect(JSON.stringify(found)).not.toContain('Fixture');
    // It is about the member who did not file it.
    expect(await selectReportedMessages(db(), c.userB)).toEqual([]);

    const messageIds = found.map((row) => row.id);
    await tx((t) => trimHeldConversations(t, { conversationIds: [c.id], messageIds }));
    expect(await stored(later.id)).toBeUndefined();
    expect((await stored(reported.id))?.body).toBe(reported.body);
    expect(await conversationRow(c.id)).toEqual({
      last_message_id: null,
      last_message_at: null,
      last_sender_id: null,
      last_preview: null,
    });

    // Decided, it keeps nothing.
    await db().update(reports).set({ status: 'actioned' }).where(eq(reports.id, reportId));
    expect(await selectReportedMessages(db(), c.userA)).toEqual([]);
  });

  it('selectPurgeableRemovedMessages applies the 14-day cut and the report window', async () => {
    const removedBefore = ago(14 * DAY_MS);
    const removedPhoto = async (c: ConversationFixture, removedAgo: number) =>
      insertMessage(db(), {
        conversationId: c.id,
        senderId: c.userA,
        photo: true,
        createdAt: ago(removedAgo + HOUR_MS),
        deletedAt: ago(removedAgo),
      });
    const due = await conversation();
    const dueMessage = await removedPhoto(due, 14 * DAY_MS + HOUR_MS);
    const recent = await conversation();
    await removedPhoto(recent, 13 * DAY_MS + 23 * HOUR_MS);
    const openReport = await conversation();
    const openMessage = await removedPhoto(openReport, 15 * DAY_MS);
    const reported = await insertMessage(db(), {
      conversationId: openReport.id,
      senderId: openReport.userB,
    });
    await insertReport(db(), {
      reporterId: openReport.userA,
      targetType: 'message',
      targetId: reported.id,
    });
    const decided29 = await conversation();
    const message29 = await removedPhoto(decided29, 15 * DAY_MS);
    await insertReport(db(), {
      reporterId: decided29.userB,
      targetType: 'conversation',
      targetId: message29.id,
      status: 'dismissed',
      decidedAt: ago(29 * DAY_MS),
    });
    const decided31 = await conversation();
    const message31 = await removedPhoto(decided31, 15 * DAY_MS);
    await insertReport(db(), {
      reporterId: decided31.userB,
      targetType: 'message',
      targetId: message31.id,
      status: 'actioned',
      decidedAt: ago(31 * DAY_MS),
    });
    const rows = await selectPurgeableRemovedMessages(db(), { removedBefore, limit: 100 });
    const byId = new Map(rows.map((row) => [row.id, row.objectKeys]));
    expect([...byId.keys()].sort()).toEqual([dueMessage.id, message31.id].sort());
    expect(byId.get(dueMessage.id)).toEqual([
      `messages/${due.id}/${dueMessage.id}/1080.jpg`,
      `messages/${due.id}/${dueMessage.id}/320.jpg`,
    ]);
    expect(byId.has(openMessage.id)).toBe(false);
  });

  it('clearRemovedMessageContent clears body, media_key and media of removed rows only', async () => {
    const c = await conversation();
    const removed = await insertMessage(db(), {
      conversationId: c.id,
      senderId: c.userA,
      photo: true,
      body: 'caption text',
      deletedAt: ago(MINUTE_MS),
    });
    const kept = await insertMessage(db(), { conversationId: c.id, senderId: c.userA });
    expect(await tx((t) => clearNow(t, [removed.id, kept.id]))).toBe(1);
    const row = await stored(removed.id);
    expect([row?.body, row?.media_key, row?.media]).toEqual([null, null, null]);
    expect((await stored(kept.id))?.body).toBe(kept.body);
    expect(await tx((t) => clearNow(t, []))).toBe(0);
  });

  it('a removed message with a file gives up its object, and then its name', async () => {
    const c = await conversation();
    const kept = await withFile(c, 'Fixture kept.pdf');
    const removed = await withFile(c, 'Fixture gone.pdf', ago(20 * DAY_MS));
    const due = await selectPurgeableRemovedMessages(db(), {
      removedBefore: ago(14 * DAY_MS),
      limit: 100,
    });
    expect(due).toEqual([{ id: removed.id, objectKeys: [removed.key] }]);
    await tx((t) => clearNow(t, [removed.id, kept.id]));
    const left = await db().execute<{ message_id: string; name: string }>(
      sql`select message_id, name from chat_attachments`,
      'objects',
    );
    expect([...left]).toEqual([{ message_id: kept.id, name: 'Fixture kept.pdf' }]);
  });

  it('clearBlockedMessageMedia touches blocked rows only', async () => {
    const c = await conversation();
    const blocked = await insertMessage(db(), {
      conversationId: c.id,
      senderId: c.userA,
      photo: true,
      status: 'blocked',
    });
    const sent = await insertMessage(db(), {
      conversationId: c.id,
      senderId: c.userA,
      photo: true,
    });
    expect(await tx((t) => clearBlockedMessageMedia(t, [blocked.id, sent.id]))).toBe(1);
    expect((await stored(blocked.id))?.media_key).toBeNull();
    expect((await stored(sent.id))?.media_key).toBe(sent.mediaKey);
    expect((await stored(sent.id))?.media).not.toBeNull();
    expect(await tx((t) => clearBlockedMessageMedia(t, []))).toBe(0);
  });

  it('clearSharedUserMessages turns a shared-profile card into a removed message', async () => {
    const leaving = (await insertUser(db())).id;
    const c = await conversation();
    const card = await insertMessage(db(), {
      conversationId: c.id,
      senderId: c.userA,
      shared: { type: 'user', id: leaving },
    });
    const otherCard = await insertMessage(db(), {
      conversationId: c.id,
      senderId: c.userB,
      shared: { type: 'user', id: c.userA },
      createdAt: ago(MINUTE_MS),
    });
    const text = await insertMessage(db(), {
      conversationId: c.id,
      senderId: c.userB,
      createdAt: ago(2 * MINUTE_MS),
    });
    expect(await tx((t) => clearSharedUserMessages(t, leaving))).toBe(1);
    const row = await stored(card.id);
    expect([row?.shared_type, row?.shared_id]).toEqual([null, null]);
    expect(row?.deleted_at).not.toBeNull();
    expect((await stored(otherCard.id))?.shared_id).toBe(c.userA);
    expect((await stored(otherCard.id))?.deleted_at).toBeNull();
    expect((await stored(text.id))?.deleted_at).toBeNull();
    expect((await conversationRow(c.id))?.last_message_id).toBe(card.id);
    expect((await conversationRow(c.id))?.last_preview).toBeNull();
    expect(await tx((t) => clearSharedUserMessages(t, leaving))).toBe(0);
  });

  it('clearReportContexts clears contexts decided before the cut once', async () => {
    const c = await conversation();
    const anchor = await insertMessage(db(), { conversationId: c.id, senderId: c.userB });
    const withContext = async (status: 'open' | 'actioned', decidedAgo: number | null) => {
      const reporter = (await insertUser(db())).id;
      await insertConversationMember(db(), { conversationId: c.id, userId: reporter });
      const report = await insertReport(db(), {
        reporterId: reporter,
        targetType: 'message',
        targetId: anchor.id,
        status,
        decidedAt: decidedAgo === null ? null : ago(decidedAgo),
      });
      await tx((t) =>
        attachReportContext(t, {
          reportId: report.id,
          reporterId: reporter,
          conversationId: c.id,
          anchorMessageId: anchor.id,
          kind: 'message',
        }),
      );
      return report.id;
    };
    const old = await withContext('actioned', 91 * DAY_MS);
    const young = await withContext('actioned', 89 * DAY_MS);
    const open = await withContext('open', null);
    const decidedBefore = ago(90 * DAY_MS);
    expect(await tx((t) => clearReportContexts(t, { decidedBefore }))).toBe(1);
    const rows = await db()
      .select({ id: reports.id, context: reports.context, clearedAt: reports.contextClearedAt })
      .from(reports)
      .where(sql`${reports.id} in (${old}::uuid, ${young}::uuid, ${open}::uuid)`);
    const byId = new Map(rows.map((row) => [row.id, row]));
    expect(byId.get(old)?.context).toBeNull();
    expect(byId.get(old)?.clearedAt).toBeInstanceOf(Date);
    expect(byId.get(young)?.context).not.toBeNull();
    expect(byId.get(open)?.context).not.toBeNull();
    expect(await tx((t) => clearReportContexts(t, { decidedBefore }))).toBe(0);
  });
});

describe('what comes between reading a removed message and clearing it', () => {
  const removedBefore = ago(14 * DAY_MS);

  /** A conversation with a message removed long ago and one that stands. */
  async function due() {
    const c = await conversation();
    const removed = await insertMessage(db(), {
      conversationId: c.id,
      senderId: c.userA,
      createdAt: ago(16 * DAY_MS),
      deletedAt: ago(15 * DAY_MS),
    });
    const standing = await insertMessage(db(), { conversationId: c.id, senderId: c.userA });
    const read = await selectPurgeableRemovedMessages(db(), { removedBefore, limit: 100 });
    expect(read.map(({ id }) => id)).toContain(removed.id);
    return { c, removed, standing };
  }

  type Due = Awaited<ReturnType<typeof due>>;

  const still = async ({ removed }: Due) =>
    (await selectStillPurgeableRemoved(db(), { removedBefore, ids: [removed.id] })).size;
  const clear = ({ removed }: Due) =>
    tx((t) => clearRemovedMessageContent(t, { removedBefore, ids: [removed.id] }));

  /** A report as it is stored: the row, and the copy in the same transaction. */
  async function report(t: Tx, { c }: Due, targetId: string): Promise<string> {
    const { id } = await insertReport(t, {
      reporterId: c.userB,
      targetType: 'message',
      targetId,
    });
    await attachReportContext(t, {
      reportId: id,
      reporterId: c.userB,
      conversationId: c.id,
      anchorMessageId: targetId,
      kind: 'message',
    });
    return id;
  }

  /** An admin asks for a legal hold; no copy is made yet. */
  const askForHold = (t: Db | Tx, id: string) =>
    t.insert(adminActions).values({
      id: newId(),
      adminId: newId(),
      action: 'legal_hold.request',
      target: { type: 'message', id, reason: 'ncmec_report', hold_id: newId() },
    });

  it('a report on another message of the chat keeps its text', async () => {
    const found = await due();
    await tx((t) => report(t, found, found.standing.id));
    expect(await still(found)).toBe(0);
    expect(await clear(found)).toBe(0);
    expect((await stored(found.removed.id))?.body).toBe(found.removed.body);
  });

  it('the clearing waits for a report that is being stored, and then keeps the text', async () => {
    const found = await due();
    const running: Promise<number>[] = [];
    await tx(async (t) => {
      await report(t, found, found.removed.id);
      running.push(clear(found));
      await untilSomebodyWaits();
    });
    expect(await Promise.all(running)).toEqual([0]);
    expect((await stored(found.removed.id))?.body).toBe(found.removed.body);
  });

  it('a report waits for a clearing that is under way, and copies what it left', async () => {
    const found = await due();
    const running: Promise<string>[] = [];
    await tx(async (t) => {
      expect(await clearRemovedMessageContent(t, { removedBefore, ids: [found.removed.id] })).toBe(
        1,
      );
      running.push(tx((other) => report(other, found, found.removed.id)));
      await untilSomebodyWaits();
    });
    const [reportId = ''] = await Promise.all(running);
    const context = await readReportContext(db(), reportId);
    expect(context?.messages.find(({ id }) => id === found.removed.id)?.body).toBeNull();
  });

  it('a report on a chat that went meanwhile says so', async () => {
    const found = await due();
    const running: Promise<unknown>[] = [];
    await tx(async (t) => {
      await t.execute(sql`delete from conversations where id = ${found.c.id}::uuid`);
      running.push(
        tx((other) => report(other, found, found.standing.id)).catch((error: unknown) => error),
      );
      await untilSomebodyWaits();
    });
    expect((await Promise.all(running))[0]).toBeInstanceOf(ReportTargetGoneError);
  });

  it('a legal hold keeps it, from the time it is asked for', async () => {
    const asked = await due();
    await askForHold(db(), asked.removed.id);
    const standing = await due();
    await insertLegalHold(db(), { targetType: 'message', targetId: standing.removed.id });
    for (const found of [asked, standing]) {
      expect(await still(found)).toBe(0);
      expect(await clear(found)).toBe(0);
      expect((await stored(found.removed.id))?.body).toBe(found.removed.body);
    }
    expect(await selectPurgeableRemovedMessages(db(), { removedBefore, limit: 100 })).toEqual([]);
  });

  it('the clearing waits for a legal hold that is being asked for', async () => {
    const found = await due();
    const running: Promise<number>[] = [];
    await tx(async (t) => {
      expect(await lockItem(t, { type: 'message', id: found.removed.id })).toBe(true);
      await askForHold(t, found.removed.id);
      running.push(clear(found));
      await untilSomebodyWaits();
    });
    expect(await Promise.all(running)).toEqual([0]);
    expect((await stored(found.removed.id))?.body).toBe(found.removed.body);
    expect(await tx((t) => lockItem(t, { type: 'message', id: newId() }))).toBe(false);
  });

  it('one put back and removed again waits its time anew', async () => {
    const found = await due();
    await tx((t) => restoreMessage(t, found.removed.id));
    await tx((t) => removeMessage(t, found.removed.id));
    expect(await still(found)).toBe(0);
    expect(await clear(found)).toBe(0);
    expect((await stored(found.removed.id))?.body).toBe(found.removed.body);
  });

  it('what is kept keeps its file, and what is cleared loses it', async () => {
    const kept = await due();
    const gone = await conversation();
    const files = [
      await withFile(kept.c, 'Fixture kept.pdf', ago(20 * DAY_MS)),
      await withFile(gone, 'Fixture gone.pdf', ago(20 * DAY_MS)),
    ];
    await tx((t) => report(t, kept, kept.standing.id));
    const ids = files.map(({ id }) => id);
    expect(await tx((t) => clearRemovedMessageContent(t, { removedBefore, ids }))).toBe(1);
    const left = await db().execute<{ name: string }>(
      sql`select name from chat_attachments`,
      'objects',
    );
    expect([...left]).toEqual([{ name: 'Fixture kept.pdf' }]);
  });

  it('a legal hold keeps a blocked photo and the name of a refused file', async () => {
    const c = await conversation();
    const photo = await insertMessage(db(), {
      conversationId: c.id,
      senderId: c.userA,
      photo: true,
      status: 'blocked',
    });
    const file = await withFile(c, 'Fixture refused.pdf', ago(20 * DAY_MS));
    await db().execute(
      sql`update chat_attachments set state = 'blocked', object_deleted_at = now()`,
    );
    await db().execute(
      sql`update messages set body = null, media_key = null where id = ${file.id}::uuid`,
    );
    await askForHold(db(), photo.id);
    await askForHold(db(), file.id);
    expect(await tx((t) => clearBlockedMessageMedia(t, [photo.id]))).toBe(0);
    expect((await stored(photo.id))?.media_key).toBe(photo.mediaKey);
    const refused = () => tx((t) => clearRefusedAttachments(t, { removedBefore, limit: 100 }));
    expect(await refused()).toBe(0);
    await db().delete(adminActions);
    expect(await refused()).toBe(1);
  });

  it('a decided report that is opened again keeps its copy', async () => {
    const found = await due();
    const reportId = await tx((t) => report(t, found, found.standing.id));
    await db()
      .update(reports)
      .set({ status: 'actioned', decidedAt: ago(91 * DAY_MS) })
      .where(eq(reports.id, reportId));
    const running: Promise<number>[] = [];
    await tx(async (t) => {
      await t
        .update(reports)
        .set({ status: 'open', decidedAt: null })
        .where(eq(reports.id, reportId));
      running.push(tx((other) => clearReportContexts(other, { decidedBefore: ago(90 * DAY_MS) })));
      await untilSomebodyWaits();
    });
    expect(await Promise.all(running)).toEqual([0]);
    expect(await readReportContext(db(), reportId)).not.toBeNull();
  });
});
