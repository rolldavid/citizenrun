import type { OsEvent } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import type { Enqueue } from './queue/enqueue.ts';
import { emitEvent, notifyCounterparts } from './realtime.ts';
import {
  captureOsEvents,
  getTestDb,
  insertConversation,
  insertRoom,
  insertRoomMessageRow,
  insertUser,
  noJobs,
} from './testing/index.ts';
import type { OsEventCapture } from './testing/index.ts';

let capture: OsEventCapture | null = null;

async function startCapture(): Promise<OsEventCapture> {
  capture = await captureOsEvents(getTestDb());
  return capture;
}

afterEach(async () => {
  await capture?.stop();
  capture = null;
});

class Rollback extends Error {}

describe('L-emit-event', () => {
  it('emitEvent sends the payload at commit', async () => {
    const events = await startCapture();
    const u = '0195a7e0-1c2d-7f00-8a11-2b3c4d5e6f70';
    const c = '0195a7e0-1c2d-7f01-8a11-2b3c4d5e6f71';
    const m = '0195a7e1-0000-7f02-8a11-2b3c4d5e6f72';
    await getTestDb().transaction(async (tx) => {
      await emitEvent(tx, { u, t: 'message', c, m });
      // Another connection's notify commits first; this one's waits for the commit.
      await events.flush();
      expect(events.payloads).toEqual([]);
    });
    await events.flush();
    expect(events.payloads).toEqual([
      '{"u":"0195a7e0-1c2d-7f00-8a11-2b3c4d5e6f70","t":"message","c":"0195a7e0-1c2d-7f01-8a11-2b3c4d5e6f71","m":"0195a7e1-0000-7f02-8a11-2b3c4d5e6f72"}',
    ]);
    expect(events.events).toEqual([{ u, t: 'message', c, m }]);
    expect(events.invalidPayloads).toEqual([]);
  });

  it('a rolled-back transaction sends nothing', async () => {
    const events = await startCapture();
    const u = (await insertUser(getTestDb())).id;
    await expect(
      getTestDb().transaction(async (tx) => {
        await emitEvent(tx, { u, t: 'unread' });
        throw new Rollback('roll back');
      }),
    ).rejects.toBeInstanceOf(Rollback);
    await events.flush();
    expect(events.payloads).toEqual([]);
  });

  it('an invalid event throws and sends nothing', async () => {
    const events = await startCapture();
    const invalid = { u: 'x', t: 'unread' } as unknown as OsEvent;
    await expect(
      getTestDb().transaction(async (tx) => {
        await emitEvent(tx, invalid);
      }),
    ).rejects.toBeInstanceOf(ZodError);
    await events.flush();
    expect(events.payloads).toEqual([]);
  });

  it('identical events in one transaction arrive once', async () => {
    const events = await startCapture();
    const u = (await insertUser(getTestDb())).id;
    await getTestDb().transaction(async (tx) => {
      await emitEvent(tx, { u, t: 'unread' });
      await emitEvent(tx, { u, t: 'unread' });
    });
    await events.flush();
    expect(events.payloads).toEqual([`{"u":"${u}","t":"unread"}`]);
  });
});

describe('L-counterpart-unread', () => {
  it('notifyCounterparts tells everyone who shares a conversation', async () => {
    const db = getTestDb();
    const subject = (await insertUser(db)).id;
    const first = (await insertUser(db)).id;
    const second = (await insertUser(db)).id;
    const third = (await insertUser(db)).id;
    const loner = (await insertUser(db)).id;
    await insertConversation(db, { users: [subject, first] });
    await insertConversation(db, { users: [second, subject] });
    await insertConversation(db, { users: [first, third] });
    const events = await startCapture();

    await db.transaction(async (tx) => {
      await notifyCounterparts(tx, subject, noJobs);
    });
    await events.flush();
    expect(events.events).toEqual([first, second].sort().map((u) => ({ u, t: 'unread' })));
    expect(events.forUser(third)).toEqual([]);
    expect(events.forUser(subject)).toEqual([]);

    events.clear();
    await db.transaction(async (tx) => {
      await notifyCounterparts(tx, loner, noJobs);
    });
    await events.flush();
    expect(events.payloads).toEqual([]);
  });

  it('has the rooms read again that the account wrote in, and only then', async () => {
    const db = getTestDb();
    const author = (await insertUser(db)).id;
    const reader = (await insertUser(db)).id;
    const room = await insertRoom(db, { members: [author, reader] });
    await insertRoomMessageRow(db, { roomId: room.id, senderId: author });
    const queued: unknown[] = [];
    const enqueue: Enqueue = (name, payload, options) => {
      queued.push([name, payload, options?.tx !== undefined]);
      return Promise.resolve(null);
    };
    await db.transaction(async (tx) => {
      await notifyCounterparts(tx, author, enqueue);
      await notifyCounterparts(tx, reader, enqueue);
    });
    expect(queued).toEqual([['rooms.refresh-author', { userId: author }, true]]);
  });

  it('captureOsEvents separates users and clears', async () => {
    const db = getTestDb();
    const a = (await insertUser(db)).id;
    const b = (await insertUser(db)).id;
    const events = await startCapture();
    await db.transaction(async (tx) => {
      await emitEvent(tx, { u: a, t: 'unread' });
      await emitEvent(tx, { u: b, t: 'notification' });
    });
    await db.execute(sql`select pg_notify('os_events', 'not json')`);
    await events.flush();
    expect(events.forUser(a)).toEqual([{ u: a, t: 'unread' }]);
    expect(events.forUser(b)).toEqual([{ u: b, t: 'notification' }]);
    expect(events.payloads).toHaveLength(3);
    expect(events.invalidPayloads).toEqual(['not json']);
    events.clear();
    expect(events.events).toEqual([]);
    expect(events.payloads).toEqual([]);
    expect(events.invalidPayloads).toEqual([]);
  });
});
