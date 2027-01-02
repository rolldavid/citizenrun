import { randomBytes } from 'node:crypto';
import { users } from '@citizenrun/db';
import { insertRateCounter, insertUser } from '@citizenrun/db/testing';
import { ERROR_CODES, ErrorEnvelopeSchema } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { marker } from '@citizenrun/shared/testing';
import { inArray } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { addressHashOf } from '../../middleware/rate-limit.ts';
import { signSvixPayload } from '../../services/notifications/svix.ts';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { SignedWebhook } from '../../testing/fakes/mailer.ts';

// E-NOTIF-03: TEST-email-webhook `verified by signature`, `no secret, no webhook` and the API half
// of `bounces and complaints`; TEST-api-AUTH's webhook rows; CTL-10.
const PATH = '/v1/webhooks/resend';
const SECOND_MS = 1000;
const HOUR_MS = 3600 * SECOND_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const FOREIGN_ORIGIN = 'https://evil.example.test';
// notifications.webhook: 600 an hour per address.
const PER_ADDRESS_HOURLY = 600;
const BODY_LIMIT_BYTES = 65_536;

let nextHost = 1;
function freshIp(): string {
  const ip = `198.51.100.${String(nextHost % 250)}`;
  nextHost += 1;
  return ip;
}

/** A signing secret made for the test: 32 random bytes, never a real credential. */
function testSecret(): string {
  return `whsec_${randomBytes(32).toString('base64')}`;
}

async function appWithSecret(): Promise<{ testApp: TestApp; secret: string }> {
  const secret = testSecret();
  return { testApp: await createTestApp({ env: { RESEND_WEBHOOK_SECRET: secret } }), secret };
}

function nowSeconds(testApp: TestApp): number {
  return Math.floor(testApp.deps.clock.now().getTime() / SECOND_MS);
}

function sign(testApp: TestApp, secret: string, event: unknown, timestamp?: number): SignedWebhook {
  return testApp.fakes.mailer.signWebhook(event, secret, {
    timestamp: timestamp ?? nowSeconds(testApp),
  });
}

const PERMANENT = { type: 'Permanent', subType: 'General', message: 'No such mailbox.' };

function event(type: string, to: string[], bounce: object | null = PERMANENT): unknown {
  return {
    type,
    created_at: '2027-03-02T12:00:00.000Z',
    data: {
      email_id: 'fixture-email',
      from: 'from@example.test',
      to,
      subject: 'Fixture',
      ...(type === 'email.bounced' && bounce !== null ? { bounce } : {}),
    },
  };
}

type DeliveryOptions = {
  ip?: string;
  headers?: Record<string, string>;
  cookie?: string;
  origin?: string;
  client?: string;
};

/** Resend's call: the raw body as sent, with no client header, no Origin and no session. */
async function deliver(
  testApp: TestApp,
  body: string,
  headers: Partial<SignedWebhook['headers']>,
  options: DeliveryOptions = {},
): Promise<Response> {
  const sent = new Headers({
    'Content-Type': 'application/json',
    'x-real-ip': options.ip ?? freshIp(),
  });
  for (const [name, value] of Object.entries({ ...headers, ...options.headers })) {
    sent.set(name, value);
  }
  if (options.cookie !== undefined) {
    const name =
      new URL(testApp.deps.env.PUBLIC_URL).protocol === 'https:'
        ? '__Host-os_session'
        : 'os_session';
    sent.set('Cookie', `${name}=${options.cookie}`);
  }
  if (options.origin !== undefined) {
    sent.set('Origin', options.origin);
  }
  if (options.client !== undefined) {
    sent.set('X-OS-Client', options.client);
  }
  const url = new URL(PATH, testApp.deps.env.PUBLIC_URL).toString();
  return testApp.app.request(url, { method: 'POST', headers: sent, body });
}

function send(testApp: TestApp, signed: SignedWebhook, options: DeliveryOptions = {}) {
  return deliver(testApp, signed.body, signed.headers, options);
}

async function expectOk(response: Response): Promise<void> {
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({});
}

async function expectError(response: Response, code: ErrorCode): Promise<void> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  const body = ErrorEnvelopeSchema.strict().parse(await response.json());
  expect(body.error.code).toBe(code);
  expect(body.error.message).toBe(ERROR_CODES[code].message);
}

async function statusOf(testApp: TestApp, ids: readonly string[]): Promise<Record<string, string>> {
  const rows = await testApp.deps.db
    .select({ id: users.id, emailStatus: users.emailStatus })
    .from(users)
    .where(inArray(users.id, [...ids]));
  return Object.fromEntries(rows.map((row) => [row.id, row.emailStatus]));
}

/** Three users: two to be listed in mixed case, one `disabled`; and one not listed. */
async function recipients(testApp: TestApp) {
  const db = testApp.deps.db;
  const tag = String(nextHost);
  const first = await insertUser(db, { email: `bounce${tag}@example.test` });
  const second = await insertUser(db, { email: `BOUNCE2-${tag}@example.test` });
  const disabled = await insertUser(db, {
    email: `disabled${tag}@example.test`,
    emailStatus: 'disabled',
  });
  const other = await insertUser(db, { email: `other${tag}@example.test` });
  return {
    to: [`bounce${tag}@example.test`, `bounce2-${tag}@example.test`, `disabled${tag}@example.test`],
    ids: [first.id, second.id, disabled.id, other.id],
    first,
    second,
    disabled,
    other,
  };
}

describe('POST /v1/webhooks/resend', () => {
  it('ok', async () => {
    const { testApp, secret } = await appWithSecret();
    const { to, first } = await recipients(testApp);
    await expectOk(await send(testApp, sign(testApp, secret, event('email.bounced', to))));
    expect((await statusOf(testApp, [first.id]))[first.id]).toBe('bounced');
  });

  it('a signed bounce marks the address bounced', async () => {
    const { testApp, secret } = await appWithSecret();
    const { to, ids, first, second, disabled, other } = await recipients(testApp);
    await expectOk(await send(testApp, sign(testApp, secret, event('email.bounced', to))));
    expect(await statusOf(testApp, ids)).toEqual({
      [first.id]: 'bounced',
      [second.id]: 'bounced',
      [disabled.id]: 'disabled',
      [other.id]: 'ok',
    });
  });

  it('a bounce that may pass, or that the provider made itself, marks nothing', async () => {
    const { testApp, secret } = await appWithSecret();
    const { first, second, to } = await recipients(testApp);
    for (const bounce of [
      { type: 'Transient', subType: 'MailboxFull' },
      { type: 'Undetermined', subType: 'Undetermined' },
      { type: 'Permanent', subType: 'Suppressed' },
      {},
      null,
    ]) {
      await expectOk(
        await send(testApp, sign(testApp, secret, event('email.bounced', to, bounce))),
      );
    }
    await expectOk(await send(testApp, sign(testApp, secret, event('email.suppressed', to))));
    const statuses = await statusOf(testApp, [first.id, second.id]);
    expect(Object.values(statuses)).toEqual(['ok', 'ok']);
    const gone = { type: 'Permanent', subType: 'NoEmail' };
    await expectOk(await send(testApp, sign(testApp, secret, event('email.bounced', to, gone))));
    expect((await statusOf(testApp, [first.id]))[first.id]).toBe('bounced');
  });

  it('a signed complaint marks it complained', async () => {
    const { testApp, secret } = await appWithSecret();
    const { to, ids, first, second, disabled, other } = await recipients(testApp);
    await expectOk(await send(testApp, sign(testApp, secret, event('email.complained', to))));
    expect(await statusOf(testApp, ids)).toEqual({
      [first.id]: 'complained',
      [second.id]: 'complained',
      [disabled.id]: 'disabled',
      [other.id]: 'ok',
    });
  });

  it('another event type changes nothing and answers 200', async () => {
    const { testApp, secret } = await appWithSecret();
    const { to, ids } = await recipients(testApp);
    const before = await statusOf(testApp, ids);
    await expectOk(await send(testApp, sign(testApp, secret, event('email.delivered', to))));
    await expectOk(
      await send(testApp, sign(testApp, secret, { type: 'domain.updated', data: {} })),
    );
    expect(await statusOf(testApp, ids)).toEqual(before);
  });

  it('a wrong signature, a missing header and a stale timestamp are refused', async () => {
    const { testApp, secret } = await appWithSecret();
    const { to, ids } = await recipients(testApp);
    const before = await statusOf(testApp, ids);
    const bounce = event('email.bounced', to);

    const wrong = sign(testApp, testSecret(), bounce);
    await expectError(await send(testApp, wrong), 'signature_invalid');

    const good = sign(testApp, secret, bounce);
    for (const name of ['svix-id', 'svix-timestamp', 'svix-signature'] as const) {
      const headers = Object.fromEntries(
        Object.entries(good.headers).filter(([key]) => key !== name),
      );
      await expectError(await deliver(testApp, good.body, headers), 'signature_invalid');
    }

    const stale = sign(testApp, secret, bounce, nowSeconds(testApp) - 6 * 60);
    await expectError(await send(testApp, stale), 'signature_invalid');
    expect(await statusOf(testApp, ids)).toEqual(before);
  });

  it('a malformed header is invalid input', async () => {
    const { testApp, secret } = await appWithSecret();
    const { to, ids } = await recipients(testApp);
    const before = await statusOf(testApp, ids);
    const signed = sign(testApp, secret, event('email.bounced', to));
    await expectError(
      await deliver(testApp, signed.body, { ...signed.headers, 'svix-timestamp': 'abc' }),
      'invalid_request',
    );
    await expectError(
      await deliver(testApp, signed.body, { ...signed.headers, 'svix-id': 'x'.repeat(101) }),
      'invalid_request',
    );
    expect(await statusOf(testApp, ids)).toEqual(before);
  });

  it('rejects invalid input', async () => {
    const { testApp, secret } = await appWithSecret();
    const bodies: unknown[] = [
      { data: { to: ['a@example.test'] } },
      { type: '', data: {} },
      { type: 'x'.repeat(65), data: {} },
      { type: 'email.bounced' },
      { type: 'email.bounced', data: { to: [] } },
      { type: 'email.bounced', data: { to: [`${'a'.repeat(250)}@x.test`] } },
      { type: 'email.bounced', data: { to: Array.from({ length: 51 }, () => 'a@example.test') } },
    ];
    for (const body of bodies) {
      await expectError(await send(testApp, sign(testApp, secret, body)), 'invalid_request');
    }
    // A body that is not JSON.
    const raw = 'not json';
    const timestamp = String(nowSeconds(testApp));
    const response = await deliver(testApp, raw, {
      'svix-id': 'msg_fixture_raw',
      'svix-timestamp': timestamp,
      'svix-signature': signSvixPayload({
        secret,
        msgId: 'msg_fixture_raw',
        timestamp,
        rawBody: raw,
      }),
    });
    expect(response.status).toBe(400);
  });

  it('the same event twice leaves the same state', async () => {
    const { testApp, secret } = await appWithSecret();
    const { to, ids } = await recipients(testApp);
    const signed = sign(testApp, secret, event('email.bounced', to));
    await expectOk(await send(testApp, signed));
    const once = await statusOf(testApp, ids);
    await expectOk(await send(testApp, signed));
    expect(await statusOf(testApp, ids)).toEqual(once);
  });

  it('the signature covers the raw body', async () => {
    const { testApp, secret } = await appWithSecret();
    const { to, first, second } = await recipients(testApp);
    const raw = `{ "data" :  {"to":[ "${to[0] ?? ''}" , "${to[1] ?? ''}" ], "bounce" : {"type":"Permanent"}},
      "created_at":"2027-03-02T12:00:00.000Z",   "type" : "email.bounced" }`;
    const timestamp = String(nowSeconds(testApp));
    const headers = {
      'svix-id': 'msg_fixture_raw_body',
      'svix-timestamp': timestamp,
      'svix-signature': signSvixPayload({
        secret,
        msgId: 'msg_fixture_raw_body',
        timestamp,
        rawBody: raw,
      }),
    };
    await expectOk(await deliver(testApp, raw, headers));
    expect(await statusOf(testApp, [first.id, second.id])).toEqual({
      [first.id]: 'bounced',
      [second.id]: 'bounced',
    });
    // The same event re-serialised is not what was signed.
    const reserialised = JSON.stringify(JSON.parse(raw));
    await expectError(await deliver(testApp, reserialised, headers), 'signature_invalid');
  });

  it('no address reaches a log line', async () => {
    const { testApp, secret } = await appWithSecret();
    const address = `${marker()}@example.test`;
    const listed = await insertUser(testApp.deps.db, { email: address });
    await expectOk(
      await send(testApp, sign(testApp, secret, event('email.complained', [address]))),
    );
    // A refused delivery logs no address either.
    const wrong = sign(testApp, testSecret(), event('email.bounced', [address]));
    await expectError(await send(testApp, wrong), 'signature_invalid');
    expect((await statusOf(testApp, [listed.id]))[listed.id]).toBe('complained');
    expect(testApp.logs.filter((line) => line.raw.includes(marker()))).toEqual([]);
    const received = testApp.logs.filter(
      (line) => line.parsed['event'] === 'resend_webhook.received',
    );
    expect(received).toHaveLength(1);
    expect(received[0]?.parsed['type']).toBe('email.complained');
  });

  it('works with no session, no Origin and no X-OS-Client', async () => {
    const { testApp, secret } = await appWithSecret();
    const { to, first } = await recipients(testApp);
    await expectOk(await send(testApp, sign(testApp, secret, event('email.bounced', to))));
    expect((await statusOf(testApp, [first.id]))[first.id]).toBe('bounced');

    // A signed-in user's cookie, a foreign Origin and a web client do not matter either.
    const viewer = await insertUser(testApp.deps.db);
    const auth = await signIn(testApp.deps.db, viewer, 'cookie');
    const complaint = sign(testApp, secret, event('email.complained', to));
    await expectOk(
      await send(testApp, complaint, {
        cookie: auth.token,
        origin: FOREIGN_ORIGIN,
        client: 'web/1.4.0',
      }),
    );
    expect((await statusOf(testApp, [first.id]))[first.id]).toBe('complained');
  });

  it('without the secret it answers 503 and changes nothing', async () => {
    const testApp = await createTestApp();
    expect(testApp.deps.env.RESEND_WEBHOOK_SECRET).toBeNull();
    const { to, ids } = await recipients(testApp);
    const before = await statusOf(testApp, ids);
    // Signed with some secret: well-formed in every way.
    const signed = sign(testApp, testSecret(), event('email.bounced', to));
    await expectError(await send(testApp, signed), 'unavailable');
    // The body is never read: one that is not JSON gets the same answer.
    await expectError(await deliver(testApp, 'not json', signed.headers), 'unavailable');
    await expectError(await deliver(testApp, '', {}), 'unavailable');
    expect(await statusOf(testApp, ids)).toEqual(before);
    expect(
      testApp.logs.filter((line) => line.parsed['event'] === 'resend_webhook.received'),
    ).toEqual([]);
  });

  it('envelope on every error', async () => {
    const { testApp, secret } = await appWithSecret();
    const signed = sign(testApp, secret, event('email.bounced', ['a@example.test']));
    await expectError(await deliver(testApp, signed.body, {}), 'signature_invalid');
    await expectError(
      await deliver(testApp, signed.body, { ...signed.headers, 'svix-timestamp': 'abc' }),
      'invalid_request',
    );
    const unset = await createTestApp();
    await expectError(await send(unset, signed), 'unavailable');
  });

  it('rate-limited', async () => {
    const { testApp, secret } = await appWithSecret();
    const ip = freshIp();
    const now = testApp.deps.clock.now();
    const windowStart = new Date(Math.floor(now.getTime() / HOUR_MS) * HOUR_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `ip:${addressHashOf(testApp.deps.keyRing, ip, now)}:resend_hook:1h`,
      windowStart,
      count: PER_ADDRESS_HOURLY,
    });
    const signed = sign(testApp, secret, event('email.bounced', ['a@example.test']));
    const limited = await send(testApp, signed, { ip });
    await expectError(limited, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + HOUR_MS - now.getTime()) / SECOND_MS);
    expect(limited.headers.get('retry-after')).toBe(String(left));
    // Another address is not limited.
    await expectOk(await send(testApp, signed, { ip: freshIp() }));
  });

  it('a body over 65,536 bytes gives 413', async () => {
    const { testApp, secret } = await appWithSecret();
    const { to, ids } = await recipients(testApp);
    const before = await statusOf(testApp, ids);
    const large = {
      type: 'email.bounced',
      data: { to, padding: 'x'.repeat(BODY_LIMIT_BYTES) },
    };
    const signed = sign(testApp, secret, large);
    expect(Buffer.byteLength(signed.body)).toBeGreaterThan(BODY_LIMIT_BYTES);
    await expectError(await send(testApp, signed), 'payload_too_large');
    await expectError(
      await send(testApp, signed, {
        headers: { 'Content-Length': String(Buffer.byteLength(signed.body)) },
      }),
      'payload_too_large',
    );
    expect(await statusOf(testApp, ids)).toEqual(before);
  });
});
