import { describe, expect, it } from 'vitest';
import type { NotificationsT } from '../email/render.ts';
import { messagePushFields, renderMessagePush } from './message.ts';
import type { MessagePushInput } from './message.ts';

// A fixture translator that answers each key with the key itself.
const t = ((key: string) => key) as unknown as NotificationsT;

const CONVERSATION = '0190a000-0000-7000-8000-0000000000c1';

function input(overrides: Partial<MessagePushInput> = {}): MessagePushInput {
  return {
    senderHandle: 'test_sender',
    previewText: 'Fixture preview text',
    hasPhoto: false,
    hasShared: false,
    previewsOn: true,
    ...overrides,
  };
}

describe('renderMessagePush', () => {
  it('the title is the handle with an at sign', () => {
    expect(renderMessagePush(input(), t).title).toBe('@test_sender');
    expect(renderMessagePush(input({ previewsOn: false }), t).title).toBe('@test_sender');
  });

  it('previews off says only that a message arrived', () => {
    expect(
      renderMessagePush(input({ previewsOn: false, hasPhoto: true, hasShared: true }), t),
    ).toEqual({ title: '@test_sender', body: 'notifications:message.generic' });
  });

  it('a preview is the body', () => {
    expect(renderMessagePush(input({ hasPhoto: true, hasShared: true }), t).body).toBe(
      'Fixture preview text',
    );
  });

  it('a photo with no text is named', () => {
    expect(
      renderMessagePush(input({ previewText: null, hasPhoto: true, hasShared: true }), t).body,
    ).toBe('notifications:message.photo');
  });

  it('a shared card with no text is named', () => {
    expect(renderMessagePush(input({ previewText: null, hasShared: true }), t).body).toBe(
      'notifications:message.shared',
    );
  });

  it('anything else is the generic sentence', () => {
    expect(renderMessagePush(input({ previewText: null }), t).body).toBe(
      'notifications:message.generic',
    );
  });
});

describe('messagePushFields', () => {
  it('is the message row of the type registry', () => {
    expect(messagePushFields(CONVERSATION)).toEqual({
      data: { url: `/messages/${CONVERSATION}`, nid: null, t: 'message' },
      ttl: 3600,
      priority: 'high',
      collapseId: `m:${CONVERSATION}`,
      channelId: 'messages',
      sound: 'default',
    });
  });
});
