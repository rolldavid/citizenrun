import { follows, postTags } from '@citizenrun/db';
import {
  insertFollow,
  insertOffice,
  insertPerson,
  insertPost,
  insertPostTag,
  insertUser,
} from '@citizenrun/db/testing';
import { asc } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { applyBlockCleanup } from './block-cleanup.ts';

// L-block-cleanup steps 1 and 2 (R-139): follows both ways and the tags each put on the other,
// of the users and of the persons they own, and nothing else.

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

type Edge = { from: string; type: string; to: string };

async function allFollows(): Promise<Edge[]> {
  const rows = await testApp.deps.db
    .select()
    .from(follows)
    .orderBy(asc(follows.followerId), asc(follows.targetType), asc(follows.targetId));
  return rows.map((row) => ({ from: row.followerId, type: row.targetType, to: row.targetId }));
}

async function allTags(): Promise<Edge[]> {
  const rows = await testApp.deps.db
    .select()
    .from(postTags)
    .orderBy(asc(postTags.postId), asc(postTags.targetType), asc(postTags.targetId));
  return rows.map((row) => ({ from: row.postId, type: row.targetType, to: row.targetId }));
}

function without(edges: readonly Edge[], removed: readonly Edge[]): Edge[] {
  return edges.filter(
    (edge) =>
      !removed.some(
        (gone) => gone.from === edge.from && gone.type === edge.type && gone.to === edge.to,
      ),
  );
}

async function follow(edge: Edge): Promise<Edge> {
  await insertFollow(testApp.deps.db, {
    followerId: edge.from,
    targetType: edge.type,
    targetId: edge.to,
  });
  return edge;
}

async function tag(edge: Edge): Promise<Edge> {
  await insertPostTag(testApp.deps.db, {
    postId: edge.from,
    targetType: edge.type,
    targetId: edge.to,
  });
  return edge;
}

async function cleanup(a: string, b: string): Promise<void> {
  await testApp.deps.db.transaction((tx) => applyBlockCleanup(tx, { a, b }));
}

describe('applyBlockCleanup', () => {
  it('steps 1 and 2 act on the pair only', async () => {
    const { db } = testApp.deps;
    const a = (await insertUser(db)).id;
    const b = (await insertUser(db)).id;
    const c = (await insertUser(db)).id;
    const pa = (await insertPerson(db, { claimedBy: a })).id;
    const pb = (await insertPerson(db, { claimedBy: b })).id;
    const pc = (await insertPerson(db, { claimedBy: c })).id;
    // A retired person no one owns, followed by a.
    const oldPb = (await insertPerson(db, { retiredAt: new Date() })).id;
    const office = (await insertOffice(db)).id;
    const removedFollows = [
      await follow({ from: a, type: 'user', to: b }),
      await follow({ from: a, type: 'person', to: pb }),
      await follow({ from: b, type: 'user', to: a }),
      await follow({ from: b, type: 'person', to: pa }),
    ];
    await follow({ from: a, type: 'person', to: oldPb });
    await follow({ from: a, type: 'user', to: c });
    await follow({ from: a, type: 'person', to: pc });
    await follow({ from: a, type: 'office', to: office });
    await follow({ from: b, type: 'user', to: c });
    await follow({ from: c, type: 'user', to: a });
    await follow({ from: c, type: 'person', to: pb });
    const postA = (await insertPost(db, { authorId: a })).id;
    const postB = (await insertPost(db, { authorId: b })).id;
    const postC = (await insertPost(db, { authorId: c })).id;
    const removedTags = [
      await tag({ from: postA, type: 'user', to: b }),
      await tag({ from: postA, type: 'person', to: pb }),
      await tag({ from: postB, type: 'user', to: a }),
      await tag({ from: postB, type: 'person', to: pa }),
    ];
    await tag({ from: postA, type: 'user', to: a });
    await tag({ from: postA, type: 'person', to: pa });
    await tag({ from: postA, type: 'user', to: c });
    await tag({ from: postA, type: 'office', to: office });
    await tag({ from: postB, type: 'person', to: pc });
    await tag({ from: postC, type: 'user', to: a });
    await tag({ from: postC, type: 'user', to: b });
    await tag({ from: postC, type: 'person', to: pb });
    const followsBefore = await allFollows();
    const tagsBefore = await allTags();
    await cleanup(a, b);
    expect(await allFollows()).toEqual(without(followsBefore, removedFollows));
    expect(await allTags()).toEqual(without(tagsBefore, removedTags));
  });

  it('a pair with no claimed persons deletes the user follows and tags', async () => {
    const { db } = testApp.deps;
    const a = (await insertUser(db)).id;
    const b = (await insertUser(db)).id;
    const someone = (await insertPerson(db)).id;
    const removedFollows = [
      await follow({ from: a, type: 'user', to: b }),
      await follow({ from: b, type: 'user', to: a }),
    ];
    const keptFollow = await follow({ from: a, type: 'person', to: someone });
    const postA = (await insertPost(db, { authorId: a })).id;
    const postB = (await insertPost(db, { authorId: b })).id;
    await tag({ from: postA, type: 'user', to: b });
    await tag({ from: postB, type: 'user', to: a });
    const keptTag = await tag({ from: postB, type: 'person', to: someone });
    expect(removedFollows).toHaveLength(2);
    await cleanup(b, a);
    expect(await allFollows()).toEqual([keptFollow]);
    expect(await allTags()).toEqual([keptTag]);
  });

  it('a run on a pair with nothing to clean changes nothing', async () => {
    const { db } = testApp.deps;
    const a = (await insertUser(db)).id;
    const b = (await insertUser(db)).id;
    const c = (await insertUser(db)).id;
    await insertPerson(db, { claimedBy: a });
    await follow({ from: a, type: 'user', to: c });
    await follow({ from: c, type: 'user', to: b });
    const postC = (await insertPost(db, { authorId: c })).id;
    await tag({ from: postC, type: 'user', to: a });
    await tag({ from: postC, type: 'user', to: b });
    const followsBefore = await allFollows();
    const tagsBefore = await allTags();
    await cleanup(a, b);
    await cleanup(a, b);
    expect(await allFollows()).toEqual(followsBefore);
    expect(await allTags()).toEqual(tagsBefore);
  });
});
