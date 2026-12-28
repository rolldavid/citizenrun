import { refreshOfficePowerTops, refreshOfficeSearch, scorePowers } from '@citizenrun/db';
import {
  insertBlock,
  insertCandidacy,
  insertDistrict,
  insertElection,
  insertJurisdiction,
  insertOffice,
  insertOfficeholder,
  insertOfficePower,
  insertPerson,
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
import type { ErrorCode, SearchItem, SearchResult } from '@citizenrun/shared';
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

type OfficeItem = Extract<SearchItem, { kind: 'office' }>;

/** The office items of a result, in order; user items come after them. */
function officeItems(result: SearchResult): OfficeItem[] {
  return result.items.flatMap((item) => (item.kind === 'office' ? [item] : []));
}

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
    await expectEnvelope(await get({ q: 'rates', type: 'user' }, null), 'unauthenticated');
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

  it('a session that is not valid, and a visitor searching accounts, are 401', async () => {
    await expectEnvelope(await get({ q: 'rates', type: 'user' }, null), 'unauthenticated');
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

  it('a visitor finds the offices, and the search is not logged (D-1088)', async () => {
    const response = await get({ q: 'Who sets my electric rates?' }, null);
    expect(response.status).toBe(200);
    const result = SearchResultSchema.parse(await response.json());
    expect(result.intent).toBe('power');
    expect(result.items.length).toBeGreaterThan(0);
    expect(result.items.every((item) => item.kind !== 'user')).toBe(true);
    expect(result.searchId).toBeNull();
    expect(await searchLogCount()).toBe(0);
  });

  it("the spec's question on the fixture world", async () => {
    const result = await search({ q: 'Who sets my electric rates?' });
    expect(result.intent).toBe('power');
    expect(result.powers[0]?.powerId).toBe('utility-rates');
    const first = officeItems(result)[0];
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
    const types = officeItems(result).map((item) => item.office.officeTypeId);
    expect(types).toContain('utility-commission');
  });

  it('a place name is name intent', async () => {
    const result = await search({ q: 'Fixture City Council' });
    expect(result.intent).toBe('name');
    expect(result.powers).toEqual([]);
    expect(officeItems(result)[0]?.office.id).toBe(world.officeIdByType.get('city-council'));
    expect(officeItems(result)[0]?.via).toBe('name');
    expect(officeItems(result)[0]?.powerId).toBeNull();
  });

  it("an office's exact name puts it first, before the offices of a power it brings to mind", async () => {
    const { db } = testApp.deps;
    const board = await insertOffice(db, {
      jurisdictionId: world.jurisdictionId,
      districtId: world.districtId,
      state: 'ZZ',
      officeTypeId: 'county-commission',
      title: 'Durham County Board of Commissioners',
    });
    await refreshOfficeSearch(db, [board.id]);
    for (const q of [
      'Durham County Board of Commissioners',
      'durham county  board of commissioners.',
    ]) {
      const result = await search({ q });
      expect(result.intent).toBe('power');
      const [first, ...others] = officeItems(result);
      expect(first?.office.id).toBe(board.id);
      expect(others.some((item) => item.via === 'power')).toBe(true);
      expect(others.map((item) => item.office.id)).not.toContain(board.id);
    }
    // The title alone, without the place, leads too, and the power's offices come after it.
    const part = officeItems(await search({ q: 'county board of commissioners' }));
    expect(part[0]?.office.id).toBe(board.id);
    expect(part[1]?.via).toBe('power');
    // A text about what an office does is no title: the power's offices lead.
    const topic = officeItems(await search({ q: 'county property taxes too high' }));
    expect(topic[0]?.via).toBe('power');
  });

  /** An office in a county of the state, new unless its id is given, which holds the power. */
  async function officeIn(
    state: string,
    county: string,
    officeTypeId: string,
    title: string,
    powerId: string,
    jurisdictionId?: string,
  ): Promise<string> {
    const { db } = testApp.deps;
    const id = jurisdictionId ?? (await insertJurisdiction(db, { name: county, state })).id;
    const district = await insertDistrict(db, { jurisdictionId: id });
    const office = await insertOffice(db, {
      jurisdictionId: id,
      districtId: district.id,
      state,
      officeTypeId,
      title,
    });
    await insertOfficePower(db, { officeId: office.id, powerId, relevance: 3 });
    await refreshOfficeSearch(db, [office.id]);
    return office.id;
  }

  it('a state in the query binds the offices of a power, for a visitor and for a viewer', async () => {
    const [ohio, elsewhere] = [
      await officeIn(
        'OH',
        'Alder County',
        'utility-commission',
        'Alder Rates Panel',
        'utility-rates',
      ),
      await officeIn(
        'PA',
        'Brindle County',
        'utility-commission',
        'Brindle Rates Panel',
        'utility-rates',
      ),
    ];
    await refreshOfficePowerTops(testApp.deps.db);
    for (const q of ['electric rates ohio', 'Electric rates OH', 'electric rates in Ohio']) {
      for (const as of [auth, null]) {
        const result = SearchResultSchema.parse(await (await get({ q }, as)).json());
        const items = officeItems(result);
        expect(items[0]?.office.id, q).toBe(ohio);
        expect(items.filter((item) => item.via === 'power').map((item) => item.office.id)).toEqual([
          ohio,
        ]);
        expect(items.map((item) => item.office.id)).not.toContain(elsewhere);
      }
    }
    // Without a state, both.
    const all = officeItems(await search({ q: 'electric rates' })).map((item) => item.office.id);
    expect(all).toEqual(expect.arrayContaining([ohio, elsewhere]));
  });

  it('a topic shows no more than two seats of one body in its first ten offices', async () => {
    const alder = await insertJurisdiction(testApp.deps.db, { name: 'Alder', state: 'TX' });
    for (let n = 1; n <= 12; n += 1) {
      const title = `Alder Seat ${String(n)}`;
      await officeIn('TX', 'Alder', 'city-council', title, 'utility-rates', alder.id);
    }
    for (let n = 1; n <= 8; n += 1) {
      const place = `Brindle ${String(n)} County`;
      await officeIn('TX', place, 'utility-commission', `${place} Rates Panel`, 'utility-rates');
    }
    await refreshOfficePowerTops(testApp.deps.db);
    for (const q of ['electric rates texas', 'electric rates']) {
      const titles = officeItems(await search({ q, limit: '50' })).map((item) => item.office.title);
      const seats = titles.slice(0, 10).filter((title) => title.startsWith('Alder'));
      expect(seats.length, q).toBeGreaterThan(0);
      expect(seats.length, q).toBeLessThanOrEqual(2);
      expect(titles.filter((title) => title.startsWith('Alder'))).toHaveLength(12);
    }
  });

  it('a topic does not lead with a person whose name only looks like it', async () => {
    // Shares no word with the text, and is a little like it.
    const person = await insertPerson(testApp.deps.db, {
      name: 'Marik Lawston',
      rosterOnly: false,
    });
    await officeIn('TX', 'Alder', 'state-house', 'Alder Seat', 'state-legislation');
    await refreshOfficePowerTops(testApp.deps.db);
    const { items, intent } = await search({ q: 'marijuana laws', limit: '50' });
    expect(intent).toBe('name');
    const at = items.findIndex((item) => item.kind === 'person' && item.person.id === person.id);
    const powers = items.findLastIndex((item) => item.kind === 'office' && item.via === 'power');
    expect(powers).toBeGreaterThanOrEqual(0);
    expect(at).toBeGreaterThan(powers);
  });

  it('a topic with a place leads with the offices of that place (L-search-office-sql)', async () => {
    const { db } = testApp.deps;
    const at = async (name: string, state: string, kind: 'city' | 'county', population: number) =>
      (await insertJurisdiction(db, { name, state, kind, population })).id;
    const panel = (state: string, id: string, title: string, power = 'utility-rates') =>
      officeIn(state, title, 'utility-commission', title, power, id);
    const city = await panel('NC', await at('Alder city', 'NC', 'city', 300_000), 'City Panel');
    const county = await panel(
      'NC',
      await at('Alder County', 'NC', 'county', 340_000),
      'County Panel',
    );
    const smaller = await panel(
      'TX',
      await at('Alder city', 'TX', 'city', 20_000),
      'Smaller Panel',
    );
    const reading = await panel(
      'PA',
      await at('Reading city', 'PA', 'city', 95_000),
      'Reading Panel',
    );
    const strongest = await panel(
      'CA',
      await at('Brindle city', 'CA', 'city', 9_000_000),
      'Brindle Panel',
    );
    const named = await panel(
      'CA',
      await at('Cedarville city', 'CA', 'city', 50_000),
      'Cedarville Mayor',
      'zoning-land-use',
    );
    await refreshOfficePowerTops(db);
    const first = async (q: string, as: TestAuth | null = auth) => {
      const result = SearchResultSchema.parse(await (await get({ q }, as)).json());
      return officeItems(result)[0]?.office.id;
    };
    for (const as of [auth, null]) {
      expect(await first('electric rates alder', as)).toBe(city);
    }
    expect(await first('electric rates alder county')).toBe(county);
    expect(await first('electric rates alder tx')).toBe(smaller);
    expect(await first('electric rates in Reading')).toBe(reading);
    expect(await first('reading electric rates')).not.toBe(reading);
    // Nothing in the place holds the power: what is named like it, then the others of its state.
    const away = officeItems(await search({ q: 'electric rates cedarville' }));
    expect(away.slice(0, 2).map((item) => item.office.id)).toEqual([named, strongest]);
  });

  it('a query that is a title leads with the offices of that title, those of the state named first', async () => {
    const asked = await search({ q: 'county board of commissioners' });
    const power = asked.powers[0]?.powerId ?? '';
    const board = 'County Board of Commissioners';
    const ohio = await officeIn('OH', 'Alder County', 'county-commission', `Alder ${board}`, power);
    const texas = await officeIn(
      'TX',
      'Brindle County',
      'county-commission',
      `Brindle ${board}`,
      power,
    );
    const other = await officeIn(
      'OH',
      'Cedar County',
      'county-treasurer',
      'Cedar Tax Collector',
      power,
    );
    await refreshOfficePowerTops(testApp.deps.db);
    const ids = async (q: string): Promise<string[]> => {
      const result = await search({ q });
      expect(result.intent, q).toBe('power');
      return officeItems(result).map((item) => item.office.id);
    };
    expect((await ids('county board of commissioners')).slice(0, 2).sort()).toEqual(
      [ohio, texas].sort(),
    );
    for (const q of ['county board of commissioners ohio', 'county board of commissioners OH']) {
      const found = await ids(q);
      expect(found[0], q).toBe(ohio);
      expect(found[1], q).toBe(other);
    }
  });

  it("the viewer's districts come first in the power branch", async () => {
    const town = await insertFixtureTown(testApp.deps.db);
    const user = await insertUser(testApp.deps.db);
    await setUserDistricts(testApp.deps.db, user.id, [town.districtId]);
    const viewer = await signIn(testApp.deps.db, user, 'bearer', {
      expiresAt: SESSION_EXPIRES_AT,
    });
    const result = await search({ q: 'who sets my electric rates' }, viewer);
    const ids = officeItems(result).map((item) => item.office.id);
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
      body: { officeId: officeItems(result)[0]?.office.id },
    });
    await expectEnvelope(response, 'not_found');
  });

  it('a searchId older than 30 minutes is refused', async () => {
    const result = await search({ q: 'Who sets my electric rates?' });
    testApp.deps.clock.advance(1_801_000);
    const response = await testApp.request.post(`/v1/search/${result.searchId ?? ''}/click`, {
      auth,
      body: { officeId: officeItems(result)[0]?.office.id },
    });
    await expectEnvelope(response, 'not_found');
  });

  it('type=person answers people only and writes no search_log row', async () => {
    const { db } = testApp.deps;
    const person = await insertPerson(db, { name: 'Fixture Person Smith' });
    const roster = await insertPerson(db, { name: 'Fixture Person Smith', rosterOnly: true });
    const result = await search({ q: 'Fixture Person Smith', type: 'person' });
    expect(result.items.map((item) => item.kind)).toEqual(result.items.map(() => 'person'));
    const ids = result.items.flatMap((item) => (item.kind === 'person' ? [item.person.id] : []));
    expect(ids[0]).toBe(person.id);
    expect(ids).not.toContain(roster.id);
    expect(result).toMatchObject({ searchId: null, intent: 'name', powers: [] });
    expect(await search({ q: 'Who sets my electric rates?', type: 'person' })).toEqual(
      EMPTY_RESULT,
    );
    expect(await searchLogCount()).toBe(0);
  });

  describe('the office a person is named by', () => {
    type Race = { on: string; status?: 'filed' | 'committee_registered' | 'withdrawn' | 'lost' };

    /** The slug a search names under a person with these races and, when `seat` is set, a seat. */
    async function officeNamed(races: readonly Race[], seat = false) {
      const { db } = testApp.deps;
      const person = await insertPerson(db, { name: 'Fixture Standing Smith' });
      const slugs: string[] = [];
      for (const { on, status = 'filed' } of races) {
        const office = await insertOffice(db);
        const election = await insertElection(db, { officeId: office.id, electionDate: on });
        await insertCandidacy(db, { personId: person.id, electionId: election.id, status });
        slugs.push(office.slug);
      }
      const held = await insertOffice(db);
      if (seat) {
        await insertOfficeholder(db, { personId: person.id, officeId: held.id });
      }
      const result = await search({ q: 'Fixture Standing Smith', type: 'person' });
      const named = result.items.flatMap((item) =>
        item.kind === 'person' && item.person.id === person.id ? [item] : [],
      )[0];
      return {
        named: named?.office?.slug ?? null,
        status: named?.officeStatus,
        slugs,
        held: held.slug,
      };
    }

    it('the race they stand in now comes before a committee for a later year', async () => {
      const { named, status, slugs } = await officeNamed([
        { on: '2027-11-02' },
        { on: '2030-11-05', status: 'committee_registered' },
      ]);
      expect(named).toBe(slugs[0]);
      expect(status).toBe('runs');
    });

    it('of two races the next one, and it comes before the seat they hold', async () => {
      const { named, slugs } = await officeNamed(
        [{ on: '2028-11-07' }, { on: '2027-05-04' }],
        true,
      );
      expect(named).toBe(slugs[1]);
    });

    it('the seat they hold comes before a committee, a race that was left and one that was held', async () => {
      const { named, status, held } = await officeNamed(
        [
          { on: '2030-11-05', status: 'committee_registered' },
          { on: '2027-11-02', status: 'withdrawn' },
          { on: '2026-11-03' },
        ],
        true,
      );
      expect(named).toBe(held);
      expect(status).toBe('holds');
    });

    it('with no race now and no seat, the race they last stood in', async () => {
      const { named, status, slugs } = await officeNamed([
        { on: '2022-11-08', status: 'lost' },
        { on: '2026-11-03', status: 'lost' },
      ]);
      expect(named).toBe(slugs[1]);
      // They neither hold the office nor run for it.
      expect(status).toBeNull();
    });

    /** The office and the status a search gives a person with these seats, each in its own office. */
    async function seatNamed(
      ...seats: readonly {
        since?: string;
        termEnd?: string;
        termEndedOn?: string;
        until?: string;
        retired?: boolean;
      }[]
    ) {
      const { db } = testApp.deps;
      const person = await insertPerson(db, { name: 'Fixture Sitting Smith' });
      const ids: string[] = [];
      for (const { retired = false, ...seat } of seats) {
        const office = await insertOffice(
          db,
          retired ? { retiredAt: new Date('2026-10-01T00:00:00.000Z') } : {},
        );
        await insertOfficeholder(db, { personId: person.id, officeId: office.id, ...seat });
        ids.push(office.id);
      }
      const result = await search({ q: 'Fixture Sitting Smith', type: 'person' });
      const [item] = result.items.flatMap((each) =>
        each.kind === 'person' && each.person.id === person.id ? [each] : [],
      );
      return {
        at: item?.office === null || item === undefined ? null : ids.indexOf(item.office.id),
        status: item?.officeStatus,
      };
    }

    it('nobody holds a seat that has an end, a term that ended or one whose last day has passed', async () => {
      testApp.deps.clock.set(new Date('2026-12-27T17:00:00.000Z'));
      expect(await seatNamed({ since: '2023-01-01', termEnd: '2027-01-01' })).toEqual({
        at: 0,
        status: 'holds',
      });
      // Given up: the seat names nobody.
      expect(await seatNamed({ since: '2019-01-01', until: '2023-01-01' })).toEqual({
        at: null,
        status: null,
      });
      // Ended by law, and still named for a while as the last to hold it.
      expect(await seatNamed({ since: '2022-12-12', termEndedOn: '2026-12-11' })).toEqual({
        at: 0,
        status: null,
      });
      // Run out, and nothing says that it ended.
      expect(await seatNamed({ since: '2022-12-12', termEnd: '2026-12-11' })).toEqual({
        at: 0,
        status: null,
      });
      // A last day from before they took the seat is another term's.
      expect(await seatNamed({ since: '2026-12-11', termEnd: '2026-12-10' })).toEqual({
        at: 0,
        status: 'holds',
      });
      expect(await seatNamed({ since: '2023-01-01', retired: true })).toEqual({
        at: 0,
        status: null,
      });
    });

    it('who runs again for the seat they hold is named by it as its holder, and a challenger runs', async () => {
      testApp.deps.clock.set(new Date('2026-12-27T17:00:00.000Z'));
      const { db } = testApp.deps;
      /** The status of people of one new seat, all in its next race, by the last day of their term. */
      async function statusOf(termEnd: string | null, raceOn = 'seat'): Promise<unknown> {
        const seat = await insertOffice(db);
        const raced = raceOn === 'seat' ? seat : await insertOffice(db);
        const race = await insertElection(db, { officeId: raced.id, electionDate: '2027-11-02' });
        const person = await insertPerson(db, { name: 'Fixture Renewing Smith' });
        await insertCandidacy(db, { personId: person.id, electionId: race.id, status: 'filed' });
        if (termEnd !== null) {
          const holding = { personId: person.id, officeId: seat.id, since: '2023-01-01', termEnd };
          await insertOfficeholder(db, holding);
        }
        const result = await search({ q: 'Fixture Renewing Smith', type: 'person' });
        const [item] = result.items.flatMap((each) =>
          each.kind === 'person' && each.person.id === person.id ? [each] : [],
        );
        expect(item?.office?.id).toBe(raced.id);
        return item?.officeStatus;
      }
      expect(await statusOf('2027-12-31')).toBe('holds');
      expect(await statusOf(null)).toBe('runs');
      // For another seat, or for one that their term has run out of.
      expect(await statusOf('2027-12-31', 'other')).toBe('runs');
      expect(await statusOf('2026-12-26')).toBe('runs');
    });

    it('a seat in its term comes before an earlier one whose last day has passed', async () => {
      testApp.deps.clock.set(new Date('2026-12-27T17:00:00.000Z'));
      expect(
        await seatNamed(
          { since: '2018-01-01', termEnd: '2022-01-01' },
          { since: '2022-01-02', termEnd: '2028-01-01' },
        ),
      ).toEqual({ at: 1, status: 'holds' });
    });

    it('a race is stood in to the end of its day in the last place that votes', async () => {
      testApp.deps.clock.set(new Date('2027-03-06T11:59:00.000Z'));
      const last = await officeNamed([{ on: '2027-03-05' }], true);
      expect(last.named).toBe(last.slugs[0]);
    });

    it('and no longer after it', async () => {
      testApp.deps.clock.set(new Date('2027-03-06T12:00:00.000Z'));
      const over = await officeNamed([{ on: '2027-03-05' }], true);
      expect(over.named).toBe(over.held);
    });
  });

  it('a query with nothing left answers the empty result and runs no search statement', async () => {
    await search({ q: 'fixture' });
    const searched = testApp.statementCount();
    expect(await search({ q: '???' })).toEqual(EMPTY_RESULT);
    const empty = testApp.statementCount();
    // The session and rate-limit statements only, for every type.
    expect(empty).toBeLessThan(searched);
    expect(await search({ q: '???', type: 'person' })).toEqual(EMPTY_RESULT);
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

type UserItem = Extract<SearchItem, { kind: 'user' }>;

/** The user items of a result, in order. */
function userItems(result: SearchResult): UserItem[] {
  return result.items.flatMap((item) => (item.kind === 'user' ? [item] : []));
}

function userIdsOf(result: SearchResult): string[] {
  return userItems(result).map((item) => item.user.id);
}

describe('GET /v1/search users', () => {
  it('type=user matches a handle prefix', async () => {
    const { db } = testApp.deps;
    const one = await insertUser(db, { handle: 'zqa_one' });
    const two = await insertUser(db, { handle: 'zqa.two' });
    await insertUser(db, { handle: 'zqb_three' });
    const result = await search({ q: 'zqa', type: 'user' });
    expect(result.intent).toBe('name');
    expect(result.powers).toEqual([]);
    expect(result.searchId).toBeNull();
    expect(result.items.every((item) => item.kind === 'user')).toBe(true);
    // The order among them is the database collation's order of handles.
    expect(userIdsOf(result).sort()).toEqual([one.id, two.id].sort());
    expect(userItems(result)[0]?.user).toMatchObject({ handle: expect.stringMatching(/^zqa/) });
    // The cap is `limit` for type=user.
    expect(await search({ q: 'zqa', type: 'user', limit: '1' })).toMatchObject({
      items: [{ kind: 'user' }],
    });
  });

  it('matches a name prefix, case-insensitive', async () => {
    const { db } = testApp.deps;
    const named = await insertUser(db, { handle: 'other_handle', name: 'Quillon Marsh' });
    await insertUser(db, { handle: 'other_two', name: 'Marsh Quillon' });
    for (const q of ['QUILL', 'quillon m', '@Quillon']) {
      expect(userIdsOf(await search({ q, type: 'user' })), q).toEqual([named.id]);
    }
  });

  it('type=user excludes a suspended user and a user who blocked the viewer, and the reverse', async () => {
    const { db } = testApp.deps;
    const viewer = await insertUser(db);
    const as = await signIn(db, viewer, 'bearer', { expiresAt: SESSION_EXPIRES_AT });
    const shown = await insertUser(db, { handle: 'zqc_shown' });
    await insertUser(db, {
      handle: 'zqc_suspended',
      status: 'suspended',
      suspendedAt: testApp.deps.clock.now(),
    });
    const blocker = await insertUser(db, { handle: 'zqc_blocker' });
    await insertBlock(db, { blockerId: blocker.id, blockedId: viewer.id });
    const blocked = await insertUser(db, { handle: 'zqc_blocked' });
    await insertBlock(db, { blockerId: viewer.id, blockedId: blocked.id });
    expect(userIdsOf(await search({ q: 'zqc', type: 'user' }, as))).toEqual([shown.id]);
    // Each side of a block is hidden from the other only.
    const blockerAuth = await signIn(db, blocker, 'bearer', { expiresAt: SESSION_EXPIRES_AT });
    expect(userIdsOf(await search({ q: viewer.handle ?? '', type: 'user' }, blockerAuth))).toEqual(
      [],
    );
    expect(userIdsOf(await search({ q: 'zqc', type: 'user' })).sort()).toEqual(
      [shown.id, blocker.id, blocked.id].sort(),
    );
  });

  it('the exact handle comes first', async () => {
    const { db } = testApp.deps;
    // Name matches whose handles sort before the exact handle.
    await insertUser(db, { handle: 'aaa_one', name: 'zqd' });
    await insertUser(db, { handle: 'aab_two', name: 'Zqd More' });
    await insertUser(db, { handle: 'zqd_longer' });
    const exact = await insertUser(db, { handle: 'zqd' });
    const result = userIdsOf(await search({ q: 'zqd', type: 'user' }));
    expect(result).toHaveLength(4);
    expect(result[0]).toBe(exact.id);
    // An exact handle holding a LIKE character counts as exact too.
    await insertUser(db, { handle: 'aac_three', name: 'zq_e friend' });
    const underscored = await insertUser(db, { handle: 'zq_e' });
    const withUnderscore = userIdsOf(await search({ q: '@zq_e', type: 'user' }));
    expect(withUnderscore).toHaveLength(2);
    expect(withUnderscore[0]).toBe(underscored.id);
  });

  it('a leading @ is ignored and LIKE characters are literal', async () => {
    const { db } = testApp.deps;
    await insertUser(db, { handle: 'zqf_one' });
    const atTest = userItems(await search({ q: '@test_', type: 'user' }));
    expect(atTest.length).toBeGreaterThan(0);
    for (const item of atTest) {
      expect(item.user.handle.startsWith('test_')).toBe(true);
    }
    // Patterns that would match every handle above if `%` and `_` were not escaped.
    for (const q of ['%%', 't%', '_est', 'zq_%', '@%q']) {
      expect(userIdsOf(await search({ q, type: 'user' })), q).toEqual([]);
    }
  });

  it('one character is refused for type=user', async () => {
    await insertUser(testApp.deps.db, { handle: 'zqg_one' });
    for (const q of ['z', '@z', '%', '@@']) {
      await expectEnvelope(await get({ q, type: 'user' }), 'invalid_request', { q: 'too_short' });
    }
    const all = await search({ q: 'z', type: 'all' });
    expect(userItems(all)).toEqual([]);
  });

  it('users come after offices in all and are left out after a question word', async () => {
    const { db } = testApp.deps;
    const fan = await insertUser(db, { handle: 'zqh_fan', name: 'Fixture County Fan' });
    const result = await search({ q: 'fixture county', type: 'all', limit: '50' });
    const kinds = result.items.map((item) => item.kind);
    expect(kinds.filter((kind) => kind === 'office').length).toBeGreaterThan(0);
    expect(userIdsOf(result)).toEqual([fan.id]);
    expect(kinds.at(-1)).toBe('user');
    expect(kinds.indexOf('user')).toBe(kinds.lastIndexOf('office') + 1);
    // A question word leaves users out of `all`, and only out of `all`.
    const asker = await insertUser(db, { handle: 'zqh_asker', name: 'Who Sets Rates' });
    expect(userIdsOf(await search({ q: 'who sets', type: 'all' }))).toEqual([]);
    expect(userIdsOf(await search({ q: 'who sets', type: 'user' }))).toEqual([asker.id]);
  });

  it('a user result writes no search_log row', async () => {
    await insertUser(testApp.deps.db, { handle: 'zqi_one' });
    expect(userIdsOf(await search({ q: 'zqi', type: 'user' }))).toHaveLength(1);
    const all = await search({ q: 'zqi', type: 'all' });
    expect(userIdsOf(all)).toHaveLength(1);
    expect(officeItems(all)).toEqual([]);
    expect(all.searchId).toBeNull();
    expect(await searchLogCount()).toBe(0);
  });
});
