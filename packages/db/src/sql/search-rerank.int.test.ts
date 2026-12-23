import { newId } from '@citizenrun/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { createDb, createPool } from '../client.ts';
import type { Db } from '../client.ts';
import {
  getTestDatabaseUrl,
  getTestDb,
  insertDistrict,
  insertJurisdiction,
  insertOffice,
  insertOfficePower,
} from '../testing/index.ts';
import { searchRerankFacts, toSearchRerankOffice } from './search.ts';
import type { SearchRerankFact } from './search.ts';

// The office facts of L-search-rerank on factory rows of the state ZZ.

const RATES = 'utility-rates';
const ZONING = 'zoning-land-use';

type OfficeSpec = {
  population?: number | null;
  jurisdictionPopulation?: number | null;
  retiredAt?: Date | null;
};

/** A county office, with relevance 3 for the rates and 1 for zoning. */
async function countyOffice(db: Db, spec: OfficeSpec = {}): Promise<string> {
  const jurisdiction = await insertJurisdiction(db, {
    population: spec.jurisdictionPopulation ?? null,
  });
  const district = await insertDistrict(db, {
    jurisdictionId: jurisdiction.id,
    population: spec.population ?? null,
  });
  const office = await insertOffice(db, {
    jurisdictionId: jurisdiction.id,
    districtId: district.id,
    officeTypeId: 'county-commission',
    retiredAt: spec.retiredAt ?? null,
  });
  await insertOfficePower(db, { officeId: office.id, powerId: RATES, relevance: 3 });
  await insertOfficePower(db, { officeId: office.id, powerId: ZONING, relevance: 1 });
  return office.id;
}

function factOf(facts: ReadonlyMap<string, SearchRerankFact>, id: string): SearchRerankFact {
  const fact = facts.get(id);
  if (fact === undefined) {
    throw new Error('The office has no fact.');
  }
  return fact;
}

let statements = 0;
const countingPool = createPool(getTestDatabaseUrl(), { max: 1 });
countingPool.on('connect', (client) => {
  const original = client.query.bind(client) as (...args: unknown[]) => unknown; // pg overloads query; every form is forwarded unchanged
  const counted = (...args: unknown[]): unknown => {
    statements += 1;
    return original(...args);
  };
  client.query = counted as typeof client.query; // the same function, counted
});
const countingDb = createDb(countingPool);

afterAll(async () => {
  await countingPool.end();
});

describe('searchRerankFacts', () => {
  it('reads the four facts', async () => {
    const db = getTestDb();
    const id = await countyOffice(db, { population: 12_000, jurisdictionPopulation: 80_000 });
    expect(factOf(await searchRerankFacts(db, [id], [RATES, ZONING]), id)).toEqual({
      officeId: id,
      level: 'county',
      districtPopulation: 12_000,
      jurisdictionPopulation: 80_000,
      relevanceByPower: new Map([
        [RATES, 3],
        [ZONING, 1],
      ]),
    });
    expect(factOf(await searchRerankFacts(db, [id], [ZONING]), id).relevanceByPower).toEqual(
      new Map([[ZONING, 1]]),
    );
  });

  it('nulls stay null', async () => {
    const db = getTestDb();
    const id = await countyOffice(db);
    const fact = factOf(await searchRerankFacts(db, [id], []), id);
    expect(fact.districtPopulation).toBeNull();
    expect(fact.jurisdictionPopulation).toBeNull();
  });

  it('a retired office keeps its facts', async () => {
    const db = getTestDb();
    const id = await countyOffice(db, {
      population: 500,
      retiredAt: new Date('2027-01-01T00:00:00.000Z'),
    });
    expect(factOf(await searchRerankFacts(db, [id], [RATES]), id)).toMatchObject({
      level: 'county',
      districtPopulation: 500,
    });
  });

  it('an unknown id is absent', async () => {
    const db = getTestDb();
    const id = await countyOffice(db);
    const facts = await searchRerankFacts(db, [newId(), id], [RATES]);
    expect([...facts.keys()]).toEqual([id]);
  });

  it('no powers, one statement', async () => {
    const id = await countyOffice(getTestDb());
    statements = 0;
    const facts = await searchRerankFacts(countingDb, [id], []);
    expect(factOf(facts, id).relevanceByPower.size).toBe(0);
    expect(statements).toBe(1);

    statements = 0;
    expect((await searchRerankFacts(countingDb, [], [RATES])).size).toBe(0);
    expect(statements).toBe(0);

    await searchRerankFacts(countingDb, [id], [RATES]);
    expect(statements).toBe(2);
  });
});

describe('toSearchRerankOffice', () => {
  it('relevance over the logged powers only', async () => {
    const db = getTestDb();
    const id = await countyOffice(db, { population: 12_000, jurisdictionPopulation: 80_000 });
    const fact = factOf(await searchRerankFacts(db, [id], [RATES, ZONING]), id);
    expect(toSearchRerankOffice(fact, [ZONING])).toEqual({
      level: 'county',
      powerRelevance: 1,
      districtPopulation: 12_000,
      jurisdictionPopulation: 80_000,
    });
    expect(toSearchRerankOffice(fact, [RATES, ZONING]).powerRelevance).toBe(3);
    expect(toSearchRerankOffice(fact, [ZONING, RATES]).powerRelevance).toBe(3);
    expect(toSearchRerankOffice(fact, ['tax-abatements']).powerRelevance).toBeNull();
    expect(toSearchRerankOffice(fact, []).powerRelevance).toBeNull();
  });
});
