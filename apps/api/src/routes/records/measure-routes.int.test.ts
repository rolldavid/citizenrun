import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resetRecordContextCache } from '../../services/records/context.ts';
import { turnRecordSwitches } from '../../services/records/testing/record-fixture.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { RouteContext } from '../../router.ts';
import { getMeasureRoute } from './get-measure.ts';
import { getRecordCoverageRoute } from './get-record-coverage.ts';
import { getRubricRoute } from './get-rubric.ts';
import { measureRoutes } from './measure-routes.ts';

// The measure sub-router (E-REC-03, E-REC-04, E-REC-07): its three operations, mounted inside the
// record routes' no-store middleware (INV-87).

const SUB_ROUTER_CONTEXT: RouteContext = {
  routeMiddleware: [],
  getOpenApiDocument: () => {
    throw new Error('registration never reads the document');
  },
};

/** An operation's path as the router matches it. */
function honoPath(path: string): string {
  return path.replace(/\{(\w+)\}/g, ':$1');
}

/** The operations a router attaches, as `METHOD path`, sorted; middleware rows left out. */
function routesOf(router: { routes: readonly { method: string; path: string }[] }): string[] {
  return [
    ...new Set(
      router.routes
        .filter((route) => route.method !== 'ALL')
        .map((route) => `${route.method} ${route.path}`),
    ),
  ].sort();
}

let app: TestApp;

beforeEach(async () => {
  app = await createTestApp();
  resetRecordContextCache();
});

afterEach(() => {
  resetRecordContextCache();
});

describe('the measure sub-router', () => {
  it('attaches the measure, rubric and coverage reads and nothing else', () => {
    const router = measureRoutes(app.deps, SUB_ROUTER_CONTEXT);
    expect(routesOf(router)).toEqual(
      [getMeasureRoute, getRubricRoute, getRecordCoverageRoute]
        .map((route) => `${route.method.toUpperCase()} ${honoPath(route.path)}`)
        .sort(),
    );
  });

  it('every read answers with no-store while records is off', async () => {
    await turnRecordSwitches(app.deps.db, app.deps.clock, { records: false });
    for (const path of ['/v1/measures/no-such-measure', '/v1/rubric', '/v1/records/coverage']) {
      const response = await app.request.get(path);
      expect(response.status, path).toBe(404);
      expect(response.headers.get('cache-control'), path).toBe('no-store');
    }
  });
});
