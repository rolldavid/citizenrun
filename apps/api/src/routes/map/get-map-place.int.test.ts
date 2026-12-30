import {
  prepareOverlapRuns,
  rateLimits,
  recomputeOverlaps,
  selectDueOverlaps,
} from '@citizenrun/db';
import {
  insertDistrict,
  insertDistrictFallback,
  insertJurisdiction,
  insertElection,
  insertNextVote,
  insertOffice,
  insertOfficeholder,
  insertUser,
  setOfficeIssues,
  setUserIssues,
} from '@citizenrun/db/testing';
import { ErrorEnvelopeSchema, MapPlaceSchema, OfficeListPageSchema } from '@citizenrun/shared';
import type { MapPlace, OfficeListPage } from '@citizenrun/shared';
import { randomToken } from '@citizenrun/shared/crypto';
import { like, sql } from 'drizzle-orm';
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
  const scores = { scale: '0.8', pivot: '1', termFactor: '1', rankBase: '0.32' };
  const sheriff = await office('county', 'sheriff', { ease: '70', ...scores });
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

async function placeOf(
  id: string,
  query: Record<string, string> = {},
  as: TestAuth | null = auth,
): Promise<MapPlace> {
  const response = await get(`/v1/map/places/${id}`, query, as);
  const text = await response.text();
  expect(response.status, text).toBe(200);
  return MapPlaceSchema.parse(JSON.parse(text));
}

async function listOf(
  query: Record<string, string>,
  as: TestAuth | null = auth,
): Promise<OfficeListPage> {
  const response = await get('/v1/offices', query, as);
  const text = await response.text();
  expect(response.status, text).toBe(200);
  return OfficeListPageSchema.parse(JSON.parse(text));
}

function countsOf(place: MapPlace): number[] {
  return place.groups.map((group) => group.count);
}

describe('GET /v1/map/places/{districtId}', () => {
  it('counts the offices that cover some or all of a county, by level', async () => {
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

  it('counts the seats a source says are vacant, the same as the list of the place', async () => {
    await workOverlaps();
    const { db } = testApp.deps;
    await db.execute(
      sql`update offices set vacant_seats_up_next = 1 where office_type_id = 'city-council'`,
    );
    const idOf = async (type: string): Promise<string> => {
      const [row] = await db.execute<{ id: string }>(
        sql`select id from offices where office_type_id = ${type}`,
        'objects',
      );
      return row?.id ?? '';
    };
    // The council seat fell empty in the term the last vote filled.
    const council = await idOf('city-council');
    await insertElection(db, { officeId: council, electionDate: '2025-11-04' });
    await insertOfficeholder(db, { officeId: council, until: '2027-02-01' });
    await insertOfficeholder(db, {
      officeId: await idOf('sheriff'),
      termLimited: true,
      termEnd: '2028-12-31',
    });
    const place = await placeOf(ids.county, { openSeat: 'true' });
    // The sheriff's term limit makes that seat likely open, which is not asked for.
    expect(place.total).toBe(1);
    // Federal, state, county, local and special.
    expect(countsOf(place)).toEqual([0, 0, 0, 1, 0]);
    const listed = await listOf({ place: ids.county, openSeat: 'true' });
    expect(listed.items.map((item) => [item.officeTypeId, item.openSeat])).toEqual([
      ['city-council', 'vacant'],
    ]);
    expect((await placeOf(ids.county, { openSeat: 'false' })).total).toBe(7);
  });

  it('counts the offices that vote within the days, the same as the list of the place', async () => {
    await workOverlaps();
    const { db } = testApp.deps;
    const votes = await db.execute<{ officeId: string; voteOn: string }>(
      sql`select id as "officeId",
                 case office_type_id when 'sheriff' then '2027-03-20' when 'city-council' then '2027-03-01' else '2027-09-01' end as "voteOn"
          from offices where office_type_id in ('sheriff', 'city-council', 'mayor')`,
      'objects',
    );
    for (const vote of votes) {
      await insertNextVote(db, vote);
    }
    const place = await placeOf(ids.county, { voteWithin: '30' });
    expect(countsOf(place)).toEqual([0, 0, 1, 0, 0]);
    const listed = await listOf({ place: ids.county, voteWithin: '30' });
    expect(listed.items.map((item) => item.officeTypeId)).toEqual(['sheriff']);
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

  it('refuses an unknown or retired district and a bad query', async () => {
    const missing = '0b0c8a0e-0000-4000-8000-000000000001';
    expect((await get(`/v1/map/places/${missing}`, {}, auth)).status).toBe(404);
    expect((await get('/v1/map/places/not-an-id', {}, auth)).status).toBe(400);
    expect((await get(`/v1/map/places/${ids.county}`, { level: 'galactic' }, auth)).status).toBe(
      400,
    );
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

  // A visitor with no account (D-1088).
  it('answers a visitor as it answers a person who chose no issue, counts and rows', async () => {
    await workOverlaps();
    for (const id of [ids.county, ids.city, ids.state]) {
      for (const query of [{}, { issue: 'climate' }, { minEase: '34' }]) {
        expect(await placeOf(id, query, null)).toEqual(await placeOf(id, query));
      }
      for (const { level, count } of (await placeOf(id, {}, null)).groups) {
        const query = { place: id, level, sort: 'opportunity', limit: '20' };
        const page = await listOf(query, null);
        expect(page.items, level).toHaveLength(count);
        expect(page.items).toEqual((await listOf(query)).items);
      }
    }
  });

  it('pages a visitor through the offices of a place', async () => {
    await workOverlaps();
    const query = { place: ids.county, sort: 'opportunity', limit: '3' };
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: OfficeListPage = await listOf(
        cursor === null ? query : { ...query, cursor },
        null,
      );
      seen.push(...page.items.map((office) => office.id));
      cursor = page.nextCursor;
    } while (cursor !== null);
    expect(new Set(seen).size).toBe(7);
    expect(seen).toHaveLength(7);
  });

  it("weighs Impact by a person's own issues and never by them for a visitor", async () => {
    await workOverlaps();
    const { db } = testApp.deps;
    const expiresAt = new Date(NOW.getTime() + 90 * 86_400_000);
    const user = await insertUser(db);
    await setUserIssues(db, user.id, [{ issueId: 'transit' }]);
    const personal = await signIn(db, user, 'bearer', { expiresAt });
    const query = { minImpact: '1' };
    // The sheriff touches climate alone, which this person did not choose.
    expect(countsOf(await placeOf(ids.county, query, personal))[2]).toBe(0);
    expect(countsOf(await placeOf(ids.county, query, null))[2]).toBe(1);
    const list = { ...query, place: ids.county, level: 'county' };
    expect((await listOf(list, personal)).items).toHaveLength(0);
    expect((await listOf(list, null)).items).toHaveLength(1);
  });

  it('refuses a session that ended and does not take it for a visitor', async () => {
    for (const kind of ['cookie', 'bearer'] as const) {
      const ended = { kind, token: randomToken() };
      expect((await get(`/v1/map/places/${ids.county}`, {}, ended)).status, kind).toBe(401);
    }
  });

  it("counts one unit of a visitor's day for the counts, and one for each office read", async () => {
    await workOverlaps();
    const { db } = testApp.deps;
    const counted = async (): Promise<number[]> =>
      (await db.select().from(rateLimits).where(like(rateLimits.key, 'ip:%:list_day:1d'))).map(
        (row) => row.count,
      );
    // Seven offices ten times and thirty places are the hundred units that are stored together.
    for (let read = 0; read < 10; read += 1) {
      expect((await listOf({ place: ids.county, limit: '20' }, null)).items).toHaveLength(7);
    }
    for (let read = 0; read < 29; read += 1) {
      await placeOf(ids.county, {}, null);
    }
    expect(await counted()).toEqual([]);
    await placeOf(ids.county, {}, null);
    expect(await counted()).toEqual([100]);
  });
});
