import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Db, Tx } from '../client.ts';
import {
  getTestDb,
  insertDistrict,
  insertJurisdiction,
  insertOffice,
  insertUser,
  setUserIssues,
} from '../testing/index.ts';
import type { OfficeListFilters } from './civic.ts';
import { rankedNullRows, rankedScanRound } from './civic-ranked.ts';
import type { RankedSort, RankedStateCursor } from './civic-ranked.ts';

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
) {
  return rankedScanRound(db, {
    sort,
    viewerId,
    states,
    filters: NO_FILTERS,
    todayPagoPago: TODAY,
  });
}

describe('rankedScanRound', () => {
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
    const plans = await db.transaction(async (tx) => {
      await tx.execute(sql`set local enable_seqscan = off`);
      const out = new Map<RankedSort, string>();
      for (const sort of ['opportunity', 'impact'] as const) {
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
    expect(plans.get('opportunity')).toContain('offices_state_rank');
    expect(plans.get('impact')).toContain('offices_state_spt');
  });
});
