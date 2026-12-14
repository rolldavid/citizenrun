import { moderationFlags, posts, removalRequests, users } from '@citizenrun/db';
import {
  getTestDb,
  insertPost,
  insertPostMedia,
  insertRemovalRequest,
  insertRepost,
  insertUser,
} from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import { avatarKeys } from '@citizenrun/shared/storage';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { hideForIntimateImageRequest } from './removal-hide.ts';
import type { HideInput } from './removal-hide.ts';

const NOW = new Date('2027-01-15T20:00:00.000Z');

class Rollback extends Error {}

async function hide(input: Omit<HideInput, 'now'>): Promise<boolean> {
  return getTestDb().transaction((tx) => hideForIntimateImageRequest(tx, { ...input, now: NOW }));
}

async function statusOf(postId: string): Promise<string | undefined> {
  const [row] = await getTestDb()
    .select({ status: posts.status })
    .from(posts)
    .where(eq(posts.id, postId));
  return row?.status;
}

async function flagsOf(targetId: string) {
  return getTestDb().select().from(moderationFlags).where(eq(moderationFlags.targetId, targetId));
}

async function hiddenAtOf(requestId: string): Promise<Date | null | undefined> {
  const [row] = await getTestDb()
    .select({ hiddenAt: removalRequests.hiddenAt })
    .from(removalRequests)
    .where(eq(removalRequests.id, requestId));
  return row?.hiddenAt;
}

describe('hideForIntimateImageRequest', () => {
  it('a live post is held with a reports flag', async () => {
    const db = getTestDb();
    const post = await insertPost(db, { status: 'live' });
    const request = await insertRemovalRequest(db, { kind: 'intimate_image' });
    const target = { targetType: 'post', targetId: post.id } as const;

    await expect(hide({ requestId: request.id, target, avatarUserId: null })).resolves.toBe(true);

    expect(await statusOf(post.id)).toBe('held');
    const flags = await flagsOf(post.id);
    expect(flags).toHaveLength(1);
    expect(flags[0]).toMatchObject({
      targetType: 'post',
      field: null,
      source: 'reports',
      label: 'intimate_image',
      verdict: 'hold',
      blurred: false,
      resolvedAt: null,
    });
    expect(await hiddenAtOf(request.id)).toEqual(NOW);
  });

  it('a post_media target holds its post', async () => {
    const db = getTestDb();
    const post = await insertPost(db, { status: 'live' });
    const media = await insertPostMedia(db, { postId: post.id });
    const request = await insertRemovalRequest(db, { kind: 'intimate_image' });

    await expect(
      hide({
        requestId: request.id,
        target: { targetType: 'post_media', targetId: media.id },
        avatarUserId: null,
      }),
    ).resolves.toBe(true);

    expect(await statusOf(post.id)).toBe('held');
    expect(await flagsOf(post.id)).toHaveLength(1);
    expect(await hiddenAtOf(request.id)).toEqual(NOW);
  });

  it('a held post is not changed and gets no second flag', async () => {
    const db = getTestDb();
    const post = await insertPost(db, { status: 'live' });
    const first = await insertRemovalRequest(db, { kind: 'intimate_image' });
    const second = await insertRemovalRequest(db, { kind: 'intimate_image' });
    const target = { targetType: 'post', targetId: post.id } as const;
    await hide({ requestId: first.id, target, avatarUserId: null });

    await expect(hide({ requestId: second.id, target, avatarUserId: null })).resolves.toBe(false);

    expect(await statusOf(post.id)).toBe('held');
    expect(await flagsOf(post.id)).toHaveLength(1);
    expect(await hiddenAtOf(second.id)).toBeNull();
  });

  it('a repost is not hidden', async () => {
    const db = getTestDb();
    const original = await insertPost(db, { status: 'live' });
    const repost = await insertRepost(db, { original });
    const request = await insertRemovalRequest(db, { kind: 'intimate_image' });

    await expect(
      hide({
        requestId: request.id,
        target: { targetType: 'post', targetId: repost.id },
        avatarUserId: null,
      }),
    ).resolves.toBe(false);

    expect(await statusOf(repost.id)).toBe('live');
    expect(await statusOf(original.id)).toBe('live');
    expect(await flagsOf(repost.id)).toHaveLength(0);
    expect(await hiddenAtOf(request.id)).toBeNull();
  });

  it('a person or office target hides nothing', async () => {
    const db = getTestDb();
    const request = await insertRemovalRequest(db, { kind: 'intimate_image' });
    const id = newId();
    const user = await insertUser(db, { id, avatarKey: avatarKeys(id, newId()).small });

    await expect(
      hide({
        requestId: request.id,
        target: { targetType: 'person', targetId: newId() },
        avatarUserId: user.id,
      }),
    ).resolves.toBe(false);

    const [row] = await db.select().from(users).where(eq(users.id, user.id));
    expect(row?.avatarKey).toBe(user.avatarKey);
    expect(await hiddenAtOf(request.id)).toBeNull();
  });

  it('an avatar moves to the pending slot with a flag and hidden_at', async () => {
    const db = getTestDb();
    const id = newId();
    const avatar = avatarKeys(id, newId()).small;
    const waiting = avatarKeys(id, newId()).small;
    const user = await insertUser(db, { id, avatarKey: avatar, avatarPendingKey: waiting });
    const request = await insertRemovalRequest(db, { kind: 'intimate_image' });

    await expect(
      hide({ requestId: request.id, target: null, avatarUserId: user.id }),
    ).resolves.toBe(true);

    const [row] = await db
      .select({ avatarKey: users.avatarKey, avatarPendingKey: users.avatarPendingKey })
      .from(users)
      .where(eq(users.id, user.id));
    // The waiting upload is displaced by the reported avatar.
    expect(row).toEqual({ avatarKey: null, avatarPendingKey: avatar });
    const flags = await flagsOf(user.id);
    expect(flags).toHaveLength(1);
    expect(flags[0]).toMatchObject({
      targetType: 'user',
      field: 'avatar',
      source: 'reports',
      label: 'intimate_image',
      verdict: 'hold',
    });
    expect(await hiddenAtOf(request.id)).toEqual(NOW);
  });

  it('a user with no avatar hides nothing', async () => {
    const db = getTestDb();
    const user = await insertUser(db, { avatarKey: null });
    const request = await insertRemovalRequest(db, { kind: 'intimate_image' });

    await expect(
      hide({ requestId: request.id, target: null, avatarUserId: user.id }),
    ).resolves.toBe(false);

    expect(await flagsOf(user.id)).toHaveLength(0);
    expect(await hiddenAtOf(request.id)).toBeNull();
  });

  it("runs in the caller's transaction: a rollback leaves nothing hidden", async () => {
    const db = getTestDb();
    const post = await insertPost(db, { status: 'live' });
    const request = await insertRemovalRequest(db, { kind: 'intimate_image' });

    await expect(
      db.transaction(async (tx) => {
        await hideForIntimateImageRequest(tx, {
          requestId: request.id,
          target: { targetType: 'post', targetId: post.id },
          avatarUserId: null,
          now: NOW,
        });
        throw new Rollback();
      }),
    ).rejects.toBeInstanceOf(Rollback);

    expect(await statusOf(post.id)).toBe('live');
    expect(await flagsOf(post.id)).toHaveLength(0);
    expect(await hiddenAtOf(request.id)).toBeNull();
  });
});
