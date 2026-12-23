import type { MiddlewareHandler } from 'hono';
import type { Deps } from '../deps.ts';
import type { ApiEnv as RouterEnv } from '../router.ts';
import type { ClientValue } from './client-version.ts';
import type { Viewer } from './session.ts';

// The request variables the middleware chain adds to the router's context type (L-middleware-chain).
declare module 'hono' {
  interface ContextVariableMap {
    requestId: string;
    addrHash: string | null;
    networkHash: string | null; // of the /48 an IPv6 address is in; null for IPv4
    client: { value: ClientValue; raw: string } | null;
    errorCode: string | null;
    retryAfterSeconds: number | null;
    readUnits: number; // what the answer counts for in the daily limit, 1 unless a handler says more
    viewer: Viewer | null;
    session: { id: string; expiresAt: Date; source: 'bearer' | 'cookie' } | null;
  }
}

/**
 * The chain's first middleware: on every request it sets the response mode from the environment
 * (strict under the test runtime, stripping otherwise) and starts the nullable variables at null,
 * the viewer and the session among them.
 */
export function requestVariables(deps: Deps): MiddlewareHandler<RouterEnv> {
  return async (c, next) => {
    c.set('respondMode', deps.env.strictResponses ? 'strict' : 'strip');
    c.set('addrHash', null);
    c.set('networkHash', null);
    c.set('client', null);
    c.set('errorCode', null);
    c.set('retryAfterSeconds', null);
    c.set('readUnits', 1);
    c.set('viewer', null);
    c.set('session', null);
    await next();
  };
}
