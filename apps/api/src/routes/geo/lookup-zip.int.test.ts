import {
  insertDistrict,
  insertDistrictFallback,
  insertJurisdiction,
  insertOffice,
  insertZipCentroid,
} from '@citizenrun/db/testing';
import { ERROR_CODES, ErrorEnvelopeSchema, ZipPlaceSchema } from '@citizenrun/shared';
import type { ErrorCode, ZipPlace } from '@citizenrun/shared';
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
  it('answers the place, the districts, the box and the exact offices', async () => {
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
      officeCount: 1,
      precision: 'approx',
    });
    expect(place.bbox).not.toBeNull();
    expect(place.districts.map((row) => [row.district.id, row.approximate])).toEqual([
      [district.id, false],
      [special.districtId, true],
    ]);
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
