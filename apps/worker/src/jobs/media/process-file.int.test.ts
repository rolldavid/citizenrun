import { chatAttachments, roomMessages } from '@citizenrun/db';
import { getTestDb, getTestObject, listTestKeys, resetStorage } from '@citizenrun/db/testing';
import { FakeClock } from '@citizenrun/shared/testing';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { pdfFile } from '../../lib/media/chat-file.fixtures.ts';
import { uploadRow } from '../../lib/media/testing/avatar-upload.ts';
import { chatAttachment } from '../../lib/media/testing/chat-attachment.ts';
import type { ChatFixture } from '../../lib/media/testing/chat-attachment.ts';
import { runJob } from '../../testing/job.ts';
import { mediaProcessFile } from './process-file.ts';

// The queue for the files of the chats. What becomes of a file is in chat-attachment.int.test.ts.

let clock: FakeClock;

beforeEach(async () => {
  clock = new FakeClock();
  await resetStorage();
});

const send = (bytes: Buffer): Promise<ChatFixture> =>
  chatAttachment(clock, bytes, {
    in: 'discussion',
    kind: 'file',
    contentType: 'application/pdf',
    name: 'Fixture notes.pdf',
  });

async function stateOf({ attachmentId, messageId }: ChatFixture) {
  const db = getTestDb();
  const [attachment] = await db
    .select()
    .from(chatAttachments)
    .where(eq(chatAttachments.id, attachmentId));
  const [message] = await db.select().from(roomMessages).where(eq(roomMessages.id, messageId));
  return { attachment, message };
}

describe('J-media.process for a file', () => {
  it('is idempotent', async () => {
    const bytes = pdfFile();
    const fixture = await send(bytes);
    expect((await runJob(mediaProcessFile, fixture.payload, { clock })).outcome).toBe('completed');
    const first = await stateOf(fixture);
    expect([first.attachment?.state, first.message?.status, first.message?.position]).toEqual([
      'ready',
      'sent',
      1,
    ]);
    const deletedAt = (await uploadRow(fixture.upload.id)).objectDeletedAt;
    expect(deletedAt).not.toBeNull();

    clock.advance(60_000);
    expect((await runJob(mediaProcessFile, fixture.payload, { clock })).outcome).toBe('completed');
    expect(await stateOf(fixture)).toEqual(first);
    expect((await uploadRow(fixture.upload.id)).objectDeletedAt).toEqual(deletedAt);
    expect(await listTestKeys('media', '')).toEqual([fixture.keys.object]);
    expect(await getTestObject('media', fixture.keys.object)).toEqual(new Uint8Array(bytes));
  });

  it('refuses a file with a script in it, once and for ever', async () => {
    const fixture = await send(pdfFile({ objects: ['<</S/JavaScript/JS(a)>>'] }));
    for (let n = 0; n < 2; n += 1) {
      const { outcome } = await runJob(mediaProcessFile, fixture.payload, { clock });
      expect(outcome).toBe('completed');
      const { attachment, message } = await stateOf(fixture);
      expect([attachment?.state, message?.status]).toEqual(['blocked', 'blocked']);
    }
    expect(await listTestKeys('media', 'chats/')).toEqual([]);
  });
});
