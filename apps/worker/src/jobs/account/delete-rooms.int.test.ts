import {
  attachRoomReportContext,
  chatAttachments,
  createEnqueue,
  emitRoomChange,
  lockRoom,
  markAccountDeleting,
  moderationFlags,
  reports,
  restoreRoomMessage,
  roomMembers,
  roomMessages,
  rooms,
  users,
} from '@citizenrun/db';
import {
  captureLogs,
  createTestBoss,
  getTestBucket,
  getTestDb,
  insertModerationFlag,
  insertReport,
  insertRoom,
  insertRoomMessageRow,
  insertUser,
  listTestKeys,
  noJobs,
  putTestObject,
  resetStorage,
} from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import { FakeClock, marker } from '@citizenrun/shared/testing';
import { and, asc, eq, ne, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { solidJpeg } from '../../lib/media/images.fixtures.ts';
import {
  chatAttachment,
  roomOf,
  showChatAttachment,
} from '../../lib/media/testing/chat-attachment.ts';
import type { ChatFixture } from '../../lib/media/testing/chat-attachment.ts';
import { FakeClassifier } from '../../testing/fakes/classifier.ts';
import { runJob } from '../../testing/job.ts';
import { mediaProcessImage } from '../media/process-image.ts';
import { accountDelete } from './delete.ts';

// J-account.delete, the part in the rooms: what a going account wrote there, what a report keeps of it,
// and the group it owned.

const DAY_MS = 24 * 60 * 60 * 1000;
const db = () => getTestDb();

beforeEach(async () => {
  await resetStorage();
});

async function user(): Promise<string> {
  return (await insertUser(db())).id;
}

async function markDeleting(userId: string): Promise<void> {
  await db().transaction((tx) => markAccountDeleting(tx, userId, noJobs));
}

async function run(userId: string, clock = new FakeClock(), outcome = 'completed'): Promise<void> {
  const result = await runJob(accountDelete, { userId, skipDeferral: false }, { clock });
  expect(result.outcome).toBe(outcome);
}

const messagesOf = (roomId: string) =>
  db()
    .select()
    .from(roomMessages)
    .where(eq(roomMessages.roomId, roomId))
    .orderBy(asc(roomMessages.position));

async function messageRow(id: string) {
  const [row] = await db().select().from(roomMessages).where(eq(roomMessages.id, id));
  if (row === undefined) {
    throw new Error('The message is gone.');
  }
  return row;
}

async function roomRow(id: string) {
  const [row] = await db().select().from(rooms).where(eq(rooms.id, id));
  if (row === undefined) {
    throw new Error('The room is gone.');
  }
  return row;
}

/** A video somebody sent, with every object it may have in the store. */
async function stored(
  clock: FakeClock,
  options: Pick<Parameters<typeof chatAttachment>[2], 'in' | 'roomId' | 'sender' | 'other'>,
  state: 'processing' | 'ready' = 'ready',
): Promise<ChatFixture> {
  const bytes = new TextEncoder().encode('fixture video');
  const sent = await chatAttachment(clock, bytes, {
    ...options,
    kind: 'video',
    contentType: 'video/mp4',
  });
  for (const key of allOf(sent)) {
    await putTestObject('media', key, bytes, 'video/mp4');
  }
  if (state === 'ready') {
    await showChatAttachment(sent, clock.now());
  }
  return sent;
}

/** Every key of what was sent: the objects shown and the original. */
function allOf({ keys, upload }: ChatFixture): string[] {
  return [keys.object, keys.thumb, keys.poster, upload.key].filter((key) => key !== null).sort();
}

/** Those of its keys the store still holds. */
async function listOf(sent: ChatFixture): Promise<string[]> {
  const there = new Set(await listTestKeys('media', ''));
  return allOf(sent).filter((key) => there.has(key));
}

/** Writes many messages of one person at the next places of a room, in one statement. */
async function writeMany(roomId: string, senderId: string, count: number): Promise<void> {
  await db().transaction(async (tx) => {
    await tx.execute(
      sql`insert into room_messages (id, room_id, position, revision, sent_revision, sender_id,
                                     send_key, body, status, posted_at)
          select gen_random_uuid(), r.id, r.head_position + n, r.revision + n, r.revision + n,
                 ${senderId}::uuid, gen_random_uuid(), ${`Many ${marker()}`}, 'sent', now()
          from rooms r, generate_series(1, ${count}::int) as n where r.id = ${roomId}::uuid`,
    );
    await tx.execute(
      sql`update rooms set head_position = head_position + ${count}, revision = revision + ${count}
          where id = ${roomId}::uuid`,
    );
    await emitRoomChange(tx, roomId);
  });
}

function holdLines(): Record<string, unknown>[] {
  return captureLogs()
    .lines.filter((line) => line.parsed.event === 'account.delete.held')
    .map((line) => line.parsed);
}

async function decide(reportId: string): Promise<void> {
  await db()
    .update(reports)
    .set({ status: 'dismissed', decidedAt: new Date() })
    .where(eq(reports.id, reportId));
}

/** Something one part of a test waits for until another gives it. */
function signal(): { given: Promise<void>; give: () => void } {
  let give = (): void => undefined;
  const given = new Promise<void>((resolve) => {
    give = resolve;
  });
  return {
    given,
    give: () => {
      give();
    },
  };
}

/** Two people in a discussion; the one who goes wrote before and after the other. */
async function talk() {
  const [going, reader] = [await user(), await user()];
  const room = await insertRoom(db(), { members: [going, reader] });
  const first = await insertRoomMessageRow(db(), { roomId: room.id, senderId: going });
  const answer = await insertRoomMessageRow(db(), {
    roomId: room.id,
    senderId: reader,
    replyToId: first.id,
  });
  const last = await insertRoomMessageRow(db(), { roomId: room.id, senderId: going });
  return { going, reader, room, first, answer, last };
}

describe('J-account.delete in the rooms', () => {
  it('leaves an empty place of each message, and what others wrote', async () => {
    const { going, reader, room, first, answer, last } = await talk();
    await insertModerationFlag(db(), { targetType: 'room_message', targetId: first.id });
    await insertModerationFlag(db(), { targetType: 'room_message', targetId: answer.id });
    const before = await roomRow(room.id);
    await markDeleting(going);

    await run(going);

    for (const id of [first.id, last.id]) {
      expect(await messageRow(id)).toMatchObject({
        body: null,
        senderId: null,
        removedBy: 'author',
        deletedAt: expect.any(Date) as Date,
        purgedAt: expect.any(Date) as Date,
      });
    }
    expect((await messageRow(first.id)).position).toBe(first.position);
    expect(await messageRow(answer.id)).toEqual(answer);
    const after = await roomRow(room.id);
    // The newest message is now the other person's, and each empty place is a change of its own.
    expect(after).toMatchObject({
      lastMessageId: answer.id,
      lastSenderId: reader,
      headPosition: before.headPosition,
      revision: before.revision + 2,
      updatedAt: before.updatedAt,
    });
    const revisions = [first.id, last.id].map(async (id) => (await messageRow(id)).revision);
    expect(await Promise.all(revisions)).toEqual([before.revision + 1, before.revision + 2]);
    const flags = await db().select({ id: moderationFlags.targetId }).from(moderationFlags);
    expect(flags).toEqual([{ id: answer.id }]);
    expect(captureLogs().lines.some((line) => line.raw.includes(marker()))).toBe(false);
  });

  it('goes on where it was stopped, batch by batch', async () => {
    const { going, room, answer } = await talk();
    await writeMany(room.id, going, 1100);
    const { revision } = await roomRow(room.id);
    await markDeleting(going);
    // The third batch fails: one of its messages may not be changed.
    await db().execute(sql`create table stopped_at (id uuid)`);
    await db().execute(
      sql`insert into stopped_at select id from room_messages where sender_id = ${going}::uuid
          order by id desc limit 1`,
    );
    await db().execute(
      sql`create function stop_here() returns trigger language plpgsql as $$
          begin
            if exists (select 1 from stopped_at s where s.id = new.id) then
              raise exception 'stopped';
            end if;
            return new;
          end $$`,
    );
    await db().execute(
      sql`create trigger stop_here before update on room_messages
          for each row execute function stop_here()`,
    );
    try {
      await run(going, new FakeClock(), 'failed');
      const left = await messagesOf(room.id);
      expect(left.filter((row) => row.senderId === going)).toHaveLength(102);
      expect(left.filter((row) => row.purgedAt !== null)).toHaveLength(1000);
      expect((await roomRow(room.id)).revision).toBe(revision + 1000);
      expect(await db().$count(users, eq(users.id, going))).toBe(1);
    } finally {
      await db().execute(sql`drop trigger stop_here on room_messages`);
      await db().execute(sql`drop function stop_here()`);
      await db().execute(sql`drop table stopped_at`);
    }

    await run(going);

    const all = await messagesOf(room.id);
    expect(all).toHaveLength(1103);
    const ended = all.filter((row) => row.id !== answer.id);
    expect(ended.every((row) => row.body === null && row.senderId === null)).toBe(true);
    // No two changes share a revision, and none is past the room's.
    expect(new Set(all.map((row) => row.revision)).size).toBe(1103);
    expect((await roomRow(room.id)).revision).toBe(revision + 1102);
    expect(await db().$count(users, eq(users.id, going))).toBe(0);
  });

  it('keeps a reported message for its review, out of everybody’s sight', async () => {
    const clock = new FakeClock();
    const { going, reader, room, first, last } = await talk();
    const { id: reportId } = await insertReport(db(), {
      reporterId: reader,
      targetType: 'room_message',
      targetId: first.id,
    });
    await markDeleting(going);

    await run(going, clock);

    expect(await messageRow(first.id)).toMatchObject({
      body: first.body,
      senderId: going,
      removedBy: 'author',
      purgedAt: null,
    });
    expect(await messageRow(last.id)).toMatchObject({ body: null, senderId: null });
    const held = await roomRow(room.id);
    // Whoever has read it reads the room anew, since its author is hidden already.
    expect(held.resetRevision).toBe(held.revision);
    expect(await db().$count(users, eq(users.id, going))).toBe(1);
    expect(await db().$count(roomMembers, eq(roomMembers.userId, going))).toBe(0);
    expect(holdLines()).toEqual([
      expect.objectContaining({ reason: 'open_report', heldRoomMessages: 1 }),
    ]);

    // Nothing changes while it is open, and nobody can bring it back.
    await run(going, clock);
    expect(await roomRow(room.id)).toEqual(held);
    const enqueue = createEnqueue(await createTestBoss());
    expect(
      await db().transaction((tx) =>
        restoreRoomMessage(tx, { adminId: reader, now: clock.now(), enqueue }, first.id),
      ),
    ).toBe('taken_back');

    await decide(reportId);
    await run(going, clock);
    expect(await messageRow(first.id)).toMatchObject({ body: null, senderId: null });
    expect((await roomRow(room.id)).revision).toBe(held.revision + 1);
    expect(await db().$count(users, eq(users.id, going))).toBe(0);
    expect(captureLogs().lines.some((line) => line.raw.includes(marker()))).toBe(false);
  });

  it('keeps it for 30 days at most, and for nothing they reported themselves', async () => {
    const clock = new FakeClock();
    const { going, reader, room, first, answer } = await talk();
    await insertReport(db(), {
      reporterId: reader,
      targetType: 'room_message',
      targetId: first.id,
    });
    await markDeleting(going);
    await db()
      .update(users)
      .set({ deletionRequestedAt: new Date(clock.now().getTime() - 30 * DAY_MS) })
      .where(eq(users.id, going));
    await run(going, clock);
    expect(await messageRow(first.id)).toMatchObject({ body: null, senderId: null });
    expect(await db().$count(users, eq(users.id, going))).toBe(0);

    const report = { reporterId: reader };
    await insertReport(db(), { ...report, targetType: 'room_message', targetId: newId() });
    await insertReport(db(), { ...report, targetType: 'room', targetId: room.id });
    await markDeleting(reader);
    await run(reader, clock);
    expect(await messageRow(answer.id)).toMatchObject({ body: null, senderId: null });
    expect(await db().$count(users, eq(users.id, reader))).toBe(0);
  });

  it('keeps who wrote it while a report of child abuse is open', async () => {
    const { going, reader, first } = await talk();
    await insertReport(db(), {
      reporterId: reader,
      targetType: 'room_message',
      targetId: first.id,
      reason: 'child_safety',
    });
    await markDeleting(going);
    await run(going);
    expect(holdLines()).toEqual([
      expect.objectContaining({ heldRoomMessages: 1, heldIdentities: 1 }),
    ]);
    const [kept] = await db()
      .select({ email: users.email, emailStatus: users.emailStatus })
      .from(users)
      .where(eq(users.id, going));
    expect(kept).toEqual({ email: expect.any(String) as string, emailStatus: 'disabled' });
  });

  it('waits while a legal hold on one of their messages is being made', async () => {
    const { going, first } = await talk();
    await createEnqueue(await createTestBoss())('legal.hold', {
      holdId: newId(),
      reason: 'ncmec_report',
      targetType: 'message',
      targetId: first.id,
      adminId: null,
    });
    await markDeleting(going);
    await run(going);
    expect(await messageRow(first.id)).toEqual(first);
  });

  it('hands their group on, also when two who run it go at the same time', async () => {
    const [owner, admin, member] = [await user(), await user(), await user()];
    const group = await insertRoom(db(), { kind: 'group', members: [owner, admin, member] });
    await db()
      .update(roomMembers)
      .set({ role: 'admin' })
      .where(and(eq(roomMembers.roomId, group.id), eq(roomMembers.userId, admin)));
    await markDeleting(owner);
    await markDeleting(admin);

    await Promise.all([run(owner), run(admin)]);

    const left = await db()
      .select({ userId: roomMembers.userId, role: roomMembers.role })
      .from(roomMembers)
      .where(eq(roomMembers.roomId, group.id));
    expect(left).toEqual([{ userId: member, role: 'owner' }]);
    expect(await roomRow(group.id)).toMatchObject({ state: 'open' });
  });

  it('closes a group that nobody is left in, with the places of its messages', async () => {
    const [owner, other] = [await user(), await user()];
    const group = await insertRoom(db(), { kind: 'group', members: [owner] });
    const theirs = await insertRoomMessageRow(db(), { roomId: group.id, senderId: other });
    const own = await insertRoomMessageRow(db(), { roomId: group.id, senderId: owner });
    await markDeleting(owner);
    await run(owner);
    const closed = await roomRow(group.id);
    expect(closed).toMatchObject({ state: 'archived', lastMessageId: theirs.id });
    expect((await messageRow(own.id)).body).toBeNull();
    expect(
      await db().$count(
        roomMessages,
        and(eq(roomMessages.roomId, group.id), ne(roomMessages.id, own.id)),
      ),
    ).toBe(1);
  });

  it('empties the store of all they sent and were sent, and of what was still looked at', async () => {
    const clock = new FakeClock();
    const [going, reader] = [await insertUser(db()), await insertUser(db())];
    const both = { sender: going, other: reader };
    const roomId = await roomOf('discussion', [going, reader], clock.now());
    const own = await stored(clock, { ...both, in: 'discussion', roomId });
    const waiting = await stored(clock, { ...both, in: 'discussion', roomId }, 'processing');
    const theirs = await stored(clock, {
      sender: reader,
      other: going,
      in: 'discussion',
      roomId,
    });
    const direct = await stored(clock, { ...both, in: 'direct' });
    const toThem = await stored(clock, {
      sender: await insertUser(db()),
      other: going,
      in: 'direct',
    });
    const elsewhere = await stored(clock, { sender: reader, in: 'direct' });
    await markDeleting(going.id);

    await run(going.id, clock);

    for (const gone of [own, waiting, direct, toThem]) {
      expect(await listOf(gone)).toEqual([]);
      expect(await db().$count(chatAttachments, eq(chatAttachments.id, gone.attachmentId))).toBe(0);
    }
    for (const kept of [theirs, elsewhere]) {
      expect(await listOf(kept)).toEqual(allOf(kept));
    }
    expect(await listTestKeys('media', 'trash/')).toEqual([]);
    expect(captureLogs().lines.some((line) => line.raw.includes('chats/'))).toBe(false);
  });

  it('leaves nothing when a job was looking at a direct message meanwhile', async () => {
    const clock = new FakeClock();
    const [going, other] = [await insertUser(db()), await insertUser(db())];
    const sent = await chatAttachment(clock, await solidJpeg(600, 400), {
      in: 'direct',
      kind: 'photo',
      contentType: 'image/jpeg',
      sender: other,
      other: going,
    });
    const classifier = new FakeClassifier();
    const score = classifier.score.bind(classifier);
    vi.spyOn(classifier, 'score').mockImplementation(async (...args) => {
      await markDeleting(going.id);
      await run(going.id, clock);
      return score(...args);
    });
    await runJob(mediaProcessImage, sent.payload, { clock, classifier });
    expect(await listTestKeys('media', '')).toEqual([]);
    expect(await db().$count(users, eq(users.id, going.id))).toBe(0);
  });

  it('leaves nothing when a job writes its files right after the deletion took them', async () => {
    const clock = new FakeClock();
    const [going, other] = [await insertUser(db()), await insertUser(db())];
    const sent = await chatAttachment(clock, await solidJpeg(600, 400), {
      in: 'direct',
      kind: 'photo',
      contentType: 'image/jpeg',
      sender: other,
      other: going,
    });
    const taken = signal();
    const written = signal();
    const media = await getTestBucket('media');
    const name = 'fixture-deletion-waits';
    let first = true;
    media.client.middlewareStack.add(
      (next) => async (args) => {
        const result = await next(args);
        const { Delete } = args.input as { Delete?: { Objects?: { Key?: string }[] } };
        // The first is the deletion's; the job then deletes what it wrote after it.
        if (first && Delete?.Objects?.some(({ Key }) => Key === sent.keys.object) === true) {
          first = false;
          taken.give();
          await written.given;
        }
        return result;
      },
      { step: 'initialize', name },
    );
    onTestFinished(() => {
      media.client.middlewareStack.remove(name);
    });
    const classifier = new FakeClassifier();
    const score = classifier.score.bind(classifier);
    let deletion: Promise<void> = Promise.resolve();
    vi.spyOn(classifier, 'score').mockImplementation(async (...args) => {
      await markDeleting(going.id);
      deletion = run(going.id, clock);
      await taken.given;
      return score(...args);
    });

    await runJob(mediaProcessImage, sent.payload, { clock, classifier });
    written.give();
    await deletion;

    expect(await listTestKeys('media', '')).toEqual([]);
    expect(await db().$count(users, eq(users.id, going.id))).toBe(0);
  });

  it('keeps the file of a reported message, and its original for a report of child abuse', async () => {
    const clock = new FakeClock();
    const [going, reader] = [await insertUser(db()), await insertUser(db())];
    const roomId = await roomOf('discussion', [going, reader], clock.now());
    const both = { sender: going, other: reader };
    const inRoom = await stored(clock, { ...both, in: 'discussion', roomId });
    const unreported = await stored(clock, { ...both, in: 'discussion', roomId });
    const direct = await stored(clock, { ...both, in: 'direct' });
    const report = { reporterId: reader.id };
    const first = await insertReport(db(), {
      ...report,
      targetType: 'room_message',
      targetId: inRoom.messageId,
      reason: 'child_safety',
    });
    const second = await insertReport(db(), {
      ...report,
      targetType: 'message',
      targetId: direct.messageId,
      reason: 'harassment',
    });
    await markDeleting(going.id);

    await run(going.id, clock);

    expect(await listOf(inRoom)).toEqual(allOf(inRoom));
    expect(await listOf(unreported)).toEqual([]);
    // The original is kept for a report of child abuse alone.
    expect(await listOf(direct)).toEqual(allOf(direct).filter((key) => key !== direct.upload.key));

    await decide(first.id);
    await decide(second.id);
    await run(going.id, clock);
    expect(await listOf(inRoom)).toEqual([]);
    expect(await listOf(direct)).toEqual([]);
    expect(await listTestKeys('media', '')).toEqual([]);
    expect(await db().$count(chatAttachments)).toBe(0);
    expect(await db().$count(users, eq(users.id, going.id))).toBe(0);
  });

  it('keeps the file a report of child abuse on the whole chat has copied, with its original', async () => {
    const clock = new FakeClock();
    const [going, reader] = [await insertUser(db()), await insertUser(db())];
    const roomId = await roomOf('discussion', [going, reader], clock.now());
    const both = { sender: going, other: reader };
    const copied = await stored(clock, { ...both, in: 'discussion', roomId });
    const words = await insertRoomMessageRow(db(), { roomId, senderId: going.id });
    const report = { reporterId: reader.id, targetType: 'room' as const, targetId: roomId };
    const { id: reportId } = await insertReport(db(), { ...report, reason: 'child_safety' });
    await db().transaction(async (tx) => {
      await lockRoom(tx, roomId);
      await attachRoomReportContext(tx, { reportId, roomId, floor: 0, anchor: null });
    });
    const later = await stored(clock, { ...both, in: 'discussion', roomId });
    await markDeleting(going.id);

    await run(going.id, clock);

    expect(await listOf(copied)).toEqual(allOf(copied));
    expect(await listOf(later)).toEqual([]);
    expect(await messageRow(words.id)).toMatchObject({ body: null, senderId: null });
    expect(await messageRow(copied.messageId)).toMatchObject({
      senderId: going.id,
      removedBy: 'author',
      purgedAt: null,
    });
    expect(holdLines()).toEqual([
      expect.objectContaining({ heldRoomMessages: 1, heldIdentities: 1 }),
    ]);

    // No longer than 30 days after the request, though nobody has decided.
    await db()
      .update(users)
      .set({ deletionRequestedAt: new Date(clock.now().getTime() - 30 * DAY_MS) })
      .where(eq(users.id, going.id));
    await run(going.id, clock);
    expect(await listOf(copied)).toEqual([]);
    expect(await db().$count(users, eq(users.id, going.id))).toBe(0);
  });

  it('keeps no file for a report on the whole chat for another reason', async () => {
    const clock = new FakeClock();
    const [going, reader] = [await insertUser(db()), await insertUser(db())];
    const roomId = await roomOf('discussion', [going, reader], clock.now());
    const sent = await stored(clock, { sender: going, other: reader, in: 'discussion', roomId });
    const { id: reportId } = await insertReport(db(), {
      reporterId: reader.id,
      targetType: 'room',
      targetId: roomId,
      reason: 'harassment',
    });
    await db().transaction(async (tx) => {
      await lockRoom(tx, roomId);
      await attachRoomReportContext(tx, { reportId, roomId, floor: 0, anchor: null });
    });
    await markDeleting(going.id);
    await run(going.id, clock);
    expect(await listOf(sent)).toEqual([]);
    expect(await db().$count(users, eq(users.id, going.id))).toBe(0);
  });
});
