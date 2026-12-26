import {
  insertDataBundle,
  insertDonorCategory,
  insertJurisdiction,
  insertMoneyPersonCycle,
  insertMoneyScope,
  insertPerson,
} from '@citizenrun/db/testing';
import { MoneyMethodSchema } from '@citizenrun/shared';
import type { MoneyMethod } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { resetPeopleCounts } from './places.ts';
import { earlyInMinute, okBody } from './testing/routes.ts';
import { insertFederalScope, turnFundingOn } from './testing/worked-examples.ts';

// E-FND-04's `donorCategories` (D-946): the published scheme and each scope's split, and `places`:
// where campaign money is loaded and where it is not. Fixture categories `Fixture category <n>` and
// fixture shares only.

let testApp: TestApp;

beforeEach(async () => {
  resetPeopleCounts();
  testApp = await createTestApp();
  earlyInMinute(testApp);
  await insertFederalScope(testApp.deps.db);
});

async function methodOf(): Promise<MoneyMethod> {
  return MoneyMethodSchema.parse(await okBody(await testApp.request.get('/v1/money/method')));
}

describe("the method page's donor categories", () => {
  it('the scheme comes in sort order with the federal split', async () => {
    const db = testApp.deps.db;
    await insertDonorCategory(db, { code: 'st-retired', kind: 'status', sort: 900 });
    const first = await insertDonorCategory(db, { code: 'naics-11', sort: 10 });
    await insertDonorCategory(db, { code: 'ig-labor', kind: 'interest_group', sort: 500 });
    const split = [
      {
        cycle: 2026,
        givers: 'individuals',
        rule_bp: 6_000,
        model_bp: 1_000,
        review_bp: 0,
        filed_code_bp: 0,
        not_classified_bp: 3_000,
      },
      {
        cycle: 2026,
        givers: 'committees',
        rule_bp: 0,
        model_bp: 0,
        review_bp: 500,
        filed_code_bp: 7_500,
        not_classified_bp: 2_000,
      },
    ];
    await db.execute(
      sql`update money_scopes set category_split = ${JSON.stringify(split)}::jsonb where scope = 'federal'`,
    );
    await turnFundingOn(testApp);

    const method = await methodOf();
    expect(method.donorCategories?.schemeVersion).toBe('fixture-1');
    expect(method.donorCategories?.categories.map((c) => c.code)).toEqual([
      'naics-11',
      'ig-labor',
      'st-retired',
    ]);
    expect(method.donorCategories?.categories[0]).toEqual({
      code: 'naics-11',
      kind: 'industry',
      name: first.name,
      basisCode: '11',
      basisUrl: 'https://www.census.gov/naics/',
    });
    expect(method.donorCategories?.split).toEqual([
      {
        scope: 'federal',
        cycle: 2026,
        givers: 'individuals',
        ruleBp: 6_000,
        modelBp: 1_000,
        reviewBp: 0,
        filedCodeBp: 0,
        notClassifiedBp: 3_000,
      },
      {
        scope: 'federal',
        cycle: 2026,
        givers: 'committees',
        ruleBp: 0,
        modelBp: 0,
        reviewBp: 500,
        filedCodeBp: 7_500,
        notClassifiedBp: 2_000,
      },
    ]);
  });

  it('no scheme gives null', async () => {
    await turnFundingOn(testApp);
    expect((await methodOf()).donorCategories).toBeNull();
  });
});

describe("the method page's places", () => {
  const placeIn = (method: MoneyMethod, scope: string) =>
    method.places.find((place) => place.scope === scope);

  it('names every state once: loaded with its periods and dates, or not known with its site', async () => {
    const db = testApp.deps.db;
    await insertJurisdiction(db, { state: 'WA', kind: 'state', name: 'Fixture WA' });
    await insertJurisdiction(db, { state: 'OH', kind: 'state', name: 'Fixture OH' });
    await insertMoneyScope(db, {
      scope: 'WA',
      windowRule: 'latest_campaign',
      ruleM: null,
      officialHosts: ['data.wa.gov'],
      stateSiteUrl: 'https://data.example.test/wa',
      cycles: [2022, 2024],
      currentCycle: 2024,
      through: '2024-12-31',
      checkedAt: new Date('2026-11-20T09:00:00.000Z'),
    });
    await insertMoneyScope(db, {
      scope: 'CA-SF',
      windowRule: 'latest_campaign',
      ruleM: null,
      officialHosts: ['data.sfgov.org'],
      stateSiteUrl: 'https://data.example.test/sf',
      cycles: [2024],
      currentCycle: 2024,
      through: null,
    });
    // Two people of Washington, one of them in two periods; nobody is linked to San Francisco.
    const person = await insertPerson(db);
    const ref = { id: person.id, sourceKey: person.sourceKey };
    const inWashington = (cycle: number) => ({
      scope: 'WA',
      cycle,
      windowFirstCycle: cycle,
      windowFrom: `${String(cycle)}-01-01`,
      windowTo: `${String(cycle)}-12-31`,
    });
    await insertMoneyPersonCycle(db, { person: ref, ...inWashington(2022) });
    await insertMoneyPersonCycle(db, { person: ref, ...inWashington(2024) });
    await insertMoneyPersonCycle(db, inWashington(2024));
    await turnFundingOn(testApp);

    const method = await methodOf();
    const scopes = method.places.map((place) => place.scope);
    expect(new Set(scopes).size).toBe(scopes.length);
    expect(scopes).toHaveLength(1 + 51 + 1); // federal, the states with DC, San Francisco
    expect(scopes[0]).toBe('federal');
    expect(scopes.at(-1)).toBe('CA-SF');

    expect(placeIn(method, 'federal')).toMatchObject({
      level: 'federal',
      name: null,
      system: 'Federal Election Commission',
      status: 'loaded',
      cycles: [2026, 2024],
      people: 0,
      siteUrl: 'https://www.fec.gov/data/',
    });
    expect(placeIn(method, 'WA')).toEqual({
      scope: 'WA',
      level: 'state',
      name: 'Fixture WA',
      system: expect.any(String) as unknown,
      status: 'loaded',
      cycles: [2024, 2022],
      through: '2024-12-31',
      checkedAt: '2026-11-20T09:00:00.000Z',
      people: 2,
      siteUrl: 'https://data.example.test/wa',
    });
    expect(placeIn(method, 'CA-SF')).toMatchObject({
      level: 'local',
      name: null,
      status: 'loaded',
      through: null,
      people: 0,
      siteUrl: 'https://data.example.test/sf',
    });
    // Nothing is loaded for Ohio: no date, no count and no period, and where the state publishes it.
    expect(placeIn(method, 'OH')).toEqual({
      scope: 'OH',
      level: 'state',
      name: 'Fixture OH',
      system: null,
      status: 'not_known',
      cycles: [],
      through: null,
      checkedAt: null,
      people: null,
      siteUrl: 'https://www.ohiosos.gov/',
    });
  });

  it('North Carolina is not shown while nothing of it is loaded, and loaded once it is', async () => {
    await turnFundingOn(testApp);
    expect(placeIn(await methodOf(), 'NC')).toMatchObject({
      status: 'not_shown',
      siteUrl: 'https://cf.ncsbe.gov/CFTxnLkup/AdvancedSearch',
    });
    await insertMoneyScope(testApp.deps.db, {
      scope: 'NC',
      windowRule: 'two_year_dated',
      ruleM: null,
      officialHosts: ['cf.ncsbe.gov'],
      stateSiteUrl: 'https://cf.ncsbe.gov/CFTxnLkup/AdvancedSearch',
      cycles: [2024],
      currentCycle: 2024,
    });
    await turnFundingOn(testApp);
    expect(placeIn(await methodOf(), 'NC')).toMatchObject({ status: 'loaded', cycles: [2024] });
  });

  it('the people of a place are counted once for each load, and again after an hour', async () => {
    const { db, clock } = testApp.deps;
    await turnFundingOn(testApp);
    const load = (version: string, minutes: number) =>
      insertDataBundle(db, {
        kind: 'money',
        version,
        status: 'loaded',
        loadedAt: new Date(clock.now().getTime() + minutes * 60_000),
      });
    const people = async (): Promise<number | null | undefined> =>
      placeIn(await methodOf(), 'federal')?.people;
    await load('zz-first', 0);
    await insertMoneyPersonCycle(db);
    expect(await people()).toBe(1);

    // Without a load the count stands: the rows are not read for each reader.
    await insertMoneyPersonCycle(db);
    clock.advance(60_000);
    expect(await people()).toBe(1);

    // A load is seen by the first reader after it.
    await load('zz-second', 1);
    expect(await people()).toBe(2);

    // Two people merged between two loads are seen within the hour.
    await insertMoneyPersonCycle(db);
    clock.advance(59 * 60_000);
    expect(await people()).toBe(2);
    clock.advance(60_000);
    expect(await people()).toBe(3);
  });
});
