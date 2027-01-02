import { runInNewContext } from 'node:vm';
import { authChallenges, authIdentities, passkeys, sessions, users } from '@citizenrun/db';
import { captureLogs } from '@citizenrun/db/testing';
import { WAY_IN_WAIT_MS } from '@citizenrun/shared';
import type { SessionInfo } from '@citizenrun/shared';
import { NOT_ME_TTL_SECONDS, signNotMe } from '@citizenrun/shared/crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { emailIdentityOf, resolveIdentity } from '../services/auth/resolve-identity.ts';
import { onPasskeyRemoved } from '../services/protected/on-passkey-removed.ts';
import { createTestApp } from '../testing/app.ts';
import type { TestApp } from '../testing/app.ts';
import { insertIdentity } from '../testing/factories.ts';
import { FakePasskey } from '../testing/fakes/passkey.ts';
import { withWritesHeld } from '../testing/held-writes.ts';
import { queuedJobs } from '../testing/jobs.ts';
import {
  addressAccount,
  expectError,
  expectStatus,
  passkeyIp,
  postAs,
  touchToAdd,
  touchToConfirm,
  touchToSignIn,
} from '../testing/passkeys.ts';
import type { TestAuth } from '../testing/request.ts';
import { NOT_ME_CSP, NOT_ME_JS } from './not-me.ts';

// The link "This wasn't me" in the email about a new way in (D-1251).

vi.mock('../services/protected/on-passkey-removed.ts', () => ({
  onPasskeyRemoved: vi.fn(() => Promise.resolve()),
}));
const removed = vi.mocked(onPasskeyRemoved);

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const CODES_PER_HOUR = 3;
const EMAIL: unknown = expect.stringMatching(/^Email, added [A-Z][a-z]+ \d{1,2}, \d{4}$/);
const THIEF_IP = '203.0.113.9';

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

const newKey = () => new FakePasskey(testApp.deps.env.PUBLIC_URL);
const me = (auth: TestAuth) => testApp.request.get('/v1/me', { auth, ip: passkeyIp() });

async function signedInWith(key: FakePasskey): Promise<TestAuth> {
  const { token } = await (await touchToSignIn(testApp, key)).json<SessionInfo>();
  return { kind: 'bearer', token: token ?? '' };
}

type Said = { state: string; ways?: string[]; stays?: string[] };
type Sent = { said: Said; cookie: string | null; response: Response };

/** What the page's script posts. */
async function send(
  path: '/not-me' | '/not-me/view',
  token: string,
  options: { ip?: string; cookie?: string | null } = {},
): Promise<Sent> {
  const response = await testApp.app.request(new URL(path, testApp.deps.env.PUBLIC_URL), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-real-ip': options.ip ?? passkeyIp(),
      ...(options.cookie == null ? {} : { cookie: options.cookie }),
    },
    body: JSON.stringify({ token }),
  });
  const said = response.status === 200 ? ((await response.clone().json()) as Said) : { state: '' };
  return { said, cookie: response.headers.get('set-cookie')?.split(';')[0] ?? null, response };
}
const view = (token: string, options?: Parameters<typeof send>[2]) =>
  send('/not-me/view', token, options);
const press = (token: string, options?: Parameters<typeof send>[2]) =>
  send('/not-me', token, options);

/** The secret of the email about `way`, as the worker writes it. */
async function linkFor(account: { userId: string; email: string }, way: string): Promise<string> {
  const { db, keyRing, clock } = testApp.deps;
  const [key] = await db.select().from(passkeys).where(eq(passkeys.credentialId, way));
  const addedAt = key?.createdAt ?? clock.now();
  const { userId, email } = account;
  return signNotMe(keyRing, { userId, way, address: email, addedAt }, clock.now());
}

/** The provider has taken the emails about every new way by now. */
async function emailsTaken(): Promise<void> {
  const { db, clock } = testApp.deps;
  const now = clock.now();
  await db.update(passkeys).set({ agesFrom: now }).where(isNull(passkeys.agesFrom));
  await db.update(authIdentities).set({ agesFrom: now }).where(isNull(authIdentities.agesFrom));
}

const keysOf = async (userId: string) =>
  (
    await testApp.deps.db
      .select({ id: passkeys.credentialId })
      .from(passkeys)
      .where(and(eq(passkeys.userId, userId), isNull(passkeys.removedAt)))
  ).map(({ id }) => id);
const askForCode = (email: string, options: { ip?: string; cookie?: string | null } = {}) =>
  postAs(
    testApp,
    '/v1/auth/email/start',
    null,
    { email },
    {
      ip: options.ip ?? passkeyIp(),
      ...(options.cookie == null ? {} : { headers: { cookie: options.cookie } }),
    },
  );

/** An owner with an address alone, and somebody who has added a passkey in a session of theirs. */
async function robbed(added = newKey()) {
  const account = await addressAccount(testApp);
  testApp.deps.clock.advance(MINUTE_MS);
  await expectStatus(await touchToAdd(testApp, account.auth, added), 204);
  await expectStatus(await postAs(testApp, '/v1/auth/logout-all', account.auth, {}), 204);
  return { ...account, added, link: await linkFor(account, added.id) };
}

describe('the page of the link', () => {
  it('is small, takes nothing from elsewhere, and names its secret to nobody', async () => {
    const page = await testApp.app.request(new URL('/not-me', testApp.deps.env.PUBLIC_URL));
    expect(page.status).toBe(200);
    expect(page.headers.get('content-security-policy')).toBe(NOT_ME_CSP);
    expect(NOT_ME_CSP).toContain("default-src 'none'");
    expect(page.headers.get('cache-control')).toBe('no-store');
    expect(page.headers.get('x-robots-tag')).toBe('noindex');
    const html = await page.text();
    expect(html).toContain('<meta name="referrer" content="same-origin">');
    expect(html).not.toMatch(/<img|<link|<form|src=|https?:/);
    expect(html.match(/<button/g)).toHaveLength(1);
  });

  it('shows what goes, and opening it changes nothing', async () => {
    const { userId, added, link } = await robbed();
    const thief = await signedInWith(added);
    for (let opened = 0; opened < 3; opened += 1) {
      const { said, cookie } = await view(link);
      expect(said).toEqual({
        state: 'ask',
        ways: [expect.stringMatching(/^Passkey, added /)],
        stays: [EMAIL],
      });
      expect(cookie).toBeNull();
    }
    expect(await keysOf(userId)).toEqual([added.id]);
    await expectStatus(await me(thief), 200);
  });
});

describe('the button of the page', () => {
  it('gives an account with an address alone back to its owner, whatever the other asks for', async () => {
    const { userId, email, added, link } = await robbed();
    const thief = await signedInWith(added);
    // The codes of the address are used up from outside, hour after hour.
    for (let asked = 0; asked < CODES_PER_HOUR; asked += 1) {
      await expectStatus(await askForCode(email, { ip: THIEF_IP }), 200);
    }
    await expectError(await askForCode(email), 'rate_limited');
    const { said, cookie, response } = await press(link, { ip: THIEF_IP });
    expect(said).toEqual({ state: 'done', stays: [EMAIL] });
    expect(response.headers.get('set-cookie')).toMatch(/HttpOnly/i);
    expect(response.headers.get('set-cookie')).toMatch(/SameSite=Strict/i);
    expect(await keysOf(userId)).toEqual([]);
    await expectError(await me(thief), 'session_closed_way_removed');
    await expectError(await touchToSignIn(testApp, added), 'passkey_removed');
    // The owner asks apart from the strangers, also after the page is loaded again.
    await expectStatus(await askForCode(email, { cookie }), 200);
    const again = await view('', { cookie });
    expect(again.said).toEqual({ state: 'done', stays: [EMAIL] });
    await expectStatus(await askForCode(email, { cookie: again.cookie }), 200);
    await expectStatus(await askForCode(email, { cookie }), 200);
    await expectError(await askForCode(email, { cookie }), 'rate_limited');
    // Of that hour nothing is left to anybody else, nor for another address, nor after it.
    await expectError(await askForCode(email), 'rate_limited');
    testApp.deps.clock.advance(HOUR_MS + MINUTE_MS);
    expect((await view('', { cookie })).said).toEqual({ state: 'gone' });
  });

  it('is good once: pressed again it does nothing, and says so after the hour', async () => {
    const account = await robbed();
    const { link, userId } = account;
    expect((await press(link)).said).toEqual({ state: 'done', stays: [EMAIL] });
    const { db, clock } = testApp.deps;
    await db.update(users).set({ emailStatus: 'bounced' }).where(eq(users.id, userId));
    expect((await press(link)).said).toEqual({ state: 'done', stays: [EMAIL] });
    // The same way told of in a second email is the same link, whose secret is another text.
    clock.advance(MINUTE_MS);
    const second = await linkFor(account, account.added.id);
    expect(second).not.toBe(link);
    expect((await press(second)).said).toEqual({ state: 'done', stays: [EMAIL] });
    clock.advance(HOUR_MS);
    expect((await press(link)).said).toEqual({ state: 'gone' });
    expect((await view(link)).said).toEqual({ state: 'gone' });
    const [user] = await db.select().from(users).where(eq(users.id, userId));
    expect(user?.emailStatus).toBe('bounced');
  });

  it('does its work once for two presses at the same moment', async () => {
    const { link, userId, added } = await robbed();
    removed.mockClear();
    const both = await withWritesHeld('auth_challenges', 2, () => [press(link), press(link)]);
    expect(both.map(({ said }) => said)).toEqual([
      { state: 'done', stays: [EMAIL] },
      { state: 'done', stays: [EMAIL] },
    ]);
    expect(await keysOf(userId)).toEqual([]);
    // What is sealed to the passkey ends with it, as where the owner takes it off by hand.
    expect(removed.mock.calls.map(([, input]) => input)).toEqual([
      { userId, credentialId: added.id, now: testApp.deps.clock.now() },
    ]);
    const { db } = testApp.deps;
    expect(await db.$count(authChallenges, eq(authChallenges.kind, 'not_me'))).toBe(1);
  });

  it('uses nothing up and changes nothing where a press fails, and the next one works', async () => {
    const { link, userId, added } = await robbed();
    const thief = await signedInWith(added);
    removed.mockRejectedValueOnce(new Error('the database went away'));
    const { response, cookie } = await press(link);
    expect(response.status).toBe(500);
    expect(cookie).toBeNull();
    expect(await keysOf(userId)).toEqual([added.id]);
    await expectStatus(await me(thief), 200);
    expect((await view(link)).said.state).toBe('ask');
    // Nor does the report of the failure name the secret.
    for (const part of [link, ...link.split('.')]) {
      expect(captureLogs().lines.some((line) => line.raw.includes(part))).toBe(false);
    }
    expect((await press(link)).said).toEqual({ state: 'done', stays: [EMAIL] });
    expect(await keysOf(userId)).toEqual([]);
    await expectError(await me(thief), 'session_closed_way_removed');
  });

  it('stands open to the owner in each of the 168 hours, whatever is used up', async () => {
    const { link, userId, email } = await robbed();
    await emailsTaken();
    const { clock } = testApp.deps;
    for (let hour = 0; hour < 168; hour += 1) {
      const { said } = await view(link, { ip: THIEF_IP });
      expect({ hour, state: said.state, ways: said.ways?.length }).toEqual({
        hour,
        state: 'ask',
        ways: 1,
      });
      if (hour < 167) clock.advance(HOUR_MS);
    }
    for (let asked = 0; asked < CODES_PER_HOUR; asked += 1) {
      await askForCode(email, { ip: THIEF_IP });
    }
    await expectError(await askForCode(email), 'rate_limited');
    const { said, cookie } = await press(link);
    expect(said).toEqual({ state: 'done', stays: [EMAIL] });
    expect(await keysOf(userId)).toEqual([]);
    await expectStatus(await askForCode(email, { cookie }), 200);
  });

  it('takes several new ways off at once, and leaves the older ones', async () => {
    const account = await addressAccount(testApp);
    const { db, clock } = testApp.deps;
    const old = newKey();
    clock.advance(MINUTE_MS);
    await expectStatus(await touchToAdd(testApp, account.auth, old), 204);
    await emailsTaken();
    clock.advance(WAY_IN_WAIT_MS + HOUR_MS);
    const session = await signedInWith(old);
    const added = [newKey(), newKey(), newKey()];
    for (const key of added) {
      clock.advance(MINUTE_MS);
      await expectStatus(await touchToAdd(testApp, session, key), 204);
    }
    await insertIdentity(db, {
      userId: account.userId,
      provider: 'google',
      subject: 'google-of-somebody',
      email: 'somebody@example.test',
    });
    await db
      .update(authIdentities)
      .set({ createdAt: clock.now(), agesFrom: null })
      .where(eq(authIdentities.provider, 'google'));
    const link = await linkFor(account, added[0]?.id ?? '');
    expect((await view(link)).said.ways).toHaveLength(4);
    expect((await press(link)).said).toEqual({
      state: 'done',
      stays: [EMAIL, expect.stringMatching(/^Passkey, added /)],
    });
    expect(await keysOf(account.userId)).toEqual([old.id]);
    const left = await db
      .select()
      .from(authIdentities)
      .where(eq(authIdentities.userId, account.userId));
    expect(new Set(left.map(({ provider }) => provider))).toEqual(new Set(['email']));
    await expectStatus(await touchToSignIn(testApp, old), 200);
  });

  it('ends the session of whoever took their own way off before, and never says there was nothing', async () => {
    const { userId, added, link } = await robbed();
    const thief = await touchToConfirm(
      testApp,
      await signedInWith(added),
      added,
      `passkey:${added.id}`,
    );
    const off = await testApp.request.delete(`/v1/me/passkeys/${added.id}`, {
      auth: thief,
      ip: passkeyIp(),
    });
    await expectStatus(off, 204);
    await expectStatus(await me(thief), 200);
    expect((await view(link)).said).toEqual({ state: 'ask', ways: [], stays: [EMAIL] });
    expect((await press(link)).said).toEqual({ state: 'done', stays: [EMAIL] });
    expect(await testApp.deps.db.$count(sessions, eq(sessions.userId, userId))).toBe(0);
  });

  it('lets email reach the address again', async () => {
    const { userId, email, link } = await robbed();
    const { db } = testApp.deps;
    await db.update(users).set({ emailStatus: 'bounced' }).where(eq(users.id, userId));
    await expectError(await askForCode(email), 'email_undeliverable');
    const { cookie } = await press(link);
    await expectStatus(await askForCode(email, { cookie }), 200);
  });

  it('names every way that still signs in, with its day, before the press and after it', async () => {
    const { db, clock } = testApp.deps;
    const account = await addressAccount(testApp);
    const { userId } = account;
    const first = newKey();
    clock.advance(MINUTE_MS);
    await expectStatus(await touchToAdd(testApp, account.auth, first), 204);
    await emailsTaken();
    clock.advance(8 * DAY_MS);
    await insertIdentity(db, { userId, provider: 'google', subject: `google-${userId}` });
    await db
      .update(authIdentities)
      .set({ createdAt: clock.now(), agesFrom: null })
      .where(eq(authIdentities.provider, 'google'));
    const link = await linkFor(account, 'google');
    const stays = [EMAIL, expect.stringMatching(/^Passkey, added /)];
    expect((await view(link)).said).toEqual({
      state: 'ask',
      ways: [expect.stringMatching(/^Google, added /)],
      stays,
    });
    const { said, cookie } = await press(link);
    expect(said).toEqual({ state: 'done', stays });
    expect((await view('', { cookie })).said).toEqual({ state: 'done', stays });
  });

  it('never takes off a way that is older than the address', async () => {
    const { db, clock } = testApp.deps;
    const account = await addressAccount(testApp);
    const first = newKey();
    await expectStatus(await touchToAdd(testApp, account.auth, first), 204);
    await emailsTaken();
    clock.advance(HOUR_MS);
    // The address came after that passkey.
    await db
      .update(authIdentities)
      .set({ createdAt: clock.now(), agesFrom: clock.now() })
      .where(eq(authIdentities.userId, account.userId));
    await emailsTaken();
    clock.advance(HOUR_MS);
    const later = newKey();
    await expectStatus(await touchToAdd(testApp, await signedInWith(first), later), 204);
    expect((await press(await linkFor(account, first.id))).said).toEqual({
      state: 'done',
      stays: [expect.stringMatching(/^Passkey, added /), EMAIL],
    });
    expect(await keysOf(account.userId)).toEqual([first.id]);
  });

  it('does nothing for an address the account has no more', async () => {
    const { userId, added, link } = await robbed();
    await testApp.deps.db
      .update(users)
      .set({ email: 'another@example.test' })
      .where(eq(users.id, userId));
    expect((await view(link)).said).toEqual({ state: 'gone' });
    expect((await press(link)).said).toEqual({ state: 'gone' });
    expect(await keysOf(userId)).toEqual([added.id]);
  });
});

describe('how long the link works', () => {
  it('works on the eighth day of its way, and not after it', async () => {
    const { userId, link } = await robbed();
    await emailsTaken();
    const { clock } = testApp.deps;
    clock.advance(7 * DAY_MS + HOUR_MS);
    expect((await view(link)).said.ways).toHaveLength(1);
    clock.advance(NOT_ME_TTL_SECONDS * 1000 - (7 * DAY_MS + HOUR_MS));
    expect((await view(link)).said).toEqual({ state: 'gone' });
    expect((await press(link)).said).toEqual({ state: 'gone' });
    expect(await keysOf(userId)).toHaveLength(1);
  });

  it('keeps its word for an hour to who pressed at the last moment', async () => {
    const { email, link } = await robbed();
    const { clock } = testApp.deps;
    clock.advance(NOT_ME_TTL_SECONDS * 1000 - MINUTE_MS);
    const { cookie } = await press(link);
    clock.advance(30 * MINUTE_MS);
    expect((await view('', { cookie })).said).toEqual({ state: 'done', stays: [EMAIL] });
    await expectStatus(await askForCode(email, { cookie }), 200);
  });
});

describe('what stands before the button', () => {
  it('is no count that somebody else can use up', async () => {
    const { link } = await robbed();
    const statuses = new Set<number>();
    for (let tried = 0; tried < 60; tried += 1) {
      statuses.add((await press(`${link}x`, { ip: THIEF_IP })).response.status);
    }
    expect([...statuses]).toEqual([200, 429]);
    expect((await view(link, { ip: THIEF_IP })).said.state).toBe('ask');
    expect((await press(link, { ip: THIEF_IP })).said).toEqual({ state: 'done', stays: [EMAIL] });
  });

  it('refuses what is no link of ours', async () => {
    for (const token of ['', 'a.b', 'x'.repeat(600)]) {
      expect((await press(token)).said).toEqual({ state: 'gone' });
    }
    expect((await press('x'.repeat(2000))).response.status).toBe(413);
  });
});

describe('what the server keeps and says of the link', () => {
  it('holds no part of the secret, in no table, job or log', async () => {
    const { link, userId, email } = await robbed();
    const { cookie } = await press(link);
    await askForCode(email, { cookie });
    const { db } = testApp.deps;
    const kept = await db.select().from(authChallenges).where(eq(authChallenges.userId, userId));
    const held = JSON.stringify([
      kept,
      await queuedJobs(db, 'notify.email'),
      await queuedJobs(db, 'notify.event'),
      testApp.logs.map((line) => line.raw),
    ]);
    for (const part of [link, ...link.split('.')]) {
      expect(held).not.toContain(part);
    }
    expect(kept).toHaveLength(1);
  });

  it('asks for its email before the seven days begin', async () => {
    const { userId, added, email } = await robbed();
    const { db, clock } = testApp.deps;
    clock.advance(30 * DAY_MS);
    const thief = await touchToConfirm(testApp, await signedInWith(added), added, 'email');
    const off = () =>
      testApp.request.delete('/v1/me/sign-in-methods/email', { auth: thief, ip: passkeyIp() });
    await expectError(await off(), 'way_in_too_new');
    expect((await db.select().from(users).where(eq(users.id, userId)))[0]?.email).toBe(email);
  });
});

describe('Google after the button', () => {
  it('joins the account by its address only once the owner is signed in', async () => {
    const { userId, email, link } = await robbed();
    await press(link);
    const { db, keyRing } = testApp.deps;
    const google = {
      provider: 'google',
      subject: 'google-of-the-owner',
      email,
      emailVerified: true,
      emailVerifiedAuthoritative: true,
      isPrivateEmail: null,
    } as const;
    expect(await resolveIdentity(db, google, keyRing)).toEqual({
      kind: 'refused',
      code: 'provider_not_linked',
    });
    expect(await resolveIdentity(db, google, keyRing, userId)).toMatchObject({
      kind: 'existing',
      userId,
      attachedNow: true,
    });
    // A code to the address is the address itself, and goes on.
    expect(await resolveIdentity(db, emailIdentityOf(email), keyRing)).toMatchObject({ userId });
  });
});

describe('the script of the page', () => {
  type Element = {
    id: string;
    hidden: boolean;
    disabled: boolean;
    textContent: string;
    children: Element[];
    readonly firstChild: Element | undefined;
    appendChild: (child: Element) => void;
    addEventListener: (kind: string, run: () => void) => void;
    press: () => void;
  };
  const element = (id: string): Element => {
    let run = (): void => undefined;
    let text = '';
    const children: Element[] = [];
    return {
      id,
      hidden: false,
      disabled: false,
      get textContent() {
        return text;
      },
      set textContent(next) {
        text = next;
        children.length = 0;
      },
      children,
      get firstChild() {
        return children[0];
      },
      appendChild: (child) => children.push(child),
      addEventListener: (_kind, listener) => {
        run = listener;
      },
      press: () => {
        run();
      },
    };
  };

  async function open(hash: string, answers: (Said | number)[]) {
    const elements = new Map<string, Element>();
    const byId = (id: string): Element => {
      const found = elements.get(id) ?? element(id);
      elements.set(id, found);
      return found;
    };
    const asked: { path: string; body: unknown }[] = [];
    const addresses: string[] = [];
    runInNewContext(NOT_ME_JS, {
      document: { getElementById: byId, createElement: element },
      location: { hash, pathname: '/not-me' },
      history: { replaceState: (_s: null, _t: string, to: string) => addresses.push(to) },
      fetch: (path: string, init: { body: string }) => {
        asked.push({ path, body: JSON.parse(init.body) });
        const answer = answers.shift() ?? 500;
        return Promise.resolve(
          typeof answer === 'number'
            ? { ok: false }
            : { ok: true, json: () => Promise.resolve(answer) },
        );
      },
    });
    const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
    await settle();
    const part = (name: string) => byId(`os-not-me-${name}`);
    return { part, asked, addresses, settle };
  }

  it('shows what goes, posts the press once, and takes the secret out of the address', async () => {
    const page = await open('#the-secret', [
      { state: 'ask', ways: ['Passkey', 'Google'], stays: ['Email', 'Apple'] },
      500,
      { state: 'done', stays: ['Email'] },
    ]);
    const staying = () => page.part('staying').children.map((item) => item.textContent);
    expect([page.part('stays').hidden, staying()]).toEqual([false, ['Email', 'Apple']]);
    expect(page.part('ask').hidden).toBe(false);
    expect(page.part('ways').children.map((item) => item.textContent)).toEqual([
      'Passkey',
      'Google',
    ]);
    expect([page.part('some').hidden, page.part('none').hidden]).toEqual([false, true]);
    expect(page.addresses).toEqual([]);
    page.part('go').press();
    expect(page.part('go').disabled).toBe(true);
    await page.settle();
    // It did not work, so it can be pressed again.
    expect([page.part('failed').hidden, page.part('go').disabled]).toEqual([false, false]);
    page.part('go').press();
    await page.settle();
    expect([page.part('ask').hidden, page.part('done').hidden]).toEqual([true, false]);
    expect(page.addresses).toEqual(['/not-me']);
    expect(staying()).toEqual(['Email']);
    expect(page.asked).toEqual([
      { path: '/not-me/view', body: { token: 'the-secret' } },
      { path: '/not-me', body: { token: 'the-secret' } },
      { path: '/not-me', body: { token: 'the-secret' } },
    ]);
  });

  it('says that everybody is signed out where no new way is left', async () => {
    const page = await open('#the-secret', [{ state: 'ask', ways: [], stays: [] }]);
    expect(page.part('stays').hidden).toBe(true);
    expect([page.part('some').hidden, page.part('none').hidden]).toEqual([true, false]);
    expect(page.part('ways').hidden).toBe(true);
  });
});
