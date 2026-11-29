import { officeIssues, offices, opportunitySql, personalImpactSql } from '@citizenrun/db';
import type { Db, OfficeListFilters, UserRow } from '@citizenrun/db';
import {
  insertDistrict,
  insertJurisdiction,
  insertUser,
  makeOffice,
  setUserIssues,
} from '@citizenrun/db/testing';
import { pivot, rankBase, scale, termFactor } from '@citizenrun/shared';
import { seededRandom } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

// The ranked fixture of the bound scan's tests: the three fixture states of the office list's
// tests, 120 offices each with scores drawn as J-score.offices would store them, ties in rank_base
// included; in each state a placeholder and a retired office with the highest rank_base; ten
// unscored offices; and a viewer with three issues, one starred. Imported by tests only.

export const RANKED_STATES = ['ZX', 'ZY', 'ZZ'] as const;
export const RANKED_SEED = 20270102;
const PER_STATE = 120;
const POPULATIONS = [null, 500, 1000, 25000, 100000, 10000000] as const;
const PIVOT_ROWS = [
  ['sheriff', null, null],
  ['city-council', 7, 4],
  ['city-council', 7, 3],
  ['city-council', 9, 2],
  ['school-board', null, 3],
] as const;
const TERMS = [null, 2, 4, 6] as const;
// Multiples of ten, so equal rank_base values are common.
const EASES = [10, 20, 30, 40, 50, 60, 70, 80, 90] as const;
const FITS = ['yes', 'likely', 'no', null] as const;

type Rng = () => number;

function pick<T>(rng: Rng, list: readonly T[]): T {
  const value = list[Math.floor(rng() * list.length)];
  if (value === undefined) {
    throw new Error('The fixture list is empty.');
  }
  return value;
}

export type RankedFixtureOffice = {
  id: string;
  state: string;
  level: string;
  scale: number | null;
  pivot: number | null;
  termFactor: number | null;
  ease: number | null;
  rankBase: number | null;
  relevance: ReadonlyMap<string, 1 | 2 | 3>;
  /** A placeholder or a retired office: never in a ranked list. */
  hidden: boolean;
};

export type RankedFixture = {
  viewer: UserRow;
  viewerIssues: { issueId: string; starred: boolean }[];
  /** Every issue id in issues.sort order. */
  issueIds: string[];
  offices: RankedFixtureOffice[];
};

function numeric(value: number | null): string | null {
  return value === null ? null : String(value);
}

/** Writes the ranked fixture (state_rules rows for ZX and ZY included) and returns what it wrote. */
export async function insertRankedFixture(db: Db): Promise<RankedFixture> {
  await db.execute(
    sql`insert into state_rules (state) values ('ZX'), ('ZY'), ('ZZ') on conflict do nothing`,
  );
  const issueRows = await db.execute<{ id: string }>(
    sql`select id from issues order by sort`,
    'objects',
  );
  const issueIds = issueRows.map((row) => row.id);
  const types = await db.execute<{ id: string; level: string }>(
    sql`select id, level from office_types order by id`,
    'objects',
  );
  const rng = seededRandom(RANKED_SEED);
  const viewerIssues = [
    { issueId: issueIds[0] ?? '', starred: true },
    { issueId: issueIds[3] ?? '', starred: false },
    { issueId: issueIds[7] ?? '', starred: false },
  ];
  const viewer = await insertUser(db);
  await setUserIssues(db, viewer.id, viewerIssues);

  const written: RankedFixtureOffice[] = [];
  const officeRows: Array<ReturnType<typeof makeOffice>> = [];
  let n = 0;
  for (const state of RANKED_STATES) {
    const jurisdiction = await insertJurisdiction(db, {
      state,
      name: `Fixture ${state} County`,
    });
    const district = await insertDistrict(db, { jurisdictionId: jurisdiction.id });
    const place = { jurisdictionId: jurisdiction.id, districtId: district.id, state };
    for (let i = 0; i < PER_STATE + 2; i += 1) {
      const type = pick(rng, types);
      const hidden = i >= PER_STATE;
      const relevance = new Map<string, 1 | 2 | 3>();
      let s: number | null = null;
      let p: number | null = null;
      let t: number | null = null;
      let ease: number | null = null;
      if (hidden) {
        // The highest rank_base of the state, and every viewer issue at relevance 3.
        s = 1;
        p = 1;
        t = 1.25;
        ease = 100;
        for (const issue of viewerIssues) {
          relevance.set(issue.issueId, 3);
        }
      } else {
        for (const issueId of issueIds) {
          const r = rng() < 0.3 ? Math.floor(rng() * 4) : 0;
          if (r === 1 || r === 2 || r === 3) {
            relevance.set(issueId, r);
          }
        }
        // Ten offices unscored; one per state scored with no Ease.
        if (n % 36 !== 7) {
          const [pivotType, bodySize, seatsUp] = pick(rng, PIVOT_ROWS);
          s = scale(pick(rng, POPULATIONS), null);
          p = pivot(pivotType, bodySize, seatsUp);
          t = termFactor(pick(rng, TERMS));
          ease = i === 50 ? null : pick(rng, EASES);
        }
        n += 1;
      }
      const base = rankBase(s, p, t, ease);
      const row = makeOffice({
        ...place,
        officeTypeId: type.id,
        scale: numeric(s),
        pivot: numeric(p),
        termFactor: numeric(t),
        ease: numeric(ease),
        rankBase: numeric(base),
        fitsDayJob: pick(rng, FITS),
        placeholder: i === PER_STATE,
        retiredAt: i === PER_STATE + 1 ? new Date('2027-01-01T00:00:00.000Z') : null,
      });
      officeRows.push(row);
      written.push({
        id: row.id,
        state,
        level: type.level,
        scale: s,
        pivot: p,
        termFactor: t,
        ease,
        rankBase: base,
        relevance,
        hidden,
      });
    }
  }
  await db.insert(offices).values(officeRows);
  const issueRowsToWrite = written.flatMap((office) =>
    [...office.relevance].map(([issueId, relevance]) => ({
      officeId: office.id,
      issueId,
      relevance,
    })),
  );
  await db.insert(officeIssues).values(issueRowsToWrite);
  return { viewer, viewerIssues, issueIds, offices: written };
}

/** The filters of the fixture's brute-force reference; the others are not used. */
export type BruteFilters = Pick<
  OfficeListFilters,
  'issueIds' | 'levels' | 'fitsDayJob' | 'minImpact' | 'minEase'
>;

/**
 * The brute-force reference: every non-retired, non-placeholder office of `states`, scored with
 * L-impact-sql and filtered in one statement, in the order of L-office-list step 5.
 */
export async function bruteForceOrder(
  db: Db,
  input: {
    sort: 'opportunity' | 'impact';
    viewerId: string;
    states: readonly string[];
    filters?: Partial<BruteFilters>;
  },
): Promise<{ id: string; key: number | null }[]> {
  const impact = personalImpactSql(input.viewerId, 'o');
  const key = input.sort === 'opportunity' ? opportunitySql(impact, 'o') : impact;
  const filters = input.filters ?? {};
  const where: SQL[] = [
    sql`o.retired_at is null`,
    sql`not o.placeholder`,
    sql`o.state = any(${sql.param(input.states)}::char(2)[])`,
  ];
  if (filters.issueIds !== undefined && filters.issueIds !== null) {
    where.push(
      sql`exists (select 1 from office_issues x
                  where x.office_id = o.id and x.issue_id = any(${sql.param(filters.issueIds)}::text[]))`,
    );
  }
  if (filters.levels !== undefined && filters.levels !== null) {
    where.push(sql`t.level = any(${sql.param(filters.levels)}::text[])`);
  }
  if (filters.fitsDayJob === true) {
    where.push(sql`o.fits_day_job in ('yes', 'likely')`);
  }
  if (filters.minImpact !== undefined && filters.minImpact !== null) {
    where.push(sql`(${impact}) >= ${filters.minImpact}`);
  }
  if (filters.minEase !== undefined && filters.minEase !== null) {
    where.push(sql`o.ease >= ${filters.minEase}`);
  }
  return db.execute<{ id: string; key: number | null }>(
    sql`select o.id, (${key})::float8 as key
        from offices o
        join office_types t on t.id = o.office_type_id
        where ${sql.join(where, sql` and `)}
        order by (${key})::float8 desc nulls last, o.id`,
    'objects',
  );
}
