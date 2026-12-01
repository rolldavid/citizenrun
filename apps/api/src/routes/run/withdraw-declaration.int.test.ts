import { declarations } from '@citizenrun/db';
import { insertDeclaration, insertRateCounter, insertUser } from '@citizenrun/db/testing';
import { DeclarationViewPageSchema, ERROR_CODES, ErrorEnvelopeSchema } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-RUN-05: TEST-api-RUN for DELETE /v1/declarations/:id. The row is kept (PC-53).
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const DAY_MS = 24 * 60 * MINUTE_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UNKNOWN_ID = '00000000-0000-7000-8000-00000000ffff';
// run_write: 30 a minute per user.
const RUN_WRITES_PER_MINUTE = 30;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(
    new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS + 5 * SECOND_MS),
  );
});

function now(): Date {
  return testApp.deps.clock.now();
}

/** A user, signed in by bearer unless told otherwise, with an open declaration. */
async function owned(
  overrides: Parameters<typeof insertUser>[1] = {},
  kind: 'bearer' | 'cookie' = 'bearer',
) {
  const user = await insertUser(testApp.deps.db, overrides);
  const auth = await signIn(testApp.deps.db, user, kind);
  const row = await insertDeclaration(testApp.deps.db, { userId: user.id });
  return { userId: user.id, auth, row };
}

function withdraw(id: string, options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.delete(`/v1/declarations/${id}`, options);
}

async function expectEnvelope(response: TestResponse, code: ErrorCode) {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const body = ErrorEnvelopeSchema.strict().parse(await response.json());
  expect(body.error.code).toBe(code);
  expect(body.error.message).toBe(ERROR_CODES[code].message);
  return body;
}

async function expectNoContent(response: TestResponse): Promise<void> {
  expect(response.status).toBe(204);
  expect(await response.text()).toBe('');
}

async function stored(id: string) {
  const [row] = await testApp.deps.db.select().from(declarations).where(eq(declarations.id, id));
  if (row === undefined) {
    throw new Error('The declaration is gone.');
  }
  return row;
}

async function openIds(auth: TestAuth, status?: string): Promise<string[]> {
  const response = await testApp.request.get('/v1/me/declarations', {
    auth,
    query: status === undefined ? {} : { status },
  });
  expect(response.status).toBe(200);
  return DeclarationViewPageSchema.parse(await response.json()).items.map((item) => item.id);
}

describe('DELETE /v1/declarations/:id', () => {
  it('ok', async () => {
    const { auth, row } = await owned();
    await expectNoContent(await withdraw(row.id, { auth }));
    const after = await stored(row.id);
    expect(after.endedAt?.toISOString()).toBe(now().toISOString());
  });

  it('rejects invalid input', async () => {
    const { auth } = await owned();
    const body = await expectEnvelope(await withdraw('not-a-uuid', { auth }), 'invalid_request');
    expect(body.error.fields).toHaveProperty('id');
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await withdraw(UNKNOWN_ID), 'unauthenticated');
    const { auth } = await owned();
    await expectEnvelope(await withdraw('not-a-uuid', { auth }), 'invalid_request');
    await expectEnvelope(await withdraw(UNKNOWN_ID, { auth }), 'not_found');
  });

  it('requires a session', async () => {
    const { row } = await owned();
    await expectEnvelope(await withdraw(row.id), 'unauthenticated');
    const other = await insertUser(testApp.deps.db);
    const expired = await signIn(testApp.deps.db, other, 'bearer', {
      authenticatedAt: new Date(now().getTime() - 100 * DAY_MS),
      expiresAt: new Date(now().getTime() - MINUTE_MS),
    });
    await expectEnvelope(await withdraw(row.id, { auth: expired }), 'unauthenticated');
    expect((await stored(row.id)).endedAt).toBeNull();
  });

  it('checks origin on cookie writes', async () => {
    const { auth, row } = await owned({}, 'cookie');
    await expectEnvelope(await withdraw(row.id, { auth, origin: null }), 'origin_rejected');
    await expectEnvelope(
      await withdraw(row.id, { auth, origin: 'https://evil.example.test' }),
      'origin_rejected',
    );
    await expectEnvelope(await withdraw(row.id, { auth, client: 'ios/1.4.0' }), 'origin_rejected');
    expect((await stored(row.id)).endedAt).toBeNull();
    await expectNoContent(await withdraw(row.id, { auth }));
    const bearer = await owned();
    await expectNoContent(await withdraw(bearer.row.id, { auth: bearer.auth, origin: null }));
  });

  it('suspended accounts cannot write', async () => {
    const { auth, row } = await owned({
      status: 'suspended',
      suspendedAt: now(),
      suspendedReason: 'other',
    });
    await expectEnvelope(await withdraw(row.id, { auth }), 'account_suspended');
    expect((await stored(row.id)).endedAt).toBeNull();
    expect(await openIds(auth)).toEqual([row.id]);
  });

  it('acts only on own resources', async () => {
    const { row } = await owned();
    const other = await owned();
    await expectEnvelope(await withdraw(row.id, { auth: other.auth }), 'not_found');
    expect((await stored(row.id)).endedAt).toBeNull();
  });

  it('rate-limited', async () => {
    const { userId, auth, row } = await owned();
    const windowStart = new Date(Math.floor(now().getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${userId}:run:1m`,
      windowStart,
      count: RUN_WRITES_PER_MINUTE,
    });
    const response = await withdraw(row.id, { auth });
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now().getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
    expect((await stored(row.id)).endedAt).toBeNull();
  });

  it('repeat is safe', async () => {
    const { auth, row } = await owned();
    const first = now();
    await expectNoContent(await withdraw(row.id, { auth }));
    testApp.deps.clock.advance(MINUTE_MS);
    await expectNoContent(await withdraw(row.id, { auth }));
    const after = await stored(row.id);
    expect(after.endedAt?.toISOString()).toBe(first.toISOString());
    expect({ ...after, endedAt: null }).toEqual(row);
  });

  it('withdrawn declarations leave Running', async () => {
    const { auth, row } = await owned();
    expect(await openIds(auth)).toEqual([row.id]);
    await expectNoContent(await withdraw(row.id, { auth }));
    expect(await openIds(auth)).toEqual([]);
    expect(await openIds(auth, 'ended')).toEqual([row.id]);
  });
});
