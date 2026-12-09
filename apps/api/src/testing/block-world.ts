import { insertNotificationRows, likeRow } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import {
  insertComment,
  insertDeclaration,
  insertDistrict,
  insertFollow,
  insertJurisdiction,
  insertLike,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertPost,
  insertPostMedia,
  insertPostTag,
  insertUser,
  setUserDistricts,
} from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import type { TestApp } from './app.ts';
import { signIn } from './auth.ts';
import type { TestAuth } from './request.ts';

// TEST-block-visibility's world: three users who see each other everywhere a block can reach, so a
// case only has to block one pair to prove what disappears (D-236).

export type WorldUser = { id: string; handle: string; auth: TestAuth };

export type BlockWorld = {
  a: WorldUser;
  b: WorldUser;
  c: WorldUser;
  officeId: string;
  personId: string;
  posts: { a: string; b: string; c: string };
  comments: { aOnC: string; bOnC: string; bReplyToA: string };
};

const MINUTE_MS = 60_000;

async function worldUser(db: Db, handle: string): Promise<WorldUser> {
  // The factory's users are established: made 30 days before the real time, onboarding done.
  const row = await insertUser(db, { handle });
  return { id: row.id, handle, auth: await signIn(db, row, 'bearer') };
}

async function livePost(
  db: Db,
  authorId: string,
  createdAt: Date,
  caption: string,
): Promise<string> {
  const post = await insertPost(db, { authorId, createdAt, caption });
  await insertPostMedia(db, { postId: post.id, createdAt });
  return post.id;
}

/** Three established, onboarded users with live tagged posts, comments, follows, public declarations, likes and notifications of each other. */
export async function buildBlockWorld(
  _app: TestApp,
  db: Db,
  opts: { now: Date },
): Promise<BlockWorld> {
  const at = (minutesAgo: number): Date => new Date(opts.now.getTime() - minutesAgo * MINUTE_MS);
  const a = await worldUser(db, 'test_bw_a');
  const b = await worldUser(db, 'test_bw_b');
  const c = await worldUser(db, 'test_bw_c');

  // One office in a district of its own, held by one person; C lives in the district.
  const jurisdiction = await insertJurisdiction(db, { kind: 'city', name: 'Fixture Block City' });
  const district = await insertDistrict(db, { jurisdictionId: jurisdiction.id, level: 'local' });
  const office = await insertOffice(db, {
    jurisdictionId: jurisdiction.id,
    districtId: district.id,
  });
  const person = await insertPerson(db);
  await insertOfficeholder(db, { personId: person.id, officeId: office.id });
  await setUserDistricts(db, c.id, [district.id]);

  // One live post each with one finished image; A's and B's tag the office and the person.
  const posts = {
    a: await livePost(db, a.id, at(60), 'Fixture post by A.'),
    b: await livePost(db, b.id, at(59), 'Fixture post by B.'),
    c: await livePost(db, c.id, at(58), 'Fixture post by C.'),
  };
  for (const postId of [posts.a, posts.b]) {
    await insertPostTag(db, { postId, targetType: 'office', targetId: office.id });
    await insertPostTag(db, { postId, targetType: 'person', targetId: person.id });
  }

  // A and B comment on C's post, and B replies to A's comment.
  const aOnC = await insertComment(db, {
    postId: posts.c,
    authorId: a.id,
    body: 'Fixture comment by A.',
    createdAt: at(50),
  });
  const bOnC = await insertComment(db, {
    postId: posts.c,
    authorId: b.id,
    body: 'Fixture comment by B.',
    createdAt: at(49),
  });
  const bReplyToA = await insertComment(db, {
    postId: posts.c,
    authorId: b.id,
    parentId: aOnC.id,
    body: 'Fixture reply by B.',
    createdAt: at(48),
  });

  // Everyone follows everyone.
  for (const follower of [a, b, c]) {
    for (const target of [a, b, c]) {
      if (follower.id !== target.id) {
        await insertFollow(db, {
          followerId: follower.id,
          targetType: 'user',
          targetId: target.id,
        });
      }
    }
  }

  // A and B run for the office in public: listed by E-OFF-10 and among E-OFF-01's runners.
  await insertDeclaration(db, {
    userId: a.id,
    officeId: office.id,
    public: true,
    createdAt: at(40),
  });
  await insertDeclaration(db, {
    userId: b.id,
    officeId: office.id,
    public: true,
    createdAt: at(39),
  });

  // Likes of each other's posts, and the like notifications they gave.
  const liked: Array<{ liker: WorldUser; author: WorldUser; postId: string }> = [
    { liker: b, author: a, postId: posts.a },
    { liker: a, author: b, postId: posts.b },
    { liker: a, author: c, postId: posts.c },
    { liker: b, author: c, postId: posts.c },
  ];
  const day = opts.now.toISOString().slice(0, 10);
  for (const { liker, postId } of liked) {
    await insertLike(db, { userId: liker.id, postId, createdAt: at(30) });
  }
  await db.transaction((tx) =>
    insertNotificationRows(
      tx,
      liked.map(({ liker, author, postId }) => ({
        ...likeRow({ postId, actorId: liker.id, utcDate: day }),
        id: newId(),
        userId: author.id,
      })),
    ),
  );

  return {
    a,
    b,
    c,
    officeId: office.id,
    personId: person.id,
    posts,
    comments: { aOnC: aOnC.id, bOnC: bOnC.id, bReplyToA: bReplyToA.id },
  };
}

async function expectOk(
  response: Awaited<ReturnType<TestApp['request']['post']>>,
  what: string,
): Promise<void> {
  if (response.status !== 200) {
    throw new Error(`${what} answered ${String(response.status)}: ${await response.text()}`);
  }
}

/** `blocker` blocks `blocked` through `POST /v1/users/:id/block`. */
export async function blockBetween(
  app: TestApp,
  blocker: WorldUser,
  blocked: WorldUser,
): Promise<void> {
  await expectOk(
    await app.request.post(`/v1/users/${blocked.id}/block`, { auth: blocker.auth }),
    'The block',
  );
}

/** `blocker` lifts the block through `DELETE /v1/users/:id/block`. */
export async function unblockBetween(
  app: TestApp,
  blocker: WorldUser,
  blocked: WorldUser,
): Promise<void> {
  await expectOk(
    await app.request.delete(`/v1/users/${blocked.id}/block`, { auth: blocker.auth }),
    'The unblock',
  );
}
