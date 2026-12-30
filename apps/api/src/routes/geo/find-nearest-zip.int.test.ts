import { insertZipCentroid } from '@citizenrun/db/testing';
import { NearestZipSchema } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { findTextInTables } from '../../testing/find-in-tables.ts';
import type { TestAuth, TestResponse } from '../../testing/request.ts';

// POST /v1/geo/near, on factory rows of the fixture state ZZ.

const PATH = '/v1/geo/near';
const NEAR = '00034';
const FAR = '00035';

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  await insertZipCentroid(testApp.deps.db, { zip: NEAR, lat: 30.005, lng: -39.995 });
  await insertZipCentroid(testApp.deps.db, { zip: FAR, lat: 30.305, lng: -39.995 });
});

function near(body: unknown, auth: TestAuth | null = null): Promise<TestResponse> {
  return testApp.request.post(PATH, { auth, body, ip: '203.0.113.7' });
}

async function zipNear(lat: number, lng: number): Promise<string | null> {
  const response = await near({ lat, lng });
  const text = await response.text();
  expect(response.status, text).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  return NearestZipSchema.parse(JSON.parse(text)).zip;
}

describe('POST /v1/geo/near', () => {
  it('answers a visitor with the ZIP code whose centre is nearest', async () => {
    expect(await zipNear(30.01, -39.99)).toBe(NEAR);
    expect(await zipNear(30.3, -39.99)).toBe(FAR);
  });

  it('answers null where no ZIP code is near', async () => {
    expect(await zipNear(45, -39.99)).toBeNull();
  });

  it('refuses a body with no position, one off the globe and a session that ended', async () => {
    for (const body of [{}, { lat: 30.01 }, { lat: 91, lng: 0 }, { lat: 0, lng: 181 }]) {
      expect((await near(body)).status).toBe(400);
    }
    const ended: TestAuth = { kind: 'bearer', token: 'A'.repeat(43) };
    expect((await near({ lat: 30.01, lng: -39.99 }, ended)).status).toBe(401);
  });

  it('the position reaches no log line, no table and no answer', async () => {
    const at = { lat: 30.017654, lng: -39.987654 };
    const good = await near(at);
    expect(good.status).toBe(200);
    const refused = await near({ ...at, lng: -239.987654 });
    expect(refused.status).toBe(400);
    // A query that fails carries its parameters in the error it throws.
    const { db } = testApp.deps;
    const execute = db.execute.bind(db) as (...args: unknown[]) => unknown;
    const failing = vi
      .spyOn(db, 'execute')
      .mockImplementation(((query: SQL, ...rest: unknown[]) =>
        execute(
          sql`${query} union all select ${at.lat}::uuid::text`,
          ...rest,
        )) as typeof db.execute);
    const failed = await near(at);
    failing.mockRestore();
    expect(failed.status).toBe(500);
    const answers = await Promise.all([good.text(), refused.text(), failed.text()]);
    const lines = testApp.logs.map((line) => JSON.stringify(line.parsed));
    expect(lines.length).toBeGreaterThan(0);
    for (const text of [...answers, ...lines]) {
      expect(text).not.toMatch(/30\.0[12]|39\.9[89]/);
    }
    expect(await findTextInTables(db, '30.017654')).toEqual([]);
  });
});
