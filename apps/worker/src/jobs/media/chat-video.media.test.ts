import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chatAttachments, roomMessages } from '@citizenrun/db';
import { getTestDb, getTestObject, listTestKeys, resetStorage } from '@citizenrun/db/testing';
import { FakeClock } from '@citizenrun/shared/testing';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { chatAttachment } from '../../lib/media/testing/chat-attachment.ts';
import type { ChatFixture } from '../../lib/media/testing/chat-attachment.ts';
import { FakeClassifier } from '../../testing/fakes/classifier.ts';
import { runJob } from '../../testing/job.ts';
import { makeSample } from '../../testing/media-samples.ts';
import type { SampleName } from '../../testing/media-samples.ts';
import { mediaProcessVideo } from './process-video.ts';

// J-media.process for a video sent in a chat, with the real ffmpeg and ffprobe.

const SLOW_MS = 120_000;
let samples = '';
let clock: FakeClock;

beforeAll(async () => {
  samples = await mkdtemp(join(tmpdir(), 'chat-video-'));
});

afterAll(async () => {
  await rm(samples, { recursive: true, force: true });
});

beforeEach(async () => {
  clock = new FakeClock();
  await resetStorage();
});

async function video(name: SampleName): Promise<ChatFixture> {
  const bytes = new Uint8Array(await readFile(await makeSample(samples, name)));
  return chatAttachment(clock, bytes, { in: 'group', kind: 'video', contentType: 'video/mp4' });
}

async function rowsOf(fixture: ChatFixture) {
  const db = getTestDb();
  const [attachment] = await db
    .select()
    .from(chatAttachments)
    .where(eq(chatAttachments.id, fixture.attachmentId));
  const [message] = await db
    .select()
    .from(roomMessages)
    .where(eq(roomMessages.id, fixture.messageId));
  return { attachment, message };
}

describe('J-media.process for a video of a chat', () => {
  it(
    'shows the converted video with its pictures, and deletes the original',
    async () => {
      const fixture = await video('with-location.mp4');
      const { object, thumb, poster } = fixture.keys;
      const result = await runJob(mediaProcessVideo, fixture.payload, { clock });
      expect(result.outcome, String(result.error)).toBe('completed');
      const { attachment, message } = await rowsOf(fixture);
      expect(message?.status).toBe('sent');
      expect(attachment).toMatchObject({ state: 'ready', kind: 'video', contentType: 'video/mp4' });
      expect(attachment?.durationMs).toBeGreaterThan(0);
      expect(await listTestKeys('media', 'chats/')).toEqual([object, thumb, poster].sort());
      const written = Buffer.from((await getTestObject('media', object)) ?? []);
      expect(attachment?.sizeBytes).toBe(written.byteLength);
      // The place the camera wrote is gone.
      const sent = await readFile(await makeSample(samples, 'with-location.mp4'));
      expect(sent.includes('+00.0000')).toBe(true);
      expect(written.includes('+00.0000')).toBe(false);
      expect(await getTestObject('media', fixture.upload.key)).toBeNull();
    },
    SLOW_MS,
  );

  it(
    'refuses one that does not pass, is too long or cannot be read',
    async () => {
      const classifier = new FakeClassifier();
      classifier.setDefault({ nsfw: 0.95, nsfl: 0 });
      for (const [name, more] of [
        ['h264-720p-10s.mp4', { classifier }],
        ['duration-60.6s.mp4', {}],
        ['truncated.mp4', {}],
      ] as const) {
        const fixture = await video(name);
        await runJob(mediaProcessVideo, fixture.payload, { clock, ...more });
        const { attachment, message } = await rowsOf(fixture);
        expect([attachment?.state, message?.status], name).toEqual(['blocked', 'blocked']);
        expect(await listTestKeys('media', 'chats/')).toEqual([]);
      }
    },
    SLOW_MS,
  );
});
