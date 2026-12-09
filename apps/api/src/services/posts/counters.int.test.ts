import { insertPost, insertUser } from '@citizenrun/db/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { signIn } from '../../testing/auth.ts';
import type { TestAuth } from '../../testing/request.ts';
import { rankedDelta } from '../limits/ranked.ts';

// TEST-social-counters (TEST-posts `counters`): like, unlike, comment, comment delete and the
// comment hold by reports, each toggle repeated, by an account under 7 days old and by an
// established one, through the routes; the post's six counters after every step (INV-30).

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const DAY_MS = 24 * 60 * MINUTE_MS;
// Three reporters, each from an address of its own (TEST-NET-2, RFC 5737).
const REPORTER_IPS = ['198.51.100.21', '198.51.100.22', '198.51.100.23'];

type Counters = {
  like_count: number;
  comment_count: number;
  repost_count: number;
  ranked_like_count: number;
  ranked_comment_count: number;
  ranked_repost_count: number;
};

type Expected = { likes: number; comments: number; rankedLikes: number; rankedComments: number };

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  // Five seconds into a minute, so no case crosses a rate-limit window.
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(
    new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS + 5 * SECOND_MS),
  );
});

async function member(ageMs: number): Promise<{ id: string; auth: TestAuth }> {
  const createdAt = new Date(testApp.deps.clock.now().getTime() - ageMs);
  const row = await insertUser(testApp.deps.db, { createdAt, onboardedAt: createdAt });
  return { id: row.id, auth: await signIn(testApp.deps.db, row, 'bearer') };
}

async function countersOf(postId: string): Promise<Counters> {
  const [row] = await testApp.deps.db.execute<Counters>(
    sql`select like_count, comment_count, repost_count, ranked_like_count, ranked_comment_count,
               ranked_repost_count
        from posts where id = ${postId}::uuid`,
    'objects',
  );
  if (row === undefined) {
    throw new Error('The post is gone.');
  }
  return row;
}

/** The check `posts_ranked_counts_check` holds for the row: 0 <= ranked <= plain, plain >= 0. */
async function checkHolds(postId: string): Promise<boolean> {
  const [row] = await testApp.deps.db.execute<{ ok: boolean }>(
    sql`select (like_count >= 0 and comment_count >= 0 and repost_count >= 0
                and ranked_like_count between 0 and like_count
                and ranked_comment_count between 0 and comment_count
                and ranked_repost_count between 0 and repost_count) as ok
        from posts where id = ${postId}::uuid`,
    'objects',
  );
  return row?.ok === true;
}

/** Sets a pending comment live the way J-moderate.text's `allow` does, over its stored created_at. */
async function setLive(commentId: string): Promise<void> {
  await testApp.deps.db.transaction(async (tx) => {
    const updated = await tx.execute<{ id: string }>(
      sql`update comments set status = 'live' where id = ${commentId}::uuid and status = 'pending'
          returning id`,
      'objects',
    );
    expect(updated).toHaveLength(1);
    await tx.execute(
      sql`update posts p
          set comment_count = p.comment_count + 1,
              ranked_comment_count = p.ranked_comment_count + ${rankedDelta(sql`c.created_at`, sql`u.created_at`)}
          from comments c join users u on u.id = c.author_id
          where c.id = ${commentId}::uuid and p.id = c.post_id`,
    );
  });
}

type Step = { name: string; expected: Expected };

/**
 * Drives the steps through the routes for an actor of `ageMs`, calling `after` with the step's name
 * and the expected counters (ranked moves only for the established actor) after each one.
 */
async function drive(
  ageMs: number,
  after: (postId: string, step: Step) => Promise<void>,
): Promise<void> {
  const established = ageMs >= 7 * DAY_MS;
  const r = established ? 1 : 0;
  const author = await member(30 * DAY_MS);
  const actor = await member(ageMs);
  const post = await insertPost(testApp.deps.db, {
    authorId: author.id,
    caption: 'Fixture counted post.',
  });
  const request = testApp.request;
  const like = () => request.post(`/v1/posts/${post.id}/like`, { auth: actor.auth });
  const unlike = () => request.delete(`/v1/posts/${post.id}/like`, { auth: actor.auth });
  const comment = async (): Promise<{ id: string; status: string }> => {
    const response = await request.post(`/v1/posts/${post.id}/comments`, {
      auth: actor.auth,
      body: { body: 'Fixture counted comment.' },
    });
    expect(response.status).toBe(201);
    return response.json<{ id: string; status: string }>();
  };
  const step = async (name: string, expected: Expected): Promise<void> => {
    await after(post.id, { name, expected });
  };

  expect((await like()).status).toBe(200);
  await step('like', { likes: 1, comments: 0, rankedLikes: r, rankedComments: 0 });
  expect((await like()).status).toBe(200);
  await step('like again', { likes: 1, comments: 0, rankedLikes: r, rankedComments: 0 });
  expect((await unlike()).status).toBe(200);
  await step('unlike', { likes: 0, comments: 0, rankedLikes: 0, rankedComments: 0 });
  expect((await unlike()).status).toBe(200);
  await step('unlike again', { likes: 0, comments: 0, rankedLikes: 0, rankedComments: 0 });
  expect((await like()).status).toBe(200);
  await step('like', { likes: 1, comments: 0, rankedLikes: r, rankedComments: 0 });

  // A new account's comment waits for screening and moves nothing until it is live.
  const first = await comment();
  expect(first.status).toBe(established ? 'live' : 'pending');
  await step('comment', {
    likes: 1,
    comments: established ? 1 : 0,
    rankedLikes: r,
    rankedComments: r,
  });
  if (!established) {
    await setLive(first.id);
    await step('comment live', { likes: 1, comments: 1, rankedLikes: r, rankedComments: 0 });
  }
  expect((await request.delete(`/v1/comments/${first.id}`, { auth: actor.auth })).status).toBe(204);
  await step('comment deleted', { likes: 1, comments: 0, rankedLikes: r, rankedComments: 0 });

  const second = await comment();
  if (!established) {
    expect(second.status).toBe('pending');
    await setLive(second.id);
  }
  await step('comment again', { likes: 1, comments: 1, rankedLikes: r, rankedComments: r });

  // Three counting reports from three addresses hold the comment.
  for (const ip of REPORTER_IPS) {
    const reporter = await member(30 * DAY_MS);
    const response = await request.post('/v1/reports', {
      auth: reporter.auth,
      ip,
      body: { targetType: 'comment', targetId: second.id, reason: 'spam' },
    });
    expect(response.status).toBe(201);
  }
  const [held] = await testApp.deps.db.execute<{ status: string }>(
    sql`select status from comments where id = ${second.id}::uuid`,
    'objects',
  );
  expect(held?.status).toBe('held');
  await step('comment held', { likes: 1, comments: 0, rankedLikes: r, rankedComments: 0 });

  expect((await request.delete(`/v1/comments/${second.id}`, { auth: actor.auth })).status).toBe(
    204,
  );
  await step('held comment deleted', { likes: 1, comments: 0, rankedLikes: r, rankedComments: 0 });
}

async function expectCounters(postId: string, step: Step): Promise<void> {
  expect(await countersOf(postId), step.name).toEqual({
    like_count: step.expected.likes,
    comment_count: step.expected.comments,
    repost_count: 0,
    ranked_like_count: step.expected.rankedLikes,
    ranked_comment_count: step.expected.rankedComments,
    ranked_repost_count: 0,
  });
}

describe('TEST-social-counters', () => {
  it("a new account's actions move only the plain counters", async () => {
    const steps: string[] = [];
    await drive(3 * DAY_MS, async (postId, step) => {
      steps.push(step.name);
      await expectCounters(postId, step);
    });
    expect(steps).toContain('comment live');
    expect(steps).toContain('held comment deleted');
  });

  it("an established account's actions move both counters", async () => {
    const steps: string[] = [];
    await drive(30 * DAY_MS, async (postId, step) => {
      steps.push(step.name);
      await expectCounters(postId, step);
    });
    expect(steps).not.toContain('comment live');
    expect(steps).toContain('held comment deleted');
  });

  it('counters never go below zero or past their plain twin', async () => {
    const [definition] = await testApp.deps.db.execute<{ def: string }>(
      sql`select pg_get_constraintdef(oid) as def from pg_constraint
          where conname = 'posts_ranked_counts_check' and conrelid = 'posts'::regclass`,
      'objects',
    );
    expect(definition?.def).toContain('ranked_like_count');
    expect(definition?.def).toContain('ranked_comment_count');
    expect(definition?.def).toContain('ranked_repost_count');
    for (const ageMs of [3 * DAY_MS, 30 * DAY_MS]) {
      let checked = 0;
      await drive(ageMs, async (postId, step) => {
        expect(await checkHolds(postId), step.name).toBe(true);
        checked += 1;
      });
      expect(checked).toBeGreaterThan(8);
    }
    // The database refuses a ranked counter past its plain twin.
    const post = await insertPost(testApp.deps.db, { caption: 'Fixture checked post.' });
    await expect(
      testApp.deps.db.execute(
        sql`update posts set ranked_like_count = like_count + 1 where id = ${post.id}::uuid`,
      ),
    ).rejects.toThrow();
  });
});
