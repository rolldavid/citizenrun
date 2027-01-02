import { newId } from '@citizenrun/shared';
import { and, eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Tx } from '../client.ts';
import type { Enqueue } from '../queue/enqueue.ts';
import {
  adminActions,
  legalHolds,
  moderationFlags,
  reports,
  roomInvitations,
  roomMembers,
  roomMessages,
  roomSanctions,
  roomSeats,
  rooms,
} from '../schema/index.ts';
import {
  getTestDb,
  insertLegalHold,
  insertOffice,
  insertReport,
  insertRoom,
  insertRoomMessageRow,
  insertUser,
} from '../testing/index.ts';
import { enterDiscussion } from './enter.ts';
import { acceptInvitation, handOnOneGroup, inviteToGroup, transferGroup } from './groups.ts';
import { attachRoomReportContext } from '../room-body-review.ts';
import { flagRoomMessage } from './held.ts';
import {
  findRooms,
  listHeldRoomMessages,
  releaseRoomMessage,
  removeRoomMessage,
  restoreRoomMessage,
  roomForReview,
  roomReportContext,
  setMemberLimit,
  setRoomState,
  setSlowMode,
} from './review.ts';
import type { AdminCall } from './sanctions.ts';
import { liftSanction, listSanctions, sanctionMember } from './sanctions.ts';
import { lockRoom, takeAwayRoomMessage } from './send.ts';

const NOW = new Date('2027-03-01T12:00:00.000Z');
const HOUR_MS = 60 * 60 * 1000;
const CANARY = 'canary-words-of-a-room';

const db = () => getTestDb();

let adminId: string;
let jobs: { name: string; payload: Record<string, unknown> }[];

beforeEach(async () => {
  adminId = (await insertUser(db())).id;
  jobs = [];
});

function admin(): AdminCall {
  const enqueue = (name: string, payload: Record<string, unknown>) => {
    jobs.push({ name, payload });
    return Promise.resolve(null);
  };
  // The calls are recorded, not queued.
  return { adminId, now: NOW, enqueue: enqueue as unknown as Enqueue };
}

const user = async (): Promise<string> => (await insertUser(db())).id;
const tx = <T>(work: (tx: Tx) => Promise<T>): Promise<T> => db().transaction(work);

async function roomRow(id: string) {
  const [row] = await db().select().from(rooms).where(eq(rooms.id, id));
  if (row === undefined) {
    throw new Error('The room is missing.');
  }
  return row;
}

async function messageRow(id: string) {
  const [row] = await db().select().from(roomMessages).where(eq(roomMessages.id, id));
  if (row === undefined) {
    throw new Error('The message is missing.');
  }
  return row;
}

async function memberRow(roomId: string, userId: string) {
  const [row] = await db()
    .select()
    .from(roomMembers)
    .where(and(eq(roomMembers.roomId, roomId), eq(roomMembers.userId, userId)));
  return row;
}

async function activeCount(roomId: string): Promise<number | undefined> {
  const [row] = await db().select().from(roomSeats).where(eq(roomSeats.roomId, roomId));
  return row?.activeCount;
}

/** Until a statement of another transaction waits for a lock, or for two seconds. */
async function untilWaiting(): Promise<void> {
  for (let round = 0; round < 200; round += 1) {
    const [row] = await db().execute<{ waiting: boolean }>(
      sql`select exists (select 1 from pg_stat_activity
            where datname = current_database() and wait_event_type = 'Lock') as waiting`,
      'objects',
    );
    if (row?.waiting === true) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** A release that closes these reports. */
const release = (t: Tx, messageId: string, reportIds: readonly string[] = []) =>
  releaseRoomMessage(t, admin(), { messageId, reportIds });

/** The actions written so far, the first one first; none holds a word of a message or a name. */
async function actions() {
  const rows = await db().select().from(adminActions).orderBy(adminActions.id);
  expect(JSON.stringify(rows)).not.toContain(CANARY);
  expect(JSON.stringify(jobs)).not.toContain(CANARY);
  expect(rows.every((row) => row.adminId === adminId)).toBe(true);
  return rows.map(({ action, target }) => ({ action, target }));
}

const flagsOf = (messageId: string) =>
  db().select().from(moderationFlags).where(eq(moderationFlags.targetId, messageId));

/** A held message that hit a word list, in a discussion with two members. */
async function heldMessage() {
  const [author, reader] = [await user(), await user()];
  const room = await insertRoom(db(), { members: [author, reader] });
  const first = await insertRoomMessageRow(db(), { roomId: room.id, senderId: reader });
  const held = await insertRoomMessageRow(db(), {
    roomId: room.id,
    senderId: author,
    status: 'held',
    body: CANARY,
    replyToId: first.id,
  });
  await tx((t) =>
    flagRoomMessage(t, { messageId: held.id, source: 'keyword', label: 'slurs', now: NOW }),
  );
  return { roomId: room.id, author, reader, first, held };
}

describe('the messages that wait to be looked at', () => {
  it('are listed with why, and the look is written down', async () => {
    const { roomId, author, held } = await heldMessage();
    await insertReport(db(), { targetType: 'room_message', targetId: held.id });

    const list = await tx((t) =>
      listHeldRoomMessages(t, admin(), { roomId: null, after: null, limit: 10 }),
    );
    expect(list).toMatchObject([
      {
        id: held.id,
        roomId,
        roomKind: 'discussion',
        subject: { kind: 'office' },
        position: 2,
        senderId: author,
        body: CANARY,
        shared: null,
        attachment: null,
        wasShown: false,
        flags: [{ source: 'keyword', label: 'slurs', at: NOW.toISOString() }],
        openReports: 1,
      },
    ]);
    expect(await actions()).toEqual([
      {
        action: 'room_message.view',
        target: { type: 'room_message', id: held.id, message_ids: [held.id] },
      },
    ]);
    // An empty page opened nothing.
    const after = await tx((t) =>
      listHeldRoomMessages(t, admin(), { roomId, after: held.id, limit: 10 }),
    );
    expect(after).toEqual([]);
    expect(await actions()).toHaveLength(1);
  });

  it('one is released to everybody at its place, and who it answers is told then', async () => {
    const { roomId, author, held } = await heldMessage();
    const before = await roomRow(roomId);

    expect(await tx((t) => release(t, held.id))).toBe('released');
    const [room, message] = [await roomRow(roomId), await messageRow(held.id)];
    expect(room.revision).toBe(before.revision + 1);
    expect(room).toMatchObject({ lastMessageId: held.id, lastPosition: 2, lastSenderId: author });
    expect(message).toMatchObject({
      status: 'sent',
      position: 2,
      revision: room.revision,
      sentRevision: room.revision,
    });
    expect((await memberRow(roomId, author))?.lastVisibleAt).toEqual(message.postedAt);
    expect(await flagsOf(held.id)).toMatchObject([
      { resolution: 'released', resolvedBy: adminId, resolvedAt: NOW },
    ]);
    expect(jobs).toEqual([
      { name: 'notify.event', payload: { event: 'room_reply', messageId: held.id } },
    ]);
    // Twice changes nothing.
    expect(await tx((t) => release(t, held.id))).toBe('not_held');
    expect(await tx((t) => release(t, newId()))).toBe('not_found');
    expect((await actions()).map(({ action }) => action)).toEqual(['room_message.release']);
    expect((await roomRow(roomId)).revision).toBe(room.revision);
  });

  it('one that was seen before keeps the revision it was first seen at, and tells nobody again', async () => {
    const { roomId, reader } = await heldMessage();
    const seen = await insertRoomMessageRow(db(), { roomId, senderId: reader });
    await db().update(roomMessages).set({ status: 'held' }).where(eq(roomMessages.id, seen.id));
    await tx((t) => release(t, seen.id));
    expect((await messageRow(seen.id)).sentRevision).toBe(seen.sentRevision);
    expect(jobs).toEqual([]);
  });

  it('a release dismisses the open reports on it, so that only a later one counts', async () => {
    const { roomId, held } = await heldMessage();
    const about = { targetType: 'room_message' as const, targetId: held.id };
    const open = [
      await insertReport(db(), { ...about, reporterAddrHash: 'fixture-hash' }),
      await insertReport(db(), about),
    ];
    const actioned = await insertReport(db(), { ...about, status: 'actioned', decidedAt: NOW });
    const other = await insertRoomMessageRow(db(), { roomId, senderId: await user() });
    const elsewhere = await insertReport(db(), { ...about, targetId: other.id });
    const named = [...open, actioned, elsewhere].map(({ id }) => id);

    expect(await tx((t) => release(t, held.id, named))).toBe('released');
    const later = await insertReport(db(), about);

    const rows = new Map((await db().select().from(reports)).map((row) => [row.id, row] as const));
    for (const { id } of open) {
      expect(rows.get(id)).toMatchObject({
        status: 'dismissed',
        decidedBy: adminId,
        decidedAt: NOW,
        reporterAddrHash: null,
      });
    }
    expect(rows.get(actioned.id)?.status).toBe('actioned');
    expect(rows.get(elsewhere.id)?.status).toBe('open');
    expect(rows.get(later.id)?.status).toBe('open');
    const ids = open.map(({ id }) => id).sort();
    // Each reporter hears of it, as of any report that is dismissed.
    expect(jobs.filter(({ payload }) => payload['event'] === 'report_decided')).toEqual(
      ids.map((reportId) => ({
        name: 'notify.event',
        payload: { event: 'report_decided', reportId },
      })),
    );
    expect((await actions())[0]?.target).toMatchObject({ report_ids: ids });

    // What is not held any more is not decided by a second release.
    expect(await tx((t) => release(t, held.id, [later.id]))).toBe('not_held');
    const [still] = await db().select().from(reports).where(eq(reports.id, later.id));
    expect(still?.status).toBe('open');
  });

  it('a message stays held while a report is open that the decision does not name', async () => {
    const { roomId, held } = await heldMessage();
    const about = { targetType: 'room_message' as const, targetId: held.id };
    const seen = await insertReport(db(), about);
    const later = await insertReport(db(), { ...about, reason: 'child_safety' });
    const before = await roomRow(roomId);

    expect(await tx((t) => release(t, held.id, [seen.id]))).toBe('still_reported');
    const status = new Map(
      (await db().select().from(reports)).map((row) => [row.id, row.status] as const),
    );
    expect(status.get(seen.id)).toBe('dismissed');
    expect(status.get(later.id)).toBe('open');
    expect(await messageRow(held.id)).toMatchObject({ status: 'held', sentRevision: null });
    expect((await roomRow(roomId)).revision).toBe(before.revision);
    expect(await flagsOf(held.id)).toMatchObject([{ resolvedAt: null }]);
    expect(jobs).toEqual([
      { name: 'notify.event', payload: { event: 'report_decided', reportId: seen.id } },
    ]);
    expect(await actions()).toEqual([
      {
        action: 'report.decide',
        target: {
          type: 'report',
          id: seen.id,
          target_type: 'room_message',
          target_id: held.id,
          report_ids: [seen.id],
          outcome: 'dismiss',
        },
      },
    ]);
    // Without a name nothing is closed and nothing is written.
    expect(await tx((t) => release(t, held.id))).toBe('still_reported');
    expect(await actions()).toHaveLength(1);
    expect(await tx((t) => release(t, held.id, [later.id]))).toBe('released');
  });

  it('a report that comes while the message is being released keeps it held', async () => {
    const { roomId, held } = await heldMessage();
    const seen = await insertReport(db(), { targetType: 'room_message', targetId: held.id });
    const sent: Promise<string>[] = [];
    await tx(async (t) => {
      // As a report is stored: under the lock of the room.
      await lockRoom(t, roomId);
      await t.insert(reports).values({
        id: newId(),
        targetType: 'room_message',
        targetId: held.id,
        reason: 'child_safety',
      });
      sent.push(tx((other) => release(other, held.id, [seen.id])));
      await untilWaiting();
    });
    expect(await Promise.all(sent)).toEqual(['still_reported']);
    expect(await messageRow(held.id)).toMatchObject({ status: 'held' });
  });

  it('none is left after its author took it back', async () => {
    const { roomId, held } = await heldMessage();
    await tx((t) => takeAwayRoomMessage(t, { messageId: held.id, roomId, by: 'author', now: NOW }));
    expect(await flagsOf(held.id)).toMatchObject([{ resolution: 'removed', resolvedBy: null }]);
    expect(await tx((t) => release(t, held.id))).toBe('not_held');
    expect(
      await tx((t) => listHeldRoomMessages(t, admin(), { roomId: null, after: null, limit: 10 })),
    ).toEqual([]);
  });
});

describe('a removal by the platform', () => {
  it('does not end while a report of child abuse shows the message', async () => {
    const { roomId, held } = await heldMessage();
    await tx((t) => release(t, held.id));
    const report = async (
      targetType: 'room' | 'room_message',
      reason: 'child_safety' | 'spam',
    ): Promise<string> => {
      const targetId = targetType === 'room' ? roomId : held.id;
      const { id: reportId } = await insertReport(db(), { targetType, targetId, reason });
      await tx(async (t) => {
        await lockRoom(t, roomId);
        const anchor = targetType === 'room' ? null : { position: held.position ?? 0 };
        await attachRoomReportContext(t, { reportId, roomId, floor: 0, anchor });
      });
      return reportId;
    };
    const close = (id: string) =>
      db().update(reports).set({ status: 'actioned', decidedAt: NOW }).where(eq(reports.id, id));
    const restore = () => tx((t) => restoreRoomMessage(t, admin(), held.id));
    const input = { messageId: held.id, reason: 'child_safety' as const };
    // One for another reason, and one on the chat without a copy of this message, are in nobody's way.
    await report('room_message', 'spam');
    await report('room', 'spam');
    await insertReport(db(), { targetType: 'room', targetId: roomId, reason: 'child_safety' });
    const onChat = await report('room', 'child_safety');
    const onMessage = await report('room_message', 'child_safety');
    await tx((t) => removeRoomMessage(t, admin(), input));
    jobs = [];
    const written = (await actions()).length;

    expect(await restore()).toBe('still_reported');
    await close(onChat);
    expect(await restore()).toBe('still_reported');
    expect(await messageRow(held.id)).toMatchObject({ removedBy: 'platform', deletedAt: NOW });
    expect(await actions()).toHaveLength(written);
    expect(jobs).toEqual([]);
    await close(onMessage);
    expect(await restore()).toBe('restored');
  });

  it('does not end when such a report comes while the message is being restored', async () => {
    const { roomId, held } = await heldMessage();
    const input = { messageId: held.id, reason: 'harassment' as const };
    await tx((t) => removeRoomMessage(t, admin(), input));
    const sent: Promise<string>[] = [];
    await tx(async (t) => {
      // As a report is stored: under the lock of the room.
      await lockRoom(t, roomId);
      sent.push(tx((other) => restoreRoomMessage(other, admin(), held.id)));
      await untilWaiting();
      await t.insert(reports).values({
        id: newId(),
        targetType: 'room_message',
        targetId: held.id,
        reason: 'child_safety',
      });
    });
    expect(await Promise.all(sent)).toEqual(['still_reported']);
    expect(await messageRow(held.id)).toMatchObject({ removedBy: 'platform' });
  });

  it('takes the message away for all, and comes back with a restore', async () => {
    const { roomId, first, held } = await heldMessage();
    await tx((t) => release(t, held.id));
    jobs = [];
    const input = { messageId: held.id, reason: 'harassment' as const };
    expect(await tx((t) => removeRoomMessage(t, admin(), input))).toBe('removed');
    expect(await messageRow(held.id)).toMatchObject({ removedBy: 'platform', deletedAt: NOW });
    expect(await roomRow(roomId)).toMatchObject({ lastMessageId: first.id });
    expect(await tx((t) => removeRoomMessage(t, admin(), input))).toBe('already_removed');

    expect(await tx((t) => restoreRoomMessage(t, admin(), held.id))).toBe('restored');
    const back = await messageRow(held.id);
    expect(back).toMatchObject({ removedBy: null, deletedAt: null, status: 'sent' });
    expect(await roomRow(roomId)).toMatchObject({
      lastMessageId: held.id,
      revision: back.revision,
    });
    expect(await tx((t) => restoreRoomMessage(t, admin(), held.id))).toBe('not_removed');
    const written = await actions();
    expect(written.map(({ action }) => action)).toEqual([
      'room_message.release',
      'room_message.remove',
      'room_message.restore',
    ]);
    expect(written[1]?.target).toMatchObject({ reason: 'harassment', room_id: roomId });
    // Its author gets no notice; the two changes go into the log a restore reads.
    expect(jobs.map(({ name, payload }) => [name, payload['kind'], payload['targetId']])).toEqual([
      ['replay.log', 'room_message_removed', held.id],
      ['replay.log', 'room_message_restored', held.id],
    ]);
  });

  it('never brings back what its author or an admin of the group took away as well', async () => {
    const [owner, author] = [await user(), await user()];
    const { id: roomId } = await insertRoom(db(), { kind: 'group', members: [owner, author] });
    for (const by of ['author', 'group_admin'] as const) {
      const message = await insertRoomMessageRow(db(), { roomId, senderId: author });
      await tx((t) => removeRoomMessage(t, admin(), { messageId: message.id, reason: 'spam' }));
      const { revision } = await messageRow(message.id);
      expect(
        await tx((t) => takeAwayRoomMessage(t, { messageId: message.id, roomId, by, now: NOW })),
      ).toBe(false);
      expect(await messageRow(message.id)).toMatchObject({ removedBy: by, revision });
      expect(await tx((t) => restoreRoomMessage(t, admin(), message.id))).toBe('taken_back');
      // The other way round the platform changes nothing.
      expect(
        await tx((t) => removeRoomMessage(t, admin(), { messageId: message.id, reason: 'spam' })),
      ).toBe('already_removed');
      expect((await messageRow(message.id)).removedBy).toBe(by);
    }
  });

  it('stays while a legal hold keeps it, as a post does', async () => {
    const author = await user();
    const { id: roomId } = await insertRoom(db(), { members: [author] });
    const message = await insertRoomMessageRow(db(), { roomId, senderId: author });
    await tx((t) => removeRoomMessage(t, admin(), { messageId: message.id, reason: 'other' }));
    const hold = await insertLegalHold(db(), {
      targetType: 'room_message',
      targetId: message.id,
      userId: author,
    });
    expect(await tx((t) => restoreRoomMessage(t, admin(), message.id))).toBe('gone');
    expect((await messageRow(message.id)).removedBy).toBe('platform');
    await db()
      .update(legalHolds)
      .set({ status: 'destroyed', destroyedAt: NOW })
      .where(eq(legalHolds.id, hold.id));
    expect(await tx((t) => restoreRoomMessage(t, admin(), message.id))).toBe('restored');
  });

  it('has nothing to bring back once the text is gone', async () => {
    const author = await user();
    const { id: roomId } = await insertRoom(db(), { members: [author] });
    const message = await insertRoomMessageRow(db(), {
      roomId,
      senderId: author,
      body: null,
      deletedAt: NOW,
      removedBy: 'platform',
      purgedAt: NOW,
    });
    expect(await tx((t) => restoreRoomMessage(t, admin(), message.id))).toBe('gone');
  });
});

describe('a sanction', () => {
  const REASON = 'harassment';

  async function discussion() {
    const [person, other] = [await user(), await user()];
    const office = await insertOffice(db());
    const subject = { kind: 'office' as const, id: office.id };
    const { id: roomId } = await insertRoom(db(), { subject, members: [person, other] });
    const enter = (source: 'discuss' | 'follow' | 'fill_in') =>
      tx((t) =>
        enterDiscussion(t, { subject, userIds: [person], source, joinsOpen: true, now: NOW }),
      ).then((result) => result?.get(person)?.state);
    return { person, other, roomId, enter };
  }

  it('a ban frees the seat and keeps the person out by every way until it is lifted', async () => {
    const { person, roomId, enter } = await discussion();
    const input = { roomId, userId: person, sanction: { kind: 'ban' as const }, reason: REASON };
    expect(await tx((t) => sanctionMember(t, admin(), input))).toBe('sanctioned');
    expect(await memberRow(roomId, person)).toMatchObject({ status: 'removed', endedAt: NOW });
    expect(await activeCount(roomId)).toBe(1);
    for (const source of ['discuss', 'follow', 'fill_in'] as const) {
      expect(await enter(source)).toBe('unavailable');
    }
    expect(await tx((t) => sanctionMember(t, admin(), input))).toBe('unchanged');

    const [row] = await listSanctions(db(), { userId: person, limit: 10 });
    expect(row).toMatchObject({ roomId, kind: 'ban', until: null, reason: REASON, liftedAt: null });
    expect(await tx((t) => liftSanction(t, admin(), row?.id ?? ''))).toBe('lifted');
    expect(await tx((t) => liftSanction(t, admin(), row?.id ?? ''))).toBe('already_lifted');
    expect(await tx((t) => liftSanction(t, admin(), newId()))).toBe('not_found');
    // Only the person's own Discuss leads back.
    expect(await enter('follow')).toBe('unavailable');
    expect(await enter('discuss')).toBe('joined');

    expect((await actions()).map(({ action }) => action)).toEqual([
      'room.sanction',
      'room.lift_sanction',
    ]);
    expect(jobs.map(({ name, payload }) => [name, payload['kind']])).toEqual([
      ['replay.log', 'room_sanctioned'],
      ['notify.event', 'chat_removed'],
      ['replay.log', 'room_sanction_lifted'],
    ]);
    expect(jobs[1]?.payload).toEqual({
      event: 'account_notice',
      userId: person,
      kind: 'chat_removed',
      subjectType: 'room',
      subjectId: roomId,
    });
  });

  it('a ban of somebody who had left leaves them left', async () => {
    const { person, roomId } = await discussion();
    await db()
      .update(roomMembers)
      .set({ status: 'left', endedAt: NOW })
      .where(eq(roomMembers.userId, person));
    await db().update(roomSeats).set({ activeCount: 1 }).where(eq(roomSeats.roomId, roomId));
    await tx((t) =>
      sanctionMember(t, admin(), {
        roomId,
        userId: person,
        sanction: { kind: 'ban' },
        reason: REASON,
      }),
    );
    expect((await memberRow(roomId, person))?.status).toBe('left');
    expect(await activeCount(roomId)).toBe(1);
  });

  it('read-only keeps the seat; another end lifts the old one and stands alone', async () => {
    const { person, roomId } = await discussion();
    const until = new Date(NOW.getTime() + HOUR_MS);
    const put = (end: Date | null) =>
      tx((t) =>
        sanctionMember(t, admin(), {
          roomId,
          userId: person,
          sanction: { kind: 'read_only', until: end },
          reason: REASON,
        }),
      );
    expect(await put(until)).toBe('sanctioned');
    expect(await put(until)).toBe('unchanged');
    expect(await put(null)).toBe('sanctioned');
    await expect(put(NOW)).rejects.toThrow(RangeError);
    expect((await memberRow(roomId, person))?.status).toBe('active');
    const rows = await listSanctions(db(), { roomId, limit: 10 });
    expect(rows.map((row) => [row.until, row.liftedAt === null]).sort()).toEqual(
      [
        [null, true],
        [until.toISOString(), false],
      ].sort(),
    );
    expect(await db().select().from(roomSanctions)).toHaveLength(2);
  });

  it('a banned owner of a group passes it on, and nobody can bring them back', async () => {
    const [owner, elder, helper, member] = [await user(), await user(), await user(), await user()];
    const { id: roomId } = await insertRoom(db(), {
      kind: 'group',
      members: [owner, elder, helper, member],
    });
    await db().update(roomMembers).set({ role: 'admin' }).where(eq(roomMembers.userId, helper));
    await tx((t) =>
      sanctionMember(t, admin(), {
        roomId,
        userId: owner,
        sanction: { kind: 'ban' },
        reason: REASON,
      }),
    );
    expect(await memberRow(roomId, owner)).toMatchObject({ status: 'removed', role: 'member' });
    expect((await memberRow(roomId, helper))?.role).toBe('owner');
    expect(await activeCount(roomId)).toBe(3);

    // An invitation looks sent to those who run the group and reaches nobody.
    const long = new Date(NOW.getTime() + 400 * 24 * HOUR_MS);
    const invited = await tx((t) =>
      inviteToGroup(t, {
        roomId,
        inviterId: helper,
        invitees: [{ userId: owner, silent: false, reaches: true }],
        now: long,
      }),
    );
    expect(invited).toMatchObject({ sent: [{ inviteeId: owner }], notify: [] });
    // One that was open before the ban ends with it.
    const other = await user();
    const asked = await tx((t) =>
      inviteToGroup(t, {
        roomId,
        inviterId: helper,
        invitees: [{ userId: other, silent: false, reaches: true }],
        now: NOW,
      }),
    );
    const invitationId = typeof asked === 'object' ? (asked?.notify[0] ?? '') : '';
    await tx((t) =>
      sanctionMember(t, admin(), {
        roomId,
        userId: other,
        sanction: { kind: 'ban' },
        reason: REASON,
      }),
    );
    const [ended] = await db()
      .select()
      .from(roomInvitations)
      .where(eq(roomInvitations.id, invitationId));
    expect(ended?.status).toBe('revoked');
    // Even one that slipped through opens nothing.
    await db()
      .update(roomInvitations)
      .set({ status: 'pending' })
      .where(eq(roomInvitations.id, invitationId));
    expect(
      await tx((t) =>
        acceptInvitation(t, { invitationId, userId: other, joinsOpen: true, now: NOW }),
      ),
    ).toEqual({ outcome: 'closed' });
  });

  it('a going owner who gave the group away meanwhile ends as an admin does, not as its owner', async () => {
    const [owner, next, third] = [await user(), await user(), await user()];
    const { id: roomId } = await insertRoom(db(), {
      kind: 'group',
      members: [owner, next, third],
    });
    const to = (await memberRow(roomId, next))?.ref ?? '';
    let going: Promise<boolean> | undefined;
    await tx(async (t) => {
      await transferGroup(t, { roomId, actorId: owner, toRef: to, now: NOW });
      going = tx((other) => handOnOneGroup(other, owner, NOW));
      // The other one has found the owner of before and waits for the room.
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    expect(await going).toBe(true);
    expect((await memberRow(roomId, next))?.role).toBe('owner');
    expect(await memberRow(roomId, owner)).toMatchObject({ role: 'admin', status: 'active' });
    expect(await tx((t) => handOnOneGroup(t, owner, NOW))).toBe(false);
  });
});

describe('a room for its review', () => {
  it('is found by its record and never lists the members of a discussion', async () => {
    const [a, b] = [await user(), await user()];
    const office = await insertOffice(db());
    const subject = { kind: 'office' as const, id: office.id };
    const room = await insertRoom(db(), { subject, members: [a, b] });
    const message = await insertRoomMessageRow(db(), { roomId: room.id, senderId: a });
    await insertReport(db(), { targetType: 'room_message', targetId: message.id });
    await insertReport(db(), { targetType: 'room', targetId: room.id });

    const [found, ...more] = await findRooms(db(), { subject, now: NOW });
    expect(more).toEqual([]);
    expect(found).toMatchObject({
      id: room.id,
      subject,
      state: 'open',
      activeCount: 2,
      openReports: 2,
      heldMessages: 0,
    });
    const seen = await tx((t) => roomForReview(t, admin(), room.id));
    expect(seen).toEqual({ ...found, group: null });
    expect(JSON.stringify(seen)).not.toContain(a);
    expect(await tx((t) => roomForReview(t, admin(), newId()))).toBeNull();
    expect(await actions()).toEqual([]);
  });

  it('shows the name and the people of a group only when something leads to it', async () => {
    const [owner, member] = [await user(), await user()];
    const room = await insertRoom(db(), {
      kind: 'group',
      name: CANARY,
      members: [owner, member],
    });
    expect(JSON.stringify(await findRooms(db(), { roomId: room.id }))).not.toContain(CANARY);
    expect((await tx((t) => roomForReview(t, admin(), room.id)))?.group).toBeNull();
    expect(await actions()).toEqual([]);

    await insertReport(db(), { targetType: 'room', targetId: room.id });
    const seen = await tx((t) => roomForReview(t, admin(), room.id));
    expect(seen?.group?.name).toBe(CANARY);
    expect(seen?.group?.members.map(({ userId, role }) => [userId, role])).toEqual([
      [owner, 'owner'],
      [member, 'member'],
    ]);
    expect(await actions()).toEqual([
      { action: 'room.view', target: { type: 'room', id: room.id } },
    ]);
  });

  it('closes a group again 30 days after the last report on it was decided', async () => {
    const DAY_MS = 24 * HOUR_MS;
    const owner = await user();
    const room = await insertRoom(db(), { kind: 'group', name: CANARY, members: [owner] });
    const message = await insertRoomMessageRow(db(), { roomId: room.id, senderId: owner });
    const opened = async () =>
      (await tx((t) => roomForReview(t, admin(), room.id)))?.group?.name ?? null;
    for (const target of [
      { targetType: 'room', targetId: room.id },
      { targetType: 'room_message', targetId: message.id },
    ] as const) {
      const report = await insertReport(db(), target);
      const decide = (daysAgo: number) =>
        db()
          .update(reports)
          .set({ status: 'dismissed', decidedAt: new Date(NOW.getTime() - daysAgo * DAY_MS) })
          .where(eq(reports.id, report.id));
      expect(await opened()).toBe(CANARY);
      await decide(29);
      expect(await opened()).toBe(CANARY);
      await decide(31);
      expect(await opened()).toBeNull();
    }
  });

  it('a report without a copy opens nothing', async () => {
    const report = await insertReport(db(), { targetType: 'room', targetId: newId() });
    expect(await tx((t) => roomReportContext(t, admin(), report.id))).toBeNull();
    expect(await actions()).toEqual([]);
  });

  it('is hidden and shown again, with everybody reading it anew', async () => {
    const owner = await user();
    const room = await insertRoom(db(), { members: [owner] });
    const set = (state: 'open' | 'read_only' | 'archived' | 'hidden', roomId = room.id) =>
      tx((t) => setRoomState(t, admin(), { roomId, state }));
    expect(await set('hidden')).toBe('set');
    expect(await set('hidden')).toBe('unchanged');
    expect(await set('open')).toBe('set');
    const shown = await roomRow(room.id);
    expect(shown).toMatchObject({ state: 'open', resetRevision: shown.revision });
    expect(await set('read_only')).toBe('set');
    expect((await roomRow(room.id)).resetRevision).toBe(shown.revision);
    expect(await set('open', newId())).toBe('not_found');
    expect((await actions()).map(({ target }) => [target?.['from'], target?.['state']])).toEqual([
      ['open', 'hidden'],
      ['hidden', 'open'],
      ['open', 'read_only'],
    ]);
    // A group nobody owns stays closed.
    const group = await insertRoom(db(), { kind: 'group', state: 'archived' });
    expect(await set('open', group.id)).toBe('no_owner');
    expect(await set('hidden', group.id)).toBe('set');
  });

  it('takes a pause and a number of seats within their bounds', async () => {
    const [a, b] = [await user(), await user()];
    const room = await insertRoom(db(), { members: [a, b] });
    const group = await insertRoom(db(), { kind: 'group', members: [a] });
    const slow = (seconds: number) =>
      tx((t) => setSlowMode(t, admin(), { roomId: room.id, seconds }));
    const seats = (roomId: string, limit: number) =>
      tx((t) => setMemberLimit(t, admin(), { roomId, limit }));
    expect([await slow(3600), await slow(3600), await slow(0)]).toEqual([
      'set',
      'unchanged',
      'set',
    ]);
    await expect(slow(3601)).rejects.toThrow(RangeError);
    expect([await seats(room.id, 1), await seats(room.id, 1)]).toEqual(['set', 'unchanged']);
    // Nobody is put out by it.
    expect(await activeCount(room.id)).toBe(2);
    await expect(seats(room.id, 100_001)).rejects.toThrow(RangeError);
    await expect(seats(group.id, 1_001)).rejects.toThrow(RangeError);
    expect(await seats(newId(), 5)).toBe('not_found');
    expect((await actions()).map(({ action }) => action)).toEqual([
      'room.set_slow_mode',
      'room.set_slow_mode',
      'room.set_member_limit',
    ]);
  });
});

it('nothing of a decision stays when its transaction fails', async () => {
  const author = await user();
  const room = await insertRoom(db(), { members: [author] });
  const message = await insertRoomMessageRow(db(), { roomId: room.id, senderId: author });
  await expect(
    tx(async (t) => {
      await removeRoomMessage(t, admin(), { messageId: message.id, reason: 'spam' });
      throw new Error('failed later');
    }),
  ).rejects.toThrow('failed later');
  expect((await messageRow(message.id)).deletedAt).toBeNull();
  expect(await db().select().from(adminActions)).toEqual([]);
  const [count] = await db().execute<{ n: number }>(
    sql`select count(*)::int as n from room_sanctions`,
    'objects',
  );
  expect(count?.n).toBe(0);
});
