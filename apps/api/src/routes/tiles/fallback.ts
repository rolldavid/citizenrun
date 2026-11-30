import type { OpenAPIHono } from '@hono/zod-openapi';
import { ApiError } from '@citizenrun/shared';
import type { ApiEnv as RouterEnv } from '../../router.ts';

/** Last in row 4: every method on /tiles/* and /map/* that no route claimed answers 404 not_found (the envelope), never the web shell. */
export function registerTileAndMapFallback(app: OpenAPIHono<RouterEnv>): void {
  const notFound = (): never => {
    throw new ApiError('not_found');
  };
  app.all('/tiles/*', notFound);
  app.all('/map/*', notFound);
}
