import { describe, expect, it } from 'vitest';

import type { ChatThread, ChatsPage } from './chat-types';
import { firstPage, onlyKind, withHead, withTail, withThread, without } from './chats-list';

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
    ...changed,
  };
}

function page(threads: ChatThread[], changed: Partial<ChatsPage> = {}): ChatsPage {
  return {
    threads,
    nextCursor: null,
    asOf: at(59),
    headChanged: false,
    addedByFollowsAt: null,
    refreshSeconds: 30,
    ...changed,
  };
}

const ids = (list: { threads: readonly ChatThread[] }): string[] =>
  list.threads.map(({ id }) => id);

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

  it('orders equal times by kind and id, as the server does', () => {
    const list = firstPage(
      page([thread('b', 9, { kind: 'dm' }), thread('a', 9), thread('c', 9), thread('d', 5)], {
        nextCursor: 'one',
        asOf: at(10),
      }),
    );
    const next = withHead(
      list,
      page([thread('b', 9, { kind: 'dm' }), thread('a', 9)], { nextCursor: 'n', asOf: at(11) }),
    );
    expect(ids(next)).toEqual(['b', 'a', 'c', 'd']);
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
