import { posts } from '@citizenrun/db';
import { insertPost, insertUser } from '@citizenrun/db/testing';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { rankedDelta } from './ranked.ts';

const SECOND_MS = 1000;
const DAY_MS = 24 * 60 * 60 * SECOND_MS;
const ACTOR_CREATED = new Date('2027-03-01T12:00:00.000Z');

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

async function deltaAt(rowCreatedAt: Date): Promise<number> {
  const [row] = await testApp.deps.db.execute<{ delta: number }>(
    sql`select ${rankedDelta(
      sql`${rowCreatedAt.toISOString()}::timestamptz`,
      sql`${ACTOR_CREATED.toISOString()}::timestamptz`,
    )} as delta`,
    'objects',
  );
  return Number(row?.delta);
}

async function counters(postId: string) {
  const [row] = await testApp.deps.db
    .select({ likes: posts.likeCount, ranked: posts.rankedLikeCount })
    .from(posts)
    .where(eq(posts.id, postId));
  return row;
}

/** A like inserted with the counters moved in the same statement. */
async function like(userId: string, postId: string, at: Date): Promise<void> {
  await testApp.deps.db.execute(
    sql`with ins as (
          insert into likes (user_id, post_id, created_at)
          values (${userId}, ${postId}, ${at.toISOString()}::timestamptz)
          on conflict do nothing
          returning user_id, post_id, created_at
        )
        update posts p
        set like_count = p.like_count + 1,
            ranked_like_count = p.ranked_like_count + ${rankedDelta(sql`ins.created_at`, sql`u.created_at`)}
        from ins join users u on u.id = ins.user_id
        where p.id = ins.post_id`,
  );
}

/** The same like deleted with the counters moved back in the same statement. */
async function unlike(userId: string, postId: string): Promise<void> {
  await testApp.deps.db.execute(
    sql`with del as (
          delete from likes where user_id = ${userId} and post_id = ${postId}
          returning user_id, post_id, created_at
        )
        update posts p
        set like_count = p.like_count - 1,
            ranked_like_count = p.ranked_like_count - ${rankedDelta(sql`del.created_at`, sql`u.created_at`)}
        from del join users u on u.id = del.user_id
        where p.id = del.post_id`,
  );
}

describe('rankedDelta', () => {
  it('a row at exactly 7 days counts', async () => {
    expect(await deltaAt(new Date(ACTOR_CREATED.getTime() + 7 * DAY_MS))).toBe(1);
    expect(await deltaAt(new Date(ACTOR_CREATED.getTime() + 30 * DAY_MS))).toBe(1);
  });

  it('a row one second earlier does not', async () => {
    expect(await deltaAt(new Date(ACTOR_CREATED.getTime() + 7 * DAY_MS - SECOND_MS))).toBe(0);
    expect(await deltaAt(ACTOR_CREATED)).toBe(0);
  });

  it('the same expression adds and removes', async () => {
    const db = testApp.deps.db;
    const post = await insertPost(db, { likeCount: 3, rankedLikeCount: 2 });
    const at = new Date('2027-04-01T12:00:00.000Z');
    const established = await insertUser(db, { createdAt: new Date(at.getTime() - 30 * DAY_MS) });
    const young = await insertUser(db, { createdAt: new Date(at.getTime() - 2 * DAY_MS) });

    await like(established.id, post.id, at);
    expect(await counters(post.id)).toEqual({ likes: 4, ranked: 3 });
    await like(young.id, post.id, at);
    expect(await counters(post.id)).toEqual({ likes: 5, ranked: 3 });
    // A repeat inserts nothing and moves nothing.
    await like(established.id, post.id, at);
    expect(await counters(post.id)).toEqual({ likes: 5, ranked: 3 });

    await unlike(young.id, post.id);
    await unlike(established.id, post.id);
    expect(await counters(post.id)).toEqual({ likes: 3, ranked: 2 });
  });
});
