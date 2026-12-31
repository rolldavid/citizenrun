import { createI18n, formatInstant } from '@citizenrun/shared';
import type { MessageView, TFunction } from '@citizenrun/shared';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import type { FileProblem } from '@/lib/private-files';
import { fixtureUser } from '@/lib/view-models/__fixtures__/social';
import { SharedItemCard } from '@/ui/components/shared-item-card';

import { AGENDA, HALL, WALK } from '../view-models/__fixtures__/attachments';
import type { ThreadMessage } from '../view-models/thread.types';

import { bubbleState, failedText, presentMessage } from './present-message';
import type { BubbleCtx } from './present-message';

// The parts a card is drawn with load modules only a page or a phone can, and this project has
// neither; the presenter only names them.
vi.mock('@/ui/components/flag', () => ({ Flag: (): null => null }));
vi.mock('@/ui/components/text', () => ({ Text: (): null => null }));
vi.mock('@/ui/components/office-tile', () => ({ OfficeTile: (): null => null }));
vi.mock('@/ui/components/avatar', () => ({ Avatar: (): null => null }));
vi.mock('@/ui/components/icon', () => ({ Icon: (): null => null }));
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
    localAttachment: null,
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
    onSaveFile: () => Promise.resolve(),
    drawAttachment: () => createElement('i'),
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
    expect(failedText(null, null, t)).toBe('Not sent.');
    expect(failedText('awaiting_reply', null, t)).toBe(
      'Not sent. Wait for a reply before sending more messages.',
    );
    // The device's clock is the thing to check.
    expect(failedText('id_out_of_window', null, t)).toBe(
      "Not sent. That couldn't be sent. Check your device's date and time, then try again.",
    );
    // A taken id says nothing a person can act on.
    expect(failedText('id_conflict', null, t)).toBe('Not sent. Something went wrong. Try again.');
    // What was uploaded is used up: it is chosen anew.
    expect(failedText('upload_invalid', 'file', t)).toBe(
      'Not sent. Choose it once more to send it.',
    );
    expect(failedText('upload_too_large', 'file', t)).toBe(
      'Not sent. This file is too large. Files can be up to 25 MB.',
    );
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
      'This photo did not pass our check, so your message was not sent.',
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
    // A photo says whose it is, and then the words that go with it.
    expect(
      presentMessage(entry({ body: null, photo: { thumb: PHOTO, full: PHOTO } }), ctx())
        .accessibilityLabel,
    ).toBe(`Photo from Dana Okafor, ${TIME}`);
    expect(
      presentMessage(entry({ photo: { thumb: PHOTO, full: PHOTO } }), ctx()).accessibilityLabel,
    ).toBe(`Photo from Dana Okafor, ${TIME}. A fixture line.`);
    const processing = { isOwn: true, body: null, status: 'processing' } as const;
    expect(
      presentMessage(entry({ ...processing, attachment: { ...WALK, state: 'processing' } }), ctx())
        .accessibilityLabel,
    ).toBe(`Your video, 0:32, ${TIME}`);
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
    ).toBe(`You, ${TIME}: This photo did not pass our check, so your message was not sent.`);
  });

  describe('the file of a private message', () => {
    const held = (attachment: typeof AGENDA, file: ThreadMessage['file'], more = {}) =>
      presentMessage(
        entry({ body: null, attachment }, { ...(file === undefined ? {} : { file }), ...more }),
        ctx({ links: LINKS }),
      );
    const LINKS = { [`${HALL.id}:full`]: 'blob:hall' };

    it('is a photo that stays private', () => {
      const { photo, attachment, statusText } = held(HALL, undefined);
      expect(photo).toMatchObject({ url: 'blob:hall', isPrivate: true });
      expect([attachment, statusText]).toEqual([null, null]);
    });

    it.each([
      [{ state: 'waiting' }, AGENDA, 'Waiting to send'],
      [{ state: 'preparing', share: 0.2 }, AGENDA, 'Getting ready, 20%'],
      [{ state: 'sending', share: 0.64 }, AGENDA, 'Uploading, 64%'],
      [{ state: 'opening', share: 0.4 }, WALK, 'Loading, 40%'],
      [{ state: 'opening', share: 7 }, AGENDA, 'Loading, 100%'],
      [{ state: 'opening', share: 0.4 }, HALL, null],
      [{ state: 'gone' }, AGENDA, 'This file is no longer available.'],
      [{ state: 'damaged' }, AGENDA, "This file can't be opened."],
      [{ state: 'unreached' }, AGENDA, 'Not loaded.'],
    ] as const)('says how it stands (%j)', (file, attachment, words) => {
      expect(held(attachment, file).statusText).toBe(words);
    });

    it('says why it did not leave', () => {
      const why = (problem: FileProblem) =>
        held(AGENDA, { state: 'failed', problem }, { local: 'failed' }).statusText;
      expect(why('too_large')).toMatch(/^Not sent\. .*25 MB/);
      expect(why('daily_limit')).toMatch(/today's limit/);
      expect(why('paused')).toMatch(/Uploads are paused/);
    });

    it('is cancelled on its way, and discarded once it failed', () => {
      const onDiscard = noop;
      const sending = held(AGENDA, { state: 'sending', share: 0 }, { local: 'pending', onDiscard });
      expect(sending.discardLabel).toBe('Cancel');
      const failed = held(
        AGENDA,
        { state: 'failed', problem: 'paused' },
        { local: 'failed', onDiscard },
      );
      expect(failed.discardLabel).toBeUndefined();
    });

    it('leaves the name of a file that is gone, and nothing of a picture', () => {
      const file = held(AGENDA, { state: 'gone' });
      expect(file.attachment).not.toBeNull();
      expect(file.inside ?? []).toEqual([]);
      const picture = held(HALL, { state: 'gone' });
      expect([picture.photo, picture.attachment]).toEqual([null, null]);
    });
  });

  it('a video and a file are drawn by the thread, named, and offered to a screen reader', () => {
    const drawn = vi.fn(() => createElement('i'));
    const onSaveFile = vi.fn(() => Promise.resolve());
    const context = ctx({ drawAttachment: drawn, onSaveFile });
    const clip = presentMessage(entry({ body: null, attachment: WALK }), context);
    expect(clip.accessibilityLabel).toBe(`Video, 0:32, from Dana Okafor, ${TIME}`);
    expect(clip.attachmentShape?.aspectRatio).toBe(720 / 1280);
    expect(clip.inside?.map(({ label }) => label)).toEqual(['Play video']);
    const file = presentMessage(entry({ body: null, attachment: AGENDA }), context);
    expect(file.accessibilityLabel).toBe(`Dana Okafor, ${TIME}: Meeting agenda.pdf, PDF, 184 KB`);
    expect(file.attachmentShape).toBeNull();
    file.inside?.[0]?.run();
    expect(onSaveFile).toHaveBeenCalledWith(AGENDA);
    expect(drawn).toHaveBeenCalledTimes(2);
    // Hidden, nothing of them is drawn or named.
    const hidden = presentMessage(entry({ attachment: AGENDA, collapsed: true }), context);
    expect(hidden.attachment).toBeNull();
    expect(hidden.inside).toEqual([]);
    expect(hidden.accessibilityLabel).toBe(`Dana Okafor, ${TIME}: Hidden message`);
  });

  it('what this device holds is drawn whole while the server looks at it', () => {
    const own = { isOwn: true, status: 'processing' } as const;
    expect(bubbleState(entry({ ...own, attachment: AGENDA }))).toBe('pending');
    expect(bubbleState(entry({ ...own, attachment: WALK }))).toBe('processing');
    const localAttachment = {
      kind: 'video',
      name: null,
      contentType: 'video/mp4',
      uri: 'blob:fixture',
      size: 1,
      width: 720,
      height: 1280,
      durationMs: 32_000,
    } as const;
    expect(bubbleState(entry({ ...own, attachment: WALK }, { localAttachment }))).toBe('pending');
  });

  it('one that did not pass the check says so, and can be taken away', () => {
    const onRemove = vi.fn();
    const blocked = presentMessage(
      entry({ isOwn: true, status: 'blocked', attachment: AGENDA }, { onRemove }),
      ctx(),
    );
    expect(blocked.statusText).toBe(
      'This file did not pass our check, so your message was not sent. Files with a password, macros or links to other files are not accepted.',
    );
    blocked.onDiscard?.();
    expect(onRemove).toHaveBeenCalledTimes(1);
  });
});
