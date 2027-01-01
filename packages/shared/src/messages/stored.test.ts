import { describe, expect, it } from 'vitest';
import { MessageMediaJsonSchema, ReportContextSchema, ReportedProfileSchema } from './stored.ts';

const CONVERSATION = '01890a5d-ac96-774b-bcce-b302099a8057';
const MESSAGE = '01890a5d-ac96-774b-bcce-b302099a8058';
const SENDER = '01890a5d-ac96-774b-bcce-b302099a8059';

const media = {
  thumb_key: `messages/${CONVERSATION}/${MESSAGE}/320.jpg`,
  width: 320,
  height: 400,
  blurhash: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj',
  original_sha256: 'a'.repeat(64),
  sha256: 'a'.repeat(64),
  dhash: '-1234567890123456789',
};

function contextMessage(index: number) {
  const suffix = String(index).padStart(12, '0');
  return {
    id: `01890a5d-ac96-774b-bcce-${suffix}`,
    sender_id: SENDER,
    body: 'hello',
    media_key: null,
    status: 'sent' as const,
    deleted_at: null,
    created_at: '2026-12-01T10:00:00.000Z',
  };
}

function context(count: number) {
  return {
    messages: Array.from({ length: count }, (_, index) => contextMessage(index)),
    reported_message_id: MESSAGE,
  };
}

describe('MessageMediaJsonSchema', () => {
  it('accepts a complete media object', () => {
    expect(MessageMediaJsonSchema.parse(media)).toEqual(media);
  });

  it('refuses a bad media object', () => {
    expect(MessageMediaJsonSchema.safeParse({ ...media, extra: 1 }).success).toBe(false);
    expect(
      MessageMediaJsonSchema.safeParse({
        ...media,
        thumb_key: `messages/${CONVERSATION}/${MESSAGE}/1080.jpg`,
      }).success,
    ).toBe(false);
    expect(MessageMediaJsonSchema.safeParse({ ...media, dhash: -1234 }).success).toBe(false);
    expect(MessageMediaJsonSchema.safeParse({ ...media, sha256: 'a'.repeat(63) }).success).toBe(
      false,
    );
  });
});

describe('ReportContextSchema', () => {
  it('accepts 21 context messages and refuses 22 or none', () => {
    expect(ReportContextSchema.safeParse(context(1)).success).toBe(true);
    expect(ReportContextSchema.safeParse(context(21)).success).toBe(true);
    expect(ReportContextSchema.safeParse(context(22)).success).toBe(false);
    expect(ReportContextSchema.safeParse(context(0)).success).toBe(false);
  });

  it("refuses a context message with status 'processing'", () => {
    const value = {
      messages: [{ ...contextMessage(1), status: 'processing' }],
      reported_message_id: MESSAGE,
    };
    expect(ReportContextSchema.safeParse(value).success).toBe(false);
  });

  it('refuses a context message with the camelCase key senderId', () => {
    const { sender_id: senderId, ...rest } = contextMessage(1);
    const value = { messages: [{ ...rest, senderId }], reported_message_id: MESSAGE };
    expect(ReportContextSchema.safeParse(value).success).toBe(false);
  });

  it('accepts a hidden, removed message with a photo key', () => {
    const value = {
      messages: [
        {
          ...contextMessage(1),
          body: null,
          media_key: `messages/${CONVERSATION}/${MESSAGE}/1080.jpg`,
          status: 'hidden',
          deleted_at: '2026-12-02T10:00:00.000Z',
        },
      ],
      reported_message_id: MESSAGE,
    };
    expect(ReportContextSchema.parse(value)).toEqual(value);
  });
});

describe('ReportedProfileSchema', () => {
  const profile = {
    name: 'Fixture Name',
    handle: 'fixture_handle',
    bio: null,
    link: null,
    avatar_key: `avatars/${CONVERSATION}/${MESSAGE}/320.jpg`,
  };

  it('accepts a profile with a photo, without one, and with one that is deleted since', () => {
    const without = { name: null, handle: null, bio: null, link: null };
    for (const value of [profile, { ...profile, avatar_key: null }, without]) {
      expect(ReportedProfileSchema.parse(value)).toEqual(value);
    }
  });

  it('refuses anything more', () => {
    expect(ReportedProfileSchema.safeParse({ ...profile, email: null }).success).toBe(false);
  });
});
