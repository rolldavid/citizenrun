import { issues, posts } from '@citizenrun/db';
import {
  insertDistrict,
  insertJurisdiction,
  insertLike,
  insertOffice,
  insertPost,
  insertPostTag,
  insertUser,
  setOfficeIssues,
  setUserDistricts,
} from '@citizenrun/db/testing';
import { engagementTerm } from '@citizenrun/shared';
import { asc, eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { engagementSql, postStreamPage } from './post-stream.ts';
import type { PostStreamCursor, PostStreamPhase } from './post-stream.ts';

// L-explore-mix's post stream (E-EXP-03). The clock is the real time, and authors are factory
// users made 30 days before it, so establishedAuthor (the database's clock) admits them.
const DAY_MS = 24 * 60 * 60 * 1000;
const HOME_STATE = 'ZX';
const OTHER_STATE = 'ZY';
// L-engagement-term's table; the null row is the last.
const E_TABLE: Array<{ counts: [number, number, number] | null; e: number }> = [
  { counts: [0, 0, 0], e: 0 },
  { counts: [10, 2, 1], e: Math.log10(18) / 3 },
  { counts: [100, 20, 10], e: Math.log10(171) / 3 },
  { counts: [999, 0, 0], e: 1 },
  { counts: [5000, 300, 100], e: 1 },
  { counts: [0, 0, 1], e: Math.log10(4) / 3 },
  { counts: [3, 0, 0], e: Math.log10(4) / 3 },
  { counts: [0, 1, 0], e: Math.log10(3) / 3 },
  { counts: null, e: 0 },
];

let testApp: TestApp;

type World = {
  viewerId: string;
  /** An office in the viewer's district. */
  mine: string;
  /** An office of the viewer's state outside the viewer's districts. */
  state: string;
  /** An office of another state. */
  nation: string;
};

let world: World;

async function officeIn(state: string, districtId?: string): Promise<string> {
  const { db } = testApp.deps;
  const jurisdiction = await insertJurisdiction(db, { state });
  const district = districtId ?? (await insertDistrict(db, { jurisdictionId: jurisdiction.id })).id;
  return (await insertOffice(db, { jurisdictionId: jurisdiction.id, districtId: district, state }))
    .id;
}

beforeEach(async () => {
  testApp = await createTestApp();
  const { db } = testApp.deps;
  const viewer = await insertUser(db);
  const jurisdiction = await insertJurisdiction(db, { state: HOME_STATE });
  const home = await insertDistrict(db, { jurisdictionId: jurisdiction.id });
  await setUserDistricts(db, viewer.id, [home.id]);
  world = {
    viewerId: viewer.id,
    mine: await officeIn(HOME_STATE, home.id),
    state: await officeIn(HOME_STATE),
    nation: await officeIn(OTHER_STATE),
  };
});

const MINE: PostStreamPhase = { scope: 'mine', state: null, issueIds: [] };
const STATE: PostStreamPhase = { scope: 'state', state: HOME_STATE, issueIds: [] };
const NATION: PostStreamPhase = { scope: 'nation', state: HOME_STATE, issueIds: [] };

/** A live post by a new established author tagging each of the given offices. */
async function postTagging(
  officeIds: readonly string[],
  overrides: Parameters<typeof insertPost>[1] = {},
): Promise<string> {
  const { db } = testApp.deps;
  const post = await insertPost(db, overrides);
  for (const officeId of officeIds) {
    await insertPostTag(db, { postId: post.id, targetType: 'office', targetId: officeId });
  }
  return post.id;
}

/** Ranked counters (each at most its plain counter, as the table requires). */
function ranked(likes: number, comments: number, reposts: number) {
  return {
    likeCount: likes,
    commentCount: comments,
    repostCount: reposts,
    rankedLikeCount: likes,
    rankedCommentCount: comments,
    rankedRepostCount: reposts,
  };
}

async function stream(
  phase: PostStreamPhase,
  cursor: PostStreamCursor | null = null,
  take = 50,
): Promise<Array<{ id: string; e: number }>> {
  return postStreamPage(
    testApp.deps.db,
    world.viewerId,
    { userId: world.viewerId },
    phase,
    cursor,
    take,
    testApp.deps.clock.now(),
  );
}

async function idsOf(phase: PostStreamPhase): Promise<string[]> {
  return (await stream(phase)).map((row) => row.id);
}

/** Every row of the phase, read `take` at a time through the keyset. */
async function paged(phase: PostStreamPhase, take: number): Promise<string[]> {
  const ids: string[] = [];
  let cursor: PostStreamCursor | null = null;
  for (;;) {
    const rows = await stream(phase, cursor, take);
    ids.push(...rows.map((row) => row.id));
    const last = rows.at(-1);
    if (rows.length < take || last === undefined) {
      return ids;
    }
    cursor = { k: last.e, id: last.id };
  }
}

describe('post stream', () => {
  it('E in SQL equals engagementTerm', async () => {
    const expected = new Map<string, number>();
    for (const row of E_TABLE) {
      const [likes, comments, reposts] = row.counts ?? [0, 0, 0];
      const id = await postTagging([world.mine], ranked(likes, comments, reposts));
      const term = engagementTerm({
        rankedLikes: row.counts === null ? null : likes,
        rankedComments: row.counts === null ? null : comments,
        rankedReposts: row.counts === null ? null : reposts,
      });
      expect(term).toBeCloseTo(row.e, 5);
      expected.set(id, term);
    }
    const rows = await stream(MINE);
    expect(rows).toHaveLength(E_TABLE.length);
    for (const row of rows) {
      expect(Math.abs(row.e - (expected.get(row.id) ?? Number.NaN))).toBeLessThan(1e-9);
    }
    // engagementSql alone, over the same rows.
    const direct = await testApp.deps.db.execute<{ id: string; e: number }>(
      sql`select p.id, ${engagementSql(sql`p`)} as e from posts p order by p.id`,
      'objects',
    );
    expect(direct).toHaveLength(E_TABLE.length);
    for (const row of direct) {
      expect(Math.abs(row.e - (expected.get(row.id) ?? Number.NaN))).toBeLessThan(1e-9);
    }
  });

  it('orders by E then id', async () => {
    const low = await postTagging([world.mine], ranked(1, 0, 0));
    const tiedA = await postTagging([world.mine], ranked(10, 2, 1));
    const top = await postTagging([world.mine], ranked(100, 20, 10));
    const tiedB = await postTagging([world.mine], ranked(10, 2, 1));
    const tiedC = await postTagging([world.mine], ranked(10, 2, 1));
    const ties = [tiedA, tiedB, tiedC].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
    const expected = [top, ...ties, low];
    expect(await idsOf(MINE)).toEqual(expected);
    // The keyset carries E as the database returned it, so paging through the ties skips none.
    for (const take of [1, 2, 3]) {
      expect(await paged(MINE, take)).toEqual(expected);
    }
  });

  it('a like from a 2-day-old account does not move a post', async () => {
    const { db } = testApp.deps;
    const ahead = await postTagging([world.mine]);
    const behind = await postTagging([world.mine]);
    await insertLike(db, { postId: ahead, userId: (await insertUser(db)).id });
    const before = await idsOf(MINE);
    expect(before).toEqual([ahead, behind]);
    const now = testApp.deps.clock.now();
    for (let n = 0; n < 5; n += 1) {
      const young = await insertUser(db, { createdAt: new Date(now.getTime() - 2 * DAY_MS) });
      await insertLike(db, { postId: behind, userId: young.id });
    }
    const [counts] = await db
      .select({ plain: posts.likeCount, ranked: posts.rankedLikeCount })
      .from(posts)
      .where(eq(posts.id, behind));
    expect(counts).toEqual({ plain: 5, ranked: 0 });
    expect(await idsOf(MINE)).toEqual(before);
  });

  it('posts older than 14 days are out', async () => {
    const now = testApp.deps.clock.now();
    const inside = await postTagging([world.mine], {
      createdAt: new Date(now.getTime() - 13 * DAY_MS),
    });
    await postTagging([world.mine], { createdAt: new Date(now.getTime() - 15 * DAY_MS) });
    expect(await idsOf(MINE)).toEqual([inside]);
  });

  it('a post with a tag in mine is not repeated in state or nation', async () => {
    const mineAndState = await postTagging([world.mine, world.state]);
    const mineAndNation = await postTagging([world.mine, world.nation]);
    const stateAndNation = await postTagging([world.state, world.nation]);
    const stateOnly = await postTagging([world.state]);
    const nationOnly = await postTagging([world.nation]);
    const sorted = (ids: string[]) => [...ids].sort();
    expect(sorted(await idsOf(MINE))).toEqual(sorted([mineAndState, mineAndNation]));
    expect(sorted(await idsOf(STATE))).toEqual(sorted([stateAndNation, stateOnly]));
    expect(await idsOf(NATION)).toEqual([nationOnly]);
    // A single nation phase (no state phase before it) reads every office.
    const everyOffice = { scope: 'nation', state: null, issueIds: [] } as const;
    expect(sorted(await idsOf(everyOffice))).toEqual(
      sorted([mineAndState, mineAndNation, stateAndNation, stateOnly, nationOnly]),
    );
  });

  it('the issue filter keeps posts tagging an office of the issue set', async () => {
    const { db } = testApp.deps;
    const [first, second] = await db
      .select({ id: issues.id })
      .from(issues)
      .orderBy(asc(issues.sort));
    if (first === undefined || second === undefined) {
      throw new Error('The issues reference list is empty.');
    }
    const withIssue = await officeIn(OTHER_STATE);
    await setOfficeIssues(db, withIssue, [{ issueId: first.id, relevance: 3 }]);
    const otherIssue = await officeIn(OTHER_STATE);
    await setOfficeIssues(db, otherIssue, [{ issueId: second.id, relevance: 3 }]);
    const kept = await postTagging([withIssue]);
    await postTagging([otherIssue]);
    await postTagging([world.nation]);
    const phase: PostStreamPhase = { ...NATION, issueIds: [first.id] };
    expect(await idsOf(phase)).toEqual([kept]);
    const both: PostStreamPhase = { ...NATION, issueIds: [first.id, second.id] };
    expect(await idsOf(both)).toHaveLength(2);
  });

  it('an empty issue set keeps every scope post', async () => {
    const { db } = testApp.deps;
    const [first] = await db.select({ id: issues.id }).from(issues).orderBy(asc(issues.sort));
    if (first === undefined) {
      throw new Error('The issues reference list is empty.');
    }
    const withIssue = await officeIn(OTHER_STATE);
    await setOfficeIssues(db, withIssue, [{ issueId: first.id, relevance: 2 }]);
    const ids = [await postTagging([withIssue]), await postTagging([world.nation])];
    expect([...(await idsOf(NATION))].sort()).toEqual([...ids].sort());
  });

  it('reposts, office shares and retired offices are left out', async () => {
    const { db } = testApp.deps;
    const shown = await postTagging([world.mine]);
    const retired = await insertOffice(db, { state: HOME_STATE, retiredAt: new Date() });
    await setUserDistricts(db, world.viewerId, [
      ...(
        await db.execute<{ district_id: string }>(
          sql`select district_id from offices where id = any(${sql.param([world.mine, retired.id])}::uuid[])`,
          'objects',
        )
      ).map((row) => row.district_id),
    ]);
    await postTagging([retired.id]);
    await postTagging([world.mine], { sharedOfficeId: world.mine });
    expect(await idsOf(MINE)).toEqual([shown]);
  });
});
