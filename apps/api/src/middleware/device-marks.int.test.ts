import { rateLimits, users } from '@citizenrun/db';
import { LEGAL_VERSIONS, MARKS_HEADER } from '@citizenrun/shared';
import type { SessionInfo } from '@citizenrun/shared';
import { loadKeyRing } from '@citizenrun/shared/crypto';
import { FakeClock } from '@citizenrun/shared/testing';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../testing/app.ts';
import type { TestApp } from '../testing/app.ts';
import { FakeIdentityProviders } from '../testing/fakes/identity.ts';
import type { TestResponse } from '../testing/request.ts';
import { markedDevice, newMark } from './device-marks.ts';

// D-1242: the mark of a device on which an email address was proved, through the routes that give it
// and take it.
const HOUR_MS = 3_600_000;
const MARK = /^[\w-]{43}\.\d{10}\.[0-9a-f]{64}$/;
const MARK_DAYS_SECONDS = 180 * 24 * 60 * 60;
const SIGNUP = {
  age: { method: 'none', sourceTier: null },
  agreements: {
    termsVersion: LEGAL_VERSIONS.terms,
    contentPolicyVersion: LEGAL_VERSIONS.content_policy,
    privacyPolicyVersion: LEGAL_VERSIONS.privacy_policy,
  },
};

let testApp: TestApp;
let identity: FakeIdentityProviders;
let nextHost = 1;
const freshIp = (): string => `198.51.100.${String(nextHost++ % 250)}`;

beforeEach(async () => {
  const clock = new FakeClock();
  identity = new FakeIdentityProviders(clock);
  testApp = await createTestApp({ clock, identity, env: identity.googleEnv() });
  // A few minutes into an hour, so that no case crosses a window by itself.
  const hour = Math.floor(clock.now().getTime() / HOUR_MS) * HOUR_MS;
  clock.set(new Date(hour + 300_000));
});

/** A browser: it keeps what it is told to, in the order in which a browser sends it back. */
class Browser {
  readonly jar = new Map<string, string>();
  readonly said: string[] = [];

  async post(path: string, body: unknown): Promise<TestResponse> {
    const cookie = [...this.jar].map(([name, value]) => `${name}=${value}`).join('; ');
    const response = await testApp.request.post(path, {
      ip: freshIp(),
      client: 'web/1.4.0',
      body,
      headers: cookie === '' ? {} : { Cookie: cookie },
    });
    for (const line of response.headers.getSetCookie()) {
      this.said.push(line);
      const [pair = ''] = line.split(';');
      const at = pair.indexOf('=');
      const name = pair.slice(0, at);
      if (/max-age=0(?:;|$)/i.test(line)) this.jar.delete(name);
      else this.jar.set(name, pair.slice(at + 1));
    }
    return response;
  }

  ask(email: string): Promise<TestResponse> {
    return this.post('/v1/auth/email/start', { email });
  }

  async signIn(email: string): Promise<SessionInfo> {
    const started = await this.ask(email);
    expect(started.status).toBe(200);
    const { pendingToken } = await started.json<{ pendingToken: string }>();
    const code = testApp.fakes.mailer.codeFor(email);
    const answer = await this.post('/v1/auth/email/verify', { pendingToken, code, signup: SIGNUP });
    expect(answer.status).toBe(200);
    return answer.json<SessionInfo>();
  }

  /** Signs in and out again: who is signed in has a count of their own anyway. */
  async wasIn(email: string): Promise<void> {
    await this.signIn(email);
    expect((await this.post('/v1/auth/logout', {})).status).toBe(204);
  }

  marks(): string[] {
    return [...this.jar].filter(([name]) => name.includes('os_mark_')).map(([, value]) => value);
  }
}

/** The number of the device in a mark, where it is one of `email`. */
const deviceOf = (mark: string | null | undefined, email: string): string | null => {
  const { keyRing, clock } = testApp.deps;
  return markedDevice(keyRing, { email, marks: [mark ?? ''], now: clock.now() });
};
const madeFor = (email: string): string =>
  newMark(testApp.deps.keyRing, { email, device: null, now: testApp.deps.clock.now() });
const nextHour = (): void => {
  testApp.deps.clock.set(new Date(testApp.deps.clock.now().getTime() + HOUR_MS));
};
const statuses = async (browser: Browser, email: string, times: number): Promise<number[]> => {
  const all: number[] = [];
  for (let n = 0; n < times; n += 1) all.push((await browser.ask(email)).status);
  return all;
};

describe('the mark of a device', () => {
  it('leaves the codes of a person to the device they were on, whatever strangers use up', async () => {
    const email = 'own-device@example.test';
    const own = new Browser();
    await own.wasIn(email);
    await new Browser().wasIn('of-somebody@example.test');
    const other = new Browser();
    await other.wasIn('of-another@example.test');
    nextHour();
    expect(await statuses(new Browser(), email, 4)).toEqual([200, 200, 200, 429]);
    const refused = [await new Browser().ask(email), await other.ask(email)];
    expect(await statuses(own, email, 3)).toEqual([200, 200, 200]);
    refused.push(await own.ask(email));
    // None, a wrong one, and a right one whose own are used up: one answer.
    const told = await Promise.all(
      refused.map(async (answer) => ({
        status: answer.status,
        wait: answer.headers.get('retry-after'),
        headers: [...answer.headers.keys()].sort(),
        body: await answer.json(),
      })),
    );
    expect(told[0]?.status).toBe(429);
    expect(told[1]).toEqual(told[0]);
    expect(told[2]).toEqual(told[0]);
  });

  it('falls back to the codes of everybody once its own are used up', async () => {
    const email = 'falls-back@example.test';
    const own = new Browser();
    await own.wasIn(email);
    nextHour();
    expect(await statuses(own, email, 7)).toEqual([200, 200, 200, 200, 200, 200, 429]);
    expect(await statuses(new Browser(), email, 1)).toEqual([429]);
  });

  it('counts for each device, and a copy of one takes from its own three', async () => {
    const email = 'two-devices@example.test';
    const [first, second, copy] = [new Browser(), new Browser(), new Browser()];
    await first.wasIn(email);
    nextHour();
    await second.wasIn(email);
    for (const [name, value] of first.jar) copy.jar.set(name, value);
    nextHour();
    expect(await statuses(new Browser(), email, 4)).toEqual([200, 200, 200, 429]);
    expect(await statuses(copy, email, 4)).toEqual([200, 200, 200, 429]);
    expect(await statuses(first, email, 1)).toEqual([429]);
    expect(await statuses(second, email, 4)).toEqual([200, 200, 200, 429]);
  });

  it('gives ten codes an hour at most to all devices of an address together', async () => {
    const email = 'many-devices@example.test';
    await new Browser().wasIn(email);
    const devices = Array.from({ length: 4 }, () => {
      const device = new Browser();
      device.jar.set('__Host-os_mark_copy', madeFor(email));
      return device;
    });
    nextHour();
    expect(await statuses(new Browser(), email, 4)).toEqual([200, 200, 200, 429]);
    const all: number[] = [];
    for (const device of devices) all.push(...(await statuses(device, email, 3)));
    expect(all).toEqual([...Array.from({ length: 10 }, () => 200), 429, 429]);
  });

  it('is worth nothing for an address without an account', async () => {
    const email = 'was-deleted@example.test';
    const own = new Browser();
    await own.wasIn(email);
    await testApp.deps.db.delete(users).where(eq(users.email, email));
    nextHour();
    expect(await statuses(own, email, 4)).toEqual([200, 200, 200, 429]);
  });

  it('costs the server the same with a right one, a wrong one and none', async () => {
    const email = 'same-work@example.test';
    const [own, other] = [new Browser(), new Browser()];
    await own.wasIn(email);
    await other.wasIn('of-another@example.test');
    for (const browser of [own, other, new Browser()]) {
      nextHour();
      await testApp.deps.db.delete(rateLimits);
      await browser.ask(email);
      const rows = await testApp.deps.db.select().from(rateLimits);
      expect(rows.filter(({ key }) => key.startsWith('em:')).map(({ count }) => count)).toEqual([
        1, 1, 1,
      ]);
    }
  });

  it('is kept for 180 days in a cookie no script reads, holds no address, and outlives the session', async () => {
    const email = 'cookie@example.test';
    const own = new Browser();
    const info = await own.signIn(email);
    expect(info.mark).toBeNull();
    const marks = own.marks();
    expect(marks).toEqual([expect.stringMatching(MARK)]);
    expect(deviceOf(marks[0], email)).not.toBeNull();
    const line = own.said.find((said) => said.includes('os_mark_')) ?? '';
    expect(line).toContain(`Max-Age=${String(MARK_DAYS_SECONDS)}`);
    expect(line).toContain('HttpOnly');
    expect(line).toContain('SameSite=Lax');
    expect(line).not.toMatch(/domain/i);
    expect((await own.post('/v1/auth/logout', {})).status).toBe(204);
    expect(own.marks()).toEqual(marks);
  });

  it('is made new at a sign-in with the number it has, and is refused once it is older than 180 days', async () => {
    const email = 'renewed-mark@example.test';
    const own = new Browser();
    await own.wasIn(email);
    const [old = ''] = own.marks();
    nextHour();
    await own.wasIn(email);
    const [now = '', ...more] = own.marks();
    expect(more).toEqual([]);
    expect(now).not.toBe(old);
    expect(deviceOf(now, email)).toBe(deviceOf(old, email));
    const { clock } = testApp.deps;
    clock.set(new Date(clock.now().getTime() + MARK_DAYS_SECONDS * 1000));
    expect(deviceOf(now, email)).not.toBeNull();
    expect(deviceOf(old, email)).toBeNull();
    // With another date in it, it is none.
    const [number, , hash] = old.split('.');
    const later = String(Math.floor(clock.now().getTime() / 1000));
    expect(deviceOf([number, later, hash].join('.'), email)).toBeNull();
    clock.set(new Date(clock.now().getTime() + 1000));
    expect(deviceOf(now, email)).toBeNull();
  });

  it('is one of three at most: the oldest goes, and a sign-in makes one the newest', async () => {
    const own = new Browser();
    const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((name) => `three-${name}@example.test`) as [
      string,
      string,
      string,
      string,
    ];
    for (const email of [a, b, c, a, d]) await own.signIn(email);
    const emails = own.marks().map((mark) => [a, b, c, d].find((email) => deviceOf(mark, email)));
    expect(emails).toEqual([c, a, d]);
  });

  it('a phone gets it in the answer and sends it in a header', async () => {
    const email = 'phone@example.test';
    const ask = (marks: string | null) =>
      testApp.request.post('/v1/auth/email/start', {
        ip: freshIp(),
        body: { email },
        headers: marks === null ? {} : { [MARKS_HEADER]: marks },
      });
    const { pendingToken } = await (await ask(null)).json<{ pendingToken: string }>();
    const answer = await testApp.request.post('/v1/auth/email/verify', {
      ip: freshIp(),
      body: { pendingToken, code: testApp.fakes.mailer.codeFor(email), signup: SIGNUP },
    });
    const mark = (await answer.json<SessionInfo>()).mark ?? '';
    expect(deviceOf(mark, email)).not.toBeNull();
    expect(answer.headers.getSetCookie()).toEqual([]);
    nextHour();
    for (let n = 0; n < 3; n += 1) expect((await ask(null)).status).toBe(200);
    expect((await ask(null)).status).toBe(429);
    expect((await ask('not-a-mark,,')).status).toBe(429);
    expect((await ask(`${madeFor('of-another@example.test')},${mark}`)).status).toBe(200);
    for (const part of mark.split('.')) {
      for (const { raw } of testApp.logs) expect(raw).not.toContain(part);
    }
  });

  it('another way in renews one, and gives none to a device that has proved nothing', async () => {
    const email = 'renewed@example.test';
    // A nonce runs out by the time of the database.
    testApp.deps.clock.set(new Date());
    const withGoogle = async (marks: string | null): Promise<SessionInfo> => {
      const asked = await testApp.request.post('/v1/auth/nonce', { ip: freshIp(), body: {} });
      const { nonce, nonceHash } = await asked.json<{ nonce: string; nonceHash: string }>();
      const answer = await testApp.request.post('/v1/auth/google', {
        ip: freshIp(),
        body: {
          idToken: await identity.googleIdToken({
            nonce: nonceHash,
            email_verified: true,
            hd: 'example.test',
            sub: '300000000000000001',
            email,
          }),
          nonce,
          signup: SIGNUP,
        },
        headers: marks === null ? {} : { [MARKS_HEADER]: marks },
      });
      expect(answer.status).toBe(200);
      return answer.json<SessionInfo>();
    };
    expect((await withGoogle(null)).mark).toBeNull();
    expect((await withGoogle(madeFor('of-another@example.test'))).mark).toBeNull();
    const held = madeFor(email);
    const { mark } = await withGoogle(held);
    expect(deviceOf(mark, email)).toBe(deviceOf(held, email));
  });

  it('still counts after the keys have moved on once', () => {
    const [before, after] = ['a'.repeat(64), 'b'.repeat(64)];
    const email = 'rotated@example.test';
    const now = testApp.deps.clock.now();
    const marks = [newMark(loadKeyRing(before, null), { email, device: null, now })];
    const device = marks[0]?.split('.')[0];
    expect(markedDevice(loadKeyRing(after, before), { email, marks, now })).toBe(device);
    expect(markedDevice(loadKeyRing(after, null), { email, marks, now })).toBeNull();
    const other = { email: 'of-another@example.test', marks, now };
    expect(markedDevice(loadKeyRing(before, null), other)).toBeNull();
  });
});
