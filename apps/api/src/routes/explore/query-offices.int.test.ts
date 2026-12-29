import { offices } from '@citizenrun/db';
import type { DistrictFixture } from '@citizenrun/db/testing';
import {
  insertDistrict,
  insertDistrictFallback,
  insertJurisdiction,
  insertOffice,
  insertRateCounter,
  insertUser,
  makeOffice,
  setUserDistricts,
} from '@citizenrun/db/testing';
import type { UserOverrides } from '@citizenrun/db/testing';
import {
  ERROR_CODES,
  ErrorEnvelopeSchema,
  ISSUE_IDS,
  OfficeListPageSchema,
} from '@citizenrun/shared';
import type { ErrorCode, OfficeListPage } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { DEFAULT_FIXTURE_POINT, locationBody } from '../../testing/location.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-EXP-02 POST /v1/offices/query: TEST-api-EXP's cases on factory rows of the fixture state ZZ.
// Districts reached by label point only are approximate rows with no lookup parts, so only the
// point lookup and the label points a case sets decide what `near` finds.

const NOW = new Date('2027-03-05T12:00:00.000Z');
const SESSION_EXPIRES_AT = new Date('2027-06-01T00:00:00.000Z');
const PATH = '/v1/offices/query';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const EXPLORE_PER_MINUTE = 120;
const MINUTE_MS = 60_000;
const BODY_LIMIT_BYTES = 4096;
const BATCH = 1_000;
const { lat: LAT, lng: LNG } = DEFAULT_FIXTURE_POINT;
// Degrees of latitude for 10 and 30 km on the sphere st_distancesphere uses (6,371,008 m).
const KM_10_DEG = 0.0899;
const KM_30_DEG = 0.2698;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  testApp.deps.clock.set(NOW);
});

async function viewer(
  overrides: UserOverrides = {},
  kind: 'bearer' | 'cookie' = 'bearer',
): Promise<{ userId: string; auth: TestAuth }> {
  const user = await insertUser(testApp.deps.db, overrides);
  return {
    userId: user.id,
    auth: await signIn(testApp.deps.db, user, kind, { expiresAt: SESSION_EXPIRES_AT }),
  };
}

/** A `near` body part; the point goes through locationBody, which registers it with the scan. */
function near(lat: number, lng: number, radiusKm?: number): Record<string, number> {
  const point = locationBody(lat, lng);
  return { lat: point.lat, lng: point.lng, ...(radiusKm === undefined ? {} : { radiusKm }) };
}

function query(auth: TestAuth | null, body: unknown, options: TestRequestOptions = {}) {
  return testApp.request.post(PATH, { ...options, auth, body });
}

async function pageOf(auth: TestAuth, body: unknown): Promise<OfficeListPage> {
  const response = await query(auth, body);
  const text = await response.text();
  expect(response.status, text).toBe(200);
  return OfficeListPageSchema.parse(JSON.parse(text));
}

function idsOf(page: OfficeListPage): string[] {
  return page.items.map((item) => item.id);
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

/** An approximate district with no lookup parts whose label point is at `lat`, `lng`. */
async function labelled(lat: number, lng: number): Promise<DistrictFixture> {
  const district = await insertDistrict(testApp.deps.db, {
    level: 'special',
    geometryQuality: 'county_approx',
  });
  await testApp.deps.db.execute(
    sql`update districts set label_point = st_setsrid(st_makepoint(${lng}::float8, ${lat}::float8), 4326)
        where id = ${district.id}::uuid`,
  );
  return district;
}

/** A small exact district around the fixture point: its lookup part covers it. */
async function covering(): Promise<DistrictFixture> {
  return insertDistrict(testApp.deps.db, {
    wkt: 'POLYGON((-40.000 30.000,-39.990 30.000,-39.990 30.010,-40.000 30.010,-40.000 30.000))',
  });
}

async function officeIn(district: DistrictFixture): Promise<string> {
  return (await insertOffice(testApp.deps.db, { districtId: district.id })).id;
}

/** The fixture point's geography: the covering district P, S through P, and districts 10 and 30 km north. */
async function pointWorld(): Promise<{
  covered: string;
  approximate: string;
  tenKm: string;
  thirtyKm: string;
  coveringDistrict: DistrictFixture;
  tenKmDistrict: DistrictFixture;
}> {
  const coveringDistrict = await covering();
  const special = await insertDistrictFallback(testApp.deps.db, {
    viaDistrictId: coveringDistrict.id,
  });
  const tenKmDistrict = await labelled(LAT + KM_10_DEG, LNG);
  const thirtyKmDistrict = await labelled(LAT + KM_30_DEG, LNG);
  const covered = await officeIn(coveringDistrict);
  const approximate = (await insertOffice(testApp.deps.db, { districtId: special.districtId })).id;
  return {
    covered,
    approximate,
    tenKm: await officeIn(tenKmDistrict),
    thirtyKm: await officeIn(thirtyKmDistrict),
    coveringDistrict,
    tenKmDistrict,
  };
}

function sorted(ids: readonly string[]): string[] {
  return [...ids].sort();
}

describe('POST /v1/offices/query', () => {
  it('ok', async () => {
    const world = await pointWorld();
    const { auth } = await viewer();
    const page = await pageOf(auth, { near: near(LAT, LNG) });
    expect(sorted(idsOf(page))).toEqual(sorted([world.covered, world.approximate, world.tenKm]));
    expect(page.nextCursor).toBeNull();
    expect(page.total).toBe(3);
    expect(page.items[0]).toMatchObject({ viewer: { bookmarked: false, following: false } });
  });

  it('rejects invalid input', async () => {
    const { auth } = await viewer();
    const cases: { body: unknown; fields: Record<string, string> }[] = [
      { body: { near: near(91, LNG) }, fields: { 'near.lat': 'out_of_range' } },
      { body: { near: near(LAT, -181) }, fields: { 'near.lng': 'out_of_range' } },
      { body: { near: near(LAT, LNG, 0) }, fields: { 'near.radiusKm': 'out_of_range' } },
      { body: { near: near(LAT, LNG, 201) }, fields: { 'near.radiusKm': 'out_of_range' } },
      {
        body: { bbox: { west: 10, south: 42, east: 12, north: 42 } },
        fields: { 'bbox.north': 'out_of_range' },
      },
      {
        body: { bbox: { west: 10, south: 43, east: 12, north: 42 } },
        fields: { 'bbox.north': 'out_of_range' },
      },
      {
        body: { bbox: { west: 11, south: 40, east: 11, north: 42 } },
        fields: { 'bbox.east': 'out_of_range' },
      },
      {
        // Every issue may be named, and no more than there are.
        body: { issue: Array.from({ length: ISSUE_IDS.length + 1 }, () => 'education') },
        fields: { issue: 'too_many' },
      },
      { body: { minPay: -1 }, fields: { minPay: 'out_of_range' } },
      { body: { q: 'x'.repeat(101) }, fields: { q: 'too_long' } },
      { body: { limit: 51 }, fields: { limit: 'out_of_range' } },
      { body: { scope: 'county' }, fields: { scope: 'invalid_value' } },
    ];
    for (const { body, fields } of cases) {
      await expectEnvelope(await query(auth, body), 'invalid_request', fields);
    }
    // An unknown key is dropped.
    const dropped = await query(auth, { scope: 'nation', colour: 'blue' });
    expect(dropped.status).toBe(200);
    // Malformed JSON.
    const malformed = await testApp.app.request(
      new URL(PATH, testApp.deps.env.PUBLIC_URL).toString(),
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${auth.token}`,
          'Content-Type': 'application/json',
          'X-OS-Client': 'ios/1.4.0',
        },
        body: '{"',
      },
    );
    await expectEnvelope(malformed, 'invalid_request');
  });

  it('envelope on every error', async () => {
    const { auth } = await viewer();
    await expectEnvelope(await query(auth, { limit: 0 }), 'invalid_request');
    await expectEnvelope(await query(auth, { cursor: 'x' }), 'invalid_cursor');
    await expectEnvelope(await query(null, { scope: 'mine' }), 'unauthenticated');
    await expectEnvelope(
      await query(auth, { bbox: { west: 0, south: 0, east: 13, north: 1 } }),
      'area_too_large',
    );
    await expectEnvelope(await query(auth, { state: 'QQ' }), 'invalid_request', {
      state: 'invalid_value',
    });
  });

  it('a point or a box needs a session', async () => {
    await expectEnvelope(await query(null, { near: near(LAT, LNG) }), 'unauthenticated');
    await expectEnvelope(
      await query({ kind: 'bearer', token: 'A'.repeat(43) }, { near: near(LAT, LNG) }),
      'unauthenticated',
    );
  });

  it('a visitor reads the public list (D-1088)', async () => {
    const world = await pointWorld();
    const response = await query(null, { scope: 'nation' });
    expect(response.status).toBe(200);
    const page = OfficeListPageSchema.parse(await response.json());
    expect(idsOf(page)).toContain(world.covered);
    await expectEnvelope(
      await query(null, { bbox: { west: 0, south: 0, east: 1, north: 1 } }),
      'unauthenticated',
    );
  });

  it('checks origin on cookie writes', async () => {
    await pointWorld();
    const { auth } = await viewer({}, 'cookie');
    const body = { near: near(LAT, LNG) };
    await expectEnvelope(await query(auth, body, { origin: null }), 'origin_rejected');
    await expectEnvelope(
      await query(auth, body, { origin: 'https://evil.example.test' }),
      'origin_rejected',
    );
    await expectEnvelope(await query(auth, body, { client: 'ios/1.4.0' }), 'origin_rejected');
    // The web origin and client header pass.
    expect((await query(auth, body)).status).toBe(200);
    const { auth: bearer } = await viewer();
    expect((await query(bearer, body, { origin: null })).status).toBe(200);
  });

  it('suspended accounts cannot write', async () => {
    const { auth } = await viewer({
      status: 'suspended',
      suspendedAt: NOW,
      suspendedReason: 'other',
    });
    await expectEnvelope(await query(auth, { near: near(LAT, LNG) }), 'account_suspended');
  });

  it('rate-limited', async () => {
    const { userId, auth } = await viewer();
    const windowStart = new Date(Math.floor(NOW.getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${userId}:explore:1m`,
      windowStart,
      count: EXPLORE_PER_MINUTE,
    });
    const response = await query(auth, { near: near(LAT, LNG) });
    await expectEnvelope(response, 'rate_limited');
    expect(response.headers.get('retry-after')).toBe('60');
  });

  it('pages with cursors', async () => {
    const district = await covering();
    const ids: string[] = [];
    for (let n = 0; n < 45; n += 1) {
      ids.push(await officeIn(district));
    }
    const { auth } = await viewer();
    const body = { near: near(LAT, LNG, 1) };
    const pages: string[][] = [];
    let cursor: string | null = null;
    let last: OfficeListPage | null = null;
    do {
      const page: OfficeListPage = await pageOf(auth, {
        ...body,
        ...(cursor === null ? {} : { cursor }),
      });
      pages.push(idsOf(page));
      cursor = page.nextCursor;
      last = page;
    } while (cursor !== null);
    expect(pages.map((page) => page.length)).toEqual([20, 20, 5]);
    expect(pages.flat()).toEqual(sorted(ids));
    expect(last.nextCursor).toBeNull();
    const first = await pageOf(auth, body);
    const tampered = `${first.nextCursor ?? ''}x`;
    await expectEnvelope(await query(auth, { ...body, cursor: tampered }), 'invalid_cursor');
  });

  it('no query per item', async () => {
    const district = await covering();
    for (let n = 0; n < 21; n += 1) {
      await officeIn(district);
    }
    const { auth } = await viewer();
    const body = { near: near(LAT, LNG, 1) };
    // The session's first request also marks it seen; measure the requests after it.
    await pageOf(auth, { ...body, limit: 1 });
    testApp.resetStatementCount();
    await pageOf(auth, { ...body, limit: 1 });
    const forOne = testApp.statementCount();
    testApp.resetStatementCount();
    expect((await pageOf(auth, { ...body, limit: 20 })).items).toHaveLength(20);
    expect(testApp.statementCount()).toBe(forOne);
  });

  it('near covers the point and the radius', async () => {
    const world = await pointWorld();
    const { auth } = await viewer();
    expect(sorted(idsOf(await pageOf(auth, { near: near(LAT, LNG, 25) })))).toEqual(
      sorted([world.covered, world.approximate, world.tenKm]),
    );
    expect(sorted(idsOf(await pageOf(auth, { near: near(LAT, LNG, 35) })))).toEqual(
      sorted([world.covered, world.approximate, world.tenKm, world.thirtyKm]),
    );
    // The point alone: the districts covering it, exact and approximate, whatever the radius.
    expect(sorted(idsOf(await pageOf(auth, { near: near(LAT, LNG, 1) })))).toEqual(
      sorted([world.covered, world.approximate]),
    );
  });

  it('a point in the ocean is empty', async () => {
    await pointWorld();
    const { auth } = await viewer();
    const page = await pageOf(auth, { near: near(-45.123456, -150.654321, 1) });
    expect(page).toEqual({ items: [], nextCursor: null, total: 0 });
  });

  it('bbox keeps label points inside', async () => {
    const inside = await officeIn(await labelled(41, 11));
    const onEdge = await officeIn(await labelled(41, 12));
    const onCorner = await officeIn(await labelled(40, 10));
    await officeIn(await labelled(41, 12.5));
    // The same point with latitude and longitude swapped lies outside.
    await officeIn(await labelled(11, 41));
    const { auth } = await viewer();
    const page = await pageOf(auth, { bbox: { west: 10, south: 40, east: 12, north: 42 } });
    expect(sorted(idsOf(page))).toEqual(sorted([inside, onEdge, onCorner]));
    expect(page.total).toBe(3);
  });

  it('a box across the antimeridian', async () => {
    const east = await officeIn(await labelled(52, 179.5));
    const west = await officeIn(await labelled(52, -179.5));
    await officeIn(await labelled(52, 170));
    await officeIn(await labelled(52, -170));
    const { auth } = await viewer();
    const page = await pageOf(auth, { bbox: { west: 178, south: 50, east: -178, north: 54 } });
    expect(sorted(idsOf(page))).toEqual(sorted([east, west]));
  });

  it('near across the antimeridian', async () => {
    const across = await officeIn(await labelled(52, -179.95));
    await officeIn(await labelled(52, -179.4));
    const { auth } = await viewer();
    const page = await pageOf(auth, { near: near(52, 179.95, 25) });
    expect(idsOf(page)).toEqual([across]);
  });

  it('a 13-degree-wide box is 422', async () => {
    await pointWorld();
    const { auth } = await viewer();
    // The session's first request also marks it seen; measure the requests after it.
    await pageOf(auth, { scope: 'nation', limit: 1 });
    testApp.resetStatementCount();
    await expectEnvelope(await query(auth, { near: near(91, LNG) }), 'invalid_request');
    const forInvalid = testApp.statementCount();
    testApp.resetStatementCount();
    await expectEnvelope(
      await query(auth, { bbox: { west: -100, south: 40, east: -87, north: 42 } }),
      'area_too_large',
    );
    expect(testApp.statementCount()).toBeLessThanOrEqual(forInvalid);
    // A box across the antimeridian that is 13 degrees wide, and a 9-degree-tall one.
    await expectEnvelope(
      await query(auth, { bbox: { west: 174, south: 40, east: -173, north: 42 } }),
      'area_too_large',
    );
    await expectEnvelope(
      await query(auth, { bbox: { west: 10, south: 40, east: 12, north: 49 } }),
      'area_too_large',
    );
    // 12 by 8 degrees is allowed.
    expect((await query(auth, { bbox: { west: 10, south: 40, east: 22, north: 48 } })).status).toBe(
      200,
    );
  });

  it('more than 5,000 offices is 422', async () => {
    const { db } = testApp.deps;
    const jurisdiction = await insertJurisdiction(db);
    const district = await insertDistrict(db, {
      jurisdictionId: jurisdiction.id,
      wkt: 'POLYGON((-40.000 30.000,-39.990 30.000,-39.990 30.010,-40.000 30.010,-40.000 30.000))',
    });
    const [type] = await db.execute<{ id: string }>(
      sql`select id from office_types order by id limit 1`,
      'objects',
    );
    if (type === undefined) {
      throw new Error('No office type.');
    }
    const place = {
      officeTypeId: type.id,
      jurisdictionId: jurisdiction.id,
      districtId: district.id,
      state: 'ZZ',
    };
    for (let start = 0; start < 5_000; start += BATCH) {
      await db.insert(offices).values(Array.from({ length: BATCH }, () => makeOffice(place)));
    }
    const { auth } = await viewer();
    const body = { near: near(LAT, LNG, 1) };
    expect((await pageOf(auth, body)).total).toBe(5_000);
    await db.insert(offices).values(makeOffice(place));
    await expectEnvelope(await query(auth, body), 'area_too_large');
  });

  it('near and bbox intersect', async () => {
    const world = await pointWorld();
    const { auth } = await viewer();
    // A box around the 10 km district's label point only.
    const box = { west: LNG - 0.05, south: LAT + 0.05, east: LNG + 0.05, north: LAT + 0.15 };
    expect(idsOf(await pageOf(auth, { near: near(LAT, LNG), bbox: box }))).toEqual([world.tenKm]);
    // near with a district: the district and the districts drawn through it, inside the near set.
    expect(
      sorted(
        idsOf(await pageOf(auth, { near: near(LAT, LNG), district: world.coveringDistrict.id })),
      ),
    ).toEqual(sorted([world.covered, world.approximate]));
    expect(
      idsOf(await pageOf(auth, { near: near(LAT, LNG, 1), district: world.tenKmDistrict.id })),
    ).toEqual([]);
  });

  it('near with scope mine keeps the viewer districts inside the near set', async () => {
    const world = await pointWorld();
    const { userId, auth } = await viewer();
    await setUserDistricts(testApp.deps.db, userId, [
      world.coveringDistrict.id,
      world.tenKmDistrict.id,
    ]);
    expect(idsOf(await pageOf(auth, { near: near(LAT, LNG, 1), scope: 'mine' }))).toEqual([
      world.covered,
    ]);
    // Without a scope, a point is the nation's, not the viewer's districts.
    expect(sorted(idsOf(await pageOf(auth, { near: near(LAT, LNG, 1) })))).toEqual(
      sorted([world.covered, world.approximate]),
    );
  });

  it('the total of a first page', async () => {
    const world = await pointWorld();
    const { auth } = await viewer();
    const first = await pageOf(auth, { near: near(LAT, LNG), limit: 1 });
    expect(first.total).toBe(3);
    expect(first.nextCursor).not.toBeNull();
    const second = await pageOf(auth, {
      near: near(LAT, LNG),
      limit: 1,
      cursor: first.nextCursor ?? '',
    });
    expect(second.total).toBeNull();
    const withDeadline = await pageOf(auth, { near: near(LAT, LNG), deadlineWithin: 30 });
    expect(withDeadline.total).toBeNull();
    expect(world.thirtyKm).not.toBe('');
  });

  it('the cursor works on page two', async () => {
    const world = await pointWorld();
    const { auth } = await viewer();
    const body = { near: near(LAT, LNG), limit: 2 };
    const first = await pageOf(auth, body);
    const second = await pageOf(auth, { ...body, cursor: first.nextCursor ?? '' });
    expect(first.items).toHaveLength(2);
    expect(second.items).toHaveLength(1);
    expect(second.nextCursor).toBeNull();
    expect(sorted([...idsOf(first), ...idsOf(second)])).toEqual(
      sorted([world.covered, world.approximate, world.tenKm]),
    );
    // Single-issue mode with no scores: the order is by id.
    expect([...idsOf(first), ...idsOf(second)]).toEqual(
      sorted([world.covered, world.approximate, world.tenKm]),
    );
  });

  it('a marked latitude is logged nowhere', async () => {
    await pointWorld();
    const { auth } = await viewer();
    const body = { near: near(LAT, LNG) };
    expect((await query(auth, body)).status).toBe(200);
    const texts = [LAT.toFixed(6), LNG.toFixed(6), String(LAT), String(LNG)];
    const jobs = await testApp.deps.db.execute<{ text: string }>(
      sql`select coalesce(string_agg(data::text, ''), '') as text from pgboss.job`,
      'objects',
    );
    const events = await testApp.deps.db.execute<{ text: string }>(
      sql`select coalesce(string_agg(t::text, ''), '') as text from app_events t`,
      'objects',
    );
    expect(testApp.logs.length).toBeGreaterThan(0);
    for (const text of texts) {
      for (const line of testApp.logs) {
        expect(line.raw).not.toContain(text);
      }
      expect(jobs[0]?.text ?? '').not.toContain(text);
      expect(events[0]?.text ?? '').not.toContain(text);
    }
    const requestLine = testApp.logs.find((line) => line.parsed['event'] === 'request.done');
    expect(requestLine?.parsed['route']).toBe('/v1/offices/query');
  });

  it('the body limit', async () => {
    const { auth } = await viewer();
    const base = JSON.stringify({ scope: 'nation' });
    const pad = 'x'.repeat(BODY_LIMIT_BYTES + 1 - base.length - ',"pad":""'.length);
    const body = { scope: 'nation', pad };
    expect(Buffer.byteLength(JSON.stringify(body))).toBe(BODY_LIMIT_BYTES + 1);
    await expectEnvelope(await query(auth, body), 'payload_too_large');
    // One byte less is admitted, and the unknown key is dropped.
    const fits = { scope: 'nation', pad: pad.slice(1) };
    expect(Buffer.byteLength(JSON.stringify(fits))).toBe(BODY_LIMIT_BYTES);
    expect((await query(auth, fits)).status).toBe(200);
  });

  it('no-store', async () => {
    await pointWorld();
    const { auth } = await viewer();
    const response = await query(auth, { near: near(LAT, LNG) });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
  });
});
