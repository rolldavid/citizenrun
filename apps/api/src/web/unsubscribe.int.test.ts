import { createHash } from 'node:crypto';
import { rateLimits, users } from '@citizenrun/db';
import { insertUser } from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import { signToken } from '@citizenrun/shared/crypto';
import { eq, like, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../testing/app.ts';
import type { TestApp } from '../testing/app.ts';
import { UNSUBSCRIBE_PAGE_JS } from './unsubscribe.ts';
import type { UnsubscribeKind } from './unsubscribe.ts';

// E-WEB-12 and E-WEB-13: TEST-api-WEB's unsubscribe row and TEST-email-webhook's one-click
// unsubscribe.
const YEAR_SECONDS = 31_536_000;
const MINUTE_MS = 60_000;
// web_unsub allows 30 a minute per address, held in memory at half per replica (D-240).
const UNSUB_PER_REPLICA = 15;
const ASK = 'Do you want to stop these emails?';
const DONE = 'You&#39;re unsubscribed. You can turn these emails back on in Settings in the app.';
const INVALID = 'This link no longer works. You can change email settings in the app.';
const SCRIPT_HASH = `'sha256-${createHash('sha256').update(UNSUBSCRIBE_PAGE_JS, 'utf8').digest('base64')}'`;

let testApp: TestApp;
let nextHost = 1;

beforeEach(async () => {
  testApp = await createTestApp();
  // Early in a minute, so a run of requests shares one window.
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(new Date(Math.ceil(now.getTime() / MINUTE_MS) * MINUTE_MS + 5_000));
});

/** Every request comes from its own address unless a case names one. */
function freshIp(): string {
  const ip = `198.51.100.${String(nextHost)}`;
  nextHost += 1;
  return ip;
}

function send(
  method: 'GET' | 'POST' | 'HEAD',
  path: string,
  init: { headers?: Record<string, string>; body?: string; ip?: string } = {},
): Promise<Response> {
  const url = new URL(path, testApp.deps.env.PUBLIC_URL).toString();
  return Promise.resolve(
    testApp.app.request(url, {
      method,
      headers: { 'x-real-ip': init.ip ?? freshIp(), ...init.headers },
      ...(init.body === undefined ? {} : { body: init.body }),
    }),
  );
}

function tokenFor(userId: string, kind: string, at: Date = testApp.deps.clock.now()): string {
  return signToken(testApp.deps.keyRing, 'unsubscribe', { u: userId, t: kind }, YEAR_SECONDS, at);
}

function pathFor(token: string): string {
  return `/unsubscribe?token=${encodeURIComponent(token)}`;
}

/** The decoded `action` of the page's form, or null when the page has no form. */
function formAction(html: string): string | null {
  const match = /<form id="os-unsub" method="post" action="([^"]*)">/.exec(html);
  return match?.[1]?.replaceAll('&amp;', '&') ?? null;
}

async function storedOf(userId: string): Promise<unknown> {
  const [row] = await testApp.deps.db
    .select({ stored: users.notificationSettings })
    .from(users)
    .where(eq(users.id, userId));
  return row?.stored ?? null;
}

async function userRow(userId: string) {
  const [row] = await testApp.deps.db.select().from(users).where(eq(users.id, userId));
  return row ?? null;
}

function directive(policy: string, name: string): string[] {
  const part = policy
    .split(';')
    .map((item) => item.trim())
    .find((item) => item === name || item.startsWith(`${name} `));
  return part === undefined ? [] : part.split(/\s+/).slice(1);
}

function expectPageHeaders(response: Response): void {
  expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.get('x-robots-tag')).toBe('noindex');
  expect(response.headers.get('content-security-policy-report-only')).toBeNull();
  const policy = response.headers.get('content-security-policy') ?? '';
  expect(directive(policy, 'script-src')).toContain(SCRIPT_HASH);
  expect(directive(policy, 'script-src')).not.toContain("'unsafe-inline'");
}

describe('GET /unsubscribe', () => {
  it('a valid token shows the button and changes nothing', async () => {
    const user = await insertUser(testApp.deps.db);
    const before = await userRow(user.id);
    const token = tokenFor(user.id, 'deadline_reminder');
    testApp.resetStatementCount();
    const response = await send('GET', pathFor(token));
    expect(response.status).toBe(200);
    // The page reads no user row and no session; its limiter is in memory.
    expect(testApp.statementCount()).toBe(0);
    const html = await response.text();
    expect(html).toContain(ASK);
    expect(html).toContain('This stops the filing deadline reminder emails.');
    expect(formAction(html)).toBe(pathFor(token));
    expect(html).toContain(`<script>${UNSUBSCRIBE_PAGE_JS}</script>`);
    expect(await userRow(user.id)).toEqual(before);
  });

  it('account notice and all tokens show the button', async () => {
    const user = await insertUser(testApp.deps.db);
    for (const [kind, sentence] of [
      ['account_notice', 'This stops the emails about your account.'],
      ['all', 'This stops the deadline reminder, filing change and account emails.'],
      [
        'deadline_changed',
        'This stops the emails about changed filing details and governments that end.',
      ],
    ] as const) {
      const token = tokenFor(user.id, kind);
      const response = await send('GET', pathFor(token));
      expect(response.status, kind).toBe(200);
      const html = await response.text();
      expect(html, kind).toContain(sentence);
      expect(formAction(html), kind).toBe(pathFor(token));
    }
    expect(await storedOf(user.id)).toEqual({});
  });

  it('an expired, tampered, foreign-purpose or wrong-kind token shows the invalid page', async () => {
    const user = await insertUser(testApp.deps.db);
    const now = testApp.deps.clock.now();
    const expired = tokenFor(
      user.id,
      'deadline_changed',
      new Date(now.getTime() - (YEAR_SECONDS + 1) * 1000),
    );
    const valid = tokenFor(user.id, 'deadline_changed');
    const tampered = `${valid.slice(0, -1)}${valid.at(-1) === 'A' ? 'B' : 'A'}`;
    const search = signToken(
      testApp.deps.keyRing,
      'search',
      { u: user.id, t: 'deadline_changed' },
      YEAR_SECONDS,
      now,
    );
    const wrongKind = tokenFor(user.id, 'like');
    for (const [name, token] of [
      ['expired', expired],
      ['tampered', tampered],
      ['search', search],
      ['like', wrongKind],
      ['garbage', 'not-a-token'],
    ] as const) {
      const response = await send('GET', pathFor(token));
      expect(response.status, name).toBe(200);
      const html = await response.text();
      expect(html, name).toContain(`<p role="status">${INVALID}</p>`);
      expect(html, name).not.toContain('<form');
      expect(html, name).not.toContain('<script');
    }
    expect(await storedOf(user.id)).toEqual({});
  });

  it('no token gives 400', async () => {
    for (const path of ['/unsubscribe', '/unsubscribe?token=', '/unsubscribe?other=1']) {
      const response = await send('GET', path);
      expect(response.status, path).toBe(400);
      expectPageHeaders(response);
      const html = await response.text();
      expect(html, path).toContain(INVALID);
      expect(html, path).not.toContain('<form');
    }
  });

  it('a token over 600 characters gives 400', async () => {
    const response = await send('GET', pathFor('a'.repeat(601)));
    expect(response.status).toBe(400);
    expect(await response.text()).toContain(INVALID);
    // 600 characters are read, and refused as a token.
    expect((await send('GET', pathFor('a'.repeat(600)))).status).toBe(200);
  });

  it('rate-limited', async () => {
    const user = await insertUser(testApp.deps.db);
    const path = pathFor(tokenFor(user.id, 'all'));
    const ip = '203.0.113.71';
    for (let n = 1; n <= UNSUB_PER_REPLICA; n += 1) {
      expect((await send('GET', path, { ip })).status, `request ${String(n)}`).toBe(200);
    }
    const refused = await send('GET', path, { ip });
    expect(refused.status).toBe(429);
    expect(refused.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(Number(refused.headers.get('retry-after'))).toBeLessThanOrEqual(60);
    expect(await refused.text()).toBe('Too many requests');
    const [row] = await testApp.deps.db
      .select({ count: sql<number>`count(*)::int` })
      .from(rateLimits)
      .where(like(rateLimits.key, '%web_unsub%'));
    expect(row?.count).toBe(0);
    expect((await send('GET', path, { ip: '203.0.113.72' })).status).toBe(200);
  });
});

describe('POST /unsubscribe', () => {
  it("posting the form's action turns that kind's email off", async () => {
    const user = await insertUser(testApp.deps.db);
    const page = await send('GET', pathFor(tokenFor(user.id, 'deadline_changed')));
    const action = formAction(await page.text());
    expect(action).not.toBeNull();
    const response = await send('POST', action ?? '', {
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Origin: testApp.deps.env.PUBLIC_URL,
      },
      body: '',
    });
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain(`<p role="status">${DONE}</p>`);
    expect(html).not.toContain('<form');
    expect(html).not.toContain('<script');
    expect(await storedOf(user.id)).toEqual({ deadline_changed: { push: true, email: false } });
  });

  it('all turns the three email settings off', async () => {
    const user = await insertUser(testApp.deps.db);
    const response = await send('POST', pathFor(tokenFor(user.id, 'all')));
    expect(response.status).toBe(200);
    expect(await storedOf(user.id)).toEqual({
      deadline_changed: { push: true, email: false },
      account_notice: { push: true, email: false },
    });
  });

  it('a reminder turned on is turned off, other settings stay', async () => {
    const user = await insertUser(testApp.deps.db, {
      notificationSettings: {
        deadline_reminder: { push: false, email: true },
        like: { push: false },
        message_previews: false,
      },
    });
    const response = await send('POST', pathFor(tokenFor(user.id, 'deadline_reminder')));
    expect(response.status).toBe(200);
    expect(await storedOf(user.id)).toEqual({
      deadline_reminder: { push: false, email: false },
      like: { push: false },
      message_previews: false,
    });
  });

  it('a second post answers 200 and changes nothing', async () => {
    const user = await insertUser(testApp.deps.db);
    const path = pathFor(tokenFor(user.id, 'account_notice'));
    expect((await send('POST', path)).status).toBe(200);
    const stored = await storedOf(user.id);
    expect(stored).toEqual({ account_notice: { push: true, email: false } });
    const again = await send('POST', path);
    expect(again.status).toBe(200);
    expect(await again.text()).toContain(DONE);
    expect(await storedOf(user.id)).toEqual(stored);
  });

  it('a refused token answers 400 and changes nothing', async () => {
    const user = await insertUser(testApp.deps.db);
    const now = testApp.deps.clock.now();
    const valid = tokenFor(user.id, 'deadline_changed');
    const refused = [
      `${valid.slice(0, -1)}${valid.at(-1) === 'A' ? 'B' : 'A'}`,
      signToken(testApp.deps.keyRing, 'search', { u: user.id, t: 'all' }, YEAR_SECONDS, now),
      tokenFor(user.id, 'deadline_changed', new Date(now.getTime() - (YEAR_SECONDS + 1) * 1000)),
      tokenFor(user.id, 'like'),
    ];
    for (const token of refused) {
      const response = await send('POST', pathFor(token));
      expect(response.status).toBe(400);
      const html = await response.text();
      expect(html).toContain(`<p role="status">${INVALID}</p>`);
      expectPageHeaders(response);
    }
    for (const path of ['/unsubscribe', '/unsubscribe?token=', pathFor('a'.repeat(601))]) {
      expect((await send('POST', path)).status, path.slice(0, 30)).toBe(400);
    }
    expect(await storedOf(user.id)).toEqual({});
  });

  it("a deleted user's token answers 200", async () => {
    const missing = newId();
    const response = await send('POST', pathFor(tokenFor(missing, 'all')));
    expect(response.status).toBe(200);
    expect(await response.text()).toContain(DONE);
    expect(await userRow(missing)).toBeNull();
  });

  it("a mail provider's one-click post is accepted", async () => {
    const user = await insertUser(testApp.deps.db);
    const response = await send('POST', pathFor(tokenFor(user.id, 'deadline_changed')), {
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Origin: 'https://mail.example.test',
      },
      body: 'List-Unsubscribe=One-Click',
    });
    expect(response.status).toBe(200);
    expect(await storedOf(user.id)).toEqual({ deadline_changed: { push: true, email: false } });
  });

  it('a body over 1,024 bytes gives 413', async () => {
    const user = await insertUser(testApp.deps.db);
    const path = pathFor(tokenFor(user.id, 'all'));
    const body = `List-Unsubscribe=One-Click&pad=${'x'.repeat(1024)}`;
    for (const headers of [
      { 'Content-Type': 'application/x-www-form-urlencoded' },
      {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': String(Buffer.byteLength(body)),
      },
    ]) {
      const response = await send('POST', path, { headers, body });
      expect(response.status).toBe(413);
      expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8');
      expect(await response.text()).toBe('Payload too large');
    }
    expect(await storedOf(user.id)).toEqual({});
    const codes = testApp.logs
      .filter((line) => line.parsed['event'] === 'request.done')
      .map((line) => line.parsed['errorCode']);
    expect(codes.filter((code) => code === 'payload_too_large')).toHaveLength(2);
    // 1,024 bytes are accepted.
    const atLimit = await send('POST', path, { body: 'x'.repeat(1024) });
    expect(atLimit.status).toBe(200);
  });

  it('the one-click limit is 300 a minute per replica, in memory', async () => {
    const user = await insertUser(testApp.deps.db);
    const path = pathFor(tokenFor(user.id, 'deadline_changed'));
    const ip = '203.0.113.73';
    for (let n = 1; n <= 300; n += 1) {
      const response = await send('POST', path, { ip });
      expect(response.status, `post ${String(n)}`).toBe(200);
    }
    const refused = await send('POST', path, { ip });
    expect(refused.status).toBe(429);
    expect(await refused.text()).toBe('Too many requests');
    const [row] = await testApp.deps.db
      .select({ count: sql<number>`count(*)::int` })
      .from(rateLimits)
      .where(like(rateLimits.key, '%web_unsub%'));
    expect(row?.count).toBe(0);
  });
});

describe('the unsubscribe routes', () => {
  it('headers', async () => {
    const user = await insertUser(testApp.deps.db);
    const path = pathFor(tokenFor(user.id, 'all'));
    const get = await send('GET', path);
    expect(get.status).toBe(200);
    expectPageHeaders(get);
    const post = await send('POST', path);
    expect(post.status).toBe(200);
    expectPageHeaders(post);
    const head = await send('HEAD', path);
    expect(head.status).toBe(200);
    for (const name of [
      'content-type',
      'cache-control',
      'x-robots-tag',
      'content-security-policy',
    ]) {
      expect(head.headers.get(name), name).toBe(get.headers.get(name));
    }
    expect(await head.text()).toBe('');
    // gzip when accepted.
    const gzipped = await send('GET', path, { headers: { 'Accept-Encoding': 'gzip' } });
    expect(gzipped.headers.get('content-encoding')).toBe('gzip');
  });

  it('no session is read', async () => {
    const user = await insertUser(testApp.deps.db);
    const response = await send('GET', pathFor(tokenFor(user.id, 'all')), {
      headers: {
        Authorization: `Bearer ${'A'.repeat(43)}`,
        Cookie: '__Host-os_session=garbage; os_session=garbage',
      },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('set-cookie')).toBeNull();
    const post = await send('POST', pathFor(tokenFor(user.id, 'all')), {
      headers: { Authorization: `Bearer ${'A'.repeat(43)}` },
    });
    expect(post.status).toBe(200);
  });

  it('the token never reaches a log line', async () => {
    const user = await insertUser(testApp.deps.db);
    const kinds: UnsubscribeKind[] = ['deadline_reminder', 'all'];
    const tokens = kinds.map((kind) => tokenFor(user.id, kind));
    for (const token of tokens) {
      expect((await send('GET', pathFor(token))).status).toBe(200);
      expect((await send('POST', pathFor(token))).status).toBe(200);
    }
    const refused = tokenFor(user.id, 'like');
    expect((await send('POST', pathFor(refused))).status).toBe(400);
    expect(testApp.logs.length).toBeGreaterThan(0);
    for (const line of testApp.logs) {
      for (const token of [...tokens, refused]) {
        expect(line.raw).not.toContain(token);
        expect(line.raw).not.toContain(encodeURIComponent(token));
      }
      expect(line.raw).not.toContain(user.id);
      expect(line.raw).not.toContain('token=');
    }
    const routes = testApp.logs
      .filter((line) => line.parsed['event'] === 'request.done')
      .map((line) => line.parsed['route'])
      .filter((route) => typeof route === 'string');
    expect(routes.length).toBeGreaterThan(0);
    for (const route of routes) {
      expect(route).toBe('/unsubscribe');
    }
  });
});
