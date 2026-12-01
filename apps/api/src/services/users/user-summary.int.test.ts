import { insertFollow, insertPerson, insertUser } from '@citizenrun/db/testing';
import { UserSummarySchema } from '@citizenrun/shared';
import type { UserSummary } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { loadUserSummaries } from './user-summary.ts';

// L-user-display: one statement for the whole set; the claimed person's name and photo; the
// pending avatar never read; the viewer's follow of the user or of the person they own.
const AVATAR_KEY = 'avatars/fixture-avatar.webp';
const PENDING_KEY = 'avatars/fixture-pending.webp';
const PHOTO_KEY = 'people/fixture-photo.webp';

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

async function summaries(
  viewerId: string | null,
  ids: readonly string[],
): Promise<Map<string, UserSummary>> {
  const result = await loadUserSummaries(testApp.deps.db, viewerId, ids, {
    media: testApp.deps.storage.media,
    now: testApp.deps.clock.now(),
  });
  for (const summary of result.values()) {
    expect(UserSummarySchema.safeParse(summary).success).toBe(true);
  }
  return result;
}

async function summaryOf(viewerId: string | null, userId: string): Promise<UserSummary> {
  const summary = (await summaries(viewerId, [userId])).get(userId);
  if (summary === undefined) {
    throw new Error('No summary for the user.');
  }
  return summary;
}

describe('loadUserSummaries', () => {
  it('a plain user', async () => {
    const user = await insertUser(testApp.deps.db, { avatarKey: AVATAR_KEY });
    const summary = await summaryOf(null, user.id);
    expect(summary).toMatchObject({
      id: user.id,
      handle: user.handle,
      name: user.name,
      claimedPerson: null,
      viewer: { following: false },
    });
    expect(summary.avatar).toMatchObject({
      kind: 'image',
      key: AVATAR_KEY,
      width: 320,
      height: 320,
      blurhash: null,
    });
    expect(summary.avatar?.url).toContain('fixture-avatar.webp');
  });

  it("a claimed user takes the person's name and photo", async () => {
    const { db } = testApp.deps;
    const user = await insertUser(db);
    const person = await insertPerson(db, {
      name: 'Fixture Claimed Person',
      claimedBy: user.id,
      photoKey: PHOTO_KEY,
      photoWidth: 600,
      photoHeight: 800,
    });
    const summary = await summaryOf(null, user.id);
    expect(summary.name).toBe('Fixture Claimed Person');
    expect(summary.claimedPerson).toEqual({ id: person.id, slug: person.slug });
    expect(summary.avatar).toMatchObject({ key: PHOTO_KEY, width: 600, height: 800 });
    const withAvatar = await insertUser(db, { avatarKey: AVATAR_KEY });
    await insertPerson(db, { claimedBy: withAvatar.id, photoKey: PHOTO_KEY });
    expect((await summaryOf(null, withAvatar.id)).avatar).toMatchObject({
      key: AVATAR_KEY,
      width: 320,
    });
  });

  it('a retired or merged person is not claimed', async () => {
    const { db } = testApp.deps;
    const retiredOwner = await insertUser(db);
    await insertPerson(db, {
      name: 'Fixture Retired Person',
      claimedBy: retiredOwner.id,
      photoKey: PHOTO_KEY,
      retiredAt: testApp.deps.clock.now(),
    });
    const survivor = await insertPerson(db);
    const mergedOwner = await insertUser(db);
    await insertPerson(db, {
      name: 'Fixture Merged Person',
      claimedBy: mergedOwner.id,
      photoKey: PHOTO_KEY,
      mergedInto: survivor.id,
    });
    const result = await summaries(null, [retiredOwner.id, mergedOwner.id]);
    expect(result.get(retiredOwner.id)).toMatchObject({
      name: retiredOwner.name,
      claimedPerson: null,
      avatar: null,
    });
    expect(result.get(mergedOwner.id)).toMatchObject({
      name: mergedOwner.name,
      claimedPerson: null,
      avatar: null,
    });
  });

  it('the pending avatar is never read', async () => {
    const user = await insertUser(testApp.deps.db, {
      avatarKey: null,
      avatarPendingKey: PENDING_KEY,
    });
    const summary = await summaryOf(null, user.id);
    expect(summary.avatar).toBeNull();
    expect(JSON.stringify(summary)).not.toContain('fixture-pending');
  });

  it('following', async () => {
    const { db } = testApp.deps;
    const viewer = await insertUser(db);
    const followed = await insertUser(db);
    const owner = await insertUser(db);
    const person = await insertPerson(db, { claimedBy: owner.id });
    const stranger = await insertUser(db);
    await insertFollow(db, { followerId: viewer.id, targetType: 'user', targetId: followed.id });
    await insertFollow(db, { followerId: viewer.id, targetType: 'person', targetId: person.id });
    const ids = [followed.id, owner.id, stranger.id, viewer.id];
    const signedIn = await summaries(viewer.id, ids);
    expect(signedIn.get(followed.id)?.viewer.following).toBe(true);
    expect(signedIn.get(owner.id)?.viewer.following).toBe(true);
    expect(signedIn.get(stranger.id)?.viewer.following).toBe(false);
    // The viewer themself, even when following their own claimed person, is never "following".
    const ownPerson = await insertPerson(db, { claimedBy: viewer.id });
    await insertFollow(db, { followerId: viewer.id, targetType: 'person', targetId: ownPerson.id });
    expect((await summaryOf(viewer.id, viewer.id)).viewer.following).toBe(false);
    const loggedOut = await summaries(null, ids);
    for (const id of ids) {
      expect(loggedOut.get(id)?.viewer.following).toBe(false);
    }
  });

  it('an unknown id is absent and no ids issue no statement', async () => {
    const user = await insertUser(testApp.deps.db);
    const unknown = '00000000-0000-7000-8000-00000000ffff';
    const result = await summaries(null, [user.id, unknown]);
    expect([...result.keys()]).toEqual([user.id]);
    testApp.resetStatementCount();
    expect((await summaries(null, [])).size).toBe(0);
    expect(testApp.statementCount()).toBe(0);
  });

  it('one statement for fifty users', async () => {
    const { db } = testApp.deps;
    const viewer = await insertUser(db);
    const ids: string[] = [];
    for (let index = 0; index < 50; index += 1) {
      const user = await insertUser(db, { avatarKey: index % 2 === 0 ? AVATAR_KEY : null });
      if (index % 5 === 0) {
        await insertPerson(db, { claimedBy: user.id, photoKey: PHOTO_KEY });
      }
      ids.push(user.id);
    }
    testApp.resetStatementCount();
    const one = await summaries(viewer.id, ids.slice(0, 1));
    const forOne = testApp.statementCount();
    testApp.resetStatementCount();
    const fifty = await summaries(viewer.id, ids);
    expect(one.size).toBe(1);
    expect(fifty.size).toBe(50);
    expect(forOne).toBe(1);
    expect(testApp.statementCount()).toBe(forOne);
  });
});
