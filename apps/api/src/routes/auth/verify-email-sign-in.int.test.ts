import {
  appEvents,
  authIdentities,
  bannedIdentities,
  emailCodes,
  lockIdentityHashes,
  rateLimits,
  sessions,
  userConsents,
  users,
} from '@citizenrun/db';
import { insertBannedIdentity, insertPasskey, insertUser } from '@citizenrun/db/testing';
import {
  LEGAL_VERSIONS,
  LEGAL_VERSIONS_ENOUGH,
  MeSchema,
  SENSITIVE_RECENT_SIGNIN_MS,
} from '@citizenrun/shared';
import type { SessionInfo } from '@citizenrun/shared';
import {
  keyedHash,
  keyedHashCandidates,
  newEmailCode,
  randomToken,
} from '@citizenrun/shared/crypto';
import { marker } from '@citizenrun/shared/testing';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { addressHashOf } from '../../middleware/rate-limit.ts';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { insertEmailCode, insertIdentity, insertSession } from '../../testing/factories.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-AUTH-02: TEST-api-AUTH, TEST-auth-email, TEST-sessions, TEST-flags and the cases of CTL-12,
// CTL-14, CTL-16, CTL-46, CTL-76 and INV-24.
const VERIFY = '/v1/auth/email/verify';
const START = '/v1/auth/email/start';
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const NINETY_DAYS_S = 7_776_000;
const STANDARD_LOG_KEYS = ['event', 'level', 'service', 'time'];
const FLAG_CACHE_MS = 30_000;
const PER_ADDRESS_HOURLY = 60;
// Thirty new accounts a UTC day per address (SIGNUPS_PER_ADDRESS_PER_DAY).
const SIGNUPS_PER_DAY = 30;

type Signup = {
  age: { method: 'none' | 'store_signal'; sourceTier: 'confirmed' | 'declared' | null };
  agreements: { termsVersion: string; contentPolicyVersion: string; privacyPolicyVersion: string };
  state?: string;
};

function signup(overrides: Partial<Signup> = {}): Signup {
  return {
    age: { method: 'none', sourceTier: null },
    agreements: {
      termsVersion: LEGAL_VERSIONS.terms,
      contentPolicyVersion: LEGAL_VERSIONS.content_policy,
      privacyPolicyVersion: LEGAL_VERSIONS.privacy_policy,
    },
    ...overrides,
  };
}

type Envelope = { error: { code: string; message: string; fields: Record<string, string> } };

let nextHost = 1;
function freshIp(): string {
  const ip = `198.51.100.${String(nextHost)}`;
  nextHost += 1;
  return ip;
}

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  // Noon UTC of the test's day, so no case crosses an hour or a day window.
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(new Date(Math.floor(now.getTime() / DAY_MS) * DAY_MS + 12 * HOUR_MS));
});

/** A sign-in of this very moment, by the clock of the app and not by the database's. */
function signInNow(user: { id: string }) {
  const { db, clock } = testApp.deps;
  return signIn(db, user, 'bearer', { authenticatedAt: clock.now() });
}

/** A live challenge for `email`, ten minutes from the test clock, with a code made here. */
async function challenge(email: string, options: { code?: string; expiresAt?: Date } = {}) {
  const now = testApp.deps.clock.now();
  const code = options.code ?? newEmailCode();
  const { row, pendingToken } = await insertEmailCode(testApp.deps.db, testApp.deps.keyRing, {
    email,
    code,
    expiresAt: options.expiresAt ?? new Date(now.getTime() + 10 * MINUTE_MS),
    lastSentAt: now,
  });
  return { row, pendingToken, code };
}

function verify(
  body: Record<string, unknown>,
  options: TestRequestOptions = {},
): Promise<TestResponse> {
  return testApp.request.post(VERIFY, { ip: freshIp(), body, ...options });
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

async function expectSignedIn(response: TestResponse): Promise<SessionInfo> {
  expect(response.status).toBe(200);
  const body = await response.json<SessionInfo>();
  MeSchema.parse(body.me);
  return body;
}

function otherThan(code: string): string {
  return code === '000000' ? '000001' : '000000';
}

async function challengeRow(id: string) {
  const [row] = await testApp.deps.db.select().from(emailCodes).where(eq(emailCodes.id, id));
  return row;
}

async function userByEmail(email: string) {
  const [row] = await testApp.deps.db.select().from(users).where(eq(users.email, email));
  return row;
}

async function sessionsOf(userId: string) {
  return testApp.deps.db.select().from(sessions).where(eq(sessions.userId, userId));
}

async function userCount(): Promise<number> {
  return (await testApp.deps.db.select({ id: users.id }).from(users)).length;
}

describe('POST /v1/auth/email/verify', () => {
  it('ok', async () => {
    const { pendingToken, code } = await challenge('ok@example.test');
    const response = await verify({ pendingToken, code, signup: signup() });
    const info = await expectSignedIn(response);
    expect(Object.keys(info).sort()).toEqual(['created', 'expiresAt', 'mark', 'me', 'token']);
    expect(info.created).toBe(true);
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  it('signs up a new email', async () => {
    const email = 'new@example.test';
    const { row, pendingToken, code } = await challenge(email);
    const info = await expectSignedIn(await verify({ pendingToken, code, signup: signup() }));
    expect(info.created).toBe(true);
    expect(info.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const now = testApp.deps.clock.now();
    const user = await userByEmail(email);
    expect(user).toMatchObject({
      onboardingStep: 'photo',
      ageMethod: 'none',
      ageResult: null,
      ageSourceTier: null,
      ageCheckedAt: now,
      email,
      locale: 'en',
      role: 'user',
      status: 'active',
      handle: null,
    });
    expect(info.me.id).toBe(user?.id);
    expect(info.me.signInMethods).toEqual(['email']);
    expect(info.me.consents.needed).toEqual([]);
    expect(info.me.consents).not.toHaveProperty('aiScreening');
    const consents = await testApp.deps.db
      .select()
      .from(userConsents)
      .where(eq(userConsents.userId, user?.id ?? ''));
    expect(
      consents
        .map((consent) => [consent.kind, consent.version, consent.granted, consent.platform])
        .sort(),
    ).toEqual(
      [
        ['terms', LEGAL_VERSIONS.terms, true, 'ios'],
        ['content_policy', LEGAL_VERSIONS.content_policy, true, 'ios'],
        ['privacy_policy', LEGAL_VERSIONS.privacy_policy, true, 'ios'],
      ].sort(),
    );
    // Each acceptance carries its own time.
    for (const consent of consents) {
      expect(consent.createdAt, consent.kind).toBeInstanceOf(Date);
    }
    const events = await testApp.deps.db.select().from(appEvents);
    expect(events.map((event) => [event.name, event.userId, event.props, event.platform])).toEqual([
      ['account_created', user?.id, { method: 'email' }, 'ios'],
    ]);
    // signs in and deletes the code
    expect(await challengeRow(row.id)).toBeUndefined();
    const [session] = await sessionsOf(user?.id ?? '');
    expect(session?.authenticatedAt).toEqual(now);
    expect(info.expiresAt).toBe(session?.expiresAt.toISOString());
  });

  it('new users carry the age record', async () => {
    const { row, pendingToken, code } = await challenge('age@example.test');
    await expectError(await verify({ pendingToken, code }), 422, 'signup_details_required');
    expect((await challengeRow(row.id))?.attempts).toBe(0);
    expect(await userCount()).toBe(0);
    expect(await testApp.deps.db.select().from(sessions)).toEqual([]);
    const info = await expectSignedIn(await verify({ pendingToken, code, signup: signup() }));
    expect(info.created).toBe(true);
    expect(info.me.age).toEqual({
      method: 'none',
      sourceTier: null,
      checkedAt: testApp.deps.clock.now().toISOString(),
    });
  });

  it('outdated agreement', async () => {
    const { row, pendingToken, code } = await challenge('outdated@example.test');
    const old = signup();
    old.agreements.termsVersion = '2000-01-01';
    await expectError(
      await verify({ pendingToken, code, signup: old }),
      422,
      'consent_version_outdated',
    );
    expect((await challengeRow(row.id))?.attempts).toBe(0);
    expect(await userCount()).toBe(0);
  });

  it('an app that was built before the newest texts signs up, and the newest are recorded', async () => {
    const { pendingToken, code } = await challenge('older-app@example.test');
    const older = signup();
    older.agreements = {
      termsVersion: LEGAL_VERSIONS_ENOUGH.terms,
      contentPolicyVersion: LEGAL_VERSIONS_ENOUGH.content_policy,
      privacyPolicyVersion: LEGAL_VERSIONS_ENOUGH.privacy_policy,
    };
    const info = await expectSignedIn(await verify({ pendingToken, code, signup: older }));
    expect(info.created).toBe(true);
    expect(info.me.consents.needed).toEqual([]);
    expect(info.me.consents.terms.agreedVersion).toBe(LEGAL_VERSIONS.terms);
    expect(info.me.consents.contentPolicy.agreedVersion).toBe(LEGAL_VERSIONS.content_policy);
    expect(info.me.consents.privacyPolicy.agreedVersion).toBe(LEGAL_VERSIONS.privacy_policy);
  });

  it('no store signal on the web', async () => {
    const { row, pendingToken, code } = await challenge('store@example.test');
    const store = signup({ age: { method: 'store_signal', sourceTier: 'confirmed' } });
    const refused = await expectError(
      await verify({ pendingToken, code, signup: store }, { client: 'web/1.4.0' }),
      400,
      'invalid_request',
    );
    expect(refused.error.fields).toEqual({ 'signup.age.method': 'not_allowed' });
    expect((await challengeRow(row.id))?.attempts).toBe(0);
    expect(await userCount()).toBe(0);
  });

  it('five attempts', async () => {
    const first = await challenge('four@example.test');
    for (let n = 0; n < 4; n += 1) {
      await expectError(
        await verify({
          pendingToken: first.pendingToken,
          code: otherThan(first.code),
          signup: signup(),
        }),
        422,
        'code_invalid',
      );
    }
    await expectSignedIn(
      await verify({ pendingToken: first.pendingToken, code: first.code, signup: signup() }),
    );

    const second = await challenge('five@example.test');
    const wrong = {
      pendingToken: second.pendingToken,
      code: otherThan(second.code),
      signup: signup(),
    };
    for (let n = 0; n < 4; n += 1) {
      await expectError(await verify(wrong), 422, 'code_invalid');
    }
    expect((await challengeRow(second.row.id))?.attempts).toBe(4);
    await expectError(await verify(wrong), 422, 'code_attempts_exhausted');
    expect(await challengeRow(second.row.id)).toBeUndefined();
    await expectError(
      await verify({ pendingToken: second.pendingToken, code: second.code, signup: signup() }),
      422,
      'code_expired',
    );
  });

  it('expires in 10 minutes', async () => {
    const now = testApp.deps.clock.now();
    const { row, pendingToken, code } = await challenge('expired@example.test', {
      expiresAt: new Date(now.getTime() - SECOND_MS),
    });
    await expectError(await verify({ pendingToken, code, signup: signup() }), 422, 'code_expired');
    expect(await challengeRow(row.id)).toBeUndefined();
  });

  it('verify needs the pending token', async () => {
    const a = await challenge('token-a@example.test');
    let codeB = newEmailCode();
    while (codeB === a.code) {
      codeB = newEmailCode();
    }
    const b = await challenge('token-b@example.test', { code: codeB });
    await expectError(
      await verify({ pendingToken: a.pendingToken, code: b.code, signup: signup() }),
      422,
      'code_invalid',
    );
    expect((await challengeRow(a.row.id))?.attempts).toBe(1);
    expect((await challengeRow(b.row.id))?.attempts).toBe(0);
    await expectError(
      await verify({ pendingToken: randomToken(), code: a.code, signup: signup() }),
      422,
      'code_expired',
    );
    expect(await userCount()).toBe(0);
  });

  it('an existing email signs in', async () => {
    const user = await insertUser(testApp.deps.db, { email: 'existing@example.test' });
    const { pendingToken, code } = await challenge('existing@example.test');
    const info = await expectSignedIn(await verify({ pendingToken, code }));
    expect(info.created).toBe(false);
    expect(info.me.id).toBe(user.id);
    expect(await userCount()).toBe(1);
    expect(await testApp.deps.db.select().from(appEvents)).toEqual([]);
    expect(await queuedJobs(testApp.deps.db, 'notify.email')).toEqual([]);
  });

  it('a completed email code signs in to the user holding that email, with a notice when a method is attached', async () => {
    const email = 'apple-user@example.test';
    const user = await insertUser(testApp.deps.db, { email });
    await testApp.deps.db.delete(authIdentities).where(eq(authIdentities.userId, user.id));
    await insertIdentity(testApp.deps.db, {
      userId: user.id,
      provider: 'apple',
      subject: 'fixture-apple-subject-1',
      email,
    });
    const { pendingToken, code } = await challenge(email);
    const info = await expectSignedIn(await verify({ pendingToken, code }));
    expect(info.created).toBe(false);
    expect(info.me.id).toBe(user.id);
    expect(info.me.signInMethods).toEqual(['apple', 'email']);
    const identities = await testApp.deps.db
      .select()
      .from(authIdentities)
      .where(eq(authIdentities.userId, user.id));
    expect(identities.map((identity) => [identity.provider, identity.subject]).sort()).toEqual([
      ['apple', 'fixture-apple-subject-1'],
      ['email', email],
    ]);
    const jobs = await queuedJobs(testApp.deps.db, 'notify.email');
    expect(jobs.map((job) => job.data)).toEqual([
      { template: 'signin_method_added', userId: user.id, provider: 'email' },
    ]);
    expect(await userCount()).toBe(1);
  });

  it('the web never sees the token, and cookie attributes', async () => {
    const web = await challenge('web@example.test');
    const response = await verify(
      { pendingToken: web.pendingToken, code: web.code, signup: signup() },
      { client: 'web/1.4.0' },
    );
    const info = await expectSignedIn(response);
    expect(info.token).toBeNull();
    const cookies = response.headers.getSetCookie();
    // The other one is the mark of the address (D-1242).
    expect(cookies.map((line) => line.split('=')[0]?.slice(0, 15)).sort()).toEqual([
      '__Host-os_mark_',
      '__Host-os_sessi',
    ]);
    const cookie = cookies.find((line) => line.startsWith('__Host-os_session=')) ?? '';
    const [pair, ...attributes] = cookie.split(';').map((part) => part.trim());
    expect(pair).toMatch(/^__Host-os_session=[A-Za-z0-9_-]{43}$/);
    expect(attributes.sort()).toEqual(
      ['HttpOnly', `Max-Age=${String(NINETY_DAYS_S)}`, 'Path=/', 'SameSite=Lax', 'Secure'].sort(),
    );
    expect(cookie).not.toMatch(/domain/i);
    expect(info.me.session.platform).toBe('web');

    const phone = await challenge('phone@example.test');
    const phoneResponse = await verify({
      pendingToken: phone.pendingToken,
      code: phone.code,
      signup: signup(),
    });
    const phoneInfo = await expectSignedIn(phoneResponse);
    expect(phoneInfo.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(phoneResponse.headers.get('set-cookie')).toBeNull();
  });

  it('reauth', async () => {
    const user = await insertUser(testApp.deps.db, { email: 'reauth@example.test' });
    const earlier = new Date(testApp.deps.clock.now().getTime() - 2 * HOUR_MS);
    const auth = await signIn(testApp.deps.db, user, 'bearer', { authenticatedAt: earlier });
    const [old] = await sessionsOf(user.id);
    const own = await challenge('reauth@example.test');
    const info = await expectSignedIn(
      await verify({ pendingToken: own.pendingToken, code: own.code, intent: 'reauth' }, { auth }),
    );
    expect(info.created).toBe(false);
    const after = await sessionsOf(user.id);
    expect(after).toHaveLength(1);
    expect(after[0]?.id).not.toBe(old?.id);
    expect(after[0]?.authenticatedAt).toEqual(testApp.deps.clock.now());
    const fresh: TestAuth = { kind: 'bearer', token: info.token ?? '' };

    const other = await insertUser(testApp.deps.db, { email: 'other@example.test' });
    const theirs = await challenge('other@example.test');
    await expectError(
      await verify(
        { pendingToken: theirs.pendingToken, code: theirs.code, intent: 'reauth' },
        { auth: fresh },
      ),
      409,
      'reauth_mismatch',
    );
    expect(await challengeRow(theirs.row.id)).toBeUndefined();
    expect(await sessionsOf(user.id)).toHaveLength(1);
    expect(await sessionsOf(other.id)).toEqual([]);

    const unknown = await challenge('nobody@example.test');
    await expectError(
      await verify(
        {
          pendingToken: unknown.pendingToken,
          code: unknown.code,
          intent: 'reauth',
          signup: signup(),
        },
        { auth: fresh },
      ),
      409,
      'reauth_mismatch',
    );
    expect(await userByEmail('nobody@example.test')).toBeUndefined();

    const loggedOut = await challenge('reauth@example.test');
    await expectError(
      await verify({
        pendingToken: loggedOut.pendingToken,
        code: loggedOut.code,
        intent: 'reauth',
      }),
      401,
      'unauthenticated',
    );
    expect((await challengeRow(loggedOut.row.id))?.attempts).toBe(0);
  });

  it('add email', async () => {
    const user = await insertUser(testApp.deps.db, { email: null });
    const auth = await signInNow(user);
    const [session] = await sessionsOf(user.id);
    const { row, pendingToken, code } = await challenge('added@example.test');
    const response = await verify({ pendingToken, code, intent: 'add_email' }, { auth });
    const info = await expectSignedIn(response);
    expect(info.token).toBeNull();
    expect(info.created).toBe(false);
    expect(info.expiresAt).toBe(session?.expiresAt.toISOString());
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(info.me.email).toBe('added@example.test');
    expect((await userByEmail('added@example.test'))?.id).toBe(user.id);
    const identities = await testApp.deps.db
      .select()
      .from(authIdentities)
      .where(eq(authIdentities.userId, user.id));
    expect(
      identities.map((identity) => [identity.provider, identity.subject, identity.emailVerified]),
    ).toEqual([['email', 'added@example.test', true]]);
    expect((await sessionsOf(user.id)).map((kept) => kept.id)).toEqual([session?.id]);
    expect(await challengeRow(row.id)).toBeUndefined();
    const jobs = await queuedJobs(testApp.deps.db, 'notify.email');
    expect(jobs.map((job) => job.data)).toEqual([
      { template: 'signin_method_added', userId: user.id, provider: 'email' },
    ]);

    const holder = await insertUser(testApp.deps.db, { email: 'held@example.test' });
    const second = await insertUser(testApp.deps.db, { email: null });
    const secondAuth = await signInNow(second);
    const held = await challenge('held@example.test');
    await expectError(
      await verify(
        { pendingToken: held.pendingToken, code: held.code, intent: 'add_email' },
        { auth: secondAuth },
      ),
      409,
      'email_in_use',
    );
    expect((await userByEmail('held@example.test'))?.id).toBe(holder.id);
    expect(await challengeRow(held.row.id)).toBeDefined();

    const withEmail = await insertUser(testApp.deps.db, { email: 'has@example.test' });
    const withEmailAuth = await signInNow(withEmail);
    const extra = await challenge('extra@example.test');
    await expectError(
      await verify(
        { pendingToken: extra.pendingToken, code: extra.code, intent: 'add_email' },
        { auth: withEmailAuth },
      ),
      409,
      'email_already_set',
    );
    expect((await userByEmail('has@example.test'))?.id).toBe(withEmail.id);
    expect(await queuedJobs(testApp.deps.db, 'notify.email')).toHaveLength(1);
  });

  it.each(['email', 'subject'] as const)(
    'a banned %s cannot be added to an account, and only its code says so',
    async (kind) => {
      const email = `banned-add-${kind}@example.test`;
      await insertBannedIdentity(testApp.deps.db, {
        identityHash: keyedHash(
          testApp.deps.keyRing,
          kind === 'email' ? { kind, email } : { kind, provider: 'email', subject: email },
        ),
        kind,
        reason: 'under_18',
      });
      const user = await insertUser(testApp.deps.db, { email: null });
      const auth = await signInNow(user);
      const { row, pendingToken, code } = await challenge(email);
      await expectError(
        await verify({ pendingToken, code: otherThan(code), intent: 'add_email' }, { auth }),
        422,
        'code_invalid',
      );
      await expectError(
        await verify({ pendingToken, code, intent: 'add_email' }, { auth }),
        403,
        'account_banned',
      );
      // The proved code is spent; the account is as it was.
      expect(await challengeRow(row.id)).toBeUndefined();
      const [kept] = await testApp.deps.db.select().from(users).where(eq(users.id, user.id));
      expect(kept).toMatchObject({ email: null, status: 'active', suspendedAt: null });
      const identities = await testApp.deps.db
        .select()
        .from(authIdentities)
        .where(eq(authIdentities.userId, user.id));
      expect(identities).toEqual([]);
      expect(await queuedJobs(testApp.deps.db, 'notify.email')).toEqual([]);
    },
  );

  it('an address whose ban is being written cannot be added, and holds no account row', async () => {
    const { db, keyRing } = testApp.deps;
    const email = 'late-add@example.test';
    const user = await insertUser(db, { email: null });
    const auth = await signInNow(user);
    const { pendingToken, code } = await challenge(email);
    const ban = { kind: 'email', email } as const;
    const answer = await db.transaction(async (tx) => {
      await lockIdentityHashes(tx, keyedHashCandidates(keyRing, ban));
      const waiting = verify({ pendingToken, code, intent: 'add_email' }, { auth });
      await vi.waitFor(async () => {
        const [row] = await db.execute<{ count: number }>(
          sql`select count(*)::int as count from pg_stat_activity
              where datname = current_database() and wait_event_type = 'Lock'`,
          'objects',
        );
        expect(row?.count).toBeGreaterThan(0);
      }, 10_000);
      // It waits for the address before it locks the account.
      await tx.execute(sql`select id from users where id = ${user.id} for update nowait`);
      await tx.insert(bannedIdentities).values({
        identityHash: keyedHash(keyRing, ban),
        kind: 'email',
        reason: 'content_policy',
      });
      return { waiting };
    });
    await expectError(await answer.waiting, 403, 'account_banned');
    expect(await userByEmail(email)).toBeUndefined();
  });

  it('add_email takes a recent sign-in, and a refusal keeps the code', async () => {
    const user = await insertUser(testApp.deps.db, { email: null });
    const createdAt = testApp.deps.clock.now();
    const { token } = await insertSession(testApp.deps.db, {
      userId: user.id,
      platform: 'android',
      authenticatedAt: new Date(createdAt.getTime() - 12 * HOUR_MS),
      createdAt,
    });
    const { row, pendingToken, code } = await challenge('restored@example.test');
    const body = { pendingToken, code, intent: 'add_email' };
    await expectError(
      await verify(body, { auth: { kind: 'bearer', token } }),
      403,
      'recent_sign_in_required',
    );
    // A wrong code gets the same answer and costs no attempt.
    await expectError(
      await verify({ ...body, code: otherThan(code) }, { auth: { kind: 'bearer', token } }),
      403,
      'recent_sign_in_required',
    );
    expect((await challengeRow(row.id))?.attempts).toBe(0);
    expect(await userByEmail('restored@example.test')).toBeUndefined();

    // So does a session that began with a sign-in, once that is 15 minutes ago.
    const sessionOf = async (signedInAt: Date) => {
      const { token: own } = await insertSession(testApp.deps.db, {
        userId: user.id,
        platform: 'android',
        authenticatedAt: signedInAt,
        createdAt: signedInAt,
      });
      return { auth: { kind: 'bearer', token: own } } as const;
    };
    const lapsed = new Date(createdAt.getTime() - SENSITIVE_RECENT_SIGNIN_MS);
    await expectError(await verify(body, await sessionOf(lapsed)), 403, 'recent_sign_in_required');
    expect((await challengeRow(row.id))?.attempts).toBe(0);

    // A second later it is still recent, and the same code adds the address.
    const info = await expectSignedIn(
      await verify(body, await sessionOf(new Date(lapsed.getTime() + 1000))),
    );
    expect(info.me.email).toBe('restored@example.test');
  });

  it('add_email takes a way that is old enough or the oldest, and ten addresses a day', async () => {
    const { db, clock } = testApp.deps;
    const user = await insertUser(db, { email: null });
    const now = clock.now();
    const daysAgo = (days: number) => new Date(now.getTime() - days * 24 * HOUR_MS);
    await insertPasskey(db, { userId: user.id, createdAt: daysAgo(30) });
    const sessionWith = async (waySince: Date) => {
      const { token } = await insertSession(db, {
        userId: user.id,
        authenticatedAt: now,
        waySince,
      });
      return { auth: { kind: 'bearer', token } } as const;
    };
    const { row, pendingToken, code } = await challenge('new-one@example.test');
    const body = { pendingToken, code, intent: 'add_email' };
    const young = await sessionWith(daysAgo(6));
    await expectError(await verify(body, young), 403, 'older_way_in_required');
    await expectError(
      await verify({ ...body, code: otherThan(code) }, young),
      403,
      'older_way_in_required',
    );
    expect((await challengeRow(row.id))?.attempts).toBe(0);
    const old = await sessionWith(daysAgo(7));
    await expectSignedIn(await verify(body, old));

    const takeOff = async () => {
      await db.delete(authIdentities).where(eq(authIdentities.userId, user.id));
      await db.update(users).set({ email: null }).where(eq(users.id, user.id));
    };
    const addAnother = async (which: number) => {
      const next = await challenge(`number-${String(which)}@example.test`);
      const { pendingToken: token, code: digits } = next;
      return verify({ pendingToken: token, code: digits, intent: 'add_email' }, old);
    };
    for (let added = 2; added <= 10; added += 1) {
      await takeOff();
      await expectSignedIn(await addAnother(added));
    }
    await takeOff();
    await expectError(await addAnother(11), 429, 'rate_limited');
    expect(await userByEmail('number-11@example.test')).toBeUndefined();
  });

  it('a sign-in replaces the carried session', async () => {
    const carried = await insertUser(testApp.deps.db, { email: 'carried@example.test' });
    const auth = await signIn(testApp.deps.db, carried, 'cookie');
    const [carriedSession] = await sessionsOf(carried.id);
    const target = await insertUser(testApp.deps.db, { email: 'target@example.test' });
    const { pendingToken, code } = await challenge('target@example.test');
    const info = await expectSignedIn(await verify({ pendingToken, code }, { auth }));
    expect(info.me.id).toBe(target.id);
    const [gone] = await testApp.deps.db
      .select()
      .from(sessions)
      .where(eq(sessions.id, carriedSession?.id ?? ''));
    expect(gone).toBeUndefined();
    expect(await sessionsOf(target.id)).toHaveLength(1);
  });

  it('admin from ADMIN_EMAILS only when verified', async () => {
    const { pendingToken, code } = await challenge('admin@example.test');
    const info = await expectSignedIn(await verify({ pendingToken, code, signup: signup() }));
    expect(info.me.role).toBe('admin');
    expect((await userByEmail('admin@example.test'))?.role).toBe('admin');
    const lines = testApp.logs.filter((line) => line.parsed['event'] === 'auth.admin_bootstrap');
    expect(lines).toHaveLength(1);
    expect(lines[0]?.parsed['level']).toBe('info');
    expect(lines[0]?.parsed['userId']).toBe(info.me.id);
    expect(Object.keys(lines[0]?.parsed ?? {}).sort()).toEqual(
      [...STANDARD_LOG_KEYS, 'userId'].sort(),
    );
    expect(Object.keys(info.me.session).sort()).toEqual(
      ['authenticatedAt', 'expiresAt', 'platform', 'sensitiveActionsUntil'].sort(),
    );
    expect('adminActionsUntil' in info.me.session).toBe(false);

    // Another sign-in of the same admin promotes nothing and logs nothing more.
    const again = await challenge('admin@example.test');
    await expectSignedIn(await verify({ pendingToken: again.pendingToken, code: again.code }));
    expect(
      testApp.logs.filter((line) => line.parsed['event'] === 'auth.admin_bootstrap'),
    ).toHaveLength(1);

    const plain = await challenge('plain@example.test');
    const plainInfo = await expectSignedIn(
      await verify({ pendingToken: plain.pendingToken, code: plain.code, signup: signup() }),
    );
    expect(plainInfo.me.role).toBe('user');
  });

  it('no sign-in while deleting', async () => {
    await insertUser(testApp.deps.db, {
      email: 'deleting@example.test',
      status: 'deleting',
      deletionRequestedAt: testApp.deps.clock.now(),
    });
    const deleting = await challenge('deleting@example.test');
    await expectError(
      await verify({ pendingToken: deleting.pendingToken, code: deleting.code }),
      403,
      'account_deleting',
    );
    expect(await challengeRow(deleting.row.id)).toBeUndefined();
    expect(await testApp.deps.db.select().from(sessions)).toEqual([]);

    await insertUser(testApp.deps.db, {
      email: 'suspended@example.test',
      status: 'suspended',
      suspendedAt: testApp.deps.clock.now(),
      suspendedReason: 'spam',
    });
    const suspended = await challenge('suspended@example.test');
    const info = await expectSignedIn(
      await verify({ pendingToken: suspended.pendingToken, code: suspended.code }),
    );
    expect(info.me.status).toBe('suspended');
    expect(info.me.suspension?.reason).toBe('spam');
  });

  it('a banned email blocks a new email-code account', async () => {
    const email = 'banned-sign-up@example.test';
    await insertBannedIdentity(testApp.deps.db, {
      identityHash: keyedHash(testApp.deps.keyRing, { kind: 'email', email }),
      kind: 'email',
      reason: 'content_policy',
    });
    const before = await userCount();
    const { row, pendingToken, code } = await challenge(email);
    await expectError(
      await verify({ pendingToken, code, signup: signup() }),
      403,
      'account_banned',
    );
    expect(await userByEmail(email)).toBeUndefined();
    expect(await userCount()).toBe(before);
    expect(await testApp.deps.db.select().from(sessions)).toEqual([]);
    // The proved code is spent, as for every refusal of the resolution.
    expect(await challengeRow(row.id)).toBeUndefined();
  });

  it('signups_open off refuses a new email and still signs in an existing user', async () => {
    await testApp.deps.db.execute(
      sql`update app_flags set enabled = false, message = 'Fixture pause message.' where key = 'signups_open'`,
    );
    testApp.deps.clock.advance(FLAG_CACHE_MS);
    const before = await userCount();
    const fresh = await challenge('closed-new@example.test');
    await expectError(
      await verify({ pendingToken: fresh.pendingToken, code: fresh.code, signup: signup() }),
      403,
      'signups_closed',
    );
    expect(await userCount()).toBe(before);
    expect(await userByEmail('closed-new@example.test')).toBeUndefined();
    // A creation-check refusal changes nothing: the challenge stays for a retry.
    expect(await challengeRow(fresh.row.id)).toBeDefined();

    const holder = await insertUser(testApp.deps.db, { email: 'closed-holder@example.test' });
    const existing = await challenge('closed-holder@example.test');
    const info = await expectSignedIn(
      await verify({ pendingToken: existing.pendingToken, code: existing.code }),
    );
    expect(info.me.id).toBe(holder.id);
    expect(info.me.flags.signupsOpen).toEqual({
      enabled: false,
      message: 'Fixture pause message.',
    });
  });

  it('per-state sign-up rule, and per-state rules at sign-up', async () => {
    const atDefault = await challenge('default@example.test');
    await expectSignedIn(
      await verify({
        pendingToken: atDefault.pendingToken,
        code: atDefault.code,
        signup: signup(),
      }),
    );
    await testApp.deps.db.execute(
      sql`update state_rules set signup = 'withhold' where state = 'MS'`,
    );
    testApp.deps.clock.advance(FLAG_CACHE_MS);

    const stateless = await challenge('stateless@example.test');
    const required = await expectError(
      await verify({
        pendingToken: stateless.pendingToken,
        code: stateless.code,
        signup: signup(),
      }),
      400,
      'invalid_request',
    );
    expect(required.error.fields).toEqual({ 'signup.state': 'required' });
    await expectError(
      await verify({
        pendingToken: stateless.pendingToken,
        code: stateless.code,
        signup: signup({ state: 'MS' }),
      }),
      403,
      'unavailable_in_state',
    );
    expect(await userByEmail('stateless@example.test')).toBeUndefined();
    expect((await challengeRow(stateless.row.id))?.attempts).toBe(0);
    await expectSignedIn(
      await verify({
        pendingToken: stateless.pendingToken,
        code: stateless.code,
        signup: signup({ state: 'TX' }),
      }),
    );

    await testApp.deps.db.execute(
      sql`update state_rules set age_method = 'store_signal_required' where state = 'TX'`,
    );
    testApp.deps.clock.advance(FLAG_CACHE_MS);
    const texan = await challenge('texan@example.test');
    await expectError(
      await verify({
        pendingToken: texan.pendingToken,
        code: texan.code,
        signup: signup({ state: 'TX' }),
      }),
      422,
      'age_signal_required',
    );
    expect(await userByEmail('texan@example.test')).toBeUndefined();
    // The state is never stored: no column of the new users holds it.
    const stored = await testApp.deps.db.execute<{ text: string }>(
      sql`select coalesce(string_agg(u::text, ''), '') as text from users u`,
      'objects',
    );
    expect(stored[0]?.text ?? '').not.toMatch(/\bTX\b|\bMS\b/);
  });

  it('the thirty-first account from one address in a day is refused', async () => {
    const ip = '203.0.113.7';
    for (let n = 1; n <= SIGNUPS_PER_DAY; n += 1) {
      const { pendingToken, code } = await challenge(`daily${String(n)}@example.test`);
      const info = await expectSignedIn(
        await verify({ pendingToken, code, signup: signup() }, { ip }),
      );
      expect(info.created, `sign-up ${String(n)}`).toBe(true);
    }
    const over = await challenge('over@example.test');
    const refused = await verify(
      { pendingToken: over.pendingToken, code: over.code, signup: signup() },
      { ip },
    );
    await expectError(refused, 429, 'signup_limit_reached');
    // Noon UTC: twelve hours to the next day.
    expect(refused.headers.get('retry-after')).toBe(String(12 * 60 * 60));
    expect(await userByEmail('over@example.test')).toBeUndefined();
    expect((await challengeRow(over.row.id))?.attempts).toBe(0);

    await insertUser(testApp.deps.db, { email: 'returning@example.test' });
    const returning = await challenge('returning@example.test');
    const back = await expectSignedIn(
      await verify({ pendingToken: returning.pendingToken, code: returning.code }, { ip }),
    );
    expect(back.created).toBe(false);

    const key = `ip:${addressHashOf(testApp.deps.keyRing, ip, testApp.deps.clock.now())}:signup:1d`;
    const [counted] = await testApp.deps.db
      .select({ count: rateLimits.count })
      .from(rateLimits)
      .where(eq(rateLimits.key, key));
    expect(counted?.count).toBe(SIGNUPS_PER_DAY);
  });

  it('the verify route is limited', async () => {
    const ip = '203.0.113.9';
    for (let n = 1; n <= 60; n += 1) {
      const response = await verify({ pendingToken: randomToken(), code: '123456' }, { ip });
      expect(response.status, `verify ${String(n)}`).toBe(422);
    }
    const limited = await verify({ pendingToken: randomToken(), code: '123456' }, { ip });
    await expectError(limited, 429, 'rate_limited');
    expect(limited.headers.get('retry-after')).toBe(String(60 * 60));
  });

  it('rate-limited', async () => {
    const ip = '203.0.113.19';
    // Into the hour, so the seconds left in the window are not a whole hour.
    testApp.deps.clock.advance(7 * MINUTE_MS + 30 * SECOND_MS);
    for (let n = 1; n <= PER_ADDRESS_HOURLY; n += 1) {
      expect((await verify({}, { ip })).status, `verify ${String(n)}`).toBe(400);
    }
    const limited = await verify({}, { ip });
    await expectError(limited, 429, 'rate_limited');
    const now = testApp.deps.clock.now().getTime();
    const toHourEnd = Math.ceil((HOUR_MS - (now % HOUR_MS)) / SECOND_MS);
    expect(limited.headers.get('retry-after')).toBe(String(toHourEnd));
    expect(toHourEnd).toBe(52 * 60 + 30);
  });

  it('envelope on every error', async () => {
    const email = 'envelope@example.test';
    const { pendingToken, code } = await challenge(email);
    const errors = [
      await expectError(await verify({}), 400, 'invalid_request'),
      await expectError(await verify({ pendingToken, code: otherThan(code) }), 422, 'code_invalid'),
      await expectError(await verify({ pendingToken, code }), 422, 'signup_details_required'),
      await expectError(await verify({ pendingToken: randomToken(), code }), 422, 'code_expired'),
      await expectError(
        await verify({ pendingToken, code, intent: 'reauth' }),
        401,
        'unauthenticated',
      ),
      await expectError(
        await verify({ pendingToken, code }, { client: 'web/1.4.0', origin: null }),
        403,
        'origin_rejected',
      ),
    ];
    for (const body of errors) {
      expect(body.error.message).not.toContain(email);
      expect(body.error.message).not.toContain(pendingToken);
      expect(body.error.message).not.toContain(code);
    }
  });

  it('rejects invalid input', async () => {
    const bad = await expectError(
      await verify({ pendingToken: 'short', code: '12345', intent: 'other' }),
      400,
      'invalid_request',
    );
    expect(bad.error.fields).toEqual({
      pendingToken: 'invalid_format',
      code: 'invalid_format',
      intent: 'invalid_value',
    });
    const { row, pendingToken, code } = await challenge('invalid@example.test');
    const valid = { pendingToken, code, signup: signup() };
    const cases: [Record<string, unknown>, string, string][] = [
      [{ code, signup: signup() }, 'pendingToken', 'required'],
      [{ pendingToken, signup: signup() }, 'code', 'required'],
      [{ ...valid, pendingToken: 42 }, 'pendingToken', 'invalid_type'],
      [{ ...valid, code: 123456 }, 'code', 'invalid_type'],
      [{ ...valid, code: '1234567' }, 'code', 'invalid_format'],
      [{ ...valid, signup: 'yes' }, 'signup', 'invalid_type'],
      [{ ...valid, signup: { agreements: signup().agreements } }, 'signup.age', 'required'],
      [{ ...valid, signup: { age: signup().age } }, 'signup.agreements', 'required'],
    ];
    for (const [body, field, fieldCode] of cases) {
      const envelope = await expectError(await verify(body), 400, 'invalid_request');
      expect(envelope.error.fields[field], field).toBe(fieldCode);
    }
    const malformed = await testApp.app.request(
      new URL(VERIFY, testApp.deps.env.PUBLIC_URL).toString(),
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-OS-Client': 'ios/1.4.0',
          'x-real-ip': freshIp(),
        },
        body: '{"pendingToken":',
      },
    );
    expect(malformed.status).toBe(400);
    expect((await challengeRow(row.id))?.attempts).toBe(0);
    expect(await userCount()).toBe(0);
    // An unknown key is dropped and never stored.
    const extra = 'extra-value-never-stored';
    await expectSignedIn(await verify({ ...valid, role: 'admin', extra }));
    const user = await userByEmail('invalid@example.test');
    expect(user?.role).toBe('user');
    const stored = await testApp.deps.db.execute<{ text: string }>(
      sql`select coalesce(string_agg(u::text, ''), '') as text from users u`,
      'objects',
    );
    expect(stored[0]?.text ?? '').not.toContain(extra);
  });

  it('concurrent new sign-ups with a cold flag cache all answer', async () => {
    // The test pool holds four clients. Twice as many sign-ups at once, on a fresh app whose flag
    // cache has never loaded, fill every client with a transaction: none may then wait for another.
    const count = 8;
    const challenges = [];
    for (let n = 0; n < count; n += 1) {
      challenges.push(await challenge(`concurrent${String(n)}@example.test`));
    }
    const all = Promise.all(
      challenges.map(({ pendingToken, code }) =>
        verify({ pendingToken, code, signup: signup() }).then((response) => response.status),
      ),
    );
    let timer: ReturnType<typeof setTimeout> | undefined;
    const hung = new Promise<'hung'>((resolve) => {
      timer = setTimeout(() => {
        resolve('hung');
      }, 10 * SECOND_MS);
    });
    const result = await Promise.race([all, hung]);
    clearTimeout(timer);
    expect(result).toEqual(Array.from({ length: count }, () => 200));
    expect(await userCount()).toBe(count);
  });

  it('a marker email and code reach no log line', async () => {
    const email = `person.${marker()}@example.test`.toLowerCase();
    const started = await testApp.request.post(START, { ip: freshIp(), body: { email } });
    expect(started.status).toBe(200);
    const { pendingToken } = await started.json<{ pendingToken: string }>();
    const code = testApp.fakes.mailer.codeFor(email) ?? '';
    expect(code).toMatch(/^[0-9]{6}$/);
    await expectError(
      await verify({ pendingToken, code: otherThan(code), signup: signup() }),
      422,
      'code_invalid',
    );
    const info = await expectSignedIn(await verify({ pendingToken, code, signup: signup() }));
    expect(testApp.logs.length).toBeGreaterThan(0);
    for (const line of testApp.logs) {
      expect(line.raw).not.toContain(marker());
      expect(line.raw).not.toContain(marker().toLowerCase());
      expect(line.raw).not.toContain('@example.test');
      expect(line.raw).not.toContain(pendingToken);
      expect(line.raw).not.toContain(code);
      expect(line.raw).not.toContain(info.token ?? 'no token');
    }
  });
});
