import { newId } from '@citizenrun/shared';
import { marker } from '@citizenrun/shared/testing';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  purgeRoomMessages,
  selectPurgeableRoomMessages,
  selectReportedRoomMessages,
  selectStillPurgeable,
} from '../room-body-end.ts';
import { attachRoomReportContext } from '../room-body-review.ts';
import { chatAttachments, reports, roomMessages, users } from '../schema/index.ts';
import {
  getTestDb,
  insertReport,
  insertRoom,
  insertRoomMessageRow,
  insertUpload,
  insertUser,
} from '../testing/index.ts';
import { selectLeftOriginals } from './attachment-end.ts';
import { readCopiedAttachments } from './report-copies.ts';
import { lockRoom } from './send.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = new Date('2027-03-01T12:00:00.000Z');
const daysAgo = (days: number): Date => new Date(NOW.getTime() - days * DAY_MS);

const db = () => getTestDb();

let author: string;
let roomId: string;

beforeEach(async () => {
  author = (await insertUser(db())).id;
  roomId = (await insertRoom(db(), { members: [author] })).id;
});

/** A message with a photo that is still in the store, with its original. */
async function photo(): Promise<{ id: string; originalKey: string }> {
  const { id } = await insertRoomMessageRow(db(), { roomId, senderId: author });
  const upload = await insertUpload(db(), {
    userId: author,
    purpose: 'chat',
    consumedAt: daysAgo(3),
  });
  await db()
    .insert(chatAttachments)
    .values({
      id: newId(),
      roomMessageId: id,
      kind: 'photo',
      state: 'ready',
      uploadId: upload.id,
      objectKey: `chats/${newId()}/1080.jpg`,
      thumbKey: `chats/${newId()}/320.jpg`,
      width: 10,
      height: 10,
      contentType: 'image/jpeg',
      sizeBytes: 10,
    });
  return { id, originalKey: upload.key };
}

/** A report on the whole chat with its copy, as it is stored when somebody makes it. */
async function reportChat(
  reason: 'child_safety' | 'harassment',
  decidedAt: Date | null = null,
): Promise<string> {
  const { id: reportId } = await insertReport(db(), {
    targetType: 'room',
    targetId: roomId,
    reason,
    ...(decidedAt === null ? {} : { status: 'dismissed', decidedAt }),
  });
  await db().transaction(async (tx) => {
    await lockRoom(tx, roomId);
    await attachRoomReportContext(tx, { reportId, roomId, floor: 0, anchor: null });
  });
  return reportId;
}

const takeAway = (id: string, deletedAt: Date) =>
  db().update(roomMessages).set({ deletedAt, removedBy: 'author' }).where(eq(roomMessages.id, id));

/** Which of these messages are cleared of what they carried when the night comes. */
async function cleared(messageIds: readonly string[], now = NOW): Promise<string[]> {
  const which = { removedBefore: new Date(now.getTime() - 14 * DAY_MS), now, held: [] };
  const found = await selectPurgeableRoomMessages(db(), { ...which, limit: 100 });
  const ids = found.flatMap(({ messages }) => messages.map(({ id }) => id)).sort();
  const still = await selectStillPurgeable(db(), { ...which, messageIds });
  expect([...still].sort()).toEqual(ids);
  const purged = await db().transaction((tx) =>
    purgeRoomMessages(tx, { ...which, roomId, messageIds }),
  );
  expect(purged).toBe(ids.length);
  return ids;
}

const left = async (key: string, now = NOW): Promise<boolean> =>
  (await selectLeftOriginals(db(), { keys: [key], now, held: [], removedKeepDays: 60 })).length > 0;

describe('a report on a whole chat', () => {
  it('of child abuse keeps the photo it copied when the message is taken away, for 30 days', async () => {
    const [recent, old] = [await photo(), await photo()];
    const words = await insertRoomMessageRow(db(), { roomId, senderId: author });
    await reportChat('child_safety');
    const later = await photo();
    for (const { id } of [recent, words, later]) {
      await takeAway(id, daysAgo(29));
    }
    await takeAway(old.id, daysAgo(31));

    expect(await left(recent.originalKey)).toBe(false);
    expect(await left(old.originalKey)).toBe(true);
    expect(await left(later.originalKey)).toBe(true);
    // Words are in the copy itself, and what was sent after the report is in none.
    expect(await cleared([recent.id, old.id, words.id, later.id])).toEqual(
      [old.id, words.id, later.id].sort(),
    );
    expect(await db().$count(chatAttachments)).toBe(1);
    expect(await cleared([recent.id], new Date(NOW.getTime() + 2 * DAY_MS))).toEqual([recent.id]);
  });

  it('of child abuse keeps it for 30 days after the decision, as one on the message does', async () => {
    const [first, second] = [await photo(), await photo()];
    const reportId = await reportChat('child_safety', daysAgo(29));
    await takeAway(first.id, daysAgo(20));
    expect(await left(second.originalKey)).toBe(false);
    expect(await cleared([first.id])).toEqual([]);
    await db()
      .update(reports)
      .set({ decidedAt: daysAgo(31) })
      .where(eq(reports.id, reportId));
    expect(await left(second.originalKey)).toBe(true);
    expect(await cleared([first.id])).toEqual([first.id]);
  });

  it('for another reason keeps nothing, and neither does one on another chat', async () => {
    const sent = await photo();
    await reportChat('harassment');
    await insertReport(db(), {
      targetType: 'room',
      targetId: (await insertRoom(db())).id,
      reason: 'child_safety',
    });
    await takeAway(sent.id, daysAgo(15));
    expect(await left(sent.originalKey)).toBe(true);
    expect(await selectReportedRoomMessages(db(), author, NOW)).toEqual([]);
    expect(await cleared([sent.id])).toEqual([sent.id]);
  });

  it('keeps what an account that goes has sent, but words', async () => {
    const [kept, old] = [await photo(), await photo()];
    await insertRoomMessageRow(db(), { roomId, senderId: author });
    const reportId = await reportChat('child_safety');
    await takeAway(old.id, daysAgo(31));
    const expected = { id: kept.id, reportId, reason: 'child_safety' };
    expect(await selectReportedRoomMessages(db(), author, NOW)).toEqual([expected]);
    await db()
      .update(reports)
      .set({ status: 'dismissed', decidedAt: NOW })
      .where(eq(reports.id, reportId));
    expect(await selectReportedRoomMessages(db(), author, NOW)).toEqual([]);
  });
});

describe('the day on which a copied photo goes', () => {
  it('is 30 days after the message was taken away or the deletion was asked for', async () => {
    const [standing, taken, gone] = [await photo(), await photo(), await photo()];
    await insertRoomMessageRow(db(), { roomId, senderId: author, body: `Words ${marker()}` });
    const reportId = await reportChat('child_safety');
    await takeAway(taken.id, daysAgo(10));
    await db().delete(chatAttachments).where(eq(chatAttachments.roomMessageId, gone.id));

    expect(await readCopiedAttachments(db(), reportId)).toEqual([
      { messageId: standing.id, stored: true, keptUntil: null },
      { messageId: taken.id, stored: true, keptUntil: daysAgo(-20) },
      { messageId: gone.id, stored: false, keptUntil: null },
    ]);

    await db()
      .update(users)
      .set({ status: 'deleting', deletionRequestedAt: daysAgo(4) })
      .where(eq(users.id, author));
    expect(await readCopiedAttachments(db(), reportId)).toEqual([
      { messageId: standing.id, stored: true, keptUntil: daysAgo(-26) },
      { messageId: taken.id, stored: true, keptUntil: daysAgo(-20) },
      { messageId: gone.id, stored: false, keptUntil: null },
    ]);
  });

  it('is not told of a report that keeps none', async () => {
    await photo();
    const other = await reportChat('harassment');
    const decided = await reportChat('child_safety', daysAgo(1));
    for (const id of [other, decided, newId()]) {
      expect(await readCopiedAttachments(db(), id)).toEqual([]);
    }
  });
});
