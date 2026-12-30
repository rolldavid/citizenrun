import { buildSuggestionsFor } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import {
  getTestDb,
  insertBookmark,
  insertCandidacy,
  insertDeclaration,
  insertElection,
  insertFollow,
  insertOffice,
  insertPerson,
  insertSessionRow,
  insertUser,
  resetDb,
  setOfficeIssues,
  setUserDistricts,
  withFeedOpen,
} from '@citizenrun/db/testing';
import { FakeClock } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { runJob } from '../../testing/job.ts';
import { suggestionsBuildJob } from './suggestions-build.ts';

// The job rests without the feed; ../notify/feed-closed.int.test.ts holds that.
withFeedOpen();

// TEST-suggestions, office cases: `similar_office` rows of J-suggestions.build, seeded only by the
// viewer's own office bookmarks and office follows (INV-47).

const clock = new FakeClock();

type Row = {
  user_id: string;
  target_type: string;
  target_id: string;
  score: number;
  reason: string;
};

type Relevance = 1 | 2 | 3;

type OfficeSpec = {
  type: string;
  state: string;
  issues?: readonly (readonly [string, Relevance])[];
  rankBase?: string | null;
  retired?: boolean;
  placeholder?: boolean;
};

// The first two office types by id and the first three issues by sort.
let T1 = '';
let T2 = '';
let I1 = '';
let I2 = '';
let I3 = '';

beforeAll(async () => {
  const db = getTestDb();
  const types = await db.execute<{ id: string }>(
    sql`select id from office_types order by id limit 2`,
    'objects',
  );
  const issues = await db.execute<{ id: string }>(
    sql`select id from issues order by sort limit 3`,
    'objects',
  );
  T1 = types[0]?.id ?? '';
  T2 = types[1]?.id ?? '';
  I1 = issues[0]?.id ?? '';
  I2 = issues[1]?.id ?? '';
  I3 = issues[2]?.id ?? '';
  for (const id of [T1, T2, I1, I2, I3]) {
    expect(id).not.toBe('');
  }
});

// A fixture office of the given type and state with its `office_issues` rows; returns its id.
async function office(db: Db, spec: OfficeSpec): Promise<string> {
  const row = await insertOffice(db, {
    officeTypeId: spec.type,
    state: spec.state,
    rankBase: spec.rankBase ?? null,
    placeholder: spec.placeholder ?? false,
    retiredAt: spec.retired === true ? clock.now() : null,
  });
  await setOfficeIssues(
    db,
    row.id,
    (spec.issues ?? []).map(([issueId, relevance]) => ({ issueId, relevance })),
  );
  return row.id;
}

async function bookmark(db: Db, userId: string, officeId: string): Promise<void> {
  await insertBookmark(db, { userId, officeId });
}

async function followOffice(db: Db, followerId: string, officeId: string): Promise<void> {
  await insertFollow(db, { followerId, targetType: 'office', targetId: officeId });
}

async function buildFor(db: Db, viewerIds: readonly string[]): Promise<void> {
  await db.transaction((tx) => buildSuggestionsFor(tx, viewerIds, clock.now()));
}

async function rowsOf(db: Db, userId: string): Promise<Row[]> {
  return db.execute<Row>(
    sql`select user_id, target_type, target_id, score, reason from suggestions
        where user_id = ${userId}::uuid order by score desc, target_id`,
    'objects',
  );
}

async function officeRowsOf(db: Db, userId: string): Promise<Row[]> {
  return (await rowsOf(db, userId)).filter((row) => row.reason === 'similar_office');
}

function idsOf(rows: readonly Row[]): string[] {
  return rows.map((row) => row.target_id).sort();
}

function scoreOf(rows: readonly Row[], targetId: string): number | undefined {
  return rows.find((row) => row.target_id === targetId)?.score;
}

function byId(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

// Fixture rank bases from `top` down by 0.01, as numeric strings.
function rankDown(top: number, count: number): string[] {
  return Array.from({ length: count }, (_, i) => ((Math.round(top * 100) - i) / 100).toFixed(2));
}

describe('J-suggestions.build, similar offices', () => {
  it('similar offices', async () => {
    const db = getTestDb();
    const viewer = await insertUser(db);
    const seed = await office(db, {
      type: T1,
      state: 'ZZ',
      issues: [
        [I1, 3],
        [I2, 2],
      ],
    });
    await bookmark(db, viewer.id, seed);
    const c1 = await office(db, { type: T1, state: 'ZY', issues: [[I1, 2]] });
    await office(db, { type: T2, state: 'ZZ', issues: [[I1, 3]] });
    await office(db, { type: T1, state: 'ZZ', issues: [[I2, 3]] });

    await buildFor(db, [viewer.id]);
    const rows = await rowsOf(db, viewer.id);
    expect(rows.map((row) => [row.target_type, row.target_id, row.reason])).toEqual([
      ['office', c1, 'similar_office'],
    ]);
    expect(rows[0]?.score).toBeCloseTo(0.3, 6);
  });

  it('a follow seeds like a bookmark', async () => {
    const db = getTestDb();
    const viewer = await insertUser(db);
    const seed = await office(db, {
      type: T1,
      state: 'ZZ',
      issues: [
        [I1, 3],
        [I2, 2],
      ],
    });
    await followOffice(db, viewer.id, seed);
    const c1 = await office(db, { type: T1, state: 'ZY', issues: [[I1, 2]] });
    await office(db, { type: T2, state: 'ZZ', issues: [[I1, 3]] });
    await office(db, { type: T1, state: 'ZZ', issues: [[I2, 3]] });

    await buildFor(db, [viewer.id]);
    const rows = await rowsOf(db, viewer.id);
    expect(rows.map((row) => [row.target_type, row.target_id, row.reason])).toEqual([
      ['office', c1, 'similar_office'],
    ]);
    expect(rows[0]?.score).toBeCloseTo(0.3, 6);
  });

  it('same state first', async () => {
    const db = getTestDb();
    const viewer = await insertUser(db);
    const seed = await office(db, { type: T1, state: 'ZZ', issues: [[I1, 3]] });
    await bookmark(db, viewer.id, seed);
    const same = await office(db, {
      type: T1,
      state: 'ZZ',
      issues: [[I1, 2]],
      rankBase: '0.1',
    });
    const other = await office(db, {
      type: T1,
      state: 'ZY',
      issues: [[I1, 3]],
      rankBase: '0.9',
    });

    await buildFor(db, [viewer.id]);
    const rows = await rowsOf(db, viewer.id);
    expect(rows.map((row) => row.target_id)).toEqual([same, other]);
    expect(scoreOf(rows, same)).toBeCloseTo(0.55, 6);
    expect(scoreOf(rows, other)).toBeCloseTo(0.3, 6);
  });

  it("any live seed's state lifts an office", async () => {
    const db = getTestDb();
    const viewer = await insertUser(db);
    const a = await office(db, { type: T1, state: 'ZY', issues: [[I1, 3]] });
    const b = await office(db, { type: T2, state: 'ZZ', issues: [[I1, 3]] });
    await bookmark(db, viewer.id, a);
    await followOffice(db, viewer.id, b);
    const c = await office(db, { type: T1, state: 'ZZ', issues: [[I1, 3]] });
    const d = await office(db, { type: T2, state: 'ZZ', issues: [[I1, 2]] });
    const e = await office(db, { type: T1, state: 'ZX', issues: [[I1, 3]] });

    await buildFor(db, [viewer.id]);
    const rows = await officeRowsOf(db, viewer.id);
    expect(idsOf(rows)).toEqual([c, d, e].sort());
    // C matches only A (ZY), and ZZ is the state of B, a seed of another type.
    expect(scoreOf(rows, c)).toBeCloseTo(0.55, 6);
    expect(scoreOf(rows, d)).toBeCloseTo(0.55, 6);
    expect(scoreOf(rows, e)).toBeCloseTo(0.3, 6);

    // A seed with no top issue lifts its state; a retired seed's state does not count.
    await resetDb();
    const viewer2 = await insertUser(db);
    const a2 = await office(db, { type: T1, state: 'ZY', issues: [[I1, 3]] });
    const p = await office(db, { type: T2, state: 'ZX', issues: [[I2, 1]] });
    const r = await office(db, { type: T2, state: 'ZZ', issues: [[I1, 3]], retired: true });
    await bookmark(db, viewer2.id, a2);
    await bookmark(db, viewer2.id, p);
    await followOffice(db, viewer2.id, r);
    const e2 = await office(db, { type: T1, state: 'ZX', issues: [[I1, 2]] });
    const f = await office(db, { type: T1, state: 'ZZ', issues: [[I1, 2]] });
    const g = await office(db, { type: T2, state: 'ZZ', issues: [[I1, 3]] });

    await buildFor(db, [viewer2.id]);
    const rows2 = await officeRowsOf(db, viewer2.id);
    expect(idsOf(rows2)).toEqual([e2, f].sort());
    expect(scoreOf(rows2, e2)).toBeCloseTo(0.55, 6);
    expect(scoreOf(rows2, f)).toBeCloseTo(0.3, 6);
    expect(rows2.some((row) => row.target_id === g)).toBe(false);
  });

  it("a candidate in another seed's state is not cut off", async () => {
    const db = getTestDb();
    const viewer = await insertUser(db);
    const a = await office(db, { type: T1, state: 'ZY', issues: [[I1, 3]] });
    const b = await office(db, { type: T2, state: 'ZZ' });
    await bookmark(db, viewer.id, a);
    await followOffice(db, viewer.id, b);
    const inSeedState: string[] = [];
    for (const rankBase of rankDown(0.8, 12)) {
      inSeedState.push(await office(db, { type: T1, state: 'ZY', issues: [[I1, 2]], rankBase }));
    }
    const h = await office(db, { type: T1, state: 'ZZ', issues: [[I1, 2]], rankBase: '0.85' });
    const elsewhere: string[] = [];
    for (const rankBase of rankDown(0.99, 12)) {
      elsewhere.push(await office(db, { type: T1, state: 'ZX', issues: [[I1, 2]], rankBase }));
    }

    await buildFor(db, [viewer.id]);
    const rows = await officeRowsOf(db, viewer.id);
    expect(rows).toHaveLength(10);
    expect(idsOf(rows)).toEqual([h, ...inSeedState.slice(0, 9)].sort());
    for (const row of rows) {
      expect(row.score).toBeCloseTo(0.55, 6);
    }
    expect(rows.some((row) => elsewhere.includes(row.target_id))).toBe(false);
  });

  it('several seeds give one row', async () => {
    const db = getTestDb();
    const viewer = await insertUser(db);
    const a1 = await office(db, { type: T1, state: 'ZY', issues: [[I1, 3]] });
    const a2 = await office(db, { type: T1, state: 'ZZ', issues: [[I1, 3]] });
    await bookmark(db, viewer.id, a1);
    await bookmark(db, viewer.id, a2);
    const c = await office(db, { type: T1, state: 'ZZ', issues: [[I1, 2]] });

    await buildFor(db, [viewer.id]);
    const rows = await officeRowsOf(db, viewer.id);
    expect(rows.map((row) => row.target_id)).toEqual([c]);
    expect(rows[0]?.score).toBeCloseTo(0.55, 6);
  });

  it('ties in the top relevance give several top issues', async () => {
    const db = getTestDb();
    const viewer = await insertUser(db);
    const a = await office(db, {
      type: T1,
      state: 'ZZ',
      issues: [
        [I1, 3],
        [I2, 3],
      ],
    });
    await bookmark(db, viewer.id, a);
    const c = await office(db, { type: T1, state: 'ZZ', issues: [[I2, 2]] });
    // An office on neither top issue stays out.
    const off = await office(db, { type: T1, state: 'ZZ', issues: [[I3, 3]] });

    await buildFor(db, [viewer.id]);
    const rows = await officeRowsOf(db, viewer.id);
    expect(rows.map((row) => row.target_id)).toEqual([c]);
    expect(rows.some((row) => row.target_id === off)).toBe(false);
  });

  it('offices never suggested', async () => {
    const db = getTestDb();
    const viewer = await insertUser(db);
    const a = await office(db, { type: T1, state: 'ZZ', issues: [[I1, 3]] });
    await bookmark(db, viewer.id, a);
    const followed = await office(db, { type: T1, state: 'ZZ', issues: [[I1, 3]] });
    const bookmarked = await office(db, { type: T1, state: 'ZZ', issues: [[I1, 3]] });
    await followOffice(db, viewer.id, followed);
    await bookmark(db, viewer.id, bookmarked);
    await office(db, { type: T1, state: 'ZZ', issues: [[I1, 3]], retired: true });
    await office(db, { type: T1, state: 'ZZ', issues: [[I1, 3]], placeholder: true });
    const ok = await office(db, { type: T1, state: 'ZZ', issues: [[I1, 3]] });
    const low = await office(db, { type: T1, state: 'ZZ', issues: [[I1, 1]] });

    await buildFor(db, [viewer.id]);
    const rows = await rowsOf(db, viewer.id);
    expect(rows.map((row) => [row.target_type, row.target_id, row.reason])).toEqual([
      ['office', ok, 'similar_office'],
    ]);
    expect(rows.some((row) => row.target_id === a || row.target_id === low)).toBe(false);

    // A seed whose rows are all of relevance 1 has no top issue.
    const viewer2 = await insertUser(db);
    const a2 = await office(db, {
      type: T1,
      state: 'ZZ',
      issues: [
        [I2, 1],
        [I3, 1],
      ],
    });
    await bookmark(db, viewer2.id, a2);
    await office(db, { type: T1, state: 'ZZ', issues: [[I2, 3]] });
    await buildFor(db, [viewer2.id]);
    expect(await rowsOf(db, viewer2.id)).toEqual([]);

    // A retired seed seeds nothing, though `ok` would match it.
    const viewer3 = await insertUser(db);
    const retiredSeed = await office(db, {
      type: T1,
      state: 'ZZ',
      issues: [[I1, 3]],
      retired: true,
    });
    await bookmark(db, viewer3.id, retiredSeed);
    await buildFor(db, [viewer3.id]);
    expect(await rowsOf(db, viewer3.id)).toEqual([]);
  });

  it('at most 10 similar offices', async () => {
    const db = getTestDb();
    const viewer = await insertUser(db);
    const a = await office(db, { type: T1, state: 'ZZ', issues: [[I1, 3]] });
    await bookmark(db, viewer.id, a);
    const same: string[] = [];
    for (const rankBase of ['0.6', '0.5', '0.4', '0.3', null, null]) {
      same.push(await office(db, { type: T1, state: 'ZZ', issues: [[I1, 2]], rankBase }));
    }
    const other: string[] = [];
    for (const rankBase of ['0.95', '0.9', '0.8', null, '0.7', '0.7', '0.2', '0.1']) {
      other.push(await office(db, { type: T1, state: 'ZY', issues: [[I1, 2]], rankBase }));
    }
    const [sevenA = '', sevenB = ''] = [other[4] ?? '', other[5] ?? ''].sort(byId);

    await buildFor(db, [viewer.id]);
    const rows = await officeRowsOf(db, viewer.id);
    expect(rows).toHaveLength(10);
    expect(idsOf(rows)).toEqual([...same, other[0], other[1], other[2], sevenA].sort());
    expect(rows.some((row) => row.target_id === sevenB)).toBe(false);
    const scores = rows.map((row) => row.score);
    expect(scores.slice(0, 6).every((score) => Math.abs(score - 0.55) < 1e-6)).toBe(true);
    expect(scores.slice(6).every((score) => Math.abs(score - 0.3) < 1e-6)).toBe(true);
  });

  it('exclusions never shrink the ten', async () => {
    const db = getTestDb();
    const viewer = await insertUser(db);
    const a = await office(db, { type: T1, state: 'ZZ', issues: [[I1, 3]] });
    await bookmark(db, viewer.id, a);
    const followed: string[] = [];
    for (const rankBase of rankDown(0.99, 11)) {
      const id = await office(db, { type: T1, state: 'ZZ', issues: [[I1, 3]], rankBase });
      await followOffice(db, viewer.id, id);
      followed.push(id);
    }
    const others: string[] = [];
    for (const rankBase of rankDown(0.8, 12)) {
      others.push(await office(db, { type: T1, state: 'ZZ', issues: [[I1, 3]], rankBase }));
    }

    await buildFor(db, [viewer.id]);
    const rows = await officeRowsOf(db, viewer.id);
    expect(idsOf(rows)).toEqual(others.slice(0, 10).sort());
    expect(rows.some((row) => followed.includes(row.target_id))).toBe(false);

    // A second viewer of the same batch who bookmarks only A.
    const second = await insertUser(db);
    await bookmark(db, second.id, a);
    await buildFor(db, [viewer.id, second.id]);
    expect(idsOf(await officeRowsOf(db, second.id))).toEqual(followed.slice(0, 10).sort());
    expect(idsOf(await officeRowsOf(db, viewer.id))).toEqual(others.slice(0, 10).sort());
  });

  it("another user's bookmarks and follows never seed", async () => {
    const db = getTestDb();
    const viewer = await insertUser(db);
    const other = await insertUser(db);
    const a = await office(db, { type: T1, state: 'ZZ', issues: [[I1, 3]] });
    const b = await office(db, { type: T2, state: 'ZZ', issues: [[I1, 3]] });
    await bookmark(db, other.id, a);
    await followOffice(db, other.id, b);
    const c = await office(db, { type: T1, state: 'ZZ', issues: [[I1, 2]] });

    await buildFor(db, [viewer.id]);
    expect(await officeRowsOf(db, viewer.id)).toEqual([]);
    await buildFor(db, [viewer.id, other.id]);
    expect(await officeRowsOf(db, viewer.id)).toEqual([]);
    expect((await officeRowsOf(db, other.id)).map((row) => row.target_id)).toContain(c);

    // W's seed state ZZ never counts for V.
    const a2 = await office(db, { type: T1, state: 'ZY', issues: [[I1, 3]] });
    await bookmark(db, viewer.id, a2);
    const c2 = await office(db, { type: T1, state: 'ZZ', issues: [[I1, 2]] });
    await buildFor(db, [viewer.id, other.id]);
    expect(scoreOf(await officeRowsOf(db, viewer.id), c2)).toBeCloseTo(0.3, 6);
  });

  it('user and person rows are unchanged', async () => {
    const db = getTestDb();
    const viewer = await insertUser(db);
    const district = await insertOffice(db);
    await setUserDistricts(db, viewer.id, [district.districtId]);
    // A public, open declaration in the viewer's district (0.9).
    const declarer = await insertUser(db);
    await insertDeclaration(db, { userId: declarer.id, officeId: district.id, public: true });
    // An open candidate in the viewer's district (0.8).
    const election = await insertElection(db, { officeId: district.id });
    const person = await insertPerson(db);
    await insertCandidacy(db, { personId: person.id, electionId: election.id, status: 'filed' });
    // A co-follow of support 3.
    const followedUser = await insertUser(db);
    const suggestedUser = await insertUser(db);
    await insertFollow(db, {
      followerId: viewer.id,
      targetType: 'user',
      targetId: followedUser.id,
    });
    for (let i = 0; i < 3; i += 1) {
      const co = await insertUser(db);
      await insertFollow(db, { followerId: co.id, targetType: 'user', targetId: followedUser.id });
      await insertFollow(db, { followerId: co.id, targetType: 'user', targetId: suggestedUser.id });
    }
    const keyed = (rows: readonly Row[]): string[] =>
      rows
        .map((row) => `${row.target_type} ${row.target_id} ${String(row.score)} ${row.reason}`)
        .sort();

    await buildFor(db, [viewer.id]);
    const first = await rowsOf(db, viewer.id);
    expect(first.map((row) => row.reason).sort()).toEqual(
      ['candidate_in_district', 'co_follow', 'declared_in_district'].sort(),
    );

    const seed = await office(db, { type: T1, state: 'ZY', issues: [[I1, 3]] });
    await bookmark(db, viewer.id, seed);
    const candidates: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      candidates.push(await office(db, { type: T1, state: 'ZY', issues: [[I1, 2]] }));
    }
    await buildFor(db, [viewer.id]);
    const second = await rowsOf(db, viewer.id);
    expect(keyed(second.filter((row) => row.reason !== 'similar_office'))).toEqual(keyed(first));
    const offices = second.filter((row) => row.reason === 'similar_office');
    expect(idsOf(offices)).toEqual([...candidates].sort());
    for (const row of offices) {
      expect(row.target_type).toBe('office');
    }
  });

  it('offices compete for the top 30', async () => {
    const db = getTestDb();
    const viewer = await insertUser(db);
    const district = await insertOffice(db);
    await setUserDistricts(db, viewer.id, [district.districtId]);
    const declared: string[] = [];
    for (let i = 0; i < 25; i += 1) {
      const user = await insertUser(db);
      await insertDeclaration(db, { userId: user.id, officeId: district.id, public: true });
      declared.push(user.id);
    }
    const seed = await office(db, { type: T1, state: 'ZY', issues: [[I1, 3]] });
    await bookmark(db, viewer.id, seed);
    const candidates: string[] = [];
    for (let i = 0; i < 10; i += 1) {
      candidates.push(await office(db, { type: T1, state: 'ZY', issues: [[I1, 2]] }));
    }

    await buildFor(db, [viewer.id]);
    const rows = await rowsOf(db, viewer.id);
    expect(rows).toHaveLength(30);
    expect(
      rows
        .filter((row) => row.target_type === 'user')
        .map((row) => row.target_id)
        .sort(),
    ).toEqual([...declared].sort());
    const offices = rows.filter((row) => row.target_type === 'office');
    expect(idsOf(offices)).toEqual([...candidates].sort(byId).slice(0, 5));
    for (const row of offices) {
      expect(row.score).toBeCloseTo(0.55, 6);
    }
  });

  it('a re-run gives the same rows', async () => {
    const db = getTestDb();
    const viewer = await insertUser(db);
    const seed = await office(db, { type: T1, state: 'ZZ', issues: [[I1, 3]] });
    await bookmark(db, viewer.id, seed);
    await office(db, { type: T1, state: 'ZZ', issues: [[I1, 2]], rankBase: '0.4' });
    await office(db, { type: T1, state: 'ZY', issues: [[I1, 3]] });
    const stored = async (): Promise<string[]> =>
      (await rowsOf(db, viewer.id))
        .map((row) =>
          [row.user_id, row.target_type, row.target_id, row.reason, row.score].join(' '),
        )
        .sort();

    await buildFor(db, [viewer.id]);
    const first = await stored();
    expect(first).toHaveLength(2);
    await buildFor(db, [viewer.id]);
    expect(await stored()).toEqual(first);

    // Rows are replaced, never merged.
    await db.execute(
      sql`delete from bookmarks where user_id = ${viewer.id}::uuid and office_id = ${seed}::uuid`,
    );
    await buildFor(db, [viewer.id]);
    expect(await rowsOf(db, viewer.id)).toEqual([]);
  });

  it('the job writes office rows', async () => {
    const db = getTestDb();
    const active = await insertUser(db);
    const session = await insertSessionRow(db, { userId: active.id });
    await db.execute(
      sql`update sessions set last_seen_at = ${clock.now()} where id = ${session.id}::uuid`,
    );
    const inactive = await insertUser(db);
    const seed = await office(db, { type: T1, state: 'ZZ', issues: [[I1, 3]] });
    await bookmark(db, active.id, seed);
    await bookmark(db, inactive.id, seed);
    const c = await office(db, { type: T1, state: 'ZZ', issues: [[I1, 2]] });

    const result = await runJob(suggestionsBuildJob, {});
    expect(result.outcome).toBe('completed');
    const rows = await rowsOf(db, active.id);
    expect(rows.map((row) => [row.target_type, row.target_id, row.reason])).toEqual([
      ['office', c, 'similar_office'],
    ]);
    expect(rows[0]?.score).toBeCloseTo(0.55, 6);
    expect(await rowsOf(db, inactive.id)).toEqual([]);
  });
});
