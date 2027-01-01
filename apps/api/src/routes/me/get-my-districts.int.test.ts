import { insertRateCounter, insertUser, setUserDistricts } from '@citizenrun/db/testing';
import {
  ERROR_CODES,
  ErrorEnvelopeSchema,
  GetMyDistrictsResponseSchema,
  LocationResultSchema,
} from '@citizenrun/shared';
import type { ErrorCode, GetMyDistrictsResponse } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { sessionIdOf, signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { fakeCensusGeocoder } from '../../testing/fakes/geocoder.ts';
import {
  DEFAULT_FIXTURE_POINT,
  fixtureCensusTable,
  insertLocationFixture,
  locationBody,
} from '../../testing/location.ts';
import type { LocationFixture } from '../../testing/location.ts';
import type { TestAuth, TestResponse } from '../../testing/request.ts';

// E-ME-18 GET /v1/me/districts, on the location fixture of the fixture state ZZ.

const PATH = '/v1/me/districts';
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ME_READ_PER_MINUTE = 120;

let testApp: TestApp;
let fixture: LocationFixture;

beforeEach(async () => {
  testApp = await createTestApp();
  // Five seconds into a minute, so no case crosses a minute window by accident.
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(
    new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS + 5 * SECOND_MS),
  );
  fixture = await insertLocationFixture(testApp.deps.db, testApp.deps.clock.now());
  fakeCensusGeocoder(testApp.fakes.outbound, fixtureCensusTable());
});

async function viewer(
  districtIds?: readonly string[],
): Promise<{ userId: string; auth: TestAuth }> {
  const user = await insertUser(testApp.deps.db);
  if (districtIds !== undefined) {
    await setUserDistricts(testApp.deps.db, user.id, districtIds);
  }
  return { userId: user.id, auth: await signIn(testApp.deps.db, user, 'bearer') };
}

function get(auth: TestAuth | null): Promise<TestResponse> {
  return testApp.request.get(PATH, { auth });
}

async function districtsOf(auth: TestAuth): Promise<GetMyDistrictsResponse> {
  const response = await get(auth);
  const text = await response.text();
  expect(response.status, text).toBe(200);
  return GetMyDistrictsResponseSchema.parse(JSON.parse(text));
}

async function expectEnvelope(response: TestResponse, code: ErrorCode): Promise<void> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const body: unknown = await response.json();
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body).toMatchObject({ error: { code, message: ERROR_CODES[code].message } });
}

type Stored = {
  outlineSvg: string | null;
  outlineBbox: number[] | null;
  x: number | null;
  y: number | null;
};

/** The stored outline and label point of a district. */
async function stored(districtId: string): Promise<Stored> {
  const [row] = await testApp.deps.db.execute<Stored>(
    sql`select outline_svg as "outlineSvg", outline_bbox as "outlineBbox",
               st_x(label_point) as x, st_y(label_point) as y
        from districts where id = ${districtId}::uuid`,
    'objects',
  );
  if (row === undefined) {
    throw new Error('The district is missing.');
  }
  return row;
}

function round6(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

describe('GET /v1/me/districts', () => {
  it('ok', async () => {
    const { auth } = await viewer([fixture.countyA.id]);
    const body = await districtsOf(auth);
    expect(body.districts.map((item) => item.district.id)).toEqual([fixture.countyA.id]);
    expect(body.districts[0]).toMatchObject({
      district: { id: fixture.countyA.id, name: 'Fixture County A', level: 'county' },
      approximate: false,
    });
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await get(null), 'unauthenticated');
    const { auth } = await viewer();
    await expectEnvelope(
      await testApp.request.get(PATH, { auth, client: null }),
      'client_header_required',
    );
  });

  it('requires a session', async () => {
    await expectEnvelope(await get(null), 'unauthenticated');
    await expectEnvelope(await get({ kind: 'bearer', token: 'A'.repeat(43) }), 'unauthenticated');
  });

  it('logged out is 401', async () => {
    await expectEnvelope(await get(null), 'unauthenticated');
  });

  it('rate-limited', async () => {
    const { userId, auth } = await viewer();
    const now = testApp.deps.clock.now();
    const windowStart = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${userId}:me_read_${await sessionIdOf(testApp.deps.db, auth)}:1m`,
      windowStart,
      count: ME_READ_PER_MINUTE,
    });
    const response = await get(auth);
    await expectEnvelope(response, 'rate_limited');
    expect(response.headers.get('retry-after')).toBe('55');
  });

  it('exact first, with outline and label point', async () => {
    // Set out of order: the answer puts the two exact districts first.
    const { auth } = await viewer([fixture.special.id, fixture.countyA.id, fixture.city.id]);
    const body = await districtsOf(auth);
    // Exact first; among them local before county.
    expect(body.districts.map((item) => item.district.id)).toEqual([
      fixture.city.id,
      fixture.countyA.id,
      fixture.special.id,
    ]);
    expect(body.districts.map((item) => item.approximate)).toEqual([false, false, true]);
    for (const item of body.districts) {
      const row = await stored(item.district.id);
      expect(item.outline).toEqual(
        row.outlineSvg === null || row.outlineBbox === null
          ? null
          : { svg: row.outlineSvg, bbox: row.outlineBbox },
      );
      expect(item.labelPoint).toEqual(
        row.x === null || row.y === null ? null : [round6(row.x), round6(row.y)],
      );
    }
    // The exact districts carry an outline and a label point near the fixture point.
    for (const item of body.districts.slice(0, 2)) {
      expect(item.outline?.svg).toBe('M0 0L10 0L10 10L0 10Z');
      expect(item.outline?.bbox).toHaveLength(4);
      const [lng, lat] = item.labelPoint ?? [0, 0];
      expect(Math.abs(lng - DEFAULT_FIXTURE_POINT.lng)).toBeLessThan(0.1);
      expect(Math.abs(lat - DEFAULT_FIXTURE_POINT.lat)).toBeLessThan(0.1);
    }
  });

  it('no districts is an empty list', async () => {
    const { auth } = await viewer();
    expect(await districtsOf(auth)).toEqual({ districts: [] });
  });

  it('retired districts are left out', async () => {
    const { auth } = await viewer([fixture.countyA.id, fixture.countyB.id]);
    await testApp.deps.db.execute(
      sql`update districts set retired_at = now() where id = ${fixture.countyB.id}::uuid`,
    );
    const body = await districtsOf(auth);
    expect(body.districts.map((item) => item.district.id)).toEqual([fixture.countyA.id]);
  });

  it("another user's districts never appear", async () => {
    await viewer([fixture.countyB.id, fixture.special.id]);
    const { auth } = await viewer([fixture.city.id]);
    const response = await get(auth);
    const text = await response.text();
    expect(response.status).toBe(200);
    expect(text).not.toContain(fixture.countyB.id);
    expect(text).not.toContain(fixture.special.id);
    expect(GetMyDistrictsResponseSchema.parse(JSON.parse(text)).districts).toHaveLength(1);
  });

  it('the same districts as the location step', async () => {
    const { auth } = await viewer();
    const response = await testApp.request.put('/v1/me/location', {
      auth,
      body: locationBody(DEFAULT_FIXTURE_POINT.lat, DEFAULT_FIXTURE_POINT.lng),
    });
    expect(response.status).toBe(200);
    const result = LocationResultSchema.parse(await response.json());
    expect(result.districts.length).toBeGreaterThan(1);
    expect(result.districts.some((item) => item.approximate)).toBe(true);
    expect(await districtsOf(auth)).toEqual({ districts: result.districts });
  });

  it('no-store', async () => {
    const { auth } = await viewer([fixture.countyA.id]);
    const response = await get(auth);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('nothing logged', async () => {
    const { auth } = await viewer([fixture.countyA.id, fixture.special.id]);
    await districtsOf(auth);
    expect(testApp.logs.length).toBeGreaterThan(0);
    for (const line of testApp.logs) {
      expect(line.raw).not.toContain(fixture.countyA.id);
      expect(line.raw).not.toContain(fixture.special.id);
      expect(line.raw).not.toContain(fixture.countyA.sourceKey);
    }
  });
});
