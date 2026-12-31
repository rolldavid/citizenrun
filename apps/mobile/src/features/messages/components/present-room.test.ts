import type { TFunction } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';

import { fixtureUser } from '@/lib/view-models/__fixtures__/social';

import { AGENDA } from '../view-models/__fixtures__/attachments';
import type { RoomEntry, RoomMessageView } from '../view-models/room.types';

import {
  messageWords,
  presentRoomHead,
  presentRoomMessage,
  quoteText,
  roomRows,
} from './present-room';
import type { RoomBubbleCtx } from './present-room';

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

/** A stand-in for the translate function: the key's last part, then its values. */
const t: TFunction = (key, vars) =>
  [key.split(/[.:]/).at(-1), ...Object.values(vars ?? {})].join('|');

const LEE = fixtureUser({ id: 'lee', handle: 'test_lee', name: 'Lee Fixture' });
const MORGAN = fixtureUser({ id: 'morgan', handle: 'morgan.vale', name: null });
const NOW = new Date('2026-11-16T17:00:00.000Z');
const STAMPS = { t, locale: 'en', now: NOW, zone: 'America/New_York' };

function entry(
  position: number | null,
  minute: number,
  more: Partial<RoomMessageView> = {},
  fields: Partial<RoomEntry> = {},
): RoomEntry {
  const id = `m${String(position ?? 0)}-${String(minute)}`;
  return {
    key: id,
    message: {
      id,
      position,
      sendKey: null,
      author: LEE,
      own: false,
      sentAt: new Date(Date.parse('2026-11-16T15:00:00.000Z') + minute * 60_000).toISOString(),
      status: 'sent',
      body: 'words',
      replyTo: null,
      attachment: null,
      shared: null,
      canRemove: false,
      ...more,
    },
    local: null,
    localAttachment: null,
    enter: null,
    ...fields,
  };
}

const shape = (entries: RoomEntry[], newFrom: number | null = null, hasOlder = false) =>
  roomRows(entries, newFrom, STAMPS, hasOlder).map((row) =>
    row.kind === 'bubble' ? `${row.showsAuthor ? 'named ' : ''}${row.key}` : row.kind,
  );

describe('the lines of a room', () => {
  it('names a person once for what they write in a row, and again after somebody else or a time', () => {
    expect(
      shape([
        entry(1, 0),
        entry(2, 1),
        entry(3, 2, { author: MORGAN }),
        entry(4, 3),
        entry(5, 4, { own: true }),
        entry(6, 5),
        entry(7, 40),
      ]),
    ).toEqual([
      'stamp',
      'named m1-0',
      'm2-1',
      'named m3-2',
      'named m4-3',
      'm5-4',
      'named m6-5',
      'stamp',
      'named m7-40',
    ]);
  });

  it('does not draw the oldest one held while older ones are to come, so that nothing over it changes', () => {
    const held = [entry(41, 0), entry(42, 1), entry(43, 2, { author: MORGAN })];
    expect(shape(held, null, true)).toEqual(['m42-1', 'named m43-2']);
    // The page before it arrives: what was in view is drawn as it was.
    const all = [entry(39, -2), entry(40, -1), ...held];
    expect(shape(all, null, true).slice(-2)).toEqual(['m42-1', 'named m43-2']);
    // One alone is drawn, and so is the first that is new.
    expect(shape([entry(41, 0)], null, true)).toEqual(['stamp', 'named m41-0']);
    expect(shape(held, 40, true).slice(0, 3)).toEqual(['stamp', 'new', 'named m41-0']);
  });

  it('draws one line over the first new message of somebody else', () => {
    expect(shape([entry(1, 0), entry(2, 1, { own: true }), entry(3, 2), entry(4, 3)], 1)).toEqual([
      'stamp',
      'named m1-0',
      'm2-1',
      'new',
      'named m3-2',
      'm4-3',
    ]);
    expect(shape([entry(1, 0)], 1)).toEqual(['stamp', 'named m1-0']);
  });

  it('names nobody over a message that is gone, and everybody anew after it', () => {
    expect(
      shape([entry(1, 0), entry(2, 1, { status: 'removed', author: null }), entry(3, 2)]),
    ).toEqual(['stamp', 'named m1-0', 'm2-1', 'named m3-2']);
  });
});

function context(more: Partial<RoomBubbleCtx> = {}): RoomBubbleCtx {
  return {
    t,
    locale: 'en',
    now: NOW,
    zone: 'America/New_York',
    linksAllowed: true,
    links: {},
    onOpenMenu: vi.fn(),
    onOpenAuthor: vi.fn(),
    onQuote: vi.fn(),
    onRetry: vi.fn(),
    onDiscard: vi.fn(),
    onRemove: vi.fn(),
    onBrokenLink: vi.fn(),
    onSaveFile: vi.fn(() => Promise.resolve()),
    drawAttachment: vi.fn(),
    ...more,
  };
}

describe('one message of a room', () => {
  it('names its author with the way to the profile, and nobody twice', () => {
    expect(presentRoomMessage(entry(1, 0), true, context()).author).toEqual({
      name: 'Lee Fixture',
      href: '/u/test_lee',
    });
    expect(presentRoomMessage(entry(1, 0), false, context()).author).toBeNull();
    expect(presentRoomMessage(entry(1, 0, { author: MORGAN }), true, context()).author?.name).toBe(
      '@morgan.vale',
    );
    expect(presentRoomMessage(entry(1, 0, { author: null }), true, context()).author).toEqual({
      name: 'gone',
      href: null,
    });
  });

  it('shows what it answers, and leads there only where it can be seen', () => {
    const onQuote = vi.fn();
    const reply = {
      messageId: 'x',
      position: 4,
      author: LEE,
      text: 'Is it at seven?',
      attachment: null,
    };
    const seen = presentRoomMessage(entry(9, 0, { replyTo: reply }), true, context({ onQuote }));
    expect(seen.quote).toMatchObject({ author: 'Lee Fixture', text: 'Is it at seven?' });
    seen.quote?.onPress?.();
    expect(onQuote).toHaveBeenCalledWith(reply);
    const gone = { messageId: 'x', position: null, author: null, text: null, attachment: null };
    const unseen = presentRoomMessage(entry(9, 0, { replyTo: gone }), true, context());
    expect(unseen.quote).toEqual({ author: null, text: 'quoteGone', onPress: null });
    expect(quoteText({ ...reply, text: null }, t)).toBe('quoteWordless');
    expect(quoteText({ ...reply, text: null, attachment: 'video' }, t)).toBe('video');
  });

  it('says nothing of a message that is gone and offers nothing on it', () => {
    const gone = presentRoomMessage(
      entry(1, 0, { status: 'removed', author: null, body: null }),
      false,
      context(),
    );
    expect(gone).toMatchObject({ state: 'removed', text: null, statusText: 'removed' });
    expect(gone.onOpenMenu).toBeUndefined();
  });

  it('says of one of ones own that it waits for review, was not sent, or is on its way', () => {
    const held = presentRoomMessage(
      entry(null, 0, { own: true, status: 'held' }),
      false,
      context(),
    );
    expect(held).toMatchObject({ state: 'sent', statusText: 'held', text: 'words' });
    const failed = presentRoomMessage(
      entry(
        null,
        0,
        { own: true },
        { local: { status: 'failed', errorCode: null, isReplyRefused: false } },
      ),
      false,
      context(),
    );
    expect(failed).toMatchObject({ state: 'failed', statusText: 'failed' });
    expect(failed.onRetry).toBeDefined();
    // Its words can still be copied.
    expect(failed.onOpenMenu).toBeDefined();
    const refused = presentRoomMessage(
      entry(
        null,
        0,
        { own: true },
        { local: { status: 'failed', errorCode: 'invalid_request', isReplyRefused: true } },
      ),
      false,
      context(),
    );
    expect(refused.statusText).toBe('replyRefused');
    const pending = presentRoomMessage(
      entry(
        null,
        0,
        { own: true },
        { local: { status: 'pending', errorCode: null, isReplyRefused: false } },
      ),
      false,
      context(),
    );
    expect(pending.accessibilityLabel).toMatch(/sending$/);
    expect(pending.onOpenMenu).toBeUndefined();
  });

  it('is read aloud with whom it answers, and with nobody where it is gone', () => {
    const reply = {
      messageId: 'x',
      position: 4,
      author: MORGAN,
      text: 'Is it at seven?',
      attachment: null,
    };
    const label = (message: Partial<RoomMessageView>): string =>
      presentRoomMessage(entry(9, 0, message), true, context()).accessibilityLabel;
    expect(label({ replyTo: reply })).toBe(
      'labelTheirs|Lee Fixture|10:00 AM|answers|@morgan.vale words',
    );
    expect(
      label({ replyTo: { ...reply, position: null, author: null, text: null, attachment: null } }),
    ).toBe('labelTheirs|Lee Fixture|10:00 AM|answersGone words');
    expect(label({ status: 'removed', author: null, body: null })).toBe(
      'labelRemoved|10:00 AM|removed',
    );
  });

  it('hands a screen reader its author and what it answers, where they lead somewhere', () => {
    const onQuote = vi.fn();
    const onOpenAuthor = vi.fn();
    const reply = {
      messageId: 'x',
      position: 4,
      author: MORGAN,
      text: 'Is it at seven?',
      attachment: null,
    };
    const inside = (message: Partial<RoomMessageView>, showsAuthor = true) =>
      presentRoomMessage(entry(9, 0, message), showsAuthor, context({ onQuote, onOpenAuthor }))
        .inside ?? [];
    const all = inside({ replyTo: reply });
    expect(all.map(({ name }) => name)).toEqual(['quote', 'author']);
    for (const { run } of all) run();
    expect(onQuote).toHaveBeenCalledWith(reply);
    expect(onOpenAuthor).toHaveBeenCalledWith(LEE);
    expect(inside({}, false)).toEqual([]);
    expect(inside({ author: null })).toEqual([]);
  });

  it('draws a photo by the address that was given for it', () => {
    const attachment = {
      id: 'photo',
      kind: 'photo',
      state: 'ready',
      name: null,
      contentType: 'image/webp',
      sizeBytes: 1,
      width: 4,
      height: 3,
      durationMs: null,
      blurhash: null,
    } as const;
    const message = entry(1, 0, { body: null, attachment });
    expect(presentRoomMessage(message, true, context()).photo).toMatchObject({ url: '' });
    expect(
      presentRoomMessage(message, true, context({ links: { 'photo:full': 'https://a.test/1' } }))
        .photo,
    ).toMatchObject({
      key: 'photo',
      url: 'https://a.test/1',
      width: 4,
      height: 3,
      // It belongs to the people of the room: nothing of it stays on the device.
      isPrivate: true,
    });
    const onBrokenLink = vi.fn();
    presentRoomMessage(message, true, context({ onBrokenLink })).photo?.onBroken?.();
    expect(onBrokenLink).toHaveBeenCalledWith({ attachmentId: 'photo', variant: 'full' });
    // The device that sent it draws its own.
    const localAttachment = {
      kind: 'photo',
      name: null,
      contentType: 'image/jpeg',
      uri: 'blob:own',
      size: 1,
      width: 4,
      height: 3,
      durationMs: null,
    } as const;
    expect(presentRoomMessage({ ...message, localAttachment }, true, context()).photo?.url).toBe(
      'blob:own',
    );
    expect(messageWords(message.message, t)).toBe('photo');
  });
});

describe("one's own that did not pass the check", () => {
  it('says why and is taken away with one press', () => {
    const onRemove = vi.fn();
    const attachment = { ...AGENDA, state: 'blocked' } as const;
    const message = entry(null, 0, { own: true, status: 'blocked', canRemove: true, attachment });
    const blocked = presentRoomMessage(message, false, context({ onRemove }));
    expect(blocked).toMatchObject({ state: 'blocked', statusText: 'fileBlocked', text: null });
    blocked.onDiscard?.();
    expect(onRemove).toHaveBeenCalledWith(message.message.id);
  });
});

describe('what a room is about', () => {
  it('is an office, a person or a group, each with its own picture and words', () => {
    const subject = {
      id: 'x',
      slug: 'x',
      name: 'School Board',
      place: 'Cedar Bend',
      officeTypeId: 'school-board',
      photo: null,
      photoCredit: null,
      standing: 'current',
    } as const;
    expect(presentRoomHead({ subject: { ...subject, kind: 'office' } }, t)).toEqual({
      picture: { kind: 'office', illustration: expect.any(String) as string },
      title: 'School Board',
      detail: 'detail|discussion|Cedar Bend',
    });
    expect(
      presentRoomHead({ subject: { ...subject, kind: 'person', place: null } }, t),
    ).toMatchObject({ picture: { kind: 'person', name: 'School Board' }, detail: 'discussion' });
    expect(presentRoomHead({ title: 'Neighbors', subject: null }, t)).toEqual({
      picture: { kind: 'group', name: 'Neighbors' },
      title: 'Neighbors',
      detail: 'group',
    });
  });
});
