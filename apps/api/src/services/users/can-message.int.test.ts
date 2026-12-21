import type { Db } from '@citizenrun/db';
import { insertBlock, insertConversation, insertFollow, insertUser } from '@citizenrun/db/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { canMessage } from './can-message.ts';

// L-can-message: whether a profile shows the Message button.
const DAY_MS = 24 * 60 * 60 * 1000;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

type Policy = 'everyone' | 'following' | 'none';

async function profileUser(dmPolicy: Policy): Promise<string> {
  return (await insertUser(testApp.deps.db, { dmPolicy })).id;
}

async function viewer(): Promise<string> {
  return (await insertUser(testApp.deps.db)).id;
}

function check(viewerId: string | null, profileUserId: string, dmsOpen = true): Promise<boolean> {
  return canMessage(testApp.deps.db, { viewerId, profileUserId, dmsOpen });
}

async function follow(followerId: string, targetId: string): Promise<void> {
  await insertFollow(testApp.deps.db, { followerId, targetType: 'user', targetId });
}

/** A database handle that fails any use, so a check that queries it fails. */
function noQueries(): Db {
  return new Proxy(testApp.deps.db, {
    get() {
      throw new Error('canMessage queried the database.');
    },
  });
}

describe('canMessage', () => {
  it('everyone allows', async () => {
    const profile = await profileUser('everyone');
    expect(await check(await viewer(), profile)).toBe(true);
    // A follow either way changes nothing.
    const fan = await viewer();
    await follow(fan, profile);
    expect(await check(fan, profile)).toBe(true);
  });

  it('following allows only when the profile user follows the viewer', async () => {
    const profile = await profileUser('following');
    const followed = await viewer();
    const follower = await viewer();
    await follow(profile, followed);
    await follow(follower, profile);
    expect(await check(followed, profile)).toBe(true);
    // The viewer following the profile user is not enough.
    expect(await check(follower, profile)).toBe(false);
    expect(await check(await viewer(), profile)).toBe(false);
  });

  it('none refuses', async () => {
    const profile = await profileUser('none');
    const followed = await viewer();
    await follow(profile, followed);
    expect(await check(followed, profile)).toBe(false);
    expect(await check(await viewer(), profile)).toBe(false);
  });

  it('none with an active conversation allows', async () => {
    const profile = await profileUser('none');
    const partner = await viewer();
    await insertConversation(testApp.deps.db, { users: [partner, profile] });
    expect(await check(partner, profile)).toBe(true);
    // The pair is matched in either order.
    const other = await viewer();
    await insertConversation(testApp.deps.db, { users: [profile, other] });
    expect(await check(other, profile)).toBe(true);
  });

  it('a block either way refuses', async () => {
    const profile = await profileUser('everyone');
    const blocker = await viewer();
    const blocked = await viewer();
    await insertBlock(testApp.deps.db, { blockerId: blocker, blockedId: profile });
    await insertBlock(testApp.deps.db, { blockerId: profile, blockedId: blocked });
    // An active conversation does not outweigh a block.
    await insertConversation(testApp.deps.db, { users: [blocker, profile] });
    await insertConversation(testApp.deps.db, { users: [blocked, profile] });
    expect(await check(blocker, profile)).toBe(false);
    expect(await check(blocked, profile)).toBe(false);
  });

  it('dms_open off refuses', async () => {
    const profile = await profileUser('everyone');
    const partner = await viewer();
    await insertConversation(testApp.deps.db, { users: [partner, profile] });
    expect(await check(partner, profile, false)).toBe(false);
    expect(
      await canMessage(noQueries(), { viewerId: partner, profileUserId: profile, dmsOpen: false }),
    ).toBe(false);
  });

  it('logged out and self are false without a query', async () => {
    const profile = await profileUser('everyone');
    const db = noQueries();
    expect(await canMessage(db, { viewerId: null, profileUserId: profile, dmsOpen: true })).toBe(
      false,
    );
    expect(await canMessage(db, { viewerId: profile, profileUserId: profile, dmsOpen: true })).toBe(
      false,
    );
    // The guard is real: a signed-in viewer reaches the database.
    await expect(
      canMessage(db, { viewerId: await viewer(), profileUserId: profile, dmsOpen: true }),
    ).rejects.toThrow('canMessage queried the database.');
  });

  it('a request or declined conversation does not count as active', async () => {
    const profile = await profileUser('none');
    const requester = await viewer();
    const declined = await viewer();
    await insertConversation(testApp.deps.db, {
      users: [requester, profile],
      status: 'request',
      requestedBy: requester,
    });
    await insertConversation(testApp.deps.db, {
      users: [declined, profile],
      status: 'declined',
      requestedBy: declined,
      declinedAt: new Date(testApp.deps.clock.now().getTime() - DAY_MS),
    });
    expect(await check(requester, profile)).toBe(false);
    expect(await check(declined, profile)).toBe(false);
  });

  it('an unknown profile user is false', async () => {
    expect(await check(await viewer(), '00000000-0000-7000-8000-00000000ffff')).toBe(false);
  });
});
