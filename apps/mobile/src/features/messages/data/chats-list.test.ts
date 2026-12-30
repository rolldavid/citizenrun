import { describe, expect, it } from 'vitest';

import type { ChatThread, ChatsPage } from './chat-types';
import {
  firstPage,
  onlyKind,
  withHead,
  withNewest,
  withTail,
  withThread,
  without,
} from './chats-list';

const at = (minute: number): string => `2026-12-29T10:${String(minute).padStart(2, '0')}:00.000Z`;

function thread(id: string, minute: number, changed: Partial<ChatThread> = {}): ChatThread {
  return {
    kind: 'discussion',
    id,
    title: id,
    subtitle: null,
    photo: null,
    activityAt: at(minute),
    preview: null,
    unread: false,
    muted: false,
    subject: null,
    personId: null,
    ...changed,
  };
}

function page(threads: ChatThread[], changed: Partial<ChatsPage> = {}): ChatsPage {
  return {
    threads,
    nextCursor: null,
    asOf: at(59),
    headChanged: false,
    joinsOpen: true,
    addedByFollowsAt: null,
    refreshSeconds: 30,
    ...changed,
  };
}

const ids = (list: { threads: readonly ChatThread[] }): string[] =>
  list.threads.map(({ id }) => id);

describe('whether rooms let anybody in', () => {
  it('is as the first page said last', () => {
    const closed = withHead(undefined, page([], { joinsOpen: false }));
    expect(closed.joinsOpen).toBe(false);
    expect(withHead(closed, page([])).joinsOpen).toBe(true);
  });
});

describe('the list of chats', () => {
  it('puts the next page under the last, once', () => {
    const first = firstPage(page([thread('a', 9), thread('b', 8)], { nextCursor: 'one' }));
    const both = withTail(
      first,
      page([thread('b', 8), thread('c', 7)], { nextCursor: 'two' }),
      'one',
    );
    expect([ids(both), both.nextCursor]).toEqual([['a', 'b', 'c'], 'two']);
    // A page asked for before the list was read anew belongs to no end of it.
    expect(withTail(both, page([thread('z', 1)]), 'one')).toBe(both);
  });

  it('a new head takes its own range, and what was read below it stays', () => {
    const first = firstPage(
      page([thread('a', 9), thread('b', 8)], { nextCursor: 'one', asOf: at(10) }),
    );
    const list = withTail(
      first,
      page([thread('c', 7), thread('d', 6)], { nextCursor: 'two', asOf: at(10) }),
      'one',
    );
    // 'c' was written in, 'a' was left elsewhere.
    const next = withHead(
      list,
      page([thread('c', 11), thread('b', 8)], { nextCursor: 'new', asOf: at(12) }),
    );
    expect([ids(next), next.nextCursor, next.asOf]).toEqual([['c', 'b', 'd'], 'two', at(12)]);
  });

  it('says nothing of a range it has not read: the older rows go when the head may not reach them', () => {
    const list = firstPage(
      page([thread('a', 9), thread('b', 8)], { nextCursor: 'one', asOf: at(10) }),
    );
    const next = withHead(
      list,
      page([thread('x', 20), thread('y', 19)], { nextCursor: 'new', asOf: at(21) }),
    );
    expect([ids(next), next.nextCursor]).toEqual([['x', 'y'], 'new']);
  });

  it('a head that is all there is takes the place of everything', () => {
    const list = firstPage(page([thread('a', 9), thread('b', 8)], { nextCursor: 'one' }));
    const next = withHead(list, page([thread('b', 8)]));
    expect([ids(next), next.nextCursor]).toEqual([['b'], null]);
    expect(ids(withHead(undefined, page([thread('b', 8)])))).toEqual(['b']);
  });

  it('keeps the read rows of the very time a head ends at, in the order they were read', () => {
    // The server puts direct messages first, then groups, then discussions.
    const direct = thread('x', 5, { kind: 'dm' });
    const group = thread('y', 5, { kind: 'group' });
    const discussion = thread('c', 5);
    const list = firstPage(
      page([direct, group, discussion, thread('d', 4)], { nextCursor: 'one', asOf: at(10) }),
    );
    for (const head of [
      [thread('n', 11), direct],
      [thread('n', 11), direct, group],
    ]) {
      const next = withHead(list, page(head, { nextCursor: 'new', asOf: at(12) }));
      expect([ids(next), next.nextCursor]).toEqual([['n', 'x', 'y', 'c', 'd'], 'one']);
    }
  });

  it('changes and takes out one row, and tells the same id of two kinds apart', () => {
    const list = firstPage(
      page([thread('a', 9, { unread: true }), thread('a', 8, { kind: 'dm' })]),
    );
    const read = withThread(list, 'discussion', 'a', { unread: false });
    expect(read.threads.map(({ kind, unread }) => [kind, unread])).toEqual([
      ['discussion', false],
      ['dm', false],
    ]);
    // Nothing to change is nothing new to draw.
    expect(withThread(read, 'discussion', 'a', { unread: false })).toBe(read);
    expect(withThread(read, 'group', 'a', { unread: true })).toBe(read);
    expect(without(read, 'discussion', 'a').threads.map(({ kind }) => kind)).toEqual(['dm']);
  });

  it('a chat somebody writes in moves to its place with the new words, and its time never goes back', () => {
    const list = firstPage(page([thread('a', 9), thread('b', 8), thread('c', 7)]));
    const preview = { author: 'Lee', own: false, text: 'Hello', attachment: null, shared: false };
    const next = withNewest(list, 'discussion', 'c', { preview, activityAt: at(12) });
    expect(next.threads.map(({ id, activityAt }) => [id, activityAt])).toEqual([
      ['c', at(12)],
      ['a', at(9)],
      ['b', at(8)],
    ]);
    expect(next.threads[0]?.preview).toEqual(preview);
    // A photo is there once it is checked, a while after it was sent.
    const late = withNewest(list, 'discussion', 'b', { preview, activityAt: at(5) });
    expect(late.threads.map(({ id, activityAt }) => [id, activityAt])).toEqual([
      ['a', at(9)],
      ['b', at(8)],
      ['c', at(7)],
    ]);
    expect(late.threads[1]?.preview).toEqual(preview);
    expect(withNewest(list, 'group', 'c', { preview, activityAt: at(12) })).toBe(list);
  });

  it('a filter begins with the rows that are known, and ends where all of them are', () => {
    const list = firstPage(
      page([thread('a', 9), thread('b', 8, { kind: 'group' })], { nextCursor: 'one' }),
    );
    expect(ids(onlyKind(list, 'group') ?? { threads: [] })).toEqual(['b']);
    // No direct message among the rows read so far says nothing about the others.
    expect(onlyKind(list, 'dm')).toBeUndefined();
    const whole = onlyKind({ ...list, nextCursor: null }, 'dm');
    expect([ids(whole ?? list), whole?.nextCursor]).toEqual([[], null]);
  });
});
