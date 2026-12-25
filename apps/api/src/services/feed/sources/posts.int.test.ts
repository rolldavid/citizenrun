import { officeTypes, postTags, posts } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import {
  idAt,
  insertBlock,
  insertCandidacy,
  insertDistrict,
  insertElection,
  insertFollow,
  insertJurisdiction,
  insertOffice,
  insertPerson,
  insertPost,
  insertPostMedia,
  insertPostTag,
  insertRepost,
  insertUser,
  makePost,
  setOfficeIssues,
  setUserDistricts,
  setUserIssues,
} from '@citizenrun/db/testing';
import { FEED_CONSTANTS, postItemKey, shareItemKey } from '@citizenrun/shared';
import type { FeedCandidate } from '@citizenrun/shared';
import { asc, eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../../testing/app.ts';
import { followPosts, issuePosts, taggedPosts } from './posts.ts';
import { loadViewerContext } from './viewer-context.ts';
import type { ViewerContext } from './viewer-context.ts';

// The post sources S1 to S3 (L-feed-sources). Time is the real clock; posts are placed in the past
// through their created_at, which gives their ids (idAt), and authors are factory users made 30
// days earlier, so establishedAuthor (the database's clock) admits them unless a case says not.

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const R = FEED_CONSTANTS.relationship;
const CAPS = FEED_CONSTANTS.sources;

type Source = (tx: Tx, ctx: ViewerContext, now: Date) => Promise<FeedCandidate[]>;

let db: Db;

beforeEach(async () => {
  db = (await createTestApp()).deps.db;
});

function ago(ms: number): Date {
  return new Date(Date.now() - ms);
}

async function run(source: Source, viewerId: string): Promise<FeedCandidate[]> {
  const now = new Date();
  return db.transaction(async (tx) => source(tx, await loadViewerContext(tx, viewerId, now), now));
}

function byKey(list: readonly FeedCandidate[], key: string): FeedCandidate {
  const found = list.find((candidate) => candidate.key === key);
  if (found === undefined) {
    throw new Error('No candidate has the key.');
  }
  return found;
}

function keys(list: readonly FeedCandidate[]): string[] {
  return list.map((candidate) => candidate.key);
}

/** `count` live posts by the author, one minute apart, ending an hour ago; each tags the office when given. */
async function manyPosts(authorId: string, count: number, officeId?: string): Promise<string[]> {
  const rows = Array.from({ length: count }, (_, i) => {
    const createdAt = ago(HOUR_MS + i * 60_000);
    return makePost({ authorId, createdAt, id: idAt(createdAt) });
  });
  await db.insert(posts).values(rows);
  if (officeId !== undefined) {
    await db
      .insert(postTags)
      .values(rows.map((row) => ({ postId: row.id, targetType: 'office', targetId: officeId })));
  }
  return rows.map((row) => row.id);
}

async function issueIds(count: number): Promise<string[]> {
  const rows = await db.execute<{ id: string }>(
    sql`select id from issues order by sort limit ${count}`,
    'objects',
  );
  return rows.map((row) => row.id);
}

/** An office in a new district of a new jurisdiction of the state. */
async function officeIn(
  state: string,
  districtId?: string,
): Promise<{ id: string; districtId: string }> {
  const jurisdiction = await insertJurisdiction(db, { state });
  const district = districtId ?? (await insertDistrict(db, { jurisdictionId: jurisdiction.id })).id;
  const office = await insertOffice(db, {
    jurisdictionId: jurisdiction.id,
    districtId: district,
    state,
  });
  return { id: office.id, districtId: office.districtId };
}

describe('S1 follow posts', () => {
  it('S1 takes followed users and claimed users of followed people', async () => {
    const viewer = await insertUser(db);
    const u = await insertUser(db);
    const w = await insertUser(db);
    const p = await insertPerson(db, { claimedBy: w.id });
    await insertFollow(db, { followerId: viewer.id, targetType: 'user', targetId: u.id });
    await insertFollow(db, { followerId: viewer.id, targetType: 'person', targetId: p.id });
    const ofU = await insertPost(db, { authorId: u.id, createdAt: ago(DAY_MS) });
    const ofW = await insertPost(db, { authorId: w.id, createdAt: ago(2 * DAY_MS) });
    const old = await insertPost(db, { authorId: u.id, createdAt: ago(15 * DAY_MS) });
    const list = await run(followPosts, viewer.id);
    expect(keys(list)).toEqual([postItemKey(ofU.id), postItemKey(ofW.id)]);
    expect(keys(list)).not.toContain(postItemKey(old.id));
    for (const candidate of list) {
      expect(candidate.r).toBe(R.followedAccount);
      expect(candidate.fromFollow).toBe(true);
      expect(candidate.authorFollowed).toBe(true);
      expect(candidate.source).toBe('follow_posts');
      expect(candidate.cardType).toBe('post');
      expect(candidate.officeIds).toEqual([]);
    }
    expect(byKey(list, postItemKey(ofU.id)).ageHours).toBeGreaterThanOrEqual(24);
  });

  it('S1 caps at 200', async () => {
    const viewer = await insertUser(db);
    const u = await insertUser(db);
    await insertFollow(db, { followerId: viewer.id, targetType: 'user', targetId: u.id });
    const ids = await manyPosts(u.id, CAPS.followPostsCap + 1);
    const list = await run(followPosts, viewer.id);
    const newest = [...ids].sort().reverse().slice(0, CAPS.followPostsCap);
    expect(list).toHaveLength(CAPS.followPostsCap);
    expect(list.map((candidate) => candidate.postId)).toEqual(newest);
  });

  it('S1 repost and office share ids', async () => {
    const viewer = await insertUser(db);
    const u = await insertUser(db);
    await insertFollow(db, { followerId: viewer.id, targetType: 'user', targetId: u.id });
    const original = await insertPost(db, { createdAt: ago(3 * DAY_MS) });
    const repost = await insertRepost(db, {
      original: original.id,
      authorId: u.id,
      createdAt: ago(DAY_MS),
    });
    const office = await insertOffice(db);
    const share = await insertPost(db, {
      authorId: u.id,
      sharedOfficeId: office.id,
      createdAt: ago(2 * DAY_MS),
    });
    const list = await run(followPosts, viewer.id);
    const asRepost = byKey(list, postItemKey(original.id));
    expect(asRepost.cardType).toBe('repost');
    expect(asRepost.postId).toBe(original.id);
    expect(asRepost.repostIds).toEqual([repost.id]);
    const asShare = byKey(list, shareItemKey(share.id));
    expect(asShare.cardType).toBe('office_share');
    expect(asShare.postId).toBe(share.id);
    expect(asShare.repostIds).toEqual([]);
    expect(asShare.mediaCount).toBe(0);
    expect(asShare.isVideo).toBe(false);
  });

  it('S1 reason refs', async () => {
    const viewer = await insertUser(db);
    const u = await insertUser(db);
    const w = await insertUser(db);
    const both = await insertUser(db);
    const p = await insertPerson(db, { claimedBy: w.id });
    const pBoth = await insertPerson(db, { claimedBy: both.id });
    await insertFollow(db, { followerId: viewer.id, targetType: 'user', targetId: u.id });
    await insertFollow(db, { followerId: viewer.id, targetType: 'person', targetId: p.id });
    await insertFollow(db, { followerId: viewer.id, targetType: 'user', targetId: both.id });
    await insertFollow(db, { followerId: viewer.id, targetType: 'person', targetId: pBoth.id });
    const ofU = await insertPost(db, { authorId: u.id, createdAt: ago(DAY_MS) });
    const ofW = await insertPost(db, { authorId: w.id, createdAt: ago(DAY_MS) });
    const ofBoth = await insertPost(db, { authorId: both.id, createdAt: ago(DAY_MS) });
    const list = await run(followPosts, viewer.id);
    expect(byKey(list, postItemKey(ofU.id)).reasonRefs).toEqual({
      follow: { type: 'user', id: u.id },
      district: null,
      state: null,
    });
    expect(byKey(list, postItemKey(ofW.id)).reasonRefs).toEqual({
      follow: { type: 'person', id: p.id },
      district: null,
      state: null,
    });
    expect(byKey(list, postItemKey(ofBoth.id)).reasonRefs.follow).toEqual({
      type: 'user',
      id: both.id,
    });
  });
});

describe('S2 tagged and district-candidate posts', () => {
  it('S2 leaves out a candidate of an election after the last day of its government', async () => {
    const viewer = await insertUser(db);
    const home = await officeIn('ZX');
    await setUserDistricts(db, viewer.id, [home.districtId]);
    const runner = await insertUser(db);
    const person = await insertPerson(db, { claimedBy: runner.id });
    const election = await insertElection(db, { officeId: home.id, electionDate: '2099-11-03' });
    await insertCandidacy(db, { personId: person.id, electionId: election.id, status: 'filed' });
    const post = await insertPost(db, { authorId: runner.id, createdAt: ago(DAY_MS) });
    const endOn = (day: string) =>
      db.execute(
        sql`update jurisdictions set ended_on = ${day}::date
            where id = (select jurisdiction_id from offices where id = ${home.id}::uuid)`,
      );
    await endOn('2099-11-03');
    expect((await run(taggedPosts, viewer.id)).map((c) => c.key)).toEqual([postItemKey(post.id)]);
    await endOn('2099-11-02');
    expect(await run(taggedPosts, viewer.id)).toEqual([]);
  });

  it('S2 tags of followed offices and people, and district candidates', async () => {
    const viewer = await insertUser(db);
    const home = await officeIn('ZX');
    await setUserDistricts(db, viewer.id, [home.districtId]);
    const o1 = await insertOffice(db);
    const o2 = await insertOffice(db);
    const followedPerson = await insertPerson(db);
    for (const office of [o1, o2]) {
      await insertFollow(db, { followerId: viewer.id, targetType: 'office', targetId: office.id });
    }
    await insertFollow(db, {
      followerId: viewer.id,
      targetType: 'person',
      targetId: followedPerson.id,
    });
    const author = await insertUser(db);
    const tagsBoth = await insertPost(db, { authorId: author.id, createdAt: ago(DAY_MS) });
    await insertPostTag(db, { postId: tagsBoth.id, targetId: o1.id });
    await insertPostTag(db, { postId: tagsBoth.id, targetId: o2.id });
    const tagsPerson = await insertPost(db, { authorId: author.id, createdAt: ago(DAY_MS) });
    await insertPostTag(db, {
      postId: tagsPerson.id,
      targetType: 'person',
      targetId: followedPerson.id,
    });
    // (b): the claimed user of a person with a filed candidacy for a future election of a district office.
    const runner = await insertUser(db);
    const runnerPerson = await insertPerson(db, { claimedBy: runner.id });
    const election = await insertElection(db, { officeId: home.id });
    await insertCandidacy(db, {
      personId: runnerPerson.id,
      electionId: election.id,
      status: 'filed',
    });
    const byRunner = await insertPost(db, { authorId: runner.id, createdAt: ago(DAY_MS) });
    const byRunnerTagged = await insertPost(db, { authorId: runner.id, createdAt: ago(DAY_MS) });
    await insertPostTag(db, { postId: byRunnerTagged.id, targetId: o1.id });

    const list = await run(taggedPosts, viewer.id);
    const smallest = [o1.id, o2.id].sort()[0];
    const a = byKey(list, postItemKey(tagsBoth.id));
    expect(a.r).toBe(R.followedOffice);
    expect(a.source).toBe('tagged_posts');
    expect(a.fromFollow).toBe(false);
    expect(a.reasonRefs).toEqual({
      follow: { type: 'office', id: smallest },
      district: null,
      state: null,
    });
    expect(byKey(list, postItemKey(tagsPerson.id)).reasonRefs.follow).toEqual({
      type: 'person',
      id: followedPerson.id,
    });
    const b = byKey(list, postItemKey(byRunner.id));
    expect(b.r).toBe(R.district);
    expect(b.reasonRefs).toEqual({ follow: null, district: home.districtId, state: null });
    const merged = list.filter((candidate) => candidate.key === postItemKey(byRunnerTagged.id));
    expect(merged).toHaveLength(1);
    expect(merged[0]?.r).toBe(R.followedOffice);
    expect(list.map((candidate) => candidate.postId)).toEqual(
      list
        .map((candidate) => candidate.postId)
        .sort()
        .reverse(),
    );
  });

  it('S2 and S3 leave out new authors', async () => {
    const viewer = await insertUser(db);
    const [issueId = ''] = await issueIds(1);
    await setUserIssues(db, viewer.id, [{ issueId }]);
    const office = await insertOffice(db);
    await setOfficeIssues(db, office.id, [{ issueId, relevance: 2 }]);
    await insertFollow(db, { followerId: viewer.id, targetType: 'office', targetId: office.id });
    const young = await insertUser(db, { createdAt: ago(6 * DAY_MS) });
    const older = await insertUser(db, { createdAt: ago(8 * DAY_MS) });
    const ofYoung = await insertPost(db, { authorId: young.id, createdAt: ago(HOUR_MS) });
    const ofOlder = await insertPost(db, { authorId: older.id, createdAt: ago(HOUR_MS) });
    for (const post of [ofYoung, ofOlder]) {
      await insertPostTag(db, { postId: post.id, targetId: office.id });
    }
    for (const source of [taggedPosts, issuePosts]) {
      const list = keys(await run(source, viewer.id));
      expect(list).not.toContain(postItemKey(ofYoung.id));
      expect(list).toContain(postItemKey(ofOlder.id));
    }
  });

  it('S2 caps at 100', async () => {
    const viewer = await insertUser(db);
    const office = await insertOffice(db);
    await insertFollow(db, { followerId: viewer.id, targetType: 'office', targetId: office.id });
    const author = await insertUser(db);
    const ids = await manyPosts(author.id, CAPS.taggedPostsCap + 1, office.id);
    const list = await run(taggedPosts, viewer.id);
    expect(list).toHaveLength(CAPS.taggedPostsCap);
    expect(list.map((candidate) => candidate.postId)).toEqual(
      [...ids].sort().reverse().slice(0, CAPS.taggedPostsCap),
    );
  });
});

describe('S3 issue-tagged posts', () => {
  it('S3 caps at 50', async () => {
    const viewer = await insertUser(db);
    const [issueId = ''] = await issueIds(1);
    await setUserIssues(db, viewer.id, [{ issueId }]);
    const office = await insertOffice(db);
    await setOfficeIssues(db, office.id, [{ issueId, relevance: 1 }]);
    const author = await insertUser(db);
    await manyPosts(author.id, CAPS.issuePostsCap + 1, office.id);
    expect(await run(issuePosts, viewer.id)).toHaveLength(CAPS.issuePostsCap);
  });

  it('S3 tiers', async () => {
    const viewer = await insertUser(db);
    const [issueId = '', otherIssue = ''] = await issueIds(2);
    await setUserIssues(db, viewer.id, [{ issueId }]);
    const home = await officeIn('ZX');
    await setUserDistricts(db, viewer.id, [home.districtId]);
    const inState = await officeIn('ZX');
    const elsewhere = await officeIn('ZY');
    const unmatched = await officeIn('ZX');
    for (const office of [home, inState, elsewhere]) {
      await setOfficeIssues(db, office.id, [{ issueId, relevance: 1 }]);
    }
    await setOfficeIssues(db, unmatched.id, [{ issueId: otherIssue, relevance: 3 }]);
    const author = await insertUser(db);
    // The newest post is the nation tier, so the order is by tier, not by id.
    const tagged: string[] = [];
    for (const [i, office] of [home, inState, elsewhere, unmatched].entries()) {
      const post = await insertPost(db, { authorId: author.id, createdAt: ago((5 - i) * HOUR_MS) });
      await insertPostTag(db, { postId: post.id, targetId: office.id });
      tagged.push(post.id);
    }
    const list = await run(issuePosts, viewer.id);
    expect(list.map((candidate) => candidate.postId)).toEqual(tagged.slice(0, 3));
    expect(list.map((candidate) => candidate.r)).toEqual([R.district, R.state, R.nation]);
    expect(list.map((candidate) => candidate.reasonRefs)).toEqual([
      { follow: null, district: home.districtId, state: null },
      { follow: null, district: null, state: 'ZX' },
      { follow: null, district: null, state: null },
    ]);
    expect(list.every((candidate) => candidate.source === 'issue_posts')).toBe(true);
  });
});

describe('every post source', () => {
  it('blocked, removed and held posts never come back', async () => {
    const viewer = await insertUser(db);
    const [issueId = ''] = await issueIds(1);
    await setUserIssues(db, viewer.id, [{ issueId }]);
    const office = await insertOffice(db);
    await setOfficeIssues(db, office.id, [{ issueId, relevance: 2 }]);
    await insertFollow(db, { followerId: viewer.id, targetType: 'office', targetId: office.id });
    const blockedByViewer = await insertUser(db);
    const blockerOfViewer = await insertUser(db);
    const friend = await insertUser(db);
    for (const user of [blockedByViewer, blockerOfViewer, friend]) {
      await insertFollow(db, { followerId: viewer.id, targetType: 'user', targetId: user.id });
    }
    await insertBlock(db, { blockerId: viewer.id, blockedId: blockedByViewer.id });
    await insertBlock(db, { blockerId: blockerOfViewer.id, blockedId: viewer.id });
    const heldOriginal = await insertPost(db, { status: 'held', createdAt: ago(2 * DAY_MS) });
    const hidden = [
      await insertPost(db, { authorId: blockedByViewer.id, createdAt: ago(DAY_MS) }),
      await insertPost(db, { authorId: blockerOfViewer.id, createdAt: ago(DAY_MS) }),
      await insertPost(db, { authorId: friend.id, status: 'held', createdAt: ago(DAY_MS) }),
      await insertPost(db, { authorId: friend.id, status: 'removed', createdAt: ago(DAY_MS) }),
      await insertRepost(db, {
        original: heldOriginal.id,
        authorId: friend.id,
        createdAt: ago(DAY_MS),
      }),
    ];
    const shown = await insertPost(db, { authorId: friend.id, createdAt: ago(DAY_MS) });
    for (const post of [...hidden, heldOriginal, shown]) {
      await insertPostTag(db, { postId: post.id, targetId: office.id });
    }
    const hiddenIds = new Set([...hidden.map((post) => post.id), heldOriginal.id]);
    for (const source of [followPosts, taggedPosts, issuePosts]) {
      const list = await run(source, viewer.id);
      expect(list.map((candidate) => candidate.postId)).toContain(shown.id);
      for (const candidate of list) {
        expect(hiddenIds.has(candidate.postId ?? '')).toBe(false);
        for (const id of candidate.repostIds) {
          expect(hiddenIds.has(id)).toBe(false);
        }
      }
    }
  });

  it('engagement uses ranked counters', async () => {
    const viewer = await insertUser(db);
    const u = await insertUser(db);
    await insertFollow(db, { followerId: viewer.id, targetType: 'user', targetId: u.id });
    const plain = await insertPost(db, {
      authorId: u.id,
      likeCount: 3,
      rankedLikeCount: 0,
      createdAt: ago(DAY_MS),
    });
    const original = await insertPost(db, {
      likeCount: 9,
      rankedLikeCount: 5,
      commentCount: 4,
      rankedCommentCount: 2,
      createdAt: ago(3 * DAY_MS),
    });
    await insertPostMedia(db, { postId: original.id, kind: 'video' });
    await insertRepost(db, { original: original.id, authorId: u.id, createdAt: ago(DAY_MS) });
    const [stored] = await db.select().from(posts).where(eq(posts.id, original.id));
    const list = await run(followPosts, viewer.id);
    expect(byKey(list, postItemKey(plain.id)).rankedLikes).toBe(0);
    const repost = byKey(list, postItemKey(original.id));
    expect(repost.rankedLikes).toBe(5);
    expect(repost.rankedComments).toBe(2);
    expect(repost.rankedReposts).toBe(stored?.rankedRepostCount);
    expect(repost.mediaCount).toBe(1);
    expect(repost.isVideo).toBe(true);
  });

  it('item issue from tags', async () => {
    const viewer = await insertUser(db);
    const u = await insertUser(db);
    await insertFollow(db, { followerId: viewer.id, targetType: 'user', targetId: u.id });
    const [first = '', second = ''] = await issueIds(2);
    await setUserIssues(db, viewer.id, [{ issueId: first }, { issueId: second }]);
    const types = await db
      .select({ id: officeTypes.id, level: officeTypes.level })
      .from(officeTypes)
      .orderBy(asc(officeTypes.id))
      .limit(2);
    const [typeA, typeB] = types;
    if (typeA === undefined || typeB === undefined) {
      throw new Error('The reference data has fewer than two office types.');
    }
    // 0.7 × 2 for the first issue on one office, 0.7 × 3 for the second on the other.
    const weaker = await insertOffice(db, { officeTypeId: typeA.id });
    const stronger = await insertOffice(db, { officeTypeId: typeB.id });
    await setOfficeIssues(db, weaker.id, [{ issueId: first, relevance: 2 }]);
    await setOfficeIssues(db, stronger.id, [{ issueId: second, relevance: 3 }]);
    const tagged = await insertPost(db, { authorId: u.id, createdAt: ago(DAY_MS) });
    await insertPostTag(db, { postId: tagged.id, targetId: weaker.id });
    await insertPostTag(db, { postId: tagged.id, targetId: stronger.id });
    const untagged = await insertPost(db, { authorId: u.id, createdAt: ago(DAY_MS) });
    const list = await run(followPosts, viewer.id);
    const withTags = byKey(list, postItemKey(tagged.id));
    expect(withTags.itemIssue).toBe(second);
    expect(withTags.issueIds).toEqual([first, second]);
    expect(withTags.officeTypeId).toBe(typeB.id);
    expect(withTags.officeLevel).toBe(typeB.level);
    expect(withTags.officeIds).toEqual([]);
    const without = byKey(list, postItemKey(untagged.id));
    expect([
      without.issueIds,
      without.itemIssue,
      without.officeTypeId,
      without.officeLevel,
    ]).toEqual([[], null, null, null]);
  });
});
