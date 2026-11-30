import { refreshOfficeSearch, scorePowers } from '@citizenrun/db';
import {
  insertOffice,
  insertRateCounter,
  insertUser,
  setUserDistricts,
} from '@citizenrun/db/testing';
import {
  ERROR_CODES,
  ErrorEnvelopeSchema,
  SearchResultSchema,
  keptPowers,
  normalizeQuery,
  synonymGroups,
} from '@citizenrun/shared';
import type { ErrorCode, SearchResult } from '@citizenrun/shared';
import { marker } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  insertFixtureTown,
  insertSearchWorld,
} from '../../services/search/testing/search-world.fixtures.ts';
import type { SearchWorld } from '../../services/search/testing/search-world.fixtures.ts';
import {
  restorePowersAfterEachTest,
  seedSearchVocabulary,
} from '../../services/search/testing/search-vocabulary.fixtures.ts';
import { readSearchId } from '../../services/search/search-token.ts';
import { loadSynonyms } from '../../services/search/synonym-cache.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { signIn } from '../../testing/auth.ts';
import type { TestAuth, TestResponse } from '../../testing/request.ts';

// E-EXP-04 GET /v1/search on the fixture world of TEST-search, with the committed sample's phrases
// and synonyms.

// Half a minute into a UTC minute, so a refused request's Retry-After is 30.
const T0 = new Date('2027-03-05T12:00:30.000Z');
const SESSION_EXPIRES_AT = new Date('2027-06-01T00:00:00.000Z');
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SEARCH_PER_MINUTE = 60;
const MINUTE_MS = 60_000;
const EMPTY_RESULT: SearchResult = { searchId: null, intent: 'name', powers: [], items: [] };

let testApp: TestApp;
let world: SearchWorld;
let auth: TestAuth;
restorePowersAfterEachTest();

beforeEach(async () => {
  testApp = await createTestApp();
  testApp.deps.clock.set(T0);
  await seedSearchVocabulary(testApp.deps.db);
  world = await insertSearchWorld(testApp.deps.db);
  const user = await insertUser(testApp.deps.db);
  auth = await signIn(testApp.deps.db, user, 'bearer', { expiresAt: SESSION_EXPIRES_AT });
});

function get(query: Record<string, string>, as: TestAuth | null = auth): Promise<TestResponse> {
  return testApp.request.get('/v1/search', { auth: as, query });
}

async function search(query: Record<string, string>, as: TestAuth = auth): Promise<SearchResult> {
  const response = await get(query, as);
  const text = await response.text();
  expect(response.status, text).toBe(200);
  return SearchResultSchema.parse(JSON.parse(text));
}

async function expectEnvelope(
  response: TestResponse,
  code: ErrorCode,
  fields?: Record<string, string>,
): Promise<void> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const body: unknown = await response.json();
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body).toMatchObject({ error: { code, message: ERROR_CODES[code].message } });
  if (fields !== undefined) {
    expect(body).toMatchObject({ error: { fields } });
  }
}

async function searchLogCount(): Promise<number> {
  const [row] = await testApp.deps.db.execute<{ n: number }>(
    sql`select count(*)::int as n from search_log`,
    'objects',
  );
  return row?.n ?? -1;
}

async function searchLogQueries(): Promise<string[]> {
  const rows = await testApp.deps.db.execute<{ query: string }>(
    sql`select query from search_log order by id`,
    'objects',
  );
  return rows.map((row) => row.query);
}

/** The office ids holding `powerId` in the database. */
async function holders(powerId: string): Promise<Set<string>> {
  const rows = await testApp.deps.db.execute<{ office_id: string }>(
    sql`select office_id from office_powers where power_id = ${powerId}`,
    'objects',
  );
  return new Set(rows.map((row) => row.office_id));
}

describe('GET /v1/search', () => {
  it('ok', async () => {
    const response = await get({ q: 'Who sets my electric rates?' });
    expect(response.status).toBe(200);
    const body = SearchResultSchema.parse(await response.json());
    expect(body.items.length).toBeGreaterThan(0);
    expect(body.searchId).not.toBeNull();
  });

  it('rejects invalid input', async () => {
    const cases: [Record<string, string>, Record<string, string>][] = [
      [{}, { q: 'required' }],
      [{ q: '' }, { q: 'too_short' }],
      [{ q: 'x'.repeat(201) }, { q: 'too_long' }],
      [{ q: 'rates', type: 'people' }, { type: 'invalid_value' }],
      [{ q: 'rates', limit: '0' }, { limit: 'out_of_range' }],
      [{ q: 'rates', limit: '51' }, { limit: 'out_of_range' }],
      [{ q: 'rates', limit: 'x' }, { limit: 'invalid_type' }],
    ];
    for (const [query, fields] of cases) {
      await expectEnvelope(await get(query), 'invalid_request', fields);
    }
    expect(await searchLogCount()).toBe(0);
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await get({ q: '' }), 'invalid_request');
    await expectEnvelope(await get({ q: 'rates' }, null), 'unauthenticated');
    // A second viewer whose minute is already spent.
    const spent = await insertUser(testApp.deps.db);
    const windowStart = new Date(Math.floor(T0.getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${spent.id}:search:1m`,
      windowStart,
      count: SEARCH_PER_MINUTE,
    });
    const spentAuth = await signIn(testApp.deps.db, spent, 'bearer', {
      expiresAt: SESSION_EXPIRES_AT,
    });
    await expectEnvelope(await get({ q: 'rates' }, spentAuth), 'rate_limited');
  });

  it('requires a session', async () => {
    await expectEnvelope(await get({ q: 'rates' }, null), 'unauthenticated');
    await expectEnvelope(
      await get({ q: 'rates' }, { kind: 'bearer', token: 'A'.repeat(43) }),
      'unauthenticated',
    );
  });

  it('rate-limited', async () => {
    // 60 searches in the minute pass; the 61st is refused until the next UTC minute.
    for (let n = 0; n < SEARCH_PER_MINUTE; n += 1) {
      expect((await get({ q: '???' })).status).toBe(200);
    }
    const response = await get({ q: '???' });
    await expectEnvelope(response, 'rate_limited');
    expect(response.headers.get('retry-after')).toBe('30');
  });

  it('no query per item', async () => {
    for (let n = 1; n <= 25; n += 1) {
      const office = await insertOffice(testApp.deps.db, {
        jurisdictionId: world.jurisdictionId,
        districtId: world.districtId,
        state: 'ZZ',
        title: `Fixture County Annex ${String(n)}`,
      });
      await refreshOfficeSearch(testApp.deps.db, [office.id]);
    }
    // The warm-up loads the synonym cache and marks the session seen.
    await search({ q: 'fixture county', limit: '1' });
    const one = await search({ q: 'fixture county', limit: '1' });
    expect(one.items).toHaveLength(1);
    const forOne = testApp.statementCount();
    const twenty = await search({ q: 'fixture county', limit: '20' });
    expect(twenty.items).toHaveLength(20);
    expect(testApp.statementCount()).toBe(forOne);
  });

  it('logged out is refused', async () => {
    await expectEnvelope(await get({ q: 'Who sets my electric rates?' }, null), 'unauthenticated');
    expect(await searchLogCount()).toBe(0);
  });

  it("the spec's question on the fixture world", async () => {
    const result = await search({ q: 'Who sets my electric rates?' });
    expect(result.intent).toBe('power');
    expect(result.powers[0]?.powerId).toBe('utility-rates');
    const first = result.items[0];
    expect(first?.via).toBe('power');
    expect(first?.powerId).toBe('utility-rates');
    expect(await holders('utility-rates')).toContain(first?.office.id);
  });

  it('a typo still finds the power', async () => {
    const normalized = normalizeQuery('electrc rates') ?? '';
    const groups = synonymGroups(normalized, await loadSynonyms(testApp.deps.db));
    const scores = await scorePowers(testApp.deps.db, groups, normalized);
    expect(keptPowers(scores)[0]?.powerId).toBe('utility-rates');
    const result = await search({ q: 'electrc rates' });
    const types = result.items.map((item) => item.office.officeTypeId);
    expect(types).toContain('utility-commission');
  });

  it('a place name is name intent', async () => {
    const result = await search({ q: 'Fixture City Council' });
    expect(result.intent).toBe('name');
    expect(result.powers).toEqual([]);
    expect(result.items[0]?.office.id).toBe(world.officeIdByType.get('city-council'));
    expect(result.items[0]?.via).toBe('name');
    expect(result.items[0]?.powerId).toBeNull();
  });

  it("the viewer's districts come first in the power branch", async () => {
    const town = await insertFixtureTown(testApp.deps.db);
    const user = await insertUser(testApp.deps.db);
    await setUserDistricts(testApp.deps.db, user.id, [town.districtId]);
    const viewer = await signIn(testApp.deps.db, user, 'bearer', {
      expiresAt: SESSION_EXPIRES_AT,
    });
    const result = await search({ q: 'who sets my electric rates' }, viewer);
    const ids = result.items.map((item) => item.office.id);
    expect(ids[0]).toBe(town.councilId);
    const commission = ids.indexOf(world.officeIdByType.get('utility-commission') ?? '');
    expect(commission).toBeGreaterThan(0);
  });

  it('what is logged', async () => {
    const result = await search({ q: 'Who sets my electric rates?' });
    expect(await searchLogQueries()).toEqual(['who sets my electric rates']);
    const [row] = await testApp.deps.db.execute<{ id: string }>(
      sql`select id::text as id from search_log`,
      'objects',
    );
    expect(readSearchId(testApp.deps.keyRing, result.searchId ?? '', T0)).toBe(row?.id);

    const none = await search({ q: 'zzqxv' });
    expect(none.items).toEqual([]);
    expect(none.searchId).toBeNull();
    expect(await searchLogCount()).toBe(1);
  });

  it('an address-like query is not logged', async () => {
    for (const q of ['123 Main St', '27601']) {
      expect((await search({ q })).searchId).toBeNull();
    }
    expect(await searchLogCount()).toBe(0);
  });

  it('a query with @ is not logged', async () => {
    expect((await search({ q: 'jane@example.test' })).searchId).toBeNull();
    expect(await searchLogCount()).toBe(0);
  });

  it('a forged searchId is refused', async () => {
    const result = await search({ q: 'Who sets my electric rates?' });
    const token = result.searchId ?? '';
    const forged = `${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`;
    const response = await testApp.request.post(`/v1/search/${forged}/click`, {
      auth,
      body: { officeId: result.items[0]?.office.id },
    });
    await expectEnvelope(response, 'not_found');
  });

  it('a searchId older than 30 minutes is refused', async () => {
    const result = await search({ q: 'Who sets my electric rates?' });
    testApp.deps.clock.advance(1_801_000);
    const response = await testApp.request.post(`/v1/search/${result.searchId ?? ''}/click`, {
      auth,
      body: { officeId: result.items[0]?.office.id },
    });
    await expectEnvelope(response, 'not_found');
  });

  it('no user or person item yet', async () => {
    for (const type of ['user', 'person']) {
      expect(await search({ q: 'Who sets my electric rates?', type })).toEqual(EMPTY_RESULT);
    }
    expect(await searchLogCount()).toBe(0);
  });

  it('a query with nothing left answers the empty result and runs no search statement', async () => {
    await search({ q: 'fixture' });
    const searched = testApp.statementCount();
    expect(await search({ q: '???' })).toEqual(EMPTY_RESULT);
    const empty = testApp.statementCount();
    // The session and rate-limit statements only, as many as a type whose branch does not run.
    expect(empty).toBeLessThan(searched);
    await search({ q: 'fixture', type: 'person' });
    expect(testApp.statementCount()).toBe(empty);
    expect(await searchLogQueries()).toEqual(['fixture']);
  });

  it('office items are capped by limit', async () => {
    const result = await search({ q: 'fixture county', limit: '5' });
    expect(result.items).toHaveLength(5);
  });

  it('never logs the query', async () => {
    const value = marker();
    const q = `who sets my electric rates ${value}`;
    const response = await get({ q });
    expect(response.status).toBe(200);
    const normalized = normalizeQuery(q) ?? '';
    expect(normalized).toContain(value.toLowerCase());
    for (const line of testApp.logs) {
      expect(line.raw).not.toContain(value);
      expect(line.raw).not.toContain(normalized);
      expect(line.raw.toLowerCase()).not.toContain(value.toLowerCase());
    }
    const requestLine = testApp.logs.find((line) => line.parsed['event'] === 'request.done');
    expect(requestLine?.parsed['route']).toBe('/v1/search');
  });

  it('no-store', async () => {
    const response = await get({ q: 'Who sets my electric rates?' });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
  });
});
