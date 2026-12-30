import { IncomingMessage, STATUS_CODES } from 'node:http';
import { upgradeWebSocket } from '@hono/node-server';
import type { WebSocketServerLike } from '@hono/node-server';
import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Context, MiddlewareHandler } from 'hono';
import type { NoticeReader } from '@citizenrun/db';
import { ApiError, WS_CLOSE, WS_MAX_CLIENT_FRAME_BYTES, WS_PATH, newId } from '@citizenrun/shared';
import { WebSocket, WebSocketServer } from 'ws';
import type { Deps } from '../deps.ts';
import { isBelowMinimum, parseClientValue } from '../middleware/client-version.ts';
import { handleError } from '../middleware/handle-error.ts';
import { webOrigins } from '../middleware/origin-check.ts';
import { checkRateLimitPolicy } from '../middleware/rate-limit.ts';
import { readSessionCookie } from '../middleware/session-cookie.ts';
import {
  SESSION_TOKEN_PATTERN,
  publicSessionOptions,
  refusalOf,
  resolveSession,
} from '../middleware/session.ts';
import type { ApiEnv as RouterEnv, ApiRouteMeta } from '../router.ts';
import { noticeReaderOf } from '../services/notifications/reader.ts';

// E-WS-01: the one route registered without createRoute (D-438). It authenticates before it
// upgrades (D-233) and runs none of the /v1 chain, so it applies the same client rule, the
// same session lookup and the same rate-limit store itself. Nothing here logs a token, a cookie,
// the query string or a frame.

/** What the registration test checks for the one route registered without createRoute (D-438). */
export const WS_ROUTE_META = {
  auth: 'user',
  rateLimit: 'ws.upgrade',
  clientHeader: 'exempt',
  originCheck: 'exempt',
} as const satisfies ApiRouteMeta;

const CLIENT_HEADER = 'X-OS-Client';
const CLIENT_QUERY = 'client';
const REQUEST_ID_HEADER = 'X-Request-Id';
const SERVER_TIMING_HEADER = 'Server-Timing';
const BEARER_PATTERN = /^Bearer ([A-Za-z0-9_-]{43})$/;
const WEB_PLATFORM = 'web';
const WEBSOCKET = 'websocket';
// The response headers a refusal written on the upgrade socket sets itself.
const OWN_REFUSAL_HEADERS: ReadonlySet<string> = new Set(['connection', 'content-length']);

/** The ws server every process and test server uses (L-ws-protocol). */
export function createWsServer(): WebSocketServer {
  return new WebSocketServer({
    noServer: true,
    maxPayload: WS_MAX_CLIENT_FRAME_BYTES,
    perMessageDeflate: false,
    clientTracking: false,
  });
}

/** The `websocket` option of `serve` (`@hono/node-server`) over a server of `createWsServer`. */
export function serveWebSocket(wss: WebSocketServer): { server: WebSocketServerLike } {
  // @types/ws declares `noServer?: boolean | undefined`, which the option's type rejects under
  // exactOptionalPropertyTypes; the instance is the `ws` server the option is made for.
  return { server: wss as WebSocketServerLike };
}

/** The client value of an upgrade: the `X-OS-Client` header, else the `client` query value, else null. */
export function readClientValue(
  header: string | undefined,
  query: string | undefined,
): string | null {
  return header ?? query ?? null;
}

export type UpgradeCredential =
  | { kind: 'bearer'; token: string }
  | { kind: 'cookie'; token: string }
  | { kind: 'invalid' } // an Authorization header that is not `Bearer <43 characters>`, or a cookie value of the wrong shape
  | { kind: 'none' };

/**
 * The credential an upgrade carries: an `Authorization` header, which never falls back to the
 * cookie (00 section 6.6), else the session cookie's value; a token in the query string is never
 * read (D-233).
 */
export function readCredential(
  authorization: string | undefined,
  cookieValue: string | undefined,
): UpgradeCredential {
  if (authorization !== undefined) {
    const match = BEARER_PATTERN.exec(authorization);
    const token = match?.[1];
    return token === undefined ? { kind: 'invalid' } : { kind: 'bearer', token };
  }
  if (cookieValue !== undefined) {
    return SESSION_TOKEN_PATTERN.test(cookieValue)
      ? { kind: 'cookie', token: cookieValue }
      : { kind: 'invalid' };
  }
  return { kind: 'none' };
}

type WsViewer = { userId: string; sessionId: string; reader: NoticeReader };

/** The viewer each admitted upgrade's context carries from the guard to the socket's open. */
type AdmittedViewers = WeakMap<Context, WsViewer>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** The request of an upgrade `@hono/node-server` hands to the app: it has no response object. */
function upgradeRequestOf(c: Context): IncomingMessage | null {
  const env: unknown = c.env;
  if (!isRecord(env) || env['outgoing'] !== undefined) {
    return null;
  }
  const incoming = env['incoming'];
  return incoming instanceof IncomingMessage ? incoming : null;
}

/**
 * Writes a refusal whole on the upgrade's socket and closes it. `@hono/node-server` writes an
 * upgrade's refusal with its status and headers and an empty body, so the error envelope would be
 * lost; once this socket is destroyed it writes nothing.
 */
async function writeRefusal(incoming: IncomingMessage, response: Response): Promise<void> {
  const socket = incoming.socket;
  if (socket.destroyed) {
    return;
  }
  const body = Buffer.from(await response.clone().arrayBuffer());
  const lines = [
    `HTTP/1.1 ${String(response.status)} ${STATUS_CODES[response.status] ?? ''}`,
    'Connection: close',
    `Content-Length: ${String(body.length)}`,
  ];
  response.headers.forEach((value, name) => {
    if (!OWN_REFUSAL_HEADERS.has(name.toLowerCase())) {
      lines.push(`${name}: ${value}`);
    }
  });
  const head = Buffer.from(`${lines.join('\r\n')}\r\n\r\n`, 'latin1');
  await new Promise<void>((resolve) => {
    const done = (): void => {
      resolve();
    };
    socket.once('error', done);
    socket.once('close', done);
    socket.end(Buffer.concat([head, body]), done);
  });
  socket.destroy();
}

/** Steps 2 to 5 of E-WS-01, the first failing wins; answers the admitted viewer or throws its refusal. */
async function admit(
  deps: Deps,
  c: Context<RouterEnv>,
  onClient: (value: string) => void,
): Promise<WsViewer> {
  const realtime = deps.realtime;
  if (realtime === null || !realtime.hub.isAccepting()) {
    throw new ApiError('unavailable');
  }
  if (c.req.header('Upgrade')?.toLowerCase() !== WEBSOCKET) {
    throw new ApiError('invalid_request');
  }
  const raw = readClientValue(c.req.header(CLIENT_HEADER), c.req.query(CLIENT_QUERY));
  const client = raw === null ? null : parseClientValue(raw);
  if (raw === null || client === null) {
    throw new ApiError('client_header_required');
  }
  onClient(raw);
  if (isBelowMinimum(client, deps.env)) {
    throw new ApiError('upgrade_required');
  }

  const now = deps.clock.now();
  const credential = readCredential(
    c.req.header('Authorization'),
    readSessionCookie(c, publicSessionOptions(deps.env.PUBLIC_URL)),
  );
  let token: string;
  switch (credential.kind) {
    case 'bearer':
      // Not an ambient credential: Origin and the cookie are ignored.
      token = credential.token;
      break;
    case 'cookie': {
      // The forgery check comes before any session lookup (CTL-19).
      const origin = c.req.header('Origin');
      if (
        origin === undefined ||
        !webOrigins(deps.env).includes(origin) ||
        client.platform !== WEB_PLATFORM
      ) {
        throw new ApiError('origin_rejected');
      }
      token = credential.token;
      break;
    }
    case 'invalid':
    case 'none':
      throw new ApiError('unauthenticated');
  }
  const viewer = await resolveSession(deps.db, token, now);
  if (viewer === null) {
    throw new ApiError(await refusalOf(deps.db, token, now, { tellsClosed: true }));
  }

  // After authentication, so anonymous upgrades cannot use up a user's allowance (PCM-28).
  const limited = await checkRateLimitPolicy(deps, {
    policy: WS_ROUTE_META.rateLimit,
    userId: viewer.userId,
    addrHash: null,
    networkHash: null,
    now,
  });
  if (!limited.ok) {
    throw new ApiError('rate_limited', { retryAfterSeconds: limited.retryAfterSeconds });
  }
  return {
    userId: viewer.userId,
    sessionId: viewer.sessionId,
    reader: noticeReaderOf(deps, client),
  };
}

/**
 * The route's own middleware: the request id, the checks of `admit`, a refusal with the error
 * envelope, `X-Request-Id` and `Server-Timing`, and one `request.done` line whatever the outcome.
 * A 101 is written by `ws` and carries neither header.
 */
function wsGuard(deps: Deps, admitted: AdmittedViewers): MiddlewareHandler<RouterEnv> {
  return async (c, next) => {
    const start = performance.now();
    const requestId = newId();
    c.set('requestId', requestId);
    let userId: string | null = null;
    let client: string | null = null;

    const logDone = (status: number, errorCode: string | null): void => {
      const fields: Record<string, unknown> = {
        requestId,
        method: 'GET',
        route: WS_PATH,
        status,
        durationMs: Math.round(performance.now() - start),
      };
      if (userId !== null) {
        fields['userId'] = userId;
      }
      if (client !== null) {
        fields['client'] = client;
      }
      if (errorCode !== null) {
        fields['errorCode'] = errorCode;
      }
      if (status >= 500) {
        deps.logger.error('request.done', fields);
      } else {
        deps.logger.info('request.done', fields);
      }
    };

    let viewer: WsViewer;
    try {
      viewer = await admit(deps, c, (value) => {
        client = value;
      });
    } catch (error) {
      const failure = error instanceof Error ? error : new ApiError('internal');
      c.header(REQUEST_ID_HEADER, requestId);
      c.header(SERVER_TIMING_HEADER, `app;dur=${String(Math.round(performance.now() - start))}`);
      const response = await handleError(deps)(failure, c);
      const errorCode = c.get('errorCode');
      logDone(response.status, typeof errorCode === 'string' ? errorCode : null);
      const incoming = upgradeRequestOf(c);
      if (incoming !== null) {
        await writeRefusal(incoming, response);
      }
      return response;
    }

    userId = viewer.userId;
    // Every check has passed: the upgrade helper hands the request to `ws`, which writes the 101,
    // and answers an empty 200 here; any other answer is logged as it is.
    admitted.set(c, viewer);
    await next();
    logDone(c.res.status === 200 ? 101 : c.res.status, null);
    return undefined;
  };
}

/** Registers E-WS-01 on the root app. Registering reads nothing from `deps`. */
export function registerWsRoute(app: OpenAPIHono<RouterEnv>, deps: Deps): void {
  const admitted: AdmittedViewers = new WeakMap();
  app.get(
    WS_PATH,
    wsGuard(deps, admitted),
    upgradeWebSocket((c) => {
      const viewer = admitted.get(c);
      return {
        onOpen(_event, wsContext) {
          const raw = wsContext.raw;
          if (viewer === undefined || deps.realtime === null || !(raw instanceof WebSocket)) {
            wsContext.close(WS_CLOSE.internalError);
            return;
          }
          const openedAt = performance.now();
          const { userId } = viewer;
          raw.on('close', (code: number) => {
            deps.logger.info('ws.close', {
              userId,
              closeCode: code,
              durationMs: Math.round(performance.now() - openedAt),
            });
          });
          deps.realtime.hub.add(raw, viewer);
          // Nothing is sent on open: the client resyncs on every open.
          deps.logger.info('ws.open', { userId });
        },
      };
    }),
  );
}
