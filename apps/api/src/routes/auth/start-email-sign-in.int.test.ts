import { dayPeriod, emailCodes, rateLimits, usageCounters } from '@citizenrun/db';
import { insertRateCounter, insertUsageCounter, insertUser } from '@citizenrun/db/testing';
import { LEGAL_VERSIONS } from '@citizenrun/shared';
import type { EmailMessage } from '@citizenrun/shared';
import { emailCodeHash, newEmailCode, sha256Hex } from '@citizenrun/shared/crypto';
import { marker } from '@citizenrun/shared/testing';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { addressHashOf, networkHashOf } from '../../middleware/rate-limit.ts';
import { codeEmailsSettled } from '../../services/auth/code-email.ts';
import { startEmailSignIn } from '../../services/auth/email-codes.ts';
import { createTestApp } from '../../testing/app.ts';
import { signIn } from '../../testing/auth.ts';
import { withWritesHeld } from '../../testing/held-writes.ts';
import type { TestApp } from '../../testing/app.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-AUTH-01: TEST-api-AUTH, TEST-auth-email and the cases of CTL-12, CTL-21 and CTL-42.
const START = '/v1/auth/email/start';
const VERIFY = '/v1/auth/email/verify';
const SECOND_MS = 1000;
const HOUR_MS = 60 * 60 * SECOND_MS;
const SIGNUP = {
  age: { method: 'none', sourceTier: null },
  agreements: {
    termsVersion: LEGAL_VERSIONS.terms,
    contentPolicyVersion: LEGAL_VERSIONS.content_policy,
    privacyPolicyVersion: LEGAL_VERSIONS.privacy_policy,
  },
};
const STANDARD_LOG_KEYS = ['event', 'level', 'service', 'time'];
const PER_ADDRESS_HOURLY = 30;

type StartResult = { pendingToken: string; expiresAt: string; resendAvailableAt: string };
type Envelope = { error: { code: string; message: string; fields: Record<string, string> } };

// Every request comes from its own address unless a case names one, so no case nears the
// ten-an-hour address limit by accident.
let nextHost = 1;
function freshIp(): string {
  const ip = `198.51.100.${String(nextHost)}`;
  nextHost += 1;
  return ip;
}

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  // A fixed instant a few minutes into an hour, so no case crosses an hour or a day window.
  const now = testApp.deps.clock.now();
  const hour = Math.floor(now.getTime() / HOUR_MS) * HOUR_MS;
  // An hour earlier in the last hour of the day: some tests go an hour on and stay in the same day.
  const start = now.getUTCHours() === 23 ? hour - HOUR_MS : hour;
  testApp.deps.clock.set(new Date(start + 5 * 60_000));
});

function start(
  email: string,
  options: TestRequestOptions & { pendingToken?: string } = {},
): Promise<TestResponse> {
  const { pendingToken, ...rest } = options;
  return testApp.request.post(START, {
    ip: freshIp(),
    body: pendingToken === undefined ? { email } : { email, pendingToken },
    ...rest,
  });
}

function verify(pendingToken: string, code: string): Promise<TestResponse> {
  return testApp.request.post(VERIFY, {
    ip: freshIp(),
    body: { pendingToken, code, signup: SIGNUP },
  });
}

async function expectError(
  response: TestResponse,
  status: number,
  code: string,
): Promise<Envelope> {
  expect(response.status).toBe(status);
  const body = await response.json<Envelope>();
  expect(Object.keys(body)).toEqual(['error']);
  expect(Object.keys(body.error).sort()).toEqual(['code', 'fields', 'message']);
  expect(body.error.code).toBe(code);
  expect(response.headers.get('x-request-id')).toMatch(/^[0-9a-f-]{36}$/);
  return body;
}

async function startOk(email: string, options: Parameters<typeof start>[1] = {}) {
  const response = await start(email, options);
  expect(response.status).toBe(200);
  return response.json<StartResult>();
}

function codeOf(email: string): string {
  const code = testApp.fakes.mailer.codeFor(email);
  if (code === null) {
    throw new Error('No code was sent to the address.');
  }
  return code;
}

function otherThan(code: string): string {
  return code === '000000' ? '000001' : '000000';
}

async function challengeRows(email?: string) {
  const query = testApp.deps.db.select().from(emailCodes);
  return email === undefined ? query : query.where(eq(emailCodes.email, email));
}

async function counter(name: string): Promise<number | null> {
  const [row] = await testApp.deps.db
    .select({ count: usageCounters.count })
    .from(usageCounters)
    .where(eq(usageCounters.name, name));
  return row?.count ?? null;
}

describe('POST /v1/auth/email/start', () => {
  it('ok', async () => {
    const result = await startOk('ok@example.test');
    expect(Object.keys(result).sort()).toEqual(['expiresAt', 'pendingToken', 'resendAvailableAt']);
    expect(Date.parse(result.expiresAt)).toBeGreaterThan(testApp.deps.clock.now().getTime());
    expect(await challengeRows('ok@example.test')).toHaveLength(1);
  });

  it('rejects invalid input', async () => {
    const cases: [Record<string, unknown>, string, string][] = [
      [{}, 'email', 'required'],
      [{ pendingToken: 'a'.repeat(43) }, 'email', 'required'],
      [{ email: 42 }, 'email', 'invalid_type'],
      [{ email: 'ab' }, 'email', 'too_short'],
      [{ email: `${'a'.repeat(242)}@example.test` }, 'email', 'too_long'],
      [{ email: 'not-an-email' }, 'email', 'invalid_format'],
      [{ email: 'type@example.test', pendingToken: 42 }, 'pendingToken', 'invalid_type'],
      [
        { email: 'type@example.test', pendingToken: 'a'.repeat(44) },
        'pendingToken',
        'invalid_format',
      ],
    ];
    for (const [body, field, code] of cases) {
      const response = await testApp.request.post(START, { ip: freshIp(), body });
      const envelope = await expectError(response, 400, 'invalid_request');
      expect(envelope.error.fields[field], `${field} ${JSON.stringify(body)}`).toBe(code);
    }
    const malformed = await testApp.app.request(
      new URL(START, testApp.deps.env.PUBLIC_URL).toString(),
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-OS-Client': 'ios/1.4.0',
          'x-real-ip': freshIp(),
        },
        body: '{"email":',
      },
    );
    expect(malformed.status).toBe(400);
    expect(testApp.fakes.mailer.sent).toHaveLength(0);
    expect(await challengeRows()).toHaveLength(0);
    // An unknown key is dropped and never stored.
    const extra = 'extra-value-never-stored';
    const response = await testApp.request.post(START, {
      ip: freshIp(),
      body: { email: 'extra@example.test', attempts: 4, sendCount: 9, extra },
    });
    expect(response.status).toBe(200);
    const rows = await challengeRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.attempts).toBe(0);
    expect(rows[0]?.sendCount).toBe(1);
    const stored = await testApp.deps.db.execute<{ text: string }>(
      sql`select coalesce(string_agg(e::text, ''), '') as text from email_codes e`,
      'objects',
    );
    expect(stored[0]?.text ?? '').not.toContain(extra);
  });

  it('envelope on every error', async () => {
    const email = 'envelope@example.test';
    const bounced = await insertUser(testApp.deps.db, {
      email: 'bounced.envelope@example.test',
      emailStatus: 'bounced',
    });
    const errors = [
      await expectError(await start('not-an-email'), 400, 'invalid_request'),
      await expectError(await start(email, { client: null }), 400, 'client_header_required'),
      await expectError(
        await start(email, { client: 'web/1.4.0', origin: 'https://elsewhere.example.test' }),
        403,
        'origin_rejected',
      ),
      await expectError(await start(bounced.email ?? ''), 422, 'email_undeliverable'),
    ];
    testApp.fakes.mailer.failNext('5xx');
    errors.push(await expectError(await start(email), 503, 'unavailable'));
    for (const body of errors) {
      expect(body.error.message).not.toContain('@example.test');
      expect(body.error.message).not.toContain('not-an-email');
    }
  });

  it('rate-limited', async () => {
    const ip = '203.0.113.17';
    for (let n = 1; n <= PER_ADDRESS_HOURLY; n += 1) {
      const response = await start(`limited${String(n)}@example.test`, { ip });
      expect(response.status, `start ${String(n)}`).toBe(200);
    }
    const limited = await start('limited31@example.test', { ip });
    await expectError(limited, 429, 'rate_limited');
    const now = testApp.deps.clock.now().getTime();
    const toHourEnd = Math.ceil((Math.ceil(now / HOUR_MS) * HOUR_MS - now) / SECOND_MS);
    expect(limited.headers.get('retry-after')).toBe(String(toHourEnd));
    expect(testApp.fakes.mailer.sent).toHaveLength(PER_ADDRESS_HOURLY);
  });

  it('sends a six-digit code', async () => {
    const email = 'person@example.test';
    const result = await startOk(email);
    expect(Object.keys(result).sort()).toEqual(['expiresAt', 'pendingToken', 'resendAvailableAt']);
    expect(result.pendingToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const now = testApp.deps.clock.now().getTime();
    expect(result.expiresAt).toBe(new Date(now + 10 * 60_000).toISOString());
    expect(result.resendAvailableAt).toBe(new Date(now + 30 * SECOND_MS).toISOString());
    const code = codeOf(email);
    expect(code).toMatch(/^[0-9]{6}$/);
    expect(testApp.fakes.mailer.sent).toHaveLength(1);
    const rows = await challengeRows();
    expect(rows).toHaveLength(1);
    const [row] = rows;
    expect(row?.email).toBe(email);
    expect(row?.codeHash).not.toBe(code);
    expect(row?.codeHash).not.toBe(sha256Hex(code));
    expect(row?.codeHash).toBe(emailCodeHash(testApp.deps.keyRing, email, code));
    expect(row?.pendingTokenHash).toBe(sha256Hex(result.pendingToken));
    expect(row?.attempts).toBe(0);
    expect(row?.sendCount).toBe(1);
  });

  it('same answer for known and unknown emails', async () => {
    const user = await insertUser(testApp.deps.db, { email: 'known@example.test' });
    const known = await start(user.email ?? '');
    const unknown = await start('unknown@example.test');
    expect(known.status).toBe(200);
    expect(unknown.status).toBe(known.status);
    const knownBody = await known.json<Record<string, unknown>>();
    const unknownBody = await unknown.json<Record<string, unknown>>();
    expect(Object.keys(knownBody).sort()).toEqual(Object.keys(unknownBody).sort());
    for (const key of Object.keys(knownBody)) {
      expect(typeof knownBody[key]).toBe(typeof unknownBody[key]);
    }
  });

  it('resend within 30 seconds is refused', async () => {
    const email = 'resend@example.test';
    const first = await startOk(email);
    const firstCode = codeOf(email);
    const [before] = await challengeRows();
    testApp.deps.clock.advance(10 * SECOND_MS);
    const early = await start(email, { pendingToken: first.pendingToken });
    await expectError(early, 429, 'rate_limited');
    expect(early.headers.get('retry-after')).toBe('20');
    testApp.deps.clock.advance(21 * SECOND_MS);
    const resent = await startOk(email, { pendingToken: first.pendingToken });
    expect(resent.pendingToken).toBe(first.pendingToken);
    const rows = await challengeRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe(before?.id);
    expect(rows[0]?.sendCount).toBe(2);
    expect(rows[0]?.codeHash).not.toBe(before?.codeHash);
    const secondCode = codeOf(email);
    if (secondCode !== firstCode) {
      await expectError(await verify(first.pendingToken, firstCode), 422, 'code_invalid');
    }
    const done = await verify(first.pendingToken, secondCode);
    expect(done.status).toBe(200);
  });

  it('resend keeps the attempt count', async () => {
    const email = 'attempts@example.test';
    const first = await startOk(email);
    const wrong = otherThan(codeOf(email));
    for (let n = 0; n < 3; n += 1) {
      await expectError(await verify(first.pendingToken, wrong), 422, 'code_invalid');
    }
    testApp.deps.clock.advance(31 * SECOND_MS);
    await startOk(email, { pendingToken: first.pendingToken });
    const [row] = await challengeRows();
    expect(row?.attempts).toBe(3);
    expect(row?.sendCount).toBe(2);
    const stillWrong = otherThan(codeOf(email));
    await expectError(await verify(first.pendingToken, stillWrong), 422, 'code_invalid');
    await expectError(await verify(first.pendingToken, stillWrong), 422, 'code_attempts_exhausted');
    expect(await challengeRows()).toHaveLength(0);
  });

  it('two resends sent at once pass the 30-second rule once', async () => {
    const email = 'twice@example.test';
    const first = await startOk(email);
    testApp.deps.clock.advance(31 * SECOND_MS);
    const answers = await withWritesHeld('email_codes', 2, () => [
      start(email, { pendingToken: first.pendingToken }),
      start(email, { pendingToken: first.pendingToken }),
    ]);
    expect(answers.map((response) => response.status).sort()).toEqual([200, 429]);
    const refused = answers.find((response) => response.status === 429);
    if (refused !== undefined) {
      await expectError(refused, 429, 'rate_limited');
      expect(refused.headers.get('retry-after')).toBe('30');
    }
    const rows = await challengeRows(email);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.sendCount).toBe(2);
  });

  it('a resend whose challenge is spent meanwhile starts a new challenge', async () => {
    const email = 'spent@example.test';
    const first = await startOk(email);
    testApp.deps.clock.advance(31 * SECOND_MS);
    const db = testApp.deps.db;
    const sent: Promise<TestResponse>[] = [];
    // The challenge goes in a transaction that commits only once the resend waits on its row.
    await db.transaction(async (tx) => {
      await tx.delete(emailCodes).where(eq(emailCodes.email, email));
      sent.push(start(email, { pendingToken: first.pendingToken }));
      for (let tries = 0; tries < 200; tries += 1) {
        const waiting = await db.execute<{ count: number }>(
          sql`select count(*)::int as count from pg_stat_activity
              where datname = current_database() and wait_event_type = 'Lock'`,
          'objects',
        );
        if ((waiting[0]?.count ?? 0) > 0) {
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    });
    const [pending] = sent;
    if (pending === undefined) {
      throw new Error('The resend was never sent.');
    }
    const response = await pending;
    expect(response.status).toBe(200);
    const result = await response.json<StartResult>();
    expect(result.pendingToken).not.toBe(first.pendingToken);
    const rows = await challengeRows(email);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.pendingTokenHash).toBe(sha256Hex(result.pendingToken));
    expect(rows[0]?.sendCount).toBe(1);
    expect(rows[0]?.attempts).toBe(0);
  });

  it('three codes an hour per email', async () => {
    const email = 'hourly@example.test';
    await startOk(email);
    const second = await startOk(email);
    const signedIn = await verify(second.pendingToken, codeOf(email));
    expect(signedIn.status).toBe(200);
    expect(await challengeRows()).toHaveLength(1);
    await startOk(email);
    const fourth = await start(email);
    await expectError(fourth, 429, 'rate_limited');
    const now = testApp.deps.clock.now().getTime();
    const toHourEnd = Math.ceil((Math.ceil(now / HOUR_MS) * HOUR_MS - now) / SECOND_MS);
    expect(fourth.headers.get('retry-after')).toBe(String(toHourEnd));
    expect(testApp.fakes.mailer.sent).toHaveLength(3);
  });

  it('strangers and other sessions use up nothing of who is signed in', async () => {
    const { db } = testApp.deps;
    const email = 'of-somebody@example.test';
    const user = await insertUser(db, { email });
    const [mine, theirs] = [await signIn(db, user, 'cookie'), await signIn(db, user, 'bearer')];
    const spend = async (auth: TestAuth | null) => {
      for (let sent = 0; sent < 3; sent += 1) {
        expect((await start(email, { auth })).status).toBe(200);
      }
      await expectError(await start(email, { auth }), 429, 'rate_limited');
    };
    await spend(null);
    await spend(theirs);
    await spend(mine);
    // The address of somebody else counts as it does for everybody.
    const other = 'of-another@example.test';
    await insertUser(db, { email: other });
    expect((await start(other, { auth: mine })).status).toBe(200);
    expect((await start(other, { auth: theirs })).status).toBe(200);
    expect((await start(other)).status).toBe(200);
    await expectError(await start(other), 429, 'rate_limited');
  });

  it('thirty an hour per address', async () => {
    for (let n = 1; n <= 30; n += 1) {
      const response = await start(`address${String(n)}@example.test`, { ip: '203.0.113.7' });
      expect(response.status, `start ${String(n)}`).toBe(200);
    }
    const refused = await start('address31@example.test', { ip: '203.0.113.7' });
    await expectError(refused, 429, 'rate_limited');
    const now = testApp.deps.clock.now().getTime();
    const toHourEnd = Math.ceil((Math.ceil(now / HOUR_MS) * HOUR_MS - now) / SECOND_MS);
    expect(refused.headers.get('retry-after')).toBe(String(toHourEnd));
    const other = await start('address32@example.test', { ip: '203.0.113.8' });
    expect(other.status).toBe(200);
  });

  it('a hundred a day per address, IPv4 or IPv6 /64', async () => {
    const now = testApp.deps.clock.now();
    const dayStart = new Date(`${dayPeriod(now)}T00:00:00.000Z`);
    const toDayEnd = (dayStart.getTime() + 24 * HOUR_MS - now.getTime()) / SECOND_MS;
    for (const [ip, same, other] of [
      ['203.0.113.7', '203.0.113.7', '203.0.113.8'],
      ['2001:db8:5:1::1', '2001:db8:5:1::2', '2001:db8:5:2::1'],
    ] as const) {
      await insertRateCounter(testApp.deps.db, {
        key: `ip:${addressHashOf(testApp.deps.keyRing, ip, now)}:auth_code:1d`,
        windowStart: dayStart,
        count: 99,
      });
      await startOk('hundredth@example.test', { ip });
      const refused = await start('next@example.test', { ip: same });
      await expectError(refused, 429, 'rate_limited');
      expect(refused.headers.get('retry-after')).toBe(String(toDayEnd));
      await startOk('elsewhere@example.test', { ip: other });
    }
  });

  it('keys never hold an address', async () => {
    const starts = ['203.0.113.7', '203.0.113.7', '203.0.113.8'];
    for (const [index, ip] of starts.entries()) {
      await startOk(`keys${String(index)}@example.test`, { ip });
    }
    const keys = (await testApp.deps.db.select({ key: rateLimits.key }).from(rateLimits)).map(
      (row) => row.key,
    );
    expect(keys.some((key) => key.includes('203.0.113'))).toBe(false);
    const now = testApp.deps.clock.now();
    const ring = testApp.deps.keyRing;
    const ipKeys = keys.filter((key) => key.startsWith('ip:')).sort();
    expect(ipKeys).toEqual(
      ['203.0.113.7', '203.0.113.8']
        .flatMap((ip) =>
          ['1h', '1d'].map((window) => `ip:${addressHashOf(ring, ip, now)}:auth_code:${window}`),
        )
        .sort(),
    );
    // Each start counts three times (D-1242).
    expect(keys.filter((key) => key.startsWith('em:'))).toHaveLength(9);
    expect(keys.every((key) => key.startsWith('ip:') || key.startsWith('em:'))).toBe(true);
  });

  it('bounced address', async () => {
    const user = await insertUser(testApp.deps.db, {
      email: 'bounced@example.test',
      emailStatus: 'bounced',
    });
    await expectError(await start(user.email ?? ''), 422, 'email_undeliverable');
    expect(await challengeRows()).toHaveLength(0);
    expect(testApp.fakes.mailer.sent).toHaveLength(0);
    expect(await testApp.deps.db.select().from(usageCounters)).toEqual([]);
    const keys = await testApp.deps.db.select({ key: rateLimits.key }).from(rateLimits);
    expect(keys.filter((row) => row.key.startsWith('em:'))).toEqual([]);
  });

  it('daily ceiling on sign-in email', async () => {
    const period = dayPeriod(testApp.deps.clock.now());
    await insertUsageCounter(testApp.deps.db, { name: 'email.signin.day', period, count: 2000 });
    await expectError(await start('paused@example.test'), 503, 'email_signin_paused');
    expect(testApp.fakes.mailer.sent).toHaveLength(0);
    expect(await challengeRows()).toHaveLength(0);

    await testApp.deps.db
      .update(usageCounters)
      .set({ count: 999 })
      .where(eq(usageCounters.name, 'email.signin.day'));
    await startOk('thousandth@example.test');
    const alerts = await queuedJobs(testApp.deps.db, 'ops.alert');
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.data).toEqual({
      kind: 'cost_projection',
      values: { line: 'signin_ceiling', value: 1000, projected: 1000, threshold: 1000 },
    });
    expect(alerts[0]?.singletonKey).toBe('cost:signin_ceiling');
    const names = await testApp.deps.db.execute<{ name: string }>(
      sql`select name from pgboss.job order by name`,
      'objects',
    );
    expect(names.map((row) => row.name)).toEqual(['ops.alert']);

    await startOk('after@example.test');
    expect(await counter('email.signin.day')).toBe(1001);
    expect(await queuedJobs(testApp.deps.db, 'ops.alert')).toHaveLength(1);
  });

  it('part of the ceiling is kept for addresses with an account, and no answer shows it', async () => {
    const period = dayPeriod(testApp.deps.clock.now());
    const known = await insertUser(testApp.deps.db, { email: 'member@example.test' });
    const knownEmail = known.email ?? '';
    await insertUsageCounter(testApp.deps.db, { name: 'email.signin.day', period, count: 1499 });

    // The last code a new address may have.
    await startOk('last@example.test');
    expect(testApp.fakes.mailer.codeFor('last@example.test')).toMatch(/^[0-9]{6}$/);
    expect(await counter('email.signin.day')).toBe(1500);

    // From here a new address gets the answer and no email, and counts nothing.
    const stranger = await start('stranger@example.test');
    const statements = testApp.statementCount();
    const member = await start(knownEmail);
    expect(testApp.statementCount()).toBe(statements);
    expect([stranger.status, member.status]).toEqual([200, 200]);
    const [strangerBody, memberBody] = [
      await stranger.json<StartResult>(),
      await member.json<StartResult>(),
    ];
    expect({ ...strangerBody, pendingToken: '' }).toEqual({ ...memberBody, pendingToken: '' });
    expect(strangerBody.pendingToken).toHaveLength(memberBody.pendingToken.length);
    expect(testApp.fakes.mailer.last('stranger@example.test')).toBeNull();
    expect(await counter('email.signin.day')).toBe(1501);

    // A wrong code answers both alike, a resend does too, and the account's own code works.
    const code = codeOf(knownEmail);
    await expectError(
      await verify(strangerBody.pendingToken, otherThan(code)),
      422,
      'code_invalid',
    );
    await expectError(await verify(memberBody.pendingToken, otherThan(code)), 422, 'code_invalid');
    testApp.deps.clock.advance(31 * SECOND_MS);
    for (const [email, pendingToken] of [
      ['stranger@example.test', strangerBody.pendingToken],
      [knownEmail, memberBody.pendingToken],
    ] as const) {
      expect((await startOk(email, { pendingToken })).pendingToken).toBe(pendingToken);
    }
    expect((await verify(memberBody.pendingToken, codeOf(knownEmail))).status).toBe(200);
  });

  it('a flood of new addresses leaves room for accounts, whose own ceiling still holds', async () => {
    const period = dayPeriod(testApp.deps.clock.now());
    const known = await insertUser(testApp.deps.db, { email: 'member@example.test' });
    await insertUsageCounter(testApp.deps.db, { name: 'email.signin.day', period, count: 1500 });
    for (let n = 0; n < 20; n += 1) {
      await startOk(`made-up-${String(n)}@example.test`);
    }
    expect(testApp.fakes.mailer.sent).toHaveLength(0);
    expect(await counter('email.signin.day')).toBe(1500);
    await startOk(known.email ?? '');
    expect(codeOf(known.email ?? '')).toMatch(/^[0-9]{6}$/);

    await testApp.deps.db
      .update(usageCounters)
      .set({ count: 2000 })
      .where(eq(usageCounters.name, 'email.signin.day'));
    await expectError(await start(known.email ?? ''), 503, 'email_signin_paused');
    await expectError(await start('new@example.test'), 503, 'email_signin_paused');
    expect(await counter('email.signin.day')).toBe(2000);
  });

  it('past the open part an account is answered before its email is sent', async () => {
    const period = dayPeriod(testApp.deps.clock.now());
    const known = await insertUser(testApp.deps.db, { email: 'member@example.test' });
    await insertUsageCounter(testApp.deps.db, { name: 'email.signin.day', period, count: 1500 });
    let refuse: (reason: Error) => void = () => undefined;
    const asked: string[] = [];
    const deps = {
      ...testApp.deps,
      mailer: {
        sendEmail: (message: EmailMessage): Promise<void> => {
          asked.push(...[message.to].flat());
          return new Promise((_resolve, reject) => {
            refuse = reject;
          });
        },
      },
    };
    const email = known.email ?? '';
    // The provider never answers, and the caller has its answer all the same.
    const result = await startEmailSignIn(deps, deps.env, {
      email,
      pendingToken: null,
      viewer: null,
      pressed: null,
      marks: [],
      now: deps.clock.now(),
    });
    expect(asked).toEqual([]);
    await vi.waitFor(() => {
      expect(asked).toEqual([email]);
    });
    refuse(new Error('fixture refusal'));
    await codeEmailsSettled(deps);
    const failed = testApp.logs.filter((line) => line.parsed['event'] === 'auth.code_send_failed');
    expect(failed).toHaveLength(1);
    expect(Object.keys(failed[0]?.parsed ?? {}).sort()).toEqual(STANDARD_LOG_KEYS);
    // The challenge stays, as a new address's does, so a resend can still bring a code.
    expect((await challengeRows())[0]?.pendingTokenHash).toBe(sha256Hex(result.pendingToken));
  });

  it('three emails a day per address from the part kept for accounts, and no answer shows it', async () => {
    const period = dayPeriod(testApp.deps.clock.now());
    const known = await insertUser(testApp.deps.db, { email: 'member@example.test' });
    const other = await insertUser(testApp.deps.db, { email: 'other@example.test' });
    const knownEmail = known.email ?? '';
    await insertUsageCounter(testApp.deps.db, { name: 'email.signin.day', period, count: 1500 });
    const answers: unknown[] = [];
    for (let n = 0; n < 5; n += 1) {
      if (n === 3) {
        // The limit of the hour ends, the one of the day does not.
        testApp.deps.clock.advance(HOUR_MS);
      }
      const statements: number[] = [];
      for (const email of ['stranger@example.test', knownEmail]) {
        const response = await start(email);
        statements.push(testApp.statementCount());
        answers.push([response.status, Object.keys(await response.json<StartResult>())]);
      }
      expect(statements[0], String(n)).toBe(statements[1]);
    }
    expect(new Set(answers.map((answer) => JSON.stringify(answer))).size).toBe(1);
    expect(testApp.fakes.mailer.sent.map((message) => message.to).flat()).toEqual([
      knownEmail,
      knownEmail,
      knownEmail,
    ]);
    expect(await counter('email.signin.day')).toBe(1503);
    // Another account still has its own three.
    await startOk(other.email ?? '');
    expect(codeOf(other.email ?? '')).toMatch(/^[0-9]{6}$/);
  });

  it('the codes of an address below the kept part are not counted against it', async () => {
    const period = dayPeriod(testApp.deps.clock.now());
    const known = await insertUser(testApp.deps.db, { email: 'member@example.test' });
    await insertUsageCounter(testApp.deps.db, { name: 'email.signin.day', period, count: 1497 });
    for (let n = 0; n < 3; n += 1) {
      await startOk(known.email ?? '');
    }
    expect(await counter('email.signin.day')).toBe(1500);
    testApp.deps.clock.advance(HOUR_MS);
    await startOk(known.email ?? '');
    expect(testApp.fakes.mailer.sent).toHaveLength(4);
  });

  it('one IPv6 network asks for at most 300 codes a day', async () => {
    const now = testApp.deps.clock.now();
    const network = networkHashOf(testApp.deps.keyRing, '2001:db8:5:1::1', now) ?? '';
    await insertRateCounter(testApp.deps.db, {
      key: `ip:${network}:network_auth_code:1d`,
      windowStart: new Date(`${dayPeriod(now)}T00:00:00.000Z`),
      count: 299,
    });
    await startOk('last-of-day@example.test', { ip: '2001:db8:5:1::1' });
    await expectError(
      await start('next@example.test', { ip: '2001:db8:5:2::1' }),
      429,
      'rate_limited',
    );
    await startOk('elsewhere@example.test', { ip: '2001:db8:6:1::1' });
  });

  it('one IPv6 network asks for at most 200 codes an hour, whatever its addresses', async () => {
    const now = testApp.deps.clock.now();
    const network = networkHashOf(testApp.deps.keyRing, '2001:db8:5:1::1', now) ?? '';
    await insertRateCounter(testApp.deps.db, {
      key: `ip:${network}:network_auth_code:1h`,
      windowStart: new Date(Math.floor(now.getTime() / HOUR_MS) * HOUR_MS),
      count: 199,
    });
    await startOk('last@example.test', { ip: '2001:db8:5:1::1' });
    const refused = await start('next@example.test', { ip: '2001:db8:5:2::1' });
    await expectError(refused, 429, 'rate_limited');
    expect(refused.headers.get('retry-after')).toBe(String(55 * 60));
    // Another network and an IPv4 address go on.
    await startOk('elsewhere@example.test', { ip: '2001:db8:6:1::1' });
    await startOk('fourth@example.test');
    // The refused address was not counted, so it keeps its own thirty.
    const own = addressHashOf(testApp.deps.keyRing, '2001:db8:5:2::1', now);
    const keys = await testApp.deps.db.select({ key: rateLimits.key }).from(rateLimits);
    expect(keys.map((row) => row.key)).not.toContain(`ip:${own}:auth_code:1h`);
  });

  it('a mailer failure leaves no new challenge', async () => {
    const email = 'failing@example.test';
    testApp.fakes.mailer.failNext('5xx');
    await expectError(await start(email), 503, 'unavailable');
    expect(await challengeRows()).toHaveLength(0);
    const failed = testApp.logs.filter((line) => line.parsed['event'] === 'auth.code_send_failed');
    expect(failed).toHaveLength(1);
    expect(failed[0]?.parsed['level']).toBe('warn');
    expect(Object.keys(failed[0]?.parsed ?? {}).sort()).toEqual(STANDARD_LOG_KEYS);

    const first = await startOk(email);
    testApp.deps.clock.advance(31 * SECOND_MS);
    testApp.fakes.mailer.failNext('5xx');
    await expectError(await start(email, { pendingToken: first.pendingToken }), 503, 'unavailable');
    const rows = await challengeRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.pendingTokenHash).toBe(sha256Hex(first.pendingToken));
  });

  it('idempotency key and counters', async () => {
    const email = 'counted@example.test';
    const first = await startOk(email);
    const [row] = await challengeRows();
    expect(testApp.fakes.mailer.sent.map((message) => message.idempotencyKey)).toEqual([
      `signin-${row?.id ?? ''}-1`,
    ]);
    expect(await counter('email.day')).toBe(1);
    expect(await counter('email.month')).toBe(1);
    expect(await counter('email.signin.day')).toBe(1);
    testApp.deps.clock.advance(31 * SECOND_MS);
    await startOk(email, { pendingToken: first.pendingToken });
    expect(testApp.fakes.mailer.sent.map((message) => message.idempotencyKey)).toEqual([
      `signin-${row?.id ?? ''}-1`,
      `signin-${row?.id ?? ''}-2`,
    ]);
    expect(await counter('email.day')).toBe(2);
    expect(await counter('email.signin.day')).toBe(2);
  });

  it('review account', async () => {
    const reviewCode = newEmailCode();
    testApp = await createTestApp({
      env: { REVIEW_SIGNIN_EMAILS: 'review@example.test', REVIEW_SIGNIN_CODE: reviewCode },
    });
    const first = await startOk('Review@Example.test');
    expect(testApp.fakes.mailer.sent).toHaveLength(0);
    expect(await counter('email.signin.day')).toBeNull();
    const [row] = await challengeRows();
    expect(row?.email).toBe('review@example.test');
    const signedIn = await verify(first.pendingToken, reviewCode);
    expect(signedIn.status).toBe(200);
    await startOk('review@example.test');
    await startOk('review@example.test');
    await expectError(await start('review@example.test'), 429, 'rate_limited');
    expect(testApp.fakes.mailer.sent).toHaveLength(0);
  });

  it('a malformed email', async () => {
    const malformed = await expectError(await start('not-an-email'), 400, 'invalid_request');
    expect(malformed.error.fields).toEqual({ email: 'invalid_format' });
    const longest = `${'a'.repeat(242)}@example.test`;
    expect(longest).toHaveLength(255);
    const tooLong = await expectError(await start(longest), 400, 'invalid_request');
    expect(tooLong.error.fields).toEqual({ email: 'too_long' });
    const badToken = await expectError(
      await start('token@example.test', { pendingToken: 'short' }),
      400,
      'invalid_request',
    );
    expect(badToken.error.fields).toEqual({ pendingToken: 'invalid_format' });
    expect(testApp.fakes.mailer.sent).toHaveLength(0);
    await startOk('  Person@Example.TEST ');
    const rows = await challengeRows();
    expect(rows.map((row) => row.email)).toEqual(['person@example.test']);
    expect(codeOf('person@example.test')).toMatch(/^[0-9]{6}$/);
  });

  it('a web request without Origin is refused', async () => {
    await expectError(
      await start('web@example.test', { client: 'web/1.4.0', origin: null }),
      403,
      'origin_rejected',
    );
    expect(testApp.fakes.mailer.sent).toHaveLength(0);
    const phone = await start('phone@example.test', { client: 'ios/1.4.0', origin: null });
    expect(phone.status).toBe(200);
  });

  it('a marker email never reaches a log line', async () => {
    const email = `person.${marker()}@example.test`;
    const result = await startOk(email);
    const code = codeOf(email.toLowerCase());
    const signedIn = await verify(result.pendingToken, code);
    expect(signedIn.status).toBe(200);
    expect(testApp.logs.length).toBeGreaterThan(0);
    for (const line of testApp.logs) {
      expect(line.raw).not.toContain(marker());
      expect(line.raw).not.toContain(marker().toLowerCase());
      expect(line.raw).not.toContain('@example.test');
      expect(line.raw).not.toContain(result.pendingToken);
      expect(line.raw).not.toContain(code);
    }
  });
});
