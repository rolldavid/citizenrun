import { describe, expect, it } from 'vitest';
import { canSeePost } from './post-visibility.ts';
import type { AuthorStatus, OriginalPost, PostStatus, ViewerRelation } from './post-visibility.ts';

const VIEWERS: readonly ViewerRelation[] = ['author', 'other', 'blocked', 'logged_out'];

// One row per line of the L-post-visibility table: the cells for author, other, blocked, logged out.
const TABLE: readonly {
  row: string;
  status: PostStatus;
  authorStatus: AuthorStatus;
  cells: readonly [boolean, boolean, boolean, boolean];
}[] = [
  {
    row: 'row 1',
    status: 'processing',
    authorStatus: 'active',
    cells: [true, false, false, false],
  },
  { row: 'row 2', status: 'held', authorStatus: 'active', cells: [true, false, false, false] },
  { row: 'row 3', status: 'live', authorStatus: 'active', cells: [true, true, false, true] },
  { row: 'row 4', status: 'live', authorStatus: 'suspended', cells: [true, false, false, false] },
  { row: 'row 5', status: 'live', authorStatus: 'deleting', cells: [false, false, false, false] },
  { row: 'row 6', status: 'removed', authorStatus: 'active', cells: [false, false, false, false] },
  { row: 'row 7', status: 'failed', authorStatus: 'active', cells: [true, false, false, false] },
];

const LIVE_ORIGINAL: OriginalPost = { status: 'live', authorStatus: 'active', blocked: false };

describe('L-post-visibility', () => {
  it('row 1 to row 7 of the table: each status and author state gives each viewer its cell', () => {
    const answers = TABLE.map(({ row, status, authorStatus }) => ({
      row,
      cells: VIEWERS.map((viewer) => canSeePost(status, authorStatus, viewer, null)),
    }));
    expect(answers).toEqual(TABLE.map(({ row, cells }) => ({ row, cells: [...cells] })));
  });

  it('a deleting author’s live post is hidden from everyone, the author included', () => {
    expect(canSeePost('live', 'deleting', 'author', null)).toBe(false);
    expect(canSeePost('live', 'deleting', 'other', null)).toBe(false);
    expect(canSeePost('live', 'deleting', 'blocked', null)).toBe(false);
    expect(canSeePost('live', 'deleting', 'logged_out', null)).toBe(false);
  });

  it('a suspended author still reads their own posts in every state they can see', () => {
    expect(canSeePost('processing', 'suspended', 'author', null)).toBe(true);
    expect(canSeePost('held', 'suspended', 'author', null)).toBe(true);
    expect(canSeePost('failed', 'suspended', 'author', null)).toBe(true);
    expect(canSeePost('removed', 'suspended', 'author', null)).toBe(false);
  });

  it('a repost needs its original: live, by an active author, and not blocked', () => {
    expect(canSeePost('live', 'active', 'other', LIVE_ORIGINAL)).toBe(true);
    expect(canSeePost('live', 'active', 'logged_out', LIVE_ORIGINAL)).toBe(true);

    const failing: readonly OriginalPost[] = [
      { status: 'held', authorStatus: 'active', blocked: false },
      { status: 'removed', authorStatus: 'active', blocked: false },
      { status: 'failed', authorStatus: 'active', blocked: false },
      { status: 'processing', authorStatus: 'active', blocked: false },
      { status: 'live', authorStatus: 'suspended', blocked: false },
      { status: 'live', authorStatus: 'deleting', blocked: false },
      { status: 'live', authorStatus: 'active', blocked: true },
    ];
    for (const original of failing) {
      expect(canSeePost('live', 'active', 'other', original)).toBe(false);
      expect(canSeePost('live', 'active', 'logged_out', original)).toBe(false);
      // The repost's own author sees it whatever its original's state.
      expect(canSeePost('live', 'active', 'author', original)).toBe(true);
    }
  });

  it('a repost is never shown when the repost itself is hidden, however its original stands', () => {
    expect(canSeePost('held', 'active', 'other', LIVE_ORIGINAL)).toBe(false);
    expect(canSeePost('live', 'suspended', 'other', LIVE_ORIGINAL)).toBe(false);
    expect(canSeePost('live', 'active', 'blocked', LIVE_ORIGINAL)).toBe(false);
    expect(canSeePost('removed', 'active', 'author', LIVE_ORIGINAL)).toBe(false);
  });

  it('an office share has no original: a live post by an active author is visible to others', () => {
    expect(canSeePost('live', 'active', 'other', null)).toBe(true);
  });
});

describe('L-post-visibility, reposts', () => {
  it('a repost of a live original by an active author is seen by others and logged out', () => {
    expect(canSeePost('live', 'active', 'other', LIVE_ORIGINAL)).toBe(true);
    expect(canSeePost('live', 'active', 'logged_out', LIVE_ORIGINAL)).toBe(true);
    expect(canSeePost('live', 'active', 'author', LIVE_ORIGINAL)).toBe(true);
  });

  it('a repost of a held original is seen by nobody but its reposter', () => {
    const held: OriginalPost = { status: 'held', authorStatus: 'active', blocked: false };
    expect(VIEWERS.map((viewer) => canSeePost('live', 'active', viewer, held))).toEqual([
      true,
      false,
      false,
      false,
    ]);
  });

  it('a repost of a removed original is seen by nobody but its reposter', () => {
    const removed: OriginalPost = { status: 'removed', authorStatus: 'active', blocked: false };
    expect(VIEWERS.map((viewer) => canSeePost('live', 'active', viewer, removed))).toEqual([
      true,
      false,
      false,
      false,
    ]);
  });

  it('a repost whose original author is suspended is not seen by others', () => {
    const suspended: OriginalPost = { status: 'live', authorStatus: 'suspended', blocked: false };
    expect(canSeePost('live', 'active', 'other', suspended)).toBe(false);
    expect(canSeePost('live', 'active', 'logged_out', suspended)).toBe(false);
  });

  it('a repost whose original author blocks the viewer is not seen', () => {
    const blocking: OriginalPost = { status: 'live', authorStatus: 'active', blocked: true };
    expect(canSeePost('live', 'active', 'other', blocking)).toBe(false);
    // The reposter and the viewer are not blocked: only the original's author is.
    expect(canSeePost('live', 'active', 'other', LIVE_ORIGINAL)).toBe(true);
  });

  it('an office share follows the table of its own row', () => {
    const answers = TABLE.map(({ row, status, authorStatus }) => ({
      row,
      cells: VIEWERS.map((viewer) => canSeePost(status, authorStatus, viewer, null)),
    }));
    expect(answers).toEqual(TABLE.map(({ row, cells }) => ({ row, cells: [...cells] })));
  });
});
