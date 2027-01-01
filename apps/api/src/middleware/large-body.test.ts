import { request as httpRequest } from 'node:http';
import { describe, expect, it, onTestFinished } from 'vitest';
import { ApiError } from '@citizenrun/shared';
import { createRouter, defineRoute, registerRoute } from '../router.ts';
import type { RouteContext } from '../router.ts';
import { startTestServer } from '../testing/start-test-server.ts';
import { createUnitDeps } from '../testing/unit-deps.ts';
import { bodyLimit } from './body-limit.ts';
import { handleError } from './handle-error.ts';
import { LARGE_BODIES_AT_ONCE, LARGE_BODIES_OF_ONE, largeBody } from './large-body.ts';
import { createRouteMetaIndex } from './route-meta.ts';
import type { Viewer } from './session.ts';
import { requestVariables } from './variables.ts';

const NO_CONTEXT: RouteContext = { routeMiddleware: [], getOpenApiDocument: () => ({}) };
const [USUAL, LARGE] = [1_000, 5_000];

/** Everybody signed in names themselves in a header; `held` keeps the handlers from their end. */
function buildApp({
  isOpen = true,
  held,
  aDay = Infinity,
  within = () => 60_000,
}: {
  isOpen?: boolean;
  held?: Promise<void>;
  aDay?: number;
  within?: (bytes: number) => number;
} = {}) {
  const deps = createUnitDeps();
  const index = createRouteMetaIndex();
  const app = createRouter();
  const seen = { signedIn: 0, handled: 0, counted: [] as number[] };
  app.use('*', requestVariables(deps));
  app.use('/v1/*', bodyLimit(deps, index));
  app.use('/v1/*', async (c, next) => {
    const userId = c.req.header('x-user');
    if (userId === undefined) return c.text('Who are you?', 401);
    seen.signedIn += 1;
    c.set('viewer', { userId } as Viewer); // no other field of it is read
    return next();
  });
  app.use(
    '/v1/*',
    largeBody(deps, index, {
      isOpen: () => Promise.resolve(isOpen),
      count: (_viewer, bytes) => {
        seen.counted.push(bytes);
        const sum = seen.counted.reduce((all, each) => all + each, 0);
        return sum > aDay ? Promise.reject(new ApiError('daily_limit_reached')) : Promise.resolve();
      },
      arrivesWithin: within,
    }),
  );
  const route = defineRoute({
    ...{ method: 'post', path: '/v1/things', operationId: 'createThing' },
    responses: { 200: { description: 'Ok.' } },
    meta: {
      ...{ auth: 'none', rateLimit: 'clientErrors' },
      ...{ bodyLimitBytes: USUAL, largeBodyLimitBytes: LARGE },
    },
    errors: ['payload_too_large', 'rate_limited', 'daily_limit_reached'],
  });
  registerRoute(
    app,
    route,
    async (c) => {
      seen.handled += 1;
      const { length } = await c.req.text();
      await held;
      return c.json({ length });
    },
    NO_CONTEXT,
  );
  index.load(app);
  app.onError(handleError(deps));
  return { app, seen };
}

type App = ReturnType<typeof buildApp>['app'];

const send = (app: App, bytes: number, user?: string) =>
  app.request('/v1/things', {
    method: 'POST',
    headers: {
      'Content-Length': String(bytes),
      ...(user === undefined ? {} : { 'x-user': user }),
    },
    body: 'a'.repeat(bytes),
  });

/** A body that says nothing of its length, and how much of it was read. */
async function sendUnsaid(app: App, bytes: number, user?: string) {
  const read = { bytes: 0 };
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        if (read.bytes >= bytes) {
          controller.close();
          return;
        }
        read.bytes += 100;
        controller.enqueue(new Uint8Array(100).fill(97));
      },
    },
    { highWaterMark: 0 },
  );
  const headers = user === undefined ? undefined : { 'x-user': user };
  const init = { method: 'POST', ...(headers === undefined ? {} : { headers }), body };
  const request = new Request('http://localhost/v1/things', { ...init, duplex: 'half' } as never); // the types of the platform lack `duplex`
  const { status } = await app.request(request);
  return { status, read: read.bytes };
}

describe('a large body', () => {
  it('is taken from somebody signed in, up to the limit of its route', async () => {
    const { app } = buildApp();
    expect((await send(app, USUAL, 'ann')).status).toBe(200);
    const answer = await send(app, LARGE, 'ann');
    expect([answer.status, await answer.json()]).toEqual([200, { length: LARGE }]);
    expect((await send(app, LARGE + 1, 'ann')).status).toBe(413);
  });

  it('is not read before it is known who asks, whether its length was said or not', async () => {
    const { app, seen } = buildApp();
    expect((await send(app, LARGE)).status).toBe(401);
    expect(await sendUnsaid(app, LARGE)).toEqual({ status: 401, read: 0 });
    expect(await sendUnsaid(app, LARGE, 'ann')).toEqual({ status: 200, read: LARGE });
    expect((await sendUnsaid(app, LARGE * 3, 'ann')).status).toBe(413);
    expect(seen.signedIn).toBe(2);
  });

  it('is too large while private groups are closed', async () => {
    const { app } = buildApp({ isOpen: false });
    expect((await send(app, USUAL, 'ann')).status).toBe(200);
    expect((await send(app, USUAL + 1, 'ann')).status).toBe(413);
    expect((await sendUnsaid(app, USUAL, 'ann')).status).toBe(200);
    expect((await sendUnsaid(app, LARGE, 'ann')).status).toBe(413);
  });

  it('is one of few at once, for each person and for all, and each place is free again', async () => {
    let end = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      end = resolve;
    });
    const { app, seen } = buildApp({ held });
    const started = async (count: number) => {
      while (seen.handled < count) await new Promise((resolve) => setImmediate(resolve));
    };
    const running: ReturnType<typeof send>[] = [];
    for (let n = 0; n < LARGE_BODIES_OF_ONE; n += 1) running.push(send(app, LARGE, 'ann'));
    await started(LARGE_BODIES_OF_ONE);
    const third = await send(app, LARGE, 'ann');
    expect([third.status, third.headers.get('retry-after')]).toEqual([429, '5']);
    for (let n = LARGE_BODIES_OF_ONE; n < LARGE_BODIES_AT_ONCE; n += 1) {
      running.push(send(app, LARGE, `person ${String(n)}`));
    }
    await started(LARGE_BODIES_AT_ONCE);
    expect((await send(app, LARGE, 'ben')).status).toBe(429);
    // A usual one never waits for them.
    const usual = send(app, USUAL, 'ben');
    await started(LARGE_BODIES_AT_ONCE + 1);
    end();
    expect((await usual).status).toBe(200);
    for (const each of running) expect((await each).status).toBe(200);
    expect((await send(app, LARGE, 'ann')).status).toBe(200);
  });

  it('counts to the day before it is read, and a usual one does not', async () => {
    const { app, seen } = buildApp({ aDay: 2 * LARGE });
    await send(app, USUAL, 'ann');
    expect(await sendUnsaid(app, USUAL, 'ann')).toEqual({ status: 200, read: USUAL });
    expect(seen.counted).toEqual([]);
    expect((await send(app, LARGE, 'ann')).status).toBe(200);
    // Nobody said how long it is, so it counts as it grows, before anybody works with it.
    expect((await sendUnsaid(app, LARGE, 'ann')).status).toBe(200);
    expect(seen.counted).toEqual([LARGE, 2 * USUAL, USUAL, USUAL, USUAL]);
    const { handled } = seen;
    expect((await send(app, LARGE, 'ann')).status).toBe(429);
    expect((await sendUnsaid(app, LARGE, 'ann')).status).toBe(429);
    expect(seen.handled).toBe(handled);
  });

  it('takes no place while it is as small as a usual one, whether its length was said or not', async () => {
    const { app, seen } = buildApp();
    const waiting = [];
    const ends: (() => void)[] = [];
    for (let n = 0; n < LARGE_BODIES_AT_ONCE + 1; n += 1) {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(USUAL).fill(97));
          ends.push(() => {
            controller.close();
          });
        },
      });
      const init = { method: 'POST', headers: { 'x-user': 'ann' }, body, duplex: 'half' };
      waiting.push(app.request(new Request('http://localhost/v1/things', init)));
    }
    while (seen.signedIn < waiting.length) await new Promise((resolve) => setImmediate(resolve));
    expect((await send(app, LARGE, 'ann')).status).toBe(200);
    for (const end of ends) end();
    for (const each of waiting) expect((await each).status).toBe(200);
  });

  /** A body that brings its parts at once and then never ends. */
  const stalled = (app: App, bytes: number, headers: Record<string, string> = {}) => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let sent = 0; sent < bytes; sent += 100) controller.enqueue(new Uint8Array(100));
      },
    });
    const init = { method: 'POST', headers: { 'x-user': 'ann', ...headers }, body, duplex: 'half' };
    return app.request(new Request('http://localhost/v1/things', init));
  };

  it('that never ends counts all the same, so its places are not free to hold', async () => {
    const { app, seen } = buildApp({ aDay: 4 * USUAL, within: () => 20 });
    for (let n = 0; n < 2; n += 1) {
      expect((await stalled(app, 2 * USUAL)).status).toBe(429);
    }
    const sum = () => seen.counted.reduce((all, each) => all + each, 0);
    expect(sum()).toBe(4 * USUAL);
    const last = await stalled(app, 2 * USUAL);
    expect(await last.json()).toMatchObject({ error: { code: 'daily_limit_reached' } });
    expect(seen.handled).toBe(0);
  });

  it('has time for what came and not for what it says is to come', async () => {
    const { app } = buildApp({ within: (bytes) => (bytes >= LARGE ? 60_000 : 20) });
    const answer = await stalled(app, 2 * USUAL, { 'Content-Length': String(LARGE) });
    expect(answer.status).toBe(429);
  });

  it('has to arrive in time over a real connection, and gives its place back', async () => {
    const { app, seen } = buildApp({ within: () => 200 });
    const server = await startTestServer(app);
    onTestFinished(() => server.close());
    const url = `${server.url}/v1/things`;
    /** Sends the first byte, and never the rest. */
    const slowly = (headers: Record<string, string>) =>
      new Promise<number | undefined>((resolve, reject) => {
        const sent = httpRequest(url, { method: 'POST', headers: { 'x-user': 'ann', ...headers } });
        sent.on('response', (answer) => {
          resolve(answer.statusCode);
          sent.destroy();
        });
        sent.on('error', reject);
        sent.write('a');
      });
    for (let n = 0; n < LARGE_BODIES_OF_ONE + 1; n += 1) {
      expect(await slowly({ 'Content-Length': String(LARGE) })).toBe(429);
      expect(await slowly({ 'Transfer-Encoding': 'chunked' })).toBe(429);
    }
    expect(seen.handled).toBe(0);
    const whole = await new Promise<number | undefined>((resolve, reject) => {
      const headers = { 'x-user': 'ann', 'Content-Length': String(LARGE) };
      const sent = httpRequest(url, { method: 'POST', headers }, (answer) => {
        answer.resume();
        resolve(answer.statusCode);
      });
      sent.on('error', reject);
      sent.end('a'.repeat(LARGE));
    });
    expect(whole).toBe(200);
  });
});
