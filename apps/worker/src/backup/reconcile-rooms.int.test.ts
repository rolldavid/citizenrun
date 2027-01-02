import {
  adminActions,
  createEnqueue,
  messages,
  roomMembers,
  roomMessages,
  rooms,
  users,
} from '@citizenrun/db';
import {
  captureLogs,
  createTestBoss,
  fakeSignatureChecks,
  getTestBucket,
  getTestDb,
  insertConversation,
  insertMessage,
  insertReport,
  insertRoom,
  insertRoomMessageRow,
  insertUser,
  listTestKeys,
  resetStorage,
} from '@citizenrun/db/testing';
import { createLogger, newId } from '@citizenrun/shared';
import { keyedHash, loadKeyRing } from '@citizenrun/shared/crypto';
import { and, eq, sql } from 'drizzle-orm';
import type { PgBoss } from 'pg-boss';
import { beforeEach, describe, expect, it } from 'vitest';
import { writeReplayEntry } from '../lib/replay.ts';
import { runQueued } from '../testing/job.ts';
import type { ModerationReplayEntry } from '../lib/replay.ts';
import { runReconcile } from './reconcile-run.ts';
import type { ReconcileReport } from './reconcile-run.ts';
import { createReconcileObjects, createReconcileStore } from './reconcile-store.ts';

const RING = loadKeyRing('0'.repeat(64), null);
const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const SINCE = new Date(Date.now() - DAY_MS);

let bossInstance: PgBoss | null = null;
let minute = 0;

const db = () => getTestDb();

beforeEach(async () => {
  minute = 0;
  await resetStorage();
});

/** Writes one entry, each a minute after the one before. */
async function write(
  entry: Omit<ModerationReplayEntry, 'v' | 'at' | 'reason' | 'userHash' | 'targetId'> &
    Partial<ModerationReplayEntry>,
): Promise<string> {
  minute += 1;
  const at = new Date(SINCE.getTime() + minute * MINUTE_MS).toISOString();
  await writeReplayEntry(await getTestBucket('backups'), 'replay/moderation', newId(), {
    v: 1,
    targetId: null,
    userHash: null,
    reason: null,
    at,
    ...entry,
  });
  return at;
}

function sanctionEntry(
  kind: 'room_sanctioned' | 'room_sanction_lifted',
  userId: string,
  sanction: NonNullable<ModerationReplayEntry['sanction']>,
) {
  const userHash = keyedHash(RING, { kind: 'user', userId });
  return write({ kind, targetType: 'user', userHash, sanction });
}

async function reconcile(apply = true): Promise<ReconcileReport> {
  bossInstance ??= await createTestBoss();
  return runReconcile(
    {
      store: createReconcileStore({
        db: db(),
        boss: bossInstance,
        enqueue: createEnqueue(bossInstance),
        checks: fakeSignatureChecks,
      }),
      objects: createReconcileObjects({
        backups: await getTestBucket('backups'),
        media: await getTestBucket('media'),
      }),
      keys: RING,
      compareNames: () => Promise.resolve(null),
      acceptDatabase: () => Promise.resolve(),
      lastCounted: () => Promise.resolve(null),
      log: createLogger({ service: 'worker', level: 'debug', sink: captureLogs().sink }),
      now: () => new Date(),
    },
    { since: SINCE, target: 'live', apply },
  );
}

async function messageRow(id: string) {
  const [row] = await db().select().from(roomMessages).where(eq(roomMessages.id, id));
  return row;
}

async function jobNames(): Promise<string[]> {
  const jobs = await db().execute<{ name: string }>(sql`select name from pgboss.job`, 'objects');
  return jobs.map(({ name }) => name);
}

describe('a restore of direct messages', () => {
  it('takes away again what a legal hold took, and tells nobody', async () => {
    const { id: conversationId, userA: senderId } = await insertConversation(db());
    const kept = await insertMessage(db(), { conversationId, senderId });
    const held = await insertMessage(db(), { conversationId, senderId });
    const target = { targetType: 'message' as const };
    const at = await write({ kind: 'message_removed', ...target, targetId: held.id });
    await write({ kind: 'message_removed', ...target, targetId: newId() });
    const state = async () => {
      const rows = await db().execute<{ id: string; deletedAt: Date | null }>(
        sql`select id, deleted_at as "deletedAt" from messages`,
        'objects',
      );
      const [row] = await db().execute<{ preview: string | null }>(
        sql`select last_preview as preview from conversations where id = ${conversationId}::uuid`,
        'objects',
      );
      const removed = rows.filter(({ deletedAt }) => deletedAt !== null);
      return { removed: removed.map(({ id }) => id), preview: row?.preview };
    };

    expect((await reconcile(false)).moderation).toMatchObject({ entries: 2, targetMissing: 1 });
    expect(await state()).toEqual({ removed: [], preview: held.body });
    expect((await reconcile()).moderation).toEqual({
      entries: 2,
      applied: 1,
      unchanged: 0,
      targetMissing: 1,
    });
    expect(await state()).toEqual({ removed: [held.id], preview: null });
    // Its text goes when it would have gone without the restore.
    expect(
      await db().$count(
        messages,
        and(eq(messages.id, held.id), eq(messages.deletedAt, new Date(at))),
      ),
    ).toBe(1);
    expect((await reconcile()).moderation).toMatchObject({ applied: 0, unchanged: 1 });
    expect(await db().$count(messages, eq(messages.id, kept.id))).toBe(1);
    expect(await jobNames()).toEqual([]);
  });
});

describe('a restore of the rooms', () => {
  it('takes away again what the platform took away, and keeps what it gave back', async () => {
    const author = await insertUser(db());
    const room = await insertRoom(db(), { members: [author.id] });
    const [gone, back] = [
      await insertRoomMessageRow(db(), { roomId: room.id, senderId: author.id }),
      await insertRoomMessageRow(db(), { roomId: room.id, senderId: author.id }),
    ];
    const target = { targetType: 'room_message' as const };
    const at = await write({ kind: 'room_message_removed', ...target, targetId: gone.id });
    await write({ kind: 'room_message_removed', ...target, targetId: back.id });
    await write({ kind: 'room_message_restored', ...target, targetId: back.id });
    await write({ kind: 'room_message_removed', ...target, targetId: newId() });
    // Open in the backup, and decided before the platform gave the message back.
    await insertReport(db(), { ...target, targetId: back.id, reason: 'child_safety' });

    // A look at it changes nothing.
    expect((await reconcile(false)).moderation).toMatchObject({ entries: 4, targetMissing: 1 });
    expect((await messageRow(gone.id))?.deletedAt).toBeNull();

    expect((await reconcile()).moderation).toEqual({
      entries: 4,
      applied: 3,
      unchanged: 0,
      targetMissing: 1,
    });
    // Its text goes when it would have gone without the restore.
    expect(await messageRow(gone.id)).toMatchObject({
      removedBy: 'platform',
      deletedAt: new Date(at),
    });
    expect((await messageRow(back.id))?.deletedAt).toBeNull();
    const [stored] = await db().select().from(rooms).where(eq(rooms.id, room.id));
    expect(stored?.lastMessageId).toBe(back.id);
    expect(await jobNames()).toEqual([]);
  });

  it('puts sanctions back in force without telling anybody, and lifts what was lifted', async () => {
    const people = [await insertUser(db()), await insertUser(db()), await insertUser(db())];
    const [banned, freed, reader] = people.map(({ id }) => id) as [string, string, string];
    const room = await insertRoom(db(), { members: [banned, freed, reader] });
    const roomId = room.id;
    const ban = { roomId, kind: 'ban' as const, until: null, reason: 'harassment' };
    const until = new Date(Date.now() + DAY_MS).toISOString();
    const past = new Date(Date.now() - MINUTE_MS).toISOString();
    await sanctionEntry('room_sanctioned', banned, ban);
    await sanctionEntry('room_sanctioned', freed, ban);
    await sanctionEntry('room_sanction_lifted', freed, ban);
    await sanctionEntry('room_sanctioned', reader, { ...ban, kind: 'read_only', until: past });
    await sanctionEntry('room_sanctioned', reader, { ...ban, kind: 'read_only', until });

    expect((await reconcile()).moderation).toMatchObject({ entries: 5, applied: 4, unchanged: 1 });
    const members = await db().select().from(roomMembers).where(eq(roomMembers.roomId, roomId));
    const statusOf = (id: string) => members.find(({ userId }) => userId === id)?.status;
    expect([statusOf(banned), statusOf(reader)]).toEqual(['removed', 'active']);
    const standing = await db().execute<{ userId: string; kind: string; until: string | null }>(
      sql`select user_id as "userId", kind, until from room_sanctions where lifted_at is null`,
      'objects',
    );
    expect(standing.map((row) => [row.userId, row.kind]).sort()).toEqual(
      [
        [banned, 'ban'],
        [reader, 'read_only'],
      ].sort(),
    );
    expect(await jobNames()).toEqual([]);
    // Once more there is nothing left to do for those that stand.
    const audited = await db().select().from(adminActions);
    expect(audited.every(({ action }) => action === 'restore.reconcile')).toBe(true);
  });

  it('hides a room again, and leaves out an entry that does not say enough', async () => {
    const room = await insertRoom(db());
    const target = { targetType: 'room' as const, targetId: room.id };
    await write({ kind: 'room_state_set', ...target, roomState: 'hidden' });
    await write({ kind: 'room_state_set', ...target });
    await write({ kind: 'room_sanctioned', targetType: 'user', userHash: 'a'.repeat(64) });
    const report = await reconcile();
    expect(report.moderation).toMatchObject({ entries: 1, applied: 1 });
    expect(report.invalidEntries).toBe(2);
    const [stored] = await db().select().from(rooms).where(eq(rooms.id, room.id));
    expect(stored?.state).toBe('hidden');
    expect(await listTestKeys('backups', 'replay/moderation/')).toHaveLength(3);
  });

  it('empties what somebody wrote who has deleted their account since', async () => {
    const [gone, reader] = [(await insertUser(db())).id, (await insertUser(db())).id];
    const room = await insertRoom(db(), { members: [gone, reader] });
    const theirs = await insertRoomMessageRow(db(), { roomId: room.id, senderId: gone });
    const other = await insertRoomMessageRow(db(), { roomId: room.id, senderId: reader });
    await writeReplayEntry(await getTestBucket('backups'), 'replay/deletions', newId(), {
      v: 1,
      kind: 'account_deleted',
      userHash: keyedHash(RING, { kind: 'user', userId: gone }),
      at: new Date(SINCE.getTime() + MINUTE_MS).toISOString(),
    });

    await reconcile();
    await runQueued({ queues: ['account.delete'] });

    expect(await messageRow(theirs.id)).toMatchObject({ body: null, senderId: null });
    expect(await messageRow(other.id)).toEqual(other);
    expect(await db().$count(users, eq(users.id, gone))).toBe(0);
  });
});
