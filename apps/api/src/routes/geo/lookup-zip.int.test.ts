import {
  insertDistrict,
  insertDistrictFallback,
  insertJurisdiction,
  insertOffice,
  insertZipCentroid,
  insertZipDistricts,
} from '@citizenrun/db/testing';
import { ERROR_CODES, ErrorEnvelopeSchema, ZipPlaceSchema } from '@citizenrun/shared';
import type { ErrorCode, ZipPlace } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { findTextInTables } from '../../testing/find-in-tables.ts';
import type { TestAuth, TestResponse } from '../../testing/request.ts';

// E-GEO-02 POST /v1/geo/zip, on factory rows of the fixture state ZZ.

const PATH = '/v1/geo/zip';
const ZIP = '00034';
const SQUARE =
  'POLYGON((-40.000 30.000,-39.990 30.000,-39.990 30.010,-40.000 30.010,-40.000 30.000))';
const MINUTE_MS = 60_000;
// geo.zip's logged-out rule: 60 a minute per address, held in memory at half per replica (D-240).
const PER_REPLICA = 30;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  await insertZipCentroid(testApp.deps.db, { zip: ZIP });
});

function lookup(body: unknown, auth: TestAuth | null = null): Promise<TestResponse> {
  return testApp.request.post(PATH, { auth, body, ip: '203.0.113.7' });
}

async function placeOf(zip: string): Promise<ZipPlace> {
  const response = await lookup({ zip });
  const text = await response.text();
  expect(response.status, text).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(text).not.toContain(zip);
  return ZipPlaceSchema.parse(JSON.parse(text));
}

async function expectEnvelope(
  response: TestResponse,
  code: ErrorCode,
  fields?: Record<string, string>,
): Promise<void> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  const body: unknown = await response.json();
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body).toMatchObject({ error: { code, ...(fields === undefined ? {} : { fields }) } });
}

describe('POST /v1/geo/zip', () => {
  it('answers the place, the box and the districts at the centre, none of them certain', async () => {
    const { db } = testApp.deps;
    const city = await insertJurisdiction(db, { name: 'Fixture City', kind: 'city' });
    const district = await insertDistrict(db, {
      jurisdictionId: city.id,
      level: 'local',
      wkt: SQUARE,
    });
    const special = await insertDistrictFallback(db, { viaDistrictId: district.id });
    await insertOffice(db, { districtId: district.id });
    await insertOffice(db, { districtId: special.districtId });
    const place = await placeOf(ZIP);
    expect(place).toMatchObject({
      state: 'ZZ',
      placeName: 'Fixture City',
      officeCount: 0,
      precision: 'approx',
    });
    expect(place.bbox).not.toBeNull();
    expect(place.districts.map((row) => [row.district.id, row.approximate])).toEqual([
      [district.id, true],
      [special.districtId, true],
    ]);
  });

  it('of a measured ZIP code the districts that hold it whole are certain, the largest part first', async () => {
    const { db } = testApp.deps;
    const at = async (
      name: string,
      sourceKey: string,
      level: 'local' | 'state',
      wkt: string,
    ): Promise<string> => {
      const place = await insertJurisdiction(db, { name, kind: 'city' });
      return (await insertDistrict(db, { jurisdictionId: place.id, name, sourceKey, level, wkt }))
        .id;
    };
    const away =
      'POLYGON((-39.990 30.000,-39.980 30.000,-39.980 30.010,-39.990 30.010,-39.990 30.000))';
    const schools = await at('Fixture Schools', 'tiger:unsd:9900001', 'local', SQUARE);
    const town = await at('Fixture Town', 'tiger:place:9900002', 'local', away);
    const village = await at('Fixture Village', 'tiger:place:9900003', 'local', away);
    const house = await at('Fixture House District', 'tiger:sldl:99001', 'state', SQUARE);
    const old = await at('Fixture Senate District', 'tiger:sldu:99001', 'state', SQUARE);
    await insertOffice(db, { districtId: house });
    await insertOffice(db, { districtId: town });
    await insertZipDistricts(db, ZIP, [
      { districtId: village, share: 0.02 },
      { districtId: town, share: 0.43 },
      { districtId: schools, share: 0.53 },
      { districtId: house, share: 0.9995 },
      { districtId: old, share: 1 },
    ]);
    // The Senate district has a newer outline than its share was worked out for.
    await db.execute(sql`update districts set geom_hash = repeat('a', 64) where id = ${old}::uuid`);
    const place = await placeOf(ZIP);
    expect(place.districts.map((row) => [row.district.id, row.approximate])).toEqual([
      [house, false],
      [schools, true],
      [town, true],
      [village, true],
      [old, true],
    ]);
    // A town names the place before a school district, and the one with the larger part before the other.
    expect(place).toMatchObject({ placeName: 'Fixture Town', officeCount: 1 });
  });

  it('a centre inside no district answers its state and no district', async () => {
    expect(await placeOf(ZIP)).toEqual({
      state: 'ZZ',
      placeName: null,
      districts: [],
      bbox: null,
      officeCount: 0,
      precision: 'approx',
    });
  });

  it('rejects invalid input', async () => {
    await expectEnvelope(await lookup({}), 'invalid_request', { zip: 'required' });
    await expectEnvelope(await lookup({ zip: '3 Fixture Way' }), 'invalid_request', {
      zip: 'invalid_format',
    });
    await expectEnvelope(await lookup({ zip: '00099' }), 'invalid_request', {
      zip: 'invalid_value',
    });
    await expectEnvelope(
      await lookup({ zip: ZIP }, { kind: 'bearer', token: 'A'.repeat(43) }),
      'unauthenticated',
    );
  });

  it('is limited per address', async () => {
    const now = testApp.deps.clock.now().getTime();
    testApp.deps.clock.set(new Date(Math.ceil(now / MINUTE_MS) * MINUTE_MS + 1_000));
    for (let n = 0; n < PER_REPLICA; n += 1) {
      expect((await lookup({ zip: ZIP })).status).toBe(200);
    }
    const refused = await lookup({ zip: ZIP });
    await expectEnvelope(refused, 'rate_limited');
    expect(refused.headers.get('retry-after')).toBe('59');
  });

  it('the ZIP code reaches no log line and no table', async () => {
    const { db } = testApp.deps;
    const before = await findTextInTables(db, ZIP);
    await placeOf(ZIP);
    expect(await findTextInTables(db, ZIP)).toEqual(before);
    for (const line of testApp.logs) {
      expect(JSON.stringify(line.parsed)).not.toContain(ZIP);
    }
  });
});
