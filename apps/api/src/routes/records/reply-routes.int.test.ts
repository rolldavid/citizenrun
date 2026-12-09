import { ISSUE_IDS, newId } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { RouteContext } from '../../router.ts';
import { deletePersonReplyRoute } from './delete-person-reply.ts';
import { putPersonReplyRoute } from './put-person-reply.ts';
import { replyRoutes } from './reply-routes.ts';

// The reply sub-router (E-REC-09, E-REC-10): its two writes, mounted inside the record routes'
// no-store middleware (INV-87).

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
});

describe('the reply sub-router', () => {
  it('attaches the reply write and removal and nothing else', () => {
    const router = replyRoutes(app.deps, SUB_ROUTER_CONTEXT);
    expect(routesOf(router)).toEqual(
      [putPersonReplyRoute, deletePersonReplyRoute]
        .map((route) => `${route.method.toUpperCase()} ${honoPath(route.path)}`)
        .sort(),
    );
  });

  it('both writes answer with no-store without a session', async () => {
    const path = `/v1/people/${newId()}/replies/${ISSUE_IDS[0]}`;
    for (const response of [
      await app.request.put(path, { body: { text: 'Fixture reply.' } }),
      await app.request.delete(path),
    ]) {
      expect(response.status).toBe(401);
      expect(response.headers.get('cache-control')).toBe('no-store');
    }
  });
});
