import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Db, Tx } from '../client.ts';
import { CONFIDENCE_FACTOR, overallBase, payFactor, paySort } from '@citizenrun/shared';
import type { RelevanceBasis } from '@citizenrun/shared';
import {
  getTestDb,
  insertDistrict,
  insertJurisdiction,
  insertOffice,
  insertUser,
  setOfficeIssues,
  setUserIssues,
} from '../testing/index.ts';
import type { OfficeListFilters } from './civic.ts';
import { rankedNullRows, rankedScanRound } from './civic-ranked.ts';
import type { RankedSort, RankedStateCursor } from './civic-ranked.ts';
import { opportunitySql, overallSql, personalImpactSql } from './impact.ts';

// The rounds of the bound scan on factory rows of the fixture states ZX and ZZ.
const TODAY = '2027-03-05';
const NO_FILTERS: OfficeListFilters = {
  issueIds: null,
  levels: null,
  officeTypeIds: null,
  jurisdictionKinds: null,
  minPayCents: null,
  fitsDayJob: false,
  maxHours: null,
  deadlineWithinDays: null,
  minImpact: null,
  minEase: null,
  q: null,
};

type Placed = { id: string; rankBase: number | null };

/** Offices of a new place of `state`, each scored with S = P = T = 1 and ease = 100 × rank_base. */
async function stateOffices(
  db: Db,
  state: string,
  rankBases: readonly (number | null)[],
): Promise<Placed[]> {
  const jurisdiction = await insertJurisdiction(db, { state });
  const district = await insertDistrict(db, { jurisdictionId: jurisdiction.id });
  const placed: Placed[] = [];
  for (const rankBase of rankBases) {
    const office = await insertOffice(db, {
      jurisdictionId: jurisdiction.id,
      districtId: district.id,
      ...(rankBase === null
        ? {}
        : {
            scale: '1',
            pivot: '1',
            termFactor: '1',
            ease: String(Math.round(rankBase * 100)),
            rankBase: String(rankBase),
          }),
    });
    placed.push({ id: office.id, rankBase });
  }
  return placed;
}

/** rank_base desc nulls last, then id: the index order. */
function indexOrder(rows: readonly Placed[]): string[] {
  return [...rows]
    .filter((row) => row.rankBase !== null)
    .sort((a, b) => (b.rankBase ?? 0) - (a.rankBase ?? 0) || (a.id < b.id ? -1 : 1))
    .map((row) => row.id);
}

async function viewer(db: Db): Promise<string> {
  const user = await insertUser(db);
  await setUserIssues(db, user.id);
  return user.id;
}

function round(
  db: Db | Tx,
  viewerId: string,
  states: RankedStateCursor[],
  sort: RankedSort = 'opportunity',
  options: { minKey?: number | null; filters?: OfficeListFilters } = {},
) {
  return rankedScanRound(db, {
    sort,
    viewerId,
    states,
    filters: options.filters ?? NO_FILTERS,
    todayPagoPago: TODAY,
    minKey: options.minKey ?? null,
  });
}

describe('rankedScanRound', () => {
  it('a key to reach leaves out the rows whose bound is below it and keeps those that equal it', async () => {
    const db = getTestDb();
    const zz = await stateOffices(db, 'ZZ', [0.9, 0.8, 0.7, 0.7, 0.6, 0.3]);
    const viewerId = await viewer(db);
    const cursor = { state: 'ZZ', afterBound: null, afterId: null, take: 10 };
    const all = await round(db, viewerId, [cursor]);
    expect(all.states[0]?.read).toBe(6);
    // 100 × 0.7 is 70: both rows at that bound could still tie with the key.
    const some = await round(db, viewerId, [cursor], 'opportunity', { minKey: 70 });
    expect(some.states[0]?.read).toBe(4);
    expect(some.rows.map((row) => row.id).sort()).toEqual(indexOrder(zz).slice(0, 4).sort());
    expect(await round(db, viewerId, [cursor], 'opportunity', { minKey: 91 })).toEqual({
      rows: [],
      states: [],
    });
  });

  it('a filter every row passes gives the rows and keys of no filter', async () => {
    const db = getTestDb();
    await stateOffices(db, 'ZZ', [0.9, 0.8, 0.5, 0.3]);
    const viewerId = await viewer(db);
    const cursor = { state: 'ZZ', afterBound: null, afterId: null, take: 3 };
    const byId = (rows: readonly { id: string; key: number }[]) =>
      [...rows].sort((a, b) => (a.id < b.id ? -1 : 1));
    for (const sort of ['opportunity', 'overall', 'impact'] as const) {
      const plain = await round(db, viewerId, [cursor], sort);
      const filtered = await round(db, viewerId, [cursor], sort, {
        filters: { ...NO_FILTERS, minEase: 0 },
      });
      expect(byId(filtered.rows), sort).toEqual(byId(plain.rows));
      expect(filtered.states, sort).toEqual(plain.states);
    }
  });

  it("a round reads each state's next rows in index order and reports its last bound", async () => {
    const db = getTestDb();
    const zz = await stateOffices(db, 'ZZ', [0.9, 0.8, 0.8, 0.5, 0.3]);
    const zx = await stateOffices(db, 'ZX', [0.7, 0.6, 0.1]);
    // A placeholder and a retired office with the highest rank_base are never read.
    const top = { scale: '1', pivot: '1', termFactor: '1', ease: '100', rankBase: '1' };
    const zzPlace = await db.execute<{ jurisdictionId: string; districtId: string }>(
      sql`select jurisdiction_id as "jurisdictionId", district_id as "districtId"
          from offices where id = ${zz[0]?.id ?? ''}::uuid`,
      'objects',
    );
    const place = zzPlace[0];
    if (place === undefined) {
      throw new Error('No place.');
    }
    await insertOffice(db, { ...place, ...top, placeholder: true });
    await insertOffice(db, { ...place, ...top, retiredAt: new Date('2027-01-01T00:00:00.000Z') });
    const viewerId = await viewer(db);
    const first = await round(db, viewerId, [
      { state: 'ZZ', afterBound: null, afterId: null, take: 2 },
      { state: 'ZX', afterBound: null, afterId: null, take: 2 },
    ]);
    const zzOrder = indexOrder(zz);
    const zxOrder = indexOrder(zx);
    expect(first.rows.map((row) => row.id).sort()).toEqual(
      [...zzOrder.slice(0, 2), ...zxOrder.slice(0, 2)].sort(),
    );
    // No issue of the viewer is on these offices: Impact and Opportunity are 0.
    expect(first.rows.every((row) => row.key === 0)).toBe(true);
    const byState = new Map(first.states.map((state) => [state.state, state]));
    expect(byState.get('ZZ')).toEqual({
      state: 'ZZ',
      read: 2,
      lastBound: '0.8',
      lastId: zzOrder[1],
      lastBoundValue: 80,
    });
    expect(byState.get('ZX')).toEqual({
      state: 'ZX',
      read: 2,
      lastBound: '0.6',
      lastId: zxOrder[1],
      lastBoundValue: 60,
    });
    const second = await round(db, viewerId, [
      { state: 'ZZ', afterBound: '0.8', afterId: zzOrder[1] ?? null, take: 2 },
      { state: 'ZX', afterBound: '0.6', afterId: zxOrder[1] ?? null, take: 2 },
    ]);
    expect(second.rows.map((row) => row.id).sort()).toEqual(
      [...zzOrder.slice(2, 4), ...zxOrder.slice(2)].sort(),
    );
    expect(second.states.find((state) => state.state === 'ZX')?.read).toBe(1);
    // A state with nothing left reads nothing and is absent.
    const done = await round(db, viewerId, [
      { state: 'ZX', afterBound: '0.1', afterId: zxOrder[2] ?? null, take: 2 },
    ]);
    expect(done).toEqual({ rows: [], states: [] });
  });

  it('the keyset never repeats or skips a row across rounds', async () => {
    const db = getTestDb();
    // Ties in rank_base fall across every round boundary of 3.
    const zz = await stateOffices(db, 'ZZ', [0.5, 0.5, 0.5, 0.5, 0.4, 0.4, 0.4, 0.2, 0.2, null]);
    const viewerId = await viewer(db);
    const expected = indexOrder(zz);
    const seen: string[] = [];
    let cursor: RankedStateCursor = { state: 'ZZ', afterBound: null, afterId: null, take: 3 };
    for (let n = 0; n < 10; n += 1) {
      const result = await round(db, viewerId, [cursor]);
      const [state] = result.states;
      if (state === undefined) {
        break;
      }
      const ids = result.rows.map((row) => row.id).sort();
      expect(ids, `round ${String(n)}`).toEqual(
        expected.slice(seen.length, seen.length + state.read).sort(),
      );
      seen.push(...expected.slice(seen.length, seen.length + state.read));
      expect(state.lastId).toBe(seen.at(-1));
      cursor = { state: 'ZZ', afterBound: state.lastBound, afterId: state.lastId, take: 3 };
    }
    expect(seen).toEqual(expected);
    expect(new Set(seen).size).toBe(9);
    // The unscored office is read by the null phase alone.
    const nulls = await rankedNullRows(db, {
      sort: 'opportunity',
      viewerId,
      states: ['ZZ'],
      afterId: null,
      take: 5,
      filters: NO_FILTERS,
      todayPagoPago: TODAY,
    });
    expect(nulls.map((row) => row.id)).toEqual(
      zz.filter((row) => row.rankBase === null).map((row) => row.id),
    );
  });

  it('the round can use the rank index', async () => {
    const db = getTestDb();
    await stateOffices(db, 'ZZ', [0.9, 0.5, 0.3]);
    const viewerId = await viewer(db);
    // With no issue row, or on pages no vacuum has marked, reading an index alone costs as much as
    // reading the rows too, and any index of the table would do.
    await db.execute(sql`insert into office_issues (office_id, issue_id, relevance)
                         select o.id, i.id, 2 from offices o cross join issues i on conflict do nothing`);
    // A snapshot open elsewhere, autovacuum's own among them, leaves the pages unmarked: vacuum until all are.
    await expect
      .poll(
        async () => {
          await db.execute(sql`vacuum analyze office_issues`);
          const [table] = await db.execute<{ marked: boolean }>(
            sql`select relpages > 0 and relallvisible = relpages as marked
                from pg_class where oid = 'office_issues'::regclass`,
            'objects',
          );
          return table?.marked;
        },
        { timeout: 20_000, interval: 100 },
      )
      .toBe(true);
    const plans = await db.transaction(async (tx) => {
      await tx.execute(sql`set local enable_seqscan = off`);
      await tx.execute(sql`set local enable_bitmapscan = off`);
      const out = new Map<RankedSort, string>();
      for (const sort of ['opportunity', 'overall', 'impact'] as const) {
        const lines: string[] = [];
        // A database whose every statement is explained: the round's one statement gives its plan.
        const explaining = {
          execute: async (query: Parameters<Tx['execute']>[0]) => {
            const rows = await tx.execute<Record<string, string>>(sql`explain ${query}`, 'objects');
            lines.push(...rows.map((row) => Object.values(row).join(' ')));
            return [];
          },
        } as unknown as Tx;
        await round(
          explaining,
          viewerId,
          [{ state: 'ZZ', afterBound: null, afterId: null, take: 2 }],
          sort,
        );
        out.set(sort, lines.join('\n'));
      }
      return out;
    });
    // Index only: no offices row and no office_issues row is read to rank an office.
    expect(plans.get('opportunity')).toContain('Index Only Scan using offices_state_rank');
    expect(plans.get('impact')).toContain('Index Only Scan using offices_state_spt');
    expect(plans.get('overall')).toContain('Index Only Scan using offices_state_overall');
    for (const plan of plans.values()) {
      expect(plan).toContain('Index Only Scan using office_issues_pkey');
    }
  });
});

describe('the overall bound scan (L-overall)', () => {
  type Pay = { annual: number | null; kind: string | null; max: number | null };
  // Paid, unpaid, an "up to" maximum only, not known; a quoted, a record and a default basis.
  const PAYS: readonly Pay[] = [
    { annual: 5_294_100, kind: 'salary', max: null },
    { annual: 0, kind: 'none', max: null },
    { annual: null, kind: null, max: 180_000 },
    { annual: null, kind: null, max: null },
    { annual: 17_400_000, kind: 'salary', max: null },
    { annual: 1_395_100, kind: 'stipend', max: null },
  ];
  const BASES: readonly RelevanceBasis[] = ['quoted', 'default', 'record_activity'];
  const EASES = [80, 40, 60, 20, 60, 90, 10] as const;

  /** Three fixture states of scored offices, every one with stored pay and confidence factors; returns the viewer. */
  async function threeStates(db: Db): Promise<{ viewerId: string; states: string[] }> {
    await db.execute(
      sql`insert into state_rules (state) values ('ZX'), ('ZY'), ('ZZ') on conflict do nothing`,
    );
    const user = await insertUser(db);
    const picks = await setUserIssues(db, user.id);
    let n = 0;
    for (const state of ['ZX', 'ZY', 'ZZ']) {
      const jurisdiction = await insertJurisdiction(db, { state });
      const district = await insertDistrict(db, { jurisdictionId: jurisdiction.id });
      for (let k = 0; k < 14; k += 1) {
        n += 1;
        const pay = PAYS[n % PAYS.length] ?? { annual: null, kind: null, max: null };
        const sorted = paySort(pay.annual, pay.kind, pay.max);
        const factor = payFactor(sorted);
        const basis = BASES[n % BASES.length] ?? 'default';
        // Every 9th office has no Ease: no rank_base and no overall_base.
        const ease = n % 9 === 0 ? null : (EASES[n % EASES.length] ?? 50);
        const rank = ease === null ? null : ease / 100;
        const office = await insertOffice(db, {
          jurisdictionId: jurisdiction.id,
          districtId: district.id,
          scale: '1',
          pivot: '1',
          termFactor: '1',
          ease: ease === null ? null : String(ease),
          rankBase: rank === null ? null : String(rank),
          payKind: pay.kind,
          payAnnualCents: pay.annual,
          payMaxAnnualCents: pay.max,
          paySortCents: sorted.cents,
          paySortBasis: sorted.basis,
          payFactor: String(factor),
          relevanceBasis: basis,
          confidenceFactor: String(CONFIDENCE_FACTOR[basis]),
          overallBase:
            rank === null ? null : String(overallBase(rank, factor, CONFIDENCE_FACTOR[basis])),
        });
        const pick = picks[n % picks.length];
        if (pick !== undefined && n % 4 !== 0) {
          await setOfficeIssues(db, office.id, [
            { issueId: pick.issueId, relevance: ((n % 3) + 1) as 1 | 2 | 3 },
          ]);
        }
      }
    }
    return { viewerId: user.id, states: ['ZX', 'ZY', 'ZZ'] };
  }

  /** Every office of the states with its exact overall, desc nulls last, then id. */
  async function bruteForce(
    db: Db,
    viewerId: string,
    states: readonly string[],
  ): Promise<{ id: string; key: number | null }[]> {
    const key = overallSql(opportunitySql(personalImpactSql(viewerId, 'o'), 'o'), 'o');
    return db.execute<{ id: string; key: number | null }>(
      sql`select o.id, (${key})::float8 as key
          from offices o
          where o.state = any(${sql.param(states)}::char(2)[])
            and o.retired_at is null and not o.placeholder
          order by (${key})::float8 desc nulls last, o.id`,
      'objects',
    );
  }

  /** The first `limit + 1` rows by the bound scan's rule: rounds of `take` per state until the page is certain. */
  async function scanFirstPage(
    db: Db,
    viewerId: string,
    states: readonly string[],
    limit: number,
    take: number,
  ): Promise<{ id: string; key: number | null }[]> {
    const cursors = new Map<string, RankedStateCursor>(
      states.map((state) => [state, { state, afterBound: null, afterId: null, take }]),
    );
    const unread = new Map<string, number>();
    const found: { id: string; key: number }[] = [];
    const byKey = (a: { id: string; key: number }, b: { id: string; key: number }) =>
      b.key - a.key || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    while (cursors.size > 0) {
      const result = await round(db, viewerId, [...cursors.values()], 'overall');
      found.push(...result.rows);
      for (const state of [...cursors.keys()]) {
        const got = result.states.find((row) => row.state === state);
        if (got === undefined || got.read < take) {
          cursors.delete(state);
          unread.delete(state);
          continue;
        }
        // Every row read has an exact overall at most 100 × its stored bound.
        expect(got.lastBoundValue).not.toBeNull();
        unread.set(state, got.lastBoundValue ?? 0);
        cursors.set(state, { state, afterBound: got.lastBound, afterId: got.lastId, take });
      }
      const last = [...found].sort(byKey)[limit];
      if (last !== undefined && [...unread.values()].every((bound) => last.key > bound)) {
        break;
      }
    }
    const page: { id: string; key: number | null }[] = found.sort(byKey).slice(0, limit + 1);
    if (page.length < limit + 1) {
      const nulls = await rankedNullRows(db, {
        sort: 'overall',
        viewerId,
        states,
        afterId: null,
        take: limit + 1 - page.length,
        filters: NO_FILTERS,
        todayPagoPago: TODAY,
      });
      page.push(...nulls.map((row) => ({ id: row.id, key: null })));
    }
    return page;
  }

  it('the overall bound scan equals a brute-force sort', async () => {
    const db = getTestDb();
    const { viewerId, states } = await threeStates(db);
    for (const scope of [['ZY'], states] as const) {
      const expected = await bruteForce(db, viewerId, scope);
      expect(expected.some((row) => row.key === null)).toBe(true);
      for (const limit of [3, 10, expected.length]) {
        const label = `${scope.join(',')} limit ${String(limit)}`;
        const page = await scanFirstPage(db, viewerId, scope, limit, 2);
        expect(page, label).toEqual(expected.slice(0, limit + 1));
      }
    }
  });

  it('every overall is at most 100 times its stored bound', async () => {
    const db = getTestDb();
    const { viewerId, states } = await threeStates(db);
    const key = overallSql(opportunitySql(personalImpactSql(viewerId, 'o'), 'o'), 'o');
    const rows = await db.execute<{ key: number | null; bound: number | null }>(
      sql`select (${key})::float8 as key, (100 * o.overall_base)::float8 as bound
          from offices o where o.state = any(${sql.param(states)}::char(2)[])`,
      'objects',
    );
    const scored = rows.filter((row) => row.key !== null);
    expect(scored.length).toBeGreaterThan(30);
    for (const row of scored) {
      expect(row.bound).not.toBeNull();
      expect(row.key ?? 0).toBeLessThanOrEqual(row.bound ?? 0);
    }
    // An office with no Ease has no overall and no bound: the null phase reads it.
    expect(rows.filter((row) => row.key === null).every((row) => row.bound === null)).toBe(true);
  });
});
