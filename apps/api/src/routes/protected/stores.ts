import * as wire from '@citizenrun/messaging/schemas/protected';
import type { Handler } from 'hono';
import type { z } from 'zod';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import type { ApiEnv as RouterEnv, ApiRoute } from '../../router.ts';
import { giveStoreBack, partOfStore, storesAside } from '../../services/protected/stores.ts';
import { openTo, protectedRoute } from '../protected-route.ts';

/** `POST /v1/protected-stores/part`: the server's part of the key of this browser's private chats. */
const giveStorePartRoute = protectedRoute({
  method: 'post',
  path: '/protected-stores/part',
  operationId: 'giveStorePart',
  says: 'The part, or why there is none.',
  rateLimit: 'protected.stores',
  bodyLimitBytes: 1024,
  body: wire.ProtectedStorePartBodySchema,
  answer: wire.ProtectedStorePartSchema,
  errors: [],
});

const giveStorePartHandler =
  (
    deps: Deps,
  ): Handler<
    RouterEnv,
    string,
    { in: { json: unknown }; out: { json: z.infer<typeof wire.ProtectedStorePartBodySchema> } }
  > =>
  async (c) => {
    const viewer = await openTo(deps, c);
    const given = await partOfStore(deps, viewer, c.req.valid('json'));
    return respond(
      c,
      wire.ProtectedStorePartSchema,
      given.state === 'open'
        ? { ...given, part: Buffer.from(given.part).toString('base64url') }
        : given,
    );
  };

/** `GET /v1/protected-stores/aside`: the browsers that were signed out from elsewhere and ask again. */
const listStoresAsideRoute = protectedRoute({
  method: 'get',
  path: '/protected-stores/aside',
  operationId: 'listStoresAside',
  says: 'The one that asked last comes first.',
  rateLimit: 'protected.stores',
  answer: wire.ProtectedStoresAsideSchema,
  errors: [],
});

const listStoresAsideHandler =
  (deps: Deps): Handler<RouterEnv, string> =>
  async (c) => {
    const viewer = await openTo(deps, c);
    const stores = await storesAside(deps, viewer);
    return respond(c, wire.ProtectedStoresAsideSchema, {
      stores: stores.map(({ store, asideAt, askedAt }) => ({
        ...{ store, asideAt: asideAt.toISOString(), askedAt: askedAt.toISOString() },
      })),
    });
  };

/** `POST /v1/protected-stores/{id}/open`: a device on the list lets one of them have its part again. */
const openStoreRoute = protectedRoute({
  method: 'post',
  path: '/protected-stores/{id}/open',
  operationId: 'openStore',
  says: 'It gets its part again.',
  rateLimit: 'protected.stores',
  params: wire.ProtectedIdParamsSchema,
  errors: ['not_found', 'device_not_active'],
});

const openStoreHandler =
  (
    deps: Deps,
  ): Handler<
    RouterEnv,
    string,
    { in: { param: { id: string } }; out: { param: z.infer<typeof wire.ProtectedIdParamsSchema> } }
  > =>
  async (c) => {
    const viewer = await openTo(deps, c);
    await giveStoreBack(deps, viewer, c.req.valid('param').id);
    return c.body(null, 204);
  };

export const storesRoutes: readonly (readonly [
  ApiRoute,
  (deps: Deps) => Handler<RouterEnv, string>,
])[] = [
  [giveStorePartRoute, giveStorePartHandler],
  [listStoresAsideRoute, listStoresAsideHandler],
  [openStoreRoute, openStoreHandler],
];
