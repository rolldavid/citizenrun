import { SEARCH_LEVEL_RANK, SEARCH_MAX_OFFICES } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { refreshPowerSearch } from '../bundle/power-search.ts';
import type { Db, Tx } from '../client.ts';
import {
  getTestDb,
  insertDistrict,
  insertJurisdiction,
  insertOffice,
  insertOfficePower,
  insertPerson,
  insertUser,
  setOfficeIssues,
  setUserDistricts,
  setUserIssues,
} from '../testing/index.ts';
import { refreshOfficeSearch } from './office-search.ts';
import {
  nameOffices,
  powerHitsForOffices,
  powerNames,
  powerOffices,
  powerOfficesInNation,
  powerOfficesInState,
  powerOfficesInViewerDistricts,
  scorePowers,
  searchPeopleSql,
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

    const direct = await powerOfficesInState(db, KEPT, 'ZZ', tier1, 5);
    expect(direct.map((row) => row.officeId)).toEqual(ordered.slice(0, 5).map((row) => row.id));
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
    const rows = await powerOfficesInNation(db, KEPT, SEARCH_MAX_OFFICES);
    expect(rows.map((row) => row.officeId)).toEqual([
      both,
      countyRanked,
      countyUnranked,
      localRanked,
      ...sortIds([both, localUnranked]),
    ]);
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
    const rows = await powerOfficesInNation(db, KEPT, SEARCH_MAX_OFFICES);
    expect(rows.map((row) => row.level)).toEqual(levels);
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
    const found = ids(await nameOffices(db, 'harbor'));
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
    const found = ids(await nameOffices(db, 'sherif fixture county'));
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
    const found = ids(await nameOffices(db, 'fixtur countey'));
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
    const rows = await nameOffices(db, 'harbor commissioner');
    expect(rows).toHaveLength(50);
    expect(ids(rows)).toEqual([exact, ...sortIds(alike).slice(0, 49)]);
    expect(rows[0]?.score).toBeCloseTo(1, 9);
    for (let i = 1; i < rows.length; i += 1) {
      expect((rows[i - 1]?.score ?? 0) >= (rows[i]?.score ?? 0)).toBe(true);
    }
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
    // Every office scored, with no index and no limit on what is read.
    const ranked = async (q: string): Promise<{ officeId: string; score: number }[]> => {
      const rows = await db.execute<{ id: string; score: number | string }>(
        sql`select o.id, greatest(ts_rank_cd(o.search, t.tsq, 32), similarity(o.title, ${q}),
                                  similarity(j.name, ${q})) as score
            from offices o
            join jurisdictions j on j.id = o.jurisdiction_id
            cross join (select websearch_to_tsquery('english', ${q}) as tsq) t
            where o.retired_at is null
              and (o.search @@ t.tsq or similarity(o.title, ${q}) >= 0.3::real
                   or (similarity(j.name, ${q}) >= 0.3::real and j.retired_at is null))
            order by score desc, similarity(o.title, ${q}) desc, o.id`,
        'objects',
      );
      return rows.map((row) => ({ officeId: row.id, score: Number(row.score) }));
    };
    const queries = [
      'harbor',
      'harbor commissioner',
      'harbr mastr',
      'clerk',
      'county',
      'harbor county',
      'port harbor pilot',
      'treasurer',
      'ward 7',
      'lighthouse',
      'the',
      '"harbor works"',
    ];
    for (const q of queries) {
      expect(await nameOffices(db, q), q).toEqual((await ranked(q)).slice(0, 50));
    }
    // Two offices by their words and ten by their title: the ten nearest titles lead.
    const capped = await nameOffices(db, 'harbor master', { words: 2, titles: 10, places: 10 });
    const all = await ranked('harbor master');
    expect(capped.length).toBeGreaterThanOrEqual(10);
    expect(capped.length).toBeLessThanOrEqual(22);
    expect(capped.slice(0, 8)).toEqual(all.slice(0, 8));
  });

  it('a search plans for quick reads out of order, and leaves no setting behind', async () => {
    type Settings = { seq: string; io: string; page: string };
    const settings = async (tx: Tx): Promise<Settings | undefined> => {
      const [row] = await tx.execute<Settings>(
        sql`select current_setting('enable_seqscan') as seq,
                   current_setting('effective_io_concurrency') as io,
                   current_setting('random_page_cost') as page`,
        'objects',
      );
      return row;
    };
    const db = getTestDb();
    await db.transaction(async (tx) => {
      const before = await settings(tx);
      const during: (Settings | undefined)[] = [];
      // Reads the settings beside each statement of the ranking, in the transaction it runs in.
      const watched = {
        transaction: (run: (inner: Tx) => Promise<unknown>) =>
          tx.transaction((inner) =>
            run({
              execute: async (query: SQL, mode: 'objects') => {
                if (new PgDialect().sqlToQuery(query).sql.includes('websearch_to_tsquery')) {
                  during.push(await settings(inner));
                }
                return inner.execute(query, mode);
              },
            } as unknown as Tx),
          ),
      } as unknown as Db;
      await nameOffices(watched, 'harbor');
      expect(during).not.toHaveLength(0);
      expect(new Set(during.map((row) => JSON.stringify(row)))).toEqual(
        new Set([JSON.stringify({ seq: 'off', io: '64', page: '1.1' })]),
      );
      expect(await settings(tx)).toEqual(before);
      // A bounded read that names no cost keeps the database's own.
      expect((await withBoundedReads(tx, settings))?.page).toBe(before?.page);
    });
  });

  it('ranks the titles near a text from one index', async () => {
    const rows = await withBoundedReads(getTestDb(), async (tx) => {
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

  it('finds the places near a text from one index', async () => {
    const rows = await withBoundedReads(getTestDb(), async (tx) => {
      await tx.execute(sql`set local enable_bitmapscan = off`);
      return tx.execute<{ 'QUERY PLAN': string }>(
        sql`explain (costs off) select j.id, j.retired_at, similarity(j.name, 'harbor')
            from jurisdictions j where j.name % 'harbor'`,
        'objects',
      );
    });
    expect(rows.map((row) => row['QUERY PLAN']).join('\n')).toContain(
      'Index Only Scan using jurisdictions_name_near on jurisdictions',
    );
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
    expect(await nameOffices(db, query)).toEqual([]);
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
  async function found(db: Db, normalized: string): Promise<{ id: string; score: number }[]> {
    const rows = await db.execute<{ id: string; score: number | string }>(
      searchPeopleSql(normalized),
      'objects',
    );
    return rows.map((row) => ({ id: row.id, score: Number(row.score) }));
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
});
