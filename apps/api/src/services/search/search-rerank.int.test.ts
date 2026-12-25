import { refreshOfficeSearch } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import {
  insertDistrict,
  insertJurisdiction,
  insertModelVersion,
  insertOffice,
  insertPerson,
  insertUser,
  setUserDistricts,
} from '@citizenrun/db/testing';
import { SearchResultSchema, isRerankHoldout, normalizeQuery } from '@citizenrun/shared';
import type { SearchItem, SearchResult } from '@citizenrun/shared';
import { marker } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { signIn } from '../../testing/auth.ts';
import type { TestAuth } from '../../testing/request.ts';
import { civicReadContextOf } from '../civic/loaders.ts';
import { SEARCH_QUESTIONS } from './__fixtures__/questions.fixtures.ts';
import type { SearchQuestion } from './__fixtures__/questions.fixtures.ts';
import {
  RERANK_FIXTURE_VERSION,
  reverseRankModel,
  wrongFeaturesModel,
} from './__fixtures__/rerank-models.fixtures.ts';
import { readSearchId } from './search-token.ts';
import { runSearch } from './search.ts';
import { synonymsFor } from './synonym-cache.ts';
import {
  restorePowersAfterEachTest,
  seedSearchVocabulary,
} from './testing/search-vocabulary.fixtures.ts';
import { insertFixtureTown, insertSearchWorld } from './testing/search-world.fixtures.ts';
import type { SearchWorld } from './testing/search-world.fixtures.ts';

// TEST-search: the learned re-rank on the fixture world, with a fixture model that reverses the
// rules order. On this date `who sets my electric rates` and `fixture county` are re-ranked and
// `fixture city council` keeps the rules order; a day earlier the first keeps it too.

const T0 = new Date('2027-03-06T12:00:00.000Z');
const DAY_BEFORE = new Date('2027-03-05T12:00:00.000Z');
const SESSION_EXPIRES_AT = new Date('2027-06-01T00:00:00.000Z');
const RATES = 'Who sets my electric rates?';
const ALL_QUESTIONS_TIMEOUT_MS = 120_000;

type OfficeItem = Extract<SearchItem, { kind: 'office' }>;

let app: TestApp;
let db: Db;
let world: SearchWorld;
let viewerId: string;
restorePowersAfterEachTest();

beforeEach(async () => {
  app = await createTestApp();
  app.deps.clock.set(T0);
  db = app.deps.db;
  await seedSearchVocabulary(db);
  world = await insertSearchWorld(db);
  viewerId = (await insertUser(db)).id;
});

function search(q: string, options: { as?: string; limit?: number } = {}): Promise<SearchResult> {
  const { deps } = app;
  return runSearch(
    {
      db: deps.db,
      keyRing: deps.keyRing,
      ctx: civicReadContextOf(deps),
      synonyms: (now) => synonymsFor(deps, deps.db, now),
      rerank: deps.searchRerankCache,
    },
    {
      viewerId: options.as ?? viewerId,
      q,
      type: 'all',
      limit: options.limit ?? 50,
      now: deps.clock.now(),
    },
  );
}

/** Puts `model` in service as the active search_rerank version and loads it. */
async function putInService(model: unknown = reverseRankModel()): Promise<void> {
  const row = await insertModelVersion(db, {
    name: 'search_rerank',
    version: RERANK_FIXTURE_VERSION,
  });
  // Written as JSON, so a file the schema refuses can be stored too.
  await db.execute(
    sql`update model_versions set model = ${JSON.stringify(model)}::jsonb, status = 'active',
               activated_at = ${app.deps.clock.now().toISOString()}::timestamptz
        where id = ${row.id}`,
  );
  await app.deps.searchRerankCache.reload();
}

function idOf(item: SearchItem): string {
  return item.kind === 'office'
    ? item.office.id
    : item.kind === 'person'
      ? item.person.id
      : item.user.id;
}

function officeItems(result: SearchResult): OfficeItem[] {
  return result.items.flatMap((item) => (item.kind === 'office' ? [item] : []));
}

/** The office ids of a result in order, of one branch when `via` is given. */
function officeIds(result: SearchResult, via?: OfficeItem['via']): string[] {
  return officeItems(result)
    .filter((item) => via === undefined || item.via === via)
    .map((item) => item.office.id);
}

/** The kind and branch at each index. */
function shapeOf(result: SearchResult): string[] {
  return result.items.map((item) =>
    item.kind === 'office' ? `${item.kind}:${item.via}` : item.kind,
  );
}

function sortedIds(result: SearchResult): string[] {
  return result.items.map(idOf).sort();
}

async function logRows(): Promise<{ query: string; result_office_ids: string[] }[]> {
  return db.execute<{ query: string; result_office_ids: string[] }>(
    sql`select query, result_office_ids from search_log order by id`,
    'objects',
  );
}

function isHoldout(q: string): boolean {
  return isRerankHoldout(normalizeQuery(q) ?? '', app.deps.clock.now());
}

/** The answer's search id reads back at the test clock's time. */
function expectReadableSearchId(result: SearchResult): void {
  expect(result.searchId).not.toBeNull();
  expect(
    readSearchId(app.deps.keyRing, result.searchId ?? '', app.deps.clock.now()),
  ).not.toBeNull();
}

async function insertAnnexes(count: number): Promise<void> {
  const ids: string[] = [];
  for (let n = 1; n <= count; n += 1) {
    const office = await insertOffice(db, {
      jurisdictionId: world.jurisdictionId,
      districtId: world.districtId,
      state: 'ZZ',
      title: `Fixture County Annex ${String(n)}`,
    });
    ids.push(office.id);
  }
  await refreshOfficeSearch(db, ids);
}

describe('TEST-search with the learned re-rank', () => {
  it('rules order without a model', { timeout: ALL_QUESTIONS_TIMEOUT_MS }, async () => {
    const before: SearchResult[] = [];
    for (const row of SEARCH_QUESTIONS) {
      before.push(await search(row.query));
    }
    await insertModelVersion(db, {
      name: 'search_rerank',
      version: RERANK_FIXTURE_VERSION,
      model: reverseRankModel(),
      status: 'candidate',
    });
    await app.deps.searchRerankCache.reload();
    for (const [index, row] of SEARCH_QUESTIONS.entries()) {
      const r0 = before[index];
      const logged = (await logRows()).length;
      const result = await search(row.query);
      expect({ ...result, searchId: null }, row.query).toEqual({ ...r0, searchId: null });
      const shown = officeIds(result);
      if (shown.length > 0) {
        expectReadableSearchId(result);
      }
      const rows = await logRows();
      expect(rows.length - logged, row.query).toBe(shown.length > 0 ? 1 : 0);
      if (row.power !== null && result.intent === 'power') {
        expect(result.powers[0]?.powerId, row.query).toBe(row.power);
      }
    }
  });

  it('the learned re-rank', async () => {
    const rates = await search(RATES);
    const council = await search('Fixture City Council');
    await putInService();

    // Re-ranked: each branch reversed, nothing logged.
    const before = (await logRows()).length;
    const reranked = await search(RATES);
    expect(reranked.searchId).toBeNull();
    expect(await logRows()).toHaveLength(before);
    expect(officeIds(rates, 'power').length).toBeGreaterThan(1);
    for (const via of ['power', 'name'] as const) {
      expect(officeIds(reranked, via)).toEqual(officeIds(rates, via).reverse());
    }
    expect(reranked.intent).toBe(rates.intent);
    expect(reranked.powers).toEqual(rates.powers);
    expect(sortedIds(reranked)).toEqual(sortedIds(rates));

    // The holdout: the rules order, logged.
    const held = await search('Fixture City Council');
    expect(held.items).toEqual(council.items);
    expectReadableSearchId(held);
    const rows = await logRows();
    expect(rows).toHaveLength(before + 1);
    expect(rows.at(-1)?.result_office_ids).toEqual(officeIds(held));

    // The share is drawn per UTC date.
    app.deps.clock.set(DAY_BEFORE);
    const dayBefore = await search(RATES);
    expect(officeIds(dayBefore)).toEqual(officeIds(rates));
    expectReadableSearchId(dayBefore);
    expect(await logRows()).toHaveLength(before + 2);
  });

  it("the viewer's district offices stay ahead", async () => {
    const town = await insertFixtureTown(db);
    const inTown = (await insertUser(db)).id;
    await setUserDistricts(db, inTown, [town.districtId]);
    const inCounty = (await insertUser(db)).id;
    await setUserDistricts(db, inCounty, [world.districtId]);
    const rates = await search(RATES, { as: inTown });
    const county = await search('fixture county', { as: inCounty });
    await putInService();

    const townFirst = officeIds(await search(RATES, { as: inTown }), 'power');
    const [first, ...others] = officeIds(rates, 'power');
    expect(first).toBe(town.councilId);
    expect(others.length).toBeGreaterThan(1);
    expect(townFirst).toEqual([town.councilId, ...others.reverse()]);

    const countyIds = new Set(world.officeIdByType.values());
    const names = officeIds(county, 'name');
    const own = names.filter((id) => countyIds.has(id));
    const other = names.filter((id) => !countyIds.has(id));
    expect(own.length).toBeGreaterThan(1);
    expect(other).toContain(town.councilId);
    const reranked = await search('fixture county', { as: inCounty });
    expect(officeIds(reranked, 'name')).toEqual([...own.reverse(), ...other.reverse()]);
  });

  it('the offices of the state named stay ahead', async () => {
    const at = async (state: string, county: string): Promise<string> => {
      const { id } = await insertJurisdiction(db, { name: `${county} County`, state });
      const district = await insertDistrict(db, { jurisdictionId: id });
      const office = await insertOffice(db, {
        jurisdictionId: id,
        districtId: district.id,
        state,
        officeTypeId: 'county-row-other',
        title: `${county} County Surveyor`,
      });
      await refreshOfficeSearch(db, [office.id]);
      return office.id;
    };
    const ohio = [await at('OH', 'Alder'), await at('OH', 'Brindle'), await at('OH', 'Cedar')];
    const elsewhere = [await at('KY', 'Ohio'), await at('WV', 'Ohio')];
    const query = 'surveyor ohio';
    expect(isHoldout(query)).toBe(false);
    const rules = officeIds(await search(query));
    await putInService();
    const reranked = officeIds(await search(query));
    expect(reranked).not.toEqual(rules);
    for (const found of [rules, reranked]) {
      expect(found.slice(0, 3).sort()).toEqual([...ohio].sort());
      expect(found.slice(3).sort()).toEqual([...elsewhere].sort());
    }
  });

  it('the re-rank orders the hits before the page is cut', async () => {
    await insertAnnexes(25);
    await insertPerson(db, { name: 'Fixture County Person', rosterOnly: false });
    await insertUser(db, { handle: 'fixture_county_fan', name: 'Fixture County Fan' });
    const r0 = await search('fixture county', { limit: 5 });
    await putInService();
    const whole = await search('fixture county', { limit: 50 });
    const cut = await search('fixture county', { limit: 5 });
    expect(officeIds(cut)).toHaveLength(5);
    expect(officeIds(cut)).toEqual(officeIds(whole).slice(0, 5));
    expect(officeIds(cut)).not.toEqual(officeIds(r0));
    const others = (result: SearchResult): SearchItem[] =>
      result.items.filter((item) => item.kind !== 'office');
    expect(new Set(others(r0).map((item) => item.kind))).toEqual(new Set(['person', 'user']));
    expect(others(cut)).toEqual(others(r0));
  });

  it('people and users never move', async () => {
    await insertPerson(db, { name: 'Fixture County Person', rosterOnly: false });
    await insertUser(db, { handle: 'fixture_county_fan', name: 'Fixture County Fan' });
    const r0 = await search('fixture county');
    await putInService();
    const reranked = await search('fixture county');
    expect(new Set(r0.items.map((item) => item.kind))).toEqual(
      new Set(['office', 'person', 'user']),
    );
    expect(officeIds(reranked)).not.toEqual(officeIds(r0));
    r0.items.forEach((item, index) => {
      if (item.kind !== 'office') {
        expect(reranked.items[index]).toEqual(item);
      }
    });
    expect(shapeOf(reranked)).toEqual(shapeOf(r0));
    expect(sortedIds(reranked)).toEqual(sortedIds(r0));
  });

  it.each(SEARCH_QUESTIONS)(
    'the set of results never changes: $n $query',
    async (row: SearchQuestion) => {
      const r0 = await search(row.query);
      await putInService();
      const result = await search(row.query);
      expect(sortedIds(result)).toEqual(sortedIds(r0));
      expect(shapeOf(result)).toEqual(shapeOf(r0));
      expect(result.intent).toBe(r0.intent);
      expect(result.powers).toEqual(r0.powers);
      if (isHoldout(row.query)) {
        expect(result.items).toEqual(r0.items);
      }
    },
  );

  it('re-ranked searches are not logged', { timeout: ALL_QUESTIONS_TIMEOUT_MS }, async () => {
    await putInService();
    let expected = 0;
    let reranked = 0;
    for (const row of SEARCH_QUESTIONS) {
      const result = await search(row.query);
      if (!isHoldout(row.query)) {
        reranked += 1;
        expect(result.searchId, row.query).toBeNull();
      } else if (officeIds(result).length > 0) {
        expected += 1;
        expectReadableSearchId(result);
      }
    }
    // Both shares are present on this date.
    expect(expected).toBeGreaterThan(0);
    expect(reranked).toBeGreaterThan(0);
    expect(await logRows()).toHaveLength(expected);
  });

  it('rolling back the re-rank', async () => {
    const { clock } = app.deps;
    const auth: TestAuth = await signIn(db, await insertUser(db), 'bearer', {
      expiresAt: SESSION_EXPIRES_AT,
    });
    const get = async (): Promise<SearchResult> => {
      const response = await app.request.get('/v1/search', {
        auth,
        query: { q: 'who sets my electric rates' },
      });
      const text = await response.text();
      expect(response.status, text).toBe(200);
      return SearchResultSchema.parse(JSON.parse(text));
    };
    const candidate = await insertModelVersion(db, {
      name: 'search_rerank',
      version: RERANK_FIXTURE_VERSION,
      model: reverseRankModel(),
      status: 'candidate',
    });
    const r0 = await get();
    expectReadableSearchId(r0);
    expect(officeIds(r0, 'power').length).toBeGreaterThan(1);
    expect(await logRows()).toHaveLength(1);

    await db.execute(
      sql`update model_versions set status = 'active', activated_at = ${clock.now().toISOString()}::timestamptz, retired_at = null
          where id = ${candidate.id}`,
    );
    clock.advance(61_000);
    const reranked = await get();
    expect(reranked.searchId).toBeNull();
    expect(officeIds(reranked, 'power')).toEqual(officeIds(r0, 'power').reverse());

    await db.execute(
      sql`update model_versions set status = 'retired', retired_at = ${clock.now().toISOString()}::timestamptz
          where name = 'search_rerank' and status = 'active'`,
    );
    // The last load is 30 seconds old.
    clock.advance(30_000);
    const cached = await get();
    expect(cached.searchId).toBeNull();
    expect(officeIds(cached)).toEqual(officeIds(reranked));
    expect(await logRows()).toHaveLength(1);

    clock.advance(31_000);
    const after = await get();
    expect(after.items).toEqual(r0.items);
    expectReadableSearchId(after);
    expect(await logRows()).toHaveLength(2);
  });

  it('a model that does not parse serves the rules order', async () => {
    const queries = [RATES, 'fixture county', 'Fixture City Council'];
    const before: SearchResult[] = [];
    for (const query of queries) {
      before.push(await search(query));
    }
    await putInService(wrongFeaturesModel());
    for (const [index, query] of queries.entries()) {
      const result = await search(query);
      expect(result.items, query).toEqual(before[index]?.items);
      expectReadableSearchId(result);
    }
    expect(await logRows()).toHaveLength(2 * queries.length);
  });

  it('no query per item with a model active', async () => {
    await insertAnnexes(25);
    await putInService();
    const auth: TestAuth = await signIn(db, await insertUser(db), 'bearer', {
      expiresAt: SESSION_EXPIRES_AT,
    });
    const statementsFor = async (limit: number): Promise<number> => {
      const response = await app.request.get('/v1/search', {
        auth,
        query: { q: 'fixture county', limit: String(limit) },
      });
      const result = SearchResultSchema.parse(await response.json());
      expect(officeIds(result)).toHaveLength(limit);
      expect(result.searchId).toBeNull();
      return app.statementCount();
    };
    // The warm-up loads the synonym cache and marks the session seen.
    await statementsFor(1);
    expect(await statementsFor(20)).toBe(await statementsFor(2));
  });

  it('search text is not logged with a model active', async () => {
    await putInService();
    const auth: TestAuth = await signIn(db, await insertUser(db), 'bearer', {
      expiresAt: SESSION_EXPIRES_AT,
    });
    const query = `fixture county ${marker()}`;
    const response = await app.request.get('/v1/search', { auth, query: { q: query } });
    expect(response.status).toBe(200);
    // A refused file writes the cache's other line.
    await db.execute(
      sql`update model_versions set model = ${JSON.stringify(wrongFeaturesModel())}::jsonb
          where name = 'search_rerank' and status = 'active'`,
    );
    await app.deps.searchRerankCache.reload();
    expect(app.logs.length).toBeGreaterThan(0);
    const needles = [marker().toLowerCase(), normalizeQuery(query) ?? '', 'fixture county'];
    for (const line of app.logs) {
      for (const needle of needles) {
        expect(line.raw.toLowerCase()).not.toContain(needle);
      }
    }
    const cacheLines = app.logs.filter((line) =>
      String(line.parsed.event).startsWith('search_rerank_cache.'),
    );
    expect(cacheLines.map((line) => line.parsed.event)).toEqual([
      'search_rerank_cache.changed',
      'search_rerank_cache.reload_failed',
    ]);
    for (const { parsed } of cacheLines) {
      const fields = Object.keys(parsed).filter(
        (key) => !['time', 'level', 'service', 'event'].includes(key),
      );
      expect(fields).toHaveLength(1);
      expect(['version', 'errorClass']).toContain(fields[0]);
    }
  });
});
