import { createEnqueue, createFlagReader, posts } from '@citizenrun/db';
import {
  captureLogs,
  createTestBoss,
  getTestDb,
  insertPost,
  insertUser,
} from '@citizenrun/db/testing';
import { createLogger } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { eq } from 'drizzle-orm';
import type { PgBoss } from 'pg-boss';
import { afterAll, describe, expect, it } from 'vitest';
import { decidePost } from './decide-post.ts';
import type { DecideContext } from './decide-post.ts';
import { movePost } from './post-status.ts';
import type { PostStatus } from './post-status.ts';

// CTL-61, the worker's rows: each move changes a row only from its from-state.

let boss: PgBoss | null = null;

afterAll(async () => {
  await boss?.stop({ graceful: false });
});

async function decideContext(clock: FakeClock): Promise<DecideContext> {
  boss ??= await createTestBoss();
  return {
    now: clock.now(),
    log: createLogger({ service: 'worker', level: 'debug', sink: captureLogs().sink }),
    enqueue: createEnqueue(boss),
    flags: createFlagReader(getTestDb(), clock),
  };
}

const STATUSES: readonly PostStatus[] = ['processing', 'held', 'live', 'removed', 'failed'];

async function statusOf(postId: string): Promise<string | undefined> {
  const [row] = await getTestDb()
    .select({ status: posts.status })
    .from(posts)
    .where(eq(posts.id, postId));
  return row?.status;
}

async function move(postId: string, from: PostStatus, to: PostStatus): Promise<boolean> {
  return getTestDb().transaction((tx) => movePost(tx, postId, from, to));
}

const MOVES: readonly [PostStatus, PostStatus][] = [
  ['processing', 'live'],
  ['processing', 'held'],
  ['held', 'live'],
  ['processing', 'failed'],
  ['live', 'held'],
];

describe('the post state machine in the worker', () => {
  for (const [from, to] of MOVES) {
    it(`${from} → ${to}`, async () => {
      const post = await insertPost(getTestDb(), { status: from });
      expect(await move(post.id, from, to)).toBe(true);
      expect(await statusOf(post.id)).toBe(to);
      // From any other state the same move changes nothing.
      for (const other of STATUSES.filter((status) => status !== from)) {
        const elsewhere = await insertPost(getTestDb(), { status: other });
        expect(await move(elsewhere.id, from, to), `${other} row`).toBe(false);
        expect(await statusOf(elsewhere.id)).toBe(other);
      }
    });
  }

  it('no transition from failed', async () => {
    const post = await insertPost(getTestDb(), { status: 'failed' });
    for (const to of STATUSES) {
      await expect(move(post.id, 'failed', to)).rejects.toThrow(RangeError);
    }
    expect(await move(post.id, 'processing', 'failed')).toBe(false);
    expect(await statusOf(post.id)).toBe('failed');
  });

  it('refuses a move the worker never makes', async () => {
    const post = await insertPost(getTestDb(), { status: 'held' });
    for (const [from, to] of [
      ['held', 'removed'],
      ['removed', 'live'],
      ['live', 'processing'],
      ['held', 'failed'],
    ] as const) {
      await expect(move(post.id, from, to)).rejects.toThrow(RangeError);
    }
    expect(await statusOf(post.id)).toBe('held');
  });

  it("a suspended author's post does not go live", async () => {
    const clock = new FakeClock();
    const author = await insertUser(getTestDb(), {
      status: 'suspended',
      suspendedAt: clock.now(),
      suspendedReason: 'spam',
    });
    const post = await insertPost(getTestDb(), {
      authorId: author.id,
      status: 'processing',
      caption: null,
    });
    const ctx = await decideContext(clock);
    const outcome = await getTestDb().transaction((tx) => decidePost(tx, post.id, ctx));
    expect(outcome).toBe('waiting');
    expect(await statusOf(post.id)).toBe('processing');
  });
});
