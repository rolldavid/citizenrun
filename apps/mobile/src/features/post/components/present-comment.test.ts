import { createI18n } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';

import * as fixtures from '@/features/post/view-models/post.fixtures';
import type { CommentEntry } from '@/features/post/view-models/post.types';

import { commentItems, presentComment } from './present-comment';

// The typed t accepts catalog keys only; the presenter passes each key as a plain string.
const t = createI18n().getFixedT('en') as unknown as TFunction;

const HOUR_MS = 60 * 60 * 1000;

function commentsOf(vm: (typeof fixtures)[keyof typeof fixtures]): readonly CommentEntry[] {
  if (vm.status !== 'ready') throw new Error('the fixture is not a ready state');
  return vm.data.comments.items;
}

function last(comments: readonly CommentEntry[]): CommentEntry {
  const entry = comments.at(-1);
  if (entry === undefined) throw new Error('the fixture has no comments');
  return entry;
}

/** Two hours after the comment was made. */
function ctxFor(entry: CommentEntry): { locale: string; now: Date } {
  return { locale: 'en', now: new Date(Date.parse(entry.comment.createdAt) + 2 * HOUR_MS) };
}

const openMenu = (): void => undefined;
const reply = (): void => undefined;
const TOP = { isReply: false, onOpenMenu: openMenu, onReply: reply, repliesToggle: null };

describe('presentComment', () => {
  it('words a comment', () => {
    const entry = commentsOf(fixtures.postComments)[1];
    if (entry === undefined) throw new Error('the fixture has a second comment');
    const row = presentComment(entry, t, ctxFor(entry), TOP);
    expect(row.author).toEqual({
      image: null,
      name: 'Cruz Fixture',
      handle: 'test_cruz',
      href: '/u/test_cruz',
    });
    expect(row.body).toBe('Which ward is this?');
    expect(row.status).toBe('live');
    expect(row.statusText).toBeNull();
    expect(row.ageLabel).toMatch(/^2\s?h$/u);
    expect(row.isReply).toBe(false);
    expect(row.onReply).toBe(reply);
    expect(row.replyLabel).toBe('Reply');
    expect(row.repliesToggle).toBeNull();
    expect(row.onOpenMenu).toBe(openMenu);
    expect(row.testID).toBe('post.comment-row');
  });

  it('a pending comment says it waits', () => {
    const entry = last(commentsOf(fixtures.postCommentPending));
    const row = presentComment(entry, t, ctxFor(entry), TOP);
    expect(row.status).toBe('pending');
    expect(row.statusText).toBe('Waiting for review. Only you can see it.');
    // Its text is still its author's to read, and nobody answers it yet.
    expect(row.body).toBe('A fixture comment that waits for review.');
    expect(row.onReply).toBeNull();
  });

  it('a held comment is one line', () => {
    const entry = last(commentsOf(fixtures.postCommentHeld));
    const row = presentComment(entry, t, ctxFor(entry), TOP);
    expect(row.status).toBe('held');
    expect(row.statusText).toBe('Held for review. Only you can see this.');
    expect(row.onReply).toBeNull();
    expect(row.repliesToggle).toBeNull();
  });

  it('replies offer no Reply', () => {
    const thread = commentsOf(fixtures.postReplies)[0];
    const first = thread?.replies[0];
    if (thread === undefined || first === undefined) throw new Error('the fixture has a thread');
    const row = presentComment(first, t, ctxFor(first), { ...TOP, isReply: true });
    expect(row.isReply).toBe(true);
    expect(row.onReply).toBeNull();
    // The comment they answer does.
    expect(presentComment(thread, t, ctxFor(thread), TOP).onReply).toBe(reply);
  });

  it('nobody answers where there is no composer', () => {
    const entry = commentsOf(fixtures.postComments)[0];
    if (entry === undefined) throw new Error('the fixture has a comment');
    expect(presentComment(entry, t, ctxFor(entry), { ...TOP, onReply: null }).onReply).toBeNull();
  });

  it('the last reply shows the remaining count', () => {
    const rows = commentItems(commentsOf(fixtures.postReplies));
    expect(rows.map((row) => row.isReply)).toEqual([false, true, true, false]);
    expect(rows.map((row) => row.moreReplies?.remaining ?? null)).toEqual([null, null, 3, null]);
    expect(new Set(rows.map((row) => row.key)).size).toBe(rows.length);

    const onLoad = vi.fn();
    const lastReply = rows[2];
    if (lastReply === undefined) throw new Error('the thread has two replies');
    const row = presentComment(lastReply.entry, t, ctxFor(lastReply.entry), {
      ...TOP,
      isReply: true,
      repliesToggle: { remaining: 3, loading: false, onLoad },
    });
    expect(row.repliesToggle?.label).toBe('View 3 more replies');
    row.repliesToggle?.onPress();
    expect(onLoad).toHaveBeenCalledTimes(1);
    const one = presentComment(lastReply.entry, t, ctxFor(lastReply.entry), {
      ...TOP,
      isReply: true,
      repliesToggle: { remaining: 1, loading: false, onLoad },
    });
    expect(one.repliesToggle?.label).toBe('View 1 more reply');
  });

  it('a thread with no reply shown says more on the comment itself', () => {
    const thread = commentsOf(fixtures.postReplies)[0];
    if (thread === undefined) throw new Error('the fixture has a thread');
    const rows = commentItems([{ ...thread, replies: [] }]);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.moreReplies?.remaining).toBe(3);
  });

  it('a row with nothing in its menu has no menu button', () => {
    const signedOut = commentsOf(fixtures.postSignedOut)[0];
    if (signedOut === undefined) throw new Error('the fixture has a comment');
    expect(presentComment(signedOut, t, ctxFor(signedOut), TOP).onOpenMenu).toBeNull();
    const other = commentsOf(fixtures.postComments)[0];
    if (other === undefined) throw new Error('the fixture has a comment');
    expect(presentComment(other, t, ctxFor(other), TOP).onOpenMenu).toBe(openMenu);
    expect(
      presentComment(other, t, ctxFor(other), { ...TOP, onOpenMenu: null }).onOpenMenu,
    ).toBeNull();
  });
});
