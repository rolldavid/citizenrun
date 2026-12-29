import { chatAttachments, rooms } from '@citizenrun/db';
import { getTestDb, insertRoom, insertRoomMessageRow, insertUser } from '@citizenrun/db/testing';
import { ExportRoomMessagesSchema, newId } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { roomMessagesOf } from './export-rooms.ts';

const NOW = new Date('2027-03-01T12:00:00.000Z');
const db = () => getTestDb();

async function user(): Promise<string> {
  return (await insertUser(db())).id;
}

describe('what a person wrote in rooms', () => {
  it('holds their own words alone, page by page', async () => {
    const [mine, other] = [await user(), await user()];
    const discussion = await insertRoom(db(), { members: [mine, other] });
    const group = await insertRoom(db(), {
      kind: 'group',
      name: 'Fixture group',
      members: [other, mine],
    });
    const theirs = await insertRoomMessageRow(db(), {
      roomId: discussion.id,
      senderId: other,
      body: 'Words of somebody else',
    });
    const write = (roomId: string, body: string | null, more: object = {}) =>
      insertRoomMessageRow(db(), { roomId, senderId: mine, body, createdAt: NOW, ...more });
    const answer = await write(discussion.id, 'An answer', { replyToId: theirs.id });
    const held = await write(discussion.id, 'A held one', { status: 'held' });
    await write(discussion.id, 'Taken back', { deletedAt: NOW, removedBy: 'author' });
    const picture = await write(group.id, null);
    await db()
      .insert(chatAttachments)
      .values({
        id: newId(),
        roomMessageId: picture.id,
        kind: 'file',
        state: 'ready',
        objectKey: `chats/${newId()}/file`,
        name: 'Fixture notes.pdf',
        contentType: 'application/pdf',
        sizeBytes: 10,
      });

    const written = await roomMessagesOf(db(), mine, NOW, 2);

    expect(ExportRoomMessagesSchema.parse(written)).toEqual(written);
    const common = {
      attachment: null,
      sharedType: null,
      sharedId: null,
      isReply: false,
      createdAt: NOW.toISOString(),
    };
    const there = { kind: 'discussion', title: expect.any(String) as string };
    const expected = [
      { ...common, id: answer.id, room: there, body: 'An answer', isReply: true },
      { ...common, id: held.id, room: there, body: 'A held one' },
      {
        ...common,
        id: picture.id,
        room: { kind: 'group', title: 'Fixture group' },
        body: null,
        attachment: { kind: 'file', name: 'Fixture notes.pdf' },
      },
    ];
    expect(written).toHaveLength(3);
    expect(written).toEqual(expect.arrayContaining(expected));
    const text = JSON.stringify(written);
    for (const absent of [other, theirs.id, theirs.body, 'Taken back', 'chats/']) {
      expect(text).not.toContain(absent);
    }
  });

  it('names no room that was taken down', async () => {
    const mine = await user();
    const group = await insertRoom(db(), { kind: 'group', name: 'Fixture group', members: [mine] });
    await insertRoomMessageRow(db(), { roomId: group.id, senderId: mine, body: 'My words' });
    await db().update(rooms).set({ state: 'hidden' }).where(eq(rooms.id, group.id));
    expect(await roomMessagesOf(db(), mine, NOW)).toEqual([
      expect.objectContaining({ body: 'My words', room: { kind: 'group', title: null } }),
    ]);
    expect(await roomMessagesOf(db(), await user(), NOW)).toEqual([]);
  });
});
