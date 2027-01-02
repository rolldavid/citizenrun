import type { RouteConfig } from '@hono/zod-openapi';
import { CHAT_DEVICE_HEADER, ERROR_CODES, ErrorEnvelopeSchema } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import type { Context } from 'hono';
import type { z } from 'zod';
import type { RateLimitPolicyName } from '../config/rate-limits.ts';
import type { Deps } from '../deps.ts';
import type { Viewer } from '../middleware/session.ts';
import { defineRoute } from '../router.ts';
import type { ApiEnv as RouterEnv, ApiRoute } from '../router.ts';
import { requireProtected } from '../services/protected/host.ts';

// What all routes of protected chats have in common: a person who has finished onboarding, the switch,
// and an answer that is a value or nothing.

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** What each of them may answer. */
const EVERY = [
  'invalid_request',
  'client_header_required',
  'unauthenticated',
  'onboarding_incomplete',
  'upgrade_required',
  'rate_limited',
  'protected_paused',
] as const satisfies readonly ErrorCode[];
const EVERY_WRITE = [
  'origin_rejected',
  'account_suspended',
  'payload_too_large',
] as const satisfies readonly ErrorCode[];

/**
 * What a new chat, a new period and a change carry, for the devices of two people: some four times the
 * largest there is.
 */
export const CHANGE_BODY_BYTES = 640 * 1024;
/**
 * The same for the largest group. A thousand people with 3,000 devices begin with 5.1 MB, the first change
 * after it that lets in a hundred devices has 6.5, and each may have a megabyte of a tree beside it.
 */
export const GROUP_BODY_BYTES = 8 * 1024 * 1024;
/** Pieces of a tree that go ahead: a megabyte of them. */
export const TREES_BODY_BYTES = 1_536 * 1024;

/**
 * What carries keys of the sealed copy, one of up to 16 KB for each device and each passkey of a person,
 * with an entry of their list.
 */
export const COPY_KEYS_BODY_BYTES = 256 * 1024;

type Shape = {
  method: 'get' | 'post';
  path: string;
  operationId: string;
  /** What it answers when it goes well. */
  says: string;
  rateLimit: RateLimitPolicyName;
  bodyLimitBytes?: number;
  largeBodyLimitBytes?: number;
  params?: z.ZodObject;
  query?: z.ZodObject;
  body?: z.ZodType;
  /** Absent: 204. */
  answer?: z.ZodType;
  errors: readonly ErrorCode[];
};

/** One response for each status, which names the codes it may carry. */
function errorResponses(codes: readonly ErrorCode[]): RouteConfig['responses'] {
  const byStatus = new Map<number, ErrorCode[]>();
  for (const code of codes) {
    const { status } = ERROR_CODES[code];
    byStatus.set(status, [...(byStatus.get(status) ?? []), code]);
  }
  return Object.fromEntries(
    [...byStatus].map(([status, some]) => [
      status,
      { description: `One of: ${some.join(', ')}.`, content: ERROR_RESPONSE },
    ]),
  );
}

export function protectedRoute(shape: Shape): ApiRoute {
  const { method, path, operationId, says, rateLimit, params, query, body, answer } = shape;
  const { bodyLimitBytes, largeBodyLimitBytes } = shape;
  const errors = [...EVERY, ...(method === 'get' ? [] : EVERY_WRITE), ...shape.errors];
  return defineRoute({
    method,
    path,
    operationId,
    tags: ['protected-chats'],
    request: {
      ...(params === undefined ? {} : { params }),
      ...(query === undefined ? {} : { query }),
      ...(body === undefined
        ? {}
        : { body: { required: true, content: { 'application/json': { schema: body } } } }),
    },
    responses: {
      ...(answer === undefined
        ? { 204: { description: says } }
        : { 200: { description: says, content: { 'application/json': { schema: answer } } } }),
      ...errorResponses(errors),
    },
    meta: {
      auth: 'onboarded',
      rateLimit,
      ...(bodyLimitBytes === undefined ? {} : { bodyLimitBytes }),
      ...(largeBodyLimitBytes === undefined ? {} : { largeBodyLimitBytes }),
    },
    errors,
  });
}

/** The person who asks, once protected chats are open. */
export async function openTo(deps: Deps, c: Context<RouterEnv>): Promise<Viewer> {
  const viewer = c.get('viewer');
  if (viewer === null) {
    throw new Error('The middleware chain set no viewer.');
  }
  await requireProtected(deps);
  const namedDevice = c.req.header(CHAT_DEVICE_HEADER);
  return namedDevice === undefined ? viewer : { ...viewer, namedDevice };
}
