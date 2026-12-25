import { impact, impactForIssue, pivot, scale, termFactor } from '@citizenrun/shared';
import { seededRandom } from '@citizenrun/shared/testing';
import { asc, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Db } from '../client.ts';
import { issues } from '../schema/reference.ts';
import {
  getTestDb,
  insertDistrict,
  insertJurisdiction,
  insertOffice,
  insertUser,
  setOfficeIssues,
  setUserIssues,
} from '../testing/index.ts';
import { opportunitySql, personalImpactSql, singleIssueImpactSql } from './impact.ts';

// TEST-impact-sql: L-impact-sql in SQL equals the shared `impact` and `impactForIssue` on the
// same seeded fixtures, within 1e-9, the cap at 100 included.

const SEED = 20270101;
const TOLERANCE = 1e-9;
const POPULATIONS = [null, 0, 500, 1000, 25000, 100000, 10000000, 50000000] as const;
// The rows of 05's pivot table: office type, body size, seats up next.
const PIVOT_ROWS = [
  ['sheriff', null, null],
  ['city-council', 7, 4],
  ['city-council', 7, 3],
  ['city-council', 9, 2],
  ['school-board', null, 3],
  ['county-commission', 5, null],
  ['city-council', 6, 2],
  ['city-council', 6, 3],
  ['oil-gas-land-commission', 1, 1],
  ['utility-commission', 5, 3],
] as const;
const TERMS = [null, 1, 2, 4, 4.5, 5, 6] as const;

type Rng = () => number;

function pick<T>(rng: Rng, list: readonly T[]): T {
  const value = list[Math.floor(rng() * list.length)];
  if (value === undefined) {
    throw new Error('The fixture list is empty.');
  }
  return value;
}

/** `count` distinct entries of `list`, in the generator's order. */
function drawDistinct<T>(rng: Rng, list: readonly T[], count: number): T[] {
  const pool = [...list];
  const out: T[] = [];
  while (out.length < count && pool.length > 0) {
    const [taken] = pool.splice(Math.floor(rng() * pool.length), 1);
    if (taken !== undefined) {
      out.push(taken);
    }
  }
  return out;
}

async function issueIds(db: Db): Promise<string[]> {
  const rows = await db.select({ id: issues.id }).from(issues).orderBy(asc(issues.sort));
  return rows.map((row) => row.id);
}

type Factors = { s: number; p: number; t: number };

/** S, P and T from a drawn population, pivot row and term, by L-scale, L-pivot and L-term-factor. */
function drawFactors(rng: Rng): Factors {
  const [type, bodySize, seatsUp] = pick(rng, PIVOT_ROWS);
  return {
    s: scale(pick(rng, POPULATIONS), null),
    p: pivot(type, bodySize, seatsUp, null),
    t: termFactor(pick(rng, TERMS)),
  };
}

/** One office of the given place with its stored factors and issue relevances. */
async function scoredOffice(
  db: Db,
  place: { jurisdictionId: string; districtId: string },
  factors: Factors,
  relevance: ReadonlyMap<string, 1 | 2 | 3>,
): Promise<string> {
  const office = await insertOffice(db, {
    ...place,
    scale: String(factors.s),
    pivot: String(factors.p),
    termFactor: String(factors.t),
  });
  await setOfficeIssues(
    db,
    office.id,
    [...relevance].map(([issueId, r]) => ({ issueId, relevance: r })),
  );
  return office.id;
}

async function place(db: Db): Promise<{ jurisdictionId: string; districtId: string }> {
  const jurisdiction = await insertJurisdiction(db);
  const district = await insertDistrict(db, { jurisdictionId: jurisdiction.id });
  return { jurisdictionId: jurisdiction.id, districtId: district.id };
}

async function personalImpactOf(db: Db, userId: string, officeId: string): Promise<number | null> {
  const rows = await db.execute<{ v: number | null }>(
    sql`select (${personalImpactSql(userId, 'o')})::float8 as v from offices o where o.id = ${officeId}::uuid`,
    'objects',
  );
  return rows[0]?.v ?? null;
}

async function singleImpactOf(db: Db, issueId: string, officeId: string): Promise<number | null> {
  const rows = await db.execute<{ v: number | null }>(
    sql`select (${singleIssueImpactSql('o', 'oi1')})::float8 as v
        from offices o
        left join office_issues oi1 on oi1.office_id = o.id and oi1.issue_id = ${issueId}
        where o.id = ${officeId}::uuid`,
    'objects',
  );
  return rows[0]?.v ?? null;
}

function expectClose(actual: number | null, expected: number | null, label: string): void {
  expect(actual === null, label).toBe(expected === null);
  if (actual !== null && expected !== null) {
    expect(Math.abs(actual - expected), label).toBeLessThan(TOLERANCE);
  }
}

describe('L-impact-sql', () => {
  it(`the SQL Impact equals impact() for 200 seeded combinations (seed ${String(SEED)})`, async () => {
    const db = getTestDb();
    const all = await issueIds(db);
    expect(all).toHaveLength(19);
    const where = await place(db);
    const rng = seededRandom(SEED);
    let capped = 0;
    for (let n = 0; n < 200; n += 1) {
      const forced = n % 20 === 19;
      let picks: { issueId: string; starred: boolean }[];
      let relevance: Map<string, 1 | 2 | 3>;
      let factors: Factors;
      if (forced) {
        // The cap: one starred issue at relevance 3, 10,000,000 people, a sheriff, a 6-year term.
        const only = pick(rng, all);
        picks = [{ issueId: only, starred: true }];
        relevance = new Map([[only, 3]]);
        factors = {
          s: scale(10_000_000, null),
          p: pivot('sheriff', null, null, null),
          t: termFactor(6),
        };
      } else {
        const chosen = drawDistinct(rng, all, 1 + Math.floor(rng() * 10));
        const starred = Math.floor(rng() * 4);
        picks = chosen.map((issueId, index) => ({ issueId, starred: index < starred }));
        relevance = new Map();
        for (const issueId of all) {
          const r = Math.floor(rng() * 4);
          if (r === 1 || r === 2 || r === 3) {
            relevance.set(issueId, r);
          }
        }
        factors = drawFactors(rng);
      }
      const user = await insertUser(db);
      await setUserIssues(db, user.id, picks);
      const officeId = await scoredOffice(db, where, factors, relevance);
      const expected = impact(picks, relevance, factors.s, factors.p, factors.t);
      const actual = await personalImpactOf(db, user.id, officeId);
      expectClose(actual, expected, `combination ${String(n)}`);
      if (forced) {
        expect(actual, `combination ${String(n)}`).toBe(100);
        capped += 1;
      }
    }
    expect(capped).toBe(10);
  });

  it(`the single-issue SQL equals impactForIssue() for 40 seeded combinations (seed ${String(SEED)})`, async () => {
    const db = getTestDb();
    const all = await issueIds(db);
    const where = await place(db);
    const rng = seededRandom(SEED);
    for (let n = 0; n < 40; n += 1) {
      const issueId = pick(rng, all);
      const r = Math.floor(rng() * 4);
      const relevance = new Map<string, 1 | 2 | 3>();
      if (r === 1 || r === 2 || r === 3) {
        relevance.set(issueId, r);
      }
      const factors = drawFactors(rng);
      const officeId = await scoredOffice(db, where, factors, relevance);
      const expected = impactForIssue(
        r === 1 || r === 2 || r === 3 ? r : 0,
        factors.s,
        factors.p,
        factors.t,
      );
      expectClose(
        await singleImpactOf(db, issueId, officeId),
        expected,
        `combination ${String(n)}`,
      );
    }
  });

  it('the worked example and Opportunity', async () => {
    const db = getTestDb();
    const [x, y] = await issueIds(db);
    if (x === undefined || y === undefined) {
      throw new Error('No issues.');
    }
    const user = await insertUser(db);
    await setUserIssues(db, user.id, [
      { issueId: x, starred: true },
      { issueId: y, starred: false },
    ]);
    const office = await insertOffice(db, {
      scale: '0.8',
      pivot: '1',
      termFactor: '1',
      ease: '50',
    });
    await setOfficeIssues(db, office.id, [
      { issueId: x, relevance: 3 },
      { issueId: y, relevance: 2 },
    ]);
    const rows = await db.execute<{ impact: number; opportunity: number }>(
      sql`select (${personalImpactSql(user.id, 'o')})::float8 as impact,
                 (${opportunitySql(personalImpactSql(user.id, 'o'), 'o')})::float8 as opportunity
          from offices o where o.id = ${office.id}::uuid`,
      'objects',
    );
    // 100 × (1 − 0.1 × 0.5333…) × 0.8 = 75.7333…
    expect(rows[0]?.impact).toBeCloseTo(75.733333333, 8);
    expect(rows[0]?.opportunity).toBeCloseTo(37.866666667, 8);
  });

  it('an office with no matching issue scores 0 and an unscored office scores null', async () => {
    const db = getTestDb();
    const [x, y] = await issueIds(db);
    if (x === undefined || y === undefined) {
      throw new Error('No issues.');
    }
    const user = await insertUser(db);
    await setUserIssues(db, user.id, [{ issueId: x, starred: true }]);
    const other = await insertOffice(db, { scale: '0.8', pivot: '1', termFactor: '1', ease: '40' });
    await setOfficeIssues(db, other.id, [{ issueId: y, relevance: 3 }]);
    expect(await personalImpactOf(db, user.id, other.id)).toBe(0);
    expect(await singleImpactOf(db, x, other.id)).toBe(0);
    const unscored = await insertOffice(db, { ease: '40' });
    await setOfficeIssues(db, unscored.id, [{ issueId: x, relevance: 3 }]);
    expect(await personalImpactOf(db, user.id, unscored.id)).toBeNull();
    expect(await singleImpactOf(db, x, unscored.id)).toBeNull();
    for (const missing of ['scale', 'pivot', 'term_factor'] as const) {
      const partial = await insertOffice(db, { scale: '1', pivot: '1', termFactor: '1' });
      await setOfficeIssues(db, partial.id, [{ issueId: x, relevance: 3 }]);
      await db.execute(
        sql`update offices set ${sql.identifier(missing)} = null where id = ${partial.id}::uuid`,
      );
      expect(await personalImpactOf(db, user.id, partial.id), missing).toBeNull();
      expect(await singleImpactOf(db, x, partial.id), missing).toBeNull();
    }
  });
});
