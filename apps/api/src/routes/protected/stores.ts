import * as wire from '@citizenrun/messaging/schemas/protected';
import type { Handler } from 'hono';
import type { z } from 'zod';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import type { ApiEnv as RouterEnv, ApiRoute } from '../../router.ts';
import { browserNameOf } from '../../lib/browser-name.ts';
import {
  endStoreAsker,
  giveStoreBack,
  partOfStore,
  storesAside,
} from '../../services/protected/stores.ts';
import { StorePartSchema } from '../../services/protected/wire.ts';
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
  answer: StorePartSchema,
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
    const browser = browserNameOf(c.req.header('user-agent'));
    const given = await partOfStore(deps, viewer, c.req.valid('json'), browser);
    return respond(
      c,
      StorePartSchema,
      given.state === 'open'
        ? { ...given, part: Buffer.from(given.part).toString('base64url') }
        : given,
    );
  };

/** `GET /v1/protected-stores/aside`: the sessions in which closed browsers ask again. */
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
      stores: stores.map(({ asideAt, askedAt, signedInAt, ...one }) => ({
        ...{ ...one, asideAt: asideAt.toISOString(), askedAt: askedAt.toISOString() },
        signedInAt: signedInAt.toISOString(),
      })),
    });
  };

/** `POST /v1/protected-stores/{id}/open`: a device on the list lets one session have the part again. */
const openStoreRoute = protectedRoute({
  method: 'post',
  path: '/protected-stores/{id}/open',
  operationId: 'openStore',
  says: 'It gets its part again.',
  rateLimit: 'protected.stores',
  bodyLimitBytes: 1024,
  params: wire.ProtectedIdParamsSchema,
  body: wire.ProtectedStoreOpenBodySchema,
  errors: ['not_found', 'device_not_active'],
});

const openStoreHandler =
  (
    deps: Deps,
  ): Handler<
    RouterEnv,
    string,
    {
      in: { param: { id: string }; json: unknown };
      out: {
        param: z.infer<typeof wire.ProtectedIdParamsSchema>;
        json: z.infer<typeof wire.ProtectedStoreOpenBodySchema>;
      };
    }
  > =>
  async (c) => {
    const viewer = await openTo(deps, c);
    await giveStoreBack(deps, viewer, c.req.valid('param').id, c.req.valid('json'));
    return c.body(null, 204);
  };

/** `POST /v1/protected-stores/{id}/end`: after a no, a device on the list logs the session out that asked. */
const endStoreAskerRoute = protectedRoute({
  method: 'post',
  path: '/protected-stores/{id}/end',
  operationId: 'endStoreAsker',
  says: 'That session is logged out, and the browser stays closed.',
  rateLimit: 'protected.stores',
  bodyLimitBytes: 1024,
  params: wire.ProtectedIdParamsSchema,
  body: wire.ProtectedStoreEndBodySchema,
  errors: ['not_found', 'device_not_active'],
});

const endStoreAskerHandler =
  (
    deps: Deps,
  ): Handler<
    RouterEnv,
    string,
    {
      in: { param: { id: string }; json: unknown };
      out: {
        param: z.infer<typeof wire.ProtectedIdParamsSchema>;
        json: z.infer<typeof wire.ProtectedStoreEndBodySchema>;
      };
    }
  > =>
  async (c) => {
    const viewer = await openTo(deps, c);
    await endStoreAsker(deps, viewer, c.req.valid('param').id, c.req.valid('json'));
    return c.body(null, 204);
  };

export const storesRoutes: readonly (readonly [
  ApiRoute,
  (deps: Deps) => Handler<RouterEnv, string>,
])[] = [
  [giveStorePartRoute, giveStorePartHandler],
  [listStoresAsideRoute, listStoresAsideHandler],
  [openStoreRoute, openStoreHandler],
  [endStoreAskerRoute, endStoreAskerHandler],
];
