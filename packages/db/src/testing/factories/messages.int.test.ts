import { FakeClock, marker } from '@citizenrun/shared/testing';
import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { posts } from '../../schema/social.ts';
import {
  getTestDb,
  getTestObject,
  insertConversation,
  insertConversationMember,
  insertMessage,
  insertOfficeShare,
  insertPost,
  insertRepost,
  insertUser,
} from '../index.ts';

// A test file: it reads the raw columns to check what the factories stored.

const clock = new FakeClock();
const MINUTE_MS = 60 * 1000;

type StoredMessage = {
  body: string | null;
  status: string;
  media_key: string | null;
  media: Record<string, unknown> | null;
  deleted_at: string | null;
};

async function stored(id: string): Promise<StoredMessage | undefined> {
  const rows = await getTestDb().execute<StoredMessage>(
    sql`select body, status, media_key, media, deleted_at::text from messages where id = ${id}::uuid`,
    'objects',
  );
  return rows[0];
}

async function conversationRow(
  id: string,
): Promise<
  | { last_message_id: string | null; last_message_at: Date | null; last_preview: string | null }
  | undefined
> {
  const rows = await getTestDb().execute<{
    last_message_id: string | null;
    last_message_at: string | null;
    last_preview: string | null;
  }>(
    sql`select last_message_id, last_message_at::text, last_preview from conversations where id = ${id}::uuid`,
    'objects',
  );
  const row = rows[0];
  return row === undefined
    ? undefined
    : {
        last_message_id: row.last_message_id,
        last_message_at: row.last_message_at === null ? null : new Date(row.last_message_at),
        last_preview: row.last_preview,
      };
}

async function counters(id: string): Promise<{ repostCount: number; rankedRepostCount: number }> {
  const [row] = await getTestDb()
    .select({ repostCount: posts.repostCount, rankedRepostCount: posts.rankedRepostCount })
    .from(posts)
    .where(eq(posts.id, id));
  if (row === undefined) {
    throw new Error('no such post');
  }
  return row;
}

describe('TEST-harness-factories: conversations and messages', () => {
  it('insertConversation orders the pair and creates both members', async () => {
    const db = getTestDb();
    const first = (await insertUser(db)).id;
    const second = (await insertUser(db)).id;
    const [low, high] = first < second ? [first, second] : [second, first];
    const c = await insertConversation(db, { users: [high, low] });
    expect([c.userA, c.userB]).toEqual([low, high]);
    expect(c.requestedBy).toBe(high);
    expect(c.status).toBe('active');
    const members = await db.execute<{
      user_id: string;
      muted: boolean;
      last_read_id: string | null;
    }>(
      sql`select user_id, muted, last_read_id from conversation_members
          where conversation_id = ${c.id}::uuid order by user_id`,
      'objects',
    );
    expect(members).toEqual([
      { user_id: low, muted: false, last_read_id: null },
      { user_id: high, muted: false, last_read_id: null },
    ]);
    expect(await conversationRow(c.id)).toEqual({
      last_message_id: null,
      last_message_at: null,
      last_preview: null,
    });
  });

  it('insertConversation requires declinedAt for a declined conversation', async () => {
    await expect(insertConversation(getTestDb(), { status: 'declined' })).rejects.toThrow(
      'declinedAt is required for a declined conversation',
    );
    const declined = await insertConversation(getTestDb(), {
      status: 'declined',
      declinedAt: clock.now(),
    });
    expect(declined.declinedAt).toEqual(clock.now());
  });

  it('insertMessage writes text through the module', async () => {
    const c = await insertConversation(getTestDb());
    const m = await insertMessage(getTestDb(), { conversationId: c.id, senderId: c.userA });
    expect(m.body).toBe(`Fixture message ${marker()}`);
    expect((await stored(m.id))?.body).toBe(m.body);
    const row = await conversationRow(c.id);
    expect(row?.last_preview).toBe(`Fixture message ${marker()}`);
    expect(row?.last_message_id).toBe(m.id);
  });

  it('insertMessage builds a delivered photo, a blocked photo and a removed message', async () => {
    const c = await insertConversation(getTestDb());
    const delivered = await insertMessage(getTestDb(), {
      conversationId: c.id,
      senderId: c.userA,
      photo: true,
      withObjects: true,
    });
    const deliveredKey = `messages/${c.id}/${delivered.id}/1080.jpg`;
    expect(delivered.mediaKey).toBe(deliveredKey);
    expect(delivered.body).toBeNull();
    expect(await stored(delivered.id)).toEqual({
      body: null,
      status: 'sent',
      media_key: deliveredKey,
      media: {
        thumb_key: `messages/${c.id}/${delivered.id}/320.jpg`,
        width: 1080,
        height: 1350,
        blurhash: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj',
        original_sha256: 'a'.repeat(64),
        sha256: 'b'.repeat(64),
        dhash: '0',
      },
      deleted_at: null,
    });
    expect((await getTestObject('media', deliveredKey))?.length).toBeGreaterThan(0);
    expect(
      (await getTestObject('media', `messages/${c.id}/${delivered.id}/320.jpg`))?.length,
    ).toBeGreaterThan(0);
    expect((await conversationRow(c.id))?.last_message_id).toBe(delivered.id);

    const blocked = await insertMessage(getTestDb(), {
      conversationId: c.id,
      senderId: c.userB,
      photo: true,
      status: 'blocked',
    });
    expect(await stored(blocked.id)).toEqual({
      body: null,
      status: 'blocked',
      media_key: `messages/${c.id}/${blocked.id}/1080.jpg`,
      media: null,
      deleted_at: null,
    });

    const removedAt = new Date(clock.now().getTime() - MINUTE_MS);
    const removed = await insertMessage(getTestDb(), {
      conversationId: c.id,
      senderId: c.userB,
      deletedAt: removedAt,
    });
    expect(removed.deletedAt).toEqual(removedAt);
    const removedRow = await stored(removed.id);
    expect(removedRow?.status).toBe('sent');
    expect(removedRow?.body).toBe(removed.body);
    expect(removedRow?.deleted_at).not.toBeNull();
    expect((await conversationRow(c.id))?.last_preview).toBeNull();
  });

  it("insertMessage with createdAt moves the conversation's last_message_at with it", async () => {
    const c = await insertConversation(getTestDb());
    const at = new Date(clock.now().getTime() - 5 * MINUTE_MS);
    const m = await insertMessage(getTestDb(), {
      conversationId: c.id,
      senderId: c.userA,
      createdAt: at,
    });
    expect(m.createdAt).toEqual(at);
    const row = await conversationRow(c.id);
    expect(row?.last_message_id).toBe(m.id);
    expect(row?.last_message_at).toEqual(at);
  });

  it('insertConversationMember replaces the read marker of an existing member', async () => {
    const c = await insertConversation(getTestDb());
    const m = await insertMessage(getTestDb(), { conversationId: c.id, senderId: c.userB });
    const clearedAt = clock.now();
    const member = await insertConversationMember(getTestDb(), {
      conversationId: c.id,
      userId: c.userA,
      lastReadId: m.id,
      muted: true,
      clearedAt,
    });
    expect(member).toMatchObject({ lastReadId: m.id, muted: true, clearedAt });
    const rows = await getTestDb().execute<{
      last_read_id: string | null;
      muted: boolean;
      n: number;
    }>(
      sql`select last_read_id, muted, count(*) over ()::int as n from conversation_members
          where conversation_id = ${c.id}::uuid and user_id = ${c.userA}::uuid`,
      'objects',
    );
    expect(rows).toEqual([{ last_read_id: m.id, muted: true, n: 1 }]);
  });
});

describe('TEST-harness-factories: reposts and office shares', () => {
  it('insertRepost points a repost of a repost at the original and moves both counters for an established reposter', async () => {
    const db = getTestDb();
    const original = await insertPost(db);
    const first = await insertRepost(db, { original });
    const second = await insertRepost(db, { original: first });
    expect(second.repostOf).toBe(original.id);
    expect(await counters(original.id)).toEqual({ repostCount: 2, rankedRepostCount: 2 });
    expect(await counters(first.id)).toEqual({ repostCount: 0, rankedRepostCount: 0 });
  });

  it('insertRepost moves only repost_count for a reposter under 7 days old', async () => {
    const db = getTestDb();
    const original = await insertPost(db);
    const reposter = await insertUser(db, { newAccount: true });
    await insertRepost(db, { original, authorId: reposter.id });
    expect(await counters(original.id)).toEqual({ repostCount: 1, rankedRepostCount: 0 });
  });

  it('a held repost moves no counter', async () => {
    const db = getTestDb();
    const original = await insertPost(db);
    await insertRepost(db, { original, status: 'held' });
    expect(await counters(original.id)).toEqual({ repostCount: 0, rankedRepostCount: 0 });
  });

  it('insertOfficeShare moves no counter', async () => {
    const db = getTestDb();
    const share = await insertOfficeShare(db);
    expect(share.kind).toBe('repost');
    expect(share.repostOf).toBeNull();
    expect(share.sharedOfficeId).not.toBeNull();
    expect(share.caption).toBeNull();
    expect(share.status).toBe('live');
    expect(await counters(share.id)).toEqual({ repostCount: 0, rankedRepostCount: 0 });
    await expect(insertRepost(db, { original: share })).rejects.toThrow(
      'an office share cannot be reposted',
    );
  });
});
