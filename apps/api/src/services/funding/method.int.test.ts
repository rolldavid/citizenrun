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
import { resetLinkedPlaces } from './places.ts';
import { earlyInMinute, okBody } from './testing/routes.ts';
import { insertFederalScope, turnFundingOn } from './testing/worked-examples.ts';

// E-FND-04's `donorCategories` (D-946): the published scheme and each scope's split, and `places`:
// where campaign money is loaded and where it is not. Fixture categories `Fixture category <n>` and
// fixture shares only.

let testApp: TestApp;

beforeEach(async () => {
  resetLinkedPlaces();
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
    method.places?.find((place) => place.scope === scope);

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
      periods: [
        { cycle: 2022, summary_through: '2022-12-31', spending_through: null },
        { cycle: 2024, summary_through: null, spending_through: '2024-12-31' },
      ],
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
    const scopes = (method.places ?? []).map((place) => place.scope);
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
      linked: false,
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
      linked: true,
      siteUrl: 'https://data.example.test/wa',
    });
    expect(placeIn(method, 'CA-SF')).toMatchObject({
      level: 'local',
      name: null,
      status: 'loaded',
      through: null,
      linked: false,
      siteUrl: 'https://data.example.test/sf',
    });
    // Nothing is loaded for Ohio: no date, no period and nobody, and where the state publishes it.
    expect(placeIn(method, 'OH')).toEqual({
      scope: 'OH',
      level: 'state',
      name: 'Fixture OH',
      system: null,
      status: 'not_known',
      cycles: [],
      through: null,
      checkedAt: null,
      linked: null,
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
      periods: [{ cycle: 2024, summary_through: '2024-12-31', spending_through: null }],
    });
    await turnFundingOn(testApp);
    expect(placeIn(await methodOf(), 'NC')).toMatchObject({ status: 'loaded', cycles: [2024] });
  });

  it('a period with nothing loaded for it is not listed: the first load of January 2027', async () => {
    const { db, clock } = testApp.deps;
    clock.set(new Date('2027-01-04T12:00:00.000Z'));
    // The new two-year period stands in the scope from its first day, before any report of it.
    await db.execute(sql`delete from money_scopes`);
    await insertMoneyScope(db, {
      cycles: [2024, 2026, 2028],
      currentCycle: 2028,
      periods: [
        { cycle: 2024, summary_through: '2024-12-31', spending_through: '2024-12-31' },
        { cycle: 2026, summary_through: '2026-11-23', spending_through: '2027-01-03' },
        { cycle: 2028, summary_through: null, spending_through: null },
      ],
    });
    await turnFundingOn(testApp);
    expect(placeIn(await methodOf(), 'federal')).toMatchObject({
      status: 'loaded',
      cycles: [2026, 2024],
      through: '2026-11-23',
    });
  });

  it('whether anyone is linked to a place is asked once for each load, and again after an hour', async () => {
    const { db, clock } = testApp.deps;
    await turnFundingOn(testApp);
    const load = (version: string, minutes: number) =>
      insertDataBundle(db, {
        kind: 'money',
        version,
        status: 'loaded',
        loadedAt: new Date(clock.now().getTime() + minutes * 60_000),
      });
    const linked = async (): Promise<boolean | null | undefined> =>
      placeIn(await methodOf(), 'federal')?.linked;
    await load('zz-first', 0);
    expect(await linked()).toBe(false);

    // Without a load the answer stands: the rows are not read for each reader.
    await insertMoneyPersonCycle(db);
    clock.advance(60_000);
    expect(await linked()).toBe(false);

    // A load is seen by the first reader after it.
    await load('zz-second', 1);
    expect(await linked()).toBe(true);

    // What changed between two loads is seen within the hour.
    await db.execute(sql`delete from money_person_cycles`);
    clock.advance(59 * 60_000);
    expect(await linked()).toBe(true);
    clock.advance(60_000);
    expect(await linked()).toBe(false);
  });

  it('a failure there says nothing of the people, and the rest of the money part stands', async () => {
    const { db } = testApp.deps;
    await turnFundingOn(testApp);
    await insertDataBundle(db, { kind: 'money', version: 'zz-load', status: 'loaded' });
    await insertMoneyPersonCycle(db);
    await db.execute(sql`alter table money_person_cycles rename to money_person_cycles_away`);
    try {
      expect(placeIn(await methodOf(), 'federal')).toMatchObject({
        status: 'loaded',
        cycles: [2026, 2024],
        linked: null,
      });
      const logged = testApp.logs.filter(
        (l) => l.parsed['event'] === 'funding.places_linked_failed',
      );
      expect(logged).toHaveLength(1);
    } finally {
      await db.execute(sql`alter table money_person_cycles_away rename to money_person_cycles`);
    }
    // A failure is not kept: the next reader asks again.
    expect(placeIn(await methodOf(), 'federal')?.linked).toBe(true);
  });
});
