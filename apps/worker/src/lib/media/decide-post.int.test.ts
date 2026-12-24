import { createEnqueue, createFlagReader, postMedia, posts } from '@citizenrun/db';
import type { FlagReader, PostRow, UserRow } from '@citizenrun/db';
import {
  captureLogs,
  createTestBoss,
  getTestDb,
  insertModerationFlag,
  insertPost,
  insertPostMedia,
  insertRepost,
  insertUser,
} from '@citizenrun/db/testing';
import { createLogger } from '@citizenrun/shared';
import { FakeClock, slideDesign } from '@citizenrun/shared/testing';
import { eq, sql } from 'drizzle-orm';
import type { PgBoss } from 'pg-boss';
import { afterAll, describe, expect, it } from 'vitest';
import { peekQueue } from '../../testing/job.ts';
import { applyRepostCounter, decidePost } from './decide-post.ts';
import type { DecideContext, DecideOutcome } from './decide-post.ts';

// The post decision of J-media.process (step 12) against the test database.

const DAY_MS = 24 * 60 * 60 * 1000;

let boss: PgBoss | null = null;

afterAll(async () => {
  await boss?.stop({ graceful: false });
});

async function decideContext(
  clock: FakeClock,
  flags: FlagReader = createFlagReader(getTestDb(), clock),
): Promise<DecideContext> {
  boss ??= await createTestBoss();
  return {
    now: clock.now(),
    log: createLogger({ service: 'worker', level: 'debug', sink: captureLogs().sink }),
    enqueue: createEnqueue(boss),
    flags,
  };
}

async function decide(postId: string, ctx: DecideContext): Promise<DecideOutcome> {
  return getTestDb().transaction((tx) => decidePost(tx, postId, ctx));
}

async function postRow(id: string): Promise<PostRow> {
  const [row] = await getTestDb().select().from(posts).where(eq(posts.id, id));
  if (row === undefined) {
    throw new Error('no such post');
  }
  return row;
}

async function finishMedia(mediaId: string): Promise<void> {
  await getTestDb()
    .update(postMedia)
    .set({ width: 1080, height: 1350, blurhash: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj' })
    .where(eq(postMedia.id, mediaId));
}

async function queuedEvents(): Promise<unknown[]> {
  return (await peekQueue('notify.event')).map((job) => job.data);
}

// A processing post with no caption by an established author, `ageDays` after the author signed up.
async function processingPost(
  author: UserRow,
  overrides: Partial<Parameters<typeof insertPost>[1]> = {},
  ageDays = 30,
): Promise<PostRow> {
  return insertPost(getTestDb(), {
    authorId: author.id,
    status: 'processing',
    caption: null,
    createdAt: new Date(author.createdAt.getTime() + ageDays * DAY_MS),
    ...overrides,
  });
}

async function setScreening(enabled: boolean): Promise<void> {
  await getTestDb().execute(
    sql`update app_flags set enabled = ${enabled} where key = 'ai_screening_on'`,
  );
}

describe('the post decision', () => {
  it('a three-photo post goes live after the third', async () => {
    const clock = new FakeClock();
    const author = await insertUser(getTestDb());
    const post = await processingPost(author);
    const media = [];
    for (let index = 0; index < 3; index += 1) {
      media.push(await insertPostMedia(getTestDb(), { postId: post.id, unfinished: true }));
    }
    const ctx = await decideContext(clock);

    for (const [index, row] of media.entries()) {
      await finishMedia(row.id);
      const outcome = await decide(post.id, ctx);
      expect(outcome, `after photo ${String(index + 1)}`).toBe(index < 2 ? 'not_ready' : 'live');
    }

    expect((await postRow(post.id)).status).toBe('live');
    expect(await queuedEvents()).toEqual([{ event: 'post_live', postId: post.id }]);
  });

  it('one held photo holds the post', async () => {
    const clock = new FakeClock();
    const author = await insertUser(getTestDb());
    const post = await processingPost(author);
    const held = await insertPostMedia(getTestDb(), { postId: post.id });
    await insertPostMedia(getTestDb(), { postId: post.id });
    await insertModerationFlag(getTestDb(), {
      targetType: 'post_media',
      targetId: held.id,
      field: null,
      source: 'image',
      label: 'nsfw',
      blurred: true,
    });

    expect(await decide(post.id, await decideContext(clock))).toBe('held');
    expect((await postRow(post.id)).status).toBe('held');
    expect(await queuedEvents()).toEqual([]);
  });

  it('a new-account caption waits for its verdict', async () => {
    const clock = new FakeClock();
    const author = await insertUser(getTestDb(), { newAccount: true });
    // Two days old at the post's time, with no consent row (Changed 2026-11-28 by D-900).
    const post = await processingPost(author, { caption: 'Fixture caption' }, 2);
    await insertPostMedia(getTestDb(), { postId: post.id });

    expect(await decide(post.id, await decideContext(clock))).toBe('waiting');
    expect((await postRow(post.id)).status).toBe('processing');

    await getTestDb().update(posts).set({ aiScreenStatus: 'ok' }).where(eq(posts.id, post.id));
    expect(await decide(post.id, await decideContext(clock))).toBe('live');
  });

  it("a new account's slide with no caption waits for its verdict", async () => {
    const clock = new FakeClock();
    const author = await insertUser(getTestDb(), { newAccount: true });
    const post = await processingPost(author, {}, 2);
    await insertPostMedia(getTestDb(), { postId: post.id, slide: slideDesign('Words') });

    expect(await decide(post.id, await decideContext(clock))).toBe('waiting');
    expect((await postRow(post.id)).status).toBe('processing');

    // Photos that say nothing wait for nothing.
    const plain = await processingPost(author, {}, 2);
    await insertPostMedia(getTestDb(), { postId: plain.id });
    expect(await decide(plain.id, await decideContext(clock))).toBe('live');
  });

  it('a caption from an account at least seven days old waits for nothing', async () => {
    const clock = new FakeClock();
    const author = await insertUser(getTestDb(), { newAccount: true });
    const post = await processingPost(author, { caption: 'Fixture caption' }, 7);
    expect(await decide(post.id, await decideContext(clock))).toBe('live');
  });

  it('the switch off means no wait', async () => {
    const clock = new FakeClock();
    const author = await insertUser(getTestDb(), { newAccount: true });
    const post = await processingPost(author, { caption: 'Fixture caption' }, 2);
    await setScreening(false);

    // A fresh reader: the cached value of another reader would still say on.
    expect(await decide(post.id, await decideContext(clock))).toBe('live');
  });

  it("a suspended author's post stays processing", async () => {
    const clock = new FakeClock();
    const author = await insertUser(getTestDb(), {
      status: 'suspended',
      suspendedAt: clock.now(),
      suspendedReason: 'spam',
    });
    const post = await processingPost(author);

    expect(await decide(post.id, await decideContext(clock))).toBe('waiting');
    expect((await postRow(post.id)).status).toBe('processing');
    expect(await queuedEvents()).toEqual([]);
  });

  it('a held post with no open hold goes live', async () => {
    const clock = new FakeClock();
    const author = await insertUser(getTestDb());
    const post = await processingPost(author, { status: 'held' });
    const flag = await insertModerationFlag(getTestDb(), { targetId: post.id });

    expect(await decide(post.id, await decideContext(clock))).toBe('held');
    expect((await postRow(post.id)).status).toBe('held');

    await getTestDb().execute(
      sql`update moderation_flags set resolved_at = now(), resolution = 'released' where id = ${flag.id}::uuid`,
    );
    expect(await decide(post.id, await decideContext(clock))).toBe('live');
    expect((await postRow(post.id)).status).toBe('live');
  });

  it('a removed or failed post is settled', async () => {
    const clock = new FakeClock();
    const author = await insertUser(getTestDb());
    for (const status of ['removed', 'failed', 'live'] as const) {
      const post = await processingPost(author, { status });
      expect(await decide(post.id, await decideContext(clock)), status).toBe('settled');
      expect((await postRow(post.id)).status).toBe(status);
    }
    expect(await decide('0195d2c4-7a10-7c3e-9a51-2f4c8b6d1e07', await decideContext(clock))).toBe(
      'settled',
    );
    expect(await queuedEvents()).toEqual([]);
  });

  it('a screened repost raises the original’s counters', async () => {
    const clock = new FakeClock();
    const original = await insertPost(getTestDb());
    // A new account's repost with a note, screened and allowed.
    const fresh = await insertUser(getTestDb(), { newAccount: true });
    const young = await insertRepost(getTestDb(), {
      original,
      authorId: fresh.id,
      status: 'processing',
      caption: 'Fixture note',
      aiScreenStatus: 'ok',
      createdAt: new Date(fresh.createdAt.getTime() + DAY_MS),
    });

    expect(await decide(young.id, await decideContext(clock))).toBe('live');
    let counted = await postRow(original.id);
    expect([counted.repostCount, counted.rankedRepostCount]).toEqual([1, 0]);
    expect(await queuedEvents()).toEqual([{ event: 'repost', repostId: young.id }]);

    // An established reposter's note counts toward the ranked counter too.
    const settled = await insertUser(getTestDb());
    const old = await insertRepost(getTestDb(), {
      original,
      authorId: settled.id,
      status: 'processing',
      caption: 'Fixture note',
      createdAt: new Date(settled.createdAt.getTime() + 20 * DAY_MS),
    });
    expect(await decide(old.id, await decideContext(clock))).toBe('live');
    counted = await postRow(original.id);
    expect([counted.repostCount, counted.rankedRepostCount]).toEqual([2, 1]);
    const events = await queuedEvents();
    expect(events).toHaveLength(2);
    expect(events.some((event) => JSON.stringify(event).includes('post_live'))).toBe(false);
  });

  it('the counter statement lowers them again', async () => {
    const original = await insertPost(getTestDb());
    const settled = await insertUser(getTestDb());
    const repost = await insertRepost(getTestDb(), {
      original,
      authorId: settled.id,
      createdAt: new Date(settled.createdAt.getTime() + 20 * DAY_MS),
    });
    let counted = await postRow(original.id);
    expect([counted.repostCount, counted.rankedRepostCount]).toEqual([1, 1]);

    await getTestDb().transaction((tx) => applyRepostCounter(tx, repost.id, -1));
    counted = await postRow(original.id);
    expect([counted.repostCount, counted.rankedRepostCount]).toEqual([0, 0]);

    await getTestDb().transaction((tx) => applyRepostCounter(tx, repost.id, 1));
    counted = await postRow(original.id);
    expect([counted.repostCount, counted.rankedRepostCount]).toEqual([1, 1]);
  });

  it('media.done carries the latency', async () => {
    const clock = new FakeClock();
    const author = await insertUser(getTestDb());
    const post = await processingPost(author, {
      createdAt: new Date(clock.now().getTime() - 5000),
    });
    captureLogs().clear();

    expect(await decide(post.id, { ...(await decideContext(clock)), platform: 'android' })).toBe(
      'live',
    );

    const done = captureLogs().lines.filter((line) => line.parsed.event === 'media.done');
    expect(done.map((line) => line.parsed)).toEqual([
      expect.objectContaining({
        level: 'info',
        postId: post.id,
        latencyMs: 5000,
        platform: 'android',
      }),
    ]);
  });

  it('never moves a live post', async () => {
    const clock = new FakeClock();
    const author = await insertUser(getTestDb());
    const post = await processingPost(author, { status: 'live' });
    await insertModerationFlag(getTestDb(), { targetId: post.id });
    expect(await decide(post.id, await decideContext(clock))).toBe('settled');
    expect((await postRow(post.id)).status).toBe('live');
  });
});
