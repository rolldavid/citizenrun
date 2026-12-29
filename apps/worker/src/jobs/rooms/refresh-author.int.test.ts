import { roomMessages, rooms } from '@citizenrun/db';
import {
  captureLogs,
  captureOsEvents,
  getTestDb,
  insertRoom,
  insertRoomMessageRow,
  insertUser,
} from '@citizenrun/db/testing';
import type { OsEventCapture } from '@citizenrun/db/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { runJob } from '../../testing/job.ts';
import { roomsRefreshAuthor } from './refresh-author.ts';

const db = getTestDb;
let events: OsEventCapture | undefined;

afterEach(async () => {
  await events?.stop();
  events = undefined;
});

async function writtenIn(
  room: Parameters<typeof insertRoom>[1],
  message: Partial<Parameters<typeof insertRoomMessageRow>[1]> & { senderId: string },
): Promise<string> {
  const { id } = await insertRoom(db(), room);
  await insertRoomMessageRow(db(), { roomId: id, ...message });
  return id;
}

async function standing(): Promise<Map<string, { revision: number; resetRevision: number }>> {
  const rows = await db()
    .select({ id: rooms.id, revision: rooms.revision, resetRevision: rooms.resetRevision })
    .from(rooms);
  return new Map(rows.map(({ id, ...row }) => [id, row]));
}

describe('rooms.refresh-author', () => {
  it('has each room read again where something of the account can be read, and no other', async () => {
    const author = (await insertUser(db())).id;
    const other = (await insertUser(db())).id;
    const written = await writtenIn({ members: [author, other] }, { senderId: author });
    await insertRoomMessageRow(db(), { roomId: written, senderId: author });
    // They left it, and what they wrote stayed.
    const left = await writtenIn({ members: [other] }, { senderId: author });
    const group = await writtenIn(
      { kind: 'group', members: [other, author] },
      { senderId: author },
    );
    const untouched = [
      await writtenIn({ members: [author, other] }, { senderId: other }),
      await writtenIn({ state: 'hidden', members: [author] }, { senderId: author }),
      await writtenIn({ members: [author] }, { senderId: author, status: 'held' }),
      await writtenIn(
        { members: [author] },
        { senderId: author, deletedAt: new Date(), removedBy: 'author' },
      ),
    ];
    const before = await standing();
    events = await captureOsEvents(db());

    await runJob(roomsRefreshAuthor, { userId: author });

    const after = await standing();
    for (const id of [written, left, group]) {
      const revision = (before.get(id)?.revision ?? 0) + 1;
      expect(after.get(id)).toEqual({ revision, resetRevision: revision });
    }
    for (const id of untouched) {
      expect(after.get(id)).toEqual(before.get(id));
    }
    // One notice for a room, and nothing in it of the account or of the reason.
    await events.flush();
    const notice = (r: string) => ({ t: 'room', r, v: after.get(r)?.revision, z: 1 });
    expect(events.events).toEqual(
      [notice(written), notice(left), { ...notice(group), g: 1 }].sort((a, b) =>
        a.r < b.r ? -1 : 1,
      ),
    );
    const logs = captureLogs();
    expect(
      logs.lines.find((line) => line.parsed.event === 'rooms.refresh_author.done')?.parsed,
    ).toMatchObject({ count: 3 });
    expect(logs.lines.map((line) => JSON.stringify(line.parsed)).join()).not.toContain(author);
  });

  it('goes through more rooms than it reads at once', async () => {
    const author = (await insertUser(db())).id;
    for (let n = 0; n < 101; n += 1) {
      await writtenIn({ kind: 'group', members: [author] }, { senderId: author });
    }
    await runJob(roomsRefreshAuthor, { userId: author });
    const after = [...(await standing()).values()];
    expect(after).toHaveLength(101);
    expect(after.every(({ revision, resetRevision }) => revision === resetRevision)).toBe(true);
  });

  it('is idempotent', async () => {
    const author = (await insertUser(db())).id;
    const roomId = await writtenIn({ members: [author] }, { senderId: author });
    const before = await db().select().from(roomMessages);
    await runJob(roomsRefreshAuthor, { userId: author });
    await runJob(roomsRefreshAuthor, { userId: author });
    // The room is read once more, and nothing else changed.
    const { revision = 0, resetRevision } = (await standing()).get(roomId) ?? {};
    expect(resetRevision).toBe(revision);
    expect(await db().select().from(roomMessages)).toEqual(before);
  });
});
