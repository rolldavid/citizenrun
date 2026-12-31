import { authChallenges, authIdentities, passkeys, sessions, users } from '@citizenrun/db';
import { insertUser } from '@citizenrun/db/testing';
import { BRAND, ERROR_CODES, PASSKEYS_MAX, PASSKEY_PROOF_MS } from '@citizenrun/shared';
import type { ErrorCode, PasskeyList, SessionInfo } from '@citizenrun/shared';
import { newEmailCode } from '@citizenrun/shared/crypto';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { passkeyProof } from '../../services/auth/passkey-proof.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { insertEmailCode, insertIdentity, insertSession } from '../../testing/factories.ts';
import { FakePasskey, UNCHECKED_TOUCH } from '../../testing/fakes/passkey.ts';
import type { PasskeyTweaks } from '../../testing/fakes/passkey.ts';
import { findTextInTables } from '../../testing/find-in-tables.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import {
  passkeyAccount,
  passkeyChallenge,
  passkeyIp,
  passkeySignup,
  postAs,
  touchToAdd,
  touchToProve,
  touchToSignIn,
} from '../../testing/passkeys.ts';
import type { TestAuth, TestResponse } from '../../testing/request.ts';

const MINUTE_MS = 60 * 1000;
const SIGN_UP = '/v1/auth/passkey/sign-up';
const SIGN_IN = '/v1/auth/passkey/sign-in';
const PROVE = '/v1/auth/passkey/prove';
const MINE = '/v1/me/passkeys';

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

const newKey = (options?: ConstructorParameters<typeof FakePasskey>[1]) =>
  new FakePasskey(testApp.deps.env.PUBLIC_URL, options);

async function expectError(response: TestResponse, code: ErrorCode): Promise<void> {
  const body = await response.json<{ error: { code: string } }>();
  expect(body.error.code).toBe(code);
  expect(response.status).toBe(ERROR_CODES[code].status);
}

async function expectStatus(response: TestResponse, status: number): Promise<void> {
  expect([response.status, response.status === status ? '' : await response.text()]).toEqual([
    status,
    '',
  ]);
}

function remove(auth: TestAuth, id: string): Promise<TestResponse> {
  return testApp.request.delete(`${MINE}/${id}`, { auth, ip: passkeyIp() });
}

function removeMethod(auth: TestAuth, method: string): Promise<TestResponse> {
  return testApp.request.delete(`/v1/me/sign-in-methods/${method}`, { auth, ip: passkeyIp() });
}

async function listed(auth: TestAuth): Promise<PasskeyList['passkeys']> {
  const response = await testApp.request.get(MINE, { auth, ip: passkeyIp() });
  return (await response.json<PasskeyList>()).passkeys;
}

async function sessionOf(userId: string) {
  const [row] = await testApp.deps.db.select().from(sessions).where(eq(sessions.userId, userId));
  if (row === undefined) {
    throw new Error('The user has no session.');
  }
  return row;
}

/** An account that signs in with an address alone, in a session of its own. */
async function emailAccount(
  provider: 'email' | 'google' = 'email',
): Promise<{ userId: string; auth: TestAuth; email: string }> {
  const { db, clock } = testApp.deps;
  const user = await insertUser(db);
  const email = `${user.id}@example.test`;
  await db.update(users).set({ email }).where(eq(users.id, user.id));
  await insertIdentity(db, {
    userId: user.id,
    provider,
    subject: provider === 'email' ? email : user.id,
    email,
  });
  const { token } = await insertSession(db, { userId: user.id, authenticatedAt: clock.now() });
  return { userId: user.id, auth: { kind: 'bearer', token }, email };
}

describe('POST /v1/auth/passkey/challenge', () => {
  it('answers a random handle for a sign-up and stores only the hash of the challenge', async () => {
    const asked = await passkeyChallenge(testApp, 'sign_up');
    expect(asked).toEqual({
      challenge: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      rpId: new URL(testApp.deps.env.PUBLIC_URL).hostname,
      userHandle: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      passkeys: [],
      expiresAt: expect.any(String),
    });
    expect(await findTextInTables(testApp.deps.db, asked.challenge)).toEqual([]);
    expect((await passkeyChallenge(testApp, 'sign_up')).userHandle).not.toBe(asked.userHandle);
    expect((await passkeyChallenge(testApp, 'sign_in')).userHandle).toBeNull();
  });

  it('needs a session to add or to prove', async () => {
    for (const purpose of ['add', 'prove']) {
      const path = '/v1/auth/passkey/challenge';
      await expectError(await postAs(testApp, path, null, { purpose }), 'unauthenticated');
    }
  });
});

describe('POST /v1/auth/passkey/sign-up', () => {
  it('makes an account with a passkey alone', async () => {
    const { userId, auth, key } = await passkeyAccount(testApp);
    const { db, clock } = testApp.deps;
    const [user] = await db.select().from(users).where(eq(users.id, userId));
    expect(user).toMatchObject({ email: null, onboardingStep: 'photo' });
    expect(await db.select().from(authIdentities)).toEqual([]);
    const [stored] = await db.select().from(passkeys);
    expect(stored).toMatchObject({
      credentialId: key.id,
      userId,
      algorithm: -7,
      transports: ['internal', 'hybrid'],
      backupEligible: true,
      backedUp: true,
      givesSecret: null,
      removedAt: null,
    });
    expect(Buffer.from(stored?.userHandle ?? []).toString('base64url')).toBe(key.userHandle);
    expect(await sessionOf(userId)).toMatchObject({
      passkeyCredentialId: key.id,
      passkeyProvedAt: clock.now(),
    });
    expect(await listed(auth)).toEqual([
      {
        id: key.id,
        manager: 'Apple Passwords',
        syncs: true,
        createdAt: clock.now().toISOString(),
        lastUsedAt: clock.now().toISOString(),
      },
    ]);
  });

  it('answers what the account signs in with', async () => {
    const asked = await passkeyChallenge(testApp, 'sign_up');
    const response = await postAs(testApp, SIGN_UP, null, {
      challenge: asked.challenge,
      credential: newKey().create(asked),
      givesSecret: false,
      signup: passkeySignup(),
    });
    const body = await response.json<SessionInfo>();
    expect(body.me).toMatchObject({ signInMethods: [], passkeyCount: 1, email: null });
  });

  it('takes RS256, an unknown manager and one that sends a statement of its maker', async () => {
    const key = newKey({ algorithm: 'RS256', aaguid: '00'.repeat(16) });
    const { auth } = await passkeyAccount(testApp, key);
    expect(await listed(auth)).toEqual([expect.objectContaining({ manager: null })]);
    await expectStatus(await touchToSignIn(testApp, key), 200);
    const asked = await passkeyChallenge(testApp, 'sign_up');
    const response = await postAs(testApp, SIGN_UP, null, {
      challenge: asked.challenge,
      credential: newKey().create(asked, { fmt: 'packed' }),
      givesSecret: null,
      signup: passkeySignup(),
    });
    await expectStatus(response, 200);
  });

  const REFUSED: readonly (readonly [string, PasskeyTweaks, ErrorCode])[] = [
    ['a touch without a check', { flags: UNCHECKED_TOUCH }, 'identity_token_invalid'],
    ['another page', { origin: 'https://evil.example.test' }, 'identity_token_invalid'],
    ['another address', { rpId: 'evil.example.test' }, 'identity_token_invalid'],
    ['another algorithm', { alg: -8 }, 'identity_token_invalid'],
    ['a touch in place of a making', { type: 'webauthn.get' }, 'identity_token_invalid'],
    ['another challenge', { challenge: 'A'.repeat(43) }, 'nonce_invalid'],
  ];
  for (const [what, tweaks, code] of REFUSED) {
    it(`refuses ${what}`, async () => {
      const asked = await passkeyChallenge(testApp, 'sign_up');
      const response = await postAs(testApp, SIGN_UP, null, {
        challenge: asked.challenge,
        credential: newKey().create(asked, tweaks),
        givesSecret: null,
        signup: passkeySignup(),
      });
      await expectError(response, code);
      expect(await testApp.deps.db.select().from(users)).toEqual([]);
    });
  }

  it('takes a challenge once, in time and for its purpose, and never an id that is there', async () => {
    const asked = await passkeyChallenge(testApp, 'sign_up');
    const key = newKey();
    const body = {
      challenge: asked.challenge,
      credential: key.create(asked),
      givesSecret: null,
      signup: passkeySignup(),
    };
    await expectStatus(await postAs(testApp, SIGN_UP, null, body), 200);
    await expectError(await postAs(testApp, SIGN_UP, null, body), 'nonce_invalid');

    const again = await passkeyChallenge(testApp, 'sign_up');
    const taken = { ...body, challenge: again.challenge, credential: key.create(again) };
    await expectError(await postAs(testApp, SIGN_UP, null, taken), 'identity_token_invalid');

    const forSignIn = await passkeyChallenge(testApp, 'sign_in');
    const wrong = {
      ...body,
      challenge: forSignIn.challenge,
      credential: newKey().create(forSignIn),
    };
    await expectError(await postAs(testApp, SIGN_UP, null, wrong), 'nonce_invalid');

    const late = await passkeyChallenge(testApp, 'sign_up');
    testApp.deps.clock.advance(6 * MINUTE_MS);
    const tooLate = { ...body, challenge: late.challenge, credential: newKey().create(late) };
    await expectError(await postAs(testApp, SIGN_UP, null, tooLate), 'nonce_invalid');
    expect(await testApp.deps.db.$count(users)).toBe(1);
  });

  it('leaves the challenge usable when only the sign-up details are refused', async () => {
    const asked = await passkeyChallenge(testApp, 'sign_up');
    const signup = passkeySignup();
    const body = {
      challenge: asked.challenge,
      credential: newKey().create(asked),
      givesSecret: null,
    };
    const outdated = passkeySignup({
      agreements: {
        termsVersion: '2000-01-01',
        contentPolicyVersion: '2000-01-01',
        privacyPolicyVersion: '2000-01-01',
      },
    });
    await expectError(
      await postAs(testApp, SIGN_UP, null, { ...body, signup: outdated }),
      'consent_version_outdated',
    );
    await expectStatus(await postAs(testApp, SIGN_UP, null, { ...body, signup }), 200);
  });
});

describe('POST /v1/auth/passkey/sign-in', () => {
  it('signs in the account of the passkey in a new session', async () => {
    const { userId, key } = await passkeyAccount(testApp);
    const response = await touchToSignIn(testApp, key);
    await expectStatus(response, 200);
    expect((await response.json<SessionInfo>()).me.id).toBe(userId);
    expect(await testApp.deps.db.$count(sessions)).toBe(2);
  });

  it('refuses what is not the touch of this passkey', async () => {
    const { key } = await passkeyAccount(testApp);
    const REFUSED: readonly PasskeyTweaks[] = [
      { signer: newKey() },
      { flags: UNCHECKED_TOUCH },
      { origin: 'https://evil.example.test' },
      { rpId: 'evil.example.test' },
      { type: 'webauthn.create' },
      { userHandle: 'A'.repeat(43) },
    ];
    for (const tweaks of REFUSED) {
      await expectError(await touchToSignIn(testApp, key, { tweaks }), 'identity_token_invalid');
    }
    await expectStatus(await touchToSignIn(testApp, key, { tweaks: { userHandle: null } }), 200);
  });

  it('refuses a counter that went back', async () => {
    const { key } = await passkeyAccount(testApp);
    await expectStatus(await touchToSignIn(testApp, key, { tweaks: { counter: 5 } }), 200);
    await expectError(
      await touchToSignIn(testApp, key, { tweaks: { counter: 5 } }),
      'identity_token_invalid',
    );
  });

  it('says that a passkey nobody here has is not known, and spends the challenge', async () => {
    const { challenge } = await passkeyChallenge(testApp, 'sign_in');
    const body = { challenge, credential: newKey().get(challenge) };
    await expectError(await postAs(testApp, SIGN_IN, null, body), 'passkey_unknown');
    await expectError(await postAs(testApp, SIGN_IN, null, body), 'nonce_invalid');
  });

  it('says that a passkey was removed only to who can touch it', async () => {
    const { auth, key } = await passkeyAccount(testApp);
    await expectStatus(await touchToAdd(testApp, auth, newKey()), 204);
    await expectStatus(await remove(auth, key.id), 204);
    await expectError(await touchToSignIn(testApp, key), 'passkey_removed');
    // Somebody who knows its id alone learns what they learn of one that is in use.
    const { challenge } = await passkeyChallenge(testApp, 'sign_in');
    const credential = { ...newKey().get(challenge), id: key.id };
    const guess = await postAs(testApp, SIGN_IN, null, { challenge, credential });
    await expectError(guess, 'identity_token_invalid');
  });

  it('does not sign in an account that is being deleted', async () => {
    const { userId, key } = await passkeyAccount(testApp);
    await testApp.deps.db.update(users).set({ status: 'deleting' }).where(eq(users.id, userId));
    await expectError(await touchToSignIn(testApp, key), 'account_deleting');
  });

  it('confirms with the own passkey and with no other', async () => {
    const own = await passkeyAccount(testApp);
    const other = await passkeyAccount(testApp);
    testApp.deps.clock.advance(20 * MINUTE_MS);
    await expectError(
      await touchToSignIn(testApp, other.key, { auth: own.auth, intent: 'reauth' }),
      'reauth_mismatch',
    );
    await expectError(
      await touchToSignIn(testApp, own.key, { intent: 'reauth' }),
      'unauthenticated',
    );
    await expectStatus(
      await touchToSignIn(testApp, own.key, { auth: own.auth, intent: 'reauth' }),
      200,
    );
  });
});

describe('the touch noted in the session', () => {
  const proofOf = async (userId: string, limit: { withinMs?: number } = {}) => {
    const session = await sessionOf(userId);
    const { db, clock } = testApp.deps;
    return passkeyProof(db, { sessionId: session.id, now: clock.now(), ...limit });
  };

  it('counts for five minutes and is renewed by a touch, which is no sign-in', async () => {
    const { userId, auth, key } = await passkeyAccount(testApp);
    const { clock } = testApp.deps;
    const before = await sessionOf(userId);
    clock.advance(PASSKEY_PROOF_MS - 1);
    expect(await proofOf(userId)).toEqual({ credentialId: key.id, isRemoved: false });
    clock.advance(1);
    expect(await proofOf(userId)).toBeNull();
    expect(await proofOf(userId, { withinMs: 60 * MINUTE_MS })).not.toBeNull();
    await expectStatus(await touchToProve(testApp, auth, key), 204);
    expect(await proofOf(userId)).toEqual({ credentialId: key.id, isRemoved: false });
    expect(await sessionOf(userId)).toMatchObject({
      id: before.id,
      tokenHash: before.tokenHash,
      authenticatedAt: before.authenticatedAt,
    });
  });

  it('takes no passkey of another account, and no challenge of another session', async () => {
    const own = await passkeyAccount(testApp);
    const other = await passkeyAccount(testApp);
    await expectError(await touchToProve(testApp, own.auth, other.key), 'passkey_unknown');
    const { challenge } = await passkeyChallenge(testApp, 'prove', own.auth);
    await expectError(
      await postAs(testApp, PROVE, other.auth, { challenge, credential: other.key.get(challenge) }),
      'nonce_invalid',
    );
  });

  it('takes a removed passkey, says so, and opens nothing with it', async () => {
    const { userId, auth, key } = await passkeyAccount(testApp);
    const second = newKey();
    await expectStatus(await touchToAdd(testApp, auth, second), 204);
    await expectStatus(await remove(auth, key.id), 204);
    await expectStatus(await touchToProve(testApp, auth, key), 204);
    expect(await proofOf(userId)).toEqual({ credentialId: key.id, isRemoved: true });
    await expectError(await remove(auth, second.id), 'passkey_touch_required');
    await expectError(await touchToSignIn(testApp, key), 'passkey_removed');
  });
});

describe('the passkeys of an account', () => {
  it('adds one to an account with an address, and tells the address and the other devices', async () => {
    const { userId, auth } = await emailAccount();
    const key = newKey();
    await expectStatus(await touchToAdd(testApp, auth, key), 204);
    const response = await touchToSignIn(testApp, key);
    expect((await response.json<SessionInfo>()).me).toMatchObject({
      id: userId,
      signInMethods: ['email'],
      passkeyCount: 1,
    });
    const { db } = testApp.deps;
    expect((await queuedJobs(db, 'notify.email')).map((job) => job.data)).toEqual([
      { template: 'signin_method_added', userId, provider: 'passkey' },
    ]);
    expect((await queuedJobs(db, 'notify.event')).map((job) => job.data)).toEqual([
      expect.objectContaining({ event: 'account_notice', userId, kind: 'way_in_added' }),
    ]);
  });

  it('needs a recent sign-in to add one', async () => {
    const { auth } = await passkeyAccount(testApp);
    testApp.deps.clock.advance(16 * MINUTE_MS);
    await expectError(await touchToAdd(testApp, auth, newKey()), 'recent_sign_in_required');
  });

  it('uses the handle of the account again, but never that of a removed passkey', async () => {
    const { auth, key } = await passkeyAccount(testApp);
    const asked = await passkeyChallenge(testApp, 'add', auth);
    expect(asked.userHandle).toBe(key.userHandle);
    expect(asked.passkeys).toEqual([{ id: key.id, transports: ['internal', 'hybrid'] }]);
    await expectStatus(await touchToAdd(testApp, auth, newKey()), 204);
    await expectStatus(await remove(auth, key.id), 204);
    const next = await passkeyChallenge(testApp, 'add', auth);
    expect(next.userHandle).not.toBe(key.userHandle);
    expect(next.passkeys).toHaveLength(1);
    expect((await passkeyChallenge(testApp, 'prove', auth)).passkeys).toHaveLength(2);
  });

  it('stops at the most an account may have', async () => {
    const { auth } = await passkeyAccount(testApp);
    for (let made = 1; made < PASSKEYS_MAX; made += 1) {
      await expectStatus(await touchToAdd(testApp, auth, newKey()), 204);
    }
    await expectError(await touchToAdd(testApp, auth, newKey()), 'passkey_limit_reached');
  });

  it('removes one after a touch, tells of it, and keeps the row', async () => {
    const { userId, auth, key } = await passkeyAccount(testApp);
    const second = newKey();
    await expectStatus(await touchToAdd(testApp, auth, second), 204);
    testApp.deps.clock.advance(PASSKEY_PROOF_MS);
    await expectError(await remove(auth, key.id), 'passkey_touch_required');
    await expectStatus(await touchToProve(testApp, auth, second), 204);
    await expectStatus(await remove(auth, key.id), 204);
    expect((await listed(auth)).map(({ id }) => id)).toEqual([second.id]);
    const { db, clock } = testApp.deps;
    const [row] = await db.select().from(passkeys).where(eq(passkeys.credentialId, key.id));
    expect(row?.removedAt).toEqual(clock.now());
    expect((await queuedJobs(db, 'notify.event')).at(-1)?.data).toMatchObject({
      userId,
      kind: 'way_in_removed',
    });
    await expectError(await remove(auth, key.id), 'not_found');
  });

  it('never removes the last way in, and changes nothing then', async () => {
    const { auth, key } = await passkeyAccount(testApp);
    await expectError(await remove(auth, key.id), 'last_sign_in_method');
    expect(await listed(auth)).toHaveLength(1);
    await expectStatus(await touchToSignIn(testApp, key), 200);
  });

  it('does not count an address that takes no mail as a way in', async () => {
    const { userId, auth } = await emailAccount();
    const key = newKey();
    await expectStatus(await touchToAdd(testApp, auth, key), 204);
    const setStatus = (emailStatus: 'ok' | 'bounced') =>
      testApp.deps.db.update(users).set({ emailStatus }).where(eq(users.id, userId));
    await setStatus('bounced');
    await expectError(await remove(auth, key.id), 'last_sign_in_method');
    await setStatus('ok');
    await expectStatus(await remove(auth, key.id), 204);
  });

  it('removes one of two at the same time, never both', async () => {
    const { auth, key } = await passkeyAccount(testApp);
    const second = newKey();
    await expectStatus(await touchToAdd(testApp, auth, second), 204);
    const answers = await Promise.all([remove(auth, key.id), remove(auth, second.id)]);
    expect(answers.filter(({ status }) => status === 204)).toHaveLength(1);
    expect(await listed(auth)).toHaveLength(1);
  });

  it('touches no passkey of another account', async () => {
    const own = await passkeyAccount(testApp);
    const other = await passkeyAccount(testApp);
    await expectError(await remove(own.auth, other.key.id), 'not_found');
    await expectStatus(await touchToSignIn(testApp, other.key), 200);
  });
});

describe('the sessions a removed passkey opened', () => {
  async function sessionBy(key: FakePasskey): Promise<TestAuth> {
    const { token } = await (await touchToSignIn(testApp, key)).json<SessionInfo>();
    return { kind: 'bearer', token: token ?? '' };
  }
  const read = async (auth: TestAuth) =>
    (await testApp.request.get('/v1/me', { auth, ip: passkeyIp() })).status;

  it('end with it, and no others', async () => {
    const { auth, key } = await passkeyAccount(testApp);
    const lost = newKey();
    await expectStatus(await touchToAdd(testApp, auth, lost), 204);
    const [byLost, byOwn] = [await sessionBy(lost), await sessionBy(key)];
    await expectStatus(await touchToProve(testApp, auth, key), 204);
    await expectStatus(await remove(auth, lost.id), 204);
    expect(await read(byLost)).toBe(401);
    expect(await read(byOwn)).toBe(200);
    expect(await read(auth)).toBe(200);
  });

  it('leave out the one that removes it', async () => {
    const { auth, key } = await passkeyAccount(testApp);
    await expectStatus(await touchToAdd(testApp, auth, newKey()), 204);
    await expectStatus(await touchToProve(testApp, auth, key), 204);
    await expectStatus(await remove(auth, key.id), 204);
    expect(await read(auth)).toBe(200);
  });
});

describe('an old session of an account with a passkey alone', () => {
  async function verifyEmail(email: string, intent: string, auth: TestAuth | null) {
    const now = testApp.deps.clock.now();
    const code = newEmailCode();
    const { pendingToken } = await insertEmailCode(testApp.deps.db, testApp.deps.keyRing, {
      email,
      code,
      expiresAt: new Date(now.getTime() + 10 * MINUTE_MS),
      lastSentAt: now,
    });
    const body = { pendingToken, code, intent };
    const send = (as: TestAuth | null) => postAs(testApp, '/v1/auth/email/verify', as, body);
    return { response: await send(auth), send };
  }

  it('adds no way in, and so opens no door to the others', async () => {
    const { userId, auth, key } = await passkeyAccount(testApp);
    testApp.deps.clock.advance(30 * 24 * 60 * MINUTE_MS);
    await expectError(await touchToAdd(testApp, auth, newKey()), 'recent_sign_in_required');
    const added = await verifyEmail('another@example.test', 'add_email', auth);
    await expectError(added.response, 'recent_sign_in_required');
    // The address signs nobody in to this account.
    const { response } = await verifyEmail('another@example.test', 'sign_in', null);
    await expectError(response, 'signup_details_required');
    await expectStatus(await touchToSignIn(testApp, key), 200);
    const { db } = testApp.deps;
    const [user] = await db.select().from(users).where(eq(users.id, userId));
    expect(user?.email).toBeNull();
    expect(await db.select().from(authIdentities)).toEqual([]);
  });

  it('adds the address with the same code after one touch', async () => {
    const { auth, key } = await passkeyAccount(testApp);
    testApp.deps.clock.advance(16 * MINUTE_MS);
    const added = await verifyEmail('own@example.test', 'add_email', auth);
    await expectError(added.response, 'recent_sign_in_required');
    const again = await touchToSignIn(testApp, key, { auth, intent: 'reauth' });
    expect(again.status).toBe(200);
    const { token } = await again.json<SessionInfo>();
    const answer = await added.send({ kind: 'bearer', token: token ?? '' });
    expect((await answer.json<SessionInfo>()).me.email).toBe('own@example.test');
  });
});

describe('DELETE /v1/me/sign-in-methods/{method}', () => {
  it('takes the address off once there is a passkey', async () => {
    const { userId, auth, email } = await emailAccount();
    await expectError(await removeMethod(auth, 'email'), 'last_sign_in_method');
    expect(testApp.fakes.mailer.sent).toEqual([]);
    const key = newKey();
    await expectStatus(await touchToAdd(testApp, auth, key), 204);
    const linesBefore = testApp.logs.length;
    await expectStatus(await removeMethod(auth, 'email'), 204);
    const { db } = testApp.deps;
    // One last email to the address, which no table, job or log line holds afterwards.
    expect(testApp.fakes.mailer.sent.map(({ to, subject }) => ({ to, subject }))).toEqual([
      {
        to: [email],
        subject: `A sign-in method was removed from your ${BRAND.displayName} account`,
      },
    ]);
    expect(testApp.fakes.mailer.last(email)?.text).toContain(
      `The email was removed from your ${BRAND.displayName} account on `,
    );
    expect(testApp.logs.length).toBeGreaterThan(linesBefore);
    expect(JSON.stringify(testApp.logs)).not.toContain(email);
    expect(await queuedJobs(db, 'notify.email')).toHaveLength(1); // the added passkey's
    const [user] = await db.select().from(users).where(eq(users.id, userId));
    expect(user?.email).toBeNull();
    expect(await db.select().from(authIdentities)).toEqual([]);
    expect(await findTextInTables(db, email)).toEqual([]);
    await expectStatus(await touchToSignIn(testApp, key), 200);
  });

  it('keeps the address when it cannot be told', async () => {
    const { userId, auth, email } = await emailAccount();
    await expectStatus(await touchToAdd(testApp, auth, newKey()), 204);
    testApp.fakes.mailer.failNext('5xx');
    await expectError(await removeMethod(auth, 'email'), 'unavailable');
    const mine = eq(users.id, userId);
    const [kept] = await testApp.deps.db.select().from(users).where(mine);
    expect(kept?.email).toBe(email);
    await expectStatus(await removeMethod(auth, 'email'), 204);
    expect(testApp.fakes.mailer.sent).toHaveLength(1);
  });

  it('has no address to take off, and tells nobody', async () => {
    const { auth } = await passkeyAccount(testApp);
    await expectError(await removeMethod(auth, 'email'), 'not_found');
    expect(testApp.fakes.mailer.sent).toEqual([]);
    expect(await queuedJobs(testApp.deps.db, 'notify.event')).toEqual([]);
  });

  it('names a passkey of the last day in that email, and no older one', async () => {
    for (const [hours, isNamed] of [
      [0, true],
      [25, false],
    ] as const) {
      const { userId, auth, email } = await emailAccount();
      const key = newKey();
      await expectStatus(await touchToAdd(testApp, auth, key), 204);
      testApp.deps.clock.advance(hours * 60 * MINUTE_MS);
      const again = await touchToSignIn(testApp, key);
      const { token, me } = await again.json<SessionInfo>();
      expect(me.id).toBe(userId);
      await expectStatus(await removeMethod({ kind: 'bearer', token: token ?? '' }, 'email'), 204);
      const text = testApp.fakes.mailer.last(email)?.text ?? '';
      expect(text.includes('A passkey was added to your account on ')).toBe(isNamed);
    }
  });

  it('sends nothing to an address that takes no mail', async () => {
    const { userId, auth } = await emailAccount();
    await expectStatus(await touchToAdd(testApp, auth, newKey()), 204);
    const { db } = testApp.deps;
    await db.update(users).set({ emailStatus: 'bounced' }).where(eq(users.id, userId));
    await expectStatus(await removeMethod(auth, 'email'), 204);
    expect(testApp.fakes.mailer.sent).toEqual([]);
  });

  it('takes Google off, and the address only after it', async () => {
    const { userId, auth } = await emailAccount('google');
    await expectStatus(await touchToAdd(testApp, auth, newKey()), 204);
    await expectError(await removeMethod(auth, 'email'), 'invalid_request');
    await expectStatus(await removeMethod(auth, 'google'), 204);
    await expectError(await removeMethod(auth, 'google'), 'not_found');
    await expectStatus(await removeMethod(auth, 'email'), 204);
    const jobs = await queuedJobs(testApp.deps.db, 'notify.email');
    expect(jobs.at(-1)?.data).toEqual({
      template: 'signin_method_removed',
      userId,
      provider: 'google',
    });
  });

  it('needs a recent sign-in, and knows no way to remove Apple', async () => {
    const { auth } = await emailAccount();
    await expectError(await removeMethod(auth, 'apple'), 'invalid_request');
    testApp.deps.clock.advance(16 * MINUTE_MS);
    await expectError(await removeMethod(auth, 'email'), 'recent_sign_in_required');
  });
});

// The secret of a passkey opens the private chats and never leaves the device (D-1231, D-1232).
describe('a request that carries the secret of a passkey', () => {
  const SECRET = Buffer.alloc(32, 7).toString('base64url');
  const RESULTS = { prf: { enabled: true, results: { first: SECRET } } };

  // Each place a browser's own answer, or a library, would put it.
  const PLACES: Readonly<Record<string, (body: Sent) => unknown>> = {
    'the extension results': (body) => ({
      ...body,
      credential: { ...body.credential, clientExtensionResults: RESULTS },
    }),
    'the response': (body) => ({
      ...body,
      credential: { ...body.credential, response: { ...body.credential.response, ...RESULTS } },
    }),
    'the body': (body) => ({ ...body, ...RESULTS }),
  };
  type Sent = { credential: { response: object } };

  type Route = {
    path: string;
    make: () => Promise<{ auth: TestAuth | null; body: Sent }>;
  };
  const ROUTES: readonly Route[] = [
    {
      path: SIGN_UP,
      make: async () => {
        const asked = await passkeyChallenge(testApp, 'sign_up');
        const { challenge } = asked;
        const credential = newKey().create(asked);
        const body = { challenge, credential, givesSecret: true, signup: passkeySignup() };
        return { auth: null, body };
      },
    },
    {
      path: SIGN_IN,
      make: async () => {
        const { key } = await passkeyAccount(testApp);
        const { challenge } = await passkeyChallenge(testApp, 'sign_in');
        return { auth: null, body: { challenge, credential: key.get(challenge) } };
      },
    },
    {
      path: PROVE,
      make: async () => {
        const { auth, key } = await passkeyAccount(testApp);
        const { challenge } = await passkeyChallenge(testApp, 'prove', auth);
        return { auth, body: { challenge, credential: key.get(challenge) } };
      },
    },
    {
      path: MINE,
      make: async () => {
        const { auth } = await passkeyAccount(testApp);
        const asked = await passkeyChallenge(testApp, 'add', auth);
        const { challenge } = asked;
        return { auth, body: { challenge, credential: newKey().create(asked), givesSecret: true } };
      },
    },
  ];

  for (const { path, make } of ROUTES) {
    it(`is refused by ${path} and written down nowhere`, async () => {
      const { auth, body } = await make();
      for (const place of Object.values(PLACES)) {
        const response = await postAs(testApp, path, auth, place(body));
        expect(response.status).toBe(400);
        expect(await response.text()).not.toContain(SECRET);
      }
      expect(JSON.stringify(testApp.logs)).not.toContain(SECRET);
      expect(await findTextInTables(testApp.deps.db, SECRET)).toEqual([]);
      // The same request without it is taken, so nothing else refused it.
      expect((await postAs(testApp, path, auth, body)).status).toBeLessThan(300);
    });
  }

  it('and no challenge or passkey is logged by a request that is taken', async () => {
    const { key } = await passkeyAccount(testApp);
    const { challenge } = await passkeyChallenge(testApp, 'sign_in');
    const credential = key.get(challenge);
    await expectStatus(await postAs(testApp, SIGN_IN, null, { challenge, credential }), 200);
    const logs = JSON.stringify(testApp.logs);
    for (const value of [challenge, key.id, credential.response.signature]) {
      expect(logs).not.toContain(value);
    }
    expect(await testApp.deps.db.$count(authChallenges)).toBe(2);
  });
});
