import { prepareOverlapRuns, recomputeOverlaps, selectDueOverlaps } from '@citizenrun/db';
import {
  insertDistrict,
  insertDistrictFallback,
  insertJurisdiction,
  insertOffice,
  insertUser,
  setOfficeIssues,
} from '@citizenrun/db/testing';
import { ErrorEnvelopeSchema, MapPlaceSchema, OfficeListPageSchema } from '@citizenrun/shared';
import type { MapPlace, OfficeListPage } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestResponse } from '../../testing/request.ts';

// The offices of a place on a small county: a city inside it, a district over all of it, and a
// water board known only by its county.
const NOW = new Date('2027-03-05T12:00:00.000Z');
const COUNTY = 'POLYGON((-100 40, -99 40, -99 41, -100 41, -100 40))';
const CITY = 'POLYGON((-99.8 40.2, -99.7 40.2, -99.7 40.3, -99.8 40.3, -99.8 40.2))';
const WIDE = 'POLYGON((-101 39, -98 39, -98 42, -101 42, -101 39))';

type Key = 'state' | 'county' | 'city' | 'congress' | 'school' | 'water';

let testApp: TestApp;
let auth: TestAuth;
let ids: Record<Key, string>;

async function workOverlaps(): Promise<void> {
  const { db } = testApp.deps;
  await prepareOverlapRuns(db, 100);
  for (const due of await selectDueOverlaps(db, 100)) {
    await db.transaction((tx) => recomputeOverlaps(tx, due));
  }
}

beforeEach(async () => {
  testApp = await createTestApp();
  testApp.deps.clock.set(NOW);
  const { db } = testApp.deps;
  const jurisdictionId = (await insertJurisdiction(db, { state: 'ZZ' })).id;
  const district = async (sourceKey: string, level: string, wkt: string): Promise<string> =>
    (await insertDistrict(db, { sourceKey, level, wkt, jurisdictionId })).id;
  const county = await district('tiger:county:99001', 'county', COUNTY);
  const water = await insertDistrict(db, {
    level: 'special',
    geometryQuality: 'county_approx',
    jurisdictionId,
  });
  await insertDistrictFallback(db, { districtId: water.id, viaDistrictId: county });
  ids = {
    county,
    water: water.id,
    state: await district('tiger:state:99', 'state', WIDE),
    city: await district('tiger:place:9900001', 'local', CITY),
    congress: await district('tiger:cd:9901', 'federal', WIDE),
    school: await district('tiger:unsd:9900001', 'local', COUNTY),
  };
  const office = async (key: Key, officeTypeId: string, more = {}) =>
    insertOffice(db, { districtId: ids[key], officeTypeId, state: 'ZZ', ...more });
  const sheriff = await office('county', 'sheriff', { ease: '70' });
  await setOfficeIssues(db, sheriff.id, [{ issueId: 'climate', relevance: 2 }]);
  await office('city', 'mayor');
  await office('city', 'city-council', { ease: '50' });
  await office('congress', 'us-house');
  await office('state', 'governor');
  await office('school', 'school-board');
  await office('water', 'water-district-board', { placeholder: true });
  const user = await insertUser(db);
  const expiresAt = new Date(NOW.getTime() + 90 * 86_400_000);
  auth = await signIn(db, user, 'bearer', { expiresAt });
});

function get(
  path: string,
  query: Record<string, string>,
  as: TestAuth | null,
): Promise<TestResponse> {
  return testApp.request.get(path, { auth: as, query });
}

async function placeOf(id: string, query: Record<string, string> = {}): Promise<MapPlace> {
  const response = await get(`/v1/map/places/${id}`, query, auth);
  const text = await response.text();
  expect(response.status, text).toBe(200);
  return MapPlaceSchema.parse(JSON.parse(text));
}

async function listOf(query: Record<string, string>): Promise<OfficeListPage> {
  const response = await get('/v1/offices', query, auth);
  const text = await response.text();
  expect(response.status, text).toBe(200);
  return OfficeListPageSchema.parse(JSON.parse(text));
}

function countsOf(place: MapPlace): number[] {
  return place.groups.map((group) => group.count);
}

describe('GET /v1/map/places/{districtId}', () => {
  it('counts what a county resident can vote for, by level', async () => {
    await workOverlaps();
    const place = await placeOf(ids.county);
    expect(place).toMatchObject({ kind: 'county', state: 'ZZ', complete: true, total: 7 });
    expect(place.groups.map((group) => group.level)).toEqual([
      'federal',
      'state',
      'county',
      'local',
      'special',
    ]);
    expect(countsOf(place)).toEqual([1, 1, 1, 3, 1]);
    expect(place.groups[4]).toEqual({
      level: 'special',
      count: 1,
      approximate: 1,
      types: [{ officeTypeId: 'water-district-board', count: 1, approximate: 1 }],
    });
  });

  it('answers a city and a state the same way', async () => {
    await workOverlaps();
    expect(await placeOf(ids.city)).toMatchObject({ kind: 'city', total: 7, complete: true });
    const state = await placeOf(ids.state);
    // A seat still to be named is on no state list.
    expect(state).toMatchObject({ kind: 'state', total: 6, complete: true });
    expect(state.groups.every((group) => group.approximate === 0)).toBe(true);
  });

  it('says that the counts are not whole before the overlaps are worked out', async () => {
    const place = await placeOf(ids.county);
    expect(place.complete).toBe(false);
    expect(countsOf(place)).toEqual([0, 0, 1, 0, 1]);
  });

  it('follows the filters', async () => {
    await workOverlaps();
    expect(countsOf(await placeOf(ids.county, { issue: 'climate' }))).toEqual([0, 0, 1, 0, 0]);
    expect(countsOf(await placeOf(ids.county, { minEase: '34' }))).toEqual([0, 0, 1, 1, 0]);
    expect(countsOf(await placeOf(ids.county, { level: 'local,special' }))).toEqual([
      0, 0, 0, 3, 1,
    ]);
  });

  it('gives the rows of each level that it counts', async () => {
    await workOverlaps();
    for (const id of [ids.county, ids.city, ids.state]) {
      const place = await placeOf(id);
      for (const group of place.groups) {
        const page = await listOf({ place: id, level: group.level, sort: 'ease' });
        expect(page.items, `${place.kind} ${group.level}`).toHaveLength(group.count);
      }
    }
    const special = await listOf({ place: ids.county, level: 'special' });
    expect(special.items[0]?.district.geometryQuality).toBe('county_approx');
    expect(special.total).toBe(1);
  });

  it('refuses an unknown or retired district, a bad query and a signed-out caller', async () => {
    const missing = '0b0c8a0e-0000-4000-8000-000000000001';
    expect((await get(`/v1/map/places/${missing}`, {}, auth)).status).toBe(404);
    expect((await get('/v1/map/places/not-an-id', {}, auth)).status).toBe(400);
    expect((await get(`/v1/map/places/${ids.county}`, { level: 'galactic' }, auth)).status).toBe(
      400,
    );
    expect((await get(`/v1/map/places/${ids.county}`, {}, null)).status).toBe(401);
    const list = await get('/v1/offices', { place: missing }, auth);
    expect(list.status).toBe(400);
    expect(ErrorEnvelopeSchema.parse(await list.json()).error.fields).toEqual({
      place: 'invalid_value',
    });
    await testApp.deps.db.execute(
      sql`update districts set retired_at = now() where id = ${ids.city}::uuid`,
    );
    expect((await get(`/v1/map/places/${ids.city}`, {}, auth)).status).toBe(404);
  });
});
