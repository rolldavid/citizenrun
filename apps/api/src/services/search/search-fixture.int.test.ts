import {
  insertCandidacy,
  insertElection,
  insertOffice,
  insertOfficeholder,
  insertOfficePower,
  insertPerson,
  insertUser,
  setUserDistricts,
} from '@citizenrun/db/testing';
import { refreshOfficeSearch, scorePowers } from '@citizenrun/db';
import { refreshPowerSearch } from '@citizenrun/db/bundle';
import {
  POWER_FIRST_SCORE,
  SearchResultSchema,
  keptPowers,
  looksLikeAddress,
  normalizeQuery,
  roundHalfAwayFromZero,
  startsWithQuestionWord,
  synonymGroups,
} from '@citizenrun/shared';
import type { SearchItem, SearchResult } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { signIn } from '../../testing/auth.ts';
import type { TestAuth } from '../../testing/request.ts';
import { SEARCH_QUESTIONS, STARTING_SYNONYM_TERMS } from './__fixtures__/questions.fixtures.ts';
import type { SearchQuestion } from './__fixtures__/questions.fixtures.ts';
import { insertFixtureTown, insertSearchWorld } from './testing/search-world.fixtures.ts';
import type { SearchWorld } from './testing/search-world.fixtures.ts';
import {
  readSampleSynonyms,
  restorePowersAfterEachTest,
  seedSearchVocabulary,
} from './testing/search-vocabulary.fixtures.ts';
import { readSearchId } from './search-token.ts';
import { loadSynonyms } from './synonym-cache.ts';

type OfficeItem = Extract<SearchItem, { kind: 'office' }>;

/** The office items of a result, in order; user items come after them. */
function officeItems(result: SearchResult): OfficeItem[] {
  return result.items.flatMap((item) => (item.kind === 'office' ? [item] : []));
}

// TEST-search: the questions of the search fixtures on the fixture world, with the committed
// sample's phrases and the starting synonyms.

const T0 = new Date('2027-03-05T12:00:30.000Z');
const SESSION_EXPIRES_AT = new Date('2027-06-01T00:00:00.000Z');
// utility-rates' three seed phrases (PIPE-data-phrases).
const UTILITY_RATES_SEEDS = [
  'who sets my electric rates',
  'who decides my power bill',
  'who approves utility rate increases',
];

let testApp: TestApp;
let world: SearchWorld;
let auth: TestAuth;
const powersState = restorePowersAfterEachTest();

beforeEach(async () => {
  testApp = await createTestApp();
  testApp.deps.clock.set(T0);
});

async function setUpWorld(): Promise<void> {
  await seedSearchVocabulary(testApp.deps.db);
  world = await insertSearchWorld(testApp.deps.db);
  const user = await insertUser(testApp.deps.db);
  auth = await signIn(testApp.deps.db, user, 'bearer', { expiresAt: SESSION_EXPIRES_AT });
}

async function search(
  q: string,
  query: Record<string, string> = {},
  as: TestAuth = auth,
): Promise<SearchResult> {
  const response = await testApp.request.get('/v1/search', {
    auth: as,
    query: { q, type: 'all', limit: '50', ...query },
  });
  const text = await response.text();
  expect(response.status, text).toBe(200);
  return SearchResultSchema.parse(JSON.parse(text));
}

/** The power scores of a query as the power branch computes them. */
async function scoresOf(query: string): Promise<{ powerId: string; score: number }[]> {
  const normalized = normalizeQuery(query);
  if (normalized === null) {
    return [];
  }
  const groups = synonymGroups(normalized, await loadSynonyms(testApp.deps.db));
  return scorePowers(testApp.deps.db, groups, normalized);
}

async function searchLogRows(): Promise<
  {
    query: string;
    result_count: number;
    power_scores: { power_id: string; score: number }[];
    result_office_ids: string[];
    clicked_office_id: string | null;
  }[]
> {
  return testApp.deps.db.execute(
    sql`select query, result_count, power_scores, result_office_ids, clicked_office_id from search_log order by id`,
    'objects',
  );
}

function officeTypesOf(result: SearchResult, via?: 'power' | 'name'): Set<string> {
  return new Set(
    officeItems(result)
      .filter((item) => via === undefined || item.via === via)
      .map((item) => item.office.officeTypeId),
  );
}

/** The Fixture Town setup, with a viewer whose only district is Fixture Town's. */
async function insertFixtureTownViewer(): Promise<{ viewer: TestAuth; townCouncilId: string }> {
  const { db } = testApp.deps;
  const town = await insertFixtureTown(db);
  const user = await insertUser(db);
  await setUserDistricts(db, user.id, [town.districtId]);
  return {
    viewer: await signIn(db, user, 'bearer', { expiresAt: SESSION_EXPIRES_AT }),
    townCouncilId: town.councilId,
  };
}

describe('TEST-search', () => {
  beforeEach(setUpWorld);

  it.each(SEARCH_QUESTIONS)('every fixture question: $n $query', async (row: SearchQuestion) => {
    const result = await search(row.query);
    const normalized = normalizeQuery(row.query) ?? '';
    const scores = await scoresOf(row.query);
    if (row.first === 'power') {
      expect(result.intent).toBe('power');
    }
    if (row.first === 'name') {
      expect(result.intent).toBe('name');
      expect(startsWithQuestionWord(normalized)).toBe(false);
      expect(scores[0]?.score ?? 0).toBeLessThan(POWER_FIRST_SCORE);
    }
    if (row.power !== null) {
      expect(keptPowers(scores)[0]?.powerId).toBe(row.power);
    }
    const types = officeTypesOf(result, row.first === 'name' ? 'name' : undefined);
    for (const type of row.officeTypes) {
      expect(types, type).toContain(type);
    }
    if (row.everyOfficeOfFixtureCounty) {
      const ids = new Set(officeItems(result).map((item) => item.office.id));
      for (const id of world.officeIdByType.values()) {
        expect(ids).toContain(id);
      }
    }
  });

  it('ordering', async () => {
    const { viewer, townCouncilId } = await insertFixtureTownViewer();
    const rates = await search('who sets my electric rates', {}, viewer);
    expect(officeItems(rates)[0]?.office.id).toBe(townCouncilId);
    const commission = officeItems(rates).findIndex(
      (item) => item.office.id === world.officeIdByType.get('utility-commission'),
    );
    expect(commission).toBeGreaterThan(0);

    // D-926: the name-first example is a name row that scores under the power-first score.
    expect(startsWithQuestionWord(normalizeQuery('Fixture County Treasurer') ?? '')).toBe(false);
    expect((await scoresOf('Fixture County Treasurer'))[0]?.score ?? 0).toBeLessThan(
      POWER_FIRST_SCORE,
    );
    const treasurer = await search('Fixture County Treasurer');
    expect(treasurer.intent).toBe('name');
    expect(officeItems(treasurer)[0]?.via).toBe('name');

    const question = await search('who fixture county');
    expect(question.intent).toBe('power');
    const vias = officeItems(question).map((item) => item.via);
    const lastPower = vias.lastIndexOf('power');
    const firstName = vias.indexOf('name');
    if (lastPower !== -1 && firstName !== -1) {
      expect(lastPower).toBeLessThan(firstName);
    }
  });

  it('synonyms', async () => {
    const shipped = new Set((await readSampleSynonyms()).map((row) => row.term));
    expect(shipped).toEqual(new Set(STARTING_SYNONYM_TERMS));
    expect(shipped.size).toBe(36);

    const question = 'why is my light bill so expensive';
    expect(keptPowers(await scoresOf(question))[0]?.powerId).toBe('utility-rates');

    const { db } = testApp.deps;
    await db.execute(
      sql`update powers set phrases = ${sql.param(UTILITY_RATES_SEEDS)}::text[] where id = 'utility-rates'`,
    );
    await db.transaction((tx) => refreshPowerSearch(tx));
    const [lexemes] = await db.execute<{ has_light: boolean }>(
      sql`select 'light' = any(tsvector_to_array(search)) as has_light from powers where id = 'utility-rates'`,
      'objects',
    );
    expect(lexemes?.has_light).toBe(false);

    const scoreOf = (result: SearchResult): number | undefined =>
      result.powers.find((power) => power.powerId === 'utility-rates')?.score;
    const kept = scoreOf(await search(question));
    expect(kept).toBeDefined();
    await db.execute(sql`delete from search_synonyms where term = 'light'`);
    // The cache still holds the deleted synonym.
    expect(scoreOf(await search(question))).toBe(kept);
    testApp.deps.clock.advance(60_000);
    const after = scoreOf(await search(question)) ?? 0;
    expect(after).toBeLessThan(kept ?? 0);
  });

  it('what the log keeps', async () => {
    const result = await search('Who sets my electric rates?');
    const [row] = await searchLogRows();
    expect(row?.query).toBe('who sets my electric rates');
    expect(row?.result_count).toBe(result.items.length);
    expect(row?.result_office_ids).toEqual(officeItems(result).map((item) => item.office.id));
    const kept = keptPowers(await scoresOf('Who sets my electric rates?'));
    expect(row?.power_scores).toEqual(
      kept.slice(0, 5).map((power) => ({
        power_id: power.powerId,
        score: roundHalfAwayFromZero(power.score, 4),
      })),
    );
    expect(row?.clicked_office_id).toBeNull();

    // A 150-character question that returns offices keeps 80 characters.
    const long = `who sets my electric rates ${'and the utility rates '.repeat(6)}`.slice(0, 150);
    expect(long).toHaveLength(150);
    await search(long);
    const rows = await searchLogRows();
    expect(rows).toHaveLength(2);
    expect(Array.from(rows[1]?.query ?? '').length).toBeLessThanOrEqual(80);
    expect(rows[1]?.query).toBe((normalizeQuery(long) ?? '').slice(0, 80).trimEnd());

    // With 18 more offices the county has 60, and one search stores 50 ids.
    for (let n = 1; n <= 18; n += 1) {
      const office = await insertOffice(testApp.deps.db, {
        jurisdictionId: world.jurisdictionId,
        districtId: world.districtId,
        state: 'ZZ',
        title: `Fixture County Extra ${String(n)}`,
      });
      await refreshOfficeSearch(testApp.deps.db, [office.id]);
    }
    const many = await search('fixture county', { limit: '50' });
    expect(many.items).toHaveLength(50);
    expect((await searchLogRows())[2]?.result_office_ids).toHaveLength(50);

    // The address, @ and no-office queries store nothing.
    for (const query of ['123 Main St', '27601', 'jane@example.test', 'zzqxv']) {
      expect((await search(query)).searchId).toBeNull();
    }
    expect(looksLikeAddress('123 Main St')).toBe(true);
    expect(looksLikeAddress('27601')).toBe(true);
    expect(await searchLogRows()).toHaveLength(3);
  });

  it('a name search finds a placeholder office', async () => {
    const { db } = testApp.deps;
    const clerk = await insertOffice(db, {
      jurisdictionId: world.jurisdictionId,
      districtId: world.districtId,
      state: 'ZZ',
      officeTypeId: 'county-clerk',
      placeholder: true,
      title: 'Fixture County Placeholder Clerk',
    });
    await insertOfficePower(db, {
      officeId: clerk.id,
      powerId: 'election-administration',
      relevance: 3,
    });
    await refreshOfficeSearch(db, [clerk.id]);
    const byName = await search('Fixture County Placeholder Clerk');
    expect(officeItems(byName).find((item) => item.office.id === clerk.id)?.via).toBe('name');
    const byPower = await search('who runs elections in my county');
    expect(officeItems(byPower).map((item) => item.office.id)).not.toContain(clerk.id);
  });

  it('click binding', async () => {
    const first = await search('Who sets my electric rates?');
    const officeId = officeItems(first)[0]?.office.id ?? '';
    const searchId = first.searchId ?? '';
    expect(readSearchId(testApp.deps.keyRing, searchId, T0)).not.toBeNull();
    // CTL-07: the token is good through the last second of its 30 minutes.
    testApp.deps.clock.set(new Date(T0.getTime() + 1_799_000));
    const accepted = await testApp.request.post(`/v1/search/${searchId}/click`, {
      auth,
      body: { officeId },
    });
    expect(accepted.status).toBe(204);

    testApp.deps.clock.set(T0);
    const fresh = await search('Who sets my electric rates?');
    testApp.deps.clock.set(new Date(T0.getTime() + 1_801_000));
    const late = await testApp.request.post(`/v1/search/${fresh.searchId ?? ''}/click`, {
      auth,
      body: { officeId },
    });
    expect(late.status).toBe(404);

    testApp.deps.clock.set(T0);
    const [row] = await testApp.deps.db.execute<{ id: string }>(
      sql`select id::text as id from search_log order by id desc limit 1`,
      'objects',
    );
    const bare = await testApp.request.post(`/v1/search/${row?.id ?? ''}/click`, {
      auth,
      body: { officeId },
    });
    expect(bare.status).toBe(404);
    const token = fresh.searchId ?? '';
    const tampered = `${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`;
    const refused = await testApp.request.post(`/v1/search/${tampered}/click`, {
      auth,
      body: { officeId },
    });
    expect(refused.status).toBe(404);
  });

  it('typed results', async () => {
    for (const type of ['office', 'all']) {
      const result = await search('who sets my electric rates', { type });
      expect(result.items.length).toBeGreaterThan(0);
      expect(new Set(officeItems(result).map((item) => item.kind))).toEqual(new Set(['office']));
    }
    for (const type of ['person', 'user']) {
      const result = await search('who sets my electric rates', { type });
      expect(result).toEqual({ searchId: null, intent: 'name', powers: [], items: [] });
    }
  });
});

type PersonItem = Extract<SearchItem, { kind: 'person' }>;

function personItems(result: SearchResult): PersonItem[] {
  return result.items.flatMap((item) => (item.kind === 'person' ? [item] : []));
}

/** The fixture person of the search fixtures, beside two factory people named `Fixture Person<n>`. */
async function insertFixturePeople(): Promise<{ smithId: string }> {
  const { db } = testApp.deps;
  const smith = await insertPerson(db, {
    name: 'Fixture Person Smith',
    lastName: 'Smith',
    slug: 'fixture-person-smith',
  });
  await insertPerson(db);
  await insertPerson(db);
  return { smithId: smith.id };
}

describe('TEST-search people', () => {
  beforeEach(setUpWorld);

  it('Fixture Person Smith returns the fixture person first', async () => {
    const { smithId } = await insertFixturePeople();
    const people = await search('Fixture Person Smith', { type: 'person' });
    expect(people.items[0]).toMatchObject({ kind: 'person', person: { id: smithId } });
    expect(people.items.every((item) => item.kind === 'person')).toBe(true);
    const all = await search('Fixture Person Smith', { type: 'all' });
    expect(personItems(all)[0]?.person.id).toBe(smithId);
    // A name query never triggers power intent.
    expect(all.intent).toBe('name');
    expect(all.powers).toEqual([]);
  });

  it('smiht fixture returns the fixture person by trigram', async () => {
    const { smithId } = await insertFixturePeople();
    const result = await search('smiht fixture', { type: 'person' });
    expect(result.items[0]).toMatchObject({ kind: 'person', person: { id: smithId } });
  });

  it('type=person excludes roster-only, retired and merged people', async () => {
    const { db } = testApp.deps;
    const { smithId } = await insertFixturePeople();
    const roster = await insertPerson(db, { name: 'Fixture Person Smith', rosterOnly: true });
    const retired = await insertPerson(db, { name: 'Fixture Person Smith', retiredAt: T0 });
    const merged = await insertPerson(db, { name: 'Fixture Person Smith', mergedInto: smithId });
    for (const type of ['person', 'all']) {
      const ids = personItems(await search('Fixture Person Smith', { type })).map(
        (item) => item.person.id,
      );
      expect(ids).toContain(smithId);
      for (const left of [roster.id, retired.id, merged.id]) {
        expect(ids).not.toContain(left);
      }
    }
  });

  it('a person item carries the office of the race they stand in now, else of their seat, else of their newest race, else null', async () => {
    const { db } = testApp.deps;
    const [older, newer, seat, laterSeat, endedSeat] = await Promise.all(
      [1, 2, 3, 4, 5].map(async () => insertOffice(db)),
    );
    if (
      older === undefined ||
      newer === undefined ||
      seat === undefined ||
      laterSeat === undefined ||
      endedSeat === undefined
    ) {
      throw new Error('Five offices were written.');
    }
    const runner = await insertPerson(db, { name: 'Zephyrine Quillfeather Alpha' });
    const holder = await insertPerson(db, { name: 'Zephyrine Quillfeather Beta' });
    const nobody = await insertPerson(db, { name: 'Zephyrine Quillfeather Gamma' });
    const former = await insertPerson(db, { name: 'Zephyrine Quillfeather Delta' });
    const early = await insertElection(db, { officeId: older.id, electionDate: '2027-05-04' });
    const late = await insertElection(db, { officeId: newer.id, electionDate: '2027-11-02' });
    // Both races are to come at T0: the next one is named, also over the seat held.
    await insertCandidacy(db, { personId: runner.id, electionId: late.id });
    await insertCandidacy(db, { personId: runner.id, electionId: early.id });
    await insertOfficeholder(db, { personId: runner.id, officeId: seat.id, since: '2019-01-01' });
    // A committee for a later year, or a race that is over, is no race stood in: the seat is named.
    const over = await insertElection(db, { officeId: older.id, electionDate: '2026-11-03' });
    await insertCandidacy(db, {
      personId: holder.id,
      electionId: late.id,
      status: 'committee_registered',
    });
    await insertCandidacy(db, { personId: holder.id, electionId: over.id });
    // With neither, the newest race.
    const longOver = await insertElection(db, { officeId: seat.id, electionDate: '2024-11-05' });
    await insertCandidacy(db, { personId: former.id, electionId: longOver.id });
    await insertCandidacy(db, { personId: former.id, electionId: over.id });
    // Current seats by since ascending; an ended seat never counts.
    await insertOfficeholder(db, {
      personId: holder.id,
      officeId: endedSeat.id,
      since: '2001-01-01',
      until: '2005-01-01',
    });
    await insertOfficeholder(db, { personId: holder.id, officeId: laterSeat.id, since: null });
    await insertOfficeholder(db, { personId: holder.id, officeId: seat.id, since: '2015-01-01' });
    const result = await search('zephyrine quillfeather', { type: 'person' });
    const officeOf = new Map(
      personItems(result).map((item) => [item.person.id, item.office?.id ?? null]),
    );
    expect(officeOf.get(runner.id)).toBe(older.id);
    expect(officeOf.get(holder.id)).toBe(seat.id);
    expect(officeOf.get(former.id)).toBe(older.id);
    expect(officeOf.get(nobody.id)).toBeNull();
    expect(officeOf.size).toBe(4);
    const runnerItem = personItems(result).find((item) => item.person.id === runner.id);
    expect(runnerItem?.office).toMatchObject({
      id: older.id,
      slug: older.slug,
      title: older.title,
      retiredAt: null,
    });
  });

  it("people never enter search_log's office ids", async () => {
    const { smithId } = await insertFixturePeople();
    await search('Fixture Person Smith', { type: 'person' });
    expect(await searchLogRows()).toEqual([]);
    const all = await search('fixture county', { type: 'all' });
    expect(officeItems(all).length).toBeGreaterThan(0);
    const [row] = await searchLogRows();
    expect(row?.result_office_ids).toEqual(officeItems(all).map((item) => item.office.id));
    const personIds = personItems(all).map((item) => item.person.id);
    for (const id of [smithId, ...personIds]) {
      expect(row?.result_office_ids).not.toContain(id);
    }
  });

  it('in all, people who hold every word come before offices of one word, and users come last', async () => {
    const { db } = testApp.deps;
    await insertFixturePeople();
    await insertUser(db, { handle: 'fixture_person_fan', name: 'Fixture Person Fan' });
    // Shares one word with the text.
    const near = await insertPerson(db, { name: 'Fixture Persimmon' });
    const result = await search('fixture person', { type: 'all' });
    const kinds = result.items.map((item) => item.kind);
    expect(kinds).toContain('person');
    expect(kinds).toContain('user');
    expect(result.intent).toBe('name');
    const names = result.items.flatMap((item) => {
      if (item.kind === 'office') return [item.office.title];
      return item.kind === 'person' ? [item.person.name] : [];
    });
    // The one office of both words, the people who have both or a word that begins with the second, the
    // offices of one word, the other people, users.
    expect(names[0]).toBe('Fixture County Precinct committee person');
    const nextOffice = kinds.indexOf('office', 1);
    const lastOffice = kinds.lastIndexOf('office');
    const named = names.slice(1, nextOffice);
    expect(named).toContain('Fixture Person Smith');
    expect(named.filter((name) => !name.startsWith('Fixture Person'))).toEqual([]);
    expect(kinds.slice(nextOffice, lastOffice + 1).every((kind) => kind === 'office')).toBe(true);
    expect(names.slice(lastOffice + 1)).toContain(near.name);
    expect(kinds.indexOf('user')).toBeGreaterThan(kinds.lastIndexOf('person'));
  });
});

// Runs after TEST-search, whose 'synonyms' case cut utility-rates' phrases and every case wrote
// the sample's: the afterEach restore has put every row back.
describe('after the questions', () => {
  it('powers are restored', async () => {
    const now = await testApp.deps.db.execute<{
      id: string;
      phrases: string[];
      search: string | null;
    }>(sql`select id, phrases, search::text as search from powers order by id`, 'objects');
    expect(powersState.before().length).toBe(41);
    expect(now).toEqual(powersState.before());
  });
});
