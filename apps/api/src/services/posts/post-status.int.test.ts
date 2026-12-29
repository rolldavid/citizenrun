import { moderationFlags, posts } from '@citizenrun/db';
import { insertPost, insertUser, withFeedOpen } from '@citizenrun/db/testing';
import { PostViewSchema } from '@citizenrun/shared';
import { and, eq, isNull } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FIXTURE_THREAT } from '../moderation/__fixtures__/keyword-lists.fixtures.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { signIn } from '../../testing/auth.ts';

// What the app does with the feed open; feed-closed.int.test.ts holds what it does without.
withFeedOpen();

vi.mock('../moderation/keyword-lists/index.ts', async () => {
  const fixtures = await import('../moderation/__fixtures__/keyword-lists.fixtures.ts');
  return { KEYWORD_LISTS: fixtures.FIXTURE_KEYWORD_LISTS };
});

// CTL-61: the state a repost is inserted in by E-POST-07 (D-288, D-618). A repost has no media, so
// only its note decides whether it waits for screening.
const DAY_MS = 24 * 60 * 60 * 1000;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

async function reposted(
  ageMs: number,
  note: string | null,
): Promise<{ id: string; status: string }> {
  const createdAt = new Date(testApp.deps.clock.now().getTime() - ageMs);
  const user = await insertUser(testApp.deps.db, { createdAt, onboardedAt: createdAt });
  const auth = await signIn(testApp.deps.db, user, 'bearer');
  const original = await insertPost(testApp.deps.db);
  const response = await testApp.request.post(`/v1/posts/${original.id}/repost`, {
    auth,
    body: { note },
  });
  expect(response.status).toBe(201);
  const view = PostViewSchema.parse(await response.json());
  const [row] = await testApp.deps.db
    .select({ id: posts.id, status: posts.status })
    .from(posts)
    .where(eq(posts.id, view.id));
  if (row === undefined) {
    throw new Error('The repost was not stored.');
  }
  expect(view.status).toBe(row.status);
  return row;
}

async function openKeywordFlags(postId: string) {
  return testApp.deps.db
    .select()
    .from(moderationFlags)
    .where(
      and(
        eq(moderationFlags.targetId, postId),
        eq(moderationFlags.source, 'keyword'),
        isNull(moderationFlags.resolvedAt),
      ),
    );
}

describe('CTL-61, reposts', () => {
  it('a repost with no note is inserted live', async () => {
    expect((await reposted(30 * DAY_MS, null)).status).toBe('live');
    // A new account's repost with no note has nothing to screen.
    expect((await reposted(2 * DAY_MS, null)).status).toBe('live');
  });

  it("a new account's repost with a note is inserted processing", async () => {
    const row = await reposted(2 * DAY_MS, 'Worth a read.');
    expect(row.status).toBe('processing');
    expect(await openKeywordFlags(row.id)).toHaveLength(0);
    // The same note from an established account goes live at once.
    expect((await reposted(30 * DAY_MS, 'Worth a read.')).status).toBe('live');
  });

  it('a keyword note is inserted processing with an open keyword flag', async () => {
    const row = await reposted(30 * DAY_MS, `well ${FIXTURE_THREAT} then`);
    expect(row.status).toBe('processing');
    expect(await openKeywordFlags(row.id)).toHaveLength(1);
  });
});
