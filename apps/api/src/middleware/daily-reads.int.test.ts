import { dayPeriod, rateLimits, usageCounters } from '@citizenrun/db';
import {
  insertDistrict,
  insertJurisdiction,
  insertOffice,
  insertPerson,
  insertUser,
} from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import { eq, like, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { DAILY_READ_LIMITS, HIGH_DAY_READ_LIMITS, READ_HOLD_UNITS } from '../config/rate-limits.ts';
import { createApp } from '../app.ts';
import { HIGH_DAY_CHECK_MS, VISITOR_ALERT_FLOOR } from '../services/usage/visitor-reading.ts';
import { signIn } from '../testing/auth.ts';
import { createTestApp } from '../testing/app.ts';
import type { TestApp } from '../testing/app.ts';
import { DAILY_FLUSH_UNITS, createDailyMeter } from './daily-reads.ts';
import { addrKey, readWindow, userKey, windowStart } from './rate-limit-store.ts';
import { addressHashOf, networkHashOf } from './rate-limit.ts';

// The daily limits on reading the civic data (D-1088).

const DAY_MS = 86_400_000;
const IP = '203.0.113.77';
const OTHER_IP = '203.0.113.78';
const GOOGLEBOT = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';

type Action = 'list_day' | 'page_day' | 'zip_day';

function addressKeyOf(testApp: TestApp, ip: string, action: Action): string {
  const now = testApp.deps.clock.now();
  return addrKey(addressHashOf(testApp.deps.keyRing, ip, now), action, '1d');
}

function networkKeyOf(testApp: TestApp, ip: string, action: Action): string {
  const hash = networkHashOf(testApp.deps.keyRing, ip, testApp.deps.clock.now());
  return addrKey(hash ?? 'no-network', `network_${action}`, '1d');
}

/** Sets the day's shared count of a key, as the other replicas would have left it. */
async function setCount(testApp: TestApp, key: string, count: number): Promise<void> {
  const start = windowStart('1d', testApp.deps.clock.now());
  await testApp.deps.db
    .insert(rateLimits)
    .values({ key, windowStart: start, count })
    .onConflictDoUpdate({ target: [rateLimits.key, rateLimits.windowStart], set: { count } });
}

function countOf(testApp: TestApp, key: string): Promise<number> {
  return readWindow(testApp.deps.db, key, '1d', testApp.deps.clock.now());
}

async function dayRows(testApp: TestApp): Promise<number> {
  const [row] = await testApp.deps.db
    .select({ count: sql<number>`count(*)::int` })
    .from(rateLimits)
    .where(like(rateLimits.key, '%_day:1d'));
  return row?.count ?? -1;
}

async function officeWithSlug(testApp: TestApp, slug: string): Promise<void> {
  const { db } = testApp.deps;
  const jurisdiction = await insertJurisdiction(db, {});
  const district = await insertDistrict(db, { jurisdictionId: jurisdiction.id });
  await insertOffice(db, { districtId: district.id, jurisdictionId: jurisdiction.id, slug });
}

function secondsToMidnight(testApp: TestApp): number {
  const now = testApp.deps.clock.now();
  return Math.ceil((windowStart('1d', now).getTime() + DAY_MS - now.getTime()) / 1000);
}

describe('the daily limits of a visitor', () => {
  const reads: [string, Action, (testApp: TestApp) => Promise<{ status: number }>][] = [
    ['the office list', 'list_day', (a) => a.request.get('/v1/offices', { ip: IP })],
    ['the grid', 'list_day', (a) => a.request.get('/v1/explore', { ip: IP })],
    [
      'the offices of a ZIP code',
      'list_day',
      (a) => a.request.post('/v1/offices/query', { ip: IP, body: { zip: '00034' } }),
    ],
    [
      'the grid of a ZIP code',
      'list_day',
      (a) => a.request.post('/v1/explore/query', { ip: IP, body: { zip: '00034' } }),
    ],
    ['search', 'list_day', (a) => a.request.get('/v1/search', { ip: IP, query: { q: 'clerk' } })],
    ['an office', 'page_day', (a) => a.request.get('/v1/offices/some-office', { ip: IP })],
    ['a person', 'page_day', (a) => a.request.get('/v1/people/some-person', { ip: IP })],
    ['a record', 'page_day', (a) => a.request.get(`/v1/people/${newId()}/record`, { ip: IP })],
    ['funding', 'page_day', (a) => a.request.get(`/v1/people/${newId()}/money`, { ip: IP })],
    [
      'a ZIP code',
      'zip_day',
      (a) => a.request.post('/v1/geo/zip', { ip: IP, body: { zip: '00034' } }),
    ],
  ];

  it.each(reads)('%s answers 429 once the day is used up', async (_name, action, read) => {
    const testApp = await createTestApp();
    const limits = Object.values(DAILY_READ_LIMITS).find((row) => row.action === action);
    await setCount(testApp, addressKeyOf(testApp, IP, action), limits?.visitor ?? 0);
    expect((await read(testApp)).status).toBe(429);
  });

  it('the refusal says the day is used up and when the next begins, and is not kept', async () => {
    const testApp = await createTestApp();
    const key = addressKeyOf(testApp, IP, 'list_day');
    await setCount(testApp, key, DAILY_READ_LIMITS.list.visitor);
    const res = await testApp.request.get('/v1/offices', { ip: IP });
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ error: { code: 'daily_limit_reached' } });
    expect(Number(res.headers.get('Retry-After'))).toBe(secondsToMidnight(testApp));
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    // A refused read is not counted, and nobody else is refused.
    expect(await countOf(testApp, key)).toBe(DAILY_READ_LIMITS.list.visitor);
    expect((await testApp.request.get('/v1/offices', { ip: OTHER_IP })).status).toBe(200);
    // Lists used up leaves the pages.
    expect((await testApp.request.get('/v1/offices/no-such-office', { ip: IP })).status).toBe(404);
  });

  it('the next day starts again, under a key that cannot be joined to the last', async () => {
    const testApp = await createTestApp();
    const before = addressKeyOf(testApp, IP, 'list_day');
    await setCount(testApp, before, DAILY_READ_LIMITS.list.visitor);
    expect((await testApp.request.get('/v1/offices', { ip: IP })).status).toBe(429);
    testApp.deps.clock.set(new Date(testApp.deps.clock.now().getTime() + DAY_MS));
    expect((await testApp.request.get('/v1/offices', { ip: IP })).status).toBe(200);
    expect(addressKeyOf(testApp, IP, 'list_day')).not.toBe(before);
  });

  it('light reading writes nothing, and no key holds the address', async () => {
    const testApp = await createTestApp();
    for (let read = 0; read < 10; read += 1) {
      await testApp.request.get('/v1/offices/no-such-office', { ip: IP });
    }
    expect(await dayRows(testApp)).toBe(0);
    for (let read = 10; read < DAILY_FLUSH_UNITS; read += 1) {
      await testApp.request.get('/v1/offices/no-such-office', { ip: IP });
    }
    expect(await countOf(testApp, addressKeyOf(testApp, IP, 'page_day'))).toBe(DAILY_FLUSH_UNITS);
    const rows = await testApp.deps.db.select({ key: rateLimits.key }).from(rateLimits);
    expect(rows.map((row) => row.key).join(' ')).not.toContain(IP);
  });

  it('a list counts its rows, and an office counts as a page', async () => {
    const testApp = await createTestApp();
    await officeWithSlug(testApp, 'a-counted-office');
    const list = addressKeyOf(testApp, IP, 'list_day');
    const page = addressKeyOf(testApp, IP, 'page_day');
    // Room for one row and for one page: the request after each is refused.
    await setCount(testApp, list, DAILY_READ_LIMITS.list.visitor - 1);
    await setCount(testApp, page, DAILY_READ_LIMITS.page.visitor - 5);
    const first = await testApp.request.get('/v1/offices', { ip: IP });
    expect((await first.json<{ items: unknown[] }>()).items.length).toBeGreaterThan(0);
    expect((await testApp.request.get('/v1/offices', { ip: IP })).status).toBe(429);
    expect((await testApp.request.get('/v1/offices/a-counted-office', { ip: IP })).status).toBe(
      200,
    );
    expect((await testApp.request.get('/v1/offices/a-counted-office', { ip: IP })).status).toBe(
      429,
    );
  });
});

describe('the daily limits of an IPv6 network', () => {
  const NEAR = '2001:db8:7:1::1';
  const NEAR_TOO = '2001:db8:7:ffff::1'; // another /64 of the same /48
  const FAR = '2001:db8:8:1::1';

  it('every address of a /48 shares its limit, ten times that of one address', async () => {
    const testApp = await createTestApp();
    for (const limits of Object.values(DAILY_READ_LIMITS)) {
      expect(limits.network).toBe(limits.visitor * 10);
    }
    const key = networkKeyOf(testApp, NEAR, 'list_day');
    expect(networkKeyOf(testApp, NEAR_TOO, 'list_day')).toBe(key);
    await setCount(testApp, key, DAILY_READ_LIMITS.list.network);
    for (const ip of [NEAR, NEAR_TOO]) {
      const res = await testApp.request.get('/v1/offices', { ip });
      expect(res.status, ip).toBe(429);
      expect(await res.json()).toMatchObject({ error: { code: 'daily_limit_reached' } });
    }
    expect((await testApp.request.get('/v1/offices', { ip: FAR })).status).toBe(200);
    // An account in the network has its own limit.
    const user = await insertUser(testApp.deps.db);
    const auth = await signIn(testApp.deps.db, user, 'bearer');
    expect((await testApp.request.get('/v1/offices', { ip: NEAR, auth })).status).toBe(200);
  });

  it('one address of a /48 is still held to its own limit, and leaves room for the others', async () => {
    const testApp = await createTestApp();
    const key = addressKeyOf(testApp, NEAR, 'list_day');
    await setCount(testApp, key, DAILY_READ_LIMITS.list.visitor);
    expect((await testApp.request.get('/v1/offices', { ip: NEAR })).status).toBe(429);
    expect((await testApp.request.get('/v1/offices', { ip: NEAR_TOO })).status).toBe(200);
  });

  it('a public page counts against the /48 too', async () => {
    const testApp = await createTestApp();
    await officeWithSlug(testApp, 'a-network-office');
    const key = networkKeyOf(testApp, NEAR, 'page_day');
    await setCount(testApp, key, DAILY_READ_LIMITS.page.network);
    const get = (ip: string) =>
      testApp.request.get('/office/a-network-office', { ip, client: null });
    expect((await get(NEAR_TOO)).status).toBe(429);
    expect((await get(FAR)).status).toBe(200);
  });

  it('is counted from its addresses together, under a key without the network', async () => {
    const testApp = await createTestApp();
    for (let read = 0; read < DAILY_FLUSH_UNITS; read += 1) {
      const ip = read % 2 === 0 ? NEAR : NEAR_TOO;
      await testApp.request.get('/v1/offices/no-such-office', { ip });
    }
    // Neither address has reached its first write; the two together have.
    expect(await countOf(testApp, networkKeyOf(testApp, NEAR, 'page_day'))).toBe(DAILY_FLUSH_UNITS);
    expect(await countOf(testApp, addressKeyOf(testApp, NEAR, 'page_day'))).toBe(0);
    const rows = await testApp.deps.db.select({ key: rateLimits.key }).from(rateLimits);
    expect(rows.map((row) => row.key).join(' ')).not.toContain('2001:db8');
  });

  it('an IPv4 address has none', async () => {
    const testApp = await createTestApp();
    const now = testApp.deps.clock.now();
    for (const ip of [IP, `::ffff:${IP}`, 'unknown']) {
      expect(networkHashOf(testApp.deps.keyRing, ip, now), ip).toBeNull();
    }
  });
});

describe('the daily limits of an account', () => {
  it('are their own and higher, and do not touch the address', async () => {
    const testApp = await createTestApp();
    const user = await insertUser(testApp.deps.db);
    const auth = await signIn(testApp.deps.db, user, 'bearer');
    await setCount(testApp, addressKeyOf(testApp, IP, 'list_day'), DAILY_READ_LIMITS.list.visitor);
    expect((await testApp.request.get('/v1/offices', { ip: IP, auth })).status).toBe(200);

    const other = await insertUser(testApp.deps.db);
    const otherAuth = await signIn(testApp.deps.db, other, 'bearer');
    const key = userKey(other.id, 'list_day', '1d');
    await setCount(testApp, key, DAILY_READ_LIMITS.list.user);
    const res = await testApp.request.get('/v1/offices', { ip: OTHER_IP, auth: otherAuth });
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ error: { code: 'daily_limit_reached' } });
    for (const limits of Object.values(DAILY_READ_LIMITS)) {
      expect(limits.user).toBeGreaterThan(limits.visitor);
    }
  });
});

describe('a day of unusual reading', () => {
  const NETWORK_IP = '2001:db8:9:1::1';

  /** Sets what all visitors have read today. */
  async function setTotal(testApp: TestApp, count: number): Promise<void> {
    await testApp.deps.db
      .insert(usageCounters)
      .values({ name: 'visitor.list.day', period: dayPeriod(testApp.deps.clock.now()), count })
      .onConflictDoUpdate({ target: [usageCounters.name, usageCounters.period], set: { count } });
  }

  const read = (testApp: TestApp, ip: string, path = '/v1/offices') =>
    testApp.request.get(path, { ip });

  it('lowers the allowance of an address and of its network, for lists and for pages', async () => {
    const testApp = await createTestApp();
    const { list, page } = HIGH_DAY_READ_LIMITS;
    await setCount(testApp, addressKeyOf(testApp, IP, 'list_day'), list.visitor);
    await setCount(testApp, addressKeyOf(testApp, IP, 'page_day'), page.visitor);
    await setCount(testApp, networkKeyOf(testApp, NETWORK_IP, 'list_day'), list.network);
    await setTotal(testApp, VISITOR_ALERT_FLOOR.list + 1);
    // What the address read before the day turned counts; the answer is the one it always gets.
    const res = await read(testApp, IP);
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ error: { code: 'daily_limit_reached' } });
    expect(Number(res.headers.get('Retry-After'))).toBe(secondsToMidnight(testApp));
    expect((await read(testApp, IP, '/v1/offices/no-such-office')).status).toBe(429);
    expect((await read(testApp, NETWORK_IP)).status).toBe(429);
  });

  it('the same reading passes on a normal day, up to and at the level', async () => {
    const testApp = await createTestApp();
    await setCount(
      testApp,
      addressKeyOf(testApp, IP, 'list_day'),
      HIGH_DAY_READ_LIMITS.list.visitor,
    );
    await setTotal(testApp, VISITOR_ALERT_FLOOR.list);
    expect((await read(testApp, IP)).status).toBe(200);
  });

  it('a person at 200 rows, an account and a ZIP code looked up see nothing of it', async () => {
    const testApp = await createTestApp();
    await setTotal(testApp, VISITOR_ALERT_FLOOR.list * 20);
    await setCount(testApp, addressKeyOf(testApp, IP, 'list_day'), 200);
    for (let screen = 0; screen < 10; screen += 1) {
      expect((await read(testApp, IP)).status).toBe(200);
    }
    const user = await insertUser(testApp.deps.db);
    const auth = await signIn(testApp.deps.db, user, 'bearer');
    await setCount(testApp, userKey(user.id, 'list_day', '1d'), DAILY_READ_LIMITS.list.user - 1);
    expect((await testApp.request.get('/v1/offices', { ip: IP, auth })).status).toBe(200);
    await setCount(
      testApp,
      addressKeyOf(testApp, IP, 'zip_day'),
      DAILY_READ_LIMITS.zip.visitor - 1,
    );
    const zip = await testApp.request.post('/v1/geo/zip', { ip: IP, body: { zip: '00034' } });
    expect(zip.status).not.toBe(429);
  });

  it('ends at midnight UTC', async () => {
    const testApp = await createTestApp();
    const used = HIGH_DAY_READ_LIMITS.list.visitor;
    await setCount(testApp, addressKeyOf(testApp, IP, 'list_day'), used);
    await setTotal(testApp, VISITOR_ALERT_FLOOR.list + 1);
    expect((await read(testApp, IP)).status).toBe(429);
    testApp.deps.clock.set(new Date(testApp.deps.clock.now().getTime() + DAY_MS));
    expect((await read(testApp, IP)).status).toBe(200);
    // The same count is within the new day's normal allowance.
    await setCount(testApp, addressKeyOf(testApp, OTHER_IP, 'list_day'), used);
    expect((await read(testApp, OTHER_IP)).status).toBe(200);
  });

  it('two replicas both learn of it, a quiet one at its next look', async () => {
    const testApp = await createTestApp();
    await setCount(
      testApp,
      addressKeyOf(testApp, IP, 'list_day'),
      HIGH_DAY_READ_LIMITS.list.visitor,
    );
    const replicas = [0, 1].map(() => createApp({ ...testApp.deps }, { devMailbox: false }));
    const statuses = async (): Promise<number[]> => {
      const out: number[] = [];
      for (const replica of replicas) {
        const res = await replica.request('/v1/offices', {
          headers: { 'x-real-ip': IP, 'X-OS-Client': 'web' },
        });
        out.push(res.status);
      }
      return out;
    };
    expect(await statuses()).toEqual([200, 200]);
    await setTotal(testApp, VISITOR_ALERT_FLOOR.list + 1);
    expect(HIGH_DAY_CHECK_MS).toBeLessThanOrEqual(60_000);
    testApp.deps.clock.set(new Date(testApp.deps.clock.now().getTime() + HIGH_DAY_CHECK_MS));
    expect(await statuses()).toEqual([429, 429]);
  });

  it('leaves the normal allowance when the totals cannot be read', async () => {
    const testApp = await createTestApp();
    const { db } = testApp.deps;
    await setCount(
      testApp,
      addressKeyOf(testApp, IP, 'list_day'),
      HIGH_DAY_READ_LIMITS.list.visitor,
    );
    await setTotal(testApp, VISITOR_ALERT_FLOOR.list + 1);
    await db.execute(sql`alter table usage_counters rename to usage_counters_away`);
    try {
      expect((await read(testApp, IP)).status).toBe(200);
    } finally {
      await db.execute(sql`alter table usage_counters_away rename to usage_counters`);
    }
  });
});

describe('the public pages', () => {
  it('an office page past the limit is the app with 429 and no data, whatever the caller says it is', async () => {
    const testApp = await createTestApp();
    await officeWithSlug(testApp, 'a-public-office');
    await insertPerson(testApp.deps.db, { slug: 'a-public-person' });
    const get = (path: string, agent: string) =>
      testApp.request.get(path, { ip: IP, client: null, headers: { 'User-Agent': agent } });

    expect((await get('/office/a-public-office', GOOGLEBOT)).status).toBe(200);
    // A replica that had not counted this address yet, after the others used the day up.
    const page = addressKeyOf(testApp, IP, 'page_day');
    await setCount(testApp, page, DAILY_READ_LIMITS.page.visitor);
    const later = createApp({ ...testApp.deps }, { devMailbox: false });
    for (const path of [
      '/office/a-public-office',
      '/c/a-public-person',
      '/c/a-public-person/funding',
    ]) {
      const res = await later.request(path, {
        headers: { 'x-real-ip': IP, 'User-Agent': GOOGLEBOT },
      });
      const html = await res.text();
      expect(res.status, path).toBe(429);
      expect(res.headers.get('Cache-Control')).toBe('no-store');
      expect(Number(res.headers.get('Retry-After'))).toBe(secondsToMidnight(testApp));
      expect(html).toContain('<html');
      expect(html).not.toContain('a-public-office');
    }
    for (const path of ['/', '/explore', '/robots.txt']) {
      const res = await later.request(path, { headers: { 'x-real-ip': IP } });
      expect(res.status, path).toBe(200);
    }
  });
});

describe('the meter', () => {
  const NOW = new Date('2027-03-10T12:00:00.000Z');
  const READER = { userId: null, addrHash: 'fixture-hash', networkHash: null };
  const KEY = addrKey('fixture-hash', 'zip_day', '1d');
  const LIMIT = DAILY_READ_LIMITS.zip.visitor;
  const NORMAL_DAY = () => Promise.resolve(false);

  it('two replicas and a restarted one share the count, each within one flush', async () => {
    const { db } = (await createTestApp()).deps;
    await db.delete(rateLimits).where(eq(rateLimits.key, KEY));
    const replicas = [createDailyMeter(db, NORMAL_DAY), createDailyMeter(db, NORMAL_DAY)];
    let spent = 0;
    for (let turn = 0; turn < LIMIT * 2; turn += 1) {
      const result = await replicas[turn % 2]?.spend(READER, 'zip', 1, NOW);
      spent += result?.ok === true ? 1 : 0;
    }
    expect(spent).toBeGreaterThanOrEqual(LIMIT);
    expect(spent).toBeLessThanOrEqual(LIMIT + 2 * DAILY_FLUSH_UNITS);
    const restarted = createDailyMeter(db, NORMAL_DAY);
    expect(await restarted.spend(READER, 'zip', 1, NOW)).toEqual({
      ok: false,
      retryAfterSeconds: 43_200,
    });
  });

  it('asks about the day only for a reader past the smaller allowance', async () => {
    const { db } = (await createTestApp()).deps;
    let asked = 0;
    const meter = createDailyMeter(db, () => {
      asked += 1;
      return Promise.resolve(true);
    });
    const reader = { userId: null, addrHash: 'asked-about', networkHash: null };
    const { visitor } = HIGH_DAY_READ_LIMITS.list;
    expect(await meter.spend(reader, 'list', visitor, NOW)).toMatchObject({ ok: true });
    expect(asked).toBe(0);
    expect(await meter.spend(reader, 'list', 1, NOW)).toMatchObject({ ok: false });
    expect(asked).toBe(1);
  });

  it('reads sent at once do not pass together: each holds a full page until it is answered', async () => {
    const { db } = (await createTestApp()).deps;
    const meter = createDailyMeter(db, () => Promise.resolve(true));
    const reader = { userId: null, addrHash: 'at-once', networkHash: null };
    const page = READ_HOLD_UNITS.list;
    const burst = await Promise.all(
      Array.from({ length: 240 }, () => meter.spend(reader, 'list', 1, NOW, page - 1)),
    );
    const passed = burst.filter((result) => result.ok);
    expect(passed).toHaveLength(Math.ceil(HIGH_DAY_READ_LIMITS.list.visitor / page));
    // Answered with one row each, they leave the rest of the allowance.
    for (const result of passed) {
      result.release();
    }
    expect(await meter.spend(reader, 'list', 1, NOW)).toMatchObject({ ok: true });
  });

  it('a full meter lets the longest unused go and still answers', async () => {
    const { db } = (await createTestApp()).deps;
    const meter = createDailyMeter(db, NORMAL_DAY, 2);
    for (const addrHash of ['full-a', 'full-b', 'full-c', 'full-a']) {
      const reader = { userId: null, addrHash, networkHash: null };
      expect(await meter.spend(reader, 'zip', 1, NOW)).toMatchObject({ ok: true });
    }
  });
});
