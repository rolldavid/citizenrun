import { closedSessions, markAccountDeleting, sessions, users } from '@citizenrun/db';
import { insertUser, noJobs } from '@citizenrun/db/testing';
import { ERROR_CODES, newId } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { randomToken, sha256Hex } from '@citizenrun/shared/crypto';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createSession, deleteSession } from '../services/auth/sessions.ts';
import { createTestApp } from '../testing/app.ts';
import type { TestApp } from '../testing/app.ts';
import { confirmAs, signIn } from '../testing/auth.ts';
import type { TestAuth, TestResponse } from '../testing/request.ts';

// The memory of sessions that were ended on purpose (T-closed_sessions): who still has the token
// learns it, and nobody learns more than that.

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const COOKIE_NAME = '__Host-os_session';

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

const me = (auth: TestAuth): Promise<TestResponse> => testApp.request.get('/v1/me', { auth });
/** A route that answers a visitor too, and does not mind a session that is gone. */
const openTo = (auth: TestAuth): Promise<TestResponse> =>
  testApp.request.post('/v1/client-errors', {
    auth,
    body: {
      name: 'TypeError',
      code: 'render.failed',
      route: null,
      component: null,
      appVersion: '1.4.0',
      platform: 'web',
      frames: [],
      requestId: newId(),
    },
  });
const logoutAll = (auth: TestAuth): Promise<TestResponse> =>
  testApp.request.post('/v1/auth/logout-all', { auth, body: {} });

async function refused(response: TestResponse, code: ErrorCode): Promise<void> {
  const body = await response.json<{ error?: { code: string } }>();
  expect(body.error?.code).toBe(code);
  expect(response.status).toBe(ERROR_CODES[code].status);
}

const clears = (response: TestResponse): boolean =>
  response.headers
    .getSetCookie()
    .some((cookie) => cookie.startsWith(`${COOKIE_NAME}=;`) && cookie.includes('Max-Age=0'));

/** Somebody signed in with an app and in a browser, a moment ago. */
async function person() {
  const { db, clock } = testApp.deps;
  const user = await insertUser(db);
  const authenticatedAt = clock.now();
  const phone = await signIn(db, user, 'bearer', { authenticatedAt });
  const browser = await signIn(db, user, 'cookie', { authenticatedAt });
  return { user, phone, browser };
}

const remembered = () => testApp.deps.db.select().from(closedSessions);

describe('a session that was ended on purpose', () => {
  it('by a log-out everywhere is refused with a code of its own, by token and by cookie', async () => {
    const { phone, browser } = await person();
    const kept = await testApp.deps.db
      .select({ tokenHash: sessions.tokenHash, expiresAt: sessions.expiresAt })
      .from(sessions);
    expect((await logoutAll(phone)).status).toBe(204);
    // Its hash and its end, and nothing else: this end has no reason to tell.
    const rows = await remembered();
    expect(rows).toHaveLength(2);
    expect(rows).toEqual(
      expect.arrayContaining(kept.map((row) => ({ ...row, reason: null, pushTokens: null }))),
    );
    await refused(await me(phone), 'session_closed');
    await refused(await logoutAll(phone), 'session_closed');
    const answer = await me(browser);
    await refused(answer, 'session_closed');
    expect(clears(answer)).toBe(true);
  });

  it('by the owner who deletes the account outlives the account', async () => {
    const { user, phone, browser } = await person();
    const { db } = testApp.deps;
    expect(
      (await testApp.request.delete('/v1/me', { auth: await confirmAs(db, phone, 'account') }))
        .status,
    ).toBe(202);
    await refused(await me(browser), 'session_closed');
    await db.delete(users).where(eq(users.id, user.id));
    await refused(await me(phone), 'session_closed');
    await refused(await me(browser), 'session_closed');
  });

  it('leaves its cookie where the answer cannot say it', async () => {
    const { phone, browser } = await person();
    expect((await logoutAll(phone)).status).toBe(204);
    // A visitor's answer.
    const open = await openTo(browser);
    expect(open.status).toBe(204);
    expect(open.headers.getSetCookie()).toEqual([]);
    // A page that answers nobody whose session is gone says it.
    const refusing = await testApp.request.get('/v1/explore', { auth: browser });
    await refused(refusing, 'session_closed');
    expect(clears(refusing)).toBe(true);
  });

  it('is forgotten when it would have run out', async () => {
    const { db, clock } = testApp.deps;
    const user = await insertUser(db);
    const phone = await signIn(db, user, 'bearer', { authenticatedAt: clock.now() });
    expect((await logoutAll(phone)).status).toBe(204);
    await refused(await me(phone), 'session_closed');
    const [row] = await remembered();
    clock.set(row?.expiresAt ?? clock.now());
    clock.advance(1);
    await refused(await me(phone), 'unauthenticated');
  });
});

describe('what the answer tells', () => {
  it('is the same after a log-out and after the account is gone', async () => {
    const [left, gone] = [await person(), await person()];
    expect((await logoutAll(left.phone)).status).toBe(204);
    const phone = await confirmAs(testApp.deps.db, gone.phone, 'account');
    expect((await testApp.request.delete('/v1/me', { auth: phone })).status).toBe(202);
    await testApp.deps.db.delete(users).where(eq(users.id, gone.user.id));
    const said = async ({ browser }: { browser: TestAuth }) => {
      const response = await me(browser);
      const body = (await response.text()).replace(/"requestId":"[^"]*"/, '');
      const headers = [...response.headers.keys()].sort();
      return { status: response.status, body, headers, cookies: response.headers.getSetCookie() };
    };
    expect(await said(left)).toEqual(await said(gone));
  });

  it('is nothing for a token nobody had, and that cookie is cleared as before', async () => {
    const { phone } = await person();
    expect((await logoutAll(phone)).status).toBe(204);
    for (const kind of ['bearer', 'cookie'] as const) {
      const answer = await me({ kind, token: randomToken() });
      await refused(answer, 'unauthenticated');
      expect(clears(answer)).toBe(kind === 'cookie');
    }
    const open = await openTo({ kind: 'cookie', token: randomToken() });
    expect(open.status).toBe(204);
    expect(clears(open)).toBe(true);
  });

  it('names nobody in the table', async () => {
    const { db } = testApp.deps;
    const columns = await db.execute<{ name: string }>(
      sql`select column_name as name from information_schema.columns
          where table_schema = 'public' and table_name = 'closed_sessions' order by 1`,
      'objects',
    );
    expect(columns.map(({ name }) => name)).toEqual([
      'expires_at',
      // Until the device is told (D-1257).
      'push_tokens',
      'reason',
      'token_hash',
    ]);
    const keys = await db.execute<{ name: string }>(
      sql`select conname as name from pg_constraint
          where conrelid = 'closed_sessions'::regclass and contype = 'f'`,
      'objects',
    );
    expect(keys).toEqual([]);
  });
});

describe('a session that ended otherwise leaves nothing', () => {
  it('when it ran out, was signed out here, or made room for a newer one', async () => {
    const { db, clock } = testApp.deps;
    const now = clock.now();
    const expired = await signIn(db, await insertUser(db), 'bearer', {
      expiresAt: new Date(now.getTime() - MINUTE_MS),
    });
    const { phone } = await person();
    const path = '/v1/auth/logout';
    expect((await testApp.request.post(path, { auth: phone, body: {} })).status).toBe(204);
    const busy = await insertUser(db);
    const oldest = await signIn(db, busy, 'bearer', {
      authenticatedAt: new Date(now.getTime() - HOUR_MS),
    });
    // The time of that sign-in is the database's own; the newer ones come clearly after it.
    clock.advance(HOUR_MS);
    for (let made = 0; made < 20; made += 1) {
      clock.advance(1000);
      await db.transaction((tx) =>
        createSession(tx, { userId: busy.id, platform: 'ios', now: clock.now(), enqueue: noJobs }),
      );
    }
    for (const auth of [expired, phone, oldest]) {
      await refused(await me(auth), 'unauthenticated');
    }
    expect(await remembered()).toEqual([]);
  });

  it('when the account was closed by somebody else, or a sign-in replaced it', async () => {
    const { db } = testApp.deps;
    const [closed, replaced] = [await person(), await person()];
    await db.transaction((tx) => markAccountDeleting(tx, closed.user.id, noJobs));
    const tokenHash = sha256Hex(replaced.phone.token);
    const [row] = await db.select().from(sessions).where(eq(sessions.tokenHash, tokenHash));
    expect(
      await db.transaction((tx) => deleteSession(tx, row?.id ?? '', { enqueue: noJobs })),
    ).toBe(true);
    await refused(await me(closed.phone), 'unauthenticated');
    await refused(await me(replaced.phone), 'unauthenticated');
    expect(await remembered()).toEqual([]);
  });
});

it('a session that stands never asks the memory', async () => {
  const { phone, browser } = await person();
  const { db } = testApp.deps;
  await db.execute(sql`alter table closed_sessions rename to closed_sessions_away`);
  try {
    for (const auth of [phone, browser]) {
      expect((await openTo(auth)).status).toBe(204);
      expect((await me(auth)).status).toBe(200);
    }
    // Only a token without a session does, which fails here.
    expect((await me({ kind: 'bearer', token: randomToken() })).status).toBe(500);
  } finally {
    await db.execute(sql`alter table closed_sessions_away rename to closed_sessions`);
  }
});
