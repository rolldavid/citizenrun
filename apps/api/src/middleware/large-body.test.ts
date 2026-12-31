import { describe, expect, it } from 'vitest';
import { createRouter, defineRoute, registerRoute } from '../router.ts';
import type { RouteContext } from '../router.ts';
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
function buildApp({ isOpen = true, held }: { isOpen?: boolean; held?: Promise<void> } = {}) {
  const deps = createUnitDeps();
  const index = createRouteMetaIndex();
  const app = createRouter();
  const seen = { signedIn: 0, handled: 0 };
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
    largeBody(deps, index, () => Promise.resolve(isOpen)),
  );
  const route = defineRoute({
    ...{ method: 'post', path: '/v1/things', operationId: 'createThing' },
    responses: { 200: { description: 'Ok.' } },
    meta: {
      ...{ auth: 'none', rateLimit: 'clientErrors' },
      ...{ bodyLimitBytes: USUAL, largeBodyLimitBytes: LARGE },
    },
    errors: ['payload_too_large', 'rate_limited'],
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
});
