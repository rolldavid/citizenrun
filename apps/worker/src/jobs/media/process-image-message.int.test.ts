import {
  conversations,
  mediaHashBlocklist,
  messages,
  moderationFlags,
  removeMessage,
} from '@citizenrun/db';
import type { UploadRow, UserRow } from '@citizenrun/db';
import {
  captureLogs,
  captureOsEvents,
  getTestDb,
  getTestObject,
  insertBlock,
  insertConversation,
  insertMediaHashBlock,
  insertMessage,
  insertUpload,
  insertUser,
  listTestKeys,
  putTestObject,
  resetStorage,
} from '@citizenrun/db/testing';
import type { OsEventCapture, UserOverrides } from '@citizenrun/db/testing';
import type { MessageMediaJson, OsEvent } from '@citizenrun/shared';
import { messageMediaKeys } from '@citizenrun/shared/storage';
import { FakeClock } from '@citizenrun/shared/testing';
import { eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PHOTO_MAX_BYTES } from '@citizenrun/shared';
import {
  heicHead,
  rotatedJpegWithGps,
  solidJpeg,
  solidPng,
  solidWebp,
  truncated,
} from '../../lib/media/images.fixtures.ts';
import { deliverMessagePhoto } from '../../lib/media/message-photo.ts';
import { processPhoto, sha256Of } from '../../lib/media/photo.ts';
import { uploadRow } from '../../lib/media/testing/avatar-upload.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import { FakeAi } from '../../testing/fakes/ai.ts';
import { FakeClassifier } from '../../testing/fakes/classifier.ts';
import { stubKnownMaterial } from '../../testing/fakes/known-material.ts';
import { peekQueue, runJob } from '../../testing/job.ts';
import type { RunJobOverrides, RunJobResult } from '../../testing/job.ts';
import { notifyPush } from '../notify/push.ts';
import { FakePush } from '../../testing/fakes/push.ts';
import { mediaProcessImage } from './process-image.ts';

// L-message-photo (TEST-media-photo, TEST-intimate-image): J-media.process for a message photo
// against the test database and media bucket, with the fake classifier, the stub matcher and the
// captured os_events. Images are made here with sharp.

// Large fixtures take a second or two to encode and decode.
const SLOW_MS = 60_000;
const OUTSIDE_EMAIL = 'tester@elsewhere.test';
const FINAL_RETRY = QUEUE_OPTIONS['media.process.image'].queue.retryLimit;

type PhotoType = 'image/jpeg' | 'image/png' | 'image/webp';

type MessagePhoto = {
  sender: UserRow;
  other: UserRow;
  conversationId: string;
  messageId: string;
  upload: UploadRow;
  keys: { prefix: string; full: string; thumb: string };
  payload: { target: 'message'; messageId: string };
};

let capture: OsEventCapture;

beforeEach(async () => {
  await resetStorage();
  captureLogs().clear();
  capture = await captureOsEvents(getTestDb());
});

afterEach(async () => {
  await capture.stop();
});

/**
 * A processing photo message in an active conversation: a consumed `message` upload of the sender
 * with its original under its `incoming/` key, and the message as the send core writes it.
 */
async function messagePhoto(
  clock: FakeClock,
  bytes: Uint8Array,
  options: {
    sender?: UserRow;
    senderOverrides?: UserOverrides;
    declared?: PhotoType;
    stored?: string;
    status?: 'active' | 'request';
    removed?: boolean;
    earlier?: boolean;
  } = {},
): Promise<MessagePhoto> {
  const db = getTestDb();
  const sender = options.sender ?? (await insertUser(db, options.senderOverrides ?? {}));
  const other = await insertUser(db);
  const conversation = await insertConversation(db, {
    users: [sender.id, other.id],
    status: options.status ?? 'active',
  });
  const declared = options.declared ?? 'image/jpeg';
  const upload = await insertUpload(db, {
    userId: sender.id,
    purpose: 'message',
    kind: 'photo',
    contentType: declared,
    declaredBytes: bytes.byteLength,
    consumedAt: new Date(clock.now().getTime() - 4_000),
  });
  if (options.earlier === true) {
    await insertMessage(db, {
      conversationId: conversation.id,
      senderId: sender.id,
      createdAt: new Date(clock.now().getTime() - 8_000),
    });
  }
  const message = await insertMessage(db, {
    conversationId: conversation.id,
    senderId: sender.id,
    photo: true,
    status: 'processing',
    uploadId: upload.id,
    createdAt: new Date(clock.now().getTime() - 4_000),
    ...(options.removed === true ? { deletedAt: new Date(clock.now().getTime() - 1_000) } : {}),
  });
  await putTestObject('media', upload.key, bytes, options.stored ?? declared);
  await capture.flush();
  capture.clear();
  return {
    sender,
    other,
    conversationId: conversation.id,
    messageId: message.id,
    upload,
    keys: messageMediaKeys(conversation.id, message.id),
    payload: { target: 'message', messageId: message.id },
  };
}

function run(fixture: MessagePhoto, overrides: RunJobOverrides = {}): Promise<RunJobResult> {
  return runJob(mediaProcessImage, fixture.payload, overrides);
}

async function messageRow(
  id: string,
): Promise<{ status: string; media: MessageMediaJson | null; deletedAt: Date | null }> {
  const [row] = await getTestDb()
    .select({ status: messages.status, media: messages.media, deletedAt: messages.deletedAt })
    .from(messages)
    .where(eq(messages.id, id));
  if (row === undefined) {
    throw new Error('no such message');
  }
  return {
    status: row.status,
    media: row.media,
    deletedAt: row.deletedAt,
  };
}

async function derivatives(fixture: MessagePhoto): Promise<string[]> {
  return listTestKeys('media', fixture.keys.prefix);
}

async function stored(key: string): Promise<Uint8Array> {
  const bytes = await getTestObject('media', key);
  if (bytes === null) {
    throw new Error('a derivative is missing');
  }
  return bytes;
}

async function eventsFor(fixture: MessagePhoto): Promise<OsEvent[]> {
  await capture.flush();
  return capture.events.filter(
    (event) =>
      ('m' in event && event.m === fixture.messageId) ||
      (event.t === 'unread' && (event.u === fixture.other.id || event.u === fixture.sender.id)),
  );
}

function senderFrame(fixture: MessagePhoto): OsEvent {
  return { u: fixture.sender.id, t: 'message', c: fixture.conversationId, m: fixture.messageId };
}

async function pushJobsFor(fixture: MessagePhoto): Promise<unknown[]> {
  return (await peekQueue('notify.push'))
    .map((job) => job.data)
    .filter((data) => JSON.stringify(data).includes(fixture.messageId));
}

/** The value with its lowest `count` bits flipped. */
function flipLowBits(value: bigint, count: number): bigint {
  return BigInt.asIntN(64, value ^ ((1n << BigInt(count)) - 1n));
}

async function flagCount(): Promise<number> {
  return (await getTestDb().select({ id: moderationFlags.id }).from(moderationFlags)).length;
}

/** The blocked outcome every refusal shares: no derivative, only the sender's frame, no push. */
async function expectBlocked(fixture: MessagePhoto): Promise<void> {
  const row = await messageRow(fixture.messageId);
  expect(row.status).toBe('blocked');
  expect(row.media).toBeNull();
  expect(await derivatives(fixture)).toEqual([]);
  expect(await eventsFor(fixture)).toEqual([senderFrame(fixture)]);
  expect(await pushJobsFor(fixture)).toEqual([]);
}

async function outsideFlag(): Promise<{ enabled: boolean; updatedBy: string | null }> {
  const [row] = await getTestDb().execute<{ enabled: boolean; updated_by: string | null }>(
    sql`select enabled, updated_by::text as updated_by
        from app_flags where key = 'outside_media_seen'`,
    'objects',
  );
  if (row === undefined) {
    throw new Error('The outside_media_seen row is missing.');
  }
  return { enabled: row.enabled, updatedBy: row.updated_by };
}

describe('J-media.process for a message photo', () => {
  it(
    'a passed photo is delivered to both members',
    async () => {
      const clock = new FakeClock();
      const fixture = await messagePhoto(clock, await rotatedJpegWithGps(2400, 1800));
      const classifier = new FakeClassifier();
      classifier.setDefault({ nsfw: 0.05, nsfl: 0.05 });

      const result = await run(fixture, { clock, classifier });

      expect(result.outcome, String(result.error)).toBe('completed');
      const row = await messageRow(fixture.messageId);
      expect(row.status).toBe('sent');
      expect(row.media?.thumb_key).toBe(fixture.keys.thumb);
      expect(row.media?.thumb_key.endsWith('/320.jpg')).toBe(true);
      expect([row.media?.width, row.media?.height]).toEqual([1080, 1440]);
      expect(row.media?.dhash).toMatch(/^-?\d+$/);
      expect(await derivatives(fixture)).toEqual([fixture.keys.full, fixture.keys.thumb].sort());
      for (const key of [fixture.keys.full, fixture.keys.thumb]) {
        const metadata = await sharp(await stored(key)).metadata();
        expect(metadata.format).toBe('jpeg');
        expect(metadata.exif).toBeUndefined();
        expect(metadata.orientation).toBeUndefined();
      }
      expect(await getTestObject('media', fixture.upload.key)).toBeNull();
      expect((await uploadRow(fixture.upload.id)).objectDeletedAt).not.toBeNull();
      const [conversation] = await getTestDb()
        .select({
          lastMessageId: conversations.lastMessageId,
          lastPreview: conversations.lastPreview,
        })
        .from(conversations)
        .where(eq(conversations.id, fixture.conversationId));
      expect(conversation).toEqual({ lastMessageId: fixture.messageId, lastPreview: null });
      expect(await eventsFor(fixture)).toEqual([
        senderFrame(fixture),
        { u: fixture.other.id, t: 'message', c: fixture.conversationId, m: fixture.messageId },
        { u: fixture.other.id, t: 'unread' },
      ]);
      expect((await peekQueue('notify.push')).map((job) => job.data)).toEqual([
        {
          kind: 'message',
          messageId: fixture.messageId,
          recipientId: fixture.other.id,
          sessionIds: null,
        },
      ]);
      expect(await peekQueue('notify.event')).toHaveLength(1);
      const done = captureLogs().lines.filter((line) => line.parsed.event === 'media.done');
      expect(done.map((line) => line.parsed)).toEqual([
        expect.objectContaining({ messageId: fixture.messageId, outcome: 'sent', latencyMs: 4000 }),
      ]);
    },
    SLOW_MS,
  );

  it('the first photo of a chat announces the chat when it is delivered, a later one does not', async () => {
    const clock = new FakeClock();
    const first = await messagePhoto(clock, await solidJpeg(800, 600));
    await run(first, { clock });
    expect((await peekQueue('notify.event')).map((job) => job.data)).toEqual([
      { event: 'chat_started', conversationId: first.conversationId, userId: first.other.id },
    ]);

    const later = await messagePhoto(clock, await solidJpeg(800, 600), { earlier: true });
    await run(later, { clock });
    const request = await messagePhoto(clock, await solidJpeg(800, 600), { status: 'request' });
    await run(request, { clock });
    const refused = await messagePhoto(clock, await solidJpeg(800, 600));
    const classifier = new FakeClassifier();
    classifier.setDefault({ nsfw: 0.9, nsfl: 0 });
    await run(refused, { clock, classifier });
    expect(await peekQueue('notify.event')).toHaveLength(1);
  });

  it('a photo delivered after one that was refused or removed announces the chat', async () => {
    const clock = new FakeClock();
    for (const before of [
      sql`status = 'blocked', media_key = 'fixture'`,
      sql`deleted_at = now()`,
    ]) {
      const fixture = await messagePhoto(clock, await solidJpeg(800, 600), { earlier: true });
      await getTestDb().execute(
        sql`update messages set ${before}
            where conversation_id = ${fixture.conversationId}::uuid and id <> ${fixture.messageId}::uuid`,
      );
      await run(fixture, { clock });
      expect((await peekQueue('notify.event')).map((job) => job.data)).toContainEqual({
        event: 'chat_started',
        conversationId: fixture.conversationId,
        userId: fixture.other.id,
      });
    }
  });

  it('a request delivers its photo with no push job', async () => {
    const clock = new FakeClock();
    const fixture = await messagePhoto(clock, await solidJpeg(800, 600), { status: 'request' });

    expect((await run(fixture, { clock })).outcome).toBe('completed');

    expect((await messageRow(fixture.messageId)).status).toBe('sent');
    expect(await pushJobsFor(fixture)).toEqual([]);
  });

  it(
    'PNG and WebP become JPEG',
    async () => {
      const clock = new FakeClock();
      for (const [bytes, declared] of [
        [await solidPng(1200, 900), 'image/png'],
        [await solidWebp(1200, 900), 'image/webp'],
      ] as const) {
        const fixture = await messagePhoto(clock, bytes, { declared });
        expect((await run(fixture, { clock })).outcome).toBe('completed');
        expect((await messageRow(fixture.messageId)).status).toBe('sent');
        for (const key of [fixture.keys.full, fixture.keys.thumb]) {
          expect((await sharp(await stored(key)).metadata()).format).toBe('jpeg');
        }
      }
    },
    SLOW_MS,
  );

  it(
    'every band but pass blocks the photo',
    async () => {
      const clock = new FakeClock();
      const sender = await insertUser(getTestDb());
      const ai = new FakeAi();

      const passing = await messagePhoto(clock, await solidJpeg(600, 400), { sender });
      const passClassifier = new FakeClassifier();
      passClassifier.setDefault({ nsfw: 0.199, nsfl: 0.199 });
      expect((await run(passing, { clock, classifier: passClassifier, ai })).outcome).toBe(
        'completed',
      );
      expect((await messageRow(passing.messageId)).status).toBe('sent');

      for (const [nsfw, nsfl] of [
        [0.2, 0],
        [0, 0.2],
        [0, 0.849],
        [0.85, 0],
        [0, 0.85],
      ] as const) {
        const fixture = await messagePhoto(clock, await solidJpeg(600, 400), { sender });
        const classifier = new FakeClassifier();
        classifier.setDefault({ nsfw, nsfl });
        expect((await run(fixture, { clock, classifier, ai })).outcome).toBe('completed');
        expect(classifier.calls).toHaveLength(1);
        await expectBlocked(fixture);
        expect(await getTestObject('media', fixture.upload.key)).not.toBeNull();
        expect((await uploadRow(fixture.upload.id)).objectDeletedAt).toBeNull();
      }
      expect(await flagCount()).toBe(0);
      expect(await peekQueue('moderate.photo')).toEqual([]);
      expect(ai.screenRequests).toEqual([]);
    },
    SLOW_MS,
  );

  it('an exact block-list match is blocked before decoding', async () => {
    const clock = new FakeClock();
    const bytes = await solidJpeg(700, 500, { r: 200, g: 30, b: 10 });
    await insertMediaHashBlock(getTestDb(), { sha256: sha256Of(bytes) });
    const fixture = await messagePhoto(clock, bytes);
    const classifier = new FakeClassifier();
    const knownMaterial = stubKnownMaterial();

    expect((await run(fixture, { clock, classifier, knownMaterial })).outcome).toBe('completed');

    await expectBlocked(fixture);
    expect(classifier.calls).toEqual([]);
    expect(knownMaterial.calls).toEqual([]);
    expect(await flagCount()).toBe(0);
    expect(await getTestObject('media', fixture.upload.key)).not.toBeNull();
  });

  it(
    'a near copy is blocked and a farther one is not',
    async () => {
      const clock = new FakeClock();
      const bytes = await rotatedJpegWithGps(800, 600);
      const { dhash } = await processPhoto(bytes, 'post');

      await insertMediaHashBlock(getTestDb(), { sha256: null, dhash: flipLowBits(dhash, 4) });
      const near = await messagePhoto(clock, bytes);
      const nearClassifier = new FakeClassifier();
      expect((await run(near, { clock, classifier: nearClassifier })).outcome).toBe('completed');
      await expectBlocked(near);
      expect(nearClassifier.calls).toEqual([]);

      await getTestDb().delete(mediaHashBlocklist);
      await insertMediaHashBlock(getTestDb(), { sha256: null, dhash: flipLowBits(dhash, 5) });
      const far = await messagePhoto(clock, bytes);
      const farClassifier = new FakeClassifier();
      expect((await run(far, { clock, classifier: farClassifier })).outcome).toBe('completed');
      expect((await messageRow(far.messageId)).status).toBe('sent');
      expect(farClassifier.calls).toHaveLength(1);
    },
    SLOW_MS,
  );

  it('known material is held and blocked', async () => {
    const clock = new FakeClock();
    const fixture = await messagePhoto(clock, await solidJpeg(640, 480));
    const classifier = new FakeClassifier();
    const knownMaterial = stubKnownMaterial('match');

    expect((await run(fixture, { clock, classifier, knownMaterial })).outcome).toBe('completed');

    await expectBlocked(fixture);
    expect(knownMaterial.calls).toHaveLength(1);
    expect(classifier.calls).toEqual([]);
    expect(await getTestObject('media', fixture.upload.key)).not.toBeNull();
    const holds = await peekQueue('legal.hold');
    expect(holds).toEqual([
      expect.objectContaining({
        data: {
          holdId: expect.any(String) as unknown,
          reason: 'ncmec_report',
          targetType: 'message',
          targetId: fixture.messageId,
          adminId: null,
        },
        singletonKey: `known-material:message:${fixture.messageId}`,
      }),
    ]);
    expect(
      captureLogs()
        .lines.filter((line) => line.parsed.event === 'media.done')
        .map((line) => line.parsed['outcome']),
    ).toEqual(['held']);

    // The launch matcher answers 'no_match', and the photo goes on to the classifier.
    const launch = await messagePhoto(clock, await solidJpeg(640, 480));
    const launchClassifier = new FakeClassifier();
    const launchMatcher = stubKnownMaterial();
    expect(
      (await run(launch, { clock, classifier: launchClassifier, knownMaterial: launchMatcher }))
        .outcome,
    ).toBe('completed');
    expect(launchMatcher.calls).toHaveLength(1);
    expect(launchClassifier.calls).toHaveLength(1);
    expect((await messageRow(launch.messageId)).status).toBe('sent');
  });

  it('a photo removed while processing is discarded', async () => {
    const clock = new FakeClock();
    const fixture = await messagePhoto(clock, await solidJpeg(640, 480), { removed: true });
    const classifier = new FakeClassifier();

    expect((await run(fixture, { clock, classifier })).outcome).toBe('completed');

    const row = await messageRow(fixture.messageId);
    expect(row.status).toBe('blocked');
    expect(row.media).toBeNull();
    expect(row.deletedAt).not.toBeNull();
    expect(await getTestObject('media', fixture.upload.key)).toBeNull();
    expect((await uploadRow(fixture.upload.id)).objectDeletedAt).not.toBeNull();
    expect(await derivatives(fixture)).toEqual([]);
    expect(await eventsFor(fixture)).toEqual([]);
    expect(await pushJobsFor(fixture)).toEqual([]);
    expect(classifier.calls).toEqual([]);
  });

  it('a removal during processing discards the written derivatives', async () => {
    const clock = new FakeClock();
    const bytes = await solidJpeg(900, 700);
    const fixture = await messagePhoto(clock, bytes);
    const outputs = await processPhoto(bytes, 'post');
    await getTestDb().transaction(async (tx) => {
      await removeMessage(tx, fixture.messageId);
    });
    await capture.flush();
    capture.clear();

    let answer: string | null = null;
    const result = await runJob(
      {
        ...mediaProcessImage,
        async handle(_payload, ctx) {
          answer = await deliverMessagePhoto(ctx, {
            messageId: fixture.messageId,
            conversationId: fixture.conversationId,
            senderId: fixture.sender.id,
            uploadId: fixture.upload.id,
            uploadKey: fixture.upload.key,
            outputs,
          });
        },
      },
      fixture.payload,
      { clock },
    );

    expect(result.outcome, String(result.error)).toBe('completed');
    expect(answer).toBe('discarded');
    expect((await messageRow(fixture.messageId)).status).toBe('blocked');
    expect(await derivatives(fixture)).toEqual([]);
    expect(await getTestObject('media', fixture.upload.key)).toBeNull();
    expect((await uploadRow(fixture.upload.id)).objectDeletedAt).not.toBeNull();
    expect(await eventsFor(fixture)).toEqual([]);
    expect(await pushJobsFor(fixture)).toEqual([]);
  });

  it(
    'refuses what it cannot decode',
    async () => {
      const clock = new FakeClock();
      const sender = await insertUser(getTestDb());
      const jpeg = await solidJpeg(800, 600);
      const png = await solidPng(400, 300);
      const random = new Uint8Array(4096);
      for (let index = 0; index < random.length; index += 1) {
        random[index] = (index * 7919 + 13) % 251;
      }
      const cases: { bytes: Uint8Array; declared: PhotoType; stored?: string }[] = [
        { bytes: truncated(jpeg), declared: 'image/jpeg' },
        { bytes: heicHead(), declared: 'image/jpeg' },
        { bytes: random, declared: 'image/jpeg' },
        { bytes: png, declared: 'image/jpeg' },
      ];
      for (const entry of cases) {
        const fixture = await messagePhoto(clock, entry.bytes, {
          sender,
          declared: entry.declared,
        });
        const classifier = new FakeClassifier();
        expect((await run(fixture, { clock, classifier })).outcome).toBe('completed');
        await expectBlocked(fixture);
        expect(classifier.calls).toEqual([]);
      }

      // An object one byte over the limit, written straight to the bucket.
      const oversized = new Uint8Array(PHOTO_MAX_BYTES + 1);
      oversized.set(jpeg.subarray(0, 3));
      const fixture = await messagePhoto(clock, jpeg, { sender });
      await putTestObject('media', fixture.upload.key, oversized, 'image/jpeg');
      expect((await run(fixture, { clock })).outcome).toBe('completed');
      await expectBlocked(fixture);
    },
    SLOW_MS,
  );

  it('a second run changes nothing', async () => {
    const clock = new FakeClock();
    const fixture = await messagePhoto(clock, await solidJpeg(800, 600));
    expect((await run(fixture, { clock })).outcome).toBe('completed');
    const events = (await eventsFor(fixture)).length;
    const keys = await derivatives(fixture);
    const jobs = (await peekQueue('notify.push')).length;
    const row = await messageRow(fixture.messageId);

    const classifier = new FakeClassifier();
    expect((await run(fixture, { clock, classifier })).outcome).toBe('completed');

    expect((await eventsFor(fixture)).length).toBe(events);
    expect(await derivatives(fixture)).toEqual(keys);
    expect((await peekQueue('notify.push')).length).toBe(jobs);
    expect(await messageRow(fixture.messageId)).toEqual(row);
    expect(classifier.calls).toEqual([]);
  });

  it('a retryable error is retried and blocked on the last attempt', async () => {
    const clock = new FakeClock();
    const fixture = await messagePhoto(clock, await solidJpeg(800, 600));
    const classifier = new FakeClassifier();
    classifier.failAlways();

    const first = await run(fixture, { clock, classifier, retryCount: 0 });
    expect(first.outcome).toBe('failed');
    expect((await messageRow(fixture.messageId)).status).toBe('processing');
    expect(await eventsFor(fixture)).toEqual([]);

    const last = await run(fixture, { clock, classifier, retryCount: FINAL_RETRY });
    expect(last.outcome).toBe('failed');
    await expectBlocked(fixture);
  });

  it(
    'the first outside upload is recorded',
    async () => {
      const clock = new FakeClock();
      expect((await outsideFlag()).enabled).toBe(false);

      const factory = await messagePhoto(clock, await solidJpeg(400, 300));
      await run(factory, { clock });
      expect((await outsideFlag()).enabled).toBe(false);

      // Counted before the refusal: the photo is then blocked by an exact hash.
      const blockedBytes = await solidJpeg(400, 300, { r: 5, g: 5, b: 250 });
      await insertMediaHashBlock(getTestDb(), { sha256: sha256Of(blockedBytes) });
      const outsider = await messagePhoto(clock, blockedBytes, {
        senderOverrides: { email: OUTSIDE_EMAIL },
      });
      await run(outsider, { clock });
      expect((await messageRow(outsider.messageId)).status).toBe('blocked');
      expect(await outsideFlag()).toEqual({ enabled: true, updatedBy: null });
    },
    SLOW_MS,
  );

  it('a photo delivered after a block tells only its sender', async () => {
    const clock = new FakeClock();
    const fixture = await messagePhoto(clock, await solidJpeg(800, 600));
    // The other member blocks the sender while the photo processes.
    await insertBlock(getTestDb(), { blockerId: fixture.other.id, blockedId: fixture.sender.id });

    expect((await run(fixture, { clock })).outcome).toBe('completed');

    expect((await messageRow(fixture.messageId)).status).toBe('sent');
    expect(await eventsFor(fixture)).toEqual([senderFrame(fixture)]);
    const queued = await pushJobsFor(fixture);
    expect(queued).toEqual([
      {
        kind: 'message',
        messageId: fixture.messageId,
        recipientId: fixture.other.id,
        sessionIds: null,
      },
    ]);
    const push = new FakePush();
    const pushed = await runJob(
      notifyPush,
      {
        kind: 'message',
        messageId: fixture.messageId,
        recipientId: fixture.other.id,
        sessionIds: null,
      },
      { clock, push },
    );
    expect(pushed.outcome).toBe('completed');
    expect(push.messages).toEqual([]);
  });

  it('no key reaches a log line', async () => {
    const clock = new FakeClock();
    const sent = await messagePhoto(clock, await solidJpeg(800, 600));
    await run(sent, { clock });
    const blocked = await messagePhoto(clock, truncated(await solidJpeg(800, 600)));
    await run(blocked, { clock });
    const removed = await messagePhoto(clock, await solidJpeg(800, 600), { removed: true });
    await run(removed, { clock });

    const lines = captureLogs().lines.map((line) => line.raw);
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line).not.toContain('incoming/');
      expect(line).not.toContain('messages/');
    }
  });
});

// OPS-media-trash: a delivered photo's original and every object of a photo its sender removed
// while it was processing pass through the media trash.
describe('J-media.process for a message photo and the media trash', () => {
  function trashed(key: string, clock: FakeClock): string {
    return `trash/${clock.now().toISOString().slice(0, 10)}/${key}`;
  }

  function reasons(): unknown[] {
    return captureLogs()
      .lines.filter((line) => line.parsed.event === 'media.deleted')
      .map((line) => line.parsed['reason']);
  }

  it("a delivered message photo's original moves to the trash", async () => {
    const clock = new FakeClock();
    const fixture = await messagePhoto(clock, await solidJpeg(800, 600));
    const classifier = new FakeClassifier();
    classifier.setDefault({ nsfw: 0.05, nsfl: 0.05 });

    expect((await run(fixture, { clock, classifier })).outcome).toBe('completed');

    expect((await messageRow(fixture.messageId)).status).toBe('sent');
    expect(await derivatives(fixture)).toEqual([fixture.keys.full, fixture.keys.thumb].sort());
    expect(await getTestObject('media', fixture.upload.key)).toBeNull();
    expect(await listTestKeys('media', 'trash/')).toEqual([trashed(fixture.upload.key, clock)]);
    expect((await uploadRow(fixture.upload.id)).objectDeletedAt).not.toBeNull();
    expect(reasons()).toEqual(['cleanup']);
  });

  it('a message removed while processing moves its original and derivatives to the trash', async () => {
    const clock = new FakeClock();
    const fixture = await messagePhoto(clock, await solidJpeg(640, 480), { removed: true });
    // Derivatives an earlier attempt wrote before the sender removed the photo.
    for (const key of [fixture.keys.full, fixture.keys.thumb]) {
      await putTestObject('media', key, await solidJpeg(40, 30), 'image/jpeg');
    }
    const classifier = new FakeClassifier();

    expect((await run(fixture, { clock, classifier })).outcome).toBe('completed');

    const row = await messageRow(fixture.messageId);
    expect(row.status).toBe('blocked');
    expect(row.media).toBeNull();
    expect(await eventsFor(fixture)).toEqual([]);
    expect(await pushJobsFor(fixture)).toEqual([]);
    expect(await derivatives(fixture)).toEqual([]);
    expect(await getTestObject('media', fixture.upload.key)).toBeNull();
    expect((await uploadRow(fixture.upload.id)).objectDeletedAt).not.toBeNull();
    expect(await listTestKeys('media', 'trash/')).toEqual(
      [fixture.upload.key, fixture.keys.full, fixture.keys.thumb]
        .map((key) => trashed(key, clock))
        .sort(),
    );
    expect(reasons()).toEqual(['cleanup']);
  });
});
