import { userDistricts, users } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import {
  captureLogs,
  getTestDb,
  insertBlock,
  insertCandidacy,
  insertDeclaration,
  insertElection,
  insertFollow,
  insertOffice,
  insertPerson,
  insertPost,
  insertPostTag,
  insertSessionRow,
  insertUser,
  makeUser,
  setOfficeIssues,
  setUserDistricts,
  setUserIssues,
  withFeedOpen,
} from '@citizenrun/db/testing';
import type { JobPayload } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { peekQueue, runJob } from '../../testing/job.ts';
import { PermanentJobError, RetryableJobError } from '../types.ts';
import { SUGGESTIONS_BATCH_SIZE, suggestionsBuildJob } from './suggestions-build.ts';

// The job rests without the feed; ../notify/feed-closed.int.test.ts holds that.
withFeedOpen();

// TEST-suggestions: J-suggestions.build on factory rows, from public signals only (INV-47).

const DAY_MS = 86_400_000;
const PUBLIC_USER_REASONS = ['co_follow', 'declared_in_district', 'posts_in_district'];

type Row = {
  user_id: string;
  target_type: string;
  target_id: string;
  score: number;
  reason: string;
};

function daysAgo(days: number): Date {
  return new Date(Date.now() - days * DAY_MS);
}

async function rowsOf(db: Db, userId?: string): Promise<Row[]> {
  return db.execute<Row>(
    userId === undefined
      ? sql`select user_id, target_type, target_id, score, reason from suggestions
            order by user_id, score desc, target_id`
      : sql`select user_id, target_type, target_id, score, reason from suggestions
            where user_id = ${userId}::uuid order by score desc, target_id`,
    'objects',
  );
}

// A user with a session seen `seenDaysAgo` days ago (default: now).
async function activeUser(db: Db, seenDaysAgo = 0): Promise<{ id: string }> {
  const user = await insertUser(db);
  const session = await insertSessionRow(db, { userId: user.id });
  await db.execute(
    sql`update sessions set last_seen_at = ${daysAgo(seenDaysAgo)} where id = ${session.id}::uuid`,
  );
  return { id: user.id };
}

// An active viewer whose one district holds a fresh office; returns both.
async function viewerInDistrict(
  db: Db,
): Promise<{ viewer: string; officeId: string; jurisdictionId: string }> {
  const office = await insertOffice(db);
  const viewer = await activeUser(db);
  await setUserDistricts(db, viewer.id, [office.districtId]);
  return { viewer: viewer.id, officeId: office.id, jurisdictionId: office.jurisdictionId };
}

async function build(): Promise<void> {
  const result = await runJob(suggestionsBuildJob, {});
  expect(result.outcome).toBe('completed');
}

function doneLine(): Record<string, unknown> | undefined {
  return captureLogs()
    .lines.filter((line) => line.parsed.event === 'suggestions.build.done')
    .map((line) => line.parsed)
    .at(-1);
}

describe('J-suggestions.build', () => {
  it('co-follows need support of three', async () => {
    const db = getTestDb();
    // Three people who follow what V follows each follow X.
    const viewer = await activeUser(db);
    const followed = await insertUser(db);
    const suggested = await insertUser(db);
    await insertFollow(db, { followerId: viewer.id, targetType: 'user', targetId: followed.id });
    for (let i = 0; i < 3; i += 1) {
      const co = await insertUser(db);
      await insertFollow(db, { followerId: co.id, targetType: 'user', targetId: followed.id });
      await insertFollow(db, { followerId: co.id, targetType: 'user', targetId: suggested.id });
    }
    // Only two do for V2's X2.
    const viewer2 = await activeUser(db);
    const followed2 = await insertUser(db);
    const notSuggested = await insertUser(db);
    await insertFollow(db, { followerId: viewer2.id, targetType: 'user', targetId: followed2.id });
    for (let i = 0; i < 2; i += 1) {
      const co = await insertUser(db);
      await insertFollow(db, { followerId: co.id, targetType: 'user', targetId: followed2.id });
      await insertFollow(db, { followerId: co.id, targetType: 'user', targetId: notSuggested.id });
    }

    await build();
    const rows = await rowsOf(db, viewer.id);
    expect(rows.map((row) => [row.target_type, row.target_id, row.reason])).toEqual([
      ['user', suggested.id, 'co_follow'],
    ]);
    expect(rows[0]?.score).toBeCloseTo(Math.min(3 / 10, 1), 6);
    expect(await rowsOf(db, viewer2.id)).toEqual([]);
  });

  it('public signals only', async () => {
    const db = getTestDb();
    const { viewer, officeId } = await viewerInDistrict(db);
    const [district] = await db.execute<{ district_id: string }>(
      sql`select district_id from user_districts where user_id = ${viewer}::uuid`,
      'objects',
    );
    await setUserIssues(db, viewer);
    // W shares V's districts and issues and has no public signal; both are active viewers.
    const twin = await activeUser(db);
    await setUserDistricts(db, twin.id, [district?.district_id ?? '']);
    await setUserIssues(db, twin.id);
    // A public declaration in the district, so V and W each get a row with a public reason.
    const declarer = await insertUser(db);
    await insertDeclaration(db, { userId: declarer.id, officeId, public: true });

    await build();
    const all = await rowsOf(db);
    expect(all.filter((row) => row.user_id === viewer && row.target_id === twin.id)).toEqual([]);
    expect(all.filter((row) => row.user_id === twin.id && row.target_id === viewer)).toEqual([]);
    const userRows = all.filter((row) => row.target_type === 'user');
    expect(userRows.map((row) => row.user_id).sort()).toEqual([viewer, twin.id].sort());
    for (const row of userRows) {
      expect(PUBLIC_USER_REASONS).toContain(row.reason);
      expect(row.target_id).toBe(declarer.id);
    }
  });

  it("public declarations in the viewer's districts", async () => {
    const db = getTestDb();
    const { viewer, officeId } = await viewerInDistrict(db);
    const open = await insertUser(db);
    await insertDeclaration(db, { userId: open.id, officeId, public: true });
    const privateOne = await insertUser(db);
    await insertDeclaration(db, { userId: privateOne.id, officeId });
    const ended = await insertUser(db);
    await insertDeclaration(db, { userId: ended.id, officeId, public: true, endedAt: new Date() });
    const hidden = await insertUser(db);
    await insertDeclaration(db, {
      userId: hidden.id,
      officeId,
      public: true,
      hiddenAt: new Date(),
    });

    await build();
    const rows = await rowsOf(db, viewer);
    expect(rows.map((row) => [row.target_type, row.target_id, row.reason])).toEqual([
      ['user', open.id, 'declared_in_district'],
    ]);
    expect(rows[0]?.score).toBeCloseTo(0.9, 6);
  });

  it('of a ZIP code only the districts that hold it, and the largest part of each level', async () => {
    const db = getTestDb();
    const viewer = await activeUser(db);
    const hash = (outline: string): string => outline.repeat(64).slice(0, 64);
    // One office with one public declaration in a district of its own.
    const place = async (district: {
      level: 'local' | 'county' | 'state';
      rank: number | null;
      whole?: 'now' | 'before';
      retired?: true;
      key?: string;
    }): Promise<{ declarer: string; districtId: string }> => {
      const office = await insertOffice(db);
      const declarer = await insertUser(db);
      await insertDeclaration(db, { userId: declarer.id, officeId: office.id, public: true });
      await db.execute(
        sql`update districts set level = ${district.level}, geom_hash = ${hash('a')},
              retired_at = ${district.retired === undefined ? null : daysAgo(1)},
              source_key = coalesce(${district.key ?? null}, source_key)
            where id = ${office.districtId}::uuid`,
      );
      const certain =
        district.whole === undefined
          ? null
          : hash(district.whole === 'now' ? 'a' : 'b').slice(0, 16);
      await db.insert(userDistricts).values({
        userId: viewer.id,
        districtId: office.districtId,
        shareRank: district.rank,
        certainOutline: certain,
      });
      return { declarer: declarer.id, districtId: office.districtId };
    };
    const county = await place({ level: 'county', rank: 1, whole: 'now' });
    // Whole by an outline it no longer has: it may include them, and still has the largest part.
    const redrawn = await place({ level: 'state', rank: 1, whole: 'before' });
    const sliverOfState = await place({ level: 'state', rank: 4 });
    await place({ level: 'local', rank: 2, retired: true });
    const city = await place({ level: 'local', rank: 3 });
    const village = await place({ level: 'local', rank: 5 });
    const atCentre = await place({ level: 'local', rank: null });
    // Beside a county that holds the whole, the largest of the others counts too.
    const neighbour = await place({ level: 'county', rank: 6 });

    // One senator and one representative: the two houses stand apart, though both are of the state.
    const house = await place({ level: 'state', rank: 7, key: 'tiger:sldl:99001' });
    const sliverOfHouse = await place({
      level: 'state',
      rank: 9,
      key: 'sldl_union:ZZ:floterial-1',
    });
    const senate = await place({ level: 'state', rank: 8, key: 'tiger:sldu:99001' });

    await build();
    const suggested = new Set((await rowsOf(db, viewer.id)).map((row) => row.target_id));
    for (const { declarer } of [county, redrawn, city, atCentre, neighbour, house, senate]) {
      expect(suggested.has(declarer)).toBe(true);
    }
    for (const { declarer } of [sliverOfState, village, sliverOfHouse]) {
      expect(suggested.has(declarer)).toBe(false);
    }
  });

  it("posts in the viewer's districts", async () => {
    const db = getTestDb();
    const { viewer, officeId } = await viewerInDistrict(db);
    const tagged = async (authorId: string, createdAt?: Date): Promise<void> => {
      const post = await insertPost(db, {
        authorId,
        ...(createdAt === undefined ? {} : { createdAt }),
      });
      await insertPostTag(db, { postId: post.id, targetType: 'office', targetId: officeId });
    };
    // Created 30 days ago, two live posts in the last 30 days.
    const author = await insertUser(db, { createdAt: daysAgo(30) });
    await tagged(author.id, daysAgo(2));
    await tagged(author.id, daysAgo(29));
    // Created 6 days ago.
    const fresh = await insertUser(db, { createdAt: daysAgo(6) });
    await tagged(fresh.id, daysAgo(1));
    await tagged(fresh.id, daysAgo(2));
    // Posts 31 days old.
    const quiet = await insertUser(db, { createdAt: daysAgo(90) });
    await tagged(quiet.id, daysAgo(31));
    await tagged(quiet.id, daysAgo(40));

    await build();
    const rows = await rowsOf(db, viewer);
    expect(rows.map((row) => [row.target_type, row.target_id, row.reason])).toEqual([
      ['user', author.id, 'posts_in_district'],
    ]);
    expect(rows[0]?.score).toBeCloseTo(0.6 * Math.min(2 / 5, 1), 6);
  });

  it('candidates in your districts', async () => {
    const db = getTestDb();
    const { viewer, officeId } = await viewerInDistrict(db);
    const election = await insertElection(db, { officeId });
    const person = await insertPerson(db);
    await insertCandidacy(db, { personId: person.id, electionId: election.id, status: 'filed' });
    // A claimed candidate: its user also declared publicly on the office.
    const claimant = await insertUser(db);
    const claimed = await insertPerson(db, { claimedBy: claimant.id });
    await insertCandidacy(db, { personId: claimed.id, electionId: election.id, status: 'filed' });
    await insertDeclaration(db, { userId: claimant.id, officeId, public: true });

    await build();
    const rows = await rowsOf(db, viewer);
    expect(
      rows
        .map((row) => [row.target_type, row.target_id, row.reason])
        .sort((a, b) => String(a[1]).localeCompare(String(b[1]))),
    ).toEqual(
      [
        ['person', person.id, 'candidate_in_district'],
        ['person', claimed.id, 'candidate_in_district'],
      ].sort((a, b) => String(a[1]).localeCompare(String(b[1]))),
    );
    for (const row of rows) {
      expect(row.score).toBeCloseTo(0.8, 6);
    }
    expect(rows.some((row) => row.target_id === claimant.id)).toBe(false);
  });

  it('no candidate of an election after the last day of its government', async () => {
    const db = getTestDb();
    const { viewer, officeId, jurisdictionId } = await viewerInDistrict(db);
    const election = await insertElection(db, { officeId, electionDate: '2099-11-03' });
    const person = await insertPerson(db);
    await insertCandidacy(db, { personId: person.id, electionId: election.id, status: 'filed' });
    const endOn = (day: string) =>
      db.execute(
        sql`update jurisdictions set ended_on = ${day}::date where id = ${jurisdictionId}::uuid`,
      );
    await endOn('2099-11-03');
    await build();
    expect((await rowsOf(db, viewer)).map((row) => row.target_id)).toEqual([person.id]);
    await endOn('2099-11-02');
    await build();
    expect(await rowsOf(db, viewer)).toEqual([]);
  });

  it('candidates on your issues', async () => {
    const db = getTestDb();
    const { viewer, jurisdictionId } = await viewerInDistrict(db);
    const [issue] = await db.execute<{ id: string }>(
      sql`select id from issues order by sort limit 1`,
      'objects',
    );
    const issueId = issue?.id ?? '';
    await setUserIssues(db, viewer, [{ issueId }]);
    // An office of V's state, outside V's districts, whose issues meet V's issue at relevance 2.
    const other = await insertOffice(db, { jurisdictionId });
    await setOfficeIssues(db, other.id, [{ issueId, relevance: 2 }]);
    const election = await insertElection(db, { officeId: other.id });
    const person = await insertPerson(db);
    await insertCandidacy(db, {
      personId: person.id,
      electionId: election.id,
      status: 'qualified',
    });

    await build();
    const rows = await rowsOf(db, viewer);
    expect(rows.map((row) => [row.target_type, row.target_id, row.reason])).toEqual([
      ['person', person.id, 'candidate_on_issue'],
    ]);
    expect(rows[0]?.score).toBeCloseTo((0.5 * 2) / 3, 6);
  });

  it('at most 30, nothing already followed, nobody blocked', async () => {
    const db = getTestDb();
    const { viewer, officeId } = await viewerInDistrict(db);
    const election = await insertElection(db, { officeId });
    // 25 declared users (0.9) and 10 candidates (0.8): the 30 kept are the 25 and 5 candidates.
    const declared: string[] = [];
    for (let i = 0; i < 25; i += 1) {
      const user = await insertUser(db);
      await insertDeclaration(db, { userId: user.id, officeId, public: true });
      declared.push(user.id);
    }
    const candidates: string[] = [];
    for (let i = 0; i < 10; i += 1) {
      const person = await insertPerson(db);
      await insertCandidacy(db, { personId: person.id, electionId: election.id });
      candidates.push(person.id);
    }
    // Five more declared users that must never appear: followed, blocked either way, suspended,
    // and the viewer itself.
    const excluded: string[] = [viewer];
    await insertDeclaration(db, { userId: viewer, officeId, public: true });
    const followed = await insertUser(db);
    await insertFollow(db, { followerId: viewer, targetType: 'user', targetId: followed.id });
    const blockedByViewer = await insertUser(db);
    await insertBlock(db, { blockerId: viewer, blockedId: blockedByViewer.id });
    const blockerOfViewer = await insertUser(db);
    await insertBlock(db, { blockerId: blockerOfViewer.id, blockedId: viewer });
    const suspended = await insertUser(db, {
      status: 'suspended',
      suspendedReason: 'spam',
      suspendedAt: new Date(),
    });
    for (const user of [followed, blockedByViewer, blockerOfViewer, suspended]) {
      await insertDeclaration(db, { userId: user.id, officeId, public: true });
      excluded.push(user.id);
    }

    await build();
    const rows = await rowsOf(db, viewer);
    expect(rows).toHaveLength(30);
    // Best score first.
    const scores = rows.map((row) => row.score);
    expect([...scores].sort((a, b) => b - a)).toEqual(scores);
    expect(
      rows
        .filter((row) => row.target_type === 'user')
        .map((row) => row.target_id)
        .sort(),
    ).toEqual([...declared].sort());
    const persons = rows.filter((row) => row.target_type === 'person');
    expect(persons).toHaveLength(5);
    for (const row of persons) {
      expect(candidates).toContain(row.target_id);
    }
    for (const id of excluded) {
      expect(
        rows.some((row) => row.target_id === id),
        id,
      ).toBe(false);
    }
  });

  it('active viewers only', async () => {
    const db = getTestDb();
    const office = await insertOffice(db);
    const declarer = await insertUser(db);
    await insertDeclaration(db, { userId: declarer.id, officeId: office.id, public: true });
    const stale = await activeUser(db, 31);
    const recent = await activeUser(db, 29);
    await setUserDistricts(db, stale.id, [office.districtId]);
    await setUserDistricts(db, recent.id, [office.districtId]);

    await build();
    expect(await rowsOf(db, stale.id)).toEqual([]);
    expect((await rowsOf(db, recent.id)).map((row) => row.target_id)).toEqual([declarer.id]);
  });

  it('batches of 500', { timeout: 120_000 }, async () => {
    const db = getTestDb();
    const office = await insertOffice(db);
    const declarer = await insertUser(db);
    await insertDeclaration(db, { userId: declarer.id, officeId: office.id, public: true });
    const count = SUGGESTIONS_BATCH_SIZE + 1;
    const viewers = await db
      .insert(users)
      .values(Array.from({ length: count }, () => makeUser()))
      .returning({ id: users.id });
    const ids = viewers.map((row) => row.id);
    await db.execute(
      sql`insert into sessions (id, user_id, token_hash, platform, expires_at, last_seen_at)
          select gen_random_uuid(), v, md5(v::text || random()::text), 'ios',
                 now() + interval '90 days', now()
          from unnest(${sql.param(ids)}::uuid[]) v`,
    );
    await db
      .insert(userDistricts)
      .values(ids.map((userId) => ({ userId, districtId: office.districtId })));

    await build();
    const [stored] = await db.execute<{ users: number; rows: number }>(
      sql`select count(distinct user_id)::int as users, count(*)::int as rows from suggestions
          where target_id = ${declarer.id}::uuid and reason = 'declared_in_district'`,
      'objects',
    );
    expect(stored).toEqual({ users: count, rows: count });
    expect(doneLine()).toMatchObject({ viewers: count, rows: count });
  });

  it('is idempotent', async () => {
    const db = getTestDb();
    const { viewer, officeId } = await viewerInDistrict(db);
    const declarer = await insertUser(db);
    const declaration = await insertDeclaration(db, {
      userId: declarer.id,
      officeId,
      public: true,
    });
    const election = await insertElection(db, { officeId });
    const person = await insertPerson(db);
    await insertCandidacy(db, { personId: person.id, electionId: election.id });
    const keys = async (): Promise<string[]> =>
      (await rowsOf(db))
        .map((row) => [row.user_id, row.target_type, row.target_id, row.reason].join(' '))
        .sort();

    await build();
    const first = await keys();
    expect(first).toHaveLength(2);
    await build();
    expect(await keys()).toEqual(first);

    // A signal that disappeared between runs leaves no row: the viewer's rows are replaced.
    await db.execute(
      sql`update declarations set ended_at = now() where id = ${declaration.id}::uuid`,
    );
    await db.execute(
      sql`update candidacies set status = 'withdrawn' where person_id = ${person.id}::uuid`,
    );
    await build();
    expect(await rowsOf(db, viewer)).toEqual([]);
  });

  it('an invalid payload is a permanent failure', async () => {
    const extra: Record<string, unknown> = { x: 1 };
    const result = await runJob(suggestionsBuildJob, extra as JobPayload<'suggestions.build'>);
    expect(result.outcome).toBe('permanent');
    expect(result.error).toBeInstanceOf(PermanentJobError);
    expect(await peekQueue('ops.dead')).toEqual([]);
  });

  it('a shutdown between batches is retried', async () => {
    const db = getTestDb();
    await viewerInDistrict(db);
    const controller = new AbortController();
    controller.abort();
    const result = await runJob(suggestionsBuildJob, {}, { signal: controller.signal });
    expect(result.outcome).toBe('failed');
    expect(result.error).toBeInstanceOf(RetryableJobError);
    expect((result.error as RetryableJobError).reason).toBe('shutdown');
  });
});
