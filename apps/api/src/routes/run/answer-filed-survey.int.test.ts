import { insertRateCounter, insertUser } from '@citizenrun/db/testing';
import { ERROR_CODES, ErrorEnvelopeSchema } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-RUN-06: TEST-api for POST /v1/surveys/filed-using-app, the anonymous monthly tally
// (INV-21).
const PATH = '/v1/surveys/filed-using-app';
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const DAY_MS = 24 * 60 * MINUTE_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// survey: 3 a day per user.
const SURVEY_PER_DAY = 3;

type Envelope = { error: { code: string; message: string; fields: Record<string, string> } };

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

function answer(options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.post(PATH, { body: { answer: 'yes' }, ...options });
}

async function expectEnvelope(response: TestResponse, code: ErrorCode): Promise<Envelope> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const body = JSON.parse(await response.text()) as Envelope; // checked against the schema below
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body.error.code).toBe(code);
  expect(body.error.message).toBe(ERROR_CODES[code].message);
  return body;
}

async function member(
  overrides: Parameters<typeof insertUser>[1] = {},
  kind: 'bearer' | 'cookie' = 'bearer',
  session: Parameters<typeof signIn>[3] = {},
): Promise<{ userId: string; auth: TestAuth }> {
  const user = await insertUser(testApp.deps.db, overrides);
  return { userId: user.id, auth: await signIn(testApp.deps.db, user, kind, session) };
}

type CountRow = { month: string; answer: string; n: number };

async function tallies(): Promise<CountRow[]> {
  return testApp.deps.db.execute<CountRow>(
    sql`select month::text as month, answer, n from survey_counts
        where question = 'filed_using_app'
        order by month, answer`,
    'objects',
  );
}

/** Live rows of every table in the public schema, by table name. */
async function rowCounts(): Promise<Map<string, number>> {
  const tables = await testApp.deps.db.execute<{ name: string }>(
    sql`select tablename as name from pg_tables where schemaname = 'public' order by tablename`,
    'objects',
  );
  const counts = new Map<string, number>();
  for (const { name } of tables) {
    const [row] = await testApp.deps.db.execute<{ n: number }>(
      sql`select count(*)::int as n from ${sql.identifier(name)}`,
      'objects',
    );
    counts.set(name, row?.n ?? 0);
  }
  return counts;
}

describe('POST /v1/surveys/filed-using-app', () => {
  it('ok', async () => {
    const { auth } = await member();
    const response = await answer({ auth });
    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    expect((await tallies()).map((row) => [row.answer, row.n])).toEqual([['yes', 1]]);
  });

  it('logged out gets 401', async () => {
    await expectEnvelope(await answer(), 'unauthenticated');
    expect(await tallies()).toEqual([]);
  });

  it('rejects invalid input', async () => {
    const { auth } = await member();
    for (const body of [{}, { answer: 7 }, { answer: '' }]) {
      const envelope = await expectEnvelope(await answer({ auth, body }), 'invalid_request');
      expect(Object.keys(envelope.error.fields)).toEqual(['answer']);
    }
    expect(await tallies()).toEqual([]);
  });

  it('an unknown answer gets 400', async () => {
    const { auth } = await member();
    const envelope = await expectEnvelope(
      await answer({ auth, body: { answer: 'maybe' } }),
      'invalid_request',
    );
    expect(envelope.error.fields).toEqual({ answer: 'invalid_value' });
    expect(await tallies()).toEqual([]);
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await answer(), 'unauthenticated');
    const { auth } = await member();
    await expectEnvelope(await answer({ auth, body: { answer: 'maybe' } }), 'invalid_request');
    await expectEnvelope(await answer({ auth, client: null }), 'client_header_required');
  });

  it('requires a session', async () => {
    await expectEnvelope(await answer(), 'unauthenticated');
  });

  it('checks origin on cookie writes', async () => {
    const { auth } = await member({}, 'cookie');
    await expectEnvelope(await answer({ auth, origin: null }), 'origin_rejected');
    await expectEnvelope(
      await answer({ auth, origin: 'https://evil.example.test' }),
      'origin_rejected',
    );
    expect(await tallies()).toEqual([]);
    expect((await answer({ auth })).status).toBe(204);
  });

  it('suspended accounts cannot write', async () => {
    const { auth } = await member({
      status: 'suspended',
      suspendedAt: testApp.deps.clock.now(),
      suspendedReason: 'other',
    });
    await expectEnvelope(await answer({ auth }), 'account_suspended');
    expect(await tallies()).toEqual([]);
  });

  it('two answers raise n by two', async () => {
    const first = await member();
    const second = await member();
    expect((await answer({ auth: first.auth })).status).toBe(204);
    expect((await answer({ auth: second.auth })).status).toBe(204);
    expect((await answer({ auth: second.auth, body: { answer: 'no' } })).status).toBe(204);
    expect((await tallies()).map((row) => [row.answer, row.n])).toEqual([
      ['no', 1],
      ['yes', 2],
    ]);
  });

  it('an answer leaves no row with a user id', async () => {
    const { userId, auth } = await member();
    const before = await rowCounts();
    expect((await answer({ auth })).status).toBe(204);
    const after = await rowCounts();
    const changed = [...after.keys()].filter((name) => after.get(name) !== before.get(name));
    expect(changed.sort()).toEqual(['rate_limits', 'survey_counts']);
    const keys = await testApp.deps.db.execute<{ key: string }>(
      sql`select key from rate_limits where key like ${`u:${userId}:%`}`,
      'objects',
    );
    expect(keys.map((row) => row.key)).toEqual([`u:${userId}:survey:1d`]);
    // The tally row holds no user id, and the log holds no answer.
    const stored = await testApp.deps.db.execute(sql`select * from survey_counts`, 'objects');
    expect(JSON.stringify(stored)).not.toContain(userId);
    const logged = testApp.logs.map((line) => line.raw).join('\n');
    expect(logged).not.toContain('"answer"');
    expect(logged).not.toMatch(/filed_using_app.*yes|yes.*filed_using_app/);
  });

  it('the fourth answer in a day gets 429 rate_limited', async () => {
    const { auth } = await member();
    for (let call = 0; call < SURVEY_PER_DAY; call += 1) {
      expect((await answer({ auth })).status).toBe(204);
    }
    const refused = await answer({ auth });
    await expectEnvelope(refused, 'rate_limited');
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0);
    expect((await tallies()).map((row) => row.n)).toEqual([SURVEY_PER_DAY]);
  });

  it('rate-limited', async () => {
    const { userId, auth } = await member();
    const now = testApp.deps.clock.now();
    const windowStart = new Date(Math.floor(now.getTime() / DAY_MS) * DAY_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${userId}:survey:1d`,
      windowStart,
      count: SURVEY_PER_DAY,
    });
    const response = await answer({ auth });
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + DAY_MS - now.getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
  });

  it('a month boundary starts a new row', async () => {
    // Sessions that are valid at the fixed times below.
    const session = {
      authenticatedAt: new Date('2027-04-30T00:00:00Z'),
      expiresAt: new Date('2027-06-01T00:00:00Z'),
    };
    const first = await member({}, 'bearer', session);
    const second = await member({}, 'bearer', session);
    testApp.deps.clock.set(new Date('2027-04-30T23:59:59Z'));
    expect((await answer({ auth: first.auth })).status).toBe(204);
    testApp.deps.clock.set(new Date('2027-05-01T00:00:00Z'));
    expect((await answer({ auth: second.auth })).status).toBe(204);
    expect(await tallies()).toEqual([
      { month: '2027-04-01', answer: 'yes', n: 1 },
      { month: '2027-05-01', answer: 'yes', n: 1 },
    ]);
  });
});
