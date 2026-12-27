import { contactPoints, districtOverlaps, jurisdictions } from '@citizenrun/db';
import type { NewContactPointRow } from '@citizenrun/db';
import {
  insertDeclaration,
  insertDistrict,
  insertElection,
  insertFilingTrack,
  insertJurisdiction,
  insertOffice,
} from '@citizenrun/db/testing';
import type { JurisdictionFixture } from '@citizenrun/db/testing';
import { newId, OfficeDetailSchema, RunPlanSchema } from '@citizenrun/shared';
import type { ElectionOfficeView } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { civicReadContextOf } from '../civic/loaders.ts';
import { buildRunPlan } from '../run/build-run-plan.ts';

// L-election-office: whose election office an office's page and its run plan name.

const PAGE = 'https://elections.example.test/offices';

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

type Unit = { id: string; districtId: string };

async function unit(
  kind: JurisdictionFixture['kind'],
  name: string,
  state: string,
  options: { key?: string; parentId?: string } = {},
): Promise<Unit> {
  const { db } = testApp.deps;
  const { parentId, key } = options;
  const made = await insertJurisdiction(db, {
    kind,
    name,
    state,
    ...(parentId === undefined ? {} : { parentId }),
  });
  const layer = { county: 'county', city: 'place', township: 'cousub', school_district: 'unsd' }[
    kind
  ];
  const district = await insertDistrict(db, {
    jurisdictionId: made.id,
    sourceKey: key ?? (layer === undefined ? `fixture:${made.id}` : `tiger:${layer}:${made.id}`),
  });
  return { id: made.id, districtId: district.id };
}

/** Says the unit lies in part or in whole in each county, as the overlap job stores it. */
async function liesIn(place: Unit, ...counties: Unit[]): Promise<void> {
  await testApp.deps.db
    .insert(districtOverlaps)
    .values(
      counties.map((county) => ({ placeId: county.districtId, districtId: place.districtId })),
    );
}

async function desk(
  owner: Unit,
  phone: string,
  values: Partial<NewContactPointRow> = {},
): Promise<void> {
  const id = newId();
  await testApp.deps.db.insert(contactPoints).values({
    id,
    sourceKey: `fixture-contact-${id}`,
    ownerKind: 'unit',
    jurisdictionId: owner.id,
    kind: 'phone',
    value: phone,
    valueKeys: [],
    desk: 'elections',
    sourceUrl: PAGE,
    sourcePage: PAGE,
    checkedAt: '2026-12-20',
    confirmation: 'confirmed',
    ...values,
  });
}

/**
 * What the page and the plan of an office of the unit name; the two are always one answer. The office
 * may say itself where to file, or its filing track may.
 */
async function named(
  owner: Unit,
  officeTypeId: string,
  says: { office?: string; track?: string } = {},
): Promise<ElectionOfficeView | null> {
  const { deps } = testApp;
  const office = await insertOffice(deps.db, {
    jurisdictionId: owner.id,
    districtId: owner.districtId,
    officeTypeId,
    whereToFile: says.office ?? null,
  });
  if (says.track !== undefined) {
    const election = await insertElection(deps.db, { officeId: office.id });
    await insertFilingTrack(deps.db, { electionId: election.id, whereToFile: says.track });
  }
  const response = await testApp.request.get(`/v1/offices/${office.id}`);
  expect(response.status).toBe(200);
  const { electionOffice } = OfficeDetailSchema.parse(await response.json());
  const now = deps.clock.now();
  const declaration = await insertDeclaration(deps.db, { officeId: office.id }, { now });
  const plan = RunPlanSchema.parse(
    await buildRunPlan(
      deps.db,
      {
        id: declaration.id,
        officeId: office.id,
        ballotLine: declaration.ballotLine,
        planState: declaration.planState,
      },
      now,
      civicReadContextOf(deps),
    ),
  );
  expect(plan.electionOffice).toEqual(electionOffice);
  return electionOffice;
}

const OHIO = { name: 'Fixture Alder County', phone: '(336) 555-7000' };

async function ohioCounty(): Promise<Unit> {
  const county = await unit('county', OHIO.name, 'OH');
  await desk(county, OHIO.phone);
  return county;
}

describe('the election office of an office', () => {
  it("is that of the officer who takes the filing, the city's own or its county's", async () => {
    const county = await ohioCounty();
    const city = await unit('city', 'Fixture Alder city', 'OH');
    await liesIn(city, county);
    await desk(city, '(336) 555-7001');
    const itsCounty = {
      desk: 'elections',
      place: { name: OHIO.name, kind: 'county', state: 'OH' },
      phone: OHIO.phone,
      pageUrl: null,
      sourceUrl: PAGE,
      checkedOn: '2026-12-20',
    };
    const itsOwn = { place: { name: 'Fixture Alder city' }, phone: '(336) 555-7001' };
    // The law of the state sends every city's candidates to the county.
    expect(await named(city, 'mayor')).toEqual(itsCounty);
    expect(await named(city, 'city-council', { office: 'the board of elections' })).toEqual(
      itsCounty,
    );
    expect(await named(city, 'city-officer', { office: 'the city clerk' })).toMatchObject(itsOwn);
    // Its page says nothing of the officer, its filing rule does.
    expect(await named(city, 'trial-judge', { track: 'the city clerk' })).toMatchObject(itsOwn);
  });

  it("is never the county's where the local clerk takes the filing", async () => {
    for (const [kind, state, office] of [
      ['township', 'MN', 'the municipal clerk'],
      ['township', 'IL', 'the township clerk'],
      ['city', 'MS', 'the clerk of the municipality'],
      ['city', 'UT', 'the city recorder or town clerk'],
      ['city', 'CO', 'the clerk'],
      ['city', 'TX', 'the city secretary'],
    ] as const) {
      const county = await unit('county', `Fixture ${state} ${kind} County`, state);
      await desk(county, OHIO.phone);
      const place = await unit(kind, `Fixture ${state} ${kind}`, state);
      await liesIn(place, county);
      const types =
        kind === 'city'
          ? (['mayor', 'city-council'] as const)
          : (['township-board', 'township-officer'] as const);
      expect(await named(place, types[0], { office }), state).toBeNull();
      // Nothing is said of this one, and the state's rules send no such office to the county.
      expect(await named(place, types[1]), state).toBeNull();
    }
  });

  it("is never the state's for a local office", async () => {
    const county = await ohioCounty();
    const state = await unit('state', 'Ohio', 'OH');
    await desk(state, '(336) 555-7030');
    const school = await unit('school_district', 'Fixture Alder School District', 'OH');
    await liesIn(school, county);
    expect(await named(school, 'school-board', { office: 'the Secretary of State' })).toBeNull();
    // The area of a county that has no government of its own belongs to the state on file.
    const merged = await insertDistrict(testApp.deps.db, {
      jurisdictionId: state.id,
      sourceKey: 'tiger:county:fixture-merged',
    });
    const area: Unit = { id: state.id, districtId: merged.id };
    const village = await unit('township', 'Fixture Merged township', 'OH');
    await liesIn(village, area);
    expect(await named(village, 'township-board')).toBeNull();
  });

  it("is a city's own where its county has no government of its own", async () => {
    const state = await unit('state', 'Virginia', 'VA');
    await desk(state, '(336) 555-7070');
    const merged = await insertDistrict(testApp.deps.db, {
      jurisdictionId: state.id,
      sourceKey: 'tiger:county:fixture-independent',
    });
    const city = await unit('city', 'Fixture Independent city', 'VA');
    await liesIn(city, { id: state.id, districtId: merged.id });
    // Its clerk's desk does not answer for the county.
    await desk(city, '(336) 555-7071', { desk: 'clerk' });
    expect(await named(city, 'mayor')).toBeNull();
    await desk(city, '(336) 555-7072');
    const own = { place: { name: 'Fixture Independent city' }, phone: '(336) 555-7072' };
    expect(await named(city, 'city-officer')).toMatchObject(own);
    const office = 'General registrar of the county or city where the candidate resides';
    expect(await named(city, 'city-council', { office })).toMatchObject(own);
  });

  it('is nobody in Louisiana, whose parish desk does not take the filing', async () => {
    const parish = await unit('county', 'Fixture Parish', 'LA');
    await desk(parish, OHIO.phone);
    const city = await unit('city', 'Fixture Bayou city', 'LA');
    await liesIn(city, parish);
    const office = 'the clerk of court for the parish in which the candidate is registered to vote';
    expect(await named(parish, 'sheriff', { office })).toBeNull();
    expect(await named(parish, 'county-assessor')).toBeNull();
    expect(await named(city, 'mayor', { office })).toBeNull();
  });

  it('has the phone that is confirmed, then the one checked last', async () => {
    const county = await unit('county', OHIO.name, 'OH');
    const late = { checkedAt: '2026-12-19', confirmation: 'single_source' } as const;
    await desk(county, '(336) 555-7061', {
      ...late,
      sourceKey: 'fixture-b',
      checkedAt: '2021-03-01',
    });
    await desk(county, '(336) 555-7062', { ...late, sourceKey: 'fixture-c' });
    expect(await named(county, 'sheriff')).toMatchObject({
      phone: '(336) 555-7062',
      checkedOn: '2026-12-19',
    });
    await desk(county, '(336) 555-7063', { sourceKey: 'fixture-d', checkedAt: '2026-01-05' });
    expect(await named(county, 'county-clerk')).toMatchObject({ phone: '(336) 555-7063' });
  });

  it("is a city's elections desk before its clerk's", async () => {
    const city = await unit('city', 'Fixture Alder city', 'MN');
    await desk(city, '(336) 555-7001', { desk: 'main_office' });
    await desk(city, '(336) 555-7002', { desk: 'clerk' });
    expect(await named(city, 'city-council')).toMatchObject({
      desk: 'clerk',
      place: { name: 'Fixture Alder city', kind: 'city' },
      phone: '(336) 555-7002',
    });

    // A page of the desk goes with its phone; the clerk's page never with the elections phone.
    await desk(city, 'https://city.example.test/clerk', { desk: 'clerk', kind: 'contact_page' });
    expect(await named(city, 'city-officer')).toMatchObject({
      desk: 'clerk',
      pageUrl: 'https://city.example.test/clerk',
    });
    await desk(city, '(336) 555-7003');
    expect(await named(city, 'trial-judge')).toMatchObject({
      desk: 'elections',
      phone: '(336) 555-7003',
      pageUrl: null,
    });
  });

  it("is the county's for a county office and for a school board in that one county", async () => {
    const county = await ohioCounty();
    // The clerk of a county may be the clerk of its court.
    await desk(county, '(336) 555-7009', { desk: 'clerk' });
    const place = { name: OHIO.name, kind: 'county' };
    expect(await named(county, 'sheriff')).toMatchObject({ place, phone: OHIO.phone });
    const school = await unit('school_district', 'Fixture Alder School District', 'OH');
    await liesIn(school, county);
    expect(await named(school, 'school-board')).toMatchObject({ place, phone: OHIO.phone });
    // A school system that is part of the county has no area of its own on file.
    const system = await unit('school_district', 'Fixture County Schools', 'OH', {
      key: 'parent_fallback:fixture',
      parentId: county.id,
    });
    expect(await named(system, 'school-board')).toMatchObject({ place });
  });

  it('is nobody where more than one county could be meant, or the area is not known', async () => {
    const alder = await ohioCounty();
    const birch = await unit('county', 'Fixture Birch County', 'OH');
    const school = await unit('school_district', 'Fixture Two Counties School District', 'OH');
    await liesIn(school, alder, birch);
    expect(await named(school, 'school-board')).toBeNull();
    const water = await unit('special_district', 'Fixture Water District', 'OH');
    await liesIn(water, alder, birch);
    expect(await named(water, 'water-district-board')).toBeNull();
    // Its listing names one county, which does not say that it lies in no other.
    const fire = await unit('special_district', 'Fixture Fire District', 'OH', {
      key: 'county_approx:fixture',
    });
    await liesIn(fire, alder);
    expect(await named(fire, 'fire-district-board')).toBeNull();
    // With a desk of its own there is no doubt.
    await desk(water, '(336) 555-7010');
    expect(await named(water, 'water-district-board')).toMatchObject({
      place: { name: 'Fixture Water District' },
    });
  });

  it("is the town's own clerk or nobody where towns run their elections", async () => {
    for (const state of ['VT', 'WI', 'MI']) {
      const county = await unit('county', `Fixture ${state} County`, state);
      await desk(county, OHIO.phone);
      const town = await unit('township', `Fixture ${state} town`, state);
      await liesIn(town, county);
      expect(await named(town, 'township-board'), state).toBeNull();
      await desk(town, '(336) 555-7020', { desk: 'clerk' });
      expect(await named(town, 'township-officer'), state).toMatchObject({
        desk: 'clerk',
        place: { name: `Fixture ${state} town`, kind: 'township', state },
        phone: '(336) 555-7020',
      });
    }
  });

  it("is the state's for a state office and a member of Congress, never a county's", async () => {
    const county = await ohioCounty();
    const state = await unit('state', 'Ohio', 'OH');
    await liesIn(state, county);
    expect(await named(state, 'state-house')).toBeNull();
    expect(await named(state, 'us-house')).toBeNull();
    await desk(state, '(336) 555-7030');
    for (const type of ['state-house', 'us-house']) {
      expect(await named(state, type), type).toMatchObject({
        place: { name: 'Ohio', kind: 'state' },
        phone: '(336) 555-7030',
      });
    }
  });

  it('is never read from a row that is retired, refused, private or of another desk', async () => {
    const city = await unit('city', 'Fixture Cedar city', 'MN');
    expect(await named(city, 'mayor')).toBeNull();
    const at = new Date('2026-12-21T00:00:00.000Z');
    await desk(city, '(336) 555-7040', { retiredAt: at });
    await desk(city, '(336) 555-7041', { refusedAt: at });
    await desk(city, '(336) 555-7042', { sourcePage: `${PAGE}?by=dale%40alder.example` });
    await desk(city, '(336) 555-7043', { desk: 'main_office' });
    await desk(city, 'elections@city.example.test', { kind: 'office_mailbox' });
    await desk(city, '(336) 555-7044', { ownerKind: 'body', officeTypeId: 'mayor' });
    await desk(city, 'https://city.example.test/dale%40alder.example', { kind: 'contact_page' });
    expect(await named(city, 'mayor')).toBeNull();
  });

  it('is nobody where members choose the office, or its government has ended', async () => {
    const city = await unit('city', 'Fixture Dogwood city', 'MN');
    await desk(city, '(336) 555-7050');
    expect(await named(city, 'pension-board')).toBeNull();
    expect(await named(city, 'mayor')).not.toBeNull();
    await testApp.deps.db
      .update(jurisdictions)
      .set({ endedOn: '2020-06-30' })
      .where(eq(jurisdictions.id, city.id));
    expect(await named(city, 'city-council')).toBeNull();
  });
});
