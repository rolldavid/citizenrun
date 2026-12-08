import {
  getTestDb,
  insertBlock,
  insertFollow,
  insertPerson,
  insertPost,
  insertPostTag,
  insertUser,
} from '@citizenrun/db/testing';
import { describe, expect, it } from 'vitest';
import { adminRecipients, socialRecipient, tagRecipients } from './social-recipients.ts';

// The recipients of the social events (J-notify.event steps 2 and 3, R-139, CTL-49).

const SUSPENDED = { status: 'suspended', suspendedAt: new Date('2027-02-01T00:00:00Z') };

describe('socialRecipient', () => {
  it('the actor is never their own recipient', async () => {
    const user = await insertUser(getTestDb());
    expect(await socialRecipient(getTestDb(), { actorId: user.id, recipientId: user.id })).toBe(
      null,
    );
  });

  it('an active pair yields the recipient and their settings', async () => {
    const db = getTestDb();
    const actor = await insertUser(db);
    const recipient = await insertUser(db, {
      notificationSettings: { like: { push: false, email: false } },
    });
    expect(await socialRecipient(db, { actorId: actor.id, recipientId: recipient.id })).toEqual({
      userId: recipient.id,
      notificationSettings: { like: { push: false, email: false } },
    });
  });

  it('a blocked pair yields no recipient, either direction', async () => {
    const db = getTestDb();
    const a = await insertUser(db);
    const b = await insertUser(db);
    const c = await insertUser(db);
    const d = await insertUser(db);
    // a blocks b; d blocks c.
    await insertBlock(db, { blockerId: a.id, blockedId: b.id });
    await insertBlock(db, { blockerId: d.id, blockedId: c.id });
    expect(await socialRecipient(db, { actorId: b.id, recipientId: a.id })).toBeNull();
    expect(await socialRecipient(db, { actorId: a.id, recipientId: b.id })).toBeNull();
    expect(await socialRecipient(db, { actorId: c.id, recipientId: d.id })).toBeNull();
    expect(await socialRecipient(db, { actorId: d.id, recipientId: c.id })).toBeNull();
    // Unrelated pairs are unaffected.
    expect(await socialRecipient(db, { actorId: a.id, recipientId: c.id })).not.toBeNull();
  });

  it('a suspended actor or recipient yields none', async () => {
    const db = getTestDb();
    const active = await insertUser(db);
    const suspended = await insertUser(db, SUSPENDED);
    expect(await socialRecipient(db, { actorId: suspended.id, recipientId: active.id })).toBeNull();
    expect(await socialRecipient(db, { actorId: active.id, recipientId: suspended.id })).toBeNull();
  });
});

describe('tagRecipients', () => {
  it('tags reach tagged users and claimed owners once', async () => {
    const db = getTestDb();
    const author = await insertUser(db);
    const tagged = await insertUser(db);
    const owner = await insertUser(db);
    const both = await insertUser(db);
    const post = await insertPost(db, { authorId: author.id });
    const claimed = await insertPerson(db, { claimedBy: owner.id });
    const claimedByBoth = await insertPerson(db, { claimedBy: both.id });
    const unclaimed = await insertPerson(db);
    await insertPostTag(db, { postId: post.id, targetType: 'user', targetId: tagged.id });
    await insertPostTag(db, { postId: post.id, targetType: 'person', targetId: claimed.id });
    await insertPostTag(db, { postId: post.id, targetType: 'person', targetId: unclaimed.id });
    // Reached as a tagged user and as the owner of a tagged person.
    await insertPostTag(db, { postId: post.id, targetType: 'user', targetId: both.id });
    await insertPostTag(db, { postId: post.id, targetType: 'person', targetId: claimedByBoth.id });
    // An office tag reaches no one.
    await insertPostTag(db, { postId: post.id, targetType: 'office' });
    // The author tagging their own account is never told.
    await insertPostTag(db, { postId: post.id, targetType: 'user', targetId: author.id });

    const found = await tagRecipients(db, { postId: post.id, authorId: author.id });
    expect(found.map((recipient) => recipient.userId).sort()).toEqual(
      [tagged.id, owner.id, both.id].sort(),
    );
  });

  it('tag_policy none and following without a follow back are left out', async () => {
    const db = getTestDb();
    const author = await insertUser(db);
    const none = await insertUser(db, { tagPolicy: 'none' });
    const followingNo = await insertUser(db, { tagPolicy: 'following' });
    const followingYes = await insertUser(db, { tagPolicy: 'following' });
    await insertFollow(db, {
      followerId: followingYes.id,
      targetType: 'user',
      targetId: author.id,
    });
    // The author following them is not the test: the tagged user must follow the author.
    await insertFollow(db, { followerId: author.id, targetType: 'user', targetId: followingNo.id });
    const post = await insertPost(db, { authorId: author.id });
    for (const user of [none, followingNo, followingYes]) {
      await insertPostTag(db, { postId: post.id, targetType: 'user', targetId: user.id });
    }
    const found = await tagRecipients(db, { postId: post.id, authorId: author.id });
    expect(found.map((recipient) => recipient.userId)).toEqual([followingYes.id]);
  });

  it('blocked, suspended and retired targets are left out', async () => {
    const db = getTestDb();
    const author = await insertUser(db);
    const blocker = await insertUser(db);
    const suspended = await insertUser(db, SUSPENDED);
    const retiredOwner = await insertUser(db);
    await insertBlock(db, { blockerId: blocker.id, blockedId: author.id });
    const retired = await insertPerson(db, {
      claimedBy: retiredOwner.id,
      retiredAt: new Date('2027-01-01T00:00:00Z'),
    });
    const post = await insertPost(db, { authorId: author.id });
    await insertPostTag(db, { postId: post.id, targetType: 'user', targetId: blocker.id });
    await insertPostTag(db, { postId: post.id, targetType: 'user', targetId: suspended.id });
    await insertPostTag(db, { postId: post.id, targetType: 'person', targetId: retired.id });
    expect(await tagRecipients(db, { postId: post.id, authorId: author.id })).toEqual([]);
  });
});

describe('adminRecipients', () => {
  it('admins are the active admin users', async () => {
    const db = getTestDb();
    const admins = [
      await insertUser(db, { role: 'admin' }),
      await insertUser(db, { role: 'admin' }),
    ];
    await insertUser(db);
    await insertUser(db, { role: 'admin', ...SUSPENDED });
    const found = await adminRecipients(db);
    expect(found.map((recipient) => recipient.userId)).toEqual(
      admins.map((admin) => admin.id).sort(),
    );
  });
});
