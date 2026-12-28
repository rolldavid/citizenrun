import { SEARCH_LEVEL_RANK, SEARCH_MAX_OFFICES } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { refreshPowerSearch } from '../bundle/power-search.ts';
import type { Db } from '../client.ts';
import {
  getTestDb,
  insertDistrict,
  insertJurisdiction,
  insertOffice,
  insertOfficePower,
  insertOfficeholder,
  insertPerson,
  insertUser,
  setOfficeIssues,
  setUserDistricts,
  setUserIssues,
} from '../testing/index.ts';
import { SEARCH_HITS, searchNames } from './office-names.ts';
import type { SearchHits } from './office-names.ts';
import { refreshOfficeSearch } from './office-search.ts';
import {
  nameOffices,
  powerHitsForOffices,
  powerNames,
  powerOffices,
  powerOfficesInViewerDistricts,
  powerOfficesOfBodies,
  refreshOfficePowerTops,
  scorePowers,
  searchPeopleSql,
  titledOffices,
  viewerSearchState,
  withBoundedReads,
} from './search.ts';

// L-search-power-sql, L-search-office-sql and L-search-name-sql on factory rows. The powers are
// the reference rows of the migration; a test that sets phrases puts every power back after it.

const TOLERANCE = 1e-9;
const KEPT = ['utility-rates', 'zoning-land-use'] as const;

type PowerState = { id: string; phrases: string[]; search: string | null };

let savedPowers: PowerState[] = [];

async function readPowers(db: Db): Promise<PowerState[]> {
  return db.execute<PowerState>(
    sql`select id, phrases, search::text as search from powers order by id`,
    'objects',
  );
}

beforeAll(async () => {
  savedPowers = await readPowers(getTestDb());
});

afterEach(async () => {
  await getTestDb().execute(
    sql`update powers p set phrases = s.phrases, search = s.search::tsvector
        from (select * from jsonb_to_recordset(${JSON.stringify(savedPowers)}::jsonb)
              as x(id text, phrases text[], search text)) s
        where p.id = s.id`,
  );
});

/** Sets one power's phrases and rewrites every power's search vector (L-power-search). */
async function setPhrases(db: Db, powerId: string, phrases: readonly string[]): Promise<void> {
  await db.execute(
    sql`update powers set phrases = ${sql.param(phrases)}::text[] where id = ${powerId}`,
  );
  await db.transaction(async (tx) => {
    await refreshPowerSearch(tx);
  });
}

function sortIds(ids: readonly string[]): string[] {
  return [...ids].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

type Place = { jurisdictionId: string; districtId: string };

/** A ZZ jurisdiction named `name` with one district of `level`. */
async function place(db: Db, name = 'Fixture County', level = 'county'): Promise<Place> {
  const jurisdiction = await insertJurisdiction(db, { name });
  const district = await insertDistrict(db, { jurisdictionId: jurisdiction.id, level });
  return { jurisdictionId: jurisdiction.id, districtId: district.id };
}

type OfficeSpec = {
  type: string;
  powers?: readonly (readonly [string, 1 | 2 | 3])[];
  title?: string;
  placeholder?: boolean;
  retired?: boolean;
  rankBase?: number;
  scored?: boolean;
};

/** An office of the place holding the given powers; `scored` sets scale, pivot and term factor to 1. */
async function office(db: Db, where: Place, spec: OfficeSpec): Promise<string> {
  const row = await insertOffice(db, {
    ...where,
    officeTypeId: spec.type,
    ...(spec.title === undefined ? {} : { title: spec.title }),
    placeholder: spec.placeholder ?? false,
    retiredAt: spec.retired === true ? new Date('2027-01-01T00:00:00.000Z') : null,
    rankBase: spec.rankBase === undefined ? null : String(spec.rankBase),
    ...(spec.scored === true ? { scale: '1', pivot: '1', termFactor: '1' } : {}),
  });
  for (const [powerId, relevance] of spec.powers ?? []) {
    await insertOfficePower(db, { officeId: row.id, powerId, relevance });
  }
  return row.id;
}

describe('scorePowers', () => {
  it('gives an exact phrase a score of 1', async () => {
    const db = getTestDb();
    await setPhrases(db, 'utility-rates', ['who sets my electric rates']);
    const rows = await scorePowers(
      db,
      ['who', 'sets', 'my', 'electric', 'rates'],
      'who sets my electric rates',
    );
    expect(rows[0]?.powerId).toBe('utility-rates');
    expect(typeof rows[0]?.score).toBe('number');
    expect(Math.abs((rows[0]?.score ?? 0) - 1)).toBeLessThan(TOLERANCE);
  });

  it('restores the powers after a test that changed phrases', async () => {
    expect(await readPowers(getTestDb())).toEqual(savedPowers);
  });

  it('drops groups that hold only stop words', async () => {
    const db = getTestDb();
    await setPhrases(db, 'utility-rates', ['who is my mayor']);
    const rows = await scorePowers(db, ['who', 'is', 'my'], 'who is my');
    const similarities = await db.execute<{ id: string; s: number }>(
      sql`select id, coalesce((select max(similarity('who is my', ph)) from unnest(phrases) as ph), 0)::float8 as s
          from powers where search is not null order by id`,
      'objects',
    );
    expect(rows).toHaveLength(similarities.length);
    const expected = new Map(similarities.map((row) => [row.id, 0.4 * row.s]));
    expect(expected.get('utility-rates')).toBeGreaterThan(0);
    for (const row of rows) {
      expect(
        Math.abs(row.score - (expected.get(row.powerId) ?? Number.NaN)),
        row.powerId,
      ).toBeLessThan(TOLERANCE);
    }
  });

  it('counts a synonym group once', async () => {
    const db = getTestDb();
    await setPhrases(db, 'utility-rates', []);
    const [lexemes] = await db.execute<{ electr: boolean; bill: boolean }>(
      sql`select 'electr' = any(tsvector_to_array(search)) as electr,
                 'bill' = any(tsvector_to_array(search)) as bill
          from powers where id = 'utility-rates'`,
      'objects',
    );
    expect(lexemes).toEqual({ electr: true, bill: false });
    const rows = await scorePowers(db, ['light electric electricity', 'bill'], 'light bill');
    const score = rows.find((row) => row.powerId === 'utility-rates')?.score;
    // A share of 1/2 at weight 0.6, and no phrase to compare.
    expect(Math.abs((score ?? 0) - 0.3)).toBeLessThan(TOLERANCE);
  });

  it('leaves out powers without a vector', async () => {
    const db = getTestDb();
    await setPhrases(db, 'utility-rates', ['who sets my electric rates']);
    await db.execute(sql`update powers set search = null where id = 'housing-court'`);
    const rows = await scorePowers(db, ['eviction'], 'eviction');
    expect(rows.map((row) => row.powerId)).not.toContain('housing-court');
    expect(rows).toHaveLength(savedPowers.length - 1);
    const ids = rows.map((row) => row.powerId);
    for (let i = 1; i < rows.length; i += 1) {
      const before = rows[i - 1];
      const now = rows[i];
      if (before !== undefined && now !== undefined) {
        expect(before.score >= now.score, ids.join(',')).toBe(true);
      }
    }
  });
});

describe('powerOffices', () => {
  it('reads tier 1 from the viewer districts', async () => {
    const db = getTestDb();
    const viewer = await insertUser(db);
    const first = await place(db);
    const second = await insertDistrict(db, { jurisdictionId: first.jurisdictionId });
    const secondPlace = { jurisdictionId: first.jurisdictionId, districtId: second.id };
    const outside = await place(db);
    await setUserDistricts(db, viewer.id, [first.districtId, second.id]);
    const [issue] = await db.execute<{ id: string }>(
      sql`select id from issues order by sort limit 1`,
      'objects',
    );
    if (issue === undefined) {
      throw new Error('The migration holds no issue.');
    }
    await setUserIssues(db, viewer.id, [{ issueId: issue.id }]);

    const withImpact = await office(db, first, {
      type: 'city-council',
      powers: [['utility-rates', 3]],
      scored: true,
    });
    await setOfficeIssues(db, withImpact, [{ issueId: issue.id, relevance: 3 }]);
    const zeroImpact = await office(db, first, {
      type: 'township-board',
      powers: [['utility-rates', 3]],
      scored: true,
    });
    const localA = await office(db, first, { type: 'mayor', powers: [['utility-rates', 3]] });
    const localB = await office(db, secondPlace, {
      type: 'school-board',
      powers: [['zoning-land-use', 3]],
    });
    const county = await office(db, first, {
      type: 'sheriff',
      powers: [
        ['zoning-land-use', 3],
        ['utility-rates', 1],
      ],
    });
    const federal = await office(db, secondPlace, {
      type: 'us-house',
      powers: [['utility-rates', 3]],
    });
    const state = await office(db, first, {
      type: 'utility-commission',
      powers: [['utility-rates', 2]],
    });
    await office(db, first, {
      type: 'city-council',
      powers: [['utility-rates', 3]],
      placeholder: true,
    });
    await office(db, first, {
      type: 'city-council',
      powers: [['utility-rates', 3]],
      retired: true,
    });
    await office(db, first, { type: 'trial-judge', powers: [['housing-court', 3]] });
    await office(db, outside, { type: 'city-council', powers: [['utility-rates', 3]] });

    const rows = await powerOfficesInViewerDistricts(db, KEPT, viewer.id);
    expect(rows.map((row) => row.officeId)).toEqual([
      withImpact,
      zeroImpact,
      ...sortIds([localA, localB]),
      county,
      federal,
      state,
    ]);
    expect(rows.find((row) => row.officeId === county)).toEqual({
      officeId: county,
      body: `${first.jurisdictionId}:sheriff:ZZ`,
      relevance: 3,
      level: 'county',
    });
    expect(rows.find((row) => row.officeId === state)?.relevance).toBe(2);
  });

  it('fills the state with tier 2', async () => {
    const db = getTestDb();
    const viewer = await insertUser(db);
    const home = await place(db);
    const elsewhere = await place(db, 'Fixture Lakes Region');
    const otherState = await insertJurisdiction(db, { state: 'NC' });
    const other = {
      jurisdictionId: otherState.id,
      districtId: (await insertDistrict(db, { jurisdictionId: otherState.id })).id,
    };
    await setUserDistricts(db, viewer.id, [home.districtId]);

    const tier1: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      tier1.push(await office(db, home, { type: 'city-council', powers: [['utility-rates', 1]] }));
    }
    type Expected = { id: string; relevance: number; rankBase: number | null };
    const inState: Expected[] = [];
    for (let i = 0; i < 60; i += 1) {
      const relevance = i < 5 ? 3 : 2;
      const rankBase = i % 3 === 0 ? null : i;
      const id = await office(db, elsewhere, {
        type: 'city-council',
        powers: [['utility-rates', relevance]],
        ...(rankBase === null ? {} : { rankBase }),
      });
      inState.push({ id, relevance, rankBase });
    }
    await office(db, elsewhere, {
      type: 'city-council',
      powers: [['utility-rates', 3]],
      placeholder: true,
    });
    await office(db, other, { type: 'city-council', powers: [['utility-rates', 3]] });

    const ordered = [...inState].sort((a, b) => {
      if (a.relevance !== b.relevance) {
        return b.relevance - a.relevance;
      }
      if (a.rankBase !== b.rankBase) {
        if (a.rankBase === null) {
          return 1;
        }
        if (b.rankBase === null) {
          return -1;
        }
        return b.rankBase - a.rankBase;
      }
      return a.id < b.id ? -1 : 1;
    });
    const ids = await powerOffices(db, { keptPowerIds: KEPT, viewerId: viewer.id });
    expect(ids).toHaveLength(SEARCH_MAX_OFFICES);
    expect(ids.slice(0, 3)).toEqual(sortIds(tier1));
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.slice(3)).toEqual(ordered.slice(0, 47).map((row) => row.id));
  });

  it('uses tier 3 only without a state', async () => {
    const db = getTestDb();
    const viewer = await insertUser(db);
    const where = await place(db);
    const both = await office(db, where, {
      type: 'city-council',
      powers: [
        ['utility-rates', 3],
        ['zoning-land-use', 2],
      ],
    });
    const countyRanked = await office(db, where, {
      type: 'sheriff',
      powers: [['utility-rates', 3]],
      rankBase: 5,
    });
    const countyUnranked = await office(db, where, {
      type: 'county-assessor',
      powers: [['utility-rates', 3]],
    });
    const localRanked = await office(db, where, {
      type: 'mayor',
      powers: [['zoning-land-use', 2]],
      rankBase: 1,
    });
    const localUnranked = await office(db, where, {
      type: 'school-board',
      powers: [['zoning-land-use', 2]],
    });
    await office(db, where, {
      type: 'city-council',
      powers: [['utility-rates', 3]],
      placeholder: true,
    });
    await office(db, where, {
      type: 'city-council',
      powers: [['utility-rates', 3]],
      retired: true,
    });
    await office(db, where, { type: 'trial-judge', powers: [['housing-court', 3]] });

    expect(await viewerSearchState(db, viewer.id)).toBeNull();
    expect(await powerOffices(db, { keptPowerIds: KEPT, viewerId: viewer.id })).toEqual([
      both,
      countyRanked,
      countyUnranked,
      localRanked,
      localUnranked,
    ]);
  });

  it('orders the levels as SEARCH_LEVEL_RANK does', async () => {
    const db = getTestDb();
    const viewer = await insertUser(db);
    const where = await place(db);
    const byLevel = new Map<string, string>();
    for (const [level, type] of [
      ['federal', 'us-house'],
      ['state', 'utility-commission'],
      ['special', 'transit-board'],
      ['county', 'sheriff'],
      ['local', 'city-council'],
    ] as const) {
      byLevel.set(level, await office(db, where, { type, powers: [['utility-rates', 2]] }));
    }
    const levels = Object.entries(SEARCH_LEVEL_RANK)
      .sort(([, a], [, b]) => a - b)
      .map(([level]) => level);
    expect(await powerOffices(db, { keptPowerIds: KEPT, viewerId: viewer.id })).toEqual(
      levels.map((level) => byLevel.get(level)),
    );
  });

  it('returns [] when no power is kept', async () => {
    const db = getTestDb();
    const viewer = await insertUser(db);
    const where = await place(db);
    await setUserDistricts(db, viewer.id, [where.districtId]);
    await office(db, where, { type: 'city-council', powers: [['utility-rates', 3]] });
    expect(await powerOffices(db, { keptPowerIds: [], viewerId: viewer.id })).toEqual([]);
  });
});

describe('office_power_tops', () => {
  type Top = { scope: string; power_id: string; office_id: string };

  async function tops(db: Db): Promise<Top[]> {
    return db.execute<Top>(
      sql`select scope, power_id, office_id from office_power_tops order by 1, 2, 3`,
      'objects',
    );
  }

  /** A visitor's power offices with the kept rows, and with none so that every office is read. */
  async function bothWays(
    db: Db,
    viewerId: string | null,
    kept: readonly string[] = KEPT,
  ): Promise<{ kept: string[]; read: string[] }> {
    const fromTops = await powerOffices(db, { keptPowerIds: kept, viewerId });
    const read = await db
      .transaction(async (tx) => {
        await tx.execute(sql`delete from office_power_tops`);
        const found = await powerOffices(tx, { keptPowerIds: kept, viewerId });
        throw Object.assign(new Error('undo'), { found });
      })
      .catch((error: unknown) => (error as { found: string[] }).found);
    return { kept: fromTops, read };
  }

  it('answers as a read of every office does, in the nation and in a state', async () => {
    const db = getTestDb();
    const viewer = await insertUser(db);
    const nc = await place(db, 'Fixture NC');
    const other = await insertJurisdiction(db, { state: 'WA' });
    const wa: Place = {
      jurisdictionId: other.id,
      districtId: (await insertDistrict(db, { jurisdictionId: other.id })).id,
    };
    await setUserDistricts(db, viewer.id, [nc.districtId]);
    const elsewhere: Place = {
      ...nc,
      districtId: (await insertDistrict(db, { jurisdictionId: nc.jurisdictionId })).id,
    };
    // One statement for all of them: a factory call each takes longer than a test may.
    await db.execute(
      sql`with made as (
            insert into offices (id, source_key, slug, jurisdiction_id, district_id, office_type_id,
                                 state, title, rank_base, retired_at, placeholder)
            select gen_random_uuid(), 'fixture:tops:' || n, 'fixture-tops-' || n,
                   p.jurisdiction_id::uuid, p.district_id::uuid,
                   (array['mayor', 'sheriff', 'transit-board', 'utility-commission'])[n % 4 + 1],
                   j.state, 'Fixture ' || n, case when n % 5 > 0 then n * 7 % 90 end,
                   case when n % 17 = 0 then now() end, n % 19 = 0
            from generate_series(0, 259) as n
            join (values (0, ${wa.jurisdictionId}, ${wa.districtId}),
                         (1, ${nc.jurisdictionId}, ${nc.districtId}),
                         (2, ${elsewhere.jurisdictionId}, ${elsewhere.districtId}))
              as p(which, jurisdiction_id, district_id)
              on p.which = case when n % 3 = 0 then 0 when n % 8 = 0 then 1 else 2 end
            join jurisdictions j on j.id = p.jurisdiction_id::uuid
            returning id, substr(source_key, 14)::int as n
          )
          insert into office_powers (office_id, power_id, relevance, confidence)
          select id, case when n % 2 = 0 then 'utility-rates' else 'zoning-land-use' end, n % 3 + 1,
                 'high'
          from made`,
    );
    await refreshOfficePowerTops(db);
    for (const viewerId of [null, viewer.id]) {
      for (const kept of [KEPT, ['utility-rates'], ['zoning-land-use']]) {
        const both = await bothWays(db, viewerId, kept);
        expect(both.kept).toHaveLength(SEARCH_MAX_OFFICES);
        expect(both.kept).toEqual(both.read);
      }
    }
    // A second run finds nothing to write.
    expect(await refreshOfficePowerTops(db)).toBe(0);
  });

  it('answers for a state that a text names, whoever asks and whatever their own state', async () => {
    const db = getTestDb();
    const viewer = await insertUser(db);
    const at = async (state: string): Promise<Place> => {
      const { id } = await insertJurisdiction(db, { state });
      const district = await insertDistrict(db, { jurisdictionId: id });
      return { jurisdictionId: id, districtId: district.id };
    };
    const [nc, wa, us] = [await at('NC'), await at('WA'), await at('US')];
    const powers = [['utility-rates', 3]] as const;
    const mine = await office(db, nc, { type: 'mayor', powers });
    const mayor = await office(db, wa, { type: 'mayor', powers });
    const statewide = await office(db, wa, { type: 'governor', powers });
    const federal = await office(db, us, { type: 'us-president', powers });
    await setUserDistricts(db, viewer.id, [nc.districtId]);
    await refreshOfficePowerTops(db);
    const inState = async (viewerId: string | null, state: string): Promise<string[]> => {
      const input = { keptPowerIds: KEPT, viewerId, state };
      const found = await powerOffices(db, input);
      const read = await db
        .transaction(async (tx) => {
          await tx.execute(sql`delete from office_power_tops`);
          throw Object.assign(new Error('undo'), { found: await powerOffices(tx, input) });
        })
        .catch((error: unknown) => (error as { found: string[] }).found);
      expect(read).toEqual(found);
      return found;
    };
    // The offices of the state, then those of the nation that serve it too.
    expect(await inState(null, 'WA')).toEqual([mayor, statewide, federal]);
    expect(await inState(viewer.id, 'WA')).toEqual([mayor, statewide, federal]);
    expect(await inState(viewer.id, 'NC')).toEqual([mine, federal]);
    expect(await inState(viewer.id, 'OH')).toEqual([federal]);
  });

  it('gives the nation the strongest of each state, the most populous first', async () => {
    const db = getTestDb();
    const at = async (state: string, population: number, kind = 'city'): Promise<Place> => {
      const { id } = await insertJurisdiction(db, { state, kind, population });
      const district = await insertDistrict(db, { jurisdictionId: id });
      return { jurisdictionId: id, districtId: district.id };
    };
    const powers = [['utility-rates', 3]] as const;
    const [oh, pa] = [await at('OH', 11_000_000, 'state'), await at('PA', 13_000_000, 'state')];
    const [large, small] = [await at('OH', 900_000), await at('OH', 90_000)];
    const governor = await office(db, oh, { type: 'governor', powers });
    const members: string[] = [];
    for (let i = 0; i < 4; i += 1) {
      const { id } = await insertDistrict(db, { jurisdictionId: oh.jurisdictionId, population: 9 });
      const seat = { jurisdictionId: oh.jurisdictionId, districtId: id };
      members.push(await office(db, seat, { type: 'state-house', powers, rankBase: 9 - i }));
    }
    const pennsylvania = await office(db, pa, { type: 'governor', powers });
    // Impact alone put the small place first.
    const council = await office(db, small, { type: 'city-council', powers, rankBase: 99 });
    const mayor = await office(db, large, { type: 'mayor', powers });
    const shares = await office(db, pa, { type: 'state-house', powers: [['utility-rates', 1]] });
    // Of a power that the text matches less, whatever its relevance.
    const other = await office(db, pa, { type: 'mayor', powers: [['zoning-land-use', 3]] });
    // The third seat of a body and the later ones come after everything else.
    const expected = [
      ...[pennsylvania, governor, mayor, council, ...members.slice(0, 2)],
      ...[other, shares, ...members.slice(2)],
    ];
    const visitor = { keptPowerIds: ['utility-rates', 'zoning-land-use'], viewerId: null };
    expect(await powerOffices(db, visitor)).toEqual(expected);
    await refreshOfficePowerTops(db);
    expect(await powerOffices(db, visitor)).toEqual(expected);
    // Asked for the other way round, the other power leads.
    const swapped = ['zoning-land-use', 'utility-rates'];
    expect((await powerOffices(db, { ...visitor, keptPowerIds: swapped }))[0]).toBe(other);
  });

  it('keeps room for the other bodies when one has more seats than are kept', async () => {
    const db = getTestDb();
    const where = await place(db);
    const powers = [['utility-rates', 3]] as const;
    await db.execute(
      sql`with made as (
            insert into offices (id, source_key, slug, jurisdiction_id, district_id, office_type_id,
                                 state, title, rank_base)
            select gen_random_uuid(), 'fixture:seat:' || n, 'fixture-seat-' || n,
                   ${where.jurisdictionId}::uuid, ${where.districtId}::uuid, 'city-council', j.state,
                   'Fixture seat ' || n, 100 + n
            from generate_series(1, 80) as n
            join jurisdictions j on j.id = ${where.jurisdictionId}::uuid
            returning id
          )
          insert into office_powers (office_id, power_id, relevance, confidence)
          select id, 'utility-rates', 3, 'high' from made`,
    );
    const mayor = await office(db, where, { type: 'mayor', powers });
    // Of another power, which the first one alone would leave no room for.
    const board = await office(db, where, {
      type: 'transit-board',
      powers: [['zoning-land-use', 3]],
    });
    await refreshOfficePowerTops(db);
    const found = await powerOfficesOfBodies(db, {
      keptPowerIds: KEPT,
      viewerId: null,
      state: 'ZZ',
    });
    // Two seats of the council, the mayor whose Impact nobody knows, the board; then the council again.
    expect(found).toHaveLength(SEARCH_MAX_OFFICES);
    expect(found.slice(2, 4).map((row) => row.officeId)).toEqual([mayor, board]);
    expect(new Set(found.map((row) => row.body)).size).toBe(3);
    const kept = await db.execute<{ scope: string }>(
      sql`select scope from office_power_tops where office_id = ${mayor}::uuid order by scope`,
      'objects',
    );
    expect(kept).toHaveLength(2);
  });

  it('leaves out an office retired, made a placeholder, stripped of the power or removed since', async () => {
    const db = getTestDb();
    const where = await place(db);
    const made: string[] = [];
    for (let i = 0; i < 6; i += 1) {
      made.push(
        await office(db, where, { type: 'mayor', powers: [['utility-rates', 3]], rankBase: 9 - i }),
      );
    }
    await refreshOfficePowerTops(db);
    const visitor = { keptPowerIds: KEPT, viewerId: null };
    expect(await powerOffices(db, visitor)).toEqual(made);
    const [retired, placeholder, stripped, removed, ...left] = made;
    await db.execute(sql`update offices set retired_at = now() where id = ${retired}`);
    await db.execute(sql`update offices set placeholder = true where id = ${placeholder}`);
    await db.execute(sql`delete from office_powers where office_id = ${stripped}`);
    await db.execute(sql`delete from offices where id = ${removed}`);
    expect(await powerOffices(db, visitor)).toEqual(left);
    // The next run drops their rows, and an office brought back returns with the run after it.
    expect(await refreshOfficePowerTops(db)).toBeGreaterThan(0);
    expect(new Set((await tops(db)).map((row) => row.office_id))).toEqual(new Set(left));
    await db.execute(sql`update offices set retired_at = null where id = ${retired}`);
    await refreshOfficePowerTops(db);
    expect(await powerOffices(db, visitor)).toEqual([retired, ...left]);
  });
});

describe('office_power_tops that cannot answer', () => {
  /** The statements a power search sends. */
  async function sent(
    db: Db,
    input: Parameters<typeof powerOffices>[1],
  ): Promise<{ found: string[]; statements: string }> {
    const statements: string[] = [];
    const watched = new Proxy(db, {
      get(target, key) {
        if (key !== 'execute') {
          return Reflect.get(target, key) as unknown;
        }
        return async (query: SQL, mode: 'objects') => {
          statements.push(new PgDialect().sqlToQuery(query).sql);
          return target.execute(query, mode);
        };
      },
    });
    return { found: await powerOffices(watched, input), statements: statements.join('\n') };
  }

  it('reads every office when none of the kept ones is live', async () => {
    const db = getTestDb();
    const where = await place(db);
    const viewer = await insertUser(db);
    const own = await insertDistrict(db, { jurisdictionId: where.jurisdictionId });
    await setUserDistricts(db, viewer.id, [own.id]);
    const old = await office(db, where, { type: 'mayor', powers: [['utility-rates', 3]] });
    await refreshOfficePowerTops(db);
    // As a load that gives every office a new id leaves them.
    await db.execute(sql`update offices set retired_at = now() where id = ${old}`);
    const next = await office(db, where, { type: 'mayor', powers: [['utility-rates', 3]] });
    for (const viewerId of [null, viewer.id]) {
      expect(await powerOffices(db, { keptPowerIds: KEPT, viewerId })).toEqual([next]);
    }
  });

  it('says none without reading every office when nothing in the state holds the power', async () => {
    const db = getTestDb();
    const viewer = await insertUser(db);
    const nc = await insertJurisdiction(db, { state: 'NC' });
    const own = await insertDistrict(db, { jurisdictionId: nc.id });
    await setUserDistricts(db, viewer.id, [own.id]);
    const input = { keptPowerIds: KEPT, viewerId: viewer.id };
    // Nothing was ever kept, so only the offices themselves can tell.
    expect((await sent(db, input)).statements).toContain('offices_state_rank');
    await office(db, await place(db), { type: 'mayor', powers: [['utility-rates', 3]] });
    await refreshOfficePowerTops(db);
    const { found, statements } = await sent(db, input);
    expect(found).toEqual([]);
    expect(statements).not.toContain('offices_state_rank');
  });
});

describe('viewerSearchState', () => {
  it('reads the state-level district, else the most frequent state, else null', async () => {
    const db = getTestDb();
    const nc = await insertJurisdiction(db, { state: 'NC' });
    const wa = await insertJurisdiction(db, { state: 'WA' });
    const district = async (
      jurisdictionId: string,
      level: string,
      retired = false,
    ): Promise<string> =>
      (
        await insertDistrict(db, {
          jurisdictionId,
          level,
          ...(retired ? { retiredAt: new Date('2027-01-01T00:00:00.000Z') } : {}),
        })
      ).id;

    const stateLevel = await insertUser(db);
    await setUserDistricts(db, stateLevel.id, [
      await district(nc.id, 'state'),
      await district(wa.id, 'county'),
      await district(wa.id, 'county'),
    ]);
    expect(await viewerSearchState(db, stateLevel.id)).toBe('NC');

    const frequent = await insertUser(db);
    await setUserDistricts(db, frequent.id, [
      await district(wa.id, 'county'),
      await district(wa.id, 'local'),
      await district(nc.id, 'county'),
    ]);
    expect(await viewerSearchState(db, frequent.id)).toBe('WA');

    const tie = await insertUser(db);
    await setUserDistricts(db, tie.id, [
      await district(wa.id, 'county'),
      await district(nc.id, 'county'),
    ]);
    expect(await viewerSearchState(db, tie.id)).toBe('NC');

    const none = await insertUser(db);
    expect(await viewerSearchState(db, none.id)).toBeNull();

    const retiredStateLevel = await insertUser(db);
    await setUserDistricts(db, retiredStateLevel.id, [
      await district(nc.id, 'state', true),
      await district(wa.id, 'county'),
    ]);
    expect(await viewerSearchState(db, retiredStateLevel.id)).toBe('WA');

    const retiredCounties = await insertUser(db);
    await setUserDistricts(db, retiredCounties.id, [
      await district(nc.id, 'county', true),
      await district(nc.id, 'county', true),
      await district(wa.id, 'county'),
    ]);
    expect(await viewerSearchState(db, retiredCounties.id)).toBe('WA');
  });
});

describe('nameOffices', () => {
  /** A search with the statistics of the offices as they are, which tell the common words. */
  async function namesOf(
    db: Db,
    normalized: string,
    most?: SearchHits,
  ): Promise<Awaited<ReturnType<typeof nameOffices>>> {
    await db.execute(sql`analyze offices`);
    return nameOffices(db, normalized, most);
  }

  async function searchable(db: Db, where: Place, spec: OfficeSpec): Promise<string> {
    const id = await office(db, where, spec);
    await refreshOfficeSearch(db, [id]);
    return id;
  }

  function ids(rows: readonly { officeId: string }[]): string[] {
    return rows.map((row) => row.officeId);
  }

  it('finds a title by full text', async () => {
    const db = getTestDb();
    const where = await place(db);
    const harbor = await searchable(db, where, {
      type: 'special-district-other',
      title: 'Fixture Harbor Commissioner',
    });
    const treasurer = await searchable(db, where, {
      type: 'county-treasurer',
      title: 'Fixture County Treasurer',
    });
    const found = ids(await namesOf(db, 'harbor'));
    expect(found).toEqual([harbor]);
    expect(found).not.toContain(treasurer);
  });

  it('finds a misspelled title by trigram', async () => {
    const db = getTestDb();
    const where = await place(db, 'Fixture Lakes Region');
    const sheriff = await searchable(db, where, {
      type: 'sheriff',
      title: 'Fixture County Sheriff',
    });
    const control = await searchable(db, where, {
      type: 'special-district-other',
      title: 'Fixture Harbor Commissioner',
    });
    const found = ids(await namesOf(db, 'sherif fixture county'));
    expect(found).toContain(sheriff);
    expect(found).not.toContain(control);
  });

  it('finds the offices of a jurisdiction by its name, placeholders included', async () => {
    const db = getTestDb();
    const where = await place(db, 'Fixture County');
    const master = await searchable(db, where, {
      type: 'special-district-other',
      title: 'Harbor Master',
    });
    const placeholder = await searchable(db, where, {
      type: 'special-district-other',
      title: 'Dock Master',
      placeholder: true,
    });
    const retired = await searchable(db, where, {
      type: 'special-district-other',
      title: 'Harbor Pilot',
      retired: true,
    });
    const retiredPlace = await place(db, 'Fixture County');
    await db.execute(
      sql`update jurisdictions set retired_at = '2027-01-01T00:00:00Z' where id = ${retiredPlace.jurisdictionId}`,
    );
    const ofRetired = await searchable(db, retiredPlace, {
      type: 'special-district-other',
      title: 'Port Warden',
    });
    const found = ids(await namesOf(db, 'fixtur countey'));
    expect(sortIds(found)).toEqual(sortIds([master, placeholder]));
    expect(found).not.toContain(retired);
    expect(found).not.toContain(ofRetired);
  });

  it('returns at most 50 rows, best first, then by id', async () => {
    const db = getTestDb();
    const where = await place(db);
    const exact = await searchable(db, where, {
      type: 'special-district-other',
      title: 'Harbor Commissioner',
    });
    const alike: string[] = [];
    for (let i = 0; i < 60; i += 1) {
      alike.push(
        await office(db, where, {
          type: 'special-district-other',
          title: 'Fixture Harbor Commissioner',
        }),
      );
    }
    await refreshOfficeSearch(db, alike);
    const rows = await namesOf(db, 'harbor commissioner');
    expect(rows).toHaveLength(50);
    expect(ids(rows)).toEqual([exact, ...sortIds(alike).slice(0, 49)]);
    expect(rows[0]?.score).toBeCloseTo(1, 9);
    for (let i = 1; i < rows.length; i += 1) {
      expect((rows[i - 1]?.score ?? 0) >= (rows[i]?.score ?? 0)).toBe(true);
    }
  });

  it('marks the offices whose whole title is the text, and no other', async () => {
    const db = getTestDb();
    const where = await place(db, 'Harbor County');
    const spec = { type: 'special-district-other' };
    const whole = await searchable(db, where, {
      ...spec,
      title: 'Harbor County Commissioner, District 3',
    });
    // The same words in another order are as similar, and the place's name is the whole text.
    const turned = await searchable(db, where, {
      ...spec,
      title: 'District 3 Commissioner, Harbor County',
    });
    const rows = await namesOf(db, 'harbor county commissioner district 3');
    expect(rows.filter((row) => row.exact).map((row) => row.officeId)).toEqual([whole]);
    expect(ids(rows)).toContain(turned);
    const ofPlace = await namesOf(db, 'harbor county');
    expect(ofPlace[0]?.score).toBeCloseTo(1, 9);
    expect(ofPlace.some((row) => row.exact)).toBe(false);
  });

  it('ranks every match when no part is full, and the nearest titles first when one is', async () => {
    const db = getTestDb();
    const wheres = [
      await place(db, 'Harbor County'),
      await place(db, 'Fixture Lakes Region'),
      await place(db, 'Port Harbor'),
    ];
    const titles = [
      'Harbor Master',
      'Harbor Commissioner',
      'Commissioner of the Harbor and Harbor Works',
      'Harbour Pilot',
      'Clerk',
      'County Clerk',
    ];
    const made: string[] = [];
    for (let i = 0; i < 90; i += 1) {
      const where = wheres[i % 3];
      if (where === undefined) {
        throw new Error('No place.');
      }
      const ward = i % 4 === 0 ? '' : `, Ward ${String(i)}`;
      made.push(
        await office(db, where, {
          type: i % 2 === 0 ? 'special-district-other' : 'county-treasurer',
          title: `${titles[i % 6] ?? ''}${ward}`,
          placeholder: i % 10 === 0,
          retired: i % 13 === 5,
        }),
      );
    }
    await refreshOfficeSearch(db, made);
    // Every office scored, with no index and no limit on what is read. A misspelled text is also
    // read as `meant`, whose matches count three quarters, and a word that no office holds is dropped.
    const ranked = async (q: string, meant = q): Promise<{ officeId: string; score: number }[]> => {
      const rows = await db.execute<{ id: string; score: number | string }>(
        sql`select o.id, greatest(ts_rank_cd(o.search, t.tsq, 32),
                                  (0.75 * ts_rank_cd(o.search, t.meant, 32))::real,
                                  similarity(o.title, ${q}), similarity(j.name, ${q}),
                                  similarity(o.title || ' ' || j.name, ${q})) as score
            from offices o
            join jurisdictions j on j.id = o.jurisdiction_id
            cross join (select plainto_tsquery('english', ${q}) as tsq,
                               plainto_tsquery('english', ${meant}) as meant) t
            where o.retired_at is null
              and (o.search @@ t.tsq or similarity(o.title, ${q}) >= 0.3::real
                   or (o.search @@ t.meant and j.retired_at is null)
                   or (greatest(similarity(j.name, ${q}), similarity(o.title || ' ' || j.name, ${q})) >= 0.3::real
                       and j.retired_at is null))
            order by score desc, similarity(o.title, ${q}) desc, o.id`,
        'objects',
      );
      return rows.map((row) => ({ officeId: row.id, score: Number(row.score) }));
    };
    const queries = [
      'harbor',
      'harbor commissioner',
      'clerk',
      'county',
      'harbor county',
      'port harbor pilot',
      'treasurer',
      'ward 7',
      'lighthouse',
      'the',
      'harbor works',
    ];
    for (const q of queries) {
      const found = (await namesOf(db, q)).map(({ officeId, score }) => ({ officeId, score }));
      expect(found, q).toEqual((await ranked(q)).slice(0, 50));
    }
    const misspelled = await namesOf(db, 'harbr mastr');
    expect(misspelled.map(({ officeId, score }) => ({ officeId, score }))).toEqual(
      (await ranked('harbr mastr', 'harbor master')).slice(0, 50),
    );
    // Four offices by their words or place and twenty near the text: the nearest titles lead.
    const capped = await namesOf(db, 'harbor master', {
      title: 2,
      any: 1,
      place: 1,
      near: 20,
    });
    const all = await ranked('harbor master');
    expect(capped.length).toBeGreaterThanOrEqual(10);
    expect(capped.length).toBeLessThanOrEqual(24);
    expect(capped.slice(0, 8).map(({ officeId, score }) => ({ officeId, score }))).toEqual(
      all.slice(0, 8),
    );
    // Nothing of the setting is left behind in a caller's transaction.
    await db.transaction(async (tx) => {
      await nameOffices(tx, 'harbor');
      const [row] = await tx.execute<{ on: string }>(
        sql`select current_setting('enable_seqscan') as "on"`,
        'objects',
      );
      expect(row?.on).toBe('on');
    });
  });

  it('ranks the titles near a text from one index', async () => {
    // Until its pages are known to be visible, a table this small costs the same through any index.
    const db = getTestDb();
    await office(db, await place(db), { type: 'special-district-other' });
    await db.execute(sql`vacuum analyze offices`);
    const rows = await withBoundedReads(db, async (tx) => {
      await tx.execute(sql`set local enable_bitmapscan = off`);
      return tx.execute<{ 'QUERY PLAN': string }>(
        sql`explain (costs off) select o.id from offices o
            where o.title % 'harbor' and o.retired_at is null
            order by similarity(o.title, 'harbor') desc, o.id limit 10`,
        'objects',
      );
    });
    expect(rows.map((row) => row['QUERY PLAN']).join('\n')).toContain(
      'Index Only Scan using offices_title_near on offices',
    );
  });

  /** The plan of each statement of a search for the text. */
  async function plansOf(db: Db, normalized: string): Promise<string> {
    const plans: string[] = [];
    const undo = new Error('undo');
    const planned = withBoundedReads(db, async (tx) => {
      // A handful of offices cost the same through any index, so there are some thousands here.
      await tx.execute(
        sql`insert into offices (id, source_key, slug, jurisdiction_id, district_id, office_type_id,
                                 state, title, search)
            select gen_random_uuid(), 'fixture:many:' || n, 'fixture-many-' || n, o.jurisdiction_id,
                   o.district_id, o.office_type_id, o.state, 'Dock ' || n,
                   setweight(to_tsvector('english', 'Dock ' || n), 'A')
            from generate_series(1, 5000) as n
            cross join (select * from offices limit 1) o`,
      );
      await tx.execute(sql`analyze offices`);
      // The same holds for the words, and the server may measure their table at any moment. Words
      // that still wait to enter the index make it look dear, so they enter it first.
      await tx.execute(
        sql`insert into search_words (word) select 'dock' || n from generate_series(1, 5000) as n
            on conflict do nothing`,
      );
      await tx.execute(sql`select gin_clean_pending_list('search_words_near')`);
      await tx.execute(sql`analyze search_words`);
      const explained = new Proxy(tx, {
        get(target, key) {
          if (key !== 'execute') {
            return Reflect.get(target, key) as unknown;
          }
          return async (query: SQL, mode: 'objects') => {
            const rows = await target.execute<{ 'QUERY PLAN': string }>(
              sql`explain (costs off) ${query}`,
              'objects',
            );
            plans.push(rows.map((row) => row['QUERY PLAN']).join('\n'));
            return target.execute(query, mode);
          };
        },
      });
      await searchNames(explained, normalized, SEARCH_HITS);
      throw undo;
    });
    await expect(planned).rejects.toBe(undo);
    return plans.join('\n');
  }

  it('reads the words from one index, the name of each place from another, and walks no table', async () => {
    const db = getTestDb();
    const where = await place(db);
    await searchable(db, where, { type: 'mayor', title: 'Fixture Mayor' });
    await db.execute(sql`vacuum analyze offices`);
    await db.execute(sql`vacuum analyze jurisdictions`);
    const plans = await plansOf(db, 'mayer');
    expect(plans).toContain('Bitmap Index Scan on offices_search');
    expect(plans).not.toMatch(/Bitmap Index Scan on offices_(?!search)/);
    expect(plans).toContain('Index Only Scan using jurisdictions_name_by_id on jurisdictions');
    expect(plans).toContain('Bitmap Index Scan on search_words_near');
    expect(plans).not.toMatch(/Seq Scan on (offices|jurisdictions|search_words)/);
  });

  it('reads the shortest titles first when a word is in more offices than it reads', async () => {
    const db = getTestDb();
    const where = await place(db, 'Quill');
    const long: string[] = [];
    for (let i = 0; i < 60; i += 1) {
      long.push(
        await office(db, where, {
          type: 'special-district-other',
          title: `Commissioner of the Harbor Works and Docks, Ward ${String(i)}`,
        }),
      );
    }
    // Last written, so a read in the table's own order would not reach them.
    const short: string[] = [];
    for (let i = 0; i < 40; i += 1) {
      short.push(await office(db, where, { type: 'mayor', title: `Harbor Pilot ${String(i)}` }));
    }
    await refreshOfficeSearch(db, [...long, ...short]);
    const most = { title: 55, any: 0, place: 0, near: 0 };
    const found = ids(await namesOf(db, 'harbor', most));
    expect(found).toHaveLength(50);
    expect(short.filter((id) => !found.includes(id))).toEqual([]);
  });

  it('finds the office meant by a misspelled word, after the offices the text itself is in', async () => {
    const db = getTestDb();
    const alder = await place(db, 'Alder Falls');
    const mayer = await place(db, 'Mayer');
    const mayor = await searchable(db, alder, { type: 'mayor', title: 'Alder Falls Mayor' });
    const sheriff = await searchable(db, alder, { type: 'sheriff', title: 'Alder Falls Sheriff' });
    const clerk = await searchable(db, alder, { type: 'county-clerk', title: 'Alder Falls Clerk' });
    const council = await searchable(db, mayer, { type: 'city-council', title: 'Mayer Council' });
    const retired = await searchable(db, alder, {
      type: 'mayor',
      title: 'Alder Falls Mayor',
      retired: true,
    });
    // No title is similar to these texts, so the word alone finds the office.
    expect(ids(await namesOf(db, 'mayer'))).toEqual([council, mayor]);
    expect(ids(await namesOf(db, 'sherrif'))).toEqual([sheriff]);
    expect(ids(await namesOf(db, 'cleark'))).toEqual([clerk]);
    expect(ids(await namesOf(db, 'alder sherrif'))[0]).toBe(sheriff);
    expect(ids(await namesOf(db, 'mayer'))).not.toContain(retired);
    // A place that has ended is not found by a correction of its name.
    await db.execute(
      sql`update jurisdictions set retired_at = '2027-01-01T00:00:00Z' where id = ${alder.jurisdictionId}`,
    );
    expect(ids(await namesOf(db, 'sherrif'))).toEqual([]);
  });

  /** A town in a state, with a mayor, a sheriff and a clerk of it, whose titles name it. */
  async function town(db: Db, name: string, state: string): Promise<Record<string, string>> {
    const jurisdiction = await insertJurisdiction(db, { name, state });
    const district = await insertDistrict(db, { jurisdictionId: jurisdiction.id });
    const where = { jurisdictionId: jurisdiction.id, districtId: district.id };
    return {
      mayor: await searchable(db, where, { type: 'mayor', title: `${name} Mayor` }),
      sheriff: await searchable(db, where, { type: 'sheriff', title: `${name} Sheriff` }),
      clerk: await searchable(db, where, {
        type: 'county-clerk',
        title: `${name} Clerk of Superior Court`,
      }),
    };
  }

  it('finds an office beside a state, a year, a country or a word that no office holds', async () => {
    const db = getTestDb();
    const nc = await town(db, 'Quillmark County', 'NC');
    const tx = await town(db, 'Quillmark County', 'TX');
    const first = async (q: string): Promise<string | undefined> => ids(await namesOf(db, q))[0];
    expect(await first('quillmark county sheriff north carolina')).toBe(nc.sheriff);
    expect(await first('quillmark county sheriff nc')).toBe(nc.sheriff);
    expect(await first('quillmark county sheriff tx 2026')).toBe(tx.sheriff);
    expect(await first('mayor of quillmark texas usa')).toBe(tx.mayor);
    expect(await first('county clerk of superior court quillmark north carolina')).toBe(nc.clerk);
    expect(await first('quillmark county sherrif north carolina')).toBe(nc.sheriff);
    expect(await first('please show the quillmark county sheriff election results')).toBeOneOf([
      nc.sheriff,
      tx.sheriff,
    ]);
  });

  it('puts the office of the state named first, also by a code that is a word left out of the search', async () => {
    const db = getTestDb();
    // More offices of another state than a page holds, each with every other word of the text.
    const { id } = await insertJurisdiction(db, { name: 'Brinhaven County', state: 'CA' });
    const district = await insertDistrict(db, { jurisdictionId: id });
    const where = { jurisdictionId: id, districtId: district.id };
    await many(db, where, 'sheriff', 60, () => sql`'Brinhaven County Sheriff'`);
    for (const state of ['ME', 'IN', 'OR']) {
      const { sheriff } = await town(db, 'Brinhaven County', state);
      const q = `brinhaven county sheriff ${state.toLowerCase()}`;
      expect(ids(await namesOf(db, q))[0], q).toBe(sheriff);
    }
  });

  it('puts the offices of a state before a place elsewhere that has its name', async () => {
    const db = getTestDb();
    const kentucky = await insertJurisdiction(db, { name: 'Ohio County', state: 'KY' });
    const district = await insertDistrict(db, { jurisdictionId: kentucky.id });
    const where = { jurisdictionId: kentucky.id, districtId: district.id };
    const place = {
      sheriff: await searchable(db, where, { type: 'sheriff', title: 'Ohio County Sheriff' }),
      clerk: await searchable(db, where, { type: 'county-clerk', title: 'Ohio County Clerk' }),
    };
    const alder = await town(db, 'Alder Falls County', 'OH');
    const brindle = await town(db, 'Brindle County', 'OH');
    const rows = await namesOf(db, 'sheriff ohio');
    expect(sortIds(ids(rows.slice(0, 2)))).toEqual(
      sortIds([alder.sheriff ?? '', brindle.sheriff ?? '']),
    );
    expect(rows[2]).toMatchObject({ officeId: place.sheriff, inState: false, titled: false });
    expect(rows.slice(0, 2).every((row) => row.inState && row.titled)).toBe(true);
    // The same words name the place, with a word of its name beside the state's.
    const county = await namesOf(db, 'ohio county sheriff');
    expect(county[0]).toMatchObject({
      officeId: place.sheriff,
      inState: true,
      titled: true,
      placed: true,
    });
    expect(ids(county)).toContain(alder.sheriff);
    expect(ids(await namesOf(db, 'clerk ohio county'))[0]).toBe(place.clerk);
    // A misspelled word is no reason to leave the state.
    expect(sortIds(ids(await namesOf(db, 'sherrif ohio')).slice(0, 2))).toEqual(
      sortIds([alder.sheriff ?? '', brindle.sheriff ?? '']),
    );
    // With a word that no office has, those like the rest of the text lead, and are no more
    // guesses than they are without the state's name.
    const elm = await town(db, 'Elm County', 'OH');
    const like = await namesOf(db, 'sheriff budget ohio');
    expect(sortIds(ids(like.slice(0, 2)))).toEqual(
      sortIds([brindle.sheriff ?? '', elm.sheriff ?? '']),
    );
    expect(like[0]).toMatchObject({ inState: true, titled: false, guessed: false });
    expect(like[2]).toMatchObject({ officeId: place.sheriff, inState: false });
    const plain = await namesOf(db, 'sheriff budget');
    expect(plain.find((row) => row.officeId === elm.sheriff)?.guessed).toBe(false);
  });

  it('puts a place called by the name of a state and a word before the state', async () => {
    const db = getTestDb();
    const at = async (name: string, state: string): Promise<Place> => {
      const { id } = await insertJurisdiction(db, { name, state });
      return {
        jurisdictionId: id,
        districtId: (await insertDistrict(db, { jurisdictionId: id })).id,
      };
    };
    const council = async (name: string, state: string): Promise<string> =>
      searchable(db, await at(name, state), { type: 'city-council', title: `${name} Council` });
    const called = [await council('Ohio City city', 'OH'), await council('Ohio City city', 'MO')];
    const north = await council('North Ohio City city', 'OH');
    const alder = await council('Alder Falls city', 'OH');
    const rows = await namesOf(db, 'ohio city council');
    expect(sortIds(ids(rows.slice(0, 2)))).toEqual(sortIds(called));
    expect(rows.map((row) => row.placed)).toEqual(rows.map((row) => called.includes(row.officeId)));
    expect(ids(rows)).toEqual(expect.arrayContaining([north, alder]));
    // Without the word, the place is one of the state like any other.
    expect((await namesOf(db, 'council ohio')).some((row) => row.placed)).toBe(false);
  });

  it('tells which offices have a title that holds every word', async () => {
    const db = getTestDb();
    const where = await place(db, 'Quillmark School District');
    const member = await searchable(db, where, {
      type: 'school-board',
      title: 'Quillmark Board of Education Member',
    });
    const clerk = await searchable(db, where, { type: 'county-clerk', title: 'Quillmark Clerk' });
    // Both hold the words, but only the names of the place and of its type hold "school".
    const rows = await namesOf(db, 'quillmark school');
    expect(sortIds(ids(rows))).toEqual(sortIds([member, clerk]));
    expect(rows.some((row) => row.titled)).toBe(false);
    const titled = (await namesOf(db, 'board of education')).filter((row) => row.titled);
    expect(ids(titled)).toEqual([member]);
    expect(await titledOffices(db, [clerk, member], 'member of the board of education')).toEqual([
      member,
    ]);
    expect(await titledOffices(db, [], 'board')).toEqual([]);
  });

  it('reads a letter before a number also as the number alone', async () => {
    const db = getTestDb();
    const where = await place(db, 'Fixture State');
    const type = 'state-senate';
    await many(db, where, type, 1_200, (n) => sql`'State Senator, District ' || ${n}`);
    const titleOf = async (q: string, at = 0): Promise<string | undefined> => {
      const id = ids(await namesOf(db, q))[at];
      const rows = await db.execute<{ title: string }>(
        sql`select title from offices where id = ${id ?? null}::uuid`,
        'objects',
      );
      return rows[0]?.title;
    };
    expect(await titleOf('state senator d25')).toBe('State Senator, District 25');
    expect(await titleOf('state senator d07')).toBe('State Senator, District 7');
    // A title that is written so comes first, and the other after it.
    await searchable(db, where, { type, title: 'State Senator, D25' });
    expect(await titleOf('state senator d25')).toBe('State Senator, D25');
    expect(await titleOf('state senator d25', 1)).toBe('State Senator, District 25');
  });

  it('reads a hyphen, a dash and "or" as text, never as an operator', async () => {
    const db = getTestDb();
    const where = await place(db, 'Quillmark');
    const mayor = await searchable(db, where, { type: 'mayor', title: 'Quillmark Mayor' });
    const clerk = await searchable(db, where, {
      type: 'county-clerk',
      title: 'Brindle Clerk or Recorder',
    });
    expect(ids(await namesOf(db, 'mayor - quillmark'))[0]).toBe(mayor);
    expect(ids(await namesOf(db, 'mayor -quillmark'))[0]).toBe(mayor);
    expect(ids(await namesOf(db, 'brindle clerk or recorder'))[0]).toBe(clerk);
    // No office holds both, so those of either are found.
    const keeper = await searchable(db, where, {
      type: 'special-district-other',
      title: 'Keeper of the Several Docks and Harbor Lights',
    });
    expect(sortIds(ids(await namesOf(db, 'mayor or keeper')))).toEqual(sortIds([mayor, keeper]));
    // "Every office without this word" would be the whole table.
    expect(await namesOf(db, '-xyzzy')).toEqual([]);
  });

  it('finds a title whose words a slash joins, with the slash and without it', async () => {
    const db = getTestDb();
    const where = await place(db);
    const water = await searchable(db, where, {
      type: 'special-district-other',
      title: 'Rook Ash/ellerington Community Water District',
    });
    for (const q of [
      'rook ash ellerington community water district',
      'ash ellerington',
      'ellerington community water',
      'rook ash/ellerington community water district',
    ]) {
      expect(ids(await namesOf(db, q))[0], q).toBe(water);
    }
  });

  it('finds a short word with one mistake, also when the mistake is a word of its own', async () => {
    const db = getTestDb();
    const alder = await place(db, 'Pike County');
    const pike = await searchable(db, alder, { type: 'sheriff', title: 'Pike County Sheriff' });
    await searchable(db, await place(db, 'Pine Hollow'), {
      type: 'mayor',
      title: 'Pine Hollow Mayor',
    });
    expect(ids(await namesOf(db, 'pzke county sheriff'))[0]).toBe(pike);
    expect(ids(await namesOf(db, 'pine county sheriff'))[0]).toBe(pike);
    const dennings = await searchable(db, await place(db, 'Dennings County'), {
      type: 'county-clerk',
      title: 'Dennings County Recording Attorney',
    });
    expect(ids(await namesOf(db, 'dennnigs county recording attorney'))[0]).toBe(dennings);
    expect(ids(await namesOf(db, 'dennnigs'))).toEqual([dennings]);
    // The mistake hides the ending that the text search drops from the word meant.
    const pacific = await searchable(db, alder, {
      type: 'special-district-other',
      title: 'Keeper of the Pacific Lighthouse at Pike Harbor',
    });
    expect(ids(await namesOf(db, 'paific'))).toEqual([pacific]);
  });

  it('puts the office meant before those that hold only the words typed right', async () => {
    const db = getTestDb();
    const where = await place(db, 'Quillmark Oak city');
    const mayor = await searchable(db, where, { type: 'mayor', title: 'Quillmark Oak city Mayor' });
    // Its name and its place hold the words typed right twice, which ranks them high.
    await searchable(db, where, { type: 'city-council', title: 'Quillmark Oak city City Council' });
    expect(ids(await namesOf(db, 'quillmark oak city myaor'))[0]).toBe(mayor);
  });

  it('takes a question that holds one word of an office for no name', async () => {
    const db = getTestDb();
    const where = await place(db, 'Quillmark County');
    await searchable(db, where, { type: 'mayor', title: 'Quillmark County Mayor' });
    expect(await namesOf(db, 'who runs elections in my county')).toEqual([]);
    expect(await namesOf(db, 'who paints county walls')).toEqual([]);
    expect(await namesOf(db, 'county walls')).toHaveLength(1);
  });

  /** Many offices of one type, with titles by number, in one statement. */
  async function many(
    db: Db,
    where: Place,
    type: string,
    count: number,
    title: (n: SQL) => SQL,
  ): Promise<void> {
    const rows = await db.execute<{ id: string }>(
      sql`insert into offices (id, source_key, slug, jurisdiction_id, district_id, office_type_id, state, title)
          select gen_random_uuid(), 'fixture:' || k.key || n, 'fixture-' || k.key || n, j.id,
                 ${where.districtId}::uuid, ${type}, j.state, ${title(sql`n`)}
          from jurisdictions j cross join (select md5(random()::text) as key) k
          cross join generate_series(1, ${count}::int) as n
          where j.id = ${where.jurisdictionId}::uuid
          returning id`,
      'objects',
    );
    await refreshOfficeSearch(
      db,
      rows.map((row) => row.id),
    );
  }

  it('leaves out a word that few offices hold, with the statistics of the offices at hand', async () => {
    const db = getTestDb();
    const where = await place(db, 'Fixture Lakes Region');
    const type = 'special-district-other';
    // Every two of the words are in more offices than are read for two of them.
    await many(
      db,
      where,
      type,
      900,
      (n) => sql`(array['Alder Falls','Falls Harbor','Alder Harbor'])[1 + ${n} % 3]
                 || ' Trustee of the Several Commons, Number ' || ${n}`,
    );
    const meant = await searchable(db, where, { type, title: 'Alder Falls Harbor Superintendent' });
    await searchable(db, await place(db, 'Brindle'), { type: 'mayor', title: 'Brindle Mayor' });
    expect(ids(await namesOf(db, 'alder falls harbor brindle'))[0]).toBe(meant);
  });

  it('reads an ordinal also as its number', async () => {
    const db = getTestDb();
    const kelton = await place(db, 'Kelton County');
    const type = 'party-precinct-committee';
    await many(
      db,
      kelton,
      type,
      90,
      (n) => sql`'Kelton County Precinct Committeeperson, Precinct ' || ${n}`,
    );
    await many(db, kelton, 'city-council', 9, (n) => sql`'Kelton City Council, Ward ' || ${n}`);
    await many(
      db,
      kelton,
      'county-commission',
      9,
      (n) => sql`'Kelton County Commissioner, District ' || ${n}`,
    );
    // An office that holds the ordinal itself, and offices that hold the other words.
    const judge = await searchable(db, kelton, {
      type: 'trial-judge',
      title: 'Judge of the 4th Judicial District',
    });
    const titles = async (q: string): Promise<string[]> => {
      const found = ids(await namesOf(db, q));
      const rows = await db.execute<{ id: string; title: string }>(
        sql`select id, title from offices where id = any(${sql.param(found)}::uuid[])`,
        'objects',
      );
      const byId = new Map(rows.map((row) => [row.id, row.title]));
      return found.map((id) => byId.get(id) ?? '');
    };
    expect((await titles('kelton 18th precinct precinct committeeperson'))[0]).toBe(
      'Kelton County Precinct Committeeperson, Precinct 18',
    );
    expect((await titles('5th ward'))[0]).toBe('Kelton City Council, Ward 5');
    expect((await titles('3rd ward council'))[0]).toBe('Kelton City Council, Ward 3');
    expect((await titles('4th district')).slice(0, 2).sort()).toEqual([
      'Judge of the 4th Judicial District',
      'Kelton County Commissioner, District 4',
    ]);
    expect(ids(await namesOf(db, '4th judicial district'))[0]).toBe(judge);
    // Some titles write a number with zeros before it, and another office holds it without.
    await searchable(db, kelton, { type, title: 'Kelton Harbor Board of 1984' });
    const alder = await place(db, 'Alder County');
    await many(
      db,
      alder,
      type,
      2_500,
      (n) => sql`'Alder County Committee Member, Precinct ' || lpad(${n}::text, 6, '0')`,
    );
    for (const q of ['alder county 1984th precinct committee member', 'alder precinct 1984']) {
      expect((await titles(q))[0], q).toBe('Alder County Committee Member, Precinct 001984');
    }
  });

  it('finds few or no offices for a text that names none', async () => {
    const db = getTestDb();
    const mirana = await place(db, 'La Mirana city');
    await many(
      db,
      mirana,
      'city-council',
      60,
      (n) => sql`'La Mirana city Council Member, Ward ' || ${n}`,
    );
    await many(
      db,
      mirana,
      'mayor',
      60,
      (n) => sql`'Mayor of the city of Quillmark and Harbors ' || ${n}`,
    );
    await many(
      db,
      await place(db, 'Quillmark School District'),
      'school-board',
      60,
      (n) => sql`'Quillmark School District School Board Member, Position ' || ${n}`,
    );
    for (const q of [
      'marijuana laws',
      'abortion law',
      'mayor of atlantis',
      'hogwarts school board',
    ]) {
      expect(ids(await namesOf(db, q)), q).toEqual([]);
    }
  });

  it('tells the offices found by a corrected word or by some of the words from the others', async () => {
    const db = getTestDb();
    const { id } = await insertJurisdiction(db, { name: 'Quillmark County', state: 'NC' });
    const district = await insertDistrict(db, { jurisdictionId: id });
    const where = { jurisdictionId: id, districtId: district.id };
    const keeper = await searchable(db, where, {
      type: 'special-district-other',
      title: 'Keeper of the Several Docks and Harbor Lights at Quillmark',
    });
    const guessed = async (q: string): Promise<(boolean | undefined)[]> => {
      const rows = await namesOf(db, q);
      return [rows.length === 1, rows.find((row) => row.officeId === keeper)?.guessed];
    };
    expect(await guessed('keeper docks')).toEqual([true, false]);
    expect(await guessed('keper docks')).toEqual([true, true]);
    expect(await guessed('keeper docks zorblat')).toEqual([true, true]);
    // A state beside every word of the office is no guess, nor is a word typed in two.
    expect(await guessed('keeper docks nc')).toEqual([true, false]);
    expect(await guessed('quill mark harbor keeper')).toEqual([true, false]);
    // `holds`: every word as typed, in the title or the place, the state aside.
    const holds = async (q: string): Promise<boolean | undefined> =>
      (await namesOf(db, q)).find((row) => row.officeId === keeper)?.holds;
    for (const q of ['keeper docks', 'keeper quillmark county', 'keeper docks nc', 'quillmark']) {
      expect(await holds(q), q).toBe(true);
    }
    for (const q of ['keper docks', 'keeper docks zorblat', 'quillmark county zorblat']) {
      expect(await holds(q), q).toBe(false);
    }
  });

  it('finds a place whose name is typed in two', async () => {
    const db = getTestDb();
    // More offices hold each word than are read for it alone.
    const type = 'county-clerk';
    for (const name of ['Hart Falls', 'Ford Falls', 'Quarry Falls']) {
      await many(
        db,
        await place(db, name),
        type,
        300,
        (n) => sql`${name}::text || ' Clerk of the Several Commons, Number ' || ${n}`,
      );
    }
    const hartford = await town(db, 'Hartford County', 'NC');
    const hart = await town(db, 'Hart County', 'NC');
    await town(db, 'Ford County', 'NC');
    expect(ids(await namesOf(db, 'hart ford clerk'))[0]).toBe(hartford.clerk);
    expect(ids(await namesOf(db, 'hart county clerk'))[0]).toBe(hart.clerk);
  });

  it('finds an office by one word that is only near', async () => {
    const db = getTestDb();
    const where = await place(db);
    const keeper = await searchable(db, where, {
      type: 'special-district-other',
      title: 'Lighthouse Keeper',
    });
    // Too many edits for a correction, so this is the only text search there is.
    expect(ids(await namesOf(db, 'lighthousekeeping'))).toEqual([keeper]);
  });

  it('keeps room for the offices of a place the text names, and for those only its type names', async () => {
    const db = getTestDb();
    const elsewhere = await place(db, 'Fixture Lakes Region');
    const made: string[] = [];
    for (let i = 0; i < 40; i += 1) {
      made.push(
        await office(db, elsewhere, { type: 'mayor', title: `Quillmark Mayor ${String(i)}` }),
      );
    }
    const treasurer = await office(db, await place(db, 'Quillmark'), {
      type: 'county-treasurer',
      title: 'Treasurer of the Commonwealth and its Several Harbors',
    });
    const burgess = await office(db, elsewhere, { type: 'mayor', title: 'Burgess' });
    await refreshOfficeSearch(db, [...made, treasurer, burgess]);
    const most = { title: 10, any: 45, place: 5, near: 0 };
    // The place scores 1 for its own name, above every title that holds more words.
    expect(ids(await namesOf(db, 'quillmark', { ...most, any: 0 }))[0]).toBe(treasurer);
    expect(ids(await namesOf(db, 'mayor', { ...most, title: 40 }))).toContain(burgess);
  });

  it('reads no power', async () => {
    const db = getTestDb();
    await setPhrases(db, 'utility-rates', ['who sets my electric rates']);
    const where = await place(db);
    await searchable(db, where, {
      type: 'special-district-other',
      title: 'Fixture Harbor Commissioner',
      powers: [['utility-rates', 3]],
    });
    const query = 'who sets my electric rates';
    const scores = await scorePowers(db, ['who', 'sets', 'my', 'electric', 'rates'], query);
    expect(scores[0]?.powerId).toBe('utility-rates');
    expect(await namesOf(db, query)).toEqual([]);
  });
});

describe('powerHitsForOffices', () => {
  it('returns the kept powers each office holds', async () => {
    const db = getTestDb();
    const where = await place(db);
    const a = await office(db, where, {
      type: 'city-council',
      powers: [
        ['utility-rates', 3],
        ['zoning-land-use', 2],
        ['housing-court', 1],
      ],
    });
    const b = await office(db, where, { type: 'mayor', powers: [['zoning-land-use', 3]] });
    const c = await office(db, where, { type: 'mayor', powers: [['utility-rates', 3]] });
    const rows = await powerHitsForOffices(db, [a, b], KEPT);
    const key = (row: { officeId: string; powerId: string }): string =>
      `${row.officeId}:${row.powerId}`;
    expect([...rows].sort((x, y) => (key(x) < key(y) ? -1 : 1))).toEqual(
      [
        { officeId: a, powerId: 'utility-rates', relevance: 3 },
        { officeId: a, powerId: 'zoning-land-use', relevance: 2 },
        { officeId: b, powerId: 'zoning-land-use', relevance: 3 },
      ].sort((x, y) => (key(x) < key(y) ? -1 : 1)),
    );
    expect(rows.map((row) => row.officeId)).not.toContain(c);
    expect(await powerHitsForOffices(db, [a, b], [])).toEqual([]);
    expect(await powerHitsForOffices(db, [], KEPT)).toEqual([]);
  });
});

describe('powerNames', () => {
  it('names the given powers by id and skips unknown ids', async () => {
    const db = getTestDb();
    const names = await powerNames(db, ['utility-rates', 'housing-court', 'no-such-power']);
    expect(names.map((row) => row.id)).toEqual(['housing-court', 'utility-rates']);
    expect(names.every((row) => row.name.length > 0)).toBe(true);
  });
});

describe('searchPeopleSql', () => {
  type Found = { id: string; name: string; score: number };
  const NOW = new Date('2027-03-05T12:00:30.000Z');
  async function found(db: Db, normalized: string): Promise<Found[]> {
    const rows = await db.execute<{ id: string; name: string; score: number | string }>(
      searchPeopleSql(normalized, NOW),
      'objects',
    );
    return rows.map((row) => ({ ...row, score: Number(row.score) }));
  }

  it('finds a person by name trigram, best first, and leaves out retired, merged and roster-only people', async () => {
    const db = getTestDb();
    const smith = await insertPerson(db, { name: 'Fixture Quorvane Smith' });
    const near = await insertPerson(db, { name: 'Fixture Quorvane Smithers' });
    const retired = await insertPerson(db, {
      name: 'Fixture Quorvane Smith',
      retiredAt: new Date(),
    });
    const merged = await insertPerson(db, {
      name: 'Fixture Quorvane Smith',
      mergedInto: smith.id,
    });
    const roster = await insertPerson(db, { name: 'Fixture Quorvane Smith', rosterOnly: true });
    const rows = await found(db, 'fixture quorvane smith');
    const ids = rows.map((row) => row.id);
    expect(ids.slice(0, 2)).toEqual([smith.id, near.id]);
    expect(rows[0]?.score).toBeCloseTo(1, 6);
    for (const left of [retired.id, merged.id, roster.id]) {
      expect(ids).not.toContain(left);
    }
    // A misspelling still finds the person.
    expect((await found(db, 'smiht quorvane')).map((row) => row.id)).toContain(smith.id);
  });

  it('returns at most 20 rows, ties by id', async () => {
    const db = getTestDb();
    const made: string[] = [];
    for (let n = 0; n < 22; n += 1) {
      made.push((await insertPerson(db, { name: 'Fixture Velquarin Tosh' })).id);
    }
    const rows = await found(db, 'fixture velquarin tosh');
    expect(rows).toHaveLength(20);
    expect(rows.map((row) => row.id)).toEqual([...made].sort().slice(0, 20));
  });

  it('puts those who hold an office now first among people of the very name typed, and no others', async () => {
    const db = getTestDb();
    const ids: string[] = [];
    // More of the name than a cut-off list would hold.
    for (let n = 0; n < 72; n += 1) {
      ids.push((await insertPerson(db, { name: 'Fixture Ostrelle Vane' })).id);
    }
    ids.sort();
    const [free, former, ended, runOut, retired] = ids;
    const holder = ids.at(-1);
    const office = await insertOffice(db);
    const gone = await insertOffice(db, { retiredAt: new Date('2026-01-05T00:00:00.000Z') });
    for (const [personId, seat] of [
      [holder, { since: '2023-01-05', termEnd: '2027-03-06' }],
      [former, { until: '2026-01-05' }],
      [ended, { termEndedOn: '2026-01-05' }],
      // The last day has passed, and nobody has said yet that the term ended.
      [runOut, { since: '2023-01-05', termEnd: '2027-03-01' }],
      [retired, { officeId: gone.id }],
    ] as const) {
      await insertOfficeholder(db, { personId: personId ?? '', officeId: office.id, ...seat });
    }
    const rows = (await found(db, 'fixture ostrelle vane')).map((row) => row.id);
    expect(rows).toHaveLength(20);
    expect(rows.slice(0, 6)).toEqual([holder, free, former, ended, runOut, retired]);
    // A name only like the text keeps its place by likeness, whoever holds an office.
    const near = await insertPerson(db, { name: 'Fixture Ostrelle Vaness' });
    await insertOfficeholder(db, { personId: near.id, officeId: office.id });
    expect((await found(db, 'fixture ostrelle vane')).map((row) => row.id)).toEqual(rows);
  });

  it('reads initials with points, spaces or neither as one, and an apostrophe typed as a space', async () => {
    const db = getTestDb();
    const plain = await insertPerson(db, { name: 'JQ Veldorane' });
    const holder = await insertPerson(db, { name: 'J.Q. Veldorane' });
    await insertOfficeholder(db, { personId: holder.id, officeId: (await insertOffice(db)).id });
    for (const text of ['j q veldorane', 'jq veldorane']) {
      const rows = (await found(db, text)).map((row) => row.id);
      expect(rows.slice(0, 2), text).toEqual([holder.id, plain.id]);
    }
    const marked = await insertPerson(db, { name: "Marla O'Veldorane" });
    expect((await found(db, 'marla o veldorane'))[0]?.id).toBe(marked.id);
  });

  it('puts those whose whole name stands in the text first, the holder of an office before others', async () => {
    const db = getTestDb();
    const people: string[] = [];
    for (let n = 0; n < 3; n += 1) {
      people.push((await insertPerson(db, { name: 'Ostrelle Vane' })).id);
    }
    people.sort();
    const holder = people.at(-1) ?? '';
    await insertOfficeholder(db, { personId: holder, officeId: (await insertOffice(db)).id });
    // More like the text by its letters, and not named by it.
    await insertPerson(db, { name: 'Mayor Ostrelle Vander' });
    for (const text of ['mayor ostrelle vane', 'ostrelle vane ohio']) {
      const rows = (await found(db, text)).map((row) => row.id);
      expect(rows.slice(0, 3), text).toEqual([holder, ...people.slice(0, 2)]);
    }
  });
});
