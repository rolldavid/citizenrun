import { describe, expect, it } from 'vitest';
import { officePayForReader } from '../lib/day-pay.ts';
import { createRouter, defineRoute, registerRoute } from '../router.ts';
import type { RouteContext } from '../router.ts';
import { createUnitDeps } from '../testing/unit-deps.ts';
import { cacheHeaders } from './cache-headers.ts';
import { handleError, notFound } from './handle-error.ts';
import { createRouteMetaIndex } from './route-meta.ts';
import { requestVariables } from './variables.ts';

const NO_CONTEXT: RouteContext = { routeMiddleware: [], getOpenApiDocument: () => ({}) };

function route(path: string, operationId: string) {
  return defineRoute({
    method: 'get',
    path,
    operationId,
    responses: { 200: { description: 'Ok.' } },
    meta: { auth: 'none', rateLimit: 'ref.openapi' },
    errors: [],
  });
}

const daily = Object.freeze({
  payKind: 'stipend',
  payAmountCents: 12500,
  payPeriod: 'day',
  payAnnualCents: null,
} as const);

function buildApp() {
  const deps = createUnitDeps();
  const index = createRouteMetaIndex();
  const app = createRouter();
  app.use('*', requestVariables(deps));
  app.use('/v1/*', cacheHeaders(index));
  registerRoute(app, route('/v1/doc', 'getOpenApiDocument'), (c) => c.json({}), NO_CONTEXT);
  registerRoute(app, route('/v1/plain', 'getPlain'), (c) => c.json({}), NO_CONTEXT);
  registerRoute(
    app,
    route('/v1/own', 'getOwn'),
    (c) => {
      c.header('Cache-Control', 'private, max-age=60');
      return c.json({});
    },
    NO_CONTEXT,
  );
  registerRoute(
    app,
    route('/v1/gone', 'getGone'),
    (c) => {
      // A 4xx built by the handler itself, with a header that must not survive.
      c.header('Cache-Control', 'public, max-age=600');
      return c.json({ error: { code: 'not_found', message: 'Not found.', fields: {} } }, 404);
    },
    NO_CONTEXT,
  );
  registerRoute(
    app,
    route('/v1/rates', 'getRates'),
    async (c) => {
      c.header('Cache-Control', 'private, no-cache');
      c.header('Vary', c.req.query('vary') ?? 'Accept-Encoding');
      // Overlapping requests can read the same office again in a nested post or feed.
      const first = officePayForReader(daily);
      await Promise.resolve();
      return c.json({
        first,
        embedded: [officePayForReader(daily)],
        meeting: officePayForReader({ ...daily, payPeriod: 'meeting', payKind: 'per_meeting' }),
      });
    },
    NO_CONTEXT,
  );
  index.load(app);
  app.onError(handleError(deps));
  app.notFound(notFound(deps));
  return app;
}

async function cacheControl(path: string): Promise<string | null> {
  return (await buildApp().request(path)).headers.get('cache-control');
}

describe('cacheHeaders', () => {
  it('errors are no-store', async () => {
    expect(await cacheControl('/v1/gone')).toBe('no-store');
    expect(await cacheControl('/v1/missing')).toBe('no-store');
  });

  it('the OpenAPI document is public for five minutes', async () => {
    expect(await cacheControl('/v1/doc')).toBe('public, max-age=300');
  });

  it('a route without a rule is no-store', async () => {
    expect(await cacheControl('/v1/plain')).toBe('no-store');
  });

  it("a handler's own value is kept", async () => {
    expect(await cacheControl('/v1/own')).toBe('private, max-age=60');
  });

  it('isolates old, malformed and opted-in requests across concurrent nested reads', async () => {
    const app = buildApp();
    const client = { 'X-OS-Client': 'web/1.4.0' };
    const responses = await Promise.all(
      [undefined, 'day', 'daily', 'day, day'].map((period) =>
        Promise.resolve(
          app.request('/v1/rates', {
            headers: period === undefined ? client : { ...client, 'X-OS-Pay-Period': period },
          }),
        ),
      ),
    );
    for (const [index, response] of responses.entries()) {
      expect(response.headers.get('Cache-Control')).toBe('private, no-cache');
      expect(response.headers.get('Vary')).toBe('Accept-Encoding, X-OS-Pay-Period');
      const expected =
        index === 1
          ? daily
          : { payAmountCents: null, payAnnualCents: null, payPeriod: null, payKind: null };
      expect(await response.json()).toEqual({
        first: expected,
        embedded: [expected],
        meeting: { ...daily, payPeriod: 'meeting', payKind: 'per_meeting' },
      });
    }
    expect(officePayForReader(daily)).toBe(daily);
  });

  it('does not repeat an existing selector, change Vary star or vary unrelated responses', async () => {
    const app = buildApp();
    for (const vary of ['*', 'Cookie, x-os-pay-period']) {
      const response = await app.request('/v1/rates?vary=' + encodeURIComponent(vary));
      expect(response.headers.get('Vary')).toBe(vary);
    }
    const unrelated = await app.request('/v1/doc', { headers: { 'X-OS-Pay-Period': 'day' } });
    expect(unrelated.headers.has('Vary')).toBe(false);
    expect(unrelated.headers.get('Cache-Control')).toBe('public, max-age=300');
  });
});
