import { appEvents, sessions } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { insertUser } from '@citizenrun/db/testing';
import { ERROR_CODES, ErrorEnvelopeSchema } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { asc, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-ME-17: nudge events into the product event log.
const PATH = '/v1/me/events';
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const DAY_MS = 24 * 60 * MINUTE_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// me.events: 10 calls a minute per user.
const CALLS_PER_MINUTE = 10;
const BODY_LIMIT_BYTES = 16_384;

const SHOWN = { name: 'nudge_shown', nudge: 'after_run' } as const;

let testApp: TestApp;
let db: Db;

beforeEach(async () => {
  testApp = await createTestApp();
  db = testApp.deps.db;
  // Five seconds into a minute, so no case crosses a rate-limit window.
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(
    new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS + 5 * SECOND_MS),
  );
});

type Member = { id: string; auth: TestAuth };

async function member(overrides: Parameters<typeof insertUser>[1] = {}): Promise<Member> {
  const row = await insertUser(db, overrides);
  return { id: row.id, auth: await signIn(db, row, 'bearer') };
}

function send(auth: TestAuth | null, body: unknown, options: TestRequestOptions = {}) {
  return testApp.request.post(PATH, { auth, body, ...options });
}

// A request whose body text is sent as given (malformed or oversized JSON).
function sendRaw(auth: TestAuth, text: string, headers: Record<string, string> = {}) {
  return testApp.app.request(new URL(PATH, testApp.deps.env.PUBLIC_URL).toString(), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${auth.token}`,
      'Content-Type': 'application/json',
      'X-OS-Client': 'ios/1.4.0',
      ...headers,
    },
    body: text,
  });
}

type Row = { name: string; props: unknown; platform: string | null };

async function rowsOf(userId: string): Promise<Row[]> {
  return db
    .select({ name: appEvents.name, props: appEvents.props, platform: appEvents.platform })
    .from(appEvents)
    .where(eq(appEvents.userId, userId))
    .orderBy(asc(appEvents.id));
}

async function expectEnvelope(
  response: TestResponse | Response,
  code: ErrorCode,
): Promise<Record<string, string>> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  const body: unknown = JSON.parse(await response.text());
  expect(body).toEqual({
    error: { code, message: ERROR_CODES[code].message, fields: expect.any(Object) },
  });
  return ErrorEnvelopeSchema.parse(body).error.fields;
}

describe('POST /v1/me/events', () => {
  it('ok', async () => {
    const v = await member();
    const response = await send(v.auth, {
      events: [
        { name: 'nudge_shown', nudge: 'after_run' },
        { name: 'nudge_clicked', nudge: 'after_run' },
        { name: 'nudge_dismissed', nudge: 'messages_inbox' },
      ],
    });
    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    expect(await rowsOf(v.id)).toEqual([
      { name: 'nudge_shown', props: { nudge: 'after_run' }, platform: 'ios' },
      { name: 'nudge_clicked', props: { nudge: 'after_run' }, platform: 'ios' },
      { name: 'nudge_dismissed', props: { nudge: 'messages_inbox' }, platform: 'ios' },
    ]);
  });

  it('web platform from the client header', async () => {
    const row = await insertUser(db);
    const cookie = await signIn(db, row, 'cookie');
    const response = await send(cookie, { events: [SHOWN] }, { client: 'web/1.4.0' });
    expect(response.status).toBe(204);
    expect(await rowsOf(row.id)).toEqual([
      { name: 'nudge_shown', props: { nudge: 'after_run' }, platform: 'web' },
    ]);
  });

  it('20 events are accepted', async () => {
    const v = await member();
    const events = Array.from({ length: 20 }, () => SHOWN);
    expect((await send(v.auth, { events })).status).toBe(204);
    expect(await rowsOf(v.id)).toHaveLength(20);
  });

  it('rejects invalid input', async () => {
    const v = await member();
    const bodies: Array<[unknown, string]> = [
      [{}, 'events'],
      [{ events: [] }, 'events'],
      [{ events: Array.from({ length: 21 }, () => SHOWN) }, 'events'],
      [{ events: [{ name: 'nudge_seen', nudge: 'after_run' }] }, 'events.0.name'],
      [{ events: [{ name: 'nudge_shown', nudge: 'bar' }] }, 'events.0.nudge'],
      [{ events: [{ name: 'nudge_shown', nudge: 7 }] }, 'events.0.nudge'],
      [{ events: [SHOWN, { name: 'nudge_shown' }] }, 'events.1.nudge'],
    ];
    for (const [body, field] of bodies) {
      // A minute of its own for each request: ten calls a minute are allowed.
      testApp.deps.clock.advance(MINUTE_MS);
      const fields = await expectEnvelope(await send(v.auth, body), 'invalid_request');
      expect(Object.keys(fields), JSON.stringify(body)).toContain(field);
    }
    testApp.deps.clock.advance(MINUTE_MS);
    await expectEnvelope(await sendRaw(v.auth, '{"events":'), 'invalid_request');
    expect(await rowsOf(v.id)).toEqual([]);
  });

  it('an unknown key is dropped', async () => {
    const v = await member();
    const response = await send(v.auth, {
      events: [{ name: 'nudge_clicked', nudge: 'public_page', extra: 'x' }],
    });
    expect(response.status).toBe(204);
    expect(await rowsOf(v.id)).toEqual([
      { name: 'nudge_clicked', props: { nudge: 'public_page' }, platform: 'ios' },
    ]);
  });

  it('requires a session', async () => {
    const owner = await member();
    await expectEnvelope(await send(null, { events: [SHOWN] }), 'unauthenticated');
    const now = testApp.deps.clock.now();
    const expired = await signIn(db, owner, 'bearer', {
      authenticatedAt: new Date(now.getTime() - 100 * DAY_MS),
      expiresAt: new Date(now.getTime() - MINUTE_MS),
    });
    await expectEnvelope(await send(expired, { events: [SHOWN] }), 'unauthenticated');
    const deleted = await signIn(db, owner, 'bearer');
    await db.delete(sessions).where(eq(sessions.userId, owner.id));
    await expectEnvelope(await send(deleted, { events: [SHOWN] }), 'unauthenticated');
    expect(await rowsOf(owner.id)).toEqual([]);
  });

  it('needs finished onboarding', async () => {
    const v = await member({ onboardingStep: 'issues', onboardedAt: null });
    await expectEnvelope(await send(v.auth, { events: [SHOWN] }), 'onboarding_incomplete');
    expect(await rowsOf(v.id)).toEqual([]);
  });

  it('checks origin on cookie writes', async () => {
    const row = await insertUser(db);
    const cookie = await signIn(db, row, 'cookie');
    const body = { events: [SHOWN] };
    await expectEnvelope(
      await send(cookie, body, { origin: 'https://elsewhere.example.test' }),
      'origin_rejected',
    );
    await expectEnvelope(await send(cookie, body, { origin: null }), 'origin_rejected');
    await expectEnvelope(
      await send(cookie, body, { client: 'ios/1.4.0', origin: testApp.deps.env.PUBLIC_URL }),
      'origin_rejected',
    );
    expect(await rowsOf(row.id)).toEqual([]);
    const bearer = await signIn(db, row, 'bearer');
    expect((await send(bearer, body, { origin: null })).status).toBe(204);
    expect(await rowsOf(row.id)).toHaveLength(1);
  });

  it('suspended accounts cannot write', async () => {
    const v = await member({
      status: 'suspended',
      suspendedAt: testApp.deps.clock.now(),
      suspendedReason: 'spam',
    });
    await expectEnvelope(await send(v.auth, { events: [SHOWN] }), 'account_suspended');
    expect(await rowsOf(v.id)).toEqual([]);
  });

  it('body over 16 KB', async () => {
    const v = await member();
    const base = JSON.stringify({ events: [SHOWN] });
    const padded = JSON.stringify({
      events: [SHOWN],
      pad: 'x'.repeat(BODY_LIMIT_BYTES + 1 - base.length - ',"pad":""'.length),
    });
    expect(Buffer.byteLength(padded)).toBe(BODY_LIMIT_BYTES + 1);
    await expectEnvelope(
      await sendRaw(v.auth, padded, { 'Content-Length': String(BODY_LIMIT_BYTES + 1) }),
      'payload_too_large',
    );
    await expectEnvelope(await sendRaw(v.auth, padded), 'payload_too_large');
    expect(await rowsOf(v.id)).toEqual([]);
  });

  it('rate-limited', async () => {
    const v = await member();
    const now = testApp.deps.clock.now();
    for (let call = 0; call < CALLS_PER_MINUTE; call += 1) {
      expect((await send(v.auth, { events: [SHOWN] })).status).toBe(204);
    }
    const response = await send(v.auth, { events: [SHOWN] });
    await expectEnvelope(response, 'rate_limited');
    const windowEnd = Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS + MINUTE_MS;
    const left = Math.ceil((windowEnd - now.getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
    expect(await rowsOf(v.id)).toHaveLength(CALLS_PER_MINUTE);
  });

  it('envelope on every error', async () => {
    const v = await member();
    await expectEnvelope(await send(v.auth, { events: [] }), 'invalid_request');
    await expectEnvelope(await send(null, { events: [SHOWN] }), 'unauthenticated');
    const midway = await member({ onboardingStep: 'location', onboardedAt: null });
    await expectEnvelope(await send(midway.auth, { events: [SHOWN] }), 'onboarding_incomplete');
    const cookie = await signIn(db, { id: v.id }, 'cookie');
    await expectEnvelope(
      await send(cookie, { events: [SHOWN] }, { origin: null }),
      'origin_rejected',
    );
    const suspended = await member({
      status: 'suspended',
      suspendedAt: testApp.deps.clock.now(),
      suspendedReason: 'spam',
    });
    await expectEnvelope(await send(suspended.auth, { events: [SHOWN] }), 'account_suspended');
    await expectEnvelope(
      await sendRaw(v.auth, `{"pad":"${'x'.repeat(BODY_LIMIT_BYTES)}"}`),
      'payload_too_large',
    );
    const limited = await member();
    for (let call = 0; call < CALLS_PER_MINUTE; call += 1) {
      await send(limited.auth, { events: [SHOWN] });
    }
    await expectEnvelope(await send(limited.auth, { events: [SHOWN] }), 'rate_limited');
  });
});
