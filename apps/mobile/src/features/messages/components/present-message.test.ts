import { createI18n, formatInstant } from '@citizenrun/shared';
import type { MessageView, TFunction } from '@citizenrun/shared';
import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { fixtureUser } from '@/lib/view-models/__fixtures__/social';
import { SharedItemCard } from '@/ui/components/shared-item-card';

import type { ThreadMessage } from '../view-models/thread.types';

import { bubbleState, failedText, presentMessage } from './present-message';
import type { BubbleCtx } from './present-message';

// The parts a card is drawn with load modules only a page or a phone can, and this project has
// neither; the presenter only names them.
vi.mock('@/ui/components/flag', () => ({ Flag: (): null => null }));
vi.mock('@/ui/components/text', () => ({ Text: (): null => null }));
vi.mock('@/ui/components/office-tile', () => ({ OfficeTile: (): null => null }));
vi.mock('@/ui/components/avatar', () => ({ Avatar: (): null => null }));
vi.mock('@/ui/components/shared-item-card', () => ({
  SharedItemCard: (): null => null,
  SharedItemThumb: (): null => null,
}));

// The typed t accepts catalog keys only; the presenter passes each key as a plain string.
const t = createI18n().getFixedT('en') as unknown as TFunction;

const ZONE = 'America/New_York';
const AT = '2026-11-16T21:12:00.000Z';
const TIME = formatInstant(AT, ZONE, 'en', 'time');
const ID = '01890000-0000-7000-8000-000000002901';
const noop = (): void => undefined;

const PHOTO = {
  kind: 'image' as const,
  key: 'fixture-message-photo',
  url: 'https://media.example.test/fixture-message-photo',
  width: 1080,
  height: 1350,
  blurhash: null,
  thumb: null,
  poster: null,
  durationMs: null,
};

function message(fields: Partial<MessageView> = {}): MessageView {
  return {
    id: ID,
    conversationId: '01890000-0000-7000-8000-000000002902',
    senderId: '01890000-0000-7000-8000-000000002903',
    isOwn: false,
    status: 'sent',
    collapsed: false,
    removed: false,
    body: 'A fixture line.',
    photo: null,
    shared: null,
    createdAt: AT,
    ...fields,
  };
}

function entry(
  fields: Partial<MessageView> = {},
  more: Partial<Omit<ThreadMessage, 'message'>> = {},
): ThreadMessage {
  return {
    message: message(fields),
    local: null,
    failureCode: null,
    revealed: false,
    enter: null,
    sharedHref: null,
    onRetry: null,
    onDiscard: null,
    onReveal: null,
    onRemove: null,
    onReport: null,
    onCopy: null,
    ...more,
  };
}

function ctx(fields: Partial<BubbleCtx> = {}): BubbleCtx {
  return {
    t,
    locale: 'en',
    now: new Date('2026-11-16T22:00:00.000Z'),
    zone: ZONE,
    otherName: 'Dana Okafor',
    linksAllowed: true,
    sharedWords: null,
    onOpenMenu: noop,
    onBlock: noop,
    ...fields,
  };
}

const USER = fixtureUser({ handle: 'carol.wynn', name: 'Carol Wynn', avatar: null });

describe('bubbleState', () => {
  it('state precedence', () => {
    // An unconfirmed send is what its send says, whatever else the message holds.
    expect(bubbleState(entry({ collapsed: true }, { local: 'pending' }))).toBe('pending');
    expect(bubbleState(entry({ collapsed: true, removed: true }, { local: 'failed' }))).toBe(
      'failed',
    );
    expect(bubbleState(entry({ collapsed: true }))).toBe('collapsed');
    // Hidden comes before removed, until the viewer shows it.
    expect(bubbleState(entry({ collapsed: true, removed: true }))).toBe('collapsed');
    expect(bubbleState(entry({ collapsed: true }, { revealed: true }))).toBe('sent');
    expect(bubbleState(entry({ removed: true }))).toBe('removed');
    expect(bubbleState(entry({ collapsed: true, removed: true }, { revealed: true }))).toBe(
      'removed',
    );
    expect(bubbleState(entry({ status: 'processing' }))).toBe('processing');
    expect(bubbleState(entry({ status: 'blocked' }))).toBe('blocked');
    expect(bubbleState(entry())).toBe('sent');
  });
});

describe('failedText', () => {
  it('failed text', () => {
    expect(failedText(null, t)).toBe('Not sent.');
    expect(failedText('awaiting_reply', t)).toBe(
      'Not sent. Wait for a reply before sending more messages.',
    );
    // The device's clock is the thing to check.
    expect(failedText('id_out_of_window', t)).toBe(
      "Not sent. That couldn't be sent. Check your device's date and time, then try again.",
    );
    // A taken id says nothing a person can act on.
    expect(failedText('id_conflict', t)).toBe('Not sent. Something went wrong. Try again.');
  });
});

describe('presentMessage', () => {
  it('a sent message carries its content and no sentence', () => {
    const theirs = presentMessage(entry(), ctx());
    expect(theirs).toMatchObject({
      side: 'theirs',
      state: 'sent',
      text: 'A fixture line.',
      photo: null,
      shared: null,
      statusText: null,
      enter: null,
      enterKey: ID,
      testID: 'messages.bubble',
    });
    expect(presentMessage(entry({ isOwn: true }), ctx()).side).toBe('yours');
    // The arrival is the view-model's to say.
    expect(presentMessage(entry({}, { enter: 'incoming' }), ctx()).enter).toBe('incoming');
  });

  it('the sentence of each state', () => {
    const own = { isOwn: true };
    expect(
      presentMessage(entry(own, { local: 'failed', failureCode: null }), ctx()).statusText,
    ).toBe('Not sent.');
    expect(
      presentMessage(entry(own, { local: 'failed', failureCode: 'awaiting_reply' }), ctx())
        .statusText,
    ).toBe('Not sent. Wait for a reply before sending more messages.');
    expect(presentMessage(entry({ ...own, status: 'blocked' }), ctx()).statusText).toBe(
      'This photo could not be sent.',
    );
    expect(presentMessage(entry({ removed: true }), ctx()).statusText).toBe('Message removed');
    expect(presentMessage(entry({ collapsed: true }), ctx()).statusText).toBe('Hidden message');
    expect(presentMessage(entry(own, { local: 'pending' }), ctx()).statusText).toBeNull();
    expect(presentMessage(entry({ ...own, status: 'processing' }), ctx()).statusText).toBeNull();
  });

  it('content hidden where it must be', () => {
    const full: Partial<MessageView> = {
      body: 'Words nobody should read here.',
      photo: { thumb: PHOTO, full: PHOTO },
      shared: { type: 'user', user: USER },
    };
    for (const hidden of [
      entry({ ...full, collapsed: true }),
      entry({ ...full, removed: true }),
      entry({ ...full, isOwn: true, status: 'blocked' }),
    ]) {
      const props = presentMessage({ ...hidden, sharedHref: '/u/carol.wynn' }, ctx());
      expect(props.text, props.state).toBeNull();
      expect(props.photo, props.state).toBeNull();
      expect(props.shared, props.state).toBeNull();
      // Nor does the bubble's name say them.
      expect(props.accessibilityLabel, props.state).not.toContain('Words nobody');
    }
    // A photo that is being made ready is not drawn yet, and its text is.
    const processing = presentMessage(entry({ ...full, isOwn: true, status: 'processing' }), ctx());
    expect(processing.photo).toBeNull();
    expect(processing.shared).toBeNull();
    expect(processing.text).toBe('Words nobody should read here.');
    // Shown again, the hidden message is whole.
    const shown = presentMessage(entry({ ...full, collapsed: true }, { revealed: true }), ctx());
    expect(shown.state).toBe('sent');
    expect(shown.text).toBe('Words nobody should read here.');
    expect(shown.photo).toEqual({
      key: PHOTO.key,
      url: PHOTO.url,
      width: 1080,
      height: 1350,
      blurhash: null,
      alt: 'Photo from Dana Okafor',
    });
    expect(shown.shared?.type).toBe(SharedItemCard);
  });

  it('a photo is named by whose it is, and a shared item is its card', () => {
    const photo = { thumb: PHOTO, full: PHOTO };
    expect(presentMessage(entry({ isOwn: true, photo }), ctx()).photo?.alt).toBe('Your photo');
    expect(presentMessage(entry({ photo }), ctx()).photo?.alt).toBe('Photo from Dana Okafor');
    const shared = presentMessage(
      entry({ body: null, shared: { type: 'user', user: USER } }, { sharedHref: '/u/carol.wynn' }),
      ctx(),
    ).shared as ReactElement<Record<string, unknown>>; // the presenter's own element
    expect(shared.props).toMatchObject({
      kind: 'user',
      title: 'Carol Wynn',
      href: '/u/carol.wynn',
      testID: 'messages.shared',
    });
  });

  it('links follow linksAllowed', () => {
    const linked = entry({ body: 'See https://example.test/a for more.' });
    expect(presentMessage(linked, ctx({ linksAllowed: true })).linksClickable).toBe(true);
    expect(presentMessage(linked, ctx({ linksAllowed: false })).linksClickable).toBe(false);
  });

  it('menu only with remove or report', () => {
    const onOpenMenu = vi.fn();
    expect(presentMessage(entry(), ctx({ onOpenMenu })).onOpenMenu).toBeUndefined();
    const reportable = presentMessage(entry({}, { onReport: noop }), ctx({ onOpenMenu }));
    reportable.onOpenMenu?.();
    expect(onOpenMenu).toHaveBeenCalledTimes(1);
    expect(onOpenMenu).toHaveBeenLastCalledWith(ID);
    const removable = presentMessage(
      entry({ isOwn: true }, { onRemove: noop }),
      ctx({ onOpenMenu }),
    );
    expect(removable.onOpenMenu).toBeDefined();
  });

  it('no copy item ever', () => {
    // A way to copy alone opens no menu, and nothing of the bubble carries it.
    const props = presentMessage(entry({}, { onCopy: noop }), ctx());
    expect(props.onOpenMenu).toBeUndefined();
    expect(Object.keys(props).some((name) => /copy/i.test(name))).toBe(false);
  });

  it('the buttons of a failed and of a hidden message', () => {
    const onRetry = vi.fn();
    const onDiscard = vi.fn();
    const failed = presentMessage(
      entry({ isOwn: true }, { local: 'failed', onRetry, onDiscard }),
      ctx(),
    );
    expect(failed.onRetry).toBe(onRetry);
    expect(failed.onDiscard).toBe(onDiscard);
    expect(failed.onBlock).toBeUndefined();

    const onReveal = vi.fn();
    const onReport = vi.fn();
    const onBlock = vi.fn();
    const hidden = presentMessage(
      entry({ collapsed: true }, { onReveal, onReport }),
      ctx({ onBlock }),
    );
    expect(hidden.onReveal).toBe(onReveal);
    expect(hidden.onReport).toBe(onReport);
    expect(hidden.onBlock).toBe(onBlock);
    // A message in plain view offers no block of its own.
    expect(presentMessage(entry({}, { onReport }), ctx({ onBlock })).onBlock).toBeUndefined();
    // A handler the view-model does not give is no prop at all.
    expect('onRetry' in presentMessage(entry(), ctx())).toBe(false);
  });

  it('label', () => {
    expect(presentMessage(entry({ isOwn: true }), ctx()).accessibilityLabel).toBe(
      `You, ${TIME}: A fixture line.`,
    );
    expect(presentMessage(entry(), ctx()).accessibilityLabel).toBe(
      `Dana Okafor, ${TIME}: A fixture line.`,
    );
    // The time is the device zone's.
    expect(presentMessage(entry(), ctx({ zone: 'UTC' })).accessibilityLabel).toBe(
      `Dana Okafor, ${formatInstant(AT, 'UTC', 'en', 'time')}: A fixture line.`,
    );
    expect(
      presentMessage(entry({ isOwn: true }, { local: 'pending' }), ctx()).accessibilityLabel,
    ).toBe(`You, ${TIME}: A fixture line. Sending`);
    expect(
      presentMessage(entry({ isOwn: true }, { local: 'failed', failureCode: null }), ctx())
        .accessibilityLabel,
    ).toBe(`You, ${TIME}: A fixture line. Not sent.`);
    // A photo without text says "Photo".
    expect(
      presentMessage(entry({ body: null, photo: { thumb: PHOTO, full: PHOTO } }), ctx())
        .accessibilityLabel,
    ).toBe(`Dana Okafor, ${TIME}: Photo`);
    expect(
      presentMessage(entry({ isOwn: true, body: null, status: 'processing' }), ctx())
        .accessibilityLabel,
    ).toBe(`You, ${TIME}: Photo`);
    // A shared item is named by its card, or by the sentence that it is gone.
    expect(
      presentMessage(entry({ body: null, shared: { type: 'user', user: USER } }), ctx())
        .accessibilityLabel,
    ).toBe(`Dana Okafor, ${TIME}: Carol Wynn`);
    expect(
      presentMessage(entry({ body: null, shared: { type: 'post', post: null } }), ctx())
        .accessibilityLabel,
    ).toBe(`Dana Okafor, ${TIME}: No longer available.`);
    // A hidden, a removed and a blocked message are named by their sentence.
    expect(presentMessage(entry({ collapsed: true }), ctx()).accessibilityLabel).toBe(
      `Dana Okafor, ${TIME}: Hidden message`,
    );
    expect(presentMessage(entry({ removed: true }), ctx()).accessibilityLabel).toBe(
      `Dana Okafor, ${TIME}: Message removed`,
    );
    expect(
      presentMessage(entry({ isOwn: true, status: 'blocked' }), ctx()).accessibilityLabel,
    ).toBe(`You, ${TIME}: This photo could not be sent.`);
  });
});
