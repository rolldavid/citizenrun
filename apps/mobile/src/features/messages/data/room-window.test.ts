import { describe, expect, it } from 'vitest';

import type { RoomChanges, RoomMessageView, RoomMessagesPage } from './chat-types';
import {
  WINDOW_MOST,
  keptOf,
  oldestOf,
  windowOf,
  withChanges,
  withNewer,
  withOlder,
  withRemoved,
  withSent,
} from './room-window';
import type { RoomWindow } from './room-window';

function message(position: number | null, more: Partial<RoomMessageView> = {}): RoomMessageView {
  return {
    id: `m${String(position)}`,
    position,
    sendKey: null,
    author: null,
    own: false,
    sentAt: '2026-12-29T10:00:00.000Z',
    status: position === null ? 'processing' : 'sent',
    body: `text ${String(position)}`,
    replyTo: null,
    attachment: null,
    shared: null,
    canRemove: false,
    ...more,
  };
}

function range(from: number, to: number): RoomMessageView[] {
  return Array.from({ length: to - from + 1 }, (_, at) => message(from + at));
}

function page(from: number, to: number, more: Partial<RoomMessagesPage> = {}): RoomMessagesPage {
  return {
    messages: range(from, to),
    pending: [],
    hasBefore: true,
    hasAfter: false,
    before: from,
    after: null,
    revision: 100,
    ...more,
  };
}

function changes(changed: RoomMessageView[], more: Partial<RoomChanges> = {}): RoomChanges {
  return { changed, removedIds: [], revision: 101, more: false, reset: false, ...more };
}

const places = (window: RoomWindow) => window.messages.map(({ position }) => position);
const AT_END = { atEnd: true };
const UP = { atEnd: false };

describe('a room read in both directions', () => {
  it('puts older and newer pages at their ends, each message once', () => {
    let window = windowOf(page(50, 60, { hasAfter: true }));
    window = withOlder(window, page(45, 50, { hasBefore: false }));
    expect(places(window)).toEqual([
      45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60,
    ]);
    expect(window.hasBefore).toBe(false);
    window = withNewer(window, page(60, 62, { hasAfter: false }));
    expect(places(window).slice(-3)).toEqual([60, 61, 62]);
    expect(window.hasAfter).toBe(false);
  });

  it('holds no more than it may, and lets go at the end the reader is not at', () => {
    const full = windowOf(page(1000, 999 + WINDOW_MOST));
    const older = withOlder(full, page(950, 999));
    // A page less than the most.
    expect(older.messages).toHaveLength(WINDOW_MOST - 50);
    expect(places(older)[0]).toBe(950);
    expect(older.hasAfter).toBe(true);
    const newer = withNewer(
      { ...full, hasBefore: false },
      page(1000 + WINDOW_MOST, 1049 + WINDOW_MOST),
    );
    expect(newer.messages).toHaveLength(WINDOW_MOST - 50);
    expect(places(newer).at(-1)).toBe(1049 + WINDOW_MOST);
    expect(newer.hasBefore).toBe(true);
  });

  it('holds another number of messages after each page, so that the list keeps the reader in place', () => {
    let window = windowOf(page(1, 50, { hasAfter: true }));
    const counts = [window.messages.length];
    for (let from = 51; from < 1_500; from += 50) {
      window = withNewer(window, page(from, from + 49, { hasAfter: true }));
      counts.push(window.messages.length);
    }
    expect(Math.max(...counts)).toBeLessThanOrEqual(WINDOW_MOST);
    expect(counts.filter((count, at) => count === counts[at - 1])).toEqual([]);
    // Up again, and one by one at the end.
    for (let before = oldestOf(window) ?? 0; before > 50; before = oldestOf(window) ?? 0) {
      const last = window.messages.length;
      window = withOlder(window, page(before - 50, before - 1, { hasBefore: true }));
      expect(window.messages.length).not.toBe(last);
    }
    let end = windowOf(page(1, WINDOW_MOST));
    for (let at = WINDOW_MOST + 1; at < WINDOW_MOST + 60; at += 1) {
      const last = end.messages.length;
      end = withChanges(end, changes([message(at)]), AT_END);
      expect(end.messages.length).not.toBe(last);
      expect(places(end).at(-1)).toBe(at);
    }
  });

  it('keeps the revision it knows while pages arrive', () => {
    const window = withOlder(windowOf(page(50, 60)), page(40, 49, { revision: 140 }));
    expect(window.revision).toBe(100);
  });
});

describe('what has changed in a room', () => {
  it('adds what is new at the end, in the order of the places', () => {
    const next = withChanges(windowOf(page(1, 3)), changes([message(5), message(4)]), AT_END);
    expect(places(next)).toEqual([1, 2, 3, 4, 5]);
    expect(next.revision).toBe(101);
  });

  it('changes a message where it stands, and leaves the others the same', () => {
    const before = windowOf(page(1, 3));
    const next = withChanges(before, changes([message(2, { body: 'new' })]), AT_END);
    expect(next.messages[1]?.body).toBe('new');
    expect(next.messages[0]).toBe(before.messages[0]);
  });

  it('leaves out what lies in a part that is not read', () => {
    const window = windowOf(page(10, 12, { hasAfter: true }));
    const next = withChanges(window, changes([message(4), message(20)]), UP);
    expect(places(next)).toEqual([10, 11, 12]);
  });

  it('puts a message that was let through between the others', () => {
    const window = { ...windowOf(page(1, 3)), messages: [message(1), message(3)] };
    expect(places(withChanges(window, changes([message(2)]), AT_END))).toEqual([1, 2, 3]);
  });

  it('gives one of its own its place, once', () => {
    const waiting = message(null, { id: 'own', own: true });
    const window = windowOf(page(1, 3, { pending: [waiting] }));
    const next = withChanges(window, changes([message(4, { id: 'own', own: true })]), AT_END);
    expect(next.pending).toEqual([]);
    expect(places(next)).toEqual([1, 2, 3, 4]);
  });

  it('takes away what may not be seen, also where an answer quotes it', () => {
    const quoting = message(3, {
      replyTo: { messageId: 'm1', position: 1, author: null, text: 'text 1', attachment: null },
    });
    const window = { ...windowOf(page(1, 3)), messages: [message(1), message(2), quoting] };
    const next = withChanges(window, changes([], { removedIds: ['m1'] }), AT_END);
    expect(places(next)).toEqual([2, 3]);
    expect(next.messages[1]?.replyTo).toEqual({
      messageId: 'm1',
      position: null,
      author: null,
      text: null,
      attachment: null,
    });
    const deleted = withChanges(
      window,
      changes([message(1, { status: 'removed', body: null })]),
      AT_END,
    );
    expect(places(deleted)).toEqual([1, 2, 3]);
    expect(deleted.messages[2]?.replyTo?.text).toBeNull();
  });

  it('knows what came while it was open from what was only read', () => {
    const start = windowOf(page(50, 60, { hasAfter: false }));
    expect(withOlder(start, page(45, 49)).arrived).toEqual([]);
    const next = withChanges(start, changes([message(60, { body: 'other' }), message(61)]), AT_END);
    expect(next.arrived).toEqual(['m61']);
    expect(withSent(next, message(62)).arrived).toEqual(['m61', 'm62']);
    // On the next visit nothing of it is new.
    expect(keptOf(next, 60)?.arrived).toEqual([]);
  });

  it('is not taken back by an answer that comes late', () => {
    const window = windowOf(page(1, 3));
    const late = changes([message(2, { body: 'old' })], { revision: 99 });
    expect(withChanges(window, late, AT_END)).toBe(window);
  });

  it('never takes away what the reader has before them', () => {
    const full = windowOf(page(1, WINDOW_MOST));
    const next = withChanges(full, changes([message(WINDOW_MOST + 1)]), UP);
    expect(places(next)[0]).toBe(1);
    expect(next.messages).toHaveLength(WINDOW_MOST);
    expect(next.hasAfter).toBe(true);
    const end = withChanges(full, changes([message(WINDOW_MOST + 1)]), AT_END);
    expect(places(end)[0]).toBe(WINDOW_MOST + 2 - (WINDOW_MOST - 50));
    expect(end.hasBefore).toBe(true);
  });
});

describe('one’s own messages', () => {
  it('stands at the end as soon as it is answered, and those of others go before it', () => {
    const sent = withSent(windowOf(page(1, 3)), message(6, { own: true }));
    expect(places(sent)).toEqual([1, 2, 3, 6]);
    expect(sent.revision).toBe(100);
    const next = withChanges(sent, changes([message(4), message(5), message(6)]), AT_END);
    expect(places(next)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('leaves a place with nothing in it when it is taken back', () => {
    const next = withRemoved(windowOf(page(1, 3)), 'm2');
    expect(next.messages[1]).toMatchObject({ status: 'removed', body: null, position: 2 });
  });
});

describe('what is kept of a room that is left', () => {
  it('is its end, and nothing where the reader was far from it', () => {
    expect(places(keptOf(windowOf(page(1, 80)), 50) as RoomWindow)).toHaveLength(50);
    expect(keptOf(windowOf(page(1, 80)), 50)?.hasBefore).toBe(true);
    expect(keptOf(windowOf(page(1, 80, { hasAfter: true })), 50)).toBeNull();
  });
});
