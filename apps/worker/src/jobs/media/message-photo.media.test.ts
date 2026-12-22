import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { messages } from '@citizenrun/db';
import {
  captureOsEvents,
  getTestDb,
  getTestObject,
  insertConversation,
  insertMessage,
  insertUpload,
  insertUser,
  listTestKeys,
  putTestObject,
  resetStorage,
} from '@citizenrun/db/testing';
import type { MessageMediaJson } from '@citizenrun/shared';
import { messageMediaKeys } from '@citizenrun/shared/storage';
import { FakeClock } from '@citizenrun/shared/testing';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createOnnxClassifier, readModelManifest } from '../../lib/media/classifier.ts';
import type { ImageClassifier } from '../../lib/media/classifier.ts';
import { runJob } from '../../testing/job.ts';
import { mediaProcessImage } from './process-image.ts';

// TEST-media-photo for message photos on the worker image's sharp and ONNX runtime: a benign
// generated photo passes the vendored classifier and is delivered (L-message-photo, INV-41).

const MODELS_DIR = fileURLToPath(new URL('../../../models/', import.meta.url));
const SLOW_MS = 120_000;
// base83: the first character of a BlurHash encodes (y components - 1) * 9 + (x components - 1).
const BASE83 =
  '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~';

let scratch = '';
let pattern = Buffer.alloc(0);
let classifier: ImageClassifier | null = null;

/** Runs a program with an argument array and no shell; resolves with its exit code. */
function run(command: string, args: readonly string[]): Promise<number> {
  return new Promise((resolveRun, reject) => {
    const child = spawn(command, args, { shell: false, stdio: 'ignore' });
    child.on('error', reject);
    child.on('close', (code) => {
      resolveRun(code ?? 1);
    });
  });
}

function loaded(): ImageClassifier {
  if (classifier === null) {
    throw new Error('The classifier was not created.');
  }
  return classifier;
}

beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'message-photo-'));
  // The benign test pattern the classifier smoke test scores below T_LOW.
  const frame = join(scratch, 'testsrc2.png');
  const code = await run('ffmpeg', [
    '-hide_banner',
    '-loglevel',
    'error',
    '-f',
    'lavfi',
    '-i',
    'testsrc2=size=1280x720',
    '-frames:v',
    '1',
    frame,
  ]);
  expect(code).toBe(0);
  pattern = await sharp(await readFile(frame))
    .jpeg()
    .withMetadata({ orientation: 1 })
    .toBuffer();
  classifier = await createOnnxClassifier(MODELS_DIR, await readModelManifest(MODELS_DIR));
}, SLOW_MS);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

beforeEach(async () => {
  await resetStorage();
});

/** A processing photo message in an active conversation, with its original in the bucket. */
async function messagePhoto(clock: FakeClock, bytes: Uint8Array) {
  const db = getTestDb();
  const sender = await insertUser(db);
  const other = await insertUser(db);
  const conversation = await insertConversation(db, { users: [sender.id, other.id] });
  const upload = await insertUpload(db, {
    userId: sender.id,
    purpose: 'message',
    kind: 'photo',
    contentType: 'image/jpeg',
    declaredBytes: bytes.byteLength,
    consumedAt: new Date(clock.now().getTime() - 2_000),
  });
  const message = await insertMessage(db, {
    conversationId: conversation.id,
    senderId: sender.id,
    photo: true,
    status: 'processing',
    uploadId: upload.id,
  });
  await putTestObject('media', upload.key, bytes, 'image/jpeg');
  return {
    sender,
    other,
    conversationId: conversation.id,
    messageId: message.id,
    upload,
    keys: messageMediaKeys(conversation.id, message.id),
  };
}

async function delivered(
  messageId: string,
): Promise<{ status: string; media: MessageMediaJson | null }> {
  const [row] = await getTestDb()
    .select({ status: messages.status, media: messages.media })
    .from(messages)
    .where(eq(messages.id, messageId));
  if (row === undefined) {
    throw new Error('no such message');
  }
  return row;
}

describe('a message photo on the real classifier', () => {
  it(
    'a benign generated photo passes the real classifier and is delivered',
    async () => {
      const clock = new FakeClock();
      const fixture = await messagePhoto(clock, pattern);
      const capture = await captureOsEvents(getTestDb());
      try {
        const result = await runJob(
          mediaProcessImage,
          { target: 'message', messageId: fixture.messageId },
          {
            clock,
            classifier: loaded(),
          },
        );
        expect(result.outcome, String(result.error)).toBe('completed');
        await capture.flush();
        expect((await delivered(fixture.messageId)).status).toBe('sent');
        expect(capture.events).toEqual([
          { u: fixture.sender.id, t: 'message', c: fixture.conversationId, m: fixture.messageId },
          { u: fixture.other.id, t: 'message', c: fixture.conversationId, m: fixture.messageId },
          { u: fixture.other.id, t: 'unread' },
        ]);
        expect(await getTestObject('media', fixture.upload.key)).toBeNull();
      } finally {
        await capture.stop();
      }
    },
    SLOW_MS,
  );

  it(
    'its derivatives carry no EXIF and its BlurHash has 4 by 3 components',
    async () => {
      const clock = new FakeClock();
      const fixture = await messagePhoto(clock, pattern);
      const result = await runJob(
        mediaProcessImage,
        { target: 'message', messageId: fixture.messageId },
        {
          clock,
          classifier: loaded(),
        },
      );
      expect(result.outcome, String(result.error)).toBe('completed');

      const row = await delivered(fixture.messageId);
      expect(row.status).toBe('sent');
      expect(await listTestKeys('media', fixture.keys.prefix)).toEqual(
        [fixture.keys.full, fixture.keys.thumb].sort(),
      );
      for (const key of [fixture.keys.full, fixture.keys.thumb]) {
        const bytes = await getTestObject('media', key);
        expect(bytes).not.toBeNull();
        const metadata = await sharp(bytes ?? new Uint8Array()).metadata();
        expect(metadata.format).toBe('jpeg');
        expect(metadata.exif).toBeUndefined();
      }
      const blurhash = row.media?.blurhash ?? '';
      const sizeFlag = BASE83.indexOf(blurhash.charAt(0));
      expect([(sizeFlag % 9) + 1, Math.floor(sizeFlag / 9) + 1]).toEqual([4, 3]);
      expect(blurhash).toHaveLength(4 + 2 * 4 * 3);
    },
    SLOW_MS,
  );
});
