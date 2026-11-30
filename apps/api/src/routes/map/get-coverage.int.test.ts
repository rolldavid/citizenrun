import { insertJurisdiction, insertOffice, insertUser } from '@citizenrun/db/testing';
import { CoverageSchema, ERROR_CODES, ErrorEnvelopeSchema } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-TILE-06: TEST-api-TILE for GET /v1/coverage.
const PATH = '/v1/coverage';
const MINUTE_MS = 60_000;
const SECOND_MS = 1000;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// map_static allows 300 a minute per address, held in memory at half per replica (D-240).
const PER_REPLICA_LIMIT = 150;
const CACHE_CONTROL = 'public, max-age=300, s-maxage=300';

type Envelope = { error: { code: string; message: string; fields: Record<string, string> } };

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  // Early in a minute, so a burst of requests shares one window.
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(new Date(Math.ceil(now.getTime() / MINUTE_MS) * MINUTE_MS + 5_000));
});

function coverage(options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.get(PATH, options);
}

async function body(response: TestResponse): Promise<unknown> {
  expect(response.status).toBe(200);
  return response.json();
}

async function officeIn(state: string, retired = false): Promise<void> {
  const db = testApp.deps.db;
  const jurisdiction = await insertJurisdiction(db, { state, name: `Fixture County ${state}` });
  await insertOffice(db, {
    jurisdictionId: jurisdiction.id,
    ...(retired ? { retiredAt: testApp.deps.clock.now() } : {}),
  });
}

async function expectEnvelope(response: TestResponse, code: ErrorCode): Promise<Envelope> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  const parsed = JSON.parse(await response.text()) as Envelope; // checked against the schema below
  expect(ErrorEnvelopeSchema.safeParse(parsed).success).toBe(true);
  expect(parsed.error.code).toBe(code);
  expect(parsed.error.message).toBe(ERROR_CODES[code].message);
  return parsed;
}

describe('GET /v1/coverage', () => {
  it('ok', async () => {
    await officeIn('NC');
    await officeIn('WA');
    await officeIn('WA');
    const raw = await body(await coverage());
    expect(raw).toEqual({ states: ['NC', 'WA'], areas: ['lower48'] });
    expect(CoverageSchema.parse(raw)).toEqual(raw);
  });

  it('answers empty lists when nothing is covered', async () => {
    expect(await body(await coverage())).toEqual({ states: [], areas: [] });
  });

  it('logged out', async () => {
    const response = await coverage({ auth: null });
    expect(response.status).toBe(200);
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  it('no session is read', async () => {
    await officeIn('NC');
    const loggedOut = await body(await coverage());
    const invalid = await coverage({ auth: { kind: 'bearer', token: 'A'.repeat(43) } });
    expect(await body(invalid)).toEqual(loggedOut);
    expect(invalid.headers.get('set-cookie')).toBeNull();
    const user = await insertUser(testApp.deps.db);
    const bearer = await signIn(testApp.deps.db, user, 'bearer');
    expect(await body(await coverage({ auth: bearer }))).toEqual(loggedOut);
  });

  it('a territory joins with its first office', async () => {
    await officeIn('NC');
    expect(await body(await coverage())).toEqual({ states: ['NC'], areas: ['lower48'] });
    await officeIn('PR');
    testApp.deps.clock.advance(301 * SECOND_MS);
    expect(await body(await coverage())).toEqual({
      states: ['NC', 'PR'],
      areas: ['lower48', 'puerto_rico'],
    });
  });

  it('Alaska', async () => {
    await officeIn('WA');
    await officeIn('AK');
    expect(await body(await coverage())).toEqual({
      states: ['AK', 'WA'],
      areas: ['lower48', 'alaska'],
    });
  });

  it('retired offices do not count', async () => {
    await officeIn('NC');
    await officeIn('HI', true);
    expect(await body(await coverage())).toEqual({ states: ['NC'], areas: ['lower48'] });
  });

  it('a state with no rules row is not covered', async () => {
    await officeIn('NC');
    // XX is no state of state_rules.
    await officeIn('XX');
    expect(await body(await coverage())).toEqual({ states: ['NC'], areas: ['lower48'] });
  });

  it('cached for 300 seconds', async () => {
    await officeIn('NC');
    expect(await body(await coverage())).toEqual({ states: ['NC'], areas: ['lower48'] });
    await officeIn('PR');
    testApp.deps.clock.advance(299 * SECOND_MS);
    expect(await body(await coverage())).toEqual({ states: ['NC'], areas: ['lower48'] });
    testApp.deps.clock.advance(2 * SECOND_MS);
    expect(await body(await coverage())).toEqual({
      states: ['NC', 'PR'],
      areas: ['lower48', 'puerto_rico'],
    });
  });

  it('cache header', async () => {
    expect((await coverage()).headers.get('cache-control')).toBe(CACHE_CONTROL);
    const ip = '203.0.113.60';
    let refused: TestResponse | null = null;
    for (let n = 0; n <= PER_REPLICA_LIMIT; n += 1) {
      refused = await coverage({ ip });
    }
    expect(refused?.status).toBe(429);
    expect(refused?.headers.get('cache-control')).toBe('no-store');
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await coverage({ client: null }), 'client_header_required');
    await expectEnvelope(await coverage({ client: 'ios/0.0.1' }), 'upgrade_required');
    const ip = '203.0.113.61';
    let refused: TestResponse | null = null;
    for (let n = 0; n <= PER_REPLICA_LIMIT; n += 1) {
      refused = await coverage({ ip });
    }
    if (refused === null) {
      throw new Error('No request was sent.');
    }
    const envelope = await expectEnvelope(refused, 'rate_limited');
    expect(envelope.error.fields).toEqual({});
  });

  it('rate-limited', async () => {
    const ip = '203.0.113.62';
    for (let n = 1; n <= PER_REPLICA_LIMIT; n += 1) {
      const allowed = await coverage({ ip });
      expect(allowed.status, `request ${String(n)}`).toBe(200);
    }
    const refused = await coverage({ ip });
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(Number(refused.headers.get('retry-after'))).toBeLessThanOrEqual(60);
    // Another address is not limited.
    expect((await coverage({ ip: '203.0.113.63' })).status).toBe(200);
  });
});
