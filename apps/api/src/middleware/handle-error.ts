import type { Context, ErrorHandler, NotFoundHandler } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { QueueMissingError } from '@citizenrun/db';
import { ApiError, ERROR_CODES } from '@citizenrun/shared';
import type { ErrorCode, ErrorEnvelope, FieldCode } from '@citizenrun/shared';
import type { Deps } from '../deps.ts';
import { isDatabaseBusy } from '../lib/sql-state.ts';
import { JSON_CONTENT_TYPE } from '../respond.ts';
import type { ApiEnv as RouterEnv } from '../router.ts';
import { appleReturnLocation } from '../services/auth/apple-callback.ts';
import type { RouteMetaIndex } from './route-meta.ts';

const PLAIN_TEXT = 'text/plain; charset=utf-8';
const NO_STORE = 'no-store';
const ERROR_CLASS_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,59}$/;

// The fixed body of a plain-text error outside `/v1`, by status.
const PLAIN_TEXT_BODIES: Readonly<Record<number, string>> = {
  400: 'Bad request',
  404: 'Not found',
  413: 'Payload too large',
  429: 'Too many requests',
  500: 'Internal error',
  503: 'Service unavailable',
};

/** The paths whose errors are the JSON envelope (D-163's tile and map group beside /v1); every other path gets plain text. */
export const ENVELOPE_PATH_PREFIXES = ['/v1/', '/tiles/', '/map/'] as const;

/** True for `/v1` and for any path that starts with one of ENVELOPE_PATH_PREFIXES. */
export function isEnvelopePath(path: string): boolean {
  return path === '/v1' || ENVELOPE_PATH_PREFIXES.some((prefix) => path.startsWith(prefix));
}

type Mapped = {
  code: ErrorCode;
  fields: Readonly<Record<string, FieldCode>>;
  copy?: ApiError['copy'];
};

// The registry codes E-AUTH-05 redirects with as themselves; every other error becomes `unavailable`.
const REDIRECT_REASONS: ReadonlySet<ErrorCode> = new Set<ErrorCode>([
  'rate_limited',
  'invalid_request',
  'account_deleting',
  'signup_limit_reached',
  'unavailable',
  'provider_not_configured',
]);

// The class an error is logged under; 'Error' when its name is not an identifier or cannot be read.
function errorClassOf(error: Error): string {
  try {
    const name: unknown = error.name;
    return typeof name === 'string' && ERROR_CLASS_PATTERN.test(name) ? name : 'Error';
  } catch {
    return 'Error';
  }
}

function envelope({ code, fields, copy }: Mapped): ErrorEnvelope {
  const { message } = ERROR_CODES[code];
  return {
    error: {
      code,
      message,
      fields: { ...fields },
      ...(copy === undefined || copy === null ? {} : { copy }),
    },
  };
}

// Maps an error to its code; an error that is not ours is logged here, an ApiError is not (the
// request line carries its code).
function mapError(deps: Deps, error: Error, c: Context<RouterEnv>): Mapped {
  if (error instanceof ApiError) {
    return { code: error.code, fields: error.fields, copy: error.copy };
  }
  if (error instanceof HTTPException && error.status === 400) {
    return { code: 'invalid_request', fields: {} };
  }
  if (error instanceof HTTPException && error.status === 413) {
    return { code: 'payload_too_large', fields: {} };
  }
  const requestId: unknown = c.get('requestId');
  if (error instanceof QueueMissingError) {
    deps.logger.warn('queue.missing', { requestId, queue: error.queue });
    return { code: 'unavailable', fields: {} };
  }
  // The logger runs redact(): the class, a static message and the stack, never the error's text.
  deps.logger.error('request.error', { requestId, errorClass: errorClassOf(error), error });
  // The same request can succeed a moment later, and the app tries `unavailable` again by itself.
  return { code: isDatabaseBusy(error) ? 'unavailable' : 'internal', fields: {} };
}

// The refusals that end by themselves on a day their Retry-After gives (D-1241).
const WAITS_FOR_A_DAY: ReadonlySet<ErrorCode> = new Set([
  'way_in_too_new',
  'way_in_waiting',
  'older_way_in_required',
]);

// How long to wait: the error's own word, else the one the chain put on the context for a 429.
function retryAfterOf(error: Error, c: Context<RouterEnv>): number | null {
  if (error instanceof ApiError && error.retryAfterSeconds !== null) {
    return error.retryAfterSeconds;
  }
  const fromContext: unknown = c.get('retryAfterSeconds');
  return typeof fromContext === 'number' ? fromContext : null;
}

function answer(c: Context<RouterEnv>, mapped: Mapped, retryAfterSeconds: number | null): Response {
  const { code } = mapped;
  c.set('errorCode', code);
  const status = ERROR_CODES[code].status;
  if (isEnvelopePath(c.req.path)) {
    const headers: Record<string, string> = {
      'Content-Type': JSON_CONTENT_TYPE,
      'Cache-Control': NO_STORE,
    };
    // Of a 503 only when the service itself said how long: a busy room does. The others name a day.
    const isWait = status === 429 || status === 503 || WAITS_FOR_A_DAY.has(code);
    if (isWait && retryAfterSeconds !== null) {
      headers['Retry-After'] = String(retryAfterSeconds);
    }
    return c.json(envelope(mapped), status, headers);
  }
  const body = PLAIN_TEXT_BODIES[status] ?? (status >= 500 ? 'Internal error' : 'Bad request');
  return c.text(body, status, { 'Content-Type': PLAIN_TEXT });
}

// The reason an `errorRedirect` route redirects with for an error (L-route-meta).
function redirectReason(error: Error): string {
  if (!(error instanceof ApiError)) {
    return 'unavailable';
  }
  if (error.code === 'payload_too_large') {
    return 'invalid_request';
  }
  return REDIRECT_REASONS.has(error.code) ? error.code : 'unavailable';
}

// A route marked `errorRedirect` (E-AUTH-05) answers every error with its redirect: no body and
// never a JSON envelope.
function redirect(deps: Deps, c: Context<RouterEnv>, code: ErrorCode, error: Error): Response {
  c.set('errorCode', code);
  c.header('Cache-Control', NO_STORE);
  return c.redirect(appleReturnLocation(deps.env, { error: redirectReason(error) }), 302);
}

/**
 * The one error handler (L-error-registry): the envelope with the registry's status and fixed
 * message on `/v1`, `/tiles` and `/map`, a fixed plain-text body elsewhere; never user input, SQL, an id or a stack. A
 * route whose metadata in `index` has `errorRedirect` gets its redirect instead.
 */
export function handleError(deps: Deps, index?: RouteMetaIndex): ErrorHandler<RouterEnv> {
  return (error, c) => {
    const mapped = mapError(deps, error, c);
    if (index?.match(c)?.errorRedirect === true) {
      return redirect(deps, c, mapped.code, error);
    }
    return answer(c, mapped, retryAfterOf(error, c));
  };
}

/** A path no route claims: the `not_found` envelope on an envelope path (OPTIONS included), else plain text. */
export function notFound(deps: Deps): NotFoundHandler<RouterEnv> {
  const onError = handleError(deps);
  return (c) => onError(new ApiError('not_found'), c);
}
