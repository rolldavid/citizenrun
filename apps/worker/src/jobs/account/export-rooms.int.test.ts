import { chatAttachments, readRoomsOfUser, roomMembers, rooms } from '@citizenrun/db';
import { getTestDb, insertRoom, insertRoomMessageRow, insertUser } from '@citizenrun/db/testing';
import { ExportRoomMessagesSchema, newId } from '@citizenrun/shared';
import type { ExportRoomMessages } from '@citizenrun/shared';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { eachRoomMessageOf } from './export-rooms.ts';

const NOW = new Date('2027-03-01T12:00:00.000Z');
const db = () => getTestDb();

async function user(): Promise<string> {
  return (await insertUser(db())).id;
}

async function roomMessagesOf(userId: string, page = 1000): Promise<ExportRoomMessages[]> {
  const pages: ExportRoomMessages[] = [];
  await eachRoomMessageOf(db(), { userId, now: NOW, page }, (messages) => {
    pages.push(messages);
    return Promise.resolve();
  });
  return pages;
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

    const pages = await roomMessagesOf(mine, 2);
    expect(pages.map((page) => page.length)).toEqual([2, 1]);
    const written = pages.flat();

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

  it('gives a private group no name once the person is out of it', async () => {
    const [mine, other] = [await user(), await user()];
    const group = await insertRoom(db(), {
      kind: 'group',
      name: 'Name they knew',
      members: [other, mine],
    });
    const discussion = await insertRoom(db(), { members: [mine] });
    for (const { id } of [group, discussion]) {
      await insertRoomMessageRow(db(), { roomId: id, senderId: mine, body: 'My words' });
      await db()
        .update(roomMembers)
        .set({ status: 'removed', endedAt: NOW })
        .where(and(eq(roomMembers.roomId, id), eq(roomMembers.userId, mine)));
    }
    await db().update(rooms).set({ name: 'Name of later' }).where(eq(rooms.id, group.id));

    const listed = await readRoomsOfUser(db(), mine, NOW);
    const written = (await roomMessagesOf(mine)).flat();

    // A discussion bears the name of a public record, which anybody may know.
    for (const found of [listed, written.map(({ room }) => room)]) {
      expect(found).toHaveLength(2);
      expect(found).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ kind: 'group', title: null }),
          expect.objectContaining({ kind: 'discussion', title: expect.any(String) as string }),
        ]),
      );
    }
    const text = JSON.stringify([listed, written]);
    expect(text).not.toContain('Name they knew');
    expect(text).not.toContain('Name of later');
    // Who is still in it reads it.
    expect((await readRoomsOfUser(db(), other, NOW))[0]?.title).toBe('Name of later');
  });

  it('names no room that was taken down', async () => {
    const mine = await user();
    const group = await insertRoom(db(), { kind: 'group', name: 'Fixture group', members: [mine] });
    await insertRoomMessageRow(db(), { roomId: group.id, senderId: mine, body: 'My words' });
    await db().update(rooms).set({ state: 'hidden' }).where(eq(rooms.id, group.id));
    expect((await roomMessagesOf(mine)).flat()).toEqual([
      expect.objectContaining({ body: 'My words', room: { kind: 'group', title: null } }),
    ]);
    expect(await roomMessagesOf(await user())).toEqual([]);
  });
});
