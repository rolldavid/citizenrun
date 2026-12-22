import { appEvents } from '@citizenrun/db';
import { insertUser } from '@citizenrun/db/testing';
import { NUDGE_IDS } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveSession } from '../middleware/session.ts';
import type * as SessionModule from '../middleware/session.ts';
import { signIn } from '../testing/auth.ts';
import { createTestApp } from '../testing/app.ts';
import type { TestApp } from '../testing/app.ts';

// E-WEB-34: the logged-out click beacon writes one row with no user id and never reads a session.

vi.mock('../middleware/session.ts', async (importOriginal) => {
  const original = await importOriginal<typeof SessionModule>();
  return { ...original, resolveSession: vi.fn(original.resolveSession) };
});

const ORIGIN = 'https://app.example.test';
const MINUTE_MS = 60_000;
// web_beacon allows 30 a minute per address, held in memory at half per replica.
const BEACON_PER_REPLICA = 15;

let testApp: TestApp;
let nextHost = 1;

beforeEach(async () => {
  testApp = await createTestApp();
  // Early in a minute, so a run of requests shares one window.
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(new Date(Math.ceil(now.getTime() / MINUTE_MS) * MINUTE_MS + 5_000));
});

/** Every click comes from its own address unless a case names one. */
function freshIp(): string {
  const ip = `198.51.100.${String(nextHost)}`;
  nextHost += 1;
  return ip;
}

function click(
  nudgeId: string,
  init: {
    headers?: Record<string, string>;
    body?: string | Uint8Array<ArrayBuffer>;
    ip?: string;
    origin?: string | null;
  } = {},
): Promise<Response> {
  const origin = init.origin === undefined ? ORIGIN : init.origin;
  const headers: Record<string, string> = {
    'x-real-ip': init.ip ?? freshIp(),
    ...(origin === null ? {} : { Origin: origin }),
    ...init.headers,
  };
  return Promise.resolve(
    testApp.app.request(new URL(`/r/${nudgeId}`, testApp.deps.env.PUBLIC_URL).toString(), {
      method: 'POST',
      headers,
      ...(init.body === undefined ? {} : { body: init.body }),
    }),
  );
}

function clickRows(): Promise<(typeof appEvents.$inferSelect)[]> {
  return testApp.deps.db.select().from(appEvents).where(eq(appEvents.name, 'nudge_clicked'));
}

describe('the click beacon', () => {
  it('one row with a null user per click', async () => {
    expect(testApp.deps.env.PUBLIC_URL).toBe(ORIGIN);
    const response = await click('public_page', {
      headers: { 'Content-Type': 'application/json' },
      body: '{"target":"ios"}',
    });
    expect(response.status).toBe(204);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.text()).toBe('');
    const rows = await clickRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      userId: null,
      name: 'nudge_clicked',
      props: { nudge: 'public_page', target: 'ios', logged_out: true },
      platform: 'web',
    });
  });

  it('a session cookie is ignored', async () => {
    const user = await insertUser(testApp.deps.db);
    const auth = await signIn(testApp.deps.db, user, 'cookie');
    const response = await testApp.request.post('/r/public_page', {
      auth,
      body: { target: 'ios' },
      ip: freshIp(),
    });
    expect(response.status).toBe(204);
    const rows = await clickRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.userId).toBeNull();
  });

  it('no session lookup happens', async () => {
    const user = await insertUser(testApp.deps.db);
    const auth = await signIn(testApp.deps.db, user, 'cookie');
    vi.mocked(resolveSession).mockClear();
    const response = await testApp.request.post('/r/public_page', {
      auth,
      body: { target: 'desktop' },
      ip: freshIp(),
    });
    expect(response.status).toBe(204);
    expect(vi.mocked(resolveSession)).not.toHaveBeenCalled();
  });

  it('an empty body and a text body are accepted', async () => {
    expect((await click('public_page')).status).toBe(204);
    expect(
      (
        await click('public_page', {
          headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
          body: '{}',
        })
      ).status,
    ).toBe(204);
    const rows = await clickRows();
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.props).toEqual({ nudge: 'public_page', target: null, logged_out: true });
      expect(row.userId).toBeNull();
    }
  });

  it('an unknown id is refused', async () => {
    const response = await click('bar', {
      headers: { 'Content-Type': 'application/json' },
      body: '{"target":"ios"}',
    });
    expect(response.status).toBe(400);
    expect(response.headers.get('content-type') ?? '').toMatch(/^text\/plain/);
    expect(await clickRows()).toEqual([]);
  });

  it('a bad body is refused', async () => {
    const json = { 'Content-Type': 'application/json' };
    const oversized = `{"target":"ios"}${' '.repeat(201 - '{"target":"ios"}'.length)}`;
    expect(Buffer.byteLength(oversized)).toBe(201);
    const cases: { headers: Record<string, string>; body: string | Uint8Array<ArrayBuffer> }[] = [
      { headers: json, body: '{"target":"tablet"}' },
      { headers: json, body: '{"target":"ios","x":1}' },
      { headers: json, body: 'not json' },
      { headers: json, body: oversized },
      { headers: { 'Content-Type': 'multipart/form-data; boundary=x' }, body: '{}' },
      // Bytes with no media type at all (a string body would get text/plain).
      { headers: {}, body: new TextEncoder().encode('{}') },
    ];
    for (const init of cases) {
      const response = await click('public_page', init);
      expect(response.status, String(init.body)).toBe(400);
      expect(response.headers.get('content-type') ?? '', String(init.body)).toMatch(/^text\/plain/);
    }
    expect(await clickRows()).toEqual([]);
  });

  it('a cross-site origin is refused', async () => {
    for (const origin of ['https://evil.example.test', null]) {
      const response = await click('public_page', {
        origin,
        headers: { 'Content-Type': 'application/json' },
        body: '{"target":"ios"}',
      });
      expect(response.status, String(origin)).toBe(403);
      expect(await response.text()).toBe('Forbidden');
    }
    expect(await clickRows()).toEqual([]);
  });

  it('rate-limited', async () => {
    const ip = freshIp();
    for (let i = 0; i < BEACON_PER_REPLICA; i += 1) {
      expect((await click('public_page', { ip })).status).toBe(204);
    }
    const refused = await click('public_page', { ip });
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(await clickRows()).toHaveLength(BEACON_PER_REPLICA);
  });

  it('each of the seven ids is accepted', async () => {
    expect(NUDGE_IDS).toHaveLength(7);
    for (const nudgeId of NUDGE_IDS) {
      expect((await click(nudgeId)).status, nudgeId).toBe(204);
    }
    const rows = await clickRows();
    expect(rows).toHaveLength(7);
    expect(rows.map((row) => (row.props as { nudge: string }).nudge).sort()).toEqual(
      [...NUDGE_IDS].sort(),
    );
  });
});
