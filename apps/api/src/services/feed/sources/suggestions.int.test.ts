import { offices } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { insertFollow, insertOffice, insertSuggestion, insertUser } from '@citizenrun/db/testing';
import { SUGGESTIONS_ITEM_KEY } from '@citizenrun/shared';
import type { FeedCandidate } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../../testing/app.ts';
import { suggestionModule } from './suggestions.ts';
import { loadViewerContext } from './viewer-context.ts';

// S9 suggested follows (L-feed-sources) with office targets, on factory rows.

let db: Db;

beforeEach(async () => {
  db = (await createTestApp()).deps.db;
});

async function moduleOf(viewerId: string, now: Date): Promise<FeedCandidate | null> {
  return db.transaction(async (tx) =>
    suggestionModule(tx, await loadViewerContext(tx, viewerId, now), now),
  );
}

/** A viewer with a similar office at 0.55 and a visible co-followed user at 0.4. */
async function officeAndUser(): Promise<{ viewerId: string; officeId: string; userId: string }> {
  const viewer = await insertUser(db);
  const office = await insertOffice(db);
  await insertSuggestion(db, {
    userId: viewer.id,
    targetType: 'office',
    targetId: office.id,
    score: 0.55,
    reason: 'similar_office',
  });
  const user = await insertUser(db);
  await insertSuggestion(db, {
    userId: viewer.id,
    targetType: 'user',
    targetId: user.id,
    score: 0.4,
    reason: 'co_follow',
  });
  return { viewerId: viewer.id, officeId: office.id, userId: user.id };
}

describe('S9 suggested follows with offices', () => {
  it('office targets join the module', async () => {
    const now = new Date();
    const { viewerId, officeId, userId } = await officeAndUser();
    const module = await moduleOf(viewerId, now);
    expect(module).not.toBeNull();
    expect(module?.key).toBe(SUGGESTIONS_ITEM_KEY);
    expect(module?.cardType).toBe('suggested_follows');
    expect(module?.targets).toStrictEqual([
      { type: 'office', id: officeId, reason: 'similar_office' },
      { type: 'user', id: userId, reason: 'co_follow' },
    ]);
  });

  it('a followed or retired office leaves the module', async () => {
    const now = new Date();
    const followed = await officeAndUser();
    await insertFollow(db, {
      followerId: followed.viewerId,
      targetType: 'office',
      targetId: followed.officeId,
    });
    expect((await moduleOf(followed.viewerId, now))?.targets).toStrictEqual([
      { type: 'user', id: followed.userId, reason: 'co_follow' },
    ]);

    const retired = await officeAndUser();
    await db.update(offices).set({ retiredAt: now }).where(eq(offices.id, retired.officeId));
    expect((await moduleOf(retired.viewerId, now))?.targets).toStrictEqual([
      { type: 'user', id: retired.userId, reason: 'co_follow' },
    ]);

    const viewer = await insertUser(db);
    const office = await insertOffice(db);
    await insertSuggestion(db, {
      userId: viewer.id,
      targetType: 'office',
      targetId: office.id,
      score: 0.55,
      reason: 'similar_office',
    });
    await insertFollow(db, { followerId: viewer.id, targetType: 'office', targetId: office.id });
    expect(await moduleOf(viewer.id, now)).toBeNull();
  });
});
