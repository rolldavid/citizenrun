import { HeadObjectCommand } from '@aws-sdk/client-s3';
import {
  areFilesStopped,
  chatAttachments,
  legalHolds,
  messages,
  removeMessage,
  roomMembers,
  roomMessages,
  roomSanctions,
  rooms,
  selectHeldRoomMessages,
  takeAwayRoomMessage,
  uploads,
  users,
} from '@citizenrun/db';
import {
  captureLogs,
  captureOsEvents,
  getTestBucket,
  getTestDb,
  getTestObject,
  insertMediaHashBlock,
  insertUser,
  listTestKeys,
  putTestObject,
  resetStorage,
} from '@citizenrun/db/testing';
import type { OsEventCapture } from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import type { JobPayload } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OFFICE_TYPES, officeFile } from '../../lib/media/chat-file.fixtures.ts';
import { rotatedJpegWithGps, solidJpeg } from '../../lib/media/images.fixtures.ts';
import { sha256Of } from '../../lib/media/photo.ts';
import { uploadRow } from '../../lib/media/testing/avatar-upload.ts';
import { chatAttachment, roomOf } from '../../lib/media/testing/chat-attachment.ts';
import type { ChatFixture } from '../../lib/media/testing/chat-attachment.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import { FakeClassifier } from '../../testing/fakes/classifier.ts';
import { stubKnownMaterial } from '../../testing/fakes/known-material.ts';
import { peekQueue, runJob } from '../../testing/job.ts';
import type { RunJobOverrides } from '../../testing/job.ts';
import { legalHoldJob } from '../legal/hold.ts';
import { moderateSweep } from '../moderate/sweep.ts';
import { mediaProcessFile } from './process-file.ts';
import { mediaProcessImage } from './process-image.ts';

// J-media.process for the photo and the file of a chat message, against the test database and the test
// store. Videos are in chat-video.media.test.ts.

const NAME = 'Fixture budget \u{1F4C4}.pdf';
const PDF = 'application/pdf';
const pdf = Buffer.from('%PDF-1.7\nfixture words of a file\n%%EOF');
const FINAL_RETRY = QUEUE_OPTIONS['media.process.image'].queue.retryLimit;

// The check as it is, which a test can call slow.
const check = vi.hoisted(() => ({ slow: false, fails: false, asked: 0 }));
vi.mock(import('../../lib/media/chat-file-check.ts'), async (original) => {
  const actual = await original();
  return {
    ...actual,
    checkChatFile: async (...given) => {
      check.asked += 1;
      if (check.fails) {
        throw new actual.ChatFileCheckError('The check of a file failed.');
      }
      const found = await actual.checkChatFile(...given);
      return { ...found, slow: found.slow || check.slow };
    },
  };
});

let capture: OsEventCapture;
let clock: FakeClock;

beforeEach(async () => {
  clock = new FakeClock();
  await resetStorage();
  captureLogs().clear();
  capture = await captureOsEvents(getTestDb());
});

afterEach(async () => {
  await capture.stop();
});

async function headOf(key: string) {
  const { client, bucket } = await getTestBucket('media');
  const { ContentType, CacheControl } = await client.send(
    new HeadObjectCommand({ Bucket: bucket, Key: key }),
  );
  return { contentType: ContentType, cacheControl: CacheControl };
}

const run = (fixture: ChatFixture, overrides: RunJobOverrides = {}) =>
  runJob(fixture.keys.thumb === null ? mediaProcessFile : mediaProcessImage, fixture.payload, {
    clock,
    ...overrides,
  });

async function rowOf(fixture: ChatFixture) {
  const [row] = await getTestDb()
    .select()
    .from(chatAttachments)
    .where(eq(chatAttachments.id, fixture.attachmentId));
  if (row === undefined) {
    throw new Error('no such attachment');
  }
  return row;
}

async function messageOf(fixture: ChatFixture) {
  const db = getTestDb();
  const table = 'roomId' in fixture.chat ? roomMessages : messages;
  const [row] = await db
    .select({ status: table.status, deletedAt: table.deletedAt })
    .from(table)
    .where(eq(table.id, fixture.messageId));
  return row;
}

async function placeOf(fixture: ChatFixture): Promise<number | null | undefined> {
  const [row] = await getTestDb()
    .select({ position: roomMessages.position })
    .from(roomMessages)
    .where(eq(roomMessages.id, fixture.messageId));
  return row?.position;
}

async function events() {
  await capture.flush();
  return capture.events;
}

/** Nothing was shown, only the author hears of it, and the original stays for the clean-up. */
async function expectRefused(fixture: ChatFixture): Promise<void> {
  expect((await messageOf(fixture))?.status).toBe('blocked');
  expect((await rowOf(fixture)).state).toBe('blocked');
  expect(await listTestKeys('media', 'chats/')).toEqual([]);
  expect(await getTestObject('media', fixture.upload.key)).not.toBeNull();
  expect(await peekQueue('notify.push')).toEqual([]);
  expect(await peekQueue('notify.event')).toEqual([]);
}

const inDiscussion = { in: 'discussion', kind: 'file', contentType: PDF, name: NAME } as const;
const photo = { kind: 'photo', contentType: 'image/jpeg' } as const;

describe('J-media.process for the attachment of a chat', () => {
  it('shows a photo in a room as our own copies of it, without what the camera wrote', async () => {
    const fixture = await chatAttachment(clock, await rotatedJpegWithGps(2400, 1800), {
      in: 'discussion',
      ...photo,
    });
    const { keys, chat } = fixture;
    const result = await run(fixture);
    expect(result.outcome, String(result.error)).toBe('completed');

    expect(await messageOf(fixture)).toEqual({ status: 'sent', deletedAt: null });
    expect(await placeOf(fixture)).toBe(1);
    expect(await rowOf(fixture)).toMatchObject({
      state: 'ready',
      contentType: 'image/jpeg',
      width: 1080,
      height: 1440,
      name: null,
    });
    expect(await listTestKeys('media', 'chats/')).toEqual([keys.object, keys.thumb].sort());
    for (const key of [keys.object, keys.thumb ?? '']) {
      const bytes = await getTestObject('media', key);
      const metadata = await sharp(bytes ?? undefined).metadata();
      expect([metadata.format, metadata.exif, metadata.orientation]).toEqual([
        'jpeg',
        undefined,
        undefined,
      ]);
      expect((await headOf(key)).cacheControl).toBe('private, no-store');
    }
    expect(await getTestObject('media', fixture.upload.key)).toBeNull();
    expect((await uploadRow(fixture.upload.id)).objectDeletedAt).not.toBeNull();
    // No copy of the original stays anywhere.
    expect(await listTestKeys('media', '')).toHaveLength(2);
    // One notice for the room, which names nobody, and nothing else.
    expect(await events()).toEqual([{ t: 'room', r: 'roomId' in chat ? chat.roomId : '', v: 1 }]);
    // A repeated run changes nothing.
    expect((await run(fixture)).outcome).toBe('completed');
    expect(await placeOf(fixture)).toBe(1);
  });

  it('keeps a file as it was sent and logs nothing of it', async () => {
    const fixture = await chatAttachment(clock, pdf, inDiscussion);
    expect((await run(fixture)).outcome).toBe('completed');
    expect((await messageOf(fixture))?.status).toBe('sent');
    expect(await rowOf(fixture)).toMatchObject({
      state: 'ready',
      name: NAME,
      contentType: PDF,
      sizeBytes: pdf.byteLength,
      sha256: sha256Of(pdf),
      width: null,
    });
    expect(await getTestObject('media', fixture.keys.object)).toEqual(new Uint8Array(pdf));
    expect(await headOf(fixture.keys.object)).toMatchObject({
      contentType: 'application/octet-stream',
      cacheControl: 'private, no-store',
    });
    expect(await getTestObject('media', fixture.upload.key)).toBeNull();
    const said = [
      captureLogs().lines.map((line) => line.raw),
      (await peekQueue('notify.event')).map((job) => JSON.stringify(job.data)),
      (await peekQueue('notify.push')).map((job) => JSON.stringify(job.data)),
      JSON.stringify(await events()),
    ]
      .flat()
      .join('\n');
    expect(said).toContain('media.done');
    for (const secret of ['Fixture budget', 'fixture words', 'chats/', sha256Of(pdf)]) {
      expect(said).not.toContain(secret);
    }
  });

  it.each(Object.entries(OFFICE_TYPES))('takes a %s that is one', async (kind, contentType) => {
    const bytes = officeFile(kind as keyof typeof OFFICE_TYPES);
    const fixture = await chatAttachment(clock, bytes, { ...inDiscussion, contentType });
    expect((await run(fixture)).outcome).toBe('completed');
    expect((await messageOf(fixture))?.status).toBe('sent');
  });

  it.each([
    ['a program under the name of a document', Buffer.from('MZ\u0090\0'), {}],
    ['another type than was declared', pdf, { stored: 'text/html' }],
    [
      'a document with macros',
      officeFile('docx', [{ name: 'word/vbaProject.bin', text: 'x' }]),
      { contentType: OFFICE_TYPES.docx },
    ],
  ])('refuses %s, and tells its author alone', async (_, bytes, more) => {
    const fixture = await chatAttachment(clock, bytes, { ...inDiscussion, ...more });
    expect((await run(fixture)).outcome).toBe('completed');
    await expectRefused(fixture);
    expect(await placeOf(fixture)).toBeNull();
    // The room moves on by one, so that the author's other devices read it; the others find nothing.
    expect(await events()).toMatchObject([{ t: 'room', v: 1 }]);
  });

  it('looks at no more files of an account for the day once three took long', async () => {
    const db = getTestDb();
    const [ann, ben] = [await insertUser(db), await insertUser(db)];
    const send = async (sender: { id: string }, over = {}) => {
      const fixture = await chatAttachment(clock, pdf, { ...inDiscussion, sender, ...over });
      expect((await run(fixture)).outcome).toBe('completed');
      return (await messageOf(fixture))?.status;
    };
    check.slow = true;
    expect([await send(ann), await send(ann), await send(ann)]).toEqual(['sent', 'sent', 'sent']);
    check.slow = false;
    const before = check.asked;
    expect(await send(ann)).toBe('blocked');
    expect(check.asked).toBe(before);
    // Her photos and the files of others go on, and hers too the next day.
    const image = await chatAttachment(clock, await rotatedJpegWithGps(400, 300), {
      in: 'discussion',
      ...photo,
      sender: ann,
    });
    await run(image);
    expect((await messageOf(image))?.status).toBe('sent');
    expect(await send(ben)).toBe('sent');
    clock.advance(24 * 60 * 60 * 1000);
    expect(await send(ann)).toBe('sent');
  });

  it('counts a file that ends its own check as one that took long, once', async () => {
    const db = getTestDb();
    const ann = await insertUser(db);
    const more = { ...inDiscussion, sender: ann };
    for (let n = 0; n < 3; n += 1) {
      const fixture = await chatAttachment(clock, pdf, more);
      check.fails = true;
      for (let retryCount = 0; retryCount <= FINAL_RETRY; retryCount += 1) {
        expect(await areFilesStopped(db, ann.id, clock.now())).toBe(false);
        expect((await run(fixture, { retryCount })).outcome).not.toBe('completed');
      }
      check.fails = false;
      await expectRefused(fixture);
    }
    expect(await areFilesStopped(db, ann.id, clock.now())).toBe(true);
  });

  it('refuses a file and a photo that are on the list of refused ones', async () => {
    const bytes = await solidJpeg(600, 400);
    await insertMediaHashBlock(getTestDb(), { sha256: sha256Of(pdf) });
    await insertMediaHashBlock(getTestDb(), { sha256: sha256Of(bytes) });
    const file = await chatAttachment(clock, pdf, inDiscussion);
    await run(file);
    await expectRefused(file);
    const picture = await chatAttachment(clock, bytes, { in: 'group', ...photo });
    await run(picture);
    await expectRefused(picture);
  });

  it('refuses a photo the classifier does not pass', async () => {
    const classifier = new FakeClassifier();
    classifier.setDefault({ nsfw: 0.2, nsfl: 0 });
    const fixture = await chatAttachment(clock, await solidJpeg(600, 400), {
      in: 'group',
      ...photo,
    });
    await run(fixture, { classifier });
    await expectRefused(fixture);
  });

  it('keeps known material out of every chat and hands it to one legal hold', async () => {
    for (const where of ['direct', 'discussion'] as const) {
      const fixture = await chatAttachment(clock, await solidJpeg(600, 400), {
        in: where,
        ...photo,
      });
      const targetType = where === 'direct' ? 'message' : 'room_message';
      await run(fixture, { knownMaterial: stubKnownMaterial('match') });
      await expectRefused(fixture);
      const jobs = (await peekQueue('legal.hold'))
        .map((job) => job.data as JobPayload<'legal.hold'>)
        .filter((data) => data.targetId === fixture.messageId);
      expect(jobs).toMatchObject([{ targetType, reason: 'ncmec_report', adminId: null }]);
      const [job] = jobs;
      if (job === undefined || where === 'direct') {
        continue;
      }
      expect((await runJob(legalHoldJob, job, { clock })).outcome).toBe('completed');
      const [hold] = await getTestDb()
        .select()
        .from(legalHolds)
        .where(eq(legalHolds.targetId, fixture.messageId));
      expect(hold).toMatchObject({ targetType: 'room_message', userId: fixture.sender.id });
      expect(hold?.objectKeys).toEqual([`holds/${hold?.id ?? ''}/${fixture.upload.key}`]);
      expect(hold?.userSnapshot).toMatchObject({ content: { body: 'Words beside it' } });
      expect(await getTestObject('media', fixture.upload.key)).toBeNull();
      expect((await messageOf(fixture))?.deletedAt).not.toBeNull();
    }
  });

  it('puts what was already shown under a legal hold, with its pictures and its name', async () => {
    const picture = await solidJpeg(600, 400);
    for (const where of ['discussion', 'direct'] as const) {
      for (const [bytes, what, name] of [
        [pdf, { kind: 'file', contentType: PDF, name: NAME }, NAME],
        [picture, photo, undefined],
      ] as const) {
        if (where === 'direct' && what.kind === 'photo') {
          continue;
        }
        const fixture = await chatAttachment(clock, bytes, { in: where, ...what });
        await run(fixture);
        const { object, thumb } = fixture.keys;
        const payload = {
          holdId: newId(),
          targetType: where === 'direct' ? 'message' : 'room_message',
          targetId: fixture.messageId,
          reason: 'preservation_request',
          adminId: null,
        } as const;
        expect((await runJob(legalHoldJob, payload, { clock })).outcome).toBe('completed');
        const [hold] = await getTestDb()
          .select()
          .from(legalHolds)
          .where(eq(legalHolds.id, payload.holdId));
        const held = [object, thumb].filter((key) => key !== null);
        expect([...(hold?.objectKeys ?? [])].sort()).toEqual(
          held.map((key) => `holds/${payload.holdId}/${key}`).sort(),
        );
        const { content } = hold?.userSnapshot as { content: { file_name?: string } };
        expect(content.file_name).toBe(name);
        expect(await listTestKeys('media', 'chats/')).toEqual([]);
        expect((await messageOf(fixture))?.deletedAt).not.toBeNull();
      }
    }
  });

  it('holds a message whose words or file name were on a list, for an admin to look at', async () => {
    const fixture = await chatAttachment(clock, pdf, { ...inDiscussion, heldBy: 'slurs' });
    await run(fixture);
    expect((await messageOf(fixture))?.status).toBe('held');
    expect((await rowOf(fixture)).state).toBe('ready');
    const [room] = await getTestDb().select().from(rooms);
    expect(room?.lastMessageId).toBeNull();
    // Whoever looks at it finds why it waits, and the file.
    const [waiting] = await selectHeldRoomMessages(getTestDb(), {
      roomId: null,
      after: null,
      limit: 10,
    });
    expect(waiting).toMatchObject({
      id: fixture.messageId,
      wasShown: false,
      attachment: { kind: 'file', name: NAME, object_key: fixture.keys.object },
      flags: [{ source: 'keyword', label: 'slurs' }],
    });
    expect(await peekQueue('notify.event')).toEqual([]);
  });

  it('tells a group, and the author of what it answers, only once it is shown', async () => {
    const db = getTestDb();
    const [ann, ben] = [await insertUser(db), await insertUser(db)];
    const roomId = await roomOf('group', [ann, ben], new Date(clock.now().getTime() - 60_000));
    const file = { in: 'group', kind: 'file', contentType: PDF, roomId } as const;
    const first = await chatAttachment(clock, pdf, { ...file, sender: ben, other: ann });
    expect(await peekQueue('notify.event')).toEqual([]);
    await run(first);
    const answer = await chatAttachment(clock, pdf, {
      ...file,
      sender: ann,
      other: ben,
      replyToId: first.messageId,
    });
    await run(answer);
    expect((await peekQueue('notify.event')).map((job) => job.data)).toEqual([
      { event: 'group_active', roomId },
      { event: 'room_reply', messageId: answer.messageId },
    ]);
  });

  it('looks again, when it is ready, at whether its author may still write there', async () => {
    const db = getTestDb();
    const cases: readonly ((fixture: ChatFixture, roomId: string) => Promise<unknown>)[] = [
      (_, roomId) => db.update(rooms).set({ state: 'read_only' }).where(eq(rooms.id, roomId)),
      ({ sender }) =>
        db
          .update(roomMembers)
          .set({ status: 'left', endedAt: clock.now() })
          .where(eq(roomMembers.userId, sender.id)),
      ({ sender }) =>
        db
          .update(roomMembers)
          .set({ joinedAt: clock.now() })
          .where(eq(roomMembers.userId, sender.id)),
      ({ sender }) =>
        db
          .update(users)
          .set({ status: 'suspended', suspendedAt: clock.now() })
          .where(eq(users.id, sender.id)),
      ({ sender, other }, roomId) =>
        db.insert(roomSanctions).values({
          id: newId(),
          roomId,
          userId: sender.id,
          kind: 'read_only',
          reason: 'spam',
          createdBy: other.id,
          createdAt: clock.now(),
        }),
    ];
    for (const change of cases) {
      const fixture = await chatAttachment(clock, pdf, inDiscussion);
      await change(fixture, 'roomId' in fixture.chat ? fixture.chat.roomId : '');
      expect((await run(fixture)).outcome).toBe('completed');
      expect((await messageOf(fixture))?.status, String(change)).toBe('blocked');
      expect((await rowOf(fixture)).state).toBe('blocked');
      expect(await listTestKeys('media', 'chats/')).toEqual([]);
    }
  });

  it('leaves no object when its message goes, or is refused, while it is looked at', async () => {
    const db = getTestDb();
    const bytes = await solidJpeg(600, 400);
    const meanwhile: readonly ((fixture: ChatFixture) => Promise<unknown>)[] = [
      ({ attachmentId }) => db.delete(chatAttachments).where(eq(chatAttachments.id, attachmentId)),
      ({ attachmentId }) =>
        db
          .update(chatAttachments)
          .set({ state: 'blocked' })
          .where(eq(chatAttachments.id, attachmentId)),
    ];
    for (const change of meanwhile) {
      const fixture = await chatAttachment(clock, bytes, { in: 'discussion', ...photo });
      const classifier = new FakeClassifier();
      const score = classifier.score.bind(classifier);
      vi.spyOn(classifier, 'score').mockImplementation(async (...args) => {
        await change(fixture);
        return score(...args);
      });
      expect((await run(fixture, { classifier })).outcome).toBe('completed');
      expect(await listTestKeys('media', 'chats/')).toEqual([]);
      expect((await messageOf(fixture))?.status).toBe('processing');
      expect(await peekQueue('notify.push')).toEqual([]);
    }
  });

  it('deletes the original that a run left which was cut off once the message was shown', async () => {
    for (const where of ['discussion', 'direct'] as const) {
      const fixture = await chatAttachment(clock, pdf, { ...inDiscussion, in: where });
      await run(fixture);
      const shown = await rowOf(fixture);
      const { id, key } = fixture.upload;
      // As the store and the row stood between the commit and the deletion.
      await putTestObject('media', key, pdf, PDF);
      await getTestDb().update(uploads).set({ objectDeletedAt: null }).where(eq(uploads.id, id));

      expect((await run(fixture)).outcome).toBe('completed');

      expect(await getTestObject('media', key)).toBeNull();
      expect((await uploadRow(id)).objectDeletedAt).not.toBeNull();
      expect(await listTestKeys('media', 'trash/')).toEqual([]);
      expect(await getTestObject('media', fixture.keys.object)).toEqual(new Uint8Array(pdf));
      expect(await rowOf(fixture)).toEqual(shown);
    }
  });

  it('forgets one its author took away meanwhile', async () => {
    const db = getTestDb();
    for (const where of ['discussion', 'direct'] as const) {
      const fixture = await chatAttachment(clock, pdf, { ...inDiscussion, in: where });
      const { chat, messageId } = fixture;
      await db.transaction(async (tx) => {
        await ('roomId' in chat
          ? takeAwayRoomMessage(tx, { messageId, ...chat, by: 'author', now: clock.now() })
          : removeMessage(tx, messageId));
      });
      expect((await run(fixture)).outcome).toBe('completed');
      expect((await rowOf(fixture)).state).toBe('blocked');
      expect(await listTestKeys('media', 'chats/')).toEqual([]);
      expect(await listTestKeys('media', '')).toEqual([]);
      expect(await peekQueue('notify.push')).toEqual([]);
    }
  });

  it('shows a file in a direct message to both, and pushes no word of it', async () => {
    const fixture = await chatAttachment(clock, pdf, { ...inDiscussion, in: 'direct' });
    const { sender, other, messageId, chat } = fixture;
    const c = 'conversationId' in chat ? chat.conversationId : '';
    await run(fixture);
    expect((await messageOf(fixture))?.status).toBe('sent');
    expect(await events()).toEqual([
      { u: sender.id, t: 'message', c, m: messageId },
      { u: other.id, t: 'message', c, m: messageId },
      { u: other.id, t: 'unread' },
    ]);
    expect((await peekQueue('notify.push')).map((job) => job.data)).toEqual([
      { kind: 'message', messageId, recipientId: other.id, sessionIds: null },
    ]);
    // It is the first thing to be seen in the chat, so the row of the new chat is told now.
    expect((await peekQueue('notify.event')).map((job) => job.data)).toEqual([
      { event: 'chat_started', conversationId: c, userId: other.id },
    ]);
  });

  it('is tried again when something fails, and refused at last', async () => {
    const failing = new FakeClassifier();
    failing.failAlways();
    const fixture = await chatAttachment(clock, await solidJpeg(600, 400), {
      in: 'discussion',
      ...photo,
    });
    expect((await run(fixture, { classifier: failing })).outcome).toBe('failed');
    expect((await messageOf(fixture))?.status).toBe('processing');
    await run(fixture, { classifier: failing, retryCount: FINAL_RETRY });
    await expectRefused(fixture);
  });

  it('refuses one whose job was lost, after two hours', async () => {
    const room = await chatAttachment(clock, pdf, inDiscussion);
    const direct = await chatAttachment(clock, pdf, { ...inDiscussion, in: 'direct' });
    clock.advance(2 * 60 * 60_000 - 10_000);
    await runJob(moderateSweep, {}, { clock });
    expect((await messageOf(room))?.status).toBe('processing');
    expect((await messageOf(direct))?.status).toBe('processing');
    clock.advance(20_000);
    await runJob(moderateSweep, {}, { clock });
    await expectRefused(room);
    await expectRefused(direct);
  });
});
