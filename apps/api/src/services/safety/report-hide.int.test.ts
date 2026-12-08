import { comments, moderationFlags, posts, users } from '@citizenrun/db';
import {
  insertComment,
  insertPost,
  insertPostMedia,
  insertReport,
  insertRepost,
  insertUser,
} from '@citizenrun/db/testing';
import type { ReportReason } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import { createReport } from './create-report.ts';
import { applyReportHide } from './report-hide.ts';

// L-report-hide through the database: each row of the L-auto-hide table of 05, the hold of a post
// or comment, its flag and its alert.

let testApp: TestApp;
let now: Date;

beforeEach(async () => {
  testApp = await createTestApp();
  now = testApp.deps.clock.now();
});

/** One open report as the table writes it: reason, whether it counts, and its address. */
type Row = { reason: ReportReason; counts: boolean; addr: string };

const r = (reason: ReportReason, counts: boolean, addr: string): Row => ({ reason, counts, addr });

/** Writes the reports in order and runs the hide for the last one, as E-SAFE-01 does. */
async function reportAndHide(
  targetType: 'post' | 'comment',
  targetId: string,
  rows: readonly Row[],
  hasMedia: boolean,
): Promise<boolean> {
  for (const row of rows) {
    await insertReport(testApp.deps.db, {
      targetType,
      targetId,
      reason: row.reason,
      countsTowardHide: row.counts,
      reporterAddrHash: `fixture-addr-${row.addr}`,
    });
  }
  const last = rows.at(-1);
  if (last === undefined) {
    throw new Error('A case needs at least one report.');
  }
  return testApp.deps.db.transaction((tx) =>
    applyReportHide(tx, testApp.deps, {
      targetType,
      targetId,
      reason: last.reason,
      hasMedia,
      now,
    }),
  );
}

async function postStatus(postId: string): Promise<string | undefined> {
  const [row] = await testApp.deps.db
    .select({ status: posts.status })
    .from(posts)
    .where(eq(posts.id, postId));
  return row?.status;
}

async function flagsOf(targetId: string) {
  return testApp.deps.db
    .select()
    .from(moderationFlags)
    .where(eq(moderationFlags.targetId, targetId));
}

async function alertsFor(subjectId: string): Promise<unknown[]> {
  const jobs = await queuedJobs(testApp.deps.db, 'notify.event');
  return jobs.map((job) => job.data).filter((data) => JSON.stringify(data).includes(subjectId));
}

/** A live post, with one finished photo when `withMedia`. */
async function livePost(withMedia: boolean): Promise<string> {
  const post = await insertPost(testApp.deps.db);
  if (withMedia) {
    await insertPostMedia(testApp.deps.db, { postId: post.id });
  }
  return post.id;
}

describe('L-report-hide', () => {
  const postRows: { name: string; media: boolean; rows: Row[]; hide: boolean }[] = [
    {
      name: 'post: three counting reports from three addresses hold it',
      media: false,
      rows: [r('harassment', true, 'a'), r('spam', true, 'b'), r('harassment', true, 'c')],
      hide: true,
    },
    {
      name: 'post: three counting reports from two addresses do not',
      media: false,
      rows: [r('harassment', true, 'a'), r('spam', true, 'a'), r('harassment', true, 'b')],
      hide: false,
    },
    {
      name: 'post: two counting reports and one that does not count do not',
      media: false,
      rows: [r('harassment', true, 'a'), r('harassment', false, 'b'), r('harassment', true, 'c')],
      hide: false,
    },
    {
      name: 'post with media: one counting child_safety report holds it',
      media: true,
      rows: [r('child_safety', true, 'a')],
      hide: true,
    },
    {
      name: 'post with media: child_safety among other reports holds it',
      media: true,
      rows: [r('child_safety', true, 'a'), r('spam', true, 'b'), r('spam', true, 'c')],
      hide: true,
    },
    {
      name: 'post with media: intimate_image then child_safety holds it',
      media: true,
      rows: [r('intimate_image', true, 'a'), r('child_safety', true, 'b')],
      hide: true,
    },
    {
      name: 'post without media: one intimate_image report does not',
      media: false,
      rows: [r('intimate_image', true, 'a')],
      hide: false,
    },
    {
      name: 'post with media: an intimate_image report that does not count does not',
      media: true,
      rows: [r('intimate_image', false, 'a')],
      hide: false,
    },
  ];

  for (const row of postRows) {
    it(row.name, async () => {
      const postId = await livePost(row.media);
      expect(await reportAndHide('post', postId, row.rows, row.media)).toBe(row.hide);
      expect(await postStatus(postId)).toBe(row.hide ? 'held' : 'live');
      expect(await flagsOf(postId)).toHaveLength(row.hide ? 1 : 0);
      const alerts = await alertsFor(postId);
      expect(alerts).toEqual(
        row.hide
          ? [{ event: 'admin_alert', kind: 'auto_hidden', subjectType: 'post', subjectId: postId }]
          : [],
      );
    });
  }

  it('comment: one counting threat report does not hold it', async () => {
    const comment = await insertComment(testApp.deps.db);
    expect(await reportAndHide('comment', comment.id, [r('threat', true, 'a')], false)).toBe(false);
    const [row] = await testApp.deps.db
      .select({ status: comments.status })
      .from(comments)
      .where(eq(comments.id, comment.id));
    expect(row?.status).toBe('live');
    expect(await flagsOf(comment.id)).toHaveLength(0);
  });

  it('comment: three counting reports from three addresses hold it and lower its counters', async () => {
    const post = await insertPost(testApp.deps.db);
    const comment = await insertComment(testApp.deps.db, { postId: post.id });
    const rows = [r('spam', true, 'a'), r('spam', true, 'b'), r('harassment', true, 'c')];
    expect(await reportAndHide('comment', comment.id, rows, false)).toBe(true);
    const [held] = await testApp.deps.db
      .select({ status: comments.status })
      .from(comments)
      .where(eq(comments.id, comment.id));
    expect(held?.status).toBe('held');
    const [counts] = await testApp.deps.db
      .select({ plain: posts.commentCount, ranked: posts.rankedCommentCount })
      .from(posts)
      .where(eq(posts.id, post.id));
    expect(counts).toEqual({ plain: 0, ranked: 0 });
    const [flag] = await flagsOf(comment.id);
    expect(flag).toMatchObject({
      targetType: 'comment',
      field: null,
      source: 'reports',
      label: 'harassment',
      verdict: 'hold',
    });
    expect(await alertsFor(comment.id)).toEqual([
      {
        event: 'admin_alert',
        kind: 'auto_hidden',
        subjectType: 'comment',
        subjectId: comment.id,
      },
    ]);
  });

  it('user: three counting reports from three addresses never hide', async () => {
    const target = await insertUser(testApp.deps.db);
    for (const addr of ['a', 'b', 'c']) {
      const reporter = await insertUser(testApp.deps.db);
      const result = await createReport(
        testApp.deps,
        { userId: reporter.id, createdAt: reporter.createdAt },
        { targetType: 'user', targetId: target.id, reason: 'spam' },
        `fixture-addr-${addr}`,
      );
      expect(result.created).toBe(true);
    }
    const [row] = await testApp.deps.db
      .select({ status: users.status })
      .from(users)
      .where(eq(users.id, target.id));
    expect(row?.status).toBe('active');
    expect(await flagsOf(target.id)).toHaveLength(0);
    expect(await alertsFor(target.id)).toEqual([]);
  });

  it('an item already held is not held twice and alerts once', async () => {
    const postId = await livePost(false);
    const rows = [r('spam', true, 'a'), r('spam', true, 'b'), r('spam', true, 'c')];
    expect(await reportAndHide('post', postId, rows, false)).toBe(true);
    expect(await reportAndHide('post', postId, [r('violence', true, 'd')], false)).toBe(false);
    expect(await postStatus(postId)).toBe('held');
    expect(await flagsOf(postId)).toHaveLength(1);
    expect(await alertsFor(postId)).toHaveLength(1);
  });

  it('the flag carries the reason that tipped it', async () => {
    const postId = await livePost(false);
    const rows = [r('harassment', true, 'a'), r('harassment', true, 'b'), r('doxxing', true, 'c')];
    expect(await reportAndHide('post', postId, rows, false)).toBe(true);
    const [flag] = await flagsOf(postId);
    expect(flag).toMatchObject({
      targetType: 'post',
      field: 'caption',
      source: 'reports',
      label: 'doxxing',
      verdict: 'hold',
    });
    expect(flag?.createdAt.toISOString()).toBe(now.toISOString());
  });

  it("a held live repost lowers the original's repost counters", async () => {
    const original = await insertPost(testApp.deps.db);
    const reposter = await insertUser(testApp.deps.db);
    const repost = await insertRepost(testApp.deps.db, { original, authorId: reposter.id });
    const countsOf = async () => {
      const [row] = await testApp.deps.db
        .select({ plain: posts.repostCount, ranked: posts.rankedRepostCount })
        .from(posts)
        .where(eq(posts.id, original.id));
      return row;
    };
    expect(await countsOf()).toEqual({ plain: 1, ranked: 1 });
    const rows = [r('spam', true, 'a'), r('spam', true, 'b'), r('spam', true, 'c')];
    expect(await reportAndHide('post', repost.id, rows, false)).toBe(true);
    expect(await postStatus(repost.id)).toBe('held');
    expect(await postStatus(original.id)).toBe('live');
    expect(await countsOf()).toEqual({ plain: 0, ranked: 0 });
  });
});
